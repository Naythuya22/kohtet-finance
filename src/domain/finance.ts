import type { Transaction, Wallet } from './types';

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
export function monthSummary(txs: Transaction[], month: string): MonthSummary {
  let income = 0, expense = 0, fees = 0;
  const map = new Map<string, { categoryId: number | null; kind: 'income' | 'expense'; total: number }>();
  for (const t of txs) {
    if (!live(t) || !t.date.startsWith(month)) continue;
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
