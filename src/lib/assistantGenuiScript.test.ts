import { describe, it, expect } from 'vitest';
import { stripGenUiScripts, neutralizeInfiniteLoops } from './assistantGenuiScript';

describe('stripGenUiScripts', () => {
  it('剥掉 script 块', () => {
    const html = '<div>hi</div><script>while(true){}</script><p>tail</p>';
    const out = stripGenUiScripts(html);
    expect(out).not.toContain('script');
    expect(out).not.toContain('while(true)');
    expect(out).toContain('<div>hi</div>');
    expect(out).toContain('<p>tail</p>');
  });

  it('剥掉自闭合与未闭合的 script 标签', () => {
    expect(stripGenUiScripts('<script src="x.js"></script>ok')).not.toContain('script');
    expect(stripGenUiScripts('<script>bad')).not.toContain('script');
  });

  it('剥掉双引号 / 单引号 / 无引号的行内事件属性', () => {
    expect(stripGenUiScripts('<button onclick="doIt()">x</button>')).not.toContain('onclick');
    expect(stripGenUiScripts("<button onmouseover='doIt()'>x</button>")).not.toContain('onmouseover');
    expect(stripGenUiScripts('<button onclick=doIt()>x</button>')).not.toContain('onclick');
  });

  it('保留非事件属性与内容', () => {
    const html = '<input type="range" value="3" data-on="x">';
    const out = stripGenUiScripts(html);
    expect(out).toContain('type="range"');
    expect(out).toContain('value="3"');
  });

  it('剥掉紧跟标签名的斜杠写法（<svg/onload=…>）', () => {
    const out = stripGenUiScripts('<svg/onload="alert(1)"></svg>');
    expect(out).not.toContain('onload');
  });

  it('剥掉紧跟其他属性、无空格的事件属性（<img src="x"onerror=…>）', () => {
    const out = stripGenUiScripts('<img src="x"onerror="alert(1)">');
    expect(out).not.toContain('onerror');
    expect(out).toContain('src="x"');
  });

  it('嵌套的 script 标签不会拼出新的脚本标签', () => {
    // 逐个标签正则匹配时，前半段被当普通文本、后半段才被匹配，
    // 拼回来就是一个完整的 <script> 并被执行。
    // 词法扫描保证输出里不可能再出现 script 标签（剩余文本是惰性的）。
    const out = stripGenUiScripts('<scr<script>ipt>alert(1)</scr<script>ipt>');
    expect(out).not.toMatch(/<script/i);
    // 也不该留下任何能执行的事件处理器
    expect(out).not.toMatch(/\son[a-z]+\s*=/i);
  });

  it('嵌套变体同样不产生脚本标签', () => {
    for (const html of [
      '<scr<script>ipt>alert(1)</scr<script>ipt>',
      '<<script>script>alert(1)<</script>/script>',
      '<scr</script>ipt>alert(1)</scr</script>ipt>',
    ]) {
      expect(stripGenUiScripts(html)).not.toMatch(/<script[^>]*>[^<]*alert/i);
    }
  });

  it('丢掉 iframe / object / embed 等嵌入标签', () => {
    expect(stripGenUiScripts('<iframe src="https://x"></iframe>ok')).not.toContain('iframe');
    expect(stripGenUiScripts('<object data="x"></object>ok')).not.toContain('object');
    expect(stripGenUiScripts('<embed src="x">ok')).not.toContain('embed');
  });

  it('丢掉 javascript: 协议的链接', () => {
    const out = stripGenUiScripts('<a href="javascript:alert(1)">x</a>');
    expect(out).not.toContain('javascript:');
  });

  it('保留 http(s) 链接与锚点', () => {
    expect(stripGenUiScripts('<a href="https://example.com">x</a>')).toContain('https://example.com');
    expect(stripGenUiScripts('<a href="#top">x</a>')).toContain('#top');
  });

  it('保留普通标签与文本', () => {
    const out = stripGenUiScripts('<div class="a"><p>hello <b>world</b></p></div>');
    expect(out).toContain('class="a"');
    expect(out).toContain('hello');
    expect(out).toContain('<b>world</b>');
  });

  it('空元素（meta / link / embed）只丢开始标签，不吞掉后面的内容', () => {
    const out = stripGenUiScripts('<meta charset="utf-8"><p>Result</p>');
    expect(out).not.toContain('meta');
    expect(out).toContain('<p>Result</p>');
  });

  it('属性值解码后只转义一次（不二次编码）', () => {
    const out = stripGenUiScripts('<input value="A &amp; B">');
    expect(out).toContain('value="A &amp; B"');
    expect(out).not.toContain('&amp;amp;');
  });

  it('链接里的编码分隔符按解码后的值判断安全', () => {
    // javascript%3Aalert(1) 解码后是 javascript: → 必须丢掉
    const out = stripGenUiScripts('<a href="javascript%3Aalert(1)">x</a>');
    expect(out).not.toContain('href');
  });

  it('保留编码过的普通链接', () => {
    const out = stripGenUiScripts('<a href="https://example.com/?a=1&amp;b=2">x</a>');
    expect(out).toContain('href="https://example.com/?a=1&amp;b=2"');
    expect(out).not.toContain('&amp;amp;');
  });

  it('拒掉用控制字符伪装的协议（java&#9;script:）', () => {
    // 浏览器解析 URL 时会先去掉 tab / 换行，java\tscript: 就成了 javascript:
    const out = stripGenUiScripts('<a href="java&#9;script:alert(1)">x</a>');
    expect(out).not.toContain('href');
  });

  it('拒掉 SVG 里的 xlink:href 伪协议', () => {
    const out = stripGenUiScripts(
      '<svg><a xlink:href="java&#9;script:document.body.dataset.x=1"><text y="20">Open</text></a></svg>',
    );
    expect(out).not.toContain('xlink:href');
    expect(out).toContain('<text y="20">Open</text>');
  });

  it('保留 SVG 的正常 xlink:href', () => {
    const out = stripGenUiScripts('<svg><a xlink:href="https://example.com/x"><text>x</text></a></svg>');
    expect(out).toContain('xlink:href="https://example.com/x"');
  });
});

describe('neutralizeInfiniteLoops', () => {
  it('把 while(true) 改成有界循环', () => {
    const out = neutralizeInfiniteLoops('while (true) { doIt(); }');
    expect(out).not.toContain('while (true)');
    expect(out).toContain('__svtLoop < 1000');
  });

  it('紧凑写法也能处理', () => {
    const out = neutralizeInfiniteLoops('while(true){x()}');
    expect(out).not.toContain('while(true)');
    expect(out).toContain('__svtLoop < 1000');
  });

  it('for(;;) 改成有界循环', () => {
    const out = neutralizeInfiniteLoops('for (;;) { x(); }');
    expect(out).not.toContain('for (;;)');
    expect(out).toContain('__svtLoop < 1000');
  });

  it('while(1) 也能处理', () => {
    const out = neutralizeInfiniteLoops('while (1) { doIt(); }');
    expect(out).not.toContain('while (1)');
    expect(out).toContain('__svtLoop < 1000');
  });

  it('for(;;) 不带大括号也能处理', () => {
    const out = neutralizeInfiniteLoops('for (;;) x++;');
    expect(out).not.toContain('for (;;)');
    expect(out).toContain('__svtLoop < 1000');
  });

  it('for(;;) 的 if/else 循环体不被改坏', () => {
    // 早先的改法把循环体包进大括号，else 就被甩到了闭合括号之后
    const js = 'for (;;) if (ready) tick(); else wait();';
    const out = neutralizeInfiniteLoops(js);
    expect(out).not.toContain('for (;;)');
    expect(out).toContain('__svtLoop < 1000');
    // 循环体原样保留：if 与 else 都还在，且顺序不变
    expect(out).toContain('if (ready) tick(); else wait();');
    // 不能出现「包了一层大括号」的痕迹
    expect(out).not.toContain('{ if (ready) tick();');
  });

  it('for(;;) 的复合语句循环体不被改坏', () => {
    const js = 'for (;;) { if (a) b(); else c(); }';
    const out = neutralizeInfiniteLoops(js);
    expect(out).toContain('if (a) b(); else c();');
  });

  it('do…while 不被改坏（while 的大括号要求不能去掉）', () => {
    const js = 'do { x(); } while (true);';
    const out = neutralizeInfiniteLoops(js);
    // 改写后仍然是合法语法：do 的循环体还在
    expect(out).toContain('do {');
    expect(out).not.toContain('do { x(); } for');
  });

  it('不影响正常循环', () => {
    const js = 'for (let i = 0; i < 10; i++) { x(i); }';
    expect(neutralizeInfiniteLoops(js)).toBe(js);
  });

  it('不影响普通 while 条件', () => {
    const js = 'while (i < 10) { x(); i++; }';
    expect(neutralizeInfiniteLoops(js)).toBe(js);
  });

  it('不影响有初始化语句的 for', () => {
    const js = 'for (let i = 0; i < 10; i++) x(i);';
    expect(neutralizeInfiniteLoops(js)).toBe(js);
  });

  it('空脚本原样返回', () => {
    expect(neutralizeInfiniteLoops('')).toBe('');
  });
});
