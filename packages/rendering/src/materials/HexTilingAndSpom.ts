/**
 * Aura3D 6.4.0 (WP-07) — Stochastic Hex-Tiling (`mx_hextiledimage`) &
 * Silhouette Parallax Occlusion Mapping (`silhouetteRelief`).
 *
 * Dual WebGL2 (GLSL ES 3.00) + WebGPU (WGSL) shader chunks, material shader
 * specs, and deterministic CPU reference evaluators with zero top-level side
 * effects and zero Three.js dependency.
 *
 * Attribution:
 * - 3-tap triangular/hexagonal stochastic tiling with explicit mip derivatives
 *   and variance/histogram-preserving blending: adapted from Eric Heitz &
 *   Fabrice Neyret (HPG 2018, "High-Performance By-Example Noise using a
 *   Histogram-Preserving Blending Operator") and Academy Software Foundation
 *   MaterialX `mx_hextiledimage` (Apache-2.0).
 * - Silhouette Parallax Occlusion Mapping with binary refinement and UV-exit
 *   silhouette clipping: standard tangent-space relief mapping (Policarpo /
 *   Tatarchuk) implemented clean-room for Aura3D dual WGSL + GLSL ES 3.00.
 */

export type HexSpomUniformType =
  | "f32"
  | "i32"
  | "u32"
  | "bool"
  | "vec2"
  | "vec3"
  | "vec4"
  | "texture2d";

export interface HexSpomUniformSpec {
  readonly type: HexSpomUniformType;
  readonly value: number | boolean | readonly number[] | unknown;
}

export interface HexSpomShaderSpec {
  readonly id: "hex-tiling" | "silhouette-relief";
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
  readonly uniforms: Readonly<Record<string, HexSpomUniformSpec>>;
  readonly transparent?: boolean;
  readonly depthWrite?: boolean;
  readonly doubleSided?: boolean;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export type HexSpomColorInput = string | readonly [number, number, number];

export interface HexTileEvalOptions {
  /** UV tiling scale (> 0, default 1). */
  readonly scale?: number;
  /** Blend softness in (0, 1]: smaller = sharper seams, larger = wider transitions (default 0.35). */
  readonly blend?: number;
  /** Apply deterministic per-cell random rotation to both UVs and mip derivatives (default true). */
  readonly rotation?: boolean;
  /** Deterministic lattice seed (default 0). */
  readonly seed?: number;
  /** Explicit screen-space dUV/dx derivative vector (default `[0.004, 0]`). */
  readonly ddx?: readonly [number, number];
  /** Explicit screen-space dUV/dy derivative vector (default `[0, 0.004]`). */
  readonly ddy?: readonly [number, number];
}

export interface HexTileTapSample {
  readonly cell: readonly [number, number];
  /** Unsharpened triangular barycentric weight in [0, 1]. */
  readonly barycentricWeight: number;
  /** Sharpened normalized blend weight in [0, 1]; all 3 taps sum to 1.0. */
  readonly weight: number;
  /** Decorrelated sample UV coordinate for this cell. */
  readonly uv: readonly [number, number];
  /** Per-cell rotation angle in radians (0 when `rotation: false`). */
  readonly angleRad: number;
  /** Rotated explicit mip gradient dUV/dx. */
  readonly ddx: readonly [number, number];
  /** Rotated explicit mip gradient dUV/dy. */
  readonly ddy: readonly [number, number];
}

export interface HexTileEvaluation {
  readonly taps: readonly [HexTileTapSample, HexTileTapSample, HexTileTapSample];
  readonly barycentricSum: number;
  readonly weightSum: number;
  /** Variance-preserving blend gain `1 / sqrt(w1^2 + w2^2 + w3^2)` in `[1, sqrt(3)]`. */
  readonly varianceScale: number;
  readonly gradientsFinite: boolean;
}

export interface HexTileBlendOptions {
  /** Enable Heitz-Neyret histogram/variance-preserving contrast preservation (default true). */
  readonly histogramPreserve?: boolean;
  /** Texture mean color used as variance pivot (default `[0.5, 0.5, 0.5]`). */
  readonly meanColor?: readonly [number, number, number];
}

export interface HexTilingShaderOptions {
  /** Optional 2D texture handle/asset bound to `u_albedoMap`; falls back to procedural stone/terrain when omitted. */
  readonly texture?: unknown;
  /** UV tiling frequency (> 0, default 4.0). */
  readonly scale?: number;
  /** Blend softness in (0, 1] (default 0.35). */
  readonly blend?: number;
  /** Enable deterministic per-cell random rotation (default true). */
  readonly rotation?: boolean;
  /** Enable variance/histogram-preserving contrast restoration (default true). */
  readonly histogramPreserve?: boolean;
  /** Deterministic pattern seed (default 0). */
  readonly seed?: number;
  /** Base linear tint or hex color (default `"#c8c2b6"`). */
  readonly baseColor?: HexSpomColorInput;
  /** Surface roughness in [0.04, 1] (default 0.72). */
  readonly roughness?: number;
  /** Surface metallic factor in [0, 1] (default 0.0). */
  readonly metallic?: number;
}

export interface SilhouetteReliefOptions {
  /** Optional heightmap texture bound to `u_heightMap` (red channel = height in [0, 1]); procedural masonry fallback when omitted. */
  readonly heightMap?: unknown;
  /** Optional albedo texture bound to `u_albedoMap`. */
  readonly albedoMap?: unknown;
  /** Base surface color as hex or linear RGB (default `"#9c7a62"`). */
  readonly baseColor?: HexSpomColorInput;
  /** Parallax relief depth in UV units (clamped to [0.001, 0.35], default 0.06). Throws `RangeError` if negative or non-finite. */
  readonly depth?: number;
  /** Linear raymarch layers (clamped to integer [4, 64], default 24). Throws `RangeError` if <= 0 or non-finite. */
  readonly steps?: number;
  /** Binary refinement iterations after initial crossing (clamped to integer [0, 8], default 5). */
  readonly refinementSteps?: number;
  /** Discard fragments whose parallax-displaced UV exits `uvBounds` for true silhouette edges (default true). */
  readonly clipSilhouette?: boolean;
  /** Valid UV domain `[minU, minV, maxU, maxV]` for silhouette clipping (default `[0, 0, 1, 1]`). */
  readonly uvBounds?: readonly [number, number, number, number];
  /** Procedural brick/stone relief frequency when `heightMap` is omitted (> 0, default 4.0). */
  readonly tileScale?: number;
  /** Enable tangent-space parallax self-shadowing (default true). */
  readonly selfShadow?: boolean;
  /** Surface roughness in [0.04, 1] (default 0.62). */
  readonly roughness?: number;
}

export interface NormalizedSilhouetteReliefOptions {
  readonly depth: number;
  readonly steps: number;
  readonly refinementSteps: number;
  readonly clipSilhouette: boolean;
  readonly uvBounds: readonly [number, number, number, number];
  readonly tileScale: number;
  readonly selfShadow: boolean;
  readonly roughness: number;
  readonly baseColor: readonly [number, number, number];
  readonly hasHeightMap: boolean;
  readonly hasAlbedoMap: boolean;
}

export interface SilhouettePomRayResult {
  readonly uv: readonly [number, number];
  readonly height: number;
  readonly layerDepth: number;
  readonly clipped: boolean;
  readonly stepsExecuted: number;
}

/* -------------------------------------------------------------------------- */
/* Constants & Pure Helpers                                                   */
/* -------------------------------------------------------------------------- */

const INV_SQRT3 = 0.5773502691896257;
const TWO_INV_SQRT3 = 1.1547005383792515;
const TWO_PI = Math.PI * 2;

const GLSL_UNIFORM_TYPES: Readonly<Record<HexSpomUniformType, string>> = Object.freeze({
  f32: "float",
  i32: "int",
  u32: "uint",
  bool: "bool",
  vec2: "vec2",
  vec3: "vec3",
  vec4: "vec4",
  texture2d: "sampler2D"
});

function assertFiniteNumber(owner: string, field: string, value: number): void {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`${owner}: "${field}" must be a finite number (got ${String(value)}).`);
  }
}

function assertPositiveFinite(owner: string, field: string, value: number): number {
  assertFiniteNumber(owner, field, value);
  if (value <= 0) {
    throw new RangeError(`${owner}: "${field}" must be > 0 (got ${value}).`);
  }
  return value;
}

function assertNonNegativeFinite(owner: string, field: string, value: number): number {
  assertFiniteNumber(owner, field, value);
  if (value < 0) {
    throw new RangeError(`${owner}: "${field}" must be >= 0 (got ${value}).`);
  }
  return value;
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function parseColorLinear(
  owner: string,
  input: HexSpomColorInput | undefined,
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

function fract(x: number): number {
  return x - Math.floor(x);
}

/** Deterministic 2D->3D lattice hash matching the GLSL/WGSL hex-tiling hash. */
function hexHash23(ix: number, iy: number, seed: number): readonly [number, number, number] {
  const px = ix + seed * 17.13;
  const py = iy + seed * 31.71;
  const h1 = fract(Math.sin(px * 127.1 + py * 311.7) * 43758.5453123);
  const h2 = fract(Math.sin(px * 269.5 + py * 183.3) * 43758.5453123);
  const h3 = fract(Math.sin(px * 419.2 + py * 371.9) * 43758.5453123);
  return [h1, h2, h3];
}

function blendExponentFromSoftness(blend: number): number {
  // blend in (0, 1]: 0.05 -> sharp (~14), 0.35 -> balanced (~6.5), 1.0 -> soft (~1.5)
  const clamped = Math.min(1, Math.max(0.01, blend));
  return 1.5 + (1.0 - clamped) * 14.5;
}

function buildStandaloneGlsl(
  glsl: { readonly vertex: string; readonly fragment: string },
  uniforms: Readonly<Record<string, HexSpomUniformSpec>>
): { readonly vertex: string; readonly fragment: string } {
  const uniformDecls = Object.entries(uniforms)
    .map(([name, spec]) => `uniform ${GLSL_UNIFORM_TYPES[spec.type]} ${name};`)
    .join("\n");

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
${uniformDecls}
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
${uniformDecls}
`;

  return Object.freeze({
    vertex: `${vertexPrelude}${glsl.vertex}`,
    fragment: `${fragmentPrelude}${glsl.fragment}`
  });
}

/* -------------------------------------------------------------------------- */
/* Shared Vertex Stages (GLSL ES 3.00 + WGSL)                                 */
/* -------------------------------------------------------------------------- */

const SHARED_VERTEX_GLSL = /* glsl */ `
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

const SHARED_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct HexSpomVertexOutput {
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
) -> HexSpomVertexOutput {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: HexSpomVertexOutput;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vLocalPos = a_position;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

/* -------------------------------------------------------------------------- */
/* 1. Stochastic Hex-Tiling (Neyret / MaterialX mx_hextiledimage)             */
/* -------------------------------------------------------------------------- */

/**
 * Reusable GLSL ES 3.00 Stochastic Hex-Tiling chunk implementing 3-tap
 * Neyret/MaterialX triangular-lattice sampling with explicit `textureGrad`
 * mip derivatives, optional per-cell random rotation, and histogram-preserving
 * contrast blending.
 */
export const HEX_TILING_GLSL_CHUNK = /* glsl */ `
vec3 hxHash23(vec2 p, float seed) {
  vec2 q = p + vec2(seed * 17.13, seed * 31.71);
  return fract(sin(vec3(
    dot(q, vec2(127.1, 311.7)),
    dot(q, vec2(269.5, 183.3)),
    dot(q, vec2(419.2, 371.9))
  )) * 43758.5453123);
}

vec2 hxRotate2(vec2 v, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return vec2(c * v.x - s * v.y, s * v.x + c * v.y);
}

struct HexLattice3 {
  vec2 c1;
  vec2 c2;
  vec2 c3;
  vec3 w;
};

HexLattice3 hxComputeLattice(vec2 uv, float blendSoftness) {
  // Map UV into equilateral triangular simplex lattice:
  // b1 = (1, 0), b2 = (0.5, sqrt(3)/2)
  float beta = uv.y * 1.1547005383792515;
  float alpha = uv.x - uv.y * 0.5773502691896257;
  vec2 base = floor(vec2(alpha, beta));
  vec2 f = vec2(alpha, beta) - base;

  HexLattice3 lat;
  vec3 bary;
  if (f.x + f.y <= 1.0) {
    lat.c1 = base;
    lat.c2 = base + vec2(1.0, 0.0);
    lat.c3 = base + vec2(0.0, 1.0);
    bary = vec3(1.0 - f.x - f.y, f.x, f.y);
  } else {
    lat.c1 = base + vec2(1.0, 1.0);
    lat.c2 = base + vec2(1.0, 0.0);
    lat.c3 = base + vec2(0.0, 1.0);
    bary = vec3(f.x + f.y - 1.0, 1.0 - f.y, 1.0 - f.x);
  }
  float exponent = 1.5 + (1.0 - clamp(blendSoftness, 0.01, 1.0)) * 14.5;
  vec3 sw = pow(max(bary, vec3(1e-6)), vec3(exponent));
  lat.w = sw / max(sw.x + sw.y + sw.z, 1e-6);
  return lat;
}

vec4 mx_hextiledimage(
  sampler2D tex,
  vec2 uv,
  float blendSoftness,
  float enableRotation,
  float histogramPreserve,
  float seed
) {
  vec2 ddx = dFdx(uv);
  vec2 ddy = dFdy(uv);
  HexLattice3 lat = hxComputeLattice(uv, blendSoftness);

  vec3 r1 = hxHash23(lat.c1, seed);
  vec3 r2 = hxHash23(lat.c2, seed);
  vec3 r3 = hxHash23(lat.c3, seed);

  float a1 = r1.z * 6.28318530718 * enableRotation;
  float a2 = r2.z * 6.28318530718 * enableRotation;
  float a3 = r3.z * 6.28318530718 * enableRotation;

  vec2 uv1 = hxRotate2(uv, a1) + r1.xy;
  vec2 uv2 = hxRotate2(uv, a2) + r2.xy;
  vec2 uv3 = hxRotate2(uv, a3) + r3.xy;

  vec4 s1 = textureGrad(tex, uv1, hxRotate2(ddx, a1), hxRotate2(ddy, a1));
  vec4 s2 = textureGrad(tex, uv2, hxRotate2(ddx, a2), hxRotate2(ddy, a2));
  vec4 s3 = textureGrad(tex, uv3, hxRotate2(ddx, a3), hxRotate2(ddy, a3));

  vec4 blended = s1 * lat.w.x + s2 * lat.w.y + s3 * lat.w.z;
  if (histogramPreserve > 0.5) {
    float varScale = inversesqrt(max(dot(lat.w, lat.w), 1e-5));
    vec3 meanPivot = vec3(0.5);
    vec3 preserved = clamp(meanPivot + (blended.rgb - meanPivot) * varScale, vec3(0.0), vec3(1.0));
    blended = vec4(preserved, blended.a);
  }
  return blended;
}
`;

/**
 * Reusable WebGPU WGSL Stochastic Hex-Tiling chunk implementing 3-tap
 * Neyret/MaterialX triangular-lattice sampling with explicit `textureSampleGrad`
 * mip derivatives, optional per-cell random rotation, and histogram-preserving
 * contrast blending.
 */
export const HEX_TILING_WGSL_CHUNK = /* wgsl */ `
fn hxHash23(p: vec2<f32>, seed: f32) -> vec3<f32> {
  let q = p + vec2<f32>(seed * 17.13, seed * 31.71);
  return fract(sin(vec3<f32>(
    dot(q, vec2<f32>(127.1, 311.7)),
    dot(q, vec2<f32>(269.5, 183.3)),
    dot(q, vec2<f32>(419.2, 371.9))
  )) * 43758.5453123);
}

fn hxRotate2(v: vec2<f32>, angle: f32) -> vec2<f32> {
  let c = cos(angle);
  let s = sin(angle);
  return vec2<f32>(c * v.x - s * v.y, s * v.x + c * v.y);
}

struct HexLattice3 {
  c1: vec2<f32>,
  c2: vec2<f32>,
  c3: vec2<f32>,
  w: vec3<f32>,
};

fn hxComputeLattice(uv: vec2<f32>, blendSoftness: f32) -> HexLattice3 {
  let beta = uv.y * 1.1547005383792515;
  let alpha = uv.x - uv.y * 0.5773502691896257;
  let base = floor(vec2<f32>(alpha, beta));
  let f = vec2<f32>(alpha, beta) - base;

  var lat: HexLattice3;
  var bary: vec3<f32>;
  if (f.x + f.y <= 1.0) {
    lat.c1 = base;
    lat.c2 = base + vec2<f32>(1.0, 0.0);
    lat.c3 = base + vec2<f32>(0.0, 1.0);
    bary = vec3<f32>(1.0 - f.x - f.y, f.x, f.y);
  } else {
    lat.c1 = base + vec2<f32>(1.0, 1.0);
    lat.c2 = base + vec2<f32>(1.0, 0.0);
    lat.c3 = base + vec2<f32>(0.0, 1.0);
    bary = vec3<f32>(f.x + f.y - 1.0, 1.0 - f.y, 1.0 - f.x);
  }
  let exponent = 1.5 + (1.0 - clamp(blendSoftness, 0.01, 1.0)) * 14.5;
  let sw = pow(max(bary, vec3<f32>(1e-6)), vec3<f32>(exponent));
  lat.w = sw / max(sw.x + sw.y + sw.z, 1e-6);
  return lat;
}

fn mx_hextiledimage(
  tex: texture_2d<f32>,
  samp: sampler,
  uv: vec2<f32>,
  blendSoftness: f32,
  enableRotation: f32,
  histogramPreserve: f32,
  seed: f32
) -> vec4<f32> {
  let ddx = dpdx(uv);
  let ddy = dpdy(uv);
  let lat = hxComputeLattice(uv, blendSoftness);

  let r1 = hxHash23(lat.c1, seed);
  let r2 = hxHash23(lat.c2, seed);
  let r3 = hxHash23(lat.c3, seed);

  let a1 = r1.z * 6.28318530718 * enableRotation;
  let a2 = r2.z * 6.28318530718 * enableRotation;
  let a3 = r3.z * 6.28318530718 * enableRotation;

  let uv1 = hxRotate2(uv, a1) + r1.xy;
  let uv2 = hxRotate2(uv, a2) + r2.xy;
  let uv3 = hxRotate2(uv, a3) + r3.xy;

  let s1 = textureSampleGrad(tex, samp, uv1, hxRotate2(ddx, a1), hxRotate2(ddy, a1));
  let s2 = textureSampleGrad(tex, samp, uv2, hxRotate2(ddx, a2), hxRotate2(ddy, a2));
  let s3 = textureSampleGrad(tex, samp, uv3, hxRotate2(ddx, a3), hxRotate2(ddy, a3));

  var blended = s1 * lat.w.x + s2 * lat.w.y + s3 * lat.w.z;
  if (histogramPreserve > 0.5) {
    let varScale = inverseSqrt(max(dot(lat.w, lat.w), 1e-5));
    let meanPivot = vec3<f32>(0.5);
    let preserved = clamp(meanPivot + (blended.rgb - meanPivot) * varScale, vec3<f32>(0.0), vec3<f32>(1.0));
    blended = vec4<f32>(preserved, blended.a);
  }
  return blended;
}
`;

/**
 * Deterministic CPU reference evaluator for Neyret/MaterialX 3-tap stochastic
 * hex-tiling weights, per-cell rotated UVs, and explicit mip derivatives.
 * Proves barycentric and sharpened weights sum to `1.0` and gradients remain
 * strictly finite across the entire UV plane.
 */
export function evaluateHexTileWeights(
  u: number,
  v: number,
  options: HexTileEvalOptions = {}
): HexTileEvaluation {
  assertFiniteNumber("evaluateHexTileWeights", "u", u);
  assertFiniteNumber("evaluateHexTileWeights", "v", v);
  const scale = assertPositiveFinite("evaluateHexTileWeights", "scale", options.scale ?? 1.0);
  const blend = options.blend ?? 0.35;
  assertFiniteNumber("evaluateHexTileWeights", "blend", blend);
  if (blend <= 0 || blend > 1) {
    throw new RangeError(`evaluateHexTileWeights: "blend" must be in (0, 1] (got ${blend}).`);
  }
  const rotation = options.rotation ?? true;
  const seed = options.seed ?? 0;
  assertFiniteNumber("evaluateHexTileWeights", "seed", seed);

  const ddxIn = options.ddx ?? [0.004, 0.0];
  const ddyIn = options.ddy ?? [0.0, 0.004];
  assertFiniteNumber("evaluateHexTileWeights", "ddx[0]", ddxIn[0]);
  assertFiniteNumber("evaluateHexTileWeights", "ddx[1]", ddxIn[1]);
  assertFiniteNumber("evaluateHexTileWeights", "ddy[0]", ddyIn[0]);
  assertFiniteNumber("evaluateHexTileWeights", "ddy[1]", ddyIn[1]);

  const su = u * scale;
  const sv = v * scale;
  const ddxScaled: readonly [number, number] = [ddxIn[0] * scale, ddxIn[1] * scale];
  const ddyScaled: readonly [number, number] = [ddyIn[0] * scale, ddyIn[1] * scale];

  const beta = sv * TWO_INV_SQRT3;
  const alpha = su - sv * INV_SQRT3;
  const i = Math.floor(alpha);
  const j = Math.floor(beta);
  const fa = alpha - i;
  const fb = beta - j;

  let cells: readonly [readonly [number, number], readonly [number, number], readonly [number, number]];
  let barys: readonly [number, number, number];
  if (fa + fb <= 1.0) {
    cells = [
      [i, j],
      [i + 1, j],
      [i, j + 1]
    ];
    barys = [1.0 - fa - fb, fa, fb];
  } else {
    cells = [
      [i + 1, j + 1],
      [i + 1, j],
      [i, j + 1]
    ];
    barys = [fa + fb - 1.0, 1.0 - fb, 1.0 - fa];
  }

  const exponent = blendExponentFromSoftness(blend);
  const rawW = [
    Math.pow(Math.max(barys[0], 1e-12), exponent),
    Math.pow(Math.max(barys[1], 1e-12), exponent),
    Math.pow(Math.max(barys[2], 1e-12), exponent)
  ] as const;
  const rawSum = rawW[0] + rawW[1] + rawW[2];
  const weights = [rawW[0] / rawSum, rawW[1] / rawSum, rawW[2] / rawSum] as const;

  const rot2 = (x: number, y: number, angle: number): readonly [number, number] => {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return [c * x - s * y, s * x + c * y];
  };

  const makeTap = (idx: 0 | 1 | 2): HexTileTapSample => {
    const cell = cells[idx];
    const [rx, ry, rz] = hexHash23(cell[0], cell[1], seed);
    const angleRad = rotation ? rz * TWO_PI : 0;
    const [ru, rv] = rot2(su, sv, angleRad);
    const ddx = rot2(ddxScaled[0], ddxScaled[1], angleRad);
    const ddy = rot2(ddyScaled[0], ddyScaled[1], angleRad);
    return Object.freeze({
      cell: Object.freeze([cell[0], cell[1]] as const),
      barycentricWeight: barys[idx],
      weight: weights[idx],
      uv: Object.freeze([ru + rx, rv + ry] as const),
      angleRad,
      ddx: Object.freeze([ddx[0], ddx[1]] as const),
      ddy: Object.freeze([ddy[0], ddy[1]] as const)
    });
  };

  const taps = Object.freeze([makeTap(0), makeTap(1), makeTap(2)] as const);
  const barycentricSum = barys[0] + barys[1] + barys[2];
  const weightSum = weights[0] + weights[1] + weights[2];
  const sumSq = weights[0] * weights[0] + weights[1] * weights[1] + weights[2] * weights[2];
  const varianceScale = 1.0 / Math.sqrt(Math.max(sumSq, 1e-12));
  const gradientsFinite = taps.every(
    (t) =>
      Number.isFinite(t.ddx[0]) &&
      Number.isFinite(t.ddx[1]) &&
      Number.isFinite(t.ddy[0]) &&
      Number.isFinite(t.ddy[1])
  );

  return Object.freeze({
    taps,
    barycentricSum,
    weightSum,
    varianceScale,
    gradientsFinite
  });
}

/**
 * Blend 3 RGB samples using hex-tiling weights with optional Heitz-Neyret
 * variance/histogram-preserving contrast restoration.
 */
export function blendHexTileSamples(
  samples: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number]
  ],
  weights: readonly [number, number, number],
  options: HexTileBlendOptions = {}
): readonly [number, number, number] {
  const histogramPreserve = options.histogramPreserve ?? true;
  const mean = options.meanColor ?? [0.5, 0.5, 0.5];
  const sumSq = weights[0] * weights[0] + weights[1] * weights[1] + weights[2] * weights[2];
  const varScale = histogramPreserve ? 1.0 / Math.sqrt(Math.max(sumSq, 1e-12)) : 1.0;

  const out: [number, number, number] = [0, 0, 0];
  for (let ch = 0; ch < 3; ch += 1) {
    const lin =
      samples[0][ch]! * weights[0] +
      samples[1][ch]! * weights[1] +
      samples[2][ch]! * weights[2];
    const val = histogramPreserve ? mean[ch]! + (lin - mean[ch]!) * varScale : lin;
    out[ch] = Math.min(1, Math.max(0, val));
  }
  return Object.freeze(out);
}

const HEX_TILING_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

${HEX_TILING_GLSL_CHUNK}

float hxProcNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hxHash23(i, 0.0).x;
  float b = hxHash23(i + vec2(1.0, 0.0), 0.0).x;
  float c = hxHash23(i + vec2(0.0, 1.0), 0.0).x;
  float d = hxHash23(i + vec2(1.0, 1.0), 0.0).x;
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

vec3 hxProceduralPattern(vec2 p) {
  float n1 = hxProcNoise(p * 3.0);
  float n2 = hxProcNoise(p * 7.5 + vec2(4.2, 1.9));
  float n3 = hxProcNoise(p * 17.0 - vec2(2.7, 6.1));
  float grain = n1 * 0.55 + n2 * 0.30 + n3 * 0.15;
  float pebble = smoothstep(0.32, 0.72, n2);
  return mix(vec3(0.36, 0.34, 0.31), vec3(0.72, 0.68, 0.62), grain) * (0.85 + 0.25 * pebble);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);

  float scale = u_hexParams.x;
  float blendSoftness = u_hexParams.y;
  float enableRotation = u_hexParams.z;
  float histogramPreserve = u_hexParams.w;
  float seed = u_hexSurface.x;
  float roughness = u_hexSurface.y;
  float metallic = u_hexSurface.z;
  float hasTexture = u_hexSurface.w;

  vec2 tiledUv = vUv * scale;
  vec3 albedoSample;
  if (hasTexture > 0.5) {
    albedoSample = mx_hextiledimage(u_albedoMap, tiledUv, blendSoftness, enableRotation, histogramPreserve, seed).rgb;
  } else {
    HexLattice3 lat = hxComputeLattice(tiledUv, blendSoftness);
    vec3 r1 = hxHash23(lat.c1, seed);
    vec3 r2 = hxHash23(lat.c2, seed);
    vec3 r3 = hxHash23(lat.c3, seed);
    vec3 c1 = hxProceduralPattern(hxRotate2(tiledUv, r1.z * 6.2831853 * enableRotation) + r1.xy * 11.0);
    vec3 c2 = hxProceduralPattern(hxRotate2(tiledUv, r2.z * 6.2831853 * enableRotation) + r2.xy * 11.0);
    vec3 c3 = hxProceduralPattern(hxRotate2(tiledUv, r3.z * 6.2831853 * enableRotation) + r3.xy * 11.0);
    vec3 lin = c1 * lat.w.x + c2 * lat.w.y + c3 * lat.w.z;
    if (histogramPreserve > 0.5) {
      float varScale = inversesqrt(max(dot(lat.w, lat.w), 1e-5));
      albedoSample = clamp(vec3(0.5) + (lin - vec3(0.5)) * varScale, vec3(0.0), vec3(1.0));
    } else {
      albedoSample = lin;
    }
  }

  vec3 baseAlbedo = clamp(albedoSample * u_baseColor, vec3(0.0), vec3(2.0));
  vec3 L = normalize(vec3(0.48, 0.78, 0.40));
  vec3 H = normalize(L + V);
  float ndotl = max(dot(N, L), 0.0);
  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float specPow = mix(180.0, 6.0, roughness * roughness);
  vec3 f0 = mix(vec3(0.04), baseAlbedo, metallic);
  vec3 F = f0 + (vec3(1.0) - f0) * pow(max(1.0 - ndotv, 1e-5), 5.0);
  float spec = pow(max(dot(N, H), 0.0), specPow) * (0.18 + (1.0 - roughness) * 0.9);
  vec3 hemi = mix(vec3(0.10, 0.11, 0.13), vec3(0.42, 0.48, 0.56), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 diffuse = baseAlbedo * (1.0 - metallic) * (hemi + vec3(1.0, 0.95, 0.88) * ndotl * 0.95);
  vec3 color = diffuse + F * spec + F * hemi * (1.0 - roughness) * 0.55;
  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;

const HEX_TILING_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct HexSpomVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

${HEX_TILING_WGSL_CHUNK}

fn hxProcNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  let a = hxHash23(i, 0.0).x;
  let b = hxHash23(i + vec2<f32>(1.0, 0.0), 0.0).x;
  let c = hxHash23(i + vec2<f32>(0.0, 1.0), 0.0).x;
  let d = hxHash23(i + vec2<f32>(1.0, 1.0), 0.0).x;
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn hxProceduralPattern(p: vec2<f32>) -> vec3<f32> {
  let n1 = hxProcNoise(p * 3.0);
  let n2 = hxProcNoise(p * 7.5 + vec2<f32>(4.2, 1.9));
  let n3 = hxProcNoise(p * 17.0 - vec2<f32>(2.7, 6.1));
  let grain = n1 * 0.55 + n2 * 0.30 + n3 * 0.15;
  let pebble = smoothstep(0.32, 0.72, n2);
  return mix(vec3<f32>(0.36, 0.34, 0.31), vec3<f32>(0.72, 0.68, 0.62), grain) * (0.85 + 0.25 * pebble);
}

@fragment fn fs_main(input: HexSpomVertexOutput) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);

  let scale = aura.u_hexParams.x;
  let blendSoftness = aura.u_hexParams.y;
  let enableRotation = aura.u_hexParams.z;
  let histogramPreserve = aura.u_hexParams.w;
  let seed = aura.u_hexSurface.x;
  let roughness = aura.u_hexSurface.y;
  let metallic = aura.u_hexSurface.z;
  let hasTexture = aura.u_hexSurface.w;

  let tiledUv = input.vUv * scale;
  let texSample = mx_hextiledimage(u_albedoMapTexture, u_albedoMapSampler, tiledUv, blendSoftness, enableRotation, histogramPreserve, seed).rgb;

  var albedoSample = texSample;
  if (hasTexture <= 0.5) {
    let lat = hxComputeLattice(tiledUv, blendSoftness);
    let r1 = hxHash23(lat.c1, seed);
    let r2 = hxHash23(lat.c2, seed);
    let r3 = hxHash23(lat.c3, seed);
    let c1 = hxProceduralPattern(hxRotate2(tiledUv, r1.z * 6.2831853 * enableRotation) + r1.xy * 11.0);
    let c2 = hxProceduralPattern(hxRotate2(tiledUv, r2.z * 6.2831853 * enableRotation) + r2.xy * 11.0);
    let c3 = hxProceduralPattern(hxRotate2(tiledUv, r3.z * 6.2831853 * enableRotation) + r3.xy * 11.0);
    let lin = c1 * lat.w.x + c2 * lat.w.y + c3 * lat.w.z;
    if (histogramPreserve > 0.5) {
      let varScale = inverseSqrt(max(dot(lat.w, lat.w), 1e-5));
      albedoSample = clamp(vec3<f32>(0.5) + (lin - vec3<f32>(0.5)) * varScale, vec3<f32>(0.0), vec3<f32>(1.0));
    } else {
      albedoSample = lin;
    }
  }

  let baseAlbedo = clamp(albedoSample * aura.u_baseColor, vec3<f32>(0.0), vec3<f32>(2.0));
  let L = normalize(vec3<f32>(0.48, 0.78, 0.40));
  let H = normalize(L + V);
  let ndotl = max(dot(N, L), 0.0);
  let ndotv = clamp(dot(N, V), 0.0, 1.0);
  let specPow = mix(180.0, 6.0, roughness * roughness);
  let f0 = mix(vec3<f32>(0.04), baseAlbedo, metallic);
  let F = f0 + (vec3<f32>(1.0) - f0) * pow(max(1.0 - ndotv, 1e-5), 5.0);
  let spec = pow(max(dot(N, H), 0.0), specPow) * (0.18 + (1.0 - roughness) * 0.9);
  let hemi = mix(vec3<f32>(0.10, 0.11, 0.13), vec3<f32>(0.42, 0.48, 0.56), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  let diffuse = baseAlbedo * (1.0 - metallic) * (hemi + vec3<f32>(1.0, 0.95, 0.88) * ndotl * 0.95);
  let color = diffuse + F * spec + F * hemi * (1.0 - roughness) * 0.55;
  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;

export function createHexTilingShaderSpec(options: HexTilingShaderOptions = {}): HexSpomShaderSpec {
  const scale = assertPositiveFinite("createHexTilingShaderSpec", "scale", options.scale ?? 4.0);
  const blend = options.blend ?? 0.35;
  assertFiniteNumber("createHexTilingShaderSpec", "blend", blend);
  if (blend <= 0 || blend > 1) {
    throw new RangeError(`createHexTilingShaderSpec: "blend" must be in (0, 1] (got ${blend}).`);
  }
  const rotation = options.rotation ?? true;
  const histogramPreserve = options.histogramPreserve ?? true;
  const seed = options.seed ?? 0;
  assertFiniteNumber("createHexTilingShaderSpec", "seed", seed);

  const roughness = options.roughness ?? 0.72;
  assertFiniteNumber("createHexTilingShaderSpec", "roughness", roughness);
  if (roughness < 0 || roughness > 1) {
    throw new RangeError(`createHexTilingShaderSpec: "roughness" must be in [0, 1] (got ${roughness}).`);
  }
  const metallic = options.metallic ?? 0.0;
  assertFiniteNumber("createHexTilingShaderSpec", "metallic", metallic);
  if (metallic < 0 || metallic > 1) {
    throw new RangeError(`createHexTilingShaderSpec: "metallic" must be in [0, 1] (got ${metallic}).`);
  }
  const clampedRoughness = Math.max(0.04, roughness);
  const baseColor = parseColorLinear("createHexTilingShaderSpec", options.baseColor, [1.0, 1.0, 1.0]);
  const hasTexture = options.texture !== undefined && options.texture !== null;

  const uniforms: Record<string, HexSpomUniformSpec> = Object.freeze({
    u_albedoMap: Object.freeze({ type: "texture2d" as const, value: options.texture ?? null }),
    u_baseColor: Object.freeze({ type: "vec3" as const, value: [...baseColor] }),
    u_hexParams: Object.freeze({
      type: "vec4" as const,
      value: [scale, blend, rotation ? 1 : 0, histogramPreserve ? 1 : 0]
    }),
    u_hexSurface: Object.freeze({
      type: "vec4" as const,
      value: [seed, clampedRoughness, metallic, hasTexture ? 1 : 0]
    })
  });

  const glsl = Object.freeze({ vertex: SHARED_VERTEX_GLSL, fragment: HEX_TILING_FRAGMENT_GLSL });
  return Object.freeze({
    id: "hex-tiling",
    glsl,
    standaloneGlsl: buildStandaloneGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: SHARED_VERTEX_WGSL, fragment: HEX_TILING_FRAGMENT_WGSL }),
    uniforms,
    metadata: Object.freeze({
      scale,
      blend,
      blendExponent: Number(blendExponentFromSoftness(blend).toFixed(4)),
      rotation,
      histogramPreserve,
      seed,
      roughness: clampedRoughness,
      metallic,
      hasTexture
    })
  });
}

/* -------------------------------------------------------------------------- */
/* 2. Silhouette Parallax Occlusion Mapping (SPOM)                            */
/* -------------------------------------------------------------------------- */

export const SPOM_MIN_DEPTH = 0.001;
export const SPOM_MAX_DEPTH = 0.35;
export const SPOM_MIN_STEPS = 4;
export const SPOM_MAX_STEPS = 64;
export const SPOM_MAX_REFINEMENT_STEPS = 8;

export function normalizeSilhouetteReliefOptions(
  options: SilhouetteReliefOptions = {}
): NormalizedSilhouetteReliefOptions {
  const rawDepth = options.depth ?? 0.06;
  assertNonNegativeFinite("createSilhouetteReliefShaderSpec", "depth", rawDepth);
  const depth = Math.min(SPOM_MAX_DEPTH, Math.max(SPOM_MIN_DEPTH, rawDepth));

  const rawSteps = options.steps ?? 24;
  assertPositiveFinite("createSilhouetteReliefShaderSpec", "steps", rawSteps);
  const steps = Math.min(SPOM_MAX_STEPS, Math.max(SPOM_MIN_STEPS, Math.round(rawSteps)));

  const rawRefine = options.refinementSteps ?? 5;
  assertNonNegativeFinite("createSilhouetteReliefShaderSpec", "refinementSteps", rawRefine);
  const refinementSteps = Math.min(SPOM_MAX_REFINEMENT_STEPS, Math.round(rawRefine));

  const tileScale = assertPositiveFinite(
    "createSilhouetteReliefShaderSpec",
    "tileScale",
    options.tileScale ?? 4.0
  );

  const roughness = options.roughness ?? 0.62;
  assertFiniteNumber("createSilhouetteReliefShaderSpec", "roughness", roughness);
  if (roughness < 0 || roughness > 1) {
    throw new RangeError(`createSilhouetteReliefShaderSpec: "roughness" must be in [0, 1] (got ${roughness}).`);
  }

  const bounds = options.uvBounds ?? [0, 0, 1, 1];
  if (!Array.isArray(bounds) || bounds.length !== 4 || !bounds.every((n) => typeof n === "number" && Number.isFinite(n))) {
    throw new RangeError("createSilhouetteReliefShaderSpec: uvBounds must be [minU, minV, maxU, maxV].");
  }
  const minU = Math.min(bounds[0], bounds[2]);
  const minV = Math.min(bounds[1], bounds[3]);
  const maxU = Math.max(bounds[0], bounds[2]);
  const maxV = Math.max(bounds[1], bounds[3]);
  if (maxU <= minU || maxV <= minV) {
    throw new RangeError("createSilhouetteReliefShaderSpec: uvBounds must enclose a positive area.");
  }

  const baseColor = parseColorLinear("createSilhouetteReliefShaderSpec", options.baseColor, [0.33, 0.21, 0.14]);
  return Object.freeze({
    depth,
    steps,
    refinementSteps,
    clipSilhouette: options.clipSilhouette ?? true,
    uvBounds: Object.freeze([minU, minV, maxU, maxV] as const),
    tileScale,
    selfShadow: options.selfShadow ?? true,
    roughness: Math.max(0.04, roughness),
    baseColor,
    hasHeightMap: options.heightMap !== undefined && options.heightMap !== null,
    hasAlbedoMap: options.albedoMap !== undefined && options.albedoMap !== null
  });
}

/**
 * CPU reference Silhouette POM raymarcher with binary refinement and UV-exit
 * silhouette clipping, matching the GPU GLSL/WGSL algorithm.
 */
export function evaluateSilhouettePomRay(
  uv: readonly [number, number],
  viewTangent: readonly [number, number, number],
  heightFn: (u: number, v: number) => number,
  options: SilhouetteReliefOptions = {}
): SilhouettePomRayResult {
  assertFiniteNumber("evaluateSilhouettePomRay", "uv[0]", uv[0]);
  assertFiniteNumber("evaluateSilhouettePomRay", "uv[1]", uv[1]);
  assertFiniteNumber("evaluateSilhouettePomRay", "viewTangent[0]", viewTangent[0]);
  assertFiniteNumber("evaluateSilhouettePomRay", "viewTangent[1]", viewTangent[1]);
  assertFiniteNumber("evaluateSilhouettePomRay", "viewTangent[2]", viewTangent[2]);

  const norm = normalizeSilhouetteReliefOptions(options);
  const vLen = Math.hypot(viewTangent[0], viewTangent[1], viewTangent[2]);
  if (vLen <= 1e-8) {
    throw new RangeError("evaluateSilhouettePomRay: viewTangent must be non-zero.");
  }
  const vx = viewTangent[0] / vLen;
  const vy = viewTangent[1] / vLen;
  const vz = Math.max(Math.abs(viewTangent[2] / vLen), 0.12);

  const numLayers = norm.steps;
  const layerDepthStep = 1.0 / numLayers;
  const pX = (vx / vz) * norm.depth;
  const pY = (vy / vz) * norm.depth;
  const deltaU = pX / numLayers;
  const deltaV = pY / numLayers;

  let curU = uv[0];
  let curV = uv[1];
  let curLayerDepth = 0.0;
  let curHeight = Math.min(1, Math.max(0, heightFn(curU, curV)));
  let stepsExecuted = 0;

  // Linear march from surface (depth 0 = crest 1.0) down toward floor (depth 1 = height 0.0)
  while (curLayerDepth < 1.0 - curHeight && stepsExecuted < numLayers) {
    curU -= deltaU;
    curV -= deltaV;
    curLayerDepth += layerDepthStep;
    curHeight = Math.min(1, Math.max(0, heightFn(curU, curV)));
    stepsExecuted += 1;
  }

  // Binary search refinement bracketed around crossing interval
  let stepU = deltaU * 0.5;
  let stepV = deltaV * 0.5;
  let stepDepth = layerDepthStep * 0.5;
  for (let r = 0; r < norm.refinementSteps; r += 1) {
    if (curLayerDepth > 1.0 - curHeight) {
      curU += stepU;
      curV += stepV;
      curLayerDepth -= stepDepth;
    } else {
      curU -= stepU;
      curV -= stepV;
      curLayerDepth += stepDepth;
    }
    curHeight = Math.min(1, Math.max(0, heightFn(curU, curV)));
    stepU *= 0.5;
    stepV *= 0.5;
    stepDepth *= 0.5;
  }

  const [minU, minV, maxU, maxV] = norm.uvBounds;
  const outOfBounds = curU < minU || curU > maxU || curV < minV || curV > maxV;
  const clipped = norm.clipSilhouette && outOfBounds;

  return Object.freeze({
    uv: Object.freeze([curU, curV] as const),
    height: curHeight,
    layerDepth: Math.min(1, Math.max(0, curLayerDepth)),
    clipped,
    stepsExecuted
  });
}

export const SILHOUETTE_POM_GLSL_CHUNK = /* glsl */ `
float spomProceduralBrickHeight(vec2 uv, float tileScale) {
  vec2 g = uv * vec2(tileScale, tileScale * 2.0);
  float row = floor(g.y);
  g.x += mod(row, 2.0) * 0.5;
  vec2 f = fract(g);
  vec2 edgeDist = min(f, 1.0 - f);
  float mortarX = smoothstep(0.025, 0.085, edgeDist.x);
  float mortarY = smoothstep(0.045, 0.13, edgeDist.y);
  float brickCrown = mortarX * mortarY;
  vec2 cell = floor(g);
  float varH = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
  float micro = sin(uv.x * tileScale * 23.0 + varH * 6.2831) * cos(uv.y * tileScale * 19.0) * 0.05;
  return clamp(brickCrown * (0.76 + 0.18 * varH + micro) + 0.06, 0.0, 1.0);
}

float spomSampleHeight(
  sampler2D heightTex,
  vec2 uv,
  vec2 ddx,
  vec2 ddy,
  float hasHeightMap,
  float tileScale
) {
  if (hasHeightMap > 0.5) {
    return clamp(textureGrad(heightTex, uv, ddx, ddy).r, 0.0, 1.0);
  }
  return spomProceduralBrickHeight(uv, tileScale);
}

vec3 spomRaymarch(
  sampler2D heightTex,
  vec2 uv,
  vec3 viewTS,
  vec2 ddx,
  vec2 ddy,
  float depth,
  float stepsFloat,
  float refineStepsFloat,
  float hasHeightMap,
  float tileScale
) {
  float numLayers = clamp(mix(stepsFloat, max(4.0, stepsFloat * 0.5), abs(viewTS.z)), 4.0, 64.0);
  float layerDepthStep = 1.0 / numLayers;
  vec2 P = (viewTS.xy / max(abs(viewTS.z), 0.12)) * depth;
  vec2 deltaUv = P / numLayers;

  vec2 curUv = uv;
  float curLayerDepth = 0.0;
  float curHeight = spomSampleHeight(heightTex, curUv, ddx, ddy, hasHeightMap, tileScale);

  for (int i = 0; i < 64; i++) {
    if (float(i) >= numLayers || curLayerDepth >= (1.0 - curHeight)) {
      break;
    }
    curUv -= deltaUv;
    curLayerDepth += layerDepthStep;
    curHeight = spomSampleHeight(heightTex, curUv, ddx, ddy, hasHeightMap, tileScale);
  }

  vec2 stepUv = deltaUv * 0.5;
  float stepDepth = layerDepthStep * 0.5;
  for (int r = 0; r < 8; r++) {
    if (float(r) >= refineStepsFloat) {
      break;
    }
    if (curLayerDepth > (1.0 - curHeight)) {
      curUv += stepUv;
      curLayerDepth -= stepDepth;
    } else {
      curUv -= stepUv;
      curLayerDepth += stepDepth;
    }
    curHeight = spomSampleHeight(heightTex, curUv, ddx, ddy, hasHeightMap, tileScale);
    stepUv *= 0.5;
    stepDepth *= 0.5;
  }

  return vec3(curUv, curHeight);
}
`;

export const SILHOUETTE_POM_WGSL_CHUNK = /* wgsl */ `
fn spomProceduralBrickHeight(uv: vec2<f32>, tileScale: f32) -> f32 {
  var g = uv * vec2<f32>(tileScale, tileScale * 2.0);
  let row = floor(g.y);
  g.x = g.x + (row - 2.0 * floor(row * 0.5)) * 0.5;
  let f = fract(g);
  let edgeDist = min(f, vec2<f32>(1.0) - f);
  let mortarX = smoothstep(0.025, 0.085, edgeDist.x);
  let mortarY = smoothstep(0.045, 0.13, edgeDist.y);
  let brickCrown = mortarX * mortarY;
  let cell = floor(g);
  let varH = fract(sin(dot(cell, vec2<f32>(127.1, 311.7))) * 43758.5453);
  let micro = sin(uv.x * tileScale * 23.0 + varH * 6.2831) * cos(uv.y * tileScale * 19.0) * 0.05;
  return clamp(brickCrown * (0.76 + 0.18 * varH + micro) + 0.06, 0.0, 1.0);
}

fn spomSampleHeight(
  heightTex: texture_2d<f32>,
  heightSamp: sampler,
  uv: vec2<f32>,
  ddx: vec2<f32>,
  ddy: vec2<f32>,
  hasHeightMap: f32,
  tileScale: f32
) -> f32 {
  let texH = clamp(textureSampleGrad(heightTex, heightSamp, uv, ddx, ddy).r, 0.0, 1.0);
  let procH = spomProceduralBrickHeight(uv, tileScale);
  return select(procH, texH, hasHeightMap > 0.5);
}

fn spomRaymarch(
  heightTex: texture_2d<f32>,
  heightSamp: sampler,
  uv: vec2<f32>,
  viewTS: vec3<f32>,
  ddx: vec2<f32>,
  ddy: vec2<f32>,
  depth: f32,
  stepsFloat: f32,
  refineStepsFloat: f32,
  hasHeightMap: f32,
  tileScale: f32
) -> vec3<f32> {
  let numLayers = clamp(mix(stepsFloat, max(4.0, stepsFloat * 0.5), abs(viewTS.z)), 4.0, 64.0);
  let layerDepthStep = 1.0 / numLayers;
  let P = (viewTS.xy / max(abs(viewTS.z), 0.12)) * depth;
  let deltaUv = P / numLayers;

  var curUv = uv;
  var curLayerDepth = 0.0;
  var curHeight = spomSampleHeight(heightTex, heightSamp, curUv, ddx, ddy, hasHeightMap, tileScale);

  for (var i = 0; i < 64; i = i + 1) {
    if (f32(i) >= numLayers || curLayerDepth >= (1.0 - curHeight)) {
      break;
    }
    curUv = curUv - deltaUv;
    curLayerDepth = curLayerDepth + layerDepthStep;
    curHeight = spomSampleHeight(heightTex, heightSamp, curUv, ddx, ddy, hasHeightMap, tileScale);
  }

  var stepUv = deltaUv * 0.5;
  var stepDepth = layerDepthStep * 0.5;
  for (var r = 0; r < 8; r = r + 1) {
    if (f32(r) >= refineStepsFloat) {
      break;
    }
    if (curLayerDepth > (1.0 - curHeight)) {
      curUv = curUv + stepUv;
      curLayerDepth = curLayerDepth - stepDepth;
    } else {
      curUv = curUv - stepUv;
      curLayerDepth = curLayerDepth + stepDepth;
    }
    curHeight = spomSampleHeight(heightTex, heightSamp, curUv, ddx, ddy, hasHeightMap, tileScale);
    stepUv = stepUv * 0.5;
    stepDepth = stepDepth * 0.5;
  }

  return vec3<f32>(curUv, curHeight);
}
`;

const SILHOUETTE_POM_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

${SILHOUETTE_POM_GLSL_CHUNK}

mat3 spomCotangentFrame(vec3 N, vec3 p, vec2 uv) {
  vec3 dp1 = dFdx(p);
  vec3 dp2 = dFdy(p);
  vec2 duv1 = dFdx(uv);
  vec2 duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, N);
  vec3 dp1perp = cross(N, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float invmax = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-8);
  return mat3(T * invmax, B * invmax, N);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec2 ddx = dFdx(vUv);
  vec2 ddy = dFdy(vUv);

  float depth = u_spomParams.x;
  float stepsFloat = u_spomParams.y;
  float refineFloat = u_spomParams.z;
  float clipSilhouette = u_spomParams.w;
  float tileScale = u_spomExtra.x;
  float selfShadowOn = u_spomExtra.y;
  float roughness = u_spomExtra.z;
  float mapFlags = u_spomExtra.w;
  float hasHeightMap = floor(mapFlags * 0.5);
  float hasAlbedoMap = mod(mapFlags, 2.0);

  mat3 TBN = spomCotangentFrame(N, vWorldPos, vUv);
  vec3 viewTS = normalize(vec3(dot(V, TBN[0]), dot(V, TBN[1]), dot(V, N)));

  vec3 res = spomRaymarch(
    u_heightMap,
    vUv,
    viewTS,
    ddx,
    ddy,
    depth,
    stepsFloat,
    refineFloat,
    hasHeightMap,
    tileScale
  );
  vec2 displacedUv = res.xy;
  float height = res.z;

  if (clipSilhouette > 0.5) {
    if (
      displacedUv.x < u_uvBounds.x ||
      displacedUv.x > u_uvBounds.z ||
      displacedUv.y < u_uvBounds.y ||
      displacedUv.y > u_uvBounds.w
    ) {
      discard;
    }
  }

  float eps = 0.0025;
  float hL = spomSampleHeight(u_heightMap, displacedUv - vec2(eps, 0.0), ddx, ddy, hasHeightMap, tileScale);
  float hR = spomSampleHeight(u_heightMap, displacedUv + vec2(eps, 0.0), ddx, ddy, hasHeightMap, tileScale);
  float hD = spomSampleHeight(u_heightMap, displacedUv - vec2(0.0, eps), ddx, ddy, hasHeightMap, tileScale);
  float hU = spomSampleHeight(u_heightMap, displacedUv + vec2(0.0, eps), ddx, ddy, hasHeightMap, tileScale);
  vec3 nTS = normalize(vec3((hL - hR) * depth * 18.0, (hD - hU) * depth * 18.0, 1.0));
  vec3 shadedN = normalize(TBN * nTS);

  vec3 L = normalize(vec3(0.52, 0.74, 0.43));
  vec3 lightTS = normalize(vec3(dot(L, TBN[0]), dot(L, TBN[1]), max(dot(L, N), 0.12)));

  float shadow = 1.0;
  if (selfShadowOn > 0.5 && dot(N, L) > 0.02) {
    vec2 sDelta = (lightTS.xy / max(lightTS.z, 0.15)) * depth / 8.0;
    float sLayer = 1.0 - height;
    float occ = 0.0;
    for (int s = 1; s <= 8; s++) {
      sLayer -= (1.0 - height) / 8.0;
      float sh = spomSampleHeight(u_heightMap, displacedUv + sDelta * float(s), ddx, ddy, hasHeightMap, tileScale);
      float diff = (1.0 - sLayer) - sh;
      occ = max(occ, clamp(-diff * 3.5, 0.0, 1.0) * (1.0 - float(s) / 9.0));
    }
    shadow = 1.0 - clamp(occ, 0.0, 0.85);
  }

  vec3 albedo = u_baseColor;
  if (hasAlbedoMap > 0.5) {
    albedo *= textureGrad(u_albedoMap, displacedUv, ddx, ddy).rgb;
  } else {
    float mortarMask = 1.0 - smoothstep(0.18, 0.45, height);
    albedo = mix(albedo * (0.85 + 0.25 * height), vec3(0.24, 0.23, 0.21), mortarMask * 0.72);
  }

  vec3 H = normalize(L + V);
  float ndotl = max(dot(shadedN, L), 0.0);
  float ndotv = clamp(dot(shadedN, V), 0.0, 1.0);
  float ao = 0.42 + 0.58 * height;
  float specPow = mix(140.0, 8.0, roughness * roughness);
  float fresnel = 0.04 + 0.96 * pow(max(1.0 - ndotv, 1e-5), 5.0);
  float spec = pow(max(dot(shadedN, H), 0.0), specPow) * fresnel * (1.1 - roughness * 0.7);
  vec3 hemi = mix(vec3(0.09, 0.10, 0.12), vec3(0.38, 0.43, 0.50), clamp(shadedN.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 color = albedo * (hemi * ao + vec3(1.0, 0.94, 0.86) * ndotl * shadow * 1.05) + vec3(spec) * shadow;
  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;

const SILHOUETTE_POM_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct HexSpomVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

${SILHOUETTE_POM_WGSL_CHUNK}

fn spomCotangentFrame(N: vec3<f32>, p: vec3<f32>, uv: vec2<f32>) -> mat3x3<f32> {
  let dp1 = dpdx(p);
  let dp2 = dpdy(p);
  let duv1 = dpdx(uv);
  let duv2 = dpdy(uv);
  let dp2perp = cross(dp2, N);
  let dp1perp = cross(N, dp1);
  let T = dp2perp * duv1.x + dp1perp * duv2.x;
  let B = dp2perp * duv1.y + dp1perp * duv2.y;
  let invmax = inverseSqrt(max(dot(T, T), dot(B, B)) + 1e-8);
  return mat3x3<f32>(T * invmax, B * invmax, N);
}

@fragment fn fs_main(input: HexSpomVertexOutput) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let ddx = dpdx(input.vUv);
  let ddy = dpdy(input.vUv);

  let depth = aura.u_spomParams.x;
  let stepsFloat = aura.u_spomParams.y;
  let refineFloat = aura.u_spomParams.z;
  let clipSilhouette = aura.u_spomParams.w;
  let tileScale = aura.u_spomExtra.x;
  let selfShadowOn = aura.u_spomExtra.y;
  let roughness = aura.u_spomExtra.z;
  let mapFlags = aura.u_spomExtra.w;
  let hasHeightMap = floor(mapFlags * 0.5);
  let hasAlbedoMap = mapFlags - 2.0 * hasHeightMap;

  let TBN = spomCotangentFrame(N, input.vWorldPos, input.vUv);
  let viewTS = normalize(vec3<f32>(dot(V, TBN[0]), dot(V, TBN[1]), dot(V, N)));

  let res = spomRaymarch(
    u_heightMapTexture,
    u_heightMapSampler,
    input.vUv,
    viewTS,
    ddx,
    ddy,
    depth,
    stepsFloat,
    refineFloat,
    hasHeightMap,
    tileScale
  );
  let displacedUv = res.xy;
  let height = res.z;

  if (clipSilhouette > 0.5) {
    if (
      displacedUv.x < aura.u_uvBounds.x ||
      displacedUv.x > aura.u_uvBounds.z ||
      displacedUv.y < aura.u_uvBounds.y ||
      displacedUv.y > aura.u_uvBounds.w
    ) {
      discard;
    }
  }

  let eps = 0.0025;
  let hL = spomSampleHeight(u_heightMapTexture, u_heightMapSampler, displacedUv - vec2<f32>(eps, 0.0), ddx, ddy, hasHeightMap, tileScale);
  let hR = spomSampleHeight(u_heightMapTexture, u_heightMapSampler, displacedUv + vec2<f32>(eps, 0.0), ddx, ddy, hasHeightMap, tileScale);
  let hD = spomSampleHeight(u_heightMapTexture, u_heightMapSampler, displacedUv - vec2<f32>(0.0, eps), ddx, ddy, hasHeightMap, tileScale);
  let hU = spomSampleHeight(u_heightMapTexture, u_heightMapSampler, displacedUv + vec2<f32>(0.0, eps), ddx, ddy, hasHeightMap, tileScale);
  let nTS = normalize(vec3<f32>((hL - hR) * depth * 18.0, (hD - hU) * depth * 18.0, 1.0));
  let shadedN = normalize(TBN * nTS);

  let L = normalize(vec3<f32>(0.52, 0.74, 0.43));
  let lightTS = normalize(vec3<f32>(dot(L, TBN[0]), dot(L, TBN[1]), max(dot(L, N), 0.12)));

  var shadow = 1.0;
  if (selfShadowOn > 0.5 && dot(N, L) > 0.02) {
    let sDelta = (lightTS.xy / max(lightTS.z, 0.15)) * depth / 8.0;
    var sLayer = 1.0 - height;
    var occ = 0.0;
    for (var s = 1; s <= 8; s = s + 1) {
      sLayer = sLayer - (1.0 - height) / 8.0;
      let sh = spomSampleHeight(u_heightMapTexture, u_heightMapSampler, displacedUv + sDelta * f32(s), ddx, ddy, hasHeightMap, tileScale);
      let diff = (1.0 - sLayer) - sh;
      occ = max(occ, clamp(-diff * 3.5, 0.0, 1.0) * (1.0 - f32(s) / 9.0));
    }
    shadow = 1.0 - clamp(occ, 0.0, 0.85);
  }

  let texAlbedo = textureSampleGrad(u_albedoMapTexture, u_albedoMapSampler, displacedUv, ddx, ddy).rgb;
  let mortarMask = 1.0 - smoothstep(0.18, 0.45, height);
  let procAlbedo = mix(aura.u_baseColor * (0.85 + 0.25 * height), vec3<f32>(0.24, 0.23, 0.21), mortarMask * 0.72);
  let albedo = select(procAlbedo, aura.u_baseColor * texAlbedo, hasAlbedoMap > 0.5);

  let H = normalize(L + V);
  let ndotl = max(dot(shadedN, L), 0.0);
  let ndotv = clamp(dot(shadedN, V), 0.0, 1.0);
  let ao = 0.42 + 0.58 * height;
  let specPow = mix(140.0, 8.0, roughness * roughness);
  let fresnel = 0.04 + 0.96 * pow(max(1.0 - ndotv, 1e-5), 5.0);
  let spec = pow(max(dot(shadedN, H), 0.0), specPow) * fresnel * (1.1 - roughness * 0.7);
  let hemi = mix(vec3<f32>(0.09, 0.10, 0.12), vec3<f32>(0.38, 0.43, 0.50), clamp(shadedN.y * 0.5 + 0.5, 0.0, 1.0));
  let color = albedo * (hemi * ao + vec3<f32>(1.0, 0.94, 0.86) * ndotl * shadow * 1.05) + vec3<f32>(spec) * shadow;
  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;

export function createSilhouetteReliefShaderSpec(
  options: SilhouetteReliefOptions = {}
): HexSpomShaderSpec {
  const norm = normalizeSilhouetteReliefOptions(options);
  const mapFlags = (norm.hasHeightMap ? 2 : 0) + (norm.hasAlbedoMap ? 1 : 0);

  const uniforms: Record<string, HexSpomUniformSpec> = Object.freeze({
    u_heightMap: Object.freeze({ type: "texture2d" as const, value: options.heightMap ?? null }),
    u_albedoMap: Object.freeze({ type: "texture2d" as const, value: options.albedoMap ?? null }),
    u_baseColor: Object.freeze({ type: "vec3" as const, value: [...norm.baseColor] }),
    u_spomParams: Object.freeze({
      type: "vec4" as const,
      value: [norm.depth, norm.steps, norm.refinementSteps, norm.clipSilhouette ? 1 : 0]
    }),
    u_spomExtra: Object.freeze({
      type: "vec4" as const,
      value: [norm.tileScale, norm.selfShadow ? 1 : 0, norm.roughness, mapFlags]
    }),
    u_uvBounds: Object.freeze({ type: "vec4" as const, value: [...norm.uvBounds] })
  });

  const glsl = Object.freeze({ vertex: SHARED_VERTEX_GLSL, fragment: SILHOUETTE_POM_FRAGMENT_GLSL });
  return Object.freeze({
    id: "silhouette-relief",
    glsl,
    standaloneGlsl: buildStandaloneGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: SHARED_VERTEX_WGSL, fragment: SILHOUETTE_POM_FRAGMENT_WGSL }),
    uniforms,
    metadata: Object.freeze({
      depth: norm.depth,
      steps: norm.steps,
      refinementSteps: norm.refinementSteps,
      clipSilhouette: norm.clipSilhouette,
      uvBounds: norm.uvBounds,
      tileScale: norm.tileScale,
      selfShadow: norm.selfShadow,
      roughness: norm.roughness,
      hasHeightMap: norm.hasHeightMap,
      hasAlbedoMap: norm.hasAlbedoMap
    })
  });
}
