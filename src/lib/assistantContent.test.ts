import { describe, it, expect } from 'vitest';
import { renderAssistantMessage } from './assistantContent';

describe('renderAssistantMessage', () => {
  it('纯文本走 Markdown', () => {
    expect(renderAssistantMessage('你好')).toEqual([{ type: 'md', content: '你好' }]);
  });

  it('拆出 genui 围栏并保留前后文本', () => {
    const parts = renderAssistantMessage('前\n```genui\n<div>hi</div>\n```\n后');
    expect(parts.map((p) => p.type)).toEqual(['md', 'genui', 'md']);
    expect(parts[1]).toEqual({ type: 'genui', content: '<div>hi</div>' });
    expect(parts[0].type === 'md' && parts[0].content).toContain('前');
    expect(parts[2].type === 'md' && parts[2].content).toContain('后');
  });

  it('围栏语言大小写不敏感', () => {
    const parts = renderAssistantMessage('```GenUI\n<b>x</b>\n```');
    expect(parts).toEqual([{ type: 'genui', content: '<b>x</b>' }]);
  });

  it('保留 record:// 图表引用', () => {
    const parts = renderAssistantMessage('看这张\n![F0](record://rec-1/pitch)\n完');
    expect(parts.some((p) => p.type === 'img' && p.recordId === 'rec-1' && p.kind === 'pitch')).toBe(true);
  });

  it('保留 trend:// 与 compare:// 图表引用', () => {
    const trend = renderAssistantMessage('![最近五次](trend://f0/last:5)');
    expect(trend[0]).toMatchObject({ type: 'img', trend: { metric: 'f0', lastN: 5 } });

    const compare = renderAssistantMessage('![对比](compare://a-1,b-2/formant)');
    expect(compare[0]).toMatchObject({ type: 'img', compare: { a: 'a-1', b: 'b-2', kind: 'formant' } });
  });

  it('新增的趋势指标（f1 / f2 / jitter / shimmer / hnr / inTarget / duration）都能解析', () => {
    for (const metric of ['f1', 'f2', 'jitter', 'shimmer', 'hnr', 'inTarget', 'duration']) {
      const parts = renderAssistantMessage(`![趋势](trend://${metric}/last:6)`);
      expect(parts[0].type === 'img' && parts[0].trend?.metric).toBe(metric);
    }
  });

  it('非法 trend 指标保留为图表占位而不会被当成正文', () => {
    const parts = renderAssistantMessage('![趋势](trend://bogus/last:8)');
    expect(parts[0].type).toBe('img');
    if (parts[0].type === 'img') expect(parts[0].chartError).toBe('unknown-metric');
  });

  it('genui 内部的 record:// 不再拆成图表', () => {
    const parts = renderAssistantMessage('```genui\n<div>![x](record://rec-1/pitch)</div>\n```');
    expect(parts).toHaveLength(1);
    expect(parts[0].type).toBe('genui');
    if (parts[0].type === 'genui') expect(parts[0].content).toContain('record://rec-1/pitch');
  });

  it('流式输出中未闭合的围栏返回 pending', () => {
    const parts = renderAssistantMessage('说明\n```genui\n<div>半截');
    expect(parts.map((p) => p.type)).toEqual(['md', 'genui-pending']);
  });

  it('多个 genui 块按顺序拆开', () => {
    const parts = renderAssistantMessage('A\n```genui\n<b>1</b>\n```\nB\n```genui\n<i>2</i>\n```\nC');
    expect(parts.map((p) => p.type)).toEqual(['md', 'genui', 'md', 'genui', 'md']);
  });

  it('genui-live 围栏标记为可运行档', () => {
    const parts = renderAssistantMessage('```genui-live\n<div>x</div>\n```');
    expect(parts).toEqual([{ type: 'genui', content: '<div>x</div>', live: true }]);
  });

  it('普通 genui 不是可运行档', () => {
    const parts = renderAssistantMessage('```genui\n<div>x</div>\n```');
    expect(parts[0]).toEqual({ type: 'genui', content: '<div>x</div>' });
  });

  it('genui-live 大小写不敏感', () => {
    const parts = renderAssistantMessage('```GenUI-Live\n<div>x</div>\n```');
    expect(parts[0]).toMatchObject({ type: 'genui', live: true });
  });

  it('流式输出中未闭合的 genui-live 也返回 pending', () => {
    const parts = renderAssistantMessage('说明\n```genui-live\n<div>半截');
    expect(parts.map((p) => p.type)).toEqual(['md', 'genui-pending']);
  });

  it('定稿后未闭合的围栏降级为正文加提示', () => {
    const parts = renderAssistantMessage('说明\n```genui\n<div>半截', {
      final: true,
      brokenNotice: '截断了',
    });
    expect(parts.map((p) => p.type)).toEqual(['md', 'md', 'genui-broken']);
    const broken = parts[parts.length - 1];
    expect(broken.type === 'genui-broken' && broken.notice).toBe('截断了');
    expect(broken.type === 'genui-broken' && broken.content).toContain('<div>半截');
  });

  it('定稿后已闭合的围栏仍是正常组件', () => {
    const parts = renderAssistantMessage('```genui\n<div>ok</div>\n```', { final: true });
    expect(parts).toEqual([{ type: 'genui', content: '<div>ok</div>' }]);
  });

  it('解析 widget 围栏为结构化组件', () => {
    const parts = renderAssistantMessage('前\n```widget\n{"type":"note","note":{"text":"hi"}}\n```\n后');
    expect(parts.map((p) => p.type)).toEqual(['md', 'widget', 'md']);
    const widget = parts[1];
    expect(widget.type === 'widget' && widget.widget.type).toBe('note');
  });

  it('非法 widget 围栏降级为普通文本', () => {
    const parts = renderAssistantMessage('```widget\n{"type":"iframe"}\n```');
    expect(parts.every((p) => p.type === 'md')).toBe(true);
  });

  it('widget 与 genui 混排时各自解析', () => {
    const parts = renderAssistantMessage(
      '```widget\n{"type":"note","note":{"text":"a"}}\n```\n```genui\n<b>b</b>\n```',
    );
    expect(parts.map((p) => p.type)).toEqual(['widget', 'genui']);
  });
});
