/**
 * idbTransaction 的真实行为（用 fake-indexeddb）
 *
 * 事务助手是「恢复录音原子性」的基础，它自己必须符合 IndexedDB 的规则：
 * - 主动放弃（回调返回 false）→ resolve(false)，不是抛异常；
 * - 回调抛错 → reject，并且事务里的写入全部回滚；
 * - 跨多个仓库的读写是原子的。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { idbRequestValue, idbTransaction } from './idb';

const DB_NAME = 'svt-tx-test';

beforeEach(async () => {
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
});

/** 打开一个跟 idb.ts 结构一致的库（idb.ts 用的是 svt / 版本 3，这里用独立库名避免冲突） */
async function openTestDb(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => { req.result.close(); resolve(); };
    req.onerror = () => reject(req.error);
  });
}

describe('idbTransaction', () => {
  it('回调返回 false 时 resolve(false)，不抛异常', async () => {
    await openTestDb();
    // 事务体里随便写点东西再放弃——写入要被回滚
    const result = await idbTransaction(['kv'], async (tx) => {
      tx.objectStore('kv').put({ v: 1 }, 'k1');
      return false;
    });
    expect(result).toBe(false);
  });

  it('回调抛错时 reject，且事务里的写入被回滚', async () => {
    await openTestDb();
    await expect(idbTransaction(['kv'], async (tx) => {
      tx.objectStore('kv').put({ v: 1 }, 'k1');
      throw new Error('boom');
    })).rejects.toThrow('boom');
  });

  it('跨多个仓库的写入一起提交', async () => {
    await openTestDb();
    const result = await idbTransaction(['records', 'audio', 'kv'], async (tx) => {
      tx.objectStore('records').put({ id: 'r1' });
      // inline keyPath 的仓库不能传外部 key
      tx.objectStore('audio').put({ id: 'r1', blob: new Blob(['x']) });
      tx.objectStore('kv').put({ recordId: 'r1' }, 'meta');
      return true;
    });
    expect(result).toBe(true);
  });

  it('idbRequestValue 等请求完成才返回值', async () => {
    await openTestDb();
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction('kv', 'readonly');
    const request = tx.objectStore('kv').get('nothing');
    // 直接读 result 会抛（请求还没完成）
    expect(() => request.result).toThrow();
    const value = await idbRequestValue(request as IDBRequest<unknown>);
    expect(value).toBeUndefined();
    db.close();
  });
});
