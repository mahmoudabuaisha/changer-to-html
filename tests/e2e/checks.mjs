// The error check and recalculation, as the user meets them. Usage: node tests/e2e/checks.mjs [URL] [SCREENSHOT_DIR]
import assert from 'node:assert/strict';
import { launch } from '../../tools/browser.mjs';

const url = process.argv[2] ?? 'http://127.0.0.1:8000';
const shots = process.argv[3];
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: shots ? 2 : 1, locale: 'ar' });
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const step = (s) => console.log('ok', s);
const open = async (sample) => {
  await page.goto(url);
  await page.locator('[data-test=file]').setInputFiles(`samples/images/${sample}.png`);
  const row = page.locator('[data-test=doc]', { hasText: new RegExp(`${sample}(?!-)`) }).first();
  await row.locator('[data-test=open]').click({ timeout: 90_000 });
  await page.locator('.pg').waitFor();
  await page.evaluate(() => document.fonts.ready);
};
const kinds = () => page.locator('[data-test=finding]').evaluateAll((l) => l.map((e) => e.dataset.kind).sort());
const text = async () => (await page.locator('section.pg').innerText()).replace(/[\u200e\u200f\u2066-\u2069]/g, '').replace(/\s+/g, ' ');
const token = (t) => page.locator('.pg [data-t]', { hasText: new RegExp(`^${t.replace(/[.$]/g, '\\$&')}$`) });
const undo = page.locator('[data-test=undo]');

await open('invoice-ar-errors');
const original = await text();
assert.deepEqual(await kinds(), ['grand_total', 'line_total', 'tax_amount']);
assert.equal(await undo.isDisabled(), true);
assert.match(original, /445\.00.*314\.00.*2,204\.00/);
step('three planted mistakes reported, nothing changed on its own');
await shot('checks-1-findings');

await page.locator('[data-kind=line_total] button').first().click();
assert.equal(await page.locator('.pg .is-selected').innerText(), '445.00');
await page.locator('[data-kind=line_total] [data-test=fix]').click();
await token('435.00').waitFor();
assert.ok(await page.locator('.pg .is-changed').count() >= 5);
await shot('checks-2-fixed');
const fixed = await text();
for (const s of ['1,947.00', '302.40', '2,192.40', 'ألفان ومئة واثنان وتسعون شيكلا وأربعون أغورة']) assert.ok(fixed.includes(s), s);
assert.deepEqual(await kinds(), []);
step('one click fixes the line and updates subtotal, tax, total and words');
await undo.click();
assert.equal(await text(), original);
step('it is a single undo step');

await page.locator('[data-kind=line_total] [data-test=ignore]').click();
assert.deepEqual(await kinds(), ['grand_total', 'tax_amount']);
await page.waitForSelector('[data-test=save-state][data-state=saved]');
await page.reload();
await page.locator('[data-test=finding]').first().waitFor();
assert.deepEqual(await kinds(), ['grand_total', 'tax_amount']);
await page.locator('[data-test=show-ignored]').click();
assert.equal((await kinds()).length, 3);
step('an ignored finding stays ignored after a reload, and can come back');

await page.locator('[data-test=recalculation]').uncheck();
await token('445.00').dblclick();
await page.keyboard.type('435.00');
await page.keyboard.press('Enter');
await token('435.00').waitFor();
assert.ok((await text()).includes('1,957.00'));
assert.ok((await kinds()).includes('subtotal'));
await undo.click();
await page.locator('[data-test=recalculation]').check();
step('with recalculation off the totals stay and the mismatch is reported');

await token('1,957.00').dblclick();
await page.keyboard.type('1,900.00');
await page.keyboard.press('Enter');
await page.locator('.pg .is-overridden', { hasText: '1,900.00' }).waitFor();
await token('1,900.00').click();
await page.locator('[data-test=overridden]').waitFor();
await shot('checks-3-override');
await page.locator('[data-test=use-computed]').click();
await token('1,957.00').waitFor();
assert.equal(await page.locator('.pg .is-overridden').count(), 0);
step('a typed total is marked and can return to the computed value');

const doubts = page.locator('[data-test=next-doubt]');
const count = async () => ((await doubts.count()) ? parseInt(await doubts.innerText(), 10) : 0);
const n = await count();
await doubts.click();
await page.waitForFunction(() => document.activeElement?.id === 'token-text');
await shot('checks-4-review');
for (let i = n; i > 0; i--) {
  const id = await page.locator('.pg .is-selected').getAttribute('data-t');
  await page.keyboard.press('Enter');
  await page.waitForFunction((old) => document.querySelector('.pg .is-selected')?.dataset.t !== old || !document.querySelector('[data-test=next-doubt]'), id);
  assert.equal(await count(), i - 1);
}
assert.equal(await page.locator('[data-test=unsure]').count(), 0);
step(`${n} doubtful items reviewed with Enter only`);

await page.waitForSelector('[data-test=save-state][data-state=saved]', { timeout: 5000 });
const reviewed = await text();
await page.reload();
await page.locator('[data-test=finding]').first().waitFor();
assert.equal(await text(), reviewed);
assert.equal(await count(), 0);
step('all of it is saved');

await page.getByRole('button', { name: 'English' }).click();
await open('checks-en');
assert.deepEqual(await kinds(), ['amount_in_words', 'date_order', 'discount', 'iban', 'number_missing', 'row_repeated']);
await shot('checks-5-english');
await page.locator('[data-kind=discount] [data-test=fix]').click();
await token('-$74.79').waitFor();
assert.ok((await text()).includes('Eight hundred seven US dollars and seventy-three cents only'));
step('other planted mistakes in English');

await page.locator('[data-test=unsure]').waitFor();
await page.locator('[data-test=pdf]').click();
await page.locator('[data-test=export-anyway]').waitFor();
await shot('checks-6-warning');
assert.deepEqual(problems, []);
step('export warns about what is left; no console errors');
await browser.close();
