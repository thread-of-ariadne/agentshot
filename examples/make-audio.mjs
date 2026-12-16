// Original two-bar loop and a soft switch sound for the example recipes.
// Synthesize once locally, so the repository doesn't have to carry binary media.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, done } from '../lib/util.mjs';

const dir = path.join(ROOT, 'public/audio/agentshot-demo');
fs.mkdirSync(dir, { recursive: true });
const rate = 48000;
const sine = (cycles) => Math.sin(2 * Math.PI * cycles);
const hz = (note) => 440 * 2 ** ((note - 69) / 12);
const env = (t, decay, attack = 0.006) => Math.min(1, t / attack) * Math.exp(-t / decay);
let seed = 85;
const noise = () => (seed = seed * 16807 % 2147483647) / 1073741824 - 1;

function write(name, duration, sample) {
  const count = Math.round(duration * rate);
  const wav = Buffer.alloc(44 + count * 2);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  [16, 1, 1, rate, rate * 2, 2, 16].forEach((value, i) => {
    const width = [4, 2, 2, 4, 4, 2, 2][i];
    wav.writeUIntLE(value, [16, 20, 22, 24, 28, 32, 34][i], width);
  });
  wav.write('data', 36);
  wav.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++) wav.writeInt16LE(32000 * Math.tanh(sample(i / rate)), 44 + i * 2);
  fs.writeFileSync(path.join(dir, name), wav);
}

write('tap.wav', 0.1, (t) => env(t, 0.012, 0.0008) * (0.6 * sine(t * 1060 - 1900 * t * t) + 0.22 * noise()));

const chords = [[38, 57, 61, 64, 66], [42, 57, 61, 64, 68], [35, 54, 57, 61, 62], [40, 56, 59, 62, 66]];
write('morning.wav', 4.8, (t) => {
  const beat = t / 0.6;
  const pulse = (beat % 1) * 0.6;
  const off = ((beat + 0.5) % 1) * 0.6;
  const bar = Math.floor(beat / 2);
  let s = 0.42 * env(pulse, 0.086, 0.002) * sine(pulse * 52 + 2.2 * (1 - Math.exp(-pulse * 54)));
  s += noise() * (0.07 * env(off, 0.027, 0.001) + (beat % 2 >= 1 ? 0.085 * env(pulse, 0.05) : 0));
  s += 0.29 * sine(hz(chords[bar][0]) * pulse) * env(pulse, 0.25, 0.022);
  // Overlap the previous chord across the loop boundary.
  for (let i = 0; i < 2; i++) {
    const notes = chords[(bar + 4 - i) % 4];
    const elapsed = (beat % 2 + i * 2) * 0.6;
    for (let j = 1; j <= 4; j++) {
      const dt = elapsed - [0, 0, 0.3, 0.45, 0.9][j];
      if (dt < 0) continue;
      const phase = dt * hz(notes[j]);
      s += 0.21 * env(dt, 0.31) * (sine(phase) + 0.22 * sine(phase * 2.003) + 0.08 * sine(phase * 3));
    }
  }
  return s;
});
done({ dir, files: ['morning.wav', 'tap.wav'] });
