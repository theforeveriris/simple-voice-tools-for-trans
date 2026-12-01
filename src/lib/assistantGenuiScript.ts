/**
 * genui 组件的脚本处理（纯字符串层，可单测）
 *
 * 静态档（```genui）默认剥掉组件里的脚本：`<script>` 块与行内事件属性
 * （onclick=…）。展示型组件本来就不需要脚本，剥掉后即使模型写死循环
 * 也影响不到页面；需要脚本的组件用 ```genui-live，由用户点「运行」后才执行。
 *
 * 可运行档再过一道「死循环」清理：模型偶尔会写出 while(true){} 这类
 * 永不结束的循环。iframe 与父页面共享事件循环，一旦卡住，
 * 父层的看门狗定时器同样被阻塞——整个浏览器都会失去响应。
 * 这里在注入前把明显的无限循环改写成有界循环（保留可观察的行为）。
 */

/**
 * 剥掉组件里的脚本：`<script>` 块与行内事件属性（on + 事件名 = "…"）。
 *
 * 事件属性必须紧跟在标签名或空白之后才算「属性」：HTML 里
 * `<svg/onload="x">` 与 `<img src="x"onerror="y">` 都合法，
 * 直接按 `\son[a-z]+=` 匹配会漏掉这两种——事件处理器因此会在
 * 静态档里存活并执行。这里要求 on* 前面是空白、引号或标签边界。
 */
export function stripGenUiScripts(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/(?<=[\s/"'])on[a-z]+\s*=\s*"[^"]*"/gi, '')
    .replace(/(?<=[\s/"'])on[a-z]+\s*=\s*'[^']*'/gi, '')
    .replace(/(?<=[\s/"'])on[a-z]+\s*=\s*[^\s>]+/gi, '');
}

/**
 * 把明显的无限循环改成有界循环（上限 1000 次）。
 *
 * 只处理最常见、危害最大的写法：
 * - `while (true) { … }` / `while(true){…}` / `while (!0) {…}`
 * - `for (;;) { … }`
 *
 * 改写为带计数上限的循环：行为上从「卡死」变成「跑 1000 次后退出」，
 * 不影响正常组件的交互，也不会让父页面失去响应。
 */
export function neutralizeInfiniteLoops(js: string): string {
  if (!js) return js;
  // while (true) { … } → 用计数上限的循环
  let out = js.replace(
    /while\s*\(\s*(?:true|!0|!1|1\s*===\s*1)\s*\)\s*\{/gi,
    'for (let __svtLoop = 0; __svtLoop < 1000; __svtLoop++) {',
  );
  // for (;;) { … } → 带计数上限
  out = out.replace(
    /for\s*\(\s*;\s*;\s*\)\s*\{/g,
    'for (let __svtLoop = 0; __svtLoop < 1000; __svtLoop++) {',
  );
  return out;
}
