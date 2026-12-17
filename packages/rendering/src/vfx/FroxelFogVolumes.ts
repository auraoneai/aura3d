/**
 * Aura3D 6.4.0 — WebGPU 3-Pass `160×90×64` Compute Froxel Volumetric Fog Volumes
 * & WebGL2 Analytical Fresnel Volume Fallback (WP-15).
 *
 * Integrates seamlessly with Aura3D's `atmosphere/FogVolumes.ts` and `atmosphere/VolumetricFogPass.ts`
 * exponential-Z slicing convention (`zk = near * (far / near)^(slice / depthSlices)`), extending it with:
 * - Native 3-pass WebGPU compute froxel shaders (`FROXEL_INJECT_WGSL`, `FROXEL_ACCUMULATE_WGSL`, `FROXEL_APPLY_WGSL`)
 * - Localized `"box" | "ellipsoid" | "cone"` mist pockets and shadowed spotlight cones
 * - Physically normalized Henyey-Greenstein phase scattering & Halton temporal reprojection jitter
 * - Honest WebGL2 GLSL ES 3.00 analytical Fresnel volume fallback (`FROXEL_FALLBACK_GLSL`)
 *
 * Zero top-level side effects, pure Aura3D runtime, zero silent no-ops.
 */

import {
  rayBoxSegment,
  rayEllipsoidSegment,
  type Prd07FogVolume
} from "../atmosphere/FogVolumes.js";
import type { FroxelGridSpec } from "../atmosphere/VolumetricFogPass.js";

export type FroxelVec3 = readonly [number, number, number];
type Vec3Tuple = FroxelVec3;

/* ========================================================================= */
/* 1. Grid Defaults, Validation & Exponential-Z Frustum Slicing Math         */
/* ========================================================================= */

export const FROXEL_DEFAULT_WIDTH = 160;
export const FROXEL_DEFAULT_HEIGHT = 90;
export const FROXEL_DEFAULT_DEPTH = 64;
export const FROXEL_DEFAULT_NEAR = 0.5;
export const FROXEL_DEFAULT_FAR = 96.0;
export const FROXEL_MAX_VOLUMES = 32;
export const FROXEL_MAX_SPOT_LIGHTS = 16;

export type FroxelFogShape = "box" | "ellipsoid" | "cone";

export const FROXEL_FOG_SHAPES: readonly FroxelFogShape[] = [
  "box",
  "ellipsoid",
  "cone"
] as const;

const SHAPE_TO_CODE: Readonly<Record<FroxelFogShape, number>> = Object.freeze({
  box: 0,
  ellipsoid: 1,
  cone: 2
});

export interface FroxelGridConfig {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly near: number;
  readonly far: number;
  readonly temporalBlend: number;
  readonly jitterScale: number;
}

export interface FroxelGridConfigOptions {
  readonly width?: number;
  readonly height?: number;
  readonly depth?: number;
  readonly near?: number;
  readonly far?: number;
  readonly temporalBlend?: number;
  readonly jitterScale?: number;
}

export interface FroxelCameraMatrices {
  /** Column-major 4×4 view matrix (world → camera view space, forward = `-Z`). */
  readonly viewMatrix: ArrayLike<number>;
  /** Column-major 4×4 projection matrix (camera view → clip space). */
  readonly projectionMatrix: ArrayLike<number>;
  readonly near: number;
  readonly far: number;
  readonly depthSlices?: number;
}

export interface FroxelUvz {
  /** Horizontal frustum coordinate in `[0, 1]` (left → right). */
  readonly u: number;
  /** Vertical frustum coordinate in `[0, 1]` (bottom → top). */
  readonly v: number;
  /** Normalized exponential depth coordinate in `[0, 1]` (`slice / depthSlices`). */
  readonly z: number;
  /** Continuous froxel depth slice index in `[0, depthSlices]`. */
  readonly slice: number;
  /** Positive camera-forward view-space depth along `-Z`. */
  readonly viewDepth: number;
  /** True when inside `[0,1]×[0,1]×[near,far]`. */
  readonly inFrustum: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function assertFinite(v: number, label: string): void {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new RangeError(`${label} must be a finite number, got ${String(v)}.`);
  }
}

function assertPositiveFinite(v: number, label: string): void {
  assertFinite(v, label);
  if (v <= 0) {
    throw new RangeError(`${label} must be positive and finite, got ${v}.`);
  }
}

function assertNonNegativeFinite(v: number, label: string): void {
  assertFinite(v, label);
  if (v < 0) {
    throw new RangeError(`${label} must be non-negative and finite, got ${v}.`);
  }
}

function assertVec3Finite(v: readonly number[], label: string): Vec3Tuple {
  if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === "number" && Number.isFinite(n))) {
    throw new RangeError(`${label} must be a finite [x, y, z] tuple.`);
  }
  return [v[0]!, v[1]!, v[2]!];
}

function normalizeVec3(v: Vec3Tuple, fallback: Vec3Tuple): Vec3Tuple {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len <= 1e-8) return fallback;
  return [v[0] / len, v[1] / len, v[2] / len];
}

/** Validates and constructs a `FroxelGridConfig` (defaulting to `160×90×64`). */
export function createFroxelGridConfig(options: FroxelGridConfigOptions = {}): FroxelGridConfig {
  const width = options.width ?? FROXEL_DEFAULT_WIDTH;
  const height = options.height ?? FROXEL_DEFAULT_HEIGHT;
  const depth = options.depth ?? FROXEL_DEFAULT_DEPTH;
  const near = options.near ?? FROXEL_DEFAULT_NEAR;
  const far = options.far ?? FROXEL_DEFAULT_FAR;
  const temporalBlend = options.temporalBlend ?? 0.85;
  const jitterScale = options.jitterScale ?? 1.0;

  if (!Number.isInteger(width) || width < 16 || width > 512) {
    throw new RangeError(`createFroxelGridConfig width must be an integer in [16, 512], got ${width}.`);
  }
  if (!Number.isInteger(height) || height < 16 || height > 512) {
    throw new RangeError(`createFroxelGridConfig height must be an integer in [16, 512], got ${height}.`);
  }
  if (!Number.isInteger(depth) || depth < 8 || depth > 256) {
    throw new RangeError(`createFroxelGridConfig depth must be an integer in [8, 256], got ${depth}.`);
  }
  assertPositiveFinite(near, "createFroxelGridConfig near");
  assertPositiveFinite(far, "createFroxelGridConfig far");
  if (far <= near) {
    throw new RangeError(`createFroxelGridConfig far (${far}) must exceed near (${near}).`);
  }
  assertFinite(temporalBlend, "createFroxelGridConfig temporalBlend");
  if (temporalBlend < 0 || temporalBlend > 0.98) {
    throw new RangeError(`createFroxelGridConfig temporalBlend must be in [0, 0.98], got ${temporalBlend}.`);
  }
  assertFinite(jitterScale, "createFroxelGridConfig jitterScale");
  if (jitterScale < 0 || jitterScale > 1) {
    throw new RangeError(`createFroxelGridConfig jitterScale must be in [0, 1], got ${jitterScale}.`);
  }

  return Object.freeze({ width, height, depth, near, far, temporalBlend, jitterScale });
}

/** Converts a `FroxelGridConfig` into Aura3D's `atmosphere/VolumetricFogPass.ts` `FroxelGridSpec` atlas layout. */
export function toVolumetricFogPassGridSpec(config: FroxelGridConfig): FroxelGridSpec {
  const tilesX = Math.max(1, Math.ceil(Math.sqrt(config.depth)));
  const tilesY = Math.ceil(config.depth / tilesX);
  return {
    tileWidth: config.width,
    tileHeight: config.height,
    slices: config.depth,
    tilesX,
    tilesY,
    atlasWidth: config.width * tilesX,
    atlasHeight: config.height * tilesY,
    near: config.near,
    far: config.far,
    temporal: config.temporalBlend > 0,
    note: null
  };
}

/**
 * Exponential-Z froxel slice index `slice ∈ [0, depthSlices]` → linear view-space depth:
 * `depth = near * (far / near)^(slice / depthSlices)`.
 */
export function froxelSliceToDepth(
  slice: number,
  near: number,
  far: number,
  depthSlices = FROXEL_DEFAULT_DEPTH
): number {
  assertPositiveFinite(near, "froxelSliceToDepth near");
  assertPositiveFinite(far, "froxelSliceToDepth far");
  if (far <= near) {
    throw new RangeError(`froxelSliceToDepth far (${far}) must exceed near (${near}).`);
  }
  if (!Number.isInteger(depthSlices) || depthSlices < 1 || depthSlices > 1024) {
    throw new RangeError(`froxelSliceToDepth depthSlices must be an integer in [1, 1024], got ${depthSlices}.`);
  }
  assertFinite(slice, "froxelSliceToDepth slice");
  if (slice < 0 || slice > depthSlices) {
    throw new RangeError(`froxelSliceToDepth slice (${slice}) must be within [0, ${depthSlices}].`);
  }
  return near * Math.pow(far / near, slice / depthSlices);
}

/**
 * Exact inverse of `froxelSliceToDepth`: linear view-space depth → continuous slice index:
 * `slice = log(viewDepth / near) / log(far / near) * depthSlices`.
 */
export function depthToFroxelSlice(
  viewDepth: number,
  near: number,
  far: number,
  depthSlices = FROXEL_DEFAULT_DEPTH
): number {
  assertPositiveFinite(viewDepth, "depthToFroxelSlice viewDepth");
  assertPositiveFinite(near, "depthToFroxelSlice near");
  assertPositiveFinite(far, "depthToFroxelSlice far");
  if (far <= near) {
    throw new RangeError(`depthToFroxelSlice far (${far}) must exceed near (${near}).`);
  }
  if (!Number.isInteger(depthSlices) || depthSlices < 1 || depthSlices > 1024) {
    throw new RangeError(`depthToFroxelSlice depthSlices must be an integer in [1, 1024], got ${depthSlices}.`);
  }
  return (Math.log(viewDepth / near) / Math.log(far / near)) * depthSlices;
}

function assertMat4(m: ArrayLike<number>, label: string): void {
  if (!m || m.length < 16) {
    throw new RangeError(`${label} must have at least 16 elements.`);
  }
  for (let i = 0; i < 16; i += 1) {
    if (typeof m[i] !== "number" || !Number.isFinite(m[i])) {
      throw new RangeError(`${label}[${i}] must be a finite number.`);
    }
  }
}

function mulMat4Vec4(m: ArrayLike<number>, x: number, y: number, z: number, w: number): readonly [number, number, number, number] {
  return [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]! * w,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]! * w,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]! * w,
    m[3]! * x + m[7]! * y + m[11]! * z + m[15]! * w
  ];
}

function invertMat4(m: ArrayLike<number>): Float32Array {
  const a00 = m[0]!, a01 = m[1]!, a02 = m[2]!, a03 = m[3]!;
  const a10 = m[4]!, a11 = m[5]!, a12 = m[6]!, a13 = m[7]!;
  const a20 = m[8]!, a21 = m[9]!, a22 = m[10]!, a23 = m[11]!;
  const a30 = m[12]!, a31 = m[13]!, a32 = m[14]!, a33 = m[15]!;

  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;

  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (Math.abs(det) < 1e-12) {
    throw new RangeError("Matrix is singular and cannot be inverted for froxel coordinate conversion.");
  }
  const invDet = 1 / det;
  const out = new Float32Array(16);
  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * invDet;
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * invDet;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * invDet;
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * invDet;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * invDet;
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * invDet;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * invDet;
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * invDet;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * invDet;
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * invDet;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * invDet;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * invDet;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * invDet;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * invDet;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * invDet;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * invDet;
  return out;
}

/**
 * Projects a world-space point into exponential-Z froxel `(u, v, z)` frustum coordinates.
 */
export function worldToFroxelUvz(worldPos: Vec3Tuple, camera: FroxelCameraMatrices): FroxelUvz {
  assertVec3Finite(worldPos, "worldToFroxelUvz worldPos");
  assertMat4(camera.viewMatrix, "worldToFroxelUvz viewMatrix");
  assertMat4(camera.projectionMatrix, "worldToFroxelUvz projectionMatrix");
  const depthSlices = camera.depthSlices ?? FROXEL_DEFAULT_DEPTH;
  assertPositiveFinite(camera.near, "worldToFroxelUvz near");
  assertPositiveFinite(camera.far, "worldToFroxelUvz far");
  if (camera.far <= camera.near) {
    throw new RangeError(`worldToFroxelUvz far (${camera.far}) must exceed near (${camera.near}).`);
  }
  if (!Number.isInteger(depthSlices) || depthSlices < 1 || depthSlices > 1024) {
    throw new RangeError(`worldToFroxelUvz depthSlices must be an integer in [1, 1024], got ${depthSlices}.`);
  }

  const [vx, vy, vz, vw] = mulMat4Vec4(camera.viewMatrix, worldPos[0], worldPos[1], worldPos[2], 1);
  const viewDepth = -vz;
  const [cx, cy, , cw] = mulMat4Vec4(camera.projectionMatrix, vx, vy, vz, vw);

  if (viewDepth <= 1e-6 || Math.abs(cw) <= 1e-8) {
    return { u: 0.5, v: 0.5, z: 0, slice: 0, viewDepth, inFrustum: false };
  }

  const u = (cx / cw) * 0.5 + 0.5;
  const v = (cy / cw) * 0.5 + 0.5;
  const rawSlice = depthToFroxelSlice(viewDepth, camera.near, camera.far, depthSlices);
  const z = rawSlice / depthSlices;
  const inFrustum =
    viewDepth >= camera.near &&
    viewDepth <= camera.far &&
    u >= 0 && u <= 1 &&
    v >= 0 && v <= 1;

  return { u, v, z, slice: rawSlice, viewDepth, inFrustum };
}

/**
 * Inverse of `worldToFroxelUvz`: reconstructs world-space position from exponential-Z `(u, v, z)`.
 */
export function froxelUvzToWorld(uvz: Vec3Tuple, camera: FroxelCameraMatrices): Vec3Tuple {
  assertVec3Finite(uvz, "froxelUvzToWorld uvz");
  assertMat4(camera.viewMatrix, "froxelUvzToWorld viewMatrix");
  assertMat4(camera.projectionMatrix, "froxelUvzToWorld projectionMatrix");
  const depthSlices = camera.depthSlices ?? FROXEL_DEFAULT_DEPTH;
  const viewDepth = froxelSliceToDepth(uvz[2] * depthSlices, camera.near, camera.far, depthSlices);

  const ndcX = uvz[0] * 2 - 1;
  const ndcY = uvz[1] * 2 - 1;
  const p0 = camera.projectionMatrix[0]!;
  const p5 = camera.projectionMatrix[5]!;
  const p8 = camera.projectionMatrix[8]!;
  const p9 = camera.projectionMatrix[9]!;
  if (Math.abs(p0) < 1e-8 || Math.abs(p5) < 1e-8) {
    throw new RangeError("froxelUvzToWorld: projectionMatrix has zero diagonal scale.");
  }

  const vx = ((ndcX + p8) * viewDepth) / p0;
  const vy = ((ndcY + p9) * viewDepth) / p5;
  const vz = -viewDepth;

  const invView = invertMat4(camera.viewMatrix);
  const [wx, wy, wz] = mulMat4Vec4(invView, vx, vy, vz, 1);
  return [wx, wy, wz];
}

/* ========================================================================= */
/* 2. Henyey-Greenstein Phase Function & Temporal Halton Jitter              */
/* ========================================================================= */

const INV_FOUR_PI = 1 / (4 * Math.PI);

/**
 * Physically normalized Henyey-Greenstein phase function:
 * `P(cosTheta, g) = (1 - g^2) / (4π * (1 + g^2 - 2g * cosTheta)^(3/2))`.
 *
 * Satisfies `∫_{S^2} P(ω·ω', g) dω = 1`, `P(μ, 0) = 1/(4π)`, and `P(μ, -g) = P(-μ, g)`.
 */
export function henyeyGreensteinPhase(cosTheta: number, g: number): number {
  assertFinite(cosTheta, "henyeyGreensteinPhase cosTheta");
  assertFinite(g, "henyeyGreensteinPhase g");
  if (cosTheta < -1.0001 || cosTheta > 1.0001) {
    throw new RangeError(`henyeyGreensteinPhase cosTheta must be in [-1, 1], got ${cosTheta}.`);
  }
  if (g <= -1 || g >= 1) {
    throw new RangeError(`henyeyGreensteinPhase anisotropy g must be strictly within (-1, 1), got ${g}.`);
  }
  const mu = clamp(cosTheta, -1, 1);
  const g2 = g * g;
  const denom = Math.max(1 + g2 - 2 * g * mu, 1e-8);
  return ((1 - g2) * INV_FOUR_PI) / (denom * Math.sqrt(denom));
}

function halton(index: number, base: number): number {
  let f = 1;
  let r = 0;
  let i = index;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

/**
 * Deterministic low-discrepancy 3D sub-froxel temporal jitter in `[0, 1)^3` using Halton(2, 3, 5).
 * When `scale = 0`, returns the exact cell center `[0.5, 0.5, 0.5]`.
 */
export function computeFroxelTemporalJitter(frameIndex: number, scale = 1.0): Vec3Tuple {
  if (!Number.isInteger(frameIndex) || frameIndex < 0) {
    throw new RangeError(`computeFroxelTemporalJitter frameIndex must be a non-negative integer, got ${frameIndex}.`);
  }
  assertFinite(scale, "computeFroxelTemporalJitter scale");
  if (scale < 0 || scale > 1) {
    throw new RangeError(`computeFroxelTemporalJitter scale must be in [0, 1], got ${scale}.`);
  }
  const seq = (frameIndex % 16) + 1;
  const jx = 0.5 + (halton(seq, 2) - 0.5) * scale;
  const jy = 0.5 + (halton(seq, 3) - 0.5) * scale;
  const jz = 0.5 + (halton(seq, 5) - 0.5) * scale;
  return [jx, jy, jz];
}

/* ========================================================================= */
/* 3. Localized Fog Volumes ("box" | "ellipsoid" | "cone") & Spotlights      */
/* ========================================================================= */

export interface FroxelFogVolumeInput {
  readonly id?: string;
  readonly shape: FroxelFogShape;
  readonly position: Vec3Tuple;
  readonly size: Vec3Tuple;
  readonly direction?: Vec3Tuple;
  readonly coneAngleRad?: number;
  readonly density?: number;
  readonly anisotropy?: number;
  readonly color?: Vec3Tuple;
  readonly noiseSpeed?: number;
  readonly noiseScale?: number;
  readonly noiseStrength?: number;
  readonly edgeSoftness?: number;
  readonly receiveShadows?: boolean;
}

export interface FroxelFogVolumeDescriptor {
  readonly id: string;
  readonly shape: FroxelFogShape;
  readonly position: Vec3Tuple;
  /** Full world extents `[width, height, depth]`. For `"cone"`, `size[1]` is height and `max(size[0], size[2]) * 0.5` is base radius. */
  readonly size: Vec3Tuple;
  readonly halfSize: Vec3Tuple;
  /** Normalized cone axis pointing from apex toward base (default `[0, -1, 0]`). */
  readonly direction: Vec3Tuple;
  readonly coneAngleRad: number;
  readonly density: number;
  readonly anisotropy: number;
  readonly color: Vec3Tuple;
  readonly noiseSpeed: number;
  readonly noiseScale: number;
  readonly noiseStrength: number;
  readonly edgeSoftness: number;
  readonly receiveShadows: boolean;
}

export interface FroxelSpotLightInput {
  readonly position: Vec3Tuple;
  readonly direction: Vec3Tuple;
  readonly color?: Vec3Tuple;
  readonly intensity?: number;
  readonly range?: number;
  readonly innerConeRad?: number;
  readonly outerConeRad?: number;
  readonly castShadow?: boolean;
  readonly shadowAtlasIndex?: number;
}

export interface FroxelSpotLightDescriptor {
  readonly position: Vec3Tuple;
  readonly direction: Vec3Tuple;
  readonly color: Vec3Tuple;
  readonly intensity: number;
  readonly range: number;
  readonly cosInner: number;
  readonly cosOuter: number;
  readonly castShadow: boolean;
  readonly shadowAtlasIndex: number;
}

/** Validates and normalizes a localized froxel fog volume descriptor (`"box" | "ellipsoid" | "cone"`). */
export function normalizeFroxelFogVolume(input: FroxelFogVolumeInput): FroxelFogVolumeDescriptor {
  if (!(input.shape in SHAPE_TO_CODE)) {
    throw new RangeError(
      `normalizeFroxelFogVolume: unsupported shape "${String(input.shape)}". Expected ${FROXEL_FOG_SHAPES.join(" | ")}.`
    );
  }
  const position = assertVec3Finite(input.position, "fogVolume position");
  const size = assertVec3Finite(input.size, "fogVolume size");
  if (size[0] <= 0 || size[1] <= 0 || size[2] <= 0) {
    throw new RangeError(`fogVolume size components must all be positive, got [${size.join(", ")}].`);
  }

  const density = input.density ?? 0.18;
  assertNonNegativeFinite(density, "fogVolume density");
  const anisotropy = input.anisotropy ?? 0.55;
  assertFinite(anisotropy, "fogVolume anisotropy");
  if (anisotropy <= -1 || anisotropy >= 1) {
    throw new RangeError(`fogVolume anisotropy must be strictly within (-1, 1), got ${anisotropy}.`);
  }

  const color = input.color ? assertVec3Finite(input.color, "fogVolume color") : ([0.663, 0.737, 0.812] as const);
  if (color[0] < 0 || color[1] < 0 || color[2] < 0) {
    throw new RangeError("fogVolume color channels must be non-negative linear RGB values.");
  }

  const noiseSpeed = input.noiseSpeed ?? 0.25;
  assertNonNegativeFinite(noiseSpeed, "fogVolume noiseSpeed");
  const noiseScale = input.noiseScale ?? 0.35;
  assertNonNegativeFinite(noiseScale, "fogVolume noiseScale");
  const noiseStrength = input.noiseStrength ?? 0.35;
  assertFinite(noiseStrength, "fogVolume noiseStrength");
  if (noiseStrength < 0 || noiseStrength > 1) {
    throw new RangeError(`fogVolume noiseStrength must be in [0, 1], got ${noiseStrength}.`);
  }
  const edgeSoftness = input.edgeSoftness ?? 0.18;
  assertFinite(edgeSoftness, "fogVolume edgeSoftness");
  if (edgeSoftness < 0.01 || edgeSoftness > 1) {
    throw new RangeError(`fogVolume edgeSoftness must be in [0.01, 1], got ${edgeSoftness}.`);
  }

  const direction = input.direction
    ? normalizeVec3(assertVec3Finite(input.direction, "fogVolume direction"), [0, -1, 0])
    : ([0, -1, 0] as const);

  const halfSize: Vec3Tuple = [size[0] * 0.5, size[1] * 0.5, size[2] * 0.5];
  const derivedAngle = Math.atan2(Math.max(halfSize[0], halfSize[2]), Math.max(size[1], 1e-4));
  const coneAngleRad = input.coneAngleRad ?? derivedAngle;
  assertFinite(coneAngleRad, "fogVolume coneAngleRad");
  if (coneAngleRad <= 0 || coneAngleRad >= Math.PI * 0.495) {
    throw new RangeError(`fogVolume coneAngleRad must be in (0, pi/2), got ${coneAngleRad}.`);
  }

  return Object.freeze({
    id: input.id ?? `fog-${input.shape}`,
    shape: input.shape,
    position,
    size,
    halfSize,
    direction,
    coneAngleRad,
    density,
    anisotropy,
    color,
    noiseSpeed,
    noiseScale,
    noiseStrength,
    edgeSoftness,
    receiveShadows: input.receiveShadows ?? true
  });
}

/** Validates and normalizes a volumetric shadowed spotlight cone descriptor. */
export function normalizeFroxelSpotLight(input: FroxelSpotLightInput): FroxelSpotLightDescriptor {
  const position = assertVec3Finite(input.position, "spotLight position");
  const direction = normalizeVec3(assertVec3Finite(input.direction, "spotLight direction"), [0, -1, 0]);
  const color = input.color ? assertVec3Finite(input.color, "spotLight color") : ([1, 0.96, 0.88] as const);
  const intensity = input.intensity ?? 8.0;
  assertNonNegativeFinite(intensity, "spotLight intensity");
  const range = input.range ?? 24.0;
  assertPositiveFinite(range, "spotLight range");
  const innerConeRad = input.innerConeRad ?? 0.35;
  const outerConeRad = input.outerConeRad ?? 0.6;
  assertFinite(innerConeRad, "spotLight innerConeRad");
  assertFinite(outerConeRad, "spotLight outerConeRad");
  if (innerConeRad < 0 || outerConeRad <= innerConeRad || outerConeRad >= Math.PI * 0.5) {
    throw new RangeError("spotLight requires 0 <= innerConeRad < outerConeRad < pi/2.");
  }
  const shadowAtlasIndex = input.shadowAtlasIndex ?? -1;
  if (!Number.isInteger(shadowAtlasIndex) || shadowAtlasIndex < -1) {
    throw new RangeError(`spotLight shadowAtlasIndex must be an integer >= -1, got ${shadowAtlasIndex}.`);
  }
  return Object.freeze({
    position,
    direction,
    color,
    intensity,
    range,
    cosInner: Math.cos(innerConeRad),
    cosOuter: Math.cos(outerConeRad),
    castShadow: input.castShadow ?? true,
    shadowAtlasIndex
  });
}

/**
 * Analytical ray ∩ finite right circular cone intersection (apex at `apex`, unit axis `axis`,
 * height `height`, base radius `radius`), complementing `rayBoxSegment` and `rayEllipsoidSegment`
 * from `atmosphere/FogVolumes.ts`.
 */
export function rayConeSegment(
  origin: Vec3Tuple,
  dir: Vec3Tuple,
  apex: Vec3Tuple,
  axis: Vec3Tuple,
  height: number,
  radius: number
): readonly [number, number] | null {
  assertPositiveFinite(height, "rayConeSegment height");
  assertPositiveFinite(radius, "rayConeSegment radius");
  const ax = normalizeVec3(axis, [0, -1, 0]);
  const cosTheta = height / Math.hypot(height, radius);
  const cos2 = cosTheta * cosTheta;

  const coX = origin[0] - apex[0];
  const coY = origin[1] - apex[1];
  const coZ = origin[2] - apex[2];

  const dv = dir[0] * ax[0] + dir[1] * ax[1] + dir[2] * ax[2];
  const cov = coX * ax[0] + coY * ax[1] + coZ * ax[2];
  const dd = dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2];
  const dco = dir[0] * coX + dir[1] * coY + dir[2] * coZ;
  const coco = coX * coX + coY * coY + coZ * coZ;

  const A = dv * dv - cos2 * dd;
  const B = 2 * (dv * cov - cos2 * dco);
  const C = cov * cov - cos2 * coco;

  const candidates: number[] = [];
  if (Math.abs(A) > 1e-9) {
    const disc = B * B - 4 * A * C;
    if (disc >= 0) {
      const root = Math.sqrt(disc);
      for (const t of [(-B - root) / (2 * A), (-B + root) / (2 * A)]) {
        const h = cov + t * dv;
        if (h >= -1e-5 && h <= height + 1e-5) candidates.push(t);
      }
    }
  } else if (Math.abs(B) > 1e-9) {
    const t = -C / B;
    const h = cov + t * dv;
    if (h >= -1e-5 && h <= height + 1e-5) candidates.push(t);
  }

  // Base cap disk at `apex + axis * height`.
  if (Math.abs(dv) > 1e-9) {
    const tCap = (height - cov) / dv;
    const px = coX + dir[0] * tCap - ax[0] * height;
    const py = coY + dir[1] * tCap - ax[1] * height;
    const pz = coZ + dir[2] * tCap - ax[2] * height;
    if (px * px + py * py + pz * pz <= radius * radius + 1e-5) {
      candidates.push(tCap);
    }
  }

  if (candidates.length < 2) return null;
  let tMin = Infinity;
  let tMax = -Infinity;
  for (const t of candidates) {
    if (t < tMin) tMin = t;
    if (t > tMax) tMax = t;
  }
  return tMax >= tMin ? [tMin, tMax] : null;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(edge1 - edge0, 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

/** CPU mirror evaluating localized density for `"box"`, `"ellipsoid"`, or `"cone"` volumes. */
export function evaluateFroxelVolumeDensity(
  worldPos: Vec3Tuple,
  volume: FroxelFogVolumeDescriptor,
  timeSeconds = 0
): number {
  if (volume.density <= 0) return 0;
  let edgeMask = 0;

  if (volume.shape === "box") {
    const qx = Math.abs(worldPos[0] - volume.position[0]) / Math.max(volume.halfSize[0], 1e-6);
    const qy = Math.abs(worldPos[1] - volume.position[1]) / Math.max(volume.halfSize[1], 1e-6);
    const qz = Math.abs(worldPos[2] - volume.position[2]) / Math.max(volume.halfSize[2], 1e-6);
    const metric = Math.max(qx, qy, qz);
    if (metric >= 1) return 0;
    edgeMask = 1 - smoothstep(1 - volume.edgeSoftness, 1, metric);
  } else if (volume.shape === "ellipsoid") {
    const qx = (worldPos[0] - volume.position[0]) / Math.max(volume.halfSize[0], 1e-6);
    const qy = (worldPos[1] - volume.position[1]) / Math.max(volume.halfSize[1], 1e-6);
    const qz = (worldPos[2] - volume.position[2]) / Math.max(volume.halfSize[2], 1e-6);
    const metric = qx * qx + qy * qy + qz * qz;
    if (metric >= 1) return 0;
    edgeMask = 1 - smoothstep(1 - volume.edgeSoftness, 1, metric);
  } else {
    // Cone: apex at `position - direction * halfHeight`, base at `position + direction * halfHeight`.
    const height = volume.size[1];
    const halfH = height * 0.5;
    const ax = volume.direction;
    const apexX = volume.position[0] - ax[0] * halfH;
    const apexY = volume.position[1] - ax[1] * halfH;
    const apexZ = volume.position[2] - ax[2] * halfH;
    const rx = worldPos[0] - apexX;
    const ry = worldPos[1] - apexY;
    const rz = worldPos[2] - apexZ;
    const along = rx * ax[0] + ry * ax[1] + rz * ax[2];
    if (along <= 0 || along >= height) return 0;
    const perpX = rx - ax[0] * along;
    const perpY = ry - ax[1] * along;
    const perpZ = rz - ax[2] * along;
    const radialDist = Math.hypot(perpX, perpY, perpZ);
    const maxRadius = Math.max(along * Math.tan(volume.coneAngleRad), 1e-5);
    const rMetric = radialDist / maxRadius;
    if (rMetric >= 1) return 0;
    const hNorm = along / height;
    const capFade = smoothstep(0, 0.08, hNorm) * (1 - smoothstep(1 - volume.edgeSoftness, 1, hNorm));
    edgeMask = (1 - smoothstep(1 - volume.edgeSoftness, 1, rMetric)) * capFade;
  }

  let noiseMod = 1;
  if (volume.noiseStrength > 0 && volume.noiseScale > 0) {
    const px = worldPos[0] * volume.noiseScale + timeSeconds * volume.noiseSpeed * 0.7;
    const py = worldPos[1] * volume.noiseScale + timeSeconds * volume.noiseSpeed * 0.3;
    const pz = worldPos[2] * volume.noiseScale - timeSeconds * volume.noiseSpeed * 0.5;
    const wave = 0.5 + 0.5 * (Math.sin(px * 1.7 + Math.cos(py * 1.3)) * Math.cos(pz * 1.9 + py * 0.9));
    noiseMod = 1 + (wave * 2 - 1) * volume.noiseStrength;
  }
  return Math.max(0, volume.density * edgeMask * noiseMod);
}

/** Converts a `FroxelFogVolumeDescriptor` into Aura3D's `Prd07FogVolume` (box/ellipsoid). */
export function toPrd07FogVolume(volume: FroxelFogVolumeDescriptor): Prd07FogVolume {
  return {
    shape: volume.shape === "box" ? "box" : "ellipsoid",
    center: volume.position,
    halfSize: volume.halfSize,
    density: volume.density
  };
}

/**
 * Packs up to `FROXEL_MAX_VOLUMES` localized fog volumes into a GPU storage/uniform `Float32Array`
 * (16 floats / 4 `vec4`s per volume: `[pos.xyz, shapeCode]`, `[halfSize.xyz, density]`,
 * `[dir.xyz, anisotropy]`, `[color.rgb, packedNoiseFlags]`).
 */
export function packFroxelFogVolumeBuffer(
  volumes: readonly FroxelFogVolumeDescriptor[],
  target?: Float32Array
): Float32Array {
  const needed = FROXEL_MAX_VOLUMES * 16;
  const out = target && target.length >= needed ? target : new Float32Array(needed);
  out.fill(0);
  const count = Math.min(volumes.length, FROXEL_MAX_VOLUMES);
  for (let i = 0; i < count; i += 1) {
    const v = volumes[i]!;
    const o = i * 16;
    out[o] = v.position[0];
    out[o + 1] = v.position[1];
    out[o + 2] = v.position[2];
    out[o + 3] = SHAPE_TO_CODE[v.shape];

    out[o + 4] = v.halfSize[0];
    out[o + 5] = v.halfSize[1];
    out[o + 6] = v.halfSize[2];
    out[o + 7] = v.density;

    out[o + 8] = v.direction[0];
    out[o + 9] = v.direction[1];
    out[o + 10] = v.direction[2];
    out[o + 11] = v.anisotropy;

    out[o + 12] = v.color[0];
    out[o + 13] = v.color[1];
    out[o + 14] = v.color[2];
    // Encode cone angle / edge softness / receiveShadows cleanly in w via tan(angle) sign bit for shadows
    out[o + 15] = Math.tan(v.coneAngleRad) * (v.receiveShadows ? 1 : -1);
  }
  return out;
}

/**
 * Packs up to `FROXEL_MAX_SPOT_LIGHTS` shadowed spotlights into a GPU `Float32Array`
 * (12 floats / 3 `vec4`s per light).
 */
export function packFroxelSpotLightBuffer(
  lights: readonly FroxelSpotLightDescriptor[],
  target?: Float32Array
): Float32Array {
  const needed = FROXEL_MAX_SPOT_LIGHTS * 12;
  const out = target && target.length >= needed ? target : new Float32Array(needed);
  out.fill(0);
  const count = Math.min(lights.length, FROXEL_MAX_SPOT_LIGHTS);
  for (let i = 0; i < count; i += 1) {
    const l = lights[i]!;
    const o = i * 12;
    out[o] = l.position[0];
    out[o + 1] = l.position[1];
    out[o + 2] = l.position[2];
    out[o + 3] = l.range;

    out[o + 4] = l.direction[0];
    out[o + 5] = l.direction[1];
    out[o + 6] = l.direction[2];
    out[o + 7] = l.cosOuter;

    out[o + 8] = l.color[0] * l.intensity;
    out[o + 9] = l.color[1] * l.intensity;
    out[o + 10] = l.color[2] * l.intensity;
    out[o + 11] = l.cosInner;
  }
  return out;
}

/* ========================================================================= */
/* 4. WebGPU 3-Pass 160×90×64 Compute Froxel WGSL Shaders                    */
/* ========================================================================= */

/**
 * Pass 1 (`FROXEL_INJECT_WGSL`): WebGPU `160×90×64` compute density & lighting injection shader.
 * Evaluates localized `"box" | "ellipsoid" | "cone"` mist pockets, animated 3D noise, directional
 * sun + shadowed spotlight cones, Henyey-Greenstein phase scattering, and temporal history blend.
 */
export const FROXEL_INJECT_WGSL = /* wgsl */ `
struct FroxelUniforms {
  invViewProj: mat4x4<f32>,
  prevViewProj: mat4x4<f32>,
  shadowViewProj: mat4x4<f32>,
  cameraPosNear: vec4<f32>,      // xyz = cameraPos, w = near
  gridDimsFar: vec4<f32>,        // x = width(160), y = height(90), z = depth(64), w = far
  jitterTime: vec4<f32>,         // xyz = Halton sub-froxel jitter, w = timeSeconds
  sunDirAniso: vec4<f32>,        // xyz = towardSun, w = globalAnisotropy
  sunColorAmbient: vec4<f32>,    // rgb = sunColor, w = ambientStrength
  ambientNoise: vec4<f32>,       // rgb = ambientColor, w = globalNoiseSpeed
  countsBlend: vec4<f32>,        // x = volumeCount, y = spotLightCount, z = temporalBlend, w = shadowBias
};

struct FroxelVolumeGpu {
  posShape: vec4<f32>,           // xyz = center, w = 0:box 1:ellipsoid 2:cone
  halfSizeDensity: vec4<f32>,    // xyz = halfSize, w = density
  dirAniso: vec4<f32>,           // xyz = coneAxis, w = anisotropy
  colorTanShadow: vec4<f32>,     // rgb = linearColor, w = tan(coneAngle) * (receiveShadows ? +1 : -1)
};

struct FroxelSpotGpu {
  posRange: vec4<f32>,           // xyz = position, w = range
  dirCosOuter: vec4<f32>,        // xyz = direction, w = cos(outerCone)
  colorCosInner: vec4<f32>,      // rgb = color * intensity, w = cos(innerCone)
};

@group(0) @binding(0) var<uniform> uFroxel: FroxelUniforms;
@group(0) @binding(1) var<storage, read> uVolumes: array<FroxelVolumeGpu>;
@group(0) @binding(2) var<storage, read> uSpotLights: array<FroxelSpotGpu>;
@group(0) @binding(3) var uPrevInject: texture_3d<f32>;
@group(0) @binding(4) var uLinearSampler: sampler;
@group(0) @binding(5) var uShadowMap: texture_depth_2d;
@group(0) @binding(6) var uShadowSampler: sampler_comparison;
@group(0) @binding(7) var uOutInject: texture_storage_3d<rgba16float, write>;

fn froxelHash3(p: vec3<f32>) -> f32 {
  var q = fract(p * 0.1031);
  q = q + vec3<f32>(dot(q, q.yzx + vec3<f32>(33.33)));
  return fract((q.x + q.y) * q.z);
}

fn froxelNoise3(p: vec3<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec3<f32>(3.0) - 2.0 * f);
  let n000 = froxelHash3(i);
  let n100 = froxelHash3(i + vec3<f32>(1.0, 0.0, 0.0));
  let n010 = froxelHash3(i + vec3<f32>(0.0, 1.0, 0.0));
  let n110 = froxelHash3(i + vec3<f32>(1.0, 1.0, 0.0));
  let n001 = froxelHash3(i + vec3<f32>(0.0, 0.0, 1.0));
  let n101 = froxelHash3(i + vec3<f32>(1.0, 0.0, 1.0));
  let n011 = froxelHash3(i + vec3<f32>(0.0, 1.0, 1.0));
  let n111 = froxelHash3(i + vec3<f32>(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z
  );
}

fn henyeyGreensteinPhase(cosTheta: f32, g: f32) -> f32 {
  let gc = clamp(g, -0.98, 0.98);
  let g2 = gc * gc;
  let denom = max(1.0 + g2 - 2.0 * gc * cosTheta, 1e-4);
  return (1.0 - g2) / (12.5663706 * denom * sqrt(denom));
}

fn froxelSliceToDepth(slice: f32, nearZ: f32, farZ: f32, depthSlices: f32) -> f32 {
  return nearZ * pow(farZ / nearZ, slice / depthSlices);
}

fn sampleShadowVisibility(worldPos: vec3<f32>) -> f32 {
  let shadowClip = uFroxel.shadowViewProj * vec4<f32>(worldPos, 1.0);
  if (shadowClip.w <= 1e-5) { return 1.0; }
  let ndc = shadowClip.xyz / shadowClip.w;
  let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  let inBounds = all(uv >= vec2<f32>(0.0)) && all(uv <= vec2<f32>(1.0)) && ndc.z >= 0.0 && ndc.z <= 1.0;
  let clampedUv = clamp(uv, vec2<f32>(0.001), vec2<f32>(0.999));
  let vis = textureSampleCompareLevel(uShadowMap, uShadowSampler, clampedUv, clamp(ndc.z - uFroxel.countsBlend.w, 0.0, 1.0));
  return select(1.0, vis, inBounds);
}

fn evalVolumeDensity(worldPos: vec3<f32>, vol: FroxelVolumeGpu) -> f32 {
  let shape = vol.posShape.w;
  let halfSize = max(vol.halfSizeDensity.xyz, vec3<f32>(1e-4));
  let density = vol.halfSizeDensity.w;
  if (density <= 0.0) { return 0.0; }

  var mask = 0.0;
  if (shape < 0.5) {
    let q = abs(worldPos - vol.posShape.xyz) / halfSize;
    let m = max(max(q.x, q.y), q.z);
    mask = 1.0 - smoothstep(0.82, 1.0, m);
  } else if (shape < 1.5) {
    let q = (worldPos - vol.posShape.xyz) / halfSize;
    mask = 1.0 - smoothstep(0.82, 1.0, dot(q, q));
  } else {
    let axis = normalize(vol.dirAniso.xyz);
    let height = halfSize.y * 2.0;
    let apex = vol.posShape.xyz - axis * halfSize.y;
    let rel = worldPos - apex;
    let along = dot(rel, axis);
    if (along > 0.0 && along < height) {
      let perp = rel - axis * along;
      let maxR = max(along * abs(vol.colorTanShadow.w), 1e-4);
      let rMetric = length(perp) / maxR;
      let hNorm = along / height;
      let cap = smoothstep(0.0, 0.08, hNorm) * (1.0 - smoothstep(0.82, 1.0, hNorm));
      mask = (1.0 - smoothstep(0.82, 1.0, rMetric)) * cap;
    }
  }
  return density * mask;
}

@compute @workgroup_size(8, 8, 1)
fn cs_inject(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dims = vec3<u32>(u32(uFroxel.gridDimsFar.x), u32(uFroxel.gridDimsFar.y), u32(uFroxel.gridDimsFar.z));
  if (gid.x >= dims.x || gid.y >= dims.y || gid.z >= dims.z) { return; }

  let nearZ = uFroxel.cameraPosNear.w;
  let farZ = uFroxel.gridDimsFar.w;
  let depthSlices = uFroxel.gridDimsFar.z;

  let uv = (vec2<f32>(gid.xy) + uFroxel.jitterTime.xy) / uFroxel.gridDimsFar.xy;
  let ndc = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let sliceDepth = froxelSliceToDepth(f32(gid.z) + uFroxel.jitterTime.z, nearZ, farZ, depthSlices);

  let farClip = uFroxel.invViewProj * vec4<f32>(ndc, 1.0, 1.0);
  let farWorld = farClip.xyz / max(farClip.w, 1e-6);
  let rayVec = farWorld - uFroxel.cameraPosNear.xyz;
  let rayDir = normalize(rayVec);
  let worldPos = uFroxel.cameraPosNear.xyz + rayDir * sliceDepth;

  let drift = vec3<f32>(0.35, 0.12, -0.28) * (uFroxel.jitterTime.w * uFroxel.ambientNoise.w);
  let mistNoise = 0.65 + 0.70 * froxelNoise3(worldPos * 0.35 + drift);

  let volCount = min(u32(uFroxel.countsBlend.x), 32u);
  var sigmaTotal = 0.0;
  var weightedColor = vec3<f32>(0.0);
  var weightedAniso = 0.0;
  var shadowMaskSum = 0.0;

  for (var i = 0u; i < volCount; i = i + 1u) {
    let vol = uVolumes[i];
    let d = evalVolumeDensity(worldPos, vol) * mistNoise;
    if (d <= 1e-5) { continue; }
    sigmaTotal = sigmaTotal + d;
    weightedColor = weightedColor + vol.colorTanShadow.rgb * d;
    weightedAniso = weightedAniso + vol.dirAniso.w * d;
    if (vol.colorTanShadow.w >= 0.0) {
      shadowMaskSum = shadowMaskSum + d;
    }
  }

  var scatter = vec3<f32>(0.0);
  if (sigmaTotal > 1e-5) {
    let albedo = weightedColor / sigmaTotal;
    let aniso = clamp(weightedAniso / sigmaTotal, -0.95, 0.95);
    let receiveShadowWeight = clamp(shadowMaskSum / sigmaTotal, 0.0, 1.0);
    let shadowVis = mix(1.0, sampleShadowVisibility(worldPos), receiveShadowWeight);

    let sunDir = normalize(uFroxel.sunDirAniso.xyz);
    let sunPhase = henyeyGreensteinPhase(dot(rayDir, sunDir), aniso);
    var lighting = uFroxel.ambientNoise.rgb * uFroxel.sunColorAmbient.w
      + uFroxel.sunColorAmbient.rgb * (sunPhase * shadowVis);

    let spotCount = min(u32(uFroxel.countsBlend.y), 16u);
    for (var s = 0u; s < spotCount; s = s + 1u) {
      let sp = uSpotLights[s];
      let toLight = sp.posRange.xyz - worldPos;
      let dist = length(toLight);
      if (dist >= sp.posRange.w || dist <= 1e-4) { continue; }
      let lDir = toLight / dist;
      let cosAng = dot(-lDir, normalize(sp.dirCosOuter.xyz));
      let cone = smoothstep(sp.dirCosOuter.w, sp.colorCosInner.w, cosAng);
      let atten = cone * pow(1.0 - dist / sp.posRange.w, 2.0) / max(dist * dist, 0.25);
      let phase = henyeyGreensteinPhase(dot(rayDir, lDir), aniso);
      lighting = lighting + sp.colorCosInner.rgb * (atten * phase * shadowVis);
    }

    scatter = lighting * albedo * sigmaTotal;
  }

  var current = vec4<f32>(scatter, sigmaTotal);

  let blend = uFroxel.countsBlend.z;
  if (blend > 0.001) {
    let prevClip = uFroxel.prevViewProj * vec4<f32>(worldPos, 1.0);
    if (prevClip.w > nearZ && prevClip.w <= farZ) {
      let prevUv = vec2<f32>(prevClip.x / prevClip.w * 0.5 + 0.5, 0.5 - prevClip.y / prevClip.w * 0.5);
      let prevZ = log(prevClip.w / nearZ) / log(farZ / nearZ);
      if (all(prevUv >= vec2<f32>(0.0)) && all(prevUv <= vec2<f32>(1.0)) && prevZ >= 0.0 && prevZ <= 1.0) {
        let prevSample = textureSampleLevel(uPrevInject, uLinearSampler, vec3<f32>(prevUv, prevZ), 0.0);
        current = mix(current, prevSample, blend);
      }
    }
  }

  textureStore(uOutInject, vec3<i32>(gid), current);
}
`;

/**
 * Pass 2 (`FROXEL_ACCUMULATE_WGSL`): Front-to-back Hillaire (2015) energy-conserving
 * volumetric scattering & transmittance integration across all 64 exponential-Z froxel slices.
 */
export const FROXEL_ACCUMULATE_WGSL = /* wgsl */ `
struct FroxelAccumUniforms {
  gridDimsFar: vec4<f32>,   // x = width(160), y = height(90), z = depth(64), w = far
  nearExtinction: vec4<f32>,// x = near, y = extinctionScale, z = 0, w = 0
};

@group(0) @binding(0) var<uniform> uAccum: FroxelAccumUniforms;
@group(0) @binding(1) var uInjectedVolume: texture_3d<f32>;
@group(0) @binding(2) var uIntegratedVolume: texture_storage_3d<rgba16float, write>;

fn sliceDepth(k: f32, nearZ: f32, farZ: f32, depthSlices: f32) -> f32 {
  return nearZ * pow(farZ / nearZ, k / depthSlices);
}

@compute @workgroup_size(8, 8, 1)
fn cs_accumulate(@builtin(global_invocation_id) gid: vec3<u32>) {
  let width = u32(uAccum.gridDimsFar.x);
  let height = u32(uAccum.gridDimsFar.y);
  let depth = u32(uAccum.gridDimsFar.z);
  if (gid.x >= width || gid.y >= height) { return; }

  let nearZ = uAccum.nearExtinction.x;
  let farZ = uAccum.gridDimsFar.w;
  let depthF = uAccum.gridDimsFar.z;
  let extScale = max(uAccum.nearExtinction.y, 1e-4);

  var accumScatter = vec3<f32>(0.0);
  var transmittance = 1.0;
  var prevZ = 0.0;

  for (var z = 0u; z < depth; z = z + 1u) {
    let nextZ = sliceDepth(f32(z + 1u), nearZ, farZ, depthF);
    let dz = max(nextZ - prevZ, 1e-4);
    prevZ = nextZ;

    let sampleVal = textureLoad(uInjectedVolume, vec3<i32>(i32(gid.x), i32(gid.y), i32(z)), 0);
    let sigma = max(sampleVal.a * extScale, 0.0);
    let stepTrans = exp(-sigma * dz);
    let sliceInteg = select(sampleVal.rgb * dz, sampleVal.rgb * ((1.0 - stepTrans) / sigma), sigma > 1e-5);

    accumScatter = accumScatter + transmittance * sliceInteg;
    transmittance = transmittance * stepTrans;

    textureStore(
      uIntegratedVolume,
      vec3<i32>(i32(gid.x), i32(gid.y), i32(z)),
      vec4<f32>(accumScatter, transmittance)
    );
  }
}
`;

/**
 * Pass 3 (`FROXEL_APPLY_WGSL`): Fullscreen WebGPU fragment composite sampling the integrated
 * `160×90×64` 3D froxel volume via hardware trilinear interpolation at exponential-Z scene depth.
 */
export const FROXEL_APPLY_WGSL = /* wgsl */ `
struct FroxelApplyUniforms {
  nearFarSlices: vec4<f32>,   // x = near, y = far, z = depthSlices, w = intensity
  depthLinearize: vec4<f32>,  // x = camNear, y = camFar, z = isOrtho, w = isReversed
};

@group(0) @binding(0) var<uniform> uApply: FroxelApplyUniforms;
@group(0) @binding(1) var uLinearSampler: sampler;
@group(0) @binding(2) var uSceneColor: texture_2d<f32>;
@group(0) @binding(3) var uSceneDepth: texture_2d<f32>;
@group(0) @binding(4) var uIntegratedVolume: texture_3d<f32>;

struct ApplyVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex fn vs_main(@builtin(vertex_index) vid: u32) -> ApplyVertexOut {
  var pos = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0)
  );
  let p = pos[vid];
  var out: ApplyVertexOut;
  out.position = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

fn linearizeDepth(rawDepth: f32) -> f32 {
  let lin = uApply.depthLinearize;
  let d = select(rawDepth, 1.0 - rawDepth, lin.w > 0.5);
  if (lin.z > 0.5) { return mix(lin.x, lin.y, d); }
  return (lin.x * lin.y) / max(lin.y - d * (lin.y - lin.x), 1e-4);
}

@fragment fn fs_main(in: ApplyVertexOut) -> @location(0) vec4<f32> {
  let scene = textureSampleLevel(uSceneColor, uLinearSampler, in.uv, 0.0);
  let rawDepth = textureSampleLevel(uSceneDepth, uLinearSampler, in.uv, 0.0).r;
  let viewZ = linearizeDepth(rawDepth);

  let nearZ = uApply.nearFarSlices.x;
  let farZ = uApply.nearFarSlices.y;
  let clampedZ = clamp(viewZ, nearZ, farZ);
  let froxelZ = clamp(log(clampedZ / nearZ) / log(farZ / nearZ), 0.0, 1.0);

  let fog = textureSampleLevel(uIntegratedVolume, uLinearSampler, vec3<f32>(in.uv, froxelZ), 0.0);
  let inscatter = fog.rgb * uApply.nearFarSlices.w;
  let transmittance = mix(1.0, clamp(fog.a, 0.0, 1.0), clamp(uApply.nearFarSlices.w, 0.0, 1.0));
  return vec4<f32>(scene.rgb * transmittance + inscatter, scene.a);
}
`;

/* ========================================================================= */
/* 5. WebGL2 GLSL ES 3.00 Analytical Fresnel Volume Fallback                 */
/* ========================================================================= */

const FROXEL_FALLBACK_VERTEX_BODY_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vLocalPos;
out vec3 vCamLocal;

void main() {
  vLocalPos = position;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);

  vec3 colX = (modelMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz;
  vec3 colY = (modelMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
  vec3 colZ = (modelMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz;
  vec3 origin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 camRel = cameraPosition - origin;
  vCamLocal = vec3(
    dot(camRel, colX) / max(dot(colX, colX), 1e-8),
    dot(camRel, colY) / max(dot(colY, colY), 1e-8),
    dot(camRel, colZ) / max(dot(colZ, colZ), 1e-8)
  );

  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FROXEL_FALLBACK_FRAGMENT_BODY_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec3 vCamLocal;
out vec4 outColor;

float fogFallbackHash(vec3 p) {
  vec3 q = fract(p * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float fogFallbackNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(fogFallbackHash(i), fogFallbackHash(i + vec3(1.0, 0.0, 0.0)), u.x),
      mix(fogFallbackHash(i + vec3(0.0, 1.0, 0.0)), fogFallbackHash(i + vec3(1.0, 1.0, 0.0)), u.x),
      u.y
    ),
    mix(
      mix(fogFallbackHash(i + vec3(0.0, 0.0, 1.0)), fogFallbackHash(i + vec3(1.0, 0.0, 1.0)), u.x),
      mix(fogFallbackHash(i + vec3(0.0, 1.0, 1.0)), fogFallbackHash(i + vec3(1.0, 1.0, 1.0)), u.x),
      u.y
    ),
    u.z
  );
}

float fogFallbackHg(float mu, float g) {
  float gc = clamp(g, -0.95, 0.95);
  float g2 = gc * gc;
  return (1.0 - g2) / (12.5663706 * pow(max(1.0 + g2 - 2.0 * gc * mu, 1e-4), 1.5));
}

float fogAnalyticalThickness(vec3 ro, vec3 rd, float shapeCode) {
  if (shapeCode < 0.5) {
    // Unit box [-0.5, 0.5]^3 slab intersection
    vec3 invRd = 1.0 / mix(rd, vec3(1e-6), lessThan(abs(rd), vec3(1e-6)));
    vec3 t0 = (-vec3(0.5) - ro) * invRd;
    vec3 t1 = (vec3(0.5) - ro) * invRd;
    vec3 tMin = min(t0, t1);
    vec3 tMax = max(t0, t1);
    float enterT = max(max(tMin.x, tMin.y), max(tMin.z, 0.0));
    float exitT = min(min(tMax.x, tMax.y), tMax.z);
    return max(0.0, exitT - enterT);
  }
  if (shapeCode < 1.5) {
    // Unit sphere radius 0.5 analytical chord length
    float b = dot(ro, rd);
    float c = dot(ro, ro) - 0.25;
    float disc = b * b - c;
    if (disc <= 0.0) return 0.0;
    float root = sqrt(disc);
    float enterT = max(-b - root, 0.0);
    float exitT = max(-b + root, 0.0);
    return max(0.0, exitT - enterT);
  }
  // Analytical cone (apex y = +0.5, base y = -0.5, radius = 0.5)
  float h = clamp(0.5 - vLocalPos.y, 0.0, 1.0);
  float axial = smoothstep(0.0, 0.14, h) * (1.0 - smoothstep(0.84, 1.0, h));
  float radial = 1.0 - smoothstep(0.0, max(h * 0.5, 0.04), length(vLocalPos.xz));
  return axial * (0.45 + 0.55 * radial);
}

void main() {
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 N = normalize(vWorldNormal);
  vec3 rdLocal = normalize(vLocalPos - vCamLocal);

  float shapeCode = fogVolParamsA.x;
  float density = fogVolParamsA.y;
  float anisotropy = fogVolParamsA.z;
  float noiseSpeed = fogVolParamsA.w;
  float noiseScale = fogVolParamsB.x;
  float noiseStrength = fogVolParamsB.y;
  float worldScale = max(fogVolParamsB.z, 0.01);

  float localChord = fogAnalyticalThickness(vCamLocal, rdLocal, shapeCode);
  // Soft Fresnel edge attenuation avoids hard proxy mesh silhouette seams.
  float ndotv = abs(dot(N, V));
  float fresnelSoft = pow(clamp(ndotv, 0.0, 1.0), shapeCode > 1.5 ? 1.65 : 1.15);

  vec3 drift = vec3(0.32, 0.14, -0.26) * (uTime * noiseSpeed);
  float n = fogFallbackNoise(vWorldPos * max(noiseScale, 0.05) + drift);
  float mist = mix(1.0, 0.45 + 1.1 * n, clamp(noiseStrength, 0.0, 1.0));

  float opticalDepth = density * localChord * worldScale * mist * (0.25 + 0.75 * fresnelSoft);
  float alpha = clamp(1.0 - exp(-opticalDepth), 0.0, 0.92) * smoothstep(0.02, 0.35, ndotv);
  if (alpha <= 0.002) discard;

  vec3 sunDir = normalize(fogVolSunDir);
  float phase = fogFallbackHg(dot(-V, sunDir), anisotropy);
  vec3 lit = fogVolColor * (0.42 + fogVolSunColor * phase * 1.85);
  outColor = vec4(lit * alpha, alpha);
}
`;

const FROXEL_FALLBACK_UNIFORM_DECLS = /* glsl */ `
uniform vec4 fogVolParamsA;
uniform vec4 fogVolParamsB;
uniform vec3 fogVolColor;
uniform vec3 fogVolSunDir;
uniform vec3 fogVolSunColor;
`;

/** Standalone `#version 300 es` WebGL2 GLSL ES 3.00 analytical Fresnel volume fallback stages. */
export const FROXEL_FALLBACK_GLSL = Object.freeze({
  vertex: `#version 300 es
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
${FROXEL_FALLBACK_UNIFORM_DECLS}
${FROXEL_FALLBACK_VERTEX_BODY_GLSL}`,
  fragment: `#version 300 es
precision highp float;
precision highp int;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${FROXEL_FALLBACK_UNIFORM_DECLS}
${FROXEL_FALLBACK_FRAGMENT_BODY_GLSL}`
});

/** Portable WGSL twin for analytical Fresnel volume rendering (`@aura3d-bindings`). */
export const FROXEL_FALLBACK_WGSL = Object.freeze({
  vertex: /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}

struct FogFallbackVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vCamLocal: vec3<f32>,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> FogFallbackVertexOut {
  let _unusedUv = a_uv;
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let colX = (aura.u_modelMatrix * vec4<f32>(1.0, 0.0, 0.0, 0.0)).xyz;
  let colY = (aura.u_modelMatrix * vec4<f32>(0.0, 1.0, 0.0, 0.0)).xyz;
  let colZ = (aura.u_modelMatrix * vec4<f32>(0.0, 0.0, 1.0, 0.0)).xyz;
  let origin = (aura.u_modelMatrix * vec4<f32>(0.0, 0.0, 0.0, 1.0)).xyz;
  let camRel = aura.u_cameraPosition - origin;

  var out: FogFallbackVertexOut;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vLocalPos = a_position;
  out.vCamLocal = vec3<f32>(
    dot(camRel, colX) / max(dot(colX, colX), 1e-8),
    dot(camRel, colY) / max(dot(colY, colY), 1e-8),
    dot(camRel, colZ) / max(dot(colZ, colZ), 1e-8)
  );
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`,
  fragment: /* wgsl */ `/* @aura3d-bindings */
struct FogFallbackVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vCamLocal: vec3<f32>,
};

fn fogFallbackHash(p: vec3<f32>) -> f32 {
  var q = fract(p * 0.1031);
  q = q + vec3<f32>(dot(q, q.yzx + vec3<f32>(33.33)));
  return fract((q.x + q.y) * q.z);
}

fn fogFallbackNoise(p: vec3<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec3<f32>(3.0) - 2.0 * f);
  return mix(
    mix(
      mix(fogFallbackHash(i), fogFallbackHash(i + vec3<f32>(1.0, 0.0, 0.0)), u.x),
      mix(fogFallbackHash(i + vec3<f32>(0.0, 1.0, 0.0)), fogFallbackHash(i + vec3<f32>(1.0, 1.0, 0.0)), u.x),
      u.y
    ),
    mix(
      mix(fogFallbackHash(i + vec3<f32>(0.0, 0.0, 1.0)), fogFallbackHash(i + vec3<f32>(1.0, 0.0, 1.0)), u.x),
      mix(fogFallbackHash(i + vec3<f32>(0.0, 1.0, 1.0)), fogFallbackHash(i + vec3<f32>(1.0, 1.0, 1.0)), u.x),
      u.y
    ),
    u.z
  );
}

fn fogFallbackHg(mu: f32, g: f32) -> f32 {
  let gc = clamp(g, -0.95, 0.95);
  let g2 = gc * gc;
  return (1.0 - g2) / (12.5663706 * pow(max(1.0 + g2 - 2.0 * gc * mu, 1e-4), 1.5));
}

fn fogAnalyticalThickness(ro: vec3<f32>, rd: vec3<f32>, localPos: vec3<f32>, shapeCode: f32) -> f32 {
  if (shapeCode < 0.5) {
    let safeRd = select(rd, vec3<f32>(1e-6), abs(rd) < vec3<f32>(1e-6));
    let invRd = vec3<f32>(1.0) / safeRd;
    let t0 = (vec3<f32>(-0.5) - ro) * invRd;
    let t1 = (vec3<f32>(0.5) - ro) * invRd;
    let tMin = min(t0, t1);
    let tMax = max(t0, t1);
    let enterT = max(max(tMin.x, tMin.y), max(tMin.z, 0.0));
    let exitT = min(min(tMax.x, tMax.y), tMax.z);
    return max(0.0, exitT - enterT);
  }
  if (shapeCode < 1.5) {
    let b = dot(ro, rd);
    let c = dot(ro, ro) - 0.25;
    let disc = b * b - c;
    if (disc <= 0.0) { return 0.0; }
    let root = sqrt(disc);
    return max(0.0, max(-b + root, 0.0) - max(-b - root, 0.0));
  }
  let h = clamp(0.5 - localPos.y, 0.0, 1.0);
  let axial = smoothstep(0.0, 0.14, h) * (1.0 - smoothstep(0.84, 1.0, h));
  let radial = 1.0 - smoothstep(0.0, max(h * 0.5, 0.04), length(localPos.xz));
  return axial * (0.45 + 0.55 * radial);
}

@fragment fn fs_main(in: FogFallbackVertexOut) -> @location(0) vec4<f32> {
  let V = normalize(aura.u_cameraPosition - in.vWorldPos);
  let N = normalize(in.vWorldNormal);
  let rdLocal = normalize(in.vLocalPos - in.vCamLocal);

  let shapeCode = aura.u_fogVolParamsA.x;
  let density = aura.u_fogVolParamsA.y;
  let anisotropy = aura.u_fogVolParamsA.z;
  let noiseSpeed = aura.u_fogVolParamsA.w;
  let noiseScale = aura.u_fogVolParamsB.x;
  let noiseStrength = aura.u_fogVolParamsB.y;
  let worldScale = max(aura.u_fogVolParamsB.z, 0.01);

  let localChord = fogAnalyticalThickness(in.vCamLocal, rdLocal, in.vLocalPos, shapeCode);
  let ndotv = abs(dot(N, V));
  let fresnelPow = select(1.15, 1.65, shapeCode > 1.5);
  let fresnelSoft = pow(clamp(ndotv, 0.0, 1.0), fresnelPow);

  let drift = vec3<f32>(0.32, 0.14, -0.26) * (aura.u_time * noiseSpeed);
  let n = fogFallbackNoise(in.vWorldPos * max(noiseScale, 0.05) + drift);
  let mist = mix(1.0, 0.45 + 1.1 * n, clamp(noiseStrength, 0.0, 1.0));

  let opticalDepth = density * localChord * worldScale * mist * (0.25 + 0.75 * fresnelSoft);
  let alpha = clamp(1.0 - exp(-opticalDepth), 0.0, 0.92) * smoothstep(0.02, 0.35, ndotv);
  if (alpha <= 0.002) { discard; }

  let sunDir = normalize(aura.u_fogVolSunDir);
  let phase = fogFallbackHg(dot(-V, sunDir), anisotropy);
  let lit = aura.u_fogVolColor * (vec3<f32>(0.42) + aura.u_fogVolSunColor * (phase * 1.85));
  return vec4<f32>(lit * alpha, alpha);
}
`
});

export interface FroxelFallbackShaderSpec {
  readonly volume: FroxelFogVolumeDescriptor;
  /** Aura3D `material.custom` compatible GLSL stages. */
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  /** Standalone `#version 300 es` GLSL ES 3.00 stages. */
  readonly standaloneGlsl: { readonly vertex: string; readonly fragment: string };
  /** Native WebGPU WGSL portable stages. */
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
  readonly uniforms: Readonly<Record<string, { readonly type: "vec3" | "vec4"; readonly value: readonly number[] }>>;
}

/** Builds a WebGL2 analytical Fresnel volume material spec for a localized fog volume. */
export function createFroxelFallbackShaderSpec(
  input: FroxelFogVolumeInput | FroxelFogVolumeDescriptor,
  sunDirection: Vec3Tuple = [0.55, 0.78, 0.3],
  sunColor: Vec3Tuple = [1.5, 1.42, 1.28]
): FroxelFallbackShaderSpec {
  const volume = "halfSize" in input ? input : normalizeFroxelFogVolume(input);
  const worldScale = Math.cbrt(volume.size[0] * volume.size[1] * volume.size[2]);

  return {
    volume,
    glsl: {
      vertex: FROXEL_FALLBACK_VERTEX_BODY_GLSL,
      fragment: FROXEL_FALLBACK_FRAGMENT_BODY_GLSL
    },
    standaloneGlsl: FROXEL_FALLBACK_GLSL,
    wgsl: FROXEL_FALLBACK_WGSL,
    uniforms: {
      fogVolParamsA: {
        type: "vec4",
        value: [SHAPE_TO_CODE[volume.shape], volume.density, volume.anisotropy, volume.noiseSpeed]
      },
      fogVolParamsB: {
        type: "vec4",
        value: [volume.noiseScale, volume.noiseStrength, worldScale, volume.receiveShadows ? 1 : 0]
      },
      fogVolColor: { type: "vec3", value: [...volume.color] },
      fogVolSunDir: { type: "vec3", value: [...sunDirection] },
      fogVolSunColor: { type: "vec3", value: [...sunColor] }
    }
  };
}

/* ========================================================================= */
/* 6. FroxelFogVolumeSystem Manager (Zero Steady-Frame Allocations)          */
/* ========================================================================= */

export interface FroxelRayAccumulation {
  readonly inscatter: Vec3Tuple;
  readonly transmittance: number;
  readonly opticalDepth: number;
}

/**
 * Stateful manager coordinating localized `"box" | "ellipsoid" | "cone"` fog volumes,
 * shadowed spotlight cones, preallocated GPU storage buffers, temporal Halton jitter,
 * and interoperability with `atmosphere/VolumetricFogPass.ts`.
 */
export class FroxelFogVolumeSystem {
  readonly config: FroxelGridConfig;
  private readonly volumes: FroxelFogVolumeDescriptor[] = [];
  private readonly spotLights: FroxelSpotLightDescriptor[] = [];
  private readonly volumeBuffer = new Float32Array(FROXEL_MAX_VOLUMES * 16);
  private readonly spotBuffer = new Float32Array(FROXEL_MAX_SPOT_LIGHTS * 12);
  private frameIndex = 0;

  constructor(options: FroxelGridConfigOptions = {}) {
    this.config = createFroxelGridConfig(options);
  }

  get volumeCount(): number {
    return this.volumes.length;
  }

  get spotLightCount(): number {
    return this.spotLights.length;
  }

  addVolume(input: FroxelFogVolumeInput): FroxelFogVolumeDescriptor {
    if (this.volumes.length >= FROXEL_MAX_VOLUMES) {
      throw new RangeError(`FroxelFogVolumeSystem supports at most ${FROXEL_MAX_VOLUMES} localized volumes.`);
    }
    const desc = normalizeFroxelFogVolume(input);
    this.volumes.push(desc);
    return desc;
  }

  addSpotLight(input: FroxelSpotLightInput): FroxelSpotLightDescriptor {
    if (this.spotLights.length >= FROXEL_MAX_SPOT_LIGHTS) {
      throw new RangeError(`FroxelFogVolumeSystem supports at most ${FROXEL_MAX_SPOT_LIGHTS} volumetric spotlights.`);
    }
    const desc = normalizeFroxelSpotLight(input);
    this.spotLights.push(desc);
    return desc;
  }

  clear(): void {
    this.volumes.length = 0;
    this.spotLights.length = 0;
  }

  getVolumes(): readonly FroxelFogVolumeDescriptor[] {
    return this.volumes;
  }

  getSpotLights(): readonly FroxelSpotLightDescriptor[] {
    return this.spotLights;
  }

  /** Packs volumes & spotlights into preallocated GPU buffers (0 steady-frame allocations). */
  packGpuBuffers(): {
    readonly volumes: Float32Array;
    readonly spotLights: Float32Array;
    readonly volumeCount: number;
    readonly spotLightCount: number;
    readonly jitter: Vec3Tuple;
  } {
    packFroxelFogVolumeBuffer(this.volumes, this.volumeBuffer);
    packFroxelSpotLightBuffer(this.spotLights, this.spotBuffer);
    const jitter = computeFroxelTemporalJitter(this.frameIndex, this.config.jitterScale);
    this.frameIndex += 1;
    return {
      volumes: this.volumeBuffer,
      spotLights: this.spotBuffer,
      volumeCount: this.volumes.length,
      spotLightCount: this.spotLights.length,
      jitter
    };
  }

  /** Exports box/ellipsoid volumes for Aura3D's legacy `atmosphere/VolumetricFogPass.ts`. */
  toPrd07FogVolumes(): readonly Prd07FogVolume[] {
    return this.volumes.map(toPrd07FogVolume);
  }

  /** Computes analytical ray intersection distance through all registered volumes. */
  rayIntersectVolumesLength(origin: Vec3Tuple, dir: Vec3Tuple, maxT: number): number {
    assertVec3Finite(origin, "rayIntersectVolumesLength origin");
    assertVec3Finite(dir, "rayIntersectVolumesLength dir");
    assertNonNegativeFinite(maxT, "rayIntersectVolumesLength maxT");
    let total = 0;
    for (const v of this.volumes) {
      let seg: readonly [number, number] | null = null;
      if (v.shape === "box") {
        seg = rayBoxSegment(origin, dir, v.position, v.halfSize);
      } else if (v.shape === "ellipsoid") {
        seg = rayEllipsoidSegment(origin, dir, v.position, v.halfSize);
      } else {
        const halfH = v.size[1] * 0.5;
        const apex: Vec3Tuple = [
          v.position[0] - v.direction[0] * halfH,
          v.position[1] - v.direction[1] * halfH,
          v.position[2] - v.direction[2] * halfH
        ];
        const radius = v.size[1] * Math.tan(v.coneAngleRad);
        seg = rayConeSegment(origin, dir, apex, v.direction, v.size[1], radius);
      }
      if (!seg) continue;
      const enter = Math.max(seg[0], 0);
      const exit = Math.min(seg[1], maxT);
      if (exit > enter) total += exit - enter;
    }
    return total;
  }

  /** CPU reference Hillaire (2015) front-to-back slice integration along a ray. */
  accumulateRay(
    origin: Vec3Tuple,
    rayDir: Vec3Tuple,
    maxDistance: number,
    sunDirection: Vec3Tuple = [0.55, 0.78, 0.3],
    sunColor: Vec3Tuple = [1.4, 1.32, 1.2],
    timeSeconds = 0
  ): FroxelRayAccumulation {
    assertVec3Finite(origin, "accumulateRay origin");
    const dir = normalizeVec3(assertVec3Finite(rayDir, "accumulateRay rayDir"), [0, 0, -1]);
    assertNonNegativeFinite(maxDistance, "accumulateRay maxDistance");
    const sunDir = normalizeVec3(sunDirection, [0, 1, 0]);

    const { near, far, depth } = this.config;
    const limit = Math.min(maxDistance, far);
    let prevZ = 0;
    let accumR = 0, accumG = 0, accumB = 0;
    let transmittance = 1;
    let opticalDepth = 0;

    for (let s = 0; s < depth; s += 1) {
      const nextZ = froxelSliceToDepth(s + 1, near, far, depth);
      if (prevZ >= limit) break;
      const clampedNext = Math.min(nextZ, limit);
      const dz = Math.max(clampedNext - prevZ, 0);
      const midZ = prevZ + dz * 0.5;
      prevZ = clampedNext;
      if (dz <= 1e-6) continue;

      const wx = origin[0] + dir[0] * midZ;
      const wy = origin[1] + dir[1] * midZ;
      const wz = origin[2] + dir[2] * midZ;

      let sigma = 0;
      let colR = 0, colG = 0, colB = 0;
      let anisoSum = 0;
      for (const vol of this.volumes) {
        const d = evaluateFroxelVolumeDensity([wx, wy, wz], vol, timeSeconds);
        if (d <= 0) continue;
        sigma += d;
        colR += vol.color[0] * d;
        colG += vol.color[1] * d;
        colB += vol.color[2] * d;
        anisoSum += vol.anisotropy * d;
      }
      if (sigma <= 1e-6) continue;

      const aniso = clamp(anisoSum / sigma, -0.95, 0.95);
      const phase = henyeyGreensteinPhase(dir[0] * sunDir[0] + dir[1] * sunDir[1] + dir[2] * sunDir[2], aniso);
      const litR = (colR / sigma) * (0.25 + sunColor[0] * phase);
      const litG = (colG / sigma) * (0.25 + sunColor[1] * phase);
      const litB = (colB / sigma) * (0.25 + sunColor[2] * phase);

      const stepTau = sigma * dz;
      const stepTrans = Math.exp(-stepTau);
      const weight = (1 - stepTrans) / sigma;

      accumR += transmittance * litR * sigma * weight;
      accumG += transmittance * litG * sigma * weight;
      accumB += transmittance * litB * sigma * weight;
      transmittance *= stepTrans;
      opticalDepth += stepTau;
    }

    return {
      inscatter: [accumR, accumG, accumB],
      transmittance,
      opticalDepth
    };
  }
}
