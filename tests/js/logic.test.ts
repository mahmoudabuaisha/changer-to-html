import { describe, expect, it } from 'vitest';
import { check } from '../../resources/js/logic/findings.ts';
import { compute, edit, recalculate, setOverride } from '../../resources/js/logic/recalc.ts';
import { link } from '../../resources/js/logic/link.ts';
import type { DocumentModel } from '../../resources/js/render/types.ts';
import { all, at, build, type Options, texts } from './invoice.ts';

const items = ['# | Item | Qty | Price | Total', '1 | Paper | 12 | 18.50 | 222.00', '2 | Ink | 3 | 145.00 | 435.00', '3 | Chair | 2 | 420.00 | 840.00', '4 | Repair | 5 | 90.00 | 450.00'];
const invoice: Options = { items, sums: ['Subtotal | 1,947.00', 'Discount | -47.00', 'VAT 16% | 304.00', 'Total due | 2,204.00'], words: 'فقط ألفان ومئتان وأربعة شواكل لا غير' };
const kinds = (m: DocumentModel): string[] => check(m).map((f) => f.kind);
const roles = (m: DocumentModel): string[] => m.formulas.map((f) => `${all(m).find((t) => t.id === f.target)!.role}:${f.op}`);

describe('correct documents raise nothing', () => {
  const cases: Record<string, Options> = {
    'plain invoice': invoice,
    'no table headings that can be read': { ...invoice, items: items.map((r, i) => (i ? r : 'x | y | z | w | v')) },
    'misread headings': { ...invoice, sums: ['الجموع الفرعي | 1,947.00', 'الخصم | -47.00', 'ضريبة القيمة المضافه 16% | 304.00', 'الإجمالى المستحق | 2,204.00'] },
    'discount printed without a minus': { ...invoice, sums: ['Subtotal | 1,947.00', 'Discount | 47.00', 'VAT 16% | 304.00', 'Total | 2,204.00'] },
    'two plain totals': { ...invoice, sums: ['المجموع | 1,947.00', 'ضريبة 16% | 311.52', 'المجموع | 2,258.52'], words: undefined },
    'tax before discount': { ...invoice, sums: ['Subtotal | 1,947.00', 'VAT 16% | 311.52', 'Discount | 100.00', 'Total | 2,158.52'], words: undefined },
    'tax included in the prices': { ...invoice, sums: ['Total including VAT | 1,947.00', 'VAT 16% | 268.55'], words: undefined },
    'deposit and balance': { ...invoice, sums: ['Total | 1,947.00', 'Paid | 500.00', 'Balance due | 1,447.00'], words: undefined },
    'shipping': { ...invoice, sums: ['Subtotal | 1,947.00', 'Shipping | 35.00', 'VAT 16% | 317.12', 'Total | 2,299.12'], words: undefined },
    'totals inside the item table': { items: [...items, ' | Subtotal | | | 1,947.00', ' | VAT 17% | | | 330.99', ' | Total | | | 2,277.99'] },
    'tax rounded on every line': { items: ['Item | Qty | Price | Total', 'a | 1 | 0.33 | 0.33', 'b | 1 | 0.33 | 0.33', 'c | 1 | 0.33 | 0.33'], sums: ['Subtotal | 0.99', 'VAT 5% | 0.06', 'Total | 1.05'] },
    'line totals rounded from fractions': { items: ['Item | Qty | Price | Total', 'cloth | 2.5 | 3.333 | 8.33', 'thread | 1.25 | 4.10 | 5.13'], sums: ['Total | 13.46'] },
    'European separators': { items: ['Item | Qty | Price | Total', 'a | 2 | 1.250 | 2.500,00', 'b | 1 | 99,50 | 99,50'], sums: ['Total | 2.599,50'] },
    'subtotal added from unrounded lines': { items: ['Item | Qty | Price | Total', 'a | 0.5 | 0.33 | 0.17', 'b | 0.5 | 0.33 | 0.17', 'c | 0.5 | 0.33 | 0.17'], sums: ['Total | 0.50'] },
    'discount and tax columns': { items: ['Item | Qty | Unit price | Discount | Tax 16% | Total', 'Drill | 10 | 25.00 | 25.00 | 36.00 | 261.00', 'Bench | 4 | 80.00 | 0.00 | 51.20 | 371.20'], sums: ['Total due | 632.20'] },
    'dinars': { currency: 'JOD', items: ['البند | الكمية | السعر | المجموع', 'Hosting | 12 | 45.000 | 540.000', 'Logo | 1 | 220.500 | 220.500'], sums: ['المجموع | 760.500', 'ضريبة 16% | 121.680', 'الإجمالي | 882.180'], words: 'ثمانمئة واثنان وثمانون دينارا ومئة وثمانون فلسا' },
    'Arabic digits': { items: ['البند | العدد | السعر | الإجمالي', 'طاولة | ٣ | ١٢٠٫٠٠ | ٣٦٠٫٠٠', 'مصباح | ٤ | ٤٥٫٥٠ | ١٨٢٫٠٠'], sums: ['المجموع | ٥٤٢٫٠٠', 'خصم ٥٪ | ٢٧٫١٠', 'الإجمالي شامل الضريبة | ٥١٤٫٩٠', 'منها ضريبة ١٦٪ | ٧١٫٠٢', 'المدفوع | ٢٠٠٫٠٠', 'المتبقي | ٣١٤٫٩٠'] },
    'no currency': { ...invoice, currency: null, words: undefined },
    'dates in order, one ambiguous': { text: ['Issue date: 03/04/2026', 'Due date: 02/04/2026'] },
    'a letter': { text: ['Dear Sir', 'We will deliver 20 boxes for 1,500.00 within 30 days', 'Total area 120 metres'] },
    'only a total': { text: ['الإجمالي 4,197.50 شيكل لا غير'] },
    'names that differ on purpose': { text: ['شركة النخيل للتجهيزات', 'شركة الأفق للتجهيزات'] },
  };
  for (const [name, o] of Object.entries(cases)) it(name, () => { expect(check(build(o))).toEqual([]); });

  it('and are linked, so silence means checked', () => {
    expect(roles(build(cases['deposit and balance']))).toContain('balance_due:sum');
    expect(roles(build(cases['tax included in the prices']))).toContain('tax_amount:percent_within');
    expect(roles(build(cases['discount and tax columns']))).toEqual(['line_total:multiply', 'line_total:multiply', 'grand_total:sum']);
    expect(roles(build(cases['Arabic digits']))).toEqual(['line_total:multiply', 'line_total:multiply', 'subtotal:sum', 'discount:percent_of', 'grand_total:sum', 'tax_amount:percent_within', 'balance_due:sum']);
    expect(roles(build(cases['no table headings that can be read'])).filter((r) => r === 'line_total:multiply')).toHaveLength(4);
  });
});

describe('mistakes are found', () => {
  const wrong = (a: string, b: string, o: Options = invoice): Options => JSON.parse(JSON.stringify(o).replace(a, b)) as Options;
  const cases: [string, Options, string[]][] = [
    ['line total', wrong('435.00', '445.00'), ['line_total', 'subtotal']],
    ['one cent', wrong('1,947.00', '1,947.01'), ['subtotal', 'grand_total']],
    ['tax', { ...invoice, sums: ['Subtotal | 1,947.00', 'Discount | -47.00', 'VAT 16% | 314.00', 'Total due | 2,214.00'], words: undefined }, ['tax_amount']],
    ['grand total', wrong('2,204.00', '2,240.00'), ['grand_total', 'amount_in_words']],
    ['words', wrong('وأربعة', 'وأربعون'), ['amount_in_words']],
    ['English words', { ...invoice, words: 'Two thousand two hundred forty shekels only' }, ['amount_in_words']],
    ['discount rate', { ...invoice, sums: ['Subtotal | 1,947.00', 'Discount 10% | 190.00', 'Total | 1,757.00'], words: undefined }, ['discount']],
    ['repeated row', { items: ['Item | Qty | Price | Total', 'Paper | 1 | 5.00 | 5.00', 'Paper | 1 | 5.00 | 5.00'] }, ['row_repeated']],
    ['numbering', { items: ['# | Item | Qty | Price | Total', '1 | a | 1 | 5.00 | 5.00', '1 | b | 1 | 6.00 | 6.00', '4 | c | 1 | 7.00 | 7.00'] }, ['number_repeated', 'number_missing']],
    ['dates', { text: ['Issue date: 17 March 2026', 'Due date: 2 March 2026', 'Date: 31/02/2026'] }, ['date_order', 'date_impossible']],
    ['IBAN', { text: ['IBAN: GB82 WEST 1234 5698 7654 33'] }, ['iban']],
    ['currency', { text: ['المبلغ 50 دينار', 'المدفوع 20 دولار'] }, ['currency_mixed']],
    ['name', { text: ['شركة النخيل للتجهيزات', 'السادة: شركة النخيل للتجهيزت'] }, ['name_differs']],
  ];
  for (const [name, o, expected] of cases) it(name, () => { expect(kinds(build(o)).sort()).toEqual([...expected].sort()); });

  it('and explained with the calculation', () => {
    const [f] = check(build(wrong('435.00', '445.00')));
    expect(f).toMatchObject({ source: 'document', written: '445.00', expected: '435.00', why: '3 × 145.00 = 435.00' });
  });
  it('and kept apart from possible misreadings', () => {
    const m = build({ ...wrong('435.00', '485.00?'), alternatives: { '485.00': ['435.00'] } });
    const f = check(m).find((x) => x.kind === 'line_total')!;
    expect(f).toMatchObject({ source: 'reading', expected: '435.00', fix: { token: at(m, '485.00').id, text: '435.00' } });
    expect(check(build(wrong('VAT 16%', 'VAT 16؟?')))[0]).toMatchObject({ source: 'reading', kind: 'tax_amount', expected: '16%' });
  });
  it('and stay ignored only while the values stay', () => {
    const m = build(wrong('1,947.00', '1,947.01'));
    const ignored = { ...m, ignoredFindings: check(m).map((f) => f.key) };
    expect(check(ignored)).toEqual([]);
    expect(kinds(edit({ ...ignored, recalculation: 'off' }, at(m, '1,947.01').id, '1,950.00').model)).toContain('subtotal');
  });
  it('remarks from Claude hold only for the word they were made about', () => {
    const m = build({ text: ['Payment recieved'] });
    const noted: DocumentModel = { ...m, languageNotes: [{ tokenId: at(m, 'recieved').id, text: 'recieved', suggestion: 'received', note: 'Misspelled', kind: 'spelling' }] };
    expect(check(noted)).toMatchObject([{ kind: 'spelling', expected: 'received' }]);
    expect(check(edit(noted, at(m, 'recieved').id, 'received').model)).toEqual([]);
  });
});

describe('recalculation', () => {
  it('reaches everything that depends on a change, in words too', () => {
    const m = build(invoice);
    const r = edit(m, at(m, '3').id, '4');
    expect(texts(r.model)).toContain('2 Ink 4 145.00 580.00');
    expect(texts(r.model)).toContain('Subtotal 2,092.00 Discount -47.00 VAT 16% 327.20 Total due 2,372.20');
    expect(texts(r.model)).toContain('فقط ألفان وثلاثمئة واثنان وسبعون شيكلا وعشرون أغورة لا غير');
    expect(check(r.model)).toEqual([]);
    expect(texts(m)).toContain('Subtotal 1,947.00');
  });
  it('handles a rate, a discount and a percentage discount', () => {
    const m = build(invoice);
    expect(texts(edit(m, at(m, '16%').id, '17%').model)).toContain('VAT 17% 323.00 Total due 2,223.00');
    expect(texts(edit(m, at(m, '-47.00').id, '-147.00').model)).toContain('VAT 16% 288.00 Total due 2,088.00');
    const p = build({ items, sums: ['Subtotal | 1,947.00', 'Discount 10% | -194.70', 'Total | 1,752.30'] });
    expect(texts(edit(p, at(p, '10%').id, '20%').model)).toContain('Discount 20% -389.40 Total 1,557.60');
  });
  it('keeps Arabic digits and separators', () => {
    const m = build({ items: ['البند | العدد | السعر | الإجمالي', 'طاولة | ٣ | ١٢٠٫٠٠ | ٣٦٠٫٠٠', 'مصباح | ٤ | ٤٥٫٥٠ | ١٨٢٫٠٠'], sums: ['الإجمالي | ٥٤٢٫٠٠'] });
    expect(texts(edit(m, at(m, '٣').id, '١٣').model)).toContain('الإجمالي ١٬٧٤٢٫٠٠');
  });
  it('can be switched off', () => {
    const m = { ...build(invoice), recalculation: 'off' as const };
    const r = edit(m, at(m, '3').id, '4');
    expect(r.changed).toEqual([]);
    expect(kinds(r.model)).toEqual(['line_total']);
  });
  it('leaves a field alone once the user typed it, until told otherwise', () => {
    const m = build({ ...invoice, words: undefined });
    const target = at(m, '2,204.00').id;
    const typed = edit(m, target, '2,200.00').model;
    expect(typed.formulas.find((f) => f.target === target)?.overridden).toBe(true);
    const later = edit(typed, at(typed, '3').id, '4').model;
    expect(texts(later)).toContain('Total due 2,200.00');
    const back = setOverride(later, target, false);
    expect(texts(compute(back, back.formulas.find((f) => f.target === target)!).model)).toContain('Total due 2,372.20');
    expect(edit(typed, target, '2,204.00').model.formulas.find((f) => f.target === target)?.overridden).toBe(false);
  });
  it('does not touch the totals when only a reading was corrected', () => {
    const m = build({ ...invoice, items: items.map((r) => r.replace('145.00', '146.00?')) });
    const r = edit(m, at(m, '146.00').id, '145.00');
    expect(r).toMatchObject({ reading: true, changed: [] });
    expect(check(r.model)).toEqual([]);
    expect(recalculate(r.model, [at(r.model, '145.00').id]).changed).toEqual([]);
  });
  it('chooses the structure again when the misread number is corrected', () => {
    const m = build({ ...invoice, words: undefined, sums: ['Subtotal | 1,947.00', 'VAT 16% | 317.52?', 'Discount | 100.00', 'Total | 2,158.52'] });
    expect(check(edit(m, at(m, '317.52').id, '311.52').model)).toEqual([]);
  });
  it('understands a total label that was misread by a letter or two, and keeps its text', () => {
    const sums = (label: string): string[] => ['المجموع الفرعي | 1,947.00', `${label} | 47.00`, 'ضريبة 16% | 304.00', 'الإجمالي المستحق | 2,204.00'];
    for (const label of ['الخحص?', 'الحصم?', 'الخحصم?']) {
      const m = build({ ...invoice, sums: sums(label) });
      expect(check(m), label).toEqual([]);
      expect(String(texts(m))).toContain(label.slice(0, -1));
    }
    const far = check(build({ ...invoice, sums: sums('زنبرك?') }));
    expect(far.every((f) => f.source === 'reading'), 'an unread row makes the sum uncertain').toBe(true);
    expect(check(build({ ...invoice, sums: sums('زنبرك') })).some((f) => f.source === 'document')).toBe(true);
  });
  it('linking twice changes nothing', () => {
    const m = build(invoice);
    expect(link(m)).toEqual(m);
  });
});
