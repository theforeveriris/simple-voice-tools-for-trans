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
 * - **序列指纹**（决定性证据）：同一份录音存两遍，音高曲线逐点相同；
 *   两次独立练习的曲线必然不同。统计量相同但曲线不同 → 保留两条。
 * - 时长 + 关键统计量在容差内一致（没有序列时的兜底）。
 *
 * 刻意不用「创建时间接近」当判据：同一时间录两次是合法的练习，
 * 只有数据一致才说明是同一份数据。
 *
 * 关于容差：统计量是量化过的（音高按半音、音域按 dB、时长按 0.1s 存），
 * 所以两次「同一份录音」的读数会有微小差别——判据必须比量化步长宽，
 * 又要比「两次独立练习的差别」窄。因此容差按字段分别设定。
 */
import type { AnalysisRecord } from '@/types';

/** 一条记录被判定为重复时的信息 */
export interface DuplicateGroup {
  /** 参与比较的记录 id（按创建时间升序，第一条是「原始」记录） */
  ids: string[];
  /** 保留哪一条（最早的那条） */
  keepId: string;
}

/**
 * 相对容差：1%。
 *
 * 量化步长参考：音高按半音存（120 Hz 处约 7 Hz ≈ 6%），音域按 dB 存（1 dB ≈ 8%），
 * 时长按 0.1 s 存。所以 1% 的相对容差比量化步长细得多——必须另设绝对容差。
 */
const STAT_REL_TOLERANCE = 0.01;

/**
 * 绝对容差（按字段区分）。
 *
 * 量化步长决定下限：音高以 Hz 存，半音步长在 100 Hz 处约 6 Hz；
 * 音域类指标以 dB 存，步长 1 dB；CPPS 之类以 dB 存，步长也是 1。
 * 上限则要窄于「两次独立练习」的典型差别（约 2% / 0.5 dB）。
 */
const F0_TOLERANCE = 6;      // Hz
const DB_TOLERANCE = 0.6;    // dB
const PCT_TOLERANCE = 0.6;   // %

/** 时长比较的绝对容差（秒）：比存储步长（0.1s）宽一点 */
const DURATION_TOLERANCE = 0.15;

/** 取参与比较的数值字段：非有限值按 null 处理 */
function num(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * 两个数值在容差内相等。
 *
 * null 与 null 视为相等（这一项两边都没有数据，不构成差别）。
 * 一个有值一个没有 → 不等（那确实是一个差别）。
 */
function near(a: number | null, b: number | null, tolerance: number): boolean {
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  const diff = Math.abs(a - b);
  const scale = Math.max(Math.abs(a), Math.abs(b), 1);
  return diff <= tolerance || diff / scale <= STAT_REL_TOLERANCE;
}

/**
 * 两条记录是否指向同一份录音。
 *
 * 关键统计量里任何一个超出容差 → 不是同一份。
 * 只要「有值」的字段全部一致就判为重复；缺失的字段不参与判断
 * （旧记录可能没有嗓音质量指标）。
 */
export function isSameRecording(a: AnalysisRecord, b: AnalysisRecord): boolean {
  if (a.id === b.id) return false;
  // 测试模式不同 → 不是同一份（朗读与长音的统计口径本来就不可比）
  if (modeOf(a) !== modeOf(b)) return false;
  // 序列是决定性证据：两边都有序列且不一致 → 一定不是同一份录音。
  // （两次不同的练习可能得到完全一样的统计数字，序列不会。）
  const fpA = seriesFingerprint(a);
  const fpB = seriesFingerprint(b);
  if (fpA != null && fpB != null) {
    // 两边都有序列：只有逐点完全一致才算同一份。
    // 有差异 → 两次不同的录音，保留两条。
    if (!seriesMatches(fpA, fpB)) return false;
  } else if (fpA != null || fpB != null) {
    // 只有一边有序列（旧记录 / 导入异常）：没法用序列证明是同一份。
    // 统计量一样也只是「像」——判成重复会删掉一条真实记录，
    // 所以宁可两条都留着。
    return false;
  }
  // 两边都没有序列：只能靠统计量（这是兜底路径，容差照旧）。
  // 时长：差异过大肯定不是同一段
  const durA = a.stats.durationSec || a.durationSec || 0;
  const durB = b.stats.durationSec || b.durationSec || 0;
  if (Math.abs(durA - durB) > DURATION_TOLERANCE) return false;
  // 音高类（Hz）
  const hzPairs: [number | null | undefined, number | null | undefined][] = [
    [a.stats.medianF0, b.stats.medianF0],
    [a.stats.avgF0, b.stats.avgF0],
    [a.stats.p10F0, b.stats.p10F0],
    [a.stats.p90F0, b.stats.p90F0],
    [a.stats.avgF1, b.stats.avgF1],
    [a.stats.avgF2, b.stats.avgF2],
  ];
  for (const [x, y] of hzPairs) {
    if (!near(num(x), num(y), F0_TOLERANCE)) return false;
  }
  // dB 类
  const dbPairs: [number | null | undefined, number | null | undefined][] = [
    [a.stats.jitterPct, b.stats.jitterPct],
    [a.stats.shimmerPct, b.stats.shimmerPct],
    [a.stats.hnrDb, b.stats.hnrDb],
    [a.stats.cppsDb, b.stats.cppsDb],
  ];
  for (const [x, y] of dbPairs) {
    if (!near(num(x), num(y), DB_TOLERANCE)) return false;
  }
  // 百分比类
  if (!near(num(a.stats.inTargetPct), num(b.stats.inTargetPct), PCT_TOLERANCE)) return false;
  return true;
}

/**
 * 分桶的宽度（Hz）。
 *
 * 桶必须**不能把可接受的配对分开**：判定允许 6 Hz 的中位音高差，
 * 所以桶宽取 20 Hz（远大于容差），再把相邻桶一起比较——
 * 任何满足判据的两条记录，中位音高相差不超过 6 Hz，
 * 必然落在同一个桶或相邻的桶里。
 */
const BUCKET_HZ = 20;

/** 记录的测试模式；旧记录没有该字段，按统计口径算作 reading */
function modeOf(record: AnalysisRecord): string {
  return record.mode ?? 'reading';
}

/**
 * 序列指纹：整条音高曲线（加上音量）的紧凑摘要。
 *
 * 统计量是量化过的，两次**不同的**练习可能得到完全一样的统计数字
 * （例如都在 120–220 Hz 的目标区间里录到同样的中位数）。序列本身不会——
 * 同一段录音存两遍，序列逐点相同；两次独立练习，序列必然不同。
 *
 * 所以序列是判定的**决定性证据**。
 *
 * 指纹取**整条曲线**而不是几个采样点：采样会漏掉差异
 * （10 点的序列取 8 个点，落在采样点之间的改动就看不见了），
 * 而漏掉差异意味着「不是同一份」被误判成「是同一份」——
 * 那会把一条真实的记录从趋势里删掉。
 *
 * 摘要用「逐点原值」的形式：序列本身已经量化到 0.1 Hz
 * （见 toRecordSeries），但 JSON 导入的记录可能保留更多小数位——
 * 再取整到整数会把 0.4 Hz 的差异抹掉（100.1 与 100.5 变成一样），
 * 那正是「同一条曲线的小数位不同」的情况。比较时按位置逐点比，
 * 数值直接用字符串表示（不做任何舍入）。
 */
function seriesFingerprint(record: AnalysisRecord): string | null {
  const f0 = record.series?.f0;
  if (!Array.isArray(f0) || f0.length === 0) return null;
  const db = record.series?.rmsDb;
  const parts: string[] = [];
  for (let i = 0; i < f0.length; i += 1) {
    const pitch = f0[i];
    const level = Array.isArray(db) ? db[i] : null;
    parts.push(
      `${typeof pitch === 'number' ? pitch : 'x'}`
      + `:${typeof level === 'number' ? level : 'x'}`,
    );
  }
  return parts.join(',');
}

/**
 * 两条曲线是否逐点一致。
 *
 * 完全相同才算是同一份录音。整条曲线都一样的情况极其罕见，
 * 所以「不完全一致」就说明是两次不同的录音。
 */
function seriesMatches(a: string, b: string): boolean {
  return a === b;
}

/**
 * 找出所有重复分组。
 *
 * 同一份录音可能存了三遍——它们会落进同一个分组（按「与组内第一条相同」
 * 判定），不会分裂成多个组。
 *
 * 先按中位音高分桶，再逐桶比较：桶宽（BUCKET_HZ = 20 Hz）比判据允许的
 * 音高差（6 Hz）宽得多，所以满足判据的两条记录必然落在同一个桶或
 * **相邻**的桶里——比较时把相邻桶一起带上，不能只看本桶。
 */
export function findDuplicateGroups(records: AnalysisRecord[]): DuplicateGroup[] {
  const sorted = [...records].sort((a, b) => a.createdAt - b.createdAt);
  const buckets = new Map<number, AnalysisRecord[]>();
  for (const record of sorted) {
    const key = Math.floor((record.stats.medianF0 || 0) / BUCKET_HZ);
    const list = buckets.get(key) ?? [];
    list.push(record);
    buckets.set(key, list);
  }

  const groups: DuplicateGroup[] = [];
  const used = new Set<string>();
  for (const [key, list] of buckets) {
    if (list.length < 2) {
      // 本桶只有一条：仍可能与相邻桶的记录配对，所以也要带上邻居
      const neighbours = [...(buckets.get(key - 1) ?? []), ...(buckets.get(key + 1) ?? [])];
      if (neighbours.length === 0) continue;
      const candidates = [...list, ...neighbours];
      collectGroups(candidates, used, groups);
      continue;
    }
    const candidates = [
      ...list,
      ...(buckets.get(key - 1) ?? []),
      ...(buckets.get(key + 1) ?? []),
    ];
    collectGroups(candidates, used, groups);
  }
  return groups;
}

/** 在一组候选记录里找出重复分组；已归组的记录不再重复处理 */
function collectGroups(
  candidates: AnalysisRecord[],
  used: Set<string>,
  groups: DuplicateGroup[],
): void {
  const sorted = [...candidates].sort((a, b) => a.createdAt - b.createdAt);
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

/**
 * 副本 → 保留的那条（id 对照表）。
 *
 * 用来「把副本换掉」而不是「把副本删掉」：
 * 删掉的话，日期段里选中的正好是那条副本时，样本就空了——
 * 「最近一次」的查询会变成「没有符合条件的记录」。
 */
export function keeperMap(records: AnalysisRecord[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const group of findDuplicateGroups(records)) {
    for (const id of group.ids) {
      if (id !== group.keepId) out.set(id, group.keepId);
    }
  }
  return out;
}

/**
 * 统计「落在筛选范围内」的重复记录数。
 *
 * 模式判定用归一化后的值（旧记录没有 mode 字段，按 reading 处理）——
 * 与统计的模式过滤口径一致，否则同一批记录在两处口径不同，
 * 「排除了几条」会数到不属于本次查询的重复记录。
 */
export function countDuplicatesInScope(
  records: AnalysisRecord[],
  duplicateIds: Set<string>,
  scope: { mode?: string | null; from?: number | null; to?: number | null },
): number {
  let count = 0;
  for (const id of duplicateIds) {
    const record = records.find((r) => r.id === id);
    if (!record) continue;
    if (scope.mode && modeOf(record) !== scope.mode) continue;
    if (scope.from != null && record.createdAt < scope.from) continue;
    if (scope.to != null && record.createdAt > scope.to) continue;
    count += 1;
  }
  return count;
}
