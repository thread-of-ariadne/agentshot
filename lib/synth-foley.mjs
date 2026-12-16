// Mechanical cues. A contact excites several non-harmonic resonances, then a short
// succession of smaller bounces. Friction adds a second layer on moving objects.
const casing = [[284, 0.059, 0.26], [537, 0.033, 0.36], [1078, 0.027, 0.27], [1773, 0.032, 0.23], [2864, 0.019, 0.17]];
const metal = [[633, 0.048, 0.13], [1266, 0.028, 0.15], [2283, 0.038, 0.18], [3394, 0.027, 0.21], [5510, 0.019, 0.18]];
const board = [[143, 0.17, 0.31], [302, 0.15, 0.44], [411, 0.13, 0.21], [781, 0.085, 0.19], [1486, 0.046, 0.11]];
const tau = Math.PI * 2;

export function foley({ add, air, random }, id) {
  const scale = 0.95 + 0.1 * random();
  const vary = () => 0.86 + random() * 0.28;
  function strike(at, modes, pitch, strength, pan, send = 0.17) {
    for (const [freq, duration, level] of modes) {
      const w = tau * freq * pitch * scale * (0.993 + 0.014 * random());
      const phase = tau * random();
      const decay = 5.3 / duration;
      add(at, duration, strength * level * vary(), pan, send, 0.00026, 0.003, (t) =>
        Math.exp(-t * decay) * Math.sin(w * t + phase));
    }
  }

  // Local pressure varies along the stroke. Overlapping grains make it possible to
  // move the contact across the stereo field without modulating the whole sound.
  function rub(at, length, level, pan, width, lo, hi, density) {
    const n = Math.round(length * density);
    for (let i = 0; i < n; i++) {
      const u = (i + random()) / n;
      const pressure = Math.sin(Math.PI * u) * (0.25 + 0.75 * random());
      const color = 0.6 + random() * 0.8;
      air(at + u * length, (3 + 6 * random()) / density, level * pressure, lo, hi * color,
        pan + width * (2 * u - 1), 0.23, 0.6 / density, hi * 0.51);
    }
  }

  const contact = (at, amount, pitch, pan) => {
    strike(at, casing, pitch, amount * 0.62, pan);
    air(at, 0.032, amount * 1.51, 1300, 11500, pan, 0.22, 0.0003);
    strike(at + 0.0025 * vary(), metal, pitch * 1.06, amount * 0.73, pan);
    air(at + 0.004 * vary(), 0.026, amount * 0.95, 1800, 11900, pan, 0.15, 0.0003);
    air(at + 0.011 * vary(), 0.045, amount * 0.42, 500, 5300, -0.5 * pan, 0.24, 0.0003);
  };

  if (id === 'shutter') {
    // Latch, mirror, shutter curtains, return, then the short winding motor.
    const close = 0.097 * vary();
    contact(0, 0.31, 1.2, -0.13);
    strike(0.013, board, 1.16, 0.63, -0.06);
    contact(0.017, 0.79, 0.86, -0.12);
    rub(0.014, 0.044, 0.69, -0.22, 0.27, 1050, 13000, 540);
    rub(close - 0.031, 0.052, 0.64, 0.17, 0.29, 660, 11600, 520);
    contact(close, 0.97, 0.93, 0.16);
    strike(close + 0.013, board, 1.29, 0.54, 0.05);
    contact(close + 0.029, 0.35, 1.06, 0.06);
    contact(close + 0.049, 0.17, 1.28, 0.07);
    const start = close + 0.062;
    const run = 0.409 * vary();
    let phase = 0;
    let last = 0;
    add(start, run, 0.135, -0.05, 0.18, 0.019, 0.046, (t) => {
      const speed = 0.37 + 0.63 * Math.min(1, t / 0.051, (run - t) / 0.072);
      phase += tau * scale * speed * (161 + 3 * Math.sin(87 * t)) / 48000;
      const n = random() - 0.5;
      last += 0.43 * (n - last);
      return (0.89 + 0.11 * Math.sin(0.25 * phase)) * (0.42 * Math.sin(phase)
        + 0.225 * Math.sin(phase * 4.97) + 0.126 * Math.sin(phase * 8) + 1.94 * last);
    });
    rub(start, run * 0.93, 0.19, 0.19, 0.11, 1200, 6800, 270);
    for (let i = 0; i < 13; i++) {
      const t = start + (0.07 + 0.82 * i / 13) * run;
      strike(t, metal, 0.84, 0.11 * vary(), 0.13);
    }
    contact(start + run - 0.012, 0.21, 0.79, 0.14);
  } else if (id === 'page') {
    // Fingers separate the pages, a sheet flexes, catches air and settles.
    rub(0, 0.106, 0.18, -0.39, 0.06, 1600, 8700, 260);
    rub(0.038, 0.32, 0.47, 0, 0.57, 170, 2350, 176);
    rub(0.108, 0.34, 0.67, 0.04, 0.46, 65, 690, 95);
    for (let i = 0; i < 13; i++) {
      const u = random();
      const at = 0.043 + 0.36 * u;
      const pan = 0.89 * (u - 0.5);
      air(at, 0.058 * vary(), 0.065 + 0.096 * random(), 1210, 8900, pan);
      strike(at, casing, 0.74 * vary(), 0.061, pan);
    }
    const land = 0.39 * vary();
    strike(land, board, 0.75, 0.24, 0.13);
    air(land, 0.118, 0.47, 150, 4900, 0.24, 0.22, 0.004, 1800);
    rub(land + 0.017, 0.16, 0.17, 0.39, -0.15, 1000, 8200, 240);
  } else if (id === 'mouse') {
    const release = 0.087 * vary();
    strike(0, casing, 0.81, 0.19, -0.06);
    contact(0.004, 0.64, 1.62, -0.03);
    strike(0.012, metal, 1.15, 0.27, -0.09);
    contact(release, 0.42, 1.84, 0.07);
    strike(release + 0.007, casing, 0.93, 0.13, 0.12);
  } else if (id === 'typewriter') {
    for (const [i, time] of [0, 0.157 * vary(), 0.287 * vary()].entries()) {
      const pan = (i - 1) * 0.23;
      const pitch = vary();
      const level = vary() * (i === 1 ? 0.72 : 0.95);
      contact(time, level * 0.46, pitch * 0.74, pan);
      air(time + 0.004, 0.064, 0.41, 420, 4700, pan, 0.11, 0.023);
      strike(time + 0.028, board, 1.19, level * 0.51, -pan);
      contact(time + 0.031, level, pitch, -pan);
      strike(time + 0.033, [[2710, 0.24, 0.036], [4170, 0.15, 0.024]], 1, level, 0.05);
      contact(time + 0.091 * vary(), 0.36, 1.19, pan);
    }
  } else if (id === 'glass') {
    // Slightly split modes beat together as the glass rings out.
    const glass = [[1219, 0.43, 0.13], [1232, 0.51, 0.11], [2576, 0.33, 0.14], [4601, 0.19, 0.08], [7120, 0.1, 0.06]];
    for (const [i, at] of [0, 0.072, 0.115, 0.219, 0.247, 0.303, 0.369, 0.497, 0.595].entries()) {
      const pan = -0.54 + 0.13 * i;
      const t = at + 0.013 * random();
      const size = [1.32, 1.13, 1.72, 1.28, 1.67][i % 5];
      const strength = (1 - 0.085 * i) * vary();
      strike(t, glass, size, strength, pan, 0.64);
      air(t, 0.028, 0.98 * strength, 1400, 12500, pan, 0.25, 0.00026);
      strike(t, casing, 0.85, strength * 0.41, pan);
      strike(t + 0.013 * vary(), glass, 1.1 * vary(), strength * 0.47, -pan, 0.58);
    }
  } else if (id === 'wood') {
    for (const [i, t] of [0, 0.145 * vary()].entries()) {
      const pan = i ? 0.12 : -0.12;
      const level = i ? 0.87 : 1;
      strike(t, board, 0.92, level * 0.72, pan, 0.5);
      strike(t + 0.001, casing, 0.72 * vary(), level * 0.47, pan, 0.27);
      air(t, 0.064, 1.28, 426, 4200, pan, 0.3, 0.00041, 930);
      strike(t + 0.016 * vary(), board, 1.01, level * 0.13, pan);
    }
  } else if (id === 'zipper') {
    contact(0, 0.38, 1.19, -0.45);
    rub(0.021, 0.41, 0.36, 0, 0.52, 700, 8600, 210);
    for (let i = 0; i < 54; i++) {
      const u = i / 53;
      const pan = u - 0.5;
      const t = 0.044 + 0.39 * (0.5 + Math.asin(2 * u - 1) / Math.PI) + random() * 0.00042;
      strike(t, casing, 1.28, 0.22 * vary(), pan, 0.14);
      air(t, 0.011, 0.27, 3000, 12000, pan, 0.17, 0.00019);
    }
    contact(0.438, 0.56, 1.13, 0.56);
    strike(0.473, metal, 1.26, 0.36, 0.44);
  }
}
