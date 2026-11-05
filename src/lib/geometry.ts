import type { Box, Capture, Recipe, Target, Point } from './types';

// Device chrome in screen points (iPhone) or as a share of screen width (browser/window).
export const IPHONE = { bezel: 7, rim: 3.5, screenRadius: 55, island: { w: 124, h: 36, top: 11 } };
export const BROWSER_BAR = 0.038;
export const WINDOW_BAR = 0.026;

export type Layout = {
  outer: Box; // device incl. chrome, in canvas px
  screen: Box; // the visible screen area inside the device, in canvas px
  // the whole captured viewport in canvas px: equals `screen` unless a crop shows only part of it
  // (then it is larger and extends past the device; screen points map through it)
  content: Box;
  k: number; // canvas px per screen point
  radius: number; // screen corner radius in canvas px
};

export function deviceOf(recipe: Recipe, cap: Capture): NonNullable<Recipe['device']> {
  if (recipe.device) return recipe.device;
  if (cap.device === 'iphone') return 'iphone-black';
  return cap.source === 'browser' ? 'browser' : 'none';
}

// A crop widened (or heightened) around its centre to the frame's proportions, kept inside the viewport.
export function fitCrop(crop: Box, aspect: number, cap: Capture): Box {
  let { x, y, w, h } = crop;
  if (w / h < aspect) {
    const nw = h * aspect;
    x -= (nw - w) / 2;
    w = nw;
  } else {
    const nh = w / aspect;
    y -= (nh - h) / 2;
    h = nh;
  }
  const { width: VW, height: VH } = cap.viewport;
  x = Math.min(Math.max(0, x), Math.max(0, VW - w));
  y = Math.min(Math.max(0, y), Math.max(0, VH - h));
  return { x, y, w, h };
}

const asBox = (c: [number, number, number, number]): Box => ({ x: c[0], y: c[1], w: c[2], h: c[3] });

// `crop` (screen points) is the region visible right now; the device shape always follows the
// recipe's crop (or the first cut crop), so the frame does not change size between parts.
export function layout(recipe: Recipe, cap: Capture, W: number, H: number, crop?: [number, number, number, number]): Layout {
  const base = recipe.crop ?? recipe.cuts?.find((c) => c.crop)?.crop;
  const view = base ? fitCrop(asBox(crop ?? base), base[2] / base[3], cap) : null;
  const { width: vw, height: vh } = view ? { width: view.w, height: view.h } : cap.viewport;
  const device = deviceOf(recipe, cap);
  const pad = recipe.padding ?? (device.startsWith('iphone') ? 0.07 : 0.08);
  const availW = W * (1 - 2 * pad);
  const availH = H * (1 - 2 * pad);

  // Chrome size as a function of k (px per point): outerW = a*k, outerH = b*k
  let a = vw;
  let b = vh;
  let left = 0;
  let top = 0;
  if (device.startsWith('iphone')) {
    const c = IPHONE.bezel + IPHONE.rim;
    a = vw + 2 * c;
    b = vh + 2 * c;
    left = c;
    top = c;
  } else if (device === 'browser' || device === 'window') {
    const bar = vw * (device === 'browser' ? BROWSER_BAR : WINDOW_BAR);
    b = vh + bar;
    top = bar;
  }
  const k = Math.min(availW / a, availH / b);
  const [px, py] = recipe.position ?? [0.5, 0.5];
  const outer = { w: a * k, h: b * k, x: W * px - (a * k) / 2, y: H * py - (b * k) / 2 };
  const screen = { x: outer.x + left * k, y: outer.y + top * k, w: vw * k, h: vh * k };
  const content = view
    ? { x: screen.x - view.x * k, y: screen.y - view.y * k, w: cap.viewport.width * k, h: cap.viewport.height * k }
    : screen;
  const radius = device.startsWith('iphone') ? IPHONE.screenRadius * k : device === 'none' ? Math.min(W, H) * 0.012 : 0;
  return { outer, screen, content, k, radius };
}

export const toCanvas = (L: Layout, p: Point): Point => ({ x: L.content.x + p.x * L.k, y: L.content.y + p.y * L.k });

export const boxToCanvas = (L: Layout, b: Box): Box => ({
  x: L.content.x + b.x * L.k,
  y: L.content.y + b.y * L.k,
  w: b.w * L.k,
  h: b.h * L.k,
});

function unknown(t: string, elements: Record<string, Box>): Error {
  return new Error(`Unknown target "${t}". Known elements: ${Object.keys(elements).join(', ') || 'none (use [x, y] or [x, y, w, h] in screen points)'}`);
}

export function resolveBox(t: Target, elements: Record<string, Box>): Box {
  if (Array.isArray(t)) {
    if (t.length === 4) return { x: t[0], y: t[1], w: t[2], h: t[3] };
    return { x: t[0] - 1, y: t[1] - 1, w: 2, h: 2 };
  }
  const b = elements[t];
  if (!b) throw unknown(t, elements);
  return b;
}

// anchor is a point inside the box as fractions, [0.5, 0.5] being its centre.
export function resolvePoint(t: Target, elements: Record<string, Box>, cap: Capture, anchor: [number, number] = [0.5, 0.5]): Point {
  if (Array.isArray(t) && t.length === 2) return { x: t[0], y: t[1] };
  if (t === 'center') return { x: cap.viewport.width / 2, y: cap.viewport.height / 2 };
  const b = resolveBox(t, elements);
  return { x: b.x + b.w * anchor[0], y: b.y + b.h * anchor[1] };
}
