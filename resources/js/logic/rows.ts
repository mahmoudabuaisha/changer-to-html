/**
 * Adding and removing table rows. This is the only thing that may move other elements: what follows
 * the table closely moves with it, and wider gaps below take up the difference so a footer stays put.
 */
import type { CellElement, DocumentModel, Element, Page, TableElement, Token } from '../render/types.ts';

/** Why an operation could not be done. The code is translated in the UI. */
export class Refusal extends Error {
  /** For a full page: the item that needs room under it. */
  readonly under: string | null;
  constructor(code: string, under: string | null = null) { super(code); this.under = under; }
}

const KEEP_MM = [8, 4, 2];
/** When rows go, what stood this close below follows them up. */
const FOLLOW_MM = 20;
const EDGE_MM = 4;
type Row = TableElement['rows'][number];

/** Ids that are not used anywhere in the model. */
export function ids(model: DocumentModel): (prefix: string) => string {
  let top = 0;
  const see = (id: string): void => { top = Math.max(top, Number(/_n(\d+)$/.exec(id)?.[1] ?? 0)); };
  model.pages.forEach((p) => see(p.id));
  for (const p of model.pages) for (const e of p.elements) {
    see(e.id);
    if (e.type === 'table') { e.rows.forEach((r) => see(r.id)); e.columns.forEach((c) => see(c.id)); }
    if (e.type === 'text' || e.type === 'cell') for (const l of e.body.lines) l.tokens.forEach((t) => see(t.id));
  }
  return (prefix) => `${prefix}_n${++top}`;
}

export function tableAt(model: DocumentModel, rowId: string): { page: Page; table: TableElement; row: Row } | null {
  for (const page of model.pages) for (const e of page.elements) {
    if (e.type !== 'table') continue;
    const row = e.rows.find((r) => r.id === rowId);
    if (row) return { page, table: e, row };
  }
  return null;
}

export const move = <T extends Element>(e: T, dy: number, dx = 0): T => {
  if (!dy && !dx) return e;
  const box = { ...e.box, x: e.box.x + dx, y: e.box.y + dy };
  return e.type === 'line' ? { ...e, box, from: [e.from[0] + dx, e.from[1] + dy], to: [e.to[0] + dx, e.to[1] + dy] } : { ...e, box };
};

/** What stands below an item, from the top down. Things on one line are one band. */
export function bands(page: Page, item: Pick<Element, 'id' | 'box'>): { top: number; bottom: number; ids: string[] }[] {
  const end = item.box.y + item.box.h;
  const out: { top: number; bottom: number; ids: string[] }[] = [];
  for (const e of page.elements.filter((x) => x.type !== 'cell' && x.id !== item.id && x.box.y >= end - 0.5).sort((a, b) => a.box.y - b.box.y)) {
    const last = out.at(-1);
    if (last && e.box.y < last.bottom - 0.2) { last.bottom = Math.max(last.bottom, e.box.y + e.box.h); last.ids.push(e.id); } else out.push({ top: e.box.y, bottom: e.box.y + e.box.h, ids: [e.id] });
  }
  return out;
}

/** How far each element below an item moves. */
function below(page: Page, table: Pick<Element, 'id' | 'box'>, dy: number): Map<string, number> {
  const end = table.box.y + table.box.h;
  const list = bands(page, table);
  for (const keep of KEEP_MM) {
    const out = new Map<string, number>();
    let edge = end;
    let shift = dy;
    let bottom = end + dy;
    for (const b of list) {
      const spare = Math.max(0, b.top - edge - keep);
      shift = dy > 0 ? Math.max(0, shift - spare) : b.top - edge > FOLLOW_MM ? 0 : shift;
      if (!shift) break;
      b.ids.forEach((id) => out.set(id, shift));
      edge = b.bottom;
      bottom = b.bottom + shift;
    }
    if (dy < 0 || bottom <= page.heightMm - EDGE_MM) return out;
  }
  throw new Refusal('page_full', table.id);
}

function resize(page: Page, table: TableElement, at: number, dy: number, rows: Row[], cells: { gone?: string; added?: CellElement[]; after?: string | null }): Page {
  const shifts = below(page, table, dy);
  const end = table.box.y + table.box.h;
  const elements = page.elements.flatMap((e): Element[] => {
    if (e.id === table.id) return [{ ...table, rows, box: { ...table.box, h: table.box.h + dy } }];
    if (e.type === 'cell') {
      if (e.tableId === table.id) return e.rowId === cells.gone ? [] : [e.box.y >= at - 0.05 ? move(e, dy) : e];
      return [move(e, shifts.get(e.tableId) ?? 0)];
    }
    // A picture or rule drawn inside the table belongs to its row.
    const inside = e.box.y >= at - 0.05 && e.box.y < end - 0.5 && e.box.x >= table.box.x - 1 && e.box.x + e.box.w <= table.box.x + table.box.w + 1;
    return [move(e, inside ? dy : shifts.get(e.id) ?? 0)];
  });
  if (cells.added) {
    // Copied text and screen readers follow the order of the elements, so the row is listed where it stands.
    const last = elements.findLastIndex((e) => (cells.after ? e.type === 'cell' && e.rowId === cells.after : e.id === table.id));
    elements.splice(last + 1, 0, ...cells.added);
  }
  return { ...page, elements };
}

/** Makes one text element, or the row of one cell, taller. What follows closely moves down. */
export function grown(page: Page, e: Element, dy: number): Page {
  if (dy <= 0) return page;
  if (e.type === 'cell') {
    const table = page.elements.find((t): t is TableElement => t.id === e.tableId && t.type === 'table');
    if (!table) return page;
    if (joined(page, table)) throw new Refusal('joined_cells');
    const at = table.rows.findIndex((r) => r.id === e.rowId);
    const bottom = table.box.y + table.rows.slice(0, at + 1).reduce((a, r) => a + r.heightMm, 0);
    const next = resize(page, table, bottom, dy, table.rows.map((r, i) => (i === at ? { ...r, heightMm: r.heightMm + dy } : r)), {});
    return { ...next, elements: next.elements.map((c) => (c.type === 'cell' && c.tableId === table.id && c.rowId === e.rowId ? { ...c, box: { ...c.box, h: c.box.h + dy } } : c)) };
  }
  const shifts = below(page, e, dy);
  return { ...page, elements: page.elements.map((o) => (o.id === e.id ? { ...o, box: { ...o.box, h: o.box.h + dy } } : move(o, shifts.get(o.type === 'cell' ? o.tableId : o.id) ?? 0))) };
}

const cellsOf = (page: Page, table: TableElement, row: string): CellElement[] => page.elements.filter((e): e is CellElement => e.type === 'cell' && e.tableId === table.id && e.rowId === row);
const joined = (page: Page, table: TableElement): boolean => page.elements.some((e) => e.type === 'cell' && e.tableId === table.id && e.rowSpan > 1);

/** A copy of the row `like`, placed after the row `after`, or first when that is null. The copy's text is replaced by the caller. */
export function insertRow(model: DocumentModel, after: string | null, like: string): { model: DocumentModel; row: string; cells: CellElement[] } {
  const found = tableAt(model, like);
  if (!found) throw new Refusal('row_missing');
  const { page, table, row: pattern } = found;
  if (joined(page, table)) throw new Refusal('joined_cells');
  const next = ids(model);
  const id = next('row');
  const index = after === null ? 0 : table.rows.findIndex((r) => r.id === after) + 1;
  const y = table.box.y + table.rows.slice(0, index).reduce((a, r) => a + r.heightMm, 0);
  const cells = cellsOf(page, table, like).map((c): CellElement => ({
    ...c, id: next('el'), rowId: id, box: { ...c.box, y }, originalBox: null, evidence: { ...c.evidence, region: null, originalText: null },
    body: { ...c.body, lines: c.body.lines.slice(0, 1).map((l) => ({ ...l, tokens: l.tokens.map((t) => added(t, next('tk'))) })) },
  }));
  const rows = [...table.rows.slice(0, index), { ...pattern, id }, ...table.rows.slice(index)];
  const changed = resize(page, table, y, pattern.heightMm, rows, { added: cells, after });
  return { model: { ...model, pages: model.pages.map((p) => (p === page ? changed : p)) }, row: id, cells };
}

export function removeRow(model: DocumentModel, rowId: string): DocumentModel {
  const found = tableAt(model, rowId);
  if (!found) throw new Refusal('row_missing');
  const { page, table, row } = found;
  if (joined(page, table)) throw new Refusal('joined_cells');
  const y = table.box.y + table.rows.slice(0, table.rows.indexOf(row)).reduce((a, r) => a + r.heightMm, 0);
  const gone = new Set(cellsOf(page, table, rowId).flatMap((c) => c.body.lines.flatMap((l) => l.tokens.map((t) => t.id))));
  const changed = resize(page, table, y + row.heightMm, -row.heightMm, table.rows.filter((r) => r !== row), { gone: rowId });
  // What was computed from the row goes on without it.
  const formulas = model.formulas.filter((f) => !gone.has(f.target)).map((f) => ({ ...f, inputs: f.inputs.filter((r) => !('token' in r) || !gone.has(r.token)) })).filter((f) => f.inputs.length);
  return { ...model, formulas, pages: model.pages.map((p) => (p === page ? changed : p)) };
}

/** A word the user added: it has no place in the original. */
export const added = (like: Token, id: string): Token => ({ ...like, id, templateField: null, evidence: { ...like.evidence, region: null, originalText: null, confidence: 1, readings: [], alternatives: [], disagreement: false, review: 'corrected' } });
