// One local AAC mix for preview and export. Decode each sound once and mix in samples so
// a long recording with many clicks doesn't need one ffmpeg input and delay per click.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, isObject } from './util.mjs';
import { FRAMES } from './video-frames.mjs';
import { take, wave } from './soundbank.mjs';
import { sounds } from './sounds.mjs';

const RATE = 48000;
// Stereo float32. Bound the scratch buffer before reading audio or starting the renderer.
const MAX_BYTES = 256 * 1024 * 1024;
const FORMATS = { '.wav': 'wav', '.mp3': 'mp3', '.aac': 'aac', '.m4a': 'mov', '.ogg': 'ogg', '.opus': 'ogg', '.flac': 'flac' };

function source({ src, seed, bpm }, label, kind) {
  if (typeof src === 'string' && src.startsWith('synth:')) return take(src.slice(6), { seed, bpm }, kind);
  if (seed !== undefined || bpm !== undefined) throw new Error(`${label}: seed and bpm require a synth: preset, got "${src}"`);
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

// Resolve anchors before applying cuts, so numbering survives a trim and repeats stay in sync.
function cueTimes(at, cap, name) {
  if (Number.isFinite(at) && at >= 0) return [at];
  const clicks = cap.clicks ?? [];
  if (at === 'clicks') return clicks.map((c) => c.t);
  if (typeof at === 'string' && /^click#\d+$/.test(at)) {
    const click = clicks[Number(at.slice(6)) - 1];
    if (click) return [click.t];
    throw new Error(`${name}.at "${at}" is missing. ${clicks.length ? 'Use click#1 through click#' + clicks.length : 'No clicks logged, use capture seconds'}`);
  }
  if (typeof at === 'string' && at.startsWith('mark:')) {
    const marks = (cap.timeline ?? []).filter((e) => e.kind === 'mark' && e.mark);
    const times = marks.filter((e) => e.mark === at.slice(5).trim()).map((e) => e.start);
    if (times.length) return times;
    const available = [...new Set(marks.map((e) => 'mark:' + e.mark))];
    throw new Error(`${name}.at "${at}" is missing. ${available.length ? 'Choose ' + available.join(', ') : 'Use capture seconds or add a mark with record mark'}`);
  }
  throw new Error(`${name}.at must be "clicks", "click#N", "mark:<name>" or non-negative capture seconds, got ${JSON.stringify(at)}`);
}

const presetLevel = (source, fallback) => sounds.find((s) => s.id === source.preset)?.level ?? fallback;

// Make a single cue lane in output time. A deliberate accent replaces nearby automatic
// clicks. For simultaneous accents, prefer the last one written in the recipe.
function focusCues(tracks, samples) {
  const music = tracks.filter((t) => t.loop !== undefined);
  const events = tracks.filter((t) => t.loop === undefined)
    .flatMap((t) => t.starts.map((start) => ({ t, start }))).sort((a, b) => a.start - b.start);
  const kept = [];
  for (const event of events) {
    const last = kept.at(-1);
    if (last && event.start - last.start < RATE * 0.12) {
      if (event.t.auto) continue;
      if (last.t.auto || event.start === last.start) kept.pop();
    }
    kept.push(event);
  }
  // A 15 ms release ends each remaining cue before the next one, including rapid replays.
  return music.concat(kept.map(({ t, start }, i) => ({
    source: t.source, volume: t.volume, starts: [start], limit: (kept[i + 1]?.start ?? samples) - start,
  })));
}

// Match timeMap and metadata in the scene. A replay cues an effect again, a hold does not.
export function audioPlan(recipe, cap) {
  const { audio } = recipe;
  if (recipe.shot || audio === undefined || audio === false) return null;
  if (!isObject(audio)) throw new Error(`audio must be false or an object with music and/or effects, got ${JSON.stringify(audio)}`);
  if (audio.focus !== undefined && typeof audio.focus !== 'boolean') throw new Error(`audio.focus must be true or false, got ${JSON.stringify(audio.focus)}`);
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
  if (audio.music !== undefined && audio.music !== false) {
    const m = audio.music;
    if (!isObject(m)) throw new Error('audio.music must be false or an object with a local or synth: src');
    if (m.loop !== undefined && typeof m.loop !== 'boolean') throw new Error(`audio.music.loop must be true or false, got ${JSON.stringify(m.loop)}`);
    const sound = source(m, 'audio.music', 'music');
    tracks.push({
      source: sound, starts: [0], loop: m.loop ?? true,
      duck: number(m.duck, 'audio.music.duck', 0, 1),
      volume: number(m.volume, 'audio.music.volume', presetLevel(sound, 0.25), 1),
      fadeIn: number(m.fadeIn, 'audio.music.fadeIn', 0.25) * RATE,
      fadeOut: number(m.fadeOut, 'audio.music.fadeOut', 0.5) * RATE,
    });
  }
  for (const [i, effect] of (audio.effects ?? []).entries()) {
    const name = `audio.effects[${i}]`;
    if (!isObject(effect)) throw new Error(`${name} must be an object with src and at`);
    const times = cueTimes(effect.at, cap, name);
    const sound = source(effect, name, 'effect');
    if (effect.vary !== undefined && (typeof effect.vary !== 'boolean' || (effect.vary && (!sound.preset || effect.at !== 'clicks')))) {
      throw new Error(`${name}.vary must be boolean. Use true only with synth: sounds at "clicks"`);
    }
    const volume = number(effect.volume, name + '.volume', presetLevel(sound, 0.65), 1);
    // Key by the original click so cutting or replaying a section preserves its performance.
    const variants = new Map();
    for (const c of cuts) {
      for (const [j, t] of times.entries()) {
        if (t < c.from || t >= c.to) continue;
        const n = effect.vary ? j % 5 : 0;
        if (!variants.has(n)) variants.set(n, []);
        variants.get(n).push(Math.round((c.start + (t - c.from) / c.speed) * RATE));
      }
    }
    for (const [n, starts] of variants) {
      tracks.push({ source: n ? { ...sound, seed: (sound.seed + n) >>> 0 } : sound, starts, volume,
        ...(audio.focus ? { auto: effect.at === 'clicks' } : {}) });
    }
  }
  const active = tracks.filter((t) => t.starts.length && t.volume);
  return { samples, tracks: audio.focus ? focusCues(active, samples) : active };
}

function decode(spec, samples) {
  const { file, format } = spec;
  if (spec.preset) {
    // The local synth already produces 48 kHz stereo PCM16 with a 44-byte WAV header.
    // Read it directly, avoiding one ffmpeg process per click variation.
    const wav = wave(spec);
    const pcm = new Float32Array(Math.min(samples * 2, (wav.length - 44) / 2));
    for (let i = 0; i < pcm.length; i++) pcm[i] = wav.readInt16LE(44 + 2 * i) / 32768;
    return pcm;
  }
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
  // A short, smooth dip underneath each cue. Combine overlapping dips by maximum
  // depth, so rapid typing never pumps the music down to silence.
  const depth = tracks.find((t) => t.duck)?.duck;
  const dip = depth ? new Float32Array(samples) : null;
  if (dip) for (const track of tracks) {
    if (track.loop !== undefined) continue;
    for (const start of track.starts) {
      const attack = RATE * 0.05, release = RATE * 0.3;
      for (let i = Math.max(0, start - attack); i < Math.min(start + release, samples); i++) {
        const k = (i - start) / (i < start ? attack : release);
        dip[i] = Math.max(dip[i], depth * 0.5 * (1 + Math.cos(Math.PI * k)));
      }
    }
  }
  // Only keep one decoded source in memory at a time.
  const groups = new Map();
  for (const t of tracks) {
    const id = JSON.stringify(t.source);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(t);
  }
  for (const group of groups.values()) {
    const sound = decode(group[0].source, samples);
    for (const { starts, loop, volume, fadeIn, fadeOut, duck, limit } of group) {
      for (const start of starts) {
        const length = Math.min(limit ?? samples - start, loop ? samples : sound.length / 2);
        const release = limit !== undefined && length === limit ? Math.min(length, RATE * 0.015) : fadeOut;
        for (let i = 0; i < length; i++) {
          const gain = volume * (duck ? 1 - dip[i] : 1)
            * Math.min(1, fadeIn ? i / fadeIn : 1, release ? (length - 1 - i) / release : 1);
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
