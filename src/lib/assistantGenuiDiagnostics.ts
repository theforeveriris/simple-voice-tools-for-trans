/**
 * AI 交互组件的本机诊断统计
 *
 * 只存在本机 IndexedDB，不联网、不上报、不进设置导出。
 * 记录的是「组件渲染得怎么样」这类工程指标：失败率、超时次数、
 * 平均体积、主题重建次数——用来判断这条交互链路是否值得继续投入，
 * 以及定位回归。
 *
 * 与 Token 用量统计（llmUsage）同理：不进 AppSettings，避免混入
 * localStorage 持久化与设置导出链路。
 */

import { idbGetKV, idbPutKV } from '@/lib/storage/idb';

export interface GenUiDiagnostics {
  /** 组件总数（成功渲染的） */
  rendered: number;
  /** 渲染失败（超时装载失败）次数 */
  failed: number;
  /** 组件体积合计（字符） */
  totalChars: number;
  /** 组件体积峰值（字符） */
  maxChars: number;
  /** 主题同步（重建文档）次数 */
  themeResyncs: number;
  /** 最近一次更新的时间 */
  updatedAt: number;
}

export const EMPTY_GENUI_DIAGNOSTICS: GenUiDiagnostics = {
  rendered: 0,
  failed: 0,
  totalChars: 0,
  maxChars: 0,
  themeResyncs: 0,
  updatedAt: 0,
};

const KV_DIAGNOSTICS = 'assistant:genui:diagnostics';

/** 合并一次统计（纯函数，可单测） */
export function mergeDiagnostics(
  base: GenUiDiagnostics,
  patch: Partial<GenUiDiagnostics>,
): GenUiDiagnostics {
  const rendered = base.rendered + (patch.rendered ?? 0);
  const totalChars = base.totalChars + (patch.totalChars ?? 0);
  return {
    rendered,
    failed: base.failed + (patch.failed ?? 0),
    totalChars,
    maxChars: Math.max(base.maxChars, patch.maxChars ?? 0),
    themeResyncs: base.themeResyncs + (patch.themeResyncs ?? 0),
    updatedAt: Date.now(),
  };
}

/** 失败率（0..1）；没有样本时返回 0 */
export function failureRate(d: GenUiDiagnostics): number {
  const total = d.rendered + d.failed;
  if (total === 0) return 0;
  return d.failed / total;
}

/** 平均组件体积（字符）；没有样本时返回 0 */
export function averageChars(d: GenUiDiagnostics): number {
  if (d.rendered === 0) return 0;
  return Math.round(d.totalChars / d.rendered);
}

/** 读取诊断统计 */
export async function readGenUiDiagnostics(): Promise<GenUiDiagnostics> {
  try {
    const raw = await idbGetKV<GenUiDiagnostics>(KV_DIAGNOSTICS);
    if (!raw || typeof raw !== 'object') return { ...EMPTY_GENUI_DIAGNOSTICS };
    return { ...EMPTY_GENUI_DIAGNOSTICS, ...raw };
  } catch {
    return { ...EMPTY_GENUI_DIAGNOSTICS };
  }
}

/** 累加一次统计（写入失败不影响使用） */
export async function recordGenUiDiagnostics(patch: Partial<GenUiDiagnostics>): Promise<void> {
  try {
    const current = await readGenUiDiagnostics();
    await idbPutKV(KV_DIAGNOSTICS, mergeDiagnostics(current, patch));
  } catch {
    /* IndexedDB 不可用：诊断是可选信息，忽略 */
  }
}
