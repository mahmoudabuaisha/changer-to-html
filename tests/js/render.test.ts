import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fitText, freeSpace } from '../../resources/js/render/fit.ts';
import { pageHtml, tokensHtml } from '../../resources/js/render/render.ts';
import type { DocumentModel, Page, TextElement, Token } from '../../resources/js/render/types.ts';

const example = JSON.parse(readFileSync('docs/schema/example.json', 'utf8')) as DocumentModel;
const tok = (id: string, text: string, direction: 'rtl' | 'ltr', spaceAfter = true): Token => ({ ...anyToken(), id, text, direction, spaceAfter });
function anyToken(): Token {
  for (const e of example.pages[0].elements) if (e.type === 'text' || e.type === 'cell') return e.body.lines[0].tokens[0];
  throw new Error('example has no text');
}
function text(id: string, x: number, w: number, align: 'start' | 'end' | 'center' = 'start'): TextElement {
  const base = example.pages[0].elements.find((e): e is TextElement => e.type === 'text')!;
  return { ...base, id, box: { x, y: 50, w, h: 6 }, style: { ...base.style, paddingMm: [0, 0, 0, 0] }, body: { ...base.body, direction: 'rtl', align } };
}
const page = (...elements: TextElement[]): Page => ({ ...example.pages[0], widthMm: 210, elements });

describe('rendering', () => {
  it('escapes everything that comes from the document', () => {
    const e = text('el_1', 20, 40);
    e.body = { ...e.body, style: { ...e.body.style, color: 'red;background:url(x)' }, lines: [{ baselineMm: 4, widthMm: 40, tokens: [tok('tk_1', '<img src=x onerror=alert(1)>"\'&', 'ltr')] }] };
    const html = pageHtml(page(e), () => 'x" onerror="y');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('url(x)');
    expect(html).toContain('&#60;img');
  });

  it('keeps a whole English phrase in one isolate inside an Arabic line', () => {
    const html = tokensHtml([tok('tk_1', 'مركز', 'rtl'), tok('tk_2', 'Blue', 'ltr'), tok('tk_3', 'Olive', 'ltr'), tok('tk_4', 'هنا', 'rtl', false)], 'rtl');
    expect(html.match(/<bdi/g)).toHaveLength(1);
    expect(html.replace(/<[^>]+>/g, '')).toBe('مركز Blue Olive هنا');
  });
});

describe('exact-match layout', () => {
  it('keeps text that fits untouched', () => {
    const e = text('el_1', 100, 40);
    expect(fitText(e, page(e), 38)).toMatchObject({ scale: 1, overflow: false, extendMm: { left: 0, right: 0 } });
  });
  it('uses free space first, on the side text grows towards', () => {
    const e = text('el_1', 100, 40);
    expect(fitText(e, page(e), 60)).toMatchObject({ scale: 1, overflow: false, extendMm: { left: 20, right: 0 } });
  });
  it('stops at a neighbour, then shrinks, and never below 75%', () => {
    const e = text('el_1', 100, 40);
    const p = page(e, text('el_2', 60, 35));
    expect(freeSpace(e, p).left).toBeCloseTo(3.8);
    const shrunk = fitText(e, p, 50);
    expect(shrunk.scale).toBeCloseTo((40 + 3.8) / 50, 2);
    expect(shrunk.overflow).toBe(false);
    expect(fitText(e, p, 80)).toMatchObject({ scale: 0.75, overflow: true });
  });
});

it('helpers keep Arabic intact when a letter is split between two chunks of input', async () => {
  const out = join(mkdtempSync(join(tmpdir(), 'chunk-')), 'a.html');
  const word = 'القيمة';
  const doc = structuredClone(example);
  for (const e of doc.pages[0].elements) if (e.type === 'text' || e.type === 'cell') for (const l of e.body.lines) for (const t of l.tokens) t.text = word.repeat(2000);
  // Two different paddings, so whichever byte a chunk ends on, one of them falls inside a letter.
  for (const pad of ['', 'x']) {
    const input = JSON.stringify({ pad, document: doc, assets: Object.fromEntries(doc.pages[0].elements.flatMap((e) => ('asset' in e ? [[e.asset, 'samples/images/invoice-en.png']] : []))), format: 'html', out });
    expect(Buffer.byteLength(input)).toBeGreaterThan(65536);
    const run = spawnSync('node', ['--no-warnings', 'tools/export.mjs'], { input, encoding: 'utf8' });
    expect(run.stderr).toBe('');
    expect(readFileSync(out, 'utf8')).not.toContain('\ufffd');
  }
});
