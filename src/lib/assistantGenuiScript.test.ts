import { describe, it, expect } from 'vitest';
import { stripGenUiScripts } from './assistantGenuiScript';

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
});
