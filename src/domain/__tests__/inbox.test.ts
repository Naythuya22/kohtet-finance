import { parseInboxJson, resolveInboxEntry } from '../inbox';
import type { Category, Wallet } from '../types';

const wallets: Wallet[] = [{ id: 1, ownerId: 'o', name: 'လက်ငွေ', type: 'cash',
  currency: 'MMK', openingBalance: 0, openingDate: '2026-12-01', archived: false,
  sort: 0, createdAt: 0 },
  { id: 2, ownerId: 'o', name: 'KPay', type: 'kpay', currency: 'MMK',
  openingBalance: 0, openingDate: '2026-12-01', archived: false, sort: 1, createdAt: 0 }];
const cats: Category[] = [
  { id: 5, ownerId: 'o', name: 'ဆီဖိုး/ခရီး', kind: 'expense', icon: null, color: null,
    budget: 0, archived: false, sort: 0, createdAt: 0 },
  { id: 6, ownerId: 'o', name: 'ဆိုင်ဝင်ငွေ', kind: 'income', icon: null, color: null,
    budget: 0, archived: false, sort: 1, createdAt: 0 },
  { id: 7, ownerId: 'o', name: 'အခြားထွက်ငွေ', kind: 'expense', icon: null, color: null,
    budget: 0, archived: false, sort: 2, createdAt: 0 }];

const good = JSON.stringify({ id: 'abc-1', kind: 'nyi-entry', version: 1,
  type: 'expense', unit: 'car', wallet: 'kpay', category: 'ဆီဖိုး/ခရီး',
  amount: 30000, note: 'ဆီ', date: '2026-12-11' });

test('parses and resolves a valid draft', () => {
  const p = parseInboxJson(good, '2026-12-11');
  expect(p.ok).toBe(true);
  if (!p.ok) return;
  expect(p.entry.walletName).toBe('KPay');
  const r = resolveInboxEntry(p.entry, wallets, cats);
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.tx).toMatchObject({ amount: 30000, walletId: 2, categoryId: 5,
    unit: 'car', source: 'nyi', sourceRef: 'nyi:abc-1' });
});

test('defaults wallet/category/date when omitted', () => {
  const p = parseInboxJson(JSON.stringify({ id: 'x1', kind: 'nyi-entry',
    type: 'expense', amount: 5000 }), '2026-12-11');
  expect(p.ok).toBe(true);
  if (!p.ok) return;
  expect(p.entry).toMatchObject({ walletName: 'လက်ငွေ',
    categoryName: 'အခြားထွက်ငွေ', date: '2026-12-11', unit: 'personal' });
});

test('rejects bad amount, type, date, kind, id', () => {
  const base = { id: 'a', kind: 'nyi-entry', type: 'expense', amount: 100 };
  for (const bad of [{ ...base, amount: 0 }, { ...base, amount: 1.5 },
    { ...base, amount: '100' }, { ...base, type: 'transfer' },
    { ...base, date: '2026-02-30' }, { ...base, kind: 'other' },
    { ...base, id: '../etc' }]) {
    expect(parseInboxJson(JSON.stringify(bad), '2026-12-11').ok).toBe(false);
  }
  expect(parseInboxJson('not json', '2026-12-11').ok).toBe(false);
});

test('unknown wallet/category and kind mismatch fail resolve', () => {
  const mk = (patch: object) => {
    const p = parseInboxJson(JSON.stringify({ id: 'a', kind: 'nyi-entry',
      type: 'expense', amount: 100, ...patch }), '2026-12-11');
    if (!p.ok) throw new Error('parse');
    return resolveInboxEntry(p.entry, wallets, cats).ok;
  };
  expect(mk({ wallet: 'မရှိအိတ်' })).toBe(false);
  expect(mk({ category: 'မရှိအမျိုး' })).toBe(false);
  expect(mk({ category: 'ဆိုင်ဝင်ငွေ' })).toBe(false); // income cat, expense entry
});
