import { debtCashTx, monthSummary, netWorth, planCashAdjustment, walletBalance } from '../finance';
import type { Category, Debt, Transaction, Wallet } from '../types';
const cat = (id: number, name: string, kind: 'income'|'expense',
  nonExpense: Category['nonExpense']): Category => ({ id, ownerId: 'o', name, kind,
  icon: null, color: null, budget: 0, archived: false, sort: 0, createdAt: 0, nonExpense });
const cats = [cat(1,'ဆိုင်ဝင်ငွေ','income',null), cat(2,'အိမ်သုံး','expense',null),
  cat(3,'အကြွေးယူ','income','debtBorrow'), cat(4,'အကြွေးပေး','expense','debtLend'),
  cat(5,'အကြွေးဆပ်','expense','debtRepay'), cat(6,'အကြွေးရ','income','debtCollect'),
  cat(7,'လက်ကျန် ညှိ','income','adjust')];
const tx = (p: Partial<Transaction>): Transaction => ({ id: 1, ownerId: 'o', type: 'expense',
  amount: 0, walletId: 1, toWalletId: null, categoryId: 2, fee: 0, unit: 'personal',
  date: '2026-12-13', note: null, payee: null, photo: null, source: 'debt',
  sourceRef: null, createdAt: 0, updatedAt: 0, deletedAt: null, ...p });
const wallet: Wallet = { id: 1, ownerId: 'o', name: 'ငွေသား', type: 'cash', currency: 'MMK',
  openingBalance: 155000, openingDate: '2026-12-01', archived: false, sort: 0, createdAt: 0 };
const debt = (direction: Debt['direction'], principal: number): Debt => ({ id: 1,
  ownerId: 'o', person: 'x', direction, principal, interestRateBp: 0,
  openedDate: '2026-12-13', dueDate: null, unit: 'personal', note: null,
  archived: false, createdAt: 0 });
describe('v0.5.4 debt cash accounting', () => {
  it('borrow: wallet +, payable +, net worth unchanged, not income', () => {
    const txs = [tx({ type: 'income', amount: 1000000, categoryId: 3 })];
    expect(walletBalance(wallet, txs)).toBe(1155000);
    expect(netWorth([wallet], [debt('i_owe', 1000000)], [], txs).total).toBe(155000);
    const s = monthSummary(txs, '2026-12', 'all', cats);
    expect(s.income).toBe(0); expect(s.debtBorrow).toBe(1000000); expect(s.net).toBe(1000000);
  });
  it('repay: wallet -, payable -, not expense', () => {
    const txs = [tx({ type: 'income', amount: 1000000, categoryId: 3 }),
      tx({ id: 2, type: 'expense', amount: 500000, categoryId: 5 })];
    expect(walletBalance(wallet, txs)).toBe(655000);
    const pay = [{ id: 1, ownerId: 'o', debtId: 1, transactionId: 2, amount: 500000, date: '2026-12-13' }];
    expect(netWorth([wallet], [debt('i_owe', 1000000)], pay, txs).total).toBe(155000);
    const s = monthSummary(txs, '2026-12', 'all', cats);
    expect(s.expense).toBe(0); expect(s.debtRepay).toBe(500000); expect(s.net).toBe(500000);
  });
  it('lend then collect: wallet -/+, receivable +/-, not expense/income', () => {
    const lend = [tx({ type: 'expense', amount: 300000, categoryId: 4 })];
    expect(walletBalance(wallet, lend)).toBe(-145000);
    expect(netWorth([wallet], [debt('owe_me', 300000)], [], lend).total).toBe(155000);
    const both = [...lend, tx({ id: 2, type: 'income', amount: 300000, categoryId: 6 })];
    expect(walletBalance(wallet, both)).toBe(155000);
    const s = monthSummary(both, '2026-12', 'all', cats);
    expect(s.income).toBe(0); expect(s.expense).toBe(0);
    expect(s.debtLend).toBe(300000); expect(s.debtCollect).toBe(300000); expect(s.net).toBe(0);
  });
  it('spending borrowed cash is the expense; net worth falls only then', () => {
    const txs = [tx({ type: 'income', amount: 1000000, categoryId: 3 }),
      tx({ id: 2, type: 'expense', amount: 400000, categoryId: 2 })];
    expect(netWorth([wallet], [debt('i_owe', 1000000)], [], txs).total).toBe(-245000);
    expect(monthSummary(txs, '2026-12', 'all', cats).expense).toBe(400000);
  });
  it('cash tx mapping + adjustment plan (never guessed)', () => {
    expect(debtCashTx('i_owe', 'open').categoryName).toBe('အကြွေးယူ');
    expect(debtCashTx('owe_me', 'open').categoryName).toBe('အကြွေးပေး');
    expect(debtCashTx('i_owe', 'pay').categoryName).toBe('အကြွေးဆပ်');
    expect(debtCashTx('owe_me', 'pay').flag).toBe('debtCollect');
    expect(planCashAdjustment(-61500, 155000)).toEqual(
      { type: 'income', amount: 216500, diff: 216500 });
    expect(planCashAdjustment(200000, 155000)).toEqual(
      { type: 'expense', amount: 45000, diff: -45000 });
    expect(planCashAdjustment(155000, 155000)).toBeNull();
    expect(planCashAdjustment(0, -1)).toBeNull();
  });
});
