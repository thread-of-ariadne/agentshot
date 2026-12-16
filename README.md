# agentshot

Product screenshots and demo videos made by your coding agent. An agent (Claude Code or any
other) captures your app, describes the look in a small JSON recipe, and `agentshot` renders a
polished PNG or MP4 into a versioned library: device frames, soft backgrounds, callouts,
zooms, a smooth cursor, cuts.

```
scenario (what to click)  →  capture (browser / desktop window / iOS Simulator / imported file)
recipe   (how it looks)   →  render (headless Chrome + ffmpeg)  →  library/<product>/<asset>/v001.png|mp4
```

Everything runs locally. Captures and renders never leave your machine. The only network
access is `backgrounds search` and the one-time download of a photo or painting background.

## Requirements

- Windows 10/11 or macOS 14+ (macOS support is newer and less tested)
- Node.js 20.11+
- Google Chrome
- ffmpeg and ffprobe in `PATH`
- Windows: PowerShell 7 (`pwsh`) for screen recording and desktop scenarios
- macOS: Xcode Command Line Tools; Screen Recording and Accessibility permissions for the app
  the agent runs in (`node bin/agentshot.mjs doctor --request`)

## Install

```bash
git clone https://github.com/thread-of-ariadne/agentshot.git
cd agentshot
npm install
node bin/agentshot.mjs doctor
```

## Quick start

Capture the bundled demo app and render a still and a video:

```bash
node bin/agentshot.mjs capture examples/scenarios/phone-still.json
node bin/agentshot.mjs capture examples/scenarios/phone-drag.json
node bin/agentshot.mjs render examples/recipes/help-step1.json examples/recipes/drag-video.json
node bin/agentshot.mjs gallery --open
```

Every command prints one JSON line (`{"ok": true, ...}`), so agents can read the result. Open a
recipe in a live preview with a scrubber while you tweak it:

```bash
node bin/agentshot.mjs preview examples/recipes/drag-video.json
```

## Edit a demo with sound

The scenario describes the actions in the app. A recipe controls the edit, effects and export.
Try the [three-click filter demo](examples/scenarios/desktop-focus.json) with the
[Linen recipe](examples/recipes/family-linen.json). It uses recorded strings and two soft
mouse presses. A switch replaces the third press when the result appears. Compare the
[synth version](examples/recipes/family-studio.json) on the same capture. Everything runs locally.

```bash
node bin/agentshot.mjs capture examples/scenarios/desktop-focus.json
node bin/agentshot.mjs check examples/recipes/family-linen.json
node bin/agentshot.mjs preview examples/recipes/family-linen.json
```

In **Edit recipe → Sound**, audition a theme with ▶, select it by name and try **Next take**.
Set the tempo and add a sound at the playhead, on all clicks or on a specific event.
Use `"at": "click#1"` for the first click or `"at": "mark:Show result"` every time
that mark occurs. **One effect at a time** gives specific cues priority over nearby
clicks and fades the previous sound before the next. **Ducking** lowers the music briefly.
In **Clips**, trim or split a clip, then use
**Align end to beat** to adjust its speed. In **Effects**, pick a named target or use
**Draw on screen** to spotlight a control. **Download JSON** saves the edit separately.
Render that file or the original example.

```bash
node bin/agentshot.mjs render examples/recipes/family-linen.json --note "Filter demo"
```

For sharper small text, this example uses 3× PNG capture and stores just the changed
states of the page. Use frame timing for animated apps. On Windows, try `record start
--window "Daybook" --isolated --name demo` when driving an app with Computer Use.
Check the raw frames for app compatibility. For web apps, `replay` can turn the click
log into an editable browser scenario for a higher-resolution capture.

## Explore the sound library

Open the exported `index.html` offline to play sounds together, copy recipe snippets
or download stereo WAVs. **Recorded** starts with three original eight-bar arrangements
and seven everyday sounds. **Synth** has five more themes and 27 effects. At 100% the
player uses each sound's suggested mix level. Use a fresh path for each export.

The [instruments](lib/samples/session/CREDITS.md) and [field recordings](lib/samples/field/CREDITS.md)
are short CC0 excerpts bundled with the project. Each recording has a source link and processing notes.

```bash
node bin/agentshot.mjs sounds
node bin/agentshot.mjs sounds --seed 42 --out work/sound-library
node bin/agentshot.mjs sounds carbon --bpm 88 --seed 15 --out work/carbon.wav
```

In recipes, use [built-in sounds](skill/agentshot/SKILL.md#sound) directly, for example
`"music": { "src": "synth:carbon", "seed": 15, "bpm": 88 }` inside `audio`.
The same settings reproduce the same take. To try local files instead, run
`node examples/make-audio.mjs` and preview [family-focus.json](examples/recipes/family-focus.json).

## Mark moments while recording

When driving Daybook by hand or with Computer Use, mark the two views you want to show.
Keep the terminal outside the recorded area. Try this [before and after storyboard](examples/storyboards/record-marks.storyboard.json).

```bash
node bin/agentshot.mjs record start --window "Daybook" --name demo-visit
node bin/agentshot.mjs record mark "Before filter"
# Pause for two seconds, select the Family label, then close the menu.
node bin/agentshot.mjs record mark "Show result"
# Leave the result visible for a moment.
node bin/agentshot.mjs record stop
node bin/agentshot.mjs inspect demo-visit
node bin/agentshot.mjs storyboard build examples/storyboards/record-marks.storyboard.json --out demo-visit.recipe.json
node bin/agentshot.mjs preview demo-visit.recipe.json
```

`inspect` lists both marks on the capture timeline. Use `"mark:Show result"` as a storyboard
`action` or `until` to find the same moment on a new take, even if its timing changes.
In the preview, click an amber diamond to jump to a mark inside the edit.

## Use it from your agent

`agentshot` is built to be driven by an agent. The full guide for agents (workflow, scenario and
recipe formats, tips) is [skill/agentshot/SKILL.md](skill/agentshot/SKILL.md).

- **Claude Code:** `npm run install-skill` installs it as a global skill, so you can ask
  "make a help-center screenshot of the settings page" in any project.
- **Other agents:** point the agent at `skill/agentshot/SKILL.md` (for example from your project's
  `AGENTS.md`) and let it run `node /path/to/agentshot/bin/agentshot.mjs`.

## Commands

`node bin/agentshot.mjs help` prints the full list.

| Command | What it does |
|---|---|
| `capture <scenario.json>` | Runs a scenario: `"url"` drives a web app (or Expo web) in Chrome, `"window"` drives a desktop app with the real mouse and keyboard while recording, `"simulator"` drives the iOS Simulator (macOS) |
| `snap --window "Title" --name x` | A still of a desktop window right now; `snap <capture> --at 12.4` cuts one from a recording |
| `sim snap` / `sim record` | iOS Simulator (macOS): lossless stills and video of the native app |
| `record --name x --window "Title" --duration 10` | Records a window without the cursor and logs the mouse separately |
| `record start` / `record mark "Show result"` / `record stop` | Records a window or screen and saves named moments for inspection and editing |
| `replay <capture> --url <page> --out <new.json>` | Drafts a browser click scenario from a log for review before capture |
| `import <file> --name x` | Brings in an existing screenshot or screen recording (e.g. from an iPhone) |
| `inspect <capture>` | Shots, element boxes, clicks, the step timeline and, for videos, pointer moves, screen changes and quiet stretches |
| `frames <capture or product/asset>` | Contact sheet with timestamps, so an agent can look at a video |
| `render <recipe.json> --note "..."` | Renders a recipe into the library as a new version |
| `pack <recipe.json>... --out <new-directory>` | Renders a [release kit](examples/release.md) with an offline viewer, media, contact sheets and a JSON manifest |
| `preview <recipe.json>` | Edit clips, effects and sound, then download the recipe |
| `sounds [id] [--seed 42] [--out path]` | List presets, synthesize a WAV or export the whole offline library |
| `history` / `restore` | Version history; restoring re-renders an old version as a new one |
| `style <product> --init` | Creates a product's default look (`style.json`) and rules (`guidelines.md`) |
| `gallery --open` | Builds and opens `library/index.html`: products in a sidebar, assets on a canvas / grid / list, versions, guidelines |
| `backgrounds search "black sand dune"` | Finds photo (Unsplash) and painting (museum) backgrounds and prints a numbered contact sheet; a recipe uses one as `"background": "unsplash:<id>"` |

## Features

- **Devices:** iPhone (black, natural, white) with a clean 9:41 status bar, browser window,
  app window, no frame, 3D tilt.
- **Backgrounds:** soft gradient presets with grain, any CSS background, your own photos with blur,
  any Unsplash photo (with your free access key) and public-domain paintings from The Met, the Art
  Institute of Chicago and the Cleveland Museum of Art, found by describing the place.
- **Directing:** describe a long recording as events (clicks, screen changes, new text via OCR), write
  beats like "click on Allow access" with captions, and get the cuts, framing, camera moves and holds
  chosen by editing rules, each with its reason; `check` flags jumps, leaking cuts and short captions.
- **Before/after:** a slider with a divider (fixed, or sweeping across in a video) or two devices side
  by side, from two shots of one capture.
- **Callouts:** lift (an element floats above the screen), glass loupe, numbered steps, arrows,
  outlines, timed spotlights, blur and redaction for private data, animated titles in a dozen bundled fonts.
- **Sound** supports optional local music, fades and effects tied to clicks or capture times.
  Preview and MP4 export share the same stereo AAC mix.
- **Smooth capture:** web apps are captured frame by frame (the page clock is paused and
  advanced exactly 1/60 s per frame), so app animations are perfectly smooth at 60 fps.
- **Video:** smooth cursor or iOS touch indicator, click ripples, automatic or manual zooms,
  named cuts with speed-up, a held last frame.
- **Sizes:** 16:9, 16:10, 4:3, 3:2, 1:1, 4:5, 9:16 or any size.
- **Library:** versions with notes, restore, a searchable gallery, a style and guidelines per product.

## Expo and React Native

Capture the web build (`npx expo start --web`) with `"device": "iphone", "safeArea": true` in
the scenario. Add `testID`s to the elements you want to point at: on the web they become
`data-testid`, and scenarios and recipes can refer to them by name. Screens that do not work on
the web can be captured in the iOS Simulator (macOS) or imported from an iPhone recording.

## How rendering works

The scene is a React component ([`src/Scene.tsx`](src/Scene.tsx)) bundled with esbuild. The
renderer opens it in headless Chrome, sets each frame, waits until images and fonts are ready,
takes a screenshot and pipes lossless frames to ffmpeg (libx264, yuv420p, BT.709 limited range,
tagged). Videos render in several tabs in parallel (`AGENTSHOT_CONCURRENCY`). Frames of screen
recordings are extracted exactly with ffmpeg. Fonts are bundled from Fontsource, so rendering
needs no network.

## Project layout

```
bin/agentshot.mjs        CLI
lib/                capture, desktop and simulator scenarios, import, recording, bundling,
                    rendering, preview, gallery
lib/platform/       OS-specific parts (Windows, macOS)
recorder/           win.ps1 and mac.swift: windows, screens, mouse log, input driving
src/                the React scene: devices, backgrounds, overlays, timeline, fonts
skill/agentshot/         the agent guide (installed as a Claude Code skill)
examples/           sample scenarios and recipes
demo-app/           a small demo app the examples capture
library/            output: products → assets → versions (only the demo style is committed)
public/captures/    raw captures (not committed)
```

## Contributing

Contributions are welcome, from people and from agents. Start with
[CONTRIBUTING.md](CONTRIBUTING.md) (architecture, development setup, step-by-step guides for
common extensions). Coding agents working on `agentshot` itself should read [AGENTS.md](AGENTS.md).
Please follow the [Code of Conduct](CODE_OF_CONDUCT.md) and report security issues as described
in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). Bundled fonts come from [Fontsource](https://fontsource.org) packages under
their own open licences (mostly SIL OFL 1.1). Built on [Playwright](https://playwright.dev),
[React](https://react.dev), [esbuild](https://esbuild.github.io) and [FFmpeg](https://ffmpeg.org)
(installed separately).
