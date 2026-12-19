import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { exportAll, replaceAll, getMeta, setMeta, SCHEMA_VERSION } from '../data/db';
import { defaultNonExpense, type Category, type Debt, type DebtPayment, type Goal, type GoalContribution, type MonthSnapshot, type Recurring, type Transaction, type Wallet } from '../domain/types';

export interface BackupPayload {
  app: 'kohtet-finance'; schemaVersion: number; exportedAt: string;
  wallets: Wallet[]; categories: Category[]; transactions: Transaction[];
  debts: Debt[]; debtPayments: DebtPayment[]; recurring: Recurring[];
  goals: Goal[]; goalContributions: GoalContribution[];
  monthSnapshots: MonthSnapshot[];
}
export function buildBackup(data: Omit<BackupPayload, 'app' | 'schemaVersion' | 'exportedAt'>): BackupPayload {
  return { app: 'kohtet-finance', schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(), ...data };
}
export function parseBackup(json: string): BackupPayload | null {
  try {
    const p = JSON.parse(json) as BackupPayload;
    if (p.app !== 'kohtet-finance' || typeof p.schemaVersion !== 'number') return null;
    if (!Array.isArray(p.wallets) || !Array.isArray(p.categories) || !Array.isArray(p.transactions)) return null;
    for (const t of p.transactions) {
      if (!Number.isSafeInteger(t.amount) || t.amount <= 0) return null;
    }
    for (const t of p.transactions) { if (!t.unit) t.unit = 'personal';
      t.nonCash = !!t.nonCash; }
    for (const c of p.categories) {
      if (typeof c.budget !== 'number') c.budget = 0;
      // Pre-v5 backup: restore the flag from the category name.
      if (!['debtRepay','transfer','debtBorrow','debtLend','debtCollect','adjust','inventory','inventoryAdjust'].includes(c.nonExpense ?? ''))
        c.nonExpense = defaultNonExpense(c.name ?? '');
    }
    if (!Array.isArray(p.debts)) p.debts = [];
    if (!Array.isArray(p.debtPayments)) p.debtPayments = [];
    if (!Array.isArray(p.recurring)) p.recurring = [];
    if (!Array.isArray(p.goals)) p.goals = [];
    if (!Array.isArray(p.goalContributions)) p.goalContributions = [];
    if (!Array.isArray(p.monthSnapshots)) p.monthSnapshots = [];
    for (const d of p.debts) { if (!d.unit) d.unit = 'personal';
      if (!['loan','tradeInventory','tradeExpense','lend','creditSale','mixed']
        .includes(d.kind ?? '')) d.kind = 'legacy'; }
    return p;
  } catch { return null; }
}
const SNAPSHOT = 'finance-auto-backup.json';
/** Auto daily local snapshot; call on app start. */
export async function maybeDailySnapshot(today: string): Promise<boolean> {
  const last = await getMeta('last_backup_date');
  if (last === today) return false;
  const payload = buildBackup(await exportAll());
  const file = new File(Paths.document, SNAPSHOT);
  if (!file.exists) file.create();
  file.write(JSON.stringify(payload));
  await setMeta('last_backup_date', today);
  await setMeta('last_backup_at', String(Date.now()));
  return true;
}
export async function exportBackupFile(): Promise<void> {
  const payload = buildBackup(await exportAll());
  const name = `kohtet-finance-backup-${payload.exportedAt.slice(0, 10)}.json`;
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create(); file.write(JSON.stringify(payload, null, 2));
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri);
}
export async function importBackupJson(json: string): Promise<boolean> {
  const payload = parseBackup(json);
  if (!payload) return false;
  // safety snapshot before replace
  const current = buildBackup(await exportAll());
  const safety = new File(Paths.document, 'finance-pre-import-backup.json');
  if (!safety.exists) safety.create();
  safety.write(JSON.stringify(current));
  await replaceAll(payload);
  return true;
}
