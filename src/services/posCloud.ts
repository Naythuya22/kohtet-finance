import { getMeta, setMeta } from '../data/db';
import { todayYangon } from '../domain/finance';
import { isValidPairCode, normalizePairCode, pairCodeHash } from '../domain/pairCode';
import { parsePosDailyJson, type PosDailySummary } from '../domain/posDaily';

/**
 * POS–Finance auto sync (v0.7.0), Finance side. POS (signed in as the
 * shop owner) writes daily summaries to Firestore project kohtet-pos:
 *   financeSync/{pairHash}                 { ownerUid, version, createdAt }
 *   financeSync/{pairHash}/daily/{shopKey}_{date}
 *     { kind:'pos-daily-summary', version:1, shopKey, shopName, date,
 *       salesCount, grossTotal, byPaymentMethod{cash,kbzpay,wavepay,credit},
 *       creditTaken, creditPaid, expenseTotal, exportedAt }
 * Rules v7 allow get/read by anyone who knows the hash (the hash of the
 * 20-char pair code is the read credential) and writes owner-only.
 * Finance therefore reads over the Firestore REST API with NO auth and
 * no new native dependency. Every decoded document goes through the
 * same parsePosDailyJson validation as the bridge-inbox file import,
 * and App applies it through the same sourceRef upsert path, so cloud
 * and file imports can never double-count a day.
 *
 * Scale hardening: the 45s poll must not bill a full daily list per
 * user per poll on the shared Firebase project. POS merge-updates
 * financeSync/{pairHash}.lastPushAt (ISO string) after each successful
 * push, so a poll costs ONE parent read and skips the daily fetch
 * entirely while that stamp is unchanged. When it does fetch, it
 * queries only a recent window (see posDailyCutoff) instead of
 * listing all history.
 */

const FIRESTORE_BASE =
  'https://firestore.googleapis.com/v1/projects/kohtet-pos/databases/(default)/documents';
const TIMEOUT_MS = 15_000;
const MAX_PAGES = 50; // 50 x 100 days is far beyond any real history

export const POS_PAIR_CODE_KEY = 'pos_pair_code';
export const POS_CLOUD_LAST_AT_KEY = 'pos_cloud_last_at';
export const POS_CLOUD_LAST_RESULT_KEY = 'pos_cloud_last_result';
/** Last parent lastPushAt stamp whose daily docs were fully fetched. */
export const POS_CLOUD_STAMP_KEY = 'pos_cloud_stamp';

export interface PosCloudState {
  code: string | null;
  lastAt: number | null;
  lastResult: string | null;
}

export async function getPosCloudState(): Promise<PosCloudState> {
  const [code, lastAt, lastResult] = await Promise.all([
    getMeta(POS_PAIR_CODE_KEY), getMeta(POS_CLOUD_LAST_AT_KEY),
    getMeta(POS_CLOUD_LAST_RESULT_KEY)]);
  const at = lastAt ? Number(lastAt) : NaN;
  return {
    code: code && isValidPairCode(code) ? normalizePairCode(code) : null,
    lastAt: Number.isFinite(at) && at > 0 ? at : null,
    lastResult: lastResult || null,
  };
}

/** Save a pair code (normalized). Returns false for a malformed code.
 *  A DIFFERENT code also clears the fetched-stamp: the stamp belongs
 *  to the old pairing and must never skip the new pairing's fetch. */
export async function savePosPairCode(input: string): Promise<boolean> {
  if (!isValidPairCode(input)) return false;
  const code = normalizePairCode(input);
  const existing = await getMeta(POS_PAIR_CODE_KEY);
  const existingCode = existing && isValidPairCode(existing)
    ? normalizePairCode(existing) : null;
  await setMeta(POS_PAIR_CODE_KEY, code);
  if (existingCode !== code) await setMeta(POS_CLOUD_STAMP_KEY, '');
  return true;
}

/** Disconnect: forget the code, the last-sync record and the fetched
 *  stamp. Entries that already synced stay — they are ordinary POS
 *  shop entries. */
export async function clearPosPairCode(): Promise<void> {
  await Promise.all([
    setMeta(POS_PAIR_CODE_KEY, ''),
    setMeta(POS_CLOUD_LAST_AT_KEY, ''),
    setMeta(POS_CLOUD_LAST_RESULT_KEY, ''),
    setMeta(POS_CLOUD_STAMP_KEY, ''),
  ]);
}

export async function recordPosCloudResult(result: string,
    at: number = Date.now()): Promise<void> {
  await Promise.all([
    setMeta(POS_CLOUD_LAST_AT_KEY, String(at)),
    setMeta(POS_CLOUD_LAST_RESULT_KEY, result),
  ]);
}

/**
 * Decode one Firestore REST Value ({stringValue}, {integerValue:"1"},
 * {mapValue:{fields:{…}}}, …) into a plain JS value. Unknown shapes
 * decode to undefined so parsePosDailyJson rejects the document
 * instead of guessing.
 */
export function decodeFirestoreValue(value: unknown): unknown {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.stringValue === 'string') return v.stringValue;
  if (typeof v.integerValue === 'string') return Number(v.integerValue);
  if (typeof v.doubleValue === 'number') return v.doubleValue;
  if (typeof v.booleanValue === 'boolean') return v.booleanValue;
  if ('nullValue' in v) return null;
  if (typeof v.timestampValue === 'string') return v.timestampValue;
  if (v.mapValue && typeof v.mapValue === 'object') {
    return decodeFirestoreFields(
      (v.mapValue as Record<string, unknown>).fields);
  }
  if (v.arrayValue && typeof v.arrayValue === 'object') {
    const values = (v.arrayValue as Record<string, unknown>).values;
    return Array.isArray(values) ? values.map(decodeFirestoreValue) : [];
  }
  return undefined;
}

export function decodeFirestoreFields(
    fields: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields || typeof fields !== 'object') return out;
  for (const [key, value] of Object.entries(fields as Record<string, unknown>)) {
    out[key] = decodeFirestoreValue(value);
  }
  return out;
}

/** Decode a REST document ({name, fields, createTime, …}) to a plain
 *  object ready for parsePosDailyJson(JSON.stringify(obj)). */
export function decodeFirestoreDocument(
    doc: unknown): Record<string, unknown> | null {
  if (!doc || typeof doc !== 'object') return null;
  const fields = (doc as Record<string, unknown>).fields;
  if (!fields || typeof fields !== 'object') return null;
  return decodeFirestoreFields(fields);
}

export type PosCloudFetch =
  | { ok: true; summaries: PosDailySummary[]; skipped: number;
      /** Parent lastPushAt matched the stored stamp: daily was not
       *  fetched at all (1 read total) and summaries is empty. */
      unchanged: boolean }
  | { ok: false; error: string };

type FetchFn = typeof fetch;

async function requestJson(url: string, fetchFn: FetchFn,
    init?: { method: string; headers: Record<string, string>; body: string }):
    Promise<{ status: number; json: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(url, { ...init, signal: controller.signal });
    let json: unknown = null;
    try { json = await res.json(); } catch { /* body may be empty */ }
    return { status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

const isAbort = (e: unknown): boolean =>
  !!e && typeof e === 'object' &&
  (e as { name?: unknown }).name === 'AbortError';

/**
 * Oldest daily date a fetch asks for: today (Yangon) minus 20 days.
 * POS pushes a 14-day window, so 20 days covers every doc POS can
 * still change, plus margin for clock/date skew; older history was
 * already imported and upserted by earlier fetches, and re-reading
 * it every poll is exactly the read cost this avoids.
 */
export function posDailyCutoff(today: string = todayYangon()): string {
  return new Date(Date.parse(`${today}T00:00:00Z`) - 20 * 86_400_000)
    .toISOString().slice(0, 10);
}

interface DailyBatch { summaries: PosDailySummary[]; skipped: number }

/** Decode+validate raw REST documents; malformed ones skip+count. */
function parseDailyDocs(documents: unknown[]): DailyBatch {
  const summaries: PosDailySummary[] = [];
  let skipped = 0;
  for (const doc of documents) {
    const plain = decodeFirestoreDocument(doc);
    const parsed = plain
      ? parsePosDailyJson(JSON.stringify(plain))
      : { ok: false as const, error: 'document' };
    if (parsed.ok) summaries.push(parsed.summary);
    else skipped++;
  }
  return { summaries, skipped };
}

/**
 * Windowed daily fetch via Firestore REST runQuery on the pairing
 * document: only daily docs with date >= cutoff come back (billed
 * per returned doc), never the whole history. Returns null when the
 * query route fails (HTTP error / unexpected body / non-timeout
 * network error) so the caller can fall back to the list route;
 * a timeout rethrows instead of doubling the wait.
 */
async function fetchDailyWindowed(base: string, fetchFn: FetchFn):
    Promise<DailyBatch | null> {
  let res: { status: number; json: unknown };
  try {
    res = await requestJson(`${base}:runQuery`, fetchFn, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredQuery: {
        from: [{ collectionId: 'daily' }],
        where: { fieldFilter: {
          field: { fieldPath: 'date' },
          op: 'GREATER_THAN_OR_EQUAL',
          value: { stringValue: posDailyCutoff() },
        } },
        orderBy: [{ field: { fieldPath: 'date' }, direction: 'ASCENDING' }],
        limit: 200,
      } }),
    });
  } catch (e) {
    if (isAbort(e)) throw e;
    return null;
  }
  if (res.status !== 200 || !Array.isArray(res.json)) return null;
  // Entries are {document:{fields…}, readTime}; a trailing entry may
  // carry readTime only (no document) — skip it, it is not malformed.
  const documents = (res.json as unknown[])
    .map((entry) => (entry && typeof entry === 'object'
      ? (entry as Record<string, unknown>).document : undefined))
    .filter((doc) => doc !== undefined && doc !== null);
  return parseDailyDocs(documents);
}

/**
 * Back-compat daily fetch: paginated list of the whole daily
 * collection. Kept as the fallback when runQuery fails (e.g. rules
 * or an old deployment that rejects the query), at the old read
 * cost — correctness first, but only on that rare path.
 */
async function fetchDailyList(base: string, fetchFn: FetchFn):
    Promise<DailyBatch | { error: string }> {
  const summaries: PosDailySummary[] = [];
  let skipped = 0;
  let pageToken: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = `${base}/daily?pageSize=100` +
      (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
    const list = await requestJson(url, fetchFn);
    if (list.status === 404) break; // paired, but no daily docs yet
    if (list.status !== 200) {
      return { error:
        `POS cloud ဖတ်မရပါ (${list.status}) — နောက်မှ ပြန် စမ်းပါ` };
    }
    const body = (list.json ?? {}) as Record<string, unknown>;
    const documents = Array.isArray(body.documents) ? body.documents : [];
    const batch = parseDailyDocs(documents);
    summaries.push(...batch.summaries);
    skipped += batch.skipped;
    pageToken = typeof body.nextPageToken === 'string' && body.nextPageToken
      ? body.nextPageToken : null;
    if (!pageToken) break;
  }
  return { summaries, skipped };
}

/**
 * Fetch POS daily summaries for a pair code. Fail-soft: network,
 * timeout, wrong/revoked code and malformed documents all come back
 * as typed results with a Burmese message, never a throw.
 *
 * The parent document is read first (1 read). If it carries a
 * lastPushAt stamp equal to the stamp stored after the last
 * successful daily fetch, the daily fetch is skipped and the result
 * is { summaries: [], unchanged: true } — this is what makes the
 * 45s poll cheap at scale. `force` (manual Settings sync, code
 * save) always fetches. A parent with no stamp (old POS) always
 * fetches, exactly as before.
 */
export async function fetchPosCloudSummaries(code: string,
    opts?: { force?: boolean },
    fetchFn: FetchFn = fetch): Promise<PosCloudFetch> {
  if (!isValidPairCode(code)) {
    return { ok: false, error: 'ကုဒ် ပုံစံ မှားနေပါတယ် — အက္ခရာ ၂၀ လုံး အပြည့် ရိုက်ပါ' };
  }
  const base = `${FIRESTORE_BASE}/financeSync/${pairCodeHash(code)}`;
  try {
    const parent = await requestJson(base, fetchFn);
    if (parent.status === 404) {
      return { ok: false,
        error: 'ကုဒ် မှား/ပျက်သွားပြီ — POS မှာ ကုဒ် အသစ် ထုတ်ပြီး ပြန် ရိုက်ပါ' };
    }
    if (parent.status !== 200) {
      return { ok: false,
        error: `POS cloud ဖတ်မရပါ (${parent.status}) — နောက်မှ ပြန် စမ်းပါ` };
    }
    const parentFields = decodeFirestoreDocument(parent.json);
    if (parentFields && 'version' in parentFields &&
        parentFields.version !== 1) {
      return { ok: false, error: 'POS cloud version မကိုက်ပါ — app update စစ်ပါ' };
    }
    const stamp = parentFields &&
        typeof parentFields.lastPushAt === 'string' && parentFields.lastPushAt
      ? parentFields.lastPushAt : null;
    if (stamp && !opts?.force) {
      // Best-effort: a meta read failure must not block the sync —
      // it just costs one daily fetch.
      const stored = await getMeta(POS_CLOUD_STAMP_KEY).catch(() => null);
      if (stored === stamp)
        return { ok: true, summaries: [], skipped: 0, unchanged: true };
    }

    const daily = await fetchDailyWindowed(base, fetchFn)
      ?? await fetchDailyList(base, fetchFn);
    if ('error' in daily) return { ok: false, error: daily.error };
    // Stamp only after a successful daily fetch, so a failed fetch
    // is retried next poll instead of being skipped as "unchanged".
    if (stamp)
      await setMeta(POS_CLOUD_STAMP_KEY, stamp).catch(() => undefined);

    const { summaries, skipped } = daily;
    summaries.sort((a, b) => a.date === b.date
      ? a.shopKey.localeCompare(b.shopKey)
      : a.date.localeCompare(b.date));
    return { ok: true, summaries, skipped, unchanged: false };
  } catch (e) {
    return { ok: false, error: isAbort(e)
      ? 'ကြာနေပါတယ် — အင်တာနက် စစ်ပြီး ပြန် စမ်းပါ'
      : 'အင်တာနက် မရပါ — နောက်မှ ပြန် စမ်းပါ' };
  }
}
