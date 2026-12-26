import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, AppState, BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch,
  Text, TextInput, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import Constants from 'expo-constants';
import Svg, { Circle, Path, Polyline, Rect } from 'react-native-svg';
import {
  addCategory, addDebt, addDebtPayment, addGoal, addGoalContribution, addRecurring, addTransaction, addWallet,
  archiveCategory, archiveDebt, archiveGoal, archiveWallet, deleteRecurring,
  getMeta, listCategories, listDebtPayments, listDebts, listRecurring, listSourceRefs,
  insertMonthSnapshots, listGoalContributions, listGoals, listMonthSnapshots, listTransactions, listWallets,
  setCategoryBudget, setCategoryNonExpense, setMeta, setRecurringActive,
  softDeleteTransaction, topUpDebt, undoDeleteTransaction, updateTransactionAmount,
} from './src/data/db';
import {
  budgetRows, buildCsv, compareCategories, dailyTotals, debtRemaining, debtTotals, dueRecurring, goalProgress,
  debtDirectionForCategory, findDuplicate, monthSummary, monthlySeries,
  findExistingDebt, monthInsight, netWorth, netWorthSeries, parseDebtNoteHistory,
  planDebtTopUp, planEntryDebtPayment,
  shiftMonth, todayYangon, unitProfits,
  daySummary, debtCashTx, debtEntryPreview, debtEntryTx, DEBT_KIND_LABEL,
  inventoryTotal, nextDebtKind, normalizeDateInput, planCashAdjustment, timeYangon,
  type DebtEntryKind,
  validateTx, walletBalance, weaknesses,
} from './src/domain/finance';
import { formatKyat, lakhLabel, parseAmount } from './src/domain/money';
import {
  DEFAULT_OWNER_ID, type Category, type Debt, type DebtDirection, type DebtKind, type DebtPayment,
  type Goal, type GoalContribution, type Recurring, type Transaction, type TxType, type Unit, type UnitFilter, type Wallet,
} from './src/domain/types';
import { hasPin, setPin, tryBiometric, verifyPin } from './src/services/auth';
import { exportBackupFile, importBackupJson, maybeDailySnapshot, parseBackup } from './src/services/backup';
import {
  budgetSuggestions, monthEndRows, noteGroups, planFreezeCapture, restoreInfo, snapshotAge,
} from './src/domain/insights';
import { defaultNonExpense, type MonthSnapshot } from './src/domain/types';
import {
  bridgeDirLabel, deleteBridgeInboxFile, exportSnapshotToBridge, getBridgeState,
  pickBridgeDirectory, readBridgeInbox, scheduleBridgeAutoExport, setBridgeAuto,
  type InboxFile,
} from './src/services/bridge';
import { inboxSourceRef, parseDeleteJson, parseInboxJson, resolveDeleteRequest, resolveInboxEntry } from './src/domain/inbox';
import {
  parsePosDailyJson, planPosUpserts, posEntryTx, type PosDailySummary,
} from './src/domain/posDaily';
import { groupPairCode, isValidPairCode, maskPairCode, normalizePairCode } from './src/domain/pairCode';
import {
  clearPosPairCode, fetchPosCloudSummaries, getPosCloudState,
  recordPosCloudResult, savePosPairCode,
} from './src/services/posCloud';
import { checkForUpdate } from './src/services/updater';
import { cancelNightlySummary, checkBudgetAlerts, scheduleNightlySummary } from './src/services/nightly';
import { downloadAndInstall } from './src/services/updateDownload';

const VERSION = Constants.expoConfig?.version ?? '0.3.1';
const DEFAULT_WALLETS = [
  { name: 'ငွေသား', type: 'cash' as const }, { name: 'KPay', type: 'kpay' as const },
  { name: 'Wave', type: 'wave' as const }, { name: 'ဘဏ်', type: 'bank' as const }];
const DEFAULT_CATS: { name: string; kind: 'income' | 'expense' }[] = [
  { name: 'ဆိုင်ဝင်ငွေ', kind: 'income' }, { name: 'ကုန်ကားငွေ', kind: 'income' },
  { name: 'အခြားဝင်ငွေ', kind: 'income' }, { name: 'အကြွေးရ', kind: 'income' },
  { name: 'အိမ်သုံး', kind: 'expense' }, { name: 'မနက်ဈေးဖိုး', kind: 'expense' },
  { name: 'စားစရိတ်', kind: 'expense' }, { name: 'ဆီဖိုး/ခရီး', kind: 'expense' },
  { name: 'ဆိုင်ရင်းနှီး', kind: 'expense' }, { name: 'အကြွေးဆပ်', kind: 'expense' },
  { name: 'ငွေလွဲ', kind: 'expense' },
  { name: 'လှူဒါန်း', kind: 'expense' }, { name: 'အခြားထွက်ငွေ', kind: 'expense' }];
const UNITS: { key: UnitFilter; label: string }[] = [
  { key: 'shop', label: 'ဆိုင်' }, { key: 'car', label: 'ကား' }, { key: 'all', label: 'အားလုံး' }];
const UNIT_LABEL: Record<Unit, string> = { shop: 'ဆိုင်', car: 'ကား', personal: 'ကိုယ်ပိုင်' };
const MONTH_MY = ['ဇန်နဝါရီ', 'ဖေဖော်ဝါရီ', 'မတ်', 'ဧပြီ', 'မေ', 'ဇွန်',
  'ဇူလိုင်', 'သြဂုတ်', 'စက်တင်ဘာ', 'အောက်တိုဘာ', 'နိုဝင်ဘာ', 'ဒီဇင်ဘာ'];
async function ensureFlagCategory(cats: Category[], name: string,
  kind: 'income' | 'expense', flag: Category['nonExpense']): Promise<number> {
  const found = cats.find((c) => c.name === name && !c.archived);
  if (found) {
    if (found.nonExpense !== flag) await setCategoryNonExpense(found.id, flag);
    return found.id;
  }
  return addCategory({ ownerId: DEFAULT_OWNER_ID, name, kind, icon: null, color: null,
    budget: 0, archived: false, sort: cats.length, nonExpense: flag });
}
// v0.6.0/v0.7.0 POS daily upsert, shared by the bridge-inbox file
// import and the POS cloud auto sync: same planPosUpserts +
// sourceRef (pos:shopKey:date:part), so a day arriving by both
// routes updates in place and never duplicates. Shop unit only;
// personal/car rows are never matched or touched. ws/cs/allTxs are
// mutated in place so a batch sees its own earlier writes.
// Returns true when the day actually changed something.
async function applyPosSummary(summary: PosDailySummary, ws: Wallet[],
    cs: Category[], allTxs: Transaction[]): Promise<boolean> {
  let changed = false;
  for (const a of planPosUpserts(summary, allTxs)) {
    if (a.action === 'skip') continue;
    changed = true;
    if (a.action === 'delete') {
      await softDeleteTransaction(a.txId);
      const t = allTxs.find((x) => x.id === a.txId);
      if (t) t.deletedAt = Date.now();
      continue;
    }
    if (a.action === 'update') {
      await updateTransactionAmount(a.txId, a.entry.amount);
      const t = allTxs.find((x) => x.id === a.txId);
      if (t) t.amount = a.entry.amount;
      continue;
    }
    const wallet = ws.find((w) => !w.archived &&
      w.name.toLowerCase() === a.entry.walletName.toLowerCase());
    if (!wallet) throw new Error('wallet');
    let cat = cs.find((c) => !c.archived && c.kind === a.entry.type &&
      c.name === a.entry.categoryName);
    if (!cat) {
      const cid = await addCategory({ ownerId: DEFAULT_OWNER_ID,
        name: a.entry.categoryName, kind: a.entry.type, icon: null,
        color: null, budget: 0, archived: false, sort: cs.length,
        nonExpense: null });
      cat = { id: cid, ownerId: DEFAULT_OWNER_ID, name: a.entry.categoryName,
        kind: a.entry.type, icon: null, color: null, budget: 0,
        archived: false, sort: cs.length, createdAt: Date.now(),
        nonExpense: null };
      cs.push(cat);
    }
    const txId = await addTransaction(posEntryTx(a.entry,
      summary.date, wallet.id, cat.id));
    allTxs.push({ ...posEntryTx(a.entry, summary.date,
      wallet.id, cat.id), id: txId, createdAt: Date.now(),
      updatedAt: Date.now(), deletedAt: null });
  }
  return changed;
}

const monthLabel = (m: string) => `${MONTH_MY[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

// One clean line: label left, value right-aligned on the same line (v0.5.9).
function CleanRow({ s, label, value, color, bold, wrap }:
  { s: Styles; label: string; value: string; color?: string;
    bold?: boolean; wrap?: boolean }) {
  return (<View style={s.cleanRow}>
    <Text style={s.cleanLabel} numberOfLines={1}>{label}</Text>
    <Text numberOfLines={wrap ? undefined : 1} adjustsFontSizeToFit={!wrap}
      style={[s.cleanValue, { fontWeight: bold ? '800' : '600',
        ...(color ? { color } : {}) },
        wrap && { flexShrink: 1, maxWidth: '68%' }]}>{value}</Text>
  </View>);
}

// Debt history rows (v0.5.10): one entry per row, latest 3 first.
function DebtNoteHistory({ s, note, expanded, onToggle }:
  { s: Styles; note: string; expanded: boolean; onToggle: () => void }) {
  const entries = parseDebtNoteHistory(note);
  if (entries.length === 0) return null;
  if (!entries.some((e) => e.amount !== null))
    return <CleanRow s={s} label="မှတ်ချက်" value={note} wrap />;
  const rows = [...entries].reverse();
  const shown = expanded ? rows : rows.slice(0, 3);
  const older = rows.length - 3;
  return (<View style={{ gap: 2 }}>
    <Text style={s.cleanLabel}>မှတ်တမ်း</Text>
    {shown.map((e, i) => (
      <View key={`${e.raw}-${i}`} style={s.noteRow}>
        <View style={{ flex: 1 }}>
          <Text style={s.cleanLabel}>{e.date ?? e.label}</Text>
          {e.date !== null && <Text style={s.dim}>{e.label}</Text>}
        </View>
        {e.amount !== null &&
          <Text style={[s.cleanValue, { fontWeight: '700' }]}>
            +{formatKyat(e.amount)}</Text>}
      </View>))}
    {older > 0 && (
      <Pressable style={s.noteMore} onPress={onToggle}>
        <Text style={s.noteMoreText}>{expanded
          ? 'အတိုချုံး ပြန်ပြမယ်'
          : `အရင်မှတ်တမ်း ${older} ခု ထပ်ကြည့်မယ်`}</Text>
      </Pressable>)}
  </View>);
}

interface Theme {
  dark: boolean; bg: string; card: string; border: string; green: string;
  green2: string; red: string; text: string; muted: string; donut: string[];
  donutIncome: string[]; donutExpense: string[];
}
const DARK: Theme = { dark: true, bg: '#0B1210', card: '#131E1A', border: '#24382F',
  green: '#2FA36B', green2: '#4CC38A', red: '#E06C60', text: '#EDF5F0', muted: '#93A89B',
  donut: ['#2FA36B', '#D95F52', '#7E97B8', '#D3BE93', '#B98F96', '#8A9A8B', '#C98A5E', '#7E7FB8', '#5FA8A0', '#C2A15C'],
  donutIncome: ['#2FA36B', '#D95F52', '#7E97B8', '#D3BE93', '#B98F96', '#8A9A8B', '#C98A5E', '#7E7FB8', '#5FA8A0', '#C2A15C'],
  donutExpense: ['#2FA36B', '#D95F52', '#7E97B8', '#D3BE93', '#B98F96', '#8A9A8B', '#C98A5E', '#7E7FB8', '#5FA8A0', '#C2A15C'] };
const LIGHT: Theme = { dark: false, bg: '#F4F7F4', card: '#FFFFFF', border: '#DCE6DE',
  green: '#1E8A57', green2: '#177A4C', red: '#C94F42', text: '#14231B', muted: '#5C7064',
  donut: ['#1E8A57', '#C94F42', '#5E7A9A', '#B89B5E', '#A87A82', '#6E8471', '#B0713F', '#6668A8', '#3E8A80', '#A8893F'],
  donutIncome: ['#1E8A57', '#C94F42', '#5E7A9A', '#B89B5E', '#A87A82', '#6E8471', '#B0713F', '#6668A8', '#3E8A80', '#A8893F'],
  donutExpense: ['#1E8A57', '#C94F42', '#5E7A9A', '#B89B5E', '#A87A82', '#6E8471', '#B0713F', '#6668A8', '#3E8A80', '#A8893F'] };

type Tab = 'home' | 'list' | 'add' | 'report' | 'settings';
type Overlay = 'debts' | 'budget' | 'recurring' | 'networth' | 'goals' | null;
interface Ctx {
  th: Theme; wallets: Wallet[]; cats: Category[]; txs: Transaction[];
  debts: Debt[]; payments: DebtPayment[]; recurring: Recurring[];
  goals: Goal[]; contributions: GoalContribution[]; monthSnapshots: MonthSnapshot[];
  openScreen: (o: Overlay) => void;
  month: string; setMonth: (m: string) => void; unit: UnitFilter;
  setUnit: (u: UnitFilter) => void; reload: () => Promise<void>;
  goList: (catId: number | null) => void;
}

export default function App() {
  const [locked, setLocked] = useState(true);
  const [pinInput, setPinInput] = useState('');
  const [pinExists, setPinExists] = useState<boolean | null>(null);
  const [tab, setTab] = useState<Tab>('home');
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [txs, setTxs] = useState<Transaction[]>([]);
  const [debts, setDebts] = useState<Debt[]>([]);
  const [payments, setPayments] = useState<DebtPayment[]>([]);
  const [recurring, setRecurring] = useState<Recurring[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [contributions, setContributions] = useState<GoalContribution[]>([]);
  const [monthSnapshots, setMonthSnapshots] = useState<MonthSnapshot[]>([]);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [setupDone, setSetupDone] = useState<boolean | null>(null);
  const [openings, setOpenings] = useState<string[]>(DEFAULT_WALLETS.map(() => '0'));
  const [msg, setMsg] = useState('');
  const [dark, setDark] = useState(true);
  const [month, setMonth] = useState(todayYangon().slice(0, 7));
  const [unit, setUnit] = useState<UnitFilter>('all');
  const [listCat, setListCat] = useState<number | null>(null);
  const [bioOn, setBioOn] = useState(true);
  const [pending, setPending] = useState<InboxFile[]>([]);
  const [pendingBusy, setPendingBusy] = useState(false);
  const [nyiNotice, setNyiNotice] = useState(0);
  const [nyiDeleted, setNyiDeleted] = useState(0);
  const [posNotice, setPosNotice] = useState(0);
  const th = dark ? DARK : LIGHT;
  const s = useMemo(() => makeStyles(th), [th]);

  const reload = useCallback(async () => {
    const [w, c, t, d, pay, rec, g, gc, ms] = await Promise.all([listWallets(), listCategories(),
      listTransactions(), listDebts(), listDebtPayments(), listRecurring(),
      listGoals(), listGoalContributions(), listMonthSnapshots()]);
    setWallets(w); setCats(c); setTxs(t); setDebts(d); setPayments(pay); setRecurring(rec);
    setGoals(g); setContributions(gc); setMonthSnapshots(ms);
  }, []);

  useEffect(() => { (async () => {
    setPinExists(await hasPin());
    const done = (await getMeta('setup_done')) === '1';
    setSetupDone(done);
    setDark((await getMeta('theme')) !== 'light');
    setBioOn((await getMeta('biometric')) !== '0');
    await reload();
    if (done) {
      const c = await listCategories();
      if (!c.some((x) => x.name === 'မနက်ဈေးဖိုး')) {
        await addCategory({ ownerId: DEFAULT_OWNER_ID, name: 'မနက်ဈေးဖိုး', kind: 'expense',
          icon: null, color: null, budget: 0, archived: false, sort: c.length, nonExpense: null });
      }
      if (!c.some((x) => x.name === 'အကြွေးရ')) {
        await addCategory({ ownerId: DEFAULT_OWNER_ID, name: 'အကြွေးရ', kind: 'income',
          icon: null, color: null, budget: 0, archived: false, sort: c.length + 1, nonExpense: null });
      }
      if (!c.some((x) => x.name === 'ငွေလွဲ')) {
        await addCategory({ ownerId: DEFAULT_OWNER_ID, name: 'ငွေလွဲ', kind: 'expense',
          icon: null, color: null, budget: 0, archived: false, sort: c.length + 2,
          nonExpense: 'transfer' });
      }
      // Recurring: generate due entries once per month (idempotent source_ref).
      const due = dueRecurring(await listRecurring(), await listSourceRefs(), todayYangon());
      for (const { rec, date, ref } of due) {
        await addTransaction({ ownerId: DEFAULT_OWNER_ID, type: rec.type, amount: rec.amount,
          walletId: rec.walletId, toWalletId: null, categoryId: rec.categoryId, fee: 0,
          unit: rec.unit, date, note: rec.note, payee: null, photo: null,
          source: 'recurring', sourceRef: ref }).catch(() => undefined);
      }
      await reload();
      // v0.5.0: freeze completed months (insert-only; backfill = estimated).
      const [fw, fc, ft, fd, fp, fms] = await Promise.all([listWallets(), listCategories(),
        listTransactions(), listDebts(), listDebtPayments(), listMonthSnapshots()]);
      const freezes = planFreezeCapture({ wallets: fw, categories: fc, transactions: ft,
        debts: fd, debtPayments: fp, monthSnapshots: fms }, todayYangon(), Date.now());
      if (freezes.length) { await insertMonthSnapshots(freezes); await reload(); }
    }
    maybeDailySnapshot(todayYangon()).catch(() => undefined);
  })(); }, [reload]);

  const navRef = useRef({ overlay, tab, locked });
  navRef.current = { overlay, tab, locked };
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const nav = navRef.current;
      if (nav.overlay) { setOverlay(null); return true; }
      if (!nav.locked && nav.tab !== 'home') { setTab('home'); return true; }
      Alert.alert('App ပိတ်မလား', '', [
        { text: 'မပိတ်ပါ' },
        { text: 'ပိတ်မည်', onPress: () => BackHandler.exitApp() }]);
      return true;
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (pinExists && locked && bioOn) tryBiometric().then((ok) => { if (ok) setLocked(false); });
  }, [pinExists, locked, bioOn]);

  // v0.7.0 POS auto sync: fetch cloud summaries for the saved pair
  // code and apply them through applyPosSummary. Runs on unlock
  // (notice card) and manually from Settings (message there). The
  // busy ref keeps unlock + manual sync from racing each other.
  const posCloudBusyRef = useRef(false);
  const syncPosCloud = useCallback(async (codeOverride?: string,
      opts?: { notice?: boolean; force?: boolean }):
      Promise<{ ok: boolean; message: string; changedDays: number }> => {
    if (posCloudBusyRef.current)
      return { ok: false, message: 'sync လုပ်နေပါတယ် — ခဏ စောင့်ပါ', changedDays: 0 };
    const code = codeOverride ?? (await getPosCloudState()).code;
    if (!code)
      return { ok: false, message: 'ကုဒ် မထည့်ရသေးပါ', changedDays: 0 };
    posCloudBusyRef.current = true;
    try {
      // force (manual Settings sync / code save) bypasses the
      // lastPushAt stamp skip; unlock/poll/foreground stay unforced
      // so an unchanged stamp costs one parent read, no daily fetch.
      const r = await fetchPosCloudSummaries(code, { force: opts?.force });
      if (!r.ok) {
        await recordPosCloudResult(r.error).catch(() => undefined);
        return { ok: false, message: r.error, changedDays: 0 };
      }
      const [ws, cs, allTxs] = await Promise.all(
        [listWallets(), listCategories(), listTransactions()]);
      let changedDays = 0;
      for (const summary of r.summaries) {
        if (await applyPosSummary(summary, ws, cs, allTxs)) changedDays++;
      }
      const message = changedDays > 0
        ? `POS အကျဉ်းချုပ် ${changedDays} ရက် ဝင်ပြီ`
        : 'အသစ် မရှိပါ — အကုန် ဝင်ပြီးသားပါ';
      await recordPosCloudResult(message).catch(() => undefined);
      if (changedDays > 0) {
        await reload(); scheduleBridgeAutoExport(); scheduleNightlySummary();
        if (opts?.notice) setPosNotice(changedDays);
      }
      return { ok: true, message, changedDays };
    } catch {
      const message = 'သိမ်းမရပါ — နောက်မှ ပြန် စမ်းပါ';
      await recordPosCloudResult(message).catch(() => undefined);
      return { ok: false, message, changedDays: 0 };
    } finally {
      posCloudBusyRef.current = false;
    }
  }, [reload]);

  // ညီ bridge auto-export once per app open, after unlock (never while locked).
  const bridgeOpenedRef = useRef(false);
  useEffect(() => {
    if (!locked && setupDone && !bridgeOpenedRef.current) {
      bridgeOpenedRef.current = true;
      setMeta('last_open_at', String(Date.now())).catch(() => undefined);
      scheduleBridgeAutoExport();
      scheduleNightlySummary();
      // v0.4.3: ညီ drafts auto-accept (owner trust decision); source=nyi
      // signature + one-tap delete in list. Invalid files stay for reject.
      (async () => {
        const [files, refs, ws, cs, allTxs] = await Promise.all([readBridgeInbox(),
          listSourceRefs(), listWallets(), listCategories(), listTransactions()]);
        const bad: InboxFile[] = [];
        let accepted = 0; let deleted = 0; let posDays = 0;
        for (const f of files) {
          // v0.6.0 POS daily summary: auto-import, upsert by sourceRef
          // (re-export corrects in place, never duplicates). Shop unit
          // only; personal/car rows are never matched or touched.
          const pos = parsePosDailyJson(f.text);
          if (pos.ok) {
            try {
              await applyPosSummary(pos.summary, ws, cs, allTxs);
              await deleteBridgeInboxFile(f.uri); posDays++;
            } catch { bad.push(f); }
            continue;
          }
          // v0.4.4 delete request: only ညီ's own entry (signature+amount).
          const del = parseDeleteJson(f.text);
          if (del.ok) {
            const target = resolveDeleteRequest(del.req, allTxs);
            if (target.ok) {
              await softDeleteTransaction(target.tx.id);
              target.tx.deletedAt = Date.now(); deleted++;
            }
            await deleteBridgeInboxFile(f.uri); continue;
          }
          const parsed = parseInboxJson(f.text, todayYangon());
          if (parsed.ok && refs.has(inboxSourceRef(parsed.entry.id))) {
            await deleteBridgeInboxFile(f.uri); continue;
          }
          const resolved = parsed.ok ? resolveInboxEntry(parsed.entry, ws, cs) : null;
          if (resolved?.ok) {
            await addTransaction(resolved.tx);
            refs.add(inboxSourceRef(parsed.ok ? parsed.entry.id : ''));
            await deleteBridgeInboxFile(f.uri);
            accepted++;
          } else bad.push(f);
        }
        if (accepted || deleted || posDays) {
          await reload(); scheduleBridgeAutoExport(); scheduleNightlySummary();
          if (posDays) setPosNotice(posDays);
          if (accepted) setNyiNotice(accepted);
          if (deleted) setNyiDeleted(deleted);
        }
        if (bad.length) setPending(bad);
        // v0.7.0 POS auto sync on unlock, after the inbox pass so the
        // two import routes never race the same sourceRef. No saved
        // code = immediate no-op; failures stay silent here and show
        // as the last-sync result in Settings.
        await syncPosCloud(undefined, { notice: true }).catch(() => undefined);
      })().catch(() => undefined);
    }
  }, [locked, setupDone, reload, syncPosCloud]);

  // v0.7.1: POS entry auto-sync — while Finance stays open and
  // unlocked, re-check the cloud every 45s and on every return
  // to foreground, so a sale/expense just entered in POS lands
  // here without reopening the app. No pair code = syncPosCloud
  // no-ops; unchanged days show no notice (changedDays gate), and an
  // unchanged lastPushAt stamp skips the daily fetch entirely, so
  // each poll bills one parent read until POS pushes again.
  useEffect(() => {
    if (locked || !setupDone) return;
    const timer = setInterval(() => {
      void syncPosCloud(undefined, { notice: true }).catch(() => undefined);
    }, 45000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active')
        void syncPosCloud(undefined, { notice: true }).catch(() => undefined);
    });
    return () => { clearInterval(timer); sub.remove(); };
  }, [locked, setupDone, syncPosCloud]);

  async function submitPin() {
    if (!/^\d{4,6}$/.test(pinInput)) { setMsg('PIN ၄–၆ လုံး ရိုက်ပါ'); return; }
    if (!pinExists) { await setPin(pinInput); setPinExists(true); setLocked(false); }
    else if (await verifyPin(pinInput)) setLocked(false);
    else setMsg('PIN မှားနေပါတယ်');
    setPinInput('');
  }
  async function finishSetup() {
    const today = todayYangon();
    for (let i = 0; i < DEFAULT_WALLETS.length; i++) {
      const amt = openings[i].trim() === '0' ? 0 : parseAmount(openings[i]);
      if (amt === null) { setMsg(`${DEFAULT_WALLETS[i].name} ပမာဏ မှားနေပါတယ်`); return; }
      await addWallet({ ownerId: DEFAULT_OWNER_ID, name: DEFAULT_WALLETS[i].name,
        type: DEFAULT_WALLETS[i].type, currency: 'MMK', openingBalance: amt,
        openingDate: today, archived: false, sort: i });
    }
    for (let i = 0; i < DEFAULT_CATS.length; i++) {
      await addCategory({ ownerId: DEFAULT_OWNER_ID, name: DEFAULT_CATS[i].name,
        kind: DEFAULT_CATS[i].kind, icon: null, color: null, budget: 0, archived: false, sort: i,
        nonExpense: defaultNonExpense(DEFAULT_CATS[i].name) });
    }
    await setMeta('setup_done', '1'); setSetupDone(true); await reload();
  }

  if (pinExists === null || setupDone === null) {
    return <View style={[s.center, { backgroundColor: th.bg }]}>
      <Text style={{ color: th.text }}>ခဏ စောင့်ပါ…</Text></View>;
  }
  if (locked) {
    return (<View style={[s.center, { backgroundColor: th.bg }]}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <Text style={s.title}>ကိုထက် ငွေစာရင်း</Text>
      <Text style={{ color: th.muted }}>{pinExists ? 'PIN ရိုက်ပါ' : 'PIN အသစ် သတ်မှတ်ပါ (၄–၆ လုံး)'}</Text>
      <TextInput style={s.pin} value={pinInput} onChangeText={setPinInput}
        keyboardType="number-pad" secureTextEntry maxLength={6} placeholderTextColor={th.muted} />
      {!!msg && <Text style={s.err}>{msg}</Text>}
      <Pressable style={s.btn} onPress={submitPin}><Text style={s.btnText}>ဖွင့်မည်</Text></Pressable>
    </View>);
  }
  if (!setupDone) {
    return (<ScrollView style={{ backgroundColor: th.bg }} contentContainerStyle={s.pad}>
      <Text style={s.title}>အစလက်ကျန် ထည့်ပါ</Text>
      <Text style={{ color: th.muted }}>ဒီနေ့ အိတ်တစ်ခုချင်းမှာ ငွေ ဘယ်လောက် ရှိလဲ ထည့်ပါ (မရှိရင် 0)</Text>
      {DEFAULT_WALLETS.map((w, i) => (
        <View key={w.name}>
          <Text style={s.label}>{w.name}</Text>
          <TextInput style={s.input} value={openings[i]} keyboardType="number-pad"
            onChangeText={(v) => setOpenings(openings.map((o, j) => (j === i ? v : o)))} />
        </View>))}
      {!!msg && <Text style={s.err}>{msg}</Text>}
      <Pressable style={s.btn} onPress={finishSetup}><Text style={s.btnText}>စတင်မည်</Text></Pressable>
    </ScrollView>);
  }

  const ctx: Ctx = { th, wallets, cats, txs, debts, payments, recurring, goals, contributions, monthSnapshots,
    openScreen: setOverlay, month, setMonth, unit, setUnit, reload,
    goList: (catId) => { setListCat(catId); setTab('list'); } };
  const tabs: { key: Tab; label: string; icon: string }[] = [
    { key: 'home', label: 'ပင်မ', icon: '⌂' }, { key: 'list', label: 'စာရင်း', icon: '☰' },
    { key: 'add', label: 'ထည့်ရန်', icon: '+' }, { key: 'report', label: 'အစီရင်ခံ', icon: '◔' },
    { key: 'settings', label: 'ဆက်တင်', icon: '⚙' }];

  return (<View style={[s.flex, { backgroundColor: th.bg }]}>
    <StatusBar style={dark ? 'light' : 'dark'} />
    <View style={s.flex}>
      {overlay === 'debts' ? <DebtsScreen ctx={ctx} s={s} />
      : overlay === 'budget' ? <BudgetScreen ctx={ctx} s={s} />
      : overlay === 'recurring' ? <RecurringScreen ctx={ctx} s={s} />
      : overlay === 'networth' ? <NetWorthScreen ctx={ctx} s={s} />
      : overlay === 'goals' ? <GoalsScreen ctx={ctx} s={s} />
      : (<>
      {tab === 'home' && <Home ctx={ctx} s={s} />}
      {tab === 'list' && <ListScreen ctx={ctx} s={s} catFilter={listCat}
        clearCat={() => setListCat(null)} />}
      {tab === 'add' && <AddScreen ctx={ctx} s={s} onDone={async () => {
        await reload(); setTab('home'); scheduleBridgeAutoExport(); scheduleNightlySummary();
      }} />}
      {tab === 'report' && <Report ctx={ctx} s={s} />}
      {tab === 'settings' && <Settings ctx={ctx} s={s} dark={dark} bioOn={bioOn}
        syncPosCloud={syncPosCloud}
        setDark={async (d) => { setDark(d); await setMeta('theme', d ? 'dark' : 'light'); }}
        setBio={async (b) => { setBioOn(b); await setMeta('biometric', b ? '1' : '0'); }} />}
      </>)}
    </View>
    {pending.length > 0 && (() => {
      const f = pending[0];
      const parsed = parseInboxJson(f.text, todayYangon());
      const resolved = parsed.ok ? resolveInboxEntry(parsed.entry, wallets, cats) : null;
      const err = !parsed.ok ? parsed.error : resolved && !resolved.ok ? resolved.error : null;
      const e = parsed.ok ? parsed.entry : null;
      const next = async () => { setPending(pending.slice(1)); };
      const accept = async () => {
        if (!resolved?.ok || pendingBusy) return;
        setPendingBusy(true);
        try {
          await addTransaction(resolved.tx);
          await deleteBridgeInboxFile(f.uri);
          await reload(); scheduleBridgeAutoExport(); await next();
        } catch { Alert.alert('သိမ်းမရပါ', 'နောက်တစ်ခါ စမ်းပါ'); }
        setPendingBusy(false);
      };
      const reject = async () => {
        if (pendingBusy) return;
        setPendingBusy(true);
        await deleteBridgeInboxFile(f.uri); await next(); setPendingBusy(false);
      };
      return (<View style={s.pendingWrap}><View style={s.card}>
        <Text style={s.h2}>ညီ ပို့တာ ထည့်မရတဲ့ ဖိုင် ({pending.length} ခု)</Text>
        {e ? (<>
          <Text style={[s.bigNum2, { color: e.type === 'income' ? th.green2 : th.red }]}>
            {e.type === 'income' ? '+' : '−'}{formatKyat(e.amount)} ကျပ်</Text>
          <Text style={s.rowText}>{e.type === 'income' ? 'ဝင်ငွေ' : 'ထွက်ငွေ'} · {UNIT_LABEL[e.unit]} · {e.walletName} · {e.categoryName}</Text>
          <Text style={s.dim}>{e.date}{e.note ? ` · ${e.note}` : ''}</Text>
        </>) : <Text style={s.dim}>{f.name}</Text>}
        {!!err && <Text style={s.err}>{err} — ပယ်လို့ပဲ ရပါတယ်</Text>}
        <View style={s.row3}>
          <Pressable style={[s.btn, { flex: 1, backgroundColor: th.red }]} onPress={reject}>
            <Text style={s.btnText}>ပယ်မည်</Text></Pressable>
          {!err && <Pressable style={[s.btn, { flex: 1 }]} onPress={accept}>
            <Text style={s.btnText}>လက်ခံပြီး သိမ်းမည်</Text></Pressable>}
        </View>
      </View></View>);
    })()}
    {nyiNotice > 0 && (<View style={s.pendingWrap}><View style={s.card}>
      <Text style={s.rowText}>ညီ ထည့်တဲ့ စာရင်း {nyiNotice} ခု ဝင်ပြီ — စာရင်းထဲမှာ
        "ညီ ထည့်တာ" လက်မှတ်နဲ့ ပြထားတယ်၊ မှားရင် ဖျက်လို့ရတယ်</Text>
      <View style={s.row3}>
        <Pressable style={[s.btn, { flex: 1 }]} onPress={() => setNyiNotice(0)}>
          <Text style={s.btnText}>ရပြီ</Text></Pressable>
        <Pressable style={[s.btn, { flex: 1 }]}
          onPress={() => { setNyiNotice(0); setOverlay(null); setTab('list'); }}>
          <Text style={s.btnText}>စာရင်း ကြည့်မည်</Text></Pressable>
      </View>
    </View></View>)}
    {posNotice > 0 && (<View style={s.pendingWrap}><View style={s.card}>
      <Text style={s.rowText}>POS နေ့စဉ် အကျဉ်းချုပ် {posNotice} ရက် Finance ထဲ ဝင်ပြီ —
        ဆိုင်ငွေ သီးသန့်၊ ထပ်ပို့ရင် ပြင်ရုံပဲ နှစ်ခါ မထပ်ဘူး</Text>
      <View style={s.row3}>
        <Pressable style={[s.btn, { flex: 1 }]} onPress={() => setPosNotice(0)}>
          <Text style={s.btnText}>ရပြီ</Text></Pressable>
        <Pressable style={[s.btn, { flex: 1 }]}
          onPress={() => { setPosNotice(0); setOverlay(null); setTab('list'); }}>
          <Text style={s.btnText}>စာရင်း ကြည့်မည်</Text></Pressable>
      </View>
    </View></View>)}
    {nyiDeleted > 0 && (<View style={s.pendingWrap}><View style={s.card}>
      <Text style={s.rowText}>ညီ ထည့်ထားတဲ့ စာရင်း {nyiDeleted} ခု ဖျက်ပြီးပြီ</Text>
      <View style={s.row3}>
        <Pressable style={[s.btn, { flex: 1 }]} onPress={() => setNyiDeleted(0)}>
          <Text style={s.btnText}>ရပြီ</Text></Pressable>
      </View>
    </View></View>)}
    <View style={s.tabBar}>
      {tabs.map((t) => t.key === 'add' ? (
        <Pressable key={t.key} style={s.fabWrap} onPress={() => { setOverlay(null); setTab('add'); }}>
          <View style={[s.fab, tab === 'add' && { backgroundColor: th.green2 }]}>
            <Text style={s.fabText}>+</Text></View>
          <Text style={[s.tabLabel, { color: tab === 'add' ? th.green2 : th.muted }]}>{t.label}</Text>
        </Pressable>) : (
        <Pressable key={t.key} style={s.tabBtn} onPress={() => { setOverlay(null); setTab(t.key); }}>
          <Text style={[s.tabIcon, { color: tab === t.key ? th.green2 : th.muted }]}>{t.icon}</Text>
          <Text style={[s.tabLabel, { color: tab === t.key ? th.green2 : th.muted }]}>{t.label}</Text>
          {tab === t.key && <View style={s.tabDot} />}
        </Pressable>))}
    </View>
  </View>);
}

function UnitSwitch({ ctx, s }: { ctx: Ctx; s: Styles }) {
  return (<View style={s.segRow}>{UNITS.map((u) => (
    <Pressable key={u.key} style={[s.seg, ctx.unit === u.key && s.segActive]}
      onPress={() => ctx.setUnit(u.key)}>
      <Text style={[s.segText, ctx.unit === u.key && s.segTextActive]}>{u.label}</Text>
    </Pressable>))}</View>);
}
function MonthSwitch({ ctx, s }: { ctx: Ctx; s: Styles }) {
  return (<View style={s.monthRow}>
    <Pressable style={s.arrow} onPress={() => ctx.setMonth(shiftMonth(ctx.month, -1))}>
      <Text style={s.arrowText}>‹</Text></Pressable>
    <Text style={s.monthText}>{monthLabel(ctx.month)}</Text>
    <Pressable style={s.arrow} onPress={() => ctx.setMonth(shiftMonth(ctx.month, 1))}>
      <Text style={s.arrowText}>›</Text></Pressable>
  </View>);
}

function Home({ ctx, s }: { ctx: Ctx; s: Styles }) {
  const { th, wallets, cats, txs, month, unit } = ctx;
  const total = wallets.filter((w) => !w.archived)
    .reduce((sum, w) => sum + walletBalance(w, txs), 0);
  const weak = useMemo(() => weaknesses(txs, cats, month, unit), [txs, cats, month, unit]);
  const profits = useMemo(() => unitProfits(txs, month, cats), [txs, month, cats]);
  const catName = (id: number | null) => cats.find((c) => c.id === id)?.name ?? '—';
  const [openUnit, setOpenUnit] = useState<Unit | null>(null);
  return (<ScrollView contentContainerStyle={s.pad}>
    <Text style={s.title}>ကိုထက် ငွေစာရင်း</Text>
    <UnitSwitch ctx={ctx} s={s} />
    <View style={s.card}>
      <Text style={s.dim}>စုစုပေါင်း လက်ကျန်</Text>
      <Text style={s.bigNum}>{formatKyat(total)} ကျပ်</Text>
      <Text style={s.dim}>{monthLabel(month)} · {unit === 'all' ? 'အားလုံး' : UNIT_LABEL[unit]}</Text>
    </View>
    {(() => { const d = daySummary(txs, todayYangon(), cats);
      return (<View style={s.card}>
        <Text style={s.h2}>ဒီနေ့ အကျဉ်းချုပ်</Text>
        <View style={s.summaryRow}><Text style={s.rowText}>ဝင်ငွေ</Text>
          <Text style={[s.rowText, { color: th.green2, fontWeight: '700' }]}>
            {formatKyat(d.income)}</Text></View>
        <View style={s.summaryRow}><Text style={s.rowText}>ကုန်ကျစရိတ်</Text>
          <Text style={[s.rowText, { color: th.red, fontWeight: '700' }]}>
            {formatKyat(d.expense)}</Text></View>
        {d.debtRepay > 0 && (<View style={s.summaryRow}>
          <Text style={s.rowText}>အကြွေးဆပ်</Text>
          <Text style={[s.rowText, { color: th.red, fontWeight: '700' }]}>
            {formatKyat(d.debtRepay)}</Text></View>)}
        {d.transfer > 0 && (<View style={s.summaryRow}>
          <Text style={s.rowText}>ငွေလွဲ</Text>
          <Text style={[s.rowText, { fontWeight: '700' }]}>
            {formatKyat(d.transfer)}</Text></View>)}
        <View style={[s.summaryRow, s.summaryRowBorder]}>
          <Text style={s.rowText}>လက်ကျန်ငွေ</Text>
          <Text style={[s.rowText, { color: d.net >= 0 ? th.green2 : th.red,
            fontWeight: '700' }]}>
            {d.net >= 0 ? '+' : ''}{formatKyat(d.net)} ကျပ်</Text></View>
      </View>); })()}
    {(() => { const dt = debtTotals(ctx.debts, ctx.payments, txs);
      const over = budgetRows(txs, cats, month).filter((r) => r.over).length;
      const near = budgetRows(txs, cats, month).filter((r) => !r.over && r.pct >= 80).length;
      return (<>
      <Pressable style={s.card} onPress={() => ctx.openScreen('debts')}>
        <Text style={s.h2}>အကြွေး</Text>
        <CleanRow s={s} label="ရစရာ" value={formatKyat(dt.receivable)}
          color={th.green2} bold />
        <CleanRow s={s} label="ပေးစရာ" value={formatKyat(dt.payable)}
          color={th.red} bold />
        {dt.dueSoon > 0 && <Text style={{ color: th.red }}>ရက်နီး/ကျော် {dt.dueSoon} ခု ရှိတယ်</Text>}
        <Text style={s.dim}>နှိပ်ပြီး အကြွေး စီမံရန်</Text>
      </Pressable>
      <Pressable style={s.card} onPress={() => ctx.openScreen('budget')}>
        <Text style={s.h2}>ဘတ်ဂျက်</Text>
        <Text style={[s.rowText, over > 0 && { color: th.red }]}>
          {over > 0 ? `ဘတ်ဂျက် ကျော်နေတာ ${over} မျိုး ရှိတယ်`
            : near > 0 ? `ဘတ်ဂျက် ၈၀% ကျော်နေတာ ${near} မျိုး ရှိတယ် — သတိထားပါနော်`
            : 'ဘတ်ဂျက် အတွင်းမှာ ရှိတယ်'}</Text>
        <Text style={s.dim}>နှိပ်ပြီး အသေးစိတ် ကြည့်ရန်</Text>
      </Pressable></>); })()}
    {weak.length > 0 && (<View style={[s.card, { borderColor: th.red }]}>
      <Text style={[s.h, { color: th.red, marginTop: 0 }]}>အားနည်းချက်</Text>
      {weak.slice(0, 3).map((w) => (
        <Text key={String(w.categoryId)} style={s.rowText}>
          {catName(w.categoryId)} ဒီလ {formatKyat(w.total)} — ပြီးခဲ့တဲ့လထက် +{w.pct}% တက်နေတယ်
          (ဝင်ငွေ သိသိသာသာ မတက်ပါ)</Text>))}
    </View>)}
    {unit === 'all' && (<>
    <Text style={s.h}>လုပ်ငန်းအလိုက် အမြတ်</Text>
    {profits.map((p) => (
      <Pressable key={p.unit} style={s.card}
        onPress={() => setOpenUnit(openUnit === p.unit ? null : p.unit)}>
        <View style={s.listCardInner}>
          <View style={[s.dot, { backgroundColor: p.unit === 'shop' ? th.green : p.unit === 'car' ? '#7E97B8' : '#D3BE93' }]} />
          <Text style={[s.h2, { flex: 1 }]}>{UNIT_LABEL[p.unit]}</Text>
          <Text numberOfLines={1} adjustsFontSizeToFit
            style={[s.summaryNum, { color: p.net >= 0 ? th.green2 : th.red }]}>
            {p.net >= 0 ? '+' : ''}{formatKyat(p.net)}</Text>
        </View>
        {openUnit === p.unit && (<>
          <CleanRow s={s} label="ဝင်ငွေ" value={formatKyat(p.income)}
            color={th.green2} />
          <CleanRow s={s} label="ကုန်ကျစရိတ်" value={formatKyat(p.expense)}
            color={th.red} />
          {p.debtRepay > 0 && <CleanRow s={s} label="အကြွေးဆပ်"
            value={formatKyat(p.debtRepay)} color={th.red} />}
          {p.transfer > 0 && <CleanRow s={s} label="ငွေလွဲ"
            value={formatKyat(p.transfer)} />}
        </>)}
      </Pressable>))}
    </>)}
    <Text style={s.h}>အိတ်များ</Text>
    {wallets.filter((w) => !w.archived).map((w, i) => (
      <View key={w.id} style={s.listCard}>
        <View style={[s.dot, { backgroundColor: th.donut[i % th.donut.length] }]} />
        <Text style={[s.rowText, { flex: 1 }]}>{w.name}</Text>
        <Text style={s.rowText}>{formatKyat(walletBalance(w, txs))}</Text>
      </View>))}
    {(() => { const nw = netWorth(wallets, ctx.debts, ctx.payments, txs, cats);
      const active = ctx.goals.filter((g) => !g.archived);
      return (<>
      <Pressable style={s.card} onPress={() => ctx.openScreen('networth')}>
        <Text style={s.h2}>အသားတင် ပိုင်ဆိုင်မှု</Text>
        <View style={s.summaryRow}><Text style={s.rowText}>စုစုပေါင်း ငွေကျပ်</Text>
          <Text numberOfLines={1} style={[s.rowText, { fontWeight: '700' }]}>
            {formatKyat(nw.walletsTotal)}</Text></View>
        <View style={[s.summaryRow, s.summaryRowBorder]}>
          <Text style={s.rowText}>ကုန်ပစ္စည်း</Text>
          <Text numberOfLines={1} style={[s.rowText, { fontWeight: '700' }]}>
            {formatKyat(nw.inventory)}</Text></View>
        <View style={[s.summaryRow, s.summaryRowBorder]}>
          <Text style={s.rowText}>ရစရာ</Text>
          <Text numberOfLines={1} style={[s.rowText, { fontWeight: '700' }]}>
            {formatKyat(nw.receivable)}</Text></View>
        <View style={[s.summaryRow, s.summaryRowBorder]}>
          <Text style={s.rowText}>ပေးစရာ</Text>
          <Text numberOfLines={1}
            style={[s.rowText, { color: th.red, fontWeight: '700' }]}>
            {nw.payable > 0 ? `-${formatKyat(nw.payable)}` : formatKyat(nw.payable)}</Text></View>
        <View style={[s.summaryRow, s.summaryRowBorder]}>
          <Text style={[s.rowText, { fontWeight: '700' }]}>အသားတင်</Text>
          <Text numberOfLines={1} adjustsFontSizeToFit
            style={[s.summaryNum, { color: nw.total >= 0 ? th.green2 : th.red }]}>
            {formatKyat(nw.total)}</Text></View>
      </Pressable>
      <Pressable style={s.card} onPress={() => ctx.openScreen('goals')}>
        <Text style={s.h2}>စုငွေ ပန်းတိုင်</Text>
        {active.length === 0
          ? <Text style={s.dim}>မရှိသေးပါ — နှိပ်ပြီး ထည့်ရန်</Text>
          : active.slice(0, 3).map((g) => { const pr = goalProgress(g, ctx.contributions);
            return (<View key={g.id} style={{ gap: 4 }}>
              <View style={s.listCardInner}>
                <Text style={[s.rowText, { flex: 1 }]} numberOfLines={1}>{g.name}</Text>
                <Text style={{ color: pr.done ? th.green2 : th.text, fontWeight: '700' }}>
                  {pr.done ? 'ပြည့်ပြီ ✓' : `${pr.pct}%`}</Text>
              </View>
              <View style={s.barTrack}><View style={[s.barFill,
                { width: `${pr.pct}%`, backgroundColor: th.green }]} /></View>
              <CleanRow s={s} label="စုပြီး" value={formatKyat(pr.saved)}
                color={th.green2} />
              <CleanRow s={s} label="ပန်းတိုင်" value={formatKyat(g.target)} />
            </View>); })}
        <Text style={s.dim}>နှိပ်ပြီး စီမံရန်</Text>
      </Pressable></>); })()}
  </ScrollView>);
}

function ListScreen({ ctx, s, catFilter, clearCat }:
  { ctx: Ctx; s: Styles; catFilter: number | null; clearCat: () => void }) {
  const { th, cats, txs, wallets, month, unit, reload } = ctx;
  const [query, setQuery] = useState('');
  const catName = (id: number | null) => cats.find((c) => c.id === id)?.name ?? '—';
  const walletName = (id: number) => wallets.find((w) => w.id === id)?.name ?? '';
  const rows = txs.filter((t) => t.date.startsWith(month))
    .filter((t) => unit === 'all' || (t.unit ?? 'personal') === unit)
    .filter((t) => catFilter === null || t.categoryId === catFilter)
    .filter((t) => !query.trim() || catName(t.categoryId).includes(query.trim()) ||
      (t.note ?? '').includes(query.trim()) || String(t.amount).includes(query.trim()));
  const days = useMemo(() => {
    const map = new Map<string, Transaction[]>();
    for (const t of rows) map.set(t.date, [...(map.get(t.date) ?? []), t]);
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [rows]);
  const today = todayYangon();
  const dayLabel = (d: string) => d === today ? 'ဒီနေ့' : d;
  return (<ScrollView contentContainerStyle={s.pad}>
    <Text style={s.title}>စာရင်း</Text>
    <MonthSwitch ctx={ctx} s={s} />
    <UnitSwitch ctx={ctx} s={s} />
    <TextInput style={s.input} value={query} onChangeText={setQuery}
      placeholder="ရှာရန်…" placeholderTextColor={th.muted} />
    {catFilter !== null && (<Pressable style={s.chipActive2} onPress={clearCat}>
      <Text style={{ color: th.text }}>{catName(catFilter)} ပဲ ပြနေသည် — အကုန်ပြရန် နှိပ်ပါ</Text>
    </Pressable>)}
    {days.length === 0 && <Text style={s.dim}>စာရင်း မရှိသေးပါ</Text>}
    {days.map(([date, items]) => {
      const net = items.reduce((sum, t) => sum +
        (t.type === 'income' ? t.amount : t.type === 'expense' ? -t.amount : -t.fee), 0);
      return (<View key={date}>
        <View style={s.dayHead}><Text style={s.h2}>{dayLabel(date)}</Text>
          <Text style={{ color: net >= 0 ? th.green2 : th.red, fontWeight: '700' }}>
            {net >= 0 ? '+' : ''}{formatKyat(net)}</Text></View>
        {items.map((t) => (
          <Pressable key={t.id} style={s.listCard} onLongPress={() => Alert.alert('ဖျက်မလား', '', [
            { text: 'မဖျက်ပါ' },
            { text: 'ဖျက်မည်', onPress: async () => {
              await softDeleteTransaction(t.id); await reload();
              Alert.alert('ဖျက်ပြီး', '', [{ text: 'ပြန်ယူမည်',
                onPress: async () => { await undoDeleteTransaction(t.id); await reload(); } },
                { text: 'OK' }]);
            } }])}>
            <View style={[s.dot, { backgroundColor: t.type === 'income' ? th.green :
              t.type === 'expense' ? th.red : th.muted }]} />
            <View style={{ flex: 1 }}>
              <Text style={s.rowText}>{t.type === 'transfer' ? 'ကိုယ့်အိတ်လွှဲ' : catName(t.categoryId)}</Text>
              <Text style={s.dim}>{timeYangon(t.createdAt)} · {walletName(t.walletId)}
                {t.type === 'transfer' ? ` → ${walletName(t.toWalletId ?? 0)}` : ''}
                {' · '}{UNIT_LABEL[t.unit ?? 'personal']}{t.note ? ` · ${t.note}` : ''}
                {t.source === 'nyi' ? ' · ညီ ထည့်တာ' : ''}</Text>
            </View>
            <Text style={[s.rowText, { color: t.type === 'income' ? th.green2 :
              t.type === 'expense' ? th.red : th.muted }]}>
              {t.type === 'income' ? '+' : t.type === 'expense' ? '−' : ''}{formatKyat(t.amount)}
              {t.fee ? ` (fee ${formatKyat(t.fee)})` : ''}</Text>
            {t.source === 'nyi' && (<Pressable style={s.nyiDel} onPress={() =>
              Alert.alert('ဖျက်မလား', 'ညီ ထည့်ထားတဲ့ စာရင်းကို ဖျက်မှာလား', [
                { text: 'မဖျက်ပါ' },
                { text: 'ဖျက်မည်', onPress: async () => {
                  await softDeleteTransaction(t.id); await reload();
                  scheduleBridgeAutoExport(); scheduleNightlySummary();
                  Alert.alert('ဖျက်ပြီး', '', [{ text: 'ပြန်ယူမည်',
                    onPress: async () => { await undoDeleteTransaction(t.id); await reload(); } },
                    { text: 'OK' }]);
                } }])}>
              <Text style={{ color: th.red, fontWeight: '700' }}>ဖျက်</Text>
            </Pressable>)}
          </Pressable>))}
      </View>);
    })}
  </ScrollView>);
}

function AddScreen({ ctx, s, onDone }: { ctx: Ctx; s: Styles; onDone: () => void }) {
  const { th, wallets, cats, txs, debts, payments } = ctx;
  const [type, setType] = useState<TxType>('expense');
  const [digits, setDigits] = useState('');
  const [feeText, setFeeText] = useState('');
  const [unit, setUnit] = useState<Unit>('personal');
  const [walletId, setWalletId] = useState<number | null>(null);
  const [toWalletId, setToWalletId] = useState<number | null>(null);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [debtId, setDebtId] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [date, setDate] = useState(todayYangon());
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const amount = digits ? Number(digits) : 0;
  const activeWallets = wallets.filter((w) => !w.archived);
  const activeCats = cats.filter((c) => !c.archived && c.kind === type &&
    c.nonExpense !== 'debtBorrow' && c.nonExpense !== 'debtLend' && c.nonExpense !== 'adjust'
    && c.nonExpense !== 'inventory' && c.nonExpense !== 'inventoryAdjust');
  const selectedCat = cats.find((c) => c.id === categoryId) ?? null;
  const debtDir = debtDirectionForCategory(selectedCat?.name, type);
  const eligibleDebts = debtDir ? debts.filter((d) => !d.archived &&
    d.direction === debtDir && debtRemaining(d, payments, txs) > 0) : [];
  const selectedDebt = eligibleDebts.find((d) => d.id === debtId) ?? null;
  const onAmount = (v: string) =>
    setDigits(v.replace(/[^0-9]/g, '').slice(0, 12).replace(/^0+(?=\d)/, ''));
  async function save(force = false) {
    if (saving) return;
    const fee = feeText.trim() ? parseAmount(feeText) : 0;
    const cand: Omit<Transaction, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'> =
      { ownerId: DEFAULT_OWNER_ID, type, amount,
      walletId: walletId ?? activeWallets[0]?.id ?? 0,
      toWalletId: type === 'transfer' ? toWalletId : null,
      categoryId: type === 'transfer' ? null : categoryId,
      fee: fee ?? -1, unit, date, note: note || null, payee: null, photo: null,
      source: 'manual', sourceRef: null };
    if (validateTx(cand) || fee === null) { setErr('အချက်အလက် စစ်ပါ (ပမာဏ/အိတ်/အမျိုးအစား)'); return; }
    const plan = planEntryDebtPayment(selectedCat?.name, type, amount,
      selectedDebt, payments, txs);
    if (typeof plan === 'string') {
      setErr(plan === 'debt-over-remaining' ? 'ပမာဏက အကြွေး ကျန်ငွေထက် ကျော်နေပါတယ်'
        : 'ဘယ်သူ့ အကြွေးလဲ ရွေးပါ'); return;
    }
    if (plan && selectedDebt) {
      cand.payee = selectedDebt.person;
      cand.source = 'debt';
      if (!cand.note) cand.note = `${selectedDebt.person} အကြွေး`;
    }
    if (!force && findDuplicate(txs, cand, Date.now())) {
      Alert.alert('ထပ်နေနိုင်ပါတယ်', 'ဒီပမာဏ အခုလေးတင် ထည့်ထားပါတယ်။ ထပ်ထည့်မလား?', [
        { text: 'မထည့်ပါ' }, { text: 'ထည့်မည်', onPress: () => save(true) }]);
      return;
    }
    setSaving(true);
    try {
      const txId = await addTransaction(cand);
      if (plan) await addDebtPayment({ ownerId: DEFAULT_OWNER_ID, debtId: plan.debtId,
        transactionId: txId, amount: plan.amount, date });
      const alerts = await checkBudgetAlerts();
      if (alerts.length > 0) {
        const a = alerts[0];
        Alert.alert('ဘတ်ဂျက် သတိပေးချက်',
          `${a.categoryName} ဒီလ ${formatKyat(a.spent)} / ${formatKyat(a.budget)} ကျပ် (${a.pct}%) သုံးပြီးပြီနော်`,
          [{ text: 'ရပြီ', onPress: () => onDone() }]);
      } else onDone();
    }
    catch { setErr('သိမ်းလို့ မရပါ'); } finally { setSaving(false); }
  }
  const chip = (active: boolean) => [s.chip, active && s.chipActive];
  const chipText = (active: boolean) => [s.chipText, active && s.chipTextActive];
  return (<KeyboardAvoidingView style={s.flex}
    behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
    <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
    <Text style={s.title}>ထည့်ရန်</Text>
    <View style={s.segRow}>
      {([['expense', 'ထွက်ငွေ'], ['income', 'ဝင်ငွေ'], ['transfer', 'ကိုယ့်အိတ်လွှဲ']] as [TxType, string][])
        .map(([t, label]) => (
          <Pressable key={t} style={[s.seg, type === t && s.segActive]}
            onPress={() => { setType(t); setCategoryId(null); setDebtId(null); }}>
            <Text style={[s.segText, type === t && s.segTextActive]}>{label}</Text></Pressable>))}
    </View>
    <Text style={s.label}>လုပ်ငန်း</Text>
    <View style={s.chipRow}>
      {(['shop', 'car', 'personal'] as Unit[]).map((u) => (
        <Pressable key={u} style={chip(unit === u)} onPress={() => setUnit(u)}>
          <Text style={chipText(unit === u)}>{UNIT_LABEL[u]}</Text></Pressable>))}
    </View>
    <Text style={s.label}>{type === 'transfer' ? 'ဘယ်အိတ်က' : 'အိတ်'}</Text>
    <View style={s.chipRow}>{activeWallets.map((w) => {
      const active = (walletId ?? activeWallets[0]?.id) === w.id;
      return (<Pressable key={w.id} style={chip(active)} onPress={() => setWalletId(w.id)}>
        <Text style={chipText(active)}>{w.name}</Text></Pressable>); })}</View>
    {type === 'transfer' ? (<>
      <Text style={s.label}>ဘယ်အိတ်ကို</Text>
      <View style={s.chipRow}>{activeWallets.map((w) => (
        <Pressable key={w.id} style={chip(toWalletId === w.id)} onPress={() => setToWalletId(w.id)}>
          <Text style={chipText(toWalletId === w.id)}>{w.name}</Text></Pressable>))}</View>
      <Text style={s.label}>လွှဲခ (fee, မရှိရင် ဗလာ)</Text>
      <TextInput style={s.input} value={feeText} onChangeText={setFeeText} keyboardType="number-pad" />
    </>) : (<>
      <Text style={s.label}>အမျိုးအစား</Text>
      <View style={s.chipRow}>{activeCats.map((c) => (
        <Pressable key={c.id} style={chip(categoryId === c.id)}
          onPress={() => { setCategoryId(c.id); setDebtId(null); }}>
          <Text style={chipText(categoryId === c.id)}>{c.name}</Text></Pressable>))}</View>
      {debtDir && (<>
        <Text style={s.label}>{debtDir === 'i_owe' ? 'ဘယ်သူ့ကို ဆပ်တာလဲ' : 'ဘယ်သူ့ဆီက ရတာလဲ'}</Text>
        {eligibleDebts.length === 0
          ? <Text style={s.dim}>အကြွေး စာရင်း မရှိသေးပါ — ပင်မက အကြွေး ကတ်မှာ အရင် ထည့်ပါနော်</Text>
          : eligibleDebts.map((d) => {
            const rem = debtRemaining(d, payments, txs);
            const active = debtId === d.id;
            return (<Pressable key={d.id} style={[s.listCard, active && { borderColor: th.green, borderWidth: 2 }]}
              onPress={() => setDebtId(d.id)}>
              <View style={[s.dot, { backgroundColor: debtDir === 'i_owe' ? th.red : th.green }]} />
              <Text style={[s.rowText, { flex: 1 }]}>{d.person} · {UNIT_LABEL[d.unit]}</Text>
              <Text style={s.rowText}>ကျန် {formatKyat(rem)}</Text>
            </Pressable>); })}
      </>)}
    </>)}
    <Text style={s.label}>မှတ်ချက်</Text>
    <TextInput style={s.input} value={note} onChangeText={setNote} placeholderTextColor={th.muted}
      placeholder="လူနာမည် · အကြောင်း" />
    <Text style={s.label}>နေ့စွဲ (YYYY-MM-DD)</Text>
    <TextInput style={s.input} value={date} onChangeText={setDate} />
    <Text style={s.label}>ပမာဏ (နှိပ်ပြီး ရိုက်ပါ)</Text>
    <View style={s.card}>
      <TextInput style={[s.bigNum, s.amountInput,
        { color: type === 'income' ? th.green2 : type === 'expense' ? th.red : th.text }]}
        value={amount ? formatKyat(amount) : ''} onChangeText={onAmount}
        keyboardType="numeric" returnKeyType="go" onSubmitEditing={() => save()} placeholder="0 ကျပ်"
        placeholderTextColor={th.muted} maxLength={15} />
      {!!amount && <Text style={[s.dim, { textAlign: 'center' }]}>
        {formatKyat(amount)} ကျပ် · {lakhLabel(amount)}</Text>}
    </View>
    <View style={s.chipRow}>
      {[1000, 5000, 10000, 50000].map((n) => (
        <Pressable key={n} style={s.chip} onPress={() => setDigits(String(amount + n))}>
          <Text style={s.chipText}>+{formatKyat(n)}</Text></Pressable>))}
      <Pressable style={s.chip} onPress={() => setDigits('')}>
        <Text style={s.chipText}>ရှင်းမည်</Text></Pressable>
    </View>
    {!!err && <Text style={s.err}>{err}</Text>}
    <Pressable style={s.btn} onPress={() => save()} disabled={saving}>
      <Text style={s.btnText}>{saving ? 'သိမ်းနေပါတယ်…' : 'သိမ်းမည်'}</Text></Pressable>
    </ScrollView>
  </KeyboardAvoidingView>);
}

function Donut({ ctx, s, rows, total, kind }:
  { ctx: Ctx; s: Styles; rows: { total: number }[]; total: number; kind: string }) {
  const { th } = ctx;
  const palette = kind === 'income' ? th.donutIncome : th.donutExpense;
  const size = 230; const r = 88; const stroke = 30;
  const circ = 2 * Math.PI * r;
  let acc = 0;
  const segments = total > 0 ? rows.map((row, i) => {
    const frac = row.total / total;
    const seg = { color: palette[i % palette.length], frac, start: acc };
    acc += frac;
    return seg;
  }) : [];
  return (<View style={[s.card, { alignItems: 'center' }]}>
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} fill="none"
          stroke={th.border} strokeWidth={stroke} />
        {segments.map((seg, i) => {
          const len = Math.max(0, seg.frac * circ - (segments.length > 1 ? 3 : 0));
          return (<Circle key={i} cx={size / 2} cy={size / 2} r={r} fill="none"
            stroke={seg.color} strokeWidth={stroke}
            strokeDasharray={`${len} ${circ - len}`}
            strokeDashoffset={-seg.start * circ}
            transform={`rotate(-90 ${size / 2} ${size / 2})`} />);
        })}
      </Svg>
      <View style={s.donutCenter}>
        <Text style={s.dim}>{kind === 'income' ? 'ဝင်ငွေ' : 'ထွက်ငွေ'} စုစုပေါင်း</Text>
        <Text style={s.bigNum2}>{formatKyat(total)}</Text>
        <Text style={s.dim}>ကျပ်</Text>
      </View>
    </View>
  </View>);
}

function ReportTabIcon({ view, color }: { view: string; color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24">
      {view === 'cat' && (<>
        <Circle cx={12} cy={12} r={8.5} fill="none" stroke={color} strokeWidth={2} />
        <Path d="M12 12 L12 3.5 A8.5 8.5 0 0 1 20.5 12 Z" fill={color} />
      </>)}
      {view === 'note' && (<>
        <Circle cx={12} cy={8} r={4} fill={color} />
        <Path d="M4 20c1.2-3.6 4.2-5.4 8-5.4s6.8 1.8 8 5.4Z" fill={color} />
      </>)}
      {view === 'monthly' && (<>
        <Rect x={4} y={13} width={4} height={7} rx={1.4} fill={color} />
        <Rect x={10} y={9} width={4} height={11} rx={1.4} fill={color} />
        <Rect x={16} y={5} width={4} height={15} rx={1.4} fill={color} />
      </>)}
      {view === 'calendar' && (<>
        <Rect x={4} y={6} width={16} height={14} rx={2.5} fill="none"
          stroke={color} strokeWidth={2} />
        <Path d="M4 10.5h16" stroke={color} strokeWidth={2} />
        <Circle cx={8.5} cy={15} r={1.4} fill={color} />
        <Circle cx={12} cy={15} r={1.4} fill={color} />
        <Circle cx={15.5} cy={15} r={1.4} fill={color} />
      </>)}
    </Svg>);
}

function Report({ ctx, s }: { ctx: Ctx; s: Styles }) {
  const { th, cats, txs, month, unit } = ctx;
  const [view, setView] = useState<'cat' | 'note' | 'monthly' | 'calendar'>('cat');
  const [kind, setKind] = useState<'income' | 'expense'>('expense');
  const summary = useMemo(() => monthSummary(txs, month, unit, cats), [txs, month, unit, cats]);
  const rows = useMemo(() => compareCategories(txs, cats, month, kind, unit),
    [txs, cats, month, kind, unit]);
  const total = rows.reduce((sum, r) => sum + r.total, 0);
  const series = useMemo(() => monthlySeries(txs, month, 6, unit, cats), [txs, month, unit, cats]);
  const daily = useMemo(() => dailyTotals(txs, month, unit, cats), [txs, month, unit, cats]);
  const notes = useMemo(() => noteGroups(txs, month, unit, cats), [txs, month, unit, cats]);
  const monthEnds = useMemo(() => monthEndRows({ wallets: ctx.wallets, categories: cats,
    transactions: txs, debts: ctx.debts, debtPayments: ctx.payments,
    monthSnapshots: ctx.monthSnapshots }, month, 6),
    [ctx.wallets, cats, txs, ctx.debts, ctx.payments, ctx.monthSnapshots, month]);
  const catName = (id: number | null) => cats.find((c) => c.id === id)?.name ?? '—';
  const maxBar = Math.max(1, ...series.flatMap((x) => [x.income, x.expense]));
  const [y, m] = month.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const maxDay = Math.max(1, ...[...daily.values()].map((d) => d.expense));
  return (<ScrollView contentContainerStyle={s.pad}>
    <Text style={s.title}>အစီရင်ခံ</Text>
    <MonthSwitch ctx={ctx} s={s} />
    <UnitSwitch ctx={ctx} s={s} />
    <View style={s.segRow}>
      {([['cat', 'အမျိုး', 'အမျိုးအစား'], ['note', 'လူ', 'လူ/မှတ်ချက်'],
        ['monthly', 'လစဉ်', 'လအလိုက်'], ['calendar', 'ရက်စွဲ', 'ပြက္ခဒိန်']] as const)
        .map(([v, label, full]) => (
          <Pressable key={v} accessibilityLabel={full}
            style={[s.seg, s.segTab, view === v && s.segActive]} onPress={() => setView(v)}>
            <ReportTabIcon view={v} color={view === v ? '#fff' : th.muted} />
            <Text style={[s.segText, view === v && s.segTextActive]}>{label}</Text></Pressable>))}
    </View>
    {view === 'cat' && (<>
      <View style={s.segRow}>
        {([['expense', 'ထွက်ငွေ'], ['income', 'ဝင်ငွေ']] as const).map(([k, label]) => (
          <Pressable key={k} style={[s.seg, kind === k && s.segActive]} onPress={() => setKind(k)}>
            <Text style={[s.segText, kind === k && s.segTextActive]}>{label}</Text></Pressable>))}
      </View>
      <Donut ctx={ctx} s={s} rows={rows} total={total} kind={kind} />
      {rows.length === 0 && <Text style={s.dim}>စာရင်း မရှိသေးပါ</Text>}
      {rows.map((r, i) => {
        const pctShare = total > 0 ? Math.round((r.total / total) * 100) : 0;
        const palette = kind === 'income' ? th.donutIncome : th.donutExpense;
        const color = palette[i % palette.length];
        return (<Pressable key={String(r.categoryId)} style={s.listCardCol}
          onPress={() => ctx.goList(r.categoryId)}>
          <View style={s.listCardInner}>
            <View style={[s.dot, { backgroundColor: color }]} />
            <Text style={[s.rowText, { flex: 1 }]}>{catName(r.categoryId)}</Text>
            {r.pct !== null && (<Text style={{ color: (kind === 'expense') === (r.pct > 0) ? th.red : th.green2 }}>
              {r.pct > 0 ? '+' : ''}{r.pct}% </Text>)}
            <Text style={s.rowText}>{formatKyat(r.total)} </Text>
            <Text style={{ color, fontWeight: '700' }}>{pctShare}%</Text>
          </View>
          <View style={s.barTrack}>
            <View style={[s.barFill, { width: `${pctShare}%`,
              backgroundColor: r.overBudget ? th.red : color }]} />
            {r.budget > 0 && total > 0 && (<View style={[s.budgetMark,
              { left: `${Math.min(100, (r.budget / Math.max(total, r.total)) * 100)}%` }]} />)}
          </View>
          {r.budget > 0 && (<>
            <CleanRow s={s} label="ဘတ်ဂျက်" value={formatKyat(r.budget)} />
            {r.overBudget && <CleanRow s={s} label="ကျော်နေပြီ"
              value={formatKyat(r.total - r.budget)} color={th.red} bold />}
          </>)}
        </Pressable>);
      })}
      <Text style={s.dim}>အမျိုးအစား နှိပ်ရင် အဲဒီ စာရင်းတွေ ပြမယ်။ % က ပြီးခဲ့တဲ့လနဲ့ ယှဉ်ထားတာ။</Text>
    </>)}
    {view === 'note' && (<>
      {notes.length === 0 && <Text style={s.dim}>စာရင်း မရှိသေးပါ</Text>}
      {notes.map((g) => (
        <View key={g.label} style={s.listCardCol}>
          <View style={s.listCardInner}>
            <Text style={[s.rowText, { flex: 1 }]} numberOfLines={1}>{g.label}</Text>
            <Text numberOfLines={1} adjustsFontSizeToFit
              style={[s.rowText, { fontWeight: '700',
                color: g.net >= 0 ? th.green2 : th.red }]}>
              {g.net >= 0 ? '+' : ''}{formatKyat(g.net)}</Text>
          </View>
          {g.income > 0 && <CleanRow s={s} label="ဝင်"
            value={formatKyat(g.income)} color={th.green2} />}
          {g.expense > 0 && <CleanRow s={s} label="ကုန်ကျ"
            value={formatKyat(g.expense)} color={th.red} />}
          {g.debtRepay > 0 && <CleanRow s={s} label="အကြွေးဆပ်"
            value={formatKyat(g.debtRepay)} color={th.red} />}
          {g.transfer > 0 && <CleanRow s={s} label="ငွေလွဲ"
            value={formatKyat(g.transfer)} />}
        </View>))}
      <Text style={s.dim}>လူနာမည် (payee) ရှိရင် အဲဒီနာမည်နဲ့ စုတယ်၊ မရှိရင် မှတ်ချက်
        "·" မတိုင်ခင် အပိုင်းနဲ့ စုတယ်။ ရေးပုံ ကွဲရင် ကွဲတဲ့အတိုင်း ပြတယ်။</Text>
    </>)}
    {view === 'monthly' && (<View style={s.card}>
      <Text style={s.h2}>၆ လ ဝင်ငွေ / ထွက်ငွေ</Text>
      <View style={s.barsRow}>
        {series.map((x) => (
          <View key={x.month} style={s.barCol}>
            <View style={s.barPair}>
              <View style={[s.vBar, { height: 8 + (x.income / maxBar) * 120, backgroundColor: th.green }]} />
              <View style={[s.vBar, { height: 8 + (x.expense / maxBar) * 120, backgroundColor: th.red }]} />
            </View>
            <Text style={s.dim}>{Number(x.month.slice(5, 7))}လ</Text>
            <Text style={{ color: x.net >= 0 ? th.green2 : th.red, fontSize: 11 }}>
              {x.net >= 0 ? '+' : ''}{Math.round(x.net / 1000)}k</Text>
          </View>))}
      </View>
      <Text style={s.dim}>အစိမ်း ဝင်ငွေ · အနီ ကုန်ကျစရိတ် (အကြွေးဆပ်/ငွေလွဲ မပါ) · အောက်က လက်ကျန်ငွေ (ထောင်ကျပ်)</Text>
    </View>)}
    {view === 'monthly' && (<View style={s.card}>
      <Text style={s.h2}>လအဆုံး မှတ်တမ်း</Text>
      {monthEnds.slice().reverse().map((r, i) => (
        <View key={r.month}
          style={[{ gap: 2, paddingVertical: 6 }, i > 0 && s.summaryRowBorder]}>
          <Text style={s.h2}>{monthLabel(r.month)}</Text>
          <CleanRow s={s} label="လက်ကျန်ငွေ" bold
            value={`${r.net >= 0 ? '+' : ''}${formatKyat(r.net)}`}
            color={r.net >= 0 ? th.green2 : th.red} />
          <CleanRow s={s} label="အသားတင်" value={formatKyat(r.netWorth)}
            color={r.netWorth >= 0 ? th.green2 : th.red} />
          <CleanRow s={s} label="ဝင်" value={formatKyat(r.income)}
            color={th.green2} />
          <CleanRow s={s} label="ကုန်ကျ" value={formatKyat(r.expense)}
            color={th.red} />
          {r.debtRepay > 0 && <CleanRow s={s} label="အကြွေးဆပ်"
            value={formatKyat(r.debtRepay)} color={th.red} />}
          {r.transfer > 0 && <CleanRow s={s} label="ငွေလွဲ"
            value={formatKyat(r.transfer)} />}
          {r.frozen && <Text style={s.dim}>
            {r.frozen.estimated ? 'မှတ်တမ်း ခန့်မှန်း' : 'မှတ်တမ်း သိမ်းပြီး'}</Text>}
          {r.editedAfterFreeze &&
            <Text style={s.dim}>သိမ်းပြီးမှ ပြင်ထားတာ ရှိတယ်</Text>}
        </View>))}
    </View>)}
    {view === 'calendar' && (<View style={s.card}>
      <Text style={s.h2}>{monthLabel(month)} — နေ့အလိုက် ထွက်ငွေ</Text>
      <View style={s.calGrid}>
        {Array.from({ length: firstDow }, (_, i) => <View key={`e${i}`} style={s.calCell} />)}
        {Array.from({ length: daysInMonth }, (_, i) => {
          const d = `${month}-${String(i + 1).padStart(2, '0')}`;
          const exp = daily.get(d)?.expense ?? 0;
          const alpha = exp > 0 ? 0.25 + 0.75 * (exp / maxDay) : 0;
          return (<View key={d} style={[s.calCell, exp > 0 &&
            { backgroundColor: th.red, opacity: alpha }]}>
            <Text style={{ color: exp > 0 ? '#fff' : th.muted, fontSize: 12 }}>{i + 1}</Text>
          </View>);
        })}
      </View>
      <Text style={s.dim}>အနီ ရင့်လေ အဲဒီနေ့ ထွက်ငွေ များလေ။</Text>
    </View>)}
    <View style={s.card}>
      {([['ဝင်ငွေ', summary.income, th.green2, false],
        ['ကုန်ကျစရိတ်', summary.expense, th.red, false],
        ...(summary.debtBorrow > 0 ? [['အကြွေးယူ', summary.debtBorrow, th.muted, false]] : []),
        ...(summary.debtLend > 0 ? [['အကြွေးပေး', summary.debtLend, th.muted, false]] : []),
        ...(summary.debtCollect > 0 ? [['အကြွေးရ', summary.debtCollect, th.muted, false]] : []),
        ...(summary.inventoryBuy > 0 ? [['ကုန်ပစ္စည်း အကြွေးဝယ်', summary.inventoryBuy, th.muted, false]] : []),
        ...(summary.nonCashExpense > 0 ? [['အထဲက အကြွေးဝယ် ကုန်ကျစရိတ်', summary.nonCashExpense, th.muted, false]] : []),
        ...(summary.nonCashIncome > 0 ? [['အထဲက အကြွေးရောင်း ဝင်ငွေ', summary.nonCashIncome, th.muted, false]] : []),
        ['အကြွေးဆပ်', summary.debtRepay, th.muted, false],
        ['ငွေလွဲ', summary.transfer, th.muted, false],
        ...(summary.adjustNet !== 0 ? [['လက်ကျန် ညှိ', summary.adjustNet, th.muted, true]] : []),
        ['လက်ကျန်ငွေ', summary.net, summary.net >= 0 ? th.green2 : th.red, true]] as
        [string, number, string, boolean][]).map(([label, value, color, signed], i) => (
        <View key={label} style={[s.summaryRow, i > 0 && s.summaryRowBorder]}>
          <Text style={s.rowText}>{label}</Text>
          <Text style={[s.summaryNum, { color }]}>
            {signed && value >= 0 ? '+' : ''}{formatKyat(value)} ကျပ်</Text>
        </View>))}
    </View>
    {(() => { const ins = monthInsight(txs, month, todayYangon(), unit, cats);
      const row = (label: string, value: string, color?: string, bold = false) => (
        <View style={[s.summaryRow, s.summaryRowBorder]}>
          <Text style={[s.rowText, bold && { fontWeight: '700' }]}>{label}</Text>
          <Text numberOfLines={1} style={[s.rowText,
            { fontWeight: '700', color: color ?? th.text }]}>{value}</Text>
        </View>);
      return (<View style={s.card}>
        <Text style={s.h2}>လအကျဉ်း</Text>
        <View style={s.summaryRow}>
          <Text style={s.rowText}>လက်ကျန်ငွေ</Text>
          <Text numberOfLines={1} style={[s.rowText,
            { fontWeight: '700', color: ins.net >= 0 ? th.green2 : th.red }]}>
            {ins.net >= 0 ? '+' : ''}{formatKyat(ins.net)}</Text>
        </View>
        {row('အများဆုံး သုံးတာ', catName(ins.topExpenseCategoryId))}
        {row('အများဆုံး ပမာဏ', formatKyat(ins.topExpenseTotal))}
        {row('နေ့တိုင်း ပျမ်းမျှ', formatKyat(ins.dailyAvgExpense))}
        {row('လကုန် ခန့်မှန်း ကုန်ကျ', formatKyat(ins.projectedExpense))}
        {row('လကုန် လက်ကျန်ငွေ',
          `${ins.projectedNet >= 0 ? '+' : ''}${formatKyat(ins.projectedNet)}`,
          ins.projectedNet >= 0 ? th.green2 : th.red, true)}
      </View>); })()}
    <Pressable style={s.btn} onPress={async () => {
      try {
        const rows = txs.filter((x) => x.date.startsWith(month) &&
          (unit === 'all' || (x.unit ?? 'personal') === unit));
        const file = new File(Paths.cache, `kohtet-finance-${month}.csv`);
        if (file.exists) file.delete();
        file.create(); file.write(buildCsv(rows, ctx.wallets, cats));
        if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri);
      } catch { Alert.alert('CSV ထုတ်လို့ မရပါ'); }
    }}><Text style={s.btnText}>CSV ထုတ်မည် ({monthLabel(month)})</Text></Pressable>
  </ScrollView>);
}

function Settings({ ctx, s, dark, bioOn, setDark, setBio, syncPosCloud }:
  { ctx: Ctx; s: Styles; dark: boolean; bioOn: boolean;
    setDark: (d: boolean) => void; setBio: (b: boolean) => void;
    syncPosCloud: (code?: string, opts?: { force?: boolean }) =>
      Promise<{ ok: boolean; message: string; changedDays: number }> }) {
  const { th, wallets, cats, txs, reload } = ctx;
  const [adjWallet, setAdjWallet] = useState<number | null>(null);
  const [adjText, setAdjText] = useState('');
  const [invText, setInvText] = useState('');
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState('ကိုထက်');
  const [newPin, setNewPin] = useState('');
  const [newWallet, setNewWallet] = useState('');
  const [newCat, setNewCat] = useState('');
  const [catKind, setCatKind] = useState<'income' | 'expense'>('expense');
  const [budgets, setBudgets] = useState<Record<number, string>>({});
  const [progress, setProgress] = useState<number | null>(null);
  const [bridgeDir, setBridgeDir] = useState<string | null>(null);
  const [bridgeAuto, setBridgeAutoState] = useState(false);
  const [bridgeLast, setBridgeLast] = useState<number | null>(null);
  const [bridgeBusy, setBridgeBusy] = useState(false);
  const [nightlyOn, setNightlyOn] = useState(true);
  const [weeklyOn, setWeeklyOn] = useState(true);
  const [posCodeInput, setPosCodeInput] = useState('');
  const [posSavedCode, setPosSavedCode] = useState<string | null>(null);
  const [posLastAt, setPosLastAt] = useState<number | null>(null);
  const [posLastResult, setPosLastResult] = useState<string | null>(null);
  const [posBusy, setPosBusy] = useState(false);
  const [posMsg, setPosMsg] = useState('');
  const refreshPosCloud = useCallback(async () => {
    const st = await getPosCloudState();
    setPosSavedCode(st.code); setPosLastAt(st.lastAt);
    setPosLastResult(st.lastResult);
  }, []);
  useEffect(() => {
    let live = true;
    getPosCloudState().then((st) => {
      if (!live) return;
      setPosSavedCode(st.code); setPosLastAt(st.lastAt);
      setPosLastResult(st.lastResult);
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  async function doPosSaveAndSync() {
    if (posBusy) return;
    if (!isValidPairCode(posCodeInput)) {
      setPosMsg('ကုဒ် ပုံစံ မှားနေပါတယ် — POS မှာ ပြတဲ့ အက္ခရာ ၂၀ လုံး အပြည့် ရိုက်ပါ');
      return;
    }
    setPosBusy(true); setPosMsg('sync လုပ်နေပါတယ်…');
    try {
      await savePosPairCode(posCodeInput);
      const r = await syncPosCloud(normalizePairCode(posCodeInput),
        { force: true });
      setPosMsg(r.message); setPosCodeInput('');
      await refreshPosCloud();
    } catch { setPosMsg('သိမ်းမရပါ — နောက်မှ ပြန် စမ်းပါ'); }
    finally { setPosBusy(false); }
  }
  async function doPosSyncNow() {
    if (posBusy) return;
    setPosBusy(true); setPosMsg('sync လုပ်နေပါတယ်…');
    try {
      const r = await syncPosCloud(undefined, { force: true });
      setPosMsg(r.message);
      await refreshPosCloud();
    } catch { setPosMsg('sync မရပါ — နောက်မှ ပြန် စမ်းပါ'); }
    finally { setPosBusy(false); }
  }
  async function doPosDisconnect() {
    if (posBusy) return;
    Alert.alert('POS ချိတ်ဆက်မှု ဖြုတ်မလား',
      'ကုဒ် ဖျက်ပါမယ် — ဝင်ပြီးသား ဆိုင်စာရင်းတွေ မပျက်ပါ၊ ' +
      'နောက်ပိုင်း အလိုလို မဝင်တော့ပါ။',
      [{ text: 'မဖြုတ်ပါ' }, { text: 'ဖြုတ်မည်', onPress: async () => {
        await clearPosPairCode();
        setPosCodeInput(''); setPosMsg('ချိတ်ဆက်မှု ဖြုတ်ပြီး');
        await refreshPosCloud();
      } }]);
  }
  useEffect(() => { getMeta('nightly_on').then((v) => setNightlyOn(v !== '0')); }, []);
  useEffect(() => { getMeta('weekly_on').then((v) => setWeeklyOn(v !== '0')); }, []);
  useEffect(() => { getMeta('account_name').then((v) => { if (v) setName(v); }); }, []);
  const refreshBridge = useCallback(async () => {
    const st = await getBridgeState();
    setBridgeDir(st.dirUri); setBridgeAutoState(st.auto); setBridgeLast(st.lastExportAt);
  }, []);
  useEffect(() => { refreshBridge().catch(() => undefined); }, [refreshBridge]);
  async function doBridgeExport() {
    if (bridgeBusy) return;
    setBridgeBusy(true);
    try {
      let dir = bridgeDir;
      if (!dir) {
        dir = await pickBridgeDirectory();
        if (!dir) { setMsg('Folder မရွေးရသေးပါ'); return; }
        setBridgeDir(dir);
      }
      const r = await exportSnapshotToBridge();
      setMsg(r.ok ? 'ညီ တံတား ဖိုင် ထုတ်ပြီး (finance-snapshot.json)'
        : 'ထုတ်လို့ မရပါ — Folder ပြန် ရွေးကြည့်ပါ');
      await refreshBridge();
    } catch { setMsg('ထုတ်လို့ မရပါ'); } finally { setBridgeBusy(false); }
  }
  async function doBridgePick() {
    try {
      const dir = await pickBridgeDirectory();
      if (dir) { setBridgeDir(dir); setMsg(`Folder ရွေးပြီး: ${bridgeDirLabel(dir)}`); }
    } catch { setMsg('Folder ရွေးလို့ မရပါ'); }
  }
  async function doBridgeAuto(on: boolean) {
    if (on && !bridgeDir) {
      const dir = await pickBridgeDirectory().catch(() => null);
      if (!dir) { setMsg('အရင် Folder ရွေးပါ'); return; }
      setBridgeDir(dir);
    }
    await setBridgeAuto(on); setBridgeAutoState(on);
    if (on) scheduleBridgeAutoExport(500);
  }

  async function doUpdate() {
    setMsg('Update စစ်နေပါတယ်…');
    const r = await checkForUpdate(VERSION);
    if (r.status === 'error') setMsg(r.message);
    else if (r.status === 'up-to-date') setMsg(`နောက်ဆုံး version ဖြစ်ပါတယ် (${r.latest})`);
    else Alert.alert(`Version ${r.info.version} ရပါပြီ`, r.info.notes, [
      { text: 'နောက်မှ' },
      { text: 'Download & install', onPress: async () => {
        try { await downloadAndInstall(r.info.apkUrl, setProgress); }
        catch { setMsg('Download မအောင်မြင်ပါ'); } finally { setProgress(null); }
      } }]);
  }
  async function doImport() {
    const picked = await DocumentPicker.getDocumentAsync({ type: 'application/json' });
    if (picked.canceled || !picked.assets[0]) return;
    const json = await new File(picked.assets[0].uri).text();
    const payload = parseBackup(json);
    if (!payload) { setMsg('ဖိုင် မှားနေပါတယ်'); return; }
    const newest = ctx.txs.reduce<string | null>(
      (m, x) => (m === null || x.date > m ? x.date : m), null);
    const info = restoreInfo(payload, newest);
    Alert.alert('Backup ပြန်သွင်းမလား',
      `Backup ရက်စွဲ: ${info.exportedAt ? info.exportedAt.slice(0, 10) : 'မသိ'} · ` +
      `စာရင်း ${info.transactions} ခု\nလက်ရှိ data အားလုံး အစားထိုးပါမယ်။` +
      (info.olderThanCurrent
        ? '\nသတိ: ဒီ backup က လက်ရှိ စာရင်းထက် အဟောင်းပါ — ကိန်း နောက်ပြန် သွားမယ်၊ ' +
          'သွင်းပြီးသား စာရင်းတွေ ပျောက်ပြီး ထပ်ထည့်မိနိုင်ပါတယ်။'
        : ''),
      [{ text: 'မလုပ်ပါ' },
      { text: 'သွင်းမည်', onPress: async () => {
        setMsg(await importBackupJson(json) ? 'ပြန်သွင်းပြီး' : 'ဖိုင် မှားနေပါတယ်');
        await reload();
      } }]);
  }
  const toggle = (k: string) => setOpen(open === k ? null : k);
  const Row = ({ icon, color, label, sub, k, right }:
    { icon: string; color: string; label: string; sub?: string; k?: string;
      right?: React.ReactNode }) => (
    <Pressable style={s.setRow} onPress={k ? () => toggle(k) : undefined}>
      <View style={[s.setIcon, { backgroundColor: color }]}>
        <Text style={{ color: '#fff', fontWeight: '700' }}>{icon}</Text></View>
      <View style={{ flex: 1 }}><Text style={s.rowText}>{label}</Text>
        {!!sub && <Text style={s.dim}>{sub}</Text>}</View>
      {right ?? <Text style={s.dim}>›</Text>}
    </Pressable>);

  return (<ScrollView contentContainerStyle={s.pad}>
    <Text style={s.title}>ဆက်တင်</Text>
    <Text style={s.h}>အကောင့်</Text>
    <View style={s.card}>
      <Row icon="◎" color="#8A7BD8" label={name} sub="ကိုယ်ပိုင် အကောင့်" k="name" />
      {open === 'name' && (<View style={s.subPanel}>
        <TextInput style={s.input} value={name} onChangeText={setName} />
        <Pressable style={s.btn} onPress={async () => {
          await setMeta('account_name', name.trim() || 'ကိုထက်'); setMsg('အမည် သိမ်းပြီး');
        }}><Text style={s.btnText}>အမည် သိမ်းမည်</Text></Pressable></View>)}
    </View>
    <Text style={s.h}>လုံခြုံရေး</Text>
    <View style={s.card}>
      <Row icon="#" color={th.red} label="PIN ပြောင်းရန်" sub="ဖွင့်ထားသည်" k="pin" />
      {open === 'pin' && (<View style={s.subPanel}>
        <TextInput style={s.input} value={newPin} onChangeText={setNewPin}
          keyboardType="number-pad" secureTextEntry maxLength={6} placeholder="PIN အသစ် ၄–၆ လုံး"
          placeholderTextColor={th.muted} />
        <Pressable style={s.btn} onPress={async () => {
          if (!/^\d{4,6}$/.test(newPin)) { setMsg('PIN ၄–၆ လုံး ရိုက်ပါ'); return; }
          await setPin(newPin); setNewPin(''); setMsg('PIN ပြောင်းပြီး');
        }}><Text style={s.btnText}>PIN ပြောင်းမည်</Text></Pressable></View>)}
      <Row icon="◎" color={th.green} label="Fingerprint" sub={bioOn ? 'ဖွင့်ထားသည်' : 'ပိတ်ထားသည်'}
        right={<Switch value={bioOn} onValueChange={setBio} trackColor={{ true: th.green }} />} />
    </View>
    <Text style={s.h}>အသွင်အပြင်</Text>
    <View style={s.card}>
      <Row icon="☾" color="#C9AE72" label="အမှောင် / အလင်း" sub={dark ? 'အမှောင်' : 'အလင်း'}
        right={<Switch value={dark} onValueChange={setDark} trackColor={{ true: th.green }} />} />
    </View>
    <Text style={s.h}>Data</Text>
    <View style={s.card}>
      <Pressable style={s.setRow} onPress={() => ctx.openScreen('debts')}>
        <View style={[s.setIcon, { backgroundColor: th.red }]}>
          <Text style={{ color: '#fff', fontWeight: '700' }}>ကြွေး</Text></View>
        <View style={{ flex: 1 }}><Text style={s.rowText}>အကြွေး</Text>
          <Text style={s.dim}>ရစရာ / ပေးစရာ</Text></View>
        <Text style={s.dim}>›</Text></Pressable>
      <Pressable style={s.setRow} onPress={() => ctx.openScreen('budget')}>
        <View style={[s.setIcon, { backgroundColor: '#C9AE72' }]}>
          <Text style={{ color: '#fff', fontWeight: '700' }}>%</Text></View>
        <View style={{ flex: 1 }}><Text style={s.rowText}>ဘတ်ဂျက်</Text>
          <Text style={s.dim}>အမျိုးအစား အလိုက် တိုးတက်မှု</Text></View>
        <Text style={s.dim}>›</Text></Pressable>
      <Pressable style={s.setRow} onPress={() => ctx.openScreen('recurring')}>
        <View style={[s.setIcon, { backgroundColor: '#6E87A8' }]}>
          <Text style={{ color: '#fff', fontWeight: '700' }}>↻</Text></View>
        <View style={{ flex: 1 }}><Text style={s.rowText}>လစဉ် ပုံမှန်</Text>
          <Text style={s.dim}>အလိုလို ထည့်ပေးမည့် စာရင်း</Text></View>
        <Text style={s.dim}>›</Text></Pressable>
      <Row icon="☁" color={th.green} label="Backup" sub="ဖိုင် ထုတ် / ပြန်သွင်း" k="backup" />
      {open === 'backup' && (<View style={s.subPanel}>
        <Pressable style={s.btn} onPress={() => exportBackupFile().catch(() => setMsg('မအောင်မြင်ပါ'))}>
          <Text style={s.btnText}>Backup ဖိုင် ထုတ်မည် (share)</Text></Pressable>
        <Pressable style={s.btn} onPress={doImport}>
          <Text style={s.btnText}>Backup ပြန်သွင်းမည်</Text></Pressable></View>)}
      <Row icon="▣" color="#6E87A8" label="အိတ်များ"
        sub={`${wallets.filter((w) => !w.archived).length} အိတ်`} k="wallets" />
      {open === 'wallets' && (<View style={s.subPanel}>
        <TextInput style={s.input} value={newWallet} onChangeText={setNewWallet}
          placeholder="အိတ်နာမည်" placeholderTextColor={th.muted} />
        <Pressable style={s.btn} onPress={async () => {
          if (!newWallet.trim()) return;
          await addWallet({ ownerId: DEFAULT_OWNER_ID, name: newWallet.trim(), type: 'other',
            currency: 'MMK', openingBalance: 0, openingDate: todayYangon(), archived: false,
            sort: wallets.length });
          setNewWallet(''); await reload();
        }}><Text style={s.btnText}>အိတ် ထည့်မည်</Text></Pressable>
        {wallets.filter((w) => !w.archived).map((w) => (
          <Pressable key={w.id} style={s.listCard}
            onLongPress={async () => { await archiveWallet(w.id); await reload(); }}>
            <Text style={s.rowText}>{w.name} (ကြာကြာနှိပ်ရင် ပိတ်မည်)</Text></Pressable>))}
      </View>)}
      <Row icon="=" color={th.green} label="လက်ကျန်ငွေ ညှိရန်"
        sub="လက်ထဲ အမှန်ရှိငွေနဲ့ စာရင်း တိုက်ရန်" k="adjust" />
      {open === 'adjust' && (() => {
        const activeW = wallets.filter((w) => !w.archived);
        const sel = activeW.find((w) => w.id === adjWallet) ?? activeW[0];
        const book = sel ? walletBalance(sel, txs) : 0;
        const actual = adjText.trim() ? parseAmount(adjText) : null;
        const plan = actual !== null ? planCashAdjustment(book, actual) : null;
        return (<View style={s.subPanel}>
          <Text style={s.dim}>အရင် စာရင်းမှာ အကြွေးယူတုန်းက အိတ်ထဲ မပေါင်းထားလို့ လက်ကျန် လွဲနေနိုင်ပါတယ်။ လက်ထဲ အမှန် ရေတွက်ပြီး ရိုက်ပါ — ကွာခြားချက်ကိုပဲ ညှိစာရင်း ထည့်မယ်၊ ဝင်ငွေ/ကုန်ကျစရိတ် မဟုတ်ပါ။</Text>
          <View style={s.chipRow}>{activeW.map((w) => (
            <Pressable key={w.id} style={[s.chip, sel?.id === w.id && s.chipActive]}
              onPress={() => setAdjWallet(w.id)}>
              <Text style={[s.chipText, sel?.id === w.id && s.chipTextActive]}>{w.name}</Text></Pressable>))}
          </View>
          <Text style={s.rowText}>စာရင်းထဲ လက်ကျန်: {formatKyat(book)} ကျပ်</Text>
          <TextInput style={s.input} value={adjText} onChangeText={setAdjText}
            keyboardType="numeric" placeholder="လက်ထဲ အမှန်ရှိငွေ"
            placeholderTextColor={th.muted} />
          {actual !== null && (plan
            ? <Text style={s.rowText}>ညှိပြီးရင်: {formatKyat(actual)} ကျပ်
                ({plan.diff > 0 ? '+' : ''}{formatKyat(plan.diff)})</Text>
            : <Text style={s.rowText}>စာရင်းနဲ့ ကိုက်နေပြီ — ညှိစရာ မလိုပါ</Text>)}
          <Pressable style={s.btn} onPress={() => {
            if (!sel || !plan || actual === null) { setMsg('ပမာဏ စစ်ပါ'); return; }
            Alert.alert('လက်ကျန်ငွေ ညှိမလား?',
              `${sel.name}: ${formatKyat(book)} → ${formatKyat(actual)} ကျပ် (${plan.diff > 0 ? '+' : ''}${formatKyat(plan.diff)})`,
              [{ text: 'မလုပ်ပါ' }, { text: 'ညှိမည်', onPress: async () => {
                const catId = await ensureFlagCategory(cats, 'လက်ကျန် ညှိ', plan.type, 'adjust');
                await addTransaction({ ownerId: DEFAULT_OWNER_ID, type: plan.type,
                  amount: plan.amount, walletId: sel.id, toWalletId: null,
                  categoryId: catId, fee: 0, unit: 'personal', date: todayYangon(),
                  note: 'လက်ကျန် ညှိ', payee: null, photo: null,
                  source: 'adjust', sourceRef: null });
                setAdjText(''); setMsg('လက်ကျန် ညှိပြီး'); await reload();
              } }]);
          }}><Text style={s.btnText}>အတည်ပြုပြီး ညှိမည်</Text></Pressable>
        </View>); })()}
      <Row icon="▤" color="#7E97B8" label="ကုန်ပစ္စည်း ညှိရန်"
        sub="ဆိုင်ပစ္စည်း အမှန်တန်ဖိုးနဲ့ စာရင်း တိုက်ရန်" k="invadjust" />
      {open === 'invadjust' && (() => {
        const book = inventoryTotal(txs, cats);
        const actual = invText.trim() ? parseAmount(invText) : null;
        const plan = actual !== null ? planCashAdjustment(book, actual) : null;
        const sel = wallets.filter((w) => !w.archived)[0];
        return (<View style={s.subPanel}>
          <Text style={s.dim}>ပစ္စည်း ရောင်းပြီး/သုံးပြီး လျော့သွားရင် လက်ရှိ ပစ္စည်း တန်ဖိုး အမှန်ကို ရိုက်ပါ — ကွာခြားချက်ကိုပဲ ညှိစာရင်း ထည့်မယ်၊ ငွေသားနဲ့ ဝင်ငွေ/ကုန်ကျစရိတ် မပြောင်းပါ။</Text>
          <Text style={s.rowText}>စာရင်းထဲ ကုန်ပစ္စည်း: {formatKyat(book)} ကျပ်</Text>
          <TextInput style={s.input} value={invText} onChangeText={setInvText}
            keyboardType="numeric" placeholder="ပစ္စည်း တန်ဖိုး အမှန်"
            placeholderTextColor={th.muted} />
          {actual !== null && (plan
            ? <Text style={s.rowText}>ညှိပြီးရင်: {formatKyat(actual)} ကျပ်
                ({plan.diff > 0 ? '+' : ''}{formatKyat(plan.diff)})</Text>
            : <Text style={s.rowText}>စာရင်းနဲ့ ကိုက်နေပြီ — ညှိစရာ မလိုပါ</Text>)}
          <Pressable style={s.btn} onPress={() => {
            if (!sel || !plan || actual === null) { setMsg('ပမာဏ စစ်ပါ'); return; }
            Alert.alert('ကုန်ပစ္စည်း ညှိမလား?',
              `${formatKyat(book)} → ${formatKyat(actual)} ကျပ် (${plan.diff > 0 ? '+' : ''}${formatKyat(plan.diff)})`,
              [{ text: 'မလုပ်ပါ' }, { text: 'ညှိမည်', onPress: async () => {
                const catId = await ensureFlagCategory(cats, 'ကုန်ပစ္စည်း ညှိ', plan.type, 'inventoryAdjust');
                await addTransaction({ ownerId: DEFAULT_OWNER_ID, type: plan.type,
                  amount: plan.amount, walletId: sel.id, toWalletId: null,
                  categoryId: catId, fee: 0, unit: 'shop', date: todayYangon(),
                  note: 'ကုန်ပစ္စည်း ညှိ', payee: null, photo: null,
                  source: 'adjust', sourceRef: null, nonCash: true });
                setInvText(''); setMsg('ကုန်ပစ္စည်း ညှိပြီး'); await reload();
              } }]);
          }}><Text style={s.btnText}>အတည်ပြုပြီး ညှိမည်</Text></Pressable>
        </View>); })()}
      <Row icon="◆" color="#B98F96" label="အမျိုးအစားများ"
        sub={`${cats.filter((c) => !c.archived).length} မျိုး`} k="cats" />
      {open === 'cats' && (<View style={s.subPanel}>
        <View style={s.chipRow}>
          {([['expense', 'ထွက်ငွေ'], ['income', 'ဝင်ငွေ']] as const).map(([k, label]) => (
            <Pressable key={k} style={[s.chip, catKind === k && s.chipActive]}
              onPress={() => setCatKind(k)}>
              <Text style={[s.chipText, catKind === k && s.chipTextActive]}>{label}</Text></Pressable>))}
        </View>
        <TextInput style={s.input} value={newCat} onChangeText={setNewCat}
          placeholder="အမျိုးအစား နာမည်" placeholderTextColor={th.muted} />
        <Pressable style={s.btn} onPress={async () => {
          if (!newCat.trim()) return;
          await addCategory({ ownerId: DEFAULT_OWNER_ID, name: newCat.trim(), kind: catKind,
            icon: null, color: null, budget: 0, archived: false, sort: cats.length,
            nonExpense: defaultNonExpense(newCat.trim()) });
          setNewCat(''); await reload();
        }}><Text style={s.btnText}>အမျိုးအစား ထည့်မည်</Text></Pressable>
        {cats.filter((c) => !c.archived).map((c) => (
          <View key={c.id} style={s.listCardCol}>
            <Pressable onLongPress={async () => { await archiveCategory(c.id); await reload(); }}>
              <Text style={s.rowText}>{c.kind === 'income' ? 'ဝင်' : 'ထွက်'} · {c.name}
                {c.budget > 0 ? ` · ဘတ်ဂျက် ${formatKyat(c.budget)}` : ''} (ကြာကြာနှိပ်ရင် ပိတ်မည်)</Text>
            </Pressable>
            {c.kind === 'expense' && (<View style={s.budgetRow}>
              <TextInput style={[s.input, { flex: 1 }]} keyboardType="number-pad"
                placeholder="လစဉ် ဘတ်ဂျက် (0 = မရှိ)" placeholderTextColor={th.muted}
                value={budgets[c.id] ?? (c.budget ? String(c.budget) : '')}
                onChangeText={(v) => setBudgets({ ...budgets, [c.id]: v })} />
              <Pressable style={s.smallBtn} onPress={async () => {
                const n = Number(budgets[c.id] ?? c.budget);
                if (!Number.isSafeInteger(n) || n < 0) { setMsg('ဘတ်ဂျက် မှားနေပါတယ်'); return; }
                await setCategoryBudget(c.id, n); await reload(); setMsg('ဘတ်ဂျက် သိမ်းပြီး');
              }}><Text style={s.btnText}>သိမ်း</Text></Pressable>
            </View>)}
            {c.kind === 'expense' && (!c.nonExpense || c.nonExpense === 'debtRepay'
              || c.nonExpense === 'transfer') && (<Pressable style={s.smallBtn} onPress={async () => {
              const next = c.nonExpense === null ? 'debtRepay'
                : c.nonExpense === 'debtRepay' ? 'transfer' : null;
              await setCategoryNonExpense(c.id, next); await reload();
              setMsg('အမျိုးအစား သတ်မှတ်ချက် ပြောင်းပြီး');
            }}><Text style={s.btnText}>သတ်မှတ်ချက်: {c.nonExpense === 'debtRepay'
              ? 'အကြွေးဆပ် (ကုန်ကျစရိတ် မဟုတ်)'
              : c.nonExpense === 'transfer' ? 'ငွေလွဲ (ကုန်ကျစရိတ် မဟုတ်)'
              : 'ကုန်ကျစရိတ်'} — နှိပ်ပြီး ပြောင်းရန်</Text></Pressable>)}
          </View>))}
      </View>)}
    </View>
    <Text style={s.h}>ညီ တံတား</Text>
    <View style={s.card}>
      <Row icon="ညီ" color={th.green} label="ညီ တံတား"
        sub={bridgeDir ? `Folder: ${bridgeDirLabel(bridgeDir)}` : 'Folder မရွေးရသေး'} k="bridge" />
      {open === 'bridge' && (<View style={s.subPanel}>
        <Text style={s.dim}>ရွေးထားတဲ့ Folder ထဲ finance-snapshot.json ထုတ်ပေးမယ်။
          ညီက ဖတ်ရုံပဲ ရမယ် — ပြင်ခွင့် မရှိ၊ PIN မပါပါ။
          Download folder ရွေးတာ အဆင်ပြေဆုံးပါ။
          ဒီ Folder ထဲက ဖိုင်ကို တခြား app တွေလည်း ဖတ်နိုင်ပါတယ်။</Text>
        <Text style={s.dim}>{bridgeLast
          ? `နောက်ဆုံး ထုတ်ချိန်: ${new Date(bridgeLast).toLocaleString()} ` +
            `(${snapshotAge(bridgeLast, Date.now()).hours} နာရီ ကြာပြီ)`
          : 'မထုတ်ရသေးပါ'}</Text>
        {!!bridgeLast && snapshotAge(bridgeLast, Date.now()).stale && (
          <Text style={{ color: th.red }}>၄၈ နာရီ ကျော်ပြီ — ညီ ကိန်း အဟောင်း
            ဖြစ်နေမယ်၊ အခု ထုတ်ပါနော်</Text>)}
        <Pressable style={s.btn} onPress={doBridgePick}>
          <Text style={s.btnText}>Folder ရွေးမည်</Text></Pressable>
        <Pressable style={s.btn} onPress={doBridgeExport} disabled={bridgeBusy}>
          <Text style={s.btnText}>{bridgeBusy ? 'ထုတ်နေပါတယ်…' : 'အခု ထုတ်မည်'}</Text></Pressable>
        <Row icon="↻" color="#6E87A8" label="အလိုလို ထုတ်"
          sub="App ဖွင့်ချိန်နဲ့ စာရင်း ထည့်ပြီးချိန်"
          right={<Switch value={bridgeAuto} onValueChange={doBridgeAuto}
            trackColor={{ true: th.green }} />} />
      </View>)}
    </View>
    <Text style={s.h}>POS auto sync</Text>
    <View style={s.card}>
      <Pressable style={s.setRow} onPress={() => toggle('possync')}>
        <View style={[s.setIcon, { backgroundColor: th.green }]}>
          <Text style={{ color: '#fff', fontWeight: '700' }}>POS</Text></View>
        <View style={{ flex: 1 }}><Text style={s.rowText}>POS auto sync</Text>
          <Text style={s.dim}>{posSavedCode
            ? `ချိတ်ထားသည် · ${maskPairCode(posSavedCode)}`
            : 'ကုဒ် မထည့်ရသေး'}</Text></View>
        <Text style={s.dim}>›</Text>
      </Pressable>
      {open === 'possync' && (<View style={s.subPanel}>
        <Text style={s.dim}>POS app မှာ ထုတ်တဲ့ ချိတ်ဆက် ကုဒ်ကို ဒီမှာ
          တစ်ခါ ရိုက်ထားရင် Finance ဖွင့်တိုင်း ဆိုင် နေ့စဉ် အကျဉ်းချုပ်
          အလိုလို ဝင်မယ် — ဖိုင် ပို့စရာ မလိုတော့ပါ။ ဆိုင်ငွေ သီးသန့်ပဲ
          ဝင်မယ်၊ ကိုယ်ပိုင်/ကားငွေ မထိပါ။ တစ်ရက်တည်း ထပ်ဝင်ရင်
          ပြင်ရုံပဲ၊ နှစ်ခါ မထပ်ပါ။</Text>
        {posSavedCode ? (<>
          <Text style={s.rowText}>သိမ်းထားတဲ့ ကုဒ်: {maskPairCode(posSavedCode)}</Text>
          <Text style={s.dim}>{posLastAt
            ? `နောက်ဆုံး sync: ${new Date(posLastAt).toLocaleString()}` +
              (posLastResult ? ` · ${posLastResult}` : '')
            : 'မ sync ရသေးပါ'}</Text>
          <Pressable style={s.btn} onPress={doPosSyncNow} disabled={posBusy}>
            <Text style={s.btnText}>{posBusy ? 'sync လုပ်နေပါတယ်…' : 'အခု sync လုပ်မည်'}</Text>
          </Pressable>
        </>) : null}
        <TextInput style={s.input} value={posCodeInput}
          onChangeText={(v) =>
            setPosCodeInput(groupPairCode(normalizePairCode(v).slice(0, 20)))}
          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"
          placeholderTextColor={th.muted}
          autoCapitalize="characters" autoCorrect={false} maxLength={24} />
        <Pressable style={s.btn} onPress={doPosSaveAndSync} disabled={posBusy}>
          <Text style={s.btnText}>{posSavedCode
            ? 'ကုဒ် အသစ် သိမ်းပြီး sync လုပ်မည်'
            : 'သိမ်းပြီး sync လုပ်မည်'}</Text>
        </Pressable>
        {posSavedCode ? (
          <Pressable style={[s.btn, { backgroundColor: th.red }]}
            onPress={doPosDisconnect} disabled={posBusy}>
            <Text style={s.btnText}>ချိတ်ဆက်မှု ဖြုတ်မည်</Text>
          </Pressable>) : null}
        {!!posMsg && <Text style={s.rowText}>{posMsg}</Text>}
      </View>)}
    </View>
    <View style={s.card}>
      <Row icon="◔" color="#7E97B8" label="ညစဉ် အကျဉ်းချုပ်"
        sub="ည ၉ နာရီ notification — ဒီနေ့ ဝင်/ထွက်/လက်ကျန်ငွေ"
        right={<Switch value={nightlyOn} trackColor={{ true: th.green }}
          onValueChange={async (v) => { setNightlyOn(v);
            await setMeta('nightly_on', v ? '1' : '0');
            if (v) scheduleNightlySummary(); else cancelNightlySummary(); }} />} />
      <Row icon="◔" color="#5FA8A0" label="အပတ်စဉ် အကျဉ်းချုပ်"
        sub="တနင်္ဂနွေ ည ၉ နာရီ — အဲဒီနေ့ ညစဉ်အစား ဒါပဲ လာမယ်"
        right={<Switch value={weeklyOn} trackColor={{ true: th.green }}
          onValueChange={async (v) => { setWeeklyOn(v);
            await setMeta('weekly_on', v ? '1' : '0');
            scheduleNightlySummary(); }} />} />
    </View>
    <Text style={s.h}>အကြောင်း</Text>
    <View style={s.card}>
      <Row icon="i" color={th.muted} label="App အကြောင်း" sub={`v${VERSION}`} k="about" />
      {open === 'about' && (<View style={s.subPanel}>
        {progress !== null && <Text style={s.rowText}>Download {progress}%</Text>}
        <Pressable style={s.btn} onPress={doUpdate}>
          <Text style={s.btnText}>Update စစ်မည်</Text></Pressable>
        <Text style={s.dim}>Data ဖုန်းထဲမှာပဲ ရှိပါတယ်။ Analytics မပါ။
          Update စစ်ချိန်ပဲ အင်တာနက် သုံးပါတယ်။</Text>
      </View>)}
    </View>
    {!!msg && <Text style={s.rowText}>{msg}</Text>}
  </ScrollView>);
}

function ScreenHead({ ctx, s, title }: { ctx: Ctx; s: Styles; title: string }) {
  return (<View style={s.dayHead}>
    <Pressable onPress={() => ctx.openScreen(null)}><Text style={s.arrowText}>‹ ပြန်</Text></Pressable>
    <Text style={s.title}>{title}</Text><View style={{ width: 52 }} /></View>);
}

function DebtKindPicker({ ctx, s, direction, kind, setKind, catId, setCatId, amount }:
  { ctx: Ctx; s: Styles; direction: DebtDirection; kind: DebtEntryKind;
    setKind: (k: DebtEntryKind) => void; catId: number | null;
    setCatId: (id: number | null) => void; amount: number }) {
  const { th, cats } = ctx;
  const entry = debtEntryTx(direction, kind);
  const realCats = entry.needsCategory
    ? cats.filter((c) => !c.archived && c.kind === entry.needsCategory && !c.nonExpense)
    : [];
  const pv = amount > 0 ? debtEntryPreview(direction, kind, amount) : null;
  const seg = (active: boolean) => [s.seg, active && s.segActive];
  const segText = (active: boolean) => [s.segText, active && s.segTextActive];
  const signed = (v: number) => `${v > 0 ? '+' : ''}${formatKyat(v)}`;
  return (<View style={{ gap: 8 }}>
    <Text style={s.label}>အမျိုးအစား</Text>
    {direction === 'i_owe' ? (<>
      <View style={s.segRow}>
        <Pressable style={seg(kind === 'loan')} onPress={() => setKind('loan')}>
          <Text style={segText(kind === 'loan')}>ချေးငွေ ယူ</Text></Pressable>
        <Pressable style={seg(kind !== 'loan')}
          onPress={() => setKind(kind === 'loan' ? 'tradeInventory' : kind)}>
          <Text style={segText(kind !== 'loan')}>ဈေး အကြွေးဝယ်</Text></Pressable>
      </View>
      {kind !== 'loan' && (
        <View style={s.segRow}>
          <Pressable style={seg(kind === 'tradeInventory')}
            onPress={() => setKind('tradeInventory')}>
            <Text style={segText(kind === 'tradeInventory')}>ဆိုင်ပစ္စည်း</Text></Pressable>
          <Pressable style={seg(kind === 'tradeExpense')}
            onPress={() => setKind('tradeExpense')}>
            <Text style={segText(kind === 'tradeExpense')}>သုံးဖို့</Text></Pressable>
        </View>)}
    </>) : (
      <View style={s.segRow}>
        <Pressable style={seg(kind === 'lend')} onPress={() => setKind('lend')}>
          <Text style={segText(kind === 'lend')}>ချေးငွေ ပေး</Text></Pressable>
        <Pressable style={seg(kind === 'creditSale')} onPress={() => setKind('creditSale')}>
          <Text style={segText(kind === 'creditSale')}>အကြွေးရောင်း</Text></Pressable>
      </View>)}
    {entry.needsCategory && (<>
      <Text style={s.label}>{entry.needsCategory === 'expense'
        ? 'ကုန်ကျစရိတ် အမျိုးအစား' : 'ဝင်ငွေ အမျိုးအစား'}</Text>
      <View style={s.chipRow}>{realCats.map((c) => (
        <Pressable key={c.id} style={[s.chip, catId === c.id && s.chipActive]}
          onPress={() => setCatId(c.id)}>
          <Text style={[s.chipText, catId === c.id && s.chipTextActive]}>{c.name}</Text>
        </Pressable>))}</View>
    </>)}
    {pv && (<View style={s.miniCard}>
      <Text style={s.dim}>ဒီလို ဖြစ်မယ်</Text>
      <CleanRow s={s} label="ပမာဏ" value={formatKyat(amount)} bold />
      <CleanRow s={s} label="ငွေသား"
        value={pv.cashDelta === 0 ? 'မပြောင်း' : signed(pv.cashDelta)}
        color={pv.cashDelta > 0 ? th.green2 : pv.cashDelta < 0 ? th.red : undefined} />
      {pv.inventoryDelta > 0 && <CleanRow s={s} label="ကုန်ပစ္စည်း"
        value={signed(pv.inventoryDelta)} color={th.green2} />}
      {pv.expenseDelta > 0 && <CleanRow s={s} label="ကုန်ကျစရိတ်"
        value={signed(pv.expenseDelta)} color={th.red} />}
      {pv.incomeDelta > 0 && <CleanRow s={s} label="ဝင်ငွေ"
        value={signed(pv.incomeDelta)} color={th.green2} />}
      <CleanRow s={s} label={direction === 'i_owe' ? 'ပေးစရာ' : 'ရစရာ'}
        value={signed(direction === 'i_owe' ? pv.payableDelta : pv.receivableDelta)}
        color={direction === 'i_owe' ? th.red : th.green2} />
      <CleanRow s={s} label="အသားတင်" bold
        value={pv.netWorthDelta === 0 ? 'မပြောင်း' : signed(pv.netWorthDelta)}
        color={pv.netWorthDelta > 0 ? th.green2 :
          pv.netWorthDelta < 0 ? th.red : undefined} />
    </View>)}
  </View>);
}

function DebtsScreen({ ctx, s }: { ctx: Ctx; s: Styles }) {
  const { th, debts, payments, txs, cats, wallets, reload } = ctx;
  const [dir, setDir] = useState<DebtDirection>('i_owe');
  const [kind, setKind] = useState<DebtEntryKind>('loan');
  const [catId, setCatId] = useState<number | null>(null);
  const [person, setPerson] = useState('');
  const [amountText, setAmountText] = useState('');
  const [due, setDue] = useState('');
  const [unit, setUnit] = useState<Unit>('personal');
  const [note, setNote] = useState('');
  const [payFor, setPayFor] = useState<number | null>(null);
  const [topFor, setTopFor] = useState<number | null>(null);
  const [topKind, setTopKind] = useState<DebtEntryKind>('loan');
  const [topCatId, setTopCatId] = useState<number | null>(null);
  const [topText, setTopText] = useState('');
  const [topDue, setTopDue] = useState('');
  const [topNote, setTopNote] = useState('');
  const [payText, setPayText] = useState('');
  const [openNotes, setOpenNotes] = useState<Set<number>>(new Set());
  const [walletId, setWalletId] = useState<number | null>(null);
  const [msg, setMsg] = useState('');
  const today = todayYangon();
  const soon = new Date(Date.parse(today) + 7 * 86400000).toISOString().slice(0, 10);
  const totals = debtTotals(debts, payments, txs);
  const inventory = inventoryTotal(txs, cats);
  const activeWallets = wallets.filter((w) => !w.archived);
  const cashMoves = (k: DebtEntryKind) => k === 'loan' || k === 'lend';
  async function entryTx(direction: DebtDirection, k: DebtEntryKind,
    chosenCatId: number | null, amt: number, txUnit: Unit, who: string,
    txNote: string): Promise<boolean> {
    const entry = debtEntryTx(direction, k);
    let useCatId = chosenCatId;
    if (entry.categoryName && entry.flag)
      useCatId = await ensureFlagCategory(cats, entry.categoryName, entry.type, entry.flag);
    if (!useCatId) { setMsg('အမျိုးအစား ရွေးပါ'); return false; }
    await addTransaction({ ownerId: DEFAULT_OWNER_ID, type: entry.type, amount: amt,
      walletId: walletId ?? activeWallets[0]?.id ?? 0, toWalletId: null,
      categoryId: useCatId, fee: 0, unit: txUnit, date: today,
      note: txNote, payee: who, photo: null, source: 'debt', sourceRef: null,
      nonCash: entry.nonCash });
    return true;
  }
  async function add() {
    const amt = parseAmount(amountText);
    if (!person.trim() || amt === null || amt <= 0) { setMsg('နာမည်နဲ့ ပမာဏ စစ်ပါ'); return; }
    const dueNorm = due.trim() ? normalizeDateInput(due) : null;
    if (due.trim() && !dueNorm) { setMsg('ရက်စွဲ 2027-04-22 သို့မဟုတ် 2027/04/22 ပုံစံ ရိုက်ပါ'); return; }
    if (debtEntryTx(dir, kind).needsCategory && !catId) { setMsg('အမျိုးအစား ရွေးပါ'); return; }
    const existing = findExistingDebt(debts, person, dir, unit);
    if (existing) {
      setMsg(`${existing.person} စာရင်း ရှိပြီးသား — အပေါ်က ကတ်မှာ "ထည့်မည်" နှိပ်ပါနော်`);
      setTopFor(existing.id); setTopText(amountText);
      setTopKind(kind); setTopCatId(catId); return;
    }
    await addDebt({ ownerId: DEFAULT_OWNER_ID, person: person.trim(), direction: dir,
      principal: amt, interestRateBp: 0, openedDate: today, dueDate: dueNorm,
      unit, note: note || null, archived: false, kind });
    await entryTx(dir, kind, catId, amt, unit, person.trim(),
      `${person.trim()} ${DEBT_KIND_LABEL[kind as DebtKind]}`);
    setPerson(''); setAmountText(''); setDue(''); setNote(''); setMsg('အကြွေး ထည့်ပြီး');
    await reload();
  }
  async function topUp(d: Debt) {
    const amt = parseAmount(topText);
    const plan = planDebtTopUp(d, amt ?? 0, payments, txs, today, topNote);
    if (typeof plan === 'string') { setMsg('ထပ်ထည့်မည့် ပမာဏ စစ်ပါ'); return; }
    const dueNorm = topDue.trim() ? normalizeDateInput(topDue) : null;
    if (topDue.trim() && !dueNorm) { setMsg('ရက်စွဲ 2027-04-22 သို့မဟုတ် 2027/04/22 ပုံစံ ရိုက်ပါ'); return; }
    if (debtEntryTx(d.direction, topKind).needsCategory && !topCatId) {
      setMsg('အမျိုးအစား ရွေးပါ'); return; }
    const changed = await topUpDebt(plan.debtId, plan.amount, plan.note, dueNorm,
      nextDebtKind(d.kind, topKind));
    if (changed !== 1) { setMsg('ထပ်ထည့်လို့ မရပါ — စာရင်း ပြန်စစ်ပါ'); return; }
    await entryTx(d.direction, topKind, topCatId, plan.amount, d.unit, d.person,
      `${d.person} ${DEBT_KIND_LABEL[topKind as DebtKind]} ထပ်`);
    setTopFor(null); setTopText(''); setTopDue(''); setTopNote('');
    setMsg(`${d.person} အကြွေး ထပ်ထည့်ပြီး — ကျန် ${formatKyat(plan.newRemaining)}`);
    await reload();
  }
  async function pay(d: Debt, full: boolean) {
    const rem = debtRemaining(d, payments, txs);
    const amt = full ? rem : parseAmount(payText);
    if (amt === null || amt <= 0 || amt > rem) { setMsg('ဆပ်ပမာဏ စစ်ပါ (ကျန်ငွေထက် မကျော်ရ)'); return; }
    const cash = debtCashTx(d.direction, 'pay');
    const payCatId = await ensureFlagCategory(cats, cash.categoryName, cash.type, cash.flag);
    const txId = await addTransaction({ ownerId: DEFAULT_OWNER_ID,
      type: d.direction === 'i_owe' ? 'expense' : 'income', amount: amt,
      walletId: walletId ?? activeWallets[0]?.id ?? 0, toWalletId: null,
      categoryId: payCatId, fee: 0, unit: d.unit, date: today,
      note: `${d.person} အကြွေး`, payee: d.person, photo: null,
      source: 'debt', sourceRef: null, nonCash: false });
    await addDebtPayment({ ownerId: DEFAULT_OWNER_ID, debtId: d.id,
      transactionId: txId, amount: amt, date: today });
    setPayFor(null); setPayText(''); setMsg('ဆပ်ပြီး စာရင်း ထည့်ပြီး');
    await checkBudgetAlerts();
    await reload();
  }
  const walletChips = (label: string) => (<>
    <Text style={s.label}>{label}</Text>
    <View style={s.chipRow}>{activeWallets.map((w) => {
      const active = (walletId ?? activeWallets[0]?.id) === w.id;
      return (<Pressable key={w.id} style={[s.chip, active && s.chipActive]}
        onPress={() => setWalletId(w.id)}>
        <Text style={[s.chipText, active && s.chipTextActive]}>{w.name}</Text></Pressable>); })}
    </View></>);
  const list = debts.filter((d) => !d.archived && d.direction === dir);
  return (<ScrollView contentContainerStyle={s.pad}>
    <ScreenHead ctx={ctx} s={s} title="အကြွေး" />
    <View style={s.row3}>
      <View style={[s.miniCard, { flex: 1 }]}><Text style={s.dim}>ရစရာ စုစုပေါင်း</Text>
        <Text style={[s.miniNum, { color: th.green2 }]}>{formatKyat(totals.receivable)}</Text></View>
      <View style={[s.miniCard, { flex: 1 }]}><Text style={s.dim}>ပေးစရာ စုစုပေါင်း</Text>
        <Text style={[s.miniNum, { color: th.red }]}>{formatKyat(totals.payable)}</Text></View>
    </View>
    {inventory !== 0 && (<View style={s.miniCard}>
      <CleanRow s={s} label="ကုန်ပစ္စည်း ပိုင်ဆိုင်မှု"
        value={formatKyat(inventory)} bold />
      <Text style={s.dim}>ပစ္စည်း လျော့ရင် ဆက်တင် → ကုန်ပစ္စည်း ညှိရန် မှာ
        အမှန်အတိုင်း ညှိပါ</Text>
    </View>)}
    <View style={s.segRow}>
      {([['i_owe', 'ပေးစရာ'], ['owe_me', 'ရစရာ']] as [DebtDirection, string][]).map(([d, label]) => (
        <Pressable key={d} style={[s.seg, dir === d && s.segActive]}
          onPress={() => { setDir(d); setKind(d === 'i_owe' ? 'loan' : 'lend'); setCatId(null); }}>
          <Text style={[s.segText, dir === d && s.segTextActive]}>{label}</Text></Pressable>))}
    </View>
    {list.length === 0 && <Text style={s.dim}>မရှိသေးပါ</Text>}
    {list.map((d) => {
      const rem = debtRemaining(d, payments, txs);
      const dueSoon = rem > 0 && d.dueDate !== null && d.dueDate <= soon;
      return (<View key={d.id} style={[s.listCardCol, dueSoon && { borderColor: th.red }]}>
        <View style={s.listCardInner}>
          <View style={[s.dot, { backgroundColor: rem > 0 ? (d.direction === 'i_owe' ? th.red : th.green) : th.muted }]} />
          <Text style={[s.rowText, { flex: 1 }]} numberOfLines={1}>{d.person}</Text>
          <Text numberOfLines={1} adjustsFontSizeToFit
            style={[s.rowText, { fontWeight: '700',
              color: rem > 0 ? (d.direction === 'i_owe' ? th.red : th.green2) : th.green2 }]}>
            {rem > 0 ? `ကျန် ${formatKyat(rem)}` : 'ပြီးပြီ ✓'}</Text>
        </View>
        <CleanRow s={s} label="အမျိုးအစား"
          value={DEBT_KIND_LABEL[d.kind ?? 'legacy']} />
        <CleanRow s={s} label="လုပ်ငန်း" value={UNIT_LABEL[d.unit]} />
        <CleanRow s={s} label="စုစုပေါင်း" value={formatKyat(d.principal)} />
        {d.principal - rem > 0 && <CleanRow s={s} label="ဆပ်ပြီး"
          value={formatKyat(d.principal - rem)} />}
        {d.dueDate && <CleanRow s={s} label="ဆပ်ရမည့်ရက်" value={d.dueDate}
          color={dueSoon ? th.red : undefined} />}
        {d.note && <DebtNoteHistory s={s} note={d.note}
          expanded={openNotes.has(d.id)}
          onToggle={() => setOpenNotes((prev) => {
            const next = new Set(prev);
            if (next.has(d.id)) next.delete(d.id); else next.add(d.id);
            return next;
          })} />}
        {dueSoon && <Text style={{ color: th.red }}>
          {d.dueDate !== null && d.dueDate < today ? 'ရက်ကျော်နေပြီ' : 'ဆပ်ရမည့်ရက် နီးပြီ'}</Text>}
        {topFor !== d.id && payFor !== d.id && (
          <View style={s.debtBtnRow}>
            {rem > 0 && (
              <Pressable style={s.debtBtn} onPress={() => { setPayFor(d.id); setPayText(''); }}>
                <Text style={s.debtBtnText}>{d.direction === 'i_owe' ? 'ဆပ်မည်' : 'ရပြီ'}</Text></Pressable>)}
            <Pressable style={s.debtBtnAlt}
              onPress={() => { setTopFor(d.id); setTopText(''); setTopDue(''); setTopNote('');
                setTopKind(d.direction === 'i_owe' ? 'loan' : 'lend'); setTopCatId(null); }}>
              <Text style={s.debtBtnAltText}>ထည့်မည်</Text></Pressable>
          </View>)}
        {topFor === d.id && (<View style={{ gap: 8 }}>
          <Text style={s.label}>{d.person} ကို အကြွေး ထပ်ထည့်ရန် (လက်ရှိ ကျန် {formatKyat(rem)})</Text>
          <DebtKindPicker ctx={ctx} s={s} direction={d.direction} kind={topKind}
            setKind={setTopKind} catId={topCatId} setCatId={setTopCatId}
            amount={parseAmount(topText) ?? 0} />
          {cashMoves(topKind) && walletChips(
            `အိတ် (${d.direction === 'i_owe' ? 'ငွေ ဝင်မည့်အိတ်' : 'ငွေ ထွက်မည့်အိတ်'})`)}
          <TextInput style={s.input} value={topText} onChangeText={setTopText}
            keyboardType="numeric" placeholder="ထပ်ထည့်မည့် ပမာဏ"
            placeholderTextColor={th.muted} />
          <TextInput style={s.input} value={topDue} onChangeText={setTopDue}
            placeholder="ဆပ်ရမည့်ရက် အသစ် YYYY-MM-DD (မပြောင်းရင် ဗလာ)"
            placeholderTextColor={th.muted} />
          <TextInput style={s.input} value={topNote} onChangeText={setTopNote}
            placeholder="မှတ်ချက် (ရှိရင်)" placeholderTextColor={th.muted} />
          <View style={s.row3}>
            <Pressable style={[s.btn, { flex: 1, backgroundColor: th.green2 }]}
              onPress={() => topUp(d)}>
              <Text style={s.btnText}>ထည့်မည်</Text></Pressable>
            <Pressable style={[s.btn, { flex: 1 }]} onPress={() => setTopFor(null)}>
              <Text style={s.btnText}>မလုပ်တော့ပါ</Text></Pressable>
          </View>
        </View>)}
        {rem > 0 && payFor === d.id && (<View style={{ gap: 8 }}>
          {walletChips('အိတ်')}
          <TextInput style={s.input} value={payText} onChangeText={setPayText}
            keyboardType="numeric" placeholder="တစ်စိတ်တစ်ပိုင်း ပမာဏ"
            placeholderTextColor={th.muted} />
          <View style={s.row3}>
            <Pressable style={[s.btn, { flex: 1 }]} onPress={() => pay(d, false)}>
              <Text style={s.btnText}>ဒီပမာဏ ဆပ်မည်</Text></Pressable>
            <Pressable style={[s.btn, { flex: 1, backgroundColor: th.green2 }]}
              onPress={() => pay(d, true)}>
              <Text style={s.btnText}>အကုန် ဆပ်မည်</Text></Pressable>
          </View>
        </View>)}
        <Pressable onLongPress={async () => { await archiveDebt(d.id); await reload(); }}>
          <Text style={s.dim}>ကြာကြာနှိပ်ရင် ပိတ်မည်</Text></Pressable>
      </View>);
    })}
    <Text style={s.h}>အကြွေး အသစ် ထည့်ရန်</Text>
    <Text style={s.dim}>ရှိပြီးသား လူဆိုရင် အပေါ်က ကတ်မှာ "ထည့်မည်" နှိပ်ပါ — ကတ် အသစ် မဖြစ်ပါ။</Text>
    <TextInput style={s.input} value={person} onChangeText={setPerson}
      placeholder="လူနာမည်" placeholderTextColor={th.muted} />
    <TextInput style={s.input} value={amountText} onChangeText={setAmountText}
      keyboardType="numeric" placeholder="ပမာဏ" placeholderTextColor={th.muted} />
    <DebtKindPicker ctx={ctx} s={s} direction={dir} kind={kind}
      setKind={(k) => { setKind(k); setCatId(null);
        if (k === 'tradeInventory' || k === 'creditSale') setUnit('shop'); }}
      catId={catId} setCatId={setCatId} amount={parseAmount(amountText) ?? 0} />
    <TextInput style={s.input} value={due} onChangeText={setDue}
      placeholder="ဆပ်ရမည့်ရက် YYYY-MM-DD (မရှိရင် ဗလာ)" placeholderTextColor={th.muted} />
    {cashMoves(kind) && walletChips(
      `အိတ် (${dir === 'i_owe' ? 'ငွေ ဝင်မည့်အိတ်' : 'ငွေ ထွက်မည့်အိတ်'})`)}
    <Text style={s.label}>လုပ်ငန်း</Text>
    <View style={s.chipRow}>
      {(['shop', 'car', 'personal'] as Unit[]).map((u) => (
        <Pressable key={u} style={[s.chip, unit === u && s.chipActive]} onPress={() => setUnit(u)}>
          <Text style={[s.chipText, unit === u && s.chipTextActive]}>{UNIT_LABEL[u]}</Text></Pressable>))}
    </View>
    <TextInput style={s.input} value={note} onChangeText={setNote}
      placeholder="မှတ်ချက်" placeholderTextColor={th.muted} />
    {!!msg && <Text style={s.rowText}>{msg}</Text>}
    <Pressable style={s.btn} onPress={add}><Text style={s.btnText}>ထည့်မည်</Text></Pressable>
  </ScrollView>);
}

function BudgetScreen({ ctx, s }: { ctx: Ctx; s: Styles }) {
  const { th, txs, cats, month, reload } = ctx;
  const rows = budgetRows(txs, cats, month);
  const suggestions = budgetSuggestions(txs, cats, month);
  const catName = (id: number) => cats.find((c) => c.id === id)?.name ?? '—';
  return (<ScrollView contentContainerStyle={s.pad}>
    <ScreenHead ctx={ctx} s={s} title="ဘတ်ဂျက်" />
    <MonthSwitch ctx={ctx} s={s} />
    {rows.length === 0 && <Text style={s.dim}>
      ဘတ်ဂျက် သတ်မှတ်ထားတာ မရှိသေးပါ။ ဆက်တင် → အမျိုးအစားများ မှာ သတ်မှတ်ပါ။</Text>}
    {suggestions.length > 0 && (<>
      <Text style={s.h}>အကြံပြု ဘတ်ဂျက် (ပြီးခဲ့တဲ့လ ကုန်ကျမှု)</Text>
      <Text style={s.dim}>အလိုလို မသိမ်းပါ — အတည်ပြုမှ သိမ်းမယ်။</Text>
      {suggestions.map((g) => (
        <View key={g.categoryId} style={s.listCardCol}>
          <Text style={[s.rowText, { fontWeight: '700' }]}>{g.categoryName}</Text>
          <CleanRow s={s} label="ပြီးခဲ့တဲ့လ" value={formatKyat(g.suggested)} />
          <Pressable style={s.btn} onPress={async () => {
            await setCategoryBudget(g.categoryId, g.suggested); await reload();
          }}><Text style={s.btnText}>ဒီပမာဏ ဘတ်ဂျက် သိမ်းမည်</Text></Pressable>
        </View>))}
    </>)}
    {rows.map((r) => (
      <View key={r.categoryId} style={[s.listCardCol, r.over && { borderColor: th.red }]}>
        <View style={s.listCardInner}>
          <Text style={[s.rowText, { flex: 1 }]}>{catName(r.categoryId)}</Text>
          <Text style={[s.rowText, { color: r.over ? th.red : th.green2, fontWeight: '700' }]}>
            {r.pct}%</Text>
        </View>
        <View style={s.barTrack}>
          <View style={[s.barFill, { width: `${Math.min(100, r.pct)}%`,
            backgroundColor: r.over ? th.red : th.green }]} />
        </View>
        <CleanRow s={s} label="သုံးပြီး" value={formatKyat(r.spent)}
          color={r.over ? th.red : undefined} />
        <CleanRow s={s} label="ဘတ်ဂျက်" value={formatKyat(r.budget)} />
        {r.over
          ? <CleanRow s={s} label="ကျော်နေပြီ"
              value={formatKyat(r.spent - r.budget)} color={th.red} bold />
          : <CleanRow s={s} label="ကျန်"
              value={formatKyat(r.budget - r.spent)} color={th.green2} bold />}
      </View>))}
  </ScrollView>);
}

function RecurringScreen({ ctx, s }: { ctx: Ctx; s: Styles }) {
  const { th, recurring, cats, wallets, reload } = ctx;
  const [type, setType] = useState<'income' | 'expense'>('expense');
  const [amountText, setAmountText] = useState('');
  const [dayText, setDayText] = useState('1');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [walletId, setWalletId] = useState<number | null>(null);
  const [unit, setUnit] = useState<Unit>('personal');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  const activeWallets = wallets.filter((w) => !w.archived);
  const activeCats = cats.filter((c) => !c.archived && c.kind === type &&
    c.nonExpense !== 'debtBorrow' && c.nonExpense !== 'debtLend' && c.nonExpense !== 'adjust'
    && c.nonExpense !== 'inventory' && c.nonExpense !== 'inventoryAdjust');
  const catName = (id: number) => cats.find((c) => c.id === id)?.name ?? '—';
  const walletName = (id: number) => wallets.find((w) => w.id === id)?.name ?? '';
  async function add() {
    const amt = parseAmount(amountText);
    const day = Number(dayText);
    if (amt === null || amt <= 0 || !categoryId ||
        !Number.isInteger(day) || day < 1 || day > 31) {
      setMsg('ပမာဏ/အမျိုးအစား/ရက် (၁–၃၁) စစ်ပါ'); return;
    }
    await addRecurring({ ownerId: DEFAULT_OWNER_ID, type, amount: amt, categoryId,
      walletId: walletId ?? activeWallets[0]?.id ?? 0, unit, dayOfMonth: day,
      note: note || null, active: true });
    setAmountText(''); setNote(''); setMsg('လစဉ် ပုံမှန် ထည့်ပြီး');
    await reload();
  }
  return (<ScrollView contentContainerStyle={s.pad}>
    <ScreenHead ctx={ctx} s={s} title="လစဉ် ပုံမှန်" />
    <Text style={s.dim}>လတိုင်း သတ်မှတ်ရက် ရောက်ရင် app ဖွင့်ချိန်မှာ စာရင်း အလိုလို ဝင်မယ် (တစ်လ တစ်ခါပဲ)။</Text>
    {recurring.length === 0 && <Text style={s.dim}>မရှိသေးပါ</Text>}
    {recurring.map((r) => (
      <View key={r.id} style={s.listCardCol}>
        <View style={s.listCardInner}>
          <View style={[s.dot, { backgroundColor: r.type === 'income' ? th.green : th.red }]} />
          <View style={{ flex: 1 }}>
            <Text style={s.rowText}>{catName(r.categoryId)} · {formatKyat(r.amount)}</Text>
            <Text style={s.dim}>လတိုင်း {r.dayOfMonth} ရက် · {walletName(r.walletId)} · {UNIT_LABEL[r.unit]}
              {r.note ? ` · ${r.note}` : ''}</Text>
          </View>
          <Switch value={r.active} trackColor={{ true: th.green }}
            onValueChange={async (v) => { await setRecurringActive(r.id, v); await reload(); }} />
        </View>
        <Pressable onLongPress={() => Alert.alert('ဖျက်မလား', '', [
          { text: 'မဖျက်ပါ' },
          { text: 'ဖျက်မည်', onPress: async () => { await deleteRecurring(r.id); await reload(); } }])}>
          <Text style={s.dim}>ကြာကြာနှိပ်ရင် ဖျက်မည်</Text></Pressable>
      </View>))}
    <Text style={s.h}>အသစ် ထည့်ရန်</Text>
    <View style={s.segRow}>
      {([['expense', 'ထွက်ငွေ'], ['income', 'ဝင်ငွေ']] as const).map(([k, label]) => (
        <Pressable key={k} style={[s.seg, type === k && s.segActive]}
          onPress={() => { setType(k); setCategoryId(null); }}>
          <Text style={[s.segText, type === k && s.segTextActive]}>{label}</Text></Pressable>))}
    </View>
    <Text style={s.label}>အမျိုးအစား</Text>
    <View style={s.chipRow}>{activeCats.map((c) => (
      <Pressable key={c.id} style={[s.chip, categoryId === c.id && s.chipActive]}
        onPress={() => setCategoryId(c.id)}>
        <Text style={[s.chipText, categoryId === c.id && s.chipTextActive]}>{c.name}</Text></Pressable>))}
    </View>
    <Text style={s.label}>အိတ်</Text>
    <View style={s.chipRow}>{activeWallets.map((w) => {
      const active = (walletId ?? activeWallets[0]?.id) === w.id;
      return (<Pressable key={w.id} style={[s.chip, active && s.chipActive]}
        onPress={() => setWalletId(w.id)}>
        <Text style={[s.chipText, active && s.chipTextActive]}>{w.name}</Text></Pressable>); })}
    </View>
    <Text style={s.label}>လုပ်ငန်း</Text>
    <View style={s.chipRow}>
      {(['shop', 'car', 'personal'] as Unit[]).map((u) => (
        <Pressable key={u} style={[s.chip, unit === u && s.chipActive]} onPress={() => setUnit(u)}>
          <Text style={[s.chipText, unit === u && s.chipTextActive]}>{UNIT_LABEL[u]}</Text></Pressable>))}
    </View>
    <TextInput style={s.input} value={amountText} onChangeText={setAmountText}
      keyboardType="numeric" placeholder="ပမာဏ" placeholderTextColor={th.muted} />
    <TextInput style={s.input} value={dayText} onChangeText={setDayText}
      keyboardType="number-pad" placeholder="လတိုင်း ဘယ်ရက် (၁–၃၁)" placeholderTextColor={th.muted} />
    <TextInput style={s.input} value={note} onChangeText={setNote}
      placeholder="မှတ်ချက်" placeholderTextColor={th.muted} />
    {!!msg && <Text style={s.rowText}>{msg}</Text>}
    <Pressable style={s.btn} onPress={add}><Text style={s.btnText}>ထည့်မည်</Text></Pressable>
  </ScrollView>);
}


function NetWorthScreen({ ctx, s }: { ctx: Ctx; s: Styles }) {
  const { th, wallets, debts, payments, txs, month, cats } = ctx;
  const nw = netWorth(wallets, debts, payments, txs, cats);
  const series = netWorthSeries(wallets, debts, payments, txs, month, 6, cats);
  const vals = series.map((x) => x.total);
  const min = Math.min(...vals); const max = Math.max(...vals);
  const W = 320; const H = 140; const pad = 14;
  const pts = series.map((x, i) => {
    const px = pad + (i * (W - pad * 2)) / Math.max(1, series.length - 1);
    const py = max === min ? H / 2 : H - pad - ((x.total - min) / (max - min)) * (H - pad * 2);
    return { ...x, px, py };
  });
  const change = vals[vals.length - 1] - vals[0];
  return (<ScrollView contentContainerStyle={s.pad}>
    <ScreenHead ctx={ctx} s={s} title="အသားတင် ပိုင်ဆိုင်မှု" />
    <View style={s.card}>
      <Text style={s.dim}>လက်ရှိ</Text>
      <Text style={[s.bigNum, { color: nw.total >= 0 ? th.green2 : th.red }]}>
        {formatKyat(nw.total)} ကျပ်</Text>
      <Text style={s.dim}>၆ လ အတွင်း {change >= 0 ? '+' : ''}{formatKyat(change)} ကျပ်</Text>
    </View>
    <View style={[s.card, { alignItems: 'center' }]}>
      <Svg width={W} height={H}>
        <Polyline points={pts.map((q) => `${q.px},${q.py}`).join(' ')}
          fill="none" stroke={th.green} strokeWidth={3} />
        {pts.map((q) => (<Circle key={q.month} cx={q.px} cy={q.py} r={4} fill={th.green2} />))}
      </Svg>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', width: W }}>
        {series.map((x) => (<Text key={x.month} style={s.dim}>{Number(x.month.slice(5, 7))}လ</Text>))}
      </View>
    </View>
    {series.slice().reverse().map((x) => (
      <View key={x.month} style={s.listCard}>
        <Text style={[s.rowText, { flex: 1 }]}>{monthLabel(x.month)} လကုန်</Text>
        <Text style={[s.rowText, { color: x.total >= 0 ? th.green2 : th.red, fontWeight: '700' }]}>
          {formatKyat(x.total)}</Text>
      </View>))}
    <View style={s.card}>
      <Text style={s.h2}>အသေးစိတ်</Text>
      <View style={s.summaryRow}><Text style={s.rowText}>စုစုပေါင်း ငွေကျပ်</Text>
        <Text numberOfLines={1} style={[s.rowText, { fontWeight: '700' }]}>
          {formatKyat(nw.walletsTotal)}</Text></View>
      <View style={[s.summaryRow, s.summaryRowBorder]}>
        <Text style={s.rowText}>ကုန်ပစ္စည်း</Text>
        <Text numberOfLines={1} style={[s.rowText, { fontWeight: '700' }]}>
          {formatKyat(nw.inventory)}</Text></View>
      <View style={[s.summaryRow, s.summaryRowBorder]}>
        <Text style={s.rowText}>ရစရာ</Text>
        <Text numberOfLines={1} style={[s.rowText, { fontWeight: '700' }]}>
          {formatKyat(nw.receivable)}</Text></View>
      <View style={[s.summaryRow, s.summaryRowBorder]}>
        <Text style={s.rowText}>ပေးစရာ</Text>
        <Text numberOfLines={1}
          style={[s.rowText, { color: th.red, fontWeight: '700' }]}>
          {nw.payable > 0 ? `-${formatKyat(nw.payable)}` : formatKyat(nw.payable)}</Text></View>
      <View style={[s.summaryRow, s.summaryRowBorder]}>
        <Text style={[s.rowText, { fontWeight: '700' }]}>အသားတင်</Text>
        <Text numberOfLines={1} adjustsFontSizeToFit
          style={[s.summaryNum, { color: nw.total >= 0 ? th.green2 : th.red }]}>
          {formatKyat(nw.total)}</Text></View>
    </View>
  </ScrollView>);
}

function GoalsScreen({ ctx, s }: { ctx: Ctx; s: Styles }) {
  const { th, goals, contributions, reload } = ctx;
  const [name, setName] = useState('');
  const [targetText, setTargetText] = useState('');
  const [deadline, setDeadline] = useState('');
  const [note, setNote] = useState('');
  const [addFor, setAddFor] = useState<number | null>(null);
  const [addText, setAddText] = useState('');
  const [msg, setMsg] = useState('');
  const today = todayYangon();
  async function add() {
    const target = parseAmount(targetText);
    if (!name.trim() || target === null || target <= 0) { setMsg('နာမည်နဲ့ ပန်းတိုင် ပမာဏ စစ်ပါ'); return; }
    const dl = deadline.trim() ? normalizeDateInput(deadline) : null;
    if (deadline.trim() && !dl) { setMsg('ရက်စွဲ 2027-04-22 သို့မဟုတ် 2027/04/22 ပုံစံ ရိုက်ပါ'); return; }
    await addGoal({ ownerId: DEFAULT_OWNER_ID, name: name.trim(), target,
      deadline: dl, note: note || null, archived: false });
    setName(''); setTargetText(''); setDeadline(''); setNote(''); setMsg('ပန်းတိုင် ထည့်ပြီး');
    await reload();
  }
  async function contribute(g: Goal) {
    const amt = parseAmount(addText);
    if (amt === null || amt <= 0) { setMsg('ပမာဏ စစ်ပါ'); return; }
    await addGoalContribution({ ownerId: DEFAULT_OWNER_ID, goalId: g.id, amount: amt,
      date: today, note: null });
    setAddFor(null); setAddText(''); setMsg('စုငွေ မှတ်ပြီး');
    await reload();
  }
  const active = goals.filter((g) => !g.archived);
  return (<ScrollView contentContainerStyle={s.pad}>
    <ScreenHead ctx={ctx} s={s} title="စုငွေ ပန်းတိုင်" />
    {active.length === 0 && <Text style={s.dim}>မရှိသေးပါ</Text>}
    {active.map((g) => { const pr = goalProgress(g, contributions);
      const log = contributions.filter((c) => c.goalId === g.id).slice(-3).reverse();
      return (<View key={g.id} style={s.listCardCol}>
        <View style={s.listCardInner}>
          <Text style={[s.h2, { flex: 1 }]}>{g.name}</Text>
          <Text style={{ color: pr.done ? th.green2 : th.text, fontWeight: '800' }}>
            {pr.done ? 'ပြည့်ပြီ ✓' : `${pr.pct}%`}</Text>
        </View>
        <View style={s.barTrack}><View style={[s.barFill,
          { width: `${pr.pct}%`, backgroundColor: th.green }]} /></View>
        <CleanRow s={s} label="စုပြီး" value={formatKyat(pr.saved)}
          color={th.green2} />
        <CleanRow s={s} label="ပန်းတိုင်" value={formatKyat(g.target)} />
        {!pr.done && <CleanRow s={s} label="ကျန်"
          value={formatKyat(pr.remaining)} bold />}
        {g.deadline && <CleanRow s={s} label="နောက်ဆုံးရက်" value={g.deadline} />}
        {g.note && <CleanRow s={s} label="မှတ်ချက်" value={g.note} wrap />}
        {log.map((c) => (<CleanRow key={c.id} s={s} label={c.date}
          value={`+${formatKyat(c.amount)}`} color={th.green2} />))}
        {addFor !== g.id
          ? <Pressable style={s.btn} onPress={() => { setAddFor(g.id); setAddText(''); }}>
              <Text style={s.btnText}>စုငွေ ထည့်မည်</Text></Pressable>
          : (<View style={{ gap: 8 }}>
              <TextInput style={s.input} value={addText} onChangeText={setAddText}
                keyboardType="numeric" placeholder="ပမာဏ" placeholderTextColor={th.muted} />
              <Pressable style={s.btn} onPress={() => contribute(g)}>
                <Text style={s.btnText}>မှတ်မည်</Text></Pressable>
            </View>)}
        <Pressable onLongPress={async () => { await archiveGoal(g.id); await reload(); }}>
          <Text style={s.dim}>ကြာကြာနှိပ်ရင် ပိတ်မည်</Text></Pressable>
      </View>); })}
    <Text style={s.h}>ပန်းတိုင် အသစ်</Text>
    <Text style={s.label}>ပန်းတိုင် နာမည်</Text>
    <TextInput style={s.input} value={name} onChangeText={setName}
      placeholder="ပန်းတိုင် နာမည် (ဥပမာ ကား အသစ်)" placeholderTextColor={th.muted} />
    <Text style={s.label}>ပန်းတိုင် ပမာဏ (ကျပ်)</Text>
    <TextInput style={s.input} value={targetText} onChangeText={setTargetText}
      keyboardType="numeric" placeholder="ပန်းတိုင် ပမာဏ" placeholderTextColor={th.muted} />
    <Text style={s.label}>နောက်ဆုံးရက် (မရှိရင် ဗလာထား)</Text>
    <TextInput style={s.input} value={deadline} onChangeText={setDeadline}
      placeholder="2027-04-22 သို့မဟုတ် 2027/04/22" placeholderTextColor={th.muted} />
    <Text style={s.label}>မှတ်ချက်</Text>
    <TextInput style={s.input} value={note} onChangeText={setNote}
      placeholder="မှတ်ချက်" placeholderTextColor={th.muted} />
    {!!msg && <Text style={s.rowText}>{msg}</Text>}
    <Pressable style={s.btn} onPress={add}><Text style={s.btnText}>ထည့်မည်</Text></Pressable>
    <Text style={s.dim}>မှတ်ချက်: စုငွေ မှတ်တာက မှတ်တမ်းသက်သက်ပါ၊ အိတ်ငွေ မပြောင်းပါ။</Text>
  </ScrollView>);
}


type Styles = ReturnType<typeof makeStyles>;
function makeStyles(th: Theme) {
  return StyleSheet.create({
    flex: { flex: 1 },
    pad: { padding: 16, paddingTop: 52, paddingBottom: 130, gap: 10 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
    title: { fontSize: 24, fontWeight: '700', color: th.text },
    h: { fontSize: 17, fontWeight: '700', color: th.text, marginTop: 10 },
    h2: { fontSize: 16, fontWeight: '700', color: th.text },
    label: { fontWeight: '600', color: th.text, marginTop: 6 },
    dim: { color: th.muted, fontSize: 13 }, err: { color: th.red },
    rowText: { color: th.text, fontSize: 15 },
    card: { backgroundColor: th.card, borderWidth: 1, borderColor: th.border,
      borderRadius: 18, padding: 16, gap: 6 },
    miniCard: { backgroundColor: th.card, borderWidth: 1, borderColor: th.border,
      borderRadius: 16, padding: 12, gap: 4 },
    row3: { flexDirection: 'row', gap: 10 },
    summaryRow: { flexDirection: 'row', justifyContent: 'space-between',
      alignItems: 'center', paddingVertical: 8 },
    summaryRowBorder: { borderTopWidth: 1, borderTopColor: th.border },
    summaryNum: { fontSize: 20, fontWeight: '800' },
    cleanRow: { flexDirection: 'row', justifyContent: 'space-between',
      alignItems: 'center', gap: 12, paddingVertical: 4 },
    cleanLabel: { color: th.text, fontSize: 15, flex: 1 },
    cleanValue: { color: th.text, fontSize: 15, fontWeight: '600',
      textAlign: 'right', flexShrink: 0 },
    noteRow: { flexDirection: 'row', justifyContent: 'space-between',
      alignItems: 'center', gap: 12, paddingVertical: 7,
      borderTopWidth: 1, borderTopColor: th.border },
    noteMore: { borderWidth: 1, borderColor: th.border, borderRadius: 12,
      paddingVertical: 10, alignItems: 'center', marginTop: 6 },
    noteMoreText: { color: th.text, fontWeight: '700', fontSize: 14 },
    bigNum: { fontSize: 34, fontWeight: '800', color: th.text },
    bigNum2: { fontSize: 28, fontWeight: '800', color: th.text },
    miniNum: { fontSize: 17, fontWeight: '700' },
    listCard: { flexDirection: 'row', alignItems: 'center', gap: 10,
      backgroundColor: th.card, borderWidth: 1, borderColor: th.border,
      borderRadius: 14, padding: 13 },
    listCardCol: { backgroundColor: th.card, borderWidth: 1, borderColor: th.border,
      borderRadius: 14, padding: 13, gap: 8 },
    listCardInner: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    dot: { width: 14, height: 14, borderRadius: 7 },
    input: { borderWidth: 1, borderColor: th.border, borderRadius: 12, padding: 12,
      fontSize: 16, color: th.text, backgroundColor: th.card },
    pin: { borderWidth: 1, borderColor: th.border, borderRadius: 12, padding: 12,
      fontSize: 24, width: 190, textAlign: 'center', letterSpacing: 8, color: th.text,
      backgroundColor: th.card },
    btn: { backgroundColor: th.green, borderRadius: 14, padding: 15, alignItems: 'center' },
    smallBtn: { backgroundColor: th.green, borderRadius: 12, paddingHorizontal: 16,
      justifyContent: 'center' },
    btnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
    debtBtnRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
    debtBtn: { backgroundColor: th.green, borderRadius: 999,
      paddingHorizontal: 20, paddingVertical: 8, alignItems: 'center' },
    debtBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
    debtBtnAlt: { borderWidth: 1, borderColor: th.green, borderRadius: 999,
      paddingHorizontal: 20, paddingVertical: 8, alignItems: 'center' },
    debtBtnAltText: { color: th.green, fontWeight: '700', fontSize: 14 },
    segRow: { flexDirection: 'row', backgroundColor: th.card, borderWidth: 1,
      borderColor: th.border, borderRadius: 999, padding: 4, gap: 4 },
    seg: { flex: 1, borderRadius: 999, paddingVertical: 9, alignItems: 'center' },
    segTab: { borderRadius: 22, paddingVertical: 7, gap: 2 },
    segActive: { backgroundColor: th.green },
    segText: { color: th.muted, fontWeight: '600' },
    segTextActive: { color: '#fff' },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { borderWidth: 1, borderColor: th.border, borderRadius: 999,
      paddingHorizontal: 14, paddingVertical: 9, backgroundColor: th.card },
    chipActive: { backgroundColor: th.green, borderColor: th.green },
    chipText: { color: th.text }, chipTextActive: { color: '#fff', fontWeight: '700' },
    chipActive2: { borderWidth: 1, borderColor: th.green, borderRadius: 12, padding: 10 },
    monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
      backgroundColor: th.card, borderWidth: 1, borderColor: th.border, borderRadius: 14,
      paddingHorizontal: 8, paddingVertical: 6 },
    arrow: { paddingHorizontal: 14, paddingVertical: 4 },
    arrowText: { color: th.text, fontSize: 22 },
    monthText: { color: th.text, fontWeight: '700', fontSize: 16 },
    dayHead: { flexDirection: 'row', justifyContent: 'space-between',
      alignItems: 'center', marginTop: 8, marginBottom: 6 },
    amountInput: { textAlign: 'center', paddingVertical: 6 },
    donutCenter: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0,
      alignItems: 'center', justifyContent: 'center' },
    barTrack: { height: 8, borderRadius: 4, backgroundColor: th.border, overflow: 'visible' },
    barFill: { height: 8, borderRadius: 4 },
    budgetMark: { position: 'absolute', top: -3, width: 2, height: 14, backgroundColor: th.text },
    barsRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end',
      paddingTop: 12 },
    barCol: { alignItems: 'center', gap: 4, flex: 1 },
    barPair: { flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 132 },
    vBar: { width: 14, borderRadius: 4 },
    calGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingTop: 8 },
    calCell: { width: '12.5%', aspectRatio: 1, borderRadius: 10, alignItems: 'center',
      justifyContent: 'center', backgroundColor: th.bg },
    setRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
    setIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center',
      justifyContent: 'center' },
    subPanel: { gap: 10, paddingVertical: 10 },
    budgetRow: { flexDirection: 'row', gap: 8 },
    pendingWrap: { position: 'absolute', left: 14, right: 14, bottom: 110 },
    nyiDel: { paddingHorizontal: 10, paddingVertical: 8 },
    tabBar: { position: 'absolute', left: 14, right: 14, bottom: 18, flexDirection: 'row',
      backgroundColor: th.card, borderWidth: 1, borderColor: th.border, borderRadius: 26,
      paddingHorizontal: 8, paddingTop: 10, paddingBottom: 8,
      shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 16, elevation: 10 },
    tabBtn: { flex: 1, alignItems: 'center', gap: 2 },
    tabIcon: { fontSize: 21 }, tabLabel: { fontSize: 11, fontWeight: '600' },
    tabDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: th.green2, marginTop: 2 },
    fabWrap: { flex: 1, alignItems: 'center', gap: 2 },
    fab: { width: 56, height: 56, borderRadius: 28, backgroundColor: th.green,
      alignItems: 'center', justifyContent: 'center', marginTop: -30,
      borderWidth: 3, borderColor: th.bg, elevation: 8 },
    fabText: { color: '#fff', fontSize: 30, fontWeight: '700', lineHeight: 32 },
  });
}
