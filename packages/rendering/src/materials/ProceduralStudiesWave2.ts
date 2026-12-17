/**
 * Aura3D 6.4.0 (WP-07) — Procedural Shader Studies Wave 2, Tileable Wavelet /
 * Anisotropic 3D Noise, and 15 Composable Surface Wear Layers.
 *
 * Dual WebGL2 (GLSL ES 3.00) + WebGPU (WGSL) material shader generator with
 * deterministic CPU noise & wear evaluators, zero top-level side effects, and
 * zero Three.js dependency.
 *
 * Attribution:
 * - Procedural material studies across electronics, thermal, ceramics, minerals,
 *   ice, textiles, urban, and 3D solid families inspired by MIT-licensed
 *   `gokayfem/glsl-studies` and `boytchev/tsl-textures` (clean-room dual
 *   GLSL ES 3.00 + WGSL implementation for Aura3D).
 * - Band-limited tileable 3D wavelet noise follows Cook & DeRose (SIGGRAPH 2005).
 */

export type Wave2UniformType =
  | "f32"
  | "i32"
  | "u32"
  | "bool"
  | "vec2"
  | "vec3"
  | "vec4"
  | "texture2d";

export interface Wave2UniformSpec {
  readonly type: Wave2UniformType;
  readonly value: number | boolean | readonly number[] | unknown;
}

export interface Wave2ShaderSpec {
  readonly id: string;
  readonly family: GlslStudyFamily | "wear";
  /** Aura3D `material.custom` compatible stages (engine prepends `#version 300 es` + prelude). */
  readonly glsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  /** Standalone GLSL ES 3.00 stages (`#version 300 es`) directly valid in WebGL2 and `glslangValidator`. */
  readonly standaloneGlsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  /** Native WebGPU WGSL stages matching Aura3D's `/* @aura3d-bindings *\/` portable material ABI. */
  readonly wgsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  readonly uniforms: Readonly<Record<string, Wave2UniformSpec>>;
  readonly transparent?: boolean;
  readonly depthWrite?: boolean;
  readonly doubleSided?: boolean;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export type Wave2ColorInput = string | readonly [number, number, number];

export const GLSL_STUDY_FAMILIES = Object.freeze([
  "electronics",
  "thermal",
  "ceramics",
  "minerals",
  "ice",
  "textiles",
  "urban",
  "solid3D"
] as const);

export type GlslStudyFamily = (typeof GLSL_STUDY_FAMILIES)[number];

export const GLSL_STUDY_IDS = Object.freeze([
  // electronics (7)
  "pcb-traces",
  "oled-pentile",
  "crt-grille",
  "silicon-wafer",
  "nixie-tube",
  "solar-cell",
  "vfd",
  // thermal (4)
  "pahoehoe-lava",
  "ember-cracks",
  "heat-tempering",
  "schlieren-mirage",
  // ceramics (6)
  "celadon-crackle",
  "kintsugi",
  "bone-china",
  "terracotta",
  "shattered-glass",
  "dichroic-glass",
  // minerals (7)
  "labradorite",
  "bismuth",
  "travertine",
  "granite",
  "meteorite",
  "agate",
  "malachite",
  // ice (4)
  "icicle",
  "frost-flowers",
  "methane-bubbles",
  "rime",
  // textiles (8)
  "stockinette-knit",
  "cable-knit",
  "corduroy",
  "chainmail",
  "sequins",
  "denim-twill",
  "silk-aniso",
  "brocade",
  // urban (6)
  "oil-slick-asphalt",
  "retroreflective-paint",
  "board-concrete",
  "cobblestone",
  "standing-seam",
  "slate-shingles",
  // solid3D (6)
  "calacatta-marble",
  "karst-rock",
  "roman-paving",
  "cork",
  "fordite",
  "satin"
] as const);

export type GlslStudyId = (typeof GLSL_STUDY_IDS)[number];

export interface GlslStudyProfile {
  readonly id: GlslStudyId;
  readonly family: GlslStudyFamily;
  readonly mode: number;
  readonly color: readonly [number, number, number];
  readonly accentColor: readonly [number, number, number];
  readonly roughness: number;
  readonly metallic: number;
  readonly emission: number;
  readonly scale: number;
  readonly speed: number;
  readonly extra: readonly [number, number, number, number];
}

export interface GlslStudyOptions {
  readonly scale?: number;
  readonly seed?: number;
  readonly color?: Wave2ColorInput;
  readonly accentColor?: Wave2ColorInput;
  readonly speed?: number;
  readonly roughness?: number;
  readonly metallic?: number;
}

export interface NormalizedGlslStudyOptions {
  readonly id: GlslStudyId;
  readonly family: GlslStudyFamily;
  readonly mode: number;
  readonly scale: number;
  readonly seed: number;
  readonly color: readonly [number, number, number];
  readonly accentColor: readonly [number, number, number];
  readonly speed: number;
  readonly roughness: number;
  readonly metallic: number;
  readonly emission: number;
  readonly extra: readonly [number, number, number, number];
}

export interface WaveletNoise3DOptions {
  /** Positive integer period (>= 2) over which noise repeats seamlessly (default 8). */
  readonly period?: number;
  /** Number of wavelet octave bands in [1, 6] (default 3). */
  readonly octaves?: number;
  /** Amplitude falloff per octave in (0, 1] (default 0.5). */
  readonly persistence?: number;
  /** Deterministic lattice seed (default 0). */
  readonly seed?: number;
}

export interface AnisotropicNoiseOptions {
  /** Preferred grain/fiber tangent direction (non-zero 3D vector, default `[1, 0, 0]`). */
  readonly direction?: readonly [number, number, number];
  /** Stretch ratio along `direction` (>= 1, default 6). */
  readonly anisotropy?: number;
  /** Spatial frequency multiplier (> 0, default 1). */
  readonly scale?: number;
  /** Optional integer tiling period (>= 2) for seamless repetition (default 8). */
  readonly period?: number;
  /** Deterministic lattice seed (default 0). */
  readonly seed?: number;
}

export const WEAR_LAYER_KINDS = Object.freeze([
  "scuff",
  "contact-wear",
  "pitting",
  "efflorescence",
  "rust",
  "soot",
  "charring",
  "lichen",
  "water-stain",
  "dust-tracks",
  "verdigris",
  "paint-peel",
  "moss",
  "edge-chip",
  "oil-grime"
] as const);

export type WearLayerKind = (typeof WEAR_LAYER_KINDS)[number];

export interface WearLayerProfile {
  readonly kind: WearLayerKind;
  readonly mode: number;
  readonly color: readonly [number, number, number];
  readonly roughness: number;
  readonly metallic: number;
  /** `[slopeBias, creviceBias, streakBias, frequency]` */
  readonly weights: readonly [number, number, number, number];
}

export interface WearLayerOptions {
  readonly kind: WearLayerKind;
  /** Coverage strength in [0, 1] (default 0.55). */
  readonly amount?: number;
  /** Deterministic pattern seed (default 0). */
  readonly seed?: number;
  /** Spatial frequency (> 0, default 2.5). */
  readonly scale?: number;
  /** Override wear layer tint color. */
  readonly color?: Wave2ColorInput;
  /** Underlying base surface linear tint or hex color (default `"#8b8f94"`). */
  readonly baseColor?: Wave2ColorInput;
  /** Underlying base surface roughness in [0.04, 1] (default 0.48). */
  readonly baseRoughness?: number;
  /** Underlying base surface metallic in [0, 1] (default 0.15). */
  readonly baseMetallic?: number;
  /** Optional underlying albedo texture bound to `u_baseMap`. */
  readonly baseTexture?: unknown;
}

export interface NormalizedWearLayerOptions {
  readonly kind: WearLayerKind;
  readonly mode: number;
  readonly amount: number;
  readonly seed: number;
  readonly scale: number;
  readonly wearColor: readonly [number, number, number];
  readonly wearRoughness: number;
  readonly wearMetallic: number;
  readonly weights: readonly [number, number, number, number];
  readonly baseColor: readonly [number, number, number];
  readonly baseRoughness: number;
  readonly baseMetallic: number;
  readonly hasBaseTexture: boolean;
}

export interface WearLayerEvalResult {
  readonly mask: number;
  readonly albedo: readonly [number, number, number];
  readonly roughness: number;
  readonly metallic: number;
}

/* -------------------------------------------------------------------------- */
/* Validation & Color Utilities                                               */
/* -------------------------------------------------------------------------- */

const GLSL_UNIFORM_TYPES: Readonly<Record<Wave2UniformType, string>> = Object.freeze({
  f32: "float",
  i32: "int",
  u32: "uint",
  bool: "bool",
  vec2: "vec2",
  vec3: "vec3",
  vec4: "vec4",
  texture2d: "sampler2D"
});

function assertFinite(owner: string, field: string, value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`${owner}: "${field}" must be a finite number (got ${String(value)}).`);
  }
  return value;
}

function assertPositive(owner: string, field: string, value: number): number {
  assertFinite(owner, field, value);
  if (value <= 0) {
    throw new RangeError(`${owner}: "${field}" must be > 0 (got ${value}).`);
  }
  return value;
}

function assertRange(owner: string, field: string, value: number, min: number, max: number): number {
  assertFinite(owner, field, value);
  if (value < min || value > max) {
    throw new RangeError(`${owner}: "${field}" must be in [${min}, ${max}] (got ${value}).`);
  }
  return value;
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function parseColor(
  owner: string,
  input: Wave2ColorInput | undefined,
  fallback: readonly [number, number, number]
): readonly [number, number, number] {
  if (input === undefined) return fallback;
  if (Array.isArray(input)) {
    if (input.length !== 3 || !input.every((v) => typeof v === "number" && Number.isFinite(v))) {
      throw new RangeError(`${owner}: color tuple must contain 3 finite numbers.`);
    }
    return [
      Math.min(4, Math.max(0, input[0]!)),
      Math.min(4, Math.max(0, input[1]!)),
      Math.min(4, Math.max(0, input[2]!))
    ];
  }
  if (typeof input === "string") {
    const trimmed = input.trim();
    const short = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
    if (short) {
      const h = short[1]!;
      return [
        srgbToLinear(parseInt(h[0]! + h[0]!, 16) / 255),
        srgbToLinear(parseInt(h[1]! + h[1]!, 16) / 255),
        srgbToLinear(parseInt(h[2]! + h[2]!, 16) / 255)
      ];
    }
    const full = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
    if (full) {
      const h = full[1]!;
      return [
        srgbToLinear(parseInt(h.slice(0, 2), 16) / 255),
        srgbToLinear(parseInt(h.slice(2, 4), 16) / 255),
        srgbToLinear(parseInt(h.slice(4, 6), 16) / 255)
      ];
    }
    throw new RangeError(`${owner}: invalid hex color "${input}". Expected #rgb or #rrggbb.`);
  }
  throw new TypeError(`${owner}: color must be a hex string or [r, g, b] tuple.`);
}

function buildStandaloneGlsl(
  glsl: { readonly vertex: string; readonly fragment: string },
  uniforms: Readonly<Record<string, Wave2UniformSpec>>
): { readonly vertex: string; readonly fragment: string } {
  const decls = Object.entries(uniforms)
    .map(([name, spec]) => `uniform ${GLSL_UNIFORM_TYPES[spec.type]} ${name};`)
    .join("\n");
  const common = `#version 300 es
precision highp float;
precision highp int;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${decls}
`;
  const vertIn = `in vec3 position;\nin vec3 normal;\nin vec2 uv;\n`;
  return Object.freeze({
    vertex: `${common}${vertIn}${glsl.vertex}`,
    fragment: `${common}${glsl.fragment}`
  });
}

/* -------------------------------------------------------------------------- */
/* Tileable 3D Wavelet Noise & Anisotropic Noise (CPU + GLSL + WGSL Chunks)   */
/* -------------------------------------------------------------------------- */

function wrapInt(i: number, period: number): number {
  const r = i % period;
  return r < 0 ? r + period : r;
}

function hashPeriodic3(ix: number, iy: number, iz: number, period: number, seed: number): number {
  const wx = wrapInt(ix, period);
  const wy = wrapInt(iy, period);
  const wz = wrapInt(iz, period);
  let h = (wx * 374761393 + wy * 668265263 + wz * 2147483647 + ((seed * 1597334677) | 0)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

function smoothstep01(t: number): number {
  return t * t * (3 - 2 * t);
}

function periodicValue3(x: number, y: number, z: number, period: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = smoothstep01(x - ix);
  const fy = smoothstep01(y - iy);
  const fz = smoothstep01(z - iz);

  const c000 = hashPeriodic3(ix, iy, iz, period, seed);
  const c100 = hashPeriodic3(ix + 1, iy, iz, period, seed);
  const c010 = hashPeriodic3(ix, iy + 1, iz, period, seed);
  const c110 = hashPeriodic3(ix + 1, iy + 1, iz, period, seed);
  const c001 = hashPeriodic3(ix, iy, iz + 1, period, seed);
  const c101 = hashPeriodic3(ix + 1, iy, iz + 1, period, seed);
  const c011 = hashPeriodic3(ix, iy + 1, iz + 1, period, seed);
  const c111 = hashPeriodic3(ix + 1, iy + 1, iz + 1, period, seed);

  const x00 = c000 + (c100 - c000) * fx;
  const x10 = c010 + (c110 - c010) * fx;
  const x01 = c001 + (c101 - c001) * fx;
  const x11 = c011 + (c111 - c011) * fx;
  const y0 = x00 + (x10 - x00) * fy;
  const y1 = x01 + (x11 - x01) * fy;
  return y0 + (y1 - y0) * fz;
}

/**
 * Tileable band-limited 3D wavelet noise (Cook-DeRose band-pass difference
 * `(fine - coarseLowpass)` accumulated over periodic octave bands).
 * Strictly repeats with period `options.period` along X, Y, and Z.
 */
export function waveletNoise3D(
  x: number,
  y: number,
  z: number,
  options: WaveletNoise3DOptions = {}
): number {
  assertFinite("waveletNoise3D", "x", x);
  assertFinite("waveletNoise3D", "y", y);
  assertFinite("waveletNoise3D", "z", z);
  const period = options.period ?? 8;
  assertFinite("waveletNoise3D", "period", period);
  if (!Number.isInteger(period) || period < 2 || period > 256) {
    throw new RangeError(`waveletNoise3D: "period" must be an integer in [2, 256] (got ${period}).`);
  }
  const octaves = options.octaves ?? 3;
  assertFinite("waveletNoise3D", "octaves", octaves);
  if (!Number.isInteger(octaves) || octaves < 1 || octaves > 6) {
    throw new RangeError(`waveletNoise3D: "octaves" must be an integer in [1, 6] (got ${octaves}).`);
  }
  const persistence = assertRange("waveletNoise3D", "persistence", options.persistence ?? 0.5, 0.01, 1.0);
  const seed = assertFinite("waveletNoise3D", "seed", options.seed ?? 0);

  let sum = 0;
  let norm = 0;
  let amp = 1.0;
  let freq = 1;
  for (let o = 0; o < octaves; o += 1) {
    const bandPeriod = period * freq;
    const coarsePeriod = Math.max(2, Math.floor(bandPeriod / 2));
    const px = x * freq;
    const py = y * freq;
    const pz = z * freq;
    const fine = periodicValue3(px, py, pz, bandPeriod, seed + o * 19);
    // Low-pass downsample + upsample band-limit subtraction
    const coarse = periodicValue3(px * 0.5, py * 0.5, pz * 0.5, coarsePeriod, seed + o * 19);
    const band = (fine - coarse * 0.55) * 0.85;
    sum += band * amp;
    norm += amp;
    amp *= persistence;
    freq *= 2;
  }
  return Math.max(-1, Math.min(1, sum / Math.max(norm, 1e-6)));
}

/**
 * Directional anisotropic 3D noise stretching spatial correlation along
 * `options.direction` by `options.anisotropy` while keeping perpendicular
 * variation crisp (brushed metals, wood fibers, silk, stone strata).
 */
export function anisotropicNoise(
  x: number,
  y: number,
  z: number,
  options: AnisotropicNoiseOptions = {}
): number {
  assertFinite("anisotropicNoise", "x", x);
  assertFinite("anisotropicNoise", "y", y);
  assertFinite("anisotropicNoise", "z", z);
  const dir = options.direction ?? [1, 0, 0];
  if (!Array.isArray(dir) || dir.length !== 3 || !dir.every((v) => typeof v === "number" && Number.isFinite(v))) {
    throw new RangeError('anisotropicNoise: "direction" must be a 3-element finite vector.');
  }
  const len = Math.hypot(dir[0]!, dir[1]!, dir[2]!);
  if (len <= 1e-9) {
    throw new RangeError('anisotropicNoise: "direction" must be a non-zero vector.');
  }
  const anisotropy = assertRange("anisotropicNoise", "anisotropy", options.anisotropy ?? 6.0, 1.0, 64.0);
  const scale = assertPositive("anisotropicNoise", "scale", options.scale ?? 1.0);
  const period = options.period ?? 8;
  assertFinite("anisotropicNoise", "period", period);
  if (!Number.isInteger(period) || period < 2 || period > 256) {
    throw new RangeError(`anisotropicNoise: "period" must be an integer in [2, 256] (got ${period}).`);
  }
  const seed = assertFinite("anisotropicNoise", "seed", options.seed ?? 0);

  const dx = dir[0]! / len;
  const dy = dir[1]! / len;
  const dz = dir[2]! / len;
  const proj = x * dx + y * dy + z * dz;
  // Compress coordinate along fiber direction so noise varies slowly along `dir`
  const invAniso = 1.0 / anisotropy;
  const sx = ((x - dx * proj) + dx * proj * invAniso) * scale;
  const sy = ((y - dy * proj) + dy * proj * invAniso) * scale;
  const sz = ((z - dz * proj) + dz * proj * invAniso) * scale;
  return waveletNoise3D(sx, sy, sz, { period, octaves: 3, persistence: 0.52, seed });
}

export const WAVELET_NOISE_3D_GLSL_CHUNK = /* glsl */ `
float w2Hash31P(vec3 p, float period, float seed) {
  vec3 w = mod(mod(p, period) + period, period);
  return fract(sin(dot(w + vec3(seed * 1.17), vec3(127.1, 311.7, 74.7))) * 43758.5453123) * 2.0 - 1.0;
}

float w2PeriodicValue3(vec3 p, float period, float seed) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float c000 = w2Hash31P(i + vec3(0.0, 0.0, 0.0), period, seed);
  float c100 = w2Hash31P(i + vec3(1.0, 0.0, 0.0), period, seed);
  float c010 = w2Hash31P(i + vec3(0.0, 1.0, 0.0), period, seed);
  float c110 = w2Hash31P(i + vec3(1.0, 1.0, 0.0), period, seed);
  float c001 = w2Hash31P(i + vec3(0.0, 0.0, 1.0), period, seed);
  float c101 = w2Hash31P(i + vec3(1.0, 0.0, 1.0), period, seed);
  float c011 = w2Hash31P(i + vec3(0.0, 1.0, 1.0), period, seed);
  float c111 = w2Hash31P(i + vec3(1.0, 1.0, 1.0), period, seed);
  return mix(
    mix(mix(c000, c100, u.x), mix(c010, c110, u.x), u.y),
    mix(mix(c001, c101, u.x), mix(c011, c111, u.x), u.y),
    u.z
  );
}

float waveletNoise3D(vec3 p, float period, float seed) {
  float sum = 0.0;
  float amp = 0.57;
  float freq = 1.0;
  for (int o = 0; o < 3; o++) {
    float bp = max(2.0, period * freq);
    float cp = max(2.0, floor(bp * 0.5));
    float fine = w2PeriodicValue3(p * freq, bp, seed + float(o) * 19.0);
    float coarse = w2PeriodicValue3(p * freq * 0.5, cp, seed + float(o) * 19.0);
    sum += (fine - coarse * 0.55) * 0.85 * amp;
    amp *= 0.5;
    freq *= 2.0;
  }
  return clamp(sum, -1.0, 1.0);
}
`;

export const WAVELET_NOISE_3D_WGSL_CHUNK = /* wgsl */ `
fn w2Mod3(a: vec3<f32>, b: f32) -> vec3<f32> {
  return a - b * floor(a / b);
}

fn w2Hash31P(p: vec3<f32>, period: f32, seed: f32) -> f32 {
  let w = w2Mod3(w2Mod3(p, period) + vec3<f32>(period), period);
  return fract(sin(dot(w + vec3<f32>(seed * 1.17), vec3<f32>(127.1, 311.7, 74.7))) * 43758.5453123) * 2.0 - 1.0;
}

fn w2PeriodicValue3(p: vec3<f32>, period: f32, seed: f32) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec3<f32>(3.0) - 2.0 * f);
  let c000 = w2Hash31P(i + vec3<f32>(0.0, 0.0, 0.0), period, seed);
  let c100 = w2Hash31P(i + vec3<f32>(1.0, 0.0, 0.0), period, seed);
  let c010 = w2Hash31P(i + vec3<f32>(0.0, 1.0, 0.0), period, seed);
  let c110 = w2Hash31P(i + vec3<f32>(1.0, 1.0, 0.0), period, seed);
  let c001 = w2Hash31P(i + vec3<f32>(0.0, 0.0, 1.0), period, seed);
  let c101 = w2Hash31P(i + vec3<f32>(1.0, 0.0, 1.0), period, seed);
  let c011 = w2Hash31P(i + vec3<f32>(0.0, 1.0, 1.0), period, seed);
  let c111 = w2Hash31P(i + vec3<f32>(1.0, 1.0, 1.0), period, seed);
  return mix(
    mix(mix(c000, c100, u.x), mix(c010, c110, u.x), u.y),
    mix(mix(c001, c101, u.x), mix(c011, c111, u.x), u.y),
    u.z
  );
}

fn waveletNoise3D(p: vec3<f32>, period: f32, seed: f32) -> f32 {
  var sum = 0.0;
  var amp = 0.57;
  var freq = 1.0;
  for (var o = 0; o < 3; o = o + 1) {
    let bp = max(2.0, period * freq);
    let cp = max(2.0, floor(bp * 0.5));
    let fine = w2PeriodicValue3(p * freq, bp, seed + f32(o) * 19.0);
    let coarse = w2PeriodicValue3(p * freq * 0.5, cp, seed + f32(o) * 19.0);
    sum = sum + (fine - coarse * 0.55) * 0.85 * amp;
    amp = amp * 0.5;
    freq = freq * 2.0;
  }
  return clamp(sum, -1.0, 1.0);
}
`;

export const ANISOTROPIC_NOISE_GLSL_CHUNK = /* glsl */ `
float anisotropicNoise(vec3 p, vec3 direction, float anisotropy, float period, float seed) {
  vec3 d = normalize(direction);
  float proj = dot(p, d);
  vec3 stretched = (p - d * proj) + d * (proj / max(anisotropy, 1.0));
  return waveletNoise3D(stretched, period, seed);
}
`;

export const ANISOTROPIC_NOISE_WGSL_CHUNK = /* wgsl */ `
fn anisotropicNoise(p: vec3<f32>, direction: vec3<f32>, anisotropy: f32, period: f32, seed: f32) -> f32 {
  let d = normalize(direction);
  let proj = dot(p, d);
  let stretched = (p - d * proj) + d * (proj / max(anisotropy, 1.0));
  return waveletNoise3D(stretched, period, seed);
}
`;

/* -------------------------------------------------------------------------- */
/* Study Catalog (All 8 Families, 48 Distinct Curated Profiles)               */
/* -------------------------------------------------------------------------- */

function sp(
  id: GlslStudyId,
  family: GlslStudyFamily,
  mode: number,
  color: readonly [number, number, number],
  accentColor: readonly [number, number, number],
  roughness: number,
  metallic: number,
  emission = 0,
  scale = 4.0,
  speed = 0.6,
  extra: readonly [number, number, number, number] = [1, 0.5, 0.5, 0]
): readonly [GlslStudyId, GlslStudyProfile] {
  return [
    id,
    Object.freeze({ id, family, mode, color, accentColor, roughness, metallic, emission, scale, speed, extra })
  ];
}

export const GLSL_STUDY_CATALOG: Readonly<Record<GlslStudyId, GlslStudyProfile>> = Object.freeze(
  Object.fromEntries([
    // electronics (7)
    sp("pcb-traces", "electronics", 0, [0.02, 0.19, 0.09], [0.85, 0.64, 0.24], 0.36, 0.35, 0.05, 6.0, 0.4, [1.0, 0.14, 0.8, 0]),
    sp("oled-pentile", "electronics", 1, [0.02, 0.02, 0.03], [0.95, 0.95, 1.0], 0.12, 0.05, 1.15, 24.0, 1.0, [0.85, 0.4, 1.0, 0]),
    sp("crt-grille", "electronics", 2, [0.03, 0.03, 0.04], [0.85, 0.96, 1.0], 0.18, 0.08, 0.95, 28.0, 1.2, [0.9, 0.35, 0.6, 0]),
    sp("silicon-wafer", "electronics", 3, [0.22, 0.26, 0.32], [0.65, 0.82, 0.98], 0.08, 0.92, 0.05, 10.0, 0.3, [1.0, 0.85, 0.9, 0]),
    sp("nixie-tube", "electronics", 4, [0.07, 0.04, 0.03], [1.0, 0.32, 0.04], 0.16, 0.25, 1.65, 8.0, 1.4, [0.7, 0.5, 1.2, 0]),
    sp("solar-cell", "electronics", 5, [0.02, 0.07, 0.22], [0.82, 0.86, 0.9], 0.14, 0.55, 0.0, 8.0, 0.2, [0.9, 0.2, 0.6, 0]),
    sp("vfd", "electronics", 6, [0.02, 0.05, 0.06], [0.16, 0.95, 0.82], 0.15, 0.18, 1.45, 12.0, 1.1, [0.8, 0.45, 1.0, 0]),
    // thermal (4)
    sp("pahoehoe-lava", "thermal", 0, [0.06, 0.05, 0.06], [1.0, 0.28, 0.03], 0.72, 0.05, 1.4, 3.2, 0.45, [0.58, 0.8, 1.0, 0]),
    sp("ember-cracks", "thermal", 1, [0.05, 0.04, 0.04], [1.0, 0.36, 0.05], 0.84, 0.02, 1.55, 4.5, 0.75, [0.42, 0.9, 1.1, 0]),
    sp("heat-tempering", "thermal", 2, [0.58, 0.61, 0.66], [0.28, 0.42, 0.86], 0.22, 0.94, 0.0, 3.0, 0.2, [0.95, 0.65, 0.7, 0]),
    sp("schlieren-mirage", "thermal", 3, [0.58, 0.66, 0.74], [0.95, 0.88, 0.72], 0.18, 0.12, 0.25, 4.0, 1.4, [0.75, 0.55, 1.0, 0]),
    // ceramics (6)
    sp("celadon-crackle", "ceramics", 0, [0.52, 0.68, 0.59], [0.26, 0.32, 0.28], 0.16, 0.0, 0.0, 5.0, 0.0, [0.85, 0.18, 0.9, 0]),
    sp("kintsugi", "ceramics", 1, [0.14, 0.16, 0.19], [0.95, 0.74, 0.24], 0.22, 0.2, 0.0, 4.2, 0.0, [0.9, 0.22, 0.95, 1]),
    sp("bone-china", "ceramics", 2, [0.94, 0.92, 0.88], [0.84, 0.79, 0.72], 0.11, 0.0, 0.0, 3.5, 0.0, [0.7, 0.15, 0.6, 0]),
    sp("terracotta", "ceramics", 3, [0.64, 0.29, 0.17], [0.46, 0.20, 0.12], 0.82, 0.0, 0.0, 5.5, 0.0, [0.45, 0.5, 0.4, 0]),
    sp("shattered-glass", "ceramics", 4, [0.78, 0.88, 0.94], [0.96, 0.99, 1.0], 0.07, 0.05, 0.0, 6.0, 0.0, [0.95, 0.3, 1.0, 0]),
    sp("dichroic-glass", "ceramics", 5, [0.16, 0.42, 0.78], [0.94, 0.48, 0.18], 0.06, 0.15, 0.12, 3.2, 0.3, [1.0, 0.8, 0.95, 0]),
    // minerals (7)
    sp("labradorite", "minerals", 0, [0.10, 0.12, 0.15], [0.14, 0.68, 0.95], 0.18, 0.18, 0.05, 3.8, 0.2, [0.95, 0.75, 0.85, 0]),
    sp("bismuth", "minerals", 1, [0.36, 0.38, 0.44], [0.82, 0.34, 0.92], 0.15, 0.92, 0.05, 5.0, 0.2, [1.0, 0.8, 0.9, 0]),
    sp("travertine", "minerals", 2, [0.78, 0.70, 0.56], [0.54, 0.46, 0.35], 0.68, 0.0, 0.0, 4.0, 0.0, [0.55, 0.42, 0.65, 0]),
    sp("granite", "minerals", 3, [0.46, 0.44, 0.43], [0.16, 0.15, 0.16], 0.56, 0.08, 0.0, 9.0, 0.0, [0.6, 0.5, 0.7, 0]),
    sp("meteorite", "minerals", 4, [0.38, 0.40, 0.44], [0.72, 0.74, 0.78], 0.34, 0.92, 0.0, 6.5, 0.0, [0.85, 0.6, 0.8, 0]),
    sp("agate", "minerals", 5, [0.20, 0.42, 0.58], [0.88, 0.78, 0.62], 0.15, 0.02, 0.0, 3.6, 0.0, [0.9, 0.7, 0.85, 0]),
    sp("malachite", "minerals", 6, [0.05, 0.38, 0.20], [0.22, 0.72, 0.42], 0.24, 0.04, 0.0, 4.0, 0.0, [0.92, 0.65, 0.8, 0]),
    // ice (4)
    sp("icicle", "ice", 0, [0.68, 0.86, 0.96], [0.94, 0.98, 1.0], 0.08, 0.0, 0.04, 4.0, 0.2, [0.9, 0.5, 0.85, 0]),
    sp("frost-flowers", "ice", 1, [0.72, 0.88, 0.98], [0.96, 0.99, 1.0], 0.26, 0.0, 0.05, 5.5, 0.1, [0.85, 0.65, 0.9, 0]),
    sp("methane-bubbles", "ice", 2, [0.18, 0.48, 0.68], [0.88, 0.95, 0.99], 0.12, 0.0, 0.03, 4.5, 0.15, [0.8, 0.6, 0.75, 0]),
    sp("rime", "ice", 3, [0.82, 0.89, 0.96], [0.96, 0.98, 1.0], 0.66, 0.0, 0.02, 8.0, 0.0, [0.7, 0.4, 0.5, 0]),
    // textiles (8)
    sp("stockinette-knit", "textiles", 0, [0.58, 0.24, 0.22], [0.42, 0.16, 0.15], 0.86, 0.0, 0.0, 14.0, 0.0, [0.75, 0.5, 0.6, 0]),
    sp("cable-knit", "textiles", 1, [0.84, 0.80, 0.72], [0.66, 0.61, 0.53], 0.88, 0.0, 0.0, 9.0, 0.0, [0.8, 0.6, 0.7, 0]),
    sp("corduroy", "textiles", 2, [0.34, 0.22, 0.14], [0.22, 0.14, 0.08], 0.84, 0.0, 0.0, 16.0, 0.0, [0.85, 0.45, 0.6, 0]),
    sp("chainmail", "textiles", 3, [0.48, 0.51, 0.56], [0.76, 0.80, 0.85], 0.28, 0.96, 0.0, 14.0, 0.0, [0.9, 0.7, 0.8, 0]),
    sp("sequins", "textiles", 4, [0.78, 0.18, 0.44], [0.98, 0.84, 0.42], 0.16, 0.88, 0.08, 16.0, 0.5, [0.95, 0.75, 0.9, 0]),
    sp("denim-twill", "textiles", 5, [0.14, 0.24, 0.42], [0.62, 0.66, 0.72], 0.82, 0.0, 0.0, 18.0, 0.0, [0.7, 0.4, 0.5, 0]),
    sp("silk-aniso", "textiles", 6, [0.64, 0.14, 0.24], [0.94, 0.58, 0.66], 0.34, 0.12, 0.0, 12.0, 0.0, [0.92, 0.8, 0.9, 0]),
    sp("brocade", "textiles", 7, [0.36, 0.08, 0.14], [0.88, 0.72, 0.30], 0.42, 0.55, 0.0, 7.0, 0.0, [0.88, 0.65, 0.85, 0]),
    // urban (6)
    sp("oil-slick-asphalt", "urban", 0, [0.09, 0.09, 0.10], [0.22, 0.78, 0.66], 0.62, 0.08, 0.0, 6.0, 0.3, [0.85, 0.55, 0.9, 0]),
    sp("retroreflective-paint", "urban", 1, [0.88, 0.72, 0.08], [1.0, 0.96, 0.78], 0.38, 0.15, 0.35, 16.0, 0.0, [0.95, 0.8, 1.0, 0]),
    sp("board-concrete", "urban", 2, [0.54, 0.53, 0.50], [0.40, 0.39, 0.37], 0.84, 0.0, 0.0, 4.0, 0.0, [0.6, 0.45, 0.5, 0]),
    sp("cobblestone", "urban", 3, [0.38, 0.36, 0.34], [0.18, 0.17, 0.16], 0.74, 0.0, 0.0, 6.0, 0.0, [0.7, 0.5, 0.6, 0]),
    sp("standing-seam", "urban", 4, [0.24, 0.27, 0.31], [0.42, 0.46, 0.52], 0.32, 0.88, 0.0, 6.0, 0.0, [0.85, 0.35, 0.7, 0]),
    sp("slate-shingles", "urban", 5, [0.18, 0.21, 0.25], [0.30, 0.34, 0.39], 0.64, 0.04, 0.0, 6.0, 0.0, [0.75, 0.5, 0.6, 0]),
    // solid3D (6) — UV-free volumetric 3D local-space materials
    sp("calacatta-marble", "solid3D", 0, [0.93, 0.91, 0.88], [0.46, 0.43, 0.38], 0.14, 0.0, 0.0, 2.4, 0.0, [0.85, 0.5, 0.9, 0]),
    sp("karst-rock", "solid3D", 1, [0.56, 0.53, 0.48], [0.32, 0.30, 0.27], 0.86, 0.0, 0.0, 3.2, 0.0, [0.7, 0.6, 0.75, 0]),
    sp("roman-paving", "solid3D", 2, [0.52, 0.48, 0.42], [0.26, 0.24, 0.21], 0.76, 0.0, 0.0, 4.0, 0.0, [0.75, 0.55, 0.65, 0]),
    sp("cork", "solid3D", 3, [0.64, 0.46, 0.28], [0.38, 0.24, 0.14], 0.88, 0.0, 0.0, 7.5, 0.0, [0.6, 0.5, 0.55, 0]),
    sp("fordite", "solid3D", 4, [0.82, 0.18, 0.24], [0.16, 0.62, 0.88], 0.12, 0.08, 0.0, 3.2, 0.0, [0.95, 0.8, 0.9, 0]),
    sp("satin", "solid3D", 5, [0.74, 0.18, 0.28], [0.96, 0.64, 0.72], 0.28, 0.16, 0.0, 5.0, 0.0, [0.9, 0.75, 0.85, 0])
  ]) as Record<GlslStudyId, GlslStudyProfile>
);

/* -------------------------------------------------------------------------- */
/* Shared Vertex & Procedural Building-Block Shader Chunks (GLSL + WGSL)      */
/* -------------------------------------------------------------------------- */

const WAVE2_VERTEX_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vLocalPos;
out vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);
  vLocalPos = position;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const WAVE2_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct Wave2VertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> Wave2VertOut {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: Wave2VertOut;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vLocalPos = a_position;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

const WAVE2_COMMON_GLSL = /* glsl */ `
${WAVELET_NOISE_3D_GLSL_CHUNK}
${ANISOTROPIC_NOISE_GLSL_CHUNK}

float w2Hash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
vec2 w2Hash22(vec2 p) {
  return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453123);
}
float w2Noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(w2Hash21(i), w2Hash21(i + vec2(1.0, 0.0)), u.x),
    mix(w2Hash21(i + vec2(0.0, 1.0)), w2Hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float w2Fbm2(vec2 p) {
  float s = 0.0; float a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * w2Noise2(p); p = p * 2.03 + vec2(13.1, 7.7); a *= 0.5; }
  return s;
}
vec3 w2Voronoi2(vec2 p) {
  vec2 n = floor(p); vec2 f = fract(p);
  float d1 = 8.0; float d2 = 8.0; float cid = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = w2Hash22(n + g);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; cid = o.x; }
      else if (d < d2) { d2 = d; }
    }
  }
  return vec3(sqrt(d1), sqrt(d2) - sqrt(d1), cid);
}
vec3 w2Iridescence(float phase) {
  return 0.5 + 0.5 * cos(6.2831853 * (vec3(phase) + vec3(0.0, 0.33, 0.67)));
}
vec3 w2ShadePbr(vec3 albedo, float rough, float metal, vec3 emis, vec3 N, vec3 V, float anisoBoost) {
  vec3 L = normalize(vec3(0.52, 0.78, 0.36));
  vec3 H = normalize(L + V);
  float ndl = max(dot(N, L), 0.0);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float ndh = max(dot(N, H), 0.0);
  float r = clamp(rough, 0.04, 1.0);
  float specPow = mix(220.0, 6.0, r * r);
  vec3 f0 = mix(vec3(0.04), albedo, metal);
  vec3 F = f0 + (vec3(1.0) - f0) * pow(max(1.0 - ndv, 1e-5), 5.0);
  float spec = pow(ndh, specPow) * (0.25 + (1.0 - r) * 1.15) * (1.0 + anisoBoost * 0.45);
  vec3 hemi = mix(vec3(0.09, 0.10, 0.12), vec3(0.42, 0.48, 0.56), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 diff = albedo * (1.0 - metal) * (hemi + vec3(1.0, 0.96, 0.90) * ndl * 0.95);
  return max(diff + F * spec + F * hemi * (1.0 - r) * 0.65 + emis, vec3(0.0));
}
`;

const WAVE2_COMMON_WGSL = /* wgsl */ `
struct Wave2VertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};
${WAVELET_NOISE_3D_WGSL_CHUNK}
${ANISOTROPIC_NOISE_WGSL_CHUNK}

fn w2Hash21(p: vec2<f32>) -> f32 {
  return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453123);
}
fn w2Hash22(p: vec2<f32>) -> vec2<f32> {
  return fract(sin(vec2<f32>(dot(p, vec2<f32>(127.1, 311.7)), dot(p, vec2<f32>(269.5, 183.3)))) * 43758.5453123);
}
fn w2Noise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(w2Hash21(i), w2Hash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(w2Hash21(i + vec2<f32>(0.0, 1.0)), w2Hash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}
fn w2Fbm2(pIn: vec2<f32>) -> f32 {
  var p = pIn; var s = 0.0; var a = 0.5;
  for (var i = 0; i < 4; i = i + 1) { s = s + a * w2Noise2(p); p = p * 2.03 + vec2<f32>(13.1, 7.7); a = a * 0.5; }
  return s;
}
fn w2Voronoi2(p: vec2<f32>) -> vec3<f32> {
  let n = floor(p); let f = fract(p);
  var d1 = 8.0; var d2 = 8.0; var cid = 0.0;
  for (var j = -1; j <= 1; j = j + 1) {
    for (var i = -1; i <= 1; i = i + 1) {
      let g = vec2<f32>(f32(i), f32(j));
      let o = w2Hash22(n + g);
      let r = g + o - f;
      let d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; cid = o.x; }
      else if (d < d2) { d2 = d; }
    }
  }
  return vec3<f32>(sqrt(d1), sqrt(d2) - sqrt(d1), cid);
}
fn w2Iridescence(phase: f32) -> vec3<f32> {
  return vec3<f32>(0.5) + vec3<f32>(0.5) * cos(6.2831853 * (vec3<f32>(phase) + vec3<f32>(0.0, 0.33, 0.67)));
}
fn w2ShadePbr(albedo: vec3<f32>, rough: f32, metal: f32, emis: vec3<f32>, N: vec3<f32>, V: vec3<f32>, anisoBoost: f32) -> vec3<f32> {
  let L = normalize(vec3<f32>(0.52, 0.78, 0.36));
  let H = normalize(L + V);
  let ndl = max(dot(N, L), 0.0);
  let ndv = clamp(dot(N, V), 0.0, 1.0);
  let ndh = max(dot(N, H), 0.0);
  let r = clamp(rough, 0.04, 1.0);
  let specPow = mix(220.0, 6.0, r * r);
  let f0 = mix(vec3<f32>(0.04), albedo, metal);
  let F = f0 + (vec3<f32>(1.0) - f0) * pow(max(1.0 - ndv, 1e-5), 5.0);
  let spec = pow(ndh, specPow) * (0.25 + (1.0 - r) * 1.15) * (1.0 + anisoBoost * 0.45);
  let hemi = mix(vec3<f32>(0.09, 0.10, 0.12), vec3<f32>(0.42, 0.48, 0.56), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  let diff = albedo * (1.0 - metal) * (hemi + vec3<f32>(1.0, 0.96, 0.90) * ndl * 0.95);
  return max(diff + F * spec + F * hemi * (1.0 - r) * 0.65 + emis, vec3<f32>(0.0));
}
`;

/* -------------------------------------------------------------------------- */
/* Family Fragment Evaluators (Compact Dual GLSL ES 3.00 + WGSL per Family)   */
/* -------------------------------------------------------------------------- */

const FAMILY_GLSL_BODIES: Readonly<Record<GlslStudyFamily, string>> = Object.freeze({
  electronics: /* glsl */ `
  vec2 g = uvP; vec2 cid = floor(g); vec2 f = fract(g) - 0.5;
  float h = w2Hash21(cid + vec2(seed));
  if (mode == 0) { // pcb-traces
    float trace = smoothstep(0.11, 0.07, abs(f.x)) + smoothstep(0.11, 0.07, abs(f.y)) * step(0.45, h);
    float via = smoothstep(0.16, 0.12, length(f)) * (1.0 - smoothstep(0.08, 0.06, length(f))) * step(0.55, h);
    float copper = clamp(trace * 0.55 + via, 0.0, 1.0);
    col = mix(baseCol, accCol, copper); metal = mix(0.12, 0.92, copper); rough = mix(0.38, 0.18, copper);
  } else if (mode == 1) { // oled-pentile
    vec2 sub = fract(g * 2.0) - 0.5;
    float dR = smoothstep(0.30, 0.18, length(sub - vec2(-0.22, 0.0)));
    float dG = smoothstep(0.24, 0.14, length(sub - vec2(0.0, 0.22)));
    float dB = smoothstep(0.30, 0.18, length(sub - vec2(0.22, -0.15)));
    float pulse = 0.65 + 0.35 * sin(t * 2.5 + h * 6.2831);
    emis = vec3(dR, dG, dB) * accCol * pulse * emisGain;
    col = baseCol;
  } else if (mode == 2) { // crt-grille
    float triad = fract(g.x);
    vec3 phosphor = vec3(smoothstep(0.36, 0.15, abs(triad - 0.17)), smoothstep(0.36, 0.15, abs(triad - 0.50)), smoothstep(0.36, 0.15, abs(triad - 0.83)));
    float scan = 0.55 + 0.45 * sin(g.y * 6.2831853 + t * 4.0);
    emis = phosphor * accCol * scan * emisGain; col = baseCol;
  } else if (mode == 3) { // silicon-wafer
    float dieEdge = max(smoothstep(0.45, 0.49, abs(f.x)), smoothstep(0.45, 0.49, abs(f.y)));
    vec3 diffSpec = w2Iridescence(ndv * 2.2 + dot(cid, vec2(0.17, 0.23)) + f.x * 0.4);
    col = mix(mix(baseCol, diffSpec * accCol, 0.68), vec3(0.85), dieEdge);
    metal = 0.92; rough = mix(0.07, 0.22, dieEdge);
  } else if (mode == 4) { // nixie-tube
    float mesh = max(smoothstep(0.42, 0.47, abs(fract(g.x * 3.0) - 0.5)), smoothstep(0.42, 0.47, abs(fract(g.y * 3.0) - 0.5)));
    float glow = exp(-length(f) * 3.2) * (0.85 + 0.15 * sin(t * 18.0 + h * 6.28));
    col = mix(baseCol, vec3(0.28, 0.24, 0.22), mesh * 0.6);
    emis = accCol * glow * (1.0 - mesh * 0.45) * emisGain;
  } else if (mode == 5) { // solar-cell
    float bus = smoothstep(0.46, 0.49, abs(f.x)) + smoothstep(0.48, 0.495, abs(fract(g.y * 4.0) - 0.5)) * 0.6;
    float chamfer = smoothstep(0.76, 0.84, abs(f.x) + abs(f.y));
    col = mix(baseCol * (0.85 + 0.25 * h), accCol, clamp(bus + chamfer, 0.0, 1.0));
    metal = mix(0.35, 0.92, clamp(bus + chamfer, 0.0, 1.0));
  } else { // vfd
    float seg = smoothstep(0.34, 0.28, max(abs(f.x), abs(f.y) * 1.8));
    float grid = smoothstep(0.44, 0.48, abs(fract(g.x * 4.0 + g.y * 4.0) - 0.5));
    col = baseCol;
    emis = accCol * seg * (0.8 + 0.2 * sin(t * 3.0 + h * 6.28)) * (1.0 - grid * 0.35) * emisGain;
  }`,

  thermal: /* glsl */ `
  vec2 flow = uvP + vec2(t * 0.18, -t * 0.12);
  float n1 = w2Fbm2(flow * 1.4 + vec2(seed));
  vec3 vor = w2Voronoi2(flow * 1.8 + vec2(n1 * 1.3));
  if (mode == 0) { // pahoehoe-lava
    float rope = sin(flow.y * 9.0 + n1 * 7.5) * 0.5 + 0.5;
    float crack = smoothstep(0.18, 0.02, vor.y);
    col = mix(baseCol * (0.7 + 0.5 * rope), accCol, crack * 0.5);
    emis = accCol * crack * (0.85 + 0.25 * sin(t * 2.2 + vor.z * 6.28)) * emisGain;
    rough = mix(0.72, 0.25, crack);
  } else if (mode == 1) { // ember-cracks
    float fissure = smoothstep(0.14, 0.01, vor.y);
    float heat = fissure * (0.7 + 0.3 * sin(t * 3.4 + n1 * 8.0));
    col = baseCol * (0.65 + 0.45 * n1);
    emis = mix(accCol, vec3(1.0, 0.92, 0.55), heat) * heat * emisGain;
  } else if (mode == 2) { // heat-tempering
    float tempBand = clamp(vUv.x * 0.7 + n1 * 0.35, 0.0, 1.0);
    vec3 temper = w2Iridescence(tempBand * 1.15 + 0.18) * mix(baseCol, accCol, tempBand);
    col = mix(baseCol, temper, 0.72); metal = 0.94; rough = 0.20 + 0.12 * n1;
  } else { // schlieren-mirage
    float grad = w2Fbm2(uvP * 2.4 + vec2(0.0, -t * 1.6)) - w2Fbm2(uvP * 2.4 + vec2(0.05, -t * 1.6));
    float shimmer = clamp(abs(grad) * 14.0, 0.0, 1.0);
    col = mix(baseCol, accCol, shimmer);
    emis = accCol * shimmer * emisGain;
  }`,

  ceramics: /* glsl */ `
  vec3 vor = w2Voronoi2(uvP + vec2(seed * 0.7));
  float n = w2Fbm2(uvP * 2.2 + vec2(seed));
  if (mode == 0) { // celadon-crackle
    float craze = smoothstep(0.06, 0.01, vor.y);
    col = mix(baseCol * (0.94 + 0.08 * n), accCol, craze * 0.78);
    rough = mix(0.14, 0.48, craze);
  } else if (mode == 1) { // kintsugi
    float seam = smoothstep(0.08, 0.015, vor.y);
    col = mix(baseCol * (0.9 + 0.15 * vor.z), accCol, seam);
    metal = mix(0.02, 0.96, seam); rough = mix(0.20, 0.12, seam);
  } else if (mode == 2) { // bone-china
    float sss = pow(max(1.0 - ndv, 0.0), 2.4) * 0.22;
    col = mix(baseCol, accCol, n * 0.15) + vec3(0.95, 0.88, 0.78) * sss;
    rough = 0.10 + 0.04 * n;
  } else if (mode == 3) { // terracotta
    float pore = smoothstep(0.62, 0.85, w2Noise2(uvP * 6.0));
    col = mix(baseCol, accCol, n * 0.55 + pore * 0.35);
    rough = 0.78 + 0.16 * pore;
  } else if (mode == 4) { // shattered-glass
    float crack = smoothstep(0.06, 0.008, vor.y);
    float facet = 0.55 + 0.45 * sin(vor.z * 25.0 + ndv * 5.0);
    col = mix(baseCol * facet, accCol, crack);
    rough = mix(0.05, 0.38, crack);
  } else { // dichroic-glass
    vec3 shift = mix(baseCol, accCol, pow(1.0 - ndv, 1.5)) + w2Iridescence(ndv * 1.6 + n * 0.4) * 0.35;
    col = clamp(shift, 0.0, 1.0); rough = 0.06; emis = shift * emisGain;
  }`,

  minerals: /* glsl */ `
  float n = w2Fbm2(uvP * 1.5 + vec2(seed));
  vec3 vor = w2Voronoi2(uvP * 2.0 + vec2(seed));
  if (mode == 0) { // labradorite
    float flash = smoothstep(0.32, 0.78, sin(vor.z * 14.0 + ndv * 6.0) * 0.5 + 0.5) * (0.4 + 0.6 * (1.0 - ndv));
    col = mix(baseCol, accCol * w2Iridescence(ndv * 1.4 + vor.z * 0.5), flash);
    rough = mix(0.24, 0.09, flash);
  } else if (mode == 1) { // bismuth
    vec2 box = abs(fract(uvP) - 0.5);
    float steps = fract(max(box.x, box.y) * 8.0);
    vec3 oxide = w2Iridescence(steps * 0.8 + ndv * 1.2 + n * 0.3);
    col = mix(baseCol, oxide * accCol + oxide * 0.45, 0.78); metal = 0.92; rough = 0.14;
  } else if (mode == 2) { // travertine
    float strata = sin(uvP.y * 5.0 + n * 4.0) * 0.5 + 0.5;
    float pit = smoothstep(0.70, 0.86, w2Noise2(vec2(uvP.x * 3.0, uvP.y * 12.0)));
    col = mix(baseCol, accCol, strata * 0.55 + pit * 0.4); rough = mix(0.55, 0.90, pit);
  } else if (mode == 3) { // granite
    float speck = smoothstep(0.45, 0.75, vor.z);
    float quartz = smoothstep(0.78, 0.95, w2Noise2(uvP * 5.0));
    col = mix(baseCol, accCol, speck) + vec3(0.24) * quartz; rough = mix(0.62, 0.25, quartz);
  } else if (mode == 4) { // meteorite (Widmanstatten bands)
    float b1 = abs(fract((uvP.x * 0.866 + uvP.y * 0.5) * 3.0 + n * 0.4) - 0.5);
    float b2 = abs(fract((-uvP.x * 0.866 + uvP.y * 0.5) * 3.0 - n * 0.4) - 0.5);
    float band = smoothstep(0.18, 0.34, min(b1, b2));
    col = mix(baseCol, accCol, band); metal = 0.93; rough = mix(0.24, 0.44, band);
  } else if (mode == 5) { // agate
    float ring = sin(length(uvP - vec2(1.8)) * 7.5 + n * 6.0) * 0.5 + 0.5;
    col = mix(baseCol, accCol, smoothstep(0.2, 0.8, ring)); rough = 0.14;
  } else { // malachite
    float swirl = sin(vor.x * 16.0 + n * 8.0) * 0.5 + 0.5;
    col = mix(baseCol, accCol, swirl); rough = 0.22;
  }`,

  ice: /* glsl */ `
  float n = w2Fbm2(uvP * 2.0 + vec2(seed));
  vec3 vor = w2Voronoi2(uvP * 2.4 + vec2(seed));
  if (mode == 0) { // icicle
    float flute = sin(uvP.x * 10.0 + n * 2.2) * 0.5 + 0.5;
    col = mix(baseCol, accCol, flute * 0.45 + pow(1.0 - ndv, 2.0) * 0.45);
    rough = 0.07 + 0.08 * n;
  } else if (mode == 1) { // frost-flowers
    float crystal = smoothstep(0.18, 0.02, vor.y) + smoothstep(0.55, 0.85, n) * 0.4;
    col = mix(baseCol, accCol, clamp(crystal, 0.0, 1.0));
    rough = mix(0.14, 0.55, clamp(crystal, 0.0, 1.0));
  } else if (mode == 2) { // methane-bubbles
    float disc = smoothstep(0.32, 0.12, vor.x) * step(0.45, vor.z);
    col = mix(baseCol * (0.75 + 0.25 * n), accCol, disc * 0.88);
    rough = mix(0.10, 0.28, disc);
  } else { // rime
    float needle = anisotropicNoise(p3 * 3.0, vec3(0.3, 1.0, 0.2), 5.0, 8.0, seed) * 0.5 + 0.5;
    col = mix(baseCol, accCol, needle * 0.7); rough = 0.58 + 0.24 * needle;
  }`,

  textiles: /* glsl */ `
  vec2 g = uvP; vec2 f = fract(g) - 0.5;
  if (mode == 0) { // stockinette-knit
    float vLoop = abs(abs(f.x) * 1.4 - (f.y + 0.35));
    float yarn = smoothstep(0.28, 0.08, vLoop);
    col = mix(accCol, baseCol, yarn); rough = 0.86;
  } else if (mode == 1) { // cable-knit
    float braid = sin((g.x + sin(g.y * 3.14159) * 0.35) * 6.28318) * 0.5 + 0.5;
    col = mix(accCol, baseCol, braid); rough = 0.88;
  } else if (mode == 2) { // corduroy
    float wale = sin(g.x * 6.2831853) * 0.5 + 0.5;
    float tuft = 0.85 + 0.15 * sin(g.y * 37.0);
    col = mix(accCol, baseCol, wale * tuft); rough = 0.84;
  } else if (mode == 3) { // chainmail
    float r1 = abs(length(f) - 0.34);
    float r2 = abs(length(fract(g + 0.5) - 0.5) - 0.34);
    float ring = smoothstep(0.11, 0.04, min(r1, r2));
    col = mix(baseCol * 0.35, accCol, ring); metal = mix(0.2, 0.96, ring); rough = mix(0.6, 0.22, ring);
  } else if (mode == 4) { // sequins
    vec2 cell = floor(g); float ch = w2Hash21(cell + vec2(seed));
    float disc = smoothstep(0.46, 0.38, length(f));
    float glint = pow(max(0.0, sin(ch * 18.0 + ndv * 8.0 + t * 1.8)), 4.0);
    col = mix(baseCol * 0.4, mix(baseCol, accCol, glint), disc);
    metal = mix(0.1, 0.92, disc); rough = mix(0.7, 0.14, disc);
  } else if (mode == 5) { // denim-twill
    float twill = step(0.5, fract((g.x + g.y) * 1.5));
    float slub = w2Noise2(vec2(g.x * 0.5, g.y * 4.0));
    col = mix(baseCol, accCol, twill * 0.38 + slub * 0.12); rough = 0.82;
  } else if (mode == 6) { // silk-aniso
    float sheen = anisotropicNoise(p3 * 4.0, vec3(1.0, 0.15, 0.0), 10.0, 8.0, seed) * 0.5 + 0.5;
    anisoBoost = 0.85;
    col = mix(baseCol, accCol, pow(1.0 - ndv, 1.8) * 0.65 + sheen * 0.25); rough = 0.30;
  } else { // brocade
    float damask = smoothstep(0.35, 0.65, sin(g.x * 3.14159) * cos(g.y * 3.14159) * 0.5 + 0.5);
    col = mix(baseCol, accCol, damask); metal = mix(0.06, 0.72, damask); rough = mix(0.55, 0.28, damask);
  }`,

  urban: /* glsl */ `
  float n = w2Fbm2(uvP * 2.4 + vec2(seed));
  vec3 vor = w2Voronoi2(uvP * 2.0 + vec2(seed));
  if (mode == 0) { // oil-slick-asphalt
    float puddle = smoothstep(0.42, 0.64, n);
    vec3 slick = w2Iridescence(n * 3.5 + ndv * 1.8 + t * 0.15);
    float agg = w2Noise2(uvP * 14.0);
    col = mix(baseCol * (0.75 + 0.45 * agg), mix(baseCol, slick * accCol, 0.75), puddle);
    rough = mix(0.84, 0.09, puddle);
  } else if (mode == 1) { // retroreflective-paint
    float bead = smoothstep(0.38, 0.12, vor.x);
    float retro = pow(max(ndv, 0.0), 3.0) * (0.55 + 0.45 * bead);
    col = mix(baseCol, accCol, retro * 0.7);
    emis = accCol * retro * emisGain;
  } else if (mode == 2) { // board-concrete
    float seam = smoothstep(0.04, 0.0, abs(fract(uvP.y) - 0.5));
    float grain = anisotropicNoise(p3 * 3.0, vec3(1.0, 0.0, 0.0), 8.0, 8.0, seed) * 0.5 + 0.5;
    col = mix(baseCol, accCol, grain * 0.35 + seam * 0.5); rough = 0.84;
  } else if (mode == 3) { // cobblestone
    float mortar = smoothstep(0.11, 0.03, vor.y);
    col = mix(baseCol * (0.75 + 0.35 * vor.z), accCol, mortar); rough = mix(0.68, 0.92, mortar);
  } else if (mode == 4) { // standing-seam
    float rib = smoothstep(0.08, 0.02, abs(fract(uvP.x) - 0.5));
    col = mix(baseCol, accCol, rib * 0.75 + n * 0.12); metal = 0.88; rough = 0.30 + 0.08 * n;
  } else { // slate-shingles
    float row = floor(uvP.y);
    vec2 tile = fract(vec2(uvP.x + mod(row, 2.0) * 0.5, uvP.y));
    float gap = max(smoothstep(0.05, 0.01, tile.x), smoothstep(0.07, 0.01, tile.y));
    float shade = w2Hash21(vec2(floor(uvP.x + mod(row, 2.0) * 0.5), row));
    col = mix(mix(baseCol, accCol, shade * 0.65), baseCol * 0.35, gap); rough = 0.62;
  }`,

  solid3D: /* glsl */ `
  // True 3D volumetric UV-free local-space coordinates
  float w1 = waveletNoise3D(p3, 8.0, seed);
  float w2 = waveletNoise3D(p3 * 2.1 + vec3(w1 * 1.4), 8.0, seed + 7.0);
  if (mode == 0) { // calacatta-marble
    float vein = pow(1.0 - abs(sin((p3.x + p3.y * 0.7 + p3.z * 0.5) * 2.8 + w1 * 4.2 + w2 * 1.8)), 5.0);
    col = mix(baseCol, accCol, vein * 0.82); rough = mix(0.12, 0.28, vein);
  } else if (mode == 1) { // karst-rock
    float strata = sin(p3.y * 5.0 + w1 * 3.5) * 0.5 + 0.5;
    float pit = smoothstep(0.35, 0.78, abs(w2));
    col = mix(baseCol, accCol, strata * 0.5 + pit * 0.45); rough = 0.86;
  } else if (mode == 2) { // roman-paving
    vec3 pv = w2Voronoi2(p3.xz * 2.0 + vec2(w1 * 0.35));
    float grout = smoothstep(0.10, 0.02, pv.y);
    col = mix(baseCol * (0.8 + 0.3 * pv.z), accCol, grout); rough = mix(0.72, 0.94, grout);
  } else if (mode == 3) { // cork
    float cell = abs(w1 * 0.6 + w2 * 0.4);
    float pore = smoothstep(0.38, 0.68, cell);
    col = mix(baseCol, accCol, pore * 0.78); rough = 0.88;
  } else if (mode == 4) { // fordite
    float strata = fract((p3.x * 0.6 + p3.y * 0.8 + p3.z * 0.4) * 2.2 + w1 * 2.4 + w2 * 0.9);
    vec3 swirl = w2Iridescence(strata * 1.4 + 0.15);
    col = mix(mix(baseCol, accCol, strata), swirl, 0.62); rough = 0.12;
  } else { // satin
    float grain = anisotropicNoise(p3 * 3.5, vec3(0.0, 1.0, 0.2), 12.0, 8.0, seed) * 0.5 + 0.5;
    anisoBoost = 0.9;
    col = mix(baseCol, accCol, pow(1.0 - ndv, 1.6) * 0.55 + grain * 0.25); rough = 0.26;
  }`
});

const FAMILY_WGSL_BODIES: Readonly<Record<GlslStudyFamily, string>> = Object.freeze({
  electronics: /* wgsl */ `
  let g = uvP; let cid = floor(g); let f = fract(g) - vec2<f32>(0.5);
  let h = w2Hash21(cid + vec2<f32>(seed));
  if (mode == 0) {
    let trace = smoothstep(0.11, 0.07, abs(f.x)) + smoothstep(0.11, 0.07, abs(f.y)) * step(0.45, h);
    let via = smoothstep(0.16, 0.12, length(f)) * (1.0 - smoothstep(0.08, 0.06, length(f))) * step(0.55, h);
    let copper = clamp(trace * 0.55 + via, 0.0, 1.0);
    col = mix(baseCol, accCol, copper); metal = mix(0.12, 0.92, copper); rough = mix(0.38, 0.18, copper);
  } else if (mode == 1) {
    let sub = fract(g * 2.0) - vec2<f32>(0.5);
    let dR = smoothstep(0.30, 0.18, length(sub - vec2<f32>(-0.22, 0.0)));
    let dG = smoothstep(0.24, 0.14, length(sub - vec2<f32>(0.0, 0.22)));
    let dB = smoothstep(0.30, 0.18, length(sub - vec2<f32>(0.22, -0.15)));
    let pulse = 0.65 + 0.35 * sin(t * 2.5 + h * 6.2831);
    emis = vec3<f32>(dR, dG, dB) * accCol * pulse * emisGain;
    col = baseCol;
  } else if (mode == 2) {
    let triad = fract(g.x);
    let phosphor = vec3<f32>(smoothstep(0.36, 0.15, abs(triad - 0.17)), smoothstep(0.36, 0.15, abs(triad - 0.50)), smoothstep(0.36, 0.15, abs(triad - 0.83)));
    let scan = 0.55 + 0.45 * sin(g.y * 6.2831853 + t * 4.0);
    emis = phosphor * accCol * scan * emisGain; col = baseCol;
  } else if (mode == 3) {
    let dieEdge = max(smoothstep(0.45, 0.49, abs(f.x)), smoothstep(0.45, 0.49, abs(f.y)));
    let diffSpec = w2Iridescence(ndv * 2.2 + dot(cid, vec2<f32>(0.17, 0.23)) + f.x * 0.4);
    col = mix(mix(baseCol, diffSpec * accCol, 0.68), vec3<f32>(0.85), dieEdge);
    metal = 0.92; rough = mix(0.07, 0.22, dieEdge);
  } else if (mode == 4) {
    let mesh = max(smoothstep(0.42, 0.47, abs(fract(g.x * 3.0) - 0.5)), smoothstep(0.42, 0.47, abs(fract(g.y * 3.0) - 0.5)));
    let glow = exp(-length(f) * 3.2) * (0.85 + 0.15 * sin(t * 18.0 + h * 6.28));
    col = mix(baseCol, vec3<f32>(0.28, 0.24, 0.22), mesh * 0.6);
    emis = accCol * glow * (1.0 - mesh * 0.45) * emisGain;
  } else if (mode == 5) {
    let bus = smoothstep(0.46, 0.49, abs(f.x)) + smoothstep(0.48, 0.495, abs(fract(g.y * 4.0) - 0.5)) * 0.6;
    let chamfer = smoothstep(0.76, 0.84, abs(f.x) + abs(f.y));
    col = mix(baseCol * (0.85 + 0.25 * h), accCol, clamp(bus + chamfer, 0.0, 1.0));
    metal = mix(0.35, 0.92, clamp(bus + chamfer, 0.0, 1.0));
  } else {
    let seg = smoothstep(0.34, 0.28, max(abs(f.x), abs(f.y) * 1.8));
    let grid = smoothstep(0.44, 0.48, abs(fract(g.x * 4.0 + g.y * 4.0) - 0.5));
    col = baseCol;
    emis = accCol * seg * (0.8 + 0.2 * sin(t * 3.0 + h * 6.28)) * (1.0 - grid * 0.35) * emisGain;
  }`,

  thermal: /* wgsl */ `
  let flow = uvP + vec2<f32>(t * 0.18, -t * 0.12);
  let n1 = w2Fbm2(flow * 1.4 + vec2<f32>(seed));
  let vor = w2Voronoi2(flow * 1.8 + vec2<f32>(n1 * 1.3));
  if (mode == 0) {
    let rope = sin(flow.y * 9.0 + n1 * 7.5) * 0.5 + 0.5;
    let crack = smoothstep(0.18, 0.02, vor.y);
    col = mix(baseCol * (0.7 + 0.5 * rope), accCol, crack * 0.5);
    emis = accCol * crack * (0.85 + 0.25 * sin(t * 2.2 + vor.z * 6.28)) * emisGain;
    rough = mix(0.72, 0.25, crack);
  } else if (mode == 1) {
    let fissure = smoothstep(0.14, 0.01, vor.y);
    let heat = fissure * (0.7 + 0.3 * sin(t * 3.4 + n1 * 8.0));
    col = baseCol * (0.65 + 0.45 * n1);
    emis = mix(accCol, vec3<f32>(1.0, 0.92, 0.55), heat) * heat * emisGain;
  } else if (mode == 2) {
    let tempBand = clamp(input.vUv.x * 0.7 + n1 * 0.35, 0.0, 1.0);
    let temper = w2Iridescence(tempBand * 1.15 + 0.18) * mix(baseCol, accCol, tempBand);
    col = mix(baseCol, temper, 0.72); metal = 0.94; rough = 0.20 + 0.12 * n1;
  } else {
    let grad = w2Fbm2(uvP * 2.4 + vec2<f32>(0.0, -t * 1.6)) - w2Fbm2(uvP * 2.4 + vec2<f32>(0.05, -t * 1.6));
    let shimmer = clamp(abs(grad) * 14.0, 0.0, 1.0);
    col = mix(baseCol, accCol, shimmer);
    emis = accCol * shimmer * emisGain;
  }`,

  ceramics: /* wgsl */ `
  let vor = w2Voronoi2(uvP + vec2<f32>(seed * 0.7));
  let n = w2Fbm2(uvP * 2.2 + vec2<f32>(seed));
  if (mode == 0) {
    let craze = smoothstep(0.06, 0.01, vor.y);
    col = mix(baseCol * (0.94 + 0.08 * n), accCol, craze * 0.78);
    rough = mix(0.14, 0.48, craze);
  } else if (mode == 1) {
    let seam = smoothstep(0.08, 0.015, vor.y);
    col = mix(baseCol * (0.9 + 0.15 * vor.z), accCol, seam);
    metal = mix(0.02, 0.96, seam); rough = mix(0.20, 0.12, seam);
  } else if (mode == 2) {
    let sss = pow(max(1.0 - ndv, 0.0), 2.4) * 0.22;
    col = mix(baseCol, accCol, n * 0.15) + vec3<f32>(0.95, 0.88, 0.78) * sss;
    rough = 0.10 + 0.04 * n;
  } else if (mode == 3) {
    let pore = smoothstep(0.62, 0.85, w2Noise2(uvP * 6.0));
    col = mix(baseCol, accCol, n * 0.55 + pore * 0.35);
    rough = 0.78 + 0.16 * pore;
  } else if (mode == 4) {
    let crack = smoothstep(0.06, 0.008, vor.y);
    let facet = 0.55 + 0.45 * sin(vor.z * 25.0 + ndv * 5.0);
    col = mix(baseCol * facet, accCol, crack);
    rough = mix(0.05, 0.38, crack);
  } else {
    let shift = mix(baseCol, accCol, pow(1.0 - ndv, 1.5)) + w2Iridescence(ndv * 1.6 + n * 0.4) * 0.35;
    col = clamp(shift, vec3<f32>(0.0), vec3<f32>(1.0)); rough = 0.06; emis = shift * emisGain;
  }`,

  minerals: /* wgsl */ `
  let n = w2Fbm2(uvP * 1.5 + vec2<f32>(seed));
  let vor = w2Voronoi2(uvP * 2.0 + vec2<f32>(seed));
  if (mode == 0) {
    let flash = smoothstep(0.32, 0.78, sin(vor.z * 14.0 + ndv * 6.0) * 0.5 + 0.5) * (0.4 + 0.6 * (1.0 - ndv));
    col = mix(baseCol, accCol * w2Iridescence(ndv * 1.4 + vor.z * 0.5), flash);
    rough = mix(0.24, 0.09, flash);
  } else if (mode == 1) {
    let box = abs(fract(uvP) - vec2<f32>(0.5));
    let steps = fract(max(box.x, box.y) * 8.0);
    let oxide = w2Iridescence(steps * 0.8 + ndv * 1.2 + n * 0.3);
    col = mix(baseCol, oxide * accCol + oxide * 0.45, 0.78); metal = 0.92; rough = 0.14;
  } else if (mode == 2) {
    let strata = sin(uvP.y * 5.0 + n * 4.0) * 0.5 + 0.5;
    let pit = smoothstep(0.70, 0.86, w2Noise2(vec2<f32>(uvP.x * 3.0, uvP.y * 12.0)));
    col = mix(baseCol, accCol, strata * 0.55 + pit * 0.4); rough = mix(0.55, 0.90, pit);
  } else if (mode == 3) {
    let speck = smoothstep(0.45, 0.75, vor.z);
    let quartz = smoothstep(0.78, 0.95, w2Noise2(uvP * 5.0));
    col = mix(baseCol, accCol, speck) + vec3<f32>(0.24) * quartz; rough = mix(0.62, 0.25, quartz);
  } else if (mode == 4) {
    let b1 = abs(fract((uvP.x * 0.866 + uvP.y * 0.5) * 3.0 + n * 0.4) - 0.5);
    let b2 = abs(fract((-uvP.x * 0.866 + uvP.y * 0.5) * 3.0 - n * 0.4) - 0.5);
    let band = smoothstep(0.18, 0.34, min(b1, b2));
    col = mix(baseCol, accCol, band); metal = 0.93; rough = mix(0.24, 0.44, band);
  } else if (mode == 5) {
    let ring = sin(length(uvP - vec2<f32>(1.8)) * 7.5 + n * 6.0) * 0.5 + 0.5;
    col = mix(baseCol, accCol, smoothstep(0.2, 0.8, ring)); rough = 0.14;
  } else {
    let swirl = sin(vor.x * 16.0 + n * 8.0) * 0.5 + 0.5;
    col = mix(baseCol, accCol, swirl); rough = 0.22;
  }`,

  ice: /* wgsl */ `
  let n = w2Fbm2(uvP * 2.0 + vec2<f32>(seed));
  let vor = w2Voronoi2(uvP * 2.4 + vec2<f32>(seed));
  if (mode == 0) {
    let flute = sin(uvP.x * 10.0 + n * 2.2) * 0.5 + 0.5;
    col = mix(baseCol, accCol, flute * 0.45 + pow(1.0 - ndv, 2.0) * 0.45);
    rough = 0.07 + 0.08 * n;
  } else if (mode == 1) {
    let crystal = smoothstep(0.18, 0.02, vor.y) + smoothstep(0.55, 0.85, n) * 0.4;
    col = mix(baseCol, accCol, clamp(crystal, 0.0, 1.0));
    rough = mix(0.14, 0.55, clamp(crystal, 0.0, 1.0));
  } else if (mode == 2) {
    let disc = smoothstep(0.32, 0.12, vor.x) * step(0.45, vor.z);
    col = mix(baseCol * (0.75 + 0.25 * n), accCol, disc * 0.88);
    rough = mix(0.10, 0.28, disc);
  } else {
    let needle = anisotropicNoise(p3 * 3.0, vec3<f32>(0.3, 1.0, 0.2), 5.0, 8.0, seed) * 0.5 + 0.5;
    col = mix(baseCol, accCol, needle * 0.7); rough = 0.58 + 0.24 * needle;
  }`,

  textiles: /* wgsl */ `
  let g = uvP; let f = fract(g) - vec2<f32>(0.5);
  if (mode == 0) {
    let vLoop = abs(abs(f.x) * 1.4 - (f.y + 0.35));
    let yarn = smoothstep(0.28, 0.08, vLoop);
    col = mix(accCol, baseCol, yarn); rough = 0.86;
  } else if (mode == 1) {
    let braid = sin((g.x + sin(g.y * 3.14159) * 0.35) * 6.28318) * 0.5 + 0.5;
    col = mix(accCol, baseCol, braid); rough = 0.88;
  } else if (mode == 2) {
    let wale = sin(g.x * 6.2831853) * 0.5 + 0.5;
    let tuft = 0.85 + 0.15 * sin(g.y * 37.0);
    col = mix(accCol, baseCol, wale * tuft); rough = 0.84;
  } else if (mode == 3) {
    let r1 = abs(length(f) - 0.34);
    let r2 = abs(length(fract(g + vec2<f32>(0.5)) - vec2<f32>(0.5)) - 0.34);
    let ring = smoothstep(0.11, 0.04, min(r1, r2));
    col = mix(baseCol * 0.35, accCol, ring); metal = mix(0.2, 0.96, ring); rough = mix(0.6, 0.22, ring);
  } else if (mode == 4) {
    let cell = floor(g); let ch = w2Hash21(cell + vec2<f32>(seed));
    let disc = smoothstep(0.46, 0.38, length(f));
    let glint = pow(max(0.0, sin(ch * 18.0 + ndv * 8.0 + t * 1.8)), 4.0);
    col = mix(baseCol * 0.4, mix(baseCol, accCol, glint), disc);
    metal = mix(0.1, 0.92, disc); rough = mix(0.7, 0.14, disc);
  } else if (mode == 5) {
    let twill = step(0.5, fract((g.x + g.y) * 1.5));
    let slub = w2Noise2(vec2<f32>(g.x * 0.5, g.y * 4.0));
    col = mix(baseCol, accCol, twill * 0.38 + slub * 0.12); rough = 0.82;
  } else if (mode == 6) {
    let sheen = anisotropicNoise(p3 * 4.0, vec3<f32>(1.0, 0.15, 0.0), 10.0, 8.0, seed) * 0.5 + 0.5;
    anisoBoost = 0.85;
    col = mix(baseCol, accCol, pow(1.0 - ndv, 1.8) * 0.65 + sheen * 0.25); rough = 0.30;
  } else {
    let damask = smoothstep(0.35, 0.65, sin(g.x * 3.14159) * cos(g.y * 3.14159) * 0.5 + 0.5);
    col = mix(baseCol, accCol, damask); metal = mix(0.06, 0.72, damask); rough = mix(0.55, 0.28, damask);
  }`,

  urban: /* wgsl */ `
  let n = w2Fbm2(uvP * 2.4 + vec2<f32>(seed));
  let vor = w2Voronoi2(uvP * 2.0 + vec2<f32>(seed));
  if (mode == 0) {
    let puddle = smoothstep(0.42, 0.64, n);
    let slick = w2Iridescence(n * 3.5 + ndv * 1.8 + t * 0.15);
    let agg = w2Noise2(uvP * 14.0);
    col = mix(baseCol * (0.75 + 0.45 * agg), mix(baseCol, slick * accCol, 0.75), puddle);
    rough = mix(0.84, 0.09, puddle);
  } else if (mode == 1) {
    let bead = smoothstep(0.38, 0.12, vor.x);
    let retro = pow(max(ndv, 0.0), 3.0) * (0.55 + 0.45 * bead);
    col = mix(baseCol, accCol, retro * 0.7);
    emis = accCol * retro * emisGain;
  } else if (mode == 2) {
    let seam = smoothstep(0.04, 0.0, abs(fract(uvP.y) - 0.5));
    let grain = anisotropicNoise(p3 * 3.0, vec3<f32>(1.0, 0.0, 0.0), 8.0, 8.0, seed) * 0.5 + 0.5;
    col = mix(baseCol, accCol, grain * 0.35 + seam * 0.5); rough = 0.84;
  } else if (mode == 3) {
    let mortar = smoothstep(0.11, 0.03, vor.y);
    col = mix(baseCol * (0.75 + 0.35 * vor.z), accCol, mortar); rough = mix(0.68, 0.92, mortar);
  } else if (mode == 4) {
    let rib = smoothstep(0.08, 0.02, abs(fract(uvP.x) - 0.5));
    col = mix(baseCol, accCol, rib * 0.75 + n * 0.12); metal = 0.88; rough = 0.30 + 0.08 * n;
  } else {
    let row = floor(uvP.y);
    let halfShift = (row - 2.0 * floor(row * 0.5)) * 0.5;
    let tile = fract(vec2<f32>(uvP.x + halfShift, uvP.y));
    let gap = max(smoothstep(0.05, 0.01, tile.x), smoothstep(0.07, 0.01, tile.y));
    let shade = w2Hash21(vec2<f32>(floor(uvP.x + halfShift), row));
    col = mix(mix(baseCol, accCol, shade * 0.65), baseCol * 0.35, gap); rough = 0.62;
  }`,

  solid3D: /* wgsl */ `
  let w1 = waveletNoise3D(p3, 8.0, seed);
  let w2 = waveletNoise3D(p3 * 2.1 + vec3<f32>(w1 * 1.4), 8.0, seed + 7.0);
  if (mode == 0) {
    let vein = pow(1.0 - abs(sin((p3.x + p3.y * 0.7 + p3.z * 0.5) * 2.8 + w1 * 4.2 + w2 * 1.8)), 5.0);
    col = mix(baseCol, accCol, vein * 0.82); rough = mix(0.12, 0.28, vein);
  } else if (mode == 1) {
    let strata = sin(p3.y * 5.0 + w1 * 3.5) * 0.5 + 0.5;
    let pit = smoothstep(0.35, 0.78, abs(w2));
    col = mix(baseCol, accCol, strata * 0.5 + pit * 0.45); rough = 0.86;
  } else if (mode == 2) {
    let pv = w2Voronoi2(p3.xz * 2.0 + vec2<f32>(w1 * 0.35));
    let grout = smoothstep(0.10, 0.02, pv.y);
    col = mix(baseCol * (0.8 + 0.3 * pv.z), accCol, grout); rough = mix(0.72, 0.94, grout);
  } else if (mode == 3) {
    let cell = abs(w1 * 0.6 + w2 * 0.4);
    let pore = smoothstep(0.38, 0.68, cell);
    col = mix(baseCol, accCol, pore * 0.78); rough = 0.88;
  } else if (mode == 4) {
    let strata = fract((p3.x * 0.6 + p3.y * 0.8 + p3.z * 0.4) * 2.2 + w1 * 2.4 + w2 * 0.9);
    let swirl = w2Iridescence(strata * 1.4 + 0.15);
    col = mix(mix(baseCol, accCol, strata), swirl, 0.62); rough = 0.12;
  } else {
    let grain = anisotropicNoise(p3 * 3.5, vec3<f32>(0.0, 1.0, 0.2), 12.0, 8.0, seed) * 0.5 + 0.5;
    anisoBoost = 0.9;
    col = mix(baseCol, accCol, pow(1.0 - ndv, 1.6) * 0.55 + grain * 0.25); rough = 0.26;
  }`
});

function buildStudyFragmentGlsl(family: GlslStudyFamily): string {
  return /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;
${WAVE2_COMMON_GLSL}
void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float scale = u_studyParams.x;
  float seed = u_studyParams.y;
  float speed = u_studyParams.z;
  int mode = int(u_studyParams.w + 0.5);
  float t = uTime * speed;
  vec2 uvP = vUv * scale;
  vec3 p3 = vLocalPos * scale;
  vec3 baseCol = u_studyColor;
  vec3 accCol = u_studyAccent;
  vec3 col = baseCol;
  float rough = u_studySurface.x;
  float metal = u_studySurface.y;
  float emisGain = u_studySurface.z;
  vec3 emis = vec3(0.0);
  float anisoBoost = 0.0;
${FAMILY_GLSL_BODIES[family]}
  vec3 lit = w2ShadePbr(clamp(col, 0.0, 1.5), rough, metal, emis, N, V, anisoBoost);
  outColor = vec4(lit, 1.0);
}
`;
}

function buildStudyFragmentWgsl(family: GlslStudyFamily): string {
  return /* wgsl */ `/* @aura3d-bindings */
${WAVE2_COMMON_WGSL}
@fragment fn fs_main(input: Wave2VertOut) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let ndv = clamp(dot(N, V), 0.0, 1.0);
  let scale = aura.u_studyParams.x;
  let seed = aura.u_studyParams.y;
  let speed = aura.u_studyParams.z;
  let mode = i32(aura.u_studyParams.w + 0.5);
  let t = aura.u_time * speed;
  let uvP = input.vUv * scale;
  let p3 = input.vLocalPos * scale;
  let baseCol = aura.u_studyColor;
  let accCol = aura.u_studyAccent;
  var col = baseCol;
  var rough = aura.u_studySurface.x;
  var metal = aura.u_studySurface.y;
  let emisGain = aura.u_studySurface.z;
  var emis = vec3<f32>(0.0);
  var anisoBoost = 0.0;
${FAMILY_WGSL_BODIES[family]}
  let lit = w2ShadePbr(clamp(col, vec3<f32>(0.0), vec3<f32>(1.5)), rough, metal, emis, N, V, anisoBoost);
  return vec4<f32>(lit, 1.0);
}
`;
}

export function normalizeGlslStudyOptions(
  id: GlslStudyId,
  options: GlslStudyOptions = {}
): NormalizedGlslStudyOptions {
  if (typeof id !== "string" || !(id in GLSL_STUDY_CATALOG)) {
    throw new RangeError(
      `createGlslStudyShaderSpec: unknown study id "${String(id)}". Expected one of ${GLSL_STUDY_IDS.length} Wave-2 study IDs.`
    );
  }
  const profile = GLSL_STUDY_CATALOG[id];
  const scale = assertPositive("createGlslStudyShaderSpec", "scale", options.scale ?? profile.scale);
  const seed = assertFinite("createGlslStudyShaderSpec", "seed", options.seed ?? 0);
  const speed = assertRange("createGlslStudyShaderSpec", "speed", options.speed ?? profile.speed, 0, 100);
  const roughness = assertRange("createGlslStudyShaderSpec", "roughness", options.roughness ?? profile.roughness, 0.04, 1.0);
  const metallic = assertRange("createGlslStudyShaderSpec", "metallic", options.metallic ?? profile.metallic, 0.0, 1.0);
  const color = parseColor("createGlslStudyShaderSpec", options.color, profile.color);
  const accentColor = parseColor("createGlslStudyShaderSpec", options.accentColor, profile.accentColor);
  return Object.freeze({
    id,
    family: profile.family,
    mode: profile.mode,
    scale,
    seed,
    color,
    accentColor,
    speed,
    roughness,
    metallic,
    emission: profile.emission,
    extra: profile.extra
  });
}

export function createGlslStudyShaderSpec(
  id: GlslStudyId,
  options: GlslStudyOptions = {}
): Wave2ShaderSpec {
  const norm = normalizeGlslStudyOptions(id, options);
  const uniforms: Record<string, Wave2UniformSpec> = Object.freeze({
    u_studyColor: Object.freeze({ type: "vec3" as const, value: [...norm.color] }),
    u_studyAccent: Object.freeze({ type: "vec3" as const, value: [...norm.accentColor] }),
    u_studyParams: Object.freeze({ type: "vec4" as const, value: [norm.scale, norm.seed, norm.speed, norm.mode] }),
    u_studySurface: Object.freeze({ type: "vec4" as const, value: [norm.roughness, norm.metallic, norm.emission, 0] })
  });
  const glsl = Object.freeze({
    vertex: WAVE2_VERTEX_GLSL,
    fragment: buildStudyFragmentGlsl(norm.family)
  });
  return Object.freeze({
    id: norm.id,
    family: norm.family,
    glsl,
    standaloneGlsl: buildStandaloneGlsl(glsl, uniforms),
    wgsl: Object.freeze({
      vertex: WAVE2_VERTEX_WGSL,
      fragment: buildStudyFragmentWgsl(norm.family)
    }),
    uniforms,
    metadata: Object.freeze({
      studyId: norm.id,
      family: norm.family,
      mode: norm.mode,
      scale: norm.scale,
      seed: norm.seed,
      speed: norm.speed,
      roughness: norm.roughness,
      metallic: norm.metallic,
      emission: norm.emission
    })
  });
}

/* -------------------------------------------------------------------------- */
/* 15 Composable Surface Wear Layer Masks (CPU + Dual GLSL / WGSL)            */
/* -------------------------------------------------------------------------- */

function wp(
  kind: WearLayerKind,
  mode: number,
  color: readonly [number, number, number],
  roughness: number,
  metallic: number,
  weights: readonly [number, number, number, number]
): readonly [WearLayerKind, WearLayerProfile] {
  return [kind, Object.freeze({ kind, mode, color, roughness, metallic, weights })];
}

export const WEAR_LAYER_PROFILES: Readonly<Record<WearLayerKind, WearLayerProfile>> = Object.freeze(
  Object.fromEntries([
    wp("scuff", 0, [0.58, 0.56, 0.54], 0.74, 0.10, [0.15, 0.25, 0.85, 3.2]),
    wp("contact-wear", 1, [0.76, 0.78, 0.80], 0.22, 0.88, [0.20, 0.75, 0.20, 2.0]),
    wp("pitting", 2, [0.16, 0.14, 0.13], 0.88, 0.25, [0.25, 0.55, 0.10, 6.5]),
    wp("efflorescence", 3, [0.89, 0.88, 0.84], 0.92, 0.00, [0.30, 0.65, 0.45, 3.8]),
    wp("rust", 4, [0.46, 0.16, 0.06], 0.86, 0.05, [0.55, 0.60, 0.35, 3.0]),
    wp("soot", 5, [0.04, 0.04, 0.04], 0.95, 0.00, [-0.35, 0.45, 0.70, 2.2]),
    wp("charring", 6, [0.03, 0.025, 0.025], 0.94, 0.02, [0.10, 0.50, 0.30, 5.2]),
    wp("lichen", 7, [0.56, 0.64, 0.36], 0.89, 0.00, [0.72, 0.35, 0.15, 4.4]),
    wp("water-stain", 8, [0.24, 0.22, 0.18], 0.36, 0.02, [0.15, 0.30, 0.95, 2.6]),
    wp("dust-tracks", 9, [0.68, 0.63, 0.54], 0.91, 0.00, [0.85, 0.25, 0.65, 2.8]),
    wp("verdigris", 10, [0.24, 0.58, 0.48], 0.78, 0.06, [0.50, 0.55, 0.75, 2.9]),
    wp("paint-peel", 11, [0.44, 0.42, 0.40], 0.68, 0.35, [0.18, 0.68, 0.25, 4.0]),
    wp("moss", 12, [0.18, 0.38, 0.11], 0.93, 0.00, [0.82, 0.52, 0.20, 3.6]),
    wp("edge-chip", 13, [0.72, 0.70, 0.66], 0.62, 0.40, [0.25, 0.82, 0.15, 5.6]),
    wp("oil-grime", 14, [0.06, 0.055, 0.05], 0.18, 0.08, [0.20, 0.78, 0.60, 3.4])
  ]) as Record<WearLayerKind, WearLayerProfile>
);

export function normalizeWearLayerOptions(options: WearLayerOptions): NormalizedWearLayerOptions {
  if (!options || typeof options.kind !== "string" || !(options.kind in WEAR_LAYER_PROFILES)) {
    throw new RangeError(
      `createWearLayerShaderSpec: unknown wear kind "${String(options?.kind)}". Expected one of ${WEAR_LAYER_KINDS.join(", ")}.`
    );
  }
  const profile = WEAR_LAYER_PROFILES[options.kind];
  const amount = assertRange("createWearLayerShaderSpec", "amount", options.amount ?? 0.55, 0.0, 1.0);
  const seed = assertFinite("createWearLayerShaderSpec", "seed", options.seed ?? 0);
  const scale = assertPositive("createWearLayerShaderSpec", "scale", options.scale ?? 2.5);
  const baseRoughness = assertRange("createWearLayerShaderSpec", "baseRoughness", options.baseRoughness ?? 0.48, 0.04, 1.0);
  const baseMetallic = assertRange("createWearLayerShaderSpec", "baseMetallic", options.baseMetallic ?? 0.15, 0.0, 1.0);
  const wearColor = parseColor("createWearLayerShaderSpec", options.color, profile.color);
  const baseColor = parseColor("createWearLayerShaderSpec", options.baseColor, [0.55, 0.56, 0.58]);
  return Object.freeze({
    kind: options.kind,
    mode: profile.mode,
    amount,
    seed,
    scale,
    wearColor,
    wearRoughness: profile.roughness,
    wearMetallic: profile.metallic,
    weights: profile.weights,
    baseColor,
    baseRoughness,
    baseMetallic,
    hasBaseTexture: options.baseTexture !== undefined && options.baseTexture !== null
  });
}

/** Deterministic CPU wear-layer mask evaluator returning strictly bounded `[0, 1]` coverage & blended PBR channels. */
export function evaluateWearLayerMask(
  options: WearLayerOptions,
  position: readonly [number, number, number],
  normal: readonly [number, number, number] = [0, 1, 0]
): WearLayerEvalResult {
  const norm = normalizeWearLayerOptions(options);
  assertFinite("evaluateWearLayerMask", "position[0]", position[0]);
  assertFinite("evaluateWearLayerMask", "position[1]", position[1]);
  assertFinite("evaluateWearLayerMask", "position[2]", position[2]);
  assertFinite("evaluateWearLayerMask", "normal[0]", normal[0]);
  assertFinite("evaluateWearLayerMask", "normal[1]", normal[1]);
  assertFinite("evaluateWearLayerMask", "normal[2]", normal[2]);

  if (norm.amount <= 0) {
    return Object.freeze({
      mask: 0,
      albedo: norm.baseColor,
      roughness: norm.baseRoughness,
      metallic: norm.baseMetallic
    });
  }
  const nLen = Math.hypot(normal[0], normal[1], normal[2]) || 1;
  const ny = normal[1] / nLen;
  const [slopeBias, creviceBias, streakBias, freq] = norm.weights;
  const px = position[0] * norm.scale;
  const py = position[1] * norm.scale;
  const pz = position[2] * norm.scale;

  const baseNoise = waveletNoise3D(px * freq * 0.4, py * freq * 0.4, pz * freq * 0.4, { period: 8, seed: norm.seed }) * 0.5 + 0.5;
  const streak = anisotropicNoise(px, py, pz, { direction: [0, 1, 0], anisotropy: 5.0, scale: freq * 0.5, period: 8, seed: norm.seed + 13 }) * 0.5 + 0.5;
  const slopeTerm = Math.max(0, Math.min(1, 0.5 + ny * slopeBias * 0.5));
  const creviceTerm = Math.max(0, Math.min(1, Math.abs(waveletNoise3D(px * 1.9, py * 1.9, pz * 1.9, { period: 8, seed: norm.seed + 29 })) * (0.5 + creviceBias)));
  const field = baseNoise * 0.48 + streak * streakBias * 0.28 + slopeTerm * 0.22 + creviceTerm * 0.18;
  const threshold = 1.02 - norm.amount * 0.92;
  const raw = Math.max(0, Math.min(1, (field - (threshold - 0.16)) / 0.32));
  const mask = smoothstep01(raw) * norm.amount;

  const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
  return Object.freeze({
    mask,
    albedo: Object.freeze([
      Math.max(0, Math.min(1, lerp(norm.baseColor[0], norm.wearColor[0], mask))),
      Math.max(0, Math.min(1, lerp(norm.baseColor[1], norm.wearColor[1], mask))),
      Math.max(0, Math.min(1, lerp(norm.baseColor[2], norm.wearColor[2], mask)))
    ] as const),
    roughness: Math.max(0.04, Math.min(1, lerp(norm.baseRoughness, norm.wearRoughness, mask))),
    metallic: Math.max(0, Math.min(1, lerp(norm.baseMetallic, norm.wearMetallic, mask)))
  });
}

const WEAR_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;
${WAVE2_COMMON_GLSL}
void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float amount = u_wearParams.x;
  float seed = u_wearParams.y;
  float scale = u_wearParams.z;
  float hasTex = u_wearParams.w;
  float slopeBias = u_wearWeights.x;
  float creviceBias = u_wearWeights.y;
  float streakBias = u_wearWeights.z;
  float freq = u_wearWeights.w;

  vec3 baseAlb = u_baseColor;
  if (hasTex > 0.5) { baseAlb *= texture(u_baseMap, vUv).rgb; }
  vec3 p3 = vLocalPos * scale;
  float baseNoise = waveletNoise3D(p3 * freq * 0.4, 8.0, seed) * 0.5 + 0.5;
  float streak = anisotropicNoise(p3 * freq * 0.5, vec3(0.0, 1.0, 0.0), 5.0, 8.0, seed + 13.0) * 0.5 + 0.5;
  float slopeTerm = clamp(0.5 + N.y * slopeBias * 0.5, 0.0, 1.0);
  float crevice = clamp(abs(waveletNoise3D(p3 * 1.9, 8.0, seed + 29.0)) * (0.5 + creviceBias), 0.0, 1.0);
  float field = baseNoise * 0.48 + streak * streakBias * 0.28 + slopeTerm * 0.22 + crevice * 0.18;
  float threshold = 1.02 - amount * 0.92;
  float mask = smoothstep(threshold - 0.16, threshold + 0.16, field) * amount;

  vec3 alb = mix(baseAlb, u_wearColor, mask);
  float rough = mix(u_wearSurface.x, u_wearSurface.z, mask);
  float metal = mix(u_wearSurface.y, u_wearSurface.w, mask);
  outColor = vec4(w2ShadePbr(alb, rough, metal, vec3(0.0), N, V, 0.0), 1.0);
}
`;

const WEAR_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WAVE2_COMMON_WGSL}
@fragment fn fs_main(input: Wave2VertOut) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let amount = aura.u_wearParams.x;
  let seed = aura.u_wearParams.y;
  let scale = aura.u_wearParams.z;
  let hasTex = aura.u_wearParams.w;
  let slopeBias = aura.u_wearWeights.x;
  let creviceBias = aura.u_wearWeights.y;
  let streakBias = aura.u_wearWeights.z;
  let freq = aura.u_wearWeights.w;

  let texCol = textureSample(u_baseMapTexture, u_baseMapSampler, input.vUv).rgb;
  var baseAlb = aura.u_baseColor;
  if (hasTex > 0.5) { baseAlb = baseAlb * texCol; }
  let p3 = input.vLocalPos * scale;
  let baseNoise = waveletNoise3D(p3 * freq * 0.4, 8.0, seed) * 0.5 + 0.5;
  let streak = anisotropicNoise(p3 * freq * 0.5, vec3<f32>(0.0, 1.0, 0.0), 5.0, 8.0, seed + 13.0) * 0.5 + 0.5;
  let slopeTerm = clamp(0.5 + N.y * slopeBias * 0.5, 0.0, 1.0);
  let crevice = clamp(abs(waveletNoise3D(p3 * 1.9, 8.0, seed + 29.0)) * (0.5 + creviceBias), 0.0, 1.0);
  let field = baseNoise * 0.48 + streak * streakBias * 0.28 + slopeTerm * 0.22 + crevice * 0.18;
  let threshold = 1.02 - amount * 0.92;
  let mask = smoothstep(threshold - 0.16, threshold + 0.16, field) * amount;

  let alb = mix(baseAlb, aura.u_wearColor, mask);
  let rough = mix(aura.u_wearSurface.x, aura.u_wearSurface.z, mask);
  let metal = mix(aura.u_wearSurface.y, aura.u_wearSurface.w, mask);
  return vec4<f32>(w2ShadePbr(alb, rough, metal, vec3<f32>(0.0), N, V, 0.0), 1.0);
}
`;

export function createWearLayerShaderSpec(options: WearLayerOptions): Wave2ShaderSpec {
  const norm = normalizeWearLayerOptions(options);
  const uniforms: Record<string, Wave2UniformSpec> = Object.freeze({
    u_baseMap: Object.freeze({ type: "texture2d" as const, value: options.baseTexture ?? null }),
    u_baseColor: Object.freeze({ type: "vec3" as const, value: [...norm.baseColor] }),
    u_wearColor: Object.freeze({ type: "vec3" as const, value: [...norm.wearColor] }),
    u_wearParams: Object.freeze({
      type: "vec4" as const,
      value: [norm.amount, norm.seed, norm.scale, norm.hasBaseTexture ? 1 : 0]
    }),
    u_wearWeights: Object.freeze({ type: "vec4" as const, value: [...norm.weights] }),
    u_wearSurface: Object.freeze({
      type: "vec4" as const,
      value: [norm.baseRoughness, norm.baseMetallic, norm.wearRoughness, norm.wearMetallic]
    })
  });
  const glsl = Object.freeze({ vertex: WAVE2_VERTEX_GLSL, fragment: WEAR_FRAGMENT_GLSL });
  return Object.freeze({
    id: `wear-${norm.kind}`,
    family: "wear",
    glsl,
    standaloneGlsl: buildStandaloneGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: WAVE2_VERTEX_WGSL, fragment: WEAR_FRAGMENT_WGSL }),
    uniforms,
    metadata: Object.freeze({
      kind: norm.kind,
      mode: norm.mode,
      amount: norm.amount,
      seed: norm.seed,
      scale: norm.scale,
      wearRoughness: norm.wearRoughness,
      wearMetallic: norm.wearMetallic,
      hasBaseTexture: norm.hasBaseTexture
    })
  });
}
