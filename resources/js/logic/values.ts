/**
 * Written text to exact value, and back in the same style. The parsing half mirrors
 * app/Documents/ValueParser.php; both are tested against tests/fixtures/values.json.
 */
import type { Currency, Digits, NumberFormat, TokenKind, Value } from '../render/types.ts';
import { type Dec, MINOR_DIGITS, round } from './decimal.ts';

export const SIGNS: Record<string, string> = { '₪': 'ILS', $: 'USD', '€': 'EUR', '£': 'GBP' };
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const NUMBER = /^(?<open>\()?(?<neg>-)?(?<before>[₪$€£%٪])?(?<sp>\s?)(?<neg2>-)?(?<num>\d+(?:[.,٬٫']\d+)*)(?<after>[₪$€£%٪])?(?<neg3>-)?(?<close>\))?$/u;
const ZERO: Record<Digits, number> = { latin: 48, arabic_indic: 0x660, extended_arabic_indic: 0x6f0 };

export const latinDigits = (s: string): string => s.replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) & 15));
const inDigits = (s: string, d: Digits): string => (d === 'latin' ? s : s.replace(/\d/g, (c) => String.fromCharCode(ZERO[d] + Number(c))));

export function parseValue(text: string, currency: Currency | null): { kind: TokenKind; value: Value | null } {
  if (text === '[؟]') return { kind: 'placeholder', value: null };
  const date = parseDate(text);
  if (date) return { kind: 'date', value: date };
  const plain = latinDigits(text);
  if (/^[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}$/.test(plain)) {
    const code = plain.replaceAll(' ', '');
    return { kind: 'code', value: { type: 'code', normalized: code, checksum: ibanIsValid(code) ? 'valid' : 'invalid' } };
  }
  const code = (v: string): { kind: TokenKind; value: Value } => ({ kind: 'code', value: { type: 'code', normalized: v, checksum: 'not_applicable' } });
  if (/^(\+?\d[\d\- ]{6,}\d)$/.test(plain) && /[+-]/.test(plain)) return code(plain.replaceAll(' ', ''));
  const number = parseNumber(text, plain, currency);
  if (number) return number;
  if (/@.+\./.test(plain) || (/\d/.test(plain) && /^[A-Za-z0-9\-_/.#]+$/.test(plain))) return code(plain);
  return { kind: /^[\p{P}\p{S}]+$/u.test(text) ? 'symbol' : 'word', value: null };
}

/** ISO 13616: move the first four characters to the end, letters become numbers, remainder of 97 is 1. */
export function ibanIsValid(code: string): boolean {
  let r = 0;
  for (const c of code.slice(4) + code.slice(0, 4)) for (const d of String(parseInt(c, 36))) r = (r * 10 + Number(d)) % 97;
  return r === 1;
}

function parseNumber(text: string, plain: string, currency: Currency | null): { kind: TokenKind; value: Value | null } | null {
  const g = NUMBER.exec(plain)?.groups;
  if (!g) return null;
  const unit: string = g.before ?? g.after ?? '';
  const percent = unit === '%' || unit === '٪';
  let code: string | null = SIGNS[unit] ?? null;
  const minor = code ? MINOR_DIGITS[code] : currency?.minorDigits ?? 2;

  // The last separator is decimal unless it repeats, or it can only be a thousands mark.
  const seps: string[] = g.num.match(/[.,٬٫']/gu) ?? [];
  const last = seps.at(-1) ?? '';
  const parts = g.num.split(/[.,٬٫']/u);
  const decimal = last !== '' && last !== '٬' && last !== "'" && seps.filter((s) => s === last).length === 1
    && (last === '٫' || percent || new Set(seps).size > 1 || parts.at(-1)!.length !== 3 || minor === 3);
  const fraction = decimal ? parts.pop()! : '';
  if (parts.slice(1).some((p) => p.length !== 3)) return null;
  const all = (parts.join('') + fraction).replace(/^0+/, '');
  if (all.length > 15) return { kind: 'code', value: { type: 'code', normalized: plain, checksum: 'not_applicable' } };
  const negative = Boolean(g.neg ?? g.neg2 ?? g.neg3 ?? (g.open && g.close));
  const unscaled = Number(all || 0) * (negative && all ? -1 : 1);
  const format: NumberFormat = {
    digits: /[٠-٩]/.test(text) ? 'arabic_indic' : /[۰-۹]/.test(text) ? 'extended_arabic_indic' : 'latin',
    decimalSeparator: decimal ? last : '.', groupSeparator: parts.length > 1 ? seps[0] : '', fractionDigits: fraction.length,
    negative: g.open ? 'parentheses' : g.neg3 ? 'minus_after' : 'minus_before',
    unitPosition: g.before ? 'before' : g.after ? 'after' : 'none', unitSpace: g.sp !== '',
  };
  const scale = fraction.length;
  if (percent) return { kind: 'percent', value: { type: 'percent', decimal: { unscaled, scale }, format } };
  code ??= currency?.code ?? null;
  if (code !== null && (unit !== '' || (decimal && scale >= minor && minor > 0))) {
    return { kind: 'money', value: { type: 'money', amountMinor: unscaled * 10 ** Math.max(0, minor - scale), extraDigits: Math.max(0, scale - minor), currency: code, format } };
  }
  return { kind: 'number', value: { type: 'number', decimal: { unscaled, scale }, format } };
}

function parseDate(text: string): Value | null {
  const plain = latinDigits(text);
  const make = (iso: string | null, candidates: string[], displayPattern: string, monthNames: 'none' | 'en' = 'none'): Value => ({ type: 'date', iso, candidates, displayPattern, digits: plain === text ? 'latin' : 'arabic_indic', monthNames });
  const iso = (y: number, m: number, d: number): string | null => {
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
  };
  let m = /^(\d{4})([/.-])(\d{1,2})\2(\d{1,2})$/.exec(plain);
  if (m) return make(iso(+m[1], +m[3], +m[4]), [], `yyyy${m[2]}${'M'.repeat(m[3].length)}${m[2]}${'d'.repeat(m[4].length)}`);
  m = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})$/.exec(plain);
  if (m) {
    const [a, b, y] = [+m[1], +m[3], +m[4]];
    const dmy = `${'d'.repeat(m[1].length)}${m[2]}${'M'.repeat(m[3].length)}${m[2]}yyyy`;
    const found = [...new Set([iso(y, b, a), iso(y, a, b)])].filter((v) => v !== null);
    if (found.length !== 1) return make(null, found, dmy);
    return make(found[0], [], b <= 12 ? dmy : dmy.replace(/[dM]/g, (c) => (c === 'd' ? 'M' : 'd')));
  }
  m = /^(\d{1,2}) ([A-Za-z]+) (\d{4})$/.exec(plain);
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) : -1;
  return m && month >= 0 ? make(iso(+m[3], month + 1, +m[1]), [], `${'d'.repeat(m[1].length)} MMMM yyyy`, 'en') : null;
}

/** Writes a date in the pattern and digits of the one it replaces. */
export function writeDate(iso: string, like: Extract<Value, { type: 'date' }>): string {
  const [y, m, d] = iso.split('-');
  const month = MONTHS[Number(m) - 1];
  const text = like.displayPattern.replace(/yyyy|MMMM|MM|M|dd|d/g, (p) => ({ yyyy: y, MMMM: month[0].toUpperCase() + month.slice(1), MM: m, M: String(Number(m)), dd: d, d: String(Number(d)) })[p]!);
  return inDigits(text, like.digits);
}

/** Writes a new amount the way the old text was written: digits, separators, sign and symbol. */
export function writeLike(text: string, format: NumberFormat, amount: Dec, scale: number, group: string): string {
  const g = NUMBER.exec(latinDigits(text))?.groups;
  const d = round(amount, scale);
  const minus = d.n < 0n;
  const raw = (minus ? -d.n : d.n).toString().padStart(scale + 1, '0');
  const whole = raw.slice(0, raw.length - scale);
  const separator = format.decimalSeparator === group ? (group === '.' ? ',' : '.') : format.decimalSeparator;
  const num = inDigits((group ? whole.replace(/\B(?=(\d{3})+$)/g, group) : whole) + (scale ? separator + raw.slice(-scale) : ''), format.digits);
  const before = `${g?.before ?? ''}${g?.sp ?? ''}`;
  const after = g?.after ?? '';
  if (!minus) return before + num + after;
  if (g?.neg2) return `${before}-${num}${after}`;
  if (format.negative === 'parentheses') return `(${before}${num}${after})`;
  return format.negative === 'minus_after' ? `${before}${num}${after}-` : `-${before}${num}${after}`;
}
