import { walletBalance, monthSummary, validateTx, findDuplicate, unitProfits, compareCategories, weaknesses, prevMonth, monthlySeries, dailyTotals, debtRemaining, debtTotals, debtDirectionForCategory, planEntryDebtPayment, planDebtTopUp, findExistingDebt, budgetRows, dueRecurring, recurringRef, netWorth, netWorthSeries, goalProgress, monthInsight, buildCsv } from '../finance';
import type { Category, Debt, DebtPayment, Goal, GoalContribution, Recurring, Transaction, Wallet } from '../types';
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
  kind: 'expense', icon: null, color: null, budget, archived: false, sort: 0, createdAt: 0, nonExpense: null });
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

const mkCat = (p: Partial<Category>): Category => ({ id: 1, ownerId: 'o', name: 'c',
  kind: 'expense', icon: null, color: null, budget: 0, archived: false, sort: 0,
  createdAt: 0, nonExpense: null, ...p });
const debt = (p: Partial<Debt>): Debt => ({ id: 1, ownerId: 'o', person: 'A',
  direction: 'i_owe', principal: 100000, interestRateBp: 0, openedDate: '2026-12-01',
  dueDate: null, unit: 'personal', note: null, archived: false, createdAt: 0, ...p });
const pay = (p: Partial<DebtPayment>): DebtPayment => ({ id: 1, ownerId: 'o', debtId: 1,
  transactionId: 10, amount: 30000, date: '2026-12-05', ...p });
describe('debts', () => {
  it('remaining derived, ignores payment with deleted tx', () => {
    const d = debt({});
    expect(debtRemaining(d, [pay({}), pay({ id: 2, transactionId: 11, amount: 20000 })],
      [tx({ id: 10 }), tx({ id: 11, deletedAt: 5 })])).toBe(70000);
    expect(debtRemaining(d, [pay({ amount: 150000 })], [])).toBe(0);
  });
  it('entry-screen debt category links payment and reduces remaining', () => {
    const d = debt({ principal: 5000000 });
    expect(debtDirectionForCategory('အကြွေးဆပ်', 'expense')).toBe('i_owe');
    expect(debtDirectionForCategory('အကြွေးရ', 'income')).toBe('owe_me');
    expect(debtDirectionForCategory('အိမ်သုံး', 'expense')).toBeNull();
    const plan = planEntryDebtPayment('အကြွေးဆပ်', 'expense', 2000000, d, [], []);
    expect(plan).toEqual({ debtId: 1, amount: 2000000 });
    if (typeof plan === 'object' && plan !== null) {
      const linked = pay({ debtId: plan.debtId, transactionId: 99, amount: plan.amount });
      expect(debtRemaining(d, [linked], [tx({ id: 99 })])).toBe(3000000);
    }
    expect(planEntryDebtPayment('အကြွေးဆပ်', 'expense', 1000, null, [], []))
      .toBe('debt-required');
    expect(planEntryDebtPayment('အကြွေးရ', 'income', 1000, d, [], []))
      .toBe('debt-direction');
    expect(planEntryDebtPayment('အကြွေးဆပ်', 'expense', 5000001, d, [], []))
      .toBe('debt-over-remaining');
    expect(planEntryDebtPayment('အိမ်သုံး', 'expense', 1000, null, [], [])).toBeNull();
  });
  it('top-up existing person: principal+remaining grow, payments untouched', () => {
    const d = debt({ principal: 5000000, note: 'ပထမ' });
    const pays = [pay({ amount: 2000000 })];
    const plan = planDebtTopUp(d, 1000000, pays, [tx({ id: 10 })], '2026-12-13', 'ထပ်ချေး');
    expect(plan).toMatchObject({ debtId: 1, amount: 1000000,
      newPrincipal: 6000000, newRemaining: 4000000 });
    if (typeof plan === 'object') {
      expect(plan.note).toContain('2026-12-13');
      expect(plan.note).toContain('1,000,000');
      expect(debtRemaining({ ...d, principal: plan.newPrincipal }, pays,
        [tx({ id: 10 })])).toBe(4000000);
    }
  });
  it('top-up settled debt reopens; archived/invalid rejected', () => {
    const settled = debt({ principal: 100000 });
    const plan = planDebtTopUp(settled, 50000, [pay({ amount: 100000 })],
      [tx({ id: 10 })], '2026-12-13');
    expect(plan).toMatchObject({ newPrincipal: 150000, newRemaining: 50000 });
    expect(planDebtTopUp(debt({ archived: true }), 1000, [], [], '2026-12-13'))
      .toBe('debt-required');
    expect(planDebtTopUp(null, 1000, [], [], '2026-12-13')).toBe('debt-required');
    expect(planDebtTopUp(settled, 0, [], [], '2026-12-13')).toBe('amount');
    expect(planDebtTopUp(settled, 1.5, [], [], '2026-12-13')).toBe('amount');
  });
  it('findExistingDebt matches person+direction+unit only', () => {
    const list = [debt({ person: 'ကိုမျိုး' }),
      debt({ id: 2, person: 'ကိုမျိုး', direction: 'owe_me' }),
      debt({ id: 3, person: 'ကိုမျိုး', unit: 'shop' }),
      debt({ id: 4, person: 'ကိုမျိုး', archived: true })];
    expect(findExistingDebt(list, '  ကိုမျိုး ', 'i_owe', 'personal')?.id).toBe(1);
    expect(findExistingDebt(list, 'ကိုမျိုး', 'owe_me', 'personal')?.id).toBe(2);
    expect(findExistingDebt(list, 'ကိုမျိုး', 'i_owe', 'car')).toBeNull();
    expect(findExistingDebt(list, 'တခြား', 'i_owe', 'personal')).toBeNull();
    expect(findExistingDebt(list, '   ', 'i_owe', 'personal')).toBeNull();
  });
  it('totals by direction, archived/settled excluded', () => {
    const debts = [debt({}), debt({ id: 2, direction: 'owe_me', principal: 50000 }),
      debt({ id: 3, principal: 9000, archived: true })];
    const r = debtTotals(debts, [pay({})], [tx({ id: 10 })]);
    expect(r.payable).toBe(70000); expect(r.receivable).toBe(50000);
  });
});
describe('budgetRows', () => {
  it('progress + over flag, only budgeted expense cats', () => {
    const cats = [mkCat({ id: 1, budget: 50000 }), mkCat({ id: 2, budget: 0 }),
      mkCat({ id: 3, kind: 'income', budget: 999 })];
    const rows = budgetRows([tx({ amount: 60000 }), tx({ categoryId: 2, amount: 5 })],
      cats, '2026-12');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ spent: 60000, pct: 120, over: true });
  });
});
const rec = (p: Partial<Recurring>): Recurring => ({ id: 1, ownerId: 'o', type: 'expense',
  amount: 20000, categoryId: 1, walletId: 1, unit: 'personal', dayOfMonth: 5,
  note: null, active: true, createdAt: 0, ...p });
describe('dueRecurring', () => {
  it('due once per month, idempotent via existing ref', () => {
    expect(dueRecurring([rec({})], new Set(), '2026-12-04')).toHaveLength(0);
    const due = dueRecurring([rec({})], new Set(), '2026-12-11');
    expect(due).toHaveLength(1); expect(due[0].date).toBe('2026-12-05');
    expect(dueRecurring([rec({})], new Set([recurringRef(1, '2026-12')]),
      '2026-12-11')).toHaveLength(0);
    expect(dueRecurring([rec({ active: false })], new Set(), '2026-12-11')).toHaveLength(0);
  });
  it('clamps day 31 to month end', () => {
    const due = dueRecurring([rec({ dayOfMonth: 31 })], new Set(), '2026-02-28');
    expect(due[0].date).toBe('2026-02-28');
  });
});

describe('stage3', () => {
  it('netWorth = wallets + receivable - payable', () => {
    const r = netWorth([wallet(1, 2000000)], [debt({ principal: 500000 }),
      debt({ id: 2, direction: 'owe_me', principal: 350000 })], [], []);
    expect(r).toEqual({ walletsTotal: 2000000, inventory: 0, receivable: 350000, payable: 500000, total: 1850000 });
  });
  it('netWorthSeries respects month-end dates', () => {
    const s = netWorthSeries([wallet(1, 100000)], [], [],
      [tx({ type: 'income', amount: 50000, date: '2026-11-15' }),
       tx({ amount: 20000, date: '2026-12-02' })], '2026-12', 2);
    expect(s).toEqual([{ month: '2026-11', total: 150000 }, { month: '2026-12', total: 130000 }]);
  });
  it('goalProgress', () => {
    const g: Goal = { id: 1, ownerId: 'o', name: 'car', target: 10000000,
      deadline: null, note: null, archived: false, createdAt: 0 };
    const c = (amount: number, goalId = 1): GoalContribution => ({ id: amount, ownerId: 'o',
      goalId, amount, date: '2026-12-11', note: null, createdAt: 0 });
    expect(goalProgress(g, [c(3200000), c(999, 2)])).toEqual(
      { saved: 3200000, remaining: 6800000, pct: 32, done: false });
    expect(goalProgress(g, [c(12000000)]).pct).toBe(100);
  });
  it('monthInsight projection', () => {
    const r = monthInsight([tx({ type: 'income', amount: 310000, date: '2026-12-01' }),
      tx({ amount: 110000, date: '2026-12-05' })], '2026-12', '2026-12-11');
    expect(r.net).toBe(200000); expect(r.dailyAvgExpense).toBe(10000);
    expect(r.projectedExpense).toBe(310000); expect(r.projectedNet).toBe(0);
    expect(r.topExpenseTotal).toBe(110000);
  });
  it('buildCsv BOM, escaping, deleted excluded', () => {
    const csv = buildCsv([tx({ note: 'a,"b"' }), tx({ id: 2, deletedAt: 5 })],
      [wallet(1)], [mkCat({ id: 1, name: 'စားစရိတ်' })]);
    expect(csv.startsWith('\ufeff"date"')).toBe(true);
    expect(csv).toContain('"a,""b"""'); expect(csv).toContain('စားစရိတ်');
    expect(csv.trim().split('\r\n')).toHaveLength(2);
  });
});
