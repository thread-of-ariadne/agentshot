// Eight-bar scores. The first number of each voicing is the bass note. The other
// pitches can move independently of the bass to keep a common note between chords.
const coast = [
  [38, 57, 61, 64, 66], [42, 56, 57, 61, 64], [37, 56, 59, 61, 64], [40, 56, 59, 61, 66],
  [38, 54, 57, 61, 64], [40, 56, 59, 62, 66], [42, 57, 61, 64, 68], [37, 56, 59, 61, 64],
];
const kinetic = [
  [41, 56, 60, 63, 67], [37, 56, 60, 63, 65], [32, 55, 60, 63, 68], [39, 55, 58, 60, 65],
  [41, 56, 60, 63, 68], [37, 56, 60, 63, 65], [32, 55, 58, 60, 63], [39, 56, 58, 63, 65],
];
const velvet = [
  [36, 52, 59, 62, 67], [33, 55, 60, 64, 71], [38, 53, 60, 64, 69], [43, 53, 59, 64, 69],
  [40, 55, 59, 62, 66], [33, 55, 61, 65, 71], [38, 53, 60, 64, 69], [43, 53, 57, 59, 64],
];
const halo = [
  [34, 53, 60, 62, 65], [41, 53, 57, 60, 67], [43, 53, 58, 62, 69], [39, 55, 58, 62, 65],
  [34, 53, 58, 62, 72], [38, 53, 57, 60, 65], [39, 55, 58, 62, 65], [41, 53, 58, 60, 67],
];
const arcade = [
  [40, 55, 59, 64, 66], [36, 55, 59, 62, 64], [43, 55, 59, 62, 69], [38, 54, 57, 62, 64],
  [40, 55, 59, 64, 67], [36, 55, 59, 62, 64], [33, 55, 60, 64, 69], [35, 54, 57, 59, 63],
];

export function arrange(room, id, beat, seed) {
  const { random, note, hit, air, kick } = room;
  const score = { coast, kinetic, velvet, halo, arcade }[id];
  // Keep the written take for seed 1. Other takes use a recurring four-note
  // contour and answer it in the second phrase, in the harmony of each bar.
  const shape = [0, 1, 2, 3].map((i) => {
    let x = Math.imul((seed + i * 19) ^ 0x9e3779b9, 0x85ebca6b);
    x = Math.imul(x ^ (x >>> 16), 0xc2b2ae35);
    return ((x >>> 16) % 9) - 4;
  });
  const shift = Math.floor(random() * 5) - 2;
  const human = () => random() - 0.5;
  const swing = id === 'velvet' ? 0.106 : id === 'coast' ? 0.052 : 0.013;
  for (const [bar, [root, ...keys]] of score.entries()) {
    const turn = bar % 4 === 3;
    const second = bar >= 4;
    const tones = keys.flatMap((m) => [m, m + 12, m + 24]).filter((m) => m >= 64 && m <= 84);
    const melody = (m, i) => {
      if (seed === 1 || (turn && i === 0)) return m;
      const step = shape[(i + bar % 2) % 4];
      if (!step) return m;
      const target = m + (second ? -step : step);
      return tones.reduce((best, n) => Math.abs(n - target) < Math.abs(best - target) ? n : best);
    };
    const next = score[(bar + 1) % score.length][0];
    const when = (pos) => (4 * bar + pos + (pos % 1 === 0.5 ? swing : 0)) * beat;
    const play = (voice, pos, midi, beats, level, pan, send) =>
      note(voice, when(pos) + human() * 0.012, midi + shift, beats * beat, level * (1 + human() * 0.18), pan, send);
    const chord = (voice, pos, len, level, send) => {
      keys.forEach((m, j) => play(voice, pos + j * 0.009, m, len, level, [-0.5, 0.24, 0.49, -0.23][j], send));
    };
    const phrase = (voice, notes, level, send = 0.48) => {
      for (const [i, [pos, m, beats]] of notes.entries()) play(voice, pos, melody(m, i), beats, level, human() * 0.64, send);
    };
    const bass = (pos, len, m = root, level = 0.32) => {
      const voice = id === 'velvet' ? 'wood' : id === 'arcade' ? 'pulse' : 'bass';
      play(voice, pos, m, len, level, 0, 0.025);
    };
    const hat = (pos, level, len = 0.079) => {
      const t = when(pos) + 0.011 * human();
      air(t, len, level * (1 + 0.3 * human()), 4700, 14900, 0.29 + human() * 0.33, 0.19);
      hit(t, 8250, 7680, len * 0.34, level * 0.092, -0.22, 0.13);
    };
    const backbeat = (pos, level, wide = false) => {
      const t = when(pos) + (id === 'velvet' ? 0.022 : 0.008);
      if (id === 'velvet') {
        hit(t, 595, 459, 0.124, 0.23 * level, 0.12, 0.36, 0.004);
        air(t - 0.053, 0.36, 0.29 * level, 980, 7400, -0.26, 0.43, 0.058, 2400);
        air(t, 0.077, 0.38 * level, 660, 5400, 0.17, 0.28);
        return;
      }
      hit(t, 321, 182, 0.17, 0.18 * level, 0, 0.13, 0.009);
      air(t, 0.26, level * 0.32, 900, 8800, -0.18, 0.46);
      air(t + 0.011, 0.18, level * 0.31, 700, 5600, 0.19, 0.46);
      if (wide) {
        air(t - 0.009, 0.052, level * 0.43, 1300, 7400, 0.66, 0.24);
        air(t + 0.023, 0.36, level * 0.31, 800, 7000, -0.54, 0.58);
      }
    };
    if (turn && id !== 'velvet' && id !== 'halo') {
      // A reverse cymbal leading into the next four-bar phrase.
      air(when(2), beat * 1.96, 0.072, 1450, 2300, -0.38, 0.77, beat * 1.91, 10300);
      air(when(4), beat * 1.63, 0.085, 1540, 11200, 0.48, 0.61, 0.006, 2100);
    }
    if (id === 'coast') {
      for (const p of (turn ? [0, 1.5, 2.75] : [0, 1.75, 2.5])) kick(when(p), 0.52, 0.54);
      for (const p of [1, 3]) backbeat(p, 0.79, second);
      for (const p of [0.5, 1.5, 2.5, 3.5]) hat(p, 0.165, p === 2.5 ? 0.19 : 0.081);
      for (const p of [0.75, 1.25, 2.75, 3.25]) if (random() > 0.28) hat(p, 0.073);
      chord('keys', 0, 2.25, 0.111, 0.32);
      chord('keys', 2.5, 1.25, 0.08, 0.4);
      if (second) chord('pad', -0.125, 4.42, 0.073, 0.46);
      bass(0, 1.24);
      bass(1.5, 0.56, root + 12, 0.21);
      bass(2.5, 0.88);
      if (bar % 2) bass(3.75, 0.27, next + 7, 0.19);
      const hook = [
        [[0, 76, 1.4], [0.75, 73, 0.75], [1.5, 69, 1.14], [2.75, 73, 1.1]],
        [[0.5, 68, 0.8], [1, 69, 1.3], [2.5, 73, 1.27]],
        [[0, 76, 1.3], [0.75, 73, 0.8], [1.5, 71, 1.1], [2.75, 68, 1.22]],
        [[0.5, 71, 0.77], [1, 68, 1.6], [3.5, 73, 0.8]],
      ];
      phrase('bell', hook[bar % 4], 0.148, 0.63);
      if (second) play('felt', 2, keys[random() < 0.5 ? 0 : 1] + 12, 1.56, 0.088, 0.43, 0.36);
    } else if (id === 'kinetic') {
      for (let k = 0; k < 4; k++) {
        if (turn && k === 3) break;
        kick(when(k), 0.65, 0.84);
        hat(k + 0.5, 0.224, 0.23);
        hat(k + 0.75, 0.09);
        if (k % 2) backbeat(k, 0.98, true);
        bass(k + 0.5, 0.49, k === 2 ? root + 12 : root, 0.35);
      }
      if (turn) for (const p of [3, 3.25, 3.5]) backbeat(p, 0.49 + human() * 0.3);
      for (const p of [0, 0.75, 1.5, 2.5]) chord('pluck', p, 0.85, 0.147, 0.28);
      if (second) chord('pad', 0, 4.13, 0.111, 0.32);
      phrase('lead', [
        [[0.5, 72, 0.36], [1.25, 75, 0.21], [1.5, 77, 0.82], [3.25, 79, 0.31]],
        [[0, 77, 0.35], [0.75, 75, 0.74], [2.25, 72, 0.29], [2.75, 68, 0.72]],
        [[0.5, 72, 0.36], [1.25, 75, 0.21], [1.5, 80, 0.82], [3.25, 79, 0.31]],
        [[0, 77, 0.35], [0.75, 75, 0.74], [2.25, 70, 0.46]],
      ][bar % 4], 0.122);
      if (random() > 0.35) play('bell', 2.75, keys[1] + 24, 1.1, 0.066, -0.35, 0.56);
    } else if (id === 'velvet') {
      for (const p of [0, 1.5, bar % 2 ? 2.5 : 2]) kick(when(p), 0.4, 0.27);
      for (const p of [1, 3]) backbeat(p, 0.68);
      for (let p = 0; p < 4; p += 0.5) hat(p, p % 1 ? 0.09 : 0.135, p === 2 ? 0.42 : 0.13);
      air(when(0), 4.36 * beat, 0.013, 300, 6200, human(), 0.04, 1.45 * beat);
      chord('tape', bar % 2 ? 0.5 : 0, 2.18, 0.148, 0.29);
      chord('tape', 2.5, 1.57, 0.104, 0.37);
      if (random() < 0.33) play('tape', 3.5, keys[3], 0.52, 0.115, 0.17, 0.39);
      bass(0, 2, root, 0.51);
      bass(1.5, 1.28, root + 7, 0.33);
      bass(2.5, 1.24, root + 12, 0.31);
      bass(3.5, 0.57, next - 1, 0.29);
      phrase('felt', [
        [[0.5, 76, 1.3], [1, 74, 0.9], [1.5, 71, 1.7], [3.5, 67, 1.2]],
        [[0.5, 69, 2.7], [3, 72, 1.3]],
        [[0, 76, 1.7], [1.5, 72, 1.7], [2, 69, 1.8]],
        [[1, 71, 1.1], [1.5, 69, 1.15], [2.5, 67, 1.8]],
        [[0.5, 78, 1.2], [1, 76, 0.84], [1.5, 74, 1.6], [3, 71, 1.2]],
        [[0, 73, 1.79], [1.5, 71, 1.5], [2.5, 69, 1]],
        [[0.5, 72, 1.2], [1, 69, 1.4], [2.5, 65, 2]],
        [[0, 64, 1.37], [1.5, 67, 1.4], [3, 71, 1.6]],
      ][bar], 0.191, 0.19);
    } else if (id === 'halo') {
      chord('pad', -0.86, 5.85, 0.129, 0.77);
      play('pad', -0.8, root, 5.51, 0.23, 0, 0.23);
      play('felt', 0, root + 12, 4.79, 0.189, -0.17, 0.59);
      const top = [74, 72, 69, 70, 77, 76, 74, 72][bar];
      play('felt', bar % 2 ? 0.5 : 0, melody(top, 0), 4.78, 0.153, 0.23, 0.74);
      play('bell', 1.5, melody(keys[1] + 12, 1), 3.37, 0.071, -0.52, 0.86);
      play('felt', 2.5, keys[2], 3.14, 0.096, 0.41, 0.61);
      if (second || random() > 0.55) play('bell', 3.5, top + 12, 2.77, 0.043, 0.52, 0.85);
    } else {
      for (const p of [0, 2, 2.75]) kick(when(p), 0.57, 0.61);
      for (const p of [1, 3]) backbeat(p, 1.07, true);
      if (turn) {
        for (let k = 0; k < 3; k++) hit(when(3.25 + 0.25 * k), 238 - k * 31, 134 - k * 24, 0.28, 0.21, 0.44 - k * 0.45, 0.39);
      }
      chord('pad', -0.25, 4.78, 0.143, 0.45);
      for (let i = 0; i < 8; i++) {
        hat(i / 2, i % 2 ? 0.172 : 0.122);
        bass(i / 2, 0.86, root + (i % 2 ? 12 : 0), i % 2 ? 0.255 : 0.355);
        play('pluck', i / 2, keys[[0, 1, 2, 3, 1, 2, 0, 1][i]] + 12, 0.74, second ? 0.122 : 0.079, i % 2 ? -0.55 : 0.55);
      }
      const top = [71, 67, 69, 66, 76, 71, 72, 71][bar];
      play('lead', 0, melody(top, 0), 1.76, 0.143, -0.11, 0.61);
      play('lead', 2, melody(keys[1] + 12, 1), 0.72, 0.125, 0.19, 0.54);
      if (!turn) play('lead', 2.75, melody(keys[2] + 12, 2), 1.09, 0.126, 0.17, 0.61);
    }
  }
}
