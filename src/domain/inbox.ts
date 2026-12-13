import type { Category, Transaction, Unit, Wallet } from './types';
import { DEFAULT_OWNER_ID } from './types';
import { validateTx } from './finance';

/**
 * Stage 4.3 inbox: ညီ writes one JSON file per drafted entry into
 * <bridge>/inbox/. Nothing enters the ledger until the owner confirms
 * in the app. Schema (kind "nyi-entry", version 1):
 * { id, kind, version, createdAt, type: income|expense, unit,
 *   wallet: name, category: name, amount: int kyat, note, date }
 */
export interface InboxEntry {
  id: string; type: 'income' | 'expense'; unit: Unit;
  walletName: string; categoryName: string; amount: number;
  note: string | null; date: string;
}
export type InboxParse =
  | { ok: true; entry: InboxEntry }
  | { ok: false; error: string };

const MAX_AMOUNT = 1_000_000_000_000;
const WALLET_ALIASES: Record<string, string> = {
  cash: 'ငွေသား', 'လက်ငွေ': 'ငွေသား', 'ငွေသား': 'ငွေသား', kpay: 'KPay', wave: 'Wave', bank: 'ဘဏ်',
};

export function parseInboxJson(text: string, today: string): InboxParse {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: 'JSON ဖတ်မရပါ' }; }
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'ဖိုင် ပုံစံ မှားနေပါတယ်' };
  const r = raw as Record<string, unknown>;
  if (r.kind !== 'nyi-entry') return { ok: false, error: 'ညီ စာရင်း မူကြမ်း မဟုတ်ပါ' };
  const id = typeof r.id === 'string' ? r.id.trim() : '';
  if (!/^[\w-]{1,64}$/.test(id)) return { ok: false, error: 'id မှားနေပါတယ်' };
  if (r.type !== 'income' && r.type !== 'expense')
    return { ok: false, error: 'အမျိုးအစား (ဝင်/ထွက်) မှားနေပါတယ်' };
  const amount = r.amount;
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) ||
      amount <= 0 || amount > MAX_AMOUNT)
    return { ok: false, error: 'ပမာဏ မှားနေပါတယ်' };
  const unit = r.unit === undefined ? 'personal' : r.unit;
  if (unit !== 'shop' && unit !== 'car' && unit !== 'personal')
    return { ok: false, error: 'လုပ်ငန်း မှားနေပါတယ်' };
  const date = typeof r.date === 'string' && r.date ? r.date : today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      Number.isNaN(Date.parse(`${date}T00:00:00Z`)) ||
      new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date)
    return { ok: false, error: 'ရက်စွဲ မှားနေပါတယ်' };
  const walletName = typeof r.wallet === 'string' && r.wallet.trim()
    ? (WALLET_ALIASES[r.wallet.trim().toLowerCase()] ?? r.wallet.trim()) : 'ငွေသား';
  const categoryName = typeof r.category === 'string' && r.category.trim()
    ? r.category.trim()
    : (r.type === 'income' ? 'အခြားဝင်ငွေ' : 'အခြားထွက်ငွေ');
  const note = typeof r.note === 'string' && r.note.trim()
    ? r.note.trim().slice(0, 500) : null;
  return { ok: true, entry: { id, type: r.type, unit, walletName, categoryName, amount, note, date } };
}

export type InboxResolve =
  | { ok: true; tx: Omit<Transaction, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>;
      wallet: Wallet; category: Category }
  | { ok: false; error: string };

/** Resolve names against live wallets/categories; kind must match type. */
export function resolveInboxEntry(entry: InboxEntry, wallets: Wallet[],
    cats: Category[]): InboxResolve {
  const wallet = wallets.find((w) => !w.archived &&
    w.name.toLowerCase() === entry.walletName.toLowerCase());
  if (!wallet) return { ok: false, error: `အိတ် "${entry.walletName}" မရှိပါ` };
  const category = cats.find((c) => !c.archived && c.kind === entry.type &&
    c.name.toLowerCase() === entry.categoryName.toLowerCase());
  if (!category)
    return { ok: false, error: `အမျိုးအစား "${entry.categoryName}" မရှိပါ (သို့) ဝင်/ထွက် မကိုက်ပါ` };
  const tx = { ownerId: DEFAULT_OWNER_ID, type: entry.type, amount: entry.amount,
    walletId: wallet.id, toWalletId: null, categoryId: category.id, fee: 0,
    unit: entry.unit, date: entry.date, note: entry.note, payee: null, photo: null,
    source: 'nyi', sourceRef: `nyi:${entry.id}` };
  const bad = validateTx(tx);
  if (bad) return { ok: false, error: `စာရင်း မမှန်ပါ (${bad})` };
  return { ok: true, tx, wallet, category };
}

export const inboxSourceRef = (id: string) => `nyi:${id}`;

/** Delete request (v0.4.4): ညီ asks to delete one of its OWN entries.
 * { id, kind: "nyi-delete", version: 1, txId, amount }
 * Finance processes on unlock ONLY when target source==='nyi'
 * (signature check) and amount matches — manual entries can never
 * be deleted through the bridge. Soft-delete, so undo stays possible. */
export interface DeleteRequest { id: string; txId: number; amount: number }
export type DeleteParse = { ok: true; req: DeleteRequest } | { ok: false; error: string };
export function parseDeleteJson(text: string): DeleteParse {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: 'JSON ဖတ်မရပါ' }; }
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'ဖိုင် ပုံစံ မှားနေပါတယ်' };
  const r = raw as Record<string, unknown>;
  if (r.kind !== 'nyi-delete') return { ok: false, error: 'ဖျက်ရန် တောင်းဆိုမှု မဟုတ်ပါ' };
  const id = typeof r.id === 'string' ? r.id.trim() : '';
  if (!/^[\w-]{1,64}$/.test(id)) return { ok: false, error: 'id မှားနေပါတယ်' };
  if (typeof r.txId !== 'number' || !Number.isSafeInteger(r.txId) || r.txId <= 0)
    return { ok: false, error: 'စာရင်း id မှားနေပါတယ်' };
  if (typeof r.amount !== 'number' || !Number.isSafeInteger(r.amount) ||
      r.amount <= 0 || r.amount > MAX_AMOUNT)
    return { ok: false, error: 'ပမာဏ မှားနေပါတယ်' };
  return { ok: true, req: { id, txId: r.txId, amount: r.amount } };
}
/** Signature check: only ညီ's own live entry, amount must match. */
export function resolveDeleteRequest(req: DeleteRequest, txs: Transaction[]):
    { ok: true; tx: Transaction } | { ok: false; error: string } {
  const tx = txs.find((t) => t.id === req.txId && t.deletedAt === null);
  if (!tx) return { ok: false, error: 'စာရင်း မတွေ့ပါ (ဖျက်ပြီးသား ဖြစ်နိုင်)' };
  if (tx.source !== 'nyi') return { ok: false, error: 'ညီ ထည့်တာ မဟုတ်လို့ ဖျက်မရပါ' };
  if (tx.amount !== req.amount) return { ok: false, error: 'ပမာဏ မကိုက်လို့ ဖျက်မရပါ' };
  return { ok: true, tx };
}
