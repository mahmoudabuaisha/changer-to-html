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
    const both = {};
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
      for (const l of lines) { (both[l.id] ??= {})[f] = fits[l.id][f]; fits[l.id][f] = pick(l, bias); }
    }
    // Blur thickens small text a lot and a heading hardly at all. So each line is drawn in both weights, at its own size, under
    // the one blur that explains the whole page best, and takes the weight that looks like the original.
    const weigh = (family) => {
      const PX = 30; // canvas pixels per mm: large, so that how each system smooths its letters does not matter
      const mmSize = (l, o) => (l.ink.w > l.ink.h * 1.6 && o.shape < 0.35 ? o.sw : o.sh) * 100;
      const drawn = (l, o, blur) => {
        const size = mmSize(l, o) * PX;
        const k = Math.min(1, 2400 / (((o.m.left + o.m.right) * size) / 100)); const r = blur * PX * k; const pad = Math.ceil(3 * r) + 2;
        const at = (v) => (v * size * k) / 100;
        const W = Math.ceil(at(o.m.left + o.m.right)) + 2 * pad; const H = Math.ceil(at(o.m.up + o.m.down)) + 2 * pad;
        ctx.canvas.width = W; ctx.canvas.height = H;
        ctx.font = `${o.w} ${size * k}px '${family}','Cairo','Amiri'`; ctx.direction = l.direction; ctx.textAlign = 'left';
        ctx.filter = r > 0.05 ? `blur(${r}px)` : 'none';
        ctx.fillText(l.text, at(o.m.left) + pad, at(o.m.up) + pad);
        const d = ctx.getImageData(0, 0, W, H).data; let top = 0;
        for (let i = 3; i < d.length; i += 4) top = Math.max(top, d[i]);
        let [x0, x1, y0, y1] = [W, 0, H, 0];
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 0.3 * top) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        const count = new Float64Array(256); // measured as the page is: the ink inside its box, against its darkest strokes
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) count[d[(y * W + x) * 4 + 3]]++;
        const all = (x1 - x0 + 1) * (y1 - y0 + 1); let [dark, above] = [255, count[255]];
        while (dark > 1 && above < all * 0.02) above += count[--dark];
        return count.reduce((sum, n, v) => sum + n * Math.min(1, v / dark), 0) / all;
      };
      const seen = lines.filter((l) => both[l.id][family].length > 1).map((l) => ({ l, letters: l.text.length, all: both[l.id][family], thin: Math.min(1.3, 4 / mmSize(l, both[l.id][family][0])) }));
      const views = [0, 0.04, 0.08, 0.12, 0.16, 0.2, 0.25, 0.3].map((blur) => ({ blur, lines: seen.map(({ l, all }) => all.map((o) => Math.log(l.coverage / drawn(l, o, blur)))) }));
      // Above zero: bold explains the ink clearly better. In doubt a line is regular, as most lines are.
      const miss = (off, spread) => off.map((o) => Math.abs(o - spread));
      const SURE = 0.03;
      let best = null;
      for (const v of views) for (let spread = -0.3; spread <= 0.4; spread += 0.02) {
        let [cost, heavy, sum] = [0, 0, 0];
        v.lines.forEach((off, n) => {
          const size = Math.sqrt(seen[n].letters); const [a, b] = miss(off, spread * seen[n].thin);
          const bold = b + SURE < a;
          cost += Math.min(bold ? b + SURE : a, 0.4) * size; sum += size; heavy += bold ? size : 0;
        });
        // A page set mostly in bold is rare. Ink that spread is not.
        cost = cost / sum + 0.05 * Math.abs(spread) + 0.3 * Math.max(0, heavy / sum - 0.35);
        if (!best || cost < best.cost) best = { cost, spread, blur: v.blur, lines: v.lines };
      }
      const sure = seen.map(({ thin }, n) => { const [a, b] = miss(best.lines[n], best.spread * thin); return a - b - SURE; });
      seen.forEach(({ l, all, letters }, n) => {
        // One digit says little about its weight. The cells beside it in the same row say more.
        const row = l.row ? seen.map((s, i) => i).filter((i) => i !== n && seen[i].l.row === l.row) : [];
        const near = row.reduce((a, i) => a + Math.sqrt(seen[i].letters), 0);
        const pull = Math.min(near, 4);
        const bold = near ? (sure[n] * letters + (pull * row.reduce((a, i) => a + sure[i] * Math.sqrt(seen[i].letters), 0)) / near) / (letters + pull) : sure[n];
        fits[l.id][family] = { ...all[bold > 0 ? 1 : 0], cost: fits[l.id][family].cost };
      });
      const total = seen.reduce((a, s) => a + Math.sqrt(s.letters), 0) || 1;
      // A photo can squeeze the whole page one way. The right family is then off by the same amount in every line.
      const skew = seen.map(({ l }) => Math.log(fits[l.id][family].sw / fits[l.id][family].sh));
      const squeeze = skew.length > 5 ? skew.toSorted((a, b) => a - b)[skew.length >> 1] : 0;
      const shape = seen.reduce((a, s, n) => a + Math.min(Math.abs(skew[n] - squeeze), 0.5) * Math.sqrt(s.letters), 0) / total + 0.3 * Math.abs(squeeze);
      return { score: shape + (best?.cost ?? 1), blur: best?.blur, spread: best?.spread };
    };
    const views = Object.fromEntries(families.map((f) => [f, weigh(f)]));
    const family = families.reduce((a, b) => (views[b].score < views[a].score ? b : a));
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
    // The numbers of a table are set in one size. A short one that a fold tilted or a stain touched seems larger or smaller than it is.
    const table = (r) => r.l.row?.split('-')[0];
    const bare = (r) => r.l.text.replace(/[\u2066-\u2069]/g, '').trim();
    for (const t of new Set(res.map(table).filter(Boolean))) {
      const cells = res.filter((r) => table(r) === t && /^[\d٠-٩.,٫٬]+$/u.test(bare(r))); const all = cells.map((r) => r.size).sort((a, b) => a - b); const mid = all[all.length >> 1];
      if (cells.length > 7 && all.filter((v) => Math.abs(v / mid - 1) < 0.12).length > cells.length * 0.6) for (const r of cells) {
        const off = Math.abs(r.size / mid - 1);
        if (bare(r).length <= 4 && off > 0.06 && off < 0.4) r.size = mid;
      }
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
    return { family, ...views[family], lines: result };
  }, { lines, families: Object.keys(FAMILIES), weights: [...WEIGHTS] });
  process.stdout.write(JSON.stringify(out));
} finally { await browser.close(); }
