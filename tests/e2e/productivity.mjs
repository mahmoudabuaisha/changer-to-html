// Commands, version history and templates, as the user meets them. Usage: node tests/e2e/productivity.mjs [URL] [SCREENSHOT_DIR]
import assert from 'node:assert/strict';
import { launch } from '../../tools/browser.mjs';

const url = process.argv[2] ?? 'http://127.0.0.1:8000';
const shots = process.argv[3];
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: shots ? 2 : 1, locale: 'ar', acceptDownloads: true });
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/409/.test(m.text())) problems.push(m.text()); });
const shot = async (name) => { if (!shots) return; await page.waitForTimeout(500); await page.screenshot({ path: `${shots}/${name}.png` }); };
const step = (s) => console.log('ok', s);
const plain = (s) => s.replace(/[\u200e\u200f\u2066-\u2069]/g, '').replace(/\s+/g, ' ');
const text = async () => plain(await page.locator('section.pg').first().innerText());
const get = (t) => page.locator(`[data-test=${t}]`);
const saved = () => page.locator('[data-test=save-state][data-state=saved]').waitFor();
const command = async (s) => { await get('command').fill(s); await get('command-run').click(); };
const undo = get('undo');
const boxes = () => page.locator('section.pg').first().evaluate((p) => Object.fromEntries([...p.querySelectorAll('[data-e]')].map((e) => [e.dataset.e, [e.style.left, e.style.top].join()])));

await page.goto(url);
await get('file').setInputFiles('samples/images/invoice-ar.png');
await get('doc').filter({ hasText: /invoice-ar(?!-)/ }).first().locator('[data-test=open]').click({ timeout: 90_000 });
await page.locator('.pg').waitFor();
await page.evaluate(() => document.fonts.ready);
const original = await text();
const places = await boxes();

await command('أضف خصم 10%');
await get('preview').waitFor();
assert.equal(await undo.isDisabled(), true);
assert.ok(await get('change').count() >= 3);
await shot('m4-1-discount-preview');
const previewed = await text();
assert.match(previewed, /10%/);
await get('preview-cancel').click();
assert.equal(await text(), original);
step('a command is previewed on the page, and cancelling leaves nothing behind');

await command('أضف خصم 10%');
await get('preview-apply').click();
assert.equal(await text(), previewed);
await undo.click();
assert.equal(await text(), original);
assert.equal(await undo.isDisabled(), true);
assert.deepEqual(await boxes(), places);
step('applying is one undo step');

await command('احذف السطر الثالث');
await shot('m4-2-delete-row');
await get('preview-apply').click();
assert.ok((await text()).length < original.length);
await undo.click();
assert.deepEqual(await boxes(), places);
step('a deleted row comes back in the same place');

await command('غيّر التاريخ إلى اليوم');
assert.equal(await get('option').count(), 2);
await shot('m4-3-which-date');
await get('option').first().click();
await get('preview-cancel').click();
step('an ambiguous command asks');

await command('غيّر العملة إلى دولار');
assert.equal(await page.locator('[data-test=preview]').count(), 0);
await get('convert').check();
assert.equal(await get('currency-go').isDisabled(), true);
await get('rate').fill('3.65');
await shot('m4-4-currency-question');
await get('currency-go').click();
await get('preview').waitFor();
await shot('m4-5-currency-preview');
await get('preview-apply').click();
const dollars = await text();
assert.match(dollars, /دولار/);
assert.doesNotMatch(dollars, /شيكل|شواكل|أغور/);
await saved();
step('currency asks symbol or value, and takes the rate from the user');

await command('اجعل الفاتورة أجمل');
await page.locator('[data-code=needs_key]').waitFor();
assert.equal(await text(), dollars);
step('what is not understood is said, not guessed');

await get('more').click();
await get('menu-versions').click();
await get('version').first().waitFor();
assert.equal(await get('version').last().getAttribute('data-reason'), 'converted');
await shot('m4-6-versions');
await get('version').last().locator('[data-test=version-show]').click();
await get('preview').waitFor();
assert.equal(await text(), original);
await get('version-restore').click();
await page.locator('[data-test=preview]').waitFor({ state: 'detached' });
assert.equal(await text(), original);
await get('more').click();
await get('menu-versions').click();
await page.locator('[data-reason=restore]').first().waitFor();
await page.keyboard.press('Escape');
step('an earlier version can be viewed and restored, and the replaced one is kept');

await get('more').click();
await get('menu-template').click();
const kinds = await get('template-field').evaluateAll((l) => l.map((e) => e.dataset.kind));
for (const k of ['invoice_number', 'issue_date', 'due_date', 'buyer_name', 'discount']) assert.ok(kinds.includes(k), `${k} in ${kinds}`);
await get('template-name').fill('فاتورة شهرية');
await shot('m4-7-save-template');
await get('template-save').click();
const field = (k) => page.locator(`[data-field=${k}]`);
await field('invoice_number').waitFor();
const number = await field('invoice_number').inputValue();
assert.match(number, /\d/);
assert.ok(!original.includes(number));
assert.equal(await get('make').isDisabled(), true);
await field('buyer_name').fill('شركة النور للتجارة');
assert.equal(await field('discount').inputValue(), '47');
await field('discount').fill('');
await field('phone').fill('+970 59-765-4321');
await field('buyer_tax_id').fill('562400001');
await field('due_date').fill('2027-01-29');
const rows = [['تصميم هوية بصرية', '1', '1200'], ['استضافة موقع', '12', '45.5']];
for (const [i, r] of rows.entries()) {
  if (i) await get('item-add').click();
  for (const [j, v] of r.entries()) await get('item').nth(i).locator('input').nth(j).fill(v);
}
const preview = await text();
for (const s of ['شركة النور للتجارة', '29/01/2027', '1,200.00', '546.00', '1,746.00', number]) assert.ok(preview.includes(s), `${s} in ${preview}`);
await shot('m4-8-fill-template');
await get('make').click();
await get('pdf').waitFor();
assert.equal(await text(), preview);
await shot('m4-9-new-document');
step('a template is filled with a live preview and becomes a document');

await page.goto(url);
const next = plain(await get('template').first().innerText());
assert.ok(!next.includes(`${number} `) && /\d/.test(next));
await shot('m4-10-library');
const others = await get('template').count() - 1;
await get('template').filter({ hasText: 'فاتورة شهرية' }).first().locator('[data-test=template-remove]').click();
await get('template-remove-yes').click();
await page.waitForFunction((n) => document.querySelectorAll('[data-test=template]').length === n, others);
step('invoice numbers count on, and a template can be deleted');

assert.deepEqual(problems, []);
await browser.close();
