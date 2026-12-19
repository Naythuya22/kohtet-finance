import {
  daySummary, monthSummary, todayYangon, walletBalance, yangonWeekday,
} from '../finance';
import {
  budgetAlerts, budgetSuggestions, monthEndRows, noteGroups, noteGroupKey,
  notiCapAllows, planFreezeCapture, planSummaryNoti, restoreInfo, snapshotAge,
  weekTotals, NO_NOTE_LABEL,
} from '../insights';
import { collectPages } from '../pagination';
import { buildSnapshot, SNAPSHOT_SCHEMA_VERSION } from '../snapshot';
import { defaultNonExpense, type Category, type Transaction, type Wallet } from '../types';

const cat = (p: Partial<Category>): Category => ({ id: 1, ownerId: 'o', name: 'c',
  kind: 'expense', icon: null, color: null, budget: 0, archived: false, sort: 0,
  createdAt: 0, nonExpense: null, ...p });
const tx = (p: Partial<Transaction>): Transaction => ({ id: 1, ownerId: 'o',
  type: 'expense', amount: 1000, walletId: 1, toWalletId: null, categoryId: 1,
  fee: 0, unit: 'personal', date: '2026-12-11', note: null, payee: null,
  photo: null, source: 'manual', sourceRef: null, createdAt: 0, updatedAt: 0,
  deletedAt: null, ...p });
const wallet = (id: number, opening = 0): Wallet => ({ id, ownerId: 'o',
  name: `w${id}`, type: 'cash', currency: 'MMK', openingBalance: opening,
  openingDate: '2026-12-01', archived: false, sort: 0, createdAt: 0 });

describe('v0.5.0 summary split', () => {
  const cats = [cat({ id: 1, name: 'အိမ်သုံး' }),
    cat({ id: 2, name: 'အကြွေးဆပ်', nonExpense: 'debtRepay' }),
    cat({ id: 3, name: 'ငွေလွဲ', nonExpense: 'transfer' })];
  const txs = [tx({ id: 1, amount: 4185000, categoryId: 1 }),
    tx({ id: 2, amount: 2000000, categoryId: 2 }),
    tx({ id: 3, amount: 1000000, categoryId: 3 }),
    tx({ id: 4, type: 'income', amount: 9000000, categoryId: 1 })];
  it('old expense = real + debtRepay + transfer (7.185 = 4.185 + 2 + 1)', () => {
    const s = monthSummary(txs, '2026-12', 'all', cats);
    expect(s.expense).toBe(4185000);
    expect(s.debtRepay).toBe(2000000);
    expect(s.transfer).toBe(1000000);
    expect(s.totalOut).toBe(7185000);
    expect(s.totalOut).toBe(s.expense + s.debtRepay + s.transfer);
    expect(s.net).toBe(9000000 - 7185000);
    // Without cats (pre-v0.5.0 callers) expense is the old total, net same.
    const old = monthSummary(txs, '2026-12');
    expect(old.expense).toBe(7185000);
    expect(old.net).toBe(s.net);
  });
  it('balance unchanged by classification', () => {
    expect(walletBalance(wallet(1, 10000000), txs)).toBe(10000000 + 9000000 - 7185000);
  });
  it('daySummary splits too', () => {
    const d = daySummary(txs, '2026-12-11', cats);
    expect(d).toMatchObject({ expense: 4185000, debtRepay: 2000000,
      transfer: 1000000, totalOut: 7185000 });
  });
  it('defaultNonExpense by name', () => {
    expect(defaultNonExpense('အကြွေးဆပ်')).toBe('debtRepay');
    expect(defaultNonExpense('ငွေလွဲ')).toBe('transfer');
    expect(defaultNonExpense('အဆင်းပေး')).toBe('transfer');
    expect(defaultNonExpense('အိမ်သုံး')).toBeNull();
  });
});

describe('P0 pagination (2500 rows)', () => {
  it('collectPages returns every row and summary sees all of them', async () => {
    const all = Array.from({ length: 2500 }, (_, i) =>
      tx({ id: i + 1, amount: 100, date: '2026-12-01' }));
    const fetchPage = async (limit: number, offset: number) =>
      all.slice(offset, offset + limit);
    const got = await collectPages(fetchPage, 1000);
    expect(got).toHaveLength(2500);
    expect(monthSummary(got, '2026-12').expense).toBe(250000);
    // Exact multiple of page size still terminates.
    const exact = await collectPages(async (l, o) => all.slice(0, 2000).slice(o, o + l), 1000);
    expect(exact).toHaveLength(2000);
  });
});

describe('note grouping', () => {
  it('payee first, else note before ·, else no-note', () => {
    expect(noteGroupKey(tx({ payee: 'ကိုမျိုး', note: 'တခြား · x' }))).toBe('ကိုမျိုး');
    expect(noteGroupKey(tx({ note: 'ကိုမျိုး · ဆီဖိုး' }))).toBe('ကိုမျိုး');
    expect(noteGroupKey(tx({ note: 'ဈေးဖိုး' }))).toBe('ဈေးဖိုး');
    expect(noteGroupKey(tx({}))).toBe(NO_NOTE_LABEL);
    expect(noteGroupKey(tx({ note: '  · x' }))).toBe(NO_NOTE_LABEL);
  });
  it('groups sum with split', () => {
    const cats = [cat({ id: 2, nonExpense: 'debtRepay' })];
    const g = noteGroups([
      tx({ id: 1, amount: 5000, note: 'ကိုမျိုး · ဆီဖိုး' }),
      tx({ id: 2, amount: 7000, payee: 'ကိုမျိုး', categoryId: 2 }),
      tx({ id: 3, amount: 3000 }),
      tx({ id: 4, amount: 999, date: '2026-11-01', note: 'ကိုမျိုး · x' }),
    ], '2026-12', 'all', cats);
    const myo = g.find((x) => x.label === 'ကိုမျိုး');
    expect(myo).toMatchObject({ count: 2, expense: 5000, debtRepay: 7000, net: -12000 });
    expect(g.find((x) => x.label === NO_NOTE_LABEL)?.expense).toBe(3000);
  });
});

describe('budget alerts + suggestions', () => {
  const cats = [cat({ id: 1, name: 'စားစရိတ်', budget: 100000 }),
    cat({ id: 2, name: 'အကြွေးဆပ်', budget: 100000, nonExpense: 'debtRepay' }),
    cat({ id: 3, name: 'ဆီဖိုး', budget: 0 })];
  it('80 then 100, deduped per category+month+threshold', () => {
    const at85 = [tx({ amount: 85000, categoryId: 1 })];
    const first = budgetAlerts(at85, cats, '2026-12', new Set());
    expect(first.map((a) => a.threshold)).toEqual([80]);
    const fired = new Set(first.map((a) => a.dedupeKey));
    expect(budgetAlerts(at85, cats, '2026-12', fired)).toEqual([]);
    const at120 = [tx({ amount: 120000, categoryId: 1 }),
      tx({ id: 2, amount: 500000, categoryId: 2 })];
    const second = budgetAlerts(at120, cats, '2026-12', fired);
    expect(second.map((a) => a.threshold)).toEqual([100]); // debtRepay cat never alerts
    expect(budgetAlerts(at120, cats, '2027-01', fired)).toEqual([]); // other month, no spend
  });
  it('suggestion = last month real spend, only when no budget', () => {
    const txs = [tx({ amount: 60000, categoryId: 3, date: '2026-11-15' }),
      tx({ id: 2, amount: 40000, categoryId: 1, date: '2026-11-15' })];
    expect(budgetSuggestions(txs, cats, '2026-12')).toEqual([
      { categoryId: 3, categoryName: 'ဆီဖိုး', suggested: 60000, lastMonth: '2026-11' }]);
  });
});

describe('weekly noti planning', () => {
  it('Sunday 21:00 weekly replaces nightly; other days nightly', () => {
    // 2026-12-13 is a Sunday.
    expect(yangonWeekday('2026-12-13')).toBe(0);
    const sun = planSummaryNoti({ todayYangon: '2026-12-13', slotDate: '2026-12-13',
      weeklyOn: true, nightlyOn: true, lastOpenAt: Date.now(), nowMs: Date.now() });
    expect(sun.kind).toBe('weekly');
    const mon = planSummaryNoti({ todayYangon: '2026-12-14', slotDate: '2026-12-14',
      weeklyOn: true, nightlyOn: true, lastOpenAt: Date.now(), nowMs: Date.now() });
    expect(mon.kind).toBe('nightly');
    const sunNoWeekly = planSummaryNoti({ todayYangon: '2026-12-13', slotDate: '2026-12-13',
      weeklyOn: false, nightlyOn: true, lastOpenAt: Date.now(), nowMs: Date.now() });
    expect(sunNoWeekly.kind).toBe('nightly');
    const bothOff = planSummaryNoti({ todayYangon: '2026-12-13', slotDate: '2026-12-13',
      weeklyOn: false, nightlyOn: false, lastOpenAt: null, nowMs: Date.now() });
    expect(bothOff.kind).toBe('none');
  });
  it('stale when unopened 7+ days or slot is tomorrow', () => {
    const now = Date.UTC(2026, 11, 13, 10, 0);
    expect(planSummaryNoti({ todayYangon: '2026-12-13', slotDate: '2026-12-13',
      weeklyOn: true, nightlyOn: true, lastOpenAt: now - 8 * 86400_000, nowMs: now }).stale)
      .toBe(true);
    expect(planSummaryNoti({ todayYangon: '2026-12-13', slotDate: '2026-12-14',
      weeklyOn: true, nightlyOn: true, lastOpenAt: now, nowMs: now }).stale).toBe(true);
    expect(planSummaryNoti({ todayYangon: '2026-12-13', slotDate: '2026-12-13',
      weeklyOn: true, nightlyOn: true, lastOpenAt: now, nowMs: now }).stale).toBe(false);
  });
  it('weekTotals Mon..Sun with split', () => {
    const cats = [cat({ id: 2, nonExpense: 'debtRepay' })];
    const w = weekTotals([
      tx({ id: 1, amount: 10000, date: '2026-12-07' }), // Monday
      tx({ id: 2, amount: 20000, categoryId: 2, date: '2026-12-13' }), // Sunday
      tx({ id: 3, amount: 99999, date: '2026-12-06' }), // previous Sunday, excluded
      tx({ id: 4, type: 'income', amount: 50000, date: '2026-12-10' }),
    ], '2026-12-13', cats);
    expect(w).toMatchObject({ from: '2026-12-07', to: '2026-12-13', income: 50000,
      expense: 10000, debtRepay: 20000, net: 20000 });
  });
  it('noti cap', () => {
    expect(notiCapAllows(0)).toBe(true);
    expect(notiCapAllows(2)).toBe(true);
    expect(notiCapAllows(3)).toBe(false);
  });
});

describe('month-end derived + freeze', () => {
  const data = {
    wallets: [wallet(1, 1000000)],
    categories: [cat({ id: 1 }), cat({ id: 2, nonExpense: 'debtRepay' as const })],
    transactions: [
      tx({ id: 1, type: 'income', amount: 500000, date: '2026-10-05' }),
      tx({ id: 2, amount: 100000, date: '2026-10-06' }),
      tx({ id: 3, amount: 200000, categoryId: 2, date: '2026-11-06' }),
      tx({ id: 4, amount: 50000, date: '2026-12-02' }),
    ],
    debts: [], debtPayments: [], monthSnapshots: [],
  };
  it('captures completed months; old backfill marked estimated', () => {
    // Opened 2026-12-13: Nov freeze is fresh, Oct freeze is backfill.
    const now = Date.UTC(2026, 11, 13);
    const freezes = planFreezeCapture(data, '2026-12-13', now);
    expect(freezes.map((f) => f.month)).toEqual(['2026-10', '2026-11']);
    expect(freezes[0]).toMatchObject({ income: 500000, expense: 100000,
      net: 400000, estimated: true });
    // Captured 13 days after Nov ended -> also estimated.
    expect(freezes[1]).toMatchObject({ debtRepay: 200000, net: -200000, estimated: true });
    // Captured on Dec 3 (first open of the new month) -> Nov is a real freeze.
    const fresh = planFreezeCapture(data, '2026-12-03', Date.UTC(2026, 11, 3));
    expect(fresh.find((f) => f.month === '2026-11')?.estimated).toBe(false);
    expect(fresh.find((f) => f.month === '2026-10')?.estimated).toBe(true);
    // Already frozen -> not captured again.
    const again = planFreezeCapture({ ...data, monthSnapshots: freezes },
      '2026-12-13', now);
    expect(again).toEqual([]);
  });
  it('editedAfterFreeze flags backdated change, freeze itself unchanged', () => {
    const freezes = planFreezeCapture(data, '2026-12-13', Date.UTC(2026, 11, 13));
    const edited = { ...data, monthSnapshots: freezes,
      transactions: [...data.transactions,
        tx({ id: 9, amount: 12345, date: '2026-11-20' })] };
    const rows = monthEndRows(edited, '2026-12', 3);
    const nov = rows.find((r) => r.month === '2026-11');
    expect(nov?.editedAfterFreeze).toBe(true);
    expect(nov?.frozen?.expense).toBe(0);
    expect(rows.find((r) => r.month === '2026-10')?.editedAfterFreeze).toBe(false);
  });
});

describe('Yangon business date', () => {
  it('UTC+6:30 regardless of phone timezone', () => {
    expect(todayYangon(new Date(Date.UTC(2026, 11, 13, 17, 29)))).toBe('2026-12-13');
    expect(todayYangon(new Date(Date.UTC(2026, 11, 13, 17, 30)))).toBe('2026-12-14');
    expect(todayYangon(new Date(Date.UTC(2026, 11, 13, 18, 0)))).toBe('2026-12-14');
  });
});

describe('snapshot v2 + age + restore info', () => {
  it('months carry split + byNote; schemaVersion 2; staleAfterHours 48', () => {
    const s = buildSnapshot({
      wallets: [wallet(1)], categories: [cat({ id: 1 }),
        cat({ id: 2, name: 'အကြွေးဆပ်', nonExpense: 'debtRepay' })],
      transactions: [tx({ id: 1, amount: 30000, note: 'ကိုမျိုး · ဆီဖိုး' }),
        tx({ id: 2, amount: 2000000, categoryId: 2, payee: 'ကိုမျိုး' })],
      debts: [], debtPayments: [], goals: [], goalContributions: [],
    }, { exportedAt: '2026-12-13T00:00:00.000Z', today: '2026-12-13' });
    expect(SNAPSHOT_SCHEMA_VERSION).toBe(2);
    expect(s.schemaVersion).toBe(2);
    expect(s.staleAfterHours).toBe(48);
    expect(s.months[0]).toMatchObject({ expense: 30000, debtRepay: 2000000,
      transfer: 0, totalOut: 2030000 });
    expect(s.months[0].byNote.find((g) => g.label === 'ကိုမျိုး'))
      .toMatchObject({ count: 2, expense: 30000, debtRepay: 2000000 });
    expect(s.categories.find((c) => c.id === 2)?.nonExpense).toBe('debtRepay');
  });
  it('snapshotAge stale past 48h', () => {
    const t0 = Date.UTC(2026, 11, 13);
    expect(snapshotAge(t0, t0 + 47 * 3600_000).stale).toBe(false);
    expect(snapshotAge(t0, t0 + 49 * 3600_000)).toEqual({ hours: 49, stale: true });
  });
  it('restoreInfo warns when backup is older than current data', () => {
    const info = restoreInfo({ exportedAt: '2026-12-01T00:00:00.000Z',
      schemaVersion: 4, transactions: [{ date: '2026-11-30' }] }, '2026-12-12');
    expect(info).toMatchObject({ transactions: 1, olderThanCurrent: true });
    expect(restoreInfo({ exportedAt: '2026-12-13T00:00:00.000Z', schemaVersion: 5,
      transactions: [] }, '2026-12-12').olderThanCurrent).toBe(false);
  });
});
