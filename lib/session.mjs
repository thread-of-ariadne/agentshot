// Original eight-bar scores for a small ensemble. The recorded attacks and room tails
// live in each sample. Play them at different speeds, with no shared synth or effects bus.
import { pcm, sample } from './samples.mjs';

export const sessionSounds = [
  ['linen', 'Linen', 96, 0.4, 'Fingerpicked strumstick and harp, upright bass and a hand on a drum.'],
  ['carbon', 'Carbon', 88, 0.51, 'A cut-up piano chord, low strings and a broken, dry drum groove.'],
  ['vellum', 'Vellum', 76, 0.46, 'A chamber piece for bowed cellos, with little pizzicato replies.'],
].map(([id, title, bpm, level, description]) => ({ id, title, kind: 'music', group: 'session', bpm, bars: 8, level, description }));

// Sounding MIDI pitches, independent of the octave convention in each source library.
const instruments = {
  bass: { bass1: 38, bass2: 45 },
  harp: { harp2: 50, harp3: 62 },
  pick: { pick1: 50, pick2: 57, pick3: 64 },
  piano: { keys1: 50, keys2: 60, keys3: 66 },
  cello: { arch1: 47, arch2: 53, arch3: 60 },
  short: { short2: 47, short1: 50 },
  pizz: { pluk: 57, viola: 69 },
};
const rate = 48000;

export function sessionSound(id, seed, bpm) {
  const beat = 60 / bpm;
  const length = Math.round(32 * beat * rate);
  const left = new Float32Array(length), right = new Float32Array(length);
  // Pick a key and a phrase once per take. Keep gestures independent of tempo.
  let state = seed;
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const key = [0, -2, 1, -3, 2][seed % 5];
  const alt = !!(seed & 1);
  function play(voice, pos, note, beats, level, pan = 0, attack = 0, reverse = false) {
    const bank = instruments[voice];
    let file = voice, transpose = note;
    if (bank) {
      const pitch = note + key;
      file = Object.keys(bank).reduce((a, b) => Math.abs(pitch - bank[a]) <= Math.abs(pitch - bank[b]) ? a : b);
      transpose = pitch - bank[file];
    }
    const input = sample('session/' + file);
    const speed = 2 ** ((transpose + (rand() - 0.5) * (bank ? 0.055 : 0.82)) / 12);
    const start = Math.round((pos * beat + (rand() - 0.5) * 0.016) * rate);
    const frames = Math.min(Math.floor((input.length - 1) / speed), Math.round(beats * beat * rate));
    const rise = Math.max(12, Math.round(attack * rate));
    const tail = Math.min(frames * 0.44, rate * (voice === 'cello' ? 0.51 : bank ? 0.154 : 0.035));
    const gain = level * (0.91 + 0.16 * rand());
    const l = gain * Math.sqrt(1 - pan), r = gain * Math.sqrt(1 + pan);
    let at = (start + length) % length;
    for (let i = 0; i < frames; i++) {
      const x = (reverse ? frames - 1 - i : i) * speed;
      const j = Math.floor(x);
      const envelope = Math.min(1, i / rise, (frames - 1 - i) / tail);
      const amplitude = (input[j] + (input[j + 1] - input[j]) * (x - j)) * envelope;
      left[at] += l * amplitude;
      right[at] += r * amplitude;
      if (++at === length) at = 0;
    }
  }

  for (let bar = 0; bar < 8; bar++) {
    const t = bar * 4;
    const turn = bar % 4 === 3;
    const answer = bar >= 4;
    if (id === 'linen') {
      // Skipping the first strong beat of the response leaves a breath between gestures.
      const [root, a, b, c] = [
        [38, 57, 64, 66], [43, 59, 62, 69], [47, 57, 62, 66], [45, 59, 61, 64],
        [38, 57, 64, 69], [42, 57, 62, 66], [43, 59, 62, 64], [45, 55, 62, 64],
      ][bar];
      play('bass', t, root, 2.8, 0.31);
      play('harp', t + 0.014, root + 12, 2.5, 0.205, -0.24);
      play('pick', t + 0.53, a, 1.15, 0.112, 0.27);
      play('harp', t + 0.78, alt ? b : c, 2.1, 0.25, -0.19);
      play('pick', t + (bar % 2 ? 1.52 : 1.28), answer ? b : c, 1.24, 0.096, 0.18);
      if (!turn) {
        play('bass', t + 2.55, root + (bar === 1 ? 4 : 7), 0.91, 0.137);
        play('harp', t + 2.54, a, 1.4, 0.176, -0.23);
        play('pick', t + 2.79, b, 0.77, 0.079, 0.32);
        if (bar % 2 || answer) play('harp', t + 3.55, alt ? c : a, 0.89, 0.132, -0.11);
      } else {
        play('harp', t + 2.23, bar === 3 ? 57 : 61, 1.34, 0.19, -0.2);
      }
      play('cajon', t + 1.04, -3, 0.46, 0.23, -0.12);
      if (!turn) play('cajon', t + 3.02, 0, 0.48, 0.15, -0.12);
      for (const p of turn ? [0.53, 1.53] : [0.53, 1.53, 2.55, 3.53]) {
        play('brush', t + p, -5, 0.36, p < 1 ? 0.025 : 0.013, 0.45);
      }
    } else if (id === 'carbon') {
      // A stop-start break. Reverse the quiet end of a piano before a downbeat.
      const root = [40, 40, 36, 35, 40, 43, 36, 38][bar];
      const top = [59, 62, 59, 57, 62, 59, 55, 57][bar];
      for (const p of turn ? [0, 1.75] : bar % 2 ? [0, 1.54, 2.76] : [0, 1.77, 2.53]) {
        play('kick', t + p, -2, 0.59, p ? 0.39 : 0.55);
        play('skin', t + p + 0.01, -4, 0.33, 0.175, 0.1);
      }
      play('bass', t + 0.02, root, 1.46, 0.32);
      play('short', t + 1.76, root + 12, 0.62, 0.21, 0.27);
      if (!turn) play('bass', t + 2.54, root + (alt && bar % 2 ? 7 : 0), 0.86, 0.24);
      for (const p of turn ? [1] : [1, 3]) {
        play('snare', t + p + 0.038, -5.5, 0.31, p === 1 ? 0.32 : 0.27, -0.19);
        play('rim', t + p + 0.021, 1.5, 0.31, 0.13, 0.31);
      }
      for (const p of [0.26, 0.55, 1.27, 1.57, 2.55, 3.54]) {
        if (turn && p > 2) break;
        play('brush', t + p, -8, 0.16, p < 0.5 || p === 1.27 ? 0.018 : 0.041, 0.32);
      }
      const chord = (at, dur, level) => {
        play('piano', t + at, top, dur, level, -0.32);
        play('piano', t + at + 0.015, top + (top === 59 ? 7 : 5), dur, level * 0.77, 0.36);
      };
      chord(alt ? 0.52 : 0.75, bar % 2 ? 0.21 : 0.49, 0.23);
      if (!turn) chord(2.28, 0.29, 0.17);
      if (answer || bar % 2) play('piano', t + 2.75, top - 7, 1.23, 0.18, 0.24, 0.33, true);
      if (!(bar % 2)) play('cello', t + 0.71, top - 12, 3.21, 0.1, -0.22, 0.47, true);
    } else {
      // Sustained, overlapping bow changes around a moving inner part.
      const [root, tenor, high] = [
        [45, 52, 60], [45, 53, 59], [41, 52, 57], [43, 50, 59],
        [48, 52, 62], [47, 55, 62], [41, 53, 60], [43, 52, 59],
      ][bar];
      play('cello', t - 0.19, root, 3.14, 0.25, 0.21, 0.24);
      play('cello', t + 1.72, root, 2.56, 0.21, 0.18, 0.38);
      play('cello', t + 0.19, tenor, 2.93, 0.2, -0.48, 0.35);
      play('cello', t + (bar % 2 ? 0.86 : 1.45), high, 3.25, 0.215, -0.14, 0.28);
      play('short', t, root, 0.62, 0.22, 0.09);
      if (!turn) {
        play('pizz', t + 0.76, high + (alt ? 0 : 12), 0.58, 0.21, 0.41);
        play('pizz', t + 2.52, tenor + (answer ? 12 : 0), 0.69, 0.15, 0.31);
        if (bar % 2) play('short', t + 3.24, tenor, 0.45, 0.155, 0.07);
      }
    }
  }
  // Keep the written dynamics. Only attenuate exceptional peaks in dense voicings.
  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const gain = Math.min(0.86 / peak, { linen: 1.75, carbon: 1.35, vellum: 1.6 }[id]);
  for (let i = 0; i < length; i++) { left[i] *= gain; right[i] *= gain; }
  return pcm(left, right);
}
