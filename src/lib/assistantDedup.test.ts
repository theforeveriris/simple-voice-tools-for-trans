import { describe, it, expect } from 'vitest';
import type { AnalysisRecord } from '@/types';
import { pickRepresentatives } from './assistantDedup';

function rec(id: string, createdAt: number, over: Partial<AnalysisRecord['stats']> = {}, mode?: AnalysisRecord['mode']): AnalysisRecord {
  return {
    id,
    createdAt,
    durationSec: 10,
    sampleHz: 30,
    series: { t: [], f0: [], rmsDb: [], f1: [], f2: [] },
    stats: {
      durationSec: 10,
      sampleHz: 30,
      totalSamples: 300,
      voicedSamples: 280,
      avgF0: 165,
      medianF0: 165,
      minF0: 120,
      maxF0: 210,
      p10F0: 140,
      p90F0: 195,
      stdF0: 18,
      malePct: 10,
      femalePct: 60,
      transitionPct: 30,
      avgF1: 500,
      avgF2: 1500,
      f1Range: null,
      f2Range: null,
      avgDb: -20,
      peakDb: -3,
      ...over,
    },
    ...(mode ? { mode } : {}),
  };
}

const all = () => true;

describe('pickRepresentatives', () => {
  it('每个分组只留一条（保留最早的那条）', () => {
    const records = [rec('a', 1000), rec('b', 2000)];
    const out = pickRepresentatives(records, all);
    expect(out.records.map((r) => r.id)).toEqual(['a']);
    expect(out.excludedIds).toEqual(['b']);
  });

  it('保留的那条不在范围内时，用范围内的那条', () => {
    // keeper 在 1 月，副本在 11 月；只看 11 月
    const records = [rec('old', Date.UTC(2026, 0, 1)), rec('new', Date.UTC(2026, 10, 1))];
    const out = pickRepresentatives(records, (r) => r.createdAt >= Date.UTC(2026, 10, 1));
    expect(out.records.map((r) => r.id)).toEqual(['new']);
    // 范围内只有一条，它被保留了 → 没有被排除的
    expect(out.excludedIds).toEqual([]);
  });

  it('范围内两条都在时只留一条，被去掉的那条算「排除」', () => {
    const records = [rec('a', 1000), rec('b', 2000)];
    const out = pickRepresentatives(records, all);
    expect(out.records).toHaveLength(1);
    expect(out.excludedIds).toHaveLength(1);
  });

  it('范围内一条都没有时这个分组不出现', () => {
    const records = [rec('a', 1000), rec('b', 2000)];
    const out = pickRepresentatives(records, () => false);
    expect(out.records).toHaveLength(0);
    expect(out.excludedIds).toHaveLength(0);
  });

  it('不是重复的记录全部保留', () => {
    const records = [
      rec('a', 1000, { medianF0: 150 }),
      rec('b', 2000, { medianF0: 220 }),
      rec('c', 3000, { medianF0: 190 }),
    ];
    const out = pickRepresentatives(records, all);
    expect(out.records).toHaveLength(3);
    expect(out.excludedIds).toHaveLength(0);
  });

  it('同一条不会被选两次（换算后可能重复出现）', () => {
    const records = [rec('a', 1000), rec('b', 2000), rec('c', 3000, { medianF0: 220 })];
    const out = pickRepresentatives(records, all);
    const ids = out.records.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
