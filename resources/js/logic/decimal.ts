/** Exact decimal arithmetic on integers. Nothing here ever becomes a float. */
import type { Value } from '../render/types.ts';

export interface Dec { n: bigint; s: number }

/** Digits after the decimal point for each currency. Mirrors ValueParser::MINOR_DIGITS. */
export const MINOR_DIGITS: Record<string, number> = { ILS: 2, USD: 2, EUR: 2, GBP: 2, JOD: 3, KWD: 3, BHD: 3, OMR: 3, SAR: 2, AED: 2, EGP: 2, QAR: 2, JPY: 0 };

const p10 = (k: number): bigint => 10n ** BigInt(k);
const up = (d: Dec, s: number): bigint => d.n * p10(s - d.s);
export const dec = (n: bigint | number, s = 0): Dec => ({ n: BigInt(n), s });
export const abs = (d: Dec): Dec => ({ n: d.n < 0n ? -d.n : d.n, s: d.s });
export const neg = (d: Dec): Dec => ({ n: -d.n, s: d.s });
export const mul = (a: Dec, b: Dec): Dec => ({ n: a.n * b.n, s: a.s + b.s });
export function add(a: Dec, b: Dec): Dec {
  const s = Math.max(a.s, b.s);
  return { n: up(a, s) + up(b, s), s };
}
export function cmp(a: Dec, b: Dec): number {
  const s = Math.max(a.s, b.s);
  const d = up(a, s) - up(b, s);
  return d < 0n ? -1 : d > 0n ? 1 : 0;
}
/** Half away from zero, the usual rounding on invoices. */
export function round(d: Dec, s: number): Dec {
  if (d.s <= s) return { n: up(d, s), s };
  const k = p10(d.s - s);
  const a = d.n < 0n ? -d.n : d.n;
  const q = (a * 2n + k) / (k * 2n);
  return { n: d.n < 0n ? -q : q, s };
}
/** a ÷ b with twelve digits, far beyond what any check looks at. */
export const div = (a: Dec, b: Dec): Dec => round({ n: (up(a, a.s + 14 + b.s) / b.n), s: 14 + a.s }, 12);
/** True when the two differ by less than one unit of the last printed digit. */
export const near = (a: Dec, b: Dec, scale: number): boolean => cmp(abs(add(a, neg(b))), dec(1, scale)) < 0;

export function decOf(v: Value | null): Dec | null {
  if (v?.type === 'money') return dec(v.amountMinor, (MINOR_DIGITS[v.currency] ?? 2) + v.extraDigits);
  return v?.type === 'number' || v?.type === 'percent' ? dec(v.decimal.unscaled, v.decimal.scale) : null;
}
