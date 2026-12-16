// Original stereo loops and interface cues. Metadata is available without rendering a sample.
import { studio } from './synth.mjs';
import { arrange } from './synth-music.mjs';
import { foley } from './synth-foley.mjs';
import { fieldSound, fieldSounds } from './field.mjs';
import { sessionSound, sessionSounds } from './session.mjs';

export const sounds = [
  ...sessionSounds,
  ...fieldSounds,
  ...[
    ['coast', 'Coast', 102, 'Chill electronica with glass mallets, muted keys and a broken beat.'],
    ['kinetic', 'Kinetic', 124, 'Bright house chords, a bouncing bass line and four on the floor.'],
    ['velvet', 'Velvet', 82, 'Swung lo-fi jazz with electric piano, upright bass and soft brushes.'],
    ['halo', 'Halo', 72, 'Beatless ambient swells with drifting bells and felt piano.'],
    ['arcade', 'Arcade', 112, 'Retro synthwave with octave bass, wide pads and a gated backbeat.'],
  ].map(([id, title, bpm, description]) => ({ id, kind: 'music', title, description, bpm, bars: 8 })),
  ...[
    ['tap', 'Tap', 0.1, 'A soft fingertip on glass.'],
    ['click', 'Click', 0.11, 'Two small mechanical contacts.'],
    ['switch', 'Switch', 0.16, 'A latch falling into place.'],
    ['key', 'Key', 0.18, 'A damped keycap and spring.'],
    ['snap', 'Snap', 0.23, 'A crisp snap with a short room tail.'],
    ['pop', 'Pop', 0.2, 'A rounded upward pop.'],
    ['bubble', 'Bubble', 0.36, 'A playful pair of bubbles.'],
    ['drop', 'Drop', 0.48, 'A small droplet with a resonant tail.'],
    ['hover', 'Hover', 0.28, 'A faint breath of air with a high overtone.'],
    ['open', 'Open', 0.43, 'A quick upward glide for a panel.'],
    ['close', 'Close', 0.4, 'A downward glide with a padded stop.'],
    ['swipe', 'Swipe', 0.38, 'A fast brush moving across the stereo field.'],
    ['whoosh', 'Whoosh', 0.86, 'A broad sweep with a low passing rush.'],
    ['rise', 'Rise', 1.65, 'A growing shimmer for a reveal.'],
    ['impact', 'Impact', 1.1, 'A deep cinematic hit that recedes into the room.'],
    ['chime', 'Chime', 1.32, 'A pair of bright glass tones.'],
    ['success', 'Success', 1.3, 'A rising three-note confirmation.'],
    ['error', 'Error', 0.6, 'Two descending muted tones.'],
    ['notify', 'Notify', 0.88, 'A mellow double knock.'],
    ['sparkle', 'Sparkle', 1.5, 'A scattered trail of tiny bells.'],
  ].map(([id, title, duration, description]) => ({ id, kind: 'effect', title, description, duration })),
  ...[
    ['shutter', 'Camera shutter', 0.79, 'Mirror slap, twin curtains and a short winding motor.'],
    ['page', 'Page turn', 0.76, 'A sheet of paper lifts, flexes and settles.'],
    ['mouse', 'Mouse button', 0.23, 'Close mechanical contact on press and release.'],
    ['typewriter', 'Typewriter', 0.69, 'Three brisk keystrokes with a metallic return.'],
    ['glass', 'Glass cascade', 1.55, 'A scattering of glass with softly beating overtones.'],
    ['wood', 'Wood knock', 0.48, 'Two warm taps on a hollow wooden surface.'],
    ['zipper', 'Zipper', 0.66, 'A run of teeth sliding across fabric.'],
  ].map(([id, title, duration, description]) => ({ id, kind: 'effect', title, description, duration, group: 'foley' })),
];

export function synthSound(id, { seed = 1, bpm } = {}) {
  const spec = sounds.find((s) => s.id === id);
  if (!spec) throw new Error(`Unknown sound "${id}". Available: ${sounds.map((s) => s.id).join(', ')}`);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error(`seed must be an integer from 0 to 4294967295, got ${seed}`);
  const music = spec.kind === 'music';
  if (!music && bpm !== undefined) throw new Error(`bpm applies only to music, remove bpm for "${id}"`);
  if (music && bpm !== undefined && (!Number.isFinite(bpm) || bpm < 60 || bpm > 180)) {
    throw new Error(`bpm must be between 60 and 180, got ${bpm}`);
  }
  const beat = music ? 60 / (bpm ?? spec.bpm) : 0;
  if (spec.group === 'session') return sessionSound(id, seed, bpm ?? spec.bpm);
  if (spec.group === 'field') return fieldSound(id, seed);
  const room = studio(music ? spec.bars * 4 * beat : spec.duration, seed, beat);
  if (music) arrange(room, id, beat, seed);
  else if (spec.group === 'foley') foley(room, id);
  else effect(room, id);
  return room.wav();
}

function effect({ hit, air, note, random }, id) {
  const pitch = (random() - 0.5) * 0.55;
  const knock = (at, freq, level, pan = 0) => {
    hit(at, freq * 1.24, freq, 0.048, level, pan, 0.16, 0.003);
    air(at, 0.032, level * 0.9, 1800, 10500, pan, 0.1, 0.0004);
  };
  switch (id) {
    case 'tap':
      hit(0, 1050, 582, 0.048, 0.47, 0, 0.1, 0.006);
      hit(0.002, 650, 301, 0.054, 0.39, 0, 0.08, 0.005);
      air(0, 0.026, 0.44, 500, 5300, -0.07);
      break;
    case 'click':
      knock(0, 2410, 0.5, -0.09);
      knock(0.018, 1620, 0.33, 0.12);
      break;
    case 'switch':
      knock(0, 1450, 0.48, -0.22);
      air(0.008, 0.06, 0.3, 900, 5200, 0.12);
      knock(0.045, 2150, 0.76, 0.2);
      hit(0.046, 520, 425, 0.075, 0.42);
      break;
    case 'key':
      knock(0, 850, 0.45);
      hit(0.004, 415, 257, 0.09, 0.5);
      knock(0.067, 1240, 0.21, 0.12);
      break;
    case 'snap':
      air(0, 0.115, 0.9, 1150, 13000, -0.18, 0.44);
      air(0.01, 0.12, 0.48, 760, 5500, 0.29, 0.52);
      hit(0.001, 1190, 720, 0.051, 0.25);
      break;
    case 'pop':
      hit(0, 265, 805, 0.16, 0.65, 0, 0.2, 0.039);
      break;
    case 'bubble':
      hit(0, 450, 960, 0.18, 0.54, -0.16, 0.23, 0.035);
      hit(0.094, 735, 1570, 0.21, 0.44, 0.27, 0.23, 0.04);
      break;
    case 'drop':
      hit(0, 670, 1510, 0.24, 0.5, 0, 0.6, 0.013);
      hit(0.021, 2140, 2260, 0.31, 0.15, 0.2, 0.44);
      break;
    case 'hover':
      air(0, 0.18, 0.24, 1100, 5400, -0.29, 0.18, 0.036, 3400);
      note('pad', 0, 81 + pitch, 0.18, 0.21, 0.22);
      break;
    case 'open':
      hit(0, 290, 830, 0.3, 0.39, -0.15, 0.29, 0.094);
      note('bell', 0.117, 81 + pitch, 0.29, 0.23, 0.18);
      break;
    case 'close':
      hit(0, 875, 360, 0.31, 0.43, 0.12, 0.28, 0.105);
      hit(0.152, 300, 240, 0.19, 0.15, -0.13);
      break;
    case 'swipe':
      air(0, 0.31, 0.77, 1200, 7800, -0.78, 0.23, 0.086, 2500);
      air(0.034, 0.32, 0.88, 1300, 5800, 0.82, 0.2, 0.13, 4200);
      break;
    case 'whoosh':
      air(0, 0.65, 0.88, 260, 730, -0.64, 0.43, 0.23, 4700);
      air(0.067, 0.73, 1, 90, 2800, 0.65, 0.48, 0.29, 740);
      hit(0.24, 155, 67, 0.44, 0.13, 0, 0.18, 0.13);
      break;
    case 'rise':
      air(0, 1.62, 1, 280, 400, -0.41, 0.33, 1.19, 12600);
      air(0, 1.61, 0.8, 320, 570, 0.53, 0.42, 1.22, 13600);
      [57, 64, 71, 76].forEach((m, i) => note('pad', 0.22 * i, m + pitch, 1.54 - 0.22 * i, 0.16, 0.3 * i - 0.42));
      break;
    case 'impact':
      hit(0, 191, 47, 0.92, 0.67, 0, 0.25, 0.042);
      air(0, 0.8, 0.72, 220, 5900, -0.4, 0.67);
      air(0.005, 0.69, 0.8, 460, 7500, 0.44, 0.55);
      break;
    case 'chime':
      note('bell', 0, 76 + pitch, 1.16, 0.35, -0.27, 0.4);
      note('bell', 0.13, 83 + pitch, 1.04, 0.25, 0.3, 0.42);
      break;
    case 'success':
      [69, 73, 76].forEach((m, i) => note('keys', i * 0.089, m + pitch, 0.46 + i * 0.23, 0.3, (i - 1) * 0.25));
      note('bell', 0.176, 88 + pitch, 0.55, 0.11, 0.3);
      break;
    case 'error':
      note('pluck', 0, 61 + pitch, 0.3, 0.27, 0.14);
      note('pluck', 0.138, 56 + pitch, 0.38, 0.34, -0.12);
      break;
    case 'notify':
      note('felt', 0, 71 + pitch, 0.51, 0.28, -0.11);
      note('felt', 0.143, 78 + pitch, 0.67, 0.32, 0.16);
      break;
    case 'sparkle':
      [76, 83, 88, 90, 95, 100, 95, 102].forEach((m, i) => {
        note('bell', i * 0.073 + random() * 0.027, m + pitch, 0.77, 0.32 - 0.036 * i, random() * 1.5 - 0.75, 0.63);
      });
      break;
  }
}
