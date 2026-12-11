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
export interface Category {
  id: number; ownerId: string; name: string; kind: CategoryKind;
  icon: string | null; color: string | null; budget: number; archived: boolean;
  sort: number; createdAt: number;
}
export interface Transaction {
  id: number; ownerId: string; type: TxType; amount: number;
  walletId: number; toWalletId: number | null; categoryId: number | null;
  fee: number; unit: Unit; date: string; note: string | null; payee: string | null;
  photo: string | null; source: string; sourceRef: string | null;
  createdAt: number; updatedAt: number; deletedAt: number | null;
}
export const DEFAULT_OWNER_ID = 'owner-1';

export type DebtDirection = 'owe_me' | 'i_owe';
export interface Debt {
  id: number; ownerId: string; person: string; direction: DebtDirection;
  principal: number; interestRateBp: number; openedDate: string;
  dueDate: string | null; unit: Unit; note: string | null;
  archived: boolean; createdAt: number;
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
