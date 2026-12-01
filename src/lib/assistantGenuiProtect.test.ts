import { describe, it, expect } from 'vitest';
import { protectGenuiBlocks, restoreGenuiBlocks } from './assistantGenuiProtect';

describe('protectGenuiBlocks / restoreGenuiBlocks', () => {
  it('抽出闭合围栏，正文里只剩占位符', () => {
    const reply = '前\n```genui\n<div>120 Hz</div>\n```\n后';
    const { text, blocks } = protectGenuiBlocks(reply);
    expect(text).not.toContain('<div>');
    expect(text).not.toContain('```genui');
    expect(text).toContain('前');
    expect(text).toContain('后');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toContain('<div>120 Hz</div>');
  });

  it('还原后内容与原文一致', () => {
    const reply = '前\n```genui\n<div>x</div>\n```\n中\n```genui-live\n<b>y</b>\n```\n后';
    const { text, blocks } = protectGenuiBlocks(reply);
    expect(restoreGenuiBlocks(text, blocks)).toBe(reply);
  });

  it('未闭合围栏也会被保护', () => {
    const reply = '说明\n```genui\n<div>半截';
    const { text, blocks } = protectGenuiBlocks(reply);
    expect(text).not.toContain('```genui');
    expect(blocks).toHaveLength(1);
    expect(restoreGenuiBlocks(text, blocks)).toBe(reply);
  });

  it('占位符被模型删掉时组件不会彻底丢失', () => {
    const { blocks } = protectGenuiBlocks('a\n```genui\n<div>x</div>\n```');
    const restored = restoreGenuiBlocks('a（模型重写后没有占位符）', blocks);
    expect(restored).toContain('<div>x</div>');
  });

  it('没有围栏时原样返回', () => {
    const reply = '普通回答 150 Hz';
    const { text, blocks } = protectGenuiBlocks(reply);
    expect(text).toBe(reply);
    expect(blocks).toHaveLength(0);
    expect(restoreGenuiBlocks(text, blocks)).toBe(reply);
  });
});
