import { sha256Hex } from './sha256';

/**
 * POS–Finance auto sync pairing (v0.7.0). POS shows a 20-character
 * code from a 32-symbol alphabet with no look-alikes (no 0/O, 1/I),
 * grouped XXXX-XXXX-XXXX-XXXX-XXXX for reading aloud / typing.
 * Finance never sends the code anywhere: it hashes the normalized
 * code (SHA-256 hex) and reads financeSync/{pairHash} from Firestore.
 * Knowing the hash is the read credential, so the code itself stays
 * on the two phones.
 */
export const PAIR_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PAIR_CODE_LENGTH = 20;

/** Contract normalization: strip everything non-alphanumeric, uppercase.
 *  "abcd-efgh ..." and "ABCDEFGH..." therefore hash identically. */
export function normalizePairCode(input: string): string {
  return input.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

export function isValidPairCode(input: string): boolean {
  const code = normalizePairCode(input);
  return code.length === PAIR_CODE_LENGTH &&
    [...code].every((ch) => PAIR_CODE_ALPHABET.includes(ch));
}

/** Display form XXXX-XXXX-…; works for partial input while typing. */
export function groupPairCode(input: string): string {
  const code = normalizePairCode(input);
  const groups: string[] = [];
  for (let i = 0; i < code.length; i += 4) groups.push(code.slice(i, i + 4));
  return groups.join('-');
}

/** Saved-code display: first and last group visible, middle hidden,
 *  e.g. "ABCD-••••-••••-••••-WXYZ" — enough to tell codes apart. */
export function maskPairCode(input: string): string {
  const code = normalizePairCode(input);
  if (code.length < 8) return '••••';
  return `${code.slice(0, 4)}-••••-••••-••••-${code.slice(-4)}`;
}

/** Firestore document id for this pairing. */
export function pairCodeHash(input: string): string {
  return sha256Hex(normalizePairCode(input));
}
