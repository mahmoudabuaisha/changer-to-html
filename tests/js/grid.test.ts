import { describe, expect, it } from 'vitest';
import * as items from '../../resources/js/logic/elements.ts';
import { check } from '../../resources/js/logic/findings.ts';
import { canMoveRow, insertBlankRow, insertColumn, moveColumn, moveRow, removeColumn } from '../../resources/js/logic/grid.ts';
import { type Operation, renumber, run } from '../../resources/js/logic/operations.ts';
import { Refusal } from '../../resources/js/logic/rows.ts';
import { pageHtml } from '../../resources/js/render/render.ts';
import type { CellElement, DocumentModel, ImageElement, TableElement } from '../../resources/js/render/types.ts';
import { at, build, texts } from './invoice.ts';

const ITEMS = ['No | Item | Qty | Price | Total', '1 | Desk | 2 | 10.00 | 20.00', '2 | Lamp | 1 | 5.00 | 5.00', '3 | Chair | 3 | 4.00 | 12.00'];
const invoice = (): DocumentModel => build({ items: ITEMS, sums: ['Total | 37.00'], text: ['Sample Co'] });
const table = (m: DocumentModel, n = 0): TableElement => m.pages.flatMap((p) => p.elements).filter((e): e is TableElement => e.type === 'table')[n];
const cells = (m: DocumentModel, t = table(m)): CellElement[] => m.pages.flatMap((p) => p.elements).filter((e): e is CellElement => e.type === 'cell' && e.tableId === t.id);
const said = (m: DocumentModel, row: string): string => cells(m).filter((c) => c.rowId === row).map((c) => c.body.lines.flatMap((l) => l.tokens.map((t) => t.text)).join(' ')).join('|');
const refusal = (f: () => unknown): string => { try { f(); } catch (e) { if (e instanceof Refusal) return e.message; throw e; } return ''; };
/** Cells fill the table exactly: no gap, no overlap, nothing outside. */
function tidy(m: DocumentModel): void {
  const t = table(m);
  expect(t.columns.reduce((a, c) => a + c.widthMm, 0)).toBeCloseTo(t.box.w, 3);
  for (const r of t.rows) {
    const row = cells(m).filter((c) => c.rowId === r.id).sort((a, b) => a.box.x - b.box.x);
    expect(row).toHaveLength(t.columns.length);
    let x = t.box.x;
    for (const c of row) { expect(c.box.x).toBeCloseTo(x, 3); x += c.box.w; }
    expect(x).toBeCloseTo(t.box.x + t.box.w, 3);
  }
}
/** Column widths as a converted table has them. */
function wide(m: DocumentModel): DocumentModel {
  const t = table(m);
  return { ...m, pages: m.pages.map((p) => ({ ...p, elements: p.elements.map((e) => (e.id === t.id ? { ...t, direction: 'ltr' as const, columns: t.columns.map((c) => ({ ...c, widthMm: t.box.w / t.columns.length })) } : e)) })) };
}

describe('columns', () => {
  it('a new column takes its width from the others and leaves the rest of the page alone', () => {
    const m = wide(invoice());
    const r = insertColumn(m, table(m).id, table(m).columns[1].id);
    tidy(r.model);
    expect(table(r.model).columns).toHaveLength(6);
    expect(table(r.model).box).toEqual(table(m).box);
    for (const e of m.pages[0].elements) if (e.id !== table(m).id && !(e.type === 'cell' && e.tableId === table(m).id)) expect(r.model.pages[0].elements).toContain(e);
    expect(texts(r.model)).toBe(texts(m));
    const next = run(r.model, [{ op: 'fill', cell: r.cell, text: 'Colour' }]);
    expect(texts(next)).toContain('Item Colour Qty');
    expect(check(next)).toEqual([]);
  });
  it('a moved column keeps its amounts tied to the totals, in both directions', () => {
    const ltr = wide(invoice());
    const rtl: DocumentModel = { ...ltr, pages: ltr.pages.map((p) => ({ ...p, elements: p.elements.map((e) => (e.type === 'table' ? { ...e, direction: 'rtl' as const } : e)) })) };
    const mirrored: DocumentModel = { ...rtl, pages: rtl.pages.map((p) => ({ ...p, elements: p.elements.map((e) => (e.type === 'cell' && e.tableId === table(rtl).id ? { ...e, box: { ...e.box, x: 210 - e.box.x - e.box.w } } : e)) })) };
    for (const m of [ltr, mirrored]) {
      const next = moveColumn(m, table(m).id, table(m).columns[2].id, -1);
      tidy(next);
      expect(texts(next)).toContain('No Qty Item Price Total 1 2 Desk 10.00 20.00');
      const edited = run(next, [{ op: 'number', token: at(next, '10.00').id, value: '11' }]);
      expect(texts(edited)).toContain('39.00');
    }
  });
  it('without its quantity a row total is no longer worked out, and the sum still is', () => {
    const m = wide(invoice());
    const next = removeColumn(m, table(m).id, table(m).columns[2].id);
    tidy(next);
    expect(next.formulas.map((f) => f.op)).toEqual(['sum']);
    expect(texts(run(next, [{ op: 'number', token: at(next, '12.00').id, value: '13' }]))).toContain('38.00');
    const none = removeColumn(m, table(m).id, table(m).columns[4].id);
    expect(none.formulas).toEqual([]);
  });
  it('merged cells and the last column are refused', () => {
    const m = wide(invoice());
    const joined = { ...m, pages: m.pages.map((p) => ({ ...p, elements: p.elements.map((e) => (e.id === cells(m)[0].id ? { ...e, columnSpan: 2 } as CellElement : e)) })) };
    expect(refusal(() => insertColumn(joined, table(m).id, table(m).columns[0].id))).toBe('joined_cells');
    const one = build({ sums: ['only'] });
    expect(refusal(() => removeColumn(one, table(one).id, table(one).columns[0].id))).toBe('last_column');
  });
});

describe('rows', () => {
  it('moved items keep their text, and the numbering stays in order', () => {
    const m = wide(invoice());
    const lamp = table(m).rows[2].id;
    const next = renumber(moveRow(m, lamp, -1), m);
    tidy(next);
    expect(table(next).rows.map((r) => said(next, r.id))).toEqual(['No|Item|Qty|Price|Total', '1|Lamp|1|5.00|5.00', '2|Desk|2|10.00|20.00', '3|Chair|3|4.00|12.00']);
    expect(check(next)).toEqual([]);
    expect(canMoveRow(table(m), table(m).rows[1].id, -1)).toBe(false);
  });
  it('a row can be added in the middle of the list', () => {
    const m = invoice();
    const next = run(m, [{ op: 'add_row', table: table(m).id, after: table(m).rows[1].id, description: 'New item', qty: '1', price: '0' }]);
    expect(said(next, table(next).rows[2].id)).toBe('2|New item|1|0.00|0.00');
    expect(said(next, table(next).rows[4].id)).toBe('4|Chair|3|4.00|12.00');
    expect(texts(next)).toContain('Total 37.00');
  });
  it('an empty row can be written in', () => {
    const m = build({ sums: ['Name | Sami', 'City | Hebron'] });
    const r = insertBlankRow(m, table(m).rows[1].id);
    expect(texts(r.model)).toBe(texts(m));
    expect(texts(run(r.model, [{ op: 'fill', cell: r.cell, text: 'رقم الهاتف' }]))).toBe(`${texts(m)} رقم الهاتف`);
    expect(refusal(() => run(m, [{ op: 'fill', cell: cells(m)[0].id, text: 'x' }]))).toBe('item_missing');
  });
});

describe('a new page', () => {
  /** An item list so long that nothing more fits. */
  function full(): DocumentModel {
    return build({ items: [ITEMS[0], ...Array.from({ length: 28 }, (_, i) => `${i + 1} | Thing${i} | 1 | 2.00 | 2.00`)], sums: ['Total | 56.00'] });
  }
  const add = (m: DocumentModel): Operation => ({ op: 'add_row', table: table(m).id, description: `More${texts(m).length}`, qty: '2', price: '3' });
  const unique = (m: DocumentModel): void => { const all = m.pages.flatMap((p) => [p.id, ...p.elements.flatMap((e) => [e.id, ...(items.isText(e) ? e.body.lines.flatMap((l) => l.tokens.map((t) => t.id)) : [])])]); expect(new Set(all).size).toBe(all.length); };

  it('what follows the table moves first; then the table itself goes on, under its headings', () => {
    let m = full();
    const under = table(m).id;
    let pages = 1;
    for (let i = 0; i < 9; i++) {
      try { m = run(m, [add(m)]); } catch (e) {
        expect((e as Refusal).message).toBe('page_full');
        m = run(m, [{ op: 'new_page', under: (e as Refusal).under! }]);
        try { m = run(m, [add(m)]); } catch { m = run(m, [{ op: 'new_page', under }, add(m)]); }
        pages = m.pages.length;
      }
      unique(m);
    }
    expect(pages).toBeGreaterThan(1);
    expect(texts(m)).toContain(`Total ${(56 + 9 * 6).toFixed(2)}`);
    expect(check(m)).toEqual([]);
    for (const p of m.pages) for (const e of p.elements) expect(e.box.y + e.box.h).toBeLessThanOrEqual(p.heightMm);
  });
  it('a footer stays on its page, even when the text has come down to it', () => {
    let m = build({ items: ITEMS, sums: ['Total | 37.00'], words: 'Thank you' });
    const foot = m.pages[0].elements.find((e) => e.type === 'text')!.id;
    m = { ...m, pages: m.pages.map((p) => ({ ...p, elements: p.elements.map((e) => { const box = e.id === foot ? { ...e.box, y: 285 } : e.box; return { ...e, box, originalBox: box }; }) })) };
    let under = '';
    for (let i = 0; i < 40 && !under; i++) try { m = run(m, [{ op: 'add_row', table: table(m).id, description: `New${i}`, qty: '1', price: '0' }]); } catch (e) { under = (e as Refusal).under!; }
    const next = run(m, [{ op: 'new_page', under }]);
    expect(next.pages[0].elements.some((e) => e.id === foot)).toBe(true);
    expect(next.pages[1].elements.filter((e) => e.type === 'table')).toHaveLength(1);
  });
  it('a table that fills its page is split, and both parts are summed', () => {
    const m = full();
    const alone = run(m, [{ op: 'new_page', under: table(m).id }]);
    expect(alone.pages).toHaveLength(2);
    const two = run(alone, [{ op: 'new_page', under: table(m).id }]);
    expect(two.pages).toHaveLength(3);
    const part = two.pages[1].elements.find((e): e is TableElement => e.type === 'table')!;
    expect(part).toMatchObject({ continues: table(m).id });
    expect(part.rows.map((r) => r.kind)).toEqual(['header', 'item']);
    const grown = run(two, [add(two)]);
    expect(texts(grown)).toMatch(/29 More\d+ 2 3.00 6.00/);
    expect(texts(grown)).toContain('Total 62.00');
    expect(check(grown)).toEqual([]);
    unique(grown);
  });
});

describe('pictures and text', () => {
  const picture = (m: DocumentModel): DocumentModel => {
    const { type: _, columns: _c, rows: _r, direction: _d, repeatHeader: _h, ...base } = table(m);
    const logo: ImageElement = { ...base, id: 'el_logo', type: 'image', box: { x: 20, y: 200, w: 40, h: 20 }, asset: `sha256:${'a'.repeat(64)}`, crop: null };
    return { ...m, pages: [{ ...m.pages[0], elements: [...m.pages[0].elements, logo] }] };
  };
  const box = (m: DocumentModel) => items.find(m, 'el_logo')!.element.box;
  it('a crop leaves the shown part where it was, and the whole picture can come back', () => {
    const m = picture(invoice());
    const cut = items.crop(m, 'el_logo', { x: 0.25, y: 0.5, w: 0.5, h: 0.5 });
    expect(box(cut)).toEqual({ x: 30, y: 210, w: 20, h: 10 });
    expect(items.saysOther(m, cut)).toBe(true);
    expect(pageHtml(cut.pages[0], (h) => h)).toContain('left:-50%;top:-100%;width:200%;height:200%');
    expect(box(items.crop(cut, 'el_logo', null))).toEqual(box(m));
  });
  it('one place can be replaced without the others', () => {
    const m = build({ text: ['Sample Co', 'To Sample Co'] });
    const second = at(m, 'Sample', 1).id;
    expect(texts(run(m, [{ op: 'replace', find: 'sample co', to: 'Other Ltd', only: second }]))).toBe('Sample Co To Other Ltd');
  });
});

