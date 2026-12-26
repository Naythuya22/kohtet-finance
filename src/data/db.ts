import * as SQLite from 'expo-sqlite';
import { collectPages } from '../domain/pagination';
import type { Category, Debt, DebtKind, DebtPayment, Goal, GoalContribution, MonthSnapshot, NonExpenseKind, Recurring, Transaction, UnitFilter, Wallet } from '../domain/types';
import { migrate, MONTH_AGGREGATE_SQL, SCHEMA_VERSION, TOP_UP_DEBT_SQL } from './schema';

export { SCHEMA_VERSION };
const nonExpenseSql = (f: NonExpenseKind | null): string | null =>
  f === 'debtRepay' ? 'debt_repay' : f === 'transfer' ? 'transfer'
  : f === 'debtBorrow' ? 'debt_borrow' : f === 'debtLend' ? 'debt_lend'
  : f === 'debtCollect' ? 'debt_collect' : f === 'adjust' ? 'adjust'
  : f === 'inventory' ? 'inventory' : f === 'inventoryAdjust' ? 'inventory_adjust' : null;
let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) dbPromise = (async () => {
    const db = await SQLite.openDatabaseAsync('kohtet-finance.db');
    await db.execAsync('PRAGMA foreign_keys = ON;');
    await migrate(db);
    // v0.5.4 label fix: cash wallet renamed လက်ငွေ -> ငွေသား (idempotent,
    // only the seeded cash wallet; skip if a ငွေသား wallet already exists).
    await db.runAsync(
      `UPDATE wallets SET name='ငွေသား' WHERE name='လက်ငွေ' AND type='cash'
       AND NOT EXISTS (SELECT 1 FROM wallets WHERE name='ငွေသား')`);
    return db;
  })();
  return dbPromise;
}

type Row = Record<string, unknown>;
const toWallet = (r: Row): Wallet => ({ id: r.id as number, ownerId: r.owner_id as string,
  name: r.name as string, type: r.type as Wallet['type'], currency: r.currency as string,
  openingBalance: r.opening_balance as number, openingDate: r.opening_date as string,
  archived: !!r.archived, sort: r.sort as number, createdAt: r.created_at as number });
const toCategory = (r: Row): Category => ({ id: r.id as number, ownerId: r.owner_id as string,
  name: r.name as string, kind: r.kind as Category['kind'], icon: r.icon as string | null,
  color: r.color as string | null, budget: (r.budget as number) ?? 0, archived: !!r.archived, sort: r.sort as number,
  createdAt: r.created_at as number,
  nonExpense: r.non_expense === 'debt_repay' ? 'debtRepay'
    : r.non_expense === 'transfer' ? 'transfer'
    : r.non_expense === 'debt_borrow' ? 'debtBorrow'
    : r.non_expense === 'debt_lend' ? 'debtLend'
    : r.non_expense === 'debt_collect' ? 'debtCollect'
    : r.non_expense === 'adjust' ? 'adjust'
    : r.non_expense === 'inventory' ? 'inventory'
    : r.non_expense === 'inventory_adjust' ? 'inventoryAdjust' : null });
const toTx = (r: Row): Transaction => ({ id: r.id as number, ownerId: r.owner_id as string,
  type: r.type as Transaction['type'], amount: r.amount as number,
  walletId: r.wallet_id as number, toWalletId: r.to_wallet_id as number | null,
  categoryId: r.category_id as number | null, fee: r.fee as number,
  unit: ((r.unit as string) ?? 'personal') as Transaction['unit'], date: r.date as string,
  note: r.note as string | null, payee: r.payee as string | null, photo: r.photo as string | null,
  source: r.source as string, sourceRef: r.source_ref as string | null,
  createdAt: r.created_at as number, updatedAt: r.updated_at as number,
  deletedAt: r.deleted_at as number | null, nonCash: !!r.non_cash });

export async function listWallets(): Promise<Wallet[]> {
  const db = await getDb();
  return (await db.getAllAsync<Row>('SELECT * FROM wallets ORDER BY sort,id')).map(toWallet);
}
export async function listCategories(): Promise<Category[]> {
  const db = await getDb();
  return (await db.getAllAsync<Row>('SELECT * FROM categories ORDER BY sort,id')).map(toCategory);
}
/** ALL live transactions, paged — no silent 1000-row truncation (P0, v0.5.0). */
export async function listTransactions(): Promise<Transaction[]> {
  const db = await getDb();
  return collectPages(async (limit, offset) =>
    (await db.getAllAsync<Row>(
      'SELECT * FROM transactions WHERE deleted_at IS NULL ORDER BY date DESC,id DESC LIMIT ? OFFSET ?',
      limit, offset)).map(toTx));
}
export interface MonthAggregate { income: number; expense: number; debtRepay: number;
  debtBorrow: number; debtLend: number; debtCollect: number; adjustNet: number;
  inventoryBuy: number; inventoryAdjustNet: number;
  nonCashIncome: number; nonCashExpense: number;
  transfer: number; fees: number; totalOut: number; net: number; count: number }
/** SQL aggregate twin of domain monthSummary (cross-checked in tests). */
export async function aggregateMonth(month: string,
  unit: UnitFilter = 'all'): Promise<MonthAggregate> {
  const db = await getDb();
  const r = await db.getFirstAsync<Row>(MONTH_AGGREGATE_SQL, month, unit, unit);
  const income = (r?.income as number) ?? 0;
  const expense = (r?.expense as number) ?? 0;
  const debtRepay = (r?.debt_repay as number) ?? 0;
  const transfer = (r?.transfer as number) ?? 0;
  const debtBorrow = (r?.debt_borrow as number) ?? 0;
  const debtLend = (r?.debt_lend as number) ?? 0;
  const debtCollect = (r?.debt_collect as number) ?? 0;
  const adjustNet = (r?.adjust_net as number) ?? 0;
  const inventoryBuy = (r?.inventory_buy as number) ?? 0;
  const inventoryAdjustNet = (r?.inventory_adjust_net as number) ?? 0;
  const nonCashIncome = (r?.non_cash_income as number) ?? 0;
  const nonCashExpense = (r?.non_cash_expense as number) ?? 0;
  const totalOut = expense + debtRepay + transfer;
  return { income, expense, debtRepay, debtBorrow, debtLend, debtCollect, adjustNet,
    inventoryBuy, inventoryAdjustNet, nonCashIncome, nonCashExpense,
    transfer, fees: (r?.fees as number) ?? 0, totalOut,
    net: income - totalOut + debtBorrow + debtCollect - debtLend + adjustNet
      - nonCashIncome + nonCashExpense,
    count: (r?.tx_count as number) ?? 0 };
}
export async function addWallet(w: Omit<Wallet, 'id' | 'createdAt'>): Promise<number> {
  const db = await getDb();
  const r = await db.runAsync(
    'INSERT INTO wallets(owner_id,name,type,currency,opening_balance,opening_date,archived,sort,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
    w.ownerId, w.name, w.type, w.currency, w.openingBalance, w.openingDate, w.archived ? 1 : 0, w.sort, Date.now());
  return r.lastInsertRowId;
}
export async function addCategory(c: Omit<Category, 'id' | 'createdAt'>): Promise<number> {
  const db = await getDb();
  const r = await db.runAsync(
    'INSERT INTO categories(owner_id,name,kind,icon,color,budget,archived,sort,created_at,non_expense) VALUES(?,?,?,?,?,?,?,?,?,?)',
    c.ownerId, c.name, c.kind, c.icon, c.color, c.budget ?? 0, c.archived ? 1 : 0, c.sort, Date.now(),
    nonExpenseSql(c.nonExpense));
  return r.lastInsertRowId;
}
export async function archiveWallet(id: number): Promise<void> {
  const db = await getDb(); await db.runAsync('UPDATE wallets SET archived=1 WHERE id=?', id);
}
export async function archiveCategory(id: number): Promise<void> {
  const db = await getDb(); await db.runAsync('UPDATE categories SET archived=1 WHERE id=?', id);
}
export async function addTransaction(t: Omit<Transaction, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>): Promise<number> {
  const db = await getDb(); const now = Date.now();
  const r = await db.runAsync(
    `INSERT INTO transactions(owner_id,type,amount,wallet_id,to_wallet_id,category_id,fee,unit,date,note,payee,photo,source,source_ref,non_cash,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    t.ownerId, t.type, t.amount, t.walletId, t.toWalletId, t.categoryId, t.fee, t.unit ?? 'personal', t.date,
    t.note, t.payee, t.photo, t.source, t.sourceRef, t.nonCash ? 1 : 0, now, now);
  return r.lastInsertRowId;
}
export async function softDeleteTransaction(id: number): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE transactions SET deleted_at=?,updated_at=? WHERE id=?', Date.now(), Date.now(), id);
}
/** v0.6.0 POS daily upsert: correct a POS-imported row in place. */
export async function updateTransactionAmount(id: number, amount: number): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE transactions SET amount=?,updated_at=? WHERE id=? AND source=?',
    amount, Date.now(), id, 'pos');
}
export async function undoDeleteTransaction(id: number): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE transactions SET deleted_at=NULL,updated_at=? WHERE id=?', Date.now(), id);
}
export async function getMeta(key: string): Promise<string | null> {
  const db = await getDb();
  const r = await db.getFirstAsync<Row>('SELECT value FROM meta WHERE key=?', key);
  return (r?.value as string) ?? null;
}
export async function setMeta(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, value);
}
export interface ExportData { wallets: Wallet[]; categories: Category[];
  transactions: Transaction[]; debts: Debt[]; debtPayments: DebtPayment[];
  recurring: Recurring[]; goals: Goal[]; goalContributions: GoalContribution[];
  monthSnapshots: MonthSnapshot[] }
export async function exportAll(): Promise<ExportData> {
  const db = await getDb();
  const txs = (await db.getAllAsync<Row>('SELECT * FROM transactions ORDER BY id')).map(toTx);
  return { wallets: await listWallets(), categories: await listCategories(),
    transactions: txs, debts: await listDebts(),
    debtPayments: await listDebtPayments(), recurring: await listRecurring(),
    goals: await listGoals(), goalContributions: await listGoalContributions(),
    monthSnapshots: await listMonthSnapshots() };
}
export async function replaceAll(data: Partial<ExportData> & Pick<ExportData,'wallets'|'categories'|'transactions'>): Promise<void> {
  const db = await getDb();
  await db.withTransactionAsync(async () => {
    await db.execAsync('DELETE FROM month_snapshots; DELETE FROM goal_contributions; DELETE FROM goals; DELETE FROM debt_payments; DELETE FROM debts; DELETE FROM recurring; DELETE FROM transactions; DELETE FROM categories; DELETE FROM wallets;');
    for (const w of data.wallets) await db.runAsync(
      'INSERT INTO wallets(id,owner_id,name,type,currency,opening_balance,opening_date,archived,sort,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      w.id, w.ownerId, w.name, w.type, w.currency, w.openingBalance, w.openingDate, w.archived ? 1 : 0, w.sort, w.createdAt);
    for (const c of data.categories) await db.runAsync(
      'INSERT INTO categories(id,owner_id,name,kind,icon,color,budget,archived,sort,created_at,non_expense) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      c.id, c.ownerId, c.name, c.kind, c.icon, c.color, c.budget ?? 0, c.archived ? 1 : 0, c.sort, c.createdAt,
      nonExpenseSql(c.nonExpense));
    for (const t of data.transactions) await db.runAsync(
      `INSERT INTO transactions(id,owner_id,type,amount,wallet_id,to_wallet_id,category_id,fee,unit,date,note,payee,photo,source,source_ref,non_cash,created_at,updated_at,deleted_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      t.id, t.ownerId, t.type, t.amount, t.walletId, t.toWalletId, t.categoryId, t.fee, t.unit ?? 'personal', t.date,
      t.note, t.payee, t.photo, t.source, t.sourceRef, t.nonCash ? 1 : 0,
      t.createdAt, t.updatedAt, t.deletedAt);
    for (const d of data.debts ?? []) await db.runAsync(
      `INSERT INTO debts(id,owner_id,person,direction,principal,interest_rate_bp,opened_date,due_date,unit,note,archived,created_at,kind)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      d.id, d.ownerId, d.person, d.direction, d.principal, d.interestRateBp ?? 0,
      d.openedDate, d.dueDate, d.unit ?? 'personal', d.note, d.archived ? 1 : 0,
      d.createdAt, d.kind ?? 'legacy');
    for (const p of data.debtPayments ?? []) await db.runAsync(
      'INSERT INTO debt_payments(id,owner_id,debt_id,transaction_id,amount,date) VALUES(?,?,?,?,?,?)',
      p.id, p.ownerId, p.debtId, p.transactionId, p.amount, p.date);
    for (const r of data.recurring ?? []) await db.runAsync(
      `INSERT INTO recurring(id,owner_id,type,amount,category_id,wallet_id,unit,day_of_month,note,active,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      r.id, r.ownerId, r.type, r.amount, r.categoryId, r.walletId, r.unit ?? 'personal',
      r.dayOfMonth, r.note, r.active ? 1 : 0, r.createdAt);
    for (const g of data.goals ?? []) await db.runAsync(
      `INSERT INTO goals(id,owner_id,name,target,deadline,note,archived,created_at)
       VALUES(?,?,?,?,?,?,?,?)`,
      g.id, g.ownerId, g.name, g.target, g.deadline, g.note, g.archived ? 1 : 0, g.createdAt);
    for (const c of data.goalContributions ?? []) await db.runAsync(
      `INSERT INTO goal_contributions(id,owner_id,goal_id,amount,date,note,created_at)
       VALUES(?,?,?,?,?,?,?)`,
      c.id, c.ownerId, c.goalId, c.amount, c.date, c.note, c.createdAt);
    for (const ms of data.monthSnapshots ?? []) await db.runAsync(
      `INSERT INTO month_snapshots(month,income,expense,debt_repay,transfer,fees,net,net_worth,frozen_at,estimated)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
      ms.month, ms.income, ms.expense, ms.debtRepay, ms.transfer, ms.fees, ms.net,
      ms.netWorth, ms.frozenAt, ms.estimated ? 1 : 0);
  });
}

const toDebt = (r: Row): Debt => ({ id: r.id as number, ownerId: r.owner_id as string,
  person: r.person as string, direction: r.direction as Debt['direction'],
  principal: r.principal as number, interestRateBp: (r.interest_rate_bp as number) ?? 0,
  openedDate: r.opened_date as string, dueDate: r.due_date as string | null,
  unit: ((r.unit as string) ?? 'personal') as Debt['unit'], note: r.note as string | null,
  archived: !!r.archived, createdAt: r.created_at as number,
  kind: (['loan','tradeInventory','tradeExpense','lend','creditSale','mixed']
    .includes(r.kind as string) ? r.kind : 'legacy') as DebtKind });
const toDebtPayment = (r: Row): DebtPayment => ({ id: r.id as number,
  ownerId: r.owner_id as string, debtId: r.debt_id as number,
  transactionId: r.transaction_id as number | null, amount: r.amount as number,
  date: r.date as string });
const toRecurring = (r: Row): Recurring => ({ id: r.id as number,
  ownerId: r.owner_id as string, type: r.type as Recurring['type'],
  amount: r.amount as number, categoryId: r.category_id as number,
  walletId: r.wallet_id as number, unit: ((r.unit as string) ?? 'personal') as Recurring['unit'],
  dayOfMonth: r.day_of_month as number, note: r.note as string | null,
  active: !!r.active, createdAt: r.created_at as number });

export async function listDebts(): Promise<Debt[]> {
  const db = await getDb();
  return (await db.getAllAsync<Row>('SELECT * FROM debts ORDER BY archived,id DESC')).map(toDebt);
}
export async function listDebtPayments(): Promise<DebtPayment[]> {
  const db = await getDb();
  return (await db.getAllAsync<Row>('SELECT * FROM debt_payments ORDER BY id')).map(toDebtPayment);
}
export async function addDebt(d: Omit<Debt, 'id' | 'createdAt'>): Promise<number> {
  const db = await getDb();
  const r = await db.runAsync(
    `INSERT INTO debts(owner_id,person,direction,principal,interest_rate_bp,opened_date,due_date,unit,note,archived,created_at,kind)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    d.ownerId, d.person, d.direction, d.principal, d.interestRateBp, d.openedDate,
    d.dueDate, d.unit ?? 'personal', d.note, d.archived ? 1 : 0, Date.now(),
    d.kind ?? 'legacy');
  return r.lastInsertRowId;
}
export async function archiveDebt(id: number): Promise<void> {
  const db = await getDb(); await db.runAsync('UPDATE debts SET archived=1 WHERE id=?', id);
}
/** Add more debt to an existing person (v0.5.1). Returns rows changed. */
export async function topUpDebt(id: number, amount: number, note: string,
  dueDate: string | null, kind: DebtKind = 'mixed'): Promise<number> {
  const db = await getDb();
  const r = await db.runAsync(TOP_UP_DEBT_SQL, amount, note, dueDate, kind, id);
  return r.changes;
}
export async function addDebtPayment(pay: Omit<DebtPayment, 'id'>): Promise<number> {
  const db = await getDb();
  const r = await db.runAsync(
    'INSERT INTO debt_payments(owner_id,debt_id,transaction_id,amount,date) VALUES(?,?,?,?,?)',
    pay.ownerId, pay.debtId, pay.transactionId, pay.amount, pay.date);
  return r.lastInsertRowId;
}
export async function listRecurring(): Promise<Recurring[]> {
  const db = await getDb();
  return (await db.getAllAsync<Row>('SELECT * FROM recurring ORDER BY id')).map(toRecurring);
}
export async function addRecurring(r: Omit<Recurring, 'id' | 'createdAt'>): Promise<number> {
  const db = await getDb();
  const res = await db.runAsync(
    `INSERT INTO recurring(owner_id,type,amount,category_id,wallet_id,unit,day_of_month,note,active,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?)`,
    r.ownerId, r.type, r.amount, r.categoryId, r.walletId, r.unit ?? 'personal',
    r.dayOfMonth, r.note, r.active ? 1 : 0, Date.now());
  return res.lastInsertRowId;
}
export async function setRecurringActive(id: number, active: boolean): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE recurring SET active=? WHERE id=?', active ? 1 : 0, id);
}
export async function deleteRecurring(id: number): Promise<void> {
  const db = await getDb(); await db.runAsync('DELETE FROM recurring WHERE id=?', id);
}
/** All source_refs ever used (incl. soft-deleted) — recurring idempotency. */
export async function listSourceRefs(): Promise<Set<string>> {
  const db = await getDb();
  const rows = await db.getAllAsync<Row>(
    'SELECT source_ref FROM transactions WHERE source_ref IS NOT NULL');
  return new Set(rows.map((r) => r.source_ref as string));
}

export async function setCategoryBudget(id: number, budget: number): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE categories SET budget=? WHERE id=?', budget, id);
}

const toGoal = (r: Row): Goal => ({ id: r.id as number, ownerId: r.owner_id as string,
  name: r.name as string, target: r.target as number, deadline: r.deadline as string | null,
  note: r.note as string | null, archived: !!r.archived, createdAt: r.created_at as number });
const toGoalContribution = (r: Row): GoalContribution => ({ id: r.id as number,
  ownerId: r.owner_id as string, goalId: r.goal_id as number, amount: r.amount as number,
  date: r.date as string, note: r.note as string | null, createdAt: r.created_at as number });
export async function listGoals(): Promise<Goal[]> {
  const db = await getDb();
  return (await db.getAllAsync<Row>('SELECT * FROM goals ORDER BY archived,id DESC')).map(toGoal);
}
export async function listGoalContributions(): Promise<GoalContribution[]> {
  const db = await getDb();
  return (await db.getAllAsync<Row>('SELECT * FROM goal_contributions ORDER BY date,id')).map(toGoalContribution);
}
export async function addGoal(g: Omit<Goal, 'id' | 'createdAt'>): Promise<number> {
  const db = await getDb();
  const r = await db.runAsync(
    'INSERT INTO goals(owner_id,name,target,deadline,note,archived,created_at) VALUES(?,?,?,?,?,?,?)',
    g.ownerId, g.name, g.target, g.deadline, g.note, g.archived ? 1 : 0, Date.now());
  return r.lastInsertRowId;
}
export async function archiveGoal(id: number): Promise<void> {
  const db = await getDb(); await db.runAsync('UPDATE goals SET archived=1 WHERE id=?', id);
}
export async function addGoalContribution(c: Omit<GoalContribution, 'id' | 'createdAt'>): Promise<number> {
  const db = await getDb();
  const r = await db.runAsync(
    'INSERT INTO goal_contributions(owner_id,goal_id,amount,date,note,created_at) VALUES(?,?,?,?,?,?)',
    c.ownerId, c.goalId, c.amount, c.date, c.note, Date.now());
  return r.lastInsertRowId;
}

export async function setCategoryNonExpense(id: number,
  flag: NonExpenseKind | null): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE categories SET non_expense=? WHERE id=?',
    nonExpenseSql(flag), id);
}
const toMonthSnapshot = (r: Row): MonthSnapshot => ({ month: r.month as string,
  income: r.income as number, expense: r.expense as number,
  debtRepay: (r.debt_repay as number) ?? 0, transfer: (r.transfer as number) ?? 0,
  fees: (r.fees as number) ?? 0, net: r.net as number,
  netWorth: (r.net_worth as number) ?? 0, frozenAt: r.frozen_at as number,
  estimated: !!r.estimated });
export async function listMonthSnapshots(): Promise<MonthSnapshot[]> {
  const db = await getDb();
  return (await db.getAllAsync<Row>(
    'SELECT * FROM month_snapshots ORDER BY month')).map(toMonthSnapshot);
}
/** Insert-only: an existing freeze is never overwritten. */
export async function insertMonthSnapshots(rows: MonthSnapshot[]): Promise<number> {
  const db = await getDb(); let inserted = 0;
  for (const ms of rows) {
    const r = await db.runAsync(
      `INSERT OR IGNORE INTO month_snapshots(month,income,expense,debt_repay,transfer,fees,net,net_worth,frozen_at,estimated)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
      ms.month, ms.income, ms.expense, ms.debtRepay, ms.transfer, ms.fees, ms.net,
      ms.netWorth, ms.frozenAt, ms.estimated ? 1 : 0);
    inserted += r.changes;
  }
  return inserted;
}
