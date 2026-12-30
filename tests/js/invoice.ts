/** Builds small documents from plain text, laid out like a converted page. "?" after a word marks it doubtful. */
import { readFileSync } from 'node:fs';
import { link } from '../../resources/js/logic/link.ts';
import { Sheet } from '../../resources/js/logic/formulas.ts';
import { parseValue } from '../../resources/js/logic/values.ts';
import type { CellElement, DocumentModel, Element, Line, TableElement, TextElement, Token } from '../../resources/js/render/types.ts';

const example = JSON.parse(readFileSync('docs/schema/example.json', 'utf8')) as DocumentModel;
const first = <T extends Element['type']>(type: T) => example.pages[0].elements.find((e) => e.type === type) as Extract<Element, { type: T }>;
const COMPOUND = /[A-Z]{2}\d{2}(?: [A-Z0-9]{4}){2,7}(?: [A-Z0-9]{1,3})?(?!\S)|\d{1,2} [A-Z][a-z]+ \d{4}|\S+/g;

export interface Options { currency?: string | null; items?: string[]; sums?: string[]; text?: string[]; words?: string; alternatives?: Record<string, string[]> }

/** Rows are cells separated by "|". */
export function build(o: Options): DocumentModel {
  const code = o.currency === undefined ? 'ILS' : o.currency;
  const currency = code ? { code, minorDigits: code === 'JOD' ? 3 : 2, display: code } : null;
  let n = 0;
  let y = 20;
  const line = (s: string): Line => {
    const pieces = s.match(COMPOUND) ?? [];
    return { baselineMm: 4, widthMm: 40, tokens: pieces.map((p, i): Token => {
      const doubtful = p.length > 1 && p.endsWith('?');
      const text = doubtful ? p.slice(0, -1) : p;
      const base = (first('text') as TextElement).body.lines[0].tokens[0];
      return { ...base, ...parseValue(text, currency), id: `tk_${++n}`, text, role: null, spaceAfter: i < pieces.length - 1, language: /[\u0620-\u064a]/.test(text) ? 'ar' : /[A-Za-z]/.test(text) ? 'en' : 'none', evidence: { ...base.evidence, originalText: text, review: doubtful ? 'doubtful' : 'ok', alternatives: o.alternatives?.[text] ?? [] } };
    }) };
  };
  const elements: Element[] = [];
  const table = (rows: string[]): void => {
    const cells = rows.map((r) => r.split('|').map((c) => c.trim()));
    const id = `el_t${elements.length}`;
    const w = 180 / cells[0].length;
    elements.push({ ...first('table') as TableElement, id, box: { x: 15, y, w: 180, h: rows.length * 8 }, columns: cells[0].map((_, c) => ({ ...(first('table') as TableElement).columns[0], id: `${id}c${c}`, role: null })), rows: cells.map((_, r) => ({ ...(first('table') as TableElement).rows[0], id: `${id}r${r}`, kind: 'item' })) });
    cells.forEach((row, r) => row.forEach((c, k) => elements.push({ ...first('cell') as CellElement, id: `${id}x${r}_${k}`, tableId: id, rowId: `${id}r${r}`, columnId: `${id}c${k}`, box: { x: 15 + k * w, y: y + r * 8, w, h: 8 }, body: { ...(first('cell') as CellElement).body, lines: [line(c)] } })));
    y += rows.length * 8 + 10;
  };
  const text = (s: string): void => { elements.push({ ...first('text') as TextElement, id: `el_s${elements.length}`, box: { x: 15, y, w: 90, h: 6 }, body: { ...(first('text') as TextElement).body, lines: [line(s)] } }); y += 9; };
  o.text?.forEach(text);
  if (o.items) table(o.items);
  if (o.sums) table(o.sums);
  if (o.words) text(o.words);
  return link({ ...example, currency, recalculation: 'on', formulas: [], pages: [{ ...example.pages[0], direction: 'ltr', elements }] });
}

export const all = (m: DocumentModel): Token[] => [...new Sheet(m).places.values()].map((p) => p.token);
export function at(m: DocumentModel, text: string, nth = 0): Token {
  const t = all(m).filter((x) => x.text === text)[nth];
  if (!t) throw new Error(`no ${text} in ${all(m).map((x) => x.text).join(' ')}`);
  return t;
}
export const texts = (m: DocumentModel): string => all(m).map((t) => t.text).join(' ');
