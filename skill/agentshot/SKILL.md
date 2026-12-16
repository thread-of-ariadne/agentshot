---
name: agentshot
description: Make product screenshots and demo videos on Windows and macOS - capture a web app / Expo web app / desktop window / iOS Simulator / iPhone file, then style it (background, iPhone/browser/window frame, lift, loupe, arrows, steps, blur, zoom, cursor, cuts) and render PNG or MP4 into a versioned library. Use when the user asks for screenshots, mockups, help-center images, changelog pictures, social posts (X/Instagram), demo/B-roll videos or screen recordings of their app.
---

# agentshot: screenshots and demo videos

<!-- `npm run install-skill` replaces the placeholder path below with the checkout's real path. -->
The tool lives in `/path/to/agentshot`. Run it as:

```bash
node /path/to/agentshot/bin/agentshot.mjs <command> ...
```

Below, `agentshot` means that command. Every command prints one JSON line (`"ok": true|false`). Long renders also print progress on stderr.
Run `agentshot help` for the command list.

## Workflow

1. **Read the product's rules first**: `agentshot style <product>` prints `style.json` (default look) and
   `guidelines.md` (what the user likes). Follow them. If the product is new, run `agentshot style <product> --init`.
2. **Capture** (pick one):
   - Web app or Expo app → write a scenario JSON with `"url"`, run `agentshot capture scenario.json`.
   - iOS app on a Mac → a scenario with `"simulator"` (the real native app in the iOS Simulator, see
     "iOS Simulator"); a quick still → `agentshot sim snap --name <capture> --clean-status-bar`.
   - Desktop program → a scenario with `"window"`: you drive the real mouse/keyboard while it records
     (see "Desktop app"). Just a still → `agentshot snap --window "<title>" --name <capture>`.
     The user performs the actions → `agentshot record start/stop`.
   - The user already has a file (iPhone screenshot / screen recording) → `agentshot import <file> --name <capture>`.
3. **Inspect**: `agentshot inspect <capture>` lists shots, element boxes (screen points), clicks, duration and,
   for videos, `moves` (pointer travel), `changes` (page switches: big visual jumps), `quiet` (nothing moves:
   cut or speed up) and the scenario `timeline`. Plan cuts and zooms from these numbers, then confirm with
   `agentshot frames <capture> --from a --to b` (a contact sheet with timestamps; Read the PNG it prints).
   Look at the shot PNG with the Read tool before styling.
4. **Write a recipe** JSON and `agentshot render recipe.json --note "<what changed>"`. For a video of more
   than a few steps, write a storyboard instead and let agentshot build the recipe (see "Directing a
   video"); run `agentshot check recipe.json` before rendering any video.
5. **Check the result yourself**: Read the PNG; for MP4, `agentshot frames <product>/<asset>` (whole video) and
   `agentshot frames <product>/<asset> --from 3 --to 4 --every 0.033 --crop x,y,w,h` (frame by frame around a cut
   or click). Fix and re-render (a new version is added).
   When the user wants to scrub or tweak a recipe themselves, run `agentshot preview recipe.json` in the
   background: it opens a local page with the scene and a scrubber and updates live when the recipe
   (or the product's `style.json`) is edited. It prints one JSON line with the `url` and keeps serving.
6. **Report** the output path (`results[].output`). `--copy-to <dir>` also copies it into the user's project.
7. **Learn**: when the user corrects or praises something, append a dated line to the product's
   `guidelines.md` (and update `style.json` defaults if it is a default look). Read it next time.

Keep scenarios and recipes in the user's project (e.g. `docs/shots/`) so they can be re-run after UI changes.

### Editing interactively

`agentshot preview recipe.json --no-open` prints a loopback URL. Omit the flag to open it.
**Edit recipe** includes background, device, spacing, tilt, camera, pointer and compression.
Select a dot under the scrubber to seek to a click. In **Effects**, add a spotlight, outline,
blur or caption at the current source time. A transient control can be selected as
`shot / element` even if it is gone from the last frame. **Draw on screen** takes a rectangle
from the preview and converts zoomed or cropped coordinates back into screen points.
Set tilt to zero before drawing. Time fields use capture seconds.

For videos, open **Sound** (or append `#sound` to the preview URL). ▶ auditions a preset,
selecting the title changes the music, **Next take** changes its seed. Try a cue, then
**+ All clicks**, **+ Specific click or mark** or **+ At playhead**. The last option uses
capture time, so add it before a hold.
**WAV** downloads an isolated sound. **Mute** affects playback only. **Include audio**
changes the exported recipe. Wait for the updated mix before checking sync.

In **Clips**, select a clip, drag its in and out handles or enter exact capture times.
Split at the playhead, set the speed or extend the final frame with a hold. Fade needs
a video source or a change of crop. Glide needs two distinct crops. With built-in music,
**Align end to beat** adjusts speed within 0.25–4× to reach the closest beat, keeping the
source range and hold. Use it again after changing the tempo. Select a recording mark
to seek within a clip. Undo with Ctrl/Cmd+Z and redo with Ctrl/Cmd+Shift+Z outside inputs.

**Download JSON** saves the source recipe plus local overrides. Use this file with `check`
and `render`. The editor leaves the original file alone. When the source changes with
unsaved edits, download them first or choose **Reset** to load the disk version.

## Scenario (capture a web app)

Comments in the JSON examples below are explanations only; real files must be plain JSON.

```json
{
  "name": "ellie-today-drag",          // capture name, unique; prefix with the product
  "url": "http://localhost:8081",       // or a file path
  "device": "iphone",                   // iphone | iphone-max | ipad | desktop | laptop
  "safeArea": true,                     // Expo/RN web: Chrome reports iPhone safe-area insets, the app lays out
                                        // like on a device ("pad" = force padding for apps that ignore insets)
  "css": "[class*='navigationMenuRoot'] { display: none }",  // hide web-only chrome (Expo Router tabs render as a top menu on web)
  "block": ["googletagmanager.com", "**/avatar/*"],  // requests to abort: URL parts or globs (trackers, real photos)
  "waitFor": "today-list",              // wait for this element before starting
  "track": { "row": "text=Plan a birthday" },  // extra named element boxes to record
  "steps": [
    { "shot": "main" },                                  // full-res still (for screenshots)
    { "wait": 0.6 },
    { "tap": "add-button" },                             // click/tap a target (moves there first)
    { "type": "Buy milk", "into": "title-input" },
    { "press": "Enter" },
    { "drag": "task-birthday", "to": "slot-11am", "duration": 1.4 },
    { "scroll": 400, "duration": 0.8 },
    { "move": [200, 300], "duration": 0.6 },
    { "goto": "/settings" },
    { "waitFor": "settings-title" },
    { "shot": "after" }
  ]
}
```

Targets: a bare name matches `data-shot="..."` or `data-testid="..."` (React Native `testID` becomes
`data-testid` on web, so add `testID`s to the elements you want to point at), or any Playwright
selector (`text=Save`, `role=button[name="Save"]`, `#id`, `.class`), or `[x, y]` in CSS px.
All elements with `data-shot`/`data-testid` are recorded with their boxes, plus `track` entries.

Timing: by default (`"timing": "frame"`) the page clock is paused and advanced exactly one frame
at a time (60 fps) with a full-resolution screenshot per frame, so app animations are smooth at
any resolution; capture takes a few times longer than the scenario. Use `"timing": "real"` only if
the app breaks under a controlled clock (a step then times out). `agentshot capture` reports click times
(`clicks`) to plan `cuts`/`zoom`, and console errors/warnings (`console`). Dev overlays (Expo LogBox
toast, Next.js indicator) are hidden; `"devOverlays": true` keeps them.
Prefer one continuous `cuts` segment over several hard cuts: jumps between segments look jerky.

For static click demos, `"timing":"step"` grabs page states around actions and skips app
animation frames. The renderer still draws cursor and camera motion at the recipe fps.
Use `"timing":"frame"` for animated reactions. For sharp text use `"frameFormat":"png"`
(default `"jpeg"`, quality 92) with `"scale":2` or `3`. PNG at full frame timing costs more
space and time. Watch the scale indicator in **Style** during zoom. If the image is enlarged,
raise capture resolution or reduce zoom. A lower video `crf` (default 16) reduces compression
but cannot restore detail missing from the capture.

**Finding targets in an app without testIDs**: open the page with Playwright and list buttons/inputs
(`role`, `aria-label`, text), then use `text=...`, `role=button[name=/^My daughter/]` or
`[aria-label='Your prayer']`, and name boxes you want to lift/loupe through `track`.
Typing into a field covered by a sticky footer still works (the field gets focus).

**Expo**: start the web build first (`npx expo start --web`, usually http://localhost:8081). Native-only
modules may not work on web; if a screen breaks, ask the user for an iPhone screenshot/recording and `import` it.

## Desktop app (scenario with "window")

`agentshot windows` lists windows (title, process, size). The window is matched by title, then by process name,
restored if minimized and brought to the front. Coordinates are window pixels: look at a still first
(`agentshot snap --window "X" --name x-probe`, Read the PNG) and name the boxes you use in `track`.

```json
{
  "name": "notes-tour",
  "window": "Notes",                              // title part or process name
  "track": { "nav-recent": [20, 200, 190, 40], "nav-search": [20, 96, 190, 40], "content": [232, 40, 1030, 650], "profile": [16, 718, 150, 62] },
  "cursor": [1000, 330],                          // where the pointer starts
  "steps": [
    { "shot": "home" },                           // still = the recorded frame at this moment
    { "wait": 1 },
    { "click": "nav-recent", "duration": 0.9 },   // glide there (eased, slight arc), click at once
    { "waitStill": 0.6, "region": "content" },    // wait for the screen to change, then to settle
    { "shot": "recent" },
    { "wheel": 4, "at": [760, 460] },             // scroll 4 notches down (negative = up)
    { "click": "nav-search" }, { "press": "ctrl+a" },
    { "type": "Weekly plan", "cps": 12 },         // any text, non-Latin scripts included
    { "press": "Enter" },                         // keys: enter esc tab space backspace delete arrows home end f1..f12, ctrl/alt/shift/win+x
    { "drag": [100, 300], "to": [400, 300], "duration": 1.2 },
    { "click": [640, 400], "button": "right" }, { "click": [640, 400], "double": true },
    { "note": "beat 2" }                          // marker in the timeline
  ]
}
```

- The result has `timeline` (each step's start/end in video seconds, `at` = click moment) and `shots`
  (stills cut from the video). Recipes use `track` names as targets (`"blur"` on `"profile"` etc.).
- `waitStill` first waits (up to `changeTimeout`, 3 s) until the region differs from how it was (`change`, mean
  pixel difference, default 6; `"change": false` to only let it settle), then until nothing changed for the given
  seconds (`threshold` 0.6). Use a `region` without animated parts (players, live backgrounds).
- Click right after arriving: a cursor resting on a control ~0.5 s makes Windows tooltips flash into the video.
- Fields that keep old text: `press ctrl+a` before `type`.
- The driver starts before the recording (it needs a few seconds) and moves the real cursor: do not use the
  machine meanwhile. Desktop captures are 1x, so a loupe looks soft; prefer `lift`.
- Stills at any time of a recording: `agentshot snap <capture> --at 12.4 --shot name`.

- Small changes (a popup closing) may not reach `change` over the whole window: give `region` around them.
- Shortcuts: `mod` is Ctrl on Windows and Cmd on macOS (`"press": "mod+a"`), so one scenario runs on both.

Manual recording (the user does the actions; the cursor is logged and drawn by the renderer):

```bash
agentshot record --name app-filter --window "Figma" --duration 12   # records 12 s, then stops
agentshot record start --name app-filter --window "Figma"           # or start ...
agentshot record stop                                               # ... and stop later
```

Between desktop `record start` and `record stop`, run `agentshot record mark "Show result"`
to label the current moment without sending input to the app. Use a single non-empty line.
The label is trimmed. `record stop` and `inspect` list marks in `timeline`, for example
`{ "kind": "mark", "mark": "Show result", "start": 2.123, "end": 2.123 }`.
Times count from the first recorded frame. Use these final times if the recorder was
still synchronizing when you marked the moment. Check any `warnings` from `record stop`
for marks outside the recorded video. `agentshot describe <capture> --no-ocr` includes
the marks too. In preview, click the amber diamonds to jump to marks in the kept cuts.

### Computer Use

Choose a dedicated demo window with a unique title. Check its identity and take a short
test recording first. Windows normally records a fixed desktop rectangle including any
windows covering it. On Windows, `--isolated` requests only the chosen window's own pixels
via PrintWindow, avoiding separate cursor overlays and other windows. Keep the window
unminimized, stationary and at the same size. Detached popup windows can be missing and
some apps return blank frames. Check `frames` before proceeding. This mode requires
`--window` and excludes `--show-cursor`. Its lossless intermediate can be large.

```bash
agentshot record start --name demo-visit --window "Daybook" --isolated --fps 30
agentshot record mark "Before filter"
# Pause for two seconds. Use Computer Use to filter by Family and close the menu.
agentshot record mark "Show result"
# Leave the result visible for a moment. Always stop, including on cancellation.
agentshot record stop
agentshot inspect demo-visit
agentshot frames demo-visit
agentshot storyboard build examples/storyboards/record-marks.storyboard.json --out demo-visit.recipe.json
```

For a web demo, draft a repeatable scenario from the recorded clicks. The example uses
the page area inside a 1146 × 712 app window. Measure your own client area from a frame.

```bash
agentshot replay demo-visit --url demo-app/desktop.html --viewport 1,31,1144,680 --scale 3 --name demo-hd --out demo-hd.json
# Review the draft, then run it against the demo.
agentshot capture demo-hd.json
```

`replay` writes a new file without launching the page. `--from` and `--to` select clicks
in capture seconds. `--viewport x,y,w,h` in capture points defaults to the full window.
The draft subtracts its origin and assumes one capture point per CSS pixel. Check page
zoom, display scaling and initial state. Replace coordinates with named targets where possible.
Add any missing typing, scrolling, dragging and waits by hand. The draft uses PNG, 60 fps,
step timing and scale 2 by default. Choose a fresh name because `capture` replaces its directory.

## macOS

Same commands and scenarios as on Windows; recorder/mac.swift is compiled on first use (needs the Xcode
Command Line Tools and macOS 14+). Run `agentshot doctor` first: the app that runs the agent (Terminal, iTerm,
Claude, VS Code) needs **Screen Recording** and **Accessibility** in System Settings > Privacy & Security
(`agentshot doctor --request` opens the prompts; restart that app after granting). Without Screen Recording window
titles are just app names and recording fails; without Accessibility the driver cannot click or type.

- Coordinates (`track`, steps, recipe targets) are **points**; stills and video are at the display's pixel
  scale (2 on Retina, `inspect` shows `scale`), so lifts and zooms stay sharp.
- ScreenCaptureKit records the window itself: it may be partly covered, but must not be minimized.
- `node scripts/selftest-mac.mjs` checks everything on TextEdit (and the simulator if one is booted) and
  prints what failed. Sync check: `agentshot record ... --show-cursor` burns the real cursor in; compare it with
  the logged pointer (`agentshot frames` vs `inspect`) like any recording.

## iOS Simulator (macOS)

The native app instead of its web build: real fonts, native modules, iOS animations. Boot a simulator
(`open -a Simulator`), run the app in it (`npx expo run:ios` or a dev build), then:

```bash
agentshot sim devices                                       # booted simulators
agentshot sim snap --name app-home --clean-status-bar       # lossless still, 9:41 / full battery
agentshot sim record start --name app-flow                  # someone else drives ...
agentshot sim record stop
```

A scenario drives it with idb (`brew install facebook/fb/idb-companion`, `pipx install fb-idb`); coordinates
are device points (Read a `sim snap` and divide its pixels by `scale`):

```json
{
  "name": "app-onboarding",
  "simulator": "booted",                        // or a UDID or part of the device name
  "statusBar": "clean",                         // 9:41 during the capture, cleared after
  "appearance": "light",                        // or "dark"
  "openUrl": "exp://127.0.0.1:8081/--/today",   // deep link before recording (or "launch": "<bundle id>")
  "track": { "add": [330, 760, 48, 48], "title": [24, 120, 340, 44] },
  "steps": [
    { "shot": "today" },
    { "tap": "add" },
    { "waitStill": 0.5 },
    { "type": "Buy milk" },                      // into the focused field
    { "press": "enter" },                        // enter esc backspace tab space arrows home lock
    { "swipe": [200, 600], "to": [200, 250], "duration": 0.4 },
    { "openUrl": "exp://127.0.0.1:8081/--/settings" },
    { "waitStill": 0.6 },
    { "shot": "settings" }
  ]
}
```

Stills are lossless simulator screenshots; taps and swipes become the touch pointer and clicks, so recipes
use `"pointer": "touch"` and `"device": "iphone-black"` as for browser captures. Without idb only
`wait`/`waitStill`/`agentshot`/`openUrl`/`launch` steps work.

## Recipe (style and render)

```json
{
  "name": "today-drag",                 // asset name in the library
  "product": "ellie",                   // library folder; style.json defaults apply
  "capture": "ellie-today-drag",
  "shot": "main",                       // set for a PNG still; omit for an MP4 video
  "size": "16:9",                       // 16:9 16:10 4:3 3:2 1:1 4:5 9:16, or width/height
  "background": "lavender",             // lavender peach sage sky rose mint neutral midnight ink white,
                                        // any CSS colour/gradient, an image under public/ (backgrounds/x.jpg), or a
                                        // photo/painting from `agentshot backgrounds search`: "unsplash:<id>", "met:<id>"...
  "backgroundBlur": 0.02,               // for photo backgrounds, share of the short side
  "device": "iphone-black",             // iphone-black iphone-natural iphone-white browser window none
  "url": "app.ellie.so/today",          // browser bar text;  "title": window title for "window"
  "padding": 0.08, "tilt": 12,          // device margin; 3D tilt in degrees
  "position": [0.69, 0.5],              // device centre on the canvas, leaves room for a title beside it
  "accent": "#6d5ce8",                  // colour of steps, outlines, labels, click ripples
  "font": "Gilda Display", "labelFont": "Inter",  // titles / lift labels: Inter Manrope Poppins Nunito Fraunces Lora
                                        // "Playfair Display" "DM Serif Display" "Gilda Display" "Cormorant Garamond" Caveat
  "lift":  { "target": "task-row", "label": "Drag it onto your day", "start": 3.9, "pad": 10, "dim": 0.1 },
  "loupe": { "target": "label-chip", "anchor": [0.2, 0.5], "zoom": 2.3, "size": 0.12, "offset": [-0.15, 0.12] },
  "compare": { "shot": "before", "split": 0.5, "labels": ["Before", "After"] },  // before/after, see below
  "annotations": [
    { "type": "step", "n": 1, "target": "add-button" },
    { "type": "arrow", "to": "add-button", "fromCanvas": [0.75, 0.3], "curve": 0.3, "color": "#ffffff" },
    { "type": "outline", "target": "add-button", "pad": 6 },
    { "type": "spotlight", "target": "add-button", "start": 1.2, "end": 2.4, "dim": 0.35 },
    { "type": "blur", "target": "email-row" },
    { "type": "redact", "target": [20, 400, 200, 30] },
    { "type": "text", "text": "Plan your day", "at": [0.5, 0.04], "size": 0.05, "color": "#1c1b1f", "font": "Caveat", "align": "left", "maxWidth": 0.4, "end": 4.0 },
    { "type": "text", "text": "Step 2", "at": [0.5, 0.93], "size": 0.034, "color": "#fff", "background": "rgba(28,27,31,.82)" }  // background = pill behind a caption over a zoomed screen
  ],
  // video only:
  "pointer": "touch",                   // touch (iOS disc) | cursor | none
  "zoom": "auto",                       // zoom toward clicks, or [{ "start": 1, "end": 3, "scale": 1.4, "target": "x" }]
  "cuts": [ { "from": 0.5, "to": 3.2, "name": "Open filter" }, { "from": 3.2, "to": 7, "speed": 1.5, "name": "Pick labels" } ],
  "crop": [780, 40, 1000, 625],       // show only this part of the capture (screen points) in the device; frame + background stay
  // a cut can carry its own "crop" (hard switch) and "transition": "fade" | "glide" with "transitionDuration" (s):
  // fade dissolves the previous part in, glide scrolls the crop from the previous part's;
  // "hold": 2.5 on a cut freezes its last moment that long (a result shown for its reading time)
  "tail": 1.2,                          // hold the last frame
  "fps": 60                             // video frame rate (default 60)
}
```

- `target` is an element name from `agentshot inspect`, `[x, y]` or `[x, y, w, h]` in screen points
  (imported files have no elements: read the image and give boxes in points = pixels / scale).
- Times (`start`, `end`, zoom, lift) are in capture seconds; any annotation/loupe can have `start`/`end`.
- The camera runs on the output timeline: a zoom (auto or manual) keeps easing through a cut, so a click
  right before a cut that skips a page load zooms in, the new page appears under the zoom, then it eases out.
  Cut loads out by keeping the cursor still across the cut (end a part just after the click, start the next
  at the `changes` time when the page has appeared).
- `"cursorMotion":"smooth"` draws short curved approaches to clicks and preserves recorded
  drags. Use it with `"pointer":"cursor"` for sparse Computer Use logs. Keep the default
  `"recorded"` when hover travel matters. Touch is unaffected. A cursor already in the
  source pixels remains visible, so use `"pointer":"none"` or recapture without it.
- Lift on a phone floats the element wider than the device with even margins and dims the rest.
  An optional `lift.end` starts its 0.6 s fade-out. `spotlight` shades the rest of the screen
  with `dim` (0..1, default 0.42), an optional outline `color`, and `pad` and `radius` in screen points.
  Text supports `"motion":"rise"` (default), `"fade"` or `"pop"`. `fade` is the duration of
  each entrance and exit in seconds (positive, default 0.35). Set `start` or `end` to animate.
- For PNGs, `width` and `height` in render results describe the canvas. Use `pixelWidth`
  and `pixelHeight` for the actual file. `renderScale` defaults to 2 for canvas widths
  below 2000, otherwise 1. Set it to 1 for an exact 1:1 export.
- **Before/after** (`compare`): `shot` names another shot of the same capture (the "before"); the main screen
  (`shot`, or the video) is the "after". Default `"mode": "slider"`: one device, before left of a divider with a
  handle, labels in the screen's corners (`"labelsAt": "bottom"` moves them). `"split"` = divider position
  (0..1, default 0.5). In a video, `"sweep": { "from": 1, "to": 0, "start": 13.2, "end": 14.6 }` slides the
  divider in capture seconds: from 1 to 0 wipes the before away and reveals the after (the divider fades out
  at the edges). `"mode": "side"`: two devices side by side, before left, labels centred under them; best
  for stills of whole pages (16:9, padding ~0.05), since a slider hides half of each page.
  Capture both states in one scenario (e.g. `{ "shot": "after" }`, toggle, `{ "shot": "before" }`).
- Tips: phone stills 16:10 or 4:5, padding 0.07–0.1; for help-center sets keep one background and accent
  across all images; titles via `text` annotations; social: `4:5`, big title, `tilt` 10–15.

### Sound

Videos default to silent. Set `"audio":false` to disable a product's soundtrack or set
`"music":false` inside `audio` to keep just the cues. For a self-contained recipe use
`synth:<id>`. This prefix covers both sample-based and synthesized presets. Preview
and render create the same take locally, without a prior export.

```json
{
  "audio": {
    "focus": true,
    "music": { "src": "synth:linen", "seed": 1, "bpm": 100, "duck": 0.19 },
    "effects": [
      { "src": "synth:press", "at": "clicks", "vary": true },
      { "src": "synth:detent", "at": "click#3" }
    ]
  }
}
```

- For a restrained product demo, start with a single quiet action sound and one stronger
  result cue. Leave out music for tutorials that already have a voice track. For recorded
  instruments choose `linen` (fingerpicked strings, 96 BPM), `carbon` (broken beat, 88)
  or `vellum` (chamber strings, 76). Use `press` on clicks, `ratchet` for scrolling,
  `felt` or `leaf` for motion, `detent` for a switch and `knock` or `clasp` for a landing.
  These recordings have two takes per effect. Omitting `volume` on these ten presets
  uses the individual `level` listed by `agentshot sounds`. Explicit volume overrides it.
- `audio.focus:true` limits playback to one effect at a time. Specific cues replace
  automatic click sounds less than 120 ms away in the edit. Rapid automatic clicks
  are combined. At identical times the last specific cue wins. A preceding effect that
  would overlap fades out over its final 15 ms. The editor enables this for the first
  new cue unless explicitly disabled. Existing recipes without `focus` retain layering.
- Music loops are eight bars. Other themes include `coast` (chill electronica, 102 BPM), `kinetic` (house,
  124), `velvet` (lo-fi jazz, 82), `halo` (ambient, 72) or `arcade` (synthwave, 112).
  Override `bpm` with 60–180 on built-in music only.
- Pick `tap`, `switch`, `swipe`, `rise` or `chime` for interface cues. For physical sounds
  try `shutter`, `page`, `mouse`, `typewriter`, `glass`, `wood` or `zipper`.
- `seed` is an integer from 0 to 4294967295, default 1. Change it for a new take.
  On built-in effects at `"clicks"`, `vary:true` cycles through five variations by original
  click index, so repeating a clip preserves the sound. The default is a single take.
- `music.duck` is the maximum fractional reduction in music level around a cue (0–1,
  default 0). Try 0.25 for subtle emphasis. It also works with local files.

```bash
agentshot sounds                                       # list all presets and defaults
agentshot sounds linen --bpm 100 --seed 42 --out work/linen.wav
agentshot sounds --seed 42 --out work/sound-library    # open index.html offline
agentshot capture examples/scenarios/desktop-focus.json
agentshot preview examples/recipes/family-linen.json
```

Use fresh output paths. The library includes stereo 48 kHz WAV files, `sounds.json` and
an offline player with separate music and effect levels and copyable JSON. Switch between
**Recorded**, **Synth** and **All**. At 100% each sound uses its suggested mix level.

To supply your own music or effects, put licensed local audio under `public/` and reference
it relative to that directory. WAV, MP3, AAC, M4A, OGG, Opus and FLAC are supported.
Mix local and synthesized sources freely. Omit `seed` and `bpm` on local files.

```json
{
  "audio": {
    "music": { "src": "audio/agentshot-demo/morning.wav", "volume": 0.25, "fadeIn": 0.25, "fadeOut": 0.5, "loop": true },
    "effects": [
      { "src": "audio/agentshot-demo/tap.wav", "at": "clicks", "volume": 0.65 },
      { "src": "audio/agentshot-demo/tap.wav", "at": 3.2 }
    ]
  }
}
```

Music runs in output time through holds and the tail. Fades use seconds. Volume ranges
from 0 to 1. The music fields and effect volume above show the defaults. An effect plays
at every logged click, a specific capture second, one numbered source click
(`"at":"click#2"` for the second) or every exact, case-sensitive occurrence of a recording
mark (`"at":"mark:Show result"`). Missing named events are errors. An event that exists
only in omitted footage is silent. Each cut includes its start and
excludes its end. Repeated sections repeat cues, skipped sections omit them, and speed
changes shift cue times. Preview and export share the cached 48 kHz stereo AAC mix.
The audio mix buffer is limited to 256 MiB (about 699 seconds).

Try `node examples/make-audio.mjs`, then `agentshot capture examples/scenarios/desktop-focus.json`
and `agentshot preview examples/recipes/family-focus.json`. Both example sounds are synthesized offline.

## Directing a video (storyboard)

For web frame sequences, `check` evaluates timing, captions and click framing and lists
unavailable motion and OCR checks in `skipped`. Review the contact sheet for those issues.

For a video longer than a few seconds, and always for a recording of a whole screen, do not cut by
hand from contact sheets. Describe the beats; agentshot finds the moments, frames them and times them.
It is plain code (no model inside): measurements of the recording plus fixed editing rules, so the same
storyboard always gives the same recipe, and every choice is reported with its reason.

1. `agentshot describe <capture>` lists what happens as events: clicks (numbered), changes (`switch` =
   most of the screen replaced, `update`, `stream` = keeps changing: an animation, text being written),
   still screens and the text new on each, read with the OS's own OCR (Windows.Media.Ocr; Apple Vision
   on macOS). `--from`/`--to` narrow it; the full data is in `describe.json`. OCR of a long recording
   takes about a minute once; `--no-ocr` skips it (and never replaces a described capture's text).
2. Write a storyboard: one beat per thing the viewer should understand (2-5 s each).
3. `agentshot storyboard build shots/promo.storyboard.json` writes `promo.recipe.json` and reports for
   every beat the source times, its length on screen (`seconds`), the shots used and `why` (what the
   framing won: target in frame, result text size; and what it gave up), plus `issues` from `check`.
4. `agentshot storyboard sheet promo.recipe.json` makes a sheet with, for every take, its first frame,
   each click in it and its last frame, as the viewer sees them, with time, caption and still frames.
   Read it; fix beats, not cuts, and build again.
5. Render the recipe and check the video with `frames`.

```json
{
  "capture": "my-recording",
  "product": "csarti", "name": "mcp-connect-promo", "size": "16:9",
  "style": { "device": "window", "background": "met:57273", "pointer": "cursor", "fps": 30 },
  "captionStyle": { "color": "#2a2a2a" },                   // merged into every caption
  "beats": [
    { "name": "Ask", "after": 60, "action": "text:Connect the Csarti MCP server", "caption": "1. Ask Claude to connect Csarti" },
    { "name": "Connect", "action": "click:Connect", "until": "change", "caption": "2. Press Connect" },
    { "name": "Consent", "action": "text:wants to access your account", "caption": "3. Allow access in the browser" },
    { "name": "Allow", "action": "click:Allow access", "caption": "3. Allow access in the browser" },
    { "name": "Answer", "action": "click#57", "until": "text:There is one workspace", "caption": "4. Ask what needs a human" }
  ]
}
```

Beats go forward in time. Every anchor (`action`, `until`) is searched after the moment the previous
beat ends (or after `after`, capture seconds); an anchor before it is an error that lists what comes
after instead. Anchors: `"click:<text>"` the next click on that text (OCR, fuzzy), `"click#N"` the N-th
click (`describe` numbers them), `"click"` the next click, `"text:<text>"` the first still screen after that moment which shows the
text (if it was already on screen there and only flashes up again later, the report says so),
`"mark:<name>"` a recording mark, `"note:<name>"` a scenario `note`, `"still"` the screen settling for 1 s, `"change"` the next visible
change, or a number (capture seconds).

- **Recording marks** match the next exact, case-sensitive name. Repeating a name is fine.
  Use `after` to skip earlier occurrences. Set `"action": "mark:Before filter"` to open a beat
  at that mark, or `"until": "mark:Show result"` to identify a click's result.
- **Click beats** start with the cursor's approach (0.7-1.3 s; shorter only when the screen changes or
  the previous beat ends right before the click, and the report says so) and end on the result: the
  biggest change within 3 s of the click (a page loading, not the button's own press flash), once it has
  settled, but never past the next time the screen is replaced (switching to another app is not the
  result); if the reaction is something playing (a `stream`), the result is it playing.
- **Text beats** start when the text appears; their result is the block of text around it.
- `until` sets the result when that default is wrong: a model's answer (`"text:<its first words>"`: the
  frame starts just above that text, so anchor on where reading starts, not on the last line), or
  `"change"` to end just before the next visible change (a click whose next screen gets its own beat).
- **Waiting** longer than `maxWait` (1.5 s) is cut out: the first moment of the reaction stays, then a
  dissolve to the result, if that saves at least 0.6 s (`"wait": "keep"` keeps it). Nothing is ever
  sped up.
- **Holding the result**: it plays from the recording for its reading time (screen text skimmed at
  ~30 chars/s, 1.8-6 s; captions read in full at ~15 chars/s) while it lasts: until the next click,
  a change in it, another screen or the end of the recording (it stops 0.9 s before the next click, so
  that click's approach has room). When that next click is the next beat's action on the same screen,
  the two beats are one take: the result plays straight into the click's approach, without a freeze
  or a transition. Only the rest is a still frame, cursor
  included; the report says how long (`still frame ...s`). Many still seconds mean the recording moves
  on too soon: record a calmer take, or accept them.
- **Camera**: one move into the action and at most one to the result. A new screen is shown wide first
  only when there is ~1.7 s of unchanged footage before the click (0.6 s wide, a 0.6 s glide that
  arrives 0.5 s before the click); otherwise the beat starts on the closer shot and says so. A text
  beat shows the wide shot on the result itself for a second, then moves in. A result on screen 3 s or
  more slowly pushes in. Between beats: skipped time always dissolves (a glide across it would morph
  one screen into another); a continuous take glides to a new framing. Whatever enters a click beat is
  finished 0.3 s before the click (or it becomes a straight cut). No transition outlasts its part.
- **What is kept out** in a recording of a whole screen: the Windows taskbar, and the bars of other apps
  at the top: texts that stay there on most still screens (over the whole recording or between two
  switches), and any row of four or more labels across the top (a browser's tabs or bookmarks), never
  cutting the target or the result. A recording of one window keeps its own header. Other windows on screen are not detected: choose beats and crops that avoid them.
- `focus` (`"text=<text>"` or `[x,y,w,h]`): what the action is about, kept in frame with the clicked
  target when one frame holds both. By default it is the clicked words, or for an icon (send, close)
  the text on the same row, such as the message next to a send button; when that row is wider than the
  frame (a portrait video), its end next to the icon is shown and the report says so.
- **Panels**: a click inside a dialog or popover frames the whole panel when it can (the panel is found
  by the text that appeared when it opened); a frame that cuts it is reported.
- **Beats without a target** (a time, `still`, `change`): the result is the biggest block of new text,
  and the report says so; use `show` or `until` when you mean something specific.
- Per beat you can force `show` (`"wide"`, `"text=<text>"`, `[x,y,w,h]`), `focus`, `hold` (seconds the result
  stays), `lead` (approach seconds), `transition` (`"cut"`, `"fade"`, `"glide"`), `highlight: false` (no outline
  on the clicked text), `push: false` (no slow push-in). Unknown fields are an error.
- The same caption on consecutive beats stays up across them.

How shots are chosen: for every beat the candidates are wide (the app), medium (the action, the panel
it sits in, such as a dialog, and its result), close (the action and its focus), panel (the dialog it is in) and result; all beats are chosen together, minimising weighted costs (in
this order): the click target and the result out of frame; the focus out of frame; a frame cutting
the panel; text under ~2% of the video's short side
(well under it is ruled out); a new screen not shown wide first; camera moves; the result off centre;
across a dissolve, the next thing far from where the eye was.

**Portrait (9:16, 4:5) of a desktop recording**: a landscape app does not fit a tall frame. "Wide" (also a forced
`show: "wide"`) is the full-height column around the action, and a wide result (a long answer) may only partly fit at a
readable size: read the `why` lines and the sheet, and consider `show` with a narrower part, or 16:9.

`agentshot check <recipe.json>` reviews any video recipe, hand-written ones too:
- errors: parts that play nothing (`to` <= `from`);
- `backwards`: a part that replays footage already shown;
- `transition`: a transition longer than its part (the camera snaps);
- `flash`: a framing shown under 0.45 s before the camera moves;
- `seam`: a part that starts or ends while the screen changes (a frame of the other state leaks in;
  with a `hold` it stays on screen), with where to move it;
- `glide-skip`: a glide across skipped time while the screen changed;
- `jump`: the same framing a moment later without a transition, or a framing change mid-take
  (`hard-cut` is a note: a cut between framings of the same screen);
- shots under 1.2 s, captions shorter than their reading time, clicks outside the crop, speeding up a
  changing screen, text cut by the frame, length over 90 s.

Directing rules the tool does not decide for you:
- One beat, one idea. Cut on action (the click) or on the new state, never in the middle of a load.
- Keep everything outside the story out: other sessions, clipboard history, earlier failed tries,
  password entry. If the recording has them, choose beats around them.
- A recording made by hand is ragged: plan the beats first and record a clean take for them, pausing
  a couple of seconds on every result.

## Photo and painting backgrounds

When the user describes a place ("the phone on a black sand dune", "an old Japanese print of morning
glories"), find it instead of using a preset:

1. `agentshot backgrounds search "black sand dune at night" --orientation landscape` prints `results`
   (`n`, `background`, `title`, `size`, `credit`) and `sheet`, a numbered contact sheet: Read it and pick.
   `--source unsplash` (photos), `met`, `artic`, `cleveland` (public-domain paintings and prints from The Met,
   the Art Institute of Chicago and the Cleveland Museum of Art), `art` (all three museums) or `all`;
   `--count` up to 30. Search in English, describe what is in the picture.
2. Put the chosen `background` into the recipe (`"background": "unsplash:Xy12abc"`), usually with a
   little `backgroundBlur` (0.003–0.01) so the device stays the subject, and render. The first render
   downloads the file into `public/backgrounds/<source>/`; later renders and `restore` work offline.
3. The render result and the library version carry the `credit`. Tell the user the credit line when you
   report the output: crediting is not required by the Unsplash licence or for public-domain art, but it is
   good manners (Moonjar shows it as "Photo by … on Unsplash").

Unsplash needs the user's free access key in `AGENTSHOT_UNSPLASH_KEY` (`agentshot doctor` shows
`unsplashKey`). Without it, search uses the museums and the JSON has a `hint`: tell the user to create an
app at https://unsplash.com/oauth/applications and set the Access Key (Windows: `setx
AGENTSHOT_UNSPLASH_KEY <key>`, then restart the agent). Never ask for or type the key yourself. A demo key
allows 50 searches an hour: search once, pick from the sheet, do not search in a loop.

## Library

- For a release, run `agentshot pack cover.json demo.json --out releases/v1 --by Codex --note "Launch"`
  in place of the batch render. Use a new directory and distinct product/name pairs after slugging.
  Each recipe still creates a library version. Open the returned `index` offline to review and save
  files. Check each PNG and each video's `results[].sheet` before handing off the whole folder.
  `manifest.json` lists `assets[]` in input order with relative `file` paths, versions, credits,
  actual pixel `width`/`height`, bytes and codec. Videos also have `sheet`, duration in seconds,
  fps, `hasAudio` and the audio codec when present. Recipes, notes and raw captures stay local.
- `library/<product>/<asset>/v001.png|mp4` + `v001.json` (recipe, note, author), `latest.*`.
- `agentshot list [product]`, `agentshot history <product> <asset>`, `agentshot restore <product> <asset> <v>` (adds a new version).
- `agentshot gallery --open` builds and opens `library/index.html`: a sidebar of products, each product's assets on a
  pannable canvas (or as a grid or list), search, Time Machine and the recipe per asset, and each product's
  `guidelines.md` and `style.json` under Memory.
- Pass `--by <your agent name>` and a meaningful `--note` on every render.

## When agentshot cannot do something

1. Check the recipe options above first: `screenGrade` takes any CSS filter, `background` any CSS
   background, `zoom` takes manual segments, `annotations` can be combined.
2. Do not quietly patch the output afterwards (ffmpeg/ImageMagick edits on the PNG/MP4): the
   library version would no longer match its recipe, and `restore` would lose the edit.
3. Tell the user what is missing and offer two options: add it to agentshot (`/path/to/agentshot/AGENTS.md`
   explains how an agent implements a feature so that it stays reusable), or file a
   feature request at https://github.com/thread-of-ariadne/agentshot/issues with the use case and an example recipe.
