import { fitText } from './fit.ts';
import { naturalWidth } from './measure.ts';
import type { CellElement, DocumentModel, TextElement } from './types.ts';

/** Fits again only the elements whose text changed or that are new, so nothing else can move. */
export function relayout(before: DocumentModel, after: DocumentModel): DocumentModel {
  const old = new Map(before.pages.flatMap((p) => p.elements.map((e) => [e.id, e])));
  const text = (e: TextElement | CellElement): string => JSON.stringify(e.body.lines.map((l) => l.tokens.map((t) => t.text)));
  return { ...after, pages: after.pages.map((page) => {
    if (page.elements.every((e) => old.get(e.id) === e)) return page;
    return { ...page, elements: page.elements.map((e) => {
      const o = old.get(e.id);
      if ((e.type !== 'text' && e.type !== 'cell') || (o?.type === e.type && text(o) === text(e))) return e;
      const untouched = e.body.lines.every((l) => l.tokens.every((t) => t.text === t.evidence.originalText));
      return { ...e, body: { ...e.body, fit: untouched ? { mode: 'auto' as const, scale: 1, extendMm: { left: 0, right: 0 }, overflow: false } : fitText(e, page, naturalWidth(e)) } };
    }) };
  }) };
}

/** Text is measured in its own font, so the fonts must be there first. */
export async function loadFonts(model: DocumentModel): Promise<void> {
  const families = new Set(model.pages.flatMap((p) => p.elements.flatMap((e) => (e.type === 'text' || e.type === 'cell' ? [e.body.style.fontFamily] : []))));
  await Promise.all([...families].flatMap((f) => [400, 700].map((w) => document.fonts.load(`${w} 16px "${f}"`, 'أب ab 12'))));
}
