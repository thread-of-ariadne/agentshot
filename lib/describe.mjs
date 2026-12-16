// What happens in a capture, as text an agent can plan with: when the screen changes and where,
// when it is still (a "state"), what text each state shows (OCR) and what text is new in it,
// plus clicks, pointer moves and scenario markers. Storyboards (lib/direct.mjs) anchor beats on
// these events instead of seconds read off contact sheets.
//
// Motion comes from a grey 320 px wide copy of the video at 10 fps: per frame, how many cells
// changed since the previous frame and their bounding box (in capture points). Cached next to the
// video as <video>.motion.json; OCR results are cached next to the extracted frames.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { bestLines, lineBox, ocrAvailable, ocrImages } from './ocr.mjs';
import { extractFrames, framesKey, probeVideo, FRAMES } from './video-frames.mjs';
import { CAPTURES, ffprobe, readJson, writeJson } from './util.mjs';

const RATE = 10; // motion samples per second
const GRID_W = 320;
const PIXEL = 14; // grey-level difference that counts as a change
const MIN_CELLS = 6; // fewer changed cells is noise (a blinking caret, a clock)

export function loadCapture(name) {
  const f = path.join(CAPTURES, name ?? '', 'capture.json');
  if (!fs.existsSync(f)) throw new Error(`no capture "${name}"; list them with: agentshot captures`);
  return { cap: readJson(f), dir: path.dirname(f) };
}

// Per motion sample: [t, changed fraction of the screen, x, y, w, h (capture points) or nothing].
export async function motion(cap, dir) {
  if (!cap.video) throw new Error(`capture "${cap.name}" has no video: describe works on screen recordings and imported videos`);
  const video = path.join(dir, cap.video);
  const cache = video + '.motion.json';
  const stamp = fs.statSync(video).mtimeMs;
  if (fs.existsSync(cache)) {
    const c = readJson(cache);
    if (c.stamp === stamp && c.version === 1) return c;
  }
  const info = ffprobe(video);
  const gw = GRID_W;
  const gh = Math.max(2, Math.round((info.height / info.width) * gw / 2) * 2);
  const size = gw * gh;
  const pts = cap.viewport.width / gw; // capture points per cell
  const samples = [];
  await new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-v', 'error', '-i', video, '-vf', `fps=${RATE},scale=${gw}:${gh},format=gray`, '-f', 'rawvideo', '-']);
    let prev = null;
    let buf = Buffer.alloc(0);
    let n = 0;
    p.stdout.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= size) {
        const cur = buf.subarray(0, size);
        if (prev) {
          let count = 0;
          let x0 = gw;
          let y0 = gh;
          let x1 = -1;
          let y1 = -1;
          for (let i = 0; i < size; i++) {
            if (Math.abs(cur[i] - prev[i]) > PIXEL) {
              count++;
              const x = i % gw;
              const y = (i / gw) | 0;
              if (x < x0) x0 = x;
              if (x > x1) x1 = x;
              if (y < y0) y0 = y;
              if (y > y1) y1 = y;
            }
          }
          const t = +(n / RATE).toFixed(2);
          samples.push(count >= MIN_CELLS ? [t, +(count / size).toFixed(5), ...[x0, y0, x1 - x0 + 1, y1 - y0 + 1].map((v) => Math.round(v * pts))] : [t, 0]);
        }
        prev = Buffer.from(cur);
        buf = buf.subarray(size);
        n++;
      }
    });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg motion scan failed: ${err.slice(0, 400)}`))));
  });
  const out = { version: 1, stamp, rate: RATE, samples };
  writeJson(cache, out);
  return out;
}

const r2 = (x) => +x.toFixed(2);
const union = (a, b) => {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a[0], b[0]);
  const y = Math.min(a[1], b[1]);
  return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y];
};

// Changes (runs of changing samples) and the still states between them. A sample at t covers the
// change from t - 0.1 to t. A change that replaces most of the screen at once is a "switch"
// (another app or page); one that keeps going for seconds is a "stream" (text being written,
// a progress bar, a video); anything else is an "update".
export function segment(m, duration) {
  const dt = 1 / m.rate;
  const changes = [];
  for (const s of m.samples) {
    if (!s[1]) continue;
    const box = s.slice(2, 6);
    const last = changes[changes.length - 1];
    if (last && s[0] - dt - last.end <= 0.35) {
      last.end = s[0];
      last.box = union(last.box, box);
      last.peak = Math.max(last.peak, s[1]);
      last.samples++;
    } else changes.push({ start: r2(s[0] - dt), end: s[0], box, peak: s[1], samples: 1 });
  }
  for (const c of changes) {
    const len = c.end - c.start;
    c.kind = c.peak >= 0.3 && len <= 1.5 ? 'switch' : len >= 2 ? 'stream' : 'update';
    c.peak = +c.peak.toFixed(3);
    c.end = r2(c.end);
  }
  const states = [];
  let from = 0;
  for (const c of changes) {
    if (c.start - from >= 0.3) states.push({ start: r2(from), end: r2(c.start) });
    from = c.end;
  }
  if (duration - from >= 0.3) states.push({ start: r2(from), end: r2(duration) });
  return { changes, states };
}

// OCR of one frame per still state (its middle), with the lines new against the state before.
// Lines are kept per state as [text, x, y, w, h] in capture points.
function readStates(cap, dir, states) {
  const video = path.join(dir, cap.video);
  const { times } = probeVideo(video);
  const scale = cap.scale ?? 1;
  const at = states.map((s) => (s.start + s.end) / 2);
  const idx = at.map((t) => {
    let lo = 0;
    while (lo + 1 < times.length && times[lo + 1] <= t) lo++;
    return lo;
  });
  const key = framesKey(cap.name, video);
  const fdir = extractFrames(video, key, [...new Set(idx)]);
  const results = ocrImages(idx.map((n) => path.join(fdir, `${n}.png`)));
  let prev = new Set();
  states.forEach((s, i) => {
    s.frame = results[i].file;
    const seen = new Map();
    for (const l of bestLines(results[i].lines)) {
      const k = l.text.trim().toLowerCase();
      if (!k || seen.has(k)) continue;
      const b = lineBox(l).map((v) => Math.round(v / scale));
      seen.set(k, [l.text.trim(), ...b]);
    }
    s.text = [...seen.values()];
    s.newText = s.text.filter((l) => !prev.has(l[0].toLowerCase())).map((l) => l[0]);
    prev = new Set(seen.keys());
  });
  return path.join(FRAMES, key);
}

// The capture as one time-ordered list of events, written to <capture>/describe.json.
export async function describe(name, opt = {}) {
  const { cap, dir } = loadCapture(name);
  const m = await motion(cap, dir);
  const { changes, states } = segment(m, cap.duration);
  const ocr = opt.ocr !== false && ocrAvailable();
  if (ocr) readStates(cap, dir, states);
  const events = [
    ...cap.clicks.map((c, i) => ({ t: r2(c.t), type: 'click', n: i + 1, at: [Math.round(c.x), Math.round(c.y)] })),
    ...(cap.timeline ?? []).filter((s) => s.kind === 'mark').map((s) => ({ t: s.start, type: 'mark', mark: s.mark })),
    ...(cap.timeline ?? []).filter((s) => s.kind === 'note' || s.note || s.beat).map((s) => ({ t: s.start, type: 'note', note: s.note ?? s.beat })),
    ...changes.map((c) => ({ t: c.start, type: c.kind, until: c.end, box: c.box, area: c.peak })),
    ...states.map((s) => ({ t: s.start, type: 'still', until: s.end, ...(ocr ? { newText: s.newText } : {}) })),
  ].sort((a, b) => a.t - b.t || (a.type === 'click' ? -1 : 1));
  const out = { capture: cap.name, viewport: cap.viewport, duration: cap.duration, ocr, events, states, changes };
  // a run without OCR never replaces one with it (OCR of a long recording takes a minute)
  const file = path.join(dir, 'describe.json');
  const kept = fs.existsSync(file) ? readJson(file) : null;
  if (ocr || !kept?.ocr || !fresh(file, dir)) writeJson(file, out);
  return out;
}

const fresh = (file, dir) => fs.existsSync(file) && fs.statSync(file).mtimeMs >= fs.statSync(path.join(dir, 'capture.json')).mtimeMs;

// describe.json if it is newer than the capture (and has the text when OCR is available), else a
// fresh describe.
export async function described(name, { allowFrames = false } = {}) {
  const { cap, dir } = loadCapture(name);
  // Recipe checks can work from capture metadata alone. Never cache this partial description.
  if (allowFrames && !cap.video && cap.frames?.length) return { cap, dir, ocr: false, changes: [], states: [] };
  const f = path.join(dir, 'describe.json');
  if (fresh(f, dir)) {
    const d = readJson(f);
    if (d.ocr || !ocrAvailable()) return { ...d, cap, dir };
  }
  return { ...(await describe(name)), cap, dir };
}

// A short text version for the CLI result: one line per event, new text abbreviated.
export function summary(d, { from = 0, to = Infinity } = {}) {
  const lines = [];
  for (const e of d.events) {
    if (e.t < from || e.t > to) continue;
    if (e.type === 'click') lines.push(`${e.t.toFixed(2)} click #${e.n} at ${e.at.join(',')}`);
    else if (e.type === 'mark') lines.push(`${e.t.toFixed(2)} mark ${e.mark}`);
    else if (e.type === 'note') lines.push(`${e.t.toFixed(2)} note ${e.note}`);
    else if (e.type === 'still') {
      const len = e.until - e.t;
      const text = (e.newText ?? []).slice(0, 4).map((s) => `"${s.slice(0, 50)}"`).join(', ');
      lines.push(`${e.t.toFixed(2)}-${e.until.toFixed(2)} still ${len.toFixed(1)}s${text ? ' new: ' + text : ''}${(e.newText?.length ?? 0) > 4 ? ` +${e.newText.length - 4}` : ''}`);
    } else lines.push(`${e.t.toFixed(2)}-${e.until.toFixed(2)} ${e.type} in ${e.box.join(',')}${e.type === 'switch' ? ` (${Math.round(e.area * 100)}% of screen)` : ''}`);
  }
  return lines;
}
