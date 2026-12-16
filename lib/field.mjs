// Short, dry recordings. Source files and licenses are listed in samples/field/CREDITS.md.
import { pcm, sample } from './samples.mjs';

export const fieldSounds = [
  ['felt', 'Fabric slide', 0.47, 0.19, 'A soft brush of cloth for dragging a panel.'],
  ['leaf', 'Paper flick', 0.39, 0.2, 'The rustle and crease of a turning page.'],
  ['press', 'Soft press', 0.18, 0.26, 'A mouse button depresses and springs back.'],
  ['ratchet', 'Scroll wheel', 0.22, 0.32, 'A short run of teeth on a mouse wheel.'],
  ['detent', 'Detent', 0.15, 0.24, 'A rounded switch clunk for a toggle or snap to grid.'],
  ['knock', 'Padded landing', 0.22, 0.26, 'A muted, low thud for dropping an item.'],
  ['clasp', 'Metal clasp', 0.26, 0.24, 'A firm metal strike followed by a latch catching.'],
].map(([id, title, duration, level, description]) => ({
  id, kind: 'effect', group: 'field', title, description, duration, level,
}));

export function fieldSound(id, seed = 1) {
  const cue = fieldSounds.find((s) => s.id === id);
  if (!cue) throw new Error(`Unknown field sound "${id}". Available: ${fieldSounds.map((s) => s.id).join(', ')}`);
  // Consecutive seeds alternate actual takes. Small speed and balance changes
  // keep repeated gestures distinct without shifting their onset or clip length.
  const source = sample('field/' + cue.id + (seed % 2 ? '1' : '2'));
  const frames = Math.round(cue.duration * 48000);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  const variation = Math.imul(seed, 0x9e3779b1) >>> 0;
  const speed = 0.975 + 0.05 * (variation & 255) / 255;
  const gain = 0.95 + 0.1 * ((variation >>> 8) & 255) / 255;
  const balance = ((variation >>> 16) / 65535 - 0.5) * 0.12;
  const sweep = id === 'felt' ? 0.58 : id === 'leaf' ? 0.36 : 0;
  for (let i = 0; i < frames; i++) {
    const pos = i * speed;
    const j = Math.floor(pos);
    if (j + 1 >= source.length) break;
    const x = gain * (source[j] + (pos - j) * (source[j + 1] - source[j]));
    const pan = balance + sweep * (pos / source.length - 0.5);
    left[i] = x * Math.sqrt(1 - pan);
    right[i] = x * Math.sqrt(1 + pan);
  }
  return pcm(left, right);
}
