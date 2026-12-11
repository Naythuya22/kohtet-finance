import * as Notifications from 'expo-notifications';
import { getMeta, listTransactions, setMeta } from '../data/db';
import { daySummary, todayYangon } from '../domain/finance';
import { formatKyat } from '../domain/money';

/**
 * Stage 4.4 nightly summary (~21:00 Yangon, device local time).
 * One-off trigger, refreshed on every unlock and entry save so the numbers
 * are as fresh as the last app use. After 21:00 the next slot is tomorrow
 * with a generic text; opening the app tomorrow replaces it with real
 * numbers. Never schedules while locked (caller guarantees unlock).
 */
const META_ID = 'nightly_notif_id';
export const NIGHTLY_HOUR = 21;

export async function scheduleNightlySummary(): Promise<void> {
  try {
    if ((await getMeta('nightly_on')) === '0') return;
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
    let body: string;
    if (todaySlot) {
      const d = daySummary(await listTransactions(), todayYangon());
      body = `ဒီနေ့ ဝင်ငွေ ${formatKyat(d.income)} · ထွက်ငွေ ${formatKyat(d.expense)} · ` +
        `ကျန် ${d.net >= 0 ? '+' : ''}${formatKyat(d.net)} ကျပ်`;
    } else {
      body = 'ဒီနေ့ စာရင်း အကျဉ်းချုပ် ကြည့်ရန် Finance ဖွင့်ပါ';
    }
    const id = await Notifications.scheduleNotificationAsync({
      content: { title: 'ဒီနေ့ ငွေစာရင်း အကျဉ်းချုပ်', body },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: slot },
    });
    await setMeta(META_ID, id);
  } catch { /* notifications are best-effort; in-app card still shows */ }
}

export async function cancelNightlySummary(): Promise<void> {
  try {
    const old = await getMeta(META_ID);
    if (old) await Notifications.cancelScheduledNotificationAsync(old);
    await setMeta(META_ID, '');
  } catch { /* ignore */ }
}
