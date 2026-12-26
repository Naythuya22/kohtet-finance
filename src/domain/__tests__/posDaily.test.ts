import { parsePosDailyJson, planPosDailyEntries, planPosUpserts } from '../posDaily';
import type { Transaction } from '../types';

const payload = (over: Record<string, unknown> = {}) => JSON.stringify({
  kind: 'pos-daily-summary', version: 1, shopKey: 'shop-1',
  shopName: 'ကိုထက် ဆိုင်', date: '2026-12-26', salesCount: 12,
  grossTotal: 150000,
  byPaymentMethod: { cash: 80000, kbzpay: 30000, wavepay: 10000, credit: 30000 },
  creditTaken: 30000, creditPaid: 5000, expenseTotal: 20000, ...over });

const tx = (p: Partial<Transaction>): Transaction => ({
  id: 1, ownerId: 'owner-1', type: 'income', amount: 80000, walletId: 1,
  toWalletId: null, categoryId: 1, fee: 0, unit: 'shop', date: '2026-12-26',
  note: null, payee: null, photo: null, source: 'pos',
  sourceRef: 'pos:shop-1:2026-12-26:income:cash',
  createdAt: 0, updatedAt: 0, deletedAt: null, ...p });

describe('parsePosDailyJson', () => {
  it('parses a valid POS day', () => {
    const r = parsePosDailyJson(payload());
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.summary.cash).toBe(80000); expect(r.summary.expense).toBe(20000); }
  });
  it('rejects other kinds, bad dates, negative and fractional amounts', () => {
    expect(parsePosDailyJson(payload({ kind: 'nyi-entry' })).ok).toBe(false);
    expect(parsePosDailyJson(payload({ date: '2026-02-30' })).ok).toBe(false);
    expect(parsePosDailyJson(payload({ expenseTotal: -1 })).ok).toBe(false);
    expect(parsePosDailyJson(payload({ creditPaid: 1.5 })).ok).toBe(false);
    expect(parsePosDailyJson('not json').ok).toBe(false);
  });
});

describe('planPosDailyEntries — cash basis, no double count', () => {
  it('books received money + credit repaid + expense; credit taken excluded', () => {
    const r = parsePosDailyJson(payload());
    if (!r.ok) throw new Error('parse');
    const entries = planPosDailyEntries(r.summary);
    const income = entries.filter((e) => e.type === 'income')
      .reduce((a, e) => a + e.amount, 0);
    // 80k cash + 30k KBZ + 10k Wave + 5k repaid; NOT the 30k credit taken,
    // NOT gross 150k (that would count credit twice when repaid).
    expect(income).toBe(125000);
    expect(entries.find((e) => e.type === 'expense')?.amount).toBe(20000);
    expect(entries.every((e) => e.sourceRef.startsWith('pos:shop-1:2026-12-26:'))).toBe(true);
  });
});

describe('planPosUpserts — re-import never duplicates', () => {
  const summary = () => {
    const r = parsePosDailyJson(payload());
    if (!r.ok) throw new Error('parse');
    return r.summary;
  };
  it('adds all parts on first import, skips zero parts', () => {
    const acts = planPosUpserts(summary(), []);
    expect(acts.filter((a) => a.action === 'add')).toHaveLength(5);
  });
  it('same file again: everything skips', () => {
    const existing = planPosDailyEntries(summary()).map((e, i) =>
      tx({ id: i + 1, amount: e.amount, type: e.type, sourceRef: e.sourceRef }));
    expect(planPosUpserts(summary(), existing)
      .every((a) => a.action === 'skip')).toBe(true);
  });
  it('corrected amount updates in place; corrected to zero deletes', () => {
    const existing = [tx({ id: 7, amount: 70000 })];
    const acts = planPosUpserts(summary(), existing);
    expect(acts[0]).toMatchObject({ action: 'update', txId: 7 });
    const zeroed = parsePosDailyJson(payload({
      byPaymentMethod: { cash: 0, kbzpay: 0, wavepay: 0, credit: 0 } }));
    if (!zeroed.ok) throw new Error('parse');
    expect(planPosUpserts(zeroed.summary, existing)[0])
      .toMatchObject({ action: 'delete', txId: 7 });
  });
  it('never matches manual/personal rows', () => {
    const manual = [tx({ id: 9, source: 'manual', unit: 'personal', amount: 1 })];
    const acts = planPosUpserts(summary(), manual);
    expect(acts[0].action).toBe('add');
  });
});
