/**
 * genui 组件渲染（AI 回复里的交互式 HTML 片段）
 *
 * 安全边界：sandbox="allow-scripts"（无 allow-same-origin / allow-forms /
 * allow-popups），CSP 禁止一切网络请求与外部资源；组件只能操作自己的 DOM，
 * 不能读应用 localStorage / IndexedDB，也不能把数据发出去。
 *
 * 美观约束：站点注入一套与主题同源的 CSS 变量 + 基础类（.svt-card / .svt-grid /
 * .svt-metric / .svt-badge 等），并对高度做自适应与上限裁剪。原始 HTML 随对话
 * 保存，重新打开时按当前主题重新套壳渲染。
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { t } from '@/i18n';
import { useStore } from '@/store/useStore';
import { TriangleAlert } from 'lucide-react';
import { stripGenUiScripts, neutralizeInfiniteLoops } from './assistantGenuiScript';
import { auditGenUiA11y, genUiA11yIssueKeys } from './assistantGenuiA11y';
import { isDevMode } from '@/lib/devMode';
import { recordGenUiDiagnostics } from './assistantGenuiDiagnostics';
import {
  GENUI_ACTION_MESSAGE,
  parseGenUiActionIntent,
  type GenUiActionIntent,
} from './assistantGenuiBridge';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui';

/** 单条组件 HTML 上限：超过就省略，避免把对话撑爆 */
const MAX_GENUI_CHARS = 48_000;
const MIN_HEIGHT = 120;
/** 高度完全跟随内容（不设可视上限，避免出现内部滚动条）；这个值只是防跑飞的保险 */
const MAX_HEIGHT = 6000;
const INITIAL_HEIGHT = 220;
/**
 * 加载看门狗：iframe 内脚本可能死循环或崩溃，届时永远收不到高度上报。
 * 超时后卸载 iframe 并显示可重试的失败提示，避免一个组件把整页卡住。
 */
const LOAD_TIMEOUT_MS = 5000;

const VAR_NAMES = [
  '--c-surface', '--c-surface-rgb',
  '--c-card', '--c-card-rgb',
  '--c-surface-hi', '--c-surface-hi-rgb',
  '--c-ink', '--c-ink-rgb',
  '--c-ink-2', '--c-ink-2-rgb',
  '--c-accent', '--c-accent-rgb',
  '--c-on-accent', '--c-on-accent-rgb',
  '--c-accent-soft', '--c-accent-soft-rgb',
  '--c-on-accent-soft', '--c-on-accent-soft-rgb',
  '--c-line', '--c-line-rgb',
] as const;

const FALLBACK_VARS: Record<string, string> = {
  '--c-surface': '#f7f4f2',
  '--c-surface-rgb': '247 244 242',
  '--c-card': '#fffdfc',
  '--c-card-rgb': '255 253 252',
  '--c-surface-hi': '#f2ecea',
  '--c-surface-hi-rgb': '242 236 234',
  '--c-ink': '#2a2324',
  '--c-ink-rgb': '42 35 36',
  '--c-ink-2': '#756465',
  '--c-ink-2-rgb': '117 100 101',
  '--c-accent': '#a93146',
  '--c-accent-rgb': '169 49 70',
  '--c-on-accent': '#fffafa',
  '--c-on-accent-rgb': '255 250 250',
  '--c-accent-soft': '#ffd2d4',
  '--c-accent-soft-rgb': '255 210 212',
  '--c-on-accent-soft': '#64262e',
  '--c-on-accent-soft-rgb': '100 38 46',
  '--c-line': '#ebe0e0',
  '--c-line-rgb': '235 224 224',
};

const BASE_CSS = `
* { box-sizing: border-box; min-width: 0; }
/* 组件内部永远不出现滚动条：高度由内容决定并由外层跟随（见 HEIGHT_SCRIPT），
   超宽元素一律收缩/换行，绝不横向溢出。 */
html, body {
  margin: 0; padding: 0; background: transparent; color: var(--c-ink);
  font-family: "Inter Tight", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif;
  font-size: 13px; line-height: 1.6;
  width: 100%; max-width: 100%; overflow: hidden !important;
  scrollbar-width: none; -ms-overflow-style: none;
}
* { scrollbar-width: none; -ms-overflow-style: none; }
*::-webkit-scrollbar { width: 0 !important; height: 0 !important; display: none !important; }
img, svg, video, canvas { max-width: 100%; height: auto; }
pre, code { white-space: pre-wrap; overflow-wrap: anywhere; }
table { width: 100%; max-width: 100%; table-layout: fixed; }
th, td { overflow-wrap: anywhere; }
p, li, span, div, label, button { overflow-wrap: anywhere; }
h1, h2, h3, h4 { margin: 0 0 8px; font-size: 14px; font-weight: 600; line-height: 1.35; }
p { margin: 0 0 8px; }
p:last-child { margin-bottom: 0; }
ul, ol { margin: 0 0 8px; padding-left: 18px; }
a { color: var(--c-accent); }
button {
  font: inherit; color: var(--c-ink); border: 1px solid var(--c-line);
  background: var(--c-card); border-radius: 10px; padding: 6px 10px; cursor: pointer;
}
button:hover { border-color: var(--c-accent); }
input, select, textarea {
  font: inherit; color: var(--c-ink); background: var(--c-card);
  border: 1px solid var(--c-line); border-radius: 8px; padding: 6px 8px;
  max-width: 100%; margin: 0;
}
input[type="range"] { border: 0; padding: 0; margin: 0; background: transparent; accent-color: var(--c-accent); width: 100%; }
input[type="checkbox"], input[type="radio"] { accent-color: var(--c-accent); }
/* 可见焦点：键盘操作必须能看到当前焦点在哪 */
:focus-visible { outline: 2px solid var(--c-accent); outline-offset: 2px; border-radius: 6px; }
/* 触控区不小于 40px（图标按钮靠 padding 撑开） */
button, select, input[type="checkbox"], input[type="radio"] { min-height: 40px; }
input[type="checkbox"], input[type="radio"] { min-height: 20px; min-width: 20px; }
/* 尊重系统的「减少动效」 */
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; }
}
.svt-card { background: var(--c-surface-hi); border-radius: 14px; padding: 12px; }
.svt-title { font-size: 13px; font-weight: 600; }
.svt-muted { color: var(--c-ink-2); font-size: 11px; }
.svt-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(120px, 100%), 1fr)); gap: 8px; }
.svt-metric { background: var(--c-surface-hi); border-radius: 12px; padding: 10px; }
.svt-metric b { display: block; font-size: 18px; font-variant-numeric: tabular-nums; }
.svt-badge {
  display: inline-flex; align-items: center; gap: 4px; border-radius: 9999px;
  background: var(--c-accent-soft); color: var(--c-on-accent-soft);
  padding: 2px 8px; font-size: 10px; font-weight: 500;
}
.svt-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.svt-row-between { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.svt-bar { height: 8px; border-radius: 9999px; background: var(--c-line); overflow: hidden; }
.svt-bar > span { display: block; height: 100%; background: var(--c-accent); }
`;

const HEIGHT_SCRIPT = `
(() => {
  let last = 0;
  const send = () => {
    // 用 body 的内容高度，而不是 documentElement.scrollHeight：后者至少等于
    // iframe 当前视口高度，会把初始 220px 当成内容高度而无法收缩。
    const body = document.body;
    const h = Math.ceil(Math.max(body.scrollHeight, body.getBoundingClientRect().height));
    if (h > 0 && h !== last) {
      last = h;
      // tier 标在消息里（不是靠宿主读 DOM 属性）：消息是发送那一刻的快照，
      // 宿主读属性会读到「现在」的档位——文档换档时旧消息会被算到新档位上。
      // docId 标出这份消息来自哪一份文档（iframe 是复用的，旧文档排队中的
      // 消息可能在换文档之后才到宿主）。
      parent.postMessage({
        type: 'svt-genui-height',
        height: h,
        tier: window.__svtTier || 'static',
        doc: window.__svtDoc || '',
      }, '*');
    }
  };
  window.addEventListener('load', send);
  if (window.ResizeObserver) new ResizeObserver(send).observe(document.body);
  setTimeout(send, 50);
})();
`;

/**
 * 动作桥脚本：组件里的按钮可以「提议」一个动作。
 *
 * 组件不能直接改应用状态，只能把意图上报给宿主；宿主校验后转成受控的
 * AssistantAction，走现成的 ActionCard 确认流程，用户点确认后才执行。
 */
const ACTION_BRIDGE_SCRIPT = `
(() => {
  const post = (payload) => {
    try { parent.postMessage({ type: 'svt-genui-action', action: payload }, '*'); } catch (e) { /* ignore */ }
  };
  // 组件用 <button data-svt-action="setTarget" data-min="120" data-max="220"> 声明意图
  document.addEventListener('click', (e) => {
    const el = e.target && e.target.closest ? e.target.closest('[data-svt-action]') : null;
    if (!el) return;
    const kind = el.getAttribute('data-svt-action');
    if (!kind) return;
    e.preventDefault();
    e.stopPropagation();
    const args = {};
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name;
      if (!name.startsWith('data-') || name === 'data-svt-action') continue;
      const key = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      const num = Number(attr.value);
      args[key] = attr.value !== '' && Number.isFinite(num) ? num : attr.value;
    }
    post({ kind, args });
  }, true);
})();
`;

/**
 * 链接拦截脚本：把组件里的外链点击上报给宿主，由宿主确认后再交给系统浏览器。
 *
 * 沙箱 iframe 内没有 same-origin，点外链要么被父级 CSP 拦掉（无反应），
 * 要么在 iframe 内导航走失；统一改成 postMessage 上报，宿主弹确认框。
 */
const LINK_GUARD_SCRIPT = `
(() => {
  const post = (url) => {
    try { parent.postMessage({ type: 'svt-genui-link', url: String(url) }, '*'); } catch (e) { /* ignore */ }
  };
  document.addEventListener('click', (e) => {
    const el = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!el) return;
    const href = el.getAttribute('href') || '';
    // 站内锚点与纯锚点不拦截
    if (!href || href.startsWith('#')) return;
    e.preventDefault();
    e.stopPropagation();
    post(el.href || href);
  }, true);
})();
`;

function themeVars(): string {
  const cs = typeof window !== 'undefined' ? getComputedStyle(document.documentElement) : null;
  return VAR_NAMES.map((name) => {
    const value = cs?.getPropertyValue(name).trim() || FALLBACK_VARS[name] || '';
    return `${name}:${value};`;
  }).join('');
}

/**
 * 主题同步脚本：接收宿主题变量并更新 :root，
 * 让组件在深浅色切换时跟随应用，而不必重建整个文档。
 *
 * 加载完成时先向宿主要一次当前主题（避免主题消息早于脚本就绪而丢失），
 * 之后宿主在主题变化时再主动推送。
 */
const THEME_SYNC_SCRIPT = `
(() => {
  const apply = (data) => {
    if (!data || data.type !== 'svt-genui-theme') return;
    const root = document.documentElement;
    if (data.vars && typeof data.vars === 'string') root.style.cssText = data.vars;
    if (typeof data.colorScheme === 'string') root.style.colorScheme = data.colorScheme;
  };
  window.addEventListener('message', apply);
  const request = () => {
    try {
      parent.postMessage({
        type: 'svt-genui-ready',
        tier: window.__svtTier || 'static',
        doc: window.__svtDoc || '',
      }, '*');
    } catch (e) { /* ignore */ }
  };
  window.addEventListener('load', request);
  setTimeout(request, 30);
})();
`;

/**
 * 把用户 HTML 里的 <script> 内容过一遍死循环清理。
 *
 * iframe 与父页面共享事件循环：组件里的 while(true){} 会让父层的
 * 看门狗定时器也停摆，整个浏览器失去响应。注入前把明显的无限循环
 * 改成有界循环（上限 1000 次），行为上仍是「跑一会儿就退出」。
 */
function sanitizeLiveScripts(html: string): string {
  return html.replace(
    /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi,
    (whole, attrs: string, body: string) => {
      if (!body.trim()) return whole;
      return `<script${attrs}>${neutralizeInfiniteLoops(body)}</script>`;
    },
  );
}

function buildGenUiDocument(html: string, tier: 'static' | 'live', docId: string): string {
  // 让 iframe 内的原生控件（range / checkbox / select / 滚动条）跟随应用深浅模式
  const dark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  const colorScheme = dark ? 'dark' : 'light';
  const csp = [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    "script-src 'unsafe-inline'",
    'img-src data: blob:',
    'font-src data:',
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-src 'none'",
    "object-src 'none'",
  ].join('; ');
  return `<!doctype html><html><head><meta charset="utf-8">`
    + `<meta http-equiv="Content-Security-Policy" content="${csp}">`
    + `<style>:root{color-scheme:${colorScheme};${themeVars()}}${BASE_CSS}</style></head>`
    + `<body><script>window.__svtTier=${JSON.stringify(tier)};window.__svtDoc=${JSON.stringify(docId)};</script>${html}`
    + `<script>${HEIGHT_SCRIPT}</script><script>${LINK_GUARD_SCRIPT}</script>`
    + `<script>${ACTION_BRIDGE_SCRIPT}</script><script>${THEME_SYNC_SCRIPT}</script></body></html>`;
}

export function GenUiBlock({
  html,
  live = false,
  onActionIntent,
  lazy = true,
}: {
  html: string;
  live?: boolean;
  /** 组件提议的动作：宿主校验后转成待确认操作 */
  onActionIntent?: (intent: GenUiActionIntent) => void;
  /** 是否懒挂载（进入视口才创建 iframe）；样例库等测试场景传 false */
  lazy?: boolean;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(INITIAL_HEIGHT);
  // 运行档：live 组件默认未运行（等用户点「运行」）；静态档永远剥掉脚本
  //
  // 授权绑定到用户点击「运行」时的那份内容：内容或档位一变，授权立即失效
  // （渲染期派生重置，避免 effect 级联渲染）。否则同一实例改回之前批准过的
  // 内容、或从可运行档切到静态档再切回来时，旧授权会直接生效，脚本未经
  // 新的确认就执行。
  const [consent, setConsent] = useState<{ html: string; live: boolean } | null>(null);
  const [prevInput, setPrevInput] = useState({ html, live });
  if (prevInput.html !== html || prevInput.live !== live) {
    setPrevInput({ html, live });
    setConsent(null);
  }
  const running = live && consent?.html === html && consent.live === true;
  // 文档 id：每次换档或换内容都换一个新的。
  //
  // iframe 是**复用**的（只是换 srcDoc），文档换掉后旧文档排队中的消息
  // 可能还会到宿主（postMessage 是异步投递的）。消息里带上 docId，
  // 宿主与测试才能分清这条消息来自哪一份文档——否则换档时旧消息会被
  // 算到新档位上。
  const [docId, setDocId] = useState(() => 'd0');
  const [prevDocKey, setPrevDocKey] = useState({ html, running });
  if (prevDocKey.html !== html || prevDocKey.running !== running) {
    setPrevDocKey({ html, running });
    setDocId((prev) => `d${Number(prev.slice(1)) + 1}`);
  }
  // 当前文档 id 的 ref：消息监听器是在 effect 里注册的（被动），
  // 而 effect 可能比新文档的首条消息晚跑——那时监听器读到的还是
  // 旧 docId，会把**新**文档的合法消息当成旧消息丢掉。
  // （HEIGHT_SCRIPT 只在高度变化时上报，首条被丢就再也等不到 'ok'，
  // 看门狗 5 秒后把好好的组件判成加载失败。）
  // 用 ref 存当前值：监听器读 ref 永远是最新的，不需要重新注册。
  // 用 useLayoutEffect 而不是渲染期赋值：渲染期改 ref 是 React 禁止的，
  // 而 layout effect 在浏览器绘制前同步执行——比 iframe 的消息早到。
  const docIdRef = useRef(docId);
  useLayoutEffect(() => {
    docIdRef.current = docId;
  }, [docId]);
  // 文档内容是「渲染期派生」的，不放进 state：
  // 之前存在 state 里，html 变化后要等下一帧才替换——离屏的 iframe 重新挂载时
  // 会先拿到上一份文档（可能还带着已授权的脚本），旧脚本有机会再跑一次。
  // 派生值保证「组件渲染出来的文档」永远对应当前内容。
  const doc = useMemo(
    () => buildGenUiDocument(
      running ? sanitizeLiveScripts(html) : stripGenUiScripts(html),
      running ? 'live' : 'static',
      docId,
    ),
    [html, running, docId],
  );
  // 装载阶段：
  // - 'loading'：iframe 已创建，还没收到任何消息
  // - 'ready'：组件脚本已回报就绪（svt-genui-ready）
  // - 'ok'：已收到高度上报，尺寸可用
  // - 'failed'：超时未就绪 / 未上报高度，卸载 iframe 并给出重试
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'ok' | 'failed'>('loading');
  const [retryKey, setRetryKey] = useState(0);
  // 外链：iframe 上报 → 宿主确认 → 交给系统浏览器
  const [pendingLink, setPendingLink] = useState<string | null>(null);
  // 可访问性审查：模型生成的 HTML 可能缺语义标签 / 命名，命中的问题以提示条展示。
  // 这是给开发者看的诊断信息，普通用户不该看到——只在开发构建或 ?debug=1 下显示。
  const a11yNotes = useMemo(() => {
    if (!isDevMode()) return [];
    const report = auditGenUiA11y(html);
    if (!report.hasIssues) return [];
    return genUiA11yIssueKeys(report.issues).map((key) => t(key));
  }, [html]);

  // 本机诊断：组件渲染成功 / 超时失败 / 体积 / 主题重建次数
  const reportedRef = useRef(false);
  useEffect(() => {
    if (reportedRef.current) return;
    reportedRef.current = true;
    void recordGenUiDiagnostics({
      rendered: 1,
      totalChars: html.length,
      maxChars: html.length,
    });
  }, [html]);
  useEffect(() => {
    if (loadState !== 'failed') return;
    void recordGenUiDiagnostics({ failed: 1 });
  }, [loadState]);
  // 懒挂载：只有进入视口才创建 iframe；离屏后卸载，长对话里不会攒一堆 iframe
  const holderRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  // 失败分支渲染的是另一个节点，holder 会换人——观察器需要重新观察
  const failed = loadState === 'failed';
  // 主题变化：把新的 CSS 变量推给 iframe（不重建文档，组件内部状态不丢）
  const themeKey = useStore((s) => [
    s.settings.theme, s.settings.huePreset, s.settings.hue,
    s.settings.accentHue, s.settings.darkHue, s.settings.prideFlag,
  ].join('|'));

  useEffect(() => {
    if (!lazy) {
      // 立即挂载（样例库 / 测试）：用 rAF 避开 effect 内同步 setState
      const raf = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(raf);
    }
    const holder = holderRef.current;
    if (!holder) return;
    if (typeof IntersectionObserver === 'undefined') {
      // 没有观察器：退化为始终挂载（用 rAF 避开 effect 内同步 setState）
      const raf = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(raf);
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) setVisible(entry.isIntersecting);
      },
      { rootMargin: '200px' },
    );
    observer.observe(holder);
    return () => observer.disconnect();
    // failed 变化会换掉 holder 元素（失败分支是另一个节点），
    // 必须重新观察，否则「重试」后组件离屏就再也挂不上了。
  }, [lazy, failed]);

  /** 把当前主题的 CSS 变量推给 iframe（不重建文档，组件内部状态不丢） */
  const pushTheme = useCallback(() => {
    const frame = iframeRef.current?.contentWindow;
    if (!frame) return;
    const dark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
    frame.postMessage({
      type: 'svt-genui-theme',
      vars: themeVars(),
      colorScheme: dark ? 'dark' : 'light',
    }, '*');
  }, []);

  // 装载状态的复位：在**渲染期**做，不是在 effect 里延后做。
  //
  // 延后（rAF / effect）会让 iframe 有机会抢在复位之前上报：
  // 新文档换上 → iframe 报高度（loadState 变成 'ok'）→ 复位把它改回 'loading'。
  // 而高度脚本不会重复上报同样的高度，之后就再也等不到 'ok'——
  // 看门狗 5 秒后判失败，用户看到的是「组件加载失败」，明明内容好好的。
  //
  // 渲染期复位严格早于提交（DOM 变更、iframe 换上新文档），
  // iframe 不可能抢在前面。
  const [prevDoc, setPrevDoc] = useState(doc);
  const [prevRetryKey, setPrevRetryKey] = useState(retryKey);
  const [prevVisible, setPrevVisible] = useState(visible);
  if (prevDoc !== doc || prevRetryKey !== retryKey || prevVisible !== visible) {
    setPrevDoc(doc);
    setPrevRetryKey(retryKey);
    setPrevVisible(visible);
    setLoadState('loading');
    setHeight(INITIAL_HEIGHT);
  }

  // 主题同步：postMessage 更新 iframe 的 CSS 变量
  const themeKeyRef = useRef(themeKey);
  useEffect(() => {
    pushTheme();
    if (themeKeyRef.current !== themeKey) {
      themeKeyRef.current = themeKey;
      void recordGenUiDiagnostics({ themeResyncs: 1 });
    }
  }, [pushTheme, themeKey, visible, doc]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== iframeRef.current?.contentWindow) return;
      const data = e.data as { type?: string; height?: unknown; url?: unknown; action?: unknown; doc?: string };
      // 旧文档排队中的消息要丢掉：iframe 是复用的，文档换掉之后
      // 旧文档的消息还可能到宿主（postMessage 异步投递）。
      // 拿旧文档的高度去改新文档的尺寸，会把组件显示成错误的高度。
      // 读 ref（不是 state）：监听器是被动注册的，可能比新文档的首条
      // 消息晚跑——那时读 state 拿到的还是旧 docId，会把新文档的合法
      // 消息当成旧消息丢掉。
      if (typeof data?.doc === 'string' && data.doc !== docIdRef.current) return;
      if (data?.type === 'svt-genui-ready') {
        // 组件脚本就绪：补推一次当前主题（避免消息早于脚本就绪而丢失）
        pushTheme();
        setLoadState((prev) => (prev === 'loading' ? 'ready' : prev));
        return;
      }
      if (data?.type === GENUI_ACTION_MESSAGE) {
        const intent = parseGenUiActionIntent(data.action);
        if (intent) onActionIntent?.(intent);
        return;
      }
      if (data?.type === 'svt-genui-link') {
        if (typeof data.url !== 'string') return;
        // 只允许 http(s)：避免 javascript: / data: 之类的伪协议
        if (!/^https?:\/\//i.test(data.url)) return;
        setPendingLink(data.url);
        return;
      }
      if (data?.type !== 'svt-genui-height' || typeof data.height !== 'number') return;
      setLoadState('ok');
      setHeight(Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.ceil(data.height))));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onActionIntent, pushTheme, docId]);

  // 看门狗：两个阶段都要有上限，否则组件永远静默就没人卸载它。
  //
  // - 'loading'：iframe 建好却一直没回报就绪 → 视为失败（脚本崩了 / 没跑）
  // - 'ready'：就绪了却始终不上报高度 → 视为失败（高度脚本被去掉等）
  //
  // 两个前提：
  // 1) 只在 iframe 真正挂载（visible）时计时——离屏块根本没在加载，
  //    计时没有意义，还会让「重试」永远处于失败态；
  // 2) 从「组件就绪」之后才收紧——从装载就计时会把「脚本跑很久」或
  //    「页面切后台导致 rAF 停摆」误判成坏组件。
  useEffect(() => {
    if (!visible) return;
    if (loadState !== 'loading' && loadState !== 'ready') return;
    const timer = window.setTimeout(() => setLoadState('failed'), LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [loadState, retryKey, visible]);

  if (html.length > MAX_GENUI_CHARS) {
    return (
      <div className="my-3 rounded-2xl bg-card px-3 py-2 text-[11px] text-ink-2">
        {t('assistant.genuiTooLarge')}
      </div>
    );
  }

  if (loadState === 'failed') {
    return (
      <div
        // 失败分支也要挂 holder：观察器随后要重新观察它，
        // 否则「重试」后组件仍然离屏、永不重新挂载。
        ref={holderRef}
        className="my-3 flex items-center gap-2 rounded-2xl bg-card px-3 py-2 text-[11px] text-ink-2"
      >
        <span className="min-w-0 flex-1">{t('assistant.genuiFailed')}</span>
        <button
          type="button"
          onClick={() => {
            setLoadState('loading');
            setRetryKey((k) => k + 1);
          }}
          className="shrink-0 rounded-full px-2 py-1 font-medium text-accent transition-opacity hover:opacity-70"
        >
          {t('assistant.genuiRetry')}
        </button>
      </div>
    );
  }

  return (
    <div
      ref={holderRef}
      // 装载阶段暴露到 DOM：e2e 可以断言「宿主确实进了 ready 态」，
      // 而不是只能看「出现了 Retry 按钮」——两个阶段的看门狗都长那样。
      data-genui-state={loadState}
      className="my-3 overflow-hidden rounded-2xl bg-card p-3 shadow-[0_2px_10px_rgba(28,25,45,0.05)]"
      onClick={(e) => e.stopPropagation()}
    >
      {a11yNotes.length > 0 && (
        <p className="mb-2 flex items-start gap-1.5 rounded-xl bg-amber-500/10 px-2.5 py-1.5 text-[10px] leading-relaxed text-amber-700 dark:text-amber-300">
          <TriangleAlert size={11} className="mt-0.5 shrink-0" />
          <span>{a11yNotes.join('；')}</span>
        </p>
      )}
      {live && !running && (
        <div className="mb-2 flex items-center gap-2 rounded-xl bg-surface-hi/60 px-2.5 py-1.5 text-[10px] text-ink-2">
          <span className="min-w-0 flex-1">{t('assistant.genuiRunHint')}</span>
          <button
            type="button"
            onClick={() => setConsent({ html, live: true })}
            className="shrink-0 rounded-full bg-accent px-2.5 py-1 font-medium text-on-accent transition-opacity hover:opacity-90"
          >
            {t('assistant.genuiRun')}
          </button>
        </div>
      )}
      {live && running && (
        <div className="mb-2 flex items-center gap-1.5 rounded-xl bg-surface-hi/60 px-2.5 py-1.5 text-[10px] text-ink-2">
          <span className="min-w-0 flex-1 truncate">{t('assistant.genuiRunning')}</span>
        </div>
      )}
      {visible && (
        <iframe
          key={retryKey}
          ref={iframeRef}
          title={t('assistant.genuiTitle')}
          // 档位标记：静态预览（脚本已剥）与运行档（用户授权执行）。
          // e2e 用它把「静态阶段的上报」和「运行后的上报」分开统计。
          data-genui-tier={running ? 'live' : 'static'}
          sandbox="allow-scripts"
          // 权限策略：显式禁用摄像头 / 麦克风 / 定位 / 屏幕捕获 / 剪贴板写入。
          // sandbox 只管同源与导航，管不到设备 API；这条是第二层边界。
          allow="camera 'none'; microphone 'none'; geolocation 'none'; display-capture 'none'; clipboard-write 'none'"
          referrerPolicy="no-referrer"
          srcDoc={doc}
          className="w-full border-0 bg-transparent"
          style={{ height }}
        />
      )}
      {/* 外链确认：组件里的链接不会在 iframe 内直接跳转 */}
      <AlertDialog open={pendingLink != null} onOpenChange={(open) => { if (!open) setPendingLink(null); }}>
        <AlertDialogContent className="rounded-3xl border-0 bg-card sm:max-w-sm">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-ink">{t('assistant.genuiOpenLink')}</AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-relaxed text-ink-2">
              {t('assistant.genuiLinkConfirm')}
              {pendingLink && (
                <span className="mt-2 block break-all rounded-xl bg-surface-hi px-2.5 py-1.5 font-mono text-[10px] text-ink-2">
                  {pendingLink}
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel className="rounded-full px-4 py-2 text-sm font-medium text-ink-2 transition-opacity hover:opacity-70">
              {t('common.cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              className="rounded-full bg-accent px-5 py-2 text-sm font-medium text-on-accent transition-opacity hover:opacity-90"
              onClick={() => {
                const url = pendingLink;
                setPendingLink(null);
                if (url) window.open(url, '_blank', 'noopener,noreferrer');
              }}
            >
              {t('assistant.genuiOpenLink')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
