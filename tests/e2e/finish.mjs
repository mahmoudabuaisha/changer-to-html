// Exports, tables, pictures, search, the keyboard and settings, as the user meets them. Usage: node tests/e2e/finish.mjs [URL] [SCREENSHOT_DIR]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { launch } from '../../tools/browser.mjs';

const url = process.argv[2] ?? 'http://127.0.0.1:8000';
const shots = process.argv[3];
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: shots ? 2 : 1, locale: 'ar', acceptDownloads: true });
page.setDefaultTimeout(8000);
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
const shot = async (name) => { if (!shots) return; await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/${name}.png` }); };
const step = (s) => console.log('ok', s);
const get = (t) => page.locator(`[data-test=${t}]`);
const saved = () => page.locator('[data-test=save-state][data-state=saved]').waitFor();
const word = (s) => page.locator('section.pg [data-t]', { hasText: s }).first();
const count = (s) => page.locator('section.pg [data-t]', { hasText: s }).count();
const chosen = () => page.locator('#token-text').inputValue();
const undo = () => get('undo').click();
const text = () => page.locator('section.pg').first().innerText();
const download = async (click) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), click()]); return { path: await d.path(), name: d.suggestedFilename() }; };

await page.goto(url);
await get('settings').click();
await get('privacy').waitFor();
assert.match(await get('key').innerText(), /غير موجود/);
await shot('m6-1-settings');
await page.goBack();
step('settings tell what leaves the computer, and whether a key is there');

const stamp = Buffer.from(String(Date.now()));
await get('file').setInputFiles([['invoice', 'invoice-ar-errors'], ['brochure', 'brochure-ar']].map(([name, f]) => ({ name: `finish-${name}.png`, mimeType: 'image/png', buffer: Buffer.concat([fs.readFileSync(`samples/images/${f}.png`), stamp]) })));
for (const f of ['finish-invoice', 'finish-brochure']) await get('doc').filter({ hasText: f }).first().waitFor();
const open = async (name) => {
  await page.goto(url);
  await get('doc').filter({ hasText: name }).first().locator('[data-test=open]').click({ timeout: 60_000 });
  await page.locator('.pg').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
};
await open('finish-invoice');
const start = await text();

// The table.
const box = () => page.locator('section.pg').first().evaluate((p) => Object.fromEntries([...p.querySelectorAll('.el')].filter((e) => !e.closest('[data-e]')?.classList.contains('cell')).map((e) => { const r = e.getBoundingClientRect(); return [e.dataset.e, [r.x, r.y].map(Math.round).join()]; })));
await word('مكتب').click();
await get('row-add').click();
assert.ok(await count('جديد') === 1);
await shot('m6-2-row');
await undo();
await get('row-down').isVisible();
await word('مكتب').click();
await get('column-add').click();
await get('empty-text').waitFor();
await get('empty-text').fill('اللون');
await get('empty-apply').click();
assert.equal(await count('اللون'), 1);
await shot('m6-3-column');
await word('اللون').click();
await get('column-right').click();
await get('column-delete').click();
assert.equal(await count('اللون'), 0);
await undo(); await undo(); await undo(); await undo();
assert.equal(await text(), start);
step('rows and columns are added, written in, moved and removed, and undone');

// Search.
await page.keyboard.press('Escape');
await page.keyboard.press('Control+f');
await get('find').fill('الفاتورة');
assert.match(await get('find-count').innerText(), /^1 \/ [1-9]/);
await get('replace-with').fill('المستند');
await shot('m6-4-find');
await get('replace-one').click();
assert.equal(await count('المستند'), 1);
await undo();
await page.keyboard.press('Control+f');
await get('find').press('Escape');
await get('find-bar').waitFor({ state: 'detached' });
step('find and replace');

// The keyboard alone.
await word(/^18\.50$/).click();
await page.keyboard.press('Tab');
assert.equal(await chosen(), '222.00');
await page.keyboard.press('Shift+Tab');
assert.equal(await chosen(), '18.50');
await page.keyboard.press('Enter');
await page.keyboard.type('19.50');
await page.keyboard.press('Tab');
assert.equal(await chosen(), '234.00', 'the next field, already worked out again');
await undo();
assert.equal(await text(), start);
await page.keyboard.press('Escape');
await page.keyboard.press('?');
await get('shortcuts').waitFor();
await shot('m6-5-shortcuts');
await page.keyboard.press('Escape');
step('fields are filled in with the keyboard alone');

// Taking it away.
await word('445.00').dblclick();
await page.keyboard.type('435.00');
await page.keyboard.press('Enter');
await saved();
await page.keyboard.press('Control+p');
const frame = page.frameLocator('[data-test=export-preview]');
await frame.locator('.pg').first().waitFor();
assert.match(await frame.locator('body').innerText(), /435\.00/);
await page.evaluate(() => { const w = document.querySelector('iframe').contentWindow; w.print = () => { window.printed = true; }; });
await get('print').click();
assert.ok(await page.evaluate(() => window.printed));
await shot('m6-6-export');
const get2 = async (format, more) => {
  if (!await get('export').isVisible()) await get('pdf').click();
  await get(`format-${format}`).check();
  await more?.();
  const d = await download(() => get('export-anyway').click());
  assert.ok(d.name.endsWith(`.${format}`), d.name);
  await get('export').waitFor({ state: 'detached' });
  return d.path;
};
const pdf = await get2('pdf');
const png = await get2('png', () => get('dpi').selectOption('150'));
const html = await get2('html');
assert.equal(execFileSync('file', ['-b', png], { encoding: 'utf8' }).match(/1240 x 175\d/)?.length, 1);
// The three files are one picture: the offline page, the printed page and the image.
const other = await browser.newContext({ offline: true, viewport: { width: 900, height: 1300 } });
const alone = await other.newPage();
fs.copyFileSync(html, `${html}.html`);
await alone.goto(pathToFileURL(`${html}.html`).href);
assert.match(await alone.locator('body').innerText(), /435\.00/);
assert.equal(await alone.locator('script').count(), 0);
if (shots) { await alone.screenshot({ path: `${shots}/m6-html.png` }); fs.copyFileSync(png, `${shots}/m6-image.png`); }
const printed = `${html}.print.pdf`;
await alone.pdf({ path: printed, preferCSSPageSize: true, printBackground: true });
const raster = (f) => execFileSync('pdftoppm', ['-r', '60', '-gray', f], { maxBuffer: 1 << 26 });
const [a, b] = [raster(pdf), raster(printed)];
assert.ok(a.length > 300_000);
assert.equal(a.length, b.length);
let far = 0;
for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 40) far++;
assert.equal(far, 0, 'the file printed from a browser differs from the exported PDF');
await other.close();
step('PDF, image and offline HTML agree, and printing uses the same page');

await get('more').click();
await get('menu-versions').click();
const summary = (await download(() => get('change-summary').click())).path;
const said = execFileSync('pdftotext', ['-layout', summary, '-'], { encoding: 'utf8' });
assert.match(said, /445\.00/); assert.match(said, /435\.00/);
if (shots) execFileSync('pdftoppm', ['-r', '110', '-png', '-singlefile', summary, `${shots}/m6-summary`]);
await page.keyboard.press('Escape');
step('the change summary lists old and new values');

// A full page.
await word('445.00').or(word('435.00')).first().click();
let rows = 0;
while (rows < 40 && !await get('stuck-page').isVisible()) { await get('row-add').click(); rows++; }
assert.ok(rows > 5 && rows < 40, `${rows}`);
assert.equal(await page.locator('section.pg').count(), 1);
await get('stuck-page').click();
await page.locator('section.pg').nth(1).waitFor();
assert.match(await page.locator('section.pg').nth(1).innerText(), /2,192\.40/);
assert.match(await page.locator('section.pg').first().innerText(), /شكر/, 'the footer stays');
assert.equal(await page.locator('[data-test=finding][data-kind=row_repeated]').count(), 0);
await shot('m6-8-new-page');
await saved();
for (let i = 0; i < rows; i++) await undo();
assert.equal(await page.locator('section.pg').count(), 1);
await saved();
step('a full page goes on on a new one, and undo brings it back');

// Pictures.
await open('finish-brochure');
const pic = page.locator('section.pg [data-e]:has(img)').first();
await pic.waitFor();
const was = await pic.boundingBox();
await pic.click();
await get('crop').click();
await get('crop-1').press('Shift+ArrowLeft'); await get('crop-1').press('Shift+ArrowLeft');
await shot('m6-7-crop');
await get('crop-apply').click();
const cut = await pic.boundingBox();
assert.ok(Math.abs(cut.width / was.width - 0.9) < 0.02 && Math.abs(cut.height - was.height) < 1, JSON.stringify([was, cut]));
await undo();
await saved();
step('a picture is cropped and comes back');

assert.deepEqual(problems, []);
await browser.close();
