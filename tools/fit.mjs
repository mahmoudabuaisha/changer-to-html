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
        fits[l.id][f] = weights.map((w) => {
          const m = measure(l, f, w);
          if (m.left + m.right <= 0 || m.up + m.down <= 0) return null;
          const sw = l.ink.w / (m.left + m.right); const sh = l.ink.h / (m.up + m.down);
          return { w, m, sw, sh, shape: Math.abs(Math.log(sw / sh)), heavier: Math.log(l.coverage / coverage(l, f, w, m)) };
        }).filter(Boolean);
      }
    }
    // A blurred photo makes every stroke look heavier. It affects small text most. The page shares one such bias, so it is
    // estimated first; judging lines one by one would make some of them bold at random.
    for (const f of families) {
      const pick = (l, page) => { const bias = page * Math.min(1.3, 3.5 / l.ink.h); return fits[l.id][f].map((o) => ({ ...o, cost: o.shape + Math.abs(o.heavier - bias) })).reduce((a, b) => (a && a.cost <= b.cost ? a : b), null); };
      const total = (bias) => lines.reduce((sum, l) => { const b = pick(l, bias); return sum + (b ? Math.min(b.cost, 1) * Math.sqrt(l.text.length) : 1); }, 0) * (1 + 0.25 * Math.abs(bias));
      let bias = 0;
      for (let c = -0.2; c <= 0.8; c += 0.02) if (total(c) < total(bias) - 1e-6) bias = c;
      score[f] = total(bias);
      for (const l of lines) fits[l.id][f] = pick(l, bias);
    }
    const family = families.reduce((a, b) => (score[b] < score[a] ? b : a));
    const px = 100; // measurements are per 100 px of font size
    const res = lines.filter((l) => fits[l.id][family]).map((l) => {
      const b = fits[l.id][family];
      return { l, b, size: (l.ink.w > l.ink.h * 1.6 && b.shape < 0.35 ? b.sw : b.sh) * px }; // a shape this wrong means the text was misread
    });
    // A fold or a stain that runs through a line makes it seem tall. When neither its width nor its size makes sense, the page decides.
    const sizes = res.filter((r) => r.b.shape < 0.2).map((r) => r.size).sort((a, b) => a - b);
    const usual = sizes[sizes.length >> 1];
    if (sizes.length > 5) for (const r of res) if (r.b.shape > 0.3 && (r.size > usual * 1.4 || r.size < usual * 0.6)) {
      const byWidth = r.b.sw * px;
      r.size = byWidth > usual * 0.7 && byWidth < usual * 1.4 ? byWidth : usual;
    }
    // A justified paragraph stretches its spaces, so the width of such a line says nothing about its size.
    // These lines reach both edges together with at least one more line; their size comes from their height and their neighbours.
    const words = (l) => l.text.trim().split(/\s+/).length;
    const long = res.filter((r) => words(r.l) >= 4 && r.l.ink.w > 60);
    const beside = (a, b) => Math.abs(a.l.ink.x - b.l.ink.x) < 0.8 && Math.abs(a.l.ink.x + a.l.ink.w - b.l.ink.x - b.l.ink.w) < 0.8 && Math.abs(a.b.sh / b.b.sh - 1) < 0.2;
    const full = long.filter((a) => long.some((b) => b !== a && beside(a, b)));
    for (const r of full) {
      const mates = res.filter((o) => !full.includes(o) && o.b.w === r.b.w && words(o.l) > 1 && Math.abs(o.b.sh / r.b.sh - 1) < 0.2 && o.size <= r.size * 1.01 && o.size > r.size * 0.7).sort((a, b) => b.l.ink.w - a.l.ink.w);
      const size = mates[0]?.size ?? Math.min(r.size, ...full.filter((o) => o.b.w === r.b.w && beside(o, r)).map((o) => o.size));
      if (size < r.size * 0.998) { r.size = size; r.stretched = true; }
    }
    // Lines that were clearly set at one size share it; the longest line measures it best.
    const bySize = [...res].sort((a, b) => b.l.ink.w - a.l.ink.w);
    const groups = [];
    for (const r of bySize) {
      const g = !r.stretched && groups.find((x) => x.w === r.b.w && Math.abs(x.size / r.size - 1) < (r.l.ink.w > 25 ? 0.012 : 0.06));
      if (g) r.size = g.size; else if (!r.stretched) groups.push({ size: r.size, w: r.b.w });
    }
    const box = document.createElement('div'); document.body.append(box);
    const result = {};
    for (const { l, b, size, stretched } of res) {
      const k = size / px; const m = b.m;
      const spaces = words(l) - 1;
      const spacing = stretched ? (l.ink.w - (m.left + m.right) * k) / spaces : 0;
      const left = l.ink.x + l.ink.w / 2 - ((m.right + (spacing * spaces) / k - m.left) / 2) * k; // origin of the advance box
      const baseline = l.ink.y + l.ink.h / 2 + ((m.up - m.down) / 2) * k;
      box.dir = l.direction;
      box.style.cssText = `position:absolute;left:0;top:0;white-space:pre;line-height:1;font:${b.w} 100px '${family}','Cairo','Amiri';word-spacing:${spacing / k}px`;
      box.innerHTML = l.html;
      const o = box.getBoundingClientRect(); const s = size / 100;
      const tokens = {};
      for (const t of box.querySelectorAll('[data-t]')) { const r = t.getBoundingClientRect(); tokens[t.dataset.t] = [left + (r.left - o.left) * s, r.width * s]; }
      result[l.id] = { weight: b.w, sizeMm: size, baseline, left, width: o.width * s, spacing, tokens, error: b.cost };
    }
    return { family, score, lines: result };
  }, { lines, families: Object.keys(FAMILIES), weights: [...WEIGHTS] });
  process.stdout.write(JSON.stringify(out));
} finally { await browser.close(); }
