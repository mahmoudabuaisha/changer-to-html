/** Continuing a full page on a new one. Only the user asks for this; nothing moves to another page by itself. */
import type { CellElement, DocumentModel, Element, Page, Ref, TableElement } from '../render/types.ts';
import { added, bands, ids, move, Refusal } from './rows.ts';

/** What starts this close to the bottom edge, with a clear gap above it, is a footer and stays. */
const FOOTER_MM = 30;
const GAP_MM = 8;

/** The table at the end of a table that runs over several pages. New items go there. */
export function tail(model: DocumentModel, tableId: string): string {
  for (let id = tableId; ;) {
    const next = model.pages.flatMap((p) => p.elements).find((e) => e.type === 'table' && e.continues === id);
    if (!next) return id;
    id = next.id;
  }
}

/**
 * The footer, and how far each part of it was pushed down from its place. It is told by where things stood
 * at first: on a full page the text has come down to the footer, and nothing shows a gap any more.
 */
function footer(page: Page): Map<string, number> {
  const parts = page.elements.filter((e) => e.type !== 'cell').map((e) => ({ id: e.id, now: e.box.y, was: e.originalBox ?? e.box })).sort((a, b) => a.was.y - b.was.y);
  let bottom = 0;
  for (const [i, p] of parts.entries()) {
    if (p.was.y >= page.heightMm - FOOTER_MM && p.was.y - bottom >= GAP_MM) return new Map(parts.slice(i).map((x) => [x.id, x.now - x.was.y]));
    bottom = Math.max(bottom, p.was.y + p.was.h);
  }
  return new Map();
}

/**
 * Makes room under an item: what follows it goes to a new page. When only a footer follows, the item is a
 * table that fills the page by itself, and its last row goes, under a copy of the headings.
 */
export function continued(model: DocumentModel, id: string): DocumentModel {
  const page = model.pages.find((p) => p.elements.some((e) => e.id === id));
  const found = page?.elements.find((e) => e.id === id);
  const item = found?.type === 'cell' ? page?.elements.find((e) => e.id === found.tableId) : found;
  if (!page || !item) throw new Refusal('item_missing');
  const all = bands(page, item);
  const stays = footer(page);
  const following = all.map((b) => ({ ...b, ids: b.ids.filter((x) => !stays.has(x)) })).filter((b) => b.ids.length);
  const free = page.elements.filter((e) => e.type !== 'cell');
  const top = Math.min(25, Math.max(10, Math.min(...free.map((e) => e.box.y))));
  if (following.length) {
    const ids = new Set(following.flatMap((b) => b.ids));
    const goes = (e: Element): boolean => ids.has(e.type === 'cell' ? e.tableId : e.id);
    return withPage(model, page, page.elements.filter((e) => !goes(e)).map((e) => move(e, -(stays.get(e.type === 'cell' ? e.tableId : e.id) ?? 0))), page.elements.filter(goes).map((e) => move(e, top - following[0].top)));
  }
  if (item.type !== 'table') throw new Refusal('page_full');
  return split(model, page, item, top);
}

function withPage(model: DocumentModel, page: Page, stay: Element[], go: Element[]): DocumentModel {
  const sheet: Page = { ...page, id: ids(model)('pg'), background: { ...page.background, asset: null }, selfCheck: null, elements: go };
  return { ...model, pages: model.pages.flatMap((p) => (p === page ? [{ ...page, elements: stay }, sheet] : [p])) };
}

function split(model: DocumentModel, page: Page, table: TableElement, top: number): DocumentModel {
  const cells = page.elements.filter((e): e is CellElement => e.type === 'cell' && e.tableId === table.id);
  if (cells.some((c) => c.rowSpan > 1)) throw new Refusal('joined_cells');
  // The last item leaves with the rows under it, so a total is never alone.
  const items = table.rows.findLastIndex((r) => r.kind === 'item');
  const from = items > 0 ? items : table.rows.length - 1;
  const head = table.rows.filter((r, i) => r.kind === 'header' && i < from);
  if (from <= head.length) throw new Refusal('page_full');
  const next = ids(model);
  const own = next('el');
  const height = (rows: TableElement['rows']): number => rows.reduce((a, r) => a + r.heightMm, 0);
  const rows = [...head.map((r) => ({ ...r, id: next('row') })), ...table.rows.slice(from)];
  const tops = (list: TableElement['rows'], y: number): Map<string, number> => new Map(list.map((r) => { const at = y; y += r.heightMm; return [r.id, at]; }));
  const [was, now] = [tops(table.rows, table.box.y), tops(rows, top)];
  const at = (c: CellElement, row: string): CellElement => ({ ...c, tableId: own, rowId: row, box: { ...c.box, y: c.box.y + now.get(row)! - was.get(c.rowId)! } });
  const headings = head.flatMap((r, i) => cells.filter((c) => c.rowId === r.id).map((c): CellElement => {
    const lines = c.body.lines.map((l) => ({ ...l, tokens: l.tokens.map((t) => ({ ...added(t, next('tk')), role: null })) }));
    return { ...at(c, rows[i].id), id: next('el'), originalBox: null, evidence: { ...c.evidence, region: null, originalText: null }, body: { ...c.body, lines } };
  }));
  const going = new Set(table.rows.slice(from).map((r) => r.id));
  const sheet: TableElement = { ...table, id: own, continues: table.id, originalBox: null, rows, repeatHeader: head.length > 0, box: { ...table.box, y: top, h: height(rows) } };
  const stay = page.elements.flatMap((e): Element[] => {
    if (e.id === table.id) return [{ ...table, rows: table.rows.slice(0, from), box: { ...table.box, h: height(table.rows.slice(0, from)) } }];
    return e.type === 'cell' && e.tableId === table.id && going.has(e.rowId) ? [] : [e];
  });
  const out = withPage(model, page, stay, [sheet, ...headings, ...cells.filter((c) => going.has(c.rowId)).map((c) => at(c, c.rowId))]);
  // A total over the column now runs over both parts of it.
  const both = (r: Ref): Ref[] => ('column' in r && r.tableId === table.id ? [r, { ...r, tableId: own }] : [r]);
  return { ...out, formulas: model.formulas.map((f) => ({ ...f, inputs: f.inputs.flatMap(both) })) };
}
