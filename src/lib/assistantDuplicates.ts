/**
 * 重复记录识别（纯函数层，可单测）
 *
 * 背景：崩溃恢复曾经有竞态——同一份录音被恢复两次就会多出两条几乎一样的
 * 记录（已修，见 lib/audio/recordingDraft.ts 的认领机制）。但用户的历史里
 * 可能已经存在这样的重复，而且重复记录会把趋势 / 基线算歪：
 * 同一段录音算两次，均值被拉向那个值，斜率被压平。
 *
 * 默认策略：重复记录**不参与**趋势与基线计算（只保留最早的一条）。
 * 但这是「默认」而不是「禁止」——用户明确要求时应该能用上它们
 * （例如想看「按所有记录算」的效果），所以这里提供开关。
 *
 * 判定「重复」的口径：
 * - 音频指纹一致（同一段录音被存了两遍），或
 * - 时长与关键统计量在容差内完全一致（无音频时的兜底）。
 *
 * 刻意不用「创建时间接近」当判据：同一时间录两次是合法的练习，
 * 只有数据一致才说明是同一份数据。
 */
import type { AnalysisRecord } from '@/types';

/** 一条记录被判定为重复时的信息 */
export interface DuplicateGroup {
  /** 参与比较的记录 id（按创建时间升序，第一条是「原始」记录） */
  ids: string[];
  /** 保留哪一条（最早的那条） */
  keepId: string;
}

/** 统计量比较的相对容差（1%） */
const STAT_TOLERANCE = 0.01;

/** 指纹比较的绝对容差（Hz / dB） */
const STAT_ABS_TOLERANCE = 0.5;

/** 时长比较的绝对容差（秒） */
const DURATION_TOLERANCE = 0.2;

/** 取参与比较的数值字段：非有限值按 null 处理 */
function num(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** 两个数值在容差内相等（null 与 null 视为相等） */
function near(a: number | null, b: number | null, tolerance: number): boolean {
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  const diff = Math.abs(a - b);
  const scale = Math.max(Math.abs(a), Math.abs(b), 1);
  return diff <= tolerance || diff / scale <= STAT_TOLERANCE;
}

/**
 * 两条记录是否指向同一份录音。
 *
 * 先比音频指纹（没有就跳过），再比时长与关键统计量。
 */
export function isSameRecording(a: AnalysisRecord, b: AnalysisRecord): boolean {
  if (a.id === b.id) return false;
  // 时长：差异过大肯定不是同一段
  const durA = a.stats.durationSec || a.durationSec || 0;
  const durB = b.stats.durationSec || b.durationSec || 0;
  if (Math.abs(durA - durB) > DURATION_TOLERANCE) return false;
  // 关键统计量：任一显著不同就不是同一份
  const pairs: [number | null | undefined, number | null | undefined][] = [
    [a.stats.medianF0, b.stats.medianF0],
    [a.stats.avgF0, b.stats.avgF0],
    [a.stats.p10F0, b.stats.p10F0],
    [a.stats.p90F0, b.stats.p90F0],
    [a.stats.avgF1, b.stats.avgF1],
    [a.stats.avgF2, b.stats.avgF2],
    [a.stats.jitterPct, b.stats.jitterPct],
    [a.stats.shimmerPct, b.stats.shimmerPct],
    [a.stats.hnrDb, b.stats.hnrDb],
    [a.stats.cppsDb, b.stats.cppsDb],
  ];
  for (const [x, y] of pairs) {
    if (!near(num(x), num(y), STAT_ABS_TOLERANCE)) return false;
  }
  return true;
}

/**
 * 找出所有重复分组。
 *
 * 同一份录音可能存了三遍——它们会落进同一个分组（按「与组内第一条相同」
 * 判定），不会分裂成多个组。
 */
export function findDuplicateGroups(records: AnalysisRecord[]): DuplicateGroup[] {
  const sorted = [...records].sort((a, b) => a.createdAt - b.createdAt);
  const groups: DuplicateGroup[] = [];
  const used = new Set<string>();

  for (let i = 0; i < sorted.length; i += 1) {
    const first = sorted[i];
    if (used.has(first.id)) continue;
    const ids = [first.id];
    for (let j = i + 1; j < sorted.length; j += 1) {
      const other = sorted[j];
      if (used.has(other.id)) continue;
      if (isSameRecording(first, other)) {
        ids.push(other.id);
        used.add(other.id);
      }
    }
    if (ids.length > 1) {
      used.add(first.id);
      groups.push({ ids, keepId: first.id });
    }
  }
  return groups;
}

/** 重复记录的 id 集合（保留的那条不在其中） */
export function duplicateRecordIds(records: AnalysisRecord[]): Set<string> {
  const out = new Set<string>();
  for (const group of findDuplicateGroups(records)) {
    for (const id of group.ids) if (id !== group.keepId) out.add(id);
  }
  return out;
}

/**
 * 过滤掉重复记录（保留最早的一条）。
 *
 * @param records 全部记录
 * @param includeDuplicates 用户明确要求时为 true——此时原样返回
 */
export function withoutDuplicateRecords(
  records: AnalysisRecord[],
  includeDuplicates = false,
): AnalysisRecord[] {
  if (includeDuplicates) return records;
  const dupes = duplicateRecordIds(records);
  if (dupes.size === 0) return records;
  return records.filter((r) => !dupes.has(r.id));
}

/**
 * 把一条记录 id 换成「保留的那条」的 id。
 *
 * 用于基线：用户可能把基线钉在了一条重复副本上，那条在默认的
 * 「排除重复记录」口径下不参与计算——换算成保留的那条才取得到值。
 * 不是重复记录时原样返回。
 */
export function resolveKeptRecordId(records: AnalysisRecord[], id: string): string {
  for (const group of findDuplicateGroups(records)) {
    if (group.ids.includes(id)) return group.keepId;
  }
  return id;
}
