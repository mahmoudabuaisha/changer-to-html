// Drives the running app like the user does: upload, wait, edit an amount, export.
// Usage: node tests/e2e/invoice.mjs [URL] [SCREENSHOT_DIR]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launch } from '../../tools/browser.mjs';

const url = process.argv[2] ?? 'http://127.0.0.1:8000';
const shots = process.argv[3];
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: shots ? 2 : 1, locale: 'ar' });
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
const outside = [];
page.on('request', (r) => { if (!r.url().startsWith(url) && !/^(data|blob):/.test(r.url())) outside.push(r.url()); });
const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const step = (s) => console.log('ok', s);

await page.goto(url);
assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
await page.locator('[data-test=file]').setInputFiles({
  // Trailing bytes make this a new file, so it is never opened with the edits of an earlier run.
  name: 'amount-edit.png', mimeType: 'image/png', buffer: Buffer.concat([fs.readFileSync('samples/images/invoice-ar-errors.png'), Buffer.from(String(Date.now()))]),
});
const row = page.locator('[data-test=doc]', { hasText: 'amount-edit' }).first();
await row.locator('[data-test=open]').waitFor({ timeout: 60_000 });
await shot('1-library');
await row.locator('[data-test=open]').click();
await page.locator('.pg').waitFor();
await page.evaluate(() => document.fonts.ready);
step('upload and convert');

const at = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.pg [data-t]')].map((e) => { const r = e.getBoundingClientRect(); return [e.dataset.t, [r.x, r.y, r.width, r.height]]; })));
const saved = () => page.waitForSelector('[data-test=save-state][data-state=saved]');
const amount = page.locator('.pg [data-t]', { hasText: /^445\.00$/ });
await amount.hover();
await page.locator('[data-test=region]').waitFor();
step('hover shows the source region');
await shot('2-editor');

const id = await amount.getAttribute('data-t');
const before = await at();
const was = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.pg .el')].flatMap((e) => [...e.querySelectorAll('[data-t]')].map((t) => [t.dataset.t, e.textContent]))));
await amount.dblclick();
await page.keyboard.type('435.00');
await page.keyboard.press('Enter');
await page.locator(`.pg [data-t="${id}"]`, { hasText: '435.00' }).waitFor();
const after = await at();
// The totals follow the edit, so elements whose own text changed are left out here. checks.mjs covers them.
const words = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.pg .el')].flatMap((e) => [...e.querySelectorAll('[data-t]')].map((t) => [t.dataset.t, e.textContent]))));
const now = await words();
const same = Object.keys(before).filter((k) => now[k] === was[k]);
assert.ok(same.length > 75, `${same.length}`);
for (const k of same) assert.deepEqual(after[k], before[k], `${k} moved`);
step(`edit in place, ${same.length} unedited items moved 0 px`);
await saved();
step('autosave');

// A much longer text in a cell: it shrinks or warns, and still nothing else moves.
const word = page.locator('.pg [data-t]', { hasText: /^مكتب$/ });
const wid = await word.getAttribute('data-t');
const b2 = await at();
const siblings = await word.evaluate((e) => [...e.closest('.el').querySelectorAll('[data-t]')].map((x) => x.dataset.t));
await word.click();
await page.locator('#token-text').fill('مكتب دوار بمسند ظهر مرتفع وذراعين قابلتين للتعديل وقاعدة معدنية');
await page.locator('#token-text').press('Enter');
await page.locator('[data-test=overflow]').waitFor();
const a2 = await at();
for (const k of Object.keys(b2)) if (!siblings.includes(k)) assert.deepEqual(a2[k], b2[k], `${k} moved`);
await shot('3-overflow');
await page.locator('[data-test=undo]').click();
await page.locator(`.pg [data-t="${wid}"]`, { hasText: /^مكتب$/ }).waitFor();
assert.deepEqual(await at(), after);
step('overflow is reported, undo restores the exact layout');

await page.locator(`.pg [data-t="${id}"]`).dblclick();
await page.keyboard.type('<img src=x onerror=alert(1)>');
await page.keyboard.press('Enter');
assert.equal(await page.locator('.pg img[src=x]').count(), 0);
await page.locator('[data-test=undo]').click();
step('typed HTML stays text');

const doubts = page.locator('[data-test=next-doubt]');
const count = async () => parseInt(await doubts.innerText(), 10);
const n = await count();
await doubts.click();
await shot('4-doubt');
if (await page.locator('[data-test=accept]').count()) { await page.locator('[data-test=accept]').click(); assert.equal(await count(), n - 1); }
step('doubtful item reviewed');

await page.locator('[data-test=overlay]').click();
await shot('5-overlay');
await page.locator('[data-test=overlay]').click();

await page.locator('[data-test=pdf]').click();
const download = page.waitForEvent('download');
await page.locator('[data-test=export-anyway]').click();
const file = await (await download).path();
assert.equal(fs.readFileSync(file).subarray(0, 5).toString(), '%PDF-');
if (shots) fs.copyFileSync(file, `${shots}/result.pdf`);
step('export warns about doubtful items, then gives a PDF');

await saved();
await page.reload();
await page.locator(`.pg [data-t="${id}"]`, { hasText: '435.00' }).waitFor();
step('the edit survives a reload');

await page.getByRole('button', { name: 'English' }).click();
assert.equal(await page.locator('html').getAttribute('dir'), 'ltr');
await shot('6-english');
assert.deepEqual(problems, []);
assert.deepEqual(outside, []);
step('no console errors, no outside requests');
await browser.close();
