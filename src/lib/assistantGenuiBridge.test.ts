import { describe, it, expect } from 'vitest';
import { parseGenUiActionIntent } from './assistantGenuiBridge';

describe('parseGenUiActionIntent', () => {
  it('解析白名单内的动作', () => {
    const intent = parseGenUiActionIntent({ kind: 'setTarget', args: { min: 120, max: 220 } });
    expect(intent).toEqual({ kind: 'setTarget', args: { min: 120, max: 220 } });
  });

  it('拒绝白名单外的动作', () => {
    expect(parseGenUiActionIntent({ kind: 'deleteAll', args: {} })).toBeNull();
    expect(parseGenUiActionIntent({ kind: 'export', args: {} })).toBeNull();
  });

  it('拒绝非法载荷', () => {
    expect(parseGenUiActionIntent(null)).toBeNull();
    expect(parseGenUiActionIntent('setTarget')).toBeNull();
    expect(parseGenUiActionIntent([1, 2])).toBeNull();
    expect(parseGenUiActionIntent({})).toBeNull();
  });

  it('只保留标量参数，丢掉嵌套对象', () => {
    const intent = parseGenUiActionIntent({
      kind: 'setTarget',
      args: { min: 120, max: 220, nested: { a: 1 }, flag: true, name: 'x' },
    });
    expect(intent?.args).toEqual({ min: 120, max: 220, flag: true, name: 'x' });
  });

  it('args 缺失时返回空参数', () => {
    expect(parseGenUiActionIntent({ kind: 'open' })).toEqual({ kind: 'open', args: {} });
  });
});
