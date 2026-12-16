// End-to-end test of the draft → capture → edit → recipe path using only the local demo.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { runScenario } from '../lib/capture.mjs';
import { preview } from '../lib/preview.mjs';
import { launchChrome, resolveRecipe } from '../lib/render.mjs';
import { draftReplay, replay } from '../lib/replay.mjs';
import { CAPTURES, readJson, writeJson } from '../lib/util.mjs';

const log = {
  name: 'desktop-test', viewport: { width: 1146, height: 712 }, duration: 5,
  clicks: [{ t: 0.1, x: 2, y: 7 }, { t: 3, x: 955, y: 70 }],
  pointer: [{ t: 0.5, x: 578, y: 356 }],
};
const options = { url: 'demo-app/desktop.html', viewport: '1,31,1144,680', from: 0.4 };

test('replay remaps the chosen client area and refuses unsafe drafts', () => {
  const sc = draftReplay(log, options);
  assert.deepEqual(sc.pointerStart, [577, 325]);
  assert.deepEqual(sc.steps.filter((s) => s.click).map((s) => s.click), [[954, 39]]);
  for (const [k, v] of [['viewport', '1,,1144,680'], ['viewport', '0,0,9999,700'], ['name', '..'],
    ['name', log.name], ['scale', true], ['scale', 0], ['from', 6], ['to', 0]]) {
    assert.throws(() => draftReplay(log, { ...options, [k]: v }), /Invalid/);
  }
  assert.throws(() => draftReplay(log, { ...options, from: 0 }), /outside --viewport/);
  assert.throws(() => draftReplay(log, { ...options, from: 4 }), /No logged clicks/);
});

test('edit a lossless web replay, navigate to the first click and export only overrides', async (t) => {
  fs.mkdirSync(CAPTURES, { recursive: true });
  const dir = fs.mkdtempSync(path.join(CAPTURES, 'test-editor-'));
  const name = path.basename(dir);
  const out = path.join(dir, 'scenario.json');
  const file = path.join(dir, 'recipe.json');
  const remove = (p) => fs.rmSync(p, { recursive: true, force: true, maxRetries: 3 });
  t.after(() => remove(dir));
  writeJson(path.join(dir, 'capture.json'), { ...log, name });
  const result = replay(name, { ...options, out });
  assert.throws(() => replay(name, { ...options, out }), /EEXIST/);
  assert.equal(fs.existsSync(path.join(CAPTURES, result.name)), false);
  t.after(() => remove(path.join(CAPTURES, result.name)));
  const sc = readJson(out);
  sc.block = ['fonts.googleapis.com', 'fonts.gstatic.com'];
  const capture = await runScenario(sc);
  const cap = readJson(path.join(capture.dir, 'capture.json'));
  assert.equal(cap.clicks.length, 1);
  assert.ok(cap.frames.length >= 2 && cap.frames.length < 10);
  const png = fs.readFileSync(path.join(capture.dir, cap.frames.at(-1).file));
  assert.equal(png.toString('ascii', 1, 4), 'PNG');
  assert.equal(png.readUInt32BE(16), 2288);
  const recipe = { name, product: name, capture: result.name, size: '16:9', crop: [130, 0, 980, 600],
    zoom: [{ start: 0.2, end: 0.8, target: 'filter' }], cuts: [{ from: 0, to: cap.duration, speed: 0.8 }] };
  writeJson(file, recipe);
  const server = await preview(file);
  t.after(() => server.close());
  const browser = await launchChrome();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(server.url);
  await page.locator('button[title^="Click 1 "]').click();
  assert.equal(Number(await page.getByLabel('Frame', { exact: true }).inputValue()), Math.ceil(cap.clicks[0].t / 0.8 * 60));
  await page.getByLabel('Camera').selectOption('auto');
  await page.getByText('Edit recipe').click();
  await page.getByText('Edit recipe').click();
  await page.getByLabel('Camera').selectOption('manual');
  await page.getByLabel('Smooth clicks').check();
  await page.getByText('Effects · 0').click();
  await page.getByLabel('Target').selectOption('filter');
  await page.getByText('+ Add').click();
  await page.getByLabel('Effect', { exact: true }).selectOption('text');
  await page.getByText('+ Add').click();
  await page.getByLabel('Caption').fill('Choose a label');
  await page.getByRole('combobox', { name: 'Motion' }).selectOption('pop');
  await page.getByLabel('Effect', { exact: true }).selectOption('outline');
  await page.getByText('Draw on screen').click();
  const image = await page.locator('[data-capture-screen] > img').first().boundingBox();
  const move = (x, y) => page.mouse.move(image.x + x * image.width / 1144, image.y + y * image.height / 680);
  await move(700, 300);
  await page.mouse.down();
  await move(410, 200);
  await page.mouse.up();
  const pending = page.waitForEvent('download');
  await page.getByText('Download JSON').click();
  const saved = readJson(await (await pending).path());
  assert.deepEqual(readJson(file), recipe);
  assert.deepEqual(saved.zoom, recipe.zoom);
  assert.equal(saved.cursorMotion, 'smooth');
  assert.equal(saved.annotations[0].type, 'spotlight');
  assert.equal(saved.annotations[0].target, 'filter');
  assert.equal(saved.annotations[1].motion, 'pop');
  assert.equal(saved.annotations[1].text, 'Choose a label');
  assert.equal(saved.annotations[2].type, 'outline');
  saved.annotations[2].target.forEach((v, i) => assert.ok(Math.abs(v - [410, 200, 290, 100][i]) <= 2));
  assert.ok(!saved.width && !saved.assetBase && !saved.cap);
  assert.equal(resolveRecipe(saved).width, 1920);
  await page.getByText('Reset', { exact: true }).click();
  assert.equal(await page.getByText('Effects · 0').count(), 1);
  assert.deepEqual(errors, []);
});
