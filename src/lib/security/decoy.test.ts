import { describe, expect, it } from 'vitest';
import {
  MAX_DECOY_ITEMS,
  MAX_DECOY_ITEM_CHARS,
  decoyDefaultItems,
  decoyLedgerAmount,
  normalizeDecoyLook,
  stableHash,
} from './decoy';

describe('normalizeDecoyLook', () => {
  it('非对象返回 null（按未配置处理）', () => {
    expect(normalizeDecoyLook(null)).toBeNull();
    expect(normalizeDecoyLook(undefined)).toBeNull();
    expect(normalizeDecoyLook('x')).toBeNull();
  });

  it('未知模板回退 voice，文本裁剪、条目去空并过滤非字符串', () => {
    const look = normalizeDecoyLook({
      template: 'hack',
      title: `  ${'x'.repeat(80)}  `,
      subtitle: 'y'.repeat(80),
      items: ['  a  ', '', 42, 'b'],
    });
    expect(look?.template).toBe('voice');
    expect(look?.title.length).toBe(40);
    expect(look?.subtitle.length).toBe(60);
    expect(look?.items).toEqual(['a', 'b']);
  });

  it('条目限制数量与单条长度', () => {
    const look = normalizeDecoyLook({
      template: 'notes',
      items: Array.from({ length: 20 }, (_, i) => `item-${i}-${'z'.repeat(100)}`),
    });
    expect(look?.items.length).toBe(MAX_DECOY_ITEMS);
    expect(look?.items.every((item) => item.length === MAX_DECOY_ITEM_CHARS)).toBe(true);
  });

  it('保留合法模板与自定义文案', () => {
    const look = normalizeDecoyLook({
      template: 'ledger',
      title: '账本',
      subtitle: '本月',
      items: ['咖啡'],
    });
    expect(look).toEqual({ template: 'ledger', title: '账本', subtitle: '本月', items: ['咖啡'] });
  });
});

describe('decoy 伪数据', () => {
  it('stableHash 对同一文本稳定', () => {
    expect(stableHash('咖啡')).toBe(stableHash('咖啡'));
    expect(stableHash('咖啡')).not.toBe(stableHash('地铁'));
  });

  it('伪金额落在合理区间且按文本稳定', () => {
    for (const text of ['早餐', '地铁', '超市', 'coffee', '']) {
      const amount = decoyLedgerAmount(text);
      expect(amount).toBeGreaterThanOrEqual(8);
      expect(amount).toBeLessThan(300);
      expect(decoyLedgerAmount(text)).toBe(amount);
    }
  });

  it('模板默认条目非空（依赖 zh-CN 词典）', () => {
    expect(decoyDefaultItems('notes').length).toBeGreaterThan(0);
    expect(decoyDefaultItems('tasks').length).toBeGreaterThan(0);
    expect(decoyDefaultItems('ledger').length).toBeGreaterThan(0);
    expect(decoyDefaultItems('voice')).toEqual([]);
  });
});
