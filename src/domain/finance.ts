import type { Category, Debt, DebtDirection, DebtPayment, Recurring, Transaction, TxType, Unit, UnitFilter, Wallet } from './types';

const live = (t: Transaction) => t.deletedAt === null;

/** Derived balance — never stored. Transfer fee leaves source wallet. */
export function walletBalance(wallet: Wallet, txs: Transaction[]): number {
  let bal = wallet.openingBalance;
  for (const t of txs) {
    if (!live(t)) continue;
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
  month: string; income: number; expense: number; fees: number; net: number;
  byCategory: { categoryId: number | null; kind: 'income' | 'expense'; total: number }[];
}
/** Transfers excluded (fee counts as expense). Groups by business date. */
export function monthSummary(txs: Transaction[], month: string, unit: UnitFilter = 'all'): MonthSummary {
  let income = 0, expense = 0, fees = 0;
  const map = new Map<string, { categoryId: number | null; kind: 'income' | 'expense'; total: number }>();
  for (const t of txs) {
    if (!live(t) || !t.date.startsWith(month)) continue;
    if (unit !== 'all' && (t.unit ?? 'personal') !== unit) continue;
    if (t.type === 'transfer') { fees += t.fee; continue; }
    if (t.type === 'income') income += t.amount; else expense += t.amount;
    const key = `${t.type}:${t.categoryId ?? 'none'}`;
    const row = map.get(key) ?? { categoryId: t.categoryId, kind: t.type, total: 0 };
    row.total += t.amount; map.set(key, row);
  }
  return { month, income, expense: expense + fees, fees, net: income - expense - fees,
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
  // Asia/Yangon = UTC+6:30, no DST.
  const t = new Date(now.getTime() + (6.5 * 60 + now.getTimezoneOffset()) * 60000);
  return t.toISOString().slice(0, 10);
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
export interface UnitProfit { unit: Unit; income: number; expense: number; net: number }
export function unitProfits(txs: Transaction[], month: string): UnitProfit[] {
  return (['shop', 'car', 'personal'] as Unit[]).map((unit) => {
    const s = monthSummary(txs, month, unit);
    return { unit, income: s.income, expense: s.expense, net: s.net };
  });
}
export interface CategoryCompare {
  categoryId: number | null; total: number; prev: number; pct: number | null;
  budget: number; overBudget: boolean;
}
export function compareCategories(txs: Transaction[], cats: Category[], month: string,
  kind: 'income' | 'expense', unit: UnitFilter = 'all'): CategoryCompare[] {
  const cur = monthSummary(txs, month, unit).byCategory.filter((r) => r.kind === kind);
  const prev = new Map(monthSummary(txs, prevMonth(month), unit).byCategory
    .filter((r) => r.kind === kind).map((r) => [r.categoryId, r.total]));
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
  const cur = monthSummary(txs, month, unit);
  const prev = monthSummary(txs, prevMonth(month), unit);
  if (prev.income > 0 && cur.income > prev.income * 1.05) return [];
  return compareCategories(txs, cats, month, 'expense', unit)
    .filter((r): r is CategoryCompare & { pct: number } => r.pct !== null && r.pct > 20 && r.prev > 0)
    .map((r) => ({ categoryId: r.categoryId, total: r.total, prev: r.prev, pct: r.pct }))
    .sort((a, b) => b.pct - a.pct);
}
export function dailyTotals(txs: Transaction[], month: string, unit: UnitFilter = 'all'):
  Map<string, { income: number; expense: number; net: number }> {
  const map = new Map<string, { income: number; expense: number; net: number }>();
  for (const t of txs) {
    if (!live(t) || !t.date.startsWith(month)) continue;
    if (unit !== 'all' && (t.unit ?? 'personal') !== unit) continue;
    const row = map.get(t.date) ?? { income: 0, expense: 0, net: 0 };
    if (t.type === 'income') row.income += t.amount;
    else if (t.type === 'expense') row.expense += t.amount;
    else row.expense += t.fee;
    row.net = row.income - row.expense;
    map.set(t.date, row);
  }
  return map;
}
export function monthlySeries(txs: Transaction[], endMonth: string, count = 6,
  unit: UnitFilter = 'all'): { month: string; income: number; expense: number; net: number }[] {
  return Array.from({ length: count }, (_, i) => {
    const month = shiftMonth(endMonth, i - count + 1);
    const s = monthSummary(txs, month, unit);
    return { month, income: s.income, expense: s.expense, net: s.net };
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
  const spent = new Map(monthSummary(txs, month).byCategory
    .filter((r) => r.kind === 'expense').map((r) => [r.categoryId, r.total]));
  return cats.filter((c) => !c.archived && c.kind === 'expense' && c.budget > 0)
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
