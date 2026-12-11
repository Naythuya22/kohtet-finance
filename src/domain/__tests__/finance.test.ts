import { walletBalance, monthSummary, validateTx, findDuplicate, unitProfits, compareCategories, weaknesses, prevMonth, monthlySeries, dailyTotals } from '../finance';
import type { Category, Transaction, Wallet } from '../types';
const wallet = (id: number, opening = 0): Wallet => ({ id, ownerId: 'o', name: `w${id}`,
  type: 'cash', currency: 'MMK', openingBalance: opening, openingDate: '2026-12-01',
  archived: false, sort: 0, createdAt: 0 });
const tx = (p: Partial<Transaction>): Transaction => ({ id: 1, ownerId: 'o', type: 'expense',
  amount: 1000, walletId: 1, toWalletId: null, categoryId: 1, fee: 0, unit: 'personal', date: '2026-12-11',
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

const cat = (id: number, budget = 0): Category => ({ id, ownerId: 'o', name: `c${id}`,
  kind: 'expense', icon: null, color: null, budget, archived: false, sort: 0, createdAt: 0 });
describe('unit dimension', () => {
  const txs = [
    tx({ type: 'income', amount: 800000, unit: 'shop', categoryId: 1 }),
    tx({ amount: 270000, unit: 'shop', categoryId: 2 }),
    tx({ type: 'income', amount: 950000, unit: 'car', categoryId: 1 }),
    tx({ amount: 780000, unit: 'car', categoryId: 3 }),
    tx({ amount: 100000, unit: 'personal', categoryId: 2 }),
  ];
  it('per-unit profit, personal only in all', () => {
    const p = unitProfits(txs, '2026-12');
    expect(p.find((x) => x.unit === 'shop')?.net).toBe(530000);
    expect(p.find((x) => x.unit === 'car')?.net).toBe(170000);
    expect(p.find((x) => x.unit === 'personal')?.net).toBe(-100000);
    expect(monthSummary(txs, '2026-12', 'all').net).toBe(600000);
    expect(monthSummary(txs, '2026-12', 'shop').income).toBe(800000);
  });
  it('validates unit', () => {
    expect(validateTx(tx({ unit: 'shop' }))).toBeNull();
    // @ts-expect-error bad unit
    expect(validateTx(tx({ unit: 'farm' }))).toBe('unit');
  });
});
describe('compare + budget + weakness', () => {
  const txs = [
    tx({ type: 'income', amount: 100000, unit: 'car', date: '2026-11-05' }),
    tx({ type: 'income', amount: 102000, unit: 'car', date: '2026-12-05' }),
    tx({ amount: 311000, unit: 'car', categoryId: 3, date: '2026-11-06' }),
    tx({ amount: 420000, unit: 'car', categoryId: 3, date: '2026-12-06' }),
    tx({ amount: 50000, unit: 'car', categoryId: 4, date: '2026-12-07' }),
  ];
  it('prev month + pct + over budget', () => {
    expect(prevMonth('2026-01')).toBe('2025-12');
    const rows = compareCategories(txs, [cat(3, 400000), cat(4)], '2026-12', 'expense', 'car');
    const fuel = rows.find((r) => r.categoryId === 3);
    expect(fuel?.pct).toBe(35); expect(fuel?.overBudget).toBe(true);
    expect(rows.find((r) => r.categoryId === 4)?.pct).toBeNull();
  });
  it('weakness when category up >20% and income flat', () => {
    const w = weaknesses(txs, [cat(3), cat(4)], '2026-12', 'car');
    expect(w).toHaveLength(1); expect(w[0].pct).toBe(35);
  });
  it('no weakness when income grew', () => {
    const grown = txs.map((t) => t.type === 'income' && t.date.startsWith('2026-12')
      ? { ...t, amount: 200000 } : t);
    expect(weaknesses(grown, [cat(3)], '2026-12', 'car')).toHaveLength(0);
  });
  it('series + daily', () => {
    const ser = monthlySeries(txs, '2026-12', 6, 'car');
    expect(ser).toHaveLength(6); expect(ser[5].month).toBe('2026-12');
    expect(dailyTotals(txs, '2026-12', 'car').get('2026-12-06')?.expense).toBe(420000);
  });
});
