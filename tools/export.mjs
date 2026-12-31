// stdin: {document, assets:{hash:path}, format:'pdf'|'png'|'html', out, dpi?}. png is the first page only, for the self-check.
import fs from 'node:fs';
import { launch } from './browser.mjs';
import { embeddedFontCss } from './fonts.mjs';
import { standaloneHtml } from '../resources/js/render/render.ts';
let raw = '';
process.stdin.setEncoding('utf8'); // or a letter split between two chunks is destroyed
for await (const c of process.stdin) raw += c;
const { document: doc, assets, format, out, dpi = 200 } = JSON.parse(raw);
const html = standaloneHtml(doc, (h) => `data:image/png;base64,${fs.readFileSync(assets[h]).toString('base64')}`, embeddedFontCss());
if (format === 'html') { fs.writeFileSync(out, html); process.exit(0); }
const browser = await launch();
try {
  const ctx = await browser.newContext({ javaScriptEnabled: true, offline: true, deviceScaleFactor: dpi / 96, viewport: { width: 1200, height: 1600 } });
  const page = await ctx.newPage();
  // As on paper: without the grey surround a browser window shows.
  await page.emulateMedia({ media: 'print' });
  await page.setContent(html);
  await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map((i) => i.decode())); });
  if (format === 'pdf') await page.pdf({ path: out, preferCSSPageSize: true, printBackground: true, tagged: true, displayHeaderFooter: false });
  else await page.locator('.pg').first().screenshot({ path: out });
} finally { await browser.close(); }
