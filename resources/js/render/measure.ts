import { bodyCss, tokensHtml } from './render.ts';
import type { CellElement, TextBody, TextElement, Token } from './types.ts';

let probe: HTMLDivElement | null = null;

/** Widths of lines of tokens at the original size of the text, in mm, using the same HTML the page uses. */
function widths(of: TextBody, lines: Token[][]): number[] {
  if (!probe) {
    probe = document.createElement('div');
    probe.className = 'pg';
    probe.style.cssText = 'position:absolute;visibility:hidden;left:0;top:0;overflow:visible;contain:layout';
    document.body.append(probe);
  }
  const body = { ...of, fit: { ...of.fit, scale: 1 } };
  const ruler = document.createElement('div');
  ruler.style.cssText = 'position:absolute;width:100mm';
  probe.replaceChildren(ruler);
  const mm = 100 / ruler.getBoundingClientRect().width;
  const out = lines.map((tokens) => {
    const d = document.createElement('div');
    d.dir = body.direction;
    d.style.cssText = `position:absolute;white-space:pre;font-kerning:normal;${bodyCss(body)}`;
    d.innerHTML = tokensHtml(tokens, body.direction);
    probe!.append(d);
    return d.getBoundingClientRect().width * mm;
  });
  probe.replaceChildren(); // nothing on screen may share a token id with the page
  return out;
}

export const naturalWidth = (e: TextElement | CellElement): number => Math.max(0, ...widths(e.body, e.body.lines.map((l) => l.tokens)));

/** A space at the end of a line takes no room. */
export const tokensWidth = (body: TextBody, tokens: Token[]): number => widths(body, [tokens.map((t, i) => (i === tokens.length - 1 ? { ...t, spaceAfter: false } : t))])[0];
