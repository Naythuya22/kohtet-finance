import { monthSummary, walletBalance } from '../../domain/finance';
import type { Category, Transaction, Wallet } from '../../domain/types';
import { migrate, MONTH_AGGREGATE_SQL, SCHEMA_VERSION, TOP_UP_DEBT_SQL, type DbLike } from '../schema';

// Real SQLite (node:sqlite, Node >=22.5) so migration + aggregate SQL
// actually execute. Older Node (CI was 20): skip gracefully, never fail
// the suite on a missing builtin — workflow pins Node 22 so CI runs it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let DatabaseSync: any = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  ({ DatabaseSync } = require('node:sqlite'));
} catch { DatabaseSync = null; }
const describeSqlite = DatabaseSync ? describe : describe.skip;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function adapter(db: any): DbLike {
  return {
    execAsync: async (sql: string) => { db.exec(sql); },
    getAllAsync: async <T,>(sql: string, ...params: unknown[]) =>
      db.prepare(sql).all(...params) as T[],
    runAsync: async (sql: string, ...params: unknown[]) => {
      db.prepare(sql).run(...params);
    },
  };
}
const balanceSql = `SELECT w.opening_balance
  + COALESCE(SUM(CASE WHEN t.type='income' AND t.wallet_id=w.id THEN t.amount END),0)
  - COALESCE(SUM(CASE WHEN t.type='expense' AND t.wallet_id=w.id THEN t.amount END),0)
  - COALESCE(SUM(CASE WHEN t.type='transfer' AND t.wallet_id=w.id THEN t.amount+t.fee END),0)
  + COALESCE(SUM(CASE WHEN t.type='transfer' AND t.to_wallet_id=w.id THEN t.amount END),0)
  AS bal FROM wallets w LEFT JOIN transactions t
    ON t.deleted_at IS NULL AND (t.wallet_id=w.id OR t.to_wallet_id=w.id)
  WHERE w.id=? GROUP BY w.id`;

/** v4 fixture: categories without non_expense, no month_snapshots table. */
function v4Fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO meta VALUES('schema_version','4');
    CREATE TABLE wallets (id INTEGER PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT 'owner-1',
      name TEXT NOT NULL, type TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'MMK',
      opening_balance INTEGER NOT NULL DEFAULT 0, opening_date TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL);
    CREATE TABLE categories (id INTEGER PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT 'owner-1',
      name TEXT NOT NULL, kind TEXT NOT NULL, icon TEXT, color TEXT,
      budget INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
      sort INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    CREATE TABLE transactions (id INTEGER PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT 'owner-1',
      type TEXT NOT NULL, amount INTEGER NOT NULL, wallet_id INTEGER NOT NULL,
      to_wallet_id INTEGER, category_id INTEGER, fee INTEGER NOT NULL DEFAULT 0,
      unit TEXT NOT NULL DEFAULT 'personal', date TEXT NOT NULL, note TEXT, payee TEXT,
      photo TEXT, source TEXT NOT NULL DEFAULT 'manual', source_ref TEXT,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER);
    CREATE TABLE debts (id INTEGER PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT 'owner-1',
      person TEXT NOT NULL, direction TEXT NOT NULL, principal INTEGER NOT NULL,
      interest_rate_bp INTEGER NOT NULL DEFAULT 0, opened_date TEXT NOT NULL,
      due_date TEXT, unit TEXT NOT NULL DEFAULT 'personal', note TEXT,
      archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    INSERT INTO wallets(id,name,type,opening_balance,opening_date,created_at)
      VALUES(1,'လက်ငွေ','cash',1000000,'2026-12-01',0),(2,'KPay','kpay',0,'2026-12-01',0);
    INSERT INTO categories(id,name,kind,created_at) VALUES
      (1,'အိမ်သုံး','expense',0),(2,'အကြွေးဆပ်','expense',0),
      (3,'ငွေလွဲ','expense',0),(4,'ဆိုင်ဝင်ငွေ','income',0);
    INSERT INTO transactions(id,type,amount,wallet_id,to_wallet_id,category_id,fee,date,created_at,updated_at) VALUES
      (1,'income',9000000,1,NULL,4,0,'2026-12-05',0,0),
      (2,'expense',4185000,1,NULL,1,0,'2026-12-06',0,0),
      (3,'expense',2000000,1,NULL,2,0,'2026-12-07',0,0),
      (4,'expense',1000000,1,NULL,3,0,'2026-12-08',0,0),
      (5,'transfer',500000,1,2,NULL,500,'2026-12-09',0,0),
      (6,'expense',7777,1,NULL,1,0,'2026-12-10',0,0);
    UPDATE transactions SET deleted_at=1 WHERE id=6;
  `);
  return db;
}

describeSqlite('schema v6 migration (v4 fixture)', () => {
  it('balance unchanged, flags backfilled, month_snapshots created', async () => {
    const db = v4Fixture();
    const before1 = db.prepare(balanceSql).get(1).bal;
    const before2 = db.prepare(balanceSql).get(2).bal;
    expect(before1).toBe(1000000 + 9000000 - 7185000 - 500500);
    expect(before2).toBe(500000);
    await migrate(adapter(db));
    expect(db.prepare(balanceSql).get(1).bal).toBe(before1);
    expect(db.prepare(balanceSql).get(2).bal).toBe(before2);
    const cats = db.prepare('SELECT id, non_expense FROM categories ORDER BY id').all();
    expect(cats).toEqual([
      { id: 1, non_expense: null }, { id: 2, non_expense: 'debt_repay' },
      { id: 3, non_expense: 'transfer' }, { id: 4, non_expense: null }]);
    expect(db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='month_snapshots'")
      .get()).toBeTruthy();
    expect(db.prepare("SELECT value FROM meta WHERE key='schema_version'").get().value)
      .toBe(String(SCHEMA_VERSION));
    expect(SCHEMA_VERSION).toBe(6);
    // Idempotent: migrating again changes nothing.
    await migrate(adapter(db));
    expect(db.prepare(balanceSql).get(1).bal).toBe(before1);
  });

  it('SQL aggregate matches domain monthSummary split', async () => {
    const db = v4Fixture();
    await migrate(adapter(db));
    const agg = db.prepare(MONTH_AGGREGATE_SQL).get('2026-12', 'all', 'all');
    expect(agg).toMatchObject({ income: 9000000, expense: 4185000 + 500,
      debt_repay: 2000000, transfer: 1000000, fees: 500, tx_count: 5 });
    const cats: Category[] = [
      { id: 1, ownerId: 'o', name: 'အိမ်သုံး', kind: 'expense', icon: null, color: null,
        budget: 0, archived: false, sort: 0, createdAt: 0, nonExpense: null },
      { id: 2, ownerId: 'o', name: 'အကြွေးဆပ်', kind: 'expense', icon: null, color: null,
        budget: 0, archived: false, sort: 0, createdAt: 0, nonExpense: 'debtRepay' },
      { id: 3, ownerId: 'o', name: 'ငွေလွဲ', kind: 'expense', icon: null, color: null,
        budget: 0, archived: false, sort: 0, createdAt: 0, nonExpense: 'transfer' },
    ];
    const rows = db.prepare('SELECT * FROM transactions').all() as Record<string, unknown>[];
    const txs: Transaction[] = rows.map((r) => ({ id: r.id as number, ownerId: 'o',
      type: r.type as Transaction['type'], amount: r.amount as number,
      walletId: r.wallet_id as number, toWalletId: r.to_wallet_id as number | null,
      categoryId: r.category_id as number | null, fee: r.fee as number,
      unit: 'personal', date: r.date as string, note: null, payee: null, photo: null,
      source: 'manual', sourceRef: null, createdAt: 0, updatedAt: 0,
      deletedAt: r.deleted_at as number | null }));
    const s = monthSummary(txs, '2026-12', 'all', cats);
    expect(s.income).toBe(agg.income);
    expect(s.expense).toBe(agg.expense);
    expect(s.debtRepay).toBe(agg.debt_repay);
    expect(s.transfer).toBe(agg.transfer);
    expect(s.fees).toBe(agg.fees);
    const w: Wallet = { id: 1, ownerId: 'o', name: 'လက်ငွေ', type: 'cash',
      currency: 'MMK', openingBalance: 1000000, openingDate: '2026-12-01',
      archived: false, sort: 0, createdAt: 0 };
    expect(walletBalance(w, txs)).toBe(db.prepare(balanceSql).get(1).bal);
  });

  it('v0.5.4 flags backfilled for debt cash categories, balances untouched', async () => {
    const db = v4Fixture();
    db.exec(`INSERT INTO categories(id,name,kind,created_at) VALUES
      (5,'အကြွေးရ','income',0),(6,'အကြွေးယူ','income',0),
      (7,'အကြွေးပေး','expense',0),(8,'လက်ကျန် ညှိ','income',0)`);
    const before = db.prepare(balanceSql).get(1).bal;
    await migrate(adapter(db));
    const flags = db.prepare(
      'SELECT name, non_expense FROM categories WHERE id>=5 ORDER BY id').all();
    expect(flags).toEqual([
      { name: 'အကြွေးရ', non_expense: 'debt_collect' },
      { name: 'အကြွေးယူ', non_expense: 'debt_borrow' },
      { name: 'အကြွေးပေး', non_expense: 'debt_lend' },
      { name: 'လက်ကျန် ညှိ', non_expense: 'adjust' }]);
    expect(db.prepare(balanceSql).get(1).bal).toBe(before);
    await migrate(adapter(db)); // idempotent
    expect(db.prepare(balanceSql).get(1).bal).toBe(before);
  });

  it('2500-row seed: aggregate counts every row (no 1000 truncation)', async () => {
    const db = v4Fixture();
    await migrate(adapter(db));
    const ins = db.prepare(`INSERT INTO transactions
      (type,amount,wallet_id,category_id,fee,date,created_at,updated_at)
      VALUES('expense',100,1,1,0,'2026-12-15',0,0)`);
    db.exec('BEGIN');
    for (let i = 0; i < 2500; i++) ins.run();
    db.exec('COMMIT');
    const agg = db.prepare(MONTH_AGGREGATE_SQL).get('2026-12', 'all', 'all');
    expect(agg.tx_count).toBe(2505);
    expect(agg.expense).toBe(4185000 + 500 + 250000);
    const page = db.prepare(`SELECT COUNT(*) AS n FROM (
      SELECT id FROM transactions WHERE deleted_at IS NULL
      ORDER BY date DESC, id DESC LIMIT 1000 OFFSET 2000)`).get();
    expect(page.n).toBe(505);
  });

  it('top-up SQL grows principal, keeps due date unless given, skips archived', async () => {
    const db = v4Fixture();
    await migrate(adapter(db));
    db.exec(`INSERT INTO debts(id,person,direction,principal,opened_date,due_date,note,archived,created_at)
      VALUES(1,'ကိုမျိုး','i_owe',5000000,'2026-12-01','2026-12-15','ပထမ',0,0),
             (2,'ပိတ်ပြီး','i_owe',9000,'2026-12-01',NULL,NULL,1,0)`);
    let r = db.prepare(TOP_UP_DEBT_SQL).run(1000000, 'ပထမ · 2026-12-13 ထပ် +1,000,000', null, 'mixed', 1);
    expect(r.changes).toBe(1);
    let row = db.prepare('SELECT principal,due_date,note FROM debts WHERE id=1').get();
    expect(row).toMatchObject({ principal: 6000000, due_date: '2026-12-15' });
    r = db.prepare(TOP_UP_DEBT_SQL).run(500000, row.note, '2027-01-15', 'mixed', 1);
    expect(r.changes).toBe(1);
    row = db.prepare('SELECT principal,due_date FROM debts WHERE id=1').get();
    expect(row).toMatchObject({ principal: 6500000, due_date: '2027-01-15' });
    r = db.prepare(TOP_UP_DEBT_SQL).run(1000, 'x', null, 'mixed', 2);
    expect(r.changes).toBe(0);
    expect(db.prepare('SELECT principal FROM debts WHERE id=2').get().principal).toBe(9000);
  });

  it('v6: existing debts legacy, non_cash default 0, balances untouched', async () => {
    const db = v4Fixture();
    db.exec(`INSERT INTO debts(id,person,direction,principal,opened_date,created_at)
      VALUES(1,'ဆိုင်ရှင်','i_owe',6375500,'2026-12-01',0)`);
    const before = db.prepare(balanceSql).get(1).bal;
    await migrate(adapter(db));
    const d = db.prepare('SELECT kind, principal FROM debts WHERE id=1').get();
    expect(d).toEqual({ kind: 'legacy', principal: 6375500 });
    const nc = db.prepare(
      'SELECT COUNT(*) AS n FROM transactions WHERE non_cash != 0').get();
    expect(nc.n).toBe(0);
    expect(db.prepare(balanceSql).get(1).bal).toBe(before);
    await migrate(adapter(db)); // idempotent
    expect(db.prepare('SELECT kind FROM debts WHERE id=1').get().kind).toBe('legacy');
  });

  it('v6 aggregate: inventory + non-cash credit rows split from cash net', async () => {
    const db = v4Fixture();
    await migrate(adapter(db));
    db.exec(`INSERT INTO categories(id,name,kind,created_at,non_expense) VALUES
      (5,'ကုန်ပစ္စည်း','expense',0,'inventory');
      INSERT INTO transactions(id,type,amount,wallet_id,category_id,fee,date,non_cash,created_at,updated_at) VALUES
      (10,'expense',100000,1,5,0,'2026-12-13',1,0,0),
      (11,'expense',50000,1,1,0,'2026-12-13',1,0,0),
      (12,'income',80000,1,4,0,'2026-12-13',1,0,0)`);
    const agg = db.prepare(MONTH_AGGREGATE_SQL).get('2026-12', 'all', 'all');
    expect(agg.inventory_buy).toBe(100000);
    expect(agg.non_cash_expense).toBe(50000);
    expect(agg.non_cash_income).toBe(80000);
    expect(agg.expense).toBe(4185000 + 500 + 50000);
    expect(agg.income).toBe(9000000 + 80000);
  });
});
