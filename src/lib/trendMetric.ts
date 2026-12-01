/**
 * 趋势图纵轴指标的取值规则（独立于组件，供图表与页面共用）
 * f0：平均基频；mpt：最长声时（仅长音模式记录可算）；
 * cpps / jitter / shimmer / hnr：需已保存录音音频的记录；
 * f1 / f2：共振峰均值；inTarget：靶标命中率；duration：录音时长。
 */

import { computeSustainedMetrics } from '@/lib/audio/sustained';
import type { AnalysisRecord } from '@/types';

/** 趋势指标：基频 / 共振峰 / 嗓音质量 / 靶标命中 / 时长 */
export type TrendMetric =
  | 'f0'
  | 'f1'
  | 'f2'
  | 'mpt'
  | 'cpps'
  | 'jitter'
  | 'shimmer'
  | 'hnr'
  | 'inTarget'
  | 'duration';

/** 各指标的单位与显示名（图表标注与助手提示词共用） */
export const TREND_METRIC_META: Record<TrendMetric, { label: string; unit: string }> = {
  f0: { label: '平均基频', unit: 'Hz' },
  f1: { label: 'F1 均值', unit: 'Hz' },
  f2: { label: 'F2 均值', unit: 'Hz' },
  mpt: { label: '最长声时', unit: 's' },
  cpps: { label: 'CPPS', unit: 'dB' },
  jitter: { label: 'Jitter', unit: '%' },
  shimmer: { label: 'Shimmer', unit: '%' },
  hnr: { label: 'HNR', unit: 'dB' },
  inTarget: { label: '靶标命中', unit: '%' },
  duration: { label: '录音时长', unit: 's' },
};

/** 记录在当前指标下的数值（无数据返回 null：MPT 仅长音、质量指标需音频） */
export function trendMetricValue(r: AnalysisRecord, metric: TrendMetric): number | null {
  const stats = r.stats;
  switch (metric) {
    case 'f0':
      return stats.avgF0 > 0 ? stats.avgF0 : null;
    case 'f1':
      return stats.avgF1 ?? null;
    case 'f2':
      return stats.avgF2 ?? null;
    case 'mpt': {
      if (r.mode !== 'sustained') return null;
      const mpt = computeSustainedMetrics(r).mptSec;
      return mpt > 0 ? mpt : null;
    }
    case 'cpps':
      return stats.cppsDb ?? null;
    case 'jitter':
      return stats.jitterPct ?? null;
    case 'shimmer':
      return stats.shimmerPct ?? null;
    case 'hnr':
      return stats.hnrDb ?? null;
    case 'inTarget':
      return stats.inTargetPct ?? null;
    case 'duration':
      return stats.durationSec > 0 ? stats.durationSec : null;
  }
}

/** 当前指标下是否存在可绘制的数据（供页面决定显示图表还是空态提示） */
export function hasTrendMetricData(records: AnalysisRecord[], metric: TrendMetric): boolean {
  return records.some((r) => trendMetricValue(r, metric) != null);
}
