/**
 * The exact-match layout rule. The box, the baseline and every other element stay where they are:
 * use free space first, then shrink down to 75%, then report an overflow and let the user choose.
 */
import type { Element, Fit, Page, TextElement, CellElement } from './types.ts';

export const MIN_SCALE = 0.75;
const GAP_MM = 1.2;

export interface Room { left: number; right: number }

/** Empty millimetres beside the text, on the same rows, up to the next element or the cell border. */
export function freeSpace(e: TextElement | CellElement, page: Page): Room {
  const [, padRight, , padLeft] = e.style.paddingMm;
  if (e.type === 'cell') return { left: Math.max(0, padLeft - GAP_MM), right: Math.max(0, padRight - GAP_MM) };
  const { x, y, w, h } = e.box;
  let left = x - 5;
  let right = page.widthMm - 5 - (x + w);
  for (const o of page.elements as Element[]) {
    if (o.id === e.id || o.hidden || o.type === 'cell') continue;
    if (o.box.y >= y + h || o.box.y + o.box.h <= y) continue;
    if (o.box.x + o.box.w <= x + 0.01) left = Math.min(left, x - (o.box.x + o.box.w) - GAP_MM);
    else if (o.box.x >= x + w - 0.01) right = Math.min(right, o.box.x - (x + w) - GAP_MM);
  }
  return { left: Math.max(0, left), right: Math.max(0, right) };
}

/** @param natural width of the text at its original size, in mm. */
export function fitText(e: TextElement | CellElement, page: Page, natural: number): Fit {
  const [, padRight, , padLeft] = e.style.paddingMm;
  const inner = e.box.w - padLeft - padRight;
  const fit: Fit = { mode: 'auto', scale: 1, extendMm: { left: 0, right: 0 }, overflow: false };
  const need = natural - inner;
  if (need <= 0.02) return fit;

  const room = freeSpace(e, page);
  const { align, direction } = e.body;
  const side = align === 'center' ? 'both' : (align === 'end') === (direction === 'rtl') ? 'right' : 'left';
  let gained: number;
  if (side === 'both') {
    const each = Math.min(need / 2, room.left, room.right);
    fit.extendMm = { left: each, right: each };
    gained = each * 2;
  } else {
    gained = Math.min(need, room[side]);
    fit.extendMm[side] = gained;
  }
  if (gained >= need - 0.02) return fit;
  const scale = (inner + gained) / natural;
  fit.scale = Math.max(MIN_SCALE, Math.floor(scale * 1000) / 1000);
  fit.overflow = scale < MIN_SCALE;
  return fit;
}
