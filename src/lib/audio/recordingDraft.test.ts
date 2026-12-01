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
}));

import {
  clearRecordingDraft,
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
    let saved = false;
    const ok = await saveClaimedDraft(meta.id, first!.id, 'rec_1', async () => {
      saved = true;
      return true;
    });
    expect(ok).toBe(false);
    expect(saved).toBe(false);
  });

  it('认领还在时，存记录并写回草稿', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const claim = await claimRecordingDraft(meta.id);
    const ok = await saveClaimedDraft(meta.id, claim!.id, 'rec_1', async () => true);
    expect(ok).toBe(true);
    // 草稿里写回了记录 id
    const draft = await loadRecordingDraft();
    expect(draft?.meta.recordId).toBe('rec_1');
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
