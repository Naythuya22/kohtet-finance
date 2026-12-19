import type { Category, Debt, DebtDirection, DebtKind, DebtPayment, Goal, GoalContribution, NonExpenseKind, Recurring, Transaction, TxType, Unit, UnitFilter, Wallet } from './types';

const live = (t: Transaction) => t.deletedAt === null;

/** Derived balance — never stored. Transfer fee leaves source wallet. */
export function walletBalance(wallet: Wallet, txs: Transaction[]): number {
  let bal = wallet.openingBalance;
  for (const t of txs) {
    if (!live(t) || t.nonCash) continue;
    if (t.type === 'income' && t.walletId === wallet.id) bal += t.amount;
    else if (t.type === 'expense' && t.walletId === wallet.id) bal -= t.amount;
    else if (t.type === 'transfer') {
      if (t.walletId === wallet.id) bal -= t.amount + t.fee;
      if (t.toWalletId === wallet.id) bal += t.amount;
    }
  }
  return bal;
}

export interface MonthSummary {
  month: string; income: number;
  /** Real spending only (incl. transfer fees). v0.5.0 split. */
  expense: number;
  /** Expense-kind rows in debt-repay categories — not spending. */
  debtRepay: number;
  /** Cash in from borrowing — wallet up, payable up, not income (v0.5.4). */
  debtBorrow: number;
  /** Cash out lending — wallet down, receivable up, not expense. */
  debtLend: number;
  /** Cash in collecting a receivable — not income. */
  debtCollect: number;
  /** Signed opening-balance adjustment (actual counted cash minus book). */
  adjustNet: number;
  /** Shop goods bought on credit — inventory asset up, not expense (v0.5.5). */
  inventoryBuy: number;
  /** Signed inventory count adjustment (actual minus book). */
  inventoryAdjustNet: number;
  /** Real income booked on credit (credit sale) — cash has not arrived. */
  nonCashIncome: number;
  /** Real expense booked on credit (trade buy for use) — cash not paid yet. */
  nonCashExpense: number;
  /** Expense-kind rows in transfer categories — not spending. */
  transfer: number;
  fees: number;
  /** Old (pre-v0.5.0) expense = expense + debtRepay + transfer. */
  totalOut: number;
  /** Cash change this month (wallets). Credit income/expense excluded. */
  net: number;
  /** Real profit: income - real expense (credit rows included). */
  profitNet: number;
  byCategory: { categoryId: number | null; kind: 'income' | 'expense'; total: number }[];
}
/**
 * Transfers (type) excluded, fee counts as real expense. Expense-kind rows
 * whose category is flagged nonExpense split into debtRepay/transfer.
 * Without cats every expense row is real (pre-v0.5.0 behaviour, totalOut=expense).
 * Cash net is unchanged by the split: income - totalOut.
 */
export function monthSummary(txs: Transaction[], month: string, unit: UnitFilter = 'all',
  cats: Category[] = []): MonthSummary {
  let income = 0, expense = 0, debtRepay = 0, transfer = 0, fees = 0;
  let debtBorrow = 0, debtLend = 0, debtCollect = 0, adjustNet = 0;
  let inventoryBuy = 0, inventoryAdjustNet = 0, nonCashIncome = 0, nonCashExpense = 0;
  const flag = new Map(cats.map((c) => [c.id, c.nonExpense ?? null]));
  const map = new Map<string, { categoryId: number | null; kind: 'income' | 'expense'; total: number }>();
  for (const t of txs) {
    if (!live(t) || !t.date.startsWith(month)) continue;
    if (unit !== 'all' && (t.unit ?? 'personal') !== unit) continue;
    if (t.type === 'transfer') { fees += t.fee; continue; }
    const f = t.categoryId !== null ? flag.get(t.categoryId) : null;
    if (f === 'debtBorrow') debtBorrow += t.amount;
    else if (f === 'debtCollect') debtCollect += t.amount;
    else if (f === 'debtLend') debtLend += t.amount;
    else if (f === 'adjust') adjustNet += t.type === 'income' ? t.amount : -t.amount;
    else if (f === 'inventory') inventoryBuy += t.amount;
    else if (f === 'inventoryAdjust')
      inventoryAdjustNet += t.type === 'income' ? t.amount : -t.amount;
    else if (t.type === 'income') { income += t.amount; if (t.nonCash) nonCashIncome += t.amount; }
    else if (f === 'debtRepay') debtRepay += t.amount;
    else if (f === 'transfer') transfer += t.amount;
    else { expense += t.amount; if (t.nonCash) nonCashExpense += t.amount; }
    const key = `${t.type}:${t.categoryId ?? 'none'}`;
    const row = map.get(key) ?? { categoryId: t.categoryId, kind: t.type, total: 0 };
    row.total += t.amount; map.set(key, row);
  }
  const realExpense = expense + fees;
  const totalOut = realExpense + debtRepay + transfer;
  return { month, income, expense: realExpense, debtRepay, debtBorrow, debtLend,
    debtCollect, adjustNet, inventoryBuy, inventoryAdjustNet,
    nonCashIncome, nonCashExpense, transfer, fees, totalOut,
    net: income - totalOut + debtBorrow + debtCollect - debtLend + adjustNet
      - nonCashIncome + nonCashExpense,
    profitNet: income - realExpense,
    byCategory: [...map.values()].sort((a, b) => b.total - a.total) };
}

export function validateTx(input: Partial<Transaction>): string | null {
  if (!input.type || !['income', 'expense', 'transfer'].includes(input.type)) return 'type';
  if (!input.amount || !Number.isSafeInteger(input.amount) || input.amount <= 0) return 'amount';
  if (!input.walletId) return 'wallet';
  if (input.type === 'transfer') {
    if (!input.toWalletId || input.toWalletId === input.walletId) return 'toWallet';
    if (input.fee !== undefined && (!Number.isSafeInteger(input.fee) || input.fee < 0)) return 'fee';
  } else if (!input.categoryId) return 'category';
  if (input.unit !== undefined && !['shop','car','personal'].includes(input.unit)) return 'unit';
  if (!input.date || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return 'date';
  return null;
}

/** Duplicate guard: same amount+wallet+category within 2 minutes. */
export function findDuplicate(txs: Transaction[], cand: Partial<Transaction>, now: number): Transaction | null {
  return txs.find((t) => live(t) && t.type === cand.type && t.amount === cand.amount &&
    t.walletId === cand.walletId && t.categoryId === (cand.categoryId ?? null) &&
    Math.abs(now - t.createdAt) < 120000) ?? null;
}
export function todayYangon(now = new Date()): string {
  // Business date is always Asia/Yangon (UTC+6:30, no DST), whatever the
  // phone timezone is: shift epoch by +6:30 and read UTC fields.
  const t = new Date(now.getTime() + 6.5 * 3600_000);
  return t.toISOString().slice(0, 10);
}
/** Yangon weekday (0=Sun) for a YYYY-MM-DD business date. */
export function yangonWeekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function prevMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
}
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}
export interface UnitProfit { unit: Unit; income: number; expense: number;
  debtRepay: number; debtBorrow: number; debtLend: number; debtCollect: number;
  adjustNet: number; inventoryBuy: number; nonCashIncome: number;
  nonCashExpense: number; transfer: number; totalOut: number; net: number;
  profitNet: number }
export function unitProfits(txs: Transaction[], month: string,
  cats: Category[] = []): UnitProfit[] {
  return (['shop', 'car', 'personal'] as Unit[]).map((unit) => {
    const s = monthSummary(txs, month, unit, cats);
    return { unit, income: s.income, expense: s.expense, debtRepay: s.debtRepay,
      debtBorrow: s.debtBorrow, debtLend: s.debtLend, debtCollect: s.debtCollect,
      adjustNet: s.adjustNet, inventoryBuy: s.inventoryBuy,
      nonCashIncome: s.nonCashIncome, nonCashExpense: s.nonCashExpense,
      transfer: s.transfer, totalOut: s.totalOut, net: s.net, profitNet: s.profitNet };
  });
}
export interface CategoryCompare {
  categoryId: number | null; total: number; prev: number; pct: number | null;
  budget: number; overBudget: boolean;
}
export function compareCategories(txs: Transaction[], cats: Category[], month: string,
  kind: 'income' | 'expense', unit: UnitFilter = 'all'): CategoryCompare[] {
  const nonExp = new Set(cats.filter((c) => c.nonExpense).map((c) => c.id));
  const keep = (r: { categoryId: number | null; kind: string }) =>
    r.kind === kind && !(kind === 'expense' && r.categoryId !== null && nonExp.has(r.categoryId));
  const cur = monthSummary(txs, month, unit, cats).byCategory.filter(keep);
  const prev = new Map(monthSummary(txs, prevMonth(month), unit, cats).byCategory
    .filter(keep).map((r) => [r.categoryId, r.total]));
  return cur.map((r) => {
    const p = prev.get(r.categoryId) ?? 0;
    const budget = cats.find((c) => c.id === r.categoryId)?.budget ?? 0;
    return { categoryId: r.categoryId, total: r.total, prev: p,
      pct: p > 0 ? Math.round(((r.total - p) / p) * 100) : null,
      budget, overBudget: budget > 0 && r.total > budget };
  });
}
export interface Weakness { categoryId: number | null; total: number; prev: number; pct: number }
/** Honest simple rule: expense category up >20% vs prev month while income grew <=5%. */
export function weaknesses(txs: Transaction[], cats: Category[], month: string,
  unit: UnitFilter = 'all'): Weakness[] {
  const cur = monthSummary(txs, month, unit, cats);
  const prev = monthSummary(txs, prevMonth(month), unit, cats);
  if (prev.income > 0 && cur.income > prev.income * 1.05) return [];
  return compareCategories(txs, cats, month, 'expense', unit)
    .filter((r): r is CategoryCompare & { pct: number } => r.pct !== null && r.pct > 20 && r.prev > 0)
    .map((r) => ({ categoryId: r.categoryId, total: r.total, prev: r.prev, pct: r.pct }))
    .sort((a, b) => b.pct - a.pct);
}
export interface DailyTotal { income: number; expense: number; debtRepay: number;
  transfer: number; net: number }
export function dailyTotals(txs: Transaction[], month: string, unit: UnitFilter = 'all',
  cats: Category[] = []): Map<string, DailyTotal> {
  const flag = new Map(cats.map((c) => [c.id, c.nonExpense ?? null]));
  const map = new Map<string, DailyTotal>();
  for (const t of txs) {
    if (!live(t) || !t.date.startsWith(month)) continue;
    if (unit !== 'all' && (t.unit ?? 'personal') !== unit) continue;
    const row = map.get(t.date) ?? { income: 0, expense: 0, debtRepay: 0, transfer: 0, net: 0 };
    const f = t.categoryId !== null ? flag.get(t.categoryId) : null;
    if (t.type === 'transfer') row.expense += t.fee;
    else if (f === 'debtBorrow' || f === 'debtCollect') row.net += t.amount;
    else if (f === 'debtLend') row.net -= t.amount;
    else if (f === 'adjust') row.net += t.type === 'income' ? t.amount : -t.amount;
    else if (f === 'inventory' || f === 'inventoryAdjust') { /* asset only */ }
    else if (t.type === 'income') { row.income += t.amount; if (!t.nonCash) row.net += t.amount; }
    else if (f === 'debtRepay') { row.debtRepay += t.amount; row.net -= t.amount; }
    else if (f === 'transfer') { row.transfer += t.amount; row.net -= t.amount; }
    else { row.expense += t.amount; if (!t.nonCash) row.net -= t.amount; }
    map.set(t.date, row);
  }
  return map;
}
export interface MonthSeriesRow { month: string; income: number; expense: number;
  debtRepay: number; transfer: number; totalOut: number; net: number }
export function monthlySeries(txs: Transaction[], endMonth: string, count = 6,
  unit: UnitFilter = 'all', cats: Category[] = []): MonthSeriesRow[] {
  return Array.from({ length: count }, (_, i) => {
    const month = shiftMonth(endMonth, i - count + 1);
    const s = monthSummary(txs, month, unit, cats);
    return { month, income: s.income, expense: s.expense, debtRepay: s.debtRepay,
      transfer: s.transfer, totalOut: s.totalOut, net: s.net };
  });
}

/** Remaining = principal - payments whose linked tx is not soft-deleted. */
export function debtRemaining(debt: Debt, payments: DebtPayment[], txs: Transaction[]): number {
  const deleted = new Set(txs.filter((x) => x.deletedAt !== null).map((x) => x.id));
  const paid = payments.filter((p) => p.debtId === debt.id &&
    !(p.transactionId !== null && deleted.has(p.transactionId)))
    .reduce((s, p) => s + p.amount, 0);
  return Math.max(0, debt.principal - paid);
}
export function debtTotals(debts: Debt[], payments: DebtPayment[], txs: Transaction[]):
  { receivable: number; payable: number; dueSoon: number } {
  let receivable = 0, payable = 0, dueSoon = 0;
  const today = todayYangon();
  const soon = new Date(Date.parse(today) + 7 * 86400000).toISOString().slice(0, 10);
  for (const d of debts) {
    if (d.archived) continue;
    const rem = debtRemaining(d, payments, txs);
    if (rem <= 0) continue;
    if (d.direction === 'owe_me') receivable += rem; else payable += rem;
    if (d.dueDate && d.dueDate <= soon) dueSoon++;
  }
  return { receivable, payable, dueSoon };
}
export interface BudgetRow { categoryId: number; spent: number; budget: number;
  pct: number; over: boolean }
export function budgetRows(txs: Transaction[], cats: Category[], month: string): BudgetRow[] {
  const spent = new Map(monthSummary(txs, month, 'all', cats).byCategory
    .filter((r) => r.kind === 'expense').map((r) => [r.categoryId, r.total]));
  return cats.filter((c) => !c.archived && c.kind === 'expense' && !c.nonExpense && c.budget > 0)
    .map((c) => { const s = spent.get(c.id) ?? 0;
      return { categoryId: c.id, spent: s, budget: c.budget,
        pct: Math.round((s / c.budget) * 100), over: s > c.budget }; })
    .sort((a, b) => b.pct - a.pct);
}
export const recurringRef = (id: number, month: string) => `recurring:${id}:${month}`;
/** Recurring entries due on/before today this month, not yet generated (incl. deleted). */
export function dueRecurring(list: Recurring[], existingRefs: Set<string>, today: string):
  { rec: Recurring; date: string; ref: string }[] {
  const month = today.slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const out: { rec: Recurring; date: string; ref: string }[] = [];
  for (const rec of list) {
    if (!rec.active) continue;
    const day = Math.min(Math.max(1, rec.dayOfMonth), lastDay);
    const date = `${month}-${String(day).padStart(2, '0')}`;
    const ref = recurringRef(rec.id, month);
    if (date <= today && !existingRefs.has(ref)) out.push({ rec, date, ref });
  }
  return out;
}

/** Debt categories in the entry screen link to a debt record. */
export function debtDirectionForCategory(categoryName: string | null | undefined,
  type: TxType): DebtDirection | null {
  if (type === 'expense' && categoryName === 'အကြွေးဆပ်') return 'i_owe';
  if (type === 'income' && categoryName === 'အကြွေးရ') return 'owe_me';
  return null;
}
export interface EntryDebtPlan { debtId: number; amount: number }
/**
 * Plan the debt_payment created when saving from the entry screen.
 * Returns null for non-debt categories; an error string when the link
 * cannot be made (no debt chosen, wrong direction, amount over remaining).
 */
export function planEntryDebtPayment(categoryName: string | null | undefined, type: TxType,
  amount: number, debt: Debt | null, payments: DebtPayment[],
  txs: Transaction[]): EntryDebtPlan | string | null {
  const dir = debtDirectionForCategory(categoryName, type);
  if (!dir) return null;
  if (!debt || debt.archived) return 'debt-required';
  if (debt.direction !== dir) return 'debt-direction';
  if (!Number.isSafeInteger(amount) || amount <= 0) return 'amount';
  if (amount > debtRemaining(debt, payments, txs)) return 'debt-over-remaining';
  return { debtId: debt.id, amount };
}
/** Person-name match for top-up: trim + collapse spaces (no case in Burmese). */
export const normalizePersonName = (name: string): string =>
  name.trim().replace(/\s+/g, ' ');

/** Existing open debt for same person+direction+unit (top-up target). */
export function findExistingDebt(debts: Debt[], person: string,
  direction: DebtDirection, unit: Unit): Debt | null {
  const key = normalizePersonName(person);
  if (!key) return null;
  return debts.find((d) => !d.archived && d.direction === direction &&
    d.unit === unit && normalizePersonName(d.person) === key) ?? null;
}

export interface DebtTopUpPlan {
  debtId: number; amount: number; newPrincipal: number;
  newRemaining: number; note: string;
}
/**
 * Plan adding more debt to an EXISTING person (v0.5.1): principal grows,
 * payments untouched, so remaining/totals/net-worth stay derived and correct.
 * Settled debt (remaining 0) reopens. History lands in the note with date.
 * Wallet money does not move (same rule as opening a debt).
 */
export function planDebtTopUp(debt: Debt | null, amount: number,
  payments: DebtPayment[], txs: Transaction[], date: string,
  extraNote?: string | null): DebtTopUpPlan | string {
  if (!debt || debt.archived) return 'debt-required';
  if (!Number.isSafeInteger(amount) || amount <= 0) return 'amount';
  const stamp = `${date} ထပ် +${amount.toLocaleString('en-US')}`;
  const extra = extraNote?.trim();
  const note = [debt.note?.trim(), stamp, extra].filter(Boolean).join(' · ');
  return { debtId: debt.id, amount, newPrincipal: debt.principal + amount,
    newRemaining: debtRemaining(debt, payments, txs) + amount, note };
}

export interface DebtNoteEntry {
  date: string | null; label: string; amount: number | null; raw: string;
}
/**
 * Parse a debt note into history rows for display (v0.5.10). Top-ups append
 * stamps like "2026-12-13 ထပ် +60,000" joined with " · ", and an optional
 * free-text reason follows its stamp as the next segment. Anything that is
 * not a stamp is kept verbatim — as the reason of the stamp before it, or as
 * a plain entry when no stamp precedes it. Display only: the stored note is
 * never rewritten, so no data can be lost by parsing.
 */
export function parseDebtNoteHistory(note: string | null | undefined): DebtNoteEntry[] {
  if (!note?.trim()) return [];
  const stampRe = /^(\d{4}-\d{2}-\d{2})\s+ထပ်\s+\+([\d,]+)$/;
  const entries: DebtNoteEntry[] = [];
  for (const seg of note.split('·').map((x) => x.trim()).filter(Boolean)) {
    const m = seg.match(stampRe);
    if (m) {
      entries.push({ date: m[1], label: 'ထပ်',
        amount: Number(m[2].replace(/,/g, '')), raw: seg });
    } else if (entries.length > 0 && entries[entries.length - 1].amount !== null
      && entries[entries.length - 1].label === 'ထပ်') {
      const last = entries[entries.length - 1];
      last.label = seg;
      last.raw = `${last.raw} · ${seg}`;
    } else {
      entries.push({ date: null, label: seg, amount: null, raw: seg });
    }
  }
  return entries;
}

/** Inventory asset value: credit/cash stock buys (flagged ကုန်ပစ္စည်း)
 *  plus signed count adjustments. Derived, never stored. Goods leaving
 *  (sold/used) are booked via the Settings inventory adjustment. */
export function inventoryTotal(txs: Transaction[], cats: Category[] = [],
  upToDate?: string): number {
  const flag = new Map(cats.map((c) => [c.id, c.nonExpense ?? null]));
  let total = 0;
  for (const t of txs) {
    if (!live(t) || (upToDate && t.date > upToDate)) continue;
    const f = t.categoryId !== null ? flag.get(t.categoryId) : null;
    if (f === 'inventory') total += t.amount;
    else if (f === 'inventoryAdjust') total += t.type === 'income' ? t.amount : -t.amount;
  }
  return total;
}
/** Net worth = wallets + inventory + receivable - payable. */
export function netWorth(wallets: Wallet[], debts: Debt[], payments: DebtPayment[],
  txs: Transaction[], cats: Category[] = []):
  { walletsTotal: number; inventory: number; receivable: number; payable: number; total: number } {
  const walletsTotal = wallets.filter((w) => !w.archived)
    .reduce((s, w) => s + walletBalance(w, txs), 0);
  const inventory = inventoryTotal(txs, cats);
  const { receivable, payable } = debtTotals(debts, payments, txs);
  return { walletsTotal, inventory, receivable, payable,
    total: walletsTotal + inventory + receivable - payable };
}
function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}
/** Net worth as of each month-end (tx/debt/payment business dates). */
export function netWorthSeries(wallets: Wallet[], debts: Debt[], payments: DebtPayment[],
  txs: Transaction[], endMonth: string, count = 6,
  cats: Category[] = []): { month: string; total: number }[] {
  const deleted = new Set(txs.filter((t) => t.deletedAt !== null).map((t) => t.id));
  return Array.from({ length: count }, (_, i) => {
    const month = shiftMonth(endMonth, i - count + 1);
    const end = monthEnd(month);
    const past = txs.filter((t) => t.date <= end);
    const walletsTotal = wallets.filter((w) => !w.archived)
      .reduce((s, w) => s + walletBalance(w, past), 0);
    let receivable = 0, payable = 0;
    for (const d of debts) {
      if (d.archived || d.openedDate > end) continue;
      const paid = payments.filter((p) => p.debtId === d.id && p.date <= end &&
        !(p.transactionId !== null && deleted.has(p.transactionId)))
        .reduce((s, p) => s + p.amount, 0);
      const rem = Math.max(0, d.principal - paid);
      if (d.direction === 'owe_me') receivable += rem; else payable += rem;
    }
    return { month, total: walletsTotal + inventoryTotal(txs, cats, end) + receivable - payable };
  });
}
export function goalProgress(goal: Goal, contributions: GoalContribution[]):
  { saved: number; remaining: number; pct: number; done: boolean } {
  const saved = contributions.filter((c) => c.goalId === goal.id)
    .reduce((s, c) => s + c.amount, 0);
  const pct = goal.target > 0 ? Math.min(100, Math.round((saved / goal.target) * 100)) : 0;
  return { saved, remaining: Math.max(0, goal.target - saved), pct, done: saved >= goal.target };
}
export interface MonthInsight { net: number; income: number; expense: number;
  topExpenseCategoryId: number | null; topExpenseTotal: number;
  dailyAvgExpense: number; projectedExpense: number; projectedNet: number }
/** Daily average over elapsed days; projection scales expense to full month. */
export function monthInsight(txs: Transaction[], month: string, today: string,
  unit: UnitFilter = 'all', cats: Category[] = []): MonthInsight {
  const s = monthSummary(txs, month, unit, cats);
  const nonExp = new Set(cats.filter((c) => c.nonExpense).map((c) => c.id));
  const top = s.byCategory.find((r) => r.kind === 'expense' &&
    !(r.categoryId !== null && nonExp.has(r.categoryId)));
  const daysInMonth = Number(monthEnd(month).slice(8, 10));
  const elapsed = month < today.slice(0, 7) ? daysInMonth
    : month > today.slice(0, 7) ? 0 : Number(today.slice(8, 10));
  const dailyAvgExpense = elapsed > 0 ? Math.round(s.expense / elapsed) : 0;
  const projectedExpense = elapsed > 0 ? Math.round((s.expense / elapsed) * daysInMonth) : 0;
  return { net: s.net, income: s.income, expense: s.expense,
    topExpenseCategoryId: top?.categoryId ?? null, topExpenseTotal: top?.total ?? 0,
    dailyAvgExpense, projectedExpense,
    projectedNet: s.income - projectedExpense - s.debtRepay - s.transfer
      - s.nonCashIncome + s.nonCashExpense };
}
/** v0.5.4 debt cash movement: which wallet tx a debt action creates.
 * Borrow/top-up (i_owe): income-kind အကြွေးယူ (wallet +, payable +, net worth same).
 * Lend/top-up (owe_me): expense-kind အကြွေးပေး (wallet -, receivable +).
 * Repay: expense အကြွေးဆပ်. Collect: income အကြွေးရ. None count as
 * income/expense in summaries (flagged categories). */
export function debtCashTx(direction: DebtDirection, action: 'open' | 'pay'):
  { type: 'income' | 'expense'; categoryName: string; flag: NonExpenseKind } {
  if (action === 'open') return direction === 'i_owe'
    ? { type: 'income', categoryName: 'အကြွေးယူ', flag: 'debtBorrow' }
    : { type: 'expense', categoryName: 'အကြွေးပေး', flag: 'debtLend' };
  return direction === 'i_owe'
    ? { type: 'expense', categoryName: 'အကြွေးဆပ်', flag: 'debtRepay' }
    : { type: 'income', categoryName: 'အကြွေးရ', flag: 'debtCollect' };
}

/** v0.5.5 debt origin split (owner-approved sample).
 * Payable: loan (cash in) vs trade buy — shop goods (inventory asset)
 * vs for-use (real expense). Receivable mirror: cash lend vs credit
 * sale (real income, cash later). Repay/collect always move cash. */
export type PayableKind = 'loan' | 'tradeInventory' | 'tradeExpense';
export type ReceivableKind = 'lend' | 'creditSale';
export type DebtEntryKind = PayableKind | ReceivableKind;
export const DEBT_KIND_LABEL: Record<DebtKind, string> = {
  loan: 'ချေးငွေ', tradeInventory: 'ဈေး အကြွေးဝယ် · ဆိုင်ပစ္စည်း',
  tradeExpense: 'ဈေး အကြွေးဝယ် · သုံးဖို့', lend: 'ချေးငွေ ပေး',
  creditSale: 'အကြွေးရောင်း', mixed: 'အမျိုးအစား ရော',
  legacy: 'အရင် စာရင်း',
};
/** Card kind after a top-up: same stays, anything else (incl. legacy
 *  origin unknown) becomes mixed — never guessed backwards. */
export function nextDebtKind(existing: DebtKind | undefined,
  added: DebtEntryKind): DebtKind {
  const cur = existing ?? 'legacy';
  return cur === added ? cur : 'mixed';
}
export interface DebtEntryTx {
  type: 'income' | 'expense';
  /** Flagged system category, or null when owner picks a real category. */
  categoryName: string | null; flag: NonExpenseKind | null;
  nonCash: boolean; needsCategory: 'income' | 'expense' | null;
}
export function debtEntryTx(direction: DebtDirection, kind: DebtEntryKind): DebtEntryTx {
  if (direction === 'i_owe') {
    if (kind === 'loan') return { type: 'income', categoryName: 'အကြွေးယူ',
      flag: 'debtBorrow', nonCash: false, needsCategory: null };
    if (kind === 'tradeInventory') return { type: 'expense', categoryName: 'ကုန်ပစ္စည်း',
      flag: 'inventory', nonCash: true, needsCategory: null };
    return { type: 'expense', categoryName: null, flag: null,
      nonCash: true, needsCategory: 'expense' };
  }
  if (kind === 'creditSale') return { type: 'income', categoryName: null,
    flag: null, nonCash: true, needsCategory: 'income' };
  return { type: 'expense', categoryName: 'အကြွေးပေး', flag: 'debtLend',
    nonCash: false, needsCategory: null };
}
export interface DebtEntryPreview {
  cashDelta: number; payableDelta: number; receivableDelta: number;
  inventoryDelta: number; incomeDelta: number; expenseDelta: number;
  netWorthDelta: number;
}
/** What one debt entry does to every bucket — shown before saving. */
export function debtEntryPreview(direction: DebtDirection, kind: DebtEntryKind,
  amount: number): DebtEntryPreview {
  const z = { cashDelta: 0, payableDelta: 0, receivableDelta: 0,
    inventoryDelta: 0, incomeDelta: 0, expenseDelta: 0, netWorthDelta: 0 };
  if (direction === 'i_owe') {
    z.payableDelta = amount;
    if (kind === 'loan') z.cashDelta = amount;
    else if (kind === 'tradeInventory') z.inventoryDelta = amount;
    else { z.expenseDelta = amount; z.netWorthDelta = -amount; }
  } else {
    z.receivableDelta = amount;
    if (kind === 'creditSale') { z.incomeDelta = amount; z.netWorthDelta = amount; }
    else z.cashDelta = -amount;
  }
  return z;
}
/** Opening adjustment: owner counts actual cash; diff booked as လက်ကျန် ညှိ
 * (excluded from income/expense). Null when already correct. Never guessed. */
export function planCashAdjustment(bookBalance: number, actualCash: number):
  { type: 'income' | 'expense'; amount: number; diff: number } | null {
  if (!Number.isSafeInteger(actualCash) || actualCash < 0) return null;
  const diff = actualCash - bookBalance;
  if (diff === 0) return null;
  return { type: diff > 0 ? 'income' : 'expense', amount: Math.abs(diff), diff };
}
const csvCell = (v: string | number | null | undefined) =>
  `"${String(v ?? '').replace(/"/g, '""')}"`;
/** CSV with BOM so Excel shows Burmese correctly. Live rows, oldest first. */
export function buildCsv(txs: Transaction[], wallets: Wallet[], cats: Category[]): string {
  const wName = (id: number | null) => wallets.find((w) => w.id === id)?.name ?? '';
  const cName = (id: number | null) => cats.find((c) => c.id === id)?.name ?? '';
  const head = ['date', 'type', 'unit', 'wallet', 'to_wallet', 'category', 'amount', 'fee', 'payee', 'note', 'non_cash'];
  const rows = txs.filter(live).slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
    .map((t) => [t.date, t.type, t.unit, wName(t.walletId), wName(t.toWalletId),
      cName(t.categoryId), t.amount, t.fee, t.payee, t.note,
      t.nonCash ? 1 : 0].map(csvCell).join(','));
  return '\ufeff' + [head.map(csvCell).join(','), ...rows].join('\r\n') + '\r\n';
}

export interface DaySummary { date: string; income: number; expense: number;
  debtRepay: number; debtBorrow: number; debtLend: number; debtCollect: number;
  adjustNet: number; inventoryBuy: number; nonCashIncome: number;
  nonCashExpense: number; transfer: number; totalOut: number; net: number; count: number }
/** One day's totals, v0.5.0 split (expense = real + transfer fees). */
export function daySummary(txs: Transaction[], date: string, cats: Category[] = []): DaySummary {
  const flag = new Map(cats.map((c) => [c.id, c.nonExpense ?? null]));
  let income = 0, expense = 0, debtRepay = 0, transfer = 0, count = 0;
  let debtBorrow = 0, debtLend = 0, debtCollect = 0, adjustNet = 0;
  let inventoryBuy = 0, nonCashIncome = 0, nonCashExpense = 0;
  for (const t of txs) {
    if (!live(t) || t.date !== date) continue;
    count++;
    const f = t.categoryId !== null ? flag.get(t.categoryId) : null;
    if (t.type === 'transfer') expense += t.fee;
    else if (f === 'debtBorrow') debtBorrow += t.amount;
    else if (f === 'debtCollect') debtCollect += t.amount;
    else if (f === 'debtLend') debtLend += t.amount;
    else if (f === 'adjust') adjustNet += t.type === 'income' ? t.amount : -t.amount;
    else if (f === 'inventory') inventoryBuy += t.amount;
    else if (f === 'inventoryAdjust') { /* asset only */ }
    else if (t.type === 'income') { income += t.amount; if (t.nonCash) nonCashIncome += t.amount; }
    else if (f === 'debtRepay') debtRepay += t.amount;
    else if (f === 'transfer') transfer += t.amount;
    else { expense += t.amount; if (t.nonCash) nonCashExpense += t.amount; }
  }
  const totalOut = expense + debtRepay + transfer;
  return { date, income, expense, debtRepay, debtBorrow, debtLend, debtCollect,
    adjustNet, inventoryBuy, nonCashIncome, nonCashExpense, transfer, totalOut,
    net: income - totalOut + debtBorrow + debtCollect - debtLend + adjustNet
      - nonCashIncome + nonCashExpense, count };
}

/** Accept YYYY-MM-DD or YYYY/MM/DD (owner typed 2027/04/22); null if not a real date. */
export function normalizeDateInput(raw: string): string | null {
  const m = raw.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!m) return null;
  const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** HH:MM in Yangon (UTC+6:30) from epoch ms — manual offset, tz-database proof. */
export function timeYangon(epochMs: number): string {
  const d = new Date(epochMs + 6.5 * 3600_000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}
