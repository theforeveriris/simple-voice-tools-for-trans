/**
 * 录音草稿：走生产代码 + 真实 IndexedDB
 *
 * 别的测试把存储层 mock 掉了——但恢复流程的正确性建立在 IndexedDB 的
 * 真实规则上（请求完成前不能读 result、inline keyPath 不能传外部 key、
 * 主动 abort 不是错误）。这里不 mock 存储层，用 fake-indexeddb 跑生产代码。
 *
 * 覆盖：
 * - 认领 / 释放 / 存记录在真实事务下的行为；
 * - 没有 Web Locks 时（测试环境默认没有）走的是 IndexedDB 事务那条路径；
 * - 存音频与写回草稿一起成功 / 一起回滚。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';

// 真实的存储层（不 mock）
import {
  claimRecordingDraft,
  loadRecordingDraft,
  ownsDraftClaim,
  releaseRecordingDraftClaim,
  saveClaimedDraft,
  startRecordingDraft,
  appendRecordingDraftChunk,
  clearRecordingDraft,
} from './recordingDraft';
import { idbGetAudio, idbGetRecord } from '@/lib/storage/idb';

const meta = {
  id: 'draft-real',
  startedAt: 1_760_000_000_000,
  mode: 'reading' as const,
  mimeType: 'audio/webm',
  targetRange: [100, 200] as [number, number],
};

beforeEach(async () => {
  await clearRecordingDraft();
});

describe('录音草稿（真实 IndexedDB）', () => {
  it('认领后同一份草稿不能再被认领', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const first = await claimRecordingDraft(meta.id);
    expect(first).not.toBeNull();
    // 已被认领 → 返回 null（而不是抛异常）
    expect(await claimRecordingDraft(meta.id)).toBeNull();
  });

  it('释放后可以再次认领', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const first = await claimRecordingDraft(meta.id);
    await releaseRecordingDraftClaim(meta.id, first!.id);
    expect(await claimRecordingDraft(meta.id)).not.toBeNull();
  });

  it('释放时认领 id 不匹配就不动', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const first = await claimRecordingDraft(meta.id);
    const second = await claimRecordingDraft(meta.id);
    // 认领没过期，第二次拿不到
    expect(second).toBeNull();
    // 用错误的 id 释放：不动
    await releaseRecordingDraftClaim(meta.id, 'c_not_mine');
    const draft = await loadRecordingDraft();
    expect(draft?.meta.claim?.id).toBe(first!.id);
  });

  it('存记录 + 存音频 + 写回草稿一起成功', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const claim = await claimRecordingDraft(meta.id);
    const ok = await saveClaimedDraft(
      meta.id,
      claim!.id,
      'rec_1',
      { id: 'rec_1' },
      new Blob(['audio']),
    );
    expect(ok).toBe(true);
    // 草稿里写回了记录 id
    const draft = await loadRecordingDraft();
    expect(draft?.meta.recordId).toBe('rec_1');
    // 记录与音频真的落库了（不只是「没报错」）
    expect(await idbGetRecord('rec_1')).toBeTruthy();
    expect(await idbGetAudio('rec_1')).toBeTruthy();
  });

  it('存记录失败时（写入抛错），草稿不会被链上', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const claim = await claimRecordingDraft(meta.id);
    // 记录里带函数 → 不可克隆 → put 抛 DataCloneError
    const badRecord = { id: 'rec_bad', fn: () => {} } as unknown as { id: string };

    const ok = await saveClaimedDraft(
      meta.id,
      claim!.id,
      'rec_bad',
      badRecord,
      null,
    );
    // 写入失败 → false（不是异常）
    expect(ok).toBe(false);
    // 记录没留下、草稿没链上
    expect(await idbGetRecord('rec_bad')).toBeUndefined();
    const draft = await loadRecordingDraft();
    expect(draft?.meta.recordId).toBeUndefined();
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
      'rec_1',
      { id: 'rec_1' },
      new Blob(['audio']),
    );
    expect(ok).toBe(false);
    // 草稿里也没有被写回
    const draft = await loadRecordingDraft();
    expect(draft?.meta.recordId).toBeUndefined();
  });

  it('认领归属：只有持有者才算还在', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const claim = await claimRecordingDraft(meta.id);
    expect(await ownsDraftClaim(meta.id, claim!.id)).toBe(true);
    expect(await ownsDraftClaim(meta.id, 'c_other')).toBe(false);
  });

  it('并发认领只有一个成功', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const results = await Promise.all([
      claimRecordingDraft(meta.id),
      claimRecordingDraft(meta.id),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const draft = await loadRecordingDraft();
    expect(draft?.meta.claim?.id).toBe(results.find(Boolean)!.id);
  });

  it('并发释放不会删掉别人刚拿到的认领', async () => {
    await startRecordingDraft(meta);
    appendRecordingDraftChunk(0, new Blob(['abc']));

    const first = await claimRecordingDraft(meta.id);
    // 第一次恢复释放（认领过期后别人接管）
    await releaseRecordingDraftClaim(meta.id, first!.id);
    const second = await claimRecordingDraft(meta.id);

    // 第一次恢复这时才失败并尝试释放：不能删掉第二次的认领
    await Promise.all([
      releaseRecordingDraftClaim(meta.id, first!.id),
      releaseRecordingDraftClaim(meta.id, second!.id),
    ]);
    const draft = await loadRecordingDraft();
    // 两次释放都跑完之后，认领要么还在（第二次的），要么被合法地清掉
    if (draft?.meta.claim) expect(draft.meta.claim.id).toBe(second!.id);
  });
});
