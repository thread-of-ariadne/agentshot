// 48 kHz stereo instruments, a shared delay and a damped feedback reverb. Every voice
// writes across the loop boundary, so releases from bar eight are audible on bar one.
const RATE = 48000;
const TAU = 2 * Math.PI;
const table = Float32Array.from({ length: 65536 }, (_, i) => Math.sin(i * TAU / 65536));
const sin = (cycles) => table[Math.floor(cycles * 65536) & 65535];
const hz = (note) => 440 * 2 ** ((note - 69) / 12);

// Use separate sequences for the arrangement and for noise samples. Tempo changes must
// not change which notes play, even when they change the number of drum samples.
function generator(seed) {
  let n = seed >>> 0;
  return () => {
    n = (n + 0x6d2b79f5) >>> 0;
    let x = Math.imul(n ^ (n >>> 15), n | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

export function studio(seconds, seed, beat) {
  const count = Math.round(seconds * RATE);
  const buffer = () => new Float32Array(count * 2);
  const drums = buffer();
  const dry = buffer();
  const wet = buffer();
  const duck = new Float32Array(count);
  const random = generator(seed);
  const hiss = generator(seed ^ 0x75bcd15);
  const drift = random();
  const color = 0.975 + 0.05 * random();

  // Equal-power placement. Negative starts are useful for pickups and reverse swells.
  function add(at, length, level, pan, send, attack, release, sample, drum = false) {
    const bus = drum ? drums : dry;
    const left = level * Math.sqrt(1 - pan);
    const right = level * Math.sqrt(1 + pan);
    const n = Math.round(length * RATE);
    let pos = (Math.round(at * RATE) % count + count) % count;
    for (let i = 0; i < n; i++) {
      if (pos >= count) {
        if (!beat) break;
        pos = 0;
      }
      const envelope = Math.min(1, i / (attack * RATE), (n - 1 - i) / (release * RATE));
      const v = sample(i / RATE) * envelope;
      const j = 2 * pos++;
      bus[j] += v * left;
      bus[j + 1] += v * right;
      wet[j] += v * left * send;
      wet[j + 1] += v * right * send;
    }
  }

  // A transient with an exponentially relaxing pitch, used for anything from a
  // membrane settling after the beater hits to a rising drop of water.
  function hit(at, from, to, length, level, pan = 0, send = 0.1, sweep = 0.02) {
    const p = (from - to) * sweep;
    add(at, length, level, pan, send, 0.0007, 0.006, (t) => {
      const phase = color * (to * t + p * (1 - Math.exp(-t / sweep)));
      return Math.exp(-4.6 * t / length) * (sin(phase) + 0.16 * sin(phase * 2.013));
    }, true);
  }

  // Noise between two moving one-pole filters. A long attack turns a brushed
  // transient into a swell. Separate layers can travel between the channels.
  function air(at, length, level, lo, hi, pan, send = 0.1, attack = 0.001, end = hi) {
    let low = 0;
    let high = 0;
    const k = (h) => 1 - Math.exp(-TAU * h / RATE);
    const a = k(lo);
    const b = k(hi);
    const slope = (k(end) - b) / length;
    add(at, length, level, pan, send, attack, 0.005, (t) => {
      const noise = 2 * hiss() - 1;
      low += a * (noise - low);
      high += (b + slope * t) * (noise - high);
      const env = t < attack ? t / attack : Math.exp(-5 * (t - attack) / (length - attack));
      return (high - low) * env;
    }, true);
  }

  function note(voice, at, midi, length, level, pan = 0, send = 0.28) {
    const f = hz(midi);
    const phase = random();
    const shimmer = 1.004 + random() * 0.004;
    const swell = voice === 'pad';
    const bass = voice === 'bass' || voice === 'wood';
    const attack = swell ? length * 0.29 : bass ? 0.009 : voice === 'lead' ? 0.022 : 0.003;
    const release = length * (swell ? 0.46 : bass ? 0.19 : 0.35);
    const decay = voice === 'lead' ? 0.65 : voice === 'keys' ? 2 : 3.8;
    add(at, length, level, pan, send, attack, release, (t) => {
      const x = t * f;
      if (swell) {
        const p = x + 0.032 * sin(0.52 * t + phase);
        const q = x * shimmer + phase;
        return 0.49 * sin(p) + 0.33 * sin(q) + 0.18 * sin(2 * p) + 0.1 * sin(3 * q) + 0.055 * sin(4 * p);
      }
      if (voice === 'bass') {
        return (0.95 - 0.36 * t / length) * (sin(x) + 0.33 * sin(x * 2) + 0.24 * sin(x * 3) * Math.exp(-10 * t));
      }
      const env = Math.exp(-decay * t / length);
      if (voice === 'wood') {
        const p = x + 0.042 * (1 - Math.exp(-35 * t));
        return env * (sin(p) + 0.49 * sin(2.002 * p) + 0.32 * sin(3.008 * p) + 0.18 * sin(5.03 * p) * Math.exp(-17 * t));
      }
      if (voice === 'pulse') {
        const q = x * shimmer - 0.08 * sin(0.39 * (at + t));
        const edge = 0.42 + 0.58 * Math.exp(-15 * t);
        return env * (0.76 * sin(x) + 0.31 * sin(q) + 0.37 * sin(2 * x) + edge *
          (0.33 * sin(3 * q) + 0.18 * sin(5 * x) + 0.11 * sin(7 * q) + 0.073 * sin(9 * x)));
      }
      if (voice === 'bell') {
        return env * (sin(x) + 0.32 * sin(2.005 * x) + env * (0.24 * sin(3.976 * x) + 0.15 * sin(6.31 * x)));
      }
      if (voice === 'keys' || voice === 'tape') {
        const wow = voice === 'tape' ? 0.00022 * f : 0.022;
        const p = x + wow * sin(0.74 * t + drift + at * 0.74) + 0.012 * sin(4.4 * t + phase);
        const tine = 0.16 * sin(5.018 * p) * Math.exp(-18 * t);
        return env * (sin(p + (0.058 * env + 0.083 * Math.exp(-21 * t)) * sin(2.002 * p)) + 0.21 * sin(2 * p) + tine);
      }
      if (voice === 'felt') {
        const p = x * 1.0018;
        return env * (0.6 * sin(x) + 0.4 * sin(p) + 0.44 * sin(2.001 * x) + env * (0.22 * sin(3.004 * p) + 0.08 * sin(5.03 * x)));
      }
      // Detuned pair with a bright attack, rolling off to a mellow sustained tone.
      const vibrato = voice === 'lead' ? 0.048 * sin(5.3 * t) * Math.min(1, t * 5) : 0;
      const p = x + vibrato;
      const q = shimmer * x + phase * 0.18 + vibrato;
      return env * (0.62 * sin(p) + 0.42 * sin(q) + 0.27 * sin(2 * q)
        + Math.exp(-6 * t) * (0.29 * sin(3 * p) + 0.17 * sin(4 * q) + 0.13 * sin(5 * p) + 0.09 * sin(7 * q)));
    });
  }

  function kick(at, level, depth) {
    hit(at, 205, 51, 0.44, level, 0, 0, 0.019);
    air(at, 0.028, 0.26 * level, 600, 8300, 0, 0.05);
    // Let sustained voices duck just before the drum, including the first kick
    // after a wrap. An instantaneous gain change clicks against long pad tails.
    const lead = Math.round(0.005 * RATE);
    for (let i = -lead; i < beat * 1.65 * RATE; i++) {
      const pos = (Math.round(at * RATE) + i + count) % count;
      const envelope = i < 0 ? 1 + i / lead : Math.exp(-i / (RATE * beat * 0.24));
      duck[pos] = Math.max(duck[pos], depth * envelope);
    }
  }

  function wav() {
    // Fold the final delay and reverb tails back into the intro. Run the last few
    // seconds through the filters first, so their state is continuous over the join.
    const lines = [1427, 1687, 1913, 2243].map((n) => new Float32Array(n));
    const damp = new Float32Array(4);
    const out = buffer();
    const delay = Math.round((beat ? beat * 0.75 : 0.057) * RATE);
    const dc = [0, 0];
    const warmup = beat ? Math.min(count, RATE * 3) : 0;
    let energy = 0;
    for (let i = -warmup; i < count; i++) {
      const frame = i < 0 ? i + count : i;
      const pos = frame * 2;
      const tick = i + warmup;
      for (let j = 0; j < 4; j++) {
        const line = lines[j];
        damp[j] += 0.48 * (line[tick % line.length] - damp[j]);
      }
      const [a, b, c, d] = damp;
      const mix = (a + b + c + d) * 0.5;
      for (let j = 0; j < 4; j++) {
        const line = lines[j];
        line[tick % line.length] = wet[pos + j % 2] + (beat ? 0.78 : 0.59) * (mix - damp[j]);
      }
      for (let ch = 0; ch < 2; ch++) {
        const n = pos + ch;
        const echo = beat || frame >= delay ? wet[2 * ((frame + count - delay) % count) + 1 - ch] : 0;
        const tail = ch ? b - d + c : a - c + d;
        const x = drums[n] + dry[n] * (1 - duck[frame]) + 0.37 * echo + 0.22 * tail;
        dc[ch] += 0.0026 * (x - dc[ch]);
        out[n] = x - dc[ch];
        if (i >= 0) energy += out[n] ** 2;
      }
    }
    const gain = (beat ? 0.195 : 0.13) / Math.max(0.001, Math.sqrt(energy / out.length));
    const data = Buffer.alloc(44 + 2 * out.length);
    data.write('RIFF');
    data.writeUInt32LE(data.length - 8, 4);
    data.write('WAVEfmt ', 8);
    data.writeUInt32LE(16, 16);
    data.writeUInt16LE(1, 20);
    data.writeUInt16LE(2, 22);
    data.writeUInt32LE(RATE, 24);
    data.writeUInt32LE(RATE * 4, 28);
    data.writeUInt16LE(4, 32);
    data.writeUInt16LE(16, 34);
    data.write('data', 36);
    data.writeUInt32LE(data.length - 44, 40);
    for (let i = 0; i < out.length; i++) {
      const fade = beat ? 1 : Math.min(1, (count - 1 - (i >> 1)) / (RATE * 0.018));
      const sample = (beat ? 0.83 : 0.61) * fade * Math.tanh(gain * out[i]);
      data.writeInt16LE(Math.round(32767 * sample), 44 + 2 * i);
    }
    return data;
  }

  return { random, hit, air, note, kick, add, wav };
}
