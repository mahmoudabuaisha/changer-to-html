import { fitText } from './fit.ts';
import { flow } from './flow.ts';
import { naturalWidth, tokensWidth } from './measure.ts';
import type { CellElement, DocumentModel, TextElement } from './types.ts';

type Text = TextElement | CellElement;
const still = { mode: 'auto' as const, scale: 1, extendMm: { left: 0, right: 0 }, overflow: false };
const words = (e: Text): string => JSON.stringify(e.body.lines.map((l) => l.tokens.map((t) => [t.text, t.style ?? null])));
const setting = (e: Text): string => JSON.stringify([e.box.w, e.box.h, e.style.paddingMm, e.body.fit.mode, { ...e.body.style, color: '' }]);

/** Several lines, or one line the user allowed to wrap. */
export const flows = (e: Text): boolean => e.body.fit.mode === 'wrap' || (e.type === 'text' && e.body.lines.length > 1);

/** How many lines of this text its box has room for. A converted paragraph always holds the lines it was printed with. */
export function capacity(e: Text, before: Text | null): number {
  const first = (before ?? e).body.lines[0]?.baselineMm ?? 0;
  const room = 1 + Math.floor((e.box.h - first - e.body.style.fontSizePt * (25.4 / 72) * 0.2) / e.body.lineHeightMm + 0.05);
  return Math.max(1, room, before && before.box.h === e.box.h ? before.body.lines.length : 1);
}

function refit(e: Text, o: Text | null, page: DocumentModel['pages'][number]): Text {
  if (flows(e)) {
    const [, right, , left] = e.style.paddingMm;
    // After a new size or width the old line breaks mean nothing, so every line is set again.
    const before = o && setting(o) === setting(e) ? o.body.lines : e.body.lines.map((l) => ({ ...l, tokens: [] }));
    return { ...e, body: { ...e.body, ...flow({ ...e.body, fit: { ...e.body.fit, scale: 1 } }, before, e.box.w - left - right, capacity(e, o), (tokens) => tokensWidth(e.body, tokens)) } };
  }
  const untouched = (!o || setting(o) === setting(e)) && e.body.lines.every((l) => l.tokens.every((t) => t.text === t.evidence.originalText && !t.style));
  // A single stretched line gives up its extra spacing before anything else.
  const body = untouched ? e.body : { ...e.body, lines: e.body.lines.map(({ wordSpacingMm: _, ...l }) => l) };
  const plain = { ...e, body } as Text;
  return { ...plain, body: { ...body, fit: untouched ? still : fitText(plain, page, naturalWidth(plain)) } } as Text;
}

/** Fits again only the elements whose text or setting changed or that are new, so nothing else can move. */
export function relayout(before: DocumentModel, after: DocumentModel): DocumentModel {
  const old = new Map(before.pages.flatMap((p) => p.elements.map((e) => [e.id, e])));
  return { ...after, pages: after.pages.map((page) => {
    if (page.elements.every((e) => old.get(e.id) === e)) return page;
    return { ...page, elements: page.elements.map((e) => {
      if (e.type !== 'text' && e.type !== 'cell') return e;
      const o = old.get(e.id);
      const was = o?.type === e.type ? o as Text : null;
      return was && words(was) === words(e) && setting(was) === setting(e) ? e : refit(e, was, page);
    }) };
  }) };
}

/** Text is measured in its own font, so the fonts must be there first. */
export async function loadFonts(model: DocumentModel): Promise<void> {
  const families = new Set(model.pages.flatMap((p) => p.elements.flatMap((e) => (e.type === 'text' || e.type === 'cell' ? [e.body.style.fontFamily] : []))));
  await Promise.all([...families].flatMap((f) => [400, 700].map((w) => document.fonts.load(`${w} 16px "${f}"`, 'أب ab 12'))));
}
