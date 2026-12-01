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

  it('不影响正常循环', () => {
    const js = 'for (let i = 0; i < 10; i++) { x(i); }';
    expect(neutralizeInfiniteLoops(js)).toBe(js);
  });

  it('不影响普通 while 条件', () => {
    const js = 'while (i < 10) { x(); i++; }';
    expect(neutralizeInfiniteLoops(js)).toBe(js);
  });

  it('空脚本原样返回', () => {
    expect(neutralizeInfiniteLoops('')).toBe('');
  });
});
