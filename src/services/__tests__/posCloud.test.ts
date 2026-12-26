import {
  clearPosPairCode, decodeFirestoreDocument, decodeFirestoreValue,
  fetchPosCloudSummaries, getPosCloudState, POS_CLOUD_STAMP_KEY,
  posDailyCutoff, recordPosCloudResult, savePosPairCode,
} from '../posCloud';
import { getMeta } from '../../data/db';
import { todayYangon } from '../../domain/finance';
import { pairCodeHash } from '../../domain/pairCode';

jest.mock('../../data/db', () => {
  const store = new Map<string, string>();
  return {
    getMeta: jest.fn(async (k: string) => store.get(k) ?? null),
    setMeta: jest.fn(async (k: string, v: string) => { store.set(k, v); }),
    __store: store,
  };
});

const CODE = 'ABCD2345EFGH6789JKLM';
const CODE2 = 'WXYZ2345EFGH6789JKLM';
const STAMP = '2026-12-26T12:30:00.000Z';
const STAMP2 = '2026-12-26T13:00:00.000Z';

/** One daily doc exactly as Firestore REST encodes the POS contract. */
const dailyDoc = (date: string, cash: number) => ({
  name: `projects/kohtet-pos/databases/(default)/documents/financeSync/` +
    `${pairCodeHash(CODE)}/daily/shop-1_${date}`,
  fields: {
    kind: { stringValue: 'pos-daily-summary' },
    version: { integerValue: '1' },
    shopKey: { stringValue: 'shop-1' },
    shopName: { stringValue: 'ကိုထက် ဆိုင်' },
    date: { stringValue: date },
    salesCount: { integerValue: '12' },
    grossTotal: { integerValue: '150000' },
    byPaymentMethod: { mapValue: { fields: {
      cash: { integerValue: String(cash) },
      kbzpay: { integerValue: '30000' },
      wavepay: { integerValue: '10000' },
      credit: { integerValue: '30000' },
    } } },
    creditTaken: { integerValue: '30000' },
    creditPaid: { integerValue: '5000' },
    expenseTotal: { integerValue: '20000' },
    exportedAt: { timestampValue: '2026-12-26T12:30:00Z' },
  },
  createTime: '2026-12-26T12:30:00.000000Z',
  updateTime: '2026-12-26T12:30:00.000000Z',
});

const parentDoc = (stamp?: string) => ({
  name: `projects/kohtet-pos/databases/(default)/documents/financeSync/${pairCodeHash(CODE)}`,
  fields: {
    ownerUid: { stringValue: 'owner-uid' },
    version: { integerValue: '1' },
    createdAt: { timestampValue: '2026-12-26T12:00:00Z' },
    ...(stamp ? { lastPushAt: { stringValue: stamp } } : {}),
  },
});

type FakeRes = { status: number; json: () => Promise<unknown> };
const res = (status: number, body: unknown): FakeRes =>
  ({ status, json: async () => body });

/** runQuery success body: document entries + a readTime-only tail. */
const queryRes = (docs: unknown[]): FakeRes => res(200, [
  ...docs.map((document) => ({ document, readTime: '2026-12-26T12:31:00Z' })),
  { readTime: '2026-12-26T12:31:00Z' },
]);

interface FakeOpts {
  parent?: FakeRes;
  /** runQuery responses, consumed in order; default: one empty result. */
  queries?: FakeRes[];
  /** daily list pages (fallback route), consumed in order. */
  pages?: FakeRes[];
}

/** Fake fetch routing parent GET vs runQuery POST vs daily list GET;
 *  records every call (url + init) for shape assertions. */
function fakeFetch(opts: FakeOpts = {}) {
  const parent = opts.parent ?? res(200, parentDoc());
  const queries = [...(opts.queries ?? [queryRes([])])];
  const pages = [...(opts.pages ?? [])];
  const calls: { url: string; init?: { method?: string; body?: string } }[] = [];
  const fn = jest.fn(async (url: string,
      init?: { method?: string; body?: string }) => {
    calls.push({ url, init });
    if (url.endsWith(':runQuery')) return queries.shift() ?? queryRes([]);
    if (url.includes('/daily?')) return pages.shift() ?? res(200, {});
    return parent;
  });
  return { fn: fn as unknown as typeof fetch, calls,
    urls: () => calls.map((c) => c.url) };
}

beforeEach(async () => { await clearPosPairCode(); });

describe('decodeFirestoreValue / Document', () => {
  it('decodes scalars, maps and arrays', () => {
    expect(decodeFirestoreValue({ stringValue: 'x' })).toBe('x');
    expect(decodeFirestoreValue({ integerValue: '42' })).toBe(42);
    expect(decodeFirestoreValue({ doubleValue: 1.5 })).toBe(1.5);
    expect(decodeFirestoreValue({ booleanValue: true })).toBe(true);
    expect(decodeFirestoreValue({ nullValue: null })).toBeNull();
    expect(decodeFirestoreValue({ timestampValue: '2026-12-26T00:00:00Z' }))
      .toBe('2026-12-26T00:00:00Z');
    expect(decodeFirestoreValue({ arrayValue: { values: [
      { integerValue: '1' }, { stringValue: 'a' }] } })).toEqual([1, 'a']);
    expect(decodeFirestoreValue({ geoPointValue: {} })).toBeUndefined();
    expect(decodeFirestoreValue(null)).toBeUndefined();
  });
  it('decodes a contract daily doc to the plain POS payload', () => {
    expect(decodeFirestoreDocument(dailyDoc('2026-12-26', 80000))).toEqual({
      kind: 'pos-daily-summary', version: 1, shopKey: 'shop-1',
      shopName: 'ကိုထက် ဆိုင်', date: '2026-12-26', salesCount: 12,
      grossTotal: 150000,
      byPaymentMethod: { cash: 80000, kbzpay: 30000, wavepay: 10000, credit: 30000 },
      creditTaken: 30000, creditPaid: 5000, expenseTotal: 20000,
      exportedAt: '2026-12-26T12:30:00Z',
    });
    expect(decodeFirestoreDocument({})).toBeNull();
    expect(decodeFirestoreDocument(null)).toBeNull();
  });
});

describe('posDailyCutoff', () => {
  it('is today minus 20 days, across month/year boundaries', () => {
    expect(posDailyCutoff('2026-12-26')).toBe('2026-12-06');
    expect(posDailyCutoff('2026-01-10')).toBe('2025-12-21');
    expect(posDailyCutoff()).toBe(posDailyCutoff(todayYangon()));
  });
});

describe('fetchPosCloudSummaries', () => {
  it('reads parent then windowed runQuery by hash, sorted by date', async () => {
    const { fn, calls, urls } = fakeFetch({ queries: [queryRes([
      dailyDoc('2026-12-26', 80000), dailyDoc('2026-12-25', 70000)])] });
    const r = await fetchPosCloudSummaries(
      'abcd-2345-efgh-6789-jklm', undefined, fn);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.summaries.map((x) => x.date)).toEqual(['2026-12-25', '2026-12-26']);
      expect(r.summaries[1].cash).toBe(80000);
      expect(r.summaries[1].expense).toBe(20000);
      expect(r.skipped).toBe(0);
      expect(r.unchanged).toBe(false);
    }
    expect(urls()[0]).toBe('https://firestore.googleapis.com/v1/projects/' +
      `kohtet-pos/databases/(default)/documents/financeSync/${pairCodeHash(CODE)}`);
    expect(urls()[1]).toBe(`${urls()[0]}:runQuery`);
    expect(urls()).toHaveLength(2); // no daily list request
    // The code itself never leaves the phone — only its hash.
    expect(urls().join(' ')).not.toContain(CODE);
    // Request shape: POST structuredQuery, date >= today-20d window.
    expect(calls[1].init?.method).toBe('POST');
    expect(JSON.parse(calls[1].init?.body ?? '{}')).toEqual({
      structuredQuery: {
        from: [{ collectionId: 'daily' }],
        where: { fieldFilter: {
          field: { fieldPath: 'date' },
          op: 'GREATER_THAN_OR_EQUAL',
          value: { stringValue: posDailyCutoff(todayYangon()) },
        } },
        orderBy: [{ field: { fieldPath: 'date' }, direction: 'ASCENDING' }],
        limit: 200,
      },
    });
  });

  it('runQuery decode skips readTime-only entries, counts malformed', async () => {
    const bad = dailyDoc('2026-12-24', 1);
    (bad.fields.expenseTotal as { integerValue: string }).integerValue = '-5';
    const { fn } = fakeFetch({ queries: [queryRes([
      bad, dailyDoc('2026-12-26', 80000)])] });
    const r = await fetchPosCloudSummaries(CODE, undefined, fn);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.summaries.map((x) => x.date)).toEqual(['2026-12-26']);
      expect(r.skipped).toBe(1); // readTime-only tail not counted
    }
  });

  it('falls back to the paginated list when runQuery HTTP-fails', async () => {
    const bad = dailyDoc('2026-12-24', 1);
    (bad.fields.expenseTotal as { integerValue: string }).integerValue = '-5';
    const { fn, urls } = fakeFetch({
      queries: [res(403, { error: { status: 'PERMISSION_DENIED' } })],
      pages: [
        res(200, { documents: [dailyDoc('2026-12-25', 70000)], nextPageToken: 'tok/2' }),
        res(200, { documents: [bad, dailyDoc('2026-12-26', 80000)] }),
      ],
    });
    const r = await fetchPosCloudSummaries(CODE, undefined, fn);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.summaries.map((x) => x.date)).toEqual(['2026-12-25', '2026-12-26']);
      expect(r.skipped).toBe(1);
    }
    expect(urls()[1]).toContain(':runQuery');
    expect(urls()[2]).toContain('/daily?pageSize=100');
    expect(urls()[3]).toContain('pageToken=tok%2F2');
  });

  it('404 parent = wrong/revoked code; empty daily = paired, no days yet', async () => {
    const wrong = fakeFetch({ parent: res(404, { error: { status: 'NOT_FOUND' } }) });
    const r1 = await fetchPosCloudSummaries(CODE, undefined, wrong.fn);
    expect(r1).toEqual({ ok: false,
      error: 'ကုဒ် မှား/ပျက်သွားပြီ — POS မှာ ကုဒ် အသစ် ထုတ်ပြီး ပြန် ရိုက်ပါ' });
    expect(wrong.urls()).toHaveLength(1);

    const empty = fakeFetch({ queries: [queryRes([])] });
    const r2 = await fetchPosCloudSummaries(CODE, undefined, empty.fn);
    expect(r2).toEqual({ ok: true, summaries: [], skipped: 0, unchanged: false });
  });

  it('rejects a malformed code without any request', async () => {
    const { fn, urls } = fakeFetch();
    const r = await fetchPosCloudSummaries('SHORT', undefined, fn);
    expect(r.ok).toBe(false);
    expect(urls()).toHaveLength(0);
  });

  it('network failure and HTTP errors are fail-soft Burmese results', async () => {
    const down = jest.fn(async () => { throw new Error('offline'); });
    const r1 = await fetchPosCloudSummaries(
      CODE, undefined, down as unknown as typeof fetch);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.error).toContain('အင်တာနက်');

    const denied = fakeFetch({ parent: res(403, {}) });
    const r2 = await fetchPosCloudSummaries(CODE, undefined, denied.fn);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error).toContain('403');
  });
});

describe('lastPushAt stamp skip', () => {
  const stampedFetch = (stamp: string = STAMP) => fakeFetch({
    parent: res(200, parentDoc(stamp)),
    queries: [queryRes([dailyDoc('2026-12-26', 80000)])],
  });

  it('stores the stamp after fetch, then skips daily while unchanged', async () => {
    const first = stampedFetch();
    const r1 = await fetchPosCloudSummaries(CODE, undefined, first.fn);
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(r1.summaries).toHaveLength(1);
      expect(r1.unchanged).toBe(false);
    }
    expect(await getMeta(POS_CLOUD_STAMP_KEY)).toBe(STAMP);

    const second = stampedFetch();
    const r2 = await fetchPosCloudSummaries(CODE, undefined, second.fn);
    expect(r2).toEqual({ ok: true, summaries: [], skipped: 0, unchanged: true });
    expect(second.urls()).toHaveLength(1); // parent read only, no daily
  });

  it('force bypasses the stamp skip and re-fetches daily', async () => {
    const first = stampedFetch();
    await fetchPosCloudSummaries(CODE, undefined, first.fn);
    const forced = stampedFetch();
    const r = await fetchPosCloudSummaries(CODE, { force: true }, forced.fn);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.summaries).toHaveLength(1);
      expect(r.unchanged).toBe(false);
    }
    expect(forced.urls()).toHaveLength(2);
    expect(forced.urls()[1]).toContain(':runQuery');
  });

  it('a changed stamp fetches again and stores the new stamp', async () => {
    const first = stampedFetch(STAMP);
    await fetchPosCloudSummaries(CODE, undefined, first.fn);
    const second = stampedFetch(STAMP2);
    const r = await fetchPosCloudSummaries(CODE, undefined, second.fn);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.unchanged).toBe(false);
    expect(second.urls()).toHaveLength(2);
    expect(await getMeta(POS_CLOUD_STAMP_KEY)).toBe(STAMP2);
  });

  it('no stamp on parent (old POS) always fetches daily', async () => {
    for (let i = 0; i < 2; i++) {
      const { fn, urls } = fakeFetch({ queries: [queryRes([
        dailyDoc('2026-12-26', 80000)])] });
      const r = await fetchPosCloudSummaries(CODE, undefined, fn);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.unchanged).toBe(false);
      expect(urls()).toHaveLength(2);
    }
    expect(await getMeta(POS_CLOUD_STAMP_KEY)).toBe('');
  });

  it('a failed daily fetch does not store the stamp', async () => {
    const { fn } = fakeFetch({
      parent: res(200, parentDoc(STAMP)),
      queries: [res(500, {})],
      pages: [res(500, {})],
    });
    const r = await fetchPosCloudSummaries(CODE, undefined, fn);
    expect(r.ok).toBe(false);
    expect(await getMeta(POS_CLOUD_STAMP_KEY)).toBe('');
  });
});

describe('pair code + last-sync meta', () => {
  it('save / state / record / clear round-trip', async () => {
    await clearPosPairCode();
    expect(await getPosCloudState())
      .toEqual({ code: null, lastAt: null, lastResult: null });
    expect(await savePosPairCode('nope')).toBe(false);
    expect(await savePosPairCode('abcd-2345-efgh-6789-jklm')).toBe(true);
    await recordPosCloudResult('POS အကျဉ်းချုပ် ၂ ရက် ဝင်ပြီ', 1766784600000);
    expect(await getPosCloudState()).toEqual({
      code: CODE, lastAt: 1766784600000,
      lastResult: 'POS အကျဉ်းချုပ် ၂ ရက် ဝင်ပြီ' });
    await clearPosPairCode();
    expect((await getPosCloudState()).code).toBeNull();
  });

  it('stamp cleared on disconnect and on saving a different code only', async () => {
    await savePosPairCode(CODE);
    const first = fakeFetch({
      parent: res(200, parentDoc(STAMP)),
      queries: [queryRes([dailyDoc('2026-12-26', 80000)])],
    });
    await fetchPosCloudSummaries(CODE, undefined, first.fn);
    expect(await getMeta(POS_CLOUD_STAMP_KEY)).toBe(STAMP);

    // Re-saving the SAME code keeps the stamp…
    await savePosPairCode('abcd-2345-efgh-6789-jklm');
    expect(await getMeta(POS_CLOUD_STAMP_KEY)).toBe(STAMP);
    // …a different code clears it…
    await savePosPairCode(CODE2);
    expect(await getMeta(POS_CLOUD_STAMP_KEY)).toBe('');
    // …and so does disconnect.
    const second = fakeFetch({
      parent: res(200, parentDoc(STAMP)),
      queries: [queryRes([])],
    });
    await fetchPosCloudSummaries(CODE, undefined, second.fn);
    expect(await getMeta(POS_CLOUD_STAMP_KEY)).toBe(STAMP);
    await clearPosPairCode();
    expect(await getMeta(POS_CLOUD_STAMP_KEY)).toBe('');
  });
});
