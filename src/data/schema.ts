import { DEFAULT_OWNER_ID } from '../domain/types';

/**
 * Schema + migration, kept free of expo-sqlite imports so the v4 -> v5
 * migration and the SQL aggregates run in jest against node:sqlite.
 * db.ts passes the real expo database (same async shape).
 */
export const SCHEMA_VERSION = 6;

export interface DbLike {
  execAsync(sql: string): Promise<void>;
  getAllAsync<T>(sql: string, ...params: unknown[]): Promise<T[]>;
  runAsync(sql: string, ...params: unknown[]): Promise<unknown>;
}

export const CREATE_TABLES_SQL = `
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
      created_at INTEGER NOT NULL, non_expense TEXT);
    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT '${DEFAULT_OWNER_ID}',
      type TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
      wallet_id INTEGER NOT NULL REFERENCES wallets(id),
      to_wallet_id INTEGER REFERENCES wallets(id),
      category_id INTEGER REFERENCES categories(id),
      fee INTEGER NOT NULL DEFAULT 0, unit TEXT NOT NULL DEFAULT 'personal', date TEXT NOT NULL,
      note TEXT, payee TEXT, photo TEXT,
      source TEXT NOT NULL DEFAULT 'manual', source_ref TEXT,
      non_cash INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_source_ref ON transactions(source_ref)
      WHERE source_ref IS NOT NULL AND deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date);
    CREATE INDEX IF NOT EXISTS idx_tx_wallet ON transactions(wallet_id, date);
    CREATE TABLE IF NOT EXISTS debts (
      id INTEGER PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT '${DEFAULT_OWNER_ID}',
      person TEXT NOT NULL, direction TEXT NOT NULL, principal INTEGER NOT NULL,
      interest_rate_bp INTEGER NOT NULL DEFAULT 0, opened_date TEXT NOT NULL,
      due_date TEXT, note TEXT, archived INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'legacy');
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
    CREATE TABLE IF NOT EXISTS month_snapshots (
      month TEXT PRIMARY KEY, income INTEGER NOT NULL, expense INTEGER NOT NULL,
      debt_repay INTEGER NOT NULL DEFAULT 0, transfer INTEGER NOT NULL DEFAULT 0,
      fees INTEGER NOT NULL DEFAULT 0, net INTEGER NOT NULL,
      net_worth INTEGER NOT NULL DEFAULT 0, frozen_at INTEGER NOT NULL,
      estimated INTEGER NOT NULL DEFAULT 0);
  `;

/** v0.5.1 top-up: principal grows atomically; archived rows never touched.
 * Params: amount, note, dueDateOrNull (null keeps old), id. */
export const TOP_UP_DEBT_SQL = `
  UPDATE debts SET principal = principal + ?, note = ?,
    due_date = COALESCE(?, due_date), kind = ?
  WHERE id = ? AND archived = 0`;

/** v5 backfill: known non-expense category names (owner can re-flag in Settings). */
export const NON_EXPENSE_BACKFILL_SQL = `
  UPDATE categories SET non_expense='debt_repay'
    WHERE non_expense IS NULL AND TRIM(name)='အကြွေးဆပ်';
  UPDATE categories SET non_expense='transfer'
    WHERE non_expense IS NULL AND TRIM(name) IN ('ငွေလွဲ','အဆင်းပေး','လွှဲငွေ');
  UPDATE categories SET non_expense='debt_borrow'
    WHERE non_expense IS NULL AND TRIM(name)='အကြွေးယူ';
  UPDATE categories SET non_expense='debt_lend'
    WHERE non_expense IS NULL AND TRIM(name)='အကြွေးပေး';
  UPDATE categories SET non_expense='debt_collect'
    WHERE non_expense IS NULL AND TRIM(name)='အကြွေးရ';
  UPDATE categories SET non_expense='adjust'
    WHERE non_expense IS NULL AND TRIM(name)='လက်ကျန် ညှိ';
  UPDATE categories SET non_expense='inventory'
    WHERE non_expense IS NULL AND TRIM(name)='ကုန်ပစ္စည်း';
  UPDATE categories SET non_expense='inventory_adjust'
    WHERE non_expense IS NULL AND TRIM(name)='ကုန်ပစ္စည်း ညှိ';
`;

type Row = Record<string, unknown>;
export async function migrate(db: DbLike): Promise<void> {
  await db.execAsync(CREATE_TABLES_SQL);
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
  // v5: non-expense flag + month_snapshots (table created above).
  // Balances are derived from transactions, which this never touches.
  if (!catCols.some((c) => c.name === 'non_expense'))
    await db.execAsync('ALTER TABLE categories ADD COLUMN non_expense TEXT');
  // v6 (v0.5.5): debt origin kind + non-cash tx marker. Existing debts
  // become 'legacy' (origin unknown) — no cash/inventory/expense is
  // retroactively booked for them; balances stay exactly as derived.
  if (!txCols.some((c) => c.name === 'non_cash'))
    await db.execAsync('ALTER TABLE transactions ADD COLUMN non_cash INTEGER NOT NULL DEFAULT 0');
  if (!debtCols.some((c) => c.name === 'kind'))
    await db.execAsync("ALTER TABLE debts ADD COLUMN kind TEXT NOT NULL DEFAULT 'legacy'");
  await db.execAsync(NON_EXPENSE_BACKFILL_SQL);
  await db.runAsync(
    "INSERT INTO meta(key,value) VALUES('schema_version',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    String(SCHEMA_VERSION));
}

/**
 * SQL aggregate for one month — the summary numbers without loading rows.
 * Mirrors domain monthSummary (real expense incl. fees, split, totalOut).
 * Params: month 'YYYY-MM', unit ('all' = every unit).
 */
export const MONTH_AGGREGATE_SQL = `
  SELECT
    COALESCE(SUM(CASE WHEN t.type='income' AND c.non_expense IS NULL THEN t.amount END),0) AS income,
    COALESCE(SUM(CASE WHEN c.non_expense='debt_borrow' THEN t.amount END),0) AS debt_borrow,
    COALESCE(SUM(CASE WHEN c.non_expense='debt_lend' THEN t.amount END),0) AS debt_lend,
    COALESCE(SUM(CASE WHEN c.non_expense='debt_collect' THEN t.amount END),0) AS debt_collect,
    COALESCE(SUM(CASE WHEN c.non_expense='adjust' AND t.type='income' THEN t.amount
      WHEN c.non_expense='adjust' THEN -t.amount END),0) AS adjust_net,
    COALESCE(SUM(CASE WHEN c.non_expense='inventory' THEN t.amount END),0) AS inventory_buy,
    COALESCE(SUM(CASE WHEN c.non_expense='inventory_adjust' AND t.type='income' THEN t.amount
      WHEN c.non_expense='inventory_adjust' THEN -t.amount END),0) AS inventory_adjust_net,
    COALESCE(SUM(CASE WHEN t.non_cash=1 AND t.type='income' AND c.non_expense IS NULL
      THEN t.amount END),0) AS non_cash_income,
    COALESCE(SUM(CASE WHEN t.non_cash=1 AND t.type='expense' AND c.non_expense IS NULL
      THEN t.amount END),0) AS non_cash_expense,
    COALESCE(SUM(CASE WHEN t.type='expense' AND c.non_expense IS NULL THEN t.amount END),0)
      + COALESCE(SUM(CASE WHEN t.type='transfer' THEN t.fee END),0) AS expense,
    COALESCE(SUM(CASE WHEN t.type='expense' AND c.non_expense='debt_repay' THEN t.amount END),0) AS debt_repay,
    COALESCE(SUM(CASE WHEN t.type='expense' AND c.non_expense='transfer' THEN t.amount END),0) AS transfer,
    COALESCE(SUM(CASE WHEN t.type='transfer' THEN t.fee END),0) AS fees,
    COUNT(*) AS tx_count
  FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
  WHERE t.deleted_at IS NULL AND substr(t.date,1,7) = ?
    AND (? = 'all' OR t.unit = ?)`;
