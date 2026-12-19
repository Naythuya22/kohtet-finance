import { debtEntryPreview, debtEntryTx, inventoryTotal, monthSummary,
  netWorth, nextDebtKind, walletBalance } from '../finance';
import { buildSnapshot } from '../snapshot';
import type { Category, Debt, Transaction, Wallet } from '../types';
const cat = (id: number, name: string, kind: 'income'|'expense',
  nonExpense: Category['nonExpense']): Category => ({ id, ownerId: 'o', name, kind,
  icon: null, color: null, budget: 0, archived: false, sort: 0, createdAt: 0, nonExpense });
const cats = [cat(1,'ဆိုင်ဝင်ငွေ','income',null), cat(2,'မနက်ဈေးဖိုး','expense',null),
  cat(3,'အကြွေးယူ','income','debtBorrow'), cat(4,'အကြွေးပေး','expense','debtLend'),
  cat(5,'အကြွေးဆပ်','expense','debtRepay'), cat(6,'အကြွေးရ','income','debtCollect'),
  cat(7,'ကုန်ပစ္စည်း','expense','inventory'),
  cat(8,'ကုန်ပစ္စည်း ညှိ','expense','inventoryAdjust')];
const tx = (p: Partial<Transaction>): Transaction => ({ id: 1, ownerId: 'o', type: 'expense',
  amount: 0, walletId: 1, toWalletId: null, categoryId: 2, fee: 0, unit: 'shop',
  date: '2026-12-13', note: null, payee: null, photo: null, source: 'debt',
  sourceRef: null, createdAt: 0, updatedAt: 0, deletedAt: null, ...p });
const wallet: Wallet = { id: 1, ownerId: 'o', name: 'ငွေသား', type: 'cash', currency: 'MMK',
  openingBalance: 155000, openingDate: '2026-12-01', archived: false, sort: 0, createdAt: 0 };
const debt = (direction: Debt['direction'], principal: number,
  kind: Debt['kind']): Debt => ({ id: 1, ownerId: 'o', person: 'x', direction,
  principal, interestRateBp: 0, openedDate: '2026-12-13', dueDate: null,
  unit: 'shop', note: null, archived: false, createdAt: 0, kind });

describe('v0.5.5 debt type split', () => {
  it('preview matches the approved sample (100,000 each)', () => {
    expect(debtEntryPreview('i_owe', 'loan', 100000)).toMatchObject(
      { cashDelta: 100000, payableDelta: 100000, netWorthDelta: 0 });
    expect(debtEntryPreview('i_owe', 'tradeInventory', 100000)).toMatchObject(
      { cashDelta: 0, payableDelta: 100000, inventoryDelta: 100000, netWorthDelta: 0 });
    expect(debtEntryPreview('i_owe', 'tradeExpense', 100000)).toMatchObject(
      { cashDelta: 0, payableDelta: 100000, expenseDelta: 100000, netWorthDelta: -100000 });
    expect(debtEntryPreview('owe_me', 'lend', 100000)).toMatchObject(
      { cashDelta: -100000, receivableDelta: 100000, netWorthDelta: 0 });
    expect(debtEntryPreview('owe_me', 'creditSale', 100000)).toMatchObject(
      { cashDelta: 0, receivableDelta: 100000, incomeDelta: 100000, netWorthDelta: 100000 });
    expect(debtEntryTx('i_owe', 'tradeExpense')).toMatchObject(
      { nonCash: true, needsCategory: 'expense' });
    expect(debtEntryTx('owe_me', 'creditSale')).toMatchObject(
      { nonCash: true, needsCategory: 'income' });
  });
  it('trade inventory: cash unchanged, inventory+payable up, net worth same, not expense', () => {
    const txs = [tx({ amount: 100000, categoryId: 7, nonCash: true })];
    expect(walletBalance(wallet, txs)).toBe(155000);
    expect(inventoryTotal(txs, cats)).toBe(100000);
    const nw = netWorth([wallet], [debt('i_owe', 100000, 'tradeInventory')], [], txs, cats);
    expect(nw).toMatchObject({ walletsTotal: 155000, inventory: 100000,
      payable: 100000, total: 155000 });
    const s = monthSummary(txs, '2026-12', 'all', cats);
    expect(s.expense).toBe(0); expect(s.inventoryBuy).toBe(100000);
    expect(s.net).toBe(0); expect(s.profitNet).toBe(0);
  });
  it('trade expense: cash unchanged, expense up, net worth down, cash net 0', () => {
    const txs = [tx({ amount: 100000, categoryId: 2, nonCash: true })];
    expect(walletBalance(wallet, txs)).toBe(155000);
    expect(netWorth([wallet], [debt('i_owe', 100000, 'tradeExpense')], [], txs, cats).total)
      .toBe(55000);
    const s = monthSummary(txs, '2026-12', 'all', cats);
    expect(s.expense).toBe(100000); expect(s.nonCashExpense).toBe(100000);
    expect(s.net).toBe(0); expect(s.profitNet).toBe(-100000);
    // Repay later: cash down, payable down, expense not counted twice.
    const repaid = [...txs, tx({ id: 2, amount: 100000, categoryId: 5 })];
    expect(walletBalance(wallet, repaid)).toBe(55000);
    const pay = [{ id: 1, ownerId: 'o', debtId: 1, transactionId: 2,
      amount: 100000, date: '2026-12-13' }];
    expect(netWorth([wallet], [debt('i_owe', 100000, 'tradeExpense')], pay, repaid, cats).total)
      .toBe(55000);
    const s2 = monthSummary(repaid, '2026-12', 'all', cats);
    expect(s2.expense).toBe(100000); expect(s2.debtRepay).toBe(100000);
    expect(s2.net).toBe(-100000);
  });
  it('credit sale mirror: income up, cash unchanged, collect brings cash', () => {
    const txs = [tx({ type: 'income', amount: 100000, categoryId: 1, nonCash: true })];
    expect(walletBalance(wallet, txs)).toBe(155000);
    expect(netWorth([wallet], [debt('owe_me', 100000, 'creditSale')], [], txs, cats).total)
      .toBe(255000);
    const s = monthSummary(txs, '2026-12', 'all', cats);
    expect(s.income).toBe(100000); expect(s.nonCashIncome).toBe(100000);
    expect(s.net).toBe(0); expect(s.profitNet).toBe(100000);
  });
  it('inventory adjustment lowers asset without touching cash/expense', () => {
    const txs = [tx({ amount: 100000, categoryId: 7, nonCash: true }),
      tx({ id: 2, amount: 60000, categoryId: 8, nonCash: true })];
    expect(inventoryTotal(txs, cats)).toBe(40000);
    expect(walletBalance(wallet, txs)).toBe(155000);
    const s = monthSummary(txs, '2026-12', 'all', cats);
    expect(s.expense).toBe(0); expect(s.inventoryAdjustNet).toBe(-60000);
    expect(s.net).toBe(0);
  });
  it('kind transitions: legacy never guessed, mixed on change', () => {
    expect(nextDebtKind(undefined, 'loan')).toBe('mixed');
    expect(nextDebtKind('legacy', 'tradeInventory')).toBe('mixed');
    expect(nextDebtKind('loan', 'loan')).toBe('loan');
    expect(nextDebtKind('tradeInventory', 'tradeExpense')).toBe('mixed');
  });
  it('snapshot carries inventory + debt kind', () => {
    const snap = buildSnapshot({ wallets: [wallet], categories: cats,
      transactions: [tx({ amount: 100000, categoryId: 7, nonCash: true })],
      debts: [debt('i_owe', 100000, 'tradeInventory')], debtPayments: [],
      goals: [], goalContributions: [] },
      { exportedAt: '2026-12-13T00:00:00Z', today: '2026-12-13' });
    expect(snap.totals).toMatchObject({ inventory: 100000, payable: 100000,
      netWorth: 155000 });
    expect(snap.debts[0].kind).toBe('tradeInventory');
    expect(snap.months[0].inventoryBuy).toBe(100000);
  });
});
