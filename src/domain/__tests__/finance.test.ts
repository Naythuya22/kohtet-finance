import { walletBalance, monthSummary, validateTx, findDuplicate } from '../finance';
import type { Transaction, Wallet } from '../types';
const wallet = (id: number, opening = 0): Wallet => ({ id, ownerId: 'o', name: `w${id}`,
  type: 'cash', currency: 'MMK', openingBalance: opening, openingDate: '2026-12-01',
  archived: false, sort: 0, createdAt: 0 });
const tx = (p: Partial<Transaction>): Transaction => ({ id: 1, ownerId: 'o', type: 'expense',
  amount: 1000, walletId: 1, toWalletId: null, categoryId: 1, fee: 0, date: '2026-12-11',
  note: null, payee: null, photo: null, source: 'manual', sourceRef: null,
  createdAt: 1000, updatedAt: 1000, deletedAt: null, ...p });
describe('walletBalance', () => {
  it('derived with transfer+fee', () => {
    const txs = [tx({ type: 'income', amount: 500000 }),
      tx({ type: 'expense', amount: 30000 }),
      tx({ type: 'transfer', amount: 100000, walletId: 1, toWalletId: 2, fee: 500, categoryId: null })];
    expect(walletBalance(wallet(1, 10000), txs)).toBe(379500);
    expect(walletBalance(wallet(2), txs)).toBe(100000);
  });
  it('ignores soft-deleted', () => {
    expect(walletBalance(wallet(1), [tx({ deletedAt: 5 })])).toBe(0);
  });
});
describe('monthSummary', () => {
  it('excludes transfer, counts fee', () => {
    const txs = [tx({ type: 'income', amount: 500000 }), tx({ amount: 30000 }),
      tx({ type: 'transfer', amount: 100000, toWalletId: 2, fee: 500, categoryId: null }),
      tx({ amount: 9999, date: '2026-11-30' })];
    const s = monthSummary(txs, '2026-12');
    expect(s.income).toBe(500000); expect(s.expense).toBe(30500); expect(s.net).toBe(469500);
  });
});
describe('validate + duplicate', () => {
  it('validates', () => {
    expect(validateTx(tx({}))).toBeNull();
    expect(validateTx(tx({ amount: 1.5 }))).toBe('amount');
    expect(validateTx(tx({ type: 'transfer', toWalletId: 1 }))).toBe('toWallet');
  });
  it('duplicate window', () => {
    expect(findDuplicate([tx({})], tx({}), 60000)).not.toBeNull();
    expect(findDuplicate([tx({})], tx({}), 999999)).toBeNull();
  });
});
