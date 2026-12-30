import { describe, expect, it } from 'vitest';
import { check } from '../../resources/js/logic/findings.ts';
import { fields, itemTables } from '../../resources/js/logic/fields.ts';
import { fill, following, itemsOf, mark, missing, runsOf, type Template, textOf } from '../../resources/js/logic/template.ts';
import type { DocumentModel } from '../../resources/js/render/types.ts';
import { build, texts } from './invoice.ts';

const source = build({ text: ['رقم الفاتورة : INV-2026-0147', 'تاريخ الإصدار : 17/03/2026', 'السادة : مؤسسة الأفق التعليمية', 'هاتف : +970 59-123-4567'], items: ['# | البيان | الكمية | السعر | المجموع', '1 | ورق | 12 | 18.50 | 222.00', '2 | حبر | 3 | 145.00 | 435.00'], sums: ['المجموع الفرعي | 657.00', 'ضريبة 16% | 105.12', 'الإجمالي | 762.12'], words: 'فقط سبعمئة واثنان وستون شيكلا واثنتا عشرة أغورة لا غير' });
function make(m: DocumentModel): Template {
  const found = fields(m);
  return { id: 1, title: 'x', items: itemTables(m)[0], nextNumber: null, model: mark(m, found.flatMap((f) => f.runs.map((tokens) => ({ key: f.key, tokens })))), fields: found.map((f) => ({ key: f.key, kind: f.kind, label: f.kind, start: 'none', value: '' })) };
}
const t = make(source);
const values = { invoice_number: 'INV-2026-0148', issue_date: '2026-04-05', buyer_name: 'شركة النور', phone: '+970 56-000-0000' };

describe('templates', () => {
  it('suggests what changes between invoices', () => {
    expect(fields(source).map((f) => [f.kind, f.runs.map((r) => r.length)])).toEqual([['invoice_number', [1]], ['issue_date', [1]], ['buyer_name', [3]], ['phone', [2]]]);
    expect(textOf(runsOf(t.model, 'buyer_name')[0])).toBe('مؤسسة الأفق التعليمية');
    expect(itemsOf(source, t.items!)).toEqual([{ description: 'ورق', qty: '12', price: '18.5' }, { description: 'حبر', qty: '3', price: '145' }]);
  });
  it('fills fields and items, and works everything out', () => {
    const m = fill(t, values, [{ description: 'تصميم شعار', qty: '1', price: '1200' }, { description: 'استضافة', qty: '12', price: '45.5' }, { description: 'دعم', qty: '2', price: '90' }]);
    expect(texts(m)).toBe('رقم الفاتورة : INV-2026-0148 تاريخ الإصدار : 05/04/2026 السادة : شركة النور هاتف : +970 56-000-0000 # البيان الكمية السعر المجموع 1 تصميم شعار 1 1,200.00 1,200.00 2 استضافة 12 45.50 546.00 3 دعم 2 90.00 180.00 المجموع الفرعي 1,926.00 ضريبة 16% 308.16 الإجمالي 2,234.16 فقط ألفان ومئتان وأربعة وثلاثون شيكلا وست عشرة أغورة لا غير');
    expect(check(m)).toEqual([]);
  });
  it('fewer items than the template', () => {
    const m = fill(t, values, [{ description: 'دعم', qty: '2', price: '90' }]);
    expect(texts(m)).toContain('المجموع 1 دعم 2 90.00 180.00 المجموع الفرعي 180.00 ضريبة 16% 28.80 الإجمالي 208.80');
    expect(check(m)).toEqual([]);
  });
  it('an empty field never leaves the old value behind', () => {
    const m = fill(t, { ...values, buyer_name: ' ' }, itemsOf(source, t.items!));
    expect(texts(m)).toContain('السادة : [؟] هاتف');
    expect(missing(t, { ...values, buyer_name: ' ' }, [{ description: 'x', qty: 'two', price: '1' }])).toEqual(['buyer_name', 'items']);
  });
  it('a fixed discount is asked for, never carried over unseen', () => {
    const m = build({ items: ['# | البيان | الكمية | السعر | المجموع', '1 | ورق | 12 | 18.50 | 222.00'], sums: ['المجموع الفرعي | 222.00', 'الخصم | -47.00', 'ضريبة 16% | 28.00', 'الإجمالي | 203.00'] });
    const d = make(m);
    expect(d.fields.map((f) => f.kind)).toEqual(['discount']);
    const row = [{ description: 'دعم', qty: '2', price: '90' }];
    expect(texts(fill(d, { discount: '30' }, row))).toContain('الخصم -30.00 ضريبة 16% 24.00 الإجمالي 174.00');
    expect(texts(fill(d, { discount: '' }, row))).toContain('ضريبة 16% 28.80 الإجمالي 208.80');
    expect(check(fill(d, { discount: '' }, row))).toEqual([]);
  });
  it('counts on', () => {
    expect(['INV-2026-0147', '99', 'A-٠٠٩', '7/B', 'none'].map(following)).toEqual(['INV-2026-0148', '100', 'A-٠١٠', '8/B', null]);
  });
});
