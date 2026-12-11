import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';

const PIN_KEY = 'finance_pin_hash';
const SALT_KEY = 'finance_pin_salt';
/** Simple salted FNV-1a hash — PIN gates UI only, not data encryption. */
export function hashPin(pin: string, salt: string): string {
  let h = 0x811c9dc5;
  const s = `${salt}:${pin}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}
export async function hasPin(): Promise<boolean> {
  return (await SecureStore.getItemAsync(PIN_KEY)) !== null;
}
export async function setPin(pin: string): Promise<void> {
  const salt = Math.random().toString(36).slice(2);
  await SecureStore.setItemAsync(SALT_KEY, salt);
  await SecureStore.setItemAsync(PIN_KEY, hashPin(pin, salt));
}
export async function verifyPin(pin: string): Promise<boolean> {
  const [hash, salt] = await Promise.all([
    SecureStore.getItemAsync(PIN_KEY), SecureStore.getItemAsync(SALT_KEY)]);
  return !!hash && !!salt && hashPin(pin, salt) === hash;
}
export async function tryBiometric(): Promise<boolean> {
  try {
    const [hw, enrolled] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(), LocalAuthentication.isEnrolledAsync()]);
    if (!hw || !enrolled) return false;
    const r = await LocalAuthentication.authenticateAsync({
      promptMessage: 'ကိုထက် ငွေစာရင်း ဖွင့်ရန်', cancelLabel: 'PIN သုံးမယ်' });
    return r.success;
  } catch { return false; }
}
