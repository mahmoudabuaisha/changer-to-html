// Chooses the closest bundled font and the exact size and baseline for each text line, by comparing
// the ink measured in the original with the ink each font would produce.
// stdin: {page, lines:[{id, direction, tokens, ink:{x,y,w,h}, coverage}]}   stdout: {family, lines:{id:{...}}}
import { launch } from './browser.mjs';
import { embeddedFontCss } from './fonts.mjs';
import { FAMILIES, WEIGHTS } from '../resources/js/render/fonts.ts';
import { tokensHtml } from '../resources/js/render/render.ts';

let raw = '';
process.stdin.setEncoding('utf8'); // or a letter split between two chunks is destroyed
for await (const c of process.stdin) raw += c;
const input = JSON.parse(raw);
const lines = input.lines.map((l) => ({ ...l, html: tokensHtml(l.tokens, l.direction) }));
const browser = await launch();
try {
  const page = await browser.newPage();
  await page.setContent(`<style>${embeddedFontCss()}</style><body></body>`);
  const out = await page.evaluate(async ({ lines, families, weights }) => {
    await Promise.all(families.flatMap((f) => weights.flatMap((w) => ['ا', 'A'].map((c) => document.fonts.load(`${w} 40px '${f}'`, c)))));
    const plain = (l) => { const d = document.createElement('div'); d.innerHTML = l.html; d.querySelectorAll('bdi').forEach((b) => { b.replaceWith((b.dir === 'rtl' ? '\u2067' : '\u2066') + b.textContent + '\u2069'); }); return d.textContent; };
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const measure = (l, f, w) => {
      ctx.font = `${w} 100px '${f}','Cairo','Amiri'`; ctx.direction = l.direction; ctx.textAlign = 'left';
      const m = ctx.measureText(l.text);
      return { left: m.actualBoundingBoxLeft, right: m.actualBoundingBoxRight, up: m.actualBoundingBoxAscent, down: m.actualBoundingBoxDescent, advance: m.width };
    };
    const coverage = (l, f, w, m) => {
      const s = Math.min(1, 1500 / (m.left + m.right)); const W = Math.ceil((m.left + m.right) * s); const H = Math.ceil((m.up + m.down) * s);
      ctx.canvas.width = W; ctx.canvas.height = H;
      ctx.font = `${w} ${100 * s}px '${f}','Cairo','Amiri'`; ctx.direction = l.direction; ctx.textAlign = 'left';
      ctx.fillText(l.text, m.left * s, m.up * s);
      const d = ctx.getImageData(0, 0, W, H).data; let sum = 0;
      for (let i = 3; i < d.length; i += 4) sum += d[i];
      return sum / 255 / (W * H);
    };
    for (const l of lines) l.text = plain(l);
    const fits = {};
    const score = Object.fromEntries(families.map((f) => [f, 0]));
    for (const l of lines) {
      fits[l.id] = {};
      for (const f of families) {
        let best = null;
        for (const w of weights) {
          const m = measure(l, f, w);
          if (m.left + m.right <= 0 || m.up + m.down <= 0) continue;
          const sw = l.ink.w / (m.left + m.right); const sh = l.ink.h / (m.up + m.down);
          const shape = Math.abs(Math.log(sw / sh)); const weightError = Math.abs(Math.log(coverage(l, f, w, m) / l.coverage));
          const cost = shape + weightError;
          if (!best || cost < best.cost) best = { w, m, sw, sh, cost };
        }
        fits[l.id][f] = best;
        score[f] += best ? Math.min(best.cost, 1) * Math.sqrt(l.text.length) : 1;
      }
    }
    const family = families.reduce((a, b) => (score[b] < score[a] ? b : a));
    const px = 100; // measurements are per 100 px of font size
    const res = lines.filter((l) => fits[l.id][family]).map((l) => {
      const b = fits[l.id][family];
      return { l, b, size: (l.ink.w > l.ink.h * 1.6 ? b.sw : b.sh) * px };
    });
    // Lines that were clearly set at one size share it; the longest line measures it best.
    const bySize = [...res].sort((a, b) => b.l.ink.w - a.l.ink.w);
    const groups = [];
    for (const r of bySize) {
      const g = groups.find((x) => x.w === r.b.w && Math.abs(x.size / r.size - 1) < (r.l.ink.w > 25 ? 0.012 : 0.06));
      if (g) r.size = g.size; else groups.push({ size: r.size, w: r.b.w });
    }
    const box = document.createElement('div'); document.body.append(box);
    const result = {};
    for (const { l, b, size } of res) {
      const k = size / px; const m = b.m;
      const left = l.ink.x + l.ink.w / 2 - ((m.right - m.left) / 2) * k; // origin of the advance box
      const baseline = l.ink.y + l.ink.h / 2 + ((m.up - m.down) / 2) * k;
      box.dir = l.direction;
      box.style.cssText = `position:absolute;left:0;top:0;white-space:pre;line-height:1;font:${b.w} 100px '${family}','Cairo','Amiri'`;
      box.innerHTML = l.html;
      const o = box.getBoundingClientRect(); const s = size / 100;
      const tokens = {};
      for (const t of box.querySelectorAll('[data-t]')) { const r = t.getBoundingClientRect(); tokens[t.dataset.t] = [left + (r.left - o.left) * s, r.width * s]; }
      result[l.id] = { weight: b.w, sizeMm: size, baseline, left, width: o.width * s, tokens, error: b.cost };
    }
    return { family, score, lines: result };
  }, { lines, families: Object.keys(FAMILIES), weights: [...WEIGHTS] });
  process.stdout.write(JSON.stringify(out));
} finally { await browser.close(); }
