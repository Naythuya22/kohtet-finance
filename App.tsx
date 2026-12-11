import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import Constants from 'expo-constants';
import {
  addCategory, addTransaction, addWallet, archiveCategory, archiveWallet,
  getMeta, listCategories, listTransactions, listWallets, setMeta,
  softDeleteTransaction, undoDeleteTransaction,
} from './src/data/db';
import { findDuplicate, monthSummary, todayYangon, validateTx, walletBalance } from './src/domain/finance';
import { formatKyat, lakhLabel, parseAmount } from './src/domain/money';
import { DEFAULT_OWNER_ID, type Category, type Transaction, type TxType, type Wallet } from './src/domain/types';
import { hasPin, setPin, tryBiometric, verifyPin } from './src/services/auth';
import { exportBackupFile, importBackupJson, maybeDailySnapshot } from './src/services/backup';
import { checkForUpdate } from './src/services/updater';
import { downloadAndInstall } from './src/services/updateDownload';

const VERSION = Constants.expoConfig?.version ?? '0.1.0';
const DEFAULT_WALLETS = [
  { name: 'လက်ငွေ', type: 'cash' as const }, { name: 'KPay', type: 'kpay' as const },
  { name: 'Wave', type: 'wave' as const }, { name: 'ဘဏ်', type: 'bank' as const }];
const DEFAULT_CATS: { name: string; kind: 'income' | 'expense' }[] = [
  { name: 'ဆိုင်ဝင်ငွေ', kind: 'income' }, { name: 'ကုန်ကားငွေ', kind: 'income' },
  { name: 'အခြားဝင်ငွေ', kind: 'income' },
  { name: 'အိမ်သုံး', kind: 'expense' }, { name: 'စားစရိတ်', kind: 'expense' },
  { name: 'ဆီဖိုး/ခရီး', kind: 'expense' }, { name: 'ဆိုင်ရင်းနှီး', kind: 'expense' },
  { name: 'အကြွေးဆပ်', kind: 'expense' }, { name: 'လှူဒါန်း', kind: 'expense' },
  { name: 'အခြားထွက်ငွေ', kind: 'expense' }];

type Tab = 'home' | 'add' | 'history' | 'settings';

export default function App() {
  const [locked, setLocked] = useState(true);
  const [pinInput, setPinInput] = useState('');
  const [pinExists, setPinExists] = useState<boolean | null>(null);
  const [tab, setTab] = useState<Tab>('home');
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [txs, setTxs] = useState<Transaction[]>([]);
  const [setupDone, setSetupDone] = useState<boolean | null>(null);
  const [openings, setOpenings] = useState<string[]>(DEFAULT_WALLETS.map(() => '0'));
  const [msg, setMsg] = useState('');

  const reload = useCallback(async () => {
    const [w, c, t] = await Promise.all([listWallets(), listCategories(), listTransactions()]);
    setWallets(w); setCats(c); setTxs(t);
  }, []);

  useEffect(() => { (async () => {
    setPinExists(await hasPin());
    setSetupDone((await getMeta('setup_done')) === '1');
    await reload();
    maybeDailySnapshot(todayYangon()).catch(() => undefined);
  })(); }, [reload]);

  useEffect(() => { if (pinExists && locked) tryBiometric().then((ok) => { if (ok) setLocked(false); }); },
    [pinExists, locked]);

  const month = todayYangon().slice(0, 7);
  const summary = useMemo(() => monthSummary(txs, month), [txs, month]);
  const totalBalance = useMemo(
    () => wallets.filter((w) => !w.archived).reduce((s, w) => s + walletBalance(w, txs), 0),
    [wallets, txs]);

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
        kind: DEFAULT_CATS[i].kind, icon: null, color: null, archived: false, sort: i });
    }
    await setMeta('setup_done', '1'); setSetupDone(true); await reload();
  }

  if (pinExists === null || setupDone === null) {
    return <View style={s.center}><Text>ခဏ စောင့်ပါ…</Text></View>;
  }
  if (locked) {
    return (<View style={s.center}>
      <Text style={s.title}>ကိုထက် ငွေစာရင်း</Text>
      <Text>{pinExists ? 'PIN ရိုက်ပါ' : 'PIN အသစ် သတ်မှတ်ပါ (၄–၆ လုံး)'}</Text>
      <TextInput style={s.pin} value={pinInput} onChangeText={setPinInput}
        keyboardType="number-pad" secureTextEntry maxLength={6} />
      {!!msg && <Text style={s.err}>{msg}</Text>}
      <Pressable style={s.btn} onPress={submitPin}><Text style={s.btnText}>ဖွင့်မည်</Text></Pressable>
      <StatusBar style="auto" />
    </View>);
  }
  if (!setupDone) {
    return (<ScrollView contentContainerStyle={s.pad}>
      <Text style={s.title}>အစလက်ကျန် ထည့်ပါ</Text>
      <Text>ဒီနေ့ အိတ်တစ်ခုချင်းမှာ ငွေ ဘယ်လောက် ရှိလဲ ထည့်ပါ (မရှိရင် 0)</Text>
      {DEFAULT_WALLETS.map((w, i) => (
        <View key={w.name}>
          <Text style={s.label}>{w.name}</Text>
          <TextInput style={s.input} value={openings[i]} keyboardType="default"
            onChangeText={(v) => setOpenings(openings.map((o, j) => (j === i ? v : o)))} />
        </View>))}
      {!!msg && <Text style={s.err}>{msg}</Text>}
      <Pressable style={s.btn} onPress={finishSetup}><Text style={s.btnText}>စတင်မည်</Text></Pressable>
    </ScrollView>);
  }

  return (<View style={s.flex}>
    <StatusBar style="auto" />
    <View style={s.header}><Text style={s.title}>ကိုထက် ငွေစာရင်း</Text>
      <Text>စုစုပေါင်း {formatKyat(totalBalance)} ကျပ်</Text></View>
    <View style={s.flex}>
      {tab === 'home' && (<ScrollView contentContainerStyle={s.pad}>
        <Text style={s.h}>ဒီလ ({month})</Text>
        <Text>ဝင်ငွေ {formatKyat(summary.income)} · ထွက်ငွေ {formatKyat(summary.expense)} · ကျန် {formatKyat(summary.net)}</Text>
        <Text style={s.h}>အိတ်များ</Text>
        {wallets.filter((w) => !w.archived).map((w) => (
          <Text key={w.id} style={s.row}>{w.name}: {formatKyat(walletBalance(w, txs))} ကျပ်</Text>))}
        <Text style={s.h}>အမျိုးအစားအလိုက်</Text>
        {summary.byCategory.map((r) => (
          <Text key={`${r.kind}-${r.categoryId}`} style={s.row}>
            {cats.find((c) => c.id === r.categoryId)?.name ?? '—'}: {formatKyat(r.total)}</Text>))}
      </ScrollView>)}
      {tab === 'add' && <AddScreen wallets={wallets} cats={cats} txs={txs}
        onDone={async () => { await reload(); setTab('home'); }} />}
      {tab === 'history' && (<FlatList data={txs} keyExtractor={(t) => String(t.id)}
        contentContainerStyle={s.pad} renderItem={({ item }) => (
          <Pressable style={s.rowBox} onLongPress={() => Alert.alert('ဖျက်မလား', '', [
            { text: 'မဖျက်ပါ' },
            { text: 'ဖျက်မည်', onPress: async () => {
              await softDeleteTransaction(item.id); await reload();
              Alert.alert('ဖျက်ပြီး', '', [{ text: 'ပြန်ယူမည်',
                onPress: async () => { await undoDeleteTransaction(item.id); await reload(); } },
                { text: 'OK' }]);
            } }])}>
            <Text>{item.date} · {item.type === 'transfer' ? 'လွှဲ' :
              cats.find((c) => c.id === item.categoryId)?.name ?? item.type} · {formatKyat(item.amount)} ကျပ်
              {item.fee ? ` (fee ${formatKyat(item.fee)})` : ''}</Text>
            {!!item.note && <Text style={s.dim}>{item.note}</Text>}
          </Pressable>)} />)}
      {tab === 'settings' && <SettingsScreen wallets={wallets} cats={cats} reload={reload} />}
    </View>
    <View style={s.tabs}>
      {([['home', 'ပင်မ'], ['add', 'ထည့်ရန်'], ['history', 'စာရင်း'], ['settings', 'ဆက်တင်']] as [Tab, string][])
        .map(([t, label]) => (
          <Pressable key={t} style={[s.tabBtn, tab === t && s.tabActive]} onPress={() => setTab(t)}>
            <Text>{label}</Text></Pressable>))}
    </View>
  </View>);
}

function AddScreen({ wallets, cats, txs, onDone }:
  { wallets: Wallet[]; cats: Category[]; txs: Transaction[]; onDone: () => void }) {
  const [type, setType] = useState<TxType>('expense');
  const [amountText, setAmountText] = useState('');
  const [feeText, setFeeText] = useState('');
  const [walletId, setWalletId] = useState<number | null>(null);
  const [toWalletId, setToWalletId] = useState<number | null>(null);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [date, setDate] = useState(todayYangon());
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const amount = parseAmount(amountText);
  const activeWallets = wallets.filter((w) => !w.archived);
  const activeCats = cats.filter((c) => !c.archived && c.kind === type);

  async function save(force = false) {
    if (saving) return;
    const fee = feeText.trim() ? parseAmount(feeText) : 0;
    const cand = { ownerId: DEFAULT_OWNER_ID, type, amount: amount ?? 0,
      walletId: walletId ?? activeWallets[0]?.id ?? 0,
      toWalletId: type === 'transfer' ? toWalletId : null,
      categoryId: type === 'transfer' ? null : categoryId,
      fee: fee ?? -1, date, note: note || null, payee: null, photo: null,
      source: 'manual', sourceRef: null };
    const bad = validateTx(cand);
    if (bad || fee === null) { setErr('အချက်အလက် စစ်ပါ (ပမာဏ/အိတ်/အမျိုးအစား)'); return; }
    if (!force && findDuplicate(txs, cand, Date.now())) {
      Alert.alert('ထပ်နေနိုင်ပါတယ်', 'ဒီပမာဏ အခုလေးတင် ထည့်ထားပါတယ်။ ထပ်ထည့်မလား?', [
        { text: 'မထည့်ပါ' }, { text: 'ထည့်မည်', onPress: () => save(true) }]);
      return;
    }
    setSaving(true);
    try { await addTransaction(cand); onDone(); }
    catch { setErr('သိမ်းလို့ မရပါ'); } finally { setSaving(false); }
  }

  return (<ScrollView contentContainerStyle={s.pad}>
    <View style={s.chipRow}>
      {([['expense', 'ထွက်ငွေ'], ['income', 'ဝင်ငွေ'], ['transfer', 'အိတ်လွှဲ']] as [TxType, string][])
        .map(([t, label]) => (
          <Pressable key={t} style={[s.chip, type === t && s.chipActive]}
            onPress={() => { setType(t); setCategoryId(null); }}><Text>{label}</Text></Pressable>))}
    </View>
    <Text style={s.label}>ပမာဏ (ဥပမာ ၃ သောင်း / 50000)</Text>
    <TextInput style={s.bigInput} value={amountText} onChangeText={setAmountText} />
    {amount !== null && <Text>= {formatKyat(amount)} ကျပ် {lakhLabel(amount)}</Text>}
    <View style={s.chipRow}>
      {[1000, 5000, 10000, 50000].map((n) => (
        <Pressable key={n} style={s.chip} onPress={() => setAmountText(String(n))}>
          <Text>{formatKyat(n)}</Text></Pressable>))}
    </View>
    <Text style={s.label}>{type === 'transfer' ? 'ဘယ်အိတ်က' : 'အိတ်'}</Text>
    <View style={s.chipRow}>{activeWallets.map((w) => (
      <Pressable key={w.id} style={[s.chip, (walletId ?? activeWallets[0]?.id) === w.id && s.chipActive]}
        onPress={() => setWalletId(w.id)}><Text>{w.name}</Text></Pressable>))}</View>
    {type === 'transfer' ? (<>
      <Text style={s.label}>ဘယ်အိတ်ကို</Text>
      <View style={s.chipRow}>{activeWallets.map((w) => (
        <Pressable key={w.id} style={[s.chip, toWalletId === w.id && s.chipActive]}
          onPress={() => setToWalletId(w.id)}><Text>{w.name}</Text></Pressable>))}</View>
      <Text style={s.label}>လွှဲခ (fee, မရှိရင် ဗလာ)</Text>
      <TextInput style={s.input} value={feeText} onChangeText={setFeeText} />
    </>) : (<>
      <Text style={s.label}>အမျိုးအစား</Text>
      <View style={s.chipRow}>{activeCats.map((c) => (
        <Pressable key={c.id} style={[s.chip, categoryId === c.id && s.chipActive]}
          onPress={() => setCategoryId(c.id)}><Text>{c.name}</Text></Pressable>))}</View>
    </>)}
    <Text style={s.label}>နေ့စွဲ (YYYY-MM-DD)</Text>
    <TextInput style={s.input} value={date} onChangeText={setDate} />
    <Text style={s.label}>မှတ်ချက်</Text>
    <TextInput style={s.input} value={note} onChangeText={setNote} />
    {!!err && <Text style={s.err}>{err}</Text>}
    <Pressable style={s.btn} onPress={() => save()} disabled={saving}>
      <Text style={s.btnText}>{saving ? 'သိမ်းနေပါတယ်…' : 'သိမ်းမည်'}</Text></Pressable>
  </ScrollView>);
}

function SettingsScreen({ wallets, cats, reload }:
  { wallets: Wallet[]; cats: Category[]; reload: () => Promise<void> }) {
  const [msg, setMsg] = useState('');
  const [newWallet, setNewWallet] = useState('');
  const [newCat, setNewCat] = useState('');
  const [catKind, setCatKind] = useState<'income' | 'expense'>('expense');
  const [progress, setProgress] = useState<number | null>(null);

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
    Alert.alert('Backup ပြန်သွင်းမလား', 'လက်ရှိ data အစားထိုးပါမယ်', [
      { text: 'မလုပ်ပါ' },
      { text: 'သွင်းမည်', onPress: async () => {
        setMsg(await importBackupJson(json) ? 'ပြန်သွင်းပြီး' : 'ဖိုင် မှားနေပါတယ်');
        await reload();
      } }]);
  }

  return (<ScrollView contentContainerStyle={s.pad}>
    <Text style={s.h}>Backup</Text>
    <Pressable style={s.btn} onPress={() => exportBackupFile().catch(() => setMsg('မအောင်မြင်ပါ'))}>
      <Text style={s.btnText}>Backup ဖိုင် ထုတ်မည် (share)</Text></Pressable>
    <Pressable style={s.btn} onPress={doImport}><Text style={s.btnText}>Backup ပြန်သွင်းမည်</Text></Pressable>
    <Text style={s.h}>အိတ်အသစ်</Text>
    <TextInput style={s.input} value={newWallet} onChangeText={setNewWallet} placeholder="အိတ်နာမည်" />
    <Pressable style={s.btn} onPress={async () => {
      if (!newWallet.trim()) return;
      await addWallet({ ownerId: DEFAULT_OWNER_ID, name: newWallet.trim(), type: 'other',
        currency: 'MMK', openingBalance: 0, openingDate: todayYangon(), archived: false,
        sort: wallets.length });
      setNewWallet(''); await reload();
    }}><Text style={s.btnText}>အိတ် ထည့်မည်</Text></Pressable>
    {wallets.filter((w) => !w.archived).map((w) => (
      <Pressable key={w.id} style={s.rowBox} onLongPress={async () => { await archiveWallet(w.id); await reload(); }}>
        <Text>{w.name} (ကြာကြာနှိပ်ရင် ပိတ်မည်)</Text></Pressable>))}
    <Text style={s.h}>အမျိုးအစားအသစ်</Text>
    <View style={s.chipRow}>
      {([['expense', 'ထွက်ငွေ'], ['income', 'ဝင်ငွေ']] as const).map(([k, label]) => (
        <Pressable key={k} style={[s.chip, catKind === k && s.chipActive]}
          onPress={() => setCatKind(k)}><Text>{label}</Text></Pressable>))}
    </View>
    <TextInput style={s.input} value={newCat} onChangeText={setNewCat} placeholder="အမျိုးအစား နာမည်" />
    <Pressable style={s.btn} onPress={async () => {
      if (!newCat.trim()) return;
      await addCategory({ ownerId: DEFAULT_OWNER_ID, name: newCat.trim(), kind: catKind,
        icon: null, color: null, archived: false, sort: cats.length });
      setNewCat(''); await reload();
    }}><Text style={s.btnText}>အမျိုးအစား ထည့်မည်</Text></Pressable>
    {cats.filter((c) => !c.archived).map((c) => (
      <Pressable key={c.id} style={s.rowBox} onLongPress={async () => { await archiveCategory(c.id); await reload(); }}>
        <Text>{c.kind === 'income' ? 'ဝင်' : 'ထွက်'} · {c.name} (ကြာကြာနှိပ်ရင် ပိတ်မည်)</Text></Pressable>))}
    <Text style={s.h}>Update</Text>
    <Text>လက်ရှိ version {VERSION}</Text>
    {progress !== null && <Text>Download {progress}%</Text>}
    <Pressable style={s.btn} onPress={doUpdate}><Text style={s.btnText}>Update စစ်မည်</Text></Pressable>
    {!!msg && <Text>{msg}</Text>}
    <Text style={s.dim}>Data ဖုန်းထဲမှာပဲ ရှိပါတယ်။ Analytics မပါ။ Update စစ်ချိန်ပဲ အင်တာနက် သုံးပါတယ်။</Text>
  </ScrollView>);
}

const s = StyleSheet.create({
  flex: { flex: 1 }, pad: { padding: 16, gap: 8 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  header: { padding: 16, paddingTop: 48, backgroundColor: '#eef2ff' },
  title: { fontSize: 22, fontWeight: '700' }, h: { fontSize: 17, fontWeight: '700', marginTop: 12 },
  label: { fontWeight: '600', marginTop: 8 }, dim: { color: '#666' }, err: { color: '#b91c1c' },
  input: { borderWidth: 1, borderColor: '#ccc', borderRadius: 8, padding: 12, fontSize: 16 },
  bigInput: { borderWidth: 1, borderColor: '#6366f1', borderRadius: 8, padding: 14, fontSize: 24 },
  pin: { borderWidth: 1, borderColor: '#ccc', borderRadius: 8, padding: 12, fontSize: 24,
    width: 180, textAlign: 'center', letterSpacing: 8 },
  btn: { backgroundColor: '#4338ca', borderRadius: 10, padding: 14, alignItems: 'center', marginTop: 8 },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderColor: '#a5b4fc', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  chipActive: { backgroundColor: '#c7d2fe' },
  row: { fontSize: 16, paddingVertical: 4 },
  rowBox: { borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 8, padding: 12, marginBottom: 8 },
  tabs: { flexDirection: 'row', borderTopWidth: 1, borderColor: '#e5e7eb' },
  tabBtn: { flex: 1, padding: 14, alignItems: 'center' },
  tabActive: { backgroundColor: '#e0e7ff' },
});
