// Regression checks for editing a sparse browser capture and cutting consecutive clicks.
// Run with node --test scripts/test-direct.mjs (Chrome and ffmpeg, no desktop input or OCR).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { runScenario } from '../lib/capture.mjs';
import { buildStoryboard, checkRecipe } from '../lib/direct.mjs';
import { frames } from '../lib/frames.mjs';
import { CAPTURES, ffmpeg, ffprobe, readJson, writeJson } from '../lib/util.mjs';

fs.mkdirSync(CAPTURES, { recursive: true });
const dir = fs.mkdtempSync(path.join(CAPTURES, 'direct-test-'));
const capture = path.basename(dir);
const file = (name) => path.join(dir, name);
after(() => fs.rmSync(dir, { recursive: true, force: true }));
before(async () => {
  await runScenario({
    name: capture, url: 'demo-app/desktop.html', device: 'laptop', timing: 'step', scale: 1,
    block: ['fonts.googleapis.com', 'fonts.gstatic.com'],
    steps: [{ click: 'filter' }, { wait: 0.8 }, { click: 'opt-family' }, { wait: 2 }],
  });
});

test('check runs timing, caption and click checks on a browser capture without caching fake OCR', async () => {
  const report = await checkRecipe({
    capture, crop: [0, 0, 200, 200], tail: 0.5,
    cuts: [{ from: 0, to: 1 }, { from: 1.5, to: 3, transition: 'glide', transitionDuration: 2 }],
    annotations: [{ type: 'text', text: 'Read this caption', start: 0.1, end: 0.2 }],
  });
  assert.equal(report.duration, 3);
  assert.equal(report.shots, 2);
  for (const kind of ['short', 'caption', 'click-outside', 'transition']) {
    assert.ok(report.issues.some((i) => i.kind === kind), kind);
  }
  assert.deepEqual(report.skipped, ['seam', 'glide-skip', 'hard-cut', 'fast', 'text-cut']);
  assert.ok(!fs.existsSync(file('describe.json')));
});

test('sheets sample a held final frame, even when the range fits one tile', () => {
  const cap = readJson(file('capture.json'));
  const from = cap.duration - 1;
  assert.ok(from > cap.frames.at(-1).t);
  const sheet = frames(capture, { from, every: 0.3, width: 160, out: file('tail.png') });
  assert.equal(sheet.to, cap.duration);
  assert.equal(sheet.tiles, 4);
  assert.equal(ffprobe(sheet.file).width, 4 * 160 + 3 * 4);
  const single = frames(capture, { from, to: from + 0.1, every: 0.3, out: file('single.png') });
  assert.equal(single.tiles, 1);
  assert.ok(fs.statSync(single.file).size > 0);
  assert.throws(() => frames(capture, { from: cap.duration + 1 }), /--from/);
  assert.throws(() => frames(capture, { from: 1, to: 0.5 }), /--to/);
  assert.throws(() => frames(capture, { at: -1 }), /--at/);
  assert.throws(() => frames(capture, { every: 0 }), /--every/);
});

test('one frame near the end of an MP4 selects the last visible frame', () => {
  const cap = readJson(file('capture.json'));
  const video = file('last.mp4');
  ffmpeg(['-loop', '1', '-framerate', '10', '-i', file(cap.frames.at(-1).file), '-t', '1', '-pix_fmt', 'yuv420p', video]);
  const shot = frames(video, { at: 0.99, crop: '100,100,200,200', out: file('at.png') });
  assert.equal(ffprobe(shot.file).width, 200);
  assert.throws(() => frames(video, { at: 1 }), /--at/);
});

test('the next click owns its larger change and its longer still', async () => {
  // Use fixed 10 Hz motion samples so this does not depend on the OS text recognizer.
  const recording = fs.mkdtempSync(path.join(CAPTURES, 'direct-clicks-'));
  try {
    const name = path.basename(recording);
    const cap = readJson(file('capture.json'));
    const clicks = [1, 2.5, 4].map((t) => ({ t, x: 900, y: 120, kind: 'click' }));
    writeJson(path.join(recording, 'capture.json'), { ...cap, name, source: 'record', clicks, pointer: [], frames: [], video: 'screen.mp4', duration: 7 });
    writeJson(path.join(recording, 'describe.json'), {
      ocr: true,
      changes: [
        { start: 1, end: 1.7, kind: 'update', box: [900, 20, 200, 300] },
        { start: 2.4, end: 2.8, kind: 'update', box: [350, 50, 850, 400] },
        { start: 3.9, end: 4.3, kind: 'update', box: [900, 20, 200, 300] },
      ],
      states: [{ start: 1.7, end: 2.4 }, { start: 2.8, end: 3.9 }, { start: 4.3, end: 7 }],
    });
    const beats = clicks.map((_, i) => ({ action: `click#${i + 1}`, show: 'wide', push: false }));
    const plan = await buildStoryboard({ name: 'filter', capture: name, beats });
    assert.deepEqual(plan.beats.map((b) => b.result), [1.7, 2.8, 4.3]);
    assert.ok(plan.recipe.cuts.every((c, i, cuts) => !i || c.from === cuts[i - 1].to));
    const explicit = await buildStoryboard({ name: 'filter', capture: name, beats: [{ ...beats[0], until: 3 }] });
    assert.equal(explicit.beats[0].result, 3);
  } finally {
    fs.rmSync(recording, { recursive: true, force: true });
  }
});
