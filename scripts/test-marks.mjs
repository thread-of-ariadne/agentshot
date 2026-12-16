// Exercise the detached recorder CLI in a scratch project with a synthetic video.
// No native recording code, desktop access or OCR. Run with node --test scripts/test-marks.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { ROOT, ffmpeg, readJson, writeJson } from '../lib/util.mjs';

fs.mkdirSync(path.join(ROOT, 'work'), { recursive: true });
const dir = fs.mkdtempSync(path.join(ROOT, 'work', 'marks-test-'));
const file = (...parts) => path.join(dir, ...parts);
const example = path.join(ROOT, 'examples', 'storyboards', 'record-marks.storyboard.json');
const capture = readJson(example).capture;
const captured = (f) => file('public', 'captures', capture, f);
after(() => fs.rmSync(dir, { recursive: true, force: true }));
before(() => {
  // Isolate both .recording and public/captures, even if a real recording is active.
  fs.cpSync(path.join(ROOT, 'bin'), file('bin'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'lib'), file('lib'), { recursive: true, filter: (f) => path.basename(f) !== 'platform' });
  fs.mkdirSync(file('lib', 'platform'));
  fs.writeFileSync(file('lib', 'platform', 'index.mjs'), `
    import fs from 'node:fs';
    export const os = {
      region: () => ({ x: 0, y: 0, width: 640, height: 360, title: 'Daybook' }),
      startMouseLog(csv) {
        fs.writeFileSync(csv, 'start,' + (Date.now() - 5000));
        return { stop() {} };
      },
      startCapture(r, { video }) {
        fs.copyFileSync('source.mp4', video);
        const t0 = Date.now() - 3200;
        return { startedAt: () => t0, stop() {} };
      },
    };
  `);
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=white:s=640x360:r=10:d=12', '-c:v', 'libx264', file('source.mp4')]);
});

function run(args, ok = true) {
  const res = spawnSync(process.execPath, [file('bin', 'agentshot.mjs'), ...args], {
    cwd: dir, encoding: 'utf8', windowsHide: true, env: { ...process.env, AGENTSHOT_LIBRARY: file('library') },
  });
  assert.equal(res.stdout.trim().split(/\r?\n/).length, 1, res.stdout);
  assert.equal(res.status, ok ? 0 : 1, res.stdout + res.stderr);
  const result = JSON.parse(res.stdout);
  assert.equal(result.ok, ok, res.stdout);
  return result;
}

test('mark requires a single label and an active detached recording', () => {
  for (const args of [[], ['   '], ['a\nb'], ['two', 'labels'], ['--unknown']]) {
    assert.match(run(['record', 'mark', ...args], false).error, /record mark/);
  }
  assert.match(run(['record', 'mark', 'Ready'], false).error, /record start/);
  const state = file('.recording');
  fs.mkdirSync(state);
  try {
    fs.writeFileSync(file('.recording', 'pid'), String(process.pid));
    assert.match(run(['record', 'mark', 'Ready'], false).error, /starting/);
    writeJson(file('.recording', 'recording.json'), { name: capture });
    fs.writeFileSync(file('.recording', 'stop'), '');
    assert.match(run(['record', 'mark', 'Ready'], false).error, /stopping/);
  } finally {
    fs.rmSync(state, { recursive: true, force: true });
  }
});

test('marks use the video clock and reach inspect, describe and the example storyboard', () => {
  const { wallStart } = run(['record', 'start', '--name', capture, '--max', '20']);
  let mark, stop;
  try {
    mark = run(['record', 'mark', '  Show result  ']);
    // Out-of-order writes, repeated names and a damaged line from an interrupted writer.
    const raw = [['Before filter', 106], ['Результат ①', 900], ['Show result', 1400], ['Too late', 16000]];
    for (const [label, ms] of raw) {
      fs.appendFileSync(captured('marks.jsonl'), JSON.stringify({ mark: label, wallMs: wallStart + ms }) + '\n');
    }
    fs.appendFileSync(captured('marks.jsonl'), '{');
  } finally {
    stop = run(['record', 'stop']);
  }
  const t = (mark.wallMs - wallStart) / 1000;
  assert.ok(t >= 3.2);
  assert.equal(mark.t, t);
  const expected = [['Before filter', 0.106], ['Результат ①', 0.9], ['Show result', 1.4], ['Show result', t]]
    .map(([mark, start]) => ({ kind: 'mark', mark, start, end: start }));
  assert.deepEqual(stop.timeline, expected);
  assert.equal(stop.warnings.length, 2);
  assert.deepEqual(run(['inspect', capture]).timeline, expected);
  const description = run(['describe', capture, '--no-ocr']);
  assert.ok(description.events.includes('0.90 mark Результат ①'));
  assert.ok(description.events.includes(`${t.toFixed(2)} mark Show result`));
  const built = run(['storyboard', 'build', example, '--out', 'result.json']);
  assert.deepEqual(built.beats.map((b) => b.action), [0.106, t]);
  assert.deepEqual(readJson(file('result.json')).cuts.map((c) => c.from), [0.106, t]);
});

test('mark anchors select results, handle the last frame and list available names on error', () => {
  const name = 'end-frames';
  const video = 'screen.mp4';
  const clip = file('public', 'captures', name);
  const timeline = [['Before filter', 0], ['Show result', 1.4], ['Last frame', 11.99]]
    .map(([mark, start]) => ({ kind: 'mark', mark, start, end: start }));
  writeJson(path.join(clip, 'capture.json'), {
    name, video, source: 'record', duration: 12, fps: 10, viewport: { width: 640, height: 360 },
    timeline, clicks: [{ t: 1, x: 100, y: 120, kind: 'click' }], pointer: [], frames: [],
  });
  fs.copyFileSync(file('source.mp4'), path.join(clip, video));
  const plan = (beat, ok = true) => {
    writeJson(file('plan.json'), { capture: name, name: 'filter', beats: [{ show: 'wide', ...beat }] });
    return run(['storyboard', 'build', 'plan.json', '--out', 'plan.recipe.json'], ok);
  };
  assert.equal(plan({ action: 0, until: 'mark:Show result' }).beats[0].result, 1.4);
  const last = plan({ action: 'mark:Last frame' });
  assert.equal(last.beats[0].action, 11.99);
  assert.equal(last.beats[0].source[1], 12);
  const sheet = run(['storyboard', 'sheet', last.recipe, '--out', 'last.png']);
  assert.equal(sheet.tiles, 2);
  assert.ok(fs.statSync(sheet.file).size > 0);
  for (const action of ['click#1', 'mark:Before filter']) {
    const result = plan({ action, until: 'mark:Last frame' });
    assert.equal(result.beats[0].result, 11.99);
    assert.ok(result.duration < 6, 'a long wait before the result should be cut');
    const cuts = readJson(result.recipe).cuts;
    assert.equal(cuts.at(-1).to, 12);
    assert.ok(cuts.every((c) => c.from >= 0 && c.from < c.to && c.to <= 12));
  }
  assert.match(plan({ action: 'mark:Missing' }, false).error, /Missing.*Before filter.*Show result/);
  assert.match(plan({ action: 'mark:Before filter', after: 2 }, false).error, /Before filter.*after 2s/);
  assert.match(plan({ action: 'mark:' }, false).error, /mark:<name>/);
});

test('reusing a capture name starts clean and keeps the old unmarked output shape', () => {
  writeJson(captured('marks.jsonl'), { mark: 'Stale', wallMs: Date.now() });
  run(['record', 'start', '--name', capture, '--max', '20']);
  const stop = run(['record', 'stop']);
  assert.ok(!('timeline' in stop));
  assert.ok(!('timeline' in readJson(captured('capture.json'))));
  assert.match(run(['storyboard', 'build', example, '--out', 'result.json'], false).error, /record mark/);
});
