import { expect, it, vi } from 'vitest';
import { saveBackupFile } from './saveFile';

const file = vi.hoisted(() => ({ create: vi.fn(), write: vi.fn(), finish: vi.fn() }));
vi.mock('@/lib/platform', () => ({ isNative: true, BackupFile: file }));

it('取消系统保存对话框不会开始写入或报告成功', async () => {
  file.create.mockResolvedValueOnce({ cancelled: true });
  await expect(saveBackupFile('a.zip', new Blob(['test']))).rejects.toMatchObject({ name: 'AbortError' });
  expect(file.write).not.toHaveBeenCalled();
  expect(file.finish).not.toHaveBeenCalled();
});

it('跨块写入保持备份字节顺序，关闭失败时不能报告成功', async () => {
  file.create.mockResolvedValue({ cancelled: false });
  const bytes = Uint8Array.from({ length: 300001 }, (_, i) => i % 251);
  const chunks: string[] = [];
  file.write.mockImplementation(({ data }) => { chunks.push(atob(data)); });
  file.finish.mockRejectedValueOnce(new Error('disk full'));
  await expect(saveBackupFile('a.svtz', new Blob([bytes]))).rejects.toThrow('disk full');
  expect(chunks.length).toBeGreaterThan(1);
  expect(Uint8Array.from(chunks.join(''), c => c.charCodeAt(0)).every((v, i) => v === bytes[i])).toBe(true);
  expect(chunks.join('')).toHaveLength(bytes.length);
});
