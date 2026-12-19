import { StorageAccessFramework } from 'expo-file-system/legacy';
import { exportAll, getMeta, setMeta } from '../data/db';
import { todayYangon } from '../domain/finance';
import { buildSnapshot, SNAPSHOT_FILE_NAME } from '../domain/snapshot';

/**
 * ညီ bridge (Stage 4.1): writes a read-only snapshot JSON into a folder the
 * owner picks via Android SAF (e.g. Download), where ညီ (Termux) can read it.
 * The directory URI is remembered in meta; Android keeps the SAF grant.
 * Nothing here can write back into the app database.
 */
const DIR_KEY = 'bridge_dir_uri';
const FILE_KEY = 'bridge_file_uri';
const AUTO_KEY = 'bridge_auto';
const LAST_KEY = 'bridge_last_export_at';

export interface BridgeState {
  dirUri: string | null; auto: boolean; lastExportAt: number | null;
}
export async function getBridgeState(): Promise<BridgeState> {
  const [dirUri, auto, last] = await Promise.all(
    [getMeta(DIR_KEY), getMeta(AUTO_KEY), getMeta(LAST_KEY)]);
  return { dirUri, auto: auto === '1', lastExportAt: last ? Number(last) : null };
}
export async function setBridgeAuto(on: boolean): Promise<void> {
  await setMeta(AUTO_KEY, on ? '1' : '0');
}
/** Human label from a SAF tree URI, e.g. ".../tree/primary%3ADownload" -> "Download". */
export function bridgeDirLabel(dirUri: string | null): string {
  if (!dirUri) return '';
  try {
    const decoded = decodeURIComponent(dirUri);
    const tail = decoded.split('/').pop() ?? decoded;
    return tail.includes(':') ? tail.split(':').pop() ?? tail : tail;
  } catch { return dirUri; }
}

/** Open the SAF directory picker (starts at Download). Returns URI or null if cancelled. */
export async function pickBridgeDirectory(): Promise<string | null> {
  let initial: string | undefined;
  try { initial = StorageAccessFramework.getUriForDirectoryInRoot('Download'); }
  catch { initial = undefined; }
  const perm = await StorageAccessFramework.requestDirectoryPermissionsAsync(initial);
  if (!perm.granted) return null;
  await setMeta(DIR_KEY, perm.directoryUri);
  await setMeta(FILE_KEY, '');
  return perm.directoryUri;
}

async function findSnapshotFile(dirUri: string): Promise<string | null> {
  const known = await getMeta(FILE_KEY);
  if (known) return known;
  try {
    const files = await StorageAccessFramework.readDirectoryAsync(dirUri);
    const hit = files.find((u) => {
      try { return decodeURIComponent(u).endsWith(`/${SNAPSHOT_FILE_NAME}`) ||
        decodeURIComponent(u).endsWith(`:${SNAPSHOT_FILE_NAME}`); }
      catch { return u.endsWith(SNAPSHOT_FILE_NAME); }
    });
    return hit ?? null;
  } catch { return null; }
}

export type BridgeExportResult =
  | { ok: true; at: number }
  | { ok: false; reason: 'no-dir' | 'failed' };

/** Write finance-snapshot.json into the remembered folder (overwrite in place). */
export async function exportSnapshotToBridge(): Promise<BridgeExportResult> {
  const dirUri = await getMeta(DIR_KEY);
  if (!dirUri) return { ok: false, reason: 'no-dir' };
  try {
    const snapshot = buildSnapshot(await exportAll(),
      { exportedAt: new Date().toISOString(), today: todayYangon() });
    const json = JSON.stringify(snapshot, null, 2);
    let fileUri = await findSnapshotFile(dirUri);
    if (fileUri) {
      try {
        await StorageAccessFramework.writeAsStringAsync(fileUri, json);
      } catch {
        fileUri = null; // stale URI (file deleted/moved) -> recreate below
      }
    }
    if (!fileUri) {
      fileUri = await StorageAccessFramework.createFileAsync(
        dirUri, SNAPSHOT_FILE_NAME.replace(/\.json$/, ''), 'application/json');
      await StorageAccessFramework.writeAsStringAsync(fileUri, json);
    }
    await setMeta(FILE_KEY, fileUri);
    const at = Date.now();
    await setMeta(LAST_KEY, String(at));
    return { ok: true, at };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

let autoTimer: ReturnType<typeof setTimeout> | null = null;
/**
 * Debounced silent auto-export (app open / after entry save).
 * No-op unless the owner turned 'အလိုလို ထုတ်' on and picked a folder.
 * Failures are silent; last-export time in Settings shows whether it worked.
 */
export function scheduleBridgeAutoExport(delayMs = 2500): void {
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = setTimeout(() => {
    autoTimer = null;
    (async () => {
      const state = await getBridgeState();
      if (state.auto && state.dirUri) await exportSnapshotToBridge();
    })().catch(() => undefined);
  }, delayMs);
}

/** Stage 4.3 inbox: ညီ drops draft entry JSONs in <bridge>/inbox/. */
export const INBOX_DIR_NAME = 'inbox';
const uriTail = (u: string) => {
  try { return decodeURIComponent(u).split(/[/:]/).pop() ?? ''; }
  catch { return u.split('/').pop() ?? ''; }
};
async function inboxDirUri(create: boolean): Promise<string | null> {
  const dirUri = await getMeta(DIR_KEY);
  if (!dirUri) return null;
  const children = await StorageAccessFramework.readDirectoryAsync(dirUri);
  const hit = children.find((u) => uriTail(u) === INBOX_DIR_NAME);
  if (hit) return hit;
  return create
    ? StorageAccessFramework.makeDirectoryAsync(dirUri, INBOX_DIR_NAME) : null;
}
export interface InboxFile { uri: string; name: string; text: string }
/** Ensure inbox/ exists (so ညီ can write) and read pending *.json drafts. */
export async function readBridgeInbox(): Promise<InboxFile[]> {
  try {
    const inbox = await inboxDirUri(true);
    if (!inbox) return [];
    const files = await StorageAccessFramework.readDirectoryAsync(inbox);
    const out: InboxFile[] = [];
    for (const uri of files) {
      const name = uriTail(uri);
      if (!name.toLowerCase().endsWith('.json')) continue;
      try {
        out.push({ uri, name,
          text: await StorageAccessFramework.readAsStringAsync(uri) });
      } catch { out.push({ uri, name, text: '' }); }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  } catch { return []; }
}
export async function deleteBridgeInboxFile(uri: string): Promise<void> {
  await StorageAccessFramework.deleteAsync(uri, { idempotent: true })
    .catch(() => undefined);
}
