// Screen recording of a window or screen (Windows: ffmpeg gdigrab, macOS: ScreenCaptureKit, see
// lib/platform) without the cursor; the mouse is logged alongside, and both are merged into a
// capture whose cursor, clicks and zooms are drawn by the renderer.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { os } from './platform/index.mjs';
import { CAPTURES, ROOT, ffprobe, sleep, writeJson, readJson } from './util.mjs';

const STATE = path.join(ROOT, '.recording');

export const listWindows = () => os.listWindows();
export const listScreens = () => os.listScreens();
export const region = (opt) => os.region(opt);

// Starts the recording + the mouse logger; resolves to a handle whose stop() builds the capture.
export async function begin(opt) {
  if (!opt.name) throw new Error('--name is required');
  const fps = Number(opt.fps ?? 30);
  if (opt.isolated && (os.name !== 'windows' || !opt.window || opt.screen !== undefined || opt['show-cursor'])) {
    throw new Error('--isolated requires a Windows --window recording without --screen or --show-cursor');
  }
  if (opt.isolated && (opt.fps === true || !Number.isFinite(fps) || fps < 1 || fps > 240)) {
    throw new Error(`Invalid --fps "${opt.fps}". Use 1 to 240 with --isolated`);
  }
  const r = region(opt);
  const outDir = path.join(CAPTURES, opt.name);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const video = path.join(outDir, 'screen.mp4');
  const mouseCsv = path.join(outDir, 'mouse.csv');

  const logger = os.startMouseLog(mouseCsv);
  let rec;
  try {
    rec = await os.startCapture(r, { fps, video, cursor: !!opt['show-cursor'] });
  } catch (e) {
    await logger.stop();
    throw e;
  }

  return {
    region: r,
    dir: outDir,
    wallStart: rec.startedAt(),
    async stop() {
      try {
        await rec.stop();
      } finally {
        await logger.stop();
      }
      return finish({ name: opt.name, fps, r, video, mouseCsv, videoStartMs: rec.startedAt(), outDir });
    },
  };
}

const seconds = (wallMs, t0) => +((wallMs - t0) / 1000).toFixed(3);

function finish({ name, fps, r, video, mouseCsv, videoStartMs, outDir }) {
  const info = ffprobe(video);
  const lines = fs.readFileSync(mouseCsv, 'utf8').trim().split(/\r?\n/);
  const logStart = Number(lines[0].split(',')[1]);
  const t0 = videoStartMs ?? logStart;
  const pointer = [];
  const clicks = [];
  let wasDown = false;
  let lastT = -1;
  for (const line of lines.slice(1)) {
    const [ms, x, y, down] = line.split(',').map(Number);
    const t = (logStart + ms - t0) / 1000;
    const isDown = down === 1;
    const p = { t: +t.toFixed(4), x: +(x - r.x).toFixed(1), y: +(y - r.y).toFixed(1), down: isDown };
    if (isDown && !wasDown) clicks.push({ t: p.t, x: p.x, y: p.y, kind: 'click' });
    // keep ~60 samples/s plus every button change
    if (t - lastT >= 1 / 60 || isDown !== wasDown) {
      pointer.push(p);
      lastT = t;
    }
    wasDown = isDown;
  }
  const capture = {
    name,
    source: 'record',
    device: 'desktop',
    window: r.title,
    // points; the video is scale times larger (2 on a Retina Mac, 1 on Windows)
    viewport: { width: Math.round(r.width), height: Math.round(r.height) },
    scale: r.scale ?? 1,
    fps,
    duration: +info.duration.toFixed(3),
    frames: [],
    video: path.basename(video),
    pointer: pointer.filter((p) => p.t >= -0.5 && p.t <= info.duration + 0.5),
    clicks: clicks.filter((c) => c.t >= 0 && c.t <= info.duration),
    shots: {},
    elements: {},
    // wall-clock ms of video t=0, to place events logged elsewhere (desktop scenario steps)
    wallStart: t0,
    region: { x: r.x, y: r.y },
  };
  // The recorder can learn the first frame's wall clock after launch. Use the same
  // final origin as the click log, never the time the agent requested a recording.
  const marks = path.join(outDir, 'marks.jsonl');
  const warnings = [];
  if (fs.existsSync(marks)) {
    const timeline = [];
    for (const line of fs.readFileSync(marks, 'utf8').trim().split(/\r?\n/)) {
      try {
        const { mark, wallMs } = JSON.parse(line);
        const start = seconds(wallMs, t0);
        if (start >= 0 && start < capture.duration) timeline.push({ kind: 'mark', mark, start, end: start });
        else warnings.push(`Skipped mark "${mark}" at ${start}s outside the ${capture.duration}s recording`);
      } catch {
        // An interrupted mark command must not lose the recording.
        warnings.push('Could not read a recording mark in marks.jsonl');
      }
    }
    if (timeline.length) capture.timeline = timeline.sort((a, b) => a.start - b.start);
  }
  writeJson(path.join(outDir, 'capture.json'), capture);
  return {
    name, window: r.title, duration: capture.duration, size: capture.viewport, clicks: capture.clicks.length, dir: outDir,
    ...(capture.timeline ? { timeline: capture.timeline } : {}),
    ...(warnings.length ? { warnings } : {}),
  };
}

export async function recordFor(opt) {
  const h = await begin(opt);
  await sleep(Number(opt.duration) * 1000);
  return h.stop();
}

// Detached recording: `record start` launches this module as a daemon that waits for
// `record stop` to drop a stop file.
export async function start(opt) {
  fs.mkdirSync(STATE, { recursive: true });
  const st = status();
  if (st.running) throw new Error(`already recording "${st.name}" (agentshot record stop)`);
  for (const f of ['stop', 'result.json', 'error.txt', 'recording.json']) fs.rmSync(path.join(STATE, f), { force: true });
  writeJson(path.join(STATE, 'session.json'), { ...opt, startedAt: new Date().toISOString() });
  const child = spawn(process.execPath, [path.join(ROOT, 'lib', 'record.mjs'), '--daemon'], {
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
    cwd: ROOT,
  });
  child.unref();
  fs.writeFileSync(path.join(STATE, 'pid'), String(child.pid));
  // wait until the daemon reports it is recording
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    if (fs.existsSync(path.join(STATE, 'error.txt'))) throw new Error(fs.readFileSync(path.join(STATE, 'error.txt'), 'utf8'));
    if (fs.existsSync(path.join(STATE, 'recording.json'))) return { recording: true, ...readJson(path.join(STATE, 'recording.json')) };
  }
  throw new Error('recorder did not start within 15s');
}

export function mark(label) {
  const wallMs = Date.now();
  if (typeof label !== 'string' || !label.trim() || /[\r\n]/.test(label)) {
    throw new Error('Give the mark a non-empty, single-line name, e.g. agentshot record mark "Show result"');
  }
  const s = status();
  if (!s.running) throw new Error('Nothing is recording. Use agentshot record start before adding a mark');
  if (!s.name) throw new Error('Recorder is starting. Wait for agentshot record start to finish before adding a mark');
  if (['stop', 'result.json', 'error.txt'].some((f) => fs.existsSync(path.join(STATE, f)))) {
    throw new Error('Recording is stopping. Add marks before agentshot record stop');
  }
  const mark = label.trim();
  // Each recording gets a fresh directory. Appending avoids rewriting other agents' marks.
  fs.appendFileSync(path.join(CAPTURES, s.name, 'marks.jsonl'), JSON.stringify({ mark, wallMs }) + '\n');
  return { name: s.name, mark, wallMs, ...(Number.isFinite(s.wallStart) ? { t: seconds(wallMs, s.wallStart) } : {}) };
}

export async function stop() {
  const resultFile = path.join(STATE, 'result.json');
  if (!status().running && !fs.existsSync(resultFile)) {
    const error = path.join(STATE, 'error.txt');
    throw new Error(fs.existsSync(error) ? fs.readFileSync(error, 'utf8') : 'nothing is recording');
  }
  fs.writeFileSync(path.join(STATE, 'stop'), '');
  for (let i = 0; i < 240; i++) {
    await sleep(250);
    if (fs.existsSync(path.join(STATE, 'error.txt'))) throw new Error(fs.readFileSync(path.join(STATE, 'error.txt'), 'utf8'));
    if (fs.existsSync(path.join(STATE, 'result.json'))) {
      const res = readJson(path.join(STATE, 'result.json'));
      for (const f of ['pid', 'session.json', 'recording.json', 'stop']) fs.rmSync(path.join(STATE, f), { force: true });
      return res;
    }
  }
  throw new Error('recorder did not finish within 60s');
}

export function status() {
  const pidFile = path.join(STATE, 'pid');
  if (!fs.existsSync(pidFile)) return { running: false };
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  let alive = false;
  try {
    process.kill(pid, 0);
    alive = true;
  } catch {}
  if (!alive) return { running: false };
  const s = fs.existsSync(path.join(STATE, 'recording.json')) ? readJson(path.join(STATE, 'recording.json')) : {};
  return { running: true, pid, ...s };
}

if (process.argv.includes('--daemon')) {
  try {
    const opt = readJson(path.join(STATE, 'session.json'));
    const h = await begin(opt);
    writeJson(path.join(STATE, 'recording.json'), { name: opt.name, window: h.region.title, region: h.region, startedAt: opt.startedAt, wallStart: h.wallStart });
    const limit = Date.now() + Number(opt.max ?? 600) * 1000;
    while (!fs.existsSync(path.join(STATE, 'stop')) && Date.now() < limit) await sleep(150);
    // Automatic timeouts also close the window for new marks before finalization.
    fs.writeFileSync(path.join(STATE, 'stop'), '');
    writeJson(path.join(STATE, 'result.json'), await h.stop());
  } catch (e) {
    fs.writeFileSync(path.join(STATE, 'error.txt'), e instanceof Error ? e.message : String(e));
  }
  process.exit(0);
}
