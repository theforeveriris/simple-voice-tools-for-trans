import { describe, it, expect, beforeEach, vi } from 'vitest';

/** 内存版 kv + 记录表，避免测试依赖真实 IndexedDB */
const h = vi.hoisted(() => ({
  kv: new Map<string, unknown>(),
  records: [] as { id: string }[],
  audio: new Map<string, Blob>(),
}));

vi.mock('@/lib/storage/idb', () => ({
  idbGetKV: async (key: string) => h.kv.get(key),
  idbPutKV: async (key: string, value: unknown) => {
    h.kv.set(key, value);
  },
  idbDeleteKV: async (key: string) => {
    h.kv.delete(key);
  },
  idbDeleteKVByPrefix: async (prefix: string) => {
    for (const key of [...h.kv.keys()]) {
      if (key.startsWith(prefix)) h.kv.delete(key);
    }
  },
  idbGetRecord: async (id: string) => h.records.find((record) => record.id === id),
  idbGetAudio: async (id: string) => h.audio.get(id) ?? null,
  idbPutRecord: async (record: { id: string }) => {
    const idx = h.records.findIndex((r) => r.id === record.id);
    if (idx >= 0) h.records[idx] = record;
    else h.records.push(record);
  },
  idbPutAudio: async (id: string, blob: Blob) => {
    h.audio.set(id, blob);
  },
  /**
   * 事务：内存版，但**遵守 IndexedDB 的真实规则**：
   * - 请求的 result 在请求完成前读不到（真实实现会抛 InvalidStateError），
   *   所以 result 只能通过 await idbRequestValue(...) 拿；
   * - audio 仓库用 inline keyPath（{ id, blob }），put 不能带外部 key。
   *
   * 这两条规则正是之前那版 mock 漏掉的地方——它让「读 request.result」
   * 这种真机上会抛异常的代码在测试里通过了。
   */
  idbTransaction: async (
    _stores: string[],
    fn: (tx: unknown) => unknown,
  ) => {
    // 事务内的写入先记下来，提交时才落到内存里（回滚 = 丢弃）
    const pending = new Map<string, unknown>();
    const store = {
      objectStore: (name: string) => ({
        get: (key: string) => {
          // 真实的 IDBRequest：result 在完成前不可读
          let result: unknown;
          let done = false;
          let resolveDone: (() => void) | null = null;
          const request = {
            get result() {
              if (!done) throw new Error('InvalidStateError: request is not done yet');
              return result;
            },
            onsuccess: null as null | (() => void),
            onerror: null as null | (() => void),
            // 完成时机：挂上 onsuccess 之后（真实实现是事件驱动）
            complete: () => {
              result = name === 'kv'
                ? (pending.has(`kv|${key}`) ? pending.get(`kv|${key}`) : h.kv.get(key))
                : h.records.find((r) => r.id === key);
              done = true;
              request.onsuccess?.();
              resolveDone?.();
            },
            waitDone: () => new Promise<void>((resolve) => { resolveDone = resolve; }),
          };
          // 请求在下一个微任务完成
          queueMicrotask(() => request.complete());
          return request;
        },
        put: (value: unknown, key?: string) => {
          if (name === 'kv') {
            if (key === undefined) throw new Error('DataError: kv store needs an explicit key');
            pending.set(`kv|${key}`, value);
          } else if (name === 'records') {
            const rec = value as { id: string };
            if (key !== undefined) throw new Error('DataError: inline keyPath store');
            pending.set(`records|${rec.id}`, rec);
          } else if (name === 'audio') {
            const entry = value as { id: string; blob: Blob };
            if (key !== undefined) throw new Error('DataError: inline keyPath store');
            pending.set(`audio|${entry.id}`, entry.blob);
          }
        },
      }),
    };
    const outcome = (await fn(store)) as unknown;
    if (outcome === false) return false; // 回滚：什么都不写
    for (const [k, v] of pending) {
      // 键里带冒号（recording:draft:meta），不能用冒号分隔
      const sep = k.indexOf('|');
      const name = k.slice(0, sep);
      const key = k.slice(sep + 1);
      if (name === 'kv') h.kv.set(key, v);
      else if (name === 'records') {
        const rec = v as { id: string };
        const idx = h.records.findIndex((r) => r.id === rec.id);
        if (idx >= 0) h.records[idx] = rec;
        else h.records.push(rec);
      } else if (name === 'audio') h.audio.set(key, v as Blob);
    }
    return outcome;
  },
  /** 等请求完成再取结果（事务里读值必须走它） */
  idbRequestValue: async <T,>(request: {
    result: T;
    onsuccess: null | (() => void);
    onerror: null | (() => void);
    waitDone?: () => Promise<void>;
  }): Promise<T> => {
    // 挂上回调之前先等请求完成（真实实现里 onsuccess 是事件驱动的）
    if (request.waitDone) await request.waitDone();
    return request.result;
  },
  STORE_RECORDS: 'records',
  STORE_AUDIO: 'audio',
  STORE_KV: 'kv',
}));

import {
  clearRecordingDraft,
  clearRecordingDraftByRecord,
  clearRecordingDraftIfSaved,
  claimRecordingDraft,
  draftRecordExists,
  hasRecordingDraft,
  loadRecordingDraft,
  markRecordingDraftRecordId,
  ownsDraftClaim,
  releaseRecordingDraftClaim,
  saveClaimedDraft,
  startRecordingDraft,
  appendRecordingDraftChunk,
} from './recordingDraft';

const meta = {
  id: 'draft-1',
  startedAt: 1_760_000_000_000,
  mode: 'reading' as const,
  mimeType: 'audio/webm',
  targetRange: [100, 200] as [number, number],
};

describe('recordingDraft', () => {
  beforeEach(async () => {
    h.kv.clear();
    h.records.length = 0;
    h.audio.clear();
    await clearRecordingDraft();
    h.kv.clear();
  });

  it('认领后同一份草稿不能再被认领', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const first = await claimRecordingDraft(meta.id);
    expect(first).not.toBeNull();
    expect(await claimRecordingDraft(meta.id)).toBeNull();
  });

  it('释放认领后可以再次认领', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const first = await claimRecordingDraft(meta.id);
    await releaseRecordingDraftClaim(meta.id, first!.id);
    expect(await claimRecordingDraft(meta.id)).not.toBeNull();
  });

  it('释放时认领 id 不匹配就不动（不误删别人的认领）', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const first = await claimRecordingDraft(meta.id);
    // 模拟：认领过期后另一次恢复拿到新认领
    await releaseRecordingDraftClaim(meta.id, first!.id);
    const second = await claimRecordingDraft(meta.id);
    // 第一次恢复这时才失败：它的认领 id 已经过期，不能删掉第二次的
    await releaseRecordingDraftClaim(meta.id, first!.id);
    const draft = await loadRecordingDraft();
    expect(draft?.meta.claim?.id).toBe(second!.id);
  });

  it('认领归属：只有持有者才算认领还在', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const claim = await claimRecordingDraft(meta.id);
    expect(await ownsDraftClaim(meta.id, claim!.id)).toBe(true);
    // 别的 id 不算
    expect(await ownsDraftClaim(meta.id, 'c_other')).toBe(false);
  });

  it('认领被接管后，持有者不能再存记录', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const first = await claimRecordingDraft(meta.id);
    // 另一次恢复接管（认领过期后换了 id）
    await releaseRecordingDraftClaim(meta.id, first!.id);
    await claimRecordingDraft(meta.id);

    // 第一次恢复这时才想存：认领已经不是它的了 → 放弃
    const ok = await saveClaimedDraft(meta.id, first!.id, 'rec_1', { id: 'rec_1' }, null);
    expect(ok).toBe(false);
    // 记录没有写进库
    expect(h.records.find((r) => r.id === 'rec_1')).toBeUndefined();
  });

  it('认领还在时，存记录并写回草稿', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const claim = await claimRecordingDraft(meta.id);
    const ok = await saveClaimedDraft(meta.id, claim!.id, 'rec_1', { id: 'rec_1' }, null);
    expect(ok).toBe(true);
    // 草稿里写回了记录 id
    const draft = await loadRecordingDraft();
    expect(draft?.meta.recordId).toBe('rec_1');
  });

  it('认领在存之前被接管时，不能写入记录', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const first = await claimRecordingDraft(meta.id);
    // 另一次恢复接管（认领过期后换了 id）
    await releaseRecordingDraftClaim(meta.id, first!.id);
    await claimRecordingDraft(meta.id);

    // 第一次恢复这时才想存：认领已经不是它的了 → 放弃
    const ok = await saveClaimedDraft(meta.id, first!.id, 'rec_1', { id: 'rec_1' }, null);
    expect(ok).toBe(false);
    // 记录没有写进库
    expect(h.records.find((r) => r.id === 'rec_1')).toBeUndefined();
  });

  it('存与写回是一个整体：认领不匹配时两者都不发生', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const claim = await claimRecordingDraft(meta.id);
    // 假装草稿 id 不匹配（换了别的草稿）：事务应当放弃
    const ok = await saveClaimedDraft('other-draft', claim!.id, 'rec_1', { id: 'rec_1' }, null);
    expect(ok).toBe(false);
    expect(h.records.find((r) => r.id === 'rec_1')).toBeUndefined();
    // 草稿里也没有被写回
    const draft = await loadRecordingDraft();
    expect(draft?.meta.recordId).toBeUndefined();
  });

  it('没有保存音频时也能清掉草稿（requireAudio 跟着实际存了什么走）', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));
    const claim = await claimRecordingDraft(meta.id);
    // 存记录但不存音频（设置里关掉了「保存音频」）
    const ok = await saveClaimedDraft(meta.id, claim!.id, 'rec_1', { id: 'rec_1' }, null);
    expect(ok).toBe(true);

    // requireAudio=true 时找不到音频 → 清不掉（草稿留在盘上，
    // 下次启动又提示恢复同一份音频）
    expect(await clearRecordingDraftByRecord(meta.id, 'rec_1', true)).toBe(false);
    expect(await hasRecordingDraft()).toBe(true);
    // requireAudio=false（这次本来就没存音频）→ 清得掉
    expect(await clearRecordingDraftByRecord(meta.id, 'rec_1', false)).toBe(true);
    expect(await hasRecordingDraft()).toBe(false);
  });

  it('写入元数据与音频块后可重组 Blob', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));
    appendRecordingDraftChunk(1, new Blob(['defg']));

    expect(await hasRecordingDraft()).toBe(true);
    const draft = await loadRecordingDraft();
    expect(draft).not.toBeNull();
    expect(draft?.meta.chunkCount).toBe(2);
    expect(draft?.meta.totalBytes).toBe(7);
    expect(draft?.audio.size).toBe(7);
    expect(draft?.audio.type).toBe('audio/webm');
    expect(await draft?.audio.text()).toBe('abcdefg');
    expect(draft?.meta.targetRange).toEqual([100, 200]);
  });

  it('开始新录音会覆盖并清掉旧草稿块', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['old']));
    await loadRecordingDraft();

    await startRecordingDraft({ ...meta, id: 'draft-2' });
    appendRecordingDraftChunk(0, new Blob(['new']));

    const draft = await loadRecordingDraft();
    expect(draft?.meta.id).toBe('draft-2');
    expect(await draft?.audio.text()).toBe('new');
    // 旧草稿块已被删除
    expect(h.kv.has('recording:draft:chunk:draft-1:0')).toBe(false);
  });

  it('recordId 对账：记录存在才算已保存', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));
    markRecordingDraftRecordId('record-1');
    const draft = await loadRecordingDraft();
    expect(draft?.meta.recordId).toBe('record-1');
    expect(await draftRecordExists(draft!.meta)).toBe(false);

    h.records.push({ id: 'record-1' });
    expect(await draftRecordExists(draft!.meta)).toBe(true);
  });

  it('保存成功后对账清理；记录尚未落库时保留草稿', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));
    markRecordingDraftRecordId('record-1');

    await clearRecordingDraftIfSaved();
    expect(await hasRecordingDraft()).toBe(true);

    h.records.push({ id: 'record-1' });
    await clearRecordingDraftIfSaved();
    expect(await hasRecordingDraft()).toBe(false);
  });

  it('要求音频也落库后才清理草稿', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));
    markRecordingDraftRecordId('record-1');
    h.records.push({ id: 'record-1' });

    await clearRecordingDraftIfSaved(true);
    expect(await hasRecordingDraft()).toBe(true);

    h.audio.set('record-1', new Blob(['audio']));
    await clearRecordingDraftIfSaved(true);
    expect(await hasRecordingDraft()).toBe(false);
  });

  it('清理后元数据与音频块一并删除', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));
    await loadRecordingDraft();

    await clearRecordingDraft();
    expect(await hasRecordingDraft()).toBe(false);
    expect(await loadRecordingDraft()).toBeNull();
    expect(h.kv.size).toBe(0);
  });

  it('没有音频块时视为无草稿', async () => {
    await startRecordingDraft(meta);
    expect(await loadRecordingDraft()).toBeNull();
  });
});
