/**
 * 伪装空间（第二 PIN）的模板默认值与确定性伪数据。
 *
 * 这里只产出展示文本，不接触真实记录：颜色/金额/时间都是渲染期的
 * 确定性换算，保证同一份配置每次打开看起来一致（不会「每次都变」）。
 */

import { localeTag, t } from '@/i18n';
import type { DecoyAppearance, DecoyCode, DecoyTemplate } from './types';

/** 默认外观（未配置时用于渲染与编辑器占位） */
export const DEFAULT_DECOY_LOOK: DecoyAppearance = {
  template: 'voice',
  title: '',
  subtitle: '',
  items: [],
  code: { html: '', css: '', js: '' },
  hideLock: false,
};

export const DECOY_TEMPLATE_OPTIONS: DecoyTemplate[] = ['voice', 'notes', 'tasks', 'ledger', 'custom'];
export const MAX_DECOY_ITEMS = 8;
export const MAX_DECOY_ITEM_CHARS = 80;
/** 自定义代码的体积上限（字符）：防止误粘贴巨型文件拖垮页面 */
export const MAX_DECOY_CODE = { html: 60_000, css: 30_000, js: 30_000 } as const;

/**
 * 沙箱文档的 CSP：断掉一切网络出口（fetch/图片/字体/媒体/表单），
 * 只允许内联样式与内联脚本——代码再坏也传不出数据。
 */
export const DECOY_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "script-src 'unsafe-inline'",
  'img-src data: blob:',
  'media-src data: blob:',
  'font-src data:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "worker-src 'none'",
].join('; ');

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * 规范化伪装空间外观（读取旧配置 / 保存前都走这里）：
 * 模板枚举兜底 voice，文本裁剪长度，条目去空、限长、限条数，
 * 自定义代码只截上限（不 trim，空白与缩进有意义）。
 * 返回 null 表示「未配置」，渲染时按模板默认文案。
 */
export function normalizeDecoyLook(value: unknown): DecoyAppearance | null {
  if (!isRecord(value)) return null;
  const template = DECOY_TEMPLATE_OPTIONS.includes(value.template as DecoyTemplate)
    ? (value.template as DecoyTemplate)
    : 'voice';
  const title = typeof value.title === 'string' ? value.title.trim().slice(0, 40) : '';
  const subtitle = typeof value.subtitle === 'string' ? value.subtitle.trim().slice(0, 60) : '';
  const items = Array.isArray(value.items)
    ? value.items
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim().slice(0, MAX_DECOY_ITEM_CHARS))
      .filter(Boolean)
      .slice(0, MAX_DECOY_ITEMS)
    : [];
  const codeRaw = isRecord(value.code) ? value.code : {};
  const code: DecoyCode = {
    html: typeof codeRaw.html === 'string' ? codeRaw.html.slice(0, MAX_DECOY_CODE.html) : '',
    css: typeof codeRaw.css === 'string' ? codeRaw.css.slice(0, MAX_DECOY_CODE.css) : '',
    js: typeof codeRaw.js === 'string' ? codeRaw.js.slice(0, MAX_DECOY_CODE.js) : '',
  };
  return { template, title, subtitle, items, code, hideLock: value.hideLock === true };
}

/**
 * 组装自定义伪装文档：CSP 头 + 用户 HTML/CSS/JS。
 *
 * - CSP 在文档最前面：断网、禁表单、禁 worker；沙箱 iframe 另有限制
 *   （无 same-origin，拿不到父页面存储与 DOM）。
 * - `</script>` / `</style>` 从用户代码里转义，避免提前闭合标签把
 *   后续内容当作 HTML 渲染（这是排版问题，不是安全边界）。
 */
export function buildDecoyDocument(code: DecoyCode): string {
  const css = code.css.replace(/<\/style/gi, '<\\/style');
  const js = code.js.replace(/<\/script/gi, '<\\/script');
  const lang = localeTag().replace(/"/g, '');
  return [
    '<!doctype html>',
    `<html lang="${lang}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta http-equiv="Content-Security-Policy" content="${DECOY_CSP.replace(/"/g, '&quot;')}">`,
    '<meta name="referrer" content="no-referrer">',
    `<style>${css}</style>`,
    '</head>',
    '<body>',
    code.html,
    js ? `<script>${js}</script>` : '',
    '</body>',
    '</html>',
  ].join('\n');
}

/** 自定义模板是否已有可用代码（全空时回退默认模板） */
export function hasDecoyCode(code: DecoyCode): boolean {
  return code.html.trim() !== '' || code.css.trim() !== '' || code.js.trim() !== '';
}

/** FNV-1a：同一文本永远得到同一个数（伪金额 / 伪勾选） */
export function stableHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 记账模板的伪金额：8.00–298.00（按文本与序号稳定派生，同店多次消费金额不同） */
export function decoyLedgerAmount(text: string, index = 0): number {
  return Math.round((8 + (stableHash(`${text}#${index}`) % 29000) / 100) * 10) / 10;
}

/** 按语言挑一个合理的货币（只影响展示） */
function decoyCurrency(): string {
  const lang = localeTag().toLowerCase();
  if (lang.startsWith('zh')) return 'CNY';
  if (lang.startsWith('ja')) return 'JPY';
  if (lang.startsWith('fr') || lang.startsWith('es')) return 'EUR';
  return 'USD';
}

/** 金额格式化（跟随界面语言） */
export function formatDecoyMoney(value: number): string {
  try {
    return new Intl.NumberFormat(localeTag(), { style: 'currency', currency: decoyCurrency() }).format(value);
  } catch {
    return value.toFixed(2);
  }
}

/** 模板默认标题（空配置时展示） */
export function decoyDefaultTitle(template: DecoyTemplate): string {
  switch (template) {
    case 'notes':
      return t('decoy.notesTitle');
    case 'tasks':
      return t('decoy.tasksTitle');
    case 'ledger':
      return t('decoy.ledgerTitle');
    default:
      return 'Simple Voice Tool';
  }
}

/** 模板默认副标题 */
export function decoyDefaultSubtitle(template: DecoyTemplate): string {
  switch (template) {
    case 'notes':
      return t('decoy.notesSubtitle');
    case 'tasks':
      return t('decoy.tasksSubtitle');
    case 'ledger':
      return t('decoy.ledgerSubtitle');
    default:
      return t('decoy.subtitle');
  }
}

/** 模板默认示例条目（换行分隔的词典词条 → 数组） */
export function decoyDefaultItems(template: DecoyTemplate): string[] {
  const raw = template === 'notes'
    ? t('decoy.notesItems')
    : template === 'tasks'
      ? t('decoy.tasksItems')
      : template === 'ledger'
        ? t('decoy.ledgerItems')
        : '';
  return raw.split('\n').map((line) => line.trim()).filter(Boolean);
}

/**
 * 喂给列表模板的条目：自定义条目优先（原样展示）；未自定义时用默认池
 * 循环补足 26 条，配合跨月的伪日期，让诱饵像「用了一阵子」而不是空壳。
 */
export function decoyFeed(template: DecoyTemplate, customItems: string[]): string[] {
  if (customItems.length > 0) return customItems;
  const base = decoyDefaultItems(template);
  if (base.length === 0) return [];
  const total = 26;
  return Array.from({ length: total }, (_, index) => base[index % base.length]);
}

/** 条目 + 渲染期伪日期：按序号累加 20–240 小时的间隔，26 条约跨 5 个月 */
export function decoyFakeDate(index: number): string {
  let hours = 0;
  for (let i = 0; i <= index; i += 1) {
    hours += 20 + (stableHash(`gap-${i}`) % 220);
  }
  const d = new Date(Date.now() - hours * 3600_000);
  try {
    return d.toLocaleString(localeTag(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}
