const MY_DIGITS = '၀၁၂၃၄၅၆၇၈၉';
export function myanmarToAscii(s: string): string {
  return s.replace(/[၀-၉]/g, (c) => String(MY_DIGITS.indexOf(c)));
}
const UNITS: Record<string, number> = {
  'ကုဋေ': 10000000, 'သိန်း': 100000, 'သောင်း': 10000,
  'ထောင်': 1000, 'ရာ': 100, 'ဆယ်': 10,
};
/**
 * Parse Burmese/ASCII amount text to integer kyat. Supports "၃ သောင်း",
 * "၅ သိန်း", "၁ သိန်း ခွဲ" (150000), "၃သောင်းခွဲ" (35000), "150000",
 * "၁၅၀၀၀၀", "1.5 သိန်း". Returns null on anything ambiguous/decimal-kyat.
 */
export function parseAmount(input: string): number | null {
  if (!input) return null;
  let s = myanmarToAscii(input.trim()).replace(/[,，\s]+/g, ' ').trim();
  s = s.replace(/ကျပ်$/, '').trim();
  if (!s) return null;
  // plain integer
  if (/^\d+$/.test(s.replace(/ /g, ''))) {
    const n = Number(s.replace(/ /g, ''));
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  // tokenise: numbers (int or decimal) and unit words / ခွဲ
  const tokens = s.split(' ').filter(Boolean);
  let total = 0; let pending: number | null = null; let lastUnit = Infinity;
  for (const tok of tokens) {
    // glued like 3သောင်း or 3သောင်းခွဲ
    const glued = /^(\d+(?:\.\d+)?)(ကုဋေ|သိန်း|သောင်း|ထောင်|ရာ|ဆယ်)(ခွဲ)?$/.exec(tok);
    if (glued) {
      if (pending !== null) return null;
      const unit = UNITS[glued[2]];
      if (unit >= lastUnit) return null;
      lastUnit = unit;
      total += Number(glued[1]) * unit + (glued[3] ? unit / 2 : 0);
      continue;
    }
    if (/^\d+(?:\.\d+)?$/.test(tok)) {
      if (pending !== null) return null;
      pending = Number(tok); continue;
    }
    if (tok === 'ခွဲ') {
      if (lastUnit === Infinity) return null;
      total += lastUnit / 2; continue;
    }
    const unit = UNITS[tok];
    if (unit !== undefined) {
      if (pending === null || unit >= lastUnit) return null;
      lastUnit = unit; total += pending * unit; pending = null; continue;
    }
    return null;
  }
  if (pending !== null) total += pending; // trailing plain kyat e.g. "၁ သိန်း ၅၀၀"
  if (!Number.isSafeInteger(total) || total <= 0) return null;
  return total;
}
export function formatKyat(n: number): string {
  return n.toLocaleString('en-US');
}
export function lakhLabel(n: number): string {
  if (n >= 100000 && n % 10000 === 0) return `${n / 100000} သိန်း`;
  if (n >= 10000 && n % 1000 === 0) return `${n / 10000} သောင်း`;
  return '';
}
