import { base64FromBytes } from '@/lib/audio/spectrogram';
import { downloadBlob } from '@/lib/file';
import { BackupFile, isNative } from '@/lib/platform';

export async function saveBackupFile(filename: string, blob: Blob): Promise<void> {
  if (!isNative) return downloadBlob(filename, blob);
  const { cancelled } = await BackupFile.create({ filename });
  if (cancelled) throw new DOMException('Save cancelled', 'AbortError');
  await writeNativeBackup(blob);
}

export async function writeNativeBackup(blob: Blob): Promise<void> {
  const chunkSize = 256 * 1024;
  let success = false;
  try {
    for (let offset = 0; offset < blob.size; offset += chunkSize) {
      const chunk = await blob.slice(offset, offset + chunkSize).arrayBuffer();
      await BackupFile.write({ data: base64FromBytes(new Uint8Array(chunk)) });
    }
    success = true;
  } finally {
    await BackupFile.finish({ success });
  }
}
