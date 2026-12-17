/**
 * Aura3D 6.4.0 (WP-16) — Procedural Hanging Neon Signs (3D Tube Stroke Geometry,
 * Flicker State Machine & LTC Tube-Light Descriptor) + Dual WGSL/GLSL LED Billboard Shader
 * (RGB Subpixel Pixel-Pitch Grille, Scanlines & Animated Glitch Distortion).
 *
 * Pure, deterministic, zero Three.js, zero top-level side effects.
 */

export type NeonFlickerMode = "steady" | "buzz" | "misfire";
export type NeonColorInput = string | readonly [number, number, number];
export type LedBillboardUniformType = "f32" | "i32" | "u32" | "bool" | "vec2" | "vec3" | "vec4";

export interface LedBillboardUniformSpec {
  readonly type: LedBillboardUniformType;
  readonly value: number | boolean | readonly number[];
}

export interface LedBillboardShaderStages {
  readonly vertex: string;
  readonly fragment: string;
}

export interface NeonSignOptions {
  /** Text displayed by the neon glass tubes (must be non-empty). */
  readonly text: string;
  /** Neon tube colour as CSS hex (`#rgb` / `#rrggbb`) or linear RGB tuple (default `"#ff2a85"`). */
  readonly color?: NeonColorInput;
  /** Gas-discharge flicker animation mode (default `"steady"`). */
  readonly flicker?: NeonFlickerMode;
  /** HDR emissive radiance multiplier in `[0.1, 40]` (default `4.5`). */
  readonly emissive?: number;
  /** Emit an LTC linear tube area-light descriptor for scene lighting (default `true`). */
  readonly tubeLight?: boolean;
  /** Glass tube radius in metres in `[0.005, 0.1]` (default `0.018`). */
  readonly tubeRadius?: number;
  /** Glyph cap height in metres in `[0.1, 5.0]` (default `0.55`). */
  readonly letterHeight?: number;
  /** Radial tube tessellation segments in `[4, 16]` (default `8`). */
  readonly radialSegments?: number;
  /** Include dark structural mounting frame behind the tubes (default `true`). */
  readonly backingFrame?: boolean;
  /** Deterministic seed for buzz/misfire flicker timing (default `101`). */
  readonly seed?: number;
}

export interface NeonTubeGeometryBuffer {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly strokeCount: number;
}

export interface NeonLtcTubeLightDescriptor {
  readonly shape: "tube";
  readonly start: readonly [number, number, number];
  readonly end: readonly [number, number, number];
  readonly position: readonly [number, number, number];
  readonly direction: readonly [number, number, number];
  /** `[length, radius]` compatible with WP-03 `lights.area({ shape: "tube" })`. */
  readonly size: readonly [number, number];
  readonly color: readonly [number, number, number];
  readonly intensity: number;
  readonly length: number;
  readonly radius: number;
}

export interface NeonFlickerSample {
  readonly mode: NeonFlickerMode;
  readonly timeSeconds: number;
  readonly intensityMultiplier: number;
  readonly effectiveEmissive: number;
  readonly lightIntensity: number;
  readonly buzzing: boolean;
  readonly misfiring: boolean;
}

export interface NeonSignSpec {
  readonly text: string;
  readonly normalizedText: string;
  readonly colorLinear: readonly [number, number, number];
  readonly flicker: NeonFlickerMode;
  readonly emissive: number;
  readonly seed: number;
  readonly bounds: { readonly width: number; readonly height: number; readonly depth: number };
  readonly tubeGeometry: NeonTubeGeometryBuffer;
  readonly backingGeometry: NeonTubeGeometryBuffer | null;
  readonly tubeLight: NeonLtcTubeLightDescriptor | null;
  sampleFlicker(timeSeconds: number): NeonFlickerSample;
}

export interface LedBillboardOptions {
  /** Horizontal scanline modulation strength in `[0, 1]` (default `0.35`). */
  readonly scanlines?: number;
  /** Physical LED pixel pitch in millimetres in `[0.5, 100]` (default `6.0` mm ≈ P6 display). */
  readonly pixelPitch?: number;
  /** Animated horizontal tear, chroma-split & static glitch intensity in `[0, 1]` (default `0.15`). */
  readonly glitch?: number;
  /** Emissive brightness multiplier in `[0.2, 16]` (default `2.2`). */
  readonly emissiveIntensity?: number;
  /** Primary accent colour for procedural billboard graphics when no atlas is bound (default `"#00e5ff"`). */
  readonly accentColor?: NeonColorInput;
  /** Optional explicit `[cols, rows]` LED cell override (each integer in `[8, 1024]`). */
  readonly resolution?: readonly [number, number];
  /** Deterministic animation/glitch phase seed (default `404`). */
  readonly seed?: number;
  /** Select atlas-sampling shader stages when an external `u_atlas` texture is bound (default `false`). */
  readonly hasAtlas?: boolean;
}

export interface LedBillboardShaderMetadata {
  readonly scanlines: number;
  readonly pixelPitch: number;
  readonly glitch: number;
  readonly emissiveIntensity: number;
  readonly ledGrid: readonly [number, number];
  readonly accentColor: readonly [number, number, number];
  readonly seed: number;
  readonly hasAtlas: boolean;
}

export interface LedBillboardShaderSpec {
  readonly id: "led-billboard";
  readonly glsl: LedBillboardShaderStages;
  readonly standaloneGlsl: LedBillboardShaderStages;
  readonly wgsl: LedBillboardShaderStages;
  readonly uniforms: Readonly<Record<string, LedBillboardUniformSpec>>;
  readonly metadata: LedBillboardShaderMetadata;
}

/* -------------------------------------------------------------------------- */
/* Validation & Color Parsing Helpers                                         */
/* -------------------------------------------------------------------------- */

function assertFiniteRange(value: number, min: number, max: number, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`NeonAndLedSignage: ${name} must be a finite number.`);
  }
  if (value < min || value > max) {
    throw new RangeError(`NeonAndLedSignage: ${name} must be in [${min}, ${max}], got ${value}.`);
  }
  return value;
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function parseNeonColorLinear(
  input: NeonColorInput | undefined,
  fallback: readonly [number, number, number]
): readonly [number, number, number] {
  if (input === undefined) return fallback;
  if (Array.isArray(input)) {
    if (input.length !== 3 || !input.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 10)) {
      throw new RangeError("NeonAndLedSignage: colour tuple must be 3 finite numbers in [0, 10].");
    }
    return Object.freeze([input[0]!, input[1]!, input[2]!] as const);
  }
  if (typeof input === "string") {
    const trimmed = input.trim();
    const s3 = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
    if (s3) {
      const h = s3[1]!;
      return Object.freeze([
        srgbToLinear(parseInt(h[0]! + h[0]!, 16) / 255),
        srgbToLinear(parseInt(h[1]! + h[1]!, 16) / 255),
        srgbToLinear(parseInt(h[2]! + h[2]!, 16) / 255)
      ] as const);
    }
    const s6 = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
    if (s6) {
      const h = s6[1]!;
      return Object.freeze([
        srgbToLinear(parseInt(h.slice(0, 2), 16) / 255),
        srgbToLinear(parseInt(h.slice(2, 4), 16) / 255),
        srgbToLinear(parseInt(h.slice(4, 6), 16) / 255)
      ] as const);
    }
    throw new RangeError(`NeonAndLedSignage: invalid hex colour "${input}". Expected #rgb or #rrggbb.`);
  }
  throw new RangeError("NeonAndLedSignage: colour must be a hex string or [r, g, b] linear tuple.");
}

/* -------------------------------------------------------------------------- */
/* Deterministic Flicker Animation State Machine                              */
/* -------------------------------------------------------------------------- */

function hash11(x: number): number {
  const s = Math.sin(x * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Pure deterministic gas-discharge neon flicker evaluator for any `timeSeconds`.
 * Supports `"steady"`, `"buzz"`, and `"misfire"` modes with zero mutable global state.
 */
export function evaluateNeonFlicker(
  mode: NeonFlickerMode,
  timeSeconds: number,
  emissive = 4.5,
  seed = 101
): NeonFlickerSample {
  if (mode !== "steady" && mode !== "buzz" && mode !== "misfire") {
    throw new RangeError(`evaluateNeonFlicker: unknown flicker mode "${String(mode)}".`);
  }
  if (typeof timeSeconds !== "number" || !Number.isFinite(timeSeconds)) {
    throw new RangeError("evaluateNeonFlicker: timeSeconds must be a finite number.");
  }
  const baseEmissive = assertFiniteRange(emissive, 0.1, 40, "emissive");
  if (typeof seed !== "number" || !Number.isFinite(seed)) {
    throw new RangeError("evaluateNeonFlicker: seed must be a finite number.");
  }

  const t = Math.max(0, timeSeconds);
  const phaseOffset = hash11(seed * 0.37) * 100;
  const ts = t + phaseOffset;

  let mult = 1.0;
  let buzzing = false;
  let misfiring = false;

  if (mode === "steady") {
    // Clean AC transformer ballast with micro 120 Hz ripple
    mult = 0.992 + 0.008 * Math.sin(ts * Math.PI * 2 * 120);
  } else if (mode === "buzz") {
    // Periodic ballast buzz cycles (~3.2 s macro period with 0.45 s high-frequency buzz bursts)
    const macroCycle = Math.floor(ts / 3.2);
    const localT = ts - macroCycle * 3.2;
    const burstStart = 0.6 + hash11(macroCycle * 1.93 + seed) * 1.6;
    const burstDur = 0.25 + hash11(macroCycle * 3.17 + seed) * 0.35;
    if (localT >= burstStart && localT <= burstStart + burstDur) {
      buzzing = true;
      const env = Math.sin(((localT - burstStart) / burstDur) * Math.PI);
      const hf = Math.sin(ts * Math.PI * 2 * 60) * 0.5 + Math.sin(ts * Math.PI * 2 * 147) * 0.5;
      mult = Math.max(0.48, Math.min(1.12, 0.86 - env * 0.18 + hf * 0.22 * env));
    } else {
      mult = 0.97 + 0.03 * Math.sin(ts * Math.PI * 2 * 60);
    }
  } else {
    // "misfire": erratic electrode starter cutouts, brief re-strike sparks & warm-up ramps
    const slot = Math.floor(ts / 0.18);
    const slotT = (ts - slot * 0.18) / 0.18;
    const macroWindow = Math.floor(ts / 4.0);
    const windowNoise = hash11(macroWindow * 2.71 + seed * 0.53);
    const slotNoise = hash11(slot * 7.13 + seed * 0.89);

    if (windowNoise < 0.58 && slotNoise < 0.42) {
      misfiring = true;
      if (slotNoise < 0.16) {
        // Hard blackout drop with faint residual phosphor afterglow
        mult = 0.06 + 0.06 * (1 - slotT);
      } else if (slotNoise < 0.29) {
        // Double high-voltage spark re-strike attempt
        const pulse = Math.sin(slotT * Math.PI * 4);
        mult = pulse > 0.25 ? 1.15 : 0.14;
      } else {
        // Sputtering warm-up recovery ramp
        mult = 0.28 + 0.72 * slotT * slotT;
      }
    } else if (slotNoise > 0.88) {
      buzzing = true;
      mult = 0.76 + 0.24 * Math.sin(ts * Math.PI * 2 * 95);
    } else {
      mult = 0.96 + 0.04 * Math.sin(ts * Math.PI * 2 * 60);
    }
  }

  const effectiveEmissive = baseEmissive * mult;
  return Object.freeze({
    mode,
    timeSeconds,
    intensityMultiplier: mult,
    effectiveEmissive,
    lightIntensity: effectiveEmissive * 0.65,
    buzzing,
    misfiring
  });
}

/** Stateful steppable wrapper around `evaluateNeonFlicker` tracking elapsed clock time. */
export class NeonFlickerController {
  readonly mode: NeonFlickerMode;
  readonly emissive: number;
  readonly seed: number;
  private elapsedSeconds = 0;

  constructor(mode: NeonFlickerMode, emissive = 4.5, seed = 101) {
    evaluateNeonFlicker(mode, 0, emissive, seed); // validates options immediately
    this.mode = mode;
    this.emissive = emissive;
    this.seed = seed;
  }

  step(dtSeconds: number): NeonFlickerSample {
    if (typeof dtSeconds !== "number" || !Number.isFinite(dtSeconds) || dtSeconds < 0) {
      throw new RangeError("NeonFlickerController.step: dtSeconds must be a non-negative finite number.");
    }
    this.elapsedSeconds += dtSeconds;
    return evaluateNeonFlicker(this.mode, this.elapsedSeconds, this.emissive, this.seed);
  }

  sample(timeSeconds: number): NeonFlickerSample {
    return evaluateNeonFlicker(this.mode, timeSeconds, this.emissive, this.seed);
  }

  reset(timeSeconds = 0): void {
    if (typeof timeSeconds !== "number" || !Number.isFinite(timeSeconds) || timeSeconds < 0) {
      throw new RangeError("NeonFlickerController.reset: timeSeconds must be a non-negative finite number.");
    }
    this.elapsedSeconds = timeSeconds;
  }

  get time(): number {
    return this.elapsedSeconds;
  }
}

/* -------------------------------------------------------------------------- */
/* Vector Stroke Font & 3D Glass Tube Geometry Builder                        */
/* -------------------------------------------------------------------------- */

type GlyphStroke = readonly (readonly [number, number])[];

// Normalized [0, 0.7] × [0, 1] single-line neon glass tube strokes
const NEON_GLYPH_STROKES: Readonly<Record<string, readonly GlyphStroke[]>> = Object.freeze({
  A: [[[0, 0], [0.35, 1], [0.7, 0]], [[0.14, 0.38], [0.56, 0.38]]],
  B: [[[0, 0], [0, 1], [0.48, 1], [0.64, 0.86], [0.64, 0.64], [0.48, 0.52], [0, 0.52]], [[0.48, 0.52], [0.68, 0.38], [0.68, 0.14], [0.5, 0], [0, 0]]],
  C: [[[0.68, 0.84], [0.5, 1], [0.2, 1], [0, 0.76], [0, 0.24], [0.2, 0], [0.5, 0], [0.68, 0.16]]],
  D: [[[0, 0], [0, 1], [0.42, 1], [0.68, 0.74], [0.68, 0.26], [0.42, 0], [0, 0]]],
  E: [[[0.66, 1], [0, 1], [0, 0], [0.66, 0]], [[0, 0.52], [0.52, 0.52]]],
  F: [[[0.66, 1], [0, 1], [0, 0]], [[0, 0.52], [0.5, 0.52]]],
  G: [[[0.66, 0.84], [0.48, 1], [0.18, 1], [0, 0.76], [0, 0.24], [0.18, 0], [0.52, 0], [0.68, 0.2], [0.68, 0.46], [0.38, 0.46]]],
  H: [[[0, 0], [0, 1]], [[0.68, 0], [0.68, 1]], [[0, 0.5], [0.68, 0.5]]],
  I: [[[0.14, 1], [0.54, 1]], [[0.34, 1], [0.34, 0]], [[0.14, 0], [0.54, 0]]],
  J: [[[0.2, 1], [0.66, 1]], [[0.54, 1], [0.54, 0.22], [0.36, 0], [0.16, 0], [0, 0.18]]],
  K: [[[0, 0], [0, 1]], [[0.66, 1], [0.06, 0.48], [0.68, 0]]],
  L: [[[0, 1], [0, 0], [0.66, 0]]],
  M: [[[0, 0], [0, 1], [0.35, 0.45], [0.7, 1], [0.7, 0]]],
  N: [[[0, 0], [0, 1], [0.68, 0], [0.68, 1]]],
  O: [[[0.18, 1], [0.52, 1], [0.68, 0.78], [0.68, 0.22], [0.52, 0], [0.18, 0], [0, 0.22], [0, 0.78], [0.18, 1]]],
  P: [[[0, 0], [0, 1], [0.48, 1], [0.68, 0.84], [0.68, 0.62], [0.48, 0.48], [0, 0.48]]],
  Q: [[[0.18, 1], [0.52, 1], [0.68, 0.78], [0.68, 0.22], [0.52, 0], [0.18, 0], [0, 0.22], [0, 0.78], [0.18, 1]], [[0.42, 0.26], [0.7, 0]]],
  R: [[[0, 0], [0, 1], [0.48, 1], [0.68, 0.84], [0.68, 0.62], [0.48, 0.48], [0, 0.48]], [[0.38, 0.48], [0.68, 0]]],
  S: [[[0.66, 0.86], [0.48, 1], [0.18, 1], [0, 0.84], [0, 0.64], [0.18, 0.52], [0.5, 0.48], [0.68, 0.34], [0.68, 0.14], [0.48, 0], [0.18, 0], [0, 0.14]]],
  T: [[[0, 1], [0.7, 1]], [[0.35, 1], [0.35, 0]]],
  U: [[[0, 1], [0, 0.22], [0.18, 0], [0.52, 0], [0.68, 0.22], [0.68, 1]]],
  V: [[[0, 1], [0.35, 0], [0.7, 1]]],
  W: [[[0, 1], [0.16, 0], [0.35, 0.55], [0.54, 0], [0.7, 1]]],
  X: [[[0, 1], [0.68, 0]], [[0.68, 1], [0, 0]]],
  Y: [[[0, 1], [0.35, 0.48], [0.7, 1]], [[0.35, 0.48], [0.35, 0]]],
  Z: [[[0, 1], [0.68, 1], [0, 0], [0.68, 0]]],
  "0": [[[0.18, 1], [0.5, 1], [0.66, 0.78], [0.66, 0.22], [0.5, 0], [0.18, 0], [0, 0.22], [0, 0.78], [0.18, 1]], [[0.14, 0.2], [0.54, 0.8]]],
  "1": [[[0.18, 0.82], [0.38, 1], [0.38, 0]], [[0.14, 0], [0.6, 0]]],
  "2": [[[0.04, 0.8], [0.22, 1], [0.5, 1], [0.66, 0.82], [0.66, 0.6], [0, 0], [0.68, 0]]],
  "3": [[[0.06, 0.86], [0.24, 1], [0.52, 1], [0.66, 0.82], [0.66, 0.62], [0.46, 0.52], [0.28, 0.52]], [[0.46, 0.52], [0.68, 0.38], [0.68, 0.16], [0.5, 0], [0.2, 0], [0.04, 0.14]]],
  "4": [[[0.52, 0], [0.52, 1], [0, 0.34], [0.68, 0.34]]],
  "5": [[[0.64, 1], [0.06, 1], [0.04, 0.56], [0.48, 0.56], [0.66, 0.4], [0.66, 0.16], [0.48, 0], [0.16, 0], [0, 0.14]]],
  "6": [[[0.6, 0.88], [0.44, 1], [0.18, 1], [0, 0.74], [0, 0.18], [0.18, 0], [0.5, 0], [0.66, 0.18], [0.66, 0.42], [0.48, 0.54], [0, 0.54]]],
  "7": [[[0, 1], [0.68, 1], [0.24, 0]]],
  "8": [[[0.2, 0.52], [0.04, 0.68], [0.04, 0.86], [0.2, 1], [0.48, 1], [0.64, 0.86], [0.64, 0.68], [0.48, 0.52], [0.2, 0.52], [0, 0.36], [0, 0.14], [0.18, 0], [0.5, 0], [0.68, 0.14], [0.68, 0.36], [0.48, 0.52]]],
  "9": [[[0.66, 0.52], [0.18, 0.52], [0, 0.66], [0, 0.86], [0.18, 1], [0.5, 1], [0.66, 0.82], [0.66, 0.22], [0.46, 0], [0.14, 0]]],
  "-": [[[0.1, 0.5], [0.6, 0.5]]],
  "+": [[[0.35, 0.2], [0.35, 0.8]], [[0.08, 0.5], [0.62, 0.5]]],
  "!": [[[0.35, 1], [0.35, 0.28]], [[0.35, 0.12], [0.35, 0.02]]],
  "?": [[[0.06, 0.8], [0.22, 1], [0.5, 1], [0.66, 0.82], [0.66, 0.62], [0.35, 0.44], [0.35, 0.28]], [[0.35, 0.12], [0.35, 0.02]]],
  ".": [[[0.32, 0.08], [0.38, 0.08], [0.38, 0.02], [0.32, 0.02], [0.32, 0.08]]],
  ":": [[[0.34, 0.72], [0.36, 0.66]], [[0.34, 0.28], [0.36, 0.22]]],
  "/": [[[0.08, 0], [0.62, 1]]],
  "&": [[[0.66, 0], [0.06, 0.66], [0.18, 0.96], [0.42, 0.96], [0.5, 0.76], [0.04, 0.24], [0.22, 0], [0.52, 0.12], [0.66, 0.36]]],
  " ": []
});

const FALLBACK_GLYPH: readonly GlyphStroke[] = Object.freeze([
  [[0.08, 0.1], [0.62, 0.1], [0.62, 0.9], [0.08, 0.9], [0.08, 0.1]]
]);

function appendCylinderSegment(
  positions: number[],
  normals: number[],
  uvs: number[],
  indices: number[],
  p0: readonly [number, number, number],
  p1: readonly [number, number, number],
  radius: number,
  radialSegments: number,
  vStart: number,
  vEnd: number
): void {
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const dz = p1[2] - p0[2];
  const len = Math.hypot(dx, dy, dz);
  if (len <= 1e-6) return;

  const tx = dx / len;
  const ty = dy / len;
  const tz = dz / len;

  // Orthonormal frame perpendicular to tube segment tangent
  const refX = Math.abs(tz) < 0.9 ? 0 : 1;
  const refY = 0;
  const refZ = Math.abs(tz) < 0.9 ? 1 : 0;
  // b1 = normalize(cross(ref, t))
  let b1x = refY * tz - refZ * ty;
  let b1y = refZ * tx - refX * tz;
  let b1z = refX * ty - refY * tx;
  const b1Len = Math.hypot(b1x, b1y, b1z);
  b1x /= b1Len;
  b1y /= b1Len;
  b1z /= b1Len;

  // b2 = cross(t, b1)
  const b2x = ty * b1z - tz * b1y;
  const b2y = tz * b1x - tx * b1z;
  const b2z = tx * b1y - ty * b1x;

  const baseVert = positions.length / 3;
  const ringStride = radialSegments + 1;

  for (let end = 0; end < 2; end += 1) {
    const cx = end === 0 ? p0[0] : p1[0];
    const cy = end === 0 ? p0[1] : p1[1];
    const cz = end === 0 ? p0[2] : p1[2];
    const vCoord = end === 0 ? vStart : vEnd;

    for (let s = 0; s <= radialSegments; s += 1) {
      const u = s / radialSegments;
      const theta = u * Math.PI * 2;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      const nx = b1x * ct + b2x * st;
      const ny = b1y * ct + b2y * st;
      const nz = b1z * ct + b2z * st;
      positions.push(cx + nx * radius, cy + ny * radius, cz + nz * radius);
      normals.push(nx, ny, nz);
      uvs.push(u, vCoord);
    }
  }

  for (let s = 0; s < radialSegments; s += 1) {
    const a = baseVert + s;
    const b = baseVert + s + 1;
    const c = baseVert + ringStride + s;
    const d = baseVert + ringStride + s + 1;
    indices.push(a, c, b, b, c, d);
  }
}

function buildBackingFrameGeometry(width: number, height: number, depth: number): NeonTubeGeometryBuffer {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const hd = depth * 0.5;
  const zCenter = -depth * 0.5 - 0.02;

  const faces: readonly {
    n: readonly [number, number, number];
    verts: readonly (readonly [number, number, number])[];
  }[] = [
    { n: [0, 0, 1], verts: [[-hw, -hh, zCenter + hd], [hw, -hh, zCenter + hd], [hw, hh, zCenter + hd], [-hw, hh, zCenter + hd]] },
    { n: [0, 0, -1], verts: [[hw, -hh, zCenter - hd], [-hw, -hh, zCenter - hd], [-hw, hh, zCenter - hd], [hw, hh, zCenter - hd]] },
    { n: [1, 0, 0], verts: [[hw, -hh, zCenter + hd], [hw, -hh, zCenter - hd], [hw, hh, zCenter - hd], [hw, hh, zCenter + hd]] },
    { n: [-1, 0, 0], verts: [[-hw, -hh, zCenter - hd], [-hw, -hh, zCenter + hd], [-hw, hh, zCenter + hd], [-hw, hh, zCenter - hd]] },
    { n: [0, 1, 0], verts: [[-hw, hh, zCenter + hd], [hw, hh, zCenter + hd], [hw, hh, zCenter - hd], [-hw, hh, zCenter - hd]] },
    { n: [0, -1, 0], verts: [[-hw, -hh, zCenter - hd], [hw, -hh, zCenter - hd], [hw, -hh, zCenter + hd], [-hw, -hh, zCenter + hd]] }
  ];

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const fUvs: readonly [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];

  for (const f of faces) {
    const base = positions.length / 3;
    for (let i = 0; i < 4; i += 1) {
      const v = f.verts[i]!;
      positions.push(v[0], v[1], v[2]);
      normals.push(f.n[0], f.n[1], f.n[2]);
      uvs.push(fUvs[i]![0], fUvs[i]![1]);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  return Object.freeze({
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint32Array.from(indices),
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
    strokeCount: 1
  });
}

/**
 * Create a procedural hanging neon sign specification including 3D swept glass
 * tube geometry, deterministic buzz/misfire flicker evaluator, optional metal
 * backing frame, and optional LTC linear tube area-light descriptor.
 */
export function createNeonSignSpec(options: NeonSignOptions): NeonSignSpec {
  if (!options || typeof options.text !== "string" || options.text.trim().length === 0) {
    throw new RangeError("createNeonSignSpec: text must be a non-empty string.");
  }
  const normalizedText = options.text.trim().toUpperCase();
  const colorLinear = parseNeonColorLinear(options.color, [1.0, 0.023, 0.235]); // vivid neon magenta #ff2a85
  const flicker: NeonFlickerMode = options.flicker ?? "steady";
  if (flicker !== "steady" && flicker !== "buzz" && flicker !== "misfire") {
    throw new RangeError(`createNeonSignSpec: unknown flicker mode "${String(flicker)}".`);
  }
  const emissive = assertFiniteRange(options.emissive ?? 4.5, 0.1, 40, "emissive");
  const tubeRadius = assertFiniteRange(options.tubeRadius ?? 0.018, 0.005, 0.1, "tubeRadius");
  const letterHeight = assertFiniteRange(options.letterHeight ?? 0.55, 0.1, 5.0, "letterHeight");
  const radialSegments = options.radialSegments ?? 8;
  if (!Number.isInteger(radialSegments) || radialSegments < 4 || radialSegments > 16) {
    throw new RangeError(`createNeonSignSpec: radialSegments must be an integer in [4, 16].`);
  }
  const seed = options.seed ?? 101;
  if (typeof seed !== "number" || !Number.isFinite(seed)) {
    throw new RangeError("createNeonSignSpec: seed must be a finite number.");
  }
  const tubeLightEnabled = options.tubeLight ?? true;
  const backingEnabled = options.backingFrame ?? true;

  const glyphAdvance = letterHeight * 0.88;
  const totalWidth = Math.max(letterHeight * 0.7, normalizedText.length * glyphAdvance - letterHeight * 0.16);
  const startX = -totalWidth * 0.5;
  const startY = -letterHeight * 0.5;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let strokeCount = 0;

  for (let i = 0; i < normalizedText.length; i += 1) {
    const ch = normalizedText[i]!;
    const strokes = NEON_GLYPH_STROKES[ch] ?? FALLBACK_GLYPH;
    const ox = startX + i * glyphAdvance;
    for (const polyline of strokes) {
      if (polyline.length < 2) continue;
      strokeCount += 1;
      let accumLen = 0;
      for (let s = 0; s < polyline.length - 1; s += 1) {
        const a = polyline[s]!;
        const b = polyline[s + 1]!;
        const p0: readonly [number, number, number] = [ox + a[0] * letterHeight, startY + a[1] * letterHeight, 0];
        const p1: readonly [number, number, number] = [ox + b[0] * letterHeight, startY + b[1] * letterHeight, 0];
        const segLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        appendCylinderSegment(
          positions,
          normals,
          uvs,
          indices,
          p0,
          p1,
          tubeRadius,
          radialSegments,
          accumLen,
          accumLen + segLen
        );
        accumLen += segLen;
      }
    }
  }

  const tubeGeometry: NeonTubeGeometryBuffer = Object.freeze({
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint32Array.from(indices),
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
    strokeCount
  });

  const framePadX = letterHeight * 0.24;
  const framePadY = letterHeight * 0.22;
  const backingDepth = 0.06;
  const bounds = Object.freeze({
    width: Number((totalWidth + framePadX * 2).toFixed(4)),
    height: Number((letterHeight + framePadY * 2).toFixed(4)),
    depth: Number((tubeRadius * 2 + backingDepth + 0.02).toFixed(4))
  });

  const backingGeometry = backingEnabled
    ? buildBackingFrameGeometry(bounds.width, bounds.height, backingDepth)
    : null;

  const tubeHalfLen = Math.max(0.1, totalWidth * 0.5);
  const tubeLight: NeonLtcTubeLightDescriptor | null = tubeLightEnabled
    ? Object.freeze({
        shape: "tube" as const,
        start: Object.freeze([-tubeHalfLen, 0, tubeRadius * 2] as const),
        end: Object.freeze([tubeHalfLen, 0, tubeRadius * 2] as const),
        position: Object.freeze([0, 0, tubeRadius * 2] as const),
        direction: Object.freeze([0, 0, 1] as const),
        size: Object.freeze([tubeHalfLen * 2, Math.max(0.03, tubeRadius * 2.5)] as const),
        color: colorLinear,
        intensity: emissive * 0.65,
        length: tubeHalfLen * 2,
        radius: Math.max(0.03, tubeRadius * 2.5)
      })
    : null;

  return Object.freeze({
    text: options.text,
    normalizedText,
    colorLinear,
    flicker,
    emissive,
    seed,
    bounds,
    tubeGeometry,
    backingGeometry,
    tubeLight,
    sampleFlicker: (timeSeconds: number) => evaluateNeonFlicker(flicker, timeSeconds, emissive, seed)
  });
}

/* -------------------------------------------------------------------------- */
/* Dual GLSL ES 3.00 + WGSL LED Billboard Shaders                             */
/* -------------------------------------------------------------------------- */

export const LED_BILLBOARD_VERTEX_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec2 vUv;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const LED_BILLBOARD_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct LedBillboardVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> LedBillboardVertexOutput {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: LedBillboardVertexOutput;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

function buildLedBillboardFragmentGlsl(useAtlas: boolean): string {
  return /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;
out vec4 outColor;

float lbHash21(vec2 p) {
  vec2 q = fract(p * vec2(234.34, 435.345));
  q += dot(q, q + 34.23);
  return fract(q.x * q.y);
}

vec3 lbProceduralGraphic(vec2 uv, float timeSec, vec3 accent) {
  float scroll = timeSec * 0.28;
  float diag = sin((uv.x * 6.0 - uv.y * 3.0 + scroll * 4.0) * 3.14159);
  float band = smoothstep(0.15, 0.85, 0.5 + 0.5 * diag);
  float ticker = step(0.10, uv.y) * step(uv.y, 0.24);
  float barPulse = step(0.35, fract(uv.x * 8.0 + scroll * 2.5));
  vec3 hotPink = vec3(1.0, 0.14, 0.48);
  vec3 deepBg = vec3(0.03, 0.05, 0.10);
  vec3 body = mix(deepBg, accent, band * 0.85);
  body = mix(body, hotPink, smoothstep(0.70, 0.92, sin((uv.y * 5.0 - scroll * 2.0) * 3.14159)) * 0.72);
  body = mix(body, vec3(1.0, 0.92, 0.55), ticker * barPulse * 0.9);
  // Subtle frame border
  float border = max(
    1.0 - smoothstep(0.02, 0.04, min(uv.x, 1.0 - uv.x)),
    1.0 - smoothstep(0.03, 0.06, min(uv.y, 1.0 - uv.y))
  );
  return mix(body, accent * 1.35, border * 0.65);
}

void main() {
  vec2 ledGrid = max(u_ledGrid.xy, vec2(8.0));
  float scanlineAmt = clamp(u_ledParams.x, 0.0, 1.0);
  float glitchAmt = clamp(u_ledParams.y, 0.0, 1.0);
  float emissiveScale = max(u_ledParams.z, 0.1);
  float seed = u_ledParams.w;

  // Animated glitch horizontal block tearing & micro-jitter
  float tStep = floor(uTime * 11.0 + seed * 0.17);
  float sliceRow = floor(vUv.y * 18.0);
  float sliceRnd = lbHash21(vec2(sliceRow, tStep));
  float burstOn = step(1.0 - glitchAmt * 0.65, lbHash21(vec2(tStep, seed * 0.31)));
  float sliceTear = (sliceRnd - 0.5) * 0.16 * glitchAmt * burstOn * step(0.68, sliceRnd);

  vec2 glitchedUv = vec2(fract(vUv.x + sliceTear), clamp(vUv.y, 0.0, 1.0));

  // Quantize to discrete physical SMD LED pitch cells
  vec2 cellCoord = floor(glitchedUv * ledGrid);
  vec2 cellCenterUv = (cellCoord + vec2(0.5)) / ledGrid;
  vec2 cellLocal = fract(glitchedUv * ledGrid);

  // Chromatic RGB subpixel aberration offset during glitches
  float chromaShift = (0.004 + 0.018 * burstOn) * glitchAmt;
  vec2 uvR = clamp(cellCenterUv + vec2(chromaShift, 0.0), vec2(0.001), vec2(0.999));
  vec2 uvG = clamp(cellCenterUv, vec2(0.001), vec2(0.999));
  vec2 uvB = clamp(cellCenterUv - vec2(chromaShift, 0.0), vec2(0.001), vec2(0.999));

${
  useAtlas
    ? `  float cR = texture(u_atlas, uvR).r;
  float cG = texture(u_atlas, uvG).g;
  float cB = texture(u_atlas, uvB).b;
  vec3 sourceRgb = vec3(cR, cG, cB);`
    : `  float cR = lbProceduralGraphic(uvR, uTime, u_accentColor).r;
  float cG = lbProceduralGraphic(uvG, uTime, u_accentColor).g;
  float cB = lbProceduralGraphic(uvB, uTime, u_accentColor).b;
  vec3 sourceRgb = vec3(cR, cG, cB);`
}

  // Optional static snow glitch speckles
  float staticNoise = lbHash21(cellCoord + vec2(tStep * 3.7, seed));
  float snowMask = step(0.965 - glitchAmt * 0.12, staticNoise) * burstOn * glitchAmt;
  sourceRgb = mix(sourceRgb, vec3(0.95, 0.98, 1.0), snowMask * 0.85);

  // Physical RGB subpixel phosphor grille (3 vertical stripes per SMD diode + dark bezel mask)
  float subR = smoothstep(0.04, 0.12, cellLocal.x) * (1.0 - smoothstep(0.26, 0.34, cellLocal.x));
  float subG = smoothstep(0.36, 0.44, cellLocal.x) * (1.0 - smoothstep(0.58, 0.66, cellLocal.x));
  float subB = smoothstep(0.68, 0.76, cellLocal.x) * (1.0 - smoothstep(0.90, 0.96, cellLocal.x));
  float diodeV = smoothstep(0.08, 0.22, cellLocal.y) * (1.0 - smoothstep(0.78, 0.92, cellLocal.y));
  vec3 subpixelMask = vec3(subR, subG, subB) * diodeV * 2.25;
  // Blend gently toward smooth pixel fill so distant views retain luminance
  vec3 ledRgb = sourceRgb * mix(vec3(1.0), subpixelMask, 0.78);

  // Horizontal scanlines + subtle refresh roll bar
  float scanWave = 0.5 + 0.5 * sin(vUv.y * ledGrid.y * 6.2831853);
  float rollBar = 0.88 + 0.12 * sin(vUv.y * 12.0 - uTime * 5.2);
  float scanFactor = mix(1.0, (0.38 + 0.62 * scanWave) * rollBar, scanlineAmt);

  // Subtle off-axis LED viewing angle falloff + dark housing bezel
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float viewFalloff = 0.45 + 0.55 * pow(max(abs(dot(N, V)), 0.05), 0.45);
  vec3 housingBg = vec3(0.015, 0.018, 0.024);

  vec3 color = housingBg + ledRgb * scanFactor * emissiveScale * viewFalloff;
  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;
}

function buildLedBillboardFragmentWgsl(useAtlas: boolean): string {
  return /* wgsl */ `/* @aura3d-bindings */
struct LedBillboardVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};

fn lbHash21(p: vec2<f32>) -> f32 {
  var q = fract(p * vec2<f32>(234.34, 435.345));
  q = q + vec2<f32>(dot(q, q + vec2<f32>(34.23)));
  return fract(q.x * q.y);
}

fn lbProceduralGraphic(uv: vec2<f32>, timeSec: f32, accent: vec3<f32>) -> vec3<f32> {
  let scroll = timeSec * 0.28;
  let diag = sin((uv.x * 6.0 - uv.y * 3.0 + scroll * 4.0) * 3.14159);
  let band = smoothstep(0.15, 0.85, 0.5 + 0.5 * diag);
  let ticker = step(0.10, uv.y) * step(uv.y, 0.24);
  let barPulse = step(0.35, fract(uv.x * 8.0 + scroll * 2.5));
  let hotPink = vec3<f32>(1.0, 0.14, 0.48);
  let deepBg = vec3<f32>(0.03, 0.05, 0.10);
  var body = mix(deepBg, accent, band * 0.85);
  body = mix(body, hotPink, smoothstep(0.70, 0.92, sin((uv.y * 5.0 - scroll * 2.0) * 3.14159)) * 0.72);
  body = mix(body, vec3<f32>(1.0, 0.92, 0.55), ticker * barPulse * 0.9);
  let border = max(
    1.0 - smoothstep(0.02, 0.04, min(uv.x, 1.0 - uv.x)),
    1.0 - smoothstep(0.03, 0.06, min(uv.y, 1.0 - uv.y))
  );
  return mix(body, accent * 1.35, border * 0.65);
}

@fragment fn fs_main(input: LedBillboardVertexOutput) -> @location(0) vec4<f32> {
  let ledGrid = max(aura.u_ledGrid.xy, vec2<f32>(8.0));
  let scanlineAmt = clamp(aura.u_ledParams.x, 0.0, 1.0);
  let glitchAmt = clamp(aura.u_ledParams.y, 0.0, 1.0);
  let emissiveScale = max(aura.u_ledParams.z, 0.1);
  let seed = aura.u_ledParams.w;

  let tStep = floor(aura.u_time * 11.0 + seed * 0.17);
  let sliceRow = floor(input.vUv.y * 18.0);
  let sliceRnd = lbHash21(vec2<f32>(sliceRow, tStep));
  let burstOn = step(1.0 - glitchAmt * 0.65, lbHash21(vec2<f32>(tStep, seed * 0.31)));
  let sliceTear = (sliceRnd - 0.5) * 0.16 * glitchAmt * burstOn * step(0.68, sliceRnd);

  let glitchedUv = vec2<f32>(fract(input.vUv.x + sliceTear), clamp(input.vUv.y, 0.0, 1.0));

  let cellCoord = floor(glitchedUv * ledGrid);
  let cellCenterUv = (cellCoord + vec2<f32>(0.5)) / ledGrid;
  let cellLocal = fract(glitchedUv * ledGrid);

  let chromaShift = (0.004 + 0.018 * burstOn) * glitchAmt;
  let uvR = clamp(cellCenterUv + vec2<f32>(chromaShift, 0.0), vec2<f32>(0.001), vec2<f32>(0.999));
  let uvG = clamp(cellCenterUv, vec2<f32>(0.001), vec2<f32>(0.999));
  let uvB = clamp(cellCenterUv - vec2<f32>(chromaShift, 0.0), vec2<f32>(0.001), vec2<f32>(0.999));

${
  useAtlas
    ? `  let cR = textureSample(u_atlasTexture, u_atlasSampler, uvR).r;
  let cG = textureSample(u_atlasTexture, u_atlasSampler, uvG).g;
  let cB = textureSample(u_atlasTexture, u_atlasSampler, uvB).b;
  var sourceRgb = vec3<f32>(cR, cG, cB);`
    : `  let cR = lbProceduralGraphic(uvR, aura.u_time, aura.u_accentColor).r;
  let cG = lbProceduralGraphic(uvG, aura.u_time, aura.u_accentColor).g;
  let cB = lbProceduralGraphic(uvB, aura.u_time, aura.u_accentColor).b;
  var sourceRgb = vec3<f32>(cR, cG, cB);`
}

  let staticNoise = lbHash21(cellCoord + vec2<f32>(tStep * 3.7, seed));
  let snowMask = step(0.965 - glitchAmt * 0.12, staticNoise) * burstOn * glitchAmt;
  sourceRgb = mix(sourceRgb, vec3<f32>(0.95, 0.98, 1.0), snowMask * 0.85);

  let subR = smoothstep(0.04, 0.12, cellLocal.x) * (1.0 - smoothstep(0.26, 0.34, cellLocal.x));
  let subG = smoothstep(0.36, 0.44, cellLocal.x) * (1.0 - smoothstep(0.58, 0.66, cellLocal.x));
  let subB = smoothstep(0.68, 0.76, cellLocal.x) * (1.0 - smoothstep(0.90, 0.96, cellLocal.x));
  let diodeV = smoothstep(0.08, 0.22, cellLocal.y) * (1.0 - smoothstep(0.78, 0.92, cellLocal.y));
  let subpixelMask = vec3<f32>(subR, subG, subB) * diodeV * 2.25;
  let ledRgb = sourceRgb * mix(vec3<f32>(1.0), subpixelMask, 0.78);

  let scanWave = 0.5 + 0.5 * sin(input.vUv.y * ledGrid.y * 6.2831853);
  let rollBar = 0.88 + 0.12 * sin(input.vUv.y * 12.0 - aura.u_time * 5.2);
  let scanFactor = mix(1.0, (0.38 + 0.62 * scanWave) * rollBar, scanlineAmt);

  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let viewFalloff = 0.45 + 0.55 * pow(max(abs(dot(N, V)), 0.05), 0.45);
  let housingBg = vec3<f32>(0.015, 0.018, 0.024);

  let color = housingBg + ledRgb * scanFactor * emissiveScale * viewFalloff;
  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;
}

export const LED_BILLBOARD_FRAGMENT_GLSL = buildLedBillboardFragmentGlsl(false);
export const LED_BILLBOARD_FRAGMENT_WGSL = buildLedBillboardFragmentWgsl(false);
export const LED_BILLBOARD_ATLAS_FRAGMENT_GLSL = buildLedBillboardFragmentGlsl(true);
export const LED_BILLBOARD_ATLAS_FRAGMENT_WGSL = buildLedBillboardFragmentWgsl(true);

/** Dual GLSL ES 3.00 vertex/fragment stages for RGB subpixel LED billboards. */
export const LED_BILLBOARD_GLSL: LedBillboardShaderStages = Object.freeze({
  vertex: LED_BILLBOARD_VERTEX_GLSL,
  fragment: LED_BILLBOARD_FRAGMENT_GLSL
});

/** Dual WebGPU WGSL vertex/fragment stages for RGB subpixel LED billboards. */
export const LED_BILLBOARD_WGSL: LedBillboardShaderStages = Object.freeze({
  vertex: LED_BILLBOARD_VERTEX_WGSL,
  fragment: LED_BILLBOARD_FRAGMENT_WGSL
});

/** Atlas-sampling GLSL ES 3.00 stages (`u_atlas` sampler2D bound). */
export const LED_BILLBOARD_ATLAS_GLSL: LedBillboardShaderStages = Object.freeze({
  vertex: LED_BILLBOARD_VERTEX_GLSL,
  fragment: LED_BILLBOARD_ATLAS_FRAGMENT_GLSL
});

/** Atlas-sampling WGSL stages (`u_atlasTexture` / `u_atlasSampler` bound). */
export const LED_BILLBOARD_ATLAS_WGSL: LedBillboardShaderStages = Object.freeze({
  vertex: LED_BILLBOARD_VERTEX_WGSL,
  fragment: LED_BILLBOARD_ATLAS_FRAGMENT_WGSL
});

const LED_GLSL_TYPE_MAP: Readonly<Record<LedBillboardUniformType, string>> = Object.freeze({
  f32: "float",
  i32: "int",
  u32: "uint",
  bool: "bool",
  vec2: "vec2",
  vec3: "vec3",
  vec4: "vec4"
});

function buildStandaloneLedBillboardGlsl(
  stages: LedBillboardShaderStages,
  uniforms: Readonly<Record<string, LedBillboardUniformSpec>>,
  hasAtlas: boolean
): LedBillboardShaderStages {
  const lines = Object.entries(uniforms).map(([name, spec]) => `uniform ${LED_GLSL_TYPE_MAP[spec.type]} ${name};`);
  if (hasAtlas) lines.push("uniform sampler2D u_atlas;");
  const block = lines.join("\n");

  const vertexPrelude = `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${block}
`;

  const fragmentPrelude = `#version 300 es
precision highp float;
precision highp int;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${block}
`;

  return Object.freeze({
    vertex: `${vertexPrelude}${stages.vertex}`,
    fragment: `${fragmentPrelude}${stages.fragment}`
  });
}

/**
 * Create a validated dual WGSL + GLSL ES 3.00 LED billboard shader specification
 * with physical RGB subpixel pitch grille, scanlines, and animated glitch tearing.
 */
export function createLedBillboardShaderSpec(options: LedBillboardOptions = {}): LedBillboardShaderSpec {
  const scanlines = assertFiniteRange(options.scanlines ?? 0.35, 0, 1, "scanlines");
  const pixelPitch = assertFiniteRange(options.pixelPitch ?? 6.0, 0.5, 100, "pixelPitch");
  const glitch = assertFiniteRange(options.glitch ?? 0.15, 0, 1, "glitch");
  const emissiveIntensity = assertFiniteRange(options.emissiveIntensity ?? 2.2, 0.2, 16, "emissiveIntensity");
  const accentColor = parseNeonColorLinear(options.accentColor, [0.0, 0.78, 1.0]);
  const seed = options.seed ?? 404;
  if (typeof seed !== "number" || !Number.isFinite(seed)) {
    throw new RangeError("createLedBillboardShaderSpec: seed must be a finite number.");
  }
  const hasAtlas = options.hasAtlas ?? false;

  let ledGrid: readonly [number, number];
  if (options.resolution !== undefined) {
    if (
      !Array.isArray(options.resolution) ||
      options.resolution.length !== 2 ||
      !Number.isInteger(options.resolution[0]) ||
      !Number.isInteger(options.resolution[1]) ||
      options.resolution[0] < 8 ||
      options.resolution[0] > 1024 ||
      options.resolution[1] < 8 ||
      options.resolution[1] > 1024
    ) {
      throw new RangeError("createLedBillboardShaderSpec: resolution entries must be integers in [8, 1024].");
    }
    ledGrid = Object.freeze([options.resolution[0], options.resolution[1]] as const);
  } else {
    // Convert physical LED pitch in mm (P2..P100) into 16:9 LED matrix cell counts
    const cols = Math.max(16, Math.min(512, Math.round(640 / pixelPitch)));
    const rows = Math.max(9, Math.min(288, Math.round((cols * 9) / 16)));
    ledGrid = Object.freeze([cols, rows] as const);
  }

  const uniforms: Readonly<Record<string, LedBillboardUniformSpec>> = Object.freeze({
    u_ledGrid: Object.freeze({
      type: "vec4" as const,
      value: Object.freeze([ledGrid[0], ledGrid[1], pixelPitch, 0] as const)
    }),
    u_ledParams: Object.freeze({
      type: "vec4" as const,
      value: Object.freeze([scanlines, glitch, emissiveIntensity, seed] as const)
    }),
    u_accentColor: Object.freeze({
      type: "vec3" as const,
      value: Object.freeze([accentColor[0], accentColor[1], accentColor[2]] as const)
    })
  });

  const glsl = hasAtlas ? LED_BILLBOARD_ATLAS_GLSL : LED_BILLBOARD_GLSL;
  const wgsl = hasAtlas ? LED_BILLBOARD_ATLAS_WGSL : LED_BILLBOARD_WGSL;

  return Object.freeze({
    id: "led-billboard",
    glsl,
    standaloneGlsl: buildStandaloneLedBillboardGlsl(glsl, uniforms, hasAtlas),
    wgsl,
    uniforms,
    metadata: Object.freeze({
      scanlines,
      pixelPitch,
      glitch,
      emissiveIntensity,
      ledGrid,
      accentColor,
      seed,
      hasAtlas
    })
  });
}
