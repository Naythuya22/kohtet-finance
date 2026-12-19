# ကိုထက် ငွေစာရင်း (kohtet-finance)

Personal finance APK, Stage 1: income/expense, wallets, categories,
transfers+fee, monthly summary, PIN+fingerprint, auto daily local
backup snapshot + JSON export/import, in-app updater. Offline-first
Expo/SQLite, integer kyat, derived balances. Package `com.kohtet.finance`.
Data layer is multi-user-ready (`owner_id` on every record; solo UI now).

## Owner steps (first release)

1. Create GitHub repo `Naythuya22/kohtet-finance` (private recommended).
2. Create YOUR keystore once (WSL/laptop), keep file + password backed up
   in two places — losing it breaks in-place updates forever:
   ```
   keytool -genkeypair -v -keystore finance-release.keystore -alias finance -keyalg RSA -keysize 2048 -validity 10000
   base64 -w0 finance-release.keystore > keystore-base64.txt
   ```
   NEVER commit the keystore (`.gitignore` already blocks `*.keystore`).
3. Repo Settings → Secrets and variables → Actions → add 4 secrets
   (same names as nyi-launcher):
   `KEYSTORE_BASE64` (file contents), `KEYSTORE_PASSWORD`,
   `KEY_ALIAS` (= `finance`), `KEY_PASSWORD`.
4. Push + tag:
   ```
   git init && git add -A && git commit -m "Stage 1 v0.1.0"
   git remote add origin https://github.com/Naythuya22/kohtet-finance.git
   git branch -M main && git push -u origin main
   git tag v0.1.0 && git push --tags
   ```
5. GitHub Actions builds, tests, publishes Release
   (`kohtet-finance.apk` + `version.json`). Install APK on phone,
   set PIN, enter opening balances. Later updates: Settings →
   Update စစ်မည် inside the app (never uninstall).

## Develop
```
npm install
npm test          # unit tests (parser/balance/transfer/summary/updater)
npx tsc --noEmit  # typecheck
npx expo lint
```
Expo SDK 58 — read versioned docs before touching Expo APIs (AGENTS.md).
Icon is a placeholder copied from koncar; replace `assets/icon.png`.

## v0.5.0 (schema v5, snapshot v2)

- P0: `listTransactions` pages through ALL rows (was silently capped at
  1000); `aggregateMonth` SQL twin of `monthSummary`, cross-checked in
  `src/data/__tests__/schema.test.ts` (real SQLite via node:sqlite,
  v4 fixture -> v5, balance unchanged, 2500-row seed).
- Categories carry `nonExpense` (`debtRepay` | `transfer` | null).
  Migration backfills by name (အကြွေးဆပ် / ငွေလွဲ / အဆင်းပေး / လွှဲငွေ);
  owner can re-flag in Settings → အမျိုးအစားများ. Summary split:
  old expense = real expense (incl. fees) + debtRepay + transfer;
  cash net and balances unchanged.
- Snapshot schema v2: months have expense/debtRepay/transfer/totalOut
  + byNote, categories carry nonExpense, top-level `staleAfterHours: 48`.
  **ညီ parser must read BOTH v1 and v2** (v1 expense = totalOut, no
  split/byNote) and show snapshot age; past 48h it must ask to open the
  app instead of alerting on stale numbers. (ညီ tree not edited here.)
- Note groups: payee first, else note before `·`, else no-note group.
- Budget alerts 80/100%, dedupe per category+month+threshold, one
  daily noti cap (3) across nightly+weekly+budget. Budget suggestion =
  last month's real spend, saved only on confirm.
- Weekly Sun 21:00 (toggle `weekly_on`) replaces nightly that day;
  stale slot says "open the app" instead of dressing old numbers.
- Month-end freeze (`month_snapshots`, insert-only) captured on first
  open of a new month; backfill >7 days after month-end = estimated;
  later backdated edits show as edited-after-freeze, freeze unchanged.
- Business date is always Yangon (UTC+6:30) regardless of phone tz.
- Restore warns with the backup date and flags backups older than the
  current newest entry (numbers go backwards; re-import risk).

## Koncar import (future) — decisions encoded, NOT built yet

Decided (PLAN-2026-12-13): import gross freight income only
(category ကုန်ကားငွေ, `source='koncar'`, `sourceRef`=trip id, unique
index blocks double import), expenses stay manual in Finance (no
double-count), preview before import, reconciliation row Koncar trip
expenses vs Finance car expenses. Koncar v0.5.3 phone test first.
Still open before building (MISSED-REQUIREMENTS 1-5): income date =
trip-end vs cash-received date (driver holds cash until home),
driver advance (ပေးငွေ) must not double-count as income on return,
edited trips after export (trip version / correction import),
undo-import + soft-deleted sourceRef reuse, partial handover =
receivable. Also: delete export file after import, keystore off-laptop
backup confirmed, single-phone assumption, MMK only.

## v0.5.1 (debt top-up)

- Existing debt card gets "အကြွေး ထပ်ထည့်မည်": principal grows atomically
  (`TOP_UP_DEBT_SQL`, archived rows untouched), payments untouched, so
  remaining/totals/net-worth/snapshot stay derived. Settled debt reopens.
  Date+amount history appended to the note; optional new due date
  (blank keeps old). Wallet money does not move.
- New-debt form blocks a duplicate card for same person+direction+unit
  and jumps to that card's top-up form with the amount prefilled.
- No schema change (still v5), snapshot still v2.

## v0.5.2 (summary card moved)
- Month summary card (income / true expense / debt repay / transfer / net +
  explanation) moved from Home to the bottom of the Report page, below the
  CSV button. Same monthSummary numbers, respects selected month + unit.

## v0.5.3 (report tabs icon + short labels)
- Report view tabs now icon + short label (အမျိုး pie / လူ person /
  လစဉ် bars / ရက်စွဲ calendar), sample 3 chosen by owner. Full names kept
  as accessibility labels. Icons drawn with react-native-svg, no new dep.
  No schema/data change.

## v0.5.4 (label fixes)
- Cash wallet label လက်ငွေ -> ငွေသား (seed default, inbox alias/default,
  and an idempotent startup rename of the existing seeded cash wallet in
  getDb; old inbox files naming လက်ငွေ still resolve to ငွေသား).
- Summary/report remaining label ကျန် -> လက်ကျန်ငွေ (summary card, month
  insight, month-end list, chart caption, home day summary, nightly text).
  Debt-remaining ကျန် wording untouched.
- Removed the explanation paragraph under the summary card.
- Debt cash accounting: borrow/top-up books income-kind အကြွေးယူ tx into the
  selected wallet (payable up, net worth unchanged, excluded from income);
  lend/top-up books expense-kind အကြွေးပေး (receivable up, excluded from
  expense); repay အကြွေးဆပ် / collect အကြွေးရ likewise flagged
  (debtBorrow/debtLend/debtCollect nonExpense kinds, backfilled by name).
  monthSummary/daySummary/SQL aggregate/snapshot split them; summary net =
  wallet cash change. Existing data is NOT auto-backfilled (wallet/date/
  manual entries unknown — double-count risk); instead Settings ->
  လက်ကျန်ငွေ ညှိရန် previews book vs owner-counted actual cash and books
  only the difference as လက်ကျန် ညှိ (adjust flag) after confirm.

## v0.5.5 (debt type split, schema v6)
- Debt create/top-up chooses origin (owner-approved sample, toggle-sized
  segRow like ထွက်ငွေ/ဝင်ငွေ, with a before-save preview of every bucket):
  payable = ချေးငွေ ယူ (cash wallet +, payable +, net worth same) vs
  ဈေး အကြွေးဝယ် -> ဆိုင်ပစ္စည်း (inventory asset +, payable +, cash same,
  net worth same, not expense) vs သုံးဖို့ (real expense category/unit +,
  payable +, cash same, net worth down). Receivable mirror: ချေးငွေ ပေး
  (cash -, receivable +) vs အကြွေးရောင်း (real income +, receivable +,
  cash same). Repay/collect always move cash, never double-count expense.
- Schema v6: debts.kind (existing cards -> 'legacy', origin unknown, NO
  retroactive cash/inventory/expense booked; top-up of a legacy or a
  different kind -> 'mixed'), transactions.non_cash marker for credit
  rows (walletBalance skips them; monthSummary net stays cash change,
  profitNet = income - real expense; SQL aggregate mirrors).
- Inventory asset derived from flagged ကုန်ပစ္စည်း buys + signed
  ကုန်ပစ္စည်း ညှိ adjustments; in net worth, net-worth series, snapshot
  totals, report summary rows. Settings -> ကုန်ပစ္စည်း ညှိရန် counts
  actual stock value and books only the difference after confirm
  (goods sold/used leave inventory there; no COGS auto-booked).

## v0.5.6 (today summary card)
- Home ဒီနေ့ အကျဉ်းချုပ် card is now sample-2 list rows (label left,
  amount right, divider before လက်ကျန်ငွေ); အကြွေးဆပ် amount is red;
  the 21:00 notification caption line was removed. UI only, no schema/data
  change.

## v0.5.8 (clean rows + entry reorder)

- Net-worth wallet row renamed စုစုပေါင်း ငွေကျပ်; two entry-screen notes removed;
  amount input moved above save; month insight clean rows; summary card above
  month insight; (တကယ်) removed.

## v0.5.7 (net worth card rows)
- Home အသားတင် ပိုင်ဆိုင်မှု card is now one-line rows (အိတ်များ /
  ကုန်ပစ္စည်း / ရစရာ / ပေးစရာ shown negative red / အသားတင် total,
  no ကျပ် suffix, no wrap on phone). UI only, no schema/data change.

## v0.5.9 (clean one-line rows everywhere)
- Home လုပ်ငန်းအလိုက် အမြတ် cards show name + amount only; tap expands
  ဝင်ငွေ / ကုန်ကျစရိတ် / အကြွေးဆပ် / ငွေလွဲ as one-line rows (tap again
  collapses). Report လူ tab and လစဉ် month-end records, debt cards,
  budget cards, goal cards, and the debt-type 'ဒီလို ဖြစ်မယ်' preview are
  now clean one-line rows: label left, value right-aligned, no ကျပ် suffix,
  no '·' mixed lines. Green income/positive, red expense/payable/negative
  kept; amounts use numberOfLines=1 + adjustsFontSizeToFit. UI only, no
  schema/data change.
