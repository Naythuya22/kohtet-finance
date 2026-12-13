import {
  monthSummary, netWorthSeries, prevMonth, shiftMonth, yangonWeekday,
} from './finance';
import type {
  Category, Debt, DebtPayment, MonthSnapshot, Transaction, UnitFilter, Wallet,
} from './types';

/** v0.5.0 domain logic: note groups, budget alerts, weekly noti,
 *  month-end freeze, notification cap, snapshot age, restore warning.
 *  Pure functions only — UI/services persist and display. */

const live = (t: Transaction) => t.deletedAt === null;

/* ---------------- note grouping ---------------- */
export const NO_NOTE_LABEL = 'မှတ်ချက်မရှိ';
/** Group key: payee first, else note text before '·', else no-note group. */
export function noteGroupKey(t: Pick<Transaction, 'payee' | 'note'>): string {
  const payee = t.payee?.trim();
  if (payee) return payee;
  const head = (t.note ?? '').split('·')[0].trim();
  return head || NO_NOTE_LABEL;
}
export interface NoteGroup {
  label: string; count: number; income: number; expense: number;
  debtRepay: number; transfer: number; net: number;
}
export function noteGroups(txs: Transaction[], month: string,
  unit: UnitFilter = 'all', cats: Category[] = []): NoteGroup[] {
  const flag = new Map(cats.map((c) => [c.id, c.nonExpense ?? null]));
  const map = new Map<string, NoteGroup>();
  for (const t of txs) {
    if (!live(t) || !t.date.startsWith(month)) continue;
    if (unit !== 'all' && (t.unit ?? 'personal') !== unit) continue;
    const label = noteGroupKey(t);
    const g = map.get(label) ?? { label, count: 0, income: 0, expense: 0,
      debtRepay: 0, transfer: 0, net: 0 };
    g.count++;
    const fl = t.categoryId !== null ? flag.get(t.categoryId) : null;
    if (t.type === 'transfer') g.expense += t.fee;
    else if (fl === 'debtBorrow' || fl === 'debtCollect') g.net += t.amount;
    else if (fl === 'debtLend') g.net -= t.amount;
    else if (fl === 'adjust') g.net += t.type === 'income' ? t.amount : -t.amount;
    else if (fl === 'inventory' || fl === 'inventoryAdjust') { /* asset only */ }
    else if (t.type === 'income') { g.income += t.amount; if (!t.nonCash) g.net += t.amount; }
    else if (fl === 'debtRepay') { g.debtRepay += t.amount; g.net -= t.amount; }
    else if (fl === 'transfer') { g.transfer += t.amount; g.net -= t.amount; }
    else { g.expense += t.amount; if (!t.nonCash) g.net -= t.amount; }
    map.set(label, g);
  }
  return [...map.values()].sort((a, b) =>
    (b.expense + b.debtRepay + b.transfer + b.income) -
    (a.expense + a.debtRepay + a.transfer + a.income));
}

/* ---------------- budget alerts + suggestions ---------------- */
export interface BudgetAlert {
  categoryId: number; categoryName: string; month: string;
  threshold: 80 | 100; spent: number; budget: number; pct: number;
  dedupeKey: string;
}
export const budgetAlertKey = (categoryId: number, month: string, threshold: number) =>
  `budget_alert:${categoryId}:${month}:${threshold}`;
/**
 * Alerts newly crossed this month, excluding keys already fired
 * (dedupe per category+month+threshold). Crossing 100 also reports 80
 * only if 80 has not fired yet — caller records every returned key.
 */
export function budgetAlerts(txs: Transaction[], cats: Category[], month: string,
  alreadyFired: Set<string>): BudgetAlert[] {
  const spent = new Map(monthSummary(txs, month, 'all', cats).byCategory
    .filter((r) => r.kind === 'expense').map((r) => [r.categoryId, r.total]));
  const out: BudgetAlert[] = [];
  for (const c of cats) {
    if (c.archived || c.kind !== 'expense' || c.nonExpense || c.budget <= 0) continue;
    const s = spent.get(c.id) ?? 0;
    for (const threshold of [80, 100] as const) {
      if (s * 100 < c.budget * threshold) continue;
      const dedupeKey = budgetAlertKey(c.id, month, threshold);
      if (alreadyFired.has(dedupeKey)) continue;
      out.push({ categoryId: c.id, categoryName: c.name, month, threshold,
        spent: s, budget: c.budget, pct: Math.round((s / c.budget) * 100), dedupeKey });
    }
  }
  return out.sort((a, b) => b.pct - a.pct || a.threshold - b.threshold);
}
export interface BudgetSuggestion {
  categoryId: number; categoryName: string; suggested: number; lastMonth: string;
}
/** First-open suggestion = last month's real spend. Saved only on confirm. */
export function budgetSuggestions(txs: Transaction[], cats: Category[],
  month: string): BudgetSuggestion[] {
  const lastMonth = prevMonth(month);
  const spent = new Map(monthSummary(txs, lastMonth, 'all', cats).byCategory
    .filter((r) => r.kind === 'expense').map((r) => [r.categoryId, r.total]));
  return cats
    .filter((c) => !c.archived && c.kind === 'expense' && !c.nonExpense && c.budget <= 0)
    .map((c) => ({ categoryId: c.id, categoryName: c.name,
      suggested: spent.get(c.id) ?? 0, lastMonth }))
    .filter((r) => r.suggested > 0)
    .sort((a, b) => b.suggested - a.suggested);
}

/* ---------------- weekly / nightly noti planning ---------------- */
export interface SummaryNotiPlan {
  kind: 'weekly' | 'nightly' | 'none';
  /** Yangon business date the slot falls on. */
  slotDate: string;
  /** True when numbers would be stale — say "open the app" instead. */
  stale: boolean;
}
/**
 * Next 21:00 slot (device-local scheduling done by the service; here the
 * Yangon date/weekday decides the kind). Sunday 21:00 weekly replaces
 * nightly so the two never both fire. Stale = app not opened for 7+ days
 * before the slot, or slot is not today (numbers not yet known).
 */
export function planSummaryNoti(opts: {
  todayYangon: string; slotDate: string; weeklyOn: boolean; nightlyOn: boolean;
  lastOpenAt: number | null; nowMs: number;
}): SummaryNotiPlan {
  const isSunday = yangonWeekday(opts.slotDate) === 0;
  const kind = isSunday && opts.weeklyOn ? 'weekly'
    : opts.nightlyOn ? 'nightly' : 'none';
  const staleByAge = opts.lastOpenAt !== null &&
    opts.nowMs - opts.lastOpenAt >= 7 * 86400_000;
  return { kind, slotDate: opts.slotDate,
    stale: staleByAge || opts.slotDate !== opts.todayYangon };
}
/** Week totals (Mon..slotDate) for the Sunday weekly body. */
export function weekTotals(txs: Transaction[], slotDate: string,
  cats: Category[] = []): { from: string; to: string; income: number;
  expense: number; debtRepay: number; transfer: number; net: number } {
  const dow = yangonWeekday(slotDate); // 0 Sun .. 6 Sat; week starts Monday
  const back = dow === 0 ? 6 : dow - 1;
  const from = new Date(Date.parse(slotDate) - back * 86400_000)
    .toISOString().slice(0, 10);
  const flag = new Map(cats.map((c) => [c.id, c.nonExpense ?? null]));
  let income = 0, expense = 0, debtRepay = 0, transfer = 0, cashIn = 0;
  for (const t of txs) {
    if (!live(t) || t.date < from || t.date > slotDate) continue;
    const fl = t.categoryId !== null ? flag.get(t.categoryId) : null;
    if (t.type === 'transfer') expense += t.fee;
    else if (fl === 'debtBorrow' || fl === 'debtCollect') cashIn += t.amount;
    else if (fl === 'debtLend') cashIn -= t.amount;
    else if (fl === 'adjust') cashIn += t.type === 'income' ? t.amount : -t.amount;
    else if (fl === 'inventory' || fl === 'inventoryAdjust') { /* asset only */ }
    else if (t.type === 'income') { income += t.amount; if (t.nonCash) cashIn -= t.amount; }
    else if (fl === 'debtRepay') debtRepay += t.amount;
    else if (fl === 'transfer') transfer += t.amount;
    else { expense += t.amount; if (t.nonCash) cashIn += t.amount; }
  }
  return { from, to: slotDate, income, expense, debtRepay, transfer,
    net: income - expense - debtRepay - transfer + cashIn };
}

/* ---------------- notification cap ---------------- */
export const NOTI_DAILY_CAP = 3;
/** One cap across nightly + weekly + budget alerts, per Yangon date. */
export function notiCapAllows(sentToday: number, cap = NOTI_DAILY_CAP): boolean {
  return sentToday < cap;
}

/* ---------------- month-end derived + freeze ---------------- */
export interface MonthEndRow {
  month: string; income: number; expense: number; debtRepay: number;
  transfer: number; fees: number; net: number; netWorth: number;
  frozen: MonthSnapshot | null;
  /** Derived no longer matches the freeze (backdated edit/delete). */
  editedAfterFreeze: boolean;
}
export function monthEndRows(data: {
  wallets: Wallet[]; categories: Category[]; transactions: Transaction[];
  debts: Debt[]; debtPayments: DebtPayment[]; monthSnapshots: MonthSnapshot[];
}, endMonth: string, count = 6): MonthEndRow[] {
  const nw = new Map(netWorthSeries(data.wallets, data.debts, data.debtPayments,
    data.transactions, endMonth, count, data.categories).map((r) => [r.month, r.total]));
  const frozen = new Map(data.monthSnapshots.map((r) => [r.month, r]));
  return Array.from({ length: count }, (_, i) => {
    const month = shiftMonth(endMonth, i - count + 1);
    const s = monthSummary(data.transactions, month, 'all', data.categories);
    const f = frozen.get(month) ?? null;
    return { month, income: s.income, expense: s.expense, debtRepay: s.debtRepay,
      transfer: s.transfer, fees: s.fees, net: s.net,
      netWorth: nw.get(month) ?? 0, frozen: f,
      editedAfterFreeze: f !== null && (f.income !== s.income ||
        f.expense !== s.expense || f.debtRepay !== s.debtRepay ||
        f.transfer !== s.transfer || f.net !== s.net) };
  });
}
/**
 * Freezes to capture now: every completed month from the earliest tx month
 * to last month that has no freeze yet. A month captured more than 7 days
 * after it ended (app not opened) is marked estimated.
 */
export function planFreezeCapture(data: {
  wallets: Wallet[]; categories: Category[]; transactions: Transaction[];
  debts: Debt[]; debtPayments: DebtPayment[]; monthSnapshots: MonthSnapshot[];
}, today: string, nowMs: number): MonthSnapshot[] {
  const liveTxs = data.transactions.filter(live);
  if (liveTxs.length === 0) return [];
  const earliest = liveTxs.reduce((m, t) => (t.date.slice(0, 7) < m ? t.date.slice(0, 7) : m),
    today.slice(0, 7));
  const lastCompleted = prevMonth(today.slice(0, 7));
  if (earliest > lastCompleted) return [];
  const months: string[] = [];
  for (let m = earliest; m <= lastCompleted; m = shiftMonth(m, 1)) months.push(m);
  const rows = monthEndRows(data, lastCompleted, months.length);
  return rows.filter((r) => r.frozen === null).map((r) => {
    const [y, mo] = r.month.split('-').map(Number);
    const monthEndMs = Date.UTC(y, mo, 1) - 86400_000; // last day of month
    return { month: r.month, income: r.income, expense: r.expense,
      debtRepay: r.debtRepay, transfer: r.transfer, fees: r.fees, net: r.net,
      netWorth: r.netWorth, frozenAt: nowMs,
      estimated: nowMs - monthEndMs > 7 * 86400_000 };
  });
}

/* ---------------- snapshot age + restore warning ---------------- */
export const SNAPSHOT_STALE_HOURS = 48;
export function snapshotAge(exportedAtMs: number, nowMs: number):
  { hours: number; stale: boolean } {
  const hours = Math.max(0, Math.floor((nowMs - exportedAtMs) / 3600_000));
  return { hours, stale: hours > SNAPSHOT_STALE_HOURS };
}
export interface RestoreInfo {
  exportedAt: string; schemaVersion: number; transactions: number;
  /** Backup predates the current data's newest tx — numbers go backwards. */
  olderThanCurrent: boolean;
}
export function restoreInfo(payload: { exportedAt?: string; schemaVersion: number;
  transactions: { date: string }[] }, currentNewestTxDate: string | null): RestoreInfo {
  const exportedAt = payload.exportedAt ?? '';
  return { exportedAt, schemaVersion: payload.schemaVersion,
    transactions: payload.transactions.length,
    olderThanCurrent: !!currentNewestTxDate && !!exportedAt &&
      exportedAt.slice(0, 10) < currentNewestTxDate };
}
