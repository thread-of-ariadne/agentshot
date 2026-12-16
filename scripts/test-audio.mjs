// node scripts/test-audio.mjs — measure the decoded AAC mix and its timing, not just its existence.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { mixAudio } from '../lib/audio.mjs';
import { CAPTURES, ffmpeg } from '../lib/util.mjs';

fs.mkdirSync(CAPTURES, { recursive: true });
const dir = fs.mkdtempSync(path.join(CAPTURES, 'audio-test-'));
const tone = path.join(dir, 'tone with spaces.wav');
const src = `captures/${path.basename(dir)}/${path.basename(tone)}`;
const cap = { duration: 4, clicks: [{ t: 0.4 }, { t: 1.5 }, { t: 2.4 }] };
const mixes = new Set();
function mix(audio, opts = {}) {
  const file = mixAudio({ audio, ...opts }, cap);
  if (file) mixes.add(file);
  return file;
}

// Mean amplitude over a 20 ms window, away from AAC frame edges.
function envelope(file) {
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1']);
  return (time) => {
    let total = 0;
    for (let i = 0; i < 960; i++) total += Math.abs(pcm.readInt16LE(2 * (Math.round(time * 48000) + i)));
    return total / 960;
  };
}

try {
  ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=500:duration=0.1', tone]);
  assert.equal(mix(undefined), null);
  assert.equal(mix(false), null);
  assert.equal(mix({ music: { src } }, { shot: 'still' }), null);
  assert.throws(() => mix({ music: { src: 'https://example.invalid/x.wav' } }), /local path/);
  assert.throws(() => mix({ music: { src: '../x.wav' } }), /local path/);
  assert.throws(() => mix({ music: { src: src + '.mp3' } }), /not found/);
  assert.throws(() => mix({ music: { src, volume: -1 } }), /audio.music.volume/);
  assert.throws(() => mix({ effects: [{ src, at: 'click' }] }), /clicks/);
  assert.throws(() => mix({ music: { src } }, { tail: 1e6 }), /shorten/);

  const opts = { fps: 30, cuts: [{ from: 0, to: 1, speed: 2, hold: 0.5 }, { from: 2, to: 3 }, { from: 0, to: 1 }], tail: 0.22 };
  assert.equal(mix({ effects: [{ src, at: 1.5 }] }, opts), null);
  const cues = { effects: [{ src, at: 'clicks' }, { src, at: 2.75, volume: 0.15 }] };
  const file = mix(cues, opts);
  assert.equal(mix(cues, opts), file);
  const length = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=duration_ts', '-of', 'csv=p=0', file]);
  assert.equal(Number(length), Math.round((97 / 30) * 48000));
  const level = envelope(file);
  for (const t of [0.23, 1.43, 2.43]) assert.ok(level(t) > 500, `missing click at ${t}`);
  for (const t of [0.03, 0.43, 0.73, 1.03, 2.03, 3.13]) assert.ok(level(t) < 10, `unexpected sound at ${t}`);
  assert.ok(level(1.78) > 50 && level(1.78) < level(1.43) / 2);

  const music = envelope(mix({ music: { src } }, opts));
  // The next event is in another source group. Its onset must cut the old tail
  // even when levels differ, without silently changing existing layered recipes.
  const pair = { effects: [{ src, at: 0.25 }, { src: 'synth:press', at: 0.29, volume: 0.001 }] };
  const layered = envelope(mix(pair));
  const focused = envelope(mix({ ...pair, focus: true }));
  assert.ok(layered(0.31) > 400 && focused(0.31) < 10);
  assert.ok(focused(0.253) > 400);
  assert.ok(music(3.1) > 50 && music(3.1) < music(2.5) / 2);
  assert.ok(music(0.01) < music(0.5) / 3);
  const once = envelope(mix({ music: { src, loop: false, fadeIn: 0, fadeOut: 0 } }, opts));
  assert.ok(once(0.04) > 100 && once(0.2) < 10);
  console.log(JSON.stringify({ ok: true, mixes: mixes.size }));
} finally {
  for (const file of mixes) fs.rmSync(file, { force: true });
  fs.rmSync(tone, { force: true });
  fs.rmdirSync(dir);
}
