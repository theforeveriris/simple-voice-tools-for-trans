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

/** 危险标签：整块丢弃（脚本、框架嵌入、外链资源） */
const DANGEROUS_TAGS = new Set(['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'base', 'form', 'link', 'meta']);

/**
 * 空元素（void）：没有结束标签。
 *
 * 它们的「结束标签」永远找不到——若按普通元素去找结束标签，会一路找到文档末尾，
 * 把后面的正常内容一起吞掉（`<meta charset="utf-8"><p>结果</p>` 里的 <p> 会消失）。
 * 这类标签只丢掉开始标签本身。
 */
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

/** 危险属性：事件处理器与外链加载 */
const EVENT_ATTR = /^on[a-z]+$/i;
const URL_ATTR = /^(?:src|href|action|formaction|data|poster|background|srcset|xlink:href)$/i;

/**
 * 按 HTML 词法逐段扫描，丢弃危险标签与其内容、危险属性。
 *
 * 为什么不能用正则：`<scr<script>ipt>alert(1)</scr<script>ipt>` 这类嵌套
 * 写法，逐个标签正则匹配时前半段被当普通文本、后半段才被匹配，
 * 拼回来就是一个完整的 `<script>` 标签并被执行。
 * 只有按「标签边界」扫描才能保证不产生新的标签。
 */
export function stripGenUiScripts(html: string): string {
  let out = '';
  let i = 0;
  const len = html.length;

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      out += html.slice(i);
      break;
    }
    out += html.slice(i, lt);

    // 注释 / CDATA / doctype：整段跳过（不参与标签构造）
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      const stop = end < 0 ? len : end + 3;
      out += html.slice(lt, stop);
      i = stop;
      continue;
    }
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
      const end = html.indexOf('>', lt);
      const stop = end < 0 ? len : end + 1;
      out += html.slice(lt, stop);
      i = stop;
      continue;
    }

    // 标签名
    const nameMatch = /^<([a-zA-Z][a-zA-Z0-9-]*)/.exec(html.slice(lt));
    if (!nameMatch) {
      // 不是标签（普通文本里的 '<'）：原样输出
      out += '<';
      i = lt + 1;
      continue;
    }
    const tagName = nameMatch[1].toLowerCase();

    // 找标签结束（> 或 />），属性里可能有 '>'，需要跳过引号
    let j = lt + nameMatch[0].length;
    let quote = '';
    let selfClosing = false;
    let tagEnd = -1;
    for (; j < len; j += 1) {
      const ch = html[j];
      if (quote) {
        if (ch === quote) quote = '';
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === '>') {
        tagEnd = j;
        selfClosing = false;
        break;
      }
      if (ch === '/' && html[j + 1] === '>') {
        tagEnd = j + 1;
        selfClosing = true;
        break;
      }
    }
    if (tagEnd < 0) {
      // 没有闭合的 '>'：剩余内容原样输出
      out += html.slice(lt);
      break;
    }

    const attrText = html.slice(lt + nameMatch[0].length, selfClosing ? tagEnd - 1 : tagEnd);
    const attrs = parseAttrs(attrText);

    // 危险标签：连内容一起丢弃（script 的内容是代码，不能留下）
    if (DANGEROUS_TAGS.has(tagName)) {
      if (!selfClosing && !VOID_TAGS.has(tagName)) {
        // findClosingTag 返回「结束标签之后」的位置：整段（含结束标签）丢弃，
        // 避免 </script> 又被当成普通结束标签写回去
        i = findClosingTag(html, tagName, tagEnd + 1);
      } else {
        // 空元素（meta / link / embed…）没有结束标签：只丢开始标签本身
        i = tagEnd + 1;
      }
      continue;
    }

    // 结束标签（</div>）：原样保留（危险标签的结束标签已在上面整段丢弃）
    if (html.startsWith('</', lt)) {
      out += html.slice(lt, tagEnd + 1);
      i = tagEnd + 1;
      continue;
    }

    // 保留标签，但过滤危险属性
    const kept = filterAttrs(attrs);
    out += `<${tagName}${kept ? ' ' + kept : ''}${selfClosing ? ' /' : ''}>`;

    if (selfClosing) {
      i = tagEnd + 1;
      continue;
    }

    // 普通标签：内容照常保留，继续扫描
    i = tagEnd + 1;
  }
  return out;
}

/**
 * 找同名结束标签「之后」的位置（考虑嵌套）。
 *
 * 返回的是结束标签整段之后的下标（找不到返回 -1）——
 * 调用方据此整段丢弃，不会把 </script> 之类又写回去。
 */
function findClosingTag(html: string, tagName: string, from: number): number {
  const openRe = new RegExp(`<${tagName}\\b`, 'gi');
  const closeRe = new RegExp(`</${tagName}\\s*>`, 'gi');
  let depth = 1;
  let pos = from;
  while (pos < html.length) {
    openRe.lastIndex = pos;
    closeRe.lastIndex = pos;
    const nextOpen = openRe.exec(html);
    const nextClose = closeRe.exec(html);
    if (!nextClose) return html.length;
    if (nextOpen && nextOpen.index < nextClose.index) {
      depth += 1;
      pos = nextOpen.index + 1;
      continue;
    }
    depth -= 1;
    if (depth === 0) return nextClose.index + nextClose[0].length;
    pos = nextClose.index + 1;
  }
  return html.length;
}

/**
 * 解析属性串为 [name, value][]（value 已解码）。
 *
 * 源文本里是编码过的（`value="A &amp; B"`），浏览器看到的却是解码后的
 * `A & B`。这里先解码再做安全判断与写回，避免二次转义把内容改坏
 * （`A &amp;amp; B`），也避免编码过的分隔符改变链接含义。
 */
function parseAttrs(attrText: string): [string, string][] {
  const out: [string, string][] = [];
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*("([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText)) !== null) {
    const name = m[1];
    const raw = m[3] ?? m[4] ?? m[5] ?? '';
    out.push([name, decodeEntities(raw)]);
  }
  return out;
}

/** 解码 HTML 实体（属性值里的 &amp; &lt; &quot; &#39; 等） */
function decodeEntities(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, code) => {
      const num = Number(code);
      return Number.isFinite(num) && num >= 0 && num <= 0x10ffff ? String.fromCodePoint(num) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => {
      const num = Number.parseInt(code, 16);
      return Number.isFinite(num) && num >= 0 && num <= 0x10ffff ? String.fromCodePoint(num) : '';
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/** 过滤危险属性，返回可安全写回的属性串 */
function filterAttrs(attrs: [string, string][]): string {
  const parts: string[] = [];
  for (const [rawName, value] of attrs) {
    const name = rawName.toLowerCase();
    // 事件处理器
    if (EVENT_ATTR.test(name)) continue;
    // 外链加载类属性：只允许安全协议
    if (URL_ATTR.test(name)) {
      const trimmed = value.trim();
      if (!isSafeUrl(trimmed)) continue;
      parts.push(`${rawName}="${escapeAttr(value)}"`);
      continue;
    }
    // style 里可能藏 url(javascript:…)：只留不含 url( 的
    if (name === 'style' && /url\s*\(/i.test(value)) continue;
    parts.push(`${rawName}="${escapeAttr(value)}"`);
  }
  return parts.join(' ');
}

/** 判断 URL 是否安全：相对路径 / 锚点 / http(s) / data:图片 / blob: */
function isSafeUrl(value: string): boolean {
  const v = value.trim();
  if (!v) return true;
  // 控制字符（C0 与 DEL）：浏览器解析 URL 时会先去掉它们，
  // 于是 `java&#9;script:` 解码成 `java\tscript:` → 浏览器当作 javascript:。
  // 直接拒掉带控制字符的 URL。
  if (hasControlChars(v)) return false;
  if (v.startsWith('#') || v.startsWith('/')) return true;
  // 有协议时只放行 http(s) 与受限的 data: / blob:
  const proto = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(v);
  if (!proto) {
    // 没有明文协议，但可能百分号编码过（javascript%3Aalert(1)）：
    // 浏览器会解码后再当协议处理，这里按解码后的值再判一次
    const decoded = safeDecode(v);
    if (decoded !== v) return isSafeUrl(decoded);
    return true; // 相对路径
  }
  const scheme = proto[1].toLowerCase();
  if (scheme === 'http' || scheme === 'https') return true;
  if (scheme === 'data') return /^(?:data:image\/|data:audio\/|data:video\/)/i.test(v);
  if (scheme === 'blob') return true;
  return false;
}

/** 尝试百分号解码（失败返回原串） */
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** 是否含 C0 控制字符或 DEL（浏览器解析 URL 时会剥掉它们） */
function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** 属性值转义（防止引号逃逸出属性） */
function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/**
 * 把明显的无限循环改成有界循环（上限 1000 次）。
 *
 * 只处理最常见、危害最大的写法：
 * - `while (true) { … }` / `while(true){…}` / `while (!0) {…}` / `while (1) {…}`
 * - `for (;;) { … }` / `for (;;) x++;` / `for (;;) if (a) b(); else c();`
 *
 * 改写为带计数上限的循环：行为上从「卡死」变成「跑 1000 次后退出」，
 * 不影响正常组件的交互，也不会让父页面失去响应。
 *
 * 关于 while 的大括号要求：不能去掉——`do { … } while (true);` 这种写法
 * 去掉大括号要求后会被改写成语法错误（`do { … } for (...)`）。
 * 无大括号的 while / do…while 需要另一种限幅手段，这里不碰。
 *
 * 关于 for(;;) 的改法：**只替换头部，不动循环体**。
 * 早先的写法把语句体包进大括号（`for (;;) x++;` → `for (…) { x++; }`），
 * 但循环体可能是 `if (a) b(); else c();` ——包大括号会把 else 甩到
 * 闭合括号之后，变成语法错误。替换头部就没有这个问题：
 * `for (;;)` → `for (let __svtLoop = 0; __svtLoop < 1000; __svtLoop++)`。
 */
export function neutralizeInfiniteLoops(js: string): string {
  if (!js) return js;
  // while (true) { … } → 用计数上限的循环
  let out = js.replace(
    /while\s*\(\s*(?:true|!0|!1|1\s*===\s*1|1)\s*\)\s*\{/gi,
    'for (let __svtLoop = 0; __svtLoop < 1000; __svtLoop++) {',
  );
  // for (;;) { … } → 带计数上限（大括号体）
  out = out.replace(
    /for\s*\(\s*;\s*;\s*\)\s*\{/g,
    'for (let __svtLoop = 0; __svtLoop < 1000; __svtLoop++) {',
  );
  // for (;;) <任意循环体> → 只换头部，循环体原样保留。
  // 循环体可能是 if/else 这类复合语句，包大括号会改坏它。
  out = out.replace(
    /for\s*\(\s*;\s*;\s*\)/g,
    'for (let __svtLoop = 0; __svtLoop < 1000; __svtLoop++)',
  );
  return out;
}