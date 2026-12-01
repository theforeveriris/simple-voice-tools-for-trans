import { describe, it, expect } from 'vitest';
import type { AnalysisRecord } from '@/types';
import {
  countDuplicatesInScope,
  duplicateRecordIds,
  findDuplicateGroups,
  isSameRecording,
  keeperMap,
  resolveKeptRecordId,
  withoutDuplicateRecords,
} from './assistantDuplicates';

/** 造一条记录：只填参与比较的字段 */
function rec(id: string, createdAt: number, over: Partial<AnalysisRecord['stats']> = {}, over2: Partial<AnalysisRecord> = {}): AnalysisRecord {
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
    ...over2,
  };
}

/** 造一条带序列的记录：f0 用来做指纹 */
function recWithSeries(id: string, createdAt: number, f0: number[]): AnalysisRecord {
  const base = rec(id, createdAt);
  base.series = {
    t: f0.map((_, i) => i * 0.1),
    f0,
    rmsDb: f0.map(() => -20),
    f1: f0.map(() => 500),
    f2: f0.map(() => 1500),
  };
  return base;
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

  it('测试模式不同的记录不算重复', () => {
    const a = rec('a', 1000, {}, { mode: 'reading' });
    const b = rec('b', 2000, {}, { mode: 'sustained' });
    expect(isSameRecording(a, b)).toBe(false);
    // 旧记录没有 mode 字段，按 reading 处理
    const c = rec('c', 3000);
    const d = rec('d', 4000, {}, { mode: 'reading' });
    expect(isSameRecording(c, d)).toBe(true);
  });

  it('序列不同的两条记录不算重复（统计量一样也不行）', () => {
    // 统计量完全相同，但序列不同 → 两次独立练习，不是同一份录音
    const a = recWithSeries('a', 1000, [100, 110, 120, 130, 140, 150, 160, 170, 180, 190]);
    const b = recWithSeries('b', 2000, [200, 210, 220, 230, 240, 250, 260, 270, 280, 290]);
    expect(isSameRecording(a, b)).toBe(false);
  });

  it('序列相同的两条记录算重复', () => {
    const a = recWithSeries('a', 1000, [100, 110, 120, 130, 140, 150, 160, 170, 180, 190]);
    const b = recWithSeries('b', 2000, [100, 110, 120, 130, 140, 150, 160, 170, 180, 190]);
    expect(isSameRecording(a, b)).toBe(true);
  });

  it('采样点之间的差异也能看出来（指纹比的是整条曲线）', () => {
    // 只在中间几个点上有差异：取 8 个采样点会漏掉其中一部分，
    // 比整条曲线就能看出来是两次不同的录音
    const a = recWithSeries('a', 1000, [100, 110, 120, 130, 140, 150, 160, 170, 180, 190]);
    const b = recWithSeries('b', 2000, [100, 110, 120, 999, 140, 150, 160, 170, 180, 190]);
    expect(isSameRecording(a, b)).toBe(false);
  });

  it('序列很短时也不靠统计量硬判：曲线不同就不是同一份', () => {
    // 少于 8 个点的旧记录：指纹仍然生效
    const a = recWithSeries('a', 1000, [100, 110]);
    const b = recWithSeries('b', 2000, [100, 999]);
    expect(isSameRecording(a, b)).toBe(false);
    // 完全一致才算同一份
    const c = recWithSeries('c', 3000, [100, 110]);
    expect(isSameRecording(a, c)).toBe(true);
  });

  it('只有一边有序列时不敢下结论：保留两条', () => {
    // 一条有序列、一条没有（旧记录）：无法用序列证明是同一份，
    // 统计量一样也只是「像」——宁可两条都留着
    const a = recWithSeries('a', 1000, [100, 110, 120, 130]);
    const b = rec('b', 2000);
    expect(isSameRecording(a, b)).toBe(false);
  });

  it('两边都没有序列时靠统计量判定（保守口径）', () => {
    const a = rec('a', 1000);
    const b = rec('b', 2000);
    expect(isSameRecording(a, b)).toBe(true);
  });

  it('嗓音质量的差异能区分两次独立练习', () => {
    // Jitter 差 1.2% —— 超过容差，两次不同的练习
    const a = rec('a', 1000, { jitterPct: 1.0 });
    const b = rec('b', 2000, { jitterPct: 2.2 });
    expect(isSameRecording(a, b)).toBe(false);
  });

  it('统计落在范围内的重复记录数', () => {
    const records = [
      rec('a', 1000, {}, { mode: 'reading' }),
      rec('b', 2000, {}, { mode: 'reading' }),
      rec('c', 3000, {}, { mode: 'sustained' }),
      rec('d', 4000, {}, { mode: 'sustained' }),
    ];
    const dupes = duplicateRecordIds(records);
    // b 是 a 的副本，d 是 c 的副本
    expect(dupes.has('b')).toBe(true);
    expect(dupes.has('d')).toBe(true);
    // 只数朗读范围内的：1 条
    expect(countDuplicatesInScope(records, dupes, { mode: 'reading' })).toBe(1);
    expect(countDuplicatesInScope(records, dupes, { mode: 'sustained' })).toBe(1);
    expect(countDuplicatesInScope(records, dupes, {})).toBe(2);
  });

  it('时长差在容差内的两条也能归到一组（分桶不能拆散可接受的配对）', () => {
    // 10.0s 与 10.1s：判定允许 0.15s 的时长差，
    // 如果分桶按时长取整，这两条会被分到不同的桶里，永远比不到
    const a = rec('a', 1000, { durationSec: 10 });
    const b = rec('b', 2000, { durationSec: 10.1 });
    expect(isSameRecording(a, b)).toBe(true);
    const groups = findDuplicateGroups([a, b]);
    expect(groups).toHaveLength(1);
    expect(groups[0].ids.sort()).toEqual(['a', 'b']);
  });

  it('中位音高差在容差内的两条也能归到一组', () => {
    const a = rec('a', 1000, { medianF0: 165 });
    const b = rec('b', 2000, { medianF0: 167 });
    expect(isSameRecording(a, b)).toBe(true);
    expect(findDuplicateGroups([a, b])).toHaveLength(1);
  });

  it('小数位不同的曲线不被当成同一条（指纹不能把差异抹掉）', () => {
    // 100.1 与 100.2 取整到整数后一样——那就把一条不同的录音判成重复了
    const a = recWithSeries('a', 1000, [100.1, 110.1, 120.1, 130.1]);
    const b = recWithSeries('b', 2000, [100.2, 110.2, 120.2, 130.2]);
    expect(isSameRecording(a, b)).toBe(false);
  });

  it('导入的高精度序列也不被当成同一条', () => {
    // JSON 导入的记录可能保留两位以上的小数位
    const a = recWithSeries('a', 1000, [100.11, 110.22, 120.33]);
    const b = recWithSeries('b', 2000, [100.12, 110.22, 120.33]);
    expect(isSameRecording(a, b)).toBe(false);
  });

  it('副本能换算成保留的那条', () => {
    const records = [rec('a', 1000), rec('b', 2000)];
    const map = keeperMap(records);
    expect(map.get('b')).toBe('a');
    expect(map.get('a')).toBeUndefined();
  });
});
