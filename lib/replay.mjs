// Turn a click log into an editable browser scenario. Never replay actions on a live
// page here: an agent must check the viewport, targets and missing actions first.
import fs from 'node:fs';
import path from 'node:path';
import { CAPTURES, readJson, slug } from './util.mjs';

export function draftReplay(cap, opt) {
  const { width, height } = cap.viewport;
  const rect = opt.viewport === undefined ? [0, 0, width, height]
    : String(opt.viewport).split(',').map((field) => field.trim() ? Number(field) : NaN);
  const [x, y, w, h] = rect;
  if (rect.length !== 4 || !rect.every(Number.isInteger) || x < 0 || y < 0 || w < 1 || h < 1 || x + w > width || y + h > height) {
    throw new Error(`Invalid --viewport "${opt.viewport}". Use x,y,w,h inside ${width}×${height} in capture points`);
  }
  const scale = Number(opt.scale ?? 2);
  if (opt.scale === true || !Number.isFinite(scale) || scale < 1 || scale > 4) throw new Error(`Invalid --scale "${opt.scale}". Use 1 to 4`);
  const name = opt.name ?? slug(cap.name) + '-replay';
  if (typeof name !== 'string' || !/^[\p{L}\p{N}_-]+$/u.test(name) || name.toLowerCase() === cap.name.toLowerCase()) {
    throw new Error(`Invalid --name "${name}". Use a new capture name with letters, digits, _ or -`);
  }
  const from = Number(opt.from ?? 0);
  const to = Number(opt.to ?? cap.duration);
  if (opt.from === true || opt.to === true || !(from >= 0 && to > from && to <= cap.duration)) {
    throw new Error(`Invalid interval ${from}–${to}. Use 0 <= --from < --to <= ${cap.duration}`);
  }
  const point = (p) => [Math.round(p.x - x), Math.round(p.y - y)];
  const inside = ([a, b]) => a >= 0 && b >= 0 && a < w && b < h;
  const clicks = (cap.clicks ?? []).filter((c) => c.t >= from && c.t <= to);
  if (!clicks.length) throw new Error(`No logged clicks in "${cap.name}" from ${from} to ${to}. Use inspect or write a scenario by hand`);
  const sample = cap.pointer?.find((p) => p.t >= from && p.t < clicks[0].t - 0.1 && inside(point(p)));
  const pointerStart = sample ? point(sample) : [Math.floor(w / 2), Math.floor(h / 2)];
  const steps = [{ shot: 'start' }, { wait: 0.5 }];
  let prev = pointerStart;
  for (const [i, c] of clicks.entries()) {
    const click = point(c);
    if (!inside(click)) throw new Error(`Click at ${c.t}s (${c.x},${c.y}) outside --viewport ${rect}. Adjust --viewport or --from/--to`);
    const distance = Math.hypot(click[0] - prev[0], click[1] - prev[1]);
    const duration = +(0.28 + 0.42 * Math.min(1, distance / h)).toFixed(2);
    steps.push({ click, duration }, { wait: 0.8 }, { shot: 'step-' + (i + 1) });
    prev = click;
  }
  return { name, url: opt.url, device: 'desktop', viewport: { width: w, height: h }, scale, fps: 60,
    timing: 'step', frameFormat: 'png', pointerStart, steps };
}

export function replay(name, opt) {
  const file = path.join(CAPTURES, name, 'capture.json');
  if (!fs.existsSync(file)) throw new Error(`Unknown capture "${name}". See agentshot captures`);
  const sc = draftReplay(readJson(file), opt);
  if (fs.existsSync(path.join(CAPTURES, sc.name))) throw new Error(`Capture "${sc.name}" already exists. Choose a new --name`);
  const scenario = path.resolve(opt.out);
  fs.mkdirSync(path.dirname(scenario), { recursive: true });
  fs.writeFileSync(scenario, JSON.stringify(sc, null, 2) + '\n', { flag: 'wx' });
  return { scenario, name: sc.name, viewport: sc.viewport, scale: sc.scale, clicks: sc.steps.filter((s) => s.click).length,
    review: 'Draft only. Check CSS coordinates and actions. Add missing drags, keys, scrolling and waits before capture. Use timing "frame" for animations.' };
}
