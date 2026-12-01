/**
 * AI 回复的文本路由：把一条回复拆成 Markdown / 原生图表 / genui 组件。
 *
 * - `record://` 单条记录图
 * - `trend://` 多记录趋势图
 * - `compare://` 两条记录并排对比
 * - ```genui 围栏是站点渲染的沙箱 HTML 组件（见 assistantGenui.tsx）
 * - ```genui-live 围栏允许组件内脚本运行（需用户点击“运行”）
 * - 未闭合的 genui 围栏在流式输出期间返回 pending，避免把半截 HTML 当正文
 *
 * 纯字符串层，可单测；不依赖 window / React。
 */
import {
  renderAssistantContent as splitCharts,
  type AssistantChartPart,
} from './assistantChartRoute';

export type AssistantPart =
  | { type: 'md'; content: string }
  | AssistantChartPart
  | { type: 'genui'; content: string; live?: boolean }
  | { type: 'genui-pending' }
  /** 未闭合且已定稿：围栏内容降级为纯文本，并附一条提示 */
  | { type: 'genui-broken'; content: string; notice: string };

const GENUI_FENCE = /```genui(-live)?[ \t]*\r?\n([\s\S]*?)```/gi;
const GENUI_OPEN = /```genui(-live)?[ \t]*\r?\n/i;

export interface RenderAssistantOptions {
  /**
   * 是否已定稿。
   *
   * 流式过程中未闭合的围栏返回 pending（继续等）；
   * 定稿后仍未闭合说明模型漏写或被截断，围栏内容降级为纯文本 + 提示，
   * 不再永久显示「正在生成」。
   */
  final?: boolean;
  /** 定稿后未闭合时的提示文案 */
  brokenNotice?: string;
}

export function renderAssistantMessage(
  text: string,
  options: RenderAssistantOptions = {},
): AssistantPart[] {
  const out: AssistantPart[] = [];

  const pushMd = (chunk: string) => {
    if (!chunk) return;
    for (const p of splitCharts(chunk)) {
      if (p.type === 'img') out.push(p);
      else out.push({ type: 'md', content: p.content });
    }
  };

  let last = 0;
  const re = new RegExp(GENUI_FENCE.source, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    pushMd(text.slice(last, m.index));
    const html = m[2].trim();
    const live = m[1]?.toLowerCase() === '-live';
    if (html) out.push(live ? { type: 'genui', content: html, live: true } : { type: 'genui', content: html });
    last = m.index + m[0].length;
  }

  const rest = text.slice(last);
  // 流式输出时围栏可能还没闭合：只显示 pending，不把半截 HTML 当 Markdown
  const open = rest.search(GENUI_OPEN);
  if (open >= 0) {
    pushMd(rest.slice(0, open));
    if (options.final) {
      // 定稿仍未闭合：围栏内容降级成纯文本，避免「正在生成」永久转圈
      const tail = rest.slice(open);
      const body = tail.replace(GENUI_OPEN, '').trim();
      if (body) pushMd(body);
      out.push({
        type: 'genui-broken',
        content: body,
        notice: options.brokenNotice ?? '',
      });
    } else {
      out.push({ type: 'genui-pending' });
    }
  } else {
    pushMd(rest);
  }
  return out;
}