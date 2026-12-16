// Local overrides only. The original, unmerged recipe is the basis for downloads.
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { CutsPanel } from './CutsPanel';
import { SoundPanel, type Preset } from './SoundPanel';
import { PRESETS } from './components/Background';
import { deviceOf, layout } from './lib/geometry';
import { cameraAt, captureTime, timeMap, zoomSegments } from './lib/timeline';
import type { Annotation, Capture, Recipe, Target } from './lib/types';
import './editor.css';

type Props = {
  recipe: Recipe;
  originalZoom: Recipe['zoom'];
  cap: Capture;
  time: number;
  change: (patch: Partial<Recipe>, seconds?: number) => void;
  seek: (time: number) => void;
  playing: boolean;
  pause: () => void;
  reset: () => void;
  download: () => void;
  dirty: boolean;
  sounds: Preset[];
  stale: boolean;
};

function Slider({ name, value, min, max, unit, set }: {
  name: string; value: number; min: number; max: number; unit: string; set: (n: number) => void;
}) {
  return <label className="control">{name}
    <input type="range" min={min} max={max} value={value} onChange={(e) => set(e.target.valueAsNumber)} />
    <output>{value}{unit}</output>
  </label>;
}

export function Editor({ recipe: r, originalZoom, cap, time, change, pause, seek, playing, reset, download, dirty, sounds, stale }: Props) {
  const [tab, setTab] = useState(() => !r.shot && sounds.length && location.hash === '#sound' ? 'Sound' : 'Style');
  const previousAudio = React.useRef<Recipe['audio']>(r.audio);
  if (r.audio) previousAudio.current = r.audio;
  const [saved, setSaved] = useState(false);
  React.useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 1800);
    return () => clearTimeout(timer);
  }, [saved]);
  const manual = Array.isArray(originalZoom) && originalZoom.length ? originalZoom : undefined;
  const [target, setTarget] = useState('');
  const [drawing, setDrawing] = useState(false);
  const [kind, setKind] = useState<'spotlight' | 'outline' | 'blur' | 'text'>('spotlight');
  const device = deviceOf(r, cap);
  const phone = device.startsWith('iphone');
  const pointer = r.pointer ?? (cap.device === 'iphone' ? 'touch' : 'cursor');
  const map = timeMap(r, cap);
  const tc = captureTime(map, time);
  const song = r.audio && r.audio.music;
  const cut = map.cuts.find((c) => c.outEnd > time) ?? map.cuts.at(-1);
  const zoom = r.shot ? 1 : cameraAt(zoomSegments(r, cap, map), time).s;
  const scale = r.shot ? r.renderScale ?? (r.width < 2000 ? 2 : 1) : 1;
  const k = layout(r, cap, r.width, r.height, cut?.crop ?? r.crop).k;
  const ratio = k * zoom * scale / (cap.scale ?? 1);
  const list = r.annotations ?? [];
  const targets = new Map<string, Target>();
  for (const key of Object.keys(r.shot ? cap.shots[r.shot].elements : cap.elements)) targets.set(key, key);
  // A transient menu may no longer be present in the last frame. Use its shot's own box.
  if (!r.shot) {
    for (const [shot, { elements }] of Object.entries(cap.shots)) {
      for (const [key, b] of Object.entries(elements)) targets.set(`${shot} / ${key}`, [b.x, b.y, b.w, b.h]);
    }
    cap.clicks.forEach((c, i) => targets.set(`Click ${i + 1} · ${c.t.toFixed(2)}s`, [c.x - 26, c.y - 16, 52, 32]));
  }
  const selected = targets.get(target) ?? targets.values().next().value;
  const add = (box?: Target) => {
    const timing = r.shot ? {} : { ...(time > 0 ? { start: +Math.max(0, tc - 0.25).toFixed(3) } : {}), end: +(tc + 1.5).toFixed(3) };
    const a: Annotation = kind === 'text'
      ? { type: 'text', text: 'Caption', at: [0.5, 0.86], color: '#fff', background: '#252438', size: 0.036, ...timing }
      : { type: kind, target: box ?? selected!, ...timing };
    change({ annotations: [...list, a] });
    setDrawing(false);
  };
  const update = (i: number, patch: Partial<Annotation>) =>
    change({ annotations: list.map((a, j) => i === j ? { ...a, ...patch } as Annotation : a) });

  return <aside className="editor" aria-label="Recipe editor">
    <div className="ed-head">
      {['Style', ...(!r.shot ? ['Clips', ...(sounds.length ? ['Sound'] : [])] : []), 'Effects'].map((name) =>
        <button key={name} aria-pressed={tab === name} onClick={() => { setTab(name); setDrawing(false); }}>
          {name === 'Effects' ? 'Effects · ' + list.length : name}
        </button>)}
    </div>
    <div className="ed-content" key={tab}>
      {tab === 'Clips' ? <CutsPanel recipe={r} cap={cap} time={time} change={change} seek={seek}
        bpm={song ? song.bpm ?? sounds.find((s) => 'synth:' + s.id === song.src)?.bpm : undefined} /> :
       tab === 'Sound' ? <SoundPanel sounds={sounds} track={r.audio} sourceTime={tc} canCue={tc < (cut?.to ?? 0)}
        cap={cap} cuts={map.cuts} playing={playing} pause={pause} change={(audio) => change({ audio })} /> :
       tab === 'Style' ? <>
        <h3>Background</h3>
        <div className="swatches">{Object.entries(PRESETS).map(([name, background]) =>
          <button key={name} title={name} aria-label={name} aria-pressed={(r.background ?? 'peach') === name}
            style={{ background }} onClick={() => change({ background: name })} />)}</div>
        <h3>Frame</h3>
        <label className="control">Device
          <select value={device} onChange={(e) => change({ device: e.target.value as Recipe['device'] })}>
            {['none', 'browser', 'window', 'iphone-black', 'iphone-natural', 'iphone-white'].map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
        <Slider name="Padding" min={0} max={35} unit="%" value={Math.round(100 * (r.padding ?? (phone ? 0.07 : 0.08)))} set={(n) => change({ padding: n / 100 })} />
        <Slider name="Tilt" min={-24} max={24} unit="°" value={r.tilt ?? 0} set={(tilt) => change({ tilt })} />
        {!r.shot && <>
          <h3>Motion</h3>
          <label className="control">Pointer
            <select value={pointer} onChange={(e) => change({ pointer: e.target.value as Recipe['pointer'] })}>
              {['cursor', 'touch', 'none'].map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
          {pointer === 'cursor' && <label className="control">Smooth clicks
            <input type="checkbox" checked={r.cursorMotion === 'smooth'} onChange={(e) => change({ cursorMotion: e.target.checked ? 'smooth' : 'recorded' })} />
          </label>}
          {pointer !== 'none' && <Slider name="Size" min={50} max={200} unit="%" value={Math.round((r.cursorSize ?? 1) * 100)} set={(n) => change({ cursorSize: n / 100 })} />}
          <label className="control">Camera
            <select value={r.zoom === 'auto' ? 'auto' : r.zoom?.length ? 'manual' : 'off'}
              onChange={(e) => change({ zoom: e.target.value === 'auto' ? 'auto' : e.target.value === 'manual' ? manual : [] })}>
              <option value="off">Fixed</option><option value="auto">Follow clicks</option>
              {manual && <option value="manual">Recipe zoom</option>}
            </select>
          </label>
          {r.zoom === 'auto' && <Slider name="Zoom" min={100} max={220} unit="%" value={Math.round((r.zoomScale ?? 1.4) * 100)} set={(n) => change({ zoomScale: n / 100 })} />}
          <h3>Export</h3>
          <label className="control">Quality
            <select value={r.crf ?? 16} onChange={(e) => change({ crf: Number(e.target.value) })}>
              <option value={12}>Fine · 12</option><option value={16}>Standard · 16</option><option value={21}>Compact · 21</option>
              {r.crf != null && ![12, 16, 21].includes(r.crf) && <option value={r.crf}>Custom · {r.crf}</option>}
            </select>
          </label>
          {previousAudio.current && <label className="control">Include audio
            <input type="checkbox" checked={!!r.audio} onChange={(e) => change({ audio: e.target.checked ? previousAudio.current : false })} />
          </label>}
        </>}
        {!r.compare && <p className={ratio > 1.05 ? 'warning' : 'footnote'}>
          {ratio > 1.05 ? `Enlarged ${ratio.toFixed(2)}×. Capture at higher resolution or reduce zoom for sharper text.` :
            `Source ${Math.round(cap.viewport.width * cap.scale)} × ${Math.round(cap.viewport.height * cap.scale)} · ${Math.round(ratio * 100)}% scale`}
        </p>}
      </> : <>
        <h3>{r.shot ? 'Add to still' : `Add at source ${tc.toFixed(2)}s`}</h3>
        <div className="control">
          <select aria-label="Effect" value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setDrawing(false); }}>
            <option value="spotlight">Spotlight</option><option value="outline">Outline</option>
            <option value="blur">Blur</option><option value="text">Caption</option>
          </select>
          <button disabled={kind !== 'text' && !selected} onClick={() => add()}>+ Add</button>
        </div>
        {kind !== 'text' && <select aria-label="Target" value={target} onChange={(e) => setTarget(e.target.value)}>
          {targets.size ? [...targets.keys()].map((s) => <option key={s}>{s}</option>) : <option>No targets in capture</option>}
        </select>}
        {kind !== 'text' && (r.tilt ? <p className="footnote">Set tilt to 0° to draw a region.</p> :
          <button className="draw" aria-pressed={drawing} onClick={() => { pause(); setDrawing(!drawing); }}>
            {drawing ? 'Drag on screen · Cancel' : 'Draw on screen'}
          </button>)}
        {drawing && !r.tilt && <RegionPicker cap={cap} add={add} />}
        {list.map((a, i) => <section key={i}>
          <div className="control"><b>{a.type}</b>
            <button onClick={() => change({ annotations: list.filter((_, j) => j !== i) })} aria-label={`Remove effect ${i + 1}`}>Remove</button>
          </div>
          {a.type === 'text' && <>
            <input type="text" aria-label="Caption" value={a.text} onChange={(e) => update(i, { text: e.target.value })} />
            {!r.shot && <label className="control">Motion<select value={a.motion ?? 'rise'} onChange={(e) => update(i, { motion: e.target.value as 'rise' | 'fade' | 'pop' })}>
              <option>rise</option><option>fade</option><option>pop</option></select></label>}
            {!r.shot && <Slider name="Fade" min={10} max={1500} unit="ms" value={Math.round((a.fade ?? 0.35) * 1000)} set={(n) => update(i, { fade: n / 1000 })} />}
          </>}
          {a.type === 'spotlight' && <Slider name="Dim" min={0} max={95} unit="%" value={Math.round((a.dim ?? 0.42) * 100)} set={(n) => update(i, { dim: n / 100 })} />}
          {!r.shot && <div className="control">{(['start', 'end'] as const).map((field) => <label key={field}>{field}
            <input type="number" step="0.05" min="0" placeholder={field === 'start' ? '0' : 'End'} value={a[field] ?? ''}
              onChange={(e) => update(i, { [field]: e.target.value === '' ? undefined : Math.max(0, e.target.valueAsNumber) })} />
          </label>)}</div>}
        </section>)}
      </>}
    </div>
    {stale && <p className="warning">File changed. Download your edits or reset to reload.</p>}
    <div className="ed-actions">
      <button disabled={!dirty && !stale} onClick={reset}>Reset</button>
      <button className="download" onClick={() => { download(); setSaved(true); }}>{saved ? 'Download started' : 'Download JSON'}</button>
    </div>
  </aside>;
}

// Use the browser's final rectangles to undo the preview scale, camera zoom and crop.
// The first image holds the current frame even when a previous frame is fading out.
function RegionPicker({ cap, add }: { cap: Capture; add: (box: Target) => void }) {
  const [start, setStart] = useState<number[]>();
  const [rect, setRect] = useState<React.CSSProperties>();
  const canvas = document.getElementById('preview-canvas');
  if (!canvas) return null;
  const point = (e: React.PointerEvent) => {
    const screen = canvas.querySelector('[data-capture-screen]')?.getBoundingClientRect();
    const image = canvas.querySelector('[data-capture-screen] > img')?.getBoundingClientRect();
    if (!screen || !image) return;
    const x = Math.max(screen.left, Math.min(screen.right, e.clientX));
    const y = Math.max(screen.top, Math.min(screen.bottom, e.clientY));
    return [x, y, (x - image.left) * cap.viewport.width / image.width, (y - image.top) * cap.viewport.height / image.height];
  };
  return createPortal(<div className="picker" onPointerDown={(e) => {
    if (!e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setStart(point(e));
  }} onPointerMove={(e) => {
    const p = point(e);
    if (!start || !p || !e.isPrimary) return;
    const b = canvas.getBoundingClientRect();
    setRect({ left: Math.min(start[0], p[0]) - b.left, top: Math.min(start[1], p[1]) - b.top,
      width: Math.abs(start[0] - p[0]), height: Math.abs(start[1] - p[1]) });
  }} onLostPointerCapture={() => { setStart(undefined); setRect(undefined); }}
  onPointerUp={(e) => {
    const p = point(e);
    if (!start || !p || !e.isPrimary) return;
    const w = Math.round(Math.abs(start[2] - p[2]));
    const h = Math.round(Math.abs(start[3] - p[3]));
    if (w >= 2 && h >= 2) add([Math.round(Math.min(start[2], p[2])), Math.round(Math.min(start[3], p[3])), w, h]);
  }}>{rect && <div style={rect} />}</div>, canvas);
}
