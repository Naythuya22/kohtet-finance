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
  it('old payload without v1.1.17 fields defaults them to 0/null', () => {
    const r = parsePosDailyJson(payload());
    if (!r.ok) throw new Error('parse');
    expect(r.summary.payablePaid).toBe(0);
    expect(r.summary.cashPurchaseTotal).toBe(0);
    expect(r.summary.loanTaken).toBe(0);
    expect(r.summary.moneyOut).toBeNull();
  });
  it('rejects invalid v1.1.17 fields when present', () => {
    expect(parsePosDailyJson(payload({ payablePaid: -1 })).ok).toBe(false);
    expect(parsePosDailyJson(payload({ moneyOut: 1.5 })).ok).toBe(false);
    expect(parsePosDailyJson(payload({ loanTaken: 'x' })).ok).toBe(false);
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

describe('planPosDailyEntries — v1.1.17 money-out split (v0.8.0)', () => {
  // expenseTotal 20k = 12k cash expense + 8k credit expense (payable).
  // moneyOut = 12k cash expense + 50k payable repaid + 30k cash purchase.
  const full = () => {
    const r = parsePosDailyJson(payload({
      expenseTotal: 20000, payablePaid: 50000, loanPaid: 20000,
      cashPurchaseTotal: 30000, loanTaken: 100000, moneyOut: 92000 }));
    if (!r.ok) throw new Error('parse');
    return planPosDailyEntries(r.summary);
  };
  it('splits cash expense / payable repaid / cash purchase, no double count', () => {
    const entries = full();
    const byRef = (part: string) =>
      entries.find((e) => e.sourceRef.endsWith(part))?.amount;
    expect(byRef(':expense')).toBe(12000);
    expect(byRef(':expense:payable-paid')).toBe(50000);
    expect(byRef(':expense:cash-purchase')).toBe(30000);
    const out = entries.filter((e) => e.type === 'expense')
      .reduce((a, e) => a + e.amount, 0);
    expect(out).toBe(92000); // = moneyOut; loanPaid not added again
  });
  it('books loan taken as income', () => {
    const entries = full();
    expect(entries.find((e) => e.sourceRef.endsWith(':income:loan-taken'))
      ?.amount).toBe(100000);
  });
  it('clamps cash expense at 0 when parts exceed moneyOut', () => {
    const r = parsePosDailyJson(payload({
      expenseTotal: 0, payablePaid: 50000, cashPurchaseTotal: 30000,
      moneyOut: 70000 }));
    if (!r.ok) throw new Error('parse');
    expect(planPosDailyEntries(r.summary)
      .find((e) => e.sourceRef.endsWith(':expense'))?.amount).toBe(0);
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
    const existing = planPosDailyEntries(summary())
      .filter((e) => e.amount > 0).map((e, i) =>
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
