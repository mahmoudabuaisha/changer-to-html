import { describe, expect, it } from 'vitest';
import { understand, type Reply } from '../../resources/js/logic/commands.ts';
import { changes, type Operation, run } from '../../resources/js/logic/operations.ts';
import { check } from '../../resources/js/logic/findings.ts';
import { Sheet } from '../../resources/js/logic/formulas.ts';
import type { CellElement, DocumentModel, TableElement } from '../../resources/js/render/types.ts';
import { all, build, type Options, texts } from './invoice.ts';

const TODAY = '2026-12-30';
const items = ['# | البيان | الكمية | سعر الوحدة | المجموع', '1 | ورق طباعة | 12 | 18.50 | 222.00', '2 | حبر أسود | 3 | 145.00 | 435.00', '3 | كرسي | 2 | 420.00 | 840.00', '4 | صيانة | 5 | 90.00 | 450.00'];
const words = 'فقط ألفان ومئتان وأربعة شواكل لا غير';
const invoice: Options = { text: ['تاريخ الإصدار : 17/03/2026', 'تاريخ الاستحقاق : 16/04/2026', 'السادة : مؤسسة الأفق', 'رقم الفاتورة : INV-7'], items, sums: ['المجموع الفرعي | 1,947.00', 'الخصم | -47.00', 'ضريبة القيمة المضافة 16% | 304.00', 'الإجمالي المستحق | 2,204.00'], words };
const bare: Options = { ...invoice, sums: ['المجموع الفرعي | 1,947.00', 'ضريبة القيمة المضافة 16% | 311.52', 'الإجمالي المستحق | 2,258.52'], words: 'فقط ألفان ومئتان وثمانية وخمسون شيكلا واثنتان وخمسون أغورة لا غير' };
const english: Options = { currency: 'USD', items: ['# | Description | Qty | Unit price | Amount', '1 | Toner | 4 | $62.00 | $248.00', '2 | Paper | 10 | $18.50 | $185.00'], sums: ['Subtotal | $433.00', 'VAT 20% | $86.60', 'Total due | $519.60'], words: 'Five hundred nineteen US dollars and sixty cents only' };

const ops = (r: Reply): Operation[] => { if (r.kind !== 'ops') throw new Error(JSON.stringify(r)); return r.ops; };
const say = (m: DocumentModel, s: string): DocumentModel => run(m, ops(understand(m, s, TODAY)));
const amount = (m: DocumentModel, role: string): string | undefined => all(m).find((t) => t.role === role)?.text;
const clean = (m: DocumentModel): void => { expect(check(m)).toEqual([]); expect(new Set(all(m).map((t) => t.id)).size).toBe(all(m).length); };

describe('the four commands in the brief', () => {
  it('currency always asks how', () => {
    for (const s of ['غيّر العملة إلى دولار', 'حول العملة للدولار', 'Change the currency to USD', 'حوّل المبالغ إلى دولار أمريكي']) expect(understand(build(invoice), s, TODAY)).toEqual({ kind: 'currency', to: 'USD' });
  });
  it('discount where the invoice has one', () => {
    const m = say(build(invoice), 'أضف خصم 10%');
    expect(texts(m)).toContain('الخصم 10% -194.70');
    expect([amount(m, 'tax_amount'), amount(m, 'grand_total')]).toEqual(['280.37', '2,032.67']);
    expect(texts(m)).toContain('ألفان واثنان وثلاثون شيكلا وسبع وستون أغورة');
    clean(m);
  });
  it('discount where there is no row for it', () => {
    const before = build(bare);
    const m = say(before, 'أضف خصم 10%');
    expect(texts(m)).toContain('المجموع الفرعي 1,947.00 الخصم 10% -194.70 ضريبة القيمة المضافة 16% 280.37 الإجمالي المستحق 2,032.67');
    clean(m);
    expect(changes(before, m).map((c) => c.where)).toEqual([null, 'ضريبة القيمة المضافة 16%', 'الإجمالي المستحق', null]);
    expect(changes(before, m)[0]).toMatchObject({ after: expect.stringContaining('10%') });
    clean(say(m, 'احذف الخصم'));
    expect(texts(say(m, 'احذف الخصم'))).toBe(texts(before));
  });
  it('date asks which one when there are two', () => {
    const m = build(invoice);
    const r = understand(m, 'غيّر التاريخ إلى اليوم', TODAY);
    expect(r).toMatchObject({ kind: 'ask', question: 'which_date', options: [{ label: 'تاريخ الإصدار : 17/03/2026' }, { label: 'تاريخ الاستحقاق : 16/04/2026' }] });
    expect(texts(run(m, r.kind === 'ask' ? r.options[0].ops : []))).toContain('30/12/2026');
    expect(texts(say(m, 'غيّر تاريخ الإصدار إلى اليوم'))).toContain('30/12/2026');
    expect(texts(say(build({ text: ['Date: 2 March 2026'] }), 'set the date to today'))).toContain('30 December 2026');
  });
  it('row three goes, numbers and totals follow', () => {
    for (const s of ['احذف السطر الثالث', 'احذف الصف 3', 'delete the third row', 'remove row 3', 'احذف كرسي']) {
      const m = say(build(invoice), s);
      expect(texts(m)).not.toContain('كرسي');
      expect(texts(m)).toContain('3 صيانة 5 90.00 450.00');
      expect([amount(m, 'subtotal'), amount(m, 'grand_total')]).toEqual(['1,107.00', '1,229.60']);
      clean(m);
    }
  });
});

describe('other commands', () => {
  it.each<[string, string]>([
    ['أضف سطر تركيب الأجهزة كمية 2 سعر 50', '5 تركيب الأجهزة 2 50.00 100.00'],
    ['add row Delivery qty 1 price 1250.5', '5 Delivery 1 1,250.50 1,250.50'],
    ['غير كمية السطر الثاني إلى 5', '2 حبر أسود 5 145.00 725.00'],
    ['اجعل سعر البند الأخير 100', '4 صيانة 5 100.00 500.00'],
    ['غيّر الضريبة إلى 17%', 'المضافة 17% 323.00'],
    ['اجعل الخصم 100', 'الخصم -100.00'],
    ['استبدل كرسي بـ طاولة خشب', '3 طاولة خشب 2'],
    ['غيّر اسم العميل إلى شركة النور', 'السادة : شركة النور'],
    ['غير رقم الفاتورة إلى INV-8', 'رقم الفاتورة : INV-8'],
    ['غيّر 145 إلى 150', '2 حبر أسود 3 150.00 450.00'],
    ['غير تاريخ الاستحقاق إلى 15/05/2026', 'تاريخ الاستحقاق : 15/05/2026'],
  ])('%s', (s, expected) => { const m = say(build(invoice), s); expect(texts(m)).toContain(expected); clean(m); });
  it('asks when a day can be read two ways', () => {
    expect(understand(build(invoice), 'غير تاريخ الاستحقاق إلى 03/04/2026', TODAY)).toMatchObject({ kind: 'ask', question: 'which_day', options: [{ label: '2026-04-03' }, { label: '2026-03-04' }] });
  });
  it('asks when an amount appears twice', () => {
    expect(understand(build({ ...invoice, items: [...items.slice(0, 4), '4 | صيانة | 1 | 435.00 | 435.00'] }), 'غيّر 435 إلى 500', TODAY)).toMatchObject({ kind: 'ask', question: 'which_item' });
  });
  it('asks when the printed number and the position differ', () => {
    expect(understand(build({ ...invoice, items: [items[0], items[2], items[3], items[4]] }), 'احذف السطر 2', TODAY)).toMatchObject({ kind: 'ask', question: 'which_row' });
  });
  it.each(['اجعل الفاتورة أجمل', 'أضف خصم 10% على السطر الثاني', 'send it to the customer', 'احذف كل شيء', 'ضاعف الأسعار', 'أضف خصم 10 دولار'])('leaves "%s" alone', (s) => { expect(understand(build(invoice), s, TODAY).kind).toBe('unknown'); });
  it('a new row counts on where the original skipped a number', () => {
    const m = say(build({ ...invoice, items: [items[0], items[1], items[3], items[4]] }), 'أضف سطر دعم كمية 1 سعر 10');
    expect(texts(m)).toContain('1 ورق طباعة 12 18.50 222.00 3 كرسي 2 420.00 840.00 4 صيانة 5 90.00 450.00 5 دعم 1 10.00 10.00');
  });
  it('refuses clearly', () => {
    expect(understand(build(invoice), 'احذف السطر التاسع', TODAY)).toEqual({ kind: 'refused', code: 'row_missing' });
    expect(() => run(build(invoice), [{ op: 'discount', percent: '150' }])).toThrow('bad_number');
    expect(() => run(build({ text: ['Dear Sir'] }), [{ op: 'discount', percent: '10' }])).toThrow('no_totals');
    expect(() => run(build(invoice), [{ op: 'set', token: 'tk_404', text: 'x' }])).toThrow('item_missing');
  });
  it('changes nothing else when recalculation is off', () => {
    const m = say({ ...build(invoice), recalculation: 'off' }, 'غير كمية السطر الثاني إلى 5');
    expect(texts(m)).toContain('5 145.00 435.00');
  });
});

describe('currency', () => {
  it('symbol only keeps every number', () => {
    const m = run(build(english), [{ op: 'currency', to: 'ILS', rate: null, per: 'new' }]);
    expect(texts(m)).toContain('₪62.00 ₪248.00');
    expect(texts(m)).toContain('Five hundred nineteen shekels and sixty agorot only');
    clean(m);
  });
  it('converts prices and works the totals out again', () => {
    const m = run(build(invoice), [{ op: 'currency', to: 'USD', rate: '3.65', per: 'new' }]);
    // 18.50 / 3.65 = 5.07, and 12 of them are 60.84
    expect(texts(m)).toContain('12 5.07 60.84');
    expect(m.currency?.code).toBe('USD');
    expect(texts(m)).toMatch(/دولار/);
    expect(texts(m)).not.toMatch(/شيكل|شواكل|أغور/);
    clean(m);
  });
  it('has three decimals in dinars, and a code where there is no sign', () => {
    const m = run(build(english), [{ op: 'currency', to: 'JOD', rate: '0.709', per: 'old' }]);
    expect(texts(m)).toContain('4 JOD 43.958 JOD 175.832');
    clean(m);
  });
  it('keeps a mistake as a mistake', () => {
    const wrong = build({ ...invoice, items: items.map((r) => r.replace('435.00', '445.00')) });
    const m = run(wrong, [{ op: 'currency', to: 'USD', rate: '3.65', per: 'new' }]);
    expect(check(wrong).map((f) => f.kind)).toEqual(check(m).map((f) => f.kind));
    expect(check(m).map((f) => f.kind)).toContain('line_total');
  });
  it('refuses the same or an unknown one', () => {
    expect(() => run(build(invoice), [{ op: 'currency', to: 'ILS', rate: null, per: 'new' }])).toThrow('currency_same');
    expect(() => run(build({ ...invoice, currency: null, words: undefined }), [{ op: 'currency', to: 'USD', rate: null, per: 'new' }])).toThrow('currency_missing');
  });
});

describe('rows on the page', () => {
  const place = (m: DocumentModel): Record<string, number> => Object.fromEntries(m.pages[0].elements.map((e) => [e.id, e.box.y]));
  const row = (m: DocumentModel, n: number): string => (m.pages[0].elements.find((e): e is TableElement => e.type === 'table')!).rows[n].id;
  it('what stands close below moves with the table and nothing above does', () => {
    const m = build(invoice);
    const table = m.pages[0].elements.find((e): e is TableElement => e.type === 'table')!;
    const next = run(m, [{ op: 'add_row', table: table.id, description: 'x', qty: '1', price: '1' }]);
    const [a, b] = [place(m), place(next)];
    for (const e of m.pages[0].elements) {
      const cell = e.type === 'cell' && e.tableId === table.id;
      if (e.box.y < table.box.y + table.box.h - 0.1 || cell) expect(b[e.id]).toBe(a[e.id]);
      else expect(b[e.id]).toBeGreaterThan(a[e.id]);
    }
    const sums = next.pages[0].elements.filter((e): e is CellElement => e.type === 'cell' && e.tableId !== table.id);
    const box = next.pages[0].elements.find((e) => e.type === 'table' && e.id !== table.id)!.box;
    expect(Math.min(...sums.map((c) => c.box.y))).toBeCloseTo(box.y);
  });
  it('a footer far below stays, and a full page is refused', () => {
    const m = build(invoice);
    const page = m.pages[0];
    const footer = { ...page.elements.find((e) => e.type === 'text')!, id: 'el_footer', box: { x: 15, y: 280, w: 90, h: 5 } };
    const low = { ...m, pages: [{ ...page, elements: [...page.elements, footer] }] };
    const table = page.elements.find((e): e is TableElement => e.type === 'table')!.id;
    let next = low;
    const add = (): void => { next = run(next, [{ op: 'add_row', table, description: 'x', qty: '1', price: '1' }]); };
    add();
    expect(place(next).el_footer).toBe(280);
    expect(() => { for (let i = 0; i < 40; i++) add(); }).toThrow('page_full');
    const bottom = next.pages[0].elements.filter((e) => e.id !== 'el_footer').reduce((y, e) => Math.max(y, e.box.y + e.box.h), 0);
    expect(bottom).toBeLessThanOrEqual(place(next).el_footer);
  });
  it('the last row cannot be removed', () => {
    const m = build({ items: items.slice(0, 2) });
    expect(() => run(m, [{ op: 'delete_row', row: row(m, 1) }])).toThrow('last_row');
  });
  it('a formula never points at something that is gone', () => {
    const m = say(build(invoice), 'احذف السطر الأول');
    const sheet = new Sheet(m);
    for (const f of m.formulas) for (const id of [f.target, ...sheet.inputs(f)]) expect(sheet.places.has(id)).toBe(true);
  });
});

it('a tax that cannot follow a change is reported, never left old in silence', () => {
  const m = build(bare);
  const rate = all(m).find((t) => t.role === 'tax_rate')!;
  const misread: DocumentModel = JSON.parse(JSON.stringify(m), (_, v) => (v?.id === rate.id && v.evidence ? { ...v, text: '16؟', kind: 'word', value: null, evidence: { ...v.evidence, originalText: '16؟', review: 'doubtful' } } : v));
  expect(check(misread).map((f) => f.kind)).not.toContain('not_updated');
  const next = say(misread, 'غير كمية السطر الأول إلى 7');
  expect(check(next).find((f) => f.kind === 'not_updated')).toMatchObject({ written: '311.52', token: rate.id });
  const read = run(next, [{ op: 'set', token: rate.id, text: '16%' }]);
  expect(amount(read, 'tax_amount')).toBe('296.72');
  expect(check(read)).toEqual([]);
});
