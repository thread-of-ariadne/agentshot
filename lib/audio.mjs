// One local AAC mix for preview and export. Decode each sound once and mix in samples so
// a long recording with many clicks doesn't need one ffmpeg input and delay per click.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, isObject } from './util.mjs';
import { FRAMES } from './video-frames.mjs';

const RATE = 48000;
// Stereo float32. Bound the scratch buffer before reading audio or starting the renderer.
const MAX_BYTES = 256 * 1024 * 1024;
const FORMATS = { '.wav': 'wav', '.mp3': 'mp3', '.aac': 'aac', '.m4a': 'mov', '.ogg': 'ogg', '.opus': 'ogg', '.flac': 'flac' };

function source(src, label) {
  const format = typeof src === 'string' && FORMATS[path.extname(src).toLowerCase()];
  if (!format || /^[/\\]|[:\0]|(^|[/\\])\.\.([/\\]|$)/.test(src)) {
    throw new Error(`${label}.src must be a local path under public/ (${Object.keys(FORMATS).join(', ')}), got ${JSON.stringify(src)}`);
  }
  const root = fs.realpathSync(path.join(ROOT, 'public'));
  const input = path.join(root, src);
  if (!fs.existsSync(input)) throw new Error(`${label}.src "${src}" not found: add the audio file under public/`);
  const file = fs.realpathSync(input);
  const rel = path.relative(root, file);
  if (rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw new Error(`${label}.src "${src}" is outside public/`);
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw new Error(`${label}.src "${src}" must be a file under public/`);
  return { file, format, size: stat.size, mtime: stat.mtimeMs };
}

function number(value, name, fallback, max = Infinity) {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < 0 || value > max) {
    throw new Error(`${name} must be ${max === 1 ? 'between 0 and 1' : 'non-negative seconds'}, got ${JSON.stringify(value)}`);
  }
  return value;
}

// Match timeMap and metadata in the scene. A replay cues an effect again, a hold does not.
export function audioPlan(recipe, cap) {
  const { audio } = recipe;
  if (recipe.shot || audio === undefined || audio === false) return null;
  if (!isObject(audio)) throw new Error(`audio must be false or an object with music and/or effects, got ${JSON.stringify(audio)}`);
  if (audio.effects !== undefined && !Array.isArray(audio.effects)) throw new Error('audio.effects must be an array of {src, at, volume?}');
  let time = 0;
  const cuts = (recipe.cuts?.length ? recipe.cuts : [{ from: 0, to: cap.duration }]).map(({ from, to, speed = 1, hold = 0 }) => {
    if (![from, to, speed, hold].every(Number.isFinite) || to < from || speed <= 0 || hold < 0) {
      throw new Error(`audio needs a forward cut with positive speed and non-negative hold, got ${JSON.stringify({ from, to, speed, hold })}`);
    }
    const start = time;
    time += (to - from) / speed + hold;
    return { start, from, to, speed };
  });
  const fps = recipe.fps ?? 60;
  if (!Number.isFinite(fps) || fps <= 0) throw new Error(`audio needs a positive fps, got ${JSON.stringify(fps)}`);
  const frames = Math.max(1, Math.ceil((time + number(recipe.tail, 'tail', 0)) * fps));
  const samples = Math.round((frames / fps) * RATE);
  if (!Number.isSafeInteger(samples) || samples <= 0) throw new Error('audio needs a finite video length: check cuts, fps and tail');
  if (samples * 8 > MAX_BYTES) {
    throw new Error(`audio mix of ${frames / fps}s exceeds 256 MiB: shorten the video to at most ${Math.floor(MAX_BYTES / 8 / RATE)}s or set audio to false`);
  }

  const tracks = [];
  if (audio.music !== undefined) {
    const m = audio.music;
    if (!isObject(m)) throw new Error('audio.music must be an object with a local src');
    if (m.loop !== undefined && typeof m.loop !== 'boolean') throw new Error(`audio.music.loop must be true or false, got ${JSON.stringify(m.loop)}`);
    tracks.push({
      source: source(m.src, 'audio.music'), starts: [0], loop: m.loop ?? true,
      volume: number(m.volume, 'audio.music.volume', 0.25, 1),
      fadeIn: number(m.fadeIn, 'audio.music.fadeIn', 0.25) * RATE,
      fadeOut: number(m.fadeOut, 'audio.music.fadeOut', 0.5) * RATE,
    });
  }
  for (const [i, effect] of (audio.effects ?? []).entries()) {
    const name = `audio.effects[${i}]`;
    if (!isObject(effect)) throw new Error(`${name} must be an object with src and at`);
    if (effect.at !== 'clicks' && (!Number.isFinite(effect.at) || effect.at < 0)) {
      throw new Error(`${name}.at must be "clicks" or non-negative capture seconds, got ${JSON.stringify(effect.at)}`);
    }
    const times = effect.at === 'clicks' ? (cap.clicks ?? []).map((c) => c.t) : [effect.at];
    const starts = [];
    for (const c of cuts) {
      for (const t of times) {
        if (t >= c.from && t < c.to) starts.push(Math.round((c.start + (t - c.from) / c.speed) * RATE));
      }
    }
    tracks.push({ source: source(effect.src, name), starts, volume: number(effect.volume, name + '.volume', 0.65, 1) });
  }
  return { samples, tracks: tracks.filter((t) => t.starts.length && t.volume) };
}

function decode({ file, format }, samples) {
  // Pin the demuxer as well as the protocol. A playlist named song.wav must never fetch anything.
  const r = spawnSync('ffmpeg', [
    '-v', 'error', '-protocol_whitelist', 'file', '-f', format, '-i', file, '-map', '0:a:0',
    '-af', `aresample=${RATE},atrim=end_sample=${samples}`, '-ac', '2', '-f', 'f32le', 'pipe:1',
  ], { maxBuffer: samples * 8 + 65536, windowsHide: true });
  if (r.status !== 0 || !r.stdout.length) throw new Error(`cannot decode audio "${file}": ${r.error ?? (String(r.stderr).trim() || 'empty track')}`);
  return new Float32Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.byteLength / 4);
}

export function mixAudio(recipe, cap) {
  const plan = audioPlan(recipe, cap);
  if (!plan?.tracks.length) return null;
  const { samples, tracks } = plan;
  const key = crypto.createHash('sha256').update(JSON.stringify({ samples, tracks })).digest('hex');
  const dir = path.join(FRAMES, 'audio');
  const out = path.join(dir, `${key}.m4a`);
  if (fs.existsSync(out)) return out;

  const mix = new Float32Array(samples * 2);
  // Only keep one decoded source in memory at a time.
  const groups = new Map();
  for (const t of tracks) {
    if (!groups.has(t.source.file)) groups.set(t.source.file, []);
    groups.get(t.source.file).push(t);
  }
  for (const group of groups.values()) {
    const sound = decode(group[0].source, samples);
    for (const { starts, loop, volume, fadeIn, fadeOut } of group) {
      for (const start of starts) {
        const length = Math.min(samples - start, loop ? samples : sound.length / 2);
        for (let i = 0; i < length; i++) {
          const gain = volume * Math.min(1, fadeIn ? i / fadeIn : 1, fadeOut ? (length - 1 - i) / fadeOut : 1);
          const s = (i * 2) % sound.length;
          mix[2 * (start + i)] += sound[s] * gain;
          mix[2 * (start + i) + 1] += sound[s + 1] * gain;
        }
      }
    }
  }
  // Preserve relative levels when simultaneous effects would clip.
  let peak = 0;
  for (let i = 0; i < mix.length; i++) peak = Math.max(peak, Math.abs(mix[i]));
  if (peak > 0.98) for (let i = 0; i < mix.length; i++) mix[i] *= 0.98 / peak;

  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `${key}-${process.pid}.m4a`);
  try {
    const r = spawnSync('ffmpeg', [
      '-v', 'error', '-y', '-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', 'pipe:0',
      '-c:a', 'aac', '-b:a', '192k', '-movie_timescale', String(RATE), '-movflags', '+faststart', tmp,
    ], { input: Buffer.from(mix.buffer), windowsHide: true });
    if (r.status !== 0) throw new Error(`cannot encode AAC audio: ${r.error ?? r.stderr}`);
    fs.renameSync(tmp, out);
    return out;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
