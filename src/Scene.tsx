import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from './runtime';
import { Background } from './components/Background';
import { CompareBefore, CompareDivider, CompareLabel, sideLayouts, splitAt } from './components/Compare';
import { DeviceBack, IPhoneOverlay } from './components/Device';
import { CanvasText, Lift, Loupe, Pointer, ScreenAnnotations, presence } from './components/Overlays';
import { Screen, type Ctx } from './components/Source';
import { font } from './fonts';
import { deviceOf, layout, toCanvas } from './lib/geometry';
import { cameraAt, captureTime, timeMap, transitionAt, zoomSegments } from './lib/timeline';
import type { Capture, Recipe } from './lib/types';

// device chrome, steps and labels use Inter
font('Inter');

// Light, low-contrast UIs (cream on cream) read flat in video; a gentle grade restores depth.
const GRADES: Record<string, string> = {
  vivid: 'contrast(1.06) saturate(1.12)',
  rich: 'contrast(1.1) saturate(1.18) brightness(0.98)',
};

export const Scene: React.FC<Recipe> = (recipe) => {
  const frame = useCurrentFrame();
  const { fps, width: W, height: H } = useVideoConfig();
  const cap = recipe.cap as Capture;
  if (!cap) return null;

  // Sizes of labels, loupes and shadows follow the short side so 4:5 and 16:9 match.
  const S = Math.min(W, H);
  const map = timeMap(recipe, cap);
  const still = recipe.shot ? cap.shots[recipe.shot] : null;
  const tc = still ? 0 : captureTime(map, frame / fps);
  const ctx: Ctx = { cap, map, still, tc, assetBase: recipe.assetBase, videoFrames: recipe.videoFrames };
  const elements = still ? still.elements : cap.elements;
  const device = deviceOf(recipe, cap);
  // compare "side": the before shot gets its own device on the left half, the main screen the right half
  const sides = recipe.compare?.mode === 'side' ? sideLayouts(recipe, cap, W, H) : null;
  // the part of the capture shown now: the playing cut's crop, else the recipe's (a hard switch at cuts)
  const t = frame / fps;
  const playing = still ? null : (map.cuts.find((c) => t < c.outEnd) ?? map.cuts[map.cuts.length - 1]);
  const trans = still ? null : transitionAt(map, t, fps);
  const prevCrop = trans ? (trans.prev.crop ?? recipe.crop) : undefined;
  let crop = playing?.crop ?? recipe.crop;
  // glide: the crop travels from the previous part's to this one's, like scrolling the same page
  if (trans?.kind === 'glide' && prevCrop && crop) {
    const [a, b, k] = [prevCrop, crop, trans.k];
    crop = [0, 1, 2, 3].map((n) => a[n] + (b[n] - a[n]) * k) as [number, number, number, number];
  }
  const L = sides ? sides.after : layout(recipe, cap, W, H, crop);
  // fade: the previous part's last image, in its own crop, dissolving over this part
  const fadeL = trans?.kind === 'fade' ? layout(recipe, cap, W, H, prevCrop) : null;
  const accent = recipe.accent ?? '#6d5ce8';
  const common = { L, ctx, S, accent, elements, labelFont: recipe.labelFont ?? recipe.font };
  const annotations = recipe.annotations ?? [];

  const lift = recipe.lift;
  const liftP = lift ? presence(ctx, lift.start, lift.end, 0.6) : 0;

  const cam = still ? { s: 1, focus: null } : cameraAt(zoomSegments(recipe, cap, map), frame / fps);
  const origin = cam.focus ? toCanvas(L, cam.focus) : { x: W / 2, y: H / 2 };
  const tilt = recipe.tilt ?? 0;
  const grade = GRADES[recipe.screenGrade ?? ''] ?? recipe.screenGrade ?? '';
  const statusBar = recipe.statusBar ?? cap.source === 'browser';
  const split = recipe.compare && !sides ? splitAt(recipe.compare, tc) : 0;

  return (
    <AbsoluteFill>
      {/* no background in recipe or style: 'peach', as the Remotion version's composition defaults gave */}
      <Background name={recipe.background ?? 'peach'} grain={recipe.grain} blur={(recipe.backgroundBlur ?? 0) * S} assetBase={recipe.assetBase} />
      <AbsoluteFill style={{ transform: `scale(${cam.s})`, transformOrigin: `${origin.x}px ${origin.y}px` }}>
        <AbsoluteFill
          style={
            tilt
              ? { transform: `perspective(${W * 1.8}px) rotateY(${tilt}deg) rotateX(${tilt * 0.35}deg) rotateZ(${-tilt * 0.12}deg)` }
              : undefined
          }
        >
          {sides && recipe.compare && (
            <>
              <DeviceBack device={device} L={sides.before} url={recipe.url} title={recipe.title} />
              <div
                style={{
                  position: 'absolute',
                  left: sides.before.screen.x,
                  top: sides.before.screen.y,
                  width: sides.before.screen.w,
                  height: sides.before.screen.h,
                  borderRadius: device === 'browser' || device === 'window' ? `0 0 ${S * 0.01}px ${S * 0.01}px` : sides.before.radius,
                  overflow: 'hidden',
                  background: '#fff',
                }}
              >
                <CompareBefore ctx={ctx} spec={recipe.compare} w={sides.before.screen.w} h={sides.before.screen.h} split={1} style={{ filter: grade || undefined }} />
              </div>
              {device.startsWith('iphone') && <IPhoneOverlay L={sides.before} statusBar={statusBar} />}
              <CompareLabel L={sides.before} H={H} S={S} text={(recipe.compare.labels ?? ['Before', 'After'])[0]} at={recipe.compare.labelsAt} labelFont={recipe.labelFont ?? recipe.font} />
              <CompareLabel L={L} H={H} S={S} text={(recipe.compare.labels ?? ['Before', 'After'])[1]} at={recipe.compare.labelsAt} labelFont={recipe.labelFont ?? recipe.font} />
            </>
          )}
          <DeviceBack device={device} L={L} url={recipe.url} title={recipe.title} />
          <div
            data-capture-screen=""
            style={{
              position: 'absolute',
              left: L.screen.x,
              top: L.screen.y,
              width: L.screen.w,
              height: L.screen.h,
              borderRadius: device === 'browser' || device === 'window' ? `0 0 ${S * 0.01}px ${S * 0.01}px` : L.radius,
              overflow: 'hidden',
              background: '#fff',
            }}
          >
            <Screen
              ctx={ctx}
              w={L.content.w}
              h={L.content.h}
              style={{
                left: L.content.x - L.screen.x,
                top: L.content.y - L.screen.y,
                filter:
                  [grade, lift ? `saturate(${1 - 0.45 * liftP}) blur(${0.6 * liftP * L.k}px)` : ''].filter(Boolean).join(' ') || undefined,
              }}
            />
            {trans && fadeL && (
              <Screen
                ctx={ctx}
                w={fadeL.content.w}
                h={fadeL.content.h}
                atFrame={trans.prevFrame}
                style={{ left: fadeL.content.x - L.screen.x, top: fadeL.content.y - L.screen.y, opacity: 1 - trans.k, filter: grade || undefined }}
              />
            )}
            {recipe.compare && !sides && <CompareBefore ctx={ctx} spec={recipe.compare} w={L.screen.w} h={L.screen.h} split={split} />}
            {lift && <AbsoluteFill style={{ background: `rgba(30,26,48,${(lift.dim ?? 0.16) * liftP})` }} />}
          </div>
          {device.startsWith('iphone') && <IPhoneOverlay L={L} statusBar={statusBar} />}
          {recipe.compare && !sides && <CompareDivider L={L} spec={recipe.compare} split={split} S={S} accent={accent} labelFont={recipe.labelFont ?? recipe.font} />}
          <ScreenAnnotations {...common} list={annotations} W={W} H={H} />
          {lift && <Lift {...common} spec={lift} device={device} />}
          {recipe.loupe && <Loupe {...common} spec={recipe.loupe} />}
          {!still && recipe.pointer !== 'none' && (
            <Pointer
              L={L}
              cap={cap}
              tc={tc}
              S={S}
              accent={accent}
              size={recipe.cursorSize}
              smoothCut={recipe.cursorMotion === 'smooth' && playing ? playing : undefined}
              kind={recipe.pointer ?? (cap.device === 'iphone' ? 'touch' : 'cursor')}
            />
          )}
        </AbsoluteFill>
      </AbsoluteFill>
      <CanvasText list={annotations} ctx={ctx} W={W} H={H} S={S} defaultFont={recipe.font} />
    </AbsoluteFill>
  );
};
