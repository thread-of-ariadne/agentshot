// Audition isolated takes without changing the mix. All mix changes live in the exported recipe.
import React, { useEffect, useRef, useState } from 'react';
import type { Capture, Cut, Music, SoundEffect, Soundtrack } from './lib/types';

export type Preset = {
  id: string; kind: 'music' | 'effect'; title: string; description: string; bpm?: number; duration?: number;
  group?: 'foley' | 'field' | 'session'; level?: number;
};
type Props = {
  sounds: Preset[];
  track: Soundtrack | false | undefined;
  sourceTime: number;
  canCue: boolean;
  cap: Capture;
  cuts: Cut[];
  playing: boolean;
  pause: () => void;
  change: (audio: Soundtrack) => void;
};

function takeUrl(id: string, seed: number, bpm?: number) {
  return `/api/sound?id=${encodeURIComponent(id)}&seed=${seed}` + (bpm ? '&bpm=' + bpm : '');
}

function Level({ name, value, set }: { name: string; value: number; set: (value: number) => void }) {
  return <label className="control">{name}
    <input type="range" min={0} max={100} value={Math.round(value * 100)} onChange={(e) => set(+e.target.value / 100)} />
    <output>{Math.round(value * 100)}%</output>
  </label>;
}

export function SoundPanel({ sounds, track, sourceTime, canCue, cap, cuts, playing, pause, change }: Props) {
  const audio = track || {};
  const music = audio.music || undefined;
  const effects = audio.effects ?? [];
  const kept = (t: number) => cuts.some((c) => t >= c.from && t < c.to);
  const clicks = cap.clicks.map((c, i) => ({ t: c.t, n: i + 1 })).filter((c) => kept(c.t));
  const marks = [...new Set(cap.timeline?.flatMap((e) => e.kind === 'mark' && e.mark && kept(e.start) ? [e.mark] : []))];
  const [picked, setPicked] = useState(() => sounds.some((s) => s.id === 'press') ? 'press' : 'pop');
  const [variant, setVariant] = useState(1);
  const [listening, setListening] = useState('');
  const [failed, setFailed] = useState(false);
  const player = useRef<HTMLAudioElement | null>(null);
  const current = sounds.find((s) => 'synth:' + s.id === music?.src);
  const cue = sounds.find((s) => s.id === picked);
  const focus = audio.focus ?? !effects.length;
  const groups = [['Recorded', 'field'], ['Interface', undefined], ['Foley', 'foley']] as const;
  const patch = (p: Partial<Music>) => music && change({ ...audio, music: { ...music, ...p } });
  const update = (index: number, p: Partial<SoundEffect>) =>
    change({ ...audio, effects: effects.map((e, i) => i === index ? { ...e, ...p } : e) });
  const seed = music?.seed ?? 1;
  const bpm = music?.bpm ?? current?.bpm;
  const stop = () => {
    player.current?.pause();
    player.current = null;
    setListening('');
  };
  useEffect(() => () => { player.current?.pause(); }, []);
  useEffect(() => { if (playing) stop(); }, [playing]);
  const listen = (url: string, level: number) => {
    stop();
    if (url === listening) return;
    pause();
    setFailed(false);
    const a = new Audio(url);
    a.volume = level;
    player.current = a;
    setListening(url);
    a.onended = () => { if (player.current === a) stop(); };
    a.play().catch(() => {
      if (player.current === a) { setFailed(true); stop(); }
    });
  };
  const play = (title: string, url: string, level: number) => <button className="listen" aria-label={'Listen to ' + title}
    aria-pressed={listening === url} onClick={() => listen(url, level)}>
    {listening === url ? '■' : '▶'}
  </button>;
  const add = (at: SoundEffect['at']) => {
    stop();
    change({ ...audio, focus, effects: [...effects,
      { src: 'synth:' + picked, seed: variant, at, volume: cue?.level ?? 0.32, ...(at === 'clicks' ? { vary: true } : {}) }] });
  };

  const albums = (recorded: boolean) => sounds
    .filter((s) => s.kind === 'music' && (s.group === 'session') === recorded)
    .map((s) => {
      const active = s.id === current?.id;
      const volume = active ? music?.volume ?? s.level ?? 0.25 : s.level ?? 0.3;
      return <div key={s.id} className={'album ' + s.id} data-selected={active} title={s.description}>
        {play(s.title, takeUrl(s.id, seed, active ? bpm : undefined), volume)}
        <button className="pick" aria-pressed={active} onClick={() => {
          stop();
          if (!active) change({ ...audio, music: { ...music, src: 'synth:' + s.id, seed, bpm: s.bpm, volume } });
        }}>
          <b>{s.title}</b><small>{active ? bpm : s.bpm} BPM</small><span>{active ? '✓' : '+'}</span>
        </button>
      </div>;
    });
  return <>
    <h3>Music {music && <button className="quiet" onClick={() => { stop(); change({ ...audio, music: false }); }}>Remove</button>}</h3>
    <div className="music-list">{albums(true)}</div>
    <details className="synth-themes" open={!!current && !current.group}>
      <summary>Synth themes</summary>
      <div className="music-list">{albums(false)}</div>
    </details>
    {failed && <p className="warning">Could not play the take. Check the preview server.</p>}
    {music && <>
      <p className="footnote">{current?.description ?? music.src}</p>
      {current && <>
        <div className="edit-row">
          <label>Seed <input aria-label="Music seed" type="number" min={0} max={4294967295} value={seed}
            onChange={(e) => { stop(); patch({ seed: Math.max(0, Math.min(4294967295, Math.floor(+e.target.value))) }); }} /></label>
          <button onClick={() => { stop(); patch({ seed: (seed + 1) >>> 0 }); }}>Next take</button>
          <a href={takeUrl(current.id, seed, bpm)} download={current.id + '-' + seed + '.wav'}>WAV ↓</a>
        </div>
        <label className="control">Tempo
          <input type="range" min={60} max={180} value={bpm} onChange={(e) => { stop(); patch({ bpm: +e.target.value }); }} />
          <output>{bpm}</output>
        </label>
      </>}
      <Level name="Music level" value={music.volume ?? current?.level ?? 0.25} set={(volume) => patch({ volume })} />
      <div title="Lower the music briefly under sound effects">
        <Level name="Ducking" value={music.duck ?? 0} set={(duck) => patch({ duck })} />
      </div>
      <details>
        <summary>Fades and looping</summary>
        {(['fadeIn', 'fadeOut'] as const).map((field) => <label key={field} className="control">
          {field === 'fadeIn' ? 'Fade in (s)' : 'Fade out (s)'}
          <input type="number" min={0} step={0.05} value={music[field] ?? (field === 'fadeIn' ? 0.25 : 0.5)}
            onChange={(e) => patch({ [field]: Math.max(0, +e.target.value) })} />
        </label>)}
        <label className="control">Loop<input type="checkbox" checked={music.loop ?? true} onChange={(e) => patch({ loop: e.target.checked })} /></label>
      </details>
    </>}
    <h3>Sound effects <small>Source {sourceTime.toFixed(2)} s</small></h3>
    <label className="control">One effect at a time
      <input type="checkbox" checked={focus} onChange={(e) => change({ ...audio, focus: e.target.checked })} />
    </label>
    {focus && <p className="footnote">Specific cues replace nearby clicks. The previous effect fades before the next.</p>}
    <div className="edit-row">
      {play(cue?.title ?? picked, takeUrl(picked, variant), cue?.level ?? 0.32)}
      <select aria-label="Sound effect" value={picked} onChange={(e) => { stop(); setPicked(e.target.value); }}>
        {groups.map(([label, group]) => <optgroup key={label} label={label}>
          {sounds.filter((s) => s.kind === 'effect' && s.group === group)
            .map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
        </optgroup>)}
      </select>
      <button title="Next effect variation" onClick={() => { stop(); setVariant((variant + 1) >>> 0); }}>Take {variant} ↻</button>
      <a href={takeUrl(picked, variant)} download={picked + '-' + variant + '.wav'}>WAV ↓</a>
    </div>
    <p className="footnote">{cue?.description}</p>
    <div className="edit-row">
      <button disabled={!clicks.length} onClick={() => add('clicks')}>+ All clicks</button>
      <button disabled={!canCue} title={canCue ? '' : 'Move the playhead before the hold'} onClick={() => add(+sourceTime.toFixed(5))}>+ At playhead</button>
    </div>
    {!!(clicks.length || marks.length) && <select className="event-cue" aria-label="Add effect at event" value=""
      onChange={(e) => add(e.target.value as SoundEffect['at'])}>
      <option value="" disabled>+ Specific click or mark…</option>
      {!!marks.length && <optgroup label="Recording marks">
        {marks.map((m) => <option key={m} value={'mark:' + m}>{m}</option>)}
      </optgroup>}
      {!!clicks.length && <optgroup label="Source clicks">
        {clicks.map(({ n, t }) => <option key={n} value={'click#' + n}>Click {n} · {t.toFixed(2)} s</option>)}
      </optgroup>}
    </select>}
    {effects.map((e, i) => <div key={i} className="cue">
      <div className="control"><b>{e.src.split(/[/:]/).pop()}</b>
        <small title={String(e.at)}>{e.at === 'clicks' ? 'Every click' : typeof e.at === 'number' ? e.at.toFixed(2) + ' s' : e.at}</small>
        <button className="quiet" aria-label={`Remove sound ${i + 1}`} onClick={() => change({ ...audio, effects: effects.filter((_, n) => n !== i) })}>Remove</button>
      </div>
      <Level name="Level" value={e.volume ?? sounds.find((s) => 'synth:' + s.id === e.src)?.level ?? 0.65}
        set={(volume) => update(i, { volume })} />
      {e.src.startsWith('synth:') && e.at === 'clicks' && <label className="control">Vary each click
        <input type="checkbox" checked={e.vary ?? false} onChange={(ev) => update(i, { vary: ev.target.checked })} />
      </label>}
    </div>)}
  </>;
}
