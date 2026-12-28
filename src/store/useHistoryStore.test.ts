import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { AnalysisRecord } from '@/types';

/** 内存版 IndexedDB 记录仓库：只实现 store 实际用到的方法 */
const h = vi.hoisted(() => {
  const records = new Map<string, unknown>();
  const trash = new Map<string, unknown>();
  return { records, trash, puts: 0, gate: null as null | (() => Promise<void>), entered: false };
});

vi.mock('@/lib/storage/idb', () => ({
  idbGetAllRecords: async () => [...h.records.values()],
  idbGetRecord: async (id: string) => h.records.get(id),
  idbPutRecord: async (r: { id: string }) => { h.records.set(r.id, r); },
  idbPutRecords: async (rs: { id: string }[]) => { h.puts++; for (const r of rs) h.records.set(r.id, r); },
  idbDeleteRecord: async (id: string) => { h.records.delete(id); },
  idbClearRecords: async () => { h.records.clear(); },
  idbGetAllTrash: async () => [...h.trash.values()],
  idbPutTrash: async (item: { id: string }) => { h.trash.set(item.id, item); },
  idbDeleteTrash: async (id: string) => { h.trash.delete(id); },
  idbClearTrash: async () => { h.trash.clear(); },
  idbMoveRecordToTrash: async (item: { id: string }) => {
    h.trash.set(item.id, item);
    h.records.delete(item.id);
  },
  idbRestoreTrashBatch: async (items: { id: string; record: unknown }[]) => {
    for (const item of items) {
      h.records.set(item.id, item.record);
      h.trash.delete(item.id);
    }
  },
  idbPurgeTrash: async (ids: string[]) => {
    for (const id of ids) h.trash.delete(id);
  },
  idbGetAudio: async () => null,
  idbPutAudio: async () => {},
  idbDeleteAudio: async () => {},
  idbClearAudio: async () => {},
  idbInsertMissing: async (record: { id: string }) => {
    if (h.gate) { h.entered = true; await h.gate(); }
    if (h.records.has(record.id)) return { inserted: false, addedAudio: false };
    h.records.set(record.id, record);
    return { inserted: true, addedAudio: false };
  },
  idbRemoveInserted: async (id: string) => { h.records.delete(id); },
}));

import { useHistoryStore } from './useHistoryStore';

function rec(id: string, createdAt: number): AnalysisRecord {
  return {
    id,
    createdAt,
    durationSec: 1,
    sampleHz: 30,
    series: { t: [], f0: [], rmsDb: [], f1: [], f2: [] },
    stats: { durationSec: 1, sampleHz: 30 },
  } as unknown as AnalysisRecord;
}

beforeEach(() => {
  h.records.clear();
  h.trash.clear();
  h.puts = 0;
  h.gate = null;
  h.entered = false;
  useHistoryStore.setState({ records: [], trash: [], totalCount: 0, ready: false });
});

describe('addRecord', () => {
  it('同 id 重复写入不再增加计数', async () => {
    // 恢复重试会用同一个 id 再写一次：记录没有变多，计数不该涨
    useHistoryStore.setState({ records: [rec('a', 2)], totalCount: 1 });
    await useHistoryStore.getState().addRecord(rec('a', 2));
    expect(useHistoryStore.getState().records).toHaveLength(1);
    expect(useHistoryStore.getState().totalCount).toBe(1);
  });

  it('新记录正常计数', async () => {
    await useHistoryStore.getState().addRecord(rec('a', 2));
    expect(useHistoryStore.getState().totalCount).toBe(1);
  });

  it('窗口外的同 id 记录也不算新增', async () => {
    // 内存视图只有最近 MAX_HISTORY 条：窗口外的同 id 记录
    // 写进来时不该让计数虚高
    h.records.set('a', rec('a', 2));
    useHistoryStore.setState({ records: [], totalCount: 1 });
    await useHistoryStore.getState().addRecord(rec('a', 2));
    expect(useHistoryStore.getState().totalCount).toBe(1);
  });

  it('恢复流程用 addRecordToMemory：记录已在库里，但计数照样涨', () => {
    // 恢复流程先在事务里把记录写进 IndexedDB，再更新内存视图。
    // addRecordToMemory 检查「IndexedDB 里有没有」永远是「有」——
    // 所以恢复路径要显式传 countAsNew，否则「共 N 条」不会涨。
    h.records.set('a', rec('a', 2));
    useHistoryStore.setState({ records: [], totalCount: 0 });
    useHistoryStore.getState().addRecordToMemory(rec('a', 2), { countAsNew: true });
    expect(useHistoryStore.getState().totalCount).toBe(1);
  });

  it('addRecordToMemory 不带 countAsNew 时不涨计数（记录已在库里）', async () => {
    h.records.set('a', rec('a', 2));
    useHistoryStore.setState({ records: [], totalCount: 0 });
    useHistoryStore.getState().addRecordToMemory(rec('a', 2));
    await Promise.resolve();
    expect(useHistoryStore.getState().totalCount).toBe(0);
  });
});

describe('removeRecord', () => {
  it('同步递减 totalCount，避免删除后仍显示「已截断，共 N 条」', () => {
    useHistoryStore.setState({ records: [rec('a', 2), rec('b', 1)], totalCount: 5 });
    useHistoryStore.getState().removeRecord('a');
    expect(useHistoryStore.getState().records.map((r) => r.id)).toEqual(['b']);
    expect(useHistoryStore.getState().totalCount).toBe(4);
  });

  it('删除不存在的 id 不改动计数', () => {
    useHistoryStore.setState({ records: [rec('a', 1)], totalCount: 3 });
    useHistoryStore.getState().removeRecord('zzz');
    expect(useHistoryStore.getState().totalCount).toBe(3);
    expect(useHistoryStore.getState().records).toHaveLength(1);
  });
});

describe('回收站', () => {
  it('删除移入回收站，恢复后回到列表且总数还原', async () => {
    useHistoryStore.setState({ records: [rec('a', 2), rec('b', 1)], trash: [], totalCount: 2 });
    useHistoryStore.getState().removeRecord('a');
    expect(useHistoryStore.getState().records.map((r) => r.id)).toEqual(['b']);
    expect(useHistoryStore.getState().trash.map((item) => item.id)).toEqual(['a']);
    expect(useHistoryStore.getState().totalCount).toBe(1);

    expect(await useHistoryStore.getState().restoreTrash(['a'])).toBe(true);
    expect(useHistoryStore.getState().records.map((r) => r.id)).toEqual(['a', 'b']);
    expect(useHistoryStore.getState().trash).toHaveLength(0);
    expect(useHistoryStore.getState().totalCount).toBe(2);
  });

  it('永久删除与清空回收站', async () => {
    useHistoryStore.setState({ records: [rec('a', 2), rec('b', 1)], trash: [], totalCount: 2 });
    useHistoryStore.getState().removeRecord('a');
    useHistoryStore.getState().removeRecord('b');
    expect(useHistoryStore.getState().trash).toHaveLength(2);

    expect(await useHistoryStore.getState().deleteTrashForever(['a'])).toBe(true);
    expect(useHistoryStore.getState().trash.map((item) => item.id)).toEqual(['b']);

    expect(await useHistoryStore.getState().clearTrash()).toBe(true);
    expect(useHistoryStore.getState().trash).toHaveLength(0);
  });
});

describe('importRecords', () => {
  it('对 IDB 全量去重（内存窗口截断不会误判为新增），totalCount 为真实合并总数', async () => {
    // IDB 里有 3 条；内存视图只保留了其中 1 条（模拟 MAX_HISTORY 截断）
    const all = [rec('old1', 30), rec('old2', 20), rec('last', 10)];
    for (const r of all) h.records.set(r.id, r);
    useHistoryStore.setState({ records: [rec('old1', 30)], totalCount: 3, ready: true });

    // 重复导入同一批：窗口外的 old2 已存在于 IDB，不应算作新增
    const again = await useHistoryStore.getState().importRecords([rec('old1', 30), rec('old2', 20)]);
    expect(again).toBe(0);
    expect(useHistoryStore.getState().totalCount).toBe(3);
    expect(h.puts).toBe(0);

    // 真正的新记录
    const added = await useHistoryStore.getState().importRecords([rec('fresh', 40)]);
    expect(added).toBe(1);
    expect(useHistoryStore.getState().totalCount).toBe(4);
    expect(useHistoryStore.getState().records.map((r) => r.id)).toEqual(['fresh', 'old1', 'old2', 'last']);
  });

  it('忽略缺少 id/series/stats 的脏记录', async () => {
    const added = await useHistoryStore.getState().importRecords([
      { id: 'bad' } as unknown as AnalysisRecord,
      null as unknown as AnalysisRecord,
      rec('good', 1),
    ]);
    expect(added).toBe(1);
    expect(useHistoryStore.getState().records.map((r) => r.id)).toEqual(['good']);
  });
});

describe('receiveMissing', () => {
  it('落库后进入内存视图并计数', async () => {
    const signal = new AbortController().signal;
    await useHistoryStore.getState().receiveMissing(rec('a', 2), undefined, signal);
    expect(useHistoryStore.getState().records.map((r) => r.id)).toEqual(['a']);
    expect(useHistoryStore.getState().totalCount).toBe(1);
  });

  it('已存在的记录不重复写入', async () => {
    h.records.set('a', rec('a', 2));
    useHistoryStore.setState({ records: [rec('a', 2)], totalCount: 1 });
    await useHistoryStore.getState().receiveMissing(rec('a', 2), undefined, new AbortController().signal);
    expect(useHistoryStore.getState().totalCount).toBe(1);
    expect(useHistoryStore.getState().records).toHaveLength(1);
  });

  it('清空历史后到达的记录被撤销，不复活', async () => {
    // 同步写入进行中用户清空历史：写入完成后必须回滚。
    // 收的记录 id 必须与已有记录不同，否则重复保护会先返回，走不到回滚逻辑。
    let release = (): void => {};
    let entered = false;
    h.gate = () => new Promise<void>(resolve => { release = resolve; });
    useHistoryStore.setState({ records: [rec('b', 3)], totalCount: 1 });
    const pending = useHistoryStore.getState().receiveMissing(rec('a', 2), undefined, new AbortController().signal);
    await Promise.resolve();
    await Promise.resolve();
    entered = h.entered;
    useHistoryStore.getState().clearAll();
    release();
    await pending;
    expect(entered).toBe(true);
    expect(useHistoryStore.getState().records).toHaveLength(0);
    expect(h.records.has('a')).toBe(false);
  });
});
