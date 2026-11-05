// Directing: a storyboard of beats becomes a recipe (cuts, crops, transitions, captions), and a
// recipe can be checked against editing rules before it is rendered.
//
// Four layers, each decided here so the agent only writes the top one:
//  - story: beats ("what should the viewer understand"), anchored on events of the capture
//    (a click on a text, a text appearing, a marker) instead of seconds;
//  - shot: for every beat the framing is chosen among wide (the app), medium (the action and its
//    result) and close (the action) by weighted editing idioms - start wide after a switch, keep
//    the target and the result in frame, text big enough to read, move the camera rarely and on
//    purpose (one move per beat part, arriving before the click), keep the eye where it was;
//  - camera: moves are glides between crops inside the fixed device frame;
//  - time: the approach to a click is kept short, waiting is cut out (the first moment of the
//    reaction stays, then a dissolve to the result), results are held for their reading time.
// Every choice is reported with its reason so the agent can override it per beat.
import fs from 'node:fs';
import path from 'node:path';
import { described } from './describe.mjs';
import { activity } from './frames.mjs';
import { bestLines, findText, lineBox, ocrAvailable, ocrImages } from './ocr.mjs';
import { os } from './platform/index.mjs';
import { ROOT, deepMerge, ffmpeg } from './util.mjs';

const SIZES = {
  '16:9': [1920, 1080],
  '16:10': [2400, 1500],
  '4:3': [2000, 1500],
  '1:1': [1080, 1080],
  '4:5': [1080, 1350],
  '9:16': [1080, 1920],
  '3:2': [2400, 1600],
};
const WINDOW_BAR = 0.026;
const BROWSER_BAR = 0.038;

const r2 = (x) => +x.toFixed(2);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// ---------- boxes ([x, y, w, h], capture points) ----------
const cx = (b) => b[0] + b[2] / 2;
const cy = (b) => b[1] + b[3] / 2;
const unionB = (a, b) => {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a[0], b[0]);
  const y = Math.min(a[1], b[1]);
  return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y];
};
const interArea = (a, b) =>
  Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
const iou = (a, b) => {
  const i = interArea(a, b);
  return i / (a[2] * a[3] + b[2] * b[3] - i || 1);
};
const inside = (box, frame, margin = 0) =>
  box[0] >= frame[0] + margin && box[1] >= frame[1] + margin && box[0] + box[2] <= frame[0] + frame[2] - margin && box[1] + box[3] <= frame[1] + frame[3] - margin;
const pad = (b, m) => [b[0] - m, b[1] - m, b[2] + 2 * m, b[3] + 2 * m];
const round = (b) => b.map((v) => Math.round(v));

// ---------- canvas: where the device and the captions go ----------
// The device is sized to fill the canvas below a caption band, so the crop aspect (the shape of
// every crop in the video) follows from the canvas size, the device chrome and the captions.
export function canvasPlan(recipe, captions) {
  const [W, H] = recipe.width && recipe.height ? [recipe.width, recipe.height] : (SIZES[recipe.size ?? '16:9'] ?? SIZES['16:9']);
  const S = Math.min(W, H);
  const p = recipe.padding ?? 0.07;
  const band = captions ? (W >= H ? 0.1 : 0.085) * H : p * H;
  const rw = W * (1 - 2 * p);
  const rh = H - band - p * H;
  const bar = recipe.device === 'browser' ? BROWSER_BAR : recipe.device === 'none' ? 0 : WINDOW_BAR;
  // screen aspect f with f * (1 + bar * f) = rw / rh (the bar's height is a share of the width)
  const target = rw / rh;
  const f = bar ? (-1 + Math.sqrt(1 + 4 * bar * target)) / (2 * bar) : target;
  return {
    W,
    H,
    S,
    padding: p,
    aspect: clamp(f, 0.5, 1.9),
    screenW: rw, // device screen width in output px when it fills the region
    position: [0.5, +((band + rh / 2) / H).toFixed(4)],
    captionAt: [0.5, +((band * (W >= H ? 0.22 : 0.18)) / H).toFixed(4)],
    captionSize: W >= H ? 0.04 : 0.042,
  };
}

// ---------- the capture as data ----------
function context(d, recipe, captions) {
  const { cap, dir } = d;
  const plan = canvasPlan(recipe, captions);
  const vw = cap.viewport.width;
  const vh = cap.viewport.height;
  // A whole-screen recording shows the taskbar: keep it out of every shot.
  const screenRec = /^screen\b/i.test(cap.window ?? '') || (cap.region && cap.region.x === 0 && cap.region.y === 0 && cap.source === 'record');
  const usable = screenRec && process.platform === 'win32' ? [0, 0, vw, Math.round(vh * 0.965)] : [0, 0, vw, vh];
  const scale = cap.scale ?? 1;
  // at most ~2.2x enlargement of the capture's pixels
  const minW = Math.min(usable[2], (plan.screenW / 2.2) / scale);
  const ocrCache = new Map();
  const linesOf = (state) => {
    if (!state?.frame || !ocrAvailable()) return [];
    if (!ocrCache.has(state.frame)) {
      const [r] = ocrImages([state.frame]);
      ocrCache.set(state.frame, r.lines.map((l) => ({ ...l, words: l.words.map((w) => [w[0] / scale, w[1] / scale, w[2] / scale, w[3] / scale, w[4]]) })));
    }
    return ocrCache.get(state.frame);
  };
  return { d, cap, dir, plan, vw, vh, usable, minW, linesOf, moves: activity(cap, dir).moves ?? [] };
}

const stateAt = (ctx, t) => {
  const ss = ctx.d.states;
  let best = null;
  for (const s of ss) {
    if (s.start <= t + 1e-6) best = s;
    else break;
  }
  return best;
};
const stateAfter = (ctx, t, minLen = 0) => ctx.d.states.find((s) => s.start >= t - 1e-6 && s.end - s.start >= minLen);
const changeAt = (ctx, t) => ctx.d.changes.find((c) => t > c.start && t < c.end);

// The text under a click: the OCR line (just those words if a query is given) in the state shown
// right before the click.
function textAtClick(ctx, click, query) {
  for (const st of [stateAt(ctx, click.t - 0.05), stateAt(ctx, click.t - 0.6)]) {
    const lines = ctx.linesOf(st);
    if (query) {
      const m = findTextNear(lines, query, click);
      if (m) return m;
      continue;
    }
    const hit = bestLines(lines).map((l) => ({ l, b: lineBox(l) })).filter(({ b }) => inside([click.x, click.y, 0, 0], pad(b, 8)));
    if (hit.length) return { text: hit[0].l.text, box: hit[0].b };
  }
  return null;
}

// Like findText, but among all matches the one the click falls on.
function findTextNear(lines, query, click) {
  const hits = lines
    .map((l) => findText([l], query))
    .filter((m) => m && inside([click.x, click.y, 0, 0], pad(m.box, 16)));
  return hits.sort((a, b) => b.score - a.score)[0] ?? null;
}

// ---------- anchors ----------
// number | "click" | "click#N" | "click:<text>" | "text:<text>" | "note:<name>" | "still" | "change"
function resolveAnchor(ctx, anchor, from, label) {
  const { cap, d } = ctx;
  const clicks = cap.clicks.map((c, i) => ({ ...c, n: i + 1 }));
  if (typeof anchor === 'number') return { t: anchor };
  if (typeof anchor !== 'string') throw new Error(`${label}: anchor must be a number (capture seconds) or a string like "click:Save", got ${JSON.stringify(anchor)}`);
  const after = clicks.filter((c) => c.t >= from - 1e-6);
  const near = () =>
    after.slice(0, 6).map((c) => `#${c.n} at ${r2(c.t)}s on "${(textAtClick(ctx, c)?.text ?? '?').slice(0, 40)}"`).join('; ') || 'none';
  if (anchor === 'click') {
    const c = after[0];
    if (!c) throw new Error(`${label}: no click after ${r2(from)}s`);
    return { t: c.t, click: c, box: textAtClick(ctx, c)?.box };
  }
  let m = /^click#(\d+)$/.exec(anchor);
  if (m) {
    const c = clicks[Number(m[1]) - 1];
    if (!c) throw new Error(`${label}: there is no click #${m[1]} (the capture has ${clicks.length})`);
    return { t: c.t, click: c, box: textAtClick(ctx, c)?.box };
  }
  m = /^click:(.+)$/.exec(anchor);
  if (m) {
    if (!d.ocr) throw new Error(`${label}: "click:<text>" needs OCR (Windows); use "click#N" instead`);
    for (const c of after) {
      const hit = textAtClick(ctx, c, m[1]);
      if (hit) return { t: c.t, click: c, box: hit.box, text: hit.text };
    }
    throw new Error(`${label}: no click on "${m[1]}" after ${r2(from)}s. Clicks after it: ${near()}`);
  }
  m = /^text:(.+)$/.exec(anchor);
  if (m) {
    if (!d.ocr) throw new Error(`${label}: "text:<text>" needs OCR (Windows)`);
    let best = null;
    for (const s of d.states) {
      if (s.start < from - 1e-6) continue;
      const hit = findText(ctx.linesOf(s), m[1]);
      if (hit) return { t: s.start, box: hit.box, state: s, text: hit.text };
      const loose = findText(ctx.linesOf(s), m[1], 0.5);
      if (loose && (!best || loose.score > best.score)) best = { ...loose, t: s.start };
    }
    throw new Error(`${label}: text "${m[1]}" does not appear after ${r2(from)}s${best ? `; closest: "${best.text}" at ${r2(best.t)}s` : ''}`);
  }
  m = /^note:(.+)$/.exec(anchor);
  if (m) {
    const n = (cap.timeline ?? []).find((s) => s.start >= from - 1e-6 && (s.note === m[1] || s.beat === m[1]));
    if (!n) throw new Error(`${label}: no note "${m[1]}" after ${r2(from)}s`);
    return { t: n.start };
  }
  if (anchor === 'still') {
    const s = stateAfter(ctx, from, 1);
    if (!s) throw new Error(`${label}: the screen is not still for 1 s after ${r2(from)}s`);
    return { t: s.start, state: s };
  }
  if (anchor === 'change') {
    const c = d.changes.find((c) => c.start >= from);
    if (!c) throw new Error(`${label}: nothing changes after ${r2(from)}s`);
    return { t: c.start };
  }
  throw new Error(`${label}: unknown anchor "${anchor}". Use a number (capture seconds), "click", "click#N", "click:<text>", "text:<text>", "note:<name>", "still" or "change"`);
}

const toBox = (ctx, target, label) => {
  if (Array.isArray(target) && target.length === 4) return target;
  if (typeof target === 'string' && target.startsWith('text=')) return { text: target.slice(5) };
  throw new Error(`${label}: a box is [x, y, w, h] in capture points or "text=<text on screen>", got ${JSON.stringify(target)}`);
};

// ---------- shots ----------
// A box widened to the frame aspect (at least minW wide), centred on the box, inside the usable area.
function fit(ctx, box, minW = ctx.minW) {
  const fa = ctx.plan.aspect;
  const [ux, uy, uw, uh] = ctx.usable;
  let w = Math.max(box[2], box[3] * fa, minW);
  w = Math.min(w, uw, uh * fa);
  const h = w / fa;
  const x = clamp(cx(box) - w / 2, ux, ux + uw - w);
  const y = clamp(cy(box) - h / 2, uy, uy + uh - h);
  return round([x, y, w, h]);
}

// output px per capture point for a crop
const kOf = (ctx, crop) => (ctx.plan.screenW / crop[2]) * 1;

// ---------- one beat: times ----------
function beatTimes(ctx, beat, i, cursor) {
  const label = `beat ${i + 1}${beat.name ? ` ("${beat.name}")` : ''}`;
  const anchor = beat.action ?? beat.at;
  if (anchor === undefined) throw new Error(`${label}: needs "action" (what happens: "click:<text>", "text:<text>", "click#N", a time...)`);
  const from = beat.after ?? cursor;
  const act = resolveAnchor(ctx, anchor, from, label);
  const A = act.t;
  const why = [];

  // the result: the screen settled after the reaction to the action (or an explicit "until")
  let S = A;
  let reaction = null;
  let untilBox = null;
  if (beat.until !== undefined) {
    const u = resolveAnchor(ctx, beat.until, A + 0.05, `${label} until`);
    S = u.t;
    untilBox = u.box ?? null;
  } else if (act.click) {
    reaction = ctx.d.changes.find((c) => c.start >= A - 0.15 && c.start <= A + 3);
    if (reaction) S = (stateAfter(ctx, reaction.end, 1) ?? stateAfter(ctx, reaction.end))?.start ?? reaction.end;
    else S = A + 0.3;
  }
  if (!reaction && act.click && S > A) reaction = ctx.d.changes.find((c) => c.start >= A - 0.15 && c.start < S);
  // everything that changed between the action and the result, for framing the result; a text
  // anchor's result is the change that made the text appear
  const arrival = act.click ? null : ctx.d.changes.filter((c) => c.end <= A + 0.06 && c.end >= A - 0.06).pop();
  const changed = ctx.d.changes.filter((c) => (c.end > A && c.start < S + 0.05) || c === arrival);
  const switched = changed.some((c) => c.kind === 'switch');
  // the screen before the action, to tell new text from old
  const before = act.click ? A - 0.05 : arrival ? arrival.start - 0.05 : A - 0.3;

  // the start: the cursor's approach to a click (kept short), or the moment a text appeared
  let B;
  if (act.click) {
    const mv = ctx.moves.find((m) => m.start < A && m.end >= A - 0.4);
    const lead = beat.lead ?? clamp(mv ? A - mv.start : 0.8, 0.7, 1.3);
    B = A - lead;
    if (!beat.lead && mv && A - mv.start > 1.3) why.push(`cursor approach trimmed to ${lead.toFixed(1)}s`);
  } else B = A + 0.05;
  B = Math.max(B, cursor + 0.05, 0);
  // never start a part in the middle of a change (it leaks the frames before it)
  // (a long stream - an animated background, a video - changes all the time; nothing to avoid)
  const c0 = changeAt(ctx, B);
  if (c0 && c0.end - c0.start < 2) B = c0.end + 0.05 < A - 0.25 ? c0.end + 0.05 : Math.max(cursor, c0.start - 0.05);

  // waiting: cut out, keeping the first moment of the reaction
  const wait = S - A;
  const maxWait = beat.maxWait ?? 1.5;
  let cutWait = false;
  let approachEnd = S;
  if (wait > maxWait && beat.wait !== 'keep') {
    cutWait = true;
    if (reaction?.kind === 'switch') approachEnd = Math.max(A + 0.15, reaction.start - 0.03);
    else {
      // end on a still moment shortly after the click
      const st = ctx.d.states.filter((s) => s.end > A + 0.25 && s.start < A + 1.5 && Math.min(s.end, A + 1.5) - Math.max(s.start, A + 0.25) >= 0.15).pop();
      approachEnd = st ? Math.min(st.end - 0.05, A + 1.5) : A + 0.4;
      if (changeAt(ctx, approachEnd)) approachEnd = A + 0.15;
    }
    why.push(`waiting ${wait.toFixed(1)}s cut out (dissolve to the result)`);
  }
  const resultState = stateAt(ctx, S + 0.06) ?? stateAfter(ctx, S);
  return { label, act, A, S, B, reaction, changed, switched, cutWait, approachEnd, resultState, untilBox, before, why };
}

// ---------- one beat: candidate framings ----------
function beatShots(ctx, bt, beat, prevSwitchBox) {
  const { act, changed, switched } = bt;
  const label = bt.label;
  // focus: what the action is about
  let F = act.box ?? null;
  if (act.click && (!F || F[2] * F[3] < 40 * 30)) {
    // an icon (send, close, a toggle): what it acts on is the text on the same row, such as the
    // message in an input next to a send button
    const k = act.click;
    F = F ?? [k.x - 20, k.y - 15, 40, 30];
    const row = bestLines(ctx.linesOf(stateAt(ctx, bt.A - 0.05)))
      .map((l) => lineBox(l))
      .filter((b) => Math.abs(cy(b) - k.y) < Math.max(24, b[3]) && Math.min(Math.abs(b[0] - k.x), Math.abs(b[0] + b[2] - k.x)) < 900);
    for (const b of row) F = unionB(F, b);
  }
  if (beat.focus) {
    const fb = toBox(ctx, beat.focus, `${label} focus`);
    F = fb.text ? (findText(ctx.linesOf(stateAt(ctx, bt.A)), fb.text)?.box ?? F) : fb;
  }
  // result: the new text on the settled screen, where the screen changed. After a switch the
  // whole screen changed, so only the new lines count (minus tab and task bars at the edges).
  const lines = bestLines(ctx.linesOf(bt.resultState)).map((l) => ({ text: l.text, box: lineBox(l) }));
  const prevTexts = new Set(bestLines(ctx.linesOf(stateAt(ctx, bt.before))).map((l) => l.text.trim().toLowerCase()));
  const [ux, uy, uw, uh] = ctx.usable;
  const fresh = lines.filter((l) => !prevTexts.has(l.text.trim().toLowerCase()) && l.box[1] > uy + uh * 0.06 && l.box[1] + l.box[3] < uy + uh * 0.94);
  let R0 = null;
  for (const c of changed) R0 = unionB(R0, c.box);
  const T = bt.untilBox ?? (act.click ? null : act.box);
  // When most of the screen changed (a switch, a page that re-rendered), the result is the block
  // of new lines that holds the anchor text, else the block with the most new text.
  if (switched || (R0 && R0[2] * R0[3] > 0.4 * uw * uh)) {
    const blocks = clusterLines(fresh);
    const pick = (T && blocks.find((b) => interArea(b.box, pad(T, 4)) > 0)) ?? blocks.sort((a, b) => b.chars - a.chars)[0];
    R0 = pick ? pick.box : null;
  }
  if (T) R0 = unionB(R0, T);
  if (!F) F = R0 ?? ctx.usable;
  if (!R0) R0 = F;
  // A long result (a whole answer) cannot be read in one frame: keep the part a readable frame
  // holds, from just above the anchor text (or from the top of the result).
  const R = bandLimit(ctx, clipTo(R0, ctx.usable), T ? T[1] : R0[1]);
  const resultLines = fresh.filter((l) => interArea(l.box, R) > 0.5 * l.box[2] * l.box[3]);
  // context: the app on screen (the last switch's area), else the usable screen
  const C = clipTo(switched ? ctx.usable : (prevSwitchBox ?? ctx.usable), ctx.usable);

  const shots = {};
  const show = beat.show;
  if (show && show !== 'auto') {
    // a forced framing for the whole beat
    const box =
      show === 'wide' ? C : (() => {
        const b = toBox(ctx, show, `${label} show`);
        if (!b.text) return b;
        const hit = findText(ctx.linesOf(bt.resultState), b.text) ?? findText(ctx.linesOf(stateAt(ctx, bt.A)), b.text);
        if (!hit) throw new Error(`${label}: show "text=${b.text}" is not on screen at ${r2(bt.A)}s`);
        return pad(hit.box, 40);
      })();
    shots.forced = fit(ctx, box, Math.max(ctx.minW, show === 'wide' ? 0 : ctx.minW));
  } else {
    shots.wide = fit(ctx, C);
    const mbox = pad(unionB(F, R), 30);
    shots.medium = fit(ctx, mbox);
    // close: the focus about a third of the frame wide
    shots.close = fit(ctx, F, Math.max(ctx.minW, F[2] * 3));
    // result: just the result, when it is away from the focus
    shots.result = fit(ctx, pad(R, 30));
    // drop near-duplicates (keep the first name)
    const names = Object.keys(shots);
    for (const [i, a] of names.entries()) {
      // (never the only one of the two that holds the target)
      for (const b of names.slice(i + 1)) if (shots[a] && shots[b] && iou(shots[a], shots[b]) > 0.8 && inside(F, shots[a], 4) === inside(F, shots[b], 4)) delete shots[b];
    }
  }
  const focusLines = ctx.linesOf(stateAt(ctx, act.click ? bt.A - 0.05 : bt.A + 0.05)).filter((l) => interArea(lineBox(l), F) > 0);
  const focusH = median(focusLines.map((l) => median(l.words.map((w) => w[3])))) ?? 12;
  const resultH = median(resultLines.map((l) => l.box[3])) ?? focusH;
  return { F, R, C, shots, resultLines, focusH, resultH, lines };
}

// Lines grouped into blocks: lines closer than ~3 line heights belong together.
function clusterLines(lines) {
  const blocks = [];
  for (const l of lines) {
    const near = (b) => interArea(pad(b.box, Math.max(24, l.box[3] * 2.5)), l.box) > 0;
    const hit = blocks.filter(near);
    const merged = { box: l.box, chars: l.text.length };
    for (const b of hit) {
      merged.box = unionB(merged.box, b.box);
      merged.chars += b.chars;
      blocks.splice(blocks.indexOf(b), 1);
    }
    blocks.push(merged);
  }
  return blocks;
}

// The widest crop whose text is still comfortable, and the slice of a result that fits in it.
const readableW = (ctx, textH) => clamp((ctx.plan.screenW * textH) / (ctx.plan.S * 0.02), ctx.minW, ctx.usable[2]);
function bandLimit(ctx, R, y0) {
  const w = clamp(R[2] + 60, ctx.minW, readableW(ctx, 13));
  const h = (w / ctx.plan.aspect) * 0.86;
  if (R[3] <= h) return R;
  const top = clamp(y0 - h * 0.12, R[1], R[1] + R[3] - h);
  return [R[0], top, R[2], h];
}

const clipTo = (b, u) => {
  const x = Math.max(b[0], u[0]);
  const y = Math.max(b[1], u[1]);
  return [x, y, Math.max(1, Math.min(b[0] + b[2], u[0] + u[2]) - x), Math.max(1, Math.min(b[1] + b[3], u[1] + u[3]) - y)];
};
function median(xs) {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2)] : null;
}

// ---------- idioms: the cost of a framing plan ----------
// A plan is [approach shot, shot at the action, result shot]. Weights are what an editor would
// give up first: readability and the target/result being in frame matter most, then
// establishing a new screen, then camera economy and eye trace.
const W_ = { centre: 1.5, targetOut: 100, resultOut: 40, textCut: 3, readable: 8, establish: 6, move: 1.5, fiddly: 3, close: 0.6, jump: 4, eye: 2 };

function planCost(ctx, info, plan, newSection, why) {
  const [s0, s1, s2] = plan.map((n) => info.shots[n]);
  let c = 0;
  // OCR word boxes are about the font size; ~2% of the short side reads comfortably on a phone
  const goodPx = ctx.plan.S * 0.02;
  if (!inside(info.F, s1, 4)) {
    c += W_.targetOut;
    why?.push('target out of frame');
  }
  const out = 1 - interArea(info.R, s2) / (info.R[2] * info.R[3] || 1);
  if (out > 0.02) {
    c += W_.resultOut * out;
    why?.push(`${Math.round(out * 100)}% of the result out of frame`);
  }
  const cut = info.resultLines.filter((l) => {
    const a = interArea(l.box, s2) / (l.box[2] * l.box[3] || 1);
    return a > 0.1 && a < 0.9;
  }).length;
  c += W_.textCut * Math.min(cut, 6);
  for (const [shot, h, what] of [
    [s1, info.focusH, 'target'],
    [s2, info.resultH, 'result'],
  ]) {
    const px = h * kOf(ctx, shot);
    if (px < goodPx) {
      c += W_.readable * ((goodPx - px) / goodPx) * 2;
      if (px < goodPx * 0.7) why?.push(`${what} text ${px.toFixed(0)}px is small`);
    }
  }
  if (newSection && plan[0] !== 'wide' && info.shots.wide) {
    c += W_.establish;
    why?.push('new screen not shown wide first');
  }
  // a change of framing costs a camera move, except where the screen was replaced or the wait cut
  // out anyway: there the result is framed afresh
  for (const [a, b, free] of [
    [s0, s1, false],
    [s1, s2, info.resultCut],
  ]) {
    if (a === b || free) continue;
    c += W_.move;
    if (iou(a, b) > 0.6) c += W_.fiddly;
  }
  // the result sits near the middle of its frame, not against an edge with empty space opposite
  const off = Math.hypot((cx(info.R) - cx(s2)) / s2[2], (cy(info.R) - cy(s2)) / s2[3]);
  if (off > 0.15) {
    c += W_.centre * (off - 0.15) * 4;
    if (off > 0.3) why?.push('result off centre');
  }
  for (const n of plan) if (n === 'close') c += W_.close / 3;
  return c;
}

function joinCost(ctx, prev, cur, sameSection) {
  if (!prev) return 0;
  const a = prev.crop;
  const b = cur.s0;
  if (sameSection) {
    if (iou(a, b) > 0.85) return 0;
    const d = Math.hypot(cx(a) - cx(b), cy(a) - cy(b)) / a[2];
    return 1 + 2 * Math.max(0, d - 1);
  }
  // across a dissolve the eye looks for the next thing where the last one was
  const pa = [(cx(prev.focus) - a[0]) / a[2], (cy(prev.focus) - a[1]) / a[3]];
  const pb = [(cx(cur.F) - b[0]) / b[2], (cy(cur.F) - b[1]) / b[3]];
  return W_.eye * Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
}

// ---------- reading time ----------
// Captions are read in full (subtitle speed, ~15 chars/s); results on screen are skimmed.
export const captionTime = (text) => 0.8 + String(text).length / 15;
const skimTime = (lines) => clamp(1.2 + lines.reduce((n, l) => n + l.text.length, 0) / 30, 1.8, 6);

// ---------- build ----------
export async function buildStoryboard(sb, opt = {}) {
  if (!sb.capture) throw new Error('storyboard needs "capture"');
  if (!Array.isArray(sb.beats) || !sb.beats.length) throw new Error('storyboard needs "beats": [{ "action": "click:<text>", "caption": "..." }, ...]');
  const style = sb.style ?? {};
  const base = deepMerge(style, { size: sb.size ?? style.size, width: sb.width ?? style.width, height: sb.height ?? style.height, device: style.device ?? 'window', padding: style.padding });
  const d = await described(sb.capture);
  const captions = sb.beats.some((b) => b.caption);
  const ctx = context(d, base, captions);

  // 1. times
  const times = [];
  let cursor = 0;
  for (const [i, beat] of sb.beats.entries()) {
    const bt = beatTimes(ctx, beat, i, cursor);
    times.push(bt);
    cursor = bt.S;
  }
  // 2. framing candidates (the app area carries over until the next switch)
  let lastSwitch = null;
  const infos = times.map((bt, i) => {
    const sw = [...ctx.d.changes].reverse().find((c) => c.kind === 'switch' && c.start < bt.A && c.start >= (i ? times[i - 1].A : 0));
    const newSection = i === 0 || !!sw;
    if (sw) lastSwitch = clipTo(sw.box, ctx.usable);
    const info = beatShots(ctx, bt, sb.beats[i], lastSwitch);
    if (bt.switched) lastSwitch = ctx.usable;
    return { ...info, newSection, resultCut: bt.switched || bt.cutWait };
  });
  // 3. choose plans with dynamic programming over beats
  const plansOf = (info) => {
    const names = Object.keys(info.shots);
    const out = [];
    for (const a of names) for (const b of names) for (const c of names) out.push([a, b, c]);
    return out;
  };
  const table = infos.map((info, i) =>
    plansOf(info).map((plan) => ({ plan, own: planCost(ctx, info, plan, info.newSection), s0: info.shots[plan[0]], crop: info.shots[plan[2]], F: info.F, focus: info.F })),
  );
  // AGENTSHOT_DEBUG_DIRECT=1 prints the best plans of every beat with their costs (for tuning weights)
  if (process.env.AGENTSHOT_DEBUG_DIRECT) {
    table.forEach((row, i) => {
      const info = infos[i];
      console.error(`beat ${i + 1} F=${info.F} R=${info.R} focusH=${info.focusH} resultH=${info.resultH} lines=${info.resultLines.length}`, JSON.stringify(info.shots));
      for (const p of [...row].sort((a, b) => a.own - b.own).slice(0, 6)) {
        const why = [];
        planCost(ctx, info, p.plan, info.newSection, why);
        console.error('  ', p.plan.join('>'), p.own.toFixed(2), why.join('; '));
      }
    });
  }
  const best = table.map((row) => row.map(() => ({ cost: Infinity, from: -1 })));
  table[0].forEach((p, j) => (best[0][j] = { cost: p.own, from: -1 }));
  for (let i = 1; i < table.length; i++) {
    table[i].forEach((p, j) => {
      table[i - 1].forEach((q, k) => {
        const cost = best[i - 1][k].cost + p.own + joinCost(ctx, q, p, !infos[i].newSection);
        if (cost < best[i][j].cost) best[i][j] = { cost, from: k };
      });
    });
  }
  let j = best[best.length - 1].reduce((bi, v, k, arr) => (v.cost < arr[bi].cost ? k : bi), 0);
  const chosen = [];
  for (let i = table.length - 1; i >= 0; i--) {
    chosen[i] = table[i][j];
    j = best[i][j].from;
  }

  // 4. cuts, captions, highlights
  const cuts = [];
  const annotations = [];
  const report = [];
  let prevCrop = null;
  for (const [i, beat] of sb.beats.entries()) {
    const bt = times[i];
    const info = infos[i];
    const plan = chosen[i].plan;
    const [s0, s1, s2] = plan.map((n) => info.shots[n]);
    const why = [...bt.why];
    planCost(ctx, info, plan, info.newSection, why);
    if (info.newSection && plan[0] === 'wide' && plan[1] !== 'wide') why.push('new screen: wide first, then closer');
    const parts = [];
    const name = beat.name ?? `beat ${i + 1}`;
    // approach (+ the action)
    const approachEnd = bt.cutWait ? bt.approachEnd : bt.S + 0.05;
    if (s0 !== s1 && bt.A - bt.B > 0.75) {
      const m = Math.max(bt.B + 0.3, bt.A - 0.85);
      parts.push({ from: bt.B, to: m, crop: s0 });
      parts.push({ from: m, to: Math.max(m + 0.1, approachEnd), crop: s1, transition: 'glide', transitionDuration: r2(Math.max(0.35, Math.min(0.7, bt.A - 0.1 - m))) });
    } else if (s0 !== s1) {
      // too little source before the action to show the wide shot: hold its first frame a moment
      parts.push({ from: bt.B, to: bt.B + 0.03, crop: s0, hold: 0.8 });
      parts.push({ from: bt.B + 0.03, to: Math.max(bt.B + 0.13, approachEnd), crop: s1, transition: 'glide', transitionDuration: 0.7 });
    } else parts.push({ from: bt.B, to: Math.max(bt.B + 0.1, approachEnd), crop: s0 });
    // result
    const resultLines = info.resultLines.filter((l) => interArea(l.box, s2) > 0.5 * l.box[2] * l.box[3]);
    const read = beat.hold ?? skimTime(resultLines);
    const stEnd = bt.resultState ? bt.resultState.end - 0.05 : bt.S + read;
    // freeze where the source ends, or where the pointer starts wandering off
    let realEnd = Math.min(bt.S + read, stEnd);
    const p0 = pointerAt(ctx.cap, bt.S);
    if (p0) {
      const off = ctx.cap.pointer.find((q) => q.t > bt.S + 0.3 && q.t < realEnd && Math.hypot(q.x - p0.x, q.y - p0.y) > 80);
      if (off) realEnd = Math.max(bt.S + 0.3, off.t);
    }
    realEnd = Math.max(realEnd, bt.S + 0.3);
    let hold = Math.max(0, bt.S + read - realEnd);
    if (bt.cutWait) {
      parts.push({ from: bt.S + 0.05, to: realEnd, crop: s2, transition: 'fade', transitionDuration: 0.45 });
    } else if (s2 !== parts[parts.length - 1].crop) {
      // the result is elsewhere: glide there as it appears
      const last = parts[parts.length - 1];
      const at = clamp(bt.reaction ? bt.reaction.start : bt.A + 0.2, last.from + 0.2, bt.S);
      last.to = at;
      parts.push({ from: at, to: realEnd, crop: s2, transition: 'glide', transitionDuration: r2(clamp(bt.S + 0.3 - at, 0.4, 0.8)) });
    } else parts[parts.length - 1].to = realEnd;
    // the caption must be readable too
    const outLen = () => parts.reduce((n, p) => n + (p.to - p.from) + (p.hold ?? 0), 0) + hold;
    if (beat.caption && outLen() < captionTime(beat.caption)) hold += captionTime(beat.caption) - outLen();
    if (outLen() < 1.2) hold += 1.2 - outLen();
    // a slow push-in while a result is held for a while
    const last = parts[parts.length - 1];
    const lastLen = last.to - last.from + hold;
    if (beat.push !== false && lastLen >= 3.5 && !last.transition) {
      const split = last.from + 0.4;
      if (last.to - split > 0.2) {
        const target = pushIn(s2, info.R, 0.93);
        parts.push({ from: split, to: last.to, crop: target, transition: 'glide', transitionDuration: r2(last.to - split + hold) });
        last.to = split;
        why.push('slow push-in on a long hold');
      }
    }
    if (hold > 0.05) {
      parts[parts.length - 1].hold = r2(hold);
      why.push(`held ${hold.toFixed(1)}s for reading`);
    }
    // entering the beat
    if (prevCrop) {
      const first = parts[0];
      if (!first.transition) {
        if (info.newSection) Object.assign(first, { transition: 'fade', transitionDuration: 0.5 });
        else if (iou(prevCrop, first.crop) > 0.85) Object.assign(first, { transition: 'fade', transitionDuration: 0.3 });
        else Object.assign(first, { transition: 'glide', transitionDuration: 0.6 });
      }
    }
    if (beat.transition && beat.transition !== 'auto') {
      if (beat.transition === 'cut') delete parts[0].transition;
      else parts[0].transition = beat.transition;
    }
    parts.forEach((p, k) => {
      const cut = { from: r2(p.from), to: r2(p.to), name: k ? `${name} ${k + 1}` : name, crop: round(p.crop) };
      if (p.transition && (cuts.length || k)) Object.assign(cut, { transition: p.transition, transitionDuration: p.transitionDuration });
      if (p.speed) cut.speed = p.speed;
      if (p.hold) cut.hold = p.hold;
      cuts.push(cut);
    });
    prevCrop = parts[parts.length - 1].crop;
    // the same caption on consecutive beats stays up across them
    const prevCaption = annotations.findLast((a) => a.type === 'text');
    if (beat.caption && prevCaption && prevCaption.text === beat.caption && sb.beats[i - 1]?.caption === beat.caption) prevCaption.end = r2(realEnd);
    else if (beat.caption) {
      annotations.push({ type: 'text', text: beat.caption, at: ctx.plan.captionAt, size: ctx.plan.captionSize, align: 'center', maxWidth: 0.9, start: r2(bt.B), end: r2(realEnd), ...(sb.captionStyle ?? {}) });
    }
    if (bt.act.click && bt.act.box && beat.highlight !== false) {
      annotations.push({ type: 'outline', target: round(bt.act.box), pad: 6, start: r2(Math.max(bt.B, bt.A - 0.7)), end: r2(bt.A + 0.25) });
    }
    report.push({
      beat: name,
      action: r2(bt.A),
      ...(bt.act.text ? { on: bt.act.text } : {}),
      result: r2(bt.S),
      source: [r2(bt.B), r2(realEnd)],
      shots: [...new Set(parts.map((p) => plan.find((n) => info.shots[n] === p.crop) ?? 'push-in'))],
      why,
    });
  }

  const recipe = {
    name: sb.name,
    product: sb.product,
    capture: sb.capture,
    ...style,
    size: base.size ?? (base.width ? undefined : '16:9'),
    device: base.device,
    padding: ctx.plan.padding,
    position: ctx.plan.position,
    crop: cuts[0].crop,
    cuts,
    annotations: [...annotations, ...(sb.annotations ?? [])],
    tail: style.tail ?? 0,
  };
  for (const k of Object.keys(recipe)) if (recipe[k] === undefined) delete recipe[k];
  const duration = r2(cuts.reduce((n, c) => n + (c.to - c.from) / (c.speed ?? 1) + (c.hold ?? 0), 0));
  return { recipe, beats: report, duration };
}

function pushIn(crop, R, f) {
  const w = crop[2] * f;
  const h = crop[3] * f;
  const x = clamp(cx(R) - w / 2, crop[0], crop[0] + crop[2] - w);
  const y = clamp(cy(R) - h / 2, crop[1], crop[1] + crop[3] - h);
  return round([x, y, w, h]);
}

function pointerAt(cap, t) {
  const p = cap.pointer ?? [];
  if (!p.length) return null;
  let q = p[0];
  for (const s of p) {
    if (s.t <= t) q = s;
    else break;
  }
  return q;
}

// ---------- check ----------
const fitCrop = (crop, aspect, cap) => {
  let [x, y, w, h] = crop;
  if (w / h < aspect) {
    const nw = h * aspect;
    x -= (nw - w) / 2;
    w = nw;
  } else {
    const nh = w / aspect;
    y -= (nh - h) / 2;
    h = nh;
  }
  x = clamp(x, 0, Math.max(0, cap.viewport.width - w));
  y = clamp(y, 0, Math.max(0, cap.viewport.height - h));
  return [x, y, w, h];
};

// Editing rules a recipe should meet; each issue names the cut and what to change.
export async function checkRecipe(recipe) {
  const d = await described(recipe.capture);
  const { cap } = d;
  const ctx = context(d, recipe, false);
  const base = recipe.crop ?? recipe.cuts?.find((c) => c.crop)?.crop;
  const view = (c) => (c?.crop ?? base ? fitCrop(c.crop ?? base, base[2] / base[3], cap) : [0, 0, cap.viewport.width, cap.viewport.height]);
  const cuts = recipe.cuts?.length ? recipe.cuts : [{ from: 0, to: cap.duration }];
  const issues = [];
  const add = (severity, kind, cut, message, fix) => issues.push({ severity, kind, ...(cut ? { cut } : {}), message, ...(fix ? { fix } : {}) });
  // output timeline
  let t = 0;
  const out = cuts.map((c) => {
    const len = (c.to - c.from) / (c.speed ?? 1) + (c.hold ?? 0);
    const o = { ...c, outStart: t, outEnd: t + len, view: view(c) };
    t += len;
    return o;
  });
  const total = t;
  const nameOf = (c, i) => c.name ?? `#${i + 1}`;
  // shots: runs of cuts that continue in time (a camera move inside one take)
  const shots = [];
  out.forEach((c, i) => {
    const prev = out[i - 1];
    if (prev && Math.abs(c.from - prev.to) < 0.02) shots[shots.length - 1].cuts.push(c);
    else shots.push({ cuts: [c], i });
  });
  for (const s of shots) {
    const len = s.cuts.at(-1).outEnd - s.cuts[0].outStart;
    if (len < 1.2) add('warn', 'short', nameOf(s.cuts[0], s.i), `on screen ${len.toFixed(2)}s: too short to take in (keep shots 1.2 s or longer)`, 'extend "to", add "hold", or merge it into a neighbour');
  }
  out.forEach((c, i) => {
    const name = nameOf(c, i);
    const prev = out[i - 1];
    // seams: a cut that starts or ends while the screen is changing shows a frame of the other state
    const ch = changeAt(ctx, c.from + 0.01);
    if (ch && ch.kind !== 'stream' && (!prev || Math.abs(c.from - prev.to) >= 0.02) && c.transition !== 'fade') {
      const st = stateAfter(ctx, ch.end);
      add('warn', 'seam', name, `starts at ${c.from}s while the screen changes (${ch.start}-${ch.end}s)`, `start at ${r2(ch.end + 0.05)}s${st ? '' : ''} or ${r2(ch.start - 0.05)}s`);
    }
    const ce = changeAt(ctx, c.to - 0.01);
    const next = out[i + 1];
    if (ce && ce.kind !== 'stream' && (!next || Math.abs(next.from - c.to) >= 0.02) && !(next?.transition === 'fade') && !c.hold) {
      add('warn', 'seam', name, `ends at ${c.to}s while the screen changes (${ce.start}-${ce.end}s)`, `end at ${r2(ce.start - 0.05)}s or ${r2(ce.end + 0.05)}s`);
    }
    // jumps: the framing changes without a transition
    if (prev && !c.transition && iou(prev.view, c.view) < 0.85) {
      const sameTake = Math.abs(c.from - prev.to) < 0.02;
      add('warn', 'jump', name, `the framing jumps from the previous part${sameTake ? ' in the middle of a take' : ''}`, `"transition": "glide" (same screen) or "fade" (another screen)`);
    }
    // clicks out of view
    for (const k of cap.clicks.filter((k) => k.t >= c.from && k.t <= c.to)) {
      const v = c.view;
      if (k.x < v[0] || k.y < v[1] || k.x > v[0] + v[2] || k.y > v[1] + v[3]) add('warn', 'click-outside', name, `the click at ${r2(k.t)}s (${Math.round(k.x)},${Math.round(k.y)}) is outside the crop`, 'move the crop over it or cut the click out');
    }
    // fast text: speeding up a screen that keeps changing reads as nervous
    if ((c.speed ?? 1) > 1.5) {
      const busy = d.changes.filter((x) => x.end > c.from && x.start < c.to).reduce((n, x) => n + Math.min(x.end, c.to) - Math.max(x.start, c.from), 0);
      if (busy / (c.to - c.from) > 0.3) add('warn', 'fast', name, `${c.speed}x over a screen that keeps changing`, 'cut the wait out and show the result instead of speeding it up');
    }
  });
  // text cut by the crop at the end of each shot
  if (d.ocr) {
    for (const s of shots) {
      const c = s.cuts.at(-1);
      const st = stateAt(ctx, c.to - 0.06);
      const v = c.view;
      const cutLines = bestLines(ctx.linesOf(st))
        .map((l) => ({ text: l.text, box: lineBox(l) }))
        .filter((l) => {
          const a = interArea(l.box, v) / (l.box[2] * l.box[3] || 1);
          return a > 0.15 && a < 0.85 && l.text.length > 3;
        });
      if (cutLines.length) add('info', 'text-cut', nameOf(c, s.i), `text cut by the frame edge: ${cutLines.slice(0, 3).map((l) => `"${l.text.slice(0, 40)}"`).join(', ')}`, 'widen or move the crop if this text matters');
    }
  }
  // captions shorter than their reading time
  const outputOf = (tc) => {
    for (const c of out) {
      if (tc < c.from) return c.outStart;
      if (tc <= c.to) return c.outStart + (tc - c.from) / (c.speed ?? 1) + (tc >= c.to - 1e-6 ? c.hold ?? 0 : 0);
    }
    return total;
  };
  for (const a of recipe.annotations ?? []) {
    if (a.type !== 'text' || a.start === undefined || a.end === undefined) continue;
    const shown = outputOf(a.end) - outputOf(a.start);
    const need = captionTime(a.text);
    if (shown + 0.05 < need) add('warn', 'caption', null, `"${a.text.slice(0, 50)}" is on screen ${shown.toFixed(1)}s, reading it takes ~${need.toFixed(1)}s`, 'hold the end of its part longer ("hold") or shorten the text');
  }
  if (total > 90) add('info', 'length', null, `${total.toFixed(0)}s long: promo videos work best at 30-90 s`, 'drop or shorten beats');
  return { duration: r2(total), shots: shots.length, issues };
}

// ---------- storyboard sheet ----------
// One tile per shot: what the viewer sees at its end (the crop), with its name, output time and caption.
export async function storyboardSheet(recipe, opt = {}) {
  const d = await described(recipe.capture);
  const { cap, dir } = d;
  if (!cap.video) throw new Error('storyboard sheet needs a video capture');
  const video = path.join(dir, cap.video);
  const scale = cap.scale ?? 1;
  const base = recipe.crop ?? recipe.cuts?.find((c) => c.crop)?.crop;
  const cuts = recipe.cuts?.length ? recipe.cuts : [{ from: 0, to: cap.duration }];
  const tmp = path.join(ROOT, '.cache', 'storyboard', String(process.pid));
  fs.mkdirSync(tmp, { recursive: true });
  const width = Number(opt.width ?? 480);
  // every tile the same size (ffmpeg's tile filter restarts when the frame size changes)
  const tileH = Math.round(width / (base ? base[2] / base[3] : cap.viewport.width / cap.viewport.height) / 2) * 2;
  const font = os.labelFont ? `fontfile='${os.labelFont}':` : '';
  let t = 0;
  const tiles = [];
  try {
    cuts.forEach((c, i) => {
      const len = (c.to - c.from) / (c.speed ?? 1) + (c.hold ?? 0);
      const next = cuts[i + 1];
      const continues = next && Math.abs(next.from - c.to) < 0.02;
      const start = t;
      t += len;
      if (continues && !opt.all) return;
      const v = c.crop ?? base ? fitCrop(c.crop ?? base, base[2] / base[3], cap) : [0, 0, cap.viewport.width, cap.viewport.height];
      const px = v.map((x) => Math.round(x * scale));
      const caption = (recipe.annotations ?? []).find((a) => a.type === 'text' && a.start <= c.to && a.end >= c.from - 0.01)?.text ?? '';
      const labelFile = path.join(tmp, `${i}.txt`);
      fs.writeFileSync(labelFile, `${i + 1}. ${c.name ?? ''}  ${start.toFixed(1)}-${t.toFixed(1)}s${c.transition ? `  [${c.transition}]` : ''}\n${caption}`, 'utf8');
      const out = path.join(tmp, `${String(tiles.length).padStart(3, '0')}.png`);
      const lf = labelFile.replace(/\\/g, '/').replace(':', '\\:');
      ffmpeg([
        '-ss', String(Math.max(0, c.to - 0.08)), '-i', video, '-frames:v', '1',
        '-vf', `crop=${px[2]}:${px[3]}:${px[0]}:${px[1]},scale=${width}:${tileH},pad=iw:ih+${Math.round(width / 7)}:0:${Math.round(width / 7)}:0x202020,drawtext=${font}textfile='${lf}':x=6:y=6:fontsize=${Math.round(width / 30)}:fontcolor=white:line_spacing=4`,
        out,
      ]);
      tiles.push(out);
    });
    if (!tiles.length) throw new Error('no shots to show');
    const cols = Number(opt.cols ?? Math.min(4, tiles.length));
    const file = path.resolve(opt.out ?? path.join(ROOT, '.cache', 'frames', `storyboard-${recipe.name ?? recipe.capture}.png`));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    ffmpeg(['-framerate', '1', '-i', path.join(tmp, '%03d.png'), '-vf', `tile=${cols}x${Math.ceil(tiles.length / cols)}:padding=6:color=0x101010`, '-frames:v', '1', file]);
    return { file, shots: tiles.length };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
