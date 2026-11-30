/**
 * 清理已移除的 GitHub 云备份残留（该功能已从设置与代码中删除）。
 *
 * 旧版本把设备流令牌 / 登录名 / 上次推送时间存在 IndexedDB kv 的
 * `gh:*` 键下；现在没有任何界面能删除它们，所以每次启动都清一次。
 * 不能用一次性标记：旧版本可能在升级后又写回这些键（例如用同一份
 * 存储重新连接 GitHub），标记会让我们永久跳过清理。
 *
 * 失败时静默——IndexedDB 不可用时不阻塞启动，下次启动再试。
 *
 * 注意：本地删除不等于撤销 GitHub 授权——连接过 GitHub 的用户仍需
 * 到 GitHub 设置的 Authorized OAuth Apps / Installed GitHub Apps 里移除。
 */
import { idbDeleteKVByPrefix } from '@/lib/storage/idb';

export async function cleanupLegacyGithubBackup(): Promise<void> {
  try {
    await idbDeleteKVByPrefix('gh:');
  } catch {
    // IndexedDB 不可用：下次启动重试
  }
}