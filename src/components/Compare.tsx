import React from 'react';
import { clamp01, easeInOut } from '../lib/timeline';
import { layout, type Layout } from '../lib/geometry';
import type { Capture, Recipe } from '../lib/types';
import { font } from '../fonts';
import { asset, type Ctx } from './Source';

type Spec = NonNullable<Recipe['compare']>;

// Where the divider is (0 = left edge of the screen, 1 = right edge) at capture time tc.
export function splitAt(spec: Spec, tc: number): number {
  const s = spec.sweep;
  if (!s) return clamp01(spec.split ?? 0.5);
  const k = easeInOut(clamp01((tc - s.start) / Math.max(0.001, s.end - s.start)));
  return clamp01(s.from + (s.to - s.from) * k);
}

// "Before" layer: another shot of the capture shown left of the divider, over the main screen.
export const CompareBefore: React.FC<{ ctx: Ctx; spec: Spec; w: number; h: number; split: number; style?: React.CSSProperties }> = ({
  ctx,
  spec,
  w,
  h,
  split,
  style,
}) => {
  const shot = ctx.cap.shots[spec.shot];
  if (!shot) throw new Error(`compare: capture "${ctx.cap.name}" has no shot "${spec.shot}". Shots: ${Object.keys(ctx.cap.shots).join(', ') || 'none'}`);
  return (
    <img
      src={asset(ctx.assetBase, `captures/${ctx.cap.name}/${shot.file}`)}
      style={{ position: 'absolute', left: 0, top: 0, width: w, height: h, display: 'block', clipPath: split < 1 ? `inset(0 ${(1 - split) * 100}% 0 0)` : undefined, ...style }}
    />
  );
};

// "side" mode: one device per half of the canvas. padding applies within each half, and the two
// devices move a quarter of it towards each other so they read as a pair.
export function sideLayouts(recipe: Recipe, cap: Capture, W: number, H: number): { before: Layout; after: Layout } {
  const half = layout({ ...recipe, position: [0.5, recipe.position?.[1] ?? 0.5] }, cap, W / 2, H);
  const pad = (W / 2 - half.outer.w) / 2;
  const shift = (L: Layout, dx: number): Layout => ({
    ...L,
    outer: { ...L.outer, x: L.outer.x + dx },
    screen: { ...L.screen, x: L.screen.x + dx },
    content: { ...L.content, x: L.content.x + dx },
  });
  return { before: shift(half, pad / 2), after: shift(half, W / 2 - pad / 2) };
}

// "side" mode label: centred under its device, or inside the screen's bottom edge when there is no room.
export const CompareLabel: React.FC<{ L: Layout; H: number; S: number; text: string; at?: 'top' | 'bottom'; labelFont?: string }> = ({
  L,
  H,
  S,
  text,
  at,
  labelFont,
}) => {
  if (!text) return null;
  const fs = S * 0.022;
  const h = fs * 1.2 + S * 0.016;
  const below = L.outer.y + L.outer.h + S * 0.022;
  const above = L.outer.y - S * 0.022 - h;
  const y = at === 'top' ? (above >= 0 ? above : L.screen.y + S * 0.02) : below + h <= H ? below : L.screen.y + L.screen.h - S * 0.02 - h;
  return (
    <div
      style={{
        position: 'absolute',
        left: L.outer.x + L.outer.w / 2,
        top: y,
        transform: 'translateX(-50%)',
        background: 'rgba(18,20,40,.82)',
        color: '#fff',
        fontFamily: font(labelFont),
        fontWeight: 600,
        fontSize: fs,
        lineHeight: 1.2,
        padding: `${S * 0.008}px ${S * 0.02}px`,
        borderRadius: S,
        whiteSpace: 'nowrap',
      }}
    >
      {text}
    </div>
  );
};

// Divider line with a round handle and the two labels, drawn over the screen in canvas px.
export const CompareDivider: React.FC<{ L: Layout; spec: Spec; split: number; S: number; accent: string; labelFont?: string }> = ({
  L,
  spec,
  split,
  S,
  accent,
  labelFont,
}) => {
  const { x, y, w, h } = L.screen;
  const cx = x + w * split;
  const line = Math.max(2, S * 0.0035);
  const knob = S * 0.052;
  const [before, after] = spec.labels ?? ['Before', 'After'];
  const top = (spec.labelsAt ?? 'top') === 'top';
  const m = S * 0.022;
  // Labels sit in the screen's top (or bottom) corners and fade out as the divider covers them.
  const pill = (text: string, side: 'left' | 'right', visible: number) => {
    if (!text || visible < 0.02) return null;
    const tx = side === 'right' ? '-100%' : '0';
    const ty = top ? '0' : '-100%';
    return (
      <div
        style={{
          position: 'absolute',
          left: side === 'left' ? x + m : x + w - m,
          top: top ? y + m : y + h - m,
          transform: `translate(${tx}, ${ty})`,
          background: 'rgba(18,20,40,.78)',
          color: '#fff',
          fontFamily: font(labelFont),
          fontWeight: 600,
          fontSize: S * 0.016,
          padding: `${S * 0.008}px ${S * 0.017}px`,
          borderRadius: S,
          whiteSpace: 'nowrap',
          opacity: Math.min(1, visible * 4),
        }}
      >
        {text}
      </div>
    );
  };
  // the divider fades out at the edges, so a sweep starts and ends on a clean screen
  const edge = Math.min(1, split / 0.04, (1 - split) / 0.04);
  if (edge <= 0) return null;
  return (
    <div style={{ opacity: edge }}>
      <div style={{ position: 'absolute', left: x, top: y, width: w, height: h, overflow: 'hidden', pointerEvents: 'none' }}>
        <div
          style={{
            position: 'absolute',
            left: cx - x - line / 2,
            top: 0,
            width: line,
            height: h,
            background: '#fff',
            boxShadow: `0 0 ${S * 0.012}px rgba(20,20,50,.35)`,
          }}
        />
      </div>
      <div
        style={{
          position: 'absolute',
          left: cx - knob / 2,
          top: y + h / 2 - knob / 2,
          width: knob,
          height: knob,
          borderRadius: knob,
          background: accent,
          border: `${line}px solid #fff`,
          boxSizing: 'border-box',
          boxShadow: `0 ${S * 0.008}px ${S * 0.024}px rgba(20,20,60,.35)`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <svg width={knob * 0.5} height={knob * 0.5} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 6 3 12l6 6M15 6l6 6-6 6" />
        </svg>
      </div>
      {pill(before, 'left', split)}
      {pill(after, 'right', 1 - split)}
    </div>
  );
};
