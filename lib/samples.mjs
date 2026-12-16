// The bundled instruments are short, pre-trimmed mono PCM16 takes. No decoder or network at playback.
import { readFileSync } from 'node:fs';

const loaded = new Map();

// Named by the internal scores, never a path from a recipe.
export function sample(name) {
  if (!loaded.has(name)) {
    const wav = readFileSync(new URL('./samples/' + name + '.wav', import.meta.url));
    if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 16) !== 'WAVEfmt ' ||
        wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(22) !== 1 || wav.readUInt32LE(24) !== 48000 ||
        wav.readUInt16LE(34) !== 16 || wav.toString('ascii', 36, 40) !== 'data' || wav.readUInt32LE(40) !== wav.length - 44) {
      throw new Error(`Invalid bundled sound "${name}". Restore the original 48 kHz mono PCM16 WAV`);
    }
    const data = new Float32Array((wav.length - 44) / 2);
    for (let i = 0; i < data.length; i++) data[i] = wav.readInt16LE(44 + 2 * i) / 32768;
    loaded.set(name, data);
  }
  return loaded.get(name);
}

export function pcm(left, right) {
  const size = left.length * 4;
  const data = Buffer.alloc(44 + size);
  data.write('RIFF');
  data.writeUInt32LE(36 + size, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(2, 22);
  data.writeUInt32LE(48000, 24);
  data.writeUInt32LE(192000, 28);
  data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(size, 40);
  const scale = (x) => Math.round(32767 * Math.max(-1, Math.min(1, x)));
  for (let i = 0; i < left.length; i++) {
    data.writeInt16LE(scale(left[i]), 44 + 4 * i);
    data.writeInt16LE(scale(right[i]), 46 + 4 * i);
  }
  return data;
}
