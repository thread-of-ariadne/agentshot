// Editor workflow on a small demo recording. Uses a synthetic mark and no real desktop input.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { audioPlan, mixAudio } from '../lib/audio.mjs';
import { runScenario } from '../lib/capture.mjs';
import { preview } from '../lib/preview.mjs';
import { launchChrome } from '../lib/render.mjs';
import { soundCommand } from '../lib/soundbank.mjs';
import { CAPTURES, ROOT, ffmpeg, readJson, writeJson } from '../lib/util.mjs';

test('seeded WAV exports are repeatable and never replace an existing file', (t) => {
  const work = path.join(ROOT, 'work');
  fs.mkdirSync(work, { recursive: true });
  const dir = fs.mkdtempSync(path.join(work, 'studio-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sound = (name, seed) => soundCommand(['mouse'], { seed, out: path.join(dir, name + '.wav') }).output;
  const first = fs.readFileSync(sound('take', '4'));
  assert.ok(first.equals(fs.readFileSync(sound('copy', '4'))));
  assert.ok(!first.equals(fs.readFileSync(sound('variant', '5'))));
  assert.throws(() => sound('take', '6'), /already exists/);
  assert.throws(() => soundCommand([], { out: dir }), /already exists/);
  assert.throws(() => sound('bad', '1.2'), /integer/);
  assert.throws(() => soundCommand(['pop'], { out: path.join(dir, 'bad.wav'), bpm: '120' }), /bpm/);
});

test('each click retains its variation after a cut and the same cue in a replay', () => {
  const cap = { duration: 3, clicks: [{ t: 0.1 }, { t: 1.1 }, { t: 2.1 }] };
  const audio = { effects: [{ src: 'synth:switch', vary: true, seed: 9, at: 'clicks' }] };
  const plan = audioPlan({ audio, cuts: [{ from: 1, to: 2 }, { from: 0, to: 3 }] }, cap);
  assert.equal(plan.tracks.length, 3);
  assert.deepEqual(plan.tracks.find((s) => s.source.seed === 10).starts, [4800, 100800]);
  for (const music of [{ src: 'synth:pop' }, { src: 'synth:coast', bpm: 0 }, { src: 'synth:coast', duck: 1.1 }]) {
    assert.throws(() => audioPlan({ audio: { music } }, cap), /music|bpm|duck/);
  }
  assert.throws(() => audioPlan({ audio: { effects: [{ src: 'synth:pop', at: 0, vary: true }] } }, cap), /vary/);
});

test('named cues match repeated marks and original click numbers across cuts', () => {
  const cap = { duration: 3, clicks: [{ t: 0.1 }, { t: 1.75 }],
    timeline: [0.2, 1, 1.5, 2].map((start) => ({ kind: 'mark', mark: 'Reveal', start })) };
  const plan = (at) => audioPlan({ audio: { effects: [{ at, src: 'synth:snap' }] },
    cuts: [{ from: 1, to: 2, speed: 2 }, { from: 1, to: 1.5 }] }, cap);
  assert.deepEqual(plan('mark:Reveal').tracks[0].starts, [0, 12000, 24000]);
  assert.deepEqual(plan('click#2').tracks[0].starts, [18000]);
  assert.deepEqual(plan('click#1').tracks, []);
  assert.throws(() => plan('mark:reveal'), /mark:Reveal/);
  assert.throws(() => plan('click#3'), /click#2/);
});

test('one effect at a time gives specific cues priority on both sides of a click', () => {
  const cap = { duration: 2, clicks: [{ t: 0.1 }, { t: 0.5 }, { t: 0.55 }, { t: 1 }] };
  const effects = [
    { src: 'synth:press', at: 'clicks', vary: true },
    { src: 'synth:knock', at: 0.09 },
    { src: 'synth:leaf', at: 0.14 },
    { src: 'synth:ratchet', at: 1.08 },
    { src: 'synth:clasp', at: 1.08 },
  ];
  const plan = (focus) => audioPlan({ audio: { effects, focus } }, cap);
  assert.deepEqual(plan(undefined), plan(false));
  assert.equal(plan(false).tracks.length, 8);
  const { tracks } = plan(true);
  assert.deepEqual(tracks.map((t) => t.source.preset), ['knock', 'leaf', 'press', 'clasp']);
  assert.equal(tracks[0].limit, 2400);
  assert.equal(tracks[2].source.seed, 2);
  assert.equal(tracks[2].volume, 0.26);
  assert.throws(() => plan(1), /audio.focus/);
});

test('preview handles markers, trim, undo, speed, split, sound remix, extraction and JSON export', async (t) => {
  fs.mkdirSync(CAPTURES, { recursive: true });
  const dir = fs.mkdtempSync(path.join(CAPTURES, 'studio-preview-'));
  const name = path.basename(dir);
  const file = (f) => path.join(dir, f);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  await runScenario({ name, url: 'demo-app/desktop.html', viewport: { width: 900, height: 600 }, scale: 1,
    timing: 'step', block: ['fonts.googleapis.com', 'fonts.gstatic.com'], steps: [{ shot: 'start' }] });
  ffmpeg(['-loop', '1', '-framerate', '10', '-i', file('start.png'), '-t', '3', '-pix_fmt', 'yuv420p', file('clip.mp4')]);
  const cap = { ...readJson(file('capture.json')), source: 'record', frames: [], video: 'clip.mp4', duration: 3,
    timeline: [{ kind: 'mark', mark: 'Reveal', start: 1, end: 1 }], clicks: [{ t: 1.5, x: 200, y: 120, kind: 'click' }] };
  writeJson(file('capture.json'), cap);
  const recipe = { name, product: name, capture: name, fps: 30, cuts: [{ name: 'Intro', from: 0, to: 2 }] };
  writeJson(file('recipe.json'), recipe);
  const web = await preview(file('recipe.json'));
  t.after(() => web.close());
  const browser = await launchChrome();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1366, height: 880 } });
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const ready = async () => {
    await page.locator('[role=status]').waitFor({ state: 'hidden' });
    await page.locator('[data-capture-screen] > img').first().evaluate((el) => el.decode());
  };
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  await page.goto(web.url);
  await click('Clips');
  await page.locator('button[title^="Reveal"]').click();
  const scrub = page.locator('[aria-label="Frame"]');
  assert.equal(await scrub.inputValue(), '30');
  const bar = await page.locator('.trim-track').boundingBox();
  await page.mouse.move(bar.x + bar.width * 2 / 3, bar.y + 20);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width * 0.93, bar.y + 20, { steps: 6 });
  await page.mouse.up();
  await ready();
  assert.ok(Number(await scrub.getAttribute('max')) > 78);
  await page.getByTitle('Undo', { exact: true }).click();
  assert.equal(await scrub.inputValue(), '30');
  await click('Split here');
  await page.getByRole('combobox', { name: 'Speed' }).selectOption('2');
  await ready();
  assert.equal(await scrub.getAttribute('max'), '44');
  await click('Sound');
  assert.equal(await page.getByLabel('Sound effect', { exact: true }).inputValue(), 'press');
  await page.locator('.linen .pick').click();
  assert.equal(await page.getByLabel('Music level').inputValue(), '40');
  await page.locator('.synth-themes summary').click();
  await page.locator('.coast .pick').click();
  await click('Next take');
  await page.getByLabel('Sound effect', { exact: true }).selectOption('wood');
  await click('+ All clicks');
  const events = page.getByLabel('Add effect at event');
  await events.selectOption('mark:Reveal');
  await events.selectOption('click#1');
  await ready();
  const player = page.locator('audio');
  const src = await player.getAttribute('src');
  assert.ok(src.endsWith('.m4a'));
  const downloading = page.waitForEvent('download');
  await click('Download JSON');
  const saved = readJson(await (await downloading).path());
  assert.equal(saved.audio.music.seed, 2);
  assert.equal(saved.audio.focus, true);
  assert.equal(saved.audio.effects[0].src, 'synth:wood');
  assert.deepEqual(saved.audio.effects.map((e) => e.at), ['clicks', 'mark:Reveal', 'click#1']);
  assert.deepEqual(saved.cuts.map((c) => [c.from, c.to]), [[0, 1], [1, 2]]);
  assert.ok(src.endsWith(path.basename(mixAudio(saved, cap))));
  assert.deepEqual(readJson(file('recipe.json')), recipe);
  assert.deepEqual(errors, []);
});
