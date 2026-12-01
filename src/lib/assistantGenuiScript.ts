/**
 * genui 组件的脚本剥离（纯字符串层，可单测）
 *
 * 静态档（```genui）默认剥掉组件里的脚本：`<script>` 块与行内事件属性
 * （onclick=…）。展示型组件本来就不需要脚本，剥掉后即使模型写死循环
 * 也影响不到页面；需要脚本的组件用 ```genui-live，由用户点「运行」后才执行。
 */

/** 剥掉组件里的脚本：`<script>` 块与行内事件属性（on + 事件名 = "…"） */
export function stripGenUiScripts(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '')
    .replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '');
}
