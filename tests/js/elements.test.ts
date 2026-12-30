import { describe, expect, it } from 'vitest';
import * as items from '../../resources/js/logic/elements.ts';
import { edit as edited } from '../../resources/js/logic/recalc.ts';
import { flow, type Measure } from '../../resources/js/render/flow.ts';
import type { DocumentModel, Element, ImageElement, Line, ShapeElement, TextBody, TextElement } from '../../resources/js/render/types.ts';
import { pageHtml, standaloneHtml } from '../../resources/js/render/render.ts';
import { build } from './invoice.ts';

const letter = (): DocumentModel => build({ text: ['one two three', 'four five', 'six'] });
const texts = (m: DocumentModel): TextElement[] => m.pages[0].elements.filter((e): e is TextElement => e.type === 'text');
const by = (m: DocumentModel, id: string): Element => items.find(m, id)!.element;
/** A letter with a stamp, a signature and a tick box. */
function signed(): DocumentModel {
  const m = letter();
  const t = texts(m)[0];
  const base = { originalBox: null, rotationDeg: 0, z: 5, locked: false, hidden: false, style: { ...t.style, fill: null }, role: null, evidence: t.evidence };
  const mark = (id: string, type: ImageElement['type']): ImageElement => ({ ...base, id, type, box: { x: 20, y: 200, w: 30, h: 15 }, asset: `sha256:${id}`, crop: null });
  const tick: ShapeElement = { ...base, id: 'el_tick', type: 'shape', shape: 'rect', svgPath: null, box: { x: 100, y: 200, w: 4, h: 4 }, stroke: { color: '#000000', widthMm: 0.3, style: 'solid' }, checked: false };
  return { ...m, pages: [{ ...m.pages[0], elements: [...m.pages[0].elements, mark('el_stamp', 'stamp'), mark('el_sign', 'signature'), mark('el_logo', 'image'), tick] }] };
}

describe('changing one item', () => {
  it('leaves every other item exactly as it was', () => {
    const m = signed();
    const id = texts(m)[1].id;
    for (const next of [items.moveBy(m, id, 3, 4), items.resize(m, id, 60, 9), items.restyle(m, id, { fontSizePt: 20, color: '#ff0000' }), items.lock(m, id, true), items.remove(m, id), items.duplicate(m, id)!.model]) {
      expect(next).not.toBe(m);
      for (const e of m.pages[0].elements) if (e.id !== id) expect(next.pages[0].elements).toContain(e);
    }
  });
  it('keeps the item on the page', () => {
    const m = signed();
    const { box } = by(items.moveBy(m, 'el_stamp', 9999, -9999), 'el_stamp');
    expect([box.x + box.w, box.y]).toEqual([m.pages[0].widthMm, 0]);
  });
  it('does nothing to a locked item', () => {
    const m = items.lock(signed(), 'el_logo', true);
    expect(items.moveBy(m, 'el_logo', 1, 1)).toBe(m);
    expect(items.remove(m, 'el_logo')).toBe(m);
    expect(by(items.resize(m, 'el_logo', 5, 5), 'el_logo').box).toEqual(by(m, 'el_logo').box);
  });
  it('keeps the proportions of a picture, also when another one replaces it', () => {
    const m = signed();
    const small = by(items.resize(m, 'el_logo', 15, 100), 'el_logo').box;
    expect(small.w / small.h).toBeCloseTo(2);
    const { box } = by(items.replaceImage(m, 'el_logo', 'sha256:new', 100, 100), 'el_logo');
    expect(box).toEqual({ x: 27.5, y: 200, w: 15, h: 15 });
  });
  it('a copy has its own ids and no role in the calculation', () => {
    const m = build({ sums: ['Total | 5.00'], text: ['Total 5.00'] });
    const r = items.duplicate(m, texts(m)[0].id)!;
    const all = r.model.pages[0].elements.flatMap((e) => [e.id, ...(items.isText(e) ? e.body.lines.flatMap((l) => l.tokens.map((t) => t.id)) : [])]);
    expect(new Set(all).size).toBe(all.length);
    expect((by(r.model, r.id) as TextElement).body.lines[0].tokens.every((t) => t.role === null)).toBe(true);
  });
  it('a table takes its cells along, and removing it removes its formulas', () => {
    const m = build({ items: ['Item | Qty | Price | Total', 'a | 2 | 1.00 | 2.00', 'b | 1 | 3.00 | 3.00'], sums: ['Total | 5.00'] });
    const table = m.pages[0].elements.find((e) => e.type === 'table')!;
    const cell = m.pages[0].elements.find((e) => e.type === 'cell' && e.tableId === table.id)!;
    const moved = items.moveBy(m, table.id, 2, 3);
    expect(by(moved, cell.id).box).toMatchObject({ x: cell.box.x + 2, y: cell.box.y + 3 });
    const gone = items.remove(m, table.id);
    expect(items.find(gone, cell.id)).toBeNull();
    const left = new Set(gone.pages[0].elements.flatMap((e) => (items.isText(e) ? e.body.lines.flatMap((l) => l.tokens.map((t) => t.id)) : [])));
    for (const f of gone.formulas) expect(left.has(f.target)).toBe(true);
  });
});

it('several words typed in the place of one are separate items, and a date stays one', () => {
  const m = letter();
  const id = texts(m)[0].body.lines[0].tokens[1].id;
  const now = (text: string): string[] => texts(edited(m, id, text).model)[0].body.lines[0].tokens.map((t) => t.text + (t.spaceAfter ? '_' : ''));
  expect(now('two and a half')).toEqual(['one_', 'two_', 'and_', 'a_', 'half_', 'three']);
  expect(now('17 March 2026')).toEqual(['one_', '17 March 2026_', 'three']);
});

describe('a signature approves what was signed', () => {
  const says = (m: DocumentModel, text: string): DocumentModel => {
    const t = texts(m)[0];
    const tokens = t.body.lines[0].tokens.map((k, i) => (i ? k : { ...k, text }));
    return { ...m, pages: [{ ...m.pages[0], elements: m.pages[0].elements.map((e) => (e === t ? { ...t, body: { ...t.body, lines: [{ ...t.body.lines[0], tokens }] } } : e)) }] };
  };
  it('other words, ticks and pictures change the content; place and looks do not', () => {
    const m = signed();
    const id = texts(m)[0].id;
    expect(items.saysOther(m, says(m, 'other'))).toBe(true);
    expect(items.saysOther(m, items.toggleTick(m, 'el_tick'))).toBe(true);
    expect(items.saysOther(m, items.remove(m, id))).toBe(true);
    expect(items.saysOther(m, items.replaceImage(m, 'el_logo', 'sha256:new', 1, 1))).toBe(true);
    expect(items.saysOther(m, items.moveBy(m, id, 1, 1))).toBe(false);
    expect(items.saysOther(m, items.restyle(m, id, { fontSizePt: 9 }))).toBe(false);
  });
  it('the export then leaves out the signature and the stamp, and nothing else', () => {
    const m = signed();
    const url = (h: string): string => h;
    expect(standaloneHtml(m, url, '')).toMatch(/el_stamp[\s\S]*el_sign|el_sign[\s\S]*el_stamp/);
    const out = standaloneHtml({ ...m, contentChanged: true }, url, '');
    expect(out).not.toContain('el_stamp');
    expect(out).not.toContain('el_sign');
    expect(out).toContain('el_logo');
    expect(pageHtml(m.pages[0], url).replace(/<div class="el" data-e="el_(stamp|sign)"[^>]*><img[^>]*><\/div>/g, '')).toBe(pageHtml(m.pages[0], url, false));
  });
});

describe('paragraphs', () => {
  // Every letter is 1 mm wide and so is a space.
  const measure: Measure = (tokens) => tokens.reduce((a, t, i) => a + t.text.length + (t.spaceAfter && i < tokens.length - 1 ? 1 : 0), 0);
  const base = texts(letter())[0].body;
  const word = base.lines[0].tokens[0];
  let n = 0;
  const line = (s: string, i: number, wordSpacingMm?: number): Line => ({ baselineMm: 4 + i * 6, widthMm: 20, tokens: s.split(' ').map((text, j, all) => ({ ...word, id: `w${++n}`, text, spaceAfter: j < all.length - 1 })), ...(wordSpacingMm === undefined ? {} : { wordSpacingMm }) });
  const body = (lines: Line[]): TextBody => ({ ...base, lineHeightMm: 6, lines, fit: { ...base.fit, scale: 1 } });
  const read = (lines: Line[]): string[] => lines.map((l) => l.tokens.map((t) => t.text + (t.spaceAfter ? ' ' : '')).join(''));
  const edit = (lines: Line[], at: number, to: string): Line[] => lines.map((l, i) => (i === at ? { ...l, tokens: l.tokens.map((t, j) => (j ? t : { ...t, text: to })) } : l));

  it('a word that still fits changes only its own line', () => {
    const lines = [line('aaaa bbbb cccc', 0), line('dddd eeee ffff', 1), line('gggg', 2)];
    const out = flow(body(edit(lines, 1, 'ddddd')), lines, 20, 3, measure);
    expect(out.lines[0]).toBe(lines[0]);
    expect(out.lines[2]).toBe(lines[2]);
    expect(out.fit).toMatchObject({ scale: 1, overflow: false });
  });
  it('a justified line stays exactly as wide as the paragraph', () => {
    const lines = [line('aaaa bbbb cccc', 0, 3), line('dddd', 1)];
    const [first, last] = flow(body(edit(lines, 0, 'aa')), lines, 20, 2, measure).lines;
    expect(measure(first.tokens) + 2 * first.wordSpacingMm!).toBeCloseTo(20);
    expect(last).toBe(lines[1]);
  });
  it('words move to the next line, keep their space, and the lines above stay', () => {
    const lines = [line('aaaa bbbb cccc', 0), line('dddd eeee ffff', 1), line('gggg', 2)];
    const out = flow(body(edit(lines, 1, 'dddddddddddd')), lines, 20, 3, measure);
    expect(read(out.lines)).toEqual(['aaaa bbbb cccc', 'dddddddddddd eeee', 'ffff gggg']);
    expect(out.lines[0]).toBe(lines[0]);
    expect(out.lines.map((l) => l.baselineMm)).toEqual([4, 10, 16]);
    expect(out.fit.scale).toBe(1);
  });
  it('shrinks when the lines are full, warns below 75%, and never loses a word', () => {
    const lines = [line('aaaa bbbb cccc dddd', 0), line('eeee ffff gggg hhhh', 1)];
    const some = flow(body(edit(lines, 0, 'aaaaaaaa')), lines, 20, 2, measure);
    expect(some.fit.overflow).toBe(false);
    expect(some.fit.scale).toBeLessThan(1);
    expect(some.fit.scale).toBeGreaterThanOrEqual(0.75);
    const much = flow(body(edit(lines, 0, 'a'.repeat(60))), lines, 20, 2, measure);
    expect(much.fit).toMatchObject({ scale: 0.75, overflow: true });
    expect(read(much.lines).join(' ').split(' ')).toHaveLength(8);
  });
  it('a word and its comma stay together', () => {
    const lines = [line('aaaa bbbb', 0), line('cccc', 1)];
    const [a, b] = lines[0].tokens;
    const joined = [{ ...lines[0], tokens: [a, { ...b, spaceAfter: false }, { ...b, id: 'comma', text: ',' }] }, lines[1]];
    const out = flow(body(edit(joined, 0, 'aaaaaaaaaaaaaaaa')), joined, 20, 2, measure);
    expect(read(out.lines)).toEqual(['aaaaaaaaaaaaaaaa', 'bbbb, cccc']);
  });
});
