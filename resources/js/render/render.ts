/**
 * The only place that turns the document model into HTML. The editor, the PDF export and the
 * self-check all call it, so what is edited is exactly what is exported.
 *
 * Every string from the document is escaped, colours are checked, and fonts come from a fixed list.
 */
import { fontStack } from './fonts.ts';
import type { BoxStyle, CellElement, DocumentModel, Element, ImageElement, Line, Page, ShapeElement, Stroke, TextBody, TextElement, Token } from './types.ts';

export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const n = (v: number): string => String(Math.round(Number(v) * 10000) / 10000);
const color = (c: string | null): string => (c && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c) ? c : 'transparent');
const STROKES = new Set(['solid', 'dashed', 'dotted', 'double']);

export type AssetUrl = (hash: string) => string;

export const PAGE_CSS = `
.pg{position:relative;overflow:hidden;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.pg *{box-sizing:border-box;margin:0;padding:0}
.pg .el{position:absolute}
.pg .ln{position:absolute;top:0;line-height:0;white-space:pre;font-kerning:normal}
.pg .ln i{display:inline-block;width:0}
.pg img{display:block;width:100%;height:100%}
.pg .el>.cr{position:absolute;inset:0;overflow:hidden}
.pg .el>.cr>img{position:absolute;max-width:none}`;

/**
 * Runs whose direction differs from the line are isolated as a whole, so a phone number or an
 * English phrase keeps its order inside Arabic text. Words are never split.
 */
export function tokensHtml(tokens: Token[], direction: string): string {
  let out = '';
  for (let i = 0; i < tokens.length;) {
    const isolate = tokens[i].direction !== direction;
    let j = i;
    let run = '';
    while (j < tokens.length && (tokens[j].direction !== direction) === isolate) {
      const t = tokens[j++];
      const last = isolate && (j === tokens.length || tokens[j].direction === direction);
      run += `<span data-t="${esc(t.id)}"${tokenStyle(t)}>${esc(t.text)}</span>${t.spaceAfter && !last ? ' ' : ''}`;
    }
    out += isolate ? `<bdi dir="${tokens[i].direction === 'rtl' ? 'rtl' : 'ltr'}">${run}</bdi>${tokens[j - 1].spaceAfter ? ' ' : ''}` : run;
    i = j;
  }
  return out;
}

function tokenStyle(t: Token): string {
  const s = t.style;
  if (!s) return '';
  const css = [
    s.color && `color:${color(s.color)}`,
    s.fontWeight && `font-weight:${n(s.fontWeight)}`,
    s.underline && 'text-decoration:underline',
    s.fontFamily && `font-family:${fontStack(s.fontFamily)}`,
  ].filter(Boolean).join(';');
  return css ? ` style="${esc(css)}"` : '';
}

export function lineHtml(line: Line, body: TextBody, padding: [number, number]): string {
  const align = body.align === 'justify' ? 'start' : body.align;
  const { left, right } = body.fit.extendMm;
  return `<div class="ln" style="left:${n(padding[1] - left)}mm;right:${n(padding[0] - right)}mm;text-align:${align}${line.wordSpacingMm ? `;word-spacing:${n(line.wordSpacingMm * body.fit.scale)}mm` : ''}"><i style="height:${n(line.baselineMm)}mm"></i>${tokensHtml(line.tokens, body.direction)}</div>`;
}

export function bodyCss(body: TextBody): string {
  const s = body.style;
  return `font-family:${fontStack(s.fontFamily)};font-size:${n(s.fontSizePt * body.fit.scale)}pt;font-weight:${n(s.fontWeight)};color:${color(s.color)};letter-spacing:${n(s.letterSpacingPt)}pt${s.italic ? ';font-style:italic' : ''}${s.underline ? ';text-decoration:underline' : ''}`;
}

const place = (e: Element): string =>
  `left:${n(e.box.x)}mm;top:${n(e.box.y)}mm;width:${n(e.box.w)}mm;height:${n(e.box.h)}mm${e.rotationDeg ? `;transform:rotate(${n(e.rotationDeg)}deg)` : ''}`;

function textHtml(e: TextElement | CellElement): string {
  const [, right, , left] = e.style.paddingMm;
  return `<div class="el" data-e="${esc(e.id)}" dir="${e.body.direction === 'rtl' ? 'rtl' : 'ltr'}" style="${esc(`${place(e)};${bodyCss(e.body)}`)}">${e.body.lines.map((l) => lineHtml(l, e.body, [right, left])).join('')}</div>`;
}

function rule(x: number, y: number, w: number, h: number, s: Stroke, horizontal: boolean, id = ''): string {
  if (!STROKES.has(s.style)) return '';
  const side = horizontal ? 'top' : 'left';
  return `<div class="el"${id && ` data-e="${esc(id)}"`} style="left:${n(x)}mm;top:${n(y)}mm;width:${n(w)}mm;height:${n(h)}mm;border-${side}:${n(s.widthMm)}mm ${s.style} ${color(s.color)}"></div>`;
}

/** A tick box of a form. Its frame is centred on the inside of the box, as it was measured from its outer edge. */
function tickBox(e: ShapeElement): string {
  const w = Math.max(e.stroke?.widthMm ?? 0.3, 0.1);
  const { w: bw, h: bh } = e.box;
  const at = (x: number, y: number): string => `${n(bw * x)} ${n(bh * y)}`;
  const tick = e.checked ? `<path d="M${at(0.24, 0.52)}L${at(0.43, 0.73)}L${at(0.78, 0.27)}" fill="none" stroke="${color(e.tickColor ?? e.stroke?.color ?? null)}" stroke-width="${n(w * 1.45)}"/>` : '';
  return `<div class="el" data-e="${esc(e.id)}" style="${esc(place(e))}"><svg width="100%" height="100%" viewBox="0 0 ${n(bw)} ${n(bh)}"><rect x="${n(w / 2)}" y="${n(w / 2)}" width="${n(bw - w)}" height="${n(bh - w)}" fill="none" stroke="${color(e.stroke?.color ?? null)}" stroke-width="${n(w)}"/>${tick}</svg></div>`;
}

/** The part of a stored picture that is shown. The crop is in fractions of the whole picture. */
function picture(e: ImageElement, asset: AssetUrl): string {
  const c = e.crop;
  const src = esc(asset(e.asset));
  if (!c) return `<img alt="" src="${src}">`;
  return `<div class="cr"><img alt="" src="${src}" style="left:${n(-c.x / c.w * 100)}%;top:${n(-c.y / c.h * 100)}%;width:${n(100 / c.w)}%;height:${n(100 / c.h)}%"></div>`;
}

/** Borders are centred on the grid lines, so neighbouring cells draw the same stroke in the same place. */
function borders(e: Element, s: BoxStyle): string {
  const { x, y, w, h } = e.box;
  const edge = (k: Stroke | null, horizontal: boolean, at: number): string => {
    if (!k) return '';
    const half = k.widthMm / 2;
    return horizontal ? rule(x - half, at - half, w + k.widthMm, k.widthMm, k, true) : rule(at - half, y - half, k.widthMm, h + k.widthMm, k, false);
  };
  return edge(s.borderTop, true, y) + edge(s.borderBottom, true, y + h) + edge(s.borderLeft, false, x) + edge(s.borderRight, false, x + w);
}

/** @param signed false once the content changed: a signature approves what was signed, so it leaves the page and its place stays empty. */
export function pageHtml(page: Page, asset: AssetUrl, signed = true): string {
  const art = page.background.asset ? `<div class="el" style="inset:0"><img alt="" src="${esc(asset(page.background.asset))}"></div>` : '';
  const shown = page.elements.filter((e) => !e.hidden && (signed || (e.type !== 'signature' && e.type !== 'stamp')));
  const fills: string[] = [];
  const strokes: string[] = [];
  const texts: string[] = [];
  for (const e of [...shown].sort((a, b) => a.z - b.z)) {
    if (e.style.fill) fills.push(`<div class="el"${e.type === 'shape' ? ` data-e="${esc(e.id)}"` : ''} style="${esc(place(e))};background:${color(e.style.fill)};border-radius:${n(e.style.radiusMm)}mm;opacity:${n(e.style.opacity)}"></div>`);
    strokes.push(borders(e, e.style));
    if (e.type === 'line') {
      const [x1, y1] = e.from;
      const [x2, y2] = e.to;
      const horizontal = Math.abs(y1 - y2) <= Math.abs(x1 - x2);
      const half = e.stroke.widthMm / 2;
      strokes.push(horizontal ? rule(Math.min(x1, x2), y1 - half, Math.abs(x2 - x1), e.stroke.widthMm, e.stroke, true, e.id) : rule(x1 - half, Math.min(y1, y2), e.stroke.widthMm, Math.abs(y2 - y1), e.stroke, false, e.id));
    } else if (e.type === 'text' || e.type === 'cell') {
      texts.push(textHtml(e));
    } else if (e.type === 'shape' && e.checked !== undefined) {
      strokes.push(tickBox(e));
    } else if (e.type === 'image' || e.type === 'signature' || e.type === 'stamp' || e.type === 'qr') {
      fills.push(`<div class="el" data-e="${esc(e.id)}" style="${esc(place(e))}">${picture(e, asset)}</div>`);
    }
  }
  return `<section class="pg" data-page="${esc(page.id)}" style="width:${n(page.widthMm)}mm;height:${n(page.heightMm)}mm;background:${color(page.background.color)}">${art}${fills.join('')}${strokes.join('')}${texts.join('')}</section>`;
}

/** A complete file with nothing to load and no scripts. */
export function standaloneHtml(doc: DocumentModel, asset: AssetUrl, fontCss: string): string {
  // Pages may differ in size, so each size gets its own named page.
  const sizes = new Map<string, string>();
  for (const p of doc.pages) sizes.set(`${n(p.widthMm)}mm ${n(p.heightMm)}mm`, [sizes.get(`${n(p.widthMm)}mm ${n(p.heightMm)}mm`), `[data-page="${esc(p.id)}"]`].filter(Boolean).join(','));
  const named = [...sizes].map(([size, pages], i) => `@page s${i}{size:${size};margin:0}${pages}{page:s${i}}`).join('');
  return `<!doctype html><html lang="${doc.language === 'en' ? 'en' : 'ar'}" dir="${doc.direction === 'rtl' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"><title>${esc(doc.title)}</title><style>${fontCss}
${named}html,body{margin:0;padding:0}.pg{break-after:page}.pg:last-child{break-after:auto}${PAGE_CSS}
@media screen{body{background:#dfe3e6;padding:6mm 0}.pg{margin:0 auto 6mm}}</style></head><body>${doc.pages.map((p) => pageHtml(p, asset, !doc.contentChanged)).join('')}</body></html>`;
}
