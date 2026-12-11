import { File, Paths } from 'expo-file-system';
import { downloadPercent } from './updater';

export async function downloadAndInstall(apkUrl: string,
  onProgress?: (pct: number | null) => void): Promise<void> {
  const dest = new File(Paths.cache, 'kohtet-finance-update.apk');
  if (dest.exists) dest.delete();
  const task = File.createDownloadTask(apkUrl, dest, {
    onProgress: ({ bytesWritten, totalBytes }) =>
      onProgress?.(downloadPercent(bytesWritten, totalBytes)) });
  const file = await task.downloadAsync();
  if (!file) throw new Error('download-failed');
  await file.preview();
}
