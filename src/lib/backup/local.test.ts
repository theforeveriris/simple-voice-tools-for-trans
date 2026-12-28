import { beforeEach, expect, it, vi } from 'vitest';
import { getAutoBackupState, maybeAutoBackup, pickAutoBackupFolder, runAutoBackupNow } from './local';

const file = vi.hoisted(() => ({
  folderState: vi.fn(), pickFolder: vi.fn(), createInFolder: vi.fn(), write: vi.fn(), finish: vi.fn(),
}));
const build = vi.hoisted(() => vi.fn());
const enabled = vi.hoisted(() => vi.fn());
const success = vi.hoisted(() => vi.fn());
vi.mock('@/lib/platform', () => ({ isNative: true, BackupFile: file }));
vi.mock('@/lib/export/backup', () => ({ buildFullBackupZip: build }));
vi.mock('@/lib/backup/crypto', () => ({
  isLocalBackupEncryptionEnabled: enabled,
  isBackupEncryptionUnlocked: () => true,
  encryptForBackup: () => new Uint8Array([42]),
}));
vi.mock('@/i18n', () => ({ t: (key: string) => key }));
vi.mock('sonner', () => ({ toast: { success, error: vi.fn() } }));

beforeEach(() => {
  vi.clearAllMocks();
  file.folderState.mockResolvedValue({ configured: true, granted: true, lastTs: 0, generation: '1' });
  build.mockResolvedValue({ filename: 'voice-backup-20261228.zip', blob: new Blob(['private']) });
  enabled.mockResolvedValue(false);
});

it('取消选择后仍显示原目录授权，失去授权后不打包', async () => {
  file.pickFolder.mockResolvedValue({ cancelled: true });
  expect(await pickAutoBackupFolder()).toBe(false);
  expect(await getAutoBackupState()).toMatchObject({ hasHandle: true, permission: 'granted' });
  file.folderState.mockResolvedValue({ configured: true, granted: false, lastTs: 0 });
  await runAutoBackupNow();
  expect(build).not.toHaveBeenCalled();
});

it('按原生目录的上次成功时间跳过本周启动备份，立即备份只写入密文', async () => {
  file.folderState.mockResolvedValue({ configured: true, granted: true, lastTs: Date.now(), generation: '1' });
  enabled.mockResolvedValue(true);
  await maybeAutoBackup('launch');
  expect(build).not.toHaveBeenCalled();
  await runAutoBackupNow();
  expect(file.createInFolder).toHaveBeenCalledWith({ filename: 'voice-backup-20261228.svtz', generation: '1' });
  expect(file.write).toHaveBeenCalledWith({ data: 'Kg==' });
  expect(file.finish).toHaveBeenCalledWith({ success: true });
  expect(success).toHaveBeenCalledOnce();
});

it('创建文件时打开加密则放弃本次写入', async () => {
  file.createInFolder.mockImplementationOnce(() => enabled.mockResolvedValue(true));
  await runAutoBackupNow();
  expect(file.write).not.toHaveBeenCalled();
  expect(file.finish).toHaveBeenCalledWith({ success: false });
  expect(success).not.toHaveBeenCalled();
});
