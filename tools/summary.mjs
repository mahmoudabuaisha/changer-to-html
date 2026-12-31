// stdin: {title, locale, fileHash, fromTemplate, created, timeZone, changes, edits, out}. One A4 page with what was changed.
import { launch } from './browser.mjs';
import { embeddedFontCss } from './fonts.mjs';
import { summaryHtml } from '../resources/js/render/summary.ts';
let raw = '';
process.stdin.setEncoding('utf8');
for await (const c of process.stdin) raw += c;
const input = JSON.parse(raw);
const browser = await launch();
try {
  const page = await (await browser.newContext({ offline: true })).newPage();
  await page.emulateMedia({ media: 'print' });
  // As many rows as one page holds; the rest are counted, not hidden.
  let low = 0;
  let high = input.changes.length;
  const show = async (rows) => {
    await page.setContent(summaryHtml(input, rows, embeddedFontCss(['IBM Plex Sans Arabic'])));
    return page.evaluate(async () => { await document.fonts.ready; const s = document.querySelector('main'); return s.scrollHeight <= s.clientHeight; });
  };
  if (!await show(high)) {
    while (low < high - 1) { const mid = (low + high) >> 1; if (await show(mid)) low = mid; else high = mid; }
    await show(low);
  }
  await page.pdf({ path: input.out, preferCSSPageSize: true, printBackground: true, tagged: true });
} finally { await browser.close(); }
