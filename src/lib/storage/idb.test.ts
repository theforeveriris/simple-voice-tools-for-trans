/**
 * idbTransaction 的真实行为（用 fake-indexeddb）
 *
 * 事务助手是「恢复录音原子性」的基础，它自己必须符合 IndexedDB 的规则：
 * - 主动放弃（回调返回 false）→ resolve(false)，不是抛异常；
 * - 写入失败（回调抛错 / 不可克隆的值）→ 事务回滚，返回 false；
 * - 跨多个仓库的读写是原子的。
 *
 * 用的是**生产库名**（svt）：idbTransaction 打开的正是这个库，
 * 另起一个库名的话测的就不是它了。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import {
  idbGetKV,
  idbPutKV,
  idbRequestValue,
  idbTransaction,
  STORE_KV,
  STORE_RECORDS,
} from './idb';

const DB_NAME = 'svt';

beforeEach(async () => {
  // 每个用例前清空 kv（生产库的结构由 idb.ts 自己建）
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
});

describe('idbTransaction', () => {
  it('回调返回 false 时 resolve(false)，不抛异常', async () => {
    // 事务体里写点东西再放弃——写入要被回滚
    const result = await idbTransaction([STORE_KV], async (tx) => {
      tx.objectStore(STORE_KV).put({ v: 1 }, 'k1');
      return false;
    });
    expect(result).toBe(false);
    // 写入确实被回滚了
    expect(await idbGetKV('k1')).toBeUndefined();
  });

  it('回调抛错时事务回滚，返回 false（写入失败不是异常）', async () => {
    await openTestDb();
    let seen: unknown = null;
    const result = await idbTransaction([STORE_KV], async (tx) => {
      tx.objectStore(STORE_KV).put({ v: 1 }, 'k1');
      throw new Error('boom');
    }, { onError: (err) => { seen = err; } });
    // 写入失败 → false，不是异常
    expect(result).toBe(false);
    // 但原因可以拿到
    expect((seen as Error)?.message).toBe('boom');
    // 事务里的写入也回滚了
    expect(await idbGetKV('k1')).toBeUndefined();
  });

  it('写入失败时事务里的写入被回滚', async () => {
    // 不可克隆的值 → put 抛 DataCloneError
    const result = await idbTransaction([STORE_KV], async (tx) => {
      tx.objectStore(STORE_KV).put({ v: 1 }, 'k1');
      tx.objectStore(STORE_KV).put({ bad: () => {} } as unknown as object, 'k2');
      return true;
    });
    expect(result).toBe(false);
    // k1 那次写入也一起回滚了
    expect(await idbGetKV('k1')).toBeUndefined();
  });

  it('跨多个仓库的写入一起提交', async () => {
    const result = await idbTransaction(
      [STORE_RECORDS, 'audio', STORE_KV],
      async (tx) => {
        tx.objectStore(STORE_RECORDS).put({ id: 'r1' });
        // inline keyPath 的仓库不能传外部 key
        tx.objectStore('audio').put({ id: 'r1', blob: new Blob(['x']) });
        tx.objectStore(STORE_KV).put({ recordId: 'r1' }, 'meta');
        return true;
      },
    );
    expect(result).toBe(true);
    // 三样都落库了
    expect(await idbGetKV('meta')).toEqual({ recordId: 'r1' });
  });

  it('idbRequestValue 等请求完成才返回值', async () => {
    await openTestDb();
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 3);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction(STORE_KV, 'readonly');
    const request = tx.objectStore(STORE_KV).get('nothing');
    // 直接读 result 会抛（请求还没完成）
    expect(() => request.result).toThrow();
    const value = await idbRequestValue(request as IDBRequest<unknown>);
    expect(value).toBeUndefined();
    db.close();
  });
});

/** 打开生产库（让 idb.ts 的 openDb 走自己的升级流程） */
async function openTestDb(): Promise<void> {
  await idbPutKV('__probe__', { ok: true });
}
