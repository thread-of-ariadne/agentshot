// Shapes shared by the capture/record/import output and the recipes the agent writes.

// Frames of a capture's video, pre-extracted by the renderer: `${base}${n}.png` is the n-th
// frame (from 0), shown from `times[n]` seconds.
export type VideoFrames = { base: string; times: number[] };

export type Box = { x: number; y: number; w: number; h: number };
export type Point = { x: number; y: number };

export type Capture = {
  name: string;
  source: 'browser' | 'record' | 'import' | 'snap';
  device: 'iphone' | 'desktop';
  viewport: { width: number; height: number };
  scale: number;
  fps: number;
  duration: number;
  frames: { t: number; file: string }[];
  // screen recordings and imported videos
  video?: string;
  pointer: { t: number; x: number; y: number; down: boolean }[];
  clicks: { t: number; x: number; y: number; kind: 'down' | 'click' }[];
  // Scenario steps and manual recording marks, in capture seconds.
  timeline?: { kind: string; start: number; end: number; mark?: string; note?: string; beat?: string; at?: number }[];
  shots: Record<string, { file: string; elements: Record<string, Box> }>;
  elements: Record<string, Box>;
};

// An element name from the capture, [x, y] in screen points, or [x, y, w, h] for a box.
export type Target = string | [number, number] | [number, number, number, number];

export type ZoomSpec = { start: number; end: number; scale?: number; target: Target };

// A public/ path or a built-in synth:<id>. Seeds are stored in the recipe for repeatable takes.
export type Music = {
  src: string; seed?: number; bpm?: number; volume?: number; fadeIn?: number; fadeOut?: number; loop?: boolean; duck?: number;
};
export type SoundEffect = {
  src: string; seed?: number; at: number | 'clicks' | `click#${number}` | `mark:${string}`; volume?: number; vary?: boolean;
};
export type Soundtrack = { music?: Music | false; effects?: SoundEffect[]; focus?: boolean };

// crop: [x, y, w, h] in screen points — the part of the capture shown in the device while this
// part plays (overrides the recipe's crop). The device keeps one size for the whole video: a crop
// of another shape is widened around its centre to the frame's proportions.
// transition: how this part enters, over its first transitionDuration seconds (default 0.5):
// 'fade' dissolves the previous part's last frame into this one; 'glide' moves the crop smoothly from
// the previous part's crop to this one's (a scroll through the same page). Without it the switch is hard.
// hold: seconds the part's last moment stays on screen after it played (a freeze, cursor included),
// so a result can be read even when the recording moves on sooner.
export type Cut = {
  from: number;
  to: number;
  speed?: number;
  name?: string;
  crop?: [number, number, number, number];
  transition?: 'fade' | 'glide';
  transitionDuration?: number;
  hold?: number;
};

type Timed = { start?: number; end?: number };

export type Annotation = Timed &
  (
    | { type: 'step'; n: number | string; target: Target; anchor?: [number, number]; offset?: [number, number] }
    | { type: 'arrow'; to: Target; from?: Target; fromCanvas?: [number, number]; anchor?: [number, number]; curve?: number; color?: string }
    | { type: 'outline'; target: Target; pad?: number; radius?: number; color?: string }
    | { type: 'spotlight'; target: Target; pad?: number; radius?: number; dim?: number; color?: string }
    | { type: 'blur'; target: Target; amount?: number }
    | { type: 'redact'; target: Target; color?: string }
    // background: a pill behind the text (any CSS colour) so a caption stays legible over a
    // zoomed screen, where the canvas background no longer shows around the device.
    | { type: 'text'; text: string; at: [number, number]; size?: number; color?: string; weight?: number; align?: 'left' | 'center' | 'right'; maxWidth?: number; font?: string; background?: string; motion?: 'rise' | 'fade' | 'pop'; fade?: number }
  );

export type Recipe = {
  name: string;
  product?: string;
  capture: string;
  // still: render this named screenshot; omit for a video
  shot?: string;
  size?: string;
  width: number;
  height: number;
  fps?: number;
  // preset, CSS background, image under public/, or "unsplash:<id>" / "met:<id>" / "artic:<id>" /
  // "cleveland:<id>" (the renderer swaps these for the downloaded file before the scene sees them)
  background?: string;
  backgroundBlur?: number;
  grain?: number;
  accent?: string;
  // title/label typefaces, see src/fonts.ts
  font?: string;
  labelFont?: string;
  device?: 'iphone-black' | 'iphone-natural' | 'iphone-white' | 'browser' | 'window' | 'none';
  url?: string;
  title?: string;
  statusBar?: boolean;
  padding?: number;
  tilt?: number;
  // colour grade for the captured screen: 'vivid', 'rich' or a CSS filter, e.g. 'contrast(1.06) saturate(1.1)'
  screenGrade?: string;
  pointer?: 'cursor' | 'touch' | 'none';
  cursorSize?: number;
  cursorMotion?: 'recorded' | 'smooth';
  audio?: false | Soundtrack;
  zoom?: 'auto' | ZoomSpec[];
  zoomScale?: number;
  cuts?: Cut[];
  lift?: Timed & { target: Target; radius?: number; scale?: number; dim?: number; label?: string; pad?: number };
  // device centre as fractions of the canvas, e.g. [0.68, 0.5] to leave room for a title on the left
  position?: [number, number];
  loupe?: Timed & { target: Target; anchor?: [number, number]; zoom?: number; size?: number; offset?: [number, number] };
  annotations?: Annotation[];
  // before/after: another shot of the same capture left of a divider, the main screen right of it.
  // split = divider position (0..1 of the screen width); sweep moves it in capture seconds (videos).
  // mode 'side' puts the before shot in its own device on the left half instead (stills and videos).
  compare?: {
    shot: string;
    mode?: 'slider' | 'side';
    split?: number;
    sweep?: { from: number; to: number; start: number; end: number };
    labels?: [string, string];
    labelsAt?: 'top' | 'bottom';
  };
  // [x, y, w, h] in screen points: show only this part of the capture in the device (a desktop
  // recording of a whole monitor, say), keeping the frame and background visible. Its proportions
  // set the device shape; cuts can move it with their own crop (a hard switch, no camera ramp).
  crop?: [number, number, number, number];
  tail?: number;
  crf?: number;
  renderScale?: number;
  // set by the renderer
  assetBase?: string;
  cap?: Capture;
  videoFrames?: VideoFrames;
};
