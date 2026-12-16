// `agentshot preview <recipe.json>`: the scene at any frame with a scrubber, served by
// lib/preview.mjs. Reloads the recipe when the file changes and the page when src/ does.
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { loadCapture, metadata } from './composition';
import { Scene } from './Scene';
import { timeMap, videoFrameAt } from './lib/timeline';
import type { Capture, Recipe } from './lib/types';
import { FrameProvider, type VideoConfig } from './runtime';

type Loaded = { recipe: Recipe; cap: Capture; config: VideoConfig };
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
  return { recipe, cap, config };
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
  const [box, setBox] = useState({ w: window.innerWidth, h: window.innerHeight });
  const stamp = useRef<State | null>(null);

  const reload = () =>
    load()
      .then((d) => {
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
      if (prev && prev.bundle !== s.bundle) location.reload();
      else if (prev && prev.recipe !== s.recipe) reload();
    }, 800);
    return () => {
      clearInterval(poll);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const total = data?.config.durationInFrames ?? 1;
  const fps = data?.config.fps ?? 30;

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const t0 = performance.now();
    const f0 = frame >= total - 1 ? 0 : frame;
    const tick = (now: number) => {
      setFrame(Math.min(total - 1, f0 + Math.floor(((now - t0) / 1000) * fps)));
      if (f0 + ((now - t0) / 1000) * fps >= total - 1) setPlaying(false);
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, total, fps]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement && e.key !== ' ') return;
      if (e.key === ' ') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === 'ArrowRight') setFrame((f) => Math.min(total - 1, f + (e.shiftKey ? fps : 1)));
      else if (e.key === 'ArrowLeft') setFrame((f) => Math.max(0, f - (e.shiftKey ? fps : 1)));
      else if (e.key === 'Home') setFrame(0);
      else if (e.key === 'End') setFrame(total - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [total, fps]);

  if (!data) return <div style={css.page}>{error ? <div style={css.error}>{error}</div> : <div style={css.hint}>Loading…</div>}</div>;

  const { recipe, cap, config } = data;
  const video = !recipe.shot;
  const topH = 56;
  const barH = video ? 84 : 12;
  const k = Math.min((box.w - 96) / config.width, (box.h - topH - barH - 48) / config.height);
  const map = timeMap(recipe, cap);

  return (
    <div style={css.page}>
      <div style={css.top}>
        <div style={css.pill}>
          <span style={{ color: '#747470' }}>{recipe.product}</span>
          <span style={{ color: '#a3a39c' }}>/</span>
          <b style={{ fontWeight: 600 }}>{recipe.name}</b>
        </div>
        <span style={{ flex: 1 }} />
        {error && <span style={{ color: '#c0584c' }}>{error}</span>}
        <div style={{ ...css.pill, color: '#747470', fontVariantNumeric: 'tabular-nums' }}>
          {config.width}×{config.height} · {video ? `${fps} fps · ${fmt(total, fps)}` : 'still'}
        </div>
      </div>
      <div style={{ ...css.stage, top: topH, bottom: barH }}>
        <div style={{ width: config.width * k, height: config.height * k, position: 'relative', borderRadius: 4, boxShadow: '0 2px 6px rgba(0,0,0,.06), 0 14px 40px rgba(0,0,0,.14)' }}>
          {/* outside the scaled canvas, so a scene error reads at normal size */}
          <Boundary reset={`${frame}|${JSON.stringify(recipe)}`}>
            <div style={{ width: config.width, height: config.height, position: 'absolute', overflow: 'hidden', transform: `scale(${k})`, transformOrigin: '0 0' }}>
              <FrameProvider frame={frame} config={config}>
                <Scene {...recipe} cap={cap} />
              </FrameProvider>
            </div>
          </Boundary>
        </div>
      </div>
      {video && (
        <div style={css.bar}>
          <button style={css.button} onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause' : 'Play'}>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
              {playing ? <path d="M2.5 1.5h3v11h-3zM8.5 1.5h3v11h-3z" /> : <path d="M3 1.2v11.6a.6.6 0 0 0 .9.5l9-5.8a.6.6 0 0 0 0-1L3.9.7a.6.6 0 0 0-.9.5z" />}
            </svg>
          </button>
          <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center' }}>
            <input
              type="range"
              min={0}
              max={total - 1}
              value={frame}
              onChange={(e) => {
                setPlaying(false);
                setFrame(Number(e.target.value));
              }}
              style={{ width: '100%', margin: 0, accentColor: '#7064dc' }}
            />
            {/* cut boundaries and names, in output time */}
            {map.cuts.map((c, i) => (
              <div key={i} style={{ ...css.cut, left: `${((c.outStart * fps) / Math.max(1, total - 1)) * 100}%` }}>
                {c.name ?? ''}
              </div>
            ))}
          </div>
          <span style={css.time}>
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
  pill: { ...pill, height: 34, display: 'flex', gap: 8, alignItems: 'center', padding: '0 14px', whiteSpace: 'nowrap' },
  stage: { position: 'absolute', left: 0, right: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  bar: { ...pill, position: 'absolute', left: '50%', transform: 'translateX(-50%)', bottom: 18, width: 'min(760px, calc(100% - 48px))', height: 48, display: 'flex', gap: 12, alignItems: 'center', padding: '0 16px 0 8px' },
  button: { width: 32, height: 32, flex: 'none', display: 'grid', placeItems: 'center', background: '#282824', color: '#fff', border: 0, borderRadius: '50%', padding: 0, cursor: 'pointer' },
  time: { flex: 'none', minWidth: 132, textAlign: 'right', color: '#747470', fontVariantNumeric: 'tabular-nums' },
  cut: { position: 'absolute', top: -9, height: 12, borderLeft: '1px solid #a3a39c', paddingLeft: 3, fontSize: 10, lineHeight: '10px', color: '#747470', whiteSpace: 'nowrap', pointerEvents: 'none' },
  error: { position: 'absolute', inset: 0, padding: 24, color: '#a8402f', background: 'rgba(248,248,240,.94)', font: '14px ui-monospace, monospace', whiteSpace: 'pre-wrap' },
  hint: { padding: 24, color: '#747470' },
};

createRoot(document.getElementById('root')!).render(<App />);
