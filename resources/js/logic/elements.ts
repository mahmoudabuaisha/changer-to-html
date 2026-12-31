/** Changing whole items: moving, resizing, styling, copying and removing them. Models are replaced, never mutated. */
import type { Box, CellElement, DocumentModel, Element, Page, ShapeElement, TextElement, TextStyle } from '../render/types.ts';
import { added, grown, ids, move } from './rows.ts';

export interface Look { fontFamily?: string; fontSizePt?: number; fontWeight?: number; color?: string; align?: 'start' | 'center' | 'end' }
const SMALLEST = 2;

export const isText = (e: Element): e is TextElement | CellElement => e.type === 'text' || e.type === 'cell';
export const isTick = (e: Element): e is ShapeElement => e.type === 'shape' && e.checked !== undefined;
/** Cells follow their table, so they are not moved on their own. */
export const isFree = (e: Element): boolean => e.type !== 'cell' && !e.locked;

export function find(model: DocumentModel, id: string | null): { page: Page; element: Element } | null {
  for (const page of id ? model.pages : []) {
    const element = page.elements.find((e) => e.id === id);
    if (element) return { page, element };
  }
  return null;
}

function change(model: DocumentModel, id: string, to: (e: Element, page: Page) => Element[]): DocumentModel {
  const at = find(model, id);
  return at ? { ...model, pages: model.pages.map((p) => (p === at.page ? { ...p, elements: p.elements.flatMap((e) => (e === at.element ? to(e, p) : [e])) } : p)) } : model;
}

const clamp = (v: number, low: number, high: number): number => Math.min(Math.max(v, low), Math.max(low, high));

/** Moves an item, keeping it on the page. A table takes its cells along. */
export function moveBy(model: DocumentModel, id: string, dx: number, dy: number): DocumentModel {
  const at = find(model, id);
  if (!at || !isFree(at.element)) return model;
  const { box } = at.element;
  const x = clamp(box.x + dx, 0, at.page.widthMm - box.w) - box.x;
  const y = clamp(box.y + dy, 0, at.page.heightMm - box.h) - box.y;
  if (!x && !y) return model;
  return { ...model, pages: model.pages.map((p) => (p === at.page ? { ...p, elements: p.elements.map((e) => (e === at.element || (e.type === 'cell' && e.tableId === id) ? move(e, y, x) : e)) } : p)) };
}

/** Pictures and marks keep their proportions; text and boxes take the size they are given. */
export function resize(model: DocumentModel, id: string, w: number, h: number): DocumentModel {
  return change(model, id, (e, page) => {
    if (e.type === 'table' || e.type === 'cell' || e.type === 'line' || e.locked) return [e];
    let [nw, nh] = [clamp(w, SMALLEST, page.widthMm - e.box.x), clamp(h, SMALLEST, page.heightMm - e.box.y)];
    if (e.type !== 'text' && !(e.type === 'shape' && e.checked === undefined)) {
      const k = Math.min(nw / e.box.w, nh / e.box.h);
      [nw, nh] = [e.box.w * k, e.box.h * k];
    }
    return [{ ...e, box: { ...e.box, w: nw, h: nh } }];
  });
}

export function restyle(model: DocumentModel, id: string, look: Look): DocumentModel {
  return change(model, id, (e) => {
    if (!isText(e) || e.locked) return [e];
    const { align, ...rest } = look;
    const style: TextStyle = { ...e.body.style, ...rest };
    const k = style.fontSizePt / e.body.style.fontSizePt;
    return [{ ...e, body: { ...e.body, align: align ?? e.body.align, style, lineHeightMm: e.body.lineHeightMm * k } } as Element];
  });
}

export function remove(model: DocumentModel, id: string): DocumentModel {
  const at = find(model, id);
  if (!at || at.element.locked || at.element.type === 'cell') return model;
  const gone = (e: Element): boolean => e.id === id || (e.type === 'cell' && e.tableId === id);
  const tokens = new Set(at.page.elements.filter(gone).flatMap((e) => (isText(e) ? e.body.lines.flatMap((l) => l.tokens.map((t) => t.id)) : [])));
  return {
    ...model, pages: model.pages.map((p) => (p === at.page ? { ...p, elements: p.elements.filter((e) => !gone(e)) } : p)),
    // What was computed from the item goes on without it.
    formulas: model.formulas.filter((f) => !tokens.has(f.target)).map((f) => ({ ...f, inputs: f.inputs.filter((r) => ('token' in r ? !tokens.has(r.token) : r.tableId !== id)) })).filter((f) => f.inputs.length),
  };
}

export function duplicate(model: DocumentModel, id: string): { model: DocumentModel; id: string } | null {
  const at = find(model, id);
  if (!at || at.element.type === 'cell' || at.element.type === 'table') return null;
  const next = ids(model);
  const copy = next('el');
  const out = change(model, id, (e) => {
    const twin = { ...move(e, 4, 4), id: copy, originalBox: null, locked: false };
    // The copy says the same but computes nothing: a second total would answer for the first one.
    return [e, twin.type === 'text' ? { ...twin, body: { ...twin.body, lines: twin.body.lines.map((l) => ({ ...l, tokens: l.tokens.map((t) => ({ ...added(t, next('tk')), role: null })) })) } } : twin];
  });
  return { model: moveBy(out, copy, 0, 0), id: copy };
}

export const lock = (model: DocumentModel, id: string, locked: boolean): DocumentModel => change(model, id, (e) => [{ ...e, locked }]);
export const toggleTick = (model: DocumentModel, id: string): DocumentModel => change(model, id, (e) => [isTick(e) && !e.locked ? { ...e, checked: !e.checked } : e]);

/** The new picture fits inside the place of the old one, whatever its proportions. */
export const replaceImage = (model: DocumentModel, id: string, asset: string, width: number, height: number): DocumentModel => change(model, id, (e) => {
  if (!('asset' in e) || e.locked) return [e];
  const k = Math.min(e.box.w / width, e.box.h / height);
  const [w, h] = [width * k, height * k];
  return [{ ...e, asset, crop: null, box: { x: e.box.x + (e.box.w - w) / 2, y: e.box.y + (e.box.h - h) / 2, w, h } }];
});

/** Shows only a part of a picture. The part stays where it is on the page, at the size it has. `part` is in fractions of the whole picture. */
export const crop = (model: DocumentModel, id: string, part: Box | null): DocumentModel => change(model, id, (e) => {
  if (!('asset' in e) || e.locked) return [e];
  const was = e.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const now = part ?? { x: 0, y: 0, w: 1, h: 1 };
  if (now.w <= 0 || now.h <= 0) return [e];
  const [w, h] = [e.box.w / was.w, e.box.h / was.h];
  const box = { x: e.box.x + (now.x - was.x) * w, y: e.box.y + (now.y - was.y) * h, w: now.w * w, h: now.h * h };
  return [{ ...e, crop: now.w > 0.999 && now.h > 0.999 ? null : now, box }];
});

/** Gives text that does not fit a second line. This is the user's choice, so what is below moves down if it must. */
export function wrap(model: DocumentModel, id: string, lines: number): DocumentModel {
  const at = find(model, id);
  if (!at || !isText(at.element)) return model;
  const e = at.element;
  const body = { ...e.body, fit: { ...e.body.fit, mode: 'wrap' as const, scale: 1, extendMm: { left: 0, right: 0 }, overflow: false } };
  // A cell measured around one short word keeps the room beside it as padding. More lines may use that room.
  const [top, right, bottom, left] = e.style.paddingMm;
  const side = Math.min(left, right);
  const style = e.type === 'cell' && e.body.align !== 'center' ? { ...e.style, paddingMm: [top, side, bottom, side] as typeof e.style.paddingMm } : e.style;
  const next = { ...e, style, body } as TextElement | CellElement;
  const page = { ...at.page, elements: at.page.elements.map((o) => (o === e ? next : o)) };
  const height = (e.body.lines[0]?.baselineMm ?? 0) + (lines - 1) * body.lineHeightMm + body.style.fontSizePt * (25.4 / 72) * 0.4;
  const more = Math.max(0, height - e.box.h);
  return { ...model, pages: model.pages.map((p) => (p === at.page ? grown(page, next, more) : p)) };
}

/** Makes the box of a text wide enough for it, growing away from the side the text starts at. */
export function widen(model: DocumentModel, id: string, width: number): DocumentModel {
  return change(model, id, (e, page) => {
    if (e.type !== 'text' || e.locked) return [e];
    const [, right, , left] = e.style.paddingMm;
    const w = Math.min(page.widthMm, Math.max(e.box.w, width + left + right + 0.2));
    const more = w - e.box.w;
    const { align, direction } = e.body;
    const share = align === 'center' ? 0.5 : (align === 'end') === (direction === 'rtl') ? 0 : 1;
    return [{ ...e, box: { ...e.box, w, x: clamp(e.box.x - more * share, 0, page.widthMm - w) } }];
  });
}

/** Whether the second model says something else than the first: other words, another tick or another picture. Place and looks do not count. */
export function saysOther(before: DocumentModel, after: DocumentModel): boolean {
  const said = (m: DocumentModel): Map<string, string> => new Map(m.pages.flatMap((p) => p.elements.flatMap((e): [string, string][] => (
    isText(e) ? e.body.lines.flatMap((l) => l.tokens.map((t): [string, string] => [t.id, t.text])) : isTick(e) ? [[e.id, String(e.checked)]] : e.type === 'image' ? [[e.id, e.asset + JSON.stringify(e.crop)]] : []))));
  const [a, b] = [said(before), said(after)];
  return a.size !== b.size || [...a].some(([id, text]) => b.get(id) !== text);
}

export const signed = (model: DocumentModel): boolean => model.pages.some((p) => p.elements.some((e) => e.type === 'signature' || e.type === 'stamp'));
export const coded = (model: DocumentModel): boolean => model.pages.some((p) => p.elements.some((e) => e.type === 'qr'));
