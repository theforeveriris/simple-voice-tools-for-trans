import { describe, it, expect } from 'vitest';
import { parseWidget, parseWidgetText } from './assistantWidgets';

describe('parseWidget', () => {
  it('解析 metrics', () => {
    const widget = parseWidget({
      type: 'metrics',
      title: '本周',
      metrics: [
        { label: '平均 F0', value: '168', unit: 'Hz' },
        { label: '靶标命中', value: '72', unit: '%', emphasis: true },
      ],
    });
    expect(widget?.type).toBe('metrics');
    expect(widget?.title).toBe('本周');
    expect(widget?.metrics).toHaveLength(2);
    expect(widget?.metrics?.[1].emphasis).toBe(true);
  });

  it('解析 slider 并把越界的初值夹回区间', () => {
    const widget = parseWidget({ type: 'slider', slider: { min: 100, max: 200, value: 999, step: 5 } });
    expect(widget?.slider?.value).toBe(200);
    expect(widget?.slider?.step).toBe(5);
  });

  it('slider 的 max <= min 时判为非法', () => {
    expect(parseWidget({ type: 'slider', slider: { min: 200, max: 100 } })).toBeNull();
  });

  it('解析 switch', () => {
    const widget = parseWidget({ type: 'switch', switch: { checked: true, label: '自动提醒' } });
    expect(widget?.switch?.checked).toBe(true);
    expect(widget?.switch?.label).toBe('自动提醒');
  });

  it('解析 segmented 并把非法 value 换成第一个选项', () => {
    const widget = parseWidget({
      type: 'segmented',
      segmented: { options: [{ id: 'a', label: '甲' }, { id: 'b', label: '乙' }], value: 'zzz' },
    });
    expect(widget?.segmented?.value).toBe('a');
    expect(widget?.segmented?.options).toHaveLength(2);
  });

  it('解析 table 并补齐缺列', () => {
    const widget = parseWidget({
      type: 'table',
      table: { columns: ['日期', 'F0', '命中'], rows: [['2026-01-02', '165']] },
    });
    expect(widget?.table?.rows[0]).toEqual(['2026-01-02', '165', '']);
  });

  it('解析 note 与语气', () => {
    expect(parseWidget({ type: 'note', note: { text: '注意', tone: 'warning' } })?.note?.tone).toBe('warning');
    expect(parseWidget({ type: 'note', note: { text: '注意' } })?.note?.tone).toBe('neutral');
    expect(parseWidget({ type: 'note', note: { tone: 'warning' } })).toBeNull();
  });

  it('未知 type 判为非法', () => {
    expect(parseWidget({ type: 'iframe' })).toBeNull();
    expect(parseWidget({})).toBeNull();
    expect(parseWidget(null)).toBeNull();
    expect(parseWidget([1, 2])).toBeNull();
  });

  it('裁剪超长字段', () => {
    const widget = parseWidget({
      type: 'metrics',
      title: 'x'.repeat(200),
      metrics: Array.from({ length: 20 }, (_, i) => ({ label: `L${i}`, value: '1' })),
    });
    expect(widget?.title?.length).toBe(60);
    expect(widget?.metrics?.length).toBe(8);
  });
});

describe('parseWidgetText', () => {
  it('解析纯 JSON', () => {
    const widget = parseWidgetText('{"type":"note","note":{"text":"hi"}}');
    expect(widget?.type).toBe('note');
  });

  it('从前后带说明文字的文本里抠出 JSON', () => {
    const widget = parseWidgetText('好的，这是组件：\n{"type":"note","note":{"text":"hi"}}\n希望有用');
    expect(widget?.type).toBe('note');
  });

  it('JSON 里含大括号字符串时仍能正确配对', () => {
    const widget = parseWidgetText('{"type":"note","note":{"text":"用 { } 包裹"}}');
    expect(widget?.note?.text).toBe('用 { } 包裹');
  });

  it('空串与非法内容返回 null', () => {
    expect(parseWidgetText('')).toBeNull();
    expect(parseWidgetText('随便一段话')).toBeNull();
    expect(parseWidgetText('{"type":"unknown"}')).toBeNull();
  });
});
