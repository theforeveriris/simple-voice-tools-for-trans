/**
 * 录音草稿的原子性（生产代码 + 真实 IndexedDB）
 *
 * 覆盖评审要求的两点：
 * - **用生产函数**，不是在测试里重写一遍逻辑：
 *   claimRecordingDraft / releaseRecordingDraftClaim / saveClaimedDraft；
 * - **注入失败**：写回草稿与写音频都失败时，记录、音频、写回必须一起回滚。
 *
 * fake-indexeddb 是真实的 IDB 实现（内存后端）：
 * 不可克隆的值会让 put 同步抛 DataCloneError——正好用来注入写入失败。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';

import {
  claimRecordingDraft,
  loadRecordingDraft,
  releaseRecordingDraftClaim,
  saveClaimedDraft,
  startRecordingDraft,
  appendRecordingDraftChunk,
  clearRecordingDraft,
} from './recordingDraft';
import { idbGetRecord, idbGetAudio, idbGetKV } from '@/lib/storage/idb';

const META_KEY = 'recording:draft:meta';

const meta = {
  id: 'draft-atomic',
  startedAt: 1_760_000_000_000,
  mode: 'reading' as const,
  mimeType: 'audio/webm',
  targetRange: [100, 200] as [number, number],
};

/** 读回记录 / 音频 / 草稿 meta，确认实际落库状态 */
async function readBack(recordId: string) {
  return {
    record: await idbGetRecord(recordId).catch(() => undefined),
    audio: await idbGetAudio(recordId).catch(() => null),
    meta: await idbGetKV<{ recordId?: string }>(META_KEY).catch(() => undefined),
  };
}

beforeEach(async () => {
  await clearRecordingDraft();
});

describe('录音草稿的原子性（生产代码 + 真实 IndexedDB）', () => {
  it('并发认领只有一个成功', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const results = await Promise.all([
      claimRecordingDraft(meta.id),
      claimRecordingDraft(meta.id),
    ]);
    // 只有一个拿到认领
    expect(results.filter(Boolean)).toHaveLength(1);
    // 草稿里的认领就是拿到的那一个
    const draft = await loadRecordingDraft();
    expect(draft?.meta.claim?.id).toBe(results.find(Boolean)!.id);
  });

  it('存记录 + 存音频 + 写回草稿一起成功', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));
    const claim = await claimRecordingDraft(meta.id);

    const ok = await saveClaimedDraft(
      meta.id,
      claim!.id,
      'rec_ok',
      { id: 'rec_ok' },
      new Blob(['audio']),
    );
    expect(ok).toBe(true);

    // 三样都真的落库了
    const back = await readBack('rec_ok');
    expect(back.record).toBeTruthy();
    expect(back.audio).toBeTruthy();
    expect(back.meta?.recordId).toBe('rec_ok');
  });

  it('写音频失败时，记录与写回一起回滚', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));
    const claim = await claimRecordingDraft(meta.id);

    // 音频是带函数的 Blob → 不可克隆 → put 抛 DataCloneError
    const badAudio = { id: 'rec_bad', blob: new Blob(['x']) } as unknown as Blob;
    Object.defineProperty(badAudio, 'blob', {
      value: { toString: () => 'not-cloneable' },
      enumerable: true,
    });

    const ok = await saveClaimedDraft(
      meta.id,
      claim!.id,
      'rec_bad',
      { id: 'rec_bad' },
      badAudio,
    );
    expect(ok).toBe(false);

    // 记录没有留下、草稿没有链上
    const back = await readBack('rec_bad');
    expect(back.record).toBeUndefined();
    expect(back.meta?.recordId).toBeUndefined();
  });

  it('写记录失败时，草稿不会被链上', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));
    const claim = await claimRecordingDraft(meta.id);

    // 记录里带函数 → 不可克隆 → put 抛 DataCloneError
    const badRecord = { id: 'rec_bad2', fn: () => {} } as unknown as { id: string };

    const ok = await saveClaimedDraft(
      meta.id,
      claim!.id,
      'rec_bad2',
      badRecord,
      null,
    );
    expect(ok).toBe(false);

    const back = await readBack('rec_bad2');
    expect(back.record).toBeUndefined();
    expect(back.meta?.recordId).toBeUndefined();
  });

  it('认领被接管后不能存记录', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const first = await claimRecordingDraft(meta.id);
    // 模拟另一次恢复接管
    await releaseRecordingDraftClaim(meta.id, first!.id);
    const second = await claimRecordingDraft(meta.id);
    expect(second).not.toBeNull();

    // 第一次恢复这时才想存：认领已经不是它的了
    const ok = await saveClaimedDraft(
      meta.id,
      first!.id,
      'rec_stale',
      { id: 'rec_stale' },
      new Blob(['audio']),
    );
    expect(ok).toBe(false);
    const back = await readBack('rec_stale');
    expect(back.record).toBeUndefined();
    expect(back.meta?.recordId).toBeUndefined();
  });

  it('并发释放不会删掉别人刚拿到的认领', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const first = await claimRecordingDraft(meta.id);
    // 第一次恢复释放（它的认领过期后别人接管）
    await releaseRecordingDraftClaim(meta.id, first!.id);
    const second = await claimRecordingDraft(meta.id);

    // 第一次恢复这时才失败并尝试释放：不能删掉第二次的认领
    await releaseRecordingDraftClaim(meta.id, first!.id);
    const draft = await loadRecordingDraft();
    expect(draft?.meta.claim?.id).toBe(second!.id);
  });
});
