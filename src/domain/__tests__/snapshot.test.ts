import { buildSnapshot, SNAPSHOT_SCHEMA_VERSION } from '../snapshot';
import type {
  Category, Debt, DebtPayment, Goal, GoalContribution, Transaction, Wallet,
} from '../types';

const wallet = (id: number, opening = 0, archived = false): Wallet => ({
  id, ownerId: 'owner-secret-id', name: `w${id}`, type: 'cash', currency: 'MMK',
  openingBalance: opening, openingDate: '2026-12-01', archived, sort: 0, createdAt: 0 });
const cat = (id: number, name: string, kind: 'income' | 'expense'): Category => ({
  id, ownerId: 'owner-secret-id', name, kind, icon: null, color: null, budget: 0,
  archived: false, sort: 0, createdAt: 0, nonExpense: null });
const tx = (p: Partial<Transaction>): Transaction => ({
  id: 1, ownerId: 'owner-secret-id', type: 'expense', amount: 1000, walletId: 1,
  toWalletId: null, categoryId: 2, fee: 0, unit: 'personal', date: '2026-12-11',
  note: null, payee: null, photo: 'file:///secret/photo.jpg', source: 'manual',
  sourceRef: 'recurring:9:2026-12', createdAt: 1000, updatedAt: 1000, deletedAt: null, ...p });

function fixture() {
  const txs: Transaction[] = [
    tx({ id: 1, type: 'income', amount: 500000, categoryId: 1, unit: 'shop', date: '2026-12-05' }),
    tx({ id: 2, amount: 30000, date: '2026-12-06', source: 'nyi', createdAt: Date.UTC(2026, 11, 6, 9, 47) }),
    tx({ id: 3, type: 'transfer', amount: 100000, walletId: 1, toWalletId: 2, fee: 500, categoryId: null }),
    tx({ id: 4, amount: 9999, date: '2026-11-30' }),
    tx({ id: 5, amount: 7777, date: '2026-10-15' }),
    tx({ id: 6, amount: 5555, date: '2026-09-15' }),
    tx({ id: 7, amount: 4444, deletedAt: 123 }),
  ];
  const debts: Debt[] = [
    { id: 1, ownerId: 'o', person: 'ကိုမျိုး', direction: 'i_owe', principal: 5000000,
      interestRateBp: 0, openedDate: '2026-11-06', dueDate: '2026-12-20', unit: 'personal',
      note: null, archived: false, createdAt: 0 },
    { id: 2, ownerId: 'o', person: 'ဆပ်ပြီး', direction: 'owe_me', principal: 100000,
      interestRateBp: 0, openedDate: '2026-11-01', dueDate: null, unit: 'shop',
      note: null, archived: false, createdAt: 0 },
    { id: 3, ownerId: 'o', person: 'ပိတ်ပြီး', direction: 'i_owe', principal: 200000,
      interestRateBp: 0, openedDate: '2026-11-01', dueDate: null, unit: 'car',
      note: null, archived: true, createdAt: 0 },
  ];
  const debtPayments: DebtPayment[] = [
    { id: 1, ownerId: 'o', debtId: 1, transactionId: null, amount: 2000000, date: '2026-12-01' },
    { id: 2, ownerId: 'o', debtId: 2, transactionId: null, amount: 100000, date: '2026-12-02' },
  ];
  const goals: Goal[] = [
    { id: 1, ownerId: 'o', name: 'ကား အသစ်', target: 10000000, deadline: null,
      note: null, archived: false, createdAt: 0 },
    { id: 2, ownerId: 'o', name: 'ပိတ်ပြီး', target: 1000, deadline: null,
      note: null, archived: true, createdAt: 0 },
  ];
  const goalContributions: GoalContribution[] = [
    { id: 1, ownerId: 'o', goalId: 1, amount: 3200000, date: '2026-12-01', note: null, createdAt: 0 },
  ];
  return {
    wallets: [wallet(1, 2000000), wallet(2), wallet(3, 50000, true)],
    categories: [cat(1, 'ဆိုင်ဝင်ငွေ', 'income'), cat(2, 'အိမ်သုံး', 'expense')],
    transactions: txs, debts, debtPayments, goals, goalContributions,
  };
}
const opts = { exportedAt: '2026-12-11T07:00:00.000Z', today: '2026-12-11' };

describe('buildSnapshot (ညီ bridge)', () => {
  it('shape: schemaVersion, exportedAt, derived wallet balances, totals', () => {
    const s = buildSnapshot(fixture(), opts);
    expect(s.schemaVersion).toBe(SNAPSHOT_SCHEMA_VERSION);
    expect(s.exportedAt).toBe(opts.exportedAt);
    expect(s.kind).toBe('nyi-bridge-snapshot');
    // w1: 2,000,000 +500,000 -30,000 -100,500(transfer+fee) -9,999 -7,777 -5,555
    expect(s.wallets).toEqual([
      { id: 1, name: 'w1', type: 'cash', balance: 2346169 },
      { id: 2, name: 'w2', type: 'cash', balance: 100000 },
    ]); // archived w3 excluded
    expect(s.totals.walletsTotal).toBe(2446169);
    expect(s.totals.payable).toBe(3000000);
    expect(s.totals.receivable).toBe(0);
    expect(s.totals.netWorth).toBe(2446169 - 3000000);
  });
  it('last 3 month summaries, newest first, with category + unit rows', () => {
    const s = buildSnapshot(fixture(), opts);
    expect(s.months.map((m) => m.month)).toEqual(['2026-12', '2026-11', '2026-10']);
    expect(s.months[0].income).toBe(500000);
    expect(s.months[0].expense).toBe(30500); // 30,000 + 500 fee; deleted 4,444 excluded
    expect(s.months[0].net).toBe(469500);
    expect(s.months[0].byCategory).toContainEqual(
      { category: 'ဆိုင်ဝင်ငွေ', kind: 'income', total: 500000 });
    expect(s.months[0].byUnit.find((u) => u.unit === 'shop')?.net).toBe(500000);
    expect(s.months[1].expense).toBe(9999);
  });
  it('debts: remaining only, settled + archived excluded', () => {
    const s = buildSnapshot(fixture(), opts);
    expect(s.debts).toHaveLength(1);
    expect(s.debts[0]).toMatchObject({ person: 'ကိုမျိုး', principal: 5000000,
      paid: 2000000, remaining: 3000000, direction: 'i_owe' });
  });
  it('goals progress, archived excluded', () => {
    const s = buildSnapshot(fixture(), opts);
    expect(s.goals).toEqual([{ id: 1, name: 'ကား အသစ်', target: 10000000,
      saved: 3200000, remaining: 6800000, pct: 32, done: false, deadline: null }]);
  });
  it('recent tx: live only, newest first, names resolved, capped at 100', () => {
    const data = fixture();
    for (let i = 0; i < 120; i++) {
      data.transactions.push(tx({ id: 100 + i, amount: 100 + i, date: '2026-12-10' }));
    }
    const s = buildSnapshot(data, opts);
    expect(s.recentTransactions).toHaveLength(100);
    expect(s.recentTransactions[0].date).toBe('2026-12-11');
    expect(s.recentTransactions.some((t) => t.amount === 4444)).toBe(false); // deleted
    const transfer = buildSnapshot(fixture(), opts).recentTransactions
      .find((t) => t.type === 'transfer');
    expect(transfer).toMatchObject({ wallet: 'w1', toWallet: 'w2', category: null, fee: 500 });
  });
  it('no secrets: no PIN, ownerId, photo path, or sourceRef anywhere', () => {
    const json = JSON.stringify(buildSnapshot(fixture(), opts));
    expect(json).not.toContain('owner-secret-id');
    expect(json).not.toContain('photo');
    expect(json).not.toContain('sourceRef');
    expect(json.toLowerCase()).not.toContain('pin');
  });
  it('empty data still builds', () => {
    const s = buildSnapshot({ wallets: [], categories: [], transactions: [],
      debts: [], debtPayments: [], goals: [], goalContributions: [] }, opts);
    expect(s.totals.netWorth).toBe(0);
    expect(s.months).toHaveLength(3);
    expect(s.recentTransactions).toEqual([]);
  });
});

describe('recent time + source (v0.4.4)', () => {
  it('carries HH:MM Yangon and source signature', () => {
    const r = buildSnapshot(fixture(), opts).recentTransactions.find((t) => t.id === 2);
    expect(r).toMatchObject({ time: '16:17', source: 'nyi' });
  });
});
