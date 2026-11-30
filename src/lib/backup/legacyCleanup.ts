/**
 * 一次性清理已移除的 GitHub 云备份残留（该功能已从设置与代码中删除）。
 *
 * 旧版本把设备流令牌 / 登录名 / 上次推送时间存在 IndexedDB kv 的
 * `gh:*` 键下；现在没有任何界面能删除它们。启动时删一次并写标记，
 * 失败则保持未清理、下次启动再试。
 *
 * 注意：本地删除不等于撤销 GitHub 授权——连接过 GitHub 的用户仍需
 * 到 GitHub 设置的 Authorized OAuth Apps / Installed GitHub Apps 里移除。
 */
import { idbDeleteKVByPrefix } from '@/lib/storage/idb';

const CLEANED_FLAG = 'svt:cleanup:github-backup-removed';

export async function cleanupLegacyGithubBackup(): Promise<void> {
  try {
    if (localStorage.getItem(CLEANED_FLAG) === '1') return;
  } catch {
    return; // 存储不可用：不强行清理
  }
  try {
    await idbDeleteKVByPrefix('gh:');
    localStorage.setItem(CLEANED_FLAG, '1');
  } catch {
    // IndexedDB 不可用：保持未清理状态，下次启动再试
  }
}