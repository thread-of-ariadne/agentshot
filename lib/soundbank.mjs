// The same deterministic take is used for preview, WAV download, CLI and rendering.
import fs from 'node:fs';
import path from 'node:path';
import { sounds, synthSound } from './sounds.mjs';

// Increment when the synthesis changes so cached AAC mixes don't retain older takes.
const version = 2;
const music = new Map();
const effects = new Map();

export function take(id, { seed = 1, bpm } = {}, kind) {
  const match = sounds.find((s) => s.id === id && (!kind || s.kind === kind));
  if (!match) {
    const ids = sounds.filter((s) => !kind || s.kind === kind).map((s) => s.id);
    throw new Error(`Unknown ${kind ?? 'sound'} "${id}". Choose ${ids.join(', ')}`);
  }
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error(`Invalid seed "${seed}". Use an integer from 0 to 4294967295`);
  if (bpm !== undefined) {
    if (match.kind !== 'music') throw new Error(`Effect "${id}" does not take bpm. Choose music or omit bpm`);
    if (!Number.isFinite(bpm) || bpm < 60 || bpm > 180) throw new Error(`Invalid bpm "${bpm}". Use 60 to 180`);
  }
  return { preset: id, seed, bpm: bpm ?? match.bpm, version };
}

export function parseTake(id, opt) {
  const numeric = (v) => v === undefined ? undefined : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return take(id, { seed: numeric(opt.seed), bpm: numeric(opt.bpm) });
}

export function wave(spec) {
  const recent = spec.bpm ? music : effects;
  const key = JSON.stringify(spec);
  const bytes = recent.get(key) ?? synthSound(spec.preset, spec);
  recent.delete(key);
  recent.set(key, bytes);
  if (recent.size > (spec.bpm ? 4 : 24)) recent.delete(recent.keys().next().value);
  return bytes;
}

export function soundCommand(pos, opt) {
  if (!pos.length && !Object.keys(opt).length) return { sounds };
  for (const key of Object.keys(opt)) {
    if (!['out', 'seed', 'bpm'].includes(key)) throw new Error(`Unknown --${key}. Use --out, --seed or --bpm`);
  }
  if (!pos.length && typeof opt.out === 'string' && opt.out.trim()) {
    if (opt.bpm !== undefined) throw new Error('Use --bpm with a single music preset. Library export uses each original tempo');
    if (path.extname(opt.out).toLowerCase() === '.wav') throw new Error('Choose a sound first, for example sounds coast --out coast.wav');
    return exportBank(path.resolve(opt.out), opt);
  }
  if (pos.length !== 1 || typeof opt.out !== 'string' || path.extname(opt.out).toLowerCase() !== '.wav') {
    throw new Error('Use agentshot sounds to list presets or agentshot sounds <id> --out <new.wav> [--seed 1] [--bpm 100]');
  }
  const spec = parseTake(pos[0], opt);
  const output = path.resolve(opt.out);
  if (fs.existsSync(output)) throw new Error(`"${output}" already exists. Choose a new --out file`);
  const data = wave(spec);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, data, { flag: 'wx' });
  return { output, src: 'synth:' + spec.preset, seed: spec.seed, bpm: spec.bpm, bytes: data.length };
}

function exportBank(directory, opt) {
  const requireNew = () => {
    if (fs.lstatSync(directory, { throwIfNoEntry: false })) throw new Error(`"${directory}" already exists. Use --out with a new directory`);
  };
  requireNew();
  const template = fs.readFileSync(new URL('./sound-gallery.html', import.meta.url), 'utf8');
  const parent = path.dirname(directory);
  fs.mkdirSync(parent, { recursive: true });
  const stage = fs.mkdtempSync(path.join(parent, '.agentshot-sounds-'));
  try {
    for (const folder of ['music', 'effects']) fs.mkdirSync(path.join(stage, folder));
    const bank = sounds.map((s) => {
      const spec = parseTake(s.id, opt);
      const data = wave(spec);
      const file = (s.kind === 'music' ? 'music/' : 'effects/') + s.id + '.wav';
      fs.writeFileSync(path.join(stage, file), data);
      return { ...s, seed: spec.seed, file, bytes: data.length, duration: (data.length - 44) / (48000 * 4) };
    });
    const html = template.replace('__SOUNDBANK__', () => JSON.stringify(bank).replaceAll('<', '\\u003c'));
    fs.writeFileSync(path.join(stage, 'index.html'), html);
    fs.writeFileSync(path.join(stage, 'sounds.json'), JSON.stringify(bank, null, 2) + '\n');
    requireNew();
    fs.renameSync(stage, directory);
    return { directory, index: path.join(directory, 'index.html'), manifest: path.join(directory, 'sounds.json'), count: bank.length };
  } catch (e) {
    fs.rmSync(stage, { recursive: true, force: true });
    throw e;
  }
}
