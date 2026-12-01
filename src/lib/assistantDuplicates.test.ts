import { describe, it, expect } from 'vitest';
import type { AnalysisRecord } from '@/types';
import {
  duplicateRecordIds,
  findDuplicateGroups,
  isSameRecording,
  resolveKeptRecordId,
  withoutDuplicateRecords,
} from './assistantDuplicates';

/** 造一条记录：只填参与比较的字段 */
function rec(id: string, createdAt: number, over: Partial<AnalysisRecord['stats']> = {}): AnalysisRecord {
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
  };
}

describe('assistantDuplicates', () => {
  it('数据一致的记录判定为重复', () => {
    const a = rec('a', 1000);
    const b = rec('b', 2000);
    expect(isSameRecording(a, b)).toBe(true);
  });

  it('统计量明显不同不算重复', () => {
    const a = rec('a', 1000);
    const b = rec('b', 2000, { medianF0: 220 });
    expect(isSameRecording(a, b)).toBe(false);
  });

  it('时长差太多不算重复（同一时间录两次是合法练习）', () => {
    const a = rec('a', 1000);
    const b = rec('b', 2000, { durationSec: 30 });
    expect(isSameRecording(a, b)).toBe(false);
  });

  it('同一条记录跟自己不算重复', () => {
    const a = rec('a', 1000);
    expect(isSameRecording(a, a)).toBe(false);
  });

  it('找出重复分组并保留最早的一条', () => {
    const records = [rec('c', 3000), rec('a', 1000), rec('b', 2000)];
    const groups = findDuplicateGroups(records);
    expect(groups).toHaveLength(1);
    expect(groups[0].keepId).toBe('a');
    expect(groups[0].ids.sort()).toEqual(['a', 'b', 'c']);
  });

  it('同一份录音存三遍算一个分组', () => {
    const records = [rec('a', 1000), rec('b', 2000), rec('c', 3000)];
    const groups = findDuplicateGroups(records);
    expect(groups).toHaveLength(1);
    expect(groups[0].ids).toHaveLength(3);
  });

  it('没有重复时原样返回', () => {
    const records = [rec('a', 1000, { medianF0: 150 }), rec('b', 2000, { medianF0: 220 })];
    expect(findDuplicateGroups(records)).toHaveLength(0);
    expect(duplicateRecordIds(records).size).toBe(0);
    expect(withoutDuplicateRecords(records)).toHaveLength(2);
  });

  it('默认过滤掉重复记录（保留最早的一条）', () => {
    const records = [rec('a', 1000), rec('b', 2000), rec('c', 3000, { medianF0: 220 })];
    const filtered = withoutDuplicateRecords(records);
    expect(filtered.map((r) => r.id)).toEqual(['a', 'c']);
  });

  it('用户明确要求时可以保留全部重复记录', () => {
    const records = [rec('a', 1000), rec('b', 2000)];
    expect(withoutDuplicateRecords(records, true)).toHaveLength(2);
  });

  it('基线钉在重复副本上时换算成保留的那条', () => {
    const records = [rec('a', 1000), rec('b', 2000)];
    expect(resolveKeptRecordId(records, 'b')).toBe('a');
    // 不是重复记录时原样返回
    expect(resolveKeptRecordId([rec('x', 1)], 'x')).toBe('x');
  });
});
