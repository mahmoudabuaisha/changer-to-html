import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cmp, dec, div, near, round } from '../../resources/js/logic/decimal.ts';
import { parseValue, writeLike } from '../../resources/js/logic/values.ts';
import { readWords, writeWords } from '../../resources/js/logic/words.ts';
import type { Value } from '../../resources/js/render/types.ts';

interface Vector { text: string; currency: string | null; kind: string; value: Value | null }
const vectors = JSON.parse(readFileSync('tests/fixtures/values.json', 'utf8')) as Vector[];
const DIGITS: Record<string, number> = { ILS: 2, JOD: 3 };

describe('values', () => {
  it('are read exactly as the PHP parser reads them', () => {
    for (const v of vectors) {
      const currency = v.currency ? { code: v.currency, minorDigits: DIGITS[v.currency], display: v.currency } : null;
      expect(parseValue(v.text, currency), `${v.text} in ${v.currency}`).toEqual({ kind: v.kind, value: v.value });
    }
  });

  it('are written back in the style of the page', () => {
    const like = (old: string, n: bigint, scale: number, group = ',') => {
      const { value } = parseValue(old, { code: 'ILS', minorDigits: 2, display: '₪' });
      if (!value || !('format' in value)) throw new Error(old);
      return writeLike(old, value.format, dec(n, 2), scale, group);
    };
    expect(like('445.00', 123456n, 2)).toBe('1,234.56');
    expect(like('-$16.50', -7479n, 2)).toBe('-$74.79');
    expect(like('$-16.50', -7479n, 2)).toBe('$-74.79');
    expect(like('(47.00)', -5000n, 2)).toBe('(50.00)');
    expect(like('47.00-', -5000n, 2)).toBe('50.00-');
    expect(like('١٢٠٫٠٠', 123450n, 2, '٬')).toBe('١٬٢٣٤٫٥٠');
    expect(like('1.234,50', 100000000n, 2, '.')).toBe('1.000.000,00');
    expect(like('1,000₪', 200000n, 0)).toBe('2,000₪');
  });

  it('round half away from zero and never use floats', () => {
    expect(round(dec(1005, 3), 2)).toEqual(dec(101, 2));
    expect(round(dec(-1005, 3), 2)).toEqual(dec(-101, 2));
    expect(cmp(round(div(dec(1), dec(3)), 4), dec(3333, 4))).toBe(0);
    expect(near(dec(7479, 2), dec(7480, 2), 2)).toBe(false);
    expect(near(dec(74795, 3), dec(7480, 2), 2)).toBe(true);
  });
});

describe('amounts in words', () => {
  it('survive a round trip in every style', () => {
    const styles = ['شيكل', 'مائتين شيقلاً', 'eight hundred and five dollars', 'Nine Hundred Dollars and 05/100', 'one dollar'];
    let seed = 7;
    const random = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let i = 0; i < 12_000; i++) {
      const code = ['ILS', 'JOD', 'USD', 'SAR', 'EUR', 'AED'][i % 6];
      const amount = dec(1 + random([100, 3000, 200_000, 99_999_999][random(4)]), code === 'JOD' ? 3 : 2);
      const text = writeWords(amount, code, styles[random(5)]);
      const back = readWords(text.split(' '), code);
      expect(back && cmp(back.amount, amount), `${amount.n} ${code}: ${text}`).toBe(0);
    }
  });

  it('follow Arabic grammar and the habits of the page', () => {
    const say = (n: number, code: string, old: string) => writeWords(dec(n, code === 'JOD' ? 3 : 2), code, old);
    expect(say(219240, 'ILS', 'فقط ألفان ومئتان وأربعة شواكل')).toBe('ألفان ومئة واثنان وتسعون شيكلا وأربعون أغورة');
    expect(say(1200000, 'JOD', 'دينارا')).toBe('ألف ومئتا دينار');
    expect(say(2000, 'USD', 'عشرين دولاراً أمريكياً')).toBe('عشرين دولاراً أمريكياً');
    expect(say(1105, 'ILS', 'شيكل')).toBe('أحد عشر شيكلا وخمس أغورات');
    expect(say(102155, 'USD', 'Eight hundred forty US dollars')).toBe('One thousand twenty-one US dollars and fifty-five cents');
    expect(say(69500, 'USD', 'US Dollars Six Hundred Ninety-Four and 82/100')).toBe('US Dollars Six Hundred Ninety-Five and 00/100');
  });

  it('are not found where there is no amount', () => {
    for (const s of ['هذا العرض صالح لمدة ثلاثين يوما من تاريخه.', 'Payment within 30 days', 'ثلاثة كراسي', 'one box']) expect(readWords(s.split(' ')), s).toBeNull();
  });
});
