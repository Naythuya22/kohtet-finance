import * as SQLite from 'expo-sqlite';
import { DEFAULT_OWNER_ID, type Category, type Debt, type DebtPayment, type Goal, type GoalContribution, type Recurring, type Transaction, type Wallet } from '../domain/types';

export const SCHEMA_VERSION = 4;
let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) dbPromise = (async () => {
    const db = await SQLite.openDatabaseAsync('kohtet-finance.db');
    await db.execAsync('PRAGMA foreign_keys = ON;');
    await migrate(db);
    return db;
  })();
  return dbPromise;
}

async function migrate(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS wallets (
      id INTEGER PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT '${DEFAULT_OWNER_ID}',
      name TEXT NOT NULL, type TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'MMK',
      opening_balance INTEGER NOT NULL DEFAULT 0, opening_date TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT '${DEFAULT_OWNER_ID}',
      name TEXT NOT NULL, kind TEXT NOT NULL, icon TEXT, color TEXT, budget INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT '${DEFAULT_OWNER_ID}',
      type TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
      wallet_id INTEGER NOT NULL REFERENCES wallets(id),
      to_wallet_id INTEGER REFERENCES wallets(id),
      category_id INTEGER REFERENCES categories(id),
      fee INTEGER NOT NULL DEFAULT 0, unit TEXT NOT NULL DEFAULT 'personal', date TEXT NOT NULL,
      note TEXT, payee TEXT, photo TEXT,
      source TEXT NOT NULL DEFAULT 'manual', source_ref TEXT,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_source_ref ON transactions(source_ref)
      WHERE source_ref IS NOT NULL AND deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date);
    CREATE INDEX IF NOT EXISTS idx_tx_wallet ON transactions(wallet_id, date);
    -- Stage 2 room (created now, unused): debts with interest column ready.
    CREATE TABLE IF NOT EXISTS debts (
      id INTEGER PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT '${DEFAULT_OWNER_ID}',
      person TEXT NOT NULL, direction TEXT NOT NULL, principal INTEGER NOT NULL,
      interest_rate_bp INTEGER NOT NULL DEFAULT 0, opened_date TEXT NOT NULL,
      due_date TEXT, note TEXT, archived INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS debt_payments (
      id INTEGER PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT '${DEFAULT_OWNER_ID}',
      debt_id INTEGER NOT NULL REFERENCES debts(id), transaction_id INTEGER,
      amount INTEGER NOT NULL, date TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS recurring (
      id INTEGER PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT '${DEFAULT_OWNER_ID}',
      type TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
      category_id INTEGER NOT NULL REFERENCES categories(id),
      wallet_id INTEGER NOT NULL REFERENCES wallets(id),
      unit TEXT NOT NULL DEFAULT 'personal', day_of_month INTEGER NOT NULL,
      note TEXT, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS goals (
      id INTEGER PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT '${DEFAULT_OWNER_ID}',
      name TEXT NOT NULL, target INTEGER NOT NULL CHECK (target > 0),
      deadline TEXT, note TEXT, archived INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS goal_contributions (
      id INTEGER PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT '${DEFAULT_OWNER_ID}',
      goal_id INTEGER NOT NULL REFERENCES goals(id),
      amount INTEGER NOT NULL CHECK (amount > 0), date TEXT NOT NULL, note TEXT,
      created_at INTEGER NOT NULL);
  `);
  // v2: business unit + category budget (existing v0.1.0 installs)
  const txCols = await db.getAllAsync<Row>('PRAGMA table_info(transactions)');
  if (!txCols.some((c) => c.name === 'unit'))
    await db.execAsync("ALTER TABLE transactions ADD COLUMN unit TEXT NOT NULL DEFAULT 'personal'");
  const catCols = await db.getAllAsync<Row>('PRAGMA table_info(categories)');
  if (!catCols.some((c) => c.name === 'budget'))
    await db.execAsync('ALTER TABLE categories ADD COLUMN budget INTEGER NOT NULL DEFAULT 0');
  const debtCols = await db.getAllAsync<Row>('PRAGMA table_info(debts)');
  if (!debtCols.some((c) => c.name === 'unit'))
    await db.execAsync("ALTER TABLE debts ADD COLUMN unit TEXT NOT NULL DEFAULT 'personal'");
  await db.runAsync("INSERT INTO meta(key,value) VALUES('schema_version',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", String(SCHEMA_VERSION));
}

type Row = Record<string, unknown>;
const toWallet = (r: Row): Wallet => ({ id: r.id as number, ownerId: r.owner_id as string,
  name: r.name as string, type: r.type as Wallet['type'], currency: r.currency as string,
  openingBalance: r.opening_balance as number, openingDate: r.opening_date as string,
  archived: !!r.archived, sort: r.sort as number, createdAt: r.created_at as number });
const toCategory = (r: Row): Category => ({ id: r.id as number, ownerId: r.owner_id as string,
  name: r.name as string, kind: r.kind as Category['kind'], icon: r.icon as string | null,
  color: r.color as string | null, budget: (r.budget as number) ?? 0, archived: !!r.archived, sort: r.sort as number,
  createdAt: r.created_at as number });
const toTx = (r: Row): Transaction => ({ id: r.id as number, ownerId: r.owner_id as string,
  type: r.type as Transaction['type'], amount: r.amount as number,
  walletId: r.wallet_id as number, toWalletId: r.to_wallet_id as number | null,
  categoryId: r.category_id as number | null, fee: r.fee as number,
  unit: ((r.unit as string) ?? 'personal') as Transaction['unit'], date: r.date as string,
  note: r.note as string | null, payee: r.payee as string | null, photo: r.photo as string | null,
  source: r.source as string, sourceRef: r.source_ref as string | null,
  createdAt: r.created_at as number, updatedAt: r.updated_at as number,
  deletedAt: r.deleted_at as number | null });

export async function listWallets(): Promise<Wallet[]> {
  const db = await getDb();
  return (await db.getAllAsync<Row>('SELECT * FROM wallets ORDER BY sort,id')).map(toWallet);
}
export async function listCategories(): Promise<Category[]> {
  const db = await getDb();
  return (await db.getAllAsync<Row>('SELECT * FROM categories ORDER BY sort,id')).map(toCategory);
}
export async function listTransactions(limit = 1000): Promise<Transaction[]> {
  const db = await getDb();
  return (await db.getAllAsync<Row>(
    'SELECT * FROM transactions WHERE deleted_at IS NULL ORDER BY date DESC,id DESC LIMIT ?', limit)).map(toTx);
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
    'INSERT INTO categories(owner_id,name,kind,icon,color,budget,archived,sort,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
    c.ownerId, c.name, c.kind, c.icon, c.color, c.budget ?? 0, c.archived ? 1 : 0, c.sort, Date.now());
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
    `INSERT INTO transactions(owner_id,type,amount,wallet_id,to_wallet_id,category_id,fee,unit,date,note,payee,photo,source,source_ref,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    t.ownerId, t.type, t.amount, t.walletId, t.toWalletId, t.categoryId, t.fee, t.unit ?? 'personal', t.date,
    t.note, t.payee, t.photo, t.source, t.sourceRef, now, now);
  return r.lastInsertRowId;
}
export async function softDeleteTransaction(id: number): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE transactions SET deleted_at=?,updated_at=? WHERE id=?', Date.now(), Date.now(), id);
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
  recurring: Recurring[]; goals: Goal[]; goalContributions: GoalContribution[] }
export async function exportAll(): Promise<ExportData> {
  const db = await getDb();
  const txs = (await db.getAllAsync<Row>('SELECT * FROM transactions ORDER BY id')).map(toTx);
  return { wallets: await listWallets(), categories: await listCategories(),
    transactions: txs, debts: await listDebts(),
    debtPayments: await listDebtPayments(), recurring: await listRecurring(),
    goals: await listGoals(), goalContributions: await listGoalContributions() };
}
export async function replaceAll(data: Partial<ExportData> & Pick<ExportData,'wallets'|'categories'|'transactions'>): Promise<void> {
  const db = await getDb();
  await db.withTransactionAsync(async () => {
    await db.execAsync('DELETE FROM goal_contributions; DELETE FROM goals; DELETE FROM debt_payments; DELETE FROM debts; DELETE FROM recurring; DELETE FROM transactions; DELETE FROM categories; DELETE FROM wallets;');
    for (const w of data.wallets) await db.runAsync(
      'INSERT INTO wallets(id,owner_id,name,type,currency,opening_balance,opening_date,archived,sort,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      w.id, w.ownerId, w.name, w.type, w.currency, w.openingBalance, w.openingDate, w.archived ? 1 : 0, w.sort, w.createdAt);
    for (const c of data.categories) await db.runAsync(
      'INSERT INTO categories(id,owner_id,name,kind,icon,color,budget,archived,sort,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      c.id, c.ownerId, c.name, c.kind, c.icon, c.color, c.budget ?? 0, c.archived ? 1 : 0, c.sort, c.createdAt);
    for (const t of data.transactions) await db.runAsync(
      `INSERT INTO transactions(id,owner_id,type,amount,wallet_id,to_wallet_id,category_id,fee,unit,date,note,payee,photo,source,source_ref,created_at,updated_at,deleted_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      t.id, t.ownerId, t.type, t.amount, t.walletId, t.toWalletId, t.categoryId, t.fee, t.unit ?? 'personal', t.date,
      t.note, t.payee, t.photo, t.source, t.sourceRef, t.createdAt, t.updatedAt, t.deletedAt);
    for (const d of data.debts ?? []) await db.runAsync(
      `INSERT INTO debts(id,owner_id,person,direction,principal,interest_rate_bp,opened_date,due_date,unit,note,archived,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      d.id, d.ownerId, d.person, d.direction, d.principal, d.interestRateBp ?? 0,
      d.openedDate, d.dueDate, d.unit ?? 'personal', d.note, d.archived ? 1 : 0, d.createdAt);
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
  });
}

const toDebt = (r: Row): Debt => ({ id: r.id as number, ownerId: r.owner_id as string,
  person: r.person as string, direction: r.direction as Debt['direction'],
  principal: r.principal as number, interestRateBp: (r.interest_rate_bp as number) ?? 0,
  openedDate: r.opened_date as string, dueDate: r.due_date as string | null,
  unit: ((r.unit as string) ?? 'personal') as Debt['unit'], note: r.note as string | null,
  archived: !!r.archived, createdAt: r.created_at as number });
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
    `INSERT INTO debts(owner_id,person,direction,principal,interest_rate_bp,opened_date,due_date,unit,note,archived,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    d.ownerId, d.person, d.direction, d.principal, d.interestRateBp, d.openedDate,
    d.dueDate, d.unit ?? 'personal', d.note, d.archived ? 1 : 0, Date.now());
  return r.lastInsertRowId;
}
export async function archiveDebt(id: number): Promise<void> {
  const db = await getDb(); await db.runAsync('UPDATE debts SET archived=1 WHERE id=?', id);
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
