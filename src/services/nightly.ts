import * as Notifications from 'expo-notifications';
import {
  getMeta, listCategories, listTransactions, setMeta,
} from '../data/db';
import { daySummary, todayYangon } from '../domain/finance';
import {
  budgetAlerts, notiCapAllows, planSummaryNoti, weekTotals, type BudgetAlert,
} from '../domain/insights';
import { formatKyat } from '../domain/money';

/**
 * Nightly 21:00 summary + Sunday 21:00 weekly (v0.5.0, replaces nightly
 * that day) + budget 80/100% alerts. One-off trigger refreshed on unlock
 * and entry save. One daily cap across all three kinds.
 * Stale numbers are never dressed as fresh: a slot we cannot compute
 * (tomorrow, or app unopened 7+ days) says "open the app" instead.
 */
const META_ID = 'nightly_notif_id';
export const NIGHTLY_HOUR = 21;

async function notiCountToday(): Promise<number> {
  const raw = await getMeta('noti_sent');
  if (!raw) return 0;
  const [date, n] = raw.split(':');
  return date === todayYangon() ? Number(n) || 0 : 0;
}
async function bumpNotiCount(): Promise<void> {
  const n = (await notiCountToday()) + 1;
  await setMeta('noti_sent', `${todayYangon()}:${n}`);
}

export async function scheduleNightlySummary(): Promise<void> {
  try {
    const [nightlyOn, weeklyOn, lastOpen] = await Promise.all([
      getMeta('nightly_on'), getMeta('weekly_on'), getMeta('last_open_at')]);
    if (nightlyOn === '0' && weeklyOn === '0') return;
    const perm = await Notifications.getPermissionsAsync();
    const granted = perm.granted ||
      (await Notifications.requestPermissionsAsync()).granted;
    if (!granted) return;
    const old = await getMeta(META_ID);
    if (old) await Notifications.cancelScheduledNotificationAsync(old).catch(() => undefined);
    const now = new Date();
    const slot = new Date(now);
    slot.setHours(NIGHTLY_HOUR, 0, 0, 0);
    const todaySlot = slot.getTime() > now.getTime();
    if (!todaySlot) slot.setDate(slot.getDate() + 1);
    const slotDate = todaySlot ? todayYangon()
      : todayYangon(new Date(now.getTime() + 86400_000));
    const plan = planSummaryNoti({
      todayYangon: todayYangon(), slotDate,
      weeklyOn: weeklyOn !== '0', nightlyOn: nightlyOn !== '0',
      lastOpenAt: lastOpen ? Number(lastOpen) : null, nowMs: now.getTime(),
    });
    if (plan.kind === 'none') {
      // Weekly-only user on a weekday: still arm next Sunday 21:00
      // (stale text — numbers are computed when the app next opens).
      if (weeklyOn === '0') return;
      const sunday = new Date(now);
      sunday.setHours(NIGHTLY_HOUR, 0, 0, 0);
      let add = (7 - sunday.getDay()) % 7;
      if (add === 0 && sunday.getTime() <= now.getTime()) add = 7;
      sunday.setDate(sunday.getDate() + add);
      const id = await Notifications.scheduleNotificationAsync({
        content: { title: 'အပတ်စဉ် ငွေစာရင်း',
          body: 'ကိန်း အဟောင်း ဖြစ်နေနိုင်ပါတယ် — Finance ဖွင့်ပြီး စစ်ပါနော်' },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: sunday },
      });
      await setMeta(META_ID, id);
      return;
    }
    let title: string; let body: string;
    if (plan.stale) {
      title = plan.kind === 'weekly' ? 'အပတ်စဉ် ငွေစာရင်း' : 'ဒီနေ့ ငွေစာရင်း အကျဉ်းချုပ်';
      body = 'ကိန်း အဟောင်း ဖြစ်နေနိုင်ပါတယ် — Finance ဖွင့်ပြီး စစ်ပါနော်';
    } else if (plan.kind === 'weekly') {
      const [txs, cats] = await Promise.all([listTransactions(), listCategories()]);
      const w = weekTotals(txs, slotDate, cats);
      title = 'အပတ်စဉ် ငွေစာရင်း';
      body = `ဒီအပတ် ဝင်ငွေ ${formatKyat(w.income)} · ကုန်ကျစရိတ် ${formatKyat(w.expense)}` +
        (w.debtRepay ? ` · အကြွေးဆပ် ${formatKyat(w.debtRepay)}` : '') +
        (w.transfer ? ` · ငွေလွဲ ${formatKyat(w.transfer)}` : '') +
        ` · လက်ကျန်ငွေ ${w.net >= 0 ? '+' : ''}${formatKyat(w.net)} ကျပ်`;
    } else {
      const [txs, cats] = await Promise.all([listTransactions(), listCategories()]);
      const d = daySummary(txs, todayYangon(), cats);
      title = 'ဒီနေ့ ငွေစာရင်း အကျဉ်းချုပ်';
      body = `ဒီနေ့ ဝင်ငွေ ${formatKyat(d.income)} · ကုန်ကျစရိတ် ${formatKyat(d.expense)}` +
        (d.debtRepay ? ` · အကြွေးဆပ် ${formatKyat(d.debtRepay)}` : '') +
        (d.transfer ? ` · ငွေလွဲ ${formatKyat(d.transfer)}` : '') +
        ` · လက်ကျန်ငွေ ${d.net >= 0 ? '+' : ''}${formatKyat(d.net)} ကျပ်`;
    }
    const id = await Notifications.scheduleNotificationAsync({
      content: { title, body },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: slot },
    });
    await setMeta(META_ID, id);
    if ((await getMeta('noti_summary_date')) !== todayYangon()) {
      await setMeta('noti_summary_date', todayYangon());
      await bumpNotiCount();
    }
  } catch { /* notifications are best-effort; in-app card still shows */ }
}

export async function cancelNightlySummary(): Promise<void> {
  try {
    const old = await getMeta(META_ID);
    if (old) await Notifications.cancelScheduledNotificationAsync(old);
    await setMeta(META_ID, '');
  } catch { /* ignore */ }
}

/**
 * After an entry save: fire any newly crossed 80/100% budget thresholds.
 * Dedupe keys persist in meta (once per category+month+threshold); the
 * daily cap can suppress the noti but the alert is still returned for
 * the in-app banner, and its dedupe key is still recorded.
 */
export async function checkBudgetAlerts(): Promise<BudgetAlert[]> {
  try {
    const month = todayYangon().slice(0, 7);
    const [txs, cats] = await Promise.all([listTransactions(), listCategories()]);
    const firedRaw = await getMeta('budget_alerts_fired');
    const fired = new Set<string>(firedRaw ? JSON.parse(firedRaw) as string[] : []);
    const alerts = budgetAlerts(txs, cats, month, fired);
    if (alerts.length === 0) return [];
    for (const a of alerts) fired.add(a.dedupeKey);
    const keep = [...fired].filter((k) => k.includes(`:${month}:`));
    await setMeta('budget_alerts_fired', JSON.stringify(keep));
    if (notiCapAllows(await notiCountToday())) {
      const perm = await Notifications.getPermissionsAsync();
      if (perm.granted) {
        const top = alerts[0];
        await Notifications.scheduleNotificationAsync({
          content: {
            title: 'ဘတ်ဂျက် သတိပေးချက်',
            body: `${top.categoryName} ဒီလ ${formatKyat(top.spent)} / ` +
              `${formatKyat(top.budget)} ကျပ် (${top.pct}%) သုံးပြီးပြီနော်`,
          },
          trigger: null,
        });
        await bumpNotiCount();
      }
    }
    return alerts;
  } catch { return []; }
}
