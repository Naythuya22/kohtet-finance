import type { Transaction } from './types';
import { DEFAULT_OWNER_ID } from './types';

/**
 * POS–Finance Stage 2 (v0.6.0): POS is the single source of truth for
 * shop money. POS exports one JSON file per shop per day
 * (kind "pos-daily-summary", version 1) into the bridge inbox folder;
 * Finance auto-imports it on unlock. Personal/car money is never
 * touched: every planned entry is unit 'shop', source 'pos'.
 *
 * Cash basis, so nothing double-counts:
 * - received money only: cash / KBZPay / WavePay sales + credit
 *   repaid that day (creditPaid) + loans taken that day (loanTaken,
 *   POS v1.1.17+). Credit TAKEN is a receivable, not income yet —
 *   it enters when repaid (Stage 3 shows balances).
 * - money out that day, split three ways (v0.8.0): cash expenses,
 *   payables repaid (payablePaid — loan repayments already inside,
 *   never add loanPaid again), and cash purchases
 *   (cashPurchaseTotal). expenseTotal is NOT used directly: since
 *   POS v1.1.34 it also holds credit expenses, which are payables,
 *   not cash out. Cash expense = moneyOut - payablePaid -
 *   cashPurchaseTotal. Old payloads without the v1.1.17 fields fall
 *   back to expenseTotal as the cash expense, as before.
 *
 * Idempotency: sourceRef = pos:<shopKey>:<date>:<part>. Re-importing
 * the same day updates the amount in place (or soft-deletes when the
 * corrected amount is 0) instead of adding a second entry. The
 * unique index on source_ref is the backstop.
 */
export interface PosDailySummary {
  shopKey: string; shopName: string; date: string;
  cash: number; kbzpay: number; wavepay: number;
  creditTaken: number; creditPaid: number; expense: number;
  grossTotal: number; salesCount: number;
  /** POS v1.1.17+ fields; 0 when an old payload omits them. */
  payablePaid: number; cashPurchaseTotal: number; loanTaken: number;
  /** Total cash out that day; null on old payloads (pre-v1.1.17). */
  moneyOut: number | null;
}
export type PosDailyParse =
  | { ok: true; summary: PosDailySummary }
  | { ok: false; error: string };

const MAX_AMOUNT = 1_000_000_000_000;
function amount(v: unknown): number | null {
  return typeof v === 'number' && Number.isSafeInteger(v) &&
    v >= 0 && v <= MAX_AMOUNT ? v : null;
}

export function parsePosDailyJson(text: string): PosDailyParse {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: 'JSON ဖတ်မရပါ' }; }
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'ဖိုင် ပုံစံ မှားနေပါတယ်' };
  const r = raw as Record<string, unknown>;
  if (r.kind !== 'pos-daily-summary')
    return { ok: false, error: 'POS နေ့စဉ် အကျဉ်းချုပ် မဟုတ်ပါ' };
  if (r.version !== 1) return { ok: false, error: 'POS ဖိုင် version မကိုက်ပါ' };
  const shopKey = typeof r.shopKey === 'string' ? r.shopKey.trim() : '';
  if (!/^[\w-]{1,64}$/.test(shopKey)) return { ok: false, error: 'ဆိုင် id မှားနေပါတယ်' };
  const shopName = typeof r.shopName === 'string' && r.shopName.trim()
    ? r.shopName.trim().slice(0, 100) : shopKey;
  const date = typeof r.date === 'string' ? r.date : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date)
    return { ok: false, error: 'ရက်စွဲ မှားနေပါတယ်' };
  const pay = (r.byPaymentMethod ?? {}) as Record<string, unknown>;
  const cash = amount(pay.cash); const kbzpay = amount(pay.kbzpay);
  const wavepay = amount(pay.wavepay);
  const creditTaken = amount(r.creditTaken); const creditPaid = amount(r.creditPaid);
  const expense = amount(r.expenseTotal); const grossTotal = amount(r.grossTotal);
  const salesCount = amount(r.salesCount);
  // v1.1.17+ fields: absent on old payloads (default 0 / null), but
  // when present they must be valid amounts like the rest.
  const opt = (v: unknown) => v === undefined ? 0 : amount(v);
  const payablePaid = opt(r.payablePaid);
  const cashPurchaseTotal = opt(r.cashPurchaseTotal);
  const loanTaken = opt(r.loanTaken);
  const moneyOut = r.moneyOut === undefined ? null : amount(r.moneyOut);
  if ([cash, kbzpay, wavepay, creditTaken, creditPaid, expense,
       grossTotal, salesCount, payablePaid, cashPurchaseTotal,
       loanTaken].some((v) => v === null) ||
      (r.moneyOut !== undefined && moneyOut === null))
    return { ok: false, error: 'ပမာဏ မှားနေပါတယ်' };
  return { ok: true, summary: { shopKey, shopName, date,
    cash: cash!, kbzpay: kbzpay!, wavepay: wavepay!,
    creditTaken: creditTaken!, creditPaid: creditPaid!,
    expense: expense!, grossTotal: grossTotal!, salesCount: salesCount!,
    payablePaid: payablePaid!, cashPurchaseTotal: cashPurchaseTotal!,
    loanTaken: loanTaken!, moneyOut } };
}

export interface PosPlannedEntry {
  sourceRef: string; type: 'income' | 'expense'; amount: number;
  walletName: string; categoryName: string; note: string;
}

/** The Finance entries one POS day becomes. Zero parts stay in the
 *  plan so a corrected re-export can soft-delete the old entry. */
export function planPosDailyEntries(s: PosDailySummary): PosPlannedEntry[] {
  const base = `pos:${s.shopKey}:${s.date}`;
  const note = `POS ${s.shopName} ${s.date}`;
  // Cash part of expenses only. expenseTotal also holds credit
  // expenses (payables, not cash out yet), so derive from moneyOut.
  // Old payloads have no moneyOut: expenseTotal was all cash then.
  const cashExpense = s.moneyOut === null ? s.expense
    : Math.max(0, s.moneyOut - s.payablePaid - s.cashPurchaseTotal);
  return [
    { sourceRef: `${base}:income:cash`, type: 'income', amount: s.cash,
      walletName: 'ငွေသား', categoryName: 'ဆိုင်ဝင်ငွေ', note: `${note} · ငွေသား အရောင်း` },
    { sourceRef: `${base}:income:kbzpay`, type: 'income', amount: s.kbzpay,
      walletName: 'KPay', categoryName: 'ဆိုင်ဝင်ငွေ', note: `${note} · KBZPay အရောင်း` },
    { sourceRef: `${base}:income:wavepay`, type: 'income', amount: s.wavepay,
      walletName: 'Wave', categoryName: 'ဆိုင်ဝင်ငွေ', note: `${note} · WavePay အရောင်း` },
    { sourceRef: `${base}:income:credit-paid`, type: 'income', amount: s.creditPaid,
      walletName: 'ငွေသား', categoryName: 'ဆိုင်ဝင်ငွေ', note: `${note} · အကြွေး ပေးချေ ရငွေ` },
    { sourceRef: `${base}:income:loan-taken`, type: 'income', amount: s.loanTaken,
      walletName: 'ငွေသား', categoryName: 'ဆိုင်ဝင်ငွေ', note: `${note} · ချေးငွေ ယူ` },
    { sourceRef: `${base}:expense`, type: 'expense', amount: cashExpense,
      walletName: 'ငွေသား', categoryName: 'ဆိုင်ထွက်ငွေ', note: `${note} · ဆိုင် အသုံးစရိတ်` },
    { sourceRef: `${base}:expense:payable-paid`, type: 'expense',
      amount: s.payablePaid, walletName: 'ငွေသား',
      categoryName: 'ဆိုင်ထွက်ငွေ', note: `${note} · ပေးစရာ ဆပ်` },
    { sourceRef: `${base}:expense:cash-purchase`, type: 'expense',
      amount: s.cashPurchaseTotal, walletName: 'ငွေသား',
      categoryName: 'ဆိုင်ထွက်ငွေ', note: `${note} · အဝယ် ငွေသား` },
  ];
}

export type PosUpsertAction =
  | { action: 'add'; entry: PosPlannedEntry }
  | { action: 'update'; entry: PosPlannedEntry; txId: number }
  | { action: 'delete'; entry: PosPlannedEntry; txId: number }
  | { action: 'skip'; entry: PosPlannedEntry };

/** Decide add/update/delete/skip per part against live POS rows only.
 *  A manual or personal row can never be matched: source must be
 *  'pos' and the sourceRef must be this exact shop/day/part. */
export function planPosUpserts(s: PosDailySummary,
    txs: Transaction[]): PosUpsertAction[] {
  const live = new Map(txs
    .filter((t) => t.deletedAt === null && t.source === 'pos' && t.sourceRef)
    .map((t) => [t.sourceRef as string, t]));
  return planPosDailyEntries(s).map((entry) => {
    const existing = live.get(entry.sourceRef);
    if (!existing)
      return entry.amount > 0 ? { action: 'add', entry } : { action: 'skip', entry };
    if (entry.amount === 0)
      return { action: 'delete', entry, txId: existing.id };
    if (existing.amount !== entry.amount)
      return { action: 'update', entry, txId: existing.id };
    return { action: 'skip', entry };
  });
}

export function posEntryTx(entry: PosPlannedEntry, date: string,
    walletId: number, categoryId: number):
    Omit<Transaction, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'> {
  return { ownerId: DEFAULT_OWNER_ID, type: entry.type, amount: entry.amount,
    walletId, toWalletId: null, categoryId, fee: 0, unit: 'shop', date,
    note: entry.note, payee: null, photo: null,
    source: 'pos', sourceRef: entry.sourceRef };
}
