// Interactive recipe preview. Keep unsaved overrides separate from source and style defaults.
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { loadCapture, metadata } from './composition';
import { Scene } from './Scene';
import { Editor } from './Editor';
import { timeMap, videoFrameAt } from './lib/timeline';
import type { Capture, Recipe } from './lib/types';
import { FrameProvider, type VideoConfig } from './runtime';

type Loaded = { source: Recipe; recipe: Recipe; cap: Capture; config: VideoConfig; audio: string | null };
type State = { recipe: number; bundle: string; file: string };

async function load(): Promise<Loaded> {
  const res = await fetch('/api/recipe');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  let recipe: Recipe = body.recipe;
  const cap = await loadCapture(recipe);
  const config = metadata(recipe, cap);
  if (body.video) {
    // same frame plan as a render, so the preview extracts only what the recipe shows
    const map = timeMap(recipe, cap);
    const need = new Set<number>();
    for (let f = 0; f < config.durationInFrames; f++) need.add(videoFrameAt(map, f, config.fps, body.video));
    const ex = await fetch('/api/extract', { method: 'POST', body: JSON.stringify({ indices: [...need] }) });
    if (!ex.ok) throw new Error((await ex.json()).error);
    recipe = { ...recipe, videoFrames: { base: `/frames/${body.video.key}/`, times: body.video.times } };
  }
  return { recipe, cap, config, source: body.source, audio: body.audio };
}

class Boundary extends React.Component<{ children: React.ReactNode; reset: unknown }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidUpdate(prev: { reset: unknown }) {
    if (prev.reset !== this.props.reset && this.state.error) this.setState({ error: null });
  }
  render() {
    return this.state.error ? <div style={css.error}>{this.state.error.message}</div> : this.props.children;
  }
}

const fmt = (frame: number, fps: number) => `${(frame / fps).toFixed(2)}s`;

const App: React.FC = () => {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [editing, setEditing] = useState(window.innerWidth >= 1000);
  const [edits, setEdits] = useState<Partial<Recipe>>({});
  const [stale, setStale] = useState(false);
  const dirty = Object.keys(edits).length > 0;
  const modified = useRef(false);
  modified.current = dirty;
  const audio = useRef<HTMLAudioElement>(null);
  const [muted, setMuted] = useState(false);
  const [box, setBox] = useState({ w: window.innerWidth, h: window.innerHeight });
  const stamp = useRef<State | null>(null);

  const reload = () =>
    load()
      .then((d) => {
        if (modified.current) return setStale(true);
        setPlaying(false);
        setData(d);
        setError(null);
        setFrame((f) => Math.min(f, d.config.durationInFrames - 1));
      })
      .catch((e) => setError(String(e.message ?? e)));

  useEffect(() => {
    reload();
    const onResize = () => setBox({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    const poll = setInterval(async () => {
      const s: State = await fetch('/api/state').then((r) => r.json()).catch(() => null);
      if (!s) return;
      const prev = stamp.current;
      stamp.current = s;
      if (prev && modified.current && (prev.bundle !== s.bundle || prev.recipe !== s.recipe)) setStale(true);
      else if (prev && prev.bundle !== s.bundle) location.reload();
      else if (prev && prev.recipe !== s.recipe) reload();
    }, 800);
    return () => {
      clearInterval(poll);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const total = data?.config.durationInFrames ?? 1;
  const fps = data?.config.fps ?? 30;
  const seek = (n: number, relative = false) => {
    setPlaying(false);
    setFrame((f) => Math.max(0, Math.min(total - 1, relative ? f + n : n)));
  };

  useEffect(() => {
    if (!playing || total <= 1) return;
    let raf = 0;
    const t0 = performance.now();
    const f0 = frame >= total - 1 ? 0 : frame;
    const sound = audio.current;
    if (sound) {
      sound.currentTime = f0 / fps;
      sound.play().catch((e) => {
        if (e.name !== 'AbortError') setError('Cannot play the audio mix in this browser.');
      });
    }
    const tick = (now: number) => {
      const current = sound && !sound.paused ? sound.currentTime * fps : f0 + ((now - t0) / 1000) * fps;
      setFrame(Math.max(0, Math.min(total - 1, Math.floor(current))));
      if (current >= total - 1) setPlaying(false);
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      sound?.pause();
    };
  }, [playing, total, fps]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (total <= 1 || (e.target instanceof Element && e.target.closest('.editor, select, button, input:not([type=range])'))) return;
      if (e.target instanceof HTMLInputElement && e.key !== ' ') return;
      if (e.key === ' ') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === 'ArrowRight') seek(e.shiftKey ? fps : 1, true);
      else if (e.key === 'ArrowLeft') seek(e.shiftKey ? -fps : -1, true);
      else if (e.key === 'Home') seek(0);
      else if (e.key === 'End') seek(total - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [total, fps]);

  if (!data) return <div style={css.page}>{error ? <div style={css.error}>{error}</div> : <div style={css.hint}>Loading…</div>}</div>;

  const { cap, config } = data;
  const recipe = { ...data.recipe, ...edits };
  const change = (patch: Partial<Recipe>) => {
    setPlaying(false);
    const next = { ...edits, ...patch };
    for (const key of Object.keys(patch) as (keyof Recipe)[]) if (patch[key] === undefined) delete next[key];
    setEdits(next);
  };
  const download = () => {
    const json = JSON.stringify({ ...data.source, ...edits }, null, 2);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([json + '\n'], { type: 'application/json' }));
    link.download = recipe.name + '.recipe.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  const video = !recipe.shot;
  const topH = 56;
  const sheet = editing && box.w < 680 ? Math.round(box.h * 0.48) : 0;
  const barH = sheet + (video ? 92 : 12);
  const right = editing && box.w >= 680 ? 308 : 0;
  const k = Math.max(0.01, Math.min((box.w - right - 64) / config.width, (box.h - topH - barH - 48) / config.height));
  const map = timeMap(recipe, cap);

  return (
    <div style={css.page}>
      <div style={css.top}>
        <div style={css.pill}>
          <span style={{ color: '#747470' }}>{recipe.product}</span>
          <span style={{ color: '#a3a39c' }}>/</span>
          <b style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis' }}>{recipe.name}{dirty && ' •'}</b>
        </div>
        <span style={{ flex: 1 }} />
        {error && <span style={{ color: '#c0584c' }}>{error}</span>}
        <div className="preview-stats" style={{ ...css.pill, color: '#747470', fontVariantNumeric: 'tabular-nums' }}>
          {config.width}×{config.height} · {video ? `${fps} fps · ${fmt(total, fps)}` : 'still'}
        </div>
        <button className="edit-toggle" aria-pressed={editing} onClick={() => setEditing(!editing)}>Edit recipe</button>
      </div>
      <div style={{ ...css.stage, top: topH, bottom: barH, right }}>
        <div id="preview-canvas" style={{ width: config.width * k, height: config.height * k, position: 'relative', borderRadius: 4, boxShadow: '0 2px 6px rgba(0,0,0,.06), 0 14px 40px rgba(0,0,0,.14)' }}>
          {/* outside the scaled canvas, so a scene error reads at normal size */}
          <Boundary reset={recipe}>
            <div style={{ width: config.width, height: config.height, position: 'absolute', overflow: 'hidden', transform: `scale(${k})`, transformOrigin: '0 0' }}>
              <FrameProvider frame={frame} config={config}>
                <Scene {...recipe} cap={cap} />
              </FrameProvider>
            </div>
          </Boundary>
        </div>
      </div>
      {editing && <Editor recipe={recipe} originalZoom={data.recipe.zoom} cap={cap} time={frame / fps} change={change} dirty={dirty}
        stale={stale} download={download} audio={!!data.audio} pause={() => setPlaying(false)}
        reset={() => stale ? location.reload() : setEdits({})} />}
      {data.audio && <audio ref={audio} src={data.audio} muted={muted || !recipe.audio} preload="auto" />}
      {video && (
        <div style={{ ...css.bar, bottom: sheet + 18, left: (box.w - right) / 2, width: Math.min(780, box.w - right - 32) }}>
          <button style={css.button} onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause' : 'Play'}>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
              {playing ? <path d="M2.5 1.5h3v11h-3zM8.5 1.5h3v11h-3z" /> : <path d="M3 1.2v11.6a.6.6 0 0 0 .9.5l9-5.8a.6.6 0 0 0 0-1L3.9.7a.6.6 0 0 0-.9.5z" />}
            </svg>
          </button>
          {data.audio && recipe.audio && <button className="audio-toggle" onClick={() => setMuted(!muted)}>{muted ? 'Unmute' : 'Mute'}</button>}
          <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center' }}>
            <input
              type="range"
              aria-label="Frame"
              min={0}
              max={total - 1}
              value={frame}
              onChange={(e) => seek(Number(e.target.value))}
              style={{ width: '100%', margin: 0, accentColor: '#7064dc' }}
            />
            {/* cut boundaries and names, in output time */}
            {map.cuts.map((c, i) => (
              <div key={i} style={{ ...css.cut, overflow: 'hidden', maxWidth: `${100 * (c.outEnd - c.outStart) * fps / total}%`, left: `${((c.outStart * fps) / Math.max(1, total - 1)) * 100}%` }}>
                {c.name ?? ''}
              </div>
            ))}
            {map.cuts.flatMap((c, i) => cap.clicks.map((click, j) => {
              if (click.t < c.from || click.t >= c.to) return null;
              // Land on the first frame showing the click, not the one just before it.
              const n = Math.min(total - 1, Math.ceil((c.outStart + (click.t - c.from) / (c.speed ?? 1)) * fps));
              return <button key={`${i}-${j}`} title={`Click ${j + 1} · ${fmt(n, fps)}`} onClick={() => seek(n)}
                style={{ ...css.mark, left: `${100 * n / total}%` }} />;
            }))}
          </div>
          <span style={{ ...css.time, display: box.w - right < 500 ? 'none' : undefined }}>
            {frame} / {total - 1} · {fmt(frame, fps)}
          </span>
        </div>
      )}
    </div>
  );
};

// the look of the library page (lib/gallery.html): cream pane, dotted canvas, floating pills
const pill: React.CSSProperties = { background: '#fff', border: '1px solid rgba(0,0,0,.075)', borderRadius: 999, boxShadow: '0 1px 2px rgba(0,0,0,.04), 0 2px 8px rgba(0,0,0,.06)' };
const css: Record<string, React.CSSProperties> = {
  page: { position: 'fixed', inset: 0, background: 'radial-gradient(#d6d4cb 1px, transparent 1.3px) 0 0 / 14px 14px, #f8f8f0', color: '#1f1f1c', font: "13px Inter, -apple-system, 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif", overflow: 'hidden' },
  top: { height: 56, display: 'flex', gap: 10, alignItems: 'center', padding: '0 12px', boxSizing: 'border-box' },
  pill: { ...pill, minWidth: 0, overflow: 'hidden', height: 34, display: 'flex', gap: 8, alignItems: 'center', padding: '0 14px', whiteSpace: 'nowrap' },
  stage: { position: 'absolute', left: 0, right: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  bar: { ...pill, position: 'absolute', transform: 'translateX(-50%)', height: 60, display: 'flex', gap: 12, alignItems: 'center', padding: '0 16px 0 12px' },
  button: { width: 32, height: 32, flex: 'none', display: 'grid', placeItems: 'center', background: '#282824', color: '#fff', border: 0, borderRadius: '50%', padding: 0, cursor: 'pointer' },
  mark: { position: 'absolute', top: '100%', transform: 'translateX(-50%)', background: '#7064dc', borderRadius: 8, cursor: 'pointer', padding: 0, border: '2px solid white', width: 11, height: 11 },
  time: { flex: 'none', minWidth: 132, textAlign: 'right', color: '#747470', fontVariantNumeric: 'tabular-nums' },
  cut: { position: 'absolute', top: -16, height: 12, borderLeft: '1px solid #a3a39c', paddingLeft: 3, fontSize: 11, lineHeight: '12px', color: '#747470', whiteSpace: 'nowrap', pointerEvents: 'none' },
  error: { position: 'absolute', inset: 0, padding: 24, color: '#a8402f', background: 'rgba(248,248,240,.94)', font: '14px ui-monospace, monospace', whiteSpace: 'pre-wrap' },
  hint: { padding: 24, color: '#747470' },
};

createRoot(document.getElementById('root')!).render(<App />);
