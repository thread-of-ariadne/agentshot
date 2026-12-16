// Trim in capture seconds. The bottom scrubber and clip list use output seconds.
import React, { useState } from 'react';
import { captureTime, timeMap } from './lib/timeline';
import type { Capture, Cut, Recipe } from './lib/types';

type Props = {
  recipe: Recipe;
  cap: Capture;
  bpm?: number;
  time: number;
  seek: (time: number) => void;
  change: (patch: Partial<Recipe>, seconds?: number) => void;
};

const round = (t: number) => +t.toFixed(4);

export function CutsPanel({ recipe, cap, bpm, time, seek, change }: Props) {
  const map = timeMap(recipe, cap);
  const cuts: Cut[] = recipe.cuts?.length ? recipe.cuts : [{ from: 0, to: cap.duration }];
  const active = map.cuts.findIndex((c) => c.outEnd > time + 1e-8);
  const index = active < 0 ? cuts.length - 1 : active;
  const clip = cuts[index];
  // Web captures use the same source image on both layers, so only a crop change is visible.
  const sameCrop = JSON.stringify(clip.crop ?? recipe.crop) === JSON.stringify(cuts[index - 1]?.crop ?? recipe.crop);
  const canFade = !!cap.video || !sameCrop || clip.transition === 'fade';
  const tc = captureTime(map, time);
  const outputStart = map.cuts[index].outStart;
  const speed = clip.speed ?? 1;
  const frame = 1 / (recipe.fps ?? 60);
  const duration = Math.max(clip.to, cap.duration, frame);
  const gap = Math.min(duration, round(frame * speed));
  // Keep the hold and the source range unchanged. Only the playback rate moves the cut.
  const beat = bpm ? 60 / bpm : 0;
  const end = map.cuts[index].outEnd;
  const nearest = beat ? Math.round(end / beat) * beat : end;
  const rate = (clip.to - clip.from) / (nearest - outputStart - (clip.hold ?? 0));
  const [trim, setTrim] = useState<{ index: number; from: number; to: number }>();
  const { from, to } = trim?.index === index ? trim : clip;
  const update = (patch: Partial<Cut>, t = tc) => {
    const next = { ...clip, ...patch };
    const position = Math.max(0, Math.min(t - next.from, next.to - next.from - frame * (next.speed ?? 1)));
    change({ cuts: cuts.map((c, i) => i === index ? next : c) }, outputStart + position / (next.speed ?? 1));
  };
  const split = () => {
    const { transition, transitionDuration, ...rest } = clip;
    const a = { ...clip, to: round(tc), hold: 0 };
    const b = { ...rest, name: (clip.name ?? 'Clip ' + (index + 1)) + ' · 2', from: round(tc) };
    change({ cuts: [...cuts.slice(0, index), a, b, ...cuts.slice(index + 1)] }, outputStart + (b.from - clip.from) / speed);
  };
  const bound = (key: 'from' | 'to', value: number) => key === 'from'
    ? Math.max(0, Math.min(to - gap, value)) : Math.min(duration, Math.max(from + gap, value));
  const markers = cap.timeline?.filter((e) => e.mark && e.start >= clip.from && e.start < clip.to) ?? [];

  return <>
    <h3>Clips <small>{(map.duration + (recipe.tail ?? 0)).toFixed(2)} s</small></h3>
    <div className="clips">{map.cuts.map((c, i) =>
      <button key={i} aria-pressed={i === index} onClick={() => seek(c.outStart)}>
        <span>{i + 1}</span><b>{c.name || 'Clip ' + (i + 1)}</b><small>{(c.outEnd - c.outStart).toFixed(2)} s</small>
      </button>)}</div>
    <div className="edit-row">
      <button disabled={tc - clip.from < gap || clip.to - tc < gap} onClick={split}>Split here</button>
      <button disabled={cuts.length < 2} onClick={() => change({ cuts: cuts.filter((_, i) => i !== index) },
        index === cuts.length - 1 ? map.cuts[index - 1].outStart : outputStart)}>Remove clip</button>
    </div>
    <h3>Trim source <small>{tc.toFixed(2)} s</small></h3>
    <input type="text" aria-label="Clip name" placeholder="Clip name" value={clip.name ?? ''} onChange={(e) => update({ name: e.target.value })} />
    <div className="trim-track">
      <div style={{ left: 100 * from / duration + '%', right: 100 * (1 - to / duration) + '%' }} />
      {cap.clicks.map((c, i) => <i key={i} style={{ left: 100 * c.t / duration + '%' }} />)}
      <span style={{ left: 100 * tc / duration + '%' }} />
      {(['from', 'to'] as const).map((field) =>
        <input key={field} aria-label={field === 'from' ? 'Trim start' : 'Trim end'} type="range" min={0} max={duration} step="any"
          value={field === 'from' ? from : to}
          onPointerDown={(e) => { seek(time); e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerCancel={() => setTrim(undefined)}
          onPointerUp={() => {
            if (trim) update({ from, to }, field === 'from' ? from : to);
            setTrim(undefined);
          }}
          onChange={(e) => {
            const value = round(bound(field, e.target.valueAsNumber));
            if (e.target.matches(':active')) setTrim({ index, from, to, [field]: value });
            else update({ [field]: value }, value);
          }} />)}
    </div>
    <div className="control">{(['from', 'to'] as const).map((field) =>
      <label key={field}>{field === 'from' ? 'In' : 'Out'}
        <input key={field === 'from' ? from : to} type="number" step="0.01" min={0} max={duration}
          defaultValue={field === 'from' ? from : to}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          onBlur={(e) => {
            const t = e.target.valueAsNumber;
            if (Number.isFinite(t) && t !== clip[field]) {
              const next = round(bound(field, t));
              update({ [field]: next }, next);
              e.target.value = String(next);
            } else e.target.value = String(clip[field]);
          }} />
      </label>)}</div>
    <label className="control">Speed<select value={speed} onChange={(e) => update({ speed: +e.target.value })}>
      {[...new Set([0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, speed])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{+n.toFixed(3)}×</option>)}
    </select></label>
    {!!bpm && <button className="draw" disabled={Math.abs(nearest - end) < frame / 2 || !(rate >= 0.25 && rate <= 4)}
      title="Adjust playback speed to end on the closest music beat" onClick={() => update({ speed: rate })}>
      {Math.abs(nearest - end) < frame / 2 ? 'On beat' : 'Align end to beat'} · {nearest.toFixed(2)} s
    </button>}
    <label className="control">Hold last frame (s)<input type="number" min={0} max={60} step={0.1} value={clip.hold ?? 0}
      onChange={(e) => update({ hold: Math.min(60, Math.max(0, +e.target.value)) })} /></label>
    {index > 0 && <label className="control">Transition<select value={clip.transition ?? ''} onChange={(e) => update({ transition: e.target.value as Cut['transition'] || undefined })}>
      <option value="">Cut</option><option value="fade" disabled={!canFade}>{canFade ? 'Fade' : 'Fade · video or new crop'}</option>
      <option value="glide" disabled={sameCrop || !((clip.crop ?? recipe.crop) && (cuts[index - 1].crop ?? recipe.crop))}>Glide</option>
    </select></label>}
    <label className="control">End hold (s)<input type="number" min={0} max={60} step={0.1} value={recipe.tail ?? 0}
      onChange={(e) => change({ tail: Math.min(60, Math.max(0, +e.target.value)) })} /></label>
    {!!markers.length && <><h3>Recording marks</h3><div className="clips">
      {markers.map((m, i) => <button key={i} onClick={() => seek(outputStart + (m.start - clip.from) / speed)}>
        <b>{m.mark}</b><small>{m.start.toFixed(2)} s</small></button>)}</div></>}
  </>;
}
