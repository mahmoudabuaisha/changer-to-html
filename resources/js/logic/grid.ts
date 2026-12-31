/**
 * Changing the shape of a table: its columns, and the order of its rows. The table keeps its place
 * and its width, so nothing outside it moves.
 */
import type { CellElement, DocumentModel, Element, Formula, Page, TableElement } from '../render/types.ts';
import { ids, insertRow, Refusal, tableAt } from './rows.ts';

type Column = TableElement['columns'][number];
const NARROWEST_MM = 6;

export function tableOf(model: DocumentModel, id: string): { page: Page; table: TableElement } {
  for (const page of model.pages) for (const e of page.elements) if (e.type === 'table' && e.id === id) return { page, table: e };
  throw new Refusal('item_missing');
}
const inTable = (table: TableElement) => (e: Element): e is CellElement => e.type === 'cell' && e.tableId === table.id;

/** Merged cells stand in several rows or columns at once, so their table keeps its shape. */
function plain(page: Page, table: TableElement): CellElement[] {
  const cells = page.elements.filter(inTable(table));
  if (table.locked) throw new Refusal('item_locked');
  if (cells.some((c) => c.rowSpan > 1 || c.columnSpan > 1)) throw new Refusal('joined_cells');
  return cells;
}

/** Copied text and screen readers follow the order of the elements, so cells are listed as they are read. */
function put(model: DocumentModel, page: Page, table: TableElement, cells: CellElement[]): DocumentModel {
  const [rows, columns] = [table.rows, table.columns].map((l) => new Map(l.map((x, i) => [x.id, i])));
  const sorted = [...cells].sort((a, b) => rows.get(a.rowId)! - rows.get(b.rowId)! || columns.get(a.columnId)! - columns.get(b.columnId)!);
  const mine = inTable(table);
  const at = page.elements.findIndex(mine);
  const elements = page.elements.flatMap((e, i): Element[] => [...(i === at ? sorted : []), ...(mine(e) ? [] : [e.id === table.id ? table : e])]);
  return { ...model, pages: model.pages.map((p) => (p === page ? { ...p, elements } : p)) };
}

/** The left edge of each column. The first column is on the side the table is read from. */
function edges(table: TableElement, columns: Column[]): Map<string, number> {
  const out = new Map<string, number>();
  let x = table.box.x;
  for (const c of table.direction === 'rtl' ? [...columns].reverse() : columns) { out.set(c.id, x); x += c.widthMm; }
  return out;
}

/** Puts cells into columns that moved or changed width. The room beside the text changes in the same proportion. */
function fitted(table: TableElement, columns: Column[], cells: CellElement[]): CellElement[] {
  const [was, now] = [edges(table, table.columns), edges(table, columns)];
  const width = (list: Column[], id: string): number => list.find((c) => c.id === id)!.widthMm;
  return cells.map((c) => {
    const k = width(columns, c.columnId) / width(table.columns, c.columnId);
    const [top, right, bottom, left] = c.style.paddingMm;
    const box = { ...c.box, x: now.get(c.columnId)! + (c.box.x - was.get(c.columnId)!) * k, w: c.box.w * k };
    return { ...c, box, style: k === 1 ? c.style : { ...c.style, paddingMm: [top, right * k, bottom, left * k] } };
  });
}
const total = (list: Column[]): number => list.reduce((a, c) => a + c.widthMm, 0);

/** What is left of the formulas after some words, and perhaps a whole column of amounts, went away. */
function without(formulas: Formula[], gone: Set<string>, table: string, role: string | null): Formula[] {
  return formulas.flatMap((f) => {
    if (gone.has(f.target)) return [];
    const inputs = f.inputs.filter((r) => ('token' in r ? !gone.has(r.token) : r.tableId !== table || r.column !== role));
    if (inputs.length === f.inputs.length) return [f];
    // A sum goes on with what is left. A price without its quantity gives no total.
    const factor = f.inputs.some((r) => !inputs.includes(r) && r.sign === undefined);
    return inputs.length === 0 || (f.op !== 'sum' && factor) ? [] : [{ ...f, inputs }];
  });
}

/** Adds an empty column after this one. The others give up a little width each. */
export function insertColumn(model: DocumentModel, tableId: string, after: string): { model: DocumentModel; cell: string } {
  const { page, table } = tableOf(model, tableId);
  const cells = plain(page, table);
  const like = table.columns.findIndex((c) => c.id === after);
  if (like < 0) throw new Refusal('item_missing');
  const whole = total(table.columns);
  const k = table.columns.length / (table.columns.length + 1);
  if (Math.min(...table.columns.map((c) => c.widthMm)) * k < NARROWEST_MM) throw new Refusal('table_narrow');
  const next = ids(model);
  const column: Column = { id: next('col'), widthMm: whole / (table.columns.length + 1), role: null };
  const columns = table.columns.map((c) => ({ ...c, widthMm: c.widthMm * k }));
  columns.splice(like + 1, 0, column);
  const x = edges(table, columns).get(column.id)!;
  const fresh = cells.filter((c) => c.columnId === after).map((c): CellElement => ({
    ...c, id: next('el'), columnId: column.id, originalBox: null, role: null, box: { ...c.box, x, w: column.widthMm },
    style: { ...c.style, paddingMm: [c.style.paddingMm[0], 2, c.style.paddingMm[2], 2] },
    evidence: { ...c.evidence, region: null, originalText: null }, body: { ...c.body, lines: [], fit: { ...c.body.fit, scale: 1, overflow: false } },
  }));
  if (!fresh.length) throw new Refusal('joined_cells');
  return { model: put(model, page, { ...table, columns }, [...fitted(table, columns, cells), ...fresh]), cell: fresh[0].id };
}

export function removeColumn(model: DocumentModel, tableId: string, columnId: string): DocumentModel {
  const { page, table } = tableOf(model, tableId);
  const cells = plain(page, table);
  const column = table.columns.find((c) => c.id === columnId);
  if (!column) throw new Refusal('item_missing');
  if (table.columns.length === 1) throw new Refusal('last_column');
  const kept = table.columns.filter((c) => c !== column);
  const k = total(table.columns) / total(kept);
  const columns = kept.map((c) => ({ ...c, widthMm: c.widthMm * k }));
  const gone = new Set(cells.filter((c) => c.columnId === columnId).flatMap((c) => c.body.lines.flatMap((l) => l.tokens.map((t) => t.id))));
  const out = put(model, page, { ...table, columns }, fitted(table, columns, cells.filter((c) => c.columnId !== columnId)));
  return { ...out, formulas: without(model.formulas, gone, tableId, column.role) };
}

const swapped = <T>(list: T[], a: number, b: number): T[] => list.map((x, i) => (i === a ? list[b] : i === b ? list[a] : x));

/** @param by 1 moves the column one place further in reading direction, -1 one place back */
export function moveColumn(model: DocumentModel, tableId: string, columnId: string, by: 1 | -1): DocumentModel {
  const { page, table } = tableOf(model, tableId);
  const cells = plain(page, table);
  const at = table.columns.findIndex((c) => c.id === columnId);
  if (!table.columns[at] || !table.columns[at + by]) return model;
  const columns = swapped(table.columns, at, at + by);
  return put(model, page, { ...table, columns }, fitted(table, columns, cells));
}

/** Rows change places only with rows of their own kind: an item never goes above the headings or below a total. */
export function canMoveRow(table: TableElement, rowId: string, by: 1 | -1): boolean {
  const at = table.rows.findIndex((r) => r.id === rowId);
  const [row, other] = [table.rows[at], table.rows[at + by]];
  return row !== undefined && other !== undefined && row.kind !== 'header' && row.kind === other.kind;
}
export function moveRow(model: DocumentModel, rowId: string, by: 1 | -1): DocumentModel {
  const found = tableAt(model, rowId);
  if (!found) throw new Refusal('row_missing');
  const { page, table } = found;
  const cells = plain(page, table);
  if (!canMoveRow(table, rowId, by)) return model;
  const at = table.rows.findIndex((r) => r.id === rowId);
  const rows = swapped(table.rows, at, at + by);
  const tops = (list: TableElement['rows']): Map<string, number> => { let y = table.box.y; return new Map(list.map((r) => { const top = y; y += r.heightMm; return [r.id, top]; })); };
  const [was, now] = [tops(table.rows), tops(rows)];
  return put(model, page, { ...table, rows }, cells.map((c) => (was.get(c.rowId) === now.get(c.rowId) ? c : { ...c, box: { ...c.box, y: c.box.y + now.get(c.rowId)! - was.get(c.rowId)! } })));
}

/** An empty row after this one, for tables whose columns are not known. */
export function insertBlankRow(model: DocumentModel, rowId: string): { model: DocumentModel; cell: string } {
  const found = tableAt(model, rowId);
  if (!found) throw new Refusal('row_missing');
  plain(found.page, found.table);
  const copy = insertRow(model, rowId, rowId);
  const mine = new Set(copy.cells.map((c) => c.id));
  const kind = found.row.kind === 'header' ? 'other' as const : found.row.kind;
  const pages = copy.model.pages.map((p) => (p.id !== found.page.id ? p : { ...p, elements: p.elements.map((e): Element => {
    if (e.type === 'cell' && mine.has(e.id)) return { ...e, body: { ...e.body, lines: [], fit: { ...e.body.fit, scale: 1, overflow: false } } };
    return e.id === found.table.id && e.type === 'table' ? { ...e, rows: e.rows.map((r) => (r.id === copy.row ? { ...r, kind } : r)) } : e;
  }) }));
  return { model: { ...copy.model, pages }, cell: copy.cells[0].id };
}
