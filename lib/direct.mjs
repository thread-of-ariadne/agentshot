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
import { pointerMoves } from './frames.mjs';
import { bestLines, findText, fold, lineBox, ocrAvailable, ocrImages } from './ocr.mjs';
import { os } from './platform/index.mjs';
import { ROOT, deepMerge, ffmpeg } from './util.mjs';
import { probeVideo } from './video-frames.mjs';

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
  const screenRec = /^screen\b/i.test(cap.window ?? '');
  const usable = screenRec && process.platform === 'win32' ? [0, 0, vw, Math.round(vh * 0.965)] : [0, 0, vw, vh];
  // Bars that stay on screen the whole time near the top (browser tabs and bookmarks, title and
  // menu bars) are clutter, and bookmarks are personal: texts in the top 15% that most still
  // screens share mark them, and shots start below them.
  const topLine = (l) => l[2] < vh * 0.15;
  // OCR reads the same bar a little differently from frame to frame: compare a folded prefix
  const barKey = (t) => fold(t).replace(/\s+/g, '').slice(0, 6);
  const withText = d.states.filter((s) => s.text?.length);
  const seen = new Map();
  for (const s of withText) for (const k of new Set(s.text.filter(topLine).map((l) => barKey(l[0])))) seen.set(k, (seen.get(k) ?? 0) + 1);
  const persistent = new Set([...seen].filter(([, n]) => n >= Math.max(3, withText.length * 0.3)).map(([k]) => k));
  // An app on screen for a short part of the recording (a browser for one step) is judged among
  // the still screens between two switches: its bars are on most of those.
  const switches = d.changes.filter((c) => c.kind === 'switch').map((c) => c.start);
  const sectionOf = (s) => switches.filter((t) => t <= s.start).length;
  const local = new Map();
  const localSet = (n) => {
    if (!local.has(n)) {
      const ss = withText.filter((s) => sectionOf(s) === n);
      const m = new Map();
      for (const s of ss) for (const k of new Set(s.text.filter(topLine).map((l) => barKey(l[0])))) m.set(k, (m.get(k) ?? 0) + 1);
      local.set(n, new Set(ss.length >= 2 ? [...m].filter(([, c]) => c >= Math.max(2, ss.length * 0.5)).map(([k]) => k) : []));
    }
    return local.get(n);
  };
  // Only a recording of a whole screen has someone else's bars on top (a browser's, the OS's): in a
  // recording of one app window the top rows are that app's own header and stay.
  const chromeBottom = (state) => {
    if (!state?.text || !screenRec) return usable[1];
    const mine = localSet(sectionOf(state));
    const bars = state.text.filter((l) => topLine(l) && (persistent.has(barKey(l[0])) || mine.has(barKey(l[0]))));
    // by shape too: a row near the top with four or more separate labels across much of the width
    // is a tab strip or a bookmarks bar, however briefly it is on screen
    const top = state.text.filter((l) => l[2] < vh * 0.1);
    for (const l of top) {
      const row = top.filter((o) => Math.abs(o[2] + o[4] / 2 - (l[2] + l[4] / 2)) < 8);
      const span = Math.max(...row.map((o) => o[1] + o[3])) - Math.min(...row.map((o) => o[1]));
      if (row.length >= 4 && span > vw * 0.4) bars.push(...row);
    }
    // a bar is taller than its text: leave its lower padding out too
    return Math.max(usable[1], ...bars.map((l) => Math.round(l[2] + l[4] + Math.max(8, vh * 0.012))));
  };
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
  return { d, cap, dir, plan, vw, vh, usable, minW, linesOf, chromeBottom };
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
// number | "click" | "click#N" | "click:<text>" | "text:<text>" | "note:<name>" | "mark:<name>" | "still" | "change"
function resolveAnchor(ctx, anchor, from, label) {
  const { cap, d } = ctx;
  const clicks = cap.clicks.map((c, i) => ({ ...c, n: i + 1 }));
  if (typeof anchor === 'number') {
    if (anchor < from - 0.05) throw new Error(`${label}: ${anchor}s is before ${r2(from)}s, where the previous beat ends. Beats go forward in time`);
    if (anchor > cap.duration) throw new Error(`${label}: ${anchor}s is past the end of the recording (${r2(cap.duration)}s)`);
    return { t: anchor };
  }
  if (typeof anchor !== 'string') throw new Error(`${label}: anchor must be a number (capture seconds) or a string like "click:Save", got ${JSON.stringify(anchor)}`);
  const after = clicks.filter((c) => c.t >= from - 1e-6);
  const near = () =>
    after.slice(0, 6).map((c) => `#${c.n} at ${r2(c.t)}s on ${textAtClick(ctx, c) ? `"${textAtClick(ctx, c).text.slice(0, 40)}"` : changeAt(ctx, c.t - 0.05) ? '(screen changing, no text read)' : '(no text under it)'}`).join('; ') + '; use "click#N" for a click without text' || 'none';
  if (anchor === 'click') {
    const c = after[0];
    if (!c) throw new Error(`${label}: no click after ${r2(from)}s`);
    return { t: c.t, click: c, box: textAtClick(ctx, c)?.box };
  }
  let m = /^click#(\d+)$/.exec(anchor);
  if (m) {
    const c = clicks[Number(m[1]) - 1];
    if (!c) throw new Error(`${label}: there is no click #${m[1]} (the capture has ${clicks.length})`);
    if (c.t < from - 0.05) throw new Error(`${label}: click #${m[1]} at ${r2(c.t)}s is before ${r2(from)}s, where the previous beat ends. Beats go forward in time. Clicks after it: ${near()}`);
    return { t: c.t, click: c, box: textAtClick(ctx, c)?.box };
  }
  m = /^click:(.+)$/.exec(anchor);
  if (m) {
    if (!d.ocr) throw new Error(`${label}: "click:<text>" needs the screen's text, but this capture was described without OCR: run 'agentshot describe ${cap.name}' (Windows and macOS read text), or use "click#N"`);
    for (const c of after) {
      const hit = textAtClick(ctx, c, m[1]);
      if (hit) return { t: c.t, click: c, box: hit.box, text: hit.text };
    }
    throw new Error(`${label}: no click on "${m[1]}" after ${r2(from)}s. Clicks after it: ${near()}`);
  }
  m = /^text:(.+)$/.exec(anchor);
  if (m) {
    if (!d.ocr) throw new Error(`${label}: "text:<text>" needs the screen's text, but this capture was described without OCR: run 'agentshot describe ${cap.name}', or use a time or "click#N"`);
    let best = null;
    for (const s of d.states) {
      if (s.start < from - 1e-6) continue;
      const hit = findText(ctx.linesOf(s), m[1]);
      if (hit) {
        // already on screen when the search starts, and only a brief reappearance later: say so
        const was = findText(ctx.linesOf(stateAt(ctx, from - 0.01)), m[1]);
        const note =
          was && s.end - s.start < 0.5
            ? `"${m[1]}" was already on screen at ${r2(from)}s (in the previous beat); this is a ${r2(s.end - s.start)}s reappearance at ${r2(s.start)}s: end the previous beat earlier or drop this one`
            : null;
        return { t: s.start, box: hit.box, state: s, text: hit.text, note };
      }
      const loose = findText(ctx.linesOf(s), m[1], 0.5);
      if (loose && (!best || loose.score > best.score)) best = { ...loose, t: s.start };
    }
    throw new Error(`${label}: text "${m[1]}" does not appear after ${r2(from)}s${best ? `; closest: "${best.text}" at ${r2(best.t)}s` : ''}`);
  }
  if (anchor.startsWith('mark:')) {
    const name = anchor.slice(5).trim();
    if (!name) throw new Error(`${label}: use "mark:<name>", e.g. "mark:Show result"`);
    const marks = (cap.timeline ?? []).filter((s) => s.kind === 'mark');
    const hit = marks.find((s) => s.start >= from - 1e-6 && s.mark === name);
    if (!hit) {
      const available = marks.map((s) => `"${s.mark}" at ${s.start}s`).join(', ');
      throw new Error(`${label}: no mark "${name}" after ${r2(from)}s. Marks: ${available || 'none (use agentshot record mark "Show result" during record start/stop)'}`);
    }
    return { t: hit.start, mark: name };
  }
  m = /^note:(.+)$/.exec(anchor);
  if (m) {
    const n = (cap.timeline ?? []).find((s) => s.start >= from - 1e-6 && (s.note === m[1] || s.beat === m[1]));
    if (!n) {
      const notes = (cap.timeline ?? []).filter((s) => s.note || s.beat).map((s) => `"${s.note ?? s.beat}" at ${r2(s.start)}s`);
      throw new Error(`${label}: no note "${m[1]}" after ${r2(from)}s. Notes: ${notes.join(', ') || 'none (only desktop scenarios with { "note": ... } steps have them)'}`);
    }
    return { t: n.start };
  }
  if (anchor === 'still') {
    const s = stateAfter(ctx, from, 1);
    if (!s) throw new Error(`${label}: the screen is not still for 1 s after ${r2(from)}s (it keeps changing: an animation or a video); use a time or "change"`);
    return { t: s.start, state: s };
  }
  if (anchor === 'change') {
    const c = d.changes.find((c) => c.start >= from && visible(ctx, c));
    if (!c) throw new Error(`${label}: nothing changes after ${r2(from)}s`);
    return { t: c.start, change: true };
  }
  throw new Error(`${label}: unknown anchor "${anchor}". Use a number (capture seconds), "click", "click#N", "click:<text>", "text:<text>", "note:<name>", "mark:<name>", "still" or "change"`);
}

const toBox = (ctx, target, label) => {
  if (Array.isArray(target) && target.length === 4) return target;
  if (typeof target === 'string' && target.startsWith('text=')) return { text: target.slice(5) };
  throw new Error(`${label}: a box is [x, y, w, h] in capture points or "text=<text on screen>", got ${JSON.stringify(target)}`);
};

// ---------- shots ----------
// A box widened to the frame aspect (at least minW wide), centred on the box, inside the usable area.
function fit(ctx, box, minW = ctx.minW, u = ctx.usable) {
  const fa = ctx.plan.aspect;
  const [ux, uy, uw, uh] = u;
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
const BEAT_KEYS = ['name', 'action', 'at', 'until', 'after', 'caption', 'show', 'focus', 'hold', 'lead', 'transition', 'highlight', 'push', 'wait', 'maxWait', 'intent'];
// A 10 Hz motion sample may precede the corresponding mouse event by a frame plus clock drift.
const CLICK_SLOP = 0.15;

// The change that answers a click: a switch if there is one, else the biggest change starting
// within 3 s (a page loading after a button's own press feedback), not merely the first.
function mainReaction(ctx, A, before) {
  const near = ctx.d.changes.filter((c) => c.start >= A - CLICK_SLOP && c.start <= A + 3 && c.start < before);
  if (!near.length) return null;
  const sw = near.find((c) => c.kind === 'switch');
  if (sw) return sw;
  const area = (c) => c.box[2] * c.box[3];
  const big = Math.max(...near.map(area));
  return near.find((c) => area(c) >= big / 1.5);
}

// The first moment the screen has settled after t (still for a second, else for any time).
// The first moment the screen has settled after t, but never past the next time the screen is
// replaced (another app, a whole-screen change): a result is on the screen the action produced.
// A long still is preferred, then any still of 0.3 s, then the first still at all.
function settleAfter(ctx, t, before) {
  const big = (c) => c.kind === 'switch' || c.box[2] * c.box[3] > 0.5 * ctx.vw * ctx.vh;
  const bound = ctx.d.changes.find((c) => c.start >= t + 0.02 && big(c))?.start ?? Infinity;
  const states = ctx.d.states.filter((s) => s.start >= t - 1e-6 && s.start < bound && s.start < before);
  const pick = states.find((s) => s.end - s.start >= 1) ?? states.find((s) => s.end - s.start >= 0.3) ?? states[0];
  return pick?.start ?? t;
}

// Changes big enough to show a different picture (a blinking caret or a clock is not one).
const visible = (ctx, c) => c.kind === 'switch' || c.box[2] * c.box[3] > 0.01 * ctx.vw * ctx.vh;

function beatTimes(ctx, beat, i, cursor) {
  const label = `beat ${i + 1}${beat.name ? ` ("${beat.name}")` : ''}`;
  const unknown = Object.keys(beat).filter((k) => !BEAT_KEYS.includes(k));
  if (unknown.length) throw new Error(`${label}: unknown field ${unknown.map((k) => `"${k}"`).join(', ')}. Beat fields: ${BEAT_KEYS.join(', ')}`);
  const anchor = beat.action ?? beat.at;
  if (anchor === undefined) throw new Error(`${label}: needs "action" (what happens: "click:<text>", "text:<text>", "click#N", a time...)`);
  if (beat.after !== undefined && beat.after < cursor - 0.05) {
    throw new Error(`${label}: "after": ${beat.after} is before ${r2(cursor)}s, where the previous beat ends. Beats go forward in time; reorder them or move the earlier one`);
  }
  if (beat.after !== undefined && beat.after >= ctx.cap.duration) throw new Error(`${label}: "after": ${beat.after} is past the end of the recording (${r2(ctx.cap.duration)}s)`);
  const from = Math.max(beat.after ?? cursor, cursor);
  const act = resolveAnchor(ctx, anchor, from, label);
  const A = act.t;
  const why = act.note ? [act.note] : [];
  if (act.mark) why.push(`opened on recording mark "${act.mark}"`);

  // the result: the screen settled after the main reaction to the action, or an explicit "until"
  let S = A;
  let marked = !!act.mark;
  let untilBox = null;
  let endBefore = null; // "until": "change" ends the beat right before that change
  let reaction = null;
  if (beat.until !== undefined) {
    const u = resolveAnchor(ctx, beat.until, A + 0.05, `${label} until`);
    marked ||= !!u.mark;
    if (u.mark) why.push(`result at recording mark "${u.mark}"`);
    untilBox = u.box ?? null;
    if (u.change) {
      endBefore = u.t;
      const st = stateAt(ctx, u.t - 0.06);
      S = st && st.start >= A ? st.start : A;
      reaction = act.click ? ctx.d.changes.find((c) => c.start >= A - CLICK_SLOP && c.start < u.t && visible(ctx, c)) ?? null : null;
    } else {
      S = u.t;
      reaction = act.click ? ctx.d.changes.find((c) => c.start >= A - CLICK_SLOP && c.start < S) ?? null : null;
    }
  } else if (act.click) {
    // Neither the largest reaction nor a longer still should belong to the next click.
    const next = ctx.cap.clicks[act.click.n]?.t ?? Infinity;
    reaction = mainReaction(ctx, A, next - CLICK_SLOP);
    if (reaction?.kind === 'stream') S = Math.min(reaction.end, reaction.start + 0.8); // the result is something playing
    else if (reaction) S = settleAfter(ctx, reaction.end, next - CLICK_SLOP);
    else S = A + 0.3;
    // A continuous animation may span both clicks. Reserve the minimum result and approach.
    S = Math.max(A, Math.min(S, next - 0.35));
  }
  // everything that changed between the action and the result, for framing the result; a text
  // anchor's result is the change that made the text appear
  const arrival = act.click ? null : ctx.d.changes.filter((c) => c.end <= A + 0.06 && c.end >= A - 0.06).pop();
  const changed = ctx.d.changes.filter((c) => (c.end > A && c.start < S + 0.05 && visible(ctx, c)) || c === arrival || c === reaction);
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
  B = Math.max(B, cursor + 0.02, 0);
  // never start a part in the middle of a change (it leaks the frames before it); a long stream
  // (an animated background, a video) changes all the time, there is nothing to avoid
  const c0 = changeAt(ctx, B);
  if (c0 && c0.end - c0.start < 2 && visible(ctx, c0)) B = c0.end + 0.05 < A - 0.25 ? c0.end + 0.05 : Math.max(cursor + 0.02, c0.start - 0.05);
  // A deliberate mark can land inside a change, or even on the last recorded frame.
  if (act.mark) B = Math.max(cursor, Math.min(A, ctx.cap.duration - 0.03));
  if (act.click && B > A - 0.2) {
    throw new Error(`${label}: its click at ${r2(A)}s is inside the previous beat, which ends at ${r2(cursor)}s. End that beat earlier ("hold", "until") or anchor this one on a later click`);
  }

  // waiting: cut out, keeping the first moment of the reaction
  const wait = S - A;
  const maxWait = beat.maxWait ?? 1.5;
  let cutWait = false;
  let approachEnd = S + 0.05;
  if (wait > maxWait && beat.wait !== 'keep') {
    cutWait = true;
    if (reaction?.kind === 'switch') approachEnd = Math.max(A + 0.15, reaction.start - 0.03);
    else {
      // end on a still moment shortly after the click
      const st = ctx.d.states.filter((s) => s.end > A + 0.25 && s.start < A + 1.5 && Math.min(s.end, A + 1.5) - Math.max(s.start, A + 0.25) >= 0.15).pop();
      approachEnd = st ? Math.min(st.end - 0.05, A + 1.5) : A + 0.4;
      if (changeAt(ctx, approachEnd)) approachEnd = A + 0.15;
    }
    // a dissolve that saves almost nothing reads as a pop: cut only when it saves 0.6 s or more
    if (S + 0.05 - approachEnd < 0.6) {
      cutWait = false;
      approachEnd = S + 0.05;
    } else why.push(`waiting ${wait.toFixed(1)}s cut out (dissolve to the result)`);
  }
  const live = reaction?.kind === 'stream' && !beat.until;
  const resultState = live ? null : (stateAt(ctx, S + 0.06) ?? stateAfter(ctx, S));
  return { label, act, A, S, B, marked, reaction, changed, switched, cutWait, approachEnd, resultState, untilBox, before, endBefore, live, why };
}

// How long the result plays from the recording, and how long it must stay on screen. It plays
// live while it lasts: until something changes in it, the screen is replaced, or the recording
// ends; only the rest of its reading time is a freeze.
function beatEnd(ctx, bt, info, beat) {
  const read = beat.hold ?? skimTime(info.resultLines);
  let limit = Math.min(bt.endBefore ?? Infinity, ctx.cap.duration - 0.05);
  // the next click is another action: the result must not show it (the cursor would click on things
  // the viewer is not told about)
  const next = ctx.cap.clicks.find((k) => k.t > bt.S + 0.05 && k.t > bt.A + 0.05);
  // (and leaves room before it: a click's approach starts ~0.7-0.9 s earlier)
  let byClick = null;
  if (next && next.t - 0.9 < limit) {
    limit = next.t - 0.9;
    byClick = next.t;
  }
  const zone = pad(info.R, 20);
  for (const c of ctx.d.changes) {
    if (c.start < bt.S + 0.02 || c === bt.reaction) continue;
    if (c.start >= bt.S + read + 0.1) break;
    if (c.kind === 'switch' || interArea(c.box, zone) > 0 || c.box[2] * c.box[3] > 0.3 * ctx.vw * ctx.vh) {
      limit = Math.min(limit, c.start);
      break;
    }
  }
  let realEnd = Math.min(bt.S + read, limit - 0.05);
  realEnd = Math.max(realEnd, bt.S + 0.1);
  // never end (and freeze) on a half-drawn frame
  const mid = changeAt(ctx, realEnd);
  if (mid && mid !== bt.reaction && mid.kind !== 'stream') realEnd = Math.max(bt.S + 0.06, mid.start - 0.03);
  if (bt.marked) realEnd = Math.min(realEnd, ctx.cap.duration);
  return { read, realEnd, hold: Math.max(0, bt.S + read - realEnd), byClick: realEnd >= limit - 0.06 ? byClick : null };
}

// An earlier start for a click beat (room for an establishing shot), if the screen is unchanged
// there and it stays after the previous beat.
function earlierStart(ctx, bt, want, cursor) {
  const t = Math.max(want, cursor + 0.02, 0);
  if (t >= bt.B) return bt.B;
  const busy = ctx.d.changes.some((c) => c.start < bt.B && c.end > t && visible(ctx, c));
  return busy ? bt.B : t;
}

// ---------- one beat: candidate framings ----------
function beatShots(ctx, bt, beat, prevSwitchBox) {
  const { act, changed, switched } = bt;
  const label = bt.label;
  // focus: what the action is about
  let F = act.box ?? null;
  // the target that must be in frame: the clicked words (or the click itself when they are wider
  // than any frame can be); F, the focus, may add context around it
  const maxW = Math.min(ctx.usable[2], ctx.usable[3] * ctx.plan.aspect) * 0.9;
  let Tg = act.click ? [act.click.x - 15, act.click.y - 12, 30, 24] : act.box;
  if (act.box && act.box[2] <= maxW) Tg = act.box;
  else if (Tg && Tg[2] > maxW) Tg = [cx(Tg) - maxW / 2, Tg[1], maxW, Tg[3]];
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
  // a beat on a time or a settling screen has no target of its own
  const hasTarget = !!(act.click || act.box || beat.focus);
  if (!F) F = R0 ?? ctx.usable;
  if (hasTarget) Tg ??= F[2] <= maxW ? F : [cx(F) - maxW / 2, F[1], maxW, F[3]];
  else Tg = null;
  if (!R0) R0 = F;
  // A long result (a whole answer) cannot be read in one frame: keep the part a readable frame
  // holds, from just above the anchor text (or from the top of the result).
  const R = bandLimit(ctx, clipTo(R0, ctx.usable), T ? T[1] : R0[1]);
  const resultLines = fresh.filter((l) => interArea(l.box, R) > 0.5 * l.box[2] * l.box[3]);
  // context: the app on screen (the last switch's area), else the usable screen
  const C = clipTo(switched ? ctx.usable : (prevSwitchBox ?? ctx.usable), ctx.usable);
  // what the action acts on, kept with the target in the action shot when a frame can hold both
  // (the message next to a send button); a forced "focus" is exactly that
  const maxH = Math.min(ctx.usable[3], ctx.usable[2] / ctx.plan.aspect) * 0.9;
  const both = Tg ? unionB(Tg, F) : null;
  let Fc = Tg;
  let rowCut = false;
  if (both && both[3] <= maxH) {
    if (both[2] <= maxW) Fc = both;
    else {
      // the row is wider than any frame (a long input in a portrait video): keep its end next to the
      // icon, on the side where the text is
      const towardLeft = cx(F) < cx(Tg);
      // The control may sit inside the row. Keep this focus box inside the row too.
      const start = towardLeft ? Tg[0] + Tg[2] - maxW : Tg[0];
      Fc = [clamp(start, both[0], both[0] + both[2] - maxW), both[1], maxW, both[3]];
      rowCut = true;
    }
  }
  // the panel the target sits in (a dialog, a card): the block of text around it on the screen
  // before the action, when it is a panel and not the whole screen
  // The panel the target sits in (a dialog, a popover, a card): the text that appeared with the
  // change that opened it. A modal's lines overlap the page behind it, so the panel is told apart by
  // when its text appeared, not by where.
  let K = null;
  if (Tg && act.click) {
    const t0 = act.click ? bt.A - 0.05 : bt.A + 0.05;
    const opener = [...ctx.d.changes].reverse().find((c) => c.end <= t0 + 0.06 && c.start > t0 - 60 && c.kind !== 'stream' && visible(ctx, c) && inside([cx(Tg), cy(Tg), 0, 0], c.box));
    if (opener && opener.kind !== 'switch') {
      const was = new Set(bestLines(ctx.linesOf(stateAt(ctx, opener.start - 0.05))).map((l) => l.text.trim().toLowerCase()));
      const now = bestLines(ctx.linesOf(stateAt(ctx, opener.end + 0.06)))
        .map((l) => ({ text: l.text, box: lineBox(l) }))
        .filter((l) => !was.has(l.text.trim().toLowerCase()) && interArea(l.box, opener.box) > 0.5 * l.box[2] * l.box[3]);
      // (a dialog spaces its title, rows and buttons further apart than paragraph lines)
      const blk = clusterLines(now, 80, 400).find((k) => interArea(pad(k.box, 40), Tg) > 0);
      if (blk && blk.box[2] * blk.box[3] < 0.5 * ctx.usable[2] * ctx.usable[3]) K = clipTo(pad(blk.box, 24), ctx.usable);
    }
  }

  // shots stay below the bars that never change (tabs, bookmarks, title bars), but never above
  // the target or the result: a bar that cuts them is not a bar
  const anchorTop = Math.min(...[Tg, R].filter(Boolean).map((b) => b[1] - 12));
  const top = Math.min(Math.max(ctx.chromeBottom(stateAt(ctx, bt.A - 0.05)), ctx.chromeBottom(bt.resultState)), anchorTop);
  const u = top > uy && top < uy + uh * 0.2 ? [ux, top, uw, uy + uh - top] : ctx.usable;
  // A portrait frame cannot hold a landscape app: "wide" is then the full-height column around
  // the action, not an arbitrary middle strip.
  const wideShot = () => {
    const w = fit(ctx, clipTo(C, u), ctx.minW, u);
    if (w[2] >= C[2] * 0.7) return w;
    // centred on the target and the result when the column holds both, else on the target
    const both = unionB(Tg ?? R, R);
    const on = both[2] <= w[2] * 0.9 || !Tg ? both : Tg;
    return fit(ctx, [cx(on) - 1, Math.max(C[1], u[1]), 2, C[3]], ctx.minW, u);
  };
  const shots = {};
  const show = beat.show;
  if (show && show !== 'auto') {
    // a forced framing for the whole beat
    if (show === 'wide') shots.forced = wideShot();
    else {
      let box = toBox(ctx, show, `${label} show`);
      if (box.text) {
        const hit = findText(ctx.linesOf(bt.resultState), box.text) ?? findText(ctx.linesOf(stateAt(ctx, bt.A)), box.text);
        if (!hit) throw new Error(`${label}: show "text=${box.text}" is not on screen at ${r2(bt.A)}s`);
        box = pad(hit.box, 40);
      }
      shots.forced = fit(ctx, box, ctx.minW, u);
    }
  } else {
    shots.wide = wideShot();
    // (the panel only while it is still there: after another screen replaced it, it is gone)
    shots.medium = fit(ctx, pad(unionB(unionB(F, R), switched ? null : K), 30), ctx.minW, u);
    // the panel the action is in, whole
    if (K) shots.panel = fit(ctx, pad(unionB(K, Tg), 20), ctx.minW, u);
    // close: the action and what it acts on, with room around
    if (Fc) shots.close = fit(ctx, Fc, Math.max(ctx.minW, Fc[2] + 160), u);
    // result: just the result, when it is away from the action
    shots.result = fit(ctx, pad(R, 30), ctx.minW, u);
    // drop near-duplicates (keep the first name; never the only one of the two that holds the target)
    const key = Fc ?? R;
    const names = Object.keys(shots);
    for (const [i, a] of names.entries()) {
      for (const b of names.slice(i + 1)) if (shots[a] && shots[b] && iou(shots[a], shots[b]) > 0.8 && inside(key, shots[a], 4) === inside(key, shots[b], 4)) delete shots[b];
    }
  }
  const focusLines = ctx.linesOf(stateAt(ctx, act.click ? bt.A - 0.05 : bt.A + 0.05)).filter((l) => interArea(lineBox(l), F) > 0);
  const focusH = median(focusLines.map((l) => median(l.words.map((w) => w[3])))) ?? 12;
  const resultH = median(resultLines.map((l) => l.box[3])) ?? focusH;
  // a new screen with almost no new text is probably still loading: the default result is a guess
  const sparse = switched && !T && fresh.reduce((n, l) => n + l.text.length, 0) < 25;
  // A filter often removes rows without adding any text. Its surviving labels
  // still matter. Count these cuts once per candidate, before comparing plans.
  const resultSet = new Set(resultLines);
  const clipped = new Map(Object.values(shots).map((shot) => [shot, lines.filter((l) => {
    if (l.text.length <= 3 || resultSet.has(l)) return false;
    const a = interArea(l.box, shot) / (l.box[2] * l.box[3] || 1);
    return a > 0.15 && a < 0.85;
  }).length]));
  return { F, Fc, rowCut, Tg, K, R, C, shots, resultLines, focusH, resultH, lines, sparse, clipped };
}

// Lines grouped into blocks: lines closer than ~3 line heights (or `gap` points; `gapX` sideways)
// belong together.
function clusterLines(lines, gap = 24, gapX = gap) {
  const blocks = [];
  for (const l of lines) {
    const gy = Math.max(gap, l.box[3] * 2.5);
    const gx = Math.max(gapX, gy);
    const near = (b) => interArea([b.box[0] - gx, b.box[1] - gy, b.box[2] + 2 * gx, b.box[3] + 2 * gy], l.box) > 0;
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
const W_ = { panelCut: 6, focusOut: 12, unreadable: 30, centre: 1.5, targetOut: 100, resultOut: 40, textCut: 3, readable: 8, establish: 6, move: 1.5, fiddly: 3, close: 0.6, jump: 4, eye: 2 };

function planCost(ctx, info, plan, newSection, why) {
  const [s0, s1, s2] = plan.map((n) => info.shots[n]);
  let c = 0;
  // OCR word boxes are about the font size; ~2% of the short side reads comfortably on a phone
  const goodPx = ctx.plan.S * 0.02;
  if (info.Tg && !inside(info.Tg, s1, 4)) {
    c += W_.targetOut;
    why?.push('target out of frame');
  } else if (info.Fc && info.Fc !== info.Tg && !inside(info.Fc, s1, 4)) {
    c += W_.focusOut;
    why?.push('what the click acts on is out of frame');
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
  const clipped = info.clipped.get(s2);
  c += W_.textCut * Math.min(clipped, 4);
  if (clipped) why?.push(`${clipped} existing text lines cut by the result frame`);
  // a frame that cuts through the panel the action happens in (a dialog sliced at its edge)
  if (info.K) {
    for (const [shot, what] of [
      [s1, 'action'],
      ...(info.resultCut ? [] : [[s2, 'result']]),
    ]) {
      const a = interArea(info.K, shot) / (info.K[2] * info.K[3] || 1);
      if (a > 0.15 && a < 0.92) {
        c += W_.panelCut;
        why?.push(`the ${what} frame cuts the dialog/panel it is in`);
        break;
      }
    }
  }
  for (const [shot, h, what] of [
    [s1, info.focusH, 'target'],
    [s2, info.resultH, 'result'],
  ]) {
    const px = h * kOf(ctx, shot);
    if (px < goodPx) {
      c += W_.readable * ((goodPx - px) / goodPx) * 2;
      // well under the comfortable size is a floor, not a preference: it loses to almost anything
      // OCR heights are estimates. A fractional pixel near the floor should not
      // outweigh several clipped labels on a wider, still readable alternative.
      if (Math.round(px) < Math.round(goodPx * 0.65)) c += W_.unreadable;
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
  if (!sb.name) throw new Error('storyboard needs "name" (the name of the video in the library) and usually "product"');
  if (!Array.isArray(sb.beats) || !sb.beats.length) throw new Error('storyboard needs "beats": [{ "action": "click:<text>", "caption": "..." }, ...]');
  const style = sb.style ?? {};
  const base = deepMerge(style, { size: sb.size ?? style.size, width: sb.width ?? style.width, height: sb.height ?? style.height, device: style.device ?? 'window', padding: style.padding });
  const d = await described(sb.capture);
  const captions = sb.beats.some((b) => b.caption);
  const ctx = context(d, base, captions);
  ctx.moves = pointerMoves(d.cap);

  // 1-2. per beat: times, framing candidates (the app area carries over until the next switch) and
  // how long the result stays; the next beat searches from where this one ends
  const times = [];
  const infos = [];
  const ends = [];
  let cursor = 0;
  let lastSwitch = null;
  for (const [i, beat] of sb.beats.entries()) {
    let bt = beatTimes(ctx, beat, i, cursor);
    // One take: when this beat's click is what cut the previous result short and nothing on screen
    // changed in between, the previous result plays on into this click's approach instead of
    // freezing, and this beat starts exactly where it ends (no transition, no skipped time).
    const prev = ends[i - 1];
    if (prev && bt.act.click && prev.byClick && Math.abs(prev.byClick - bt.A) < 0.05 && !ctx.d.changes.some((c) => c.start < bt.A - CLICK_SLOP && c.end > prev.realEnd && visible(ctx, c))) {
      prev.hold = 0;
      prev.flows = true;
      bt = { ...bt, B: prev.realEnd };
    }
    const sw = [...ctx.d.changes].reverse().find((c) => c.kind === 'switch' && c.start < bt.A && c.start >= (i ? times[i - 1].A : 0));
    const newSection = i === 0 || !!sw;
    if (sw) lastSwitch = clipTo(sw.box, ctx.usable);
    const info = { ...beatShots(ctx, bt, beat, lastSwitch), newSection, resultCut: bt.switched || bt.cutWait, switched: bt.switched, click: !!bt.act.click };
    if (bt.switched) lastSwitch = ctx.usable;
    const end = beatEnd(ctx, bt, info, beat);
    times.push(bt);
    infos.push(info);
    ends.push(end);
    cursor = end.realEnd;
  }
  // 3. choose plans with dynamic programming over beats
  const plansOf = (info) => {
    const names = Object.keys(info.shots);
    const out = [];
    // a text beat has no action moment of its own: its "action" shot is its result shot
    // (and once another screen has replaced the panel, the panel is no result framing)
    for (const a of names) for (const b of names) for (const c of names) if ((info.click || b === c) && !(c === 'panel' && info.switched)) out.push([a, b, c]);
    return out;
  };
  const table = infos.map((info, i) =>
    plansOf(info).map((plan) => ({ plan, own: planCost(ctx, info, plan, info.newSection), s0: info.shots[plan[0]], crop: info.shots[plan[2]], F: info.F, focus: info.F })),
  );
  // AGENTSHOT_DEBUG_DIRECT=1 prints the best plans of every beat with their costs (for tuning weights)
  if (process.env.AGENTSHOT_DEBUG_DIRECT) {
    table.forEach((row, i) => {
      const info = infos[i];
      console.error(`beat ${i + 1} K=${info.K} Fc=${info.Fc} F=${info.F} R=${info.R} focusH=${info.focusH} resultH=${info.resultH} lines=${info.resultLines.length}`, JSON.stringify(info.shots));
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
  const GLIDE = 0.6; // a camera move
  const cuts = [];
  const annotations = [];
  const report = [];
  let prevCrop = null;
  let prevEnd = 0;
  for (const [i, beat] of sb.beats.entries()) {
    const bt = times[i];
    const info = infos[i];
    const end = ends[i];
    const plan = [...chosen[i].plan];
    let [s0, s1, s2] = plan.map((n) => info.shots[n]);
    const why = [...bt.why];
    const name = beat.name ?? `beat ${i + 1}`;
    const click = !!bt.act.click;
    const A = bt.A;
    let B = bt.B;
    let hold = end.hold;
    // Rounding up a mark to a hundredth could exclude it from its own cut in preview.
    const time = bt.marked ? (t) => +t.toFixed(3) : r2;

    // A wide establishing shot needs footage: ~0.6 s of it, then a glide that arrives 0.5 s before
    // the click. Without that much still footage before the click the wide shot is dropped.
    if (click && s0 !== s1) {
      const need = 0.6 + GLIDE + 0.5;
      if (A - B < need) B = earlierStart(ctx, bt, A - need, prevEnd);
      if (A - B < need - 0.05) {
        s0 = s1;
        plan[0] = plan[1];
        why.push('no still footage before the click for a wide shot');
      }
    }
    // text beats: the wide shot plays on the result itself for a second, then the camera moves in
    const resultStart = bt.marked ? Math.min(bt.S, end.realEnd - 0.03) : bt.S + 0.05;
    const resultSrc = bt.cutWait ? end.realEnd - resultStart : 0;
    const srcLen = (bt.cutWait ? bt.approachEnd - B + resultSrc : end.realEnd - B);
    // captions are read in full; nothing is on screen for less than 1.2 s
    const total = () => srcLen + hold;
    if (beat.caption && total() < captionTime(beat.caption)) hold += captionTime(beat.caption) - total();
    if (total() < 1.2) hold += 1.2 - total();

    if (click && A - B < 0.6) why.push(`approach only ${(A - B).toFixed(1)}s: ${B <= prevEnd + 0.05 ? 'the previous beat ends right before this click' : 'the screen changes right before the click'}`);
    const parts = [];
    if (click || (bt.marked && bt.cutWait)) {
      if (click && s0 !== s1) {
        const m = A - 0.5 - GLIDE;
        parts.push({ from: B, to: m, crop: s0 });
        parts.push({ from: m, to: bt.approachEnd, crop: s1, transition: 'glide', transitionDuration: GLIDE });
        if (info.newSection) why.push('new screen: wide first, then closer');
      } else parts.push({ from: B, to: bt.approachEnd, crop: s1 });
      if (bt.cutWait) parts.push({ from: resultStart, to: end.realEnd, crop: s2, transition: 'fade', transitionDuration: 0.45 });
      else {
        const last = parts[parts.length - 1];
        last.to = end.realEnd;
        if (s2 !== last.crop) {
          // the result is elsewhere: glide there as it appears, if there is room for the move
          const minAt = last.from + (last.transition ? last.transitionDuration + 0.1 : 0.4);
          const at = clamp(bt.reaction ? bt.reaction.start : A + 0.2, minAt, end.realEnd - 0.1);
          const len = end.realEnd - at + hold;
          if (at >= minAt - 0.01 && len >= GLIDE * 0.7) {
            last.to = at;
            parts.push({ from: at, to: end.realEnd, crop: s2, transition: 'glide', transitionDuration: r2(Math.min(GLIDE, len - 0.05)) });
          } else {
            s2 = last.crop;
            plan[2] = plan[1];
            why.push('no room to move to the result: kept the framing');
          }
        }
      }
    } else {
      // a text beat starts on its result
      const wideLen = 1.0;
      if (s0 !== s2 && end.realEnd - B + hold >= wideLen + GLIDE + 0.6 && end.realEnd - B > wideLen + 0.1) {
        parts.push({ from: B, to: B + wideLen, crop: s0 });
        parts.push({ from: B + wideLen, to: end.realEnd, crop: s2, transition: 'glide', transitionDuration: GLIDE });
        if (info.newSection) why.push('new screen: wide first, then closer');
      } else {
        if (s0 !== s2) why.push('result too short on screen for a wide shot first');
        s0 = s2;
        plan[0] = plan[2];
        parts.push({ from: B, to: end.realEnd, crop: s2 });
      }
    }
    // a slow push-in while a result stays on screen a while (after any move into it has finished)
    const last = parts[parts.length - 1];
    const settled = last.transition ? last.transitionDuration + 0.2 : 0.4;
    const lastLen = last.to - last.from + hold;
    const split = last.from + settled;
    if (beat.push !== false && lastLen - settled >= 3 && last.to - split >= 0.1) {
      parts.push({ from: split, to: last.to, crop: pushIn(last.crop, info.R, 0.93), transition: 'glide', transitionDuration: r2(last.to - split + hold) });
      last.to = split;
      why.push('slow push-in on a long hold');
    }
    if (hold > 0.05) {
      parts[parts.length - 1].hold = r2(hold);
      why.push(`still frame ${hold.toFixed(1)}s (the recording moves on sooner)`);
    }
    // entering the beat: another screen dissolves, the same screen glides (or softly dissolves when
    // only time jumps)
    if (prevCrop) {
      const first = parts[0];
      if (!first.transition) {
        // a glide says "the same moment, look over there": across skipped time it would morph one
        // screen into another, so skipped time always dissolves
        const skipped = B - prevEnd > 0.3;
        const same = iou(prevCrop, first.crop) > 0.85;
        if (info.newSection && skipped) Object.assign(first, { transition: 'fade', transitionDuration: 0.5 });
        else if (skipped) Object.assign(first, { transition: 'fade', transitionDuration: same ? 0.3 : 0.5 });
        else if (!same) Object.assign(first, { transition: 'glide', transitionDuration: GLIDE });
      }
      // whatever enters a click beat has finished 0.3 s before the click
      if (click && first.transition && first.from <= A) {
        const room = A - 0.3 - first.from;
        if (room < first.transitionDuration) {
          if (room >= 0.25) first.transitionDuration = r2(room);
          else if (first.transition === 'fade') {
            delete first.transition;
            delete first.transitionDuration;
            why.push('no room for a dissolve before the click: a straight cut');
          } else first.transitionDuration = 0.25;
        }
      }
    }
    if (beat.transition && beat.transition !== 'auto') {
      if (beat.transition === 'cut') {
        delete parts[0].transition;
        delete parts[0].transitionDuration;
      }
      else {
        parts[0].transition = beat.transition;
        parts[0].transitionDuration ??= 0.5;
      }
    }
    // no transition outlasts its part (the camera would snap at the part's end)
    for (const p of parts) {
      if (!p.transition) continue;
      const len = p.to - p.from + (p.hold ?? 0);
      if (p.transitionDuration > len - 0.03) p.transitionDuration = r2(Math.max(0.1, len - 0.03));
    }
    parts.forEach((p, k) => {
      if (p.to - p.from < 0.02) throw new Error(`internal: empty part in ${name} (${p.from}-${p.to}); please report with the storyboard`);
      const cut = { from: time(p.from), to: time(p.to), name: k ? `${name} ${k + 1}` : name, crop: round(p.crop) };
      if (p.transition && (cuts.length || k)) Object.assign(cut, { transition: p.transition, transitionDuration: p.transitionDuration });
      if (p.hold) cut.hold = p.hold;
      cuts.push(cut);
    });
    prevCrop = parts[parts.length - 1].crop;
    prevEnd = end.realEnd;
    // the same caption on consecutive beats stays up across them
    const prevCaption = annotations.findLast((a) => a.type === 'text');
    if (beat.caption && prevCaption && prevCaption.text === beat.caption && sb.beats[i - 1]?.caption === beat.caption) prevCaption.end = r2(end.realEnd);
    else if (beat.caption) {
      annotations.push({ type: 'text', text: beat.caption, at: ctx.plan.captionAt, size: ctx.plan.captionSize, align: 'center', maxWidth: 0.9, start: r2(Math.min(B + (parts[0].transition === 'fade' && cuts.length > parts.length ? parts[0].transitionDuration * 0.6 : 0), end.realEnd - 0.02)), end: r2(end.realEnd), ...(sb.captionStyle ?? {}) });
    }
    if (click && bt.act.box && beat.highlight !== false) {
      annotations.push({ type: 'outline', target: round(bt.act.box), pad: 6, start: r2(Math.max(B, A - 0.7)), end: r2(A + 0.25) });
    }
    // what the chosen framing won, and what it gave up
    const won = [];
    if (info.Tg && inside(info.Tg, s1, 4)) won.push('target in frame');
    const px = info.resultH * kOf(ctx, s2);
    won.push(`result text ${px.toFixed(0)}px`);
    planCost(ctx, info, plan, info.newSection, why);
    report.push({
      beat: name,
      action: time(A),
      ...(bt.act.text ? { on: bt.act.text } : {}),
      result: time(bt.S),
      source: [time(B), time(end.realEnd)],
      seconds: r2(parts.reduce((n, p) => n + p.to - p.from + (p.hold ?? 0), 0)),
      shots: [...new Set(parts.map((p) => (p.crop === s0 ? plan[0] : p.crop === s1 ? plan[1] : p.crop === s2 ? plan[2] : 'push-in')))],
      why: [...won, ...(!info.Tg && !bt.marked ? ['no click or text to frame: the result is the biggest block of new text; use "show" or "until" for something specific'] : []), ...(info.rowCut && !inside(info.F, s1) ? ['only the part of the row near the target fits in the frame'] : []), ...(info.sparse ? ['the result screen shows almost no new text (still loading?): set "until" to what the viewer should see'] : []), ...why],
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
  const d = await described(recipe.capture, { allowFrames: true });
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
  // The tail extends the final shot and its caption. Transitions must finish within the cut.
  const total = t + (recipe.tail ?? 0);
  const nameOf = (c, i) => c.name ?? `#${i + 1}`;
  // shots: runs of cuts that continue in time (a camera move inside one take)
  const shots = [];
  out.forEach((c, i) => {
    const prev = out[i - 1];
    if (prev && Math.abs(c.from - prev.to) < 0.02) shots[shots.length - 1].cuts.push(c);
    else shots.push({ cuts: [c], i });
  });
  for (const s of shots) {
    const len = (s === shots.at(-1) ? total : s.cuts.at(-1).outEnd) - s.cuts[0].outStart;
    if (len < 1.2) add('warn', 'short', nameOf(s.cuts[0], s.i), `on screen ${len.toFixed(2)}s: too short to take in (keep shots 1.2 s or longer)`, 'extend "to", add "hold", or merge it into a neighbour');
  }
  // between two moments that are not one take: did the screen change in between (another screen)?
  const switchBetween = (t0, t1) => d.changes.some((x) => x.kind === 'switch' && x.start >= t0 - 0.05 && x.start <= t1 + 0.05);
  out.forEach((c, i) => {
    const name = nameOf(c, i);
    const prev = out[i - 1];
    const next = out[i + 1];
    const len = c.outEnd - c.outStart;
    if (c.to - c.from < 0.02) add('error', 'empty', name, `plays nothing (from ${c.from}s to ${c.to}s)`, '"to" must be after "from"');
    if (prev && c.transition === 'glide' && c.from - prev.to > 0.3 && d.changes.some((x) => x.start < c.from && x.end > prev.to && visible(ctx, x))) {
      add('warn', 'glide-skip', name, `glides across ${r2(c.from - prev.to)}s of skipped time while the screen changed: one screen morphs into another`, '"transition": "fade"');
    }
    if (prev && c.from < prev.to - 0.02) add('warn', 'backwards', name, `starts at ${c.from}s, before the previous part ends (${prev.to}s): it replays footage the viewer has seen`, 'cuts go forward in capture time');
    if (c.transition && (c.transitionDuration ?? 0.5) > len + 0.01) {
      add('warn', 'transition', name, `its ${c.transition} lasts ${c.transitionDuration ?? 0.5}s but the part is on screen ${len.toFixed(2)}s: the camera snaps at the end`, 'shorten "transitionDuration" or lengthen the part');
    }
    // a framing shown for a moment before the camera moves on reads as a flicker
    if (next && Math.abs(next.from - c.to) < 0.02 && next.transition === 'glide' && (next.transitionDuration ?? 0.5) < 1.5 && len < 0.45) {
      add('warn', 'flash', name, `this framing is on screen ${len.toFixed(2)}s before the camera moves on`, 'drop the move or give the framing ~0.6 s');
    }
    // seams: a cut that starts or ends while the screen is changing shows a frame of the other state;
    // with a "hold" that half-drawn frame stays on screen
    const ch = changeAt(ctx, c.from + 0.01);
    if (ch && ch.kind !== 'stream' && (!prev || Math.abs(c.from - prev.to) >= 0.02) && c.transition !== 'fade') {
      add('warn', 'seam', name, `starts at ${c.from}s while the screen changes (${ch.start}-${ch.end}s)`, `start at ${r2(ch.end + 0.05)}s or ${r2(ch.start - 0.05)}s`);
    }
    const ce = changeAt(ctx, c.to - 0.01);
    if (ce && ce.kind !== 'stream' && (c.hold || ((!next || Math.abs(next.from - c.to) >= 0.02) && next?.transition !== 'fade'))) {
      add('warn', 'seam', name, `ends at ${c.to}s while the screen changes (${ce.start}-${ce.end}s)${c.hold ? `, and holds that frame ${c.hold}s` : ''}`, `end at ${r2(ce.start - 0.05)}s or ${r2(ce.end + 0.05)}s`);
    }
    if (prev && !c.transition) {
      const sameTake = Math.abs(c.from - prev.to) < 0.02;
      const same = iou(prev.view, c.view) > 0.85;
      // the classic jump cut: the same picture, a moment later, without a transition
      if (!sameTake && same && c.from - prev.to > 0.3) add('warn', 'jump', name, `same framing as the previous part, ${r2(c.from - prev.to)}s later: things pop in and out`, '"transition": "fade" (a short dissolve says time passed) or another framing');
      else if (sameTake && !same) add('warn', 'jump', name, 'the framing jumps in the middle of a take', '"transition": "glide"');
      else if (cap.video && !same && !switchBetween(prev.to, c.from)) add('info', 'hard-cut', name, 'cuts to another framing of the same screen', '"transition": "glide" reads as one continuous view');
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
      if (tc < c.to - 1e-6) return c.outStart + (tc - c.from) / (c.speed ?? 1);
      if (tc <= c.to) return c === out.at(-1) ? total : c.outEnd;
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
  const skipped = cap.video ? [] : ['seam', 'glide-skip', 'hard-cut', 'fast'];
  if (!d.ocr) skipped.push('text-cut');
  return { duration: r2(total), shots: shots.length, issues, ...(skipped.length ? { skipped } : {}) };
}

// ---------- storyboard sheet ----------
// For every take (cuts that continue in time) the tiles a viewer would remember: its first frame, each
// click in it and its last frame, each in the crop shown at that moment, with name, output time and caption.
export async function storyboardSheet(recipe, opt = {}) {
  const d = await described(recipe.capture);
  const { cap, dir } = d;
  if (!cap.video) throw new Error('storyboard sheet needs a video capture; for a browser capture, render the recipe and use "agentshot frames <product>/<asset>"');
  const video = path.join(dir, cap.video);
  // A mark on the last visible frame may be later than its timestamp. Seeking
  // past that timestamp produces no tile, especially with variable frame rates.
  const lastFrame = probeVideo(video).times.at(-1);
  const scale = cap.scale ?? 1;
  const base = recipe.crop ?? recipe.cuts?.find((c) => c.crop)?.crop;
  const cuts = recipe.cuts?.length ? recipe.cuts : [{ from: 0, to: cap.duration }];
  const tmp = path.join(ROOT, '.cache', 'storyboard', String(process.pid));
  fs.mkdirSync(tmp, { recursive: true });
  const width = Number(opt.width ?? 400);
  // every tile the same size (ffmpeg's tile filter restarts when the frame size changes)
  const tileH = Math.round(width / (base ? base[2] / base[3] : cap.viewport.width / cap.viewport.height) / 2) * 2;
  const font = os.labelFont ? `fontfile='${os.labelFont}':` : '';
  const viewOf = (c) => (c.crop ?? base ? fitCrop(c.crop ?? base, base[2] / base[3], cap) : [0, 0, cap.viewport.width, cap.viewport.height]);
  // output times and takes
  let t = 0;
  const out = cuts.map((c) => {
    const o = { ...c, outStart: t };
    t += (c.to - c.from) / (c.speed ?? 1) + (c.hold ?? 0);
    o.outEnd = t;
    return o;
  });
  const takes = [];
  out.forEach((c, i) => {
    if (i && Math.abs(c.from - out[i - 1].to) < 0.02) takes[takes.length - 1].push(c);
    else takes.push([c]);
  });
  const outAt = (c, tc) => c.outStart + (tc - c.from) / (c.speed ?? 1);
  const tiles = [];
  const tile = (c, tc, outT, what, n) => {
    const px = viewOf(c).map((x) => Math.round(x * scale));
    const caption = (recipe.annotations ?? []).find((a) => a.type === 'text' && a.start <= tc + 0.01 && a.end >= tc - 0.01)?.text ?? '';
    const labelFile = path.join(tmp, `${tiles.length}.txt`);
    // two lines as two drawtext filters (a newline inside a textfile shows as a box glyph)
    fs.writeFileSync(labelFile, `${n}. ${c.name ?? ''}  ${what} at ${outT.toFixed(1)}s${what === 'start' && c.transition ? ` [${c.transition}]` : ''}${what === 'end' && c.hold ? ` +${c.hold}s still` : ''}`, 'utf8');
    fs.writeFileSync(labelFile + '2', caption || ' ', 'utf8');
    const file = path.join(tmp, `${String(tiles.length).padStart(3, '0')}.png`);
    const esc = (f) => f.replace(/\\/g, '/').replace(':', '\\:');
    const fsz = Math.round(width / 28);
    ffmpeg([
      '-ss', String(clamp(tc, 0, lastFrame)), '-i', video, '-frames:v', '1',
      '-vf', `crop=${px[2]}:${px[3]}:${px[0]}:${px[1]},scale=${width}:${tileH},pad=iw:ih+${Math.round(width / 7)}:0:${Math.round(width / 7)}:0x202020,drawtext=${font}textfile='${esc(labelFile)}':x=6:y=6:fontsize=${fsz}:fontcolor=white,drawtext=${font}textfile='${esc(labelFile + '2')}':x=6:y=${12 + fsz}:fontsize=${fsz}:fontcolor=white`,
      file,
    ]);
    tiles.push(file);
  };
  try {
    takes.forEach((take, k) => {
      const first = take[0];
      const last = take[take.length - 1];
      tile(first, first.from + 0.02, first.outStart, 'start', k + 1);
      for (const c of take) {
        for (const click of cap.clicks.filter((x) => x.t > c.from + 0.05 && x.t < c.to - 0.05)) tile(c, click.t, outAt(c, click.t), 'click', k + 1);
      }
      tile(last, Math.max(last.from, last.to - 0.06), last.outEnd, 'end', k + 1);
    });
    if (!tiles.length) throw new Error('no shots to show');
    const cols = Number(opt.cols ?? Math.min(4, tiles.length));
    const file = path.resolve(opt.out ?? path.join(ROOT, '.cache', 'frames', `storyboard-${recipe.name ?? recipe.capture}.png`));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    ffmpeg(['-framerate', '1', '-i', path.join(tmp, '%03d.png'), '-vf', `tile=${cols}x${Math.ceil(tiles.length / cols)}:padding=6:color=0x101010`, '-frames:v', '1', file]);
    return { file, takes: takes.length, tiles: tiles.length };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
