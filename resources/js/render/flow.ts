/**
 * Text that runs over several lines. Editing a word may move words to the next line of the same
 * paragraph; the paragraph itself, and everything around it, stays where it is.
 */
import { MIN_SCALE } from './fit.ts';
import type { Fit, Line, TextBody, Token } from './types.ts';

/** Width in mm of tokens set on one line at the full size of the text, without extra spacing. */
export type Measure = (tokens: Token[]) => number;

const SLACK = 0.02;
const spaces = (tokens: Token[]): number => tokens.slice(0, -1).filter((t) => t.spaceAfter).length;
const same = (a: Line | undefined, b: Line): boolean => a !== undefined && a.tokens.length === b.tokens.length && a.tokens.every((t, i) => t.id === b.tokens[i].id && t.text === b.tokens[i].text);

/** Words that are written together, such as a word and its comma, stay together. */
function pieces(tokens: Token[]): Token[][] {
  const out: Token[][] = [];
  let open = false;
  for (const t of tokens) {
    if (open) out[out.length - 1].push(t); else out.push([t]);
    open = !t.spaceAfter;
  }
  return out;
}

function broken(tokens: Token[], width: number, measure: Measure): Token[][] {
  const lines: Token[][] = [];
  for (const piece of pieces(tokens)) {
    const last = lines.at(-1);
    if (last && measure([...last, ...piece]) <= width + SLACK) last.push(...piece);
    else lines.push([...piece]);
  }
  return lines;
}

/** Stretches a line to the full width the way the original did, but never turns a short line into a row of gaps. */
function set(tokens: Token[], width: number, stretch: boolean, measure: Measure, baselineMm: number): Line {
  const ended = tokens.map((t, i) => (i < tokens.length - 1 || t.spaceAfter === false ? t : { ...t, spaceAfter: false }));
  const natural = measure(ended);
  const gap = stretch && spaces(ended) ? (width - natural) / spaces(ended) : 0;
  const line: Line = { baselineMm, widthMm: Math.max(0.1, gap > 0 && gap < 6 ? width : natural), tokens: ended };
  return gap > 0.001 && gap < 6 ? { ...line, wordSpacingMm: gap } : line;
}

/**
 * @param before the lines as they were; lines above the change keep their words
 * @param width the inner width of the box in mm
 * @param most how many lines the box holds
 */
export function flow(body: TextBody, before: Line[], width: number, most: number, measure: Measure): { lines: Line[]; fit: Fit } {
  const { lines } = body;
  const fit = (scale: number, overflow = false): Fit => ({ mode: body.fit.mode === 'wrap' ? 'wrap' : 'auto', scale, extendMm: { left: 0, right: 0 }, overflow });
  const stretch = [...before, ...lines].some((l) => l.wordSpacingMm !== undefined);
  const pitch = body.lineHeightMm;
  const baseline = (i: number): number => before[i]?.baselineMm ?? (before[0] ?? lines[0]).baselineMm + i * pitch;
  // The words of a line that lost its last word to the next one need their space back.
  const words = (from: number): Token[] => lines.slice(from).flatMap((l, i, all) => (i < all.length - 1 ? l.tokens.map((t, j) => (j === l.tokens.length - 1 ? { ...t, spaceAfter: true } : t)) : l.tokens));

  const first = Math.max(0, lines.findIndex((l, i) => !same(before[i], l)));
  const kept = lines.slice(0, first);
  const fits = lines.every((l, i) => same(before[i], l) || measure(l.tokens) <= width + SLACK);
  if (fits && body.fit.scale === 1 && lines.every((l) => l.tokens.length) && lines.length <= most) {
    return { fit: fit(1), lines: lines.map((l, i) => (same(before[i], l) ? l : set(l.tokens, width, stretch && i < lines.length - 1, measure, baseline(i)))) };
  }
  const place = (rows: Token[][], w: number, offset: number): Line[] => rows.map((r, i) => set(r, w, stretch && i < rows.length - 1, measure, baseline(i + offset)));
  const rest = broken(words(first), width, measure);
  if (body.fit.scale === 1 && first + rest.length <= most && rest.every((r) => measure(r) <= width + SLACK)) return { fit: fit(1), lines: [...kept, ...place(rest, width, first)] };
  for (let scale = 1; scale >= MIN_SCALE - 1e-9; scale = Math.round((scale - 0.01) * 100) / 100) {
    const wide = width / scale;
    const rows = broken(words(0), wide, measure);
    if (rows.length <= most && rows.every((r) => measure(r) <= wide + SLACK)) return { fit: fit(scale), lines: place(rows, wide, 0) };
  }
  return { fit: fit(MIN_SCALE, true), lines: place(broken(words(0), width / MIN_SCALE, measure), width / MIN_SCALE, 0) };
}
