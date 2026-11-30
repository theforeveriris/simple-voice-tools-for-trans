import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ kv: new Map<string, unknown>() }));

vi.mock('@/lib/storage/idb', () => ({
  idbDeleteKVByPrefix: async (prefix: string) => {
    for (const key of [...h.kv.keys()]) {
      if (key.startsWith(prefix)) h.kv.delete(key);
    }
  },
}));

import { cleanupLegacyGithubBackup } from './legacyCleanup';

describe('cleanupLegacyGithubBackup', () => {
  beforeEach(() => h.kv.clear());

  it('removes every legacy GitHub key and leaves other kv entries alone', async () => {
    h.kv.set('gh:token', 'token');
    h.kv.set('gh:login', 'octocat');
    h.kv.set('gh:lastPush', 1_760_000_000_000);
    h.kv.set('setting:theme', 'monet');

    await cleanupLegacyGithubBackup();

    expect([...h.kv.keys()]).toEqual(['setting:theme']);
  });

  it('cleans keys written back by an older version after a previous run', async () => {
    h.kv.set('gh:token', 'old');
    await cleanupLegacyGithubBackup();

    // 旧版本用同一份存储重新连接 GitHub 后会再次写入
    h.kv.set('gh:token', 'new');
    await cleanupLegacyGithubBackup();

    expect(h.kv.has('gh:token')).toBe(false);
  });
});