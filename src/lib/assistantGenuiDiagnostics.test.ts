import { describe, it, expect } from 'vitest';
import {
  EMPTY_GENUI_DIAGNOSTICS,
  averageChars,
  failureRate,
  mergeDiagnostics,
} from './assistantGenuiDiagnostics';

describe('mergeDiagnostics', () => {
  it('累加渲染数与体积', () => {
    const next = mergeDiagnostics(
      { ...EMPTY_GENUI_DIAGNOSTICS, rendered: 2, totalChars: 100 },
      { rendered: 1, totalChars: 50, maxChars: 60 },
    );
    expect(next.rendered).toBe(3);
    expect(next.totalChars).toBe(150);
    expect(next.maxChars).toBe(60);
  });

  it('失败数累加，体积峰值只增不减', () => {
    const next = mergeDiagnostics(
      { ...EMPTY_GENUI_DIAGNOSTICS, failed: 1, maxChars: 500 },
      { failed: 2, maxChars: 100 },
    );
    expect(next.failed).toBe(3);
    expect(next.maxChars).toBe(500);
  });

  it('主题同步次数累加', () => {
    const next = mergeDiagnostics({ ...EMPTY_GENUI_DIAGNOSTICS }, { themeResyncs: 3 });
    expect(next.themeResyncs).toBe(3);
  });
});

describe('failureRate', () => {
  it('没有样本时为 0', () => {
    expect(failureRate(EMPTY_GENUI_DIAGNOSTICS)).toBe(0);
  });

  it('按失败数 / 总数计算', () => {
    expect(failureRate({ ...EMPTY_GENUI_DIAGNOSTICS, rendered: 9, failed: 1 })).toBeCloseTo(0.1);
  });
});

describe('averageChars', () => {
  it('没有样本时为 0', () => {
    expect(averageChars(EMPTY_GENUI_DIAGNOSTICS)).toBe(0);
  });

  it('按渲染数求平均', () => {
    expect(averageChars({ ...EMPTY_GENUI_DIAGNOSTICS, rendered: 2, totalChars: 100 })).toBe(50);
  });
});
