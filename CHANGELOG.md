# Changelog

Notable changes to `agentshot`. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [Semantic Versioning](https://semver.org/). Recipes, scenarios, `capture.json`
and the library layout are the public interface: a change that breaks an existing file is a
major version.

## [Unreleased]

### Added
- Three scores built from recorded instruments (Linen, Carbon and Vellum) and seven
  field effects with two source takes each. The sound library opens on **Recorded**.
  The editor and offline player use individual mix levels. Sample sources and CC0
  credits are listed in `lib/samples/`.
- Optional `audio.focus` keeps one effect at a time, prioritizing specific cues over
  automatic clicks. Preview the [Linen example](examples/recipes/family-linen.json).
- Five original music themes and 27 sound effects, including seven Foley sounds. Use
  `synth:` sources in recipes or export WAVs and an offline sampler with `agentshot sounds`.
  Seeds, tempo, per-click variations and optional music ducking are saved with the recipe.
  Effects can follow a specific source click (`click#2`) or recording mark (`mark:Show result`).
- **Sound** and **Clips** in the preview editor. Audition and mix sounds, trim and split clips,
  adjust speed and holds, align cuts to a beat, jump to marks, undo and redo. Try
  `examples/recipes/family-studio.json` with the desktop-focus scenario.
- `record mark "Show result"` saves a named moment during a desktop recording. `inspect`
  and `describe` report it. Storyboards accept `"mark:Show result"` as an `action` or `until`.
- `agentshot pack` renders several recipes into one portable release folder with an offline
  preview page, contact sheets and a manifest of actual file sizes, dimensions and media formats.
- A visual editor in `preview` with click markers, a source resolution indicator, style and
  motion controls, effects on named targets or drawn regions, audio playback and JSON downloads.
- `cursorMotion: "smooth"` eases the cursor into logged clicks. `spotlight`, timed `lift.end`
  and `text.motion` / `text.fade` give recipes more control over emphasis and timing.
- Optional local `audio.music` and `audio.effects` with cut-aware cue times. The family-focus
  example includes a script to generate its music and tap sound.
- `replay` drafts browser scenarios from recorded clicks. Web capture supports lossless
  `frameFormat: "png"`. Windows `record --window` supports opt-in `--isolated` capture.
- Still renders report `pixelWidth`, `pixelHeight` and `renderScale` alongside canvas dimensions.
- Directing: `agentshot describe <capture>` lists what happens in a recording (clicks, changes and where,
  still screens and the text new on each, read with the OS's own OCR: Windows.Media.Ocr, Apple Vision). `agentshot storyboard
  build` turns beats anchored on events (`"click:<text>"`, `"text:<text>"`, `"click#N"`) into a recipe:
  framing chosen by editing idioms (target and result in frame, readable text, wide before close on a
  new screen, few camera moves), waits cut out, results held for their reading time, captions, and a
  reason for every choice. `agentshot storyboard sheet` shows one tile per shot; `agentshot check`
  reviews any video recipe (short shots, jumps, cuts on a changing screen, captions too short to read,
  clicks outside the crop, text cut by the frame).
- Cut field `hold`: freezes the part's last moment for that many seconds. Absent, renders are unchanged.
- Recipe and cut field `crop`: show only part of the capture (a whole-monitor recording) in a device
  of fixed size; cuts can enter with `"transition": "fade"` (dissolve) or `"glide"` (the crop scrolls)
  over `transitionDuration`. Text annotations take a `background` pill. The cursor is not drawn outside
  the crop. Absent, renders are unchanged.
- Before/after comparisons: recipe field `compare` shows another shot of the capture left of a divider
  (`"mode": "slider"`, a fixed `split` or a `sweep` across a video) or in its own device beside the main
  screen (`"mode": "side"`), with labels. Absent, renders are unchanged.
- Scenario field `block`: requests whose URL contains one of the given parts (or matches a glob)
  are aborted during a web capture, so trackers or third-party images (real photos) never reach a shot.
- Photo and painting backgrounds: `agentshot backgrounds search "<place>"` finds candidates on
  Unsplash (needs a free access key in `AGENTSHOT_UNSPLASH_KEY`) and among public-domain works of
  The Met, the Art Institute of Chicago and the Cleveland Museum of Art (no key), with a numbered
  contact sheet. A recipe uses one as `"background": "unsplash:<id>"` (or `met:`, `artic:`,
  `cleveland:`); the first render downloads it into `public/backgrounds/<source>/`, later renders
  are offline. The credit is stored in the library version, returned by `render` and shown in the
  gallery. `doctor` reports `unsplashKey`.

### Changed
- The library gallery (`agentshot gallery`) is now an app-like page: a sidebar with Home, All Screenshots,
  All Recordings, Memory (each product's `guidelines.md` and `style.json`) and the products; a product's
  assets on a pannable, zoomable canvas or as a grid or list; an asset with its Time Machine, recipe values
  and restore command beside it. Still one static `library/index.html` that opens from disk.
- `agentshot preview` has the same light look: dotted canvas, name and size pills, a floating scrubber.

### Fixed
- Browser frame sequences support `check` with unavailable checks listed in `skipped`.
  `frames` respects held final frames and rejects empty ranges.
- Storyboard beats stop looking for the result of a click when the next click takes over.
  Automatic framing also considers existing labels that a crop would cut through.
- Windows recording helpers start hidden. The mouse logger stops on recording failure.

## [0.1.0] - 2026-10-27

First public release.

### Added
- Capture: browser scenarios with a frame-exact page clock (60 fps), desktop-window scenarios
  that drive the real mouse and keyboard while recording, iOS Simulator scenarios (macOS),
  screen recording with a separate mouse log, import of existing screenshots and videos.
- Recipes: device frames (iPhone, browser, window, none, 3D tilt), backgrounds, lift, loupe,
  steps, arrows, outlines, blur and redaction, titles in bundled fonts, cursor or touch
  indicator, automatic and manual zooms, named cuts with speed, held last frame, screen grade.
- Renderer: the React scene runs in headless Chrome and frames go losslessly to ffmpeg
  (H.264, yuv420p, BT.709 limited range, tagged); videos render in parallel pages
  (`AGENTSHOT_CONCURRENCY`); frames of recordings are extracted by timestamp; fonts are
  bundled, so rendering needs no network.
- `agentshot preview`: live preview with a scrubber that reloads on recipe and `src/` changes.
- Versioned library with notes, restore and a searchable gallery; per-product style and
  guidelines.
- `inspect` and `frames` to look at captures and renders without guessing.
- Agent guide (`skill/agentshot/SKILL.md`, installable as a Claude Code skill), `AGENTS.md` for
  agents changing the tool, `scripts/compare.mjs`, `npm run check`, `npm test` and CI.
