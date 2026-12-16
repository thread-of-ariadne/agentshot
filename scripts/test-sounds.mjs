// node scripts/test-sounds.mjs — offline PCM checks for every preset, including the loop seam.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sounds, synthSound } from '../lib/sounds.mjs';

const rate = 48000;
const music = sounds.filter((s) => s.kind === 'music');
const effects = sounds.filter((s) => s.kind === 'effect');
const foley = effects.filter((s) => s.group === 'foley');
assert.ok(music.length >= 8 && effects.length >= 34);
assert.equal(music.filter((s) => s.group === 'session').length, 3);
assert.equal(effects.filter((s) => s.group === 'field').length, 7);
for (const id of ['shutter', 'page', 'mouse', 'typewriter', 'glass', 'wood', 'zipper']) {
  assert.ok(foley.some((s) => s.id === id), 'missing foley cue ' + id);
}
assert.equal(new Set(sounds.map((s) => s.id)).size, sounds.length);
const hashes = new Set();
const digest = (data) => createHash('sha256').update(data).digest('hex');

for (const spec of sounds) {
  const { id, kind, bars, bpm, duration } = spec;
  const loop = kind === 'music';
  const audio = synthSound(id);
  const frames = Math.round(rate * (loop ? (4 * bars * 60) / bpm : duration));
  assert.equal(audio.toString('ascii', 0, 4), 'RIFF');
  assert.equal(audio.toString('ascii', 8, 16), 'WAVEfmt ');
  assert.equal(audio.readUInt32LE(4), audio.length - 8);
  assert.equal(audio.readUInt16LE(20), 1);
  assert.equal(audio.readUInt16LE(22), 2);
  assert.equal(audio.readUInt32LE(24), rate);
  assert.equal(audio.readUInt16LE(34), 16);
  assert.equal(audio.readUInt32LE(40), frames * 4);
  assert.equal(audio.length, frames * 4 + 44);
  const hash = digest(audio);
  hashes.add(hash);
  assert.equal(hash, digest(synthSound(id, { seed: 1 })), id + ' is not reproducible');
  assert.notEqual(hash, digest(synthSound(id, { seed: 2 })), id + ' ignores seed');

  const pcm = new Int16Array(audio.buffer, audio.byteOffset + 44, frames * 2);
  let peak = 0;
  let energy = 0;
  let side = 0;
  for (let i = 0; i < pcm.length; i++) {
    peak = Math.max(peak, Math.abs(pcm[i]));
    energy += pcm[i] ** 2;
    side += (pcm[i] - pcm[i ^ 1]) ** 2;
  }
  const rms = Math.sqrt(energy / pcm.length) / 32768;
  assert.ok(peak < 29500, id + ' lacks headroom');
  if (spec.group === 'field' || spec.group === 'session') {
    assert.ok(spec.level > 0 && spec.level < 1, id + ' mix level');
    assert.ok(loop ? rms > 0.065 && rms < 0.22 : rms > 0.015 && rms < 0.14, id + ' recorded level');
  } else {
    assert.ok(loop ? rms > 0.11 && rms < 0.19 : rms > 0.04 && rms < 0.1, id + ' level');
  }
  assert.ok(side > 0, id + ' has identical channels');
  if (spec.group === 'foley') {
    // At least two distinct high-energy moments separated by 60 ms.
    const active = [];
    for (let i = 0; i < frames; i += 960) {
      let sum = 0;
      for (let j = i * 2; j < Math.min(pcm.length, (i + 960) * 2); j++) sum += pcm[j] ** 2;
      if (Math.sqrt(sum / 1920) > 1024) active.push(i);
    }
    assert.ok(active.at(-1) - active[0] >= 2880, id + ' lacks a second contact or a sustained layer');
  }
  for (let ch = 0; ch < 2; ch++) {
    if (loop) {
      // A periodic signal can cross the seam at a steep slope. Check the change
      // in slope against nearby samples, rather than expecting two zeroes.
      const last = pcm.length - 2 + ch;
      const seam = pcm[ch] - pcm[last];
      const slope = ((pcm[last] - pcm[last - 2]) + (pcm[ch + 2] - pcm[ch])) / 2;
      assert.ok(Math.abs(seam - slope) < 1500, id + ' has a discontinuity at the join');
    } else {
      assert.equal(pcm[ch], 0);
      assert.equal(pcm[pcm.length - 2 + ch], 0);
    }
  }
}
assert.equal(hashes.size, sounds.length);
assert.equal(synthSound('coast', { bpm: 160, seed: 0 }).length, 44 + 4 * rate * 12);
assert.throws(() => synthSound('missing'), /missing.*coast/);
assert.throws(() => synthSound('coast', { bpm: 20 }), /60.*180/);
assert.throws(() => synthSound('tap', { bpm: 100 }), /only to music/);
assert.throws(() => synthSound('tap', { seed: -1 }), /seed/);
console.log(JSON.stringify({ ok: true, music: music.length, effects: effects.length, foley: foley.length }));
