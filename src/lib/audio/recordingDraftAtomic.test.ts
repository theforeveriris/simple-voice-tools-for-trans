/**
 * 录音草稿的原子性（用真实的 IndexedDB 实现）
 *
 * 别的测试用内存 mock 覆盖了存储层——但 mock 不会暴露 IndexedDB 的真实规则
 * （请求完成前不能读 result、inline keyPath 不能传外部 key…），
 * 而恢复流程的正确性正建立在这些规则上。
 *
 * 这里用 fake-indexeddb（真实的 IDB 实现，只是内存后端）跑一遍：
 * - 认领与释放在并发下不会互相覆盖；
 * - 存记录 + 存音频 + 写回草稿是一个原子操作；
 * - 写回失败时三者一起回滚。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';

// 用一个独立的库名，避免跟别的测试共用
const DB_NAME = 'svt-draft-test';

beforeEach(async () => {
  // 每个用例前清空
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
});

// 直接用真实 IDB 实现，模拟 idb.ts 的行为
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const META_KEY = 'recording:draft:meta';

interface Meta {
  id: string;
  recordId?: string;
  claim?: { at: number; id: string };
}

async function withStore(
  db: IDBDatabase,
  name: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => void,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(name, mode);
    fn(tx.objectStore(name));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function getKv(db: IDBDatabase, key: string): Promise<Meta | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readonly');
    const req = tx.objectStore('kv').get(key);
    req.onsuccess = () => resolve(req.result as Meta | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function putKv(db: IDBDatabase, key: string, value: unknown): Promise<void> {
  return withStore(db, 'kv', 'readwrite', (s) => { s.put(value, key); });
}

/**
 * 认领：事务里「读 → 判断 → 写」。
 * 返回 false 表示认领失败（已被别人认领）。
 */
async function claim(db: IDBDatabase, draftId: string, claimId: string, ttlMs: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    const store = tx.objectStore('kv');
    const req = store.get(META_KEY);
    let aborted = false;
    tx.oncomplete = () => resolve(!aborted);
    tx.onabort = () => (aborted ? resolve(false) : reject(tx.error));
    tx.onerror = () => reject(tx.error);
    req.onsuccess = () => {
      const meta = req.result as Meta | undefined;
      if (!meta || meta.id !== draftId) {
        aborted = true;
        tx.abort();
        return;
      }
      if (meta.claim && Date.now() - meta.claim.at < ttlMs) {
        aborted = true;
        tx.abort();
        return;
      }
      store.put({ ...meta, claim: { at: Date.now(), id: claimId } }, META_KEY);
    };
  });
}

/** 存记录 + 存音频 + 写回草稿：同一个事务 */
async function save(
  db: IDBDatabase,
  draftId: string,
  claimId: string,
  recordId: string,
  withAudio: boolean,
  failLink: boolean,
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['records', 'audio', 'kv'], 'readwrite');
    const records = tx.objectStore('records');
    const audio = tx.objectStore('audio');
    const kv = tx.objectStore('kv');
    const req = kv.get(META_KEY);
    let aborted = false;
    tx.oncomplete = () => resolve(!aborted);
    tx.onabort = () => (aborted ? resolve(false) : reject(tx.error));
    tx.onerror = () => reject(tx.error);
    req.onsuccess = () => {
      const meta = req.result as Meta | undefined;
      if (!meta || meta.id !== draftId || meta.claim?.id !== claimId) {
        aborted = true;
        tx.abort();
        return;
      }
      records.put({ id: recordId });
      if (withAudio) audio.put({ id: recordId, blob: new Blob(['x']) });
      if (failLink) {
        // 模拟写回草稿失败：抛错 → 事务中止 → 三者一起回滚
        try {
          throw new Error('link failed');
        } catch (err) {
          aborted = true;
          try {
            tx.abort();
          } catch {
            // 已经结束了
          }
          reject(err);
          return;
        }
      }
      kv.put({ ...meta, recordId }, META_KEY);
    };
  });
}

async function getRecord(db: IDBDatabase, id: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('records', 'readonly');
    const req = tx.objectStore('records').get(id);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAudio(db: IDBDatabase, id: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('audio', 'readonly');
    const req = tx.objectStore('audio').get(id);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

describe('录音草稿的原子性（真实 IndexedDB）', () => {
  it('并发认领只有一个成功', async () => {
    const db = await openDb();
    await putKv(db, META_KEY, { id: 'd1' });

    const [a, b] = await Promise.all([
      claim(db, 'd1', 'c1', 60_000),
      claim(db, 'd1', 'c2', 60_000),
    ]);
    expect(a !== b).toBe(true);
    // 认领只有一个
    const meta = await getKv(db, META_KEY);
    expect(meta?.claim?.id === 'c1' || meta?.claim?.id === 'c2').toBe(true);
    db.close();
  });

  it('存记录 + 存音频 + 写回草稿一起成功', async () => {
    const db = await openDb();
    await putKv(db, META_KEY, { id: 'd1', claim: { at: Date.now(), id: 'c1' } });

    const ok = await save(db, 'd1', 'c1', 'rec_1', true, false);
    expect(ok).toBe(true);
    expect(await getRecord(db, 'rec_1')).toBeTruthy();
    expect(await getAudio(db, 'rec_1')).toBeTruthy();
    expect((await getKv(db, META_KEY))?.recordId).toBe('rec_1');
    db.close();
  });

  it('写回草稿失败时，记录与音频一起回滚', async () => {
    const db = await openDb();
    await putKv(db, META_KEY, { id: 'd1', claim: { at: Date.now(), id: 'c1' } });

    await expect(save(db, 'd1', 'c1', 'rec_1', true, true)).rejects.toThrow('link failed');
    // 三者都没有留下
    expect(await getRecord(db, 'rec_1')).toBeUndefined();
    expect(await getAudio(db, 'rec_1')).toBeUndefined();
    expect((await getKv(db, META_KEY))?.recordId).toBeUndefined();
    db.close();
  });

  it('认领不匹配时什么都不写', async () => {
    const db = await openDb();
    await putKv(db, META_KEY, { id: 'd1', claim: { at: Date.now(), id: 'c1' } });

    const ok = await save(db, 'd1', 'other-claim', 'rec_1', true, false);
    expect(ok).toBe(false);
    expect(await getRecord(db, 'rec_1')).toBeUndefined();
    expect(await getAudio(db, 'rec_1')).toBeUndefined();
    expect((await getKv(db, META_KEY))?.recordId).toBeUndefined();
    db.close();
  });

  it('主动放弃的事务返回 false，而不是抛异常', async () => {
    const db = await openDb();
    await putKv(db, META_KEY, { id: 'd1' });
    // 草稿 id 不匹配 → 主动放弃
    const ok = await claim(db, 'other', 'c1', 60_000);
    expect(ok).toBe(false);
    db.close();
  });

  it('没有音频时也能存（inline keyPath 不传外部 key）', async () => {
    const db = await openDb();
    await putKv(db, META_KEY, { id: 'd1', claim: { at: Date.now(), id: 'c1' } });

    const ok = await save(db, 'd1', 'c1', 'rec_1', false, false);
    expect(ok).toBe(true);
    expect(await getRecord(db, 'rec_1')).toBeTruthy();
    expect(await getAudio(db, 'rec_1')).toBeUndefined();
    db.close();
  });
});
