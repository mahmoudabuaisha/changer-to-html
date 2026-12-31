/**
 * The changes a command can make. A command, whether understood here or by Claude, becomes a list of
 * these; they work on the document model and never on HTML. Every amount is worked out here.
 */
import type { CellElement, DocumentModel, Formula, Line, Page, Ref, TextElement, Token } from '../render/types.ts';
import { abs, cmp, type Dec, dec, decOf, div, MINOR_DIGITS, mul, neg, round } from './decimal.ts';
import { listsItems } from './fields.ts';
import { agrees, evaluate, Sheet } from './formulas.ts';
import { link } from './link.ts';
import { amountText, compute, edit, recalculate, replaceLine, sayWords, wordsFor, written } from './recalc.ts';
import { added, ids, insertRow, Refusal, removeRow, tableAt } from './rows.ts';
import { continued, tail } from './pages.ts';
import { plainWord } from './text.ts';
import { latinDigits, SIGNS, writeDate, writeLike } from './values.ts';
import { readWords, withoutNation, writeWords } from './words.ts';

export interface Item { description: string; qty: string; price: string }
export type Operation =
  | { op: 'set'; token: string; text: string }
  | { op: 'phrase'; tokens: string[]; text: string }
  | { op: 'number'; token: string; value: string }
  | { op: 'date'; token: string; iso: string }
  | { op: 'multiply'; tokens: string[]; factor: string }
  /** `only`: the first word of the one place to change. */
  | { op: 'replace'; find: string; to: string; only?: string }
  | { op: 'discount'; percent: string } | { op: 'discount'; amount: string } | { op: 'remove_discount' }
  | { op: 'tax_rate'; percent: string }
  | { op: 'delete_row'; row: string }
  /** Without `after` the row goes to the end of the list. */
  | ({ op: 'add_row'; table: string; after?: string } & Item)
  /** Writes in a cell or box that is empty. */
  | { op: 'fill'; cell: string; text: string }
  /** Makes room under an item by continuing on a new page. */
  | { op: 'new_page'; under: string }
  | { op: 'items'; table: string; items: Item[] }
  /** Without a rate only the symbol changes. `per` says which side of the rate is one unit. */
  | { op: 'currency'; to: string; rate: string | null; per: 'new' | 'old' };

const isText = (e: { type: string }): e is TextElement | CellElement => e.type === 'text' || e.type === 'cell';
const AMOUNT_ROLES = new Set(['line_unit_price', 'line_discount', 'line_tax_amount', 'line_total', 'subtotal', 'discount', 'taxable_amount', 'tax_amount', 'shipping', 'paid_amount', 'balance_due', 'grand_total']);
/** Pieces that count as one item on the page although they contain spaces. */
const PIECES = /[A-Z]{2}\d{2}(?: [A-Z0-9]{4}){2,7}(?: [A-Z0-9]{1,3})?(?!\S)|\d{1,2} [A-Za-z]+ \d{4}|\+\d[\d\- ]{6,}\d|\S+/g;

export const parseDecimal = (s: string): Dec | null => {
  const m = /^(-?)(\d{1,12})(?:\.(\d{1,6}))?$/.exec(latinDigits(s).replace(/[,٬\s](?=\d{3}(?:\D|$))/g, '').replace(/[٫,]/g, '.').trim());
  return m ? dec(BigInt(m[1] + m[2] + (m[3] ?? '')), (m[3] ?? '').length) : null;
};
function number(s: string, least = 0): Dec {
  const v = parseDecimal(s);
  if (!v || cmp(v, dec(least)) < 0) throw new Refusal('bad_number');
  return v;
}
const percentOf = (s: string): Dec => {
  const v = number(s);
  if (cmp(v, dec(100)) > 0) throw new Refusal('bad_number');
  return v;
};

/** Runs every operation or none. Throws a Refusal when one cannot be done. */
export function run(model: DocumentModel, list: Operation[]): DocumentModel {
  return list.reduce(one, model);
}

function one(model: DocumentModel, o: Operation): DocumentModel {
  switch (o.op) {
    case 'set': if (!o.text.trim()) throw new Refusal('empty_text'); return edit(known(model, o.token), o.token, o.text.trim(), true).model;
    case 'phrase': return phrase(model, o.tokens, o.text);
    case 'number': return amount(model, o.token, number(o.value, -1e12));
    case 'date': return date(model, o.token, o.iso);
    case 'multiply': return o.tokens.reduce((m, id) => { const v = decOf(new Sheet(known(m, id)).token(id)!.value); if (!v) throw new Refusal('bad_number'); return amount(m, id, round(mul(v, number(o.factor)), new Sheet(m).scale)); }, model);
    case 'replace': return replace(model, o.find, o.to, o.only);
    case 'discount': return 'percent' in o ? discount(model, percentOf(o.percent), null) : discount(model, null, number(o.amount));
    case 'remove_discount': return withoutDiscount(model);
    case 'tax_rate': return taxRate(model, percentOf(o.percent));
    case 'delete_row': return settle(renumber(deleteRow(model, o.row), model));
    case 'add_row': return settle(renumber(addRow(model, o.table, o), model));
    case 'fill': return fill(model, o.cell, o.text);
    case 'new_page': return continued(model, o.under);
    case 'items': return items(model, o.table, o.items);
    case 'currency': return currency(model, o.to, o.rate === null ? null : number(o.rate), o.per);
  }
}
function known(model: DocumentModel, token: string): DocumentModel {
  if (!new Sheet(model).places.has(token)) throw new Refusal('item_missing');
  return model;
}
const follow = (model: DocumentModel, from: string[]): DocumentModel => (model.recalculation === 'on' ? recalculate(model, from).model : model);
/** After rows came or went, every total over a column is worked out again. */
export const settle = (model: DocumentModel): DocumentModel => follow(model, [...new Sheet(model).places.values()].filter((p) => p.token.role === 'line_total').map((p) => p.token.id));
const retext = (model: DocumentModel, id: string, text: string): DocumentModel => replaceLine(model, new Sheet(model), id, (l) => ({ ...l, tokens: l.tokens.map((t) => (t.id === id && t.text !== text ? written(t, text, model) : t)) }));

/** A number in the style of the one it replaces. More decimals are written only when it needs them. */
export function likeText(t: Token, v: Dec, least?: number): string {
  if (!t.value || !('format' in t.value)) return plain(v);
  const f = t.value.format;
  let scale = least ?? (t.value.type === 'percent' ? 0 : f.fractionDigits);
  while (scale < 6 && cmp(round(v, scale), v) !== 0) scale++;
  const big = f.groupSeparator || (t.value.type === 'money' ? (f.digits === 'latin' ? (f.decimalSeparator === ',' ? '.' : ',') : '٬') : '');
  return writeLike(t.text, f, v, scale, big);
}
export function plain(v: Dec): string {
  const s = abs(v).n.toString().padStart(v.s + 1, '0');
  return (v.n < 0n ? '-' : '') + (v.s ? `${s.slice(0, -v.s)}.${s.slice(-v.s)}`.replace(/\.?0+$/, '') : s);
}
function amount(model: DocumentModel, id: string, v: Dec): DocumentModel {
  known(model, id);
  return edit(model, id, likeText(new Sheet(model).token(id)!, v), true).model;
}

function date(model: DocumentModel, id: string, iso: string): DocumentModel {
  const t = new Sheet(model).token(id);
  if (!t || t.value?.type !== 'date') throw new Refusal('item_missing');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || Number.isNaN(Date.parse(iso)) || new Date(iso).toISOString().slice(0, 10) !== iso) throw new Refusal('bad_date');
  const value = { ...t.value, iso, candidates: [] };
  const text = writeDate(iso, t.value);
  // The date is known, so 05/01/2026 is not ambiguous here.
  return replaceLine(model, new Sheet(model), id, (l) => ({ ...l, tokens: l.tokens.map((x) => (x === t ? { ...written(t, text, model), kind: 'date' as const, value } : x)) }));
}

/** Writes words over a run of neighbouring items on one line. The run may grow or shrink. */
export function rewrite(line: Line, from: number, to: number, text: string, model: DocumentModel, fresh: (p: string) => string): Line {
  const old = line.tokens.slice(from, to + 1);
  const list = (text.match(PIECES) ?? []).map((s, i): Token => {
    const base = old[i] ?? { ...added(old.at(-1)!, fresh('tk')), templateField: old.at(-1)!.templateField, role: null };
    return { ...(base.text === s ? base : written(base, s, model)), spaceAfter: true };
  });
  if (!list.length) throw new Refusal('empty_text');
  list[list.length - 1] = { ...list.at(-1)!, spaceAfter: old.at(-1)!.spaceAfter };
  return { ...line, tokens: [...line.tokens.slice(0, from), ...list, ...line.tokens.slice(to + 1)] };
}
function phrase(model: DocumentModel, tokens: string[], text: string): DocumentModel {
  const sheet = new Sheet(model);
  const line = sheet.places.get(tokens[0])?.line;
  const at = line?.tokens.map((t) => t.id) ?? [];
  const from = at.indexOf(tokens[0]);
  if (!line || tokens.some((id, i) => at[from + i] !== id)) throw new Refusal('item_missing');
  if (tokens.length === 1 && !/\s/.test(text.trim())) return edit(model, tokens[0], text.trim(), true).model;
  return link(replaceLine(model, sheet, tokens[0], (l) => rewrite(l, from, from + tokens.length - 1, text, model, ids(model))));
}

/** Writes in a cell or text box that holds nothing, on the line its text would stand on. */
function fill(model: DocumentModel, id: string, text: string): DocumentModel {
  const at = model.pages.flatMap((p) => p.elements).find((e) => e.id === id);
  if (!at || !isText(at) || at.body.lines.some((l) => l.tokens.length)) throw new Refusal('item_missing');
  const next = ids(model);
  const blank: Token = { id: next('tk'), kind: 'word', text: '', spaceAfter: false, direction: at.body.direction, language: 'none', value: null, role: null, templateField: null, evidence: { region: null, originalText: null, confidence: 1, readings: [], disagreement: false, alternatives: [], review: 'corrected' } };
  const high = at.body.style.fontSizePt * (25.4 / 72);
  const middle = at.body.verticalAlign === 'top' ? at.style.paddingMm[0] + high : at.body.verticalAlign === 'bottom' ? at.box.h - at.style.paddingMm[2] - high * 0.3 : at.box.h / 2 + high * 0.33;
  const line = rewrite({ baselineMm: middle, widthMm: Math.max(1, at.box.w - at.style.paddingMm[1] - at.style.paddingMm[3]), tokens: [blank] }, 0, 0, text, model, next);
  const filled = { ...at, body: { ...at.body, lines: [line] } } as TextElement | CellElement;
  return link({ ...model, pages: model.pages.map((p) => (p.elements.includes(at) ? { ...p, elements: p.elements.map((e) => (e === at ? filled : e)) } : p)) });
}

/** Runs of items that read the same as `find`, whatever the spelling variant. */
export function occurrences(model: DocumentModel, find: string): string[][] {
  const words = find.split(/\s+/).map(plainWord).filter(Boolean);
  const value = parseDecimal(find);
  const out: string[][] = [];
  for (const { line, token } of new Sheet(model).places.values()) {
    const i = line.tokens.indexOf(token);
    const same = (t: Token | undefined, w: string): boolean => t !== undefined && plainWord(t.text) === w;
    const v = decOf(token.value);
    if (value && v && words.length === 1 ? cmp(abs(v), abs(value)) === 0 : words.length > 0 && words.every((w, k) => same(line.tokens[i + k], w))) out.push(line.tokens.slice(i, i + Math.max(1, words.length)).map((t) => t.id));
  }
  return out;
}
function replace(model: DocumentModel, find: string, to: string, only?: string): DocumentModel {
  const found = occurrences(model, find).filter((r) => !only || r[0] === only);
  if (!found.length) throw new Refusal('not_found');
  const next = parseDecimal(to);
  // From the end of each line, so that earlier positions stay right.
  return found.reverse().reduce((m, run) => {
    const t = new Sheet(m).token(run[0]);
    return next && t && run.length === 1 && decOf(t.value) ? amount(m, run[0], next) : phrase(m, run, to);
  }, model);
}

const byRole = (sheet: Sheet, role: string): Token[] => [...sheet.places.values()].map((p) => p.token).filter((t) => t.role === role);
const rowOf = (sheet: Sheet, id: string): string | null => { const e = sheet.places.get(id)?.element; return e?.type === 'cell' ? e.rowId : null; };

/** The words that name an amount: the rest of its row, or of its line. */
function labelOf(sheet: Sheet, id: string): Token[] {
  const at = sheet.places.get(id)!;
  const row = rowOf(sheet, id);
  const lines = row === null ? [at.line] : at.page.elements.filter((e): e is CellElement => e.type === 'cell' && e.rowId === row && e !== at.element).flatMap((c) => c.body.lines);
  return lines.flatMap((l) => l.tokens).filter((t) => t.id !== id);
}
function percentText(sheet: Sheet, rate: Dec): Pick<Token, 'text' | 'direction'> {
  const like = [...sheet.places.values()].map((p) => p.token).find((t) => t.value?.type === 'percent');
  return like ? { text: likeText(like, rate), direction: like.direction } : { text: `${plain(rate)}%`, direction: 'ltr' };
}

function discount(model: DocumentModel, rate: Dec | null, fixed: Dec | null): DocumentModel {
  let sheet = new Sheet(model);
  let target = byRole(sheet, 'discount')[0]?.id;
  let next = model;
  if (!target) ({ model: next, target } = discountRow(model));
  sheet = new Sheet(next);
  const old = byRole(sheet, 'discount_rate')[0];
  if (rate && old) next = retext(next, old.id, percentText(sheet, rate).text);
  else if (rate) {
    const label = labelOf(sheet, target).filter((t) => t.kind === 'word').at(-1);
    if (!label) throw new Refusal('no_place');
    const { text, direction } = percentText(sheet, rate);
    const id = ids(next)('tk');
    next = replaceLine(next, sheet, label.id, (l) => ({ ...l, tokens: l.tokens.flatMap((t) => (t.id === label.id ? [{ ...t, spaceAfter: true }, { ...written(added(t, id), text, next), direction, role: 'discount_rate', spaceAfter: t.spaceAfter }] : [t])) }));
  } else if (old) {
    // "Discount 10%" beside a fixed amount would contradict itself.
    next = replaceLine(next, sheet, old.id, (l) => ({ ...l, tokens: l.tokens.filter((t) => t.id !== old.id) }));
  }
  next = link(next);
  if (fixed) {
    const t = new Sheet(next).token(target)!;
    next = { ...next, formulas: next.formulas.filter((f) => f.target !== target) };
    next = retext(next, target, amountText(new Sheet(next), target, (decOf(t.value)?.n ?? 0n) < 0n ? neg(fixed) : fixed));
  } else {
    const f = next.formulas.find((x) => x.target === target);
    if (!f) throw new Refusal('no_totals');
    next = compute({ ...next, formulas: next.formulas.map((x) => (x === f ? { ...f, overridden: false } : x)) }, f).model;
  }
  return follow(next, [target]);
}

/** Puts a discount row under the subtotal, and takes the discount off everything that followed from it. */
function discountRow(model: DocumentModel): { model: DocumentModel; target: string } {
  const sheet = new Sheet(model);
  const sub = byRole(sheet, 'subtotal')[0];
  const grand = byRole(sheet, 'grand_total')[0];
  const near = sub ?? byRole(sheet, 'tax_amount')[0] ?? grand;
  if (!near) throw new Refusal('no_totals');
  const like = rowOf(sheet, near.id);
  const place = like ? tableAt(model, like) : null;
  if (!like || !place) throw new Refusal('no_place');
  const base: Ref[] = sub ? [{ token: sub.id }] : (sheet.byTarget.get(grand?.id ?? '')?.inputs.filter((r) => 'column' in r) ?? []);
  if (!base.length) throw new Refusal('no_totals');
  const index = place.table.rows.findIndex((r) => r.id === like);
  const copy = insertRow(model, sub ? like : place.table.rows[index - 1]?.id ?? null, like);
  let next = copy.model;
  const own = new Sheet(next);
  const tokens = copy.cells.map((c) => c.body.lines[0]?.tokens ?? []);
  const label = tokens.findIndex((l) => l.some((t) => t.kind === 'word'));
  const target = tokens.flatMap((l, i) => (i === label ? [] : l)).find((t) => decOf(t.value))?.id;
  if (label < 0 || !target) throw new Refusal('no_place');
  const arabic = tokens[label].some((t) => t.language === 'ar');
  next = replaceLine(next, own, tokens[label][0].id, (l) => rewrite(l, 0, l.tokens.length - 1, arabic ? 'الخصم' : 'Discount', next, ids(next)));
  const minus = own.token(target)!;
  next = replaceLine(next, new Sheet(next), target, (l) => ({ ...l, tokens: l.tokens.map((t) => (t.id === target ? { ...written(t, likeText(minus, neg(dec(1))), next), role: 'discount' } : t)) }));
  const same = (a: Ref, b: Ref): boolean => ('token' in a && 'token' in b ? a.token === b.token : 'column' in a && 'column' in b && a.tableId === b.tableId);
  const formulas = next.formulas.map((f): Formula => (f.target !== sub?.id && f.op !== 'multiply' && f.op !== 'money_to_words' && f.inputs.some((r) => base.some((b) => same(r, b))) ? { ...f, inputs: [...f.inputs, { token: target, sign: -1 }] } : f));
  return { model: { ...next, formulas }, target };
}
function withoutDiscount(model: DocumentModel): DocumentModel {
  const sheet = new Sheet(model);
  const target = byRole(sheet, 'discount')[0];
  if (!target) throw new Refusal('no_discount');
  const row = rowOf(sheet, target.id);
  const after = [...sheet.byTarget.values()].filter((f) => sheet.inputs(f).includes(target.id)).flatMap((f) => sheet.inputs(f)).filter((id) => id !== target.id);
  if (!row) return discount(model, null, dec(0));
  return follow(link(removeRow(model, row)), after.filter((id) => sheet.token(id)?.role !== 'tax_amount'));
}

function taxRate(model: DocumentModel, rate: Dec): DocumentModel {
  const sheet = new Sheet(model);
  const found = byRole(sheet, 'tax_rate');
  if (!found.length) throw new Refusal('no_tax');
  if (found.length > 1) throw new Refusal('several_taxes');
  return edit(model, found[0].id, percentText(sheet, rate).text, true).model;
}

/** The column that holds a role, and the rows that list items. */
function layout(model: DocumentModel, tableId: string): { columns: Map<string, string>; rows: string[] } {
  const table = new Sheet(model).tables.get(tableId);
  if (!table) throw new Refusal('row_missing');
  return { columns: new Map(table.columns.flatMap((c) => (c.role ? [[c.role, c.id] as const] : []))), rows: table.rows.filter((r) => r.kind === 'item').map((r) => r.id) };
}
const lineNumber = (model: DocumentModel, table: string, row: string): Token | undefined => cellAt(model, row, layout(model, table).columns.get('line_no'))?.body.lines[0]?.tokens[0];
const cellAt = (model: DocumentModel, row: string, column: string | undefined): CellElement | undefined => model.pages.flatMap((p) => p.elements).find((e): e is CellElement => e.type === 'cell' && e.rowId === row && e.columnId === column);

/** Row numbers that ran without a gap still do afterwards. Others are left as they are. */
export function renumber(model: DocumentModel, before: DocumentModel): DocumentModel {
  let next = model;
  for (const table of new Sheet(model).tables.values()) {
    const old = before.pages.flatMap((p) => p.elements).find((e) => e.id === table.id);
    if (old?.type !== 'table' || (old.rows.length === table.rows.length && old.rows.every((r, i) => r.id === table.rows[i].id))) continue;
    const numbers = (m: DocumentModel): (Token | null)[] => { const { rows } = layout(m, table.id); return rows.map((r) => lineNumber(m, table.id, r) ?? null); };
    const was = numbers(before).map((t) => decOf(t?.value ?? null));
    const first = was[0];
    if (!first || !was.every((v, i) => v && cmp(v, { n: first.n + BigInt(i), s: 0 }) === 0)) continue;
    numbers(next).forEach((t, i) => { if (t) next = retext(next, t.id, likeText(old.rows.length ? numbers(before)[0]! : t, { n: first.n + BigInt(i), s: 0 }, 0)); });
  }
  return next;
}

function deleteRow(model: DocumentModel, row: string): DocumentModel {
  const at = tableAt(model, row);
  if (!at) throw new Refusal('row_missing');
  if (at.row.kind === 'item' && at.table.rows.filter((r) => r.kind === 'item').length === 1) throw new Refusal('last_row');
  return link(removeRow(model, row));
}

function setCell(model: DocumentModel, cell: CellElement | undefined, text: string): DocumentModel {
  const line = cell?.body.lines[0];
  if (!cell || !line?.tokens.length) return model;
  const next = rewrite(line, 0, line.tokens.length - 1, text, model, ids(model));
  return { ...model, pages: model.pages.map((p) => (p.elements.includes(cell) ? { ...p, elements: p.elements.map((e) => (e === cell ? { ...cell, body: { ...cell.body, lines: [next] } } : e)) } : p)) };
}
const numberIn = (c: CellElement | undefined): Token | undefined => c?.body.lines.flatMap((l) => l.tokens).find((t) => decOf(t.value));

/** Fills one item row and works out its total. */
function fillRow(model: DocumentModel, tableId: string, row: string, item: Item): DocumentModel {
  const { columns } = layout(model, tableId);
  const [qty, price] = [number(item.qty), number(item.price)];
  if (!item.description.trim()) throw new Refusal('empty_text');
  if (!columns.has('line_total') || columns.has('line_tax_amount')) throw new Refusal('columns_unknown');
  let next = setCell(model, cellAt(model, row, columns.get('line_description')), item.description);
  const put = (role: string, v: Dec): void => {
    const t = numberIn(cellAt(next, row, columns.get(role)));
    if (t) next = retext(next, t.id, likeText(t, v));
    else if (columns.has(role)) throw new Refusal('columns_unknown');
  };
  put('line_qty', qty);
  put('line_unit_price', price);
  if (columns.has('line_discount')) put('line_discount', dec(0));
  put('line_total', round(mul(qty, price), new Sheet(next).scale));
  next = link(next);
  const total = numberIn(cellAt(next, row, columns.get('line_total')))!;
  const f = next.formulas.find((x) => x.target === total.id);
  return f ? compute(next, f).model : next;
}
function addRow(model: DocumentModel, id: string, item: Item & { after?: string }): DocumentModel {
  const table = item.after ? id : tail(model, id);
  const last = item.after ?? layout(model, table).rows.at(-1);
  if (!last) throw new Refusal('row_missing');
  const copy = insertRow(model, last, last);
  // The new row counts on from the last one, even where the original skipped or repeated a number.
  const no = lineNumber(copy.model, table, last);
  const own = lineNumber(copy.model, table, copy.row);
  const n = decOf(no?.value ?? null);
  const next = own && n && n.s === 0 ? retext(copy.model, own.id, likeText(own, { n: n.n + 1n, s: 0 }, 0)) : copy.model;
  return fillRow(next, table, copy.row, item);
}
/** Makes the item table hold exactly this list. */
function items(model: DocumentModel, table: string, list: Item[]): DocumentModel {
  if (!list.length) throw new Refusal('last_row');
  let next = model;
  for (const row of layout(model, table).rows.slice(list.length)) next = removeRow(next, row);
  layout(next, table).rows.forEach((row, i) => { next = fillRow(next, table, row, list[i]); });
  for (const item of list.slice(layout(next, table).rows.length)) next = addRow(next, table, item);
  // These are new rows, so gaps or repeats in the old numbers are not theirs.
  const first = decOf(lineNumber(model, table, layout(model, table).rows[0])?.value ?? null);
  layout(next, table).rows.forEach((row, i) => { const t = lineNumber(next, table, row); if (t && first?.s === 0) next = retext(next, t.id, likeText(t, { n: first.n + BigInt(i), s: 0 }, 0)); });
  return settle(link(next));
}

/** How each currency is written: by itself, by code, and in words. */
const NAMES: Record<string, { ar: string[]; en: string[]; codes: string[] }> = {
  ILS: { ar: ['شيكل', 'شواكل', 'شيقل', 'شواقل', 'شيكلا'], en: ['shekels', 'shekel'], codes: ['ILS', 'NIS'] },
  USD: { ar: ['دولار', 'دولارات', 'دولارا'], en: ['dollars', 'dollar'], codes: ['USD', 'US$'] },
  JOD: { ar: ['دينار', 'دنانير', 'دينارا'], en: ['dinars', 'dinar'], codes: ['JOD', 'JD'] },
  EUR: { ar: ['يورو'], en: ['euros', 'euro'], codes: ['EUR'] },
  GBP: { ar: ['جنيه', 'جنيهات', 'جنيها'], en: ['pounds', 'pound'], codes: ['GBP'] },
  EGP: { ar: ['جنيه', 'جنيهات', 'جنيها'], en: ['pounds', 'pound'], codes: ['EGP'] },
  SAR: { ar: ['ريال', 'ريالات', 'ريالا'], en: ['riyals', 'riyal'], codes: ['SAR', 'SR'] },
  QAR: { ar: ['ريال', 'ريالات', 'ريالا'], en: ['riyals', 'riyal'], codes: ['QAR'] },
  AED: { ar: ['درهم', 'دراهم', 'درهما'], en: ['dirhams', 'dirham'], codes: ['AED'] },
  KWD: { ar: ['دينار', 'دنانير', 'دينارا'], en: ['dinars', 'dinar'], codes: ['KWD', 'KD'] },
};
export const CURRENCIES = Object.keys(NAMES);
const signOf = (code: string): string | null => Object.entries(SIGNS).find(([, c]) => c === code)?.[0] ?? null;

function currency(model: DocumentModel, to: string, rate: Dec | null, per: 'new' | 'old'): DocumentModel {
  const from = model.currency?.code;
  if (!NAMES[to]) throw new Refusal('currency_unknown');
  if (!from || !NAMES[from]) throw new Refusal('currency_missing');
  if (from === to) throw new Refusal('currency_same');
  if (rate && rate.n === 0n) throw new Refusal('bad_number');
  const [was, will] = [MINOR_DIGITS[from], MINOR_DIGITS[to]];
  const convert = (v: Dec): Dec => (rate ? (per === 'new' ? div(v, rate) : mul(v, rate)) : v);
  const start = new Sheet(model);
  // Totals that were right are worked out again; ones that were wrong keep their mistake in the new currency.
  const right = model.formulas.filter((f) => f.enabled && !f.overridden && f.op !== 'money_to_words' && agrees(f, start) === true);
  const phrases = model.formulas.filter((f) => f.op === 'money_to_words').map((f) => { const w = wordsFor(start, f); return { f, w, right: Boolean(w?.now && cmp(w.now.amount, w.amount) === 0) }; });
  const inPhrase = new Set(phrases.flatMap(({ f }) => start.places.get(f.target)?.line.tokens.map((t) => t.id) ?? []));
  const next: DocumentModel = { ...model, currency: { code: to, minorDigits: will, display: signOf(to) ?? to } };
  const fresh = ids(model);
  const sign = signOf(from);

  const change = (t: Token): Token[] => {
    if (inPhrase.has(t.id)) return [t];
    const v = decOf(t.value);
    const isAmount = v && ((t.value?.type === 'money' && t.value.currency === from) || (t.value?.type === 'number' && AMOUNT_ROLES.has(t.role ?? '')));
    if (isAmount && t.value && 'format' in t.value) {
      const f = t.value.format;
      const least = f.fractionDigits === was && (rate || cmp(round(v, will), v) === 0) ? will : rate ? (f.fractionDigits > was ? f.fractionDigits : will) : f.fractionDigits;
      const c = rate ? round(convert(v), Math.max(least, will)) : v;
      const scale = f.fractionDigits === 0 && cmp(round(c, 0), c) === 0 ? 0 : least;
      const text = writeLike(t.text, f, c, scale, f.groupSeparator || (rate ? (f.digits === 'latin' ? (f.decimalSeparator === ',' ? '.' : ',') : '٬') : ''));
      const newSign = signOf(to);
      if (!sign || !text.includes(sign)) return [written(t, text, next)];
      if (newSign) return [written(t, text.replace(sign, newSign), next)];
      // No sign exists, so the code stands beside the number.
      const bare = written(t, text.replace(sign, '').trim(), next);
      const code: Token = { ...written(added(t, fresh('tk')), to, next), direction: bare.direction, role: null, spaceAfter: true };
      return f.unitPosition === 'before' ? [code, bare] : [{ ...bare, spaceAfter: true }, { ...code, spaceAfter: t.spaceAfter }];
    }
    const word = plainWord(t.text);
    const names = NAMES[from];
    const say = (s: string): Token[] => [{ ...written(t, s, next), spaceAfter: t.spaceAfter }];
    if (t.text === sign) return say(signOf(to) ?? to);
    if (names.codes.some((c) => c.toLowerCase() === t.text.toLowerCase())) return say(NAMES[to].codes[0]);
    if (names.ar.some((w) => plainWord(w) === word)) return say(NAMES[to].ar[0]);
    if (names.en.includes(word)) return say(t.text[0] === t.text[0].toUpperCase() ? NAMES[to].en[0][0].toUpperCase() + NAMES[to].en[0].slice(1) : NAMES[to].en[0]);
    return [t];
  };
  let done: DocumentModel = { ...next, pages: model.pages.map((p) => ({ ...p, elements: p.elements.map((e) => {
    if (!isText(e)) return e;
    const lines = e.body.lines.map((l) => { const tokens = l.tokens.flatMap(change); return tokens.length === l.tokens.length && tokens.every((t, i) => t === l.tokens[i]) ? l : { ...l, tokens }; });
    return lines.every((l, i) => l === e.body.lines[i]) ? e : { ...e, body: { ...e.body, lines } };
  }) })) };
  if (rate) {
    const order = [...right];
    for (let pass = 0; pass < order.length + 1; pass++) {
      const before = done;
      for (const f of order) if (evaluate(f, new Sheet(done))) done = compute(done, f).model;
      if (done === before) break;
    }
  }
  for (const { f, w, right: same } of phrases) {
    if (!w) continue;
    const sheet = new Sheet(done);
    const [source] = sheet.inputs(f);
    const v = same ? sheet.value(source) : w.now && round(convert(w.now.amount), will);
    const old = sheet.places.get(f.target);
    if (!v || !old) continue;
    const words = old.line.tokens.map((t) => t.text);
    const read = readWords(words, from);
    if (read) done = sayWords(done, sheet, f, writeWords(abs(v), to, withoutNation(words.slice(read.start, read.end + 1)).join(' '))).model;
  }
  return link(done);
}

/** What a set of operations changed, line by line, for the preview. */
export interface Change { where: string | null; before: string | null; after: string | null; tokens: string[] }
/** Cells of one row are read from the side the page starts on. */
export function inOrder(page: Page): (TextElement | CellElement)[] {
  const side = page.direction === 'rtl' ? -1 : 1;
  const list = page.elements.filter(isText);
  const rows = new Map<string, CellElement[]>();
  for (const e of list) if (e.type === 'cell') rows.set(e.rowId, [...(rows.get(e.rowId) ?? []), e]);
  for (const r of rows.values()) r.sort((a, b) => side * (a.box.x - b.box.x));
  return list.map((e) => (e.type === 'cell' ? rows.get(e.rowId)!.shift()! : e));
}
export function changes(before: DocumentModel, after: DocumentModel): Change[] {
  const text = (l: Line): string => l.tokens.map((t) => t.text + (t.spaceAfter ? ' ' : '')).join('').trim();
  const lines = (m: DocumentModel): Map<string, { id: string; text: string; row: string | null; line: Line }> => new Map(m.pages.flatMap((p) => inOrder(p).flatMap((e) => e.body.lines.map((l, i) => [`${e.id}/${i}`, { id: e.id, text: text(l), row: e.type === 'cell' ? e.rowId : null, line: l }] as const))));
  const [old, now] = [lines(before), lines(after)];
  const rows = (m: Map<string, { row: string | null; text: string }>): Map<string, string[]> => { const r = new Map<string, string[]>(); for (const v of m.values()) if (v.row) r.set(v.row, [...(r.get(v.row) ?? []), v.text]); return r; };
  const [oldRows, newRows] = [rows(old), rows(now)];
  const out: Change[] = [];
  const said = new Set<string>();
  const label = (id: string, m: DocumentModel): string | null => {
    const s = new Sheet(m);
    const e = m.pages.flatMap((p) => p.elements).find((x) => x.id === id);
    if (e?.type !== 'cell') return null;
    const t = s.tables.get(e.tableId)!;
    const row = t.rows.find((r) => r.id === e.rowId)!;
    const amountOnly = (c: CellElement): boolean => c.body.lines.every((l) => l.tokens.every((x) => decOf(x.value)));
    if (row.kind !== 'item' || !listsItems(t)) return m.pages.flatMap((p) => p.elements).filter((x): x is CellElement => x.type === 'cell' && x.rowId === e.rowId && x.id !== id && !amountOnly(x)).map((x) => x.body.lines.map(text).join(' ')).join(' ') || null;
    const about = cellAt(m, e.rowId, t.columns.find((c) => c.role === 'line_description')?.id);
    return about && about.id !== id ? about.body.lines.map(text).join(' ') : null;
  };
  const row = (list: string[]): string => list.filter(Boolean).join(' · ');
  for (const v of old.values()) if (v.row && !newRows.has(v.row) && !said.has(v.row)) { said.add(v.row); out.push({ where: null, before: row(oldRows.get(v.row)!), after: null, tokens: [] }); }
  for (const [key, v] of now) {
    const o = old.get(key);
    if (o && o.text !== v.text) out.push({ where: label(v.id, after), before: o.text, after: v.text, tokens: v.line.tokens.filter((t) => o.line.tokens.find((x) => x.id === t.id)?.text !== t.text).map((t) => t.id) });
    else if (v.row && !oldRows.has(v.row) && !said.has(v.row)) {
      said.add(v.row);
      out.push({ where: null, before: null, after: row(newRows.get(v.row)!), tokens: [...now.values()].filter((x) => x.row === v.row).flatMap((x) => x.line.tokens.map((t) => t.id)) });
    }
  }
  return out;
}
