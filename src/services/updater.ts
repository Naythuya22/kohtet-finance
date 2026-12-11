export const VERSION_JSON_URL =
  'https://github.com/Naythuya22/kohtet-finance/releases/latest/download/version.json';
export const LATEST_APK_URL =
  'https://github.com/Naythuya22/kohtet-finance/releases/latest/download/kohtet-finance.apk';

export function parseVersionParts(input: unknown): [number, number, number] | null {
  if (typeof input !== 'string') return null;
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(input.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
export function compareVersions(a: string, b: string): -1 | 0 | 1 | null {
  const pa = parseVersionParts(a), pb = parseVersionParts(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) { if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1; }
  return 0;
}
export function downloadPercent(written: number, total: number): number | null {
  if (!total || total <= 0) return null;
  return Math.min(100, Math.max(0, Math.floor((written / total) * 100)));
}
export interface UpdateInfo { version: string; apkUrl: string; notes: string }
export function parseVersionJson(raw: unknown): UpdateInfo | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (!parseVersionParts(r.version)) return null;
  const apkUrl = typeof r.apkUrl === 'string' &&
    r.apkUrl.startsWith('https://github.com/') ? r.apkUrl : LATEST_APK_URL;
  return { version: (r.version as string).replace(/^v/, ''), apkUrl,
    notes: typeof r.notes === 'string' ? r.notes.slice(0, 2000) : '' };
}
export type UpdateResult =
  | { status: 'available'; info: UpdateInfo }
  | { status: 'up-to-date'; latest: string }
  | { status: 'error'; message: string };

export async function checkForUpdate(current: string): Promise<UpdateResult> {
  try {
    const res = await fetch(VERSION_JSON_URL);
    if (!res.ok) return { status: 'error', message: 'အင်တာနက် ဆက်သွယ်၍ မရပါ။' };
    const info = parseVersionJson(JSON.parse(await res.text()));
    if (!info) return { status: 'error', message: 'Version အချက်အလက် ဖတ်လို့ မရပါ။' };
    return compareVersions(info.version, current) === 1
      ? { status: 'available', info } : { status: 'up-to-date', latest: info.version };
  } catch { return { status: 'error', message: 'အင်တာနက် ဆက်သွယ်၍ မရပါ။' }; }
}
