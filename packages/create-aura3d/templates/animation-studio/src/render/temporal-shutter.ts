/**
 * temporal-shutter.ts — ExplainerMotion Part II LR-WP-8: shutter-sampled (temporal) motion blur.
 *
 * Pure math shared by `scripts/render-live.ts` (planning) and the page hosts (`__auraSeekAccumulate__`):
 *  - `planSubframes`: projected screen speed of the subject and the four frame corners over the
 *    exposure window → `N = clamp(ceil(speedPx / 8), 1, 16)` subframes (or a fixed N), offsets spread
 *    evenly across the shutter (default 180°) and centred on the frame time.
 *  - `accumulateLinear` + `toneMapLinearToDisplay`: average linear HDR radiance in float, divide, then
 *    tone-map once (ACES fitted + sRGB encode).
 *  - `accumulateDisplay`: fallback when the host cannot read linear HDR; decodes the display-referred
 *    (already tone-mapped) frames from sRGB, averages in linear light and re-encodes. Callers must
 *    record a manifest warning when this path is used.
 */

export type Vec3 = readonly [number, number, number];

export interface ShutterCameraPose {
  readonly position: Vec3;
  readonly target: Vec3;
  /** Vertical field of view, degrees. */
  readonly fov: number;
  readonly up?: Vec3;
}

export type SubframeMode = "auto" | number;

export const DEFAULT_SHUTTER_DEG = 180;
export const MAX_SUBFRAMES = 16;
/** Screen-space travel (px) one subframe may cover before another is added. */
export const PX_PER_SUBFRAME = 8;

export interface PlanSubframesOptions {
  readonly width: number;
  readonly height: number;
  readonly shutterDeg?: number;
  readonly subframes?: SubframeMode;
  /** World point the shot frames (defaults to the camera target). */
  readonly subjectAt?: (t: number) => Vec3;
  /** Offsets are clamped into this window (the current shot) so a subframe never crosses a cut. */
  readonly window?: readonly [number, number];
}

export interface SubframePlan {
  readonly t: number;
  readonly subframes: number;
  /** Seconds relative to `t`, ascending, centred on 0. */
  readonly offsets: readonly number[];
  readonly exposureSec: number;
  /** Largest projected travel (px) of the subject or a frame corner across the exposure. */
  readonly speedPx: number;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
function normalize(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, -1];
}

interface CameraBasis { readonly eye: Vec3; readonly fwd: Vec3; readonly right: Vec3; readonly up: Vec3; readonly tanHalf: number; readonly aspect: number }

function basis(pose: ShutterCameraPose, aspect: number): CameraBasis {
  const fwd = normalize(sub(pose.target, pose.position));
  let right = cross(fwd, pose.up ?? [0, 1, 0]);
  if (Math.hypot(right[0], right[1], right[2]) < 1e-9) right = cross(fwd, [0, 0, 1]);
  right = normalize(right);
  const up = cross(right, fwd);
  return { eye: pose.position, fwd, right, up, tanHalf: Math.tan(((pose.fov > 0 ? pose.fov : 45) * Math.PI) / 360), aspect };
}

/** Project a world point to pixel coordinates (null when behind the camera). */
export function projectToPixels(pose: ShutterCameraPose, p: Vec3, width: number, height: number): readonly [number, number] | null {
  const b = basis(pose, width / height);
  const d = sub(p, b.eye);
  const z = dot(d, b.fwd);
  if (z <= 1e-6) return null;
  const x = dot(d, b.right) / (z * b.tanHalf * b.aspect);
  const y = dot(d, b.up) / (z * b.tanHalf);
  return [((x + 1) / 2) * width, ((1 - y) / 2) * height];
}

/** World point seen at normalised device coords (ndcX, ndcY) at view depth `depth`. */
function unproject(pose: ShutterCameraPose, ndcX: number, ndcY: number, depth: number, aspect: number): Vec3 {
  const b = basis(pose, aspect);
  return add(add(add(b.eye, scale(b.fwd, depth)), scale(b.right, ndcX * depth * b.tanHalf * b.aspect)), scale(b.up, ndcY * depth * b.tanHalf));
}

/** `n` offsets (s) spread evenly across `exposureSec`, centred on 0 (n = 1 → [0]). */
export function subframeOffsets(n: number, exposureSec: number): number[] {
  const count = Math.max(1, Math.floor(n));
  return Array.from({ length: count }, (_, i) => exposureSec * ((i + 0.5) / count - 0.5));
}

/**
 * Plan the subframes for frame time `t`. Speed is the largest pixel travel, across the exposure
 * window, of the subject and of the four world points under the frame corners at subject depth.
 */
export function planSubframes(
  cameraAt: (t: number) => ShutterCameraPose,
  t: number,
  fps: number,
  opts: PlanSubframesOptions
): SubframePlan {
  if (!(fps > 0)) throw new Error(`planSubframes: fps must be > 0 (got ${fps})`);
  const shutterDeg = opts.shutterDeg ?? DEFAULT_SHUTTER_DEG;
  if (!(shutterDeg > 0 && shutterDeg <= 360)) throw new Error(`planSubframes: shutter must be in (0, 360] degrees (got ${shutterDeg})`);
  const exposureSec = shutterDeg / 360 / fps;
  const [w0, w1] = opts.window ?? [-Infinity, Infinity];
  const t0 = Math.min(t, Math.max(w0, t - exposureSec / 2));
  const t1 = Math.max(t, Math.min(w1 - 1e-6, t + exposureSec / 2));
  const { width, height } = opts;
  const aspect = width / height;

  const pose = cameraAt(t);
  const subject = opts.subjectAt ? opts.subjectAt(t) : pose.target;
  const depth = Math.max(1e-3, dot(sub(subject, pose.position), basis(pose, aspect).fwd));
  const corners: Vec3[] = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y]) => unproject(pose, x!, y!, depth, aspect));
  const poseA = cameraAt(t0);
  const poseB = cameraAt(t1);
  let speedPx = 0;
  const travel = (a: Vec3, b: Vec3): void => {
    const pa = projectToPixels(poseA, a, width, height);
    const pb = projectToPixels(poseB, b, width, height);
    if (!pa || !pb) {
      speedPx = Math.max(speedPx, Math.hypot(width, height));
      return;
    }
    speedPx = Math.max(speedPx, Math.hypot(pb[0] - pa[0], pb[1] - pa[1]));
  };
  travel(opts.subjectAt ? opts.subjectAt(t0) : subject, opts.subjectAt ? opts.subjectAt(t1) : subject);
  for (const c of corners) travel(c, c);

  const mode = opts.subframes ?? "auto";
  const n = mode === "auto"
    ? Math.min(MAX_SUBFRAMES, Math.max(1, Math.ceil(speedPx / PX_PER_SUBFRAME)))
    : Math.min(MAX_SUBFRAMES, Math.max(1, Math.floor(mode)));
  const offsets = subframeOffsets(n, exposureSec).map((o) => Math.min(t1 - t, Math.max(t0 - t, o)));
  return { t, subframes: n, offsets, exposureSec, speedPx };
}

// ---------------------------------------------------------------------------
// Accumulation
// ---------------------------------------------------------------------------

/** Average N equally sized linear RGBA float frames (exact: float sum, one divide). */
export function accumulateLinear(frames: readonly Float32Array[]): Float32Array {
  if (frames.length === 0) throw new Error("accumulateLinear: no frames");
  const len = frames[0]!.length;
  const out = new Float32Array(len);
  const sum = new Float64Array(len);
  for (const f of frames) {
    if (f.length !== len) throw new Error("accumulateLinear: frame sizes differ");
    for (let i = 0; i < len; i += 1) sum[i]! += f[i]!;
  }
  for (let i = 0; i < len; i += 1) out[i] = sum[i]! / frames.length;
  return out;
}

export function srgbToLinear(c8: number): number {
  const c = c8 / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function linearToSrgb8(x: number): number {
  const c = x <= 0 ? 0 : x >= 1 ? 1 : x;
  const v = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(v * 255);
}

/** ACES filmic (Narkowicz fit). */
export function acesFitted(x: number): number {
  const v = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Tone-map an accumulated linear RGBA float frame once → display RGBA8 (alpha kept linear). */
export function toneMapLinearToDisplay(linear: Float32Array, opts: { readonly exposure?: number } = {}): Uint8ClampedArray {
  const exposure = opts.exposure ?? 1;
  const out = new Uint8ClampedArray(linear.length);
  for (let i = 0; i < linear.length; i += 4) {
    out[i] = linearToSrgb8(acesFitted(linear[i]! * exposure));
    out[i + 1] = linearToSrgb8(acesFitted(linear[i + 1]! * exposure));
    out[i + 2] = linearToSrgb8(acesFitted(linear[i + 2]! * exposure));
    out[i + 3] = Math.round(Math.min(1, Math.max(0, linear[i + 3]!)) * 255);
  }
  return out;
}

const SRGB_LUT: Float32Array = (() => {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) lut[i] = srgbToLinear(i);
  return lut;
})();

/**
 * Fallback: average display-referred RGBA8 frames in linear light (sRGB decode → mean → encode).
 * The frames are already tone-mapped, so highlights do not bloom the way a linear HDR average would.
 */
export function accumulateDisplay(frames: readonly (Uint8Array | Uint8ClampedArray)[]): Uint8ClampedArray {
  if (frames.length === 0) throw new Error("accumulateDisplay: no frames");
  const len = frames[0]!.length;
  const sum = new Float32Array(len);
  for (const f of frames) {
    if (f.length !== len) throw new Error("accumulateDisplay: frame sizes differ");
    for (let i = 0; i < len; i += 4) {
      sum[i]! += SRGB_LUT[f[i]!]!;
      sum[i + 1]! += SRGB_LUT[f[i + 1]!]!;
      sum[i + 2]! += SRGB_LUT[f[i + 2]!]!;
      sum[i + 3]! += f[i + 3]!;
    }
  }
  const n = frames.length;
  const out = new Uint8ClampedArray(len);
  for (let i = 0; i < len; i += 4) {
    out[i] = linearToSrgb8(sum[i]! / n);
    out[i + 1] = linearToSrgb8(sum[i + 1]! / n);
    out[i + 2] = linearToSrgb8(sum[i + 2]! / n);
    out[i + 3] = Math.round(sum[i + 3]! / n);
  }
  return out;
}

/** Parse `--subframes auto|N`. */
export function parseSubframesArg(raw: string): SubframeMode {
  if (raw === "auto") return "auto";
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_SUBFRAMES) throw new Error(`Invalid --subframes "${raw}" (expected auto or an integer 1..${MAX_SUBFRAMES})`);
  return n;
}

/** Parse `--shutter <deg>`. */
export function parseShutterArg(raw: string): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0 || n > 360) throw new Error(`Invalid --shutter "${raw}" (expected degrees in (0, 360])`);
  return n;
}
