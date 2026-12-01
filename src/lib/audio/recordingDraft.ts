/**
 * 录音草稿：录音过程中把 MediaRecorder 的音频块持续写入 IndexedDB。
 *
 * 目的不是替代正常保存，而是覆盖「App/WebView 被系统杀掉、浏览器崩溃、
 * 切后台太久」这类拿不到 stop() 的场景。成功保存的草稿会在下次启动时
 * 通过 recordId 对账后静默清理；只有找不到对应记录的草稿才会提示恢复。
 */

import {
  idbDeleteKV, idbDeleteKVByPrefix, idbGetAudio, idbGetRecord, idbGetKV, idbPutKV,
  idbRequestValue, idbTransaction, STORE_AUDIO, STORE_KV, STORE_RECORDS,
} from '@/lib/storage/idb';
import type { AnalysisRecord, TestMode } from '@/types';

const META_KEY = 'recording:draft:meta';
const CHUNK_PREFIX = 'recording:draft:chunk:';

export interface RecordingDraftMeta {
  id: string;
  startedAt: number;
  mode: TestMode;
  mimeType: string;
  chunkCount: number;
  totalBytes: number;
  targetRange: [number, number] | null;
  /** stop() 生成记录后写入；下次启动据此判断是否已经正常保存 */
  recordId?: string;
  /** 恢复认领标记：防止同一份草稿被恢复成多条记录 */
  claim?: DraftClaim;
}

export interface RecordingDraft {
  meta: RecordingDraftMeta;
  audio: Blob;
}

let activeMeta: RecordingDraftMeta | null = null;
let queue: Promise<void> = Promise.resolve();
let writeWarned = false;

function chunkKey(id: string, index: number): string {
  return `${CHUNK_PREFIX}${id}:${index}`;
}

function enqueue(task: () => Promise<void>): Promise<void> {
  // 磁盘满 / 隐私模式等失败不能变成未处理的 rejection，也不能卡死后续写入
  queue = queue.then(task).catch((err) => {
    // 配额耗尽时每个块都会失败，只提示一次，避免刷屏
    if (!writeWarned) {
      writeWarned = true;
      console.warn('录音草稿写入失败:', err);
    }
  });
  return queue;
}

/** 开始新录音：先清掉所有旧草稿块（包括 meta 丢失留下的孤儿），再写新元数据 */
export async function startRecordingDraft(meta: Omit<RecordingDraftMeta, 'chunkCount' | 'totalBytes'>): Promise<void> {
  activeMeta = { ...meta, chunkCount: 0, totalBytes: 0 };
  writeWarned = false;
  await enqueue(async () => {
    await idbDeleteKVByPrefix(CHUNK_PREFIX);
    await idbDeleteKV(META_KEY);
    if (activeMeta) await idbPutKV(META_KEY, activeMeta);
  });
}

/** 每 1 秒的 MediaRecorder 数据块 */
export function appendRecordingDraftChunk(index: number, chunk: Blob): void {
  if (!activeMeta) return;
  const meta = activeMeta;
  void enqueue(async () => {
    await idbPutKV(chunkKey(meta.id, index), chunk);
    if (!activeMeta || activeMeta.id !== meta.id) return;
    activeMeta = {
      ...activeMeta,
      chunkCount: Math.max(activeMeta.chunkCount, index + 1),
      totalBytes: activeMeta.totalBytes + chunk.size,
    };
    await idbPutKV(META_KEY, activeMeta);
  });
}

/** stop() 生成记录后调用；不在这里删草稿，留给下次启动对账 */
export function markRecordingDraftRecordId(recordId: string): void {
  if (!activeMeta) return;
  const meta = activeMeta;
  void enqueue(async () => {
    if (!activeMeta || activeMeta.id !== meta.id) return;
    activeMeta = { ...activeMeta, recordId };
    await idbPutKV(META_KEY, activeMeta);
  });
}

/** 读回草稿；调用方负责在恢复/丢弃后 clearRecordingDraft() */
export async function loadRecordingDraft(): Promise<RecordingDraft | null> {
  await queue;
  const meta = await idbGetKV<RecordingDraftMeta>(META_KEY).catch(() => undefined);
  if (!meta) return null;
  const chunks: Blob[] = [];
  for (let index = 0; index < meta.chunkCount; index++) {
    const chunk = await idbGetKV<Blob>(chunkKey(meta.id, index)).catch(() => undefined);
    if (chunk) chunks.push(chunk);
  }
  if (chunks.length === 0) return null;
  return {
    meta,
    audio: new Blob(chunks, { type: meta.mimeType || 'audio/webm' }),
  };
}

/** 是否存在未完成草稿（设置页清理入口用，不读取音频块） */
export async function hasRecordingDraft(): Promise<boolean> {
  await queue;
  const meta = await idbGetKV<RecordingDraftMeta>(META_KEY).catch(() => undefined);
  return Boolean(meta);
}

/** 把恢复后的新记录 id 写回草稿，后续对账才能找到它 */
export async function linkRecordingDraftRecord(recordId: string, draftId?: string): Promise<void> {
  await queue;
  const meta = await idbGetKV<RecordingDraftMeta>(META_KEY).catch(() => undefined);
  if (!meta) return;
  // 指定草稿 id 时只写给那一份：写回时草稿可能已经换成别的了
  if (draftId && meta.id !== draftId) return;
  await idbPutKV(META_KEY, { ...meta, recordId });
}

/**
 * 认领草稿：恢复开始时先占住它，避免同一份草稿被恢复两次。
 *
 * 恢复流程里最慢的一步是 analyzeAudioFile（解码 + 分析，秒级）。
 * 在这之前如果应用被关闭 / 刷新，草稿仍是「未被认领」状态，
 * 下次启动会再次提示恢复 —— 用户点两次就多出两条几乎一样的记录
 * （这正是历史里出现大量重复记录的原因之一）。
 *
 * 认领标记是「时间戳 + 一次性 id」：写进 meta，
 * 认领后 10 分钟内不会再提示；恢复成功或丢弃时清掉。
 */
const CLAIM_TTL_MS = 10 * 60 * 1000;

/** 跨标签页互斥锁的名字（同一浏览器下的所有标签页共用） */
const CLAIM_LOCK = 'svt:recording-draft:claim';

export interface DraftClaim {
  /** 认领时间 */
  at: number;
  /** 一次性 id：同一份草稿的多次认领彼此不同 */
  id: string;
}

/** 尝试认领草稿；已被认领且未过期时返回 null */
export async function claimRecordingDraft(draftId: string): Promise<DraftClaim | null> {
  // 跨标签页互斥：认领是「读 meta → 判断 → 写 meta」三步，
  // 两个标签页同时做会互相覆盖，两个恢复并行 → 又是重复记录。
  // Web Locks 保证同一时刻只有一个标签页能进临界区；
  // 不支持 Web Locks 的环境退化成原来的单标签页行为。
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request(CLAIM_LOCK, { mode: 'exclusive' }, () => claimDraftInner(draftId));
  }
  return claimDraftInner(draftId);
}

/**
 * 认领临界区内部：读 meta、判断、写回。
 *
 * 用一个 IndexedDB 事务完成「读 → 判断 → 写」：两个标签页同时认领时，
 * 事务串行执行，后一个会看到前一个写下的认领，不会互相覆盖。
 */
async function claimDraftInner(draftId: string): Promise<DraftClaim | null> {
  await queue;
  const next: DraftClaim = {
    at: Date.now(),
    id: `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
  };
  const result = await idbTransaction([STORE_KV], async (tx) => {
    const meta = await idbRequestValue(
      tx.objectStore(STORE_KV).get(META_KEY) as IDBRequest<RecordingDraftMeta | undefined>,
    );
    if (!meta || meta.id !== draftId) return false;
    const claim = meta.claim;
    if (claim && Date.now() - claim.at < CLAIM_TTL_MS) return false;
    tx.objectStore(STORE_KV).put({ ...meta, claim: next }, META_KEY);
    return true;
  });
  return result === true ? next : null;
}

/**
 * 认领是否仍然属于我。
 *
 * 认领有 10 分钟的有效期。恢复流程里最慢的一步是 analyzeAudioFile
 * （解码 + 分析，秒级），如果这期间认领过期、另一次恢复接管了草稿，
 * 我这次恢复就变成了「过期的持有者」——再存记录就会覆盖掉别人存的，
 * 或者把 id 写回草稿时指向别人的记录。
 *
 * 所以存记录之前必须确认认领还在我手上。
 */
export async function ownsDraftClaim(draftId: string, claimId: string): Promise<boolean> {
  await queue;
  const meta = await idbGetKV<RecordingDraftMeta>(META_KEY).catch(() => undefined);
  if (!meta || meta.id !== draftId) return false;
  return meta.claim?.id === claimId;
}

/**
 * 在认领仍然有效的前提下保存记录并写回草稿。
 *
 * 整个「检查认领 → 存记录与音频 → 写回草稿」是一个**原子**操作：
 * - 有 Web Locks 时用跨标签页锁（另一次恢复插不进中间），
 *   并且写操作用 IndexedDB 事务（写回失败不会留下「记录存了、草稿没链上」）；
 * - 没有 Web Locks 时靠 IndexedDB 事务本身保证原子性。
 *
 * 返回 false 表示认领已经不属于我了——调用方不该再存记录。
 */
export async function saveClaimedDraft(
  draftId: string,
  claimId: string,
  recordId: string,
  record: unknown,
  audio: Blob | null,
): Promise<boolean> {
  // 没有 Web Locks 时靠 IndexedDB 事务保证原子性：
  // 「检查认领 → 存记录与音频 → 写回草稿」在同一个 readwrite 事务里，
  // 别的标签页看不到中间状态，也不会插进中间。
  // （有 Web Locks 时用锁更简单：整个临界区互斥。）
  if (typeof navigator === 'undefined' || !navigator.locks) {
    return saveClaimedDraftAtomic(draftId, claimId, recordId, record, audio);
  }
  return navigator.locks.request(CLAIM_LOCK, { mode: 'exclusive' }, async () => {
    // 锁内仍然要检查认领：锁只保证互斥，不保证认领还是我的
    if (!(await ownsDraftClaim(draftId, claimId))) return false;
    // 写入也用事务：写回草稿失败时，记录与音频一起回滚——
    // 否则会出现「记录存了、草稿却没链上」，下次启动又提示恢复同一份音频。
    const result = await idbTransaction(
      [STORE_RECORDS, STORE_AUDIO, STORE_KV],
      async (tx) => {
        const current = await idbRequestValue(
          tx.objectStore(STORE_KV).get(META_KEY) as IDBRequest<RecordingDraftMeta | undefined>,
        );
        if (!current || current.id !== draftId) return false;
        if (current.claim?.id !== claimId) return false;
        tx.objectStore(STORE_RECORDS).put(record);
        if (audio) tx.objectStore(STORE_AUDIO).put({ id: recordId, blob: audio });
        tx.objectStore(STORE_KV).put({ ...current, recordId }, META_KEY);
        return true;
      },
    );
    return result === true;
  });
}

/**
 * 没有 Web Locks 时的原子保存：全部写在一个 IndexedDB 事务里。
 *
 * 事务体里先读草稿的认领——不匹配就放弃（回滚）。
 * 读与写都在同一个事务里，别的标签页要么看到事务前、要么看到事务后，
 * 不会看到中间状态，所以「检查通过之后认领被接管」这种情况不会发生。
 */
async function saveClaimedDraftAtomic(
  draftId: string,
  claimId: string,
  recordId: string,
  record: unknown,
  audio: Blob | null,
): Promise<boolean> {
  const result = await idbTransaction(
    [STORE_RECORDS, STORE_AUDIO, STORE_KV],
    async (tx) => {
      // 读值必须等请求完成：直接读 request.result 会抛 InvalidStateError
      // （事务随之中止）。
      const current = await idbRequestValue(
        tx.objectStore(STORE_KV).get(META_KEY) as IDBRequest<RecordingDraftMeta | undefined>,
      );
      if (!current || current.id !== draftId) return false;
      if (current.claim?.id !== claimId) return false;
      tx.objectStore(STORE_RECORDS).put(record);
      // 音频仓库用 inline keyPath（{ id, blob }），不能给 put 传外部 key
      if (audio) tx.objectStore(STORE_AUDIO).put({ id: recordId, blob: audio });
      tx.objectStore(STORE_KV).put({ ...current, recordId }, META_KEY);
      return true;
    },
  );
  return result === true;
}

/**
 * 释放认领（恢复失败或丢弃后，让草稿可以再次被提示）。
 *
 * 只释放「自己拿到的那次」认领：认领过期后另一次恢复可能已经拿到新的认领，
 * 这时按 draftId 无条件删除会把别人的认领也删掉，导致两次恢复并行。
 * 因此要同时匹配认领 id。
 */
export async function releaseRecordingDraftClaim(
  draftId: string,
  claimId?: string,
): Promise<void> {
  // 同样要跨标签页互斥：读 meta → 判断 → 写 meta 三步，
  // 两个标签页同时释放会互相覆盖，删掉别人刚写下的认领。
  if (typeof navigator !== 'undefined' && navigator.locks) {
    await navigator.locks.request(CLAIM_LOCK, { mode: 'exclusive' }, () => releaseClaimInner(draftId, claimId));
    return;
  }
  await releaseClaimInner(draftId, claimId);
}

/**
 * 释放认领的临界区内部。
 *
 * 同样用事务完成「读 → 判断 → 写」：从旧快照写回会把别人刚写下的
 * 认领或记录 id 覆盖掉（快照是读的时候的，读之后别人可能已经改过）。
 */
async function releaseClaimInner(draftId: string, claimId?: string): Promise<void> {
  await queue;
  await idbTransaction([STORE_KV], async (tx) => {
    const meta = await idbRequestValue(
      tx.objectStore(STORE_KV).get(META_KEY) as IDBRequest<RecordingDraftMeta | undefined>,
    );
    if (!meta || meta.id !== draftId || !meta.claim) return false;
    if (claimId && meta.claim.id !== claimId) return false; // 认领已被别人接管
    const rest: RecordingDraftMeta = { ...meta };
    delete rest.claim;
    tx.objectStore(STORE_KV).put(rest, META_KEY);
    return true;
  });
}

/**
 * 草稿对应的记录是否已经正常落库。
 * @param requireAudio 录音草稿只在保存音频时创建；恢复/正常保存都应确认音频也在
 */
export async function draftRecordExists(
  meta: RecordingDraftMeta,
  requireAudio = false,
): Promise<boolean> {
  if (!meta.recordId) return false;
  const record = await idbGetRecord<AnalysisRecord>(meta.recordId).catch(() => undefined);
  if (!record) return false;
  if (requireAudio) {
    const audio = await idbGetAudio(meta.recordId).catch(() => null);
    if (!audio) return false;
  }
  return true;
}

/** 正常保存成功后延迟对账清理；记录/音频尚未落库时保留草稿，交给下次启动恢复 */
export async function clearRecordingDraftIfSaved(requireAudio = false): Promise<void> {
  await queue;
  const meta = await idbGetKV<RecordingDraftMeta>(META_KEY).catch(() => undefined);
  if (!meta) return;
  if (await draftRecordExists(meta, requireAudio)) await clearRecordingDraft(meta.id);
}

/**
 * 按已知的记录 id 清理草稿。
 *
 * 恢复流程里「写回 recordId 到草稿」这一步可能失败（IndexedDB 错误），
 * 此时草稿里没有 recordId，对账就找不到那条记录，草稿留在盘上——
 * 认领过期后下次启动又会提示恢复同一份音频。
 *
 * 这个函数绕过对账：调用方已经知道记录 id（恢复流程里由草稿 id 派生），
 * 直接按它确认记录与音频都在，然后清掉草稿。
 */
export async function clearRecordingDraftByRecord(
  draftId: string,
  recordId: string,
  requireAudio = false,
): Promise<boolean> {
  await queue;
  const meta = await idbGetKV<RecordingDraftMeta>(META_KEY).catch(() => undefined);
  if (!meta || meta.id !== draftId) return false;
  const record = await idbGetRecord<AnalysisRecord>(recordId).catch(() => undefined);
  if (!record) return false;
  if (requireAudio) {
    const audio = await idbGetAudio(recordId).catch(() => null);
    if (!audio) return false;
  }
  await clearRecordingDraft(draftId);
  return true;
}

/**
 * 清理草稿。
 * @param targetId 指定要删的草稿 id；不传则清当前 meta。
 *   指定 id 时不会误删排队期间刚开始的新录音。
 */
export async function clearRecordingDraft(targetId?: string): Promise<void> {
  const id = targetId ?? activeMeta?.id;
  await enqueue(async () => {
    if (id) {
      await idbDeleteKVByPrefix(`${CHUNK_PREFIX}${id}:`);
      const meta = await idbGetKV<RecordingDraftMeta>(META_KEY).catch(() => undefined);
      if (meta && meta.id !== id) return; // 期间已开始新录音：保留新 meta
      await idbDeleteKV(META_KEY);
      if (activeMeta?.id === id) activeMeta = null;
      return;
    }
    await idbDeleteKVByPrefix(CHUNK_PREFIX);
    await idbDeleteKV(META_KEY);
    activeMeta = null;
  });
}

/** 录音过短等不落记录的场景：立即丢弃，不等下次启动 */
export function discardRecordingDraft(): void {
  // 捕获当前草稿 id，避免清理任务排队期间误伤下一次录音
  void clearRecordingDraft(activeMeta?.id);
  activeMeta = null;
}
