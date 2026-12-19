import {
  debtRemaining, goalProgress, monthSummary, netWorth, shiftMonth, timeYangon, unitProfits, walletBalance,
} from './finance';
import { noteGroups, SNAPSHOT_STALE_HOURS } from './insights';
import type {
  Category, Debt, DebtPayment, Goal, GoalContribution, Transaction, Wallet,
} from './types';

/**
 * Read-only snapshot for the ညီ bridge (Stage 4.1).
 * Deliberately excludes: PIN/secrets, ownerId, photo paths, sourceRef,
 * soft-deleted rows, archived wallets/goals, settled debts.
 * Money stays integer kyat; balances are derived, never stored.
 */
/** v2 (v0.5.0): months carry expense/debtRepay/transfer/totalOut + byNote.
 *  ညီ parser MUST read both v1 and v2 (v1: expense = totalOut, no split). */
export const SNAPSHOT_SCHEMA_VERSION = 2;
export const SNAPSHOT_FILE_NAME = 'finance-snapshot.json';

export interface SnapshotData {
  wallets: Wallet[]; categories: Category[]; transactions: Transaction[];
  debts: Debt[]; debtPayments: DebtPayment[];
  goals: Goal[]; goalContributions: GoalContribution[];
}

export function buildSnapshot(data: SnapshotData, opts: { exportedAt: string; today: string }) {
  const { wallets, categories, transactions: txs, debts, debtPayments, goals, goalContributions } = data;
  const liveTxs = txs.filter((t) => t.deletedAt === null);
  const walletName = (id: number | null) => wallets.find((w) => w.id === id)?.name ?? null;
  const catName = (id: number | null) => categories.find((c) => c.id === id)?.name ?? null;
  const currentMonth = opts.today.slice(0, 7);
  const nw = netWorth(wallets, debts, debtPayments, txs, categories);

  return {
    app: 'kohtet-finance',
    kind: 'nyi-bridge-snapshot',
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    exportedAt: opts.exportedAt,
    // ညီ: show snapshot age in every answer; past this, ask to open the app
    // instead of alerting on stale numbers.
    staleAfterHours: SNAPSHOT_STALE_HOURS,
    currency: 'MMK',
    totals: {
      walletsTotal: nw.walletsTotal,
      inventory: nw.inventory,
      receivable: nw.receivable,
      payable: nw.payable,
      netWorth: nw.total,
    },
    wallets: wallets.filter((w) => !w.archived).map((w) => ({
      id: w.id, name: w.name, type: w.type, balance: walletBalance(w, txs),
    })),
    categories: categories.filter((c) => !c.archived).map((c) => ({
      id: c.id, name: c.name, kind: c.kind, budget: c.budget,
      nonExpense: c.nonExpense ?? null,
    })),
    months: [0, 1, 2].map((back) => {
      const month = shiftMonth(currentMonth, -back);
      const s = monthSummary(txs, month, 'all', categories);
      return {
        month, income: s.income, expense: s.expense, debtRepay: s.debtRepay,
        debtBorrow: s.debtBorrow, debtLend: s.debtLend, debtCollect: s.debtCollect,
        adjustNet: s.adjustNet, inventoryBuy: s.inventoryBuy,
        inventoryAdjustNet: s.inventoryAdjustNet,
        nonCashIncome: s.nonCashIncome, nonCashExpense: s.nonCashExpense,
        profitNet: s.profitNet,
        transfer: s.transfer, totalOut: s.totalOut, fees: s.fees, net: s.net,
        byUnit: unitProfits(txs, month, categories),
        byNote: noteGroups(txs, month, 'all', categories),
        byCategory: s.byCategory.map((r) => ({
          category: catName(r.categoryId), kind: r.kind, total: r.total,
        })),
      };
    }),
    debts: debts.filter((d) => !d.archived)
      .map((d) => {
        const remaining = debtRemaining(d, debtPayments, txs);
        return {
          id: d.id, person: d.person, direction: d.direction, unit: d.unit,
          kind: d.kind ?? 'legacy',
          principal: d.principal, paid: d.principal - remaining, remaining,
          openedDate: d.openedDate, dueDate: d.dueDate, note: d.note,
        };
      })
      .filter((d) => d.remaining > 0),
    goals: goals.filter((g) => !g.archived).map((g) => {
      const p = goalProgress(g, goalContributions);
      return {
        id: g.id, name: g.name, target: g.target, saved: p.saved,
        remaining: p.remaining, pct: p.pct, done: p.done, deadline: g.deadline,
      };
    }),
    recentTransactions: liveTxs.slice()
      .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
      .slice(0, 100)
      .map((t) => ({
        id: t.id, date: t.date, time: timeYangon(t.createdAt), type: t.type, unit: t.unit,
        wallet: walletName(t.walletId), toWallet: walletName(t.toWalletId),
        category: catName(t.categoryId), amount: t.amount, fee: t.fee,
        payee: t.payee, note: t.note, source: t.source, nonCash: !!t.nonCash,
      })),
  };
}
export type FinanceSnapshot = ReturnType<typeof buildSnapshot>;
