/**
 * 重复记录的代表选取（纯函数层）
 *
 * 一个重复分组里有多条记录（同一份录音存了几遍）。参与统计 / 趋势 /
 * 清单时，每个分组只能算**一条**——算两次会把均值和斜率算歪。
 *
 * 但「算哪一条」不是随便挑的：
 * - 保留的那条（最早的那条）**在范围内** → 用它（最稳：一定是原始那条）；
 * - 保留的那条不在范围内，而副本在范围内 → 用范围内的那条
 *   （否则这一段录音会整个掉出范围）；
 * - 范围内一条都没有 → 这个分组在本次统计里不出现。
 *
 * 「排除了几条」指的是**真正被去掉的**那些：范围内有两条、只留一条，
 * 那是排除了 1 条；范围内只有 1 条、它被保留 → 排除了 0 条。
 */
import type { AnalysisRecord } from '@/types';
import { findDuplicateGroups } from './assistantDuplicates';

/** 一次去重的结果 */
export interface DedupeOutcome {
  /** 参与统计的记录（每个重复分组只留一条） */
  records: AnalysisRecord[];
  /** 真正被去掉的记录 id（范围内有、但没被选中的） */
  excludedIds: string[];
  /** 分组 id → 本次选中的那条 */
  chosenByGroup: Map<string, string>;
}

/**
 * 分组的稳定键（用组内最小的 id）。
 *
 * 组内记录按创建时间升序，最小的 id 不随比较顺序变化——可以当键用。
 */
function groupKeyOf(group: { ids: string[] }): string {
  return [...group.ids].sort()[0];
}

/**
 * 每个重复分组在范围内选一条代表。
 *
 * @param records 全量记录
 * @param inScope 判断记录是否在本次范围内
 */
export function pickRepresentatives(
  records: AnalysisRecord[],
  inScope: (record: AnalysisRecord) => boolean,
): DedupeOutcome {
  const groups = findDuplicateGroups(records);
  const groupOf = new Map<string, string>();
  for (const group of groups) {
    const key = groupKeyOf(group);
    for (const id of group.ids) groupOf.set(id, key);
  }

  // 每个分组选出范围内的代表
  const chosenByGroup = new Map<string, string>();
  const byId = new Map(records.map((r) => [r.id, r]));
  for (const group of groups) {
    const key = groupKeyOf(group);
    const inRange = group.ids
      .map((id) => byId.get(id))
      .filter((r): r is AnalysisRecord => !!r && inScope(r));
    if (inRange.length === 0) continue;
    // 优先保留的那条（最早的）；它不在范围内就用范围内的第一条
    const keeper = byId.get(group.keepId);
    const chosen = keeper && inScope(keeper)
      ? keeper
      : inRange[0];
    chosenByGroup.set(key, chosen.id);
  }

  // 组装结果：非重复记录全部保留，重复分组只留选中的那条
  const kept: AnalysisRecord[] = [];
  const excludedIds: string[] = [];
  const seenGroups = new Set<string>();
  for (const record of records) {
    if (!inScope(record)) continue;
    const groupKey = groupOf.get(record.id);
    if (!groupKey) {
      kept.push(record);
      continue;
    }
    const chosenId = chosenByGroup.get(groupKey);
    if (chosenId === record.id) {
      // 这个分组的第一条：留它
      if (!seenGroups.has(groupKey)) {
        seenGroups.add(groupKey);
        kept.push(record);
      }
    } else {
      excludedIds.push(record.id);
    }
  }

  return { records: kept, excludedIds, chosenByGroup };
}
