// node scripts/test-pack.mjs — render a small batch in isolation, then open the moved kit offline.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runScenario } from '../lib/capture.mjs';
import { launchChrome } from '../lib/render.mjs';
import { CAPTURES, ROOT, ffmpeg, readJson, writeJson } from '../lib/util.mjs';

const work = path.join(ROOT, 'work');
for (const d of [work, CAPTURES]) fs.mkdirSync(d, { recursive: true });
const dir = fs.mkdtempSync(path.join(work, 'pack-test-'));
const captureDir = fs.mkdtempSync(path.join(CAPTURES, 'pack-test-'));
const capture = path.basename(captureDir);
const library = path.join(dir, 'library');
const out = path.join(dir, 'release');
const env = { ...process.env, AGENTSHOT_LIBRARY: library };

function pack(...args) {
  const cmd = spawnSync(process.execPath, [path.join(ROOT, 'bin/agentshot.mjs'), 'pack', ...args], { cwd: dir, env, encoding: 'utf8' });
  assert.equal(cmd.stdout.trim().split('\n').length, 1, cmd.stderr);
  const result = JSON.parse(cmd.stdout);
  assert.equal(cmd.status, result.ok ? 0 : 1, cmd.stderr);
  return result;
}

try {
  await runScenario({
    name: capture, url: 'demo-app/desktop.html', device: 'laptop', scale: 1, timing: 'step',
    block: ['fonts.googleapis.com', 'fonts.gstatic.com'], steps: [{ shot: 'start' }, { wait: 0.5 }],
  });
  const base = { product: 'daybook', capture, width: 400, height: 240, fps: 12 };
  const still = { ...base, name: 'Inbox & tasks', shot: 'start' };
  const clip = { ...base, name: 'Filter', tail: 0 };
  ffmpeg(['-f', 'lavfi', '-i', 'sine=d=0.5', path.join(captureDir, 'tone.wav')]);
  writeJson(path.join(dir, 'still.json'), still);
  writeJson(path.join(dir, 'clip.json'), clip);
  writeJson(path.join(dir, 'sound.json'), { ...clip, name: 'Music', audio: { music: { src: `captures/${capture}/tone.wav` } } });

  assert.match(pack('still.json').error, /--out/);
  assert.match(pack('still.json', '--out', dir).error, /already exists/);
  assert.match(pack('still.json', '--out', 'clip.json').error, /already exists/);
  for (const field of ['product', 'name', 'capture']) {
    writeJson(path.join(dir, 'bad.json'), { ...still, [field]: '../other' });
    assert.match(pack('bad.json', '--out', out).error, new RegExp('invalid ' + field));
  }
  writeJson(path.join(dir, 'bad.json'), { ...still, name: 'inbox-tasks' });
  assert.match(pack('still.json', 'bad.json', '--out', out).error, /duplicate asset/);
  assert.ok(!fs.existsSync(out) && !fs.existsSync(library));

  const batch = pack('still.json', 'clip.json', 'sound.json', '--out', out, '--by', 'Test', '--note', 'private note');
  assert.equal(batch.ok, true, batch.error);
  const { assets } = readJson(batch.manifest);
  assert.equal(assets.length, 3);
  assert.deepEqual([assets[0].width, assets[0].height, assets[0].codec], [800, 480, 'png']);
  assert.deepEqual([assets[1].codec, assets[1].fps, assets[1].duration, assets[1].hasAudio], ['h264', 12, 0.5, false]);
  assert.deepEqual([assets[2].hasAudio, assets[2].audioCodec], [true, 'aac']);
  for (const [i, a] of assets.entries()) {
    const file = path.join(out, a.file);
    assert.equal(file, batch.results[i].copiedTo);
    assert.equal(fs.statSync(file).size, a.bytes);
    assert.deepEqual(fs.readFileSync(file), fs.readFileSync(batch.results[i].output));
    if (i) assert.ok(fs.statSync(path.join(out, a.sheet)).size > 0);
  }
  assert.equal(pack('still.json', '--out', out).ok, false);
  assert.equal(pack('still.json', '--out', 'second').results[0].version, 2);
  assert.equal(readJson(batch.manifest).assets[0].version, 1);
  for (const file of [batch.index, batch.manifest]) {
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(!text.includes('private note') && !text.includes(capture) && !text.includes(dir));
  }

  const moved = path.join(dir, 'moved kit');
  fs.renameSync(out, moved);
  const browser = await launchChrome();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const outside = [];
    page.on('request', (r) => { if (!r.url().startsWith('file:')) outside.push(r.url()); });
    await page.goto(pathToFileURL(path.join(moved, 'index.html')).href);
    await page.waitForFunction(() => document.querySelector('img')?.naturalWidth === 800 &&
      [...document.querySelectorAll('video')].every((v) => v.videoWidth === 400));
    assert.equal(await page.locator('article').count(), 3);
    assert.equal(await page.locator('h2').first().textContent(), still.name);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await page.locator('label').filter({ hasText: 'Videos' }).click();
    assert.equal(await page.locator('article:visible').count(), 2);
    assert.deepEqual(outside, []);
  } finally {
    await browser.close();
  }
  console.log(JSON.stringify({ ok: true, files: assets.length }));
} finally {
  for (const d of [dir, captureDir]) fs.rmSync(d, { recursive: true, force: true });
}
