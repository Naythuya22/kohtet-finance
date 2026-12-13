import { daySummary, normalizeDateInput, timeYangon } from '../finance';
import type { Transaction } from '../types';
const tx = (p: Partial<Transaction>): Transaction => ({ id: 1, ownerId: 'o', type: 'expense',
  amount: 1000, walletId: 1, toWalletId: null, categoryId: 1, fee: 0, unit: 'personal',
  date: '2026-12-11', note: null, payee: null, photo: null, source: 'manual',
  sourceRef: null, createdAt: 0, updatedAt: 0, deletedAt: null, ...p });
describe('daySummary', () => {
  it('sums today only, fee as expense, skips deleted', () => {
    const d = daySummary([tx({ type: 'income', amount: 5000 }), tx({ amount: 2000 }),
      tx({ type: 'transfer', amount: 9000, fee: 100, toWalletId: 2 }),
      tx({ amount: 777, date: '2026-12-10' }), tx({ amount: 888, deletedAt: 1 })],
      '2026-12-11');
    expect(d).toEqual({ date: '2026-12-11', income: 5000, expense: 2100, debtRepay: 0,
      debtBorrow: 0, debtLend: 0, debtCollect: 0, adjustNet: 0,
      inventoryBuy: 0, nonCashIncome: 0, nonCashExpense: 0,
      transfer: 0, totalOut: 2100, net: 2900, count: 3 });
  });
});
describe('normalizeDateInput', () => {
  it('accepts slash and dash', () => {
    expect(normalizeDateInput('2027/04/22')).toBe('2027-04-22');
    expect(normalizeDateInput('2027-4-2')).toBe('2027-04-02');
  });
  it('rejects unreal dates', () => {
    expect(normalizeDateInput('2027/02/30')).toBeNull();
    expect(normalizeDateInput('22/04/2027')).toBeNull();
    expect(normalizeDateInput('')).toBeNull();
  });
});
describe('timeYangon', () => {
  it('UTC+6:30 HH:MM', () => {
    expect(timeYangon(Date.UTC(2026, 11, 11, 0, 0))).toBe('06:30');
    expect(timeYangon(Date.UTC(2026, 11, 11, 9, 47))).toBe('16:17');
    expect(timeYangon(Date.UTC(2026, 11, 11, 18, 0))).toBe('00:30');
  });
});
