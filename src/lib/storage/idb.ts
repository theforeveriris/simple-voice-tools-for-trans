/**
 * IndexedDB 存储层（零依赖封装）
 * 三个对象仓库：
 *   records — 分析记录（不含音频），keyPath = id
 *   audio   — 录音音频 Blob，keyPath = id（与分析记录同 id 关联）
 *   kv      — 杂项键值（GitHub 备份 token 等敏感态，不进 localStorage）
 * 所有操作返回 Promise；打开失败时全局降级为「不可用」，由上层提示。
 */

const DB_NAME = 'svt';
const DB_VERSION = 3;

export const STORE_RECORDS = 'records';
export const STORE_AUDIO = 'audio';
export const STORE_TRASH = 'trash';
export const STORE_KV = 'kv';

let dbPromise: Promise<IDBDatabase> | null = null;
let unavailable = false;

function openDb(): Promise<IDBDatabase> {
  if (unavailable) return Promise.reject(new Error('IndexedDB unavailable'));
  if (!dbPromise) {
    let blocked = false;
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unsupported'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_RECORDS)) {
          db.createObjectStore(STORE_RECORDS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_AUDIO)) {
          db.createObjectStore(STORE_AUDIO, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_TRASH)) {
          db.createObjectStore(STORE_TRASH, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        // 别的标签页请求升级版本时主动让路：长期连接会一直阻塞升级
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
      // 版本升级被其他标签页阻塞：瞬态而非终态，reject 本次调用但不锁死
      req.onblocked = () => {
        blocked = true;
        reject(new Error('IndexedDB blocked'));
      };
    });
    dbPromise.catch(() => {
      // blocked 解除后可重开，丢弃本次 promise 让后续调用重试；
      // 其余失败（不支持/打开失败）按永久不可用降级
      dbPromise = null;
      if (!blocked) unavailable = true;
    });
  }
  return dbPromise;
}

async function withStore<T>(
  name: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(name, mode);
    const store = tx.objectStore(name);
    let request: IDBRequest<T> | void;
    try {
      request = fn(store);
    } catch (err) {
      reject(err);
      return;
    }
    tx.oncomplete = () => resolve(request ? (request as IDBRequest<T>).result : (undefined as T));
    tx.onerror = () => reject(tx.error ?? new Error('Transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
  });
}

/* ------------------------------ 记录仓库 ------------------------------ */

export async function idbGetAllRecords<T>(): Promise<T[]> {
  return withStore<T[]>(STORE_RECORDS, 'readonly', (s) => s.getAll());
}

export async function idbGetRecord<T>(id: string): Promise<T | undefined> {
  return withStore<T | undefined>(STORE_RECORDS, 'readonly', (s) => s.get(id) as IDBRequest<T | undefined>);
}

/** LAN 接收：查重和写入同一事务，保留并发恢复的记录、音频及回收站。 */
export async function idbInsertMissing(
  record: { id: string },
  audio: Blob | undefined,
  signal: AbortSignal,
): Promise<{ inserted: boolean; addedAudio: boolean }> {
  const db = await openDb();
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_RECORDS, STORE_AUDIO, STORE_TRASH], 'readwrite');
    const abort = () => { try { tx.abort(); } catch { /* already committing */ } };
    signal.addEventListener('abort', abort);
    let inserted = false;
    let addedAudio = false;
    tx.onabort = () => {
      signal.removeEventListener('abort', abort);
      reject(tx.error ?? new Error('Sync cancelled'));
    };
    tx.oncomplete = () => {
      signal.removeEventListener('abort', abort);
      resolve({ inserted, addedAudio });
    };
    const records = tx.objectStore(STORE_RECORDS);
    const blobs = tx.objectStore(STORE_AUDIO);
    const existing = records.getKey(record.id);
    const trash = tx.objectStore(STORE_TRASH).getKey(record.id);
    const existingAudio = blobs.getKey(record.id);
    // 三个 getKey 各自独立完成，全部就绪后再决定是否写入
    let pending = 3;
    const ready = () => {
      pending -= 1;
      if (pending > 0) return;
      if (existing.result !== undefined || trash.result !== undefined) return;
      records.add(record);
      inserted = true;
      if (audio && existingAudio.result === undefined) {
        blobs.add({ id: record.id, blob: audio });
        addedAudio = true;
      }
    };
    existing.onsuccess = ready;
    trash.onsuccess = ready;
    existingAudio.onsuccess = ready;
  });
}

/** 撤销上面刚插入的记录（清空历史后到达的同步数据不应复活）。 */
export async function idbRemoveInserted(id: string, removeAudio: boolean): Promise<void> {
  const stores = removeAudio ? [STORE_RECORDS, STORE_AUDIO] : [STORE_RECORDS];
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    tx.objectStore(STORE_RECORDS).delete(id);
    if (removeAudio) tx.objectStore(STORE_AUDIO).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
  });
}

export function idbPutRecord(record: unknown): Promise<void> {
  return withStore(STORE_RECORDS, 'readwrite', (s) => {
    s.put(record);
  });
}

export function idbPutRecords(records: unknown[]): Promise<void> {
  return withStore(STORE_RECORDS, 'readwrite', (s) => {
    for (const r of records) s.put(r);
  });
}

export function idbDeleteRecord(id: string): Promise<void> {
  return withStore(STORE_RECORDS, 'readwrite', (s) => s.delete(id));
}

export function idbClearRecords(): Promise<void> {
  return withStore(STORE_RECORDS, 'readwrite', (s) => s.clear());
}

/* ------------------------------ 音频仓库 ------------------------------ */

export async function idbGetAudio(id: string): Promise<Blob | null> {
  const val = await withStore<{ id: string; blob: Blob } | undefined>(
    STORE_AUDIO,
    'readonly',
    (s) => s.get(id),
  );
  return val?.blob ?? null;
}

export function idbPutAudio(id: string, blob: Blob): Promise<void> {
  return withStore(STORE_AUDIO, 'readwrite', (s) => {
    s.put({ id, blob });
  });
}

export function idbDeleteAudio(id: string): Promise<void> {
  return withStore(STORE_AUDIO, 'readwrite', (s) => s.delete(id));
}

export function idbClearAudio(): Promise<void> {
  return withStore(STORE_AUDIO, 'readwrite', (s) => s.clear());
}

/** 枚举全部音频条目（用于备份与存储用量统计；blob.size 不读取内容，开销小） */
export async function idbGetAllAudio<T>(): Promise<T[]> {
  return withStore<T[]>(STORE_AUDIO, 'readonly', (s) => s.getAll());
}

/* ------------------------------- 回收站仓库 ------------------------------- */

/** 回收站条目：记录本体 + 删除时间；音频仍留在 audio 仓库，恢复时无需重写 */
export interface TrashedRecord<T> {
  id: string;
  deletedAt: number;
  record: T;
}

export async function idbGetAllTrash<T>(): Promise<TrashedRecord<T>[]> {
  return withStore<TrashedRecord<T>[]>(STORE_TRASH, 'readonly', (s) => s.getAll());
}

export function idbPutTrash<T>(item: TrashedRecord<T>): Promise<void> {
  return withStore(STORE_TRASH, 'readwrite', (s) => {
    s.put(item);
  });
}

export function idbDeleteTrash(id: string): Promise<void> {
  return withStore(STORE_TRASH, 'readwrite', (s) => s.delete(id));
}

export function idbClearTrash(): Promise<void> {
  return withStore(STORE_TRASH, 'readwrite', (s) => s.clear());
}

function trashTx(stores: string[], run: (tx: IDBTransaction) => void): Promise<void> {
  return openDb().then((db) => new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    run(tx);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB trash transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB trash transaction aborted'));
  }));
}

/** 记录 → 回收站（同一事务，避免只删了记录却没写回收站） */
export function idbMoveRecordToTrash<T>(item: TrashedRecord<T>): Promise<void> {
  return trashTx([STORE_RECORDS, STORE_TRASH], (tx) => {
    tx.objectStore(STORE_TRASH).put(item);
    tx.objectStore(STORE_RECORDS).delete(item.id);
  });
}

/** 回收站 → 记录（整批同一事务） */
export function idbRestoreTrashBatch<T>(items: TrashedRecord<T>[]): Promise<void> {
  return trashTx([STORE_RECORDS, STORE_TRASH], (tx) => {
    const records = tx.objectStore(STORE_RECORDS);
    const trash = tx.objectStore(STORE_TRASH);
    for (const item of items) {
      records.put(item.record);
      trash.delete(item.id);
    }
  });
}

/**
 * 永久删除回收站条目并释放音频（同一事务）。
 * 先确认回收站条目仍存在、且没有同 id 的活记录：另一标签页可能已经恢复/清空，
 * 不能拿过期的 id 误删刚恢复的音频。
 */
export function idbPurgeTrash(ids: string[]): Promise<void> {
  return openDb().then((db) => new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_TRASH, STORE_RECORDS, STORE_AUDIO], 'readwrite');
    const trash = tx.objectStore(STORE_TRASH);
    const records = tx.objectStore(STORE_RECORDS);
    const audio = tx.objectStore(STORE_AUDIO);
    for (const id of ids) {
      const trashGet = trash.get(id);
      trashGet.onsuccess = () => {
        if (!trashGet.result) return;
        const recordGet = records.get(id);
        recordGet.onsuccess = () => {
          // 记录仍存活：只清理过期的回收站条目，保留音频
          if (recordGet.result) {
            trash.delete(id);
            return;
          }
          trash.delete(id);
          audio.delete(id);
        };
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB trash transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB trash transaction aborted'));
  }));
}

/* ------------------------------- 键值仓库 ------------------------------- */

/** 清空全部记录、音频与 kv（应用锁「清除所有数据」用） */
export async function idbClearAll(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_RECORDS, STORE_AUDIO, STORE_TRASH, STORE_KV], 'readwrite');
    tx.objectStore(STORE_RECORDS).clear();
    tx.objectStore(STORE_AUDIO).clear();
    tx.objectStore(STORE_TRASH).clear();
    tx.objectStore(STORE_KV).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB clear failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB clear aborted'));
  });
}

export async function idbGetKV<T>(key: string): Promise<T | undefined> {
  return withStore<T | undefined>(STORE_KV, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
}

/**
 * 跨仓库的原子事务。
 *
 * 恢复录音的「存记录 + 写回草稿」必须是一个整体：
 * 中间如果被另一个标签页插进来（认领被接管），就会出现
 * 「记录存了、草稿却指向别人的记录」这种错位。
 *
 * IndexedDB 的事务在同一个 readwrite 事务里覆盖多个仓库时是原子的：
 * 提交前别的标签页看不到中间状态，事务之间也不会互相穿插。
 *
 * 注意事务里的读取：**不能直接读 \`IDBRequest.result\`**——
请求还没完成时
 * 读它会抛 InvalidStateError。要用 \`await\` 等请求完成（见 idbRequestValue）。
 *
 * @param stores 参与的仓库名
 * @param fn 事务体：拿到各仓库的对象存储后自己读写；
 *   返回 false 表示放弃（事务回滚，不做任何写入）
 */
export function idbTransaction<T>(
  stores: string[],
  fn: (tx: IDBTransaction) => T | Promise<T> | false,
  options?: { onError?: (err: unknown) => void },
): Promise<T | false> {
  const db = openDb();
  return db.then((database) => new Promise<T | false>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = database.transaction(stores, 'readwrite');
    } catch (err) {
      reject(err);
      return;
    }
    let result: T | undefined;
    // 「主动放弃」与「真的出错」要分开：
    // 主动放弃时我们调用 tx.abort()，事务会触发 onerror / onabort ——那是
    // **预期**的结果，不该当成错误 reject（否则「草稿已被别人认领」会变成
    // 一个异常，而不是一个「false」）。
    let aborted = false;
    let failure: unknown = null;
    let settled = false;
    const settleFalse = () => {
      if (settled) return;
      settled = true;
      resolve(false);
    };
    tx.oncomplete = () => {
      if (settled) return;
      settled = true;
      if (aborted) resolve(false);
      else resolve(result as T);
    };
    tx.onerror = () => {
      // 主动放弃也会触发 onerror：那是预期结果
      if (aborted) {
        settleFalse();
        return;
      }
      if (settled) return;
      settled = true;
      reject(tx.error ?? new Error('Transaction failed'));
    };
    tx.onabort = () => {
      if (aborted) {
        settleFalse();
        return;
      }
      if (settled) return;
      settled = true;
      reject(tx.error ?? failure ?? new Error('Transaction aborted'));
    };
    void (async () => {
      try {
        const value = await fn(tx);
        if (value === false) {
          // 放弃：回滚，不写入任何东西
          aborted = true;
          try {
            tx.abort();
          } catch {
            // 事务已经结束了
            settleFalse();
          }
          return;
        }
        result = value;
      } catch (err) {
        failure = err;
        aborted = true;
        try {
          tx.abort();
        } catch {
          // 事务已经结束了
        }
        // 写入失败（DataCloneError / 配额满 / 约束冲突…）：
        // 事务已经回滚，调用方要的是「没存成」而不是一个异常。
        // 但如果调用方想区分原因，可以看 options.onError。
        options?.onError?.(err);
        settleFalse();
      }
    })();
  }));
}

/**
 * 等一个 IndexedDB 请求完成并取它的结果。
 *
 * 事务里读值必须走这里：直接读 \`request.result\` 在请求完成前会抛
 * InvalidStateError（事务会因此中止）。
 */
export function idbRequestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

export function idbPutKV(key: string, value: unknown): Promise<void> {
  return withStore(STORE_KV, 'readwrite', (s) => {
    s.put(value, key);
  });
}

export function idbDeleteKV(key: string): Promise<void> {
  return withStore(STORE_KV, 'readwrite', (s) => {
    s.delete(key);
  });
}

/** 删除 kv 中指定前缀的全部键（录音草稿清理用） */
export async function idbDeleteKVByPrefix(prefix: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readwrite');
    const store = tx.objectStore(STORE_KV);
    const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
    const cursor = store.openKeyCursor(range);
    cursor.onsuccess = () => {
      const current = cursor.result;
      if (!current) return;
      store.delete(current.primaryKey);
      current.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete prefix failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB delete prefix aborted'));
  });
}
