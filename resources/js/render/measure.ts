import { bodyCss, tokensHtml } from './render.ts';
import type { CellElement, TextElement } from './types.ts';

let probe: HTMLDivElement | null = null;

/** Natural width of the widest line at its original size, in mm, using the same HTML the page uses. */
export function naturalWidth(e: TextElement | CellElement): number {
  if (!probe) {
    probe = document.createElement('div');
    probe.className = 'pg';
    probe.style.cssText = 'position:absolute;visibility:hidden;left:0;top:0;overflow:visible;contain:layout';
    document.body.append(probe);
  }
  const body = { ...e.body, fit: { ...e.body.fit, scale: 1 } };
  const ruler = document.createElement('div');
  ruler.style.cssText = 'position:absolute;width:100mm';
  probe.replaceChildren(ruler);
  const mm = 100 / ruler.getBoundingClientRect().width;
  const width = Math.max(0, ...e.body.lines.map((l) => {
    const d = document.createElement('div');
    d.dir = body.direction;
    d.style.cssText = `position:absolute;white-space:pre;font-kerning:normal;${bodyCss(body)}`;
    d.innerHTML = tokensHtml(l.tokens, body.direction);
    probe!.append(d);
    return d.getBoundingClientRect().width * mm;
  }));
  probe.replaceChildren(); // nothing on screen may share a token id with the page
  return width;
}
