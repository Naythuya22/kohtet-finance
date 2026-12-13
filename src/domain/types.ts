export type TxType = 'income' | 'expense' | 'transfer';
export type CategoryKind = 'income' | 'expense';
export type Unit = 'shop' | 'car' | 'personal';
export type UnitFilter = Unit | 'all';
export type WalletType = 'cash' | 'kpay' | 'wave' | 'bank' | 'other';

export interface Wallet {
  id: number; ownerId: string; name: string; type: WalletType;
  currency: string; openingBalance: number; openingDate: string;
  archived: boolean; sort: number; createdAt: number;
}
/** v0.5.0: expense-kind categories that are not real spending. */
export type NonExpenseKind = 'debtRepay' | 'transfer' | 'debtBorrow' | 'debtLend' | 'debtCollect' | 'adjust' | 'inventory' | 'inventoryAdjust';
export interface Category {
  id: number; ownerId: string; name: string; kind: CategoryKind;
  icon: string | null; color: string | null; budget: number; archived: boolean;
  sort: number; createdAt: number;
  nonExpense: NonExpenseKind | null;
}
/** Name-based default used by the v5 migration + old-backup restore. */
export function defaultNonExpense(name: string): NonExpenseKind | null {
  const n = name.trim();
  if (n === 'အကြွေးဆပ်') return 'debtRepay';
  if (n === 'အကြွေးယူ') return 'debtBorrow';
  if (n === 'အကြွေးပေး') return 'debtLend';
  if (n === 'အကြွေးရ') return 'debtCollect';
  if (n === 'လက်ကျန် ညှိ') return 'adjust';
  if (n === 'ကုန်ပစ္စည်း') return 'inventory';
  if (n === 'ကုန်ပစ္စည်း ညှိ') return 'inventoryAdjust';
  if (n === 'ငွေလွဲ' || n === 'အဆင်းပေး' || n === 'လွှဲငွေ') return 'transfer';
  return null;
}
/** Frozen month-end record (schema v5 month_snapshots). */
export interface MonthSnapshot {
  month: string; income: number; expense: number; debtRepay: number;
  transfer: number; fees: number; net: number; netWorth: number;
  frozenAt: number; estimated: boolean;
}
export interface Transaction {
  id: number; ownerId: string; type: TxType; amount: number;
  walletId: number; toWalletId: number | null; categoryId: number | null;
  fee: number; unit: Unit; date: string; note: string | null; payee: string | null;
  photo: string | null; source: string; sourceRef: string | null;
  createdAt: number; updatedAt: number; deletedAt: number | null;
  /** v0.5.5: booked without cash moving (credit buy/sale, inventory). */
  nonCash?: boolean;
}
export const DEFAULT_OWNER_ID = 'owner-1';

export type DebtDirection = 'owe_me' | 'i_owe';
/** v0.5.5 debt origin. legacy = pre-v0.5.5 card, origin unknown —
 *  migration never guesses it and never moves cash/inventory for it. */
export type DebtKind = 'loan' | 'tradeInventory' | 'tradeExpense'
  | 'lend' | 'creditSale' | 'mixed' | 'legacy';
export interface Debt {
  id: number; ownerId: string; person: string; direction: DebtDirection;
  principal: number; interestRateBp: number; openedDate: string;
  dueDate: string | null; unit: Unit; note: string | null;
  archived: boolean; createdAt: number; kind?: DebtKind;
}
export interface DebtPayment {
  id: number; ownerId: string; debtId: number; transactionId: number | null;
  amount: number; date: string;
}
export interface Recurring {
  id: number; ownerId: string; type: 'income' | 'expense'; amount: number;
  categoryId: number; walletId: number; unit: Unit; dayOfMonth: number;
  note: string | null; active: boolean; createdAt: number;
}
export interface Goal {
  id: number; ownerId: string; name: string; target: number;
  deadline: string | null; note: string | null; archived: boolean; createdAt: number;
}
export interface GoalContribution {
  id: number; ownerId: string; goalId: number; amount: number;
  date: string; note: string | null; createdAt: number;
}
