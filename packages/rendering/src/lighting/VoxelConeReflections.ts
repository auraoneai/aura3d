/**
 * Voxel Cone Reflections, Zero-Bake Online Multi-Bounce Radiance Cache GI,
 * HDRI Importance-Sampled Shadow-Light Extraction, and Progressive WebGPU/WebGL2 SH9 Lightmap Baker.
 *
 * Dual WebGPU (WGSL compute + fragment) + WebGL2 (GLSL ES 3.00) shaders with exact CPU reference
 * math, strict energy conservation, zero top-level side effects, and `RangeError` input guards.
 */

import type { Vec3Tuple as VoxelVec3 } from "@aura3d/math";

/** Readonly `[x, y, z]` tuple: `Vec3Tuple` from `@aura3d/math`, one declaration shared by the voxel lighting and voxel destruction modules. */
export type { VoxelVec3 };
export type VoxelResolution = 32 | 64 | 128;
export type RadianceCacheResolution = 32 | 64;
export type RadianceCacheBounces = 1 | 2 | 3;

export interface VoxelBounds {
  readonly min: VoxelVec3;
  readonly max: VoxelVec3;
}

export interface VoxelReflectionsOptions {
  readonly resolution?: VoxelResolution;
  readonly bounds?: VoxelBounds;
  readonly roughnessCones?: boolean;
  readonly fallbackWithSsr?: boolean;
  readonly updateIntervalFrames?: number;
  /** Roughness cutoff below which exact 3D DDA mirror ray traversal is used (default `0.12`). */
  readonly mirrorRoughnessThreshold?: number;
  /** Screen-edge fade margin for smooth SSR-to-voxel blending (default `0.12`). */
  readonly ssrEdgeFade?: number;
}

export interface NormalizedVoxelReflectionsOptions {
  readonly resolution: VoxelResolution;
  readonly bounds: VoxelBounds;
  readonly roughnessCones: boolean;
  readonly fallbackWithSsr: boolean;
  readonly updateIntervalFrames: number;
  readonly mirrorRoughnessThreshold: number;
  readonly ssrEdgeFade: number;
}

export interface VoxelTraceResult {
  readonly radiance: VoxelVec3;
  readonly transmittance: number;
  readonly hit: boolean;
  readonly hitDistance: number;
  readonly steps: number;
}

export interface VoxelReflectionSample {
  readonly radiance: VoxelVec3;
  readonly voxelRadiance: VoxelVec3;
  readonly ssrMask: number;
  readonly mode: "dda-mirror" | "cone-trace";
  readonly transmittance: number;
}

export interface VoxelSsrInput {
  readonly color: VoxelVec3;
  readonly uv: readonly [number, number];
  readonly confidence: number;
}

export interface VoxelSurfaceInput {
  readonly position: VoxelVec3;
  readonly normal: VoxelVec3;
  readonly albedo: VoxelVec3;
  readonly emissive?: VoxelVec3;
  readonly opacity?: number;
}

export interface RadianceCacheOptions {
  readonly bounces?: RadianceCacheBounces;
  readonly resolution?: RadianceCacheResolution;
  readonly bounds?: VoxelBounds;
  readonly dynamicUpdate?: boolean;
  /** Diffuse bounce energy-conservation scale in `(0, 0.95]` (default `0.85`). */
  readonly energyConservation?: number;
}

export interface NormalizedRadianceCacheOptions {
  readonly bounces: RadianceCacheBounces;
  readonly resolution: RadianceCacheResolution;
  readonly bounds: VoxelBounds;
  readonly dynamicUpdate: boolean;
  readonly energyConservation: number;
}

export interface RadianceCacheDirectLight {
  readonly kind: "directional" | "point";
  /** World-space position for `"point"`, or unit direction TOWARD light for `"directional"`. */
  readonly positionOrDirection: VoxelVec3;
  readonly color: VoxelVec3;
  readonly intensity: number;
  readonly range?: number;
}

export interface RadianceCacheStepSummary {
  readonly bouncesExecuted: number;
  readonly occupiedVoxels: number;
  readonly bounceEnergies: readonly number[];
  readonly totalEnergy: number;
}

export interface EquirectangularHdrBuffer {
  readonly width: number;
  readonly height: number;
  /** Row-major linear float RGB (`w * h * 3`) or RGBA (`w * h * 4`) equirectangular pixels. */
  readonly data: Float32Array;
  readonly channels?: 3 | 4;
}

export interface EnvironmentLightExtractionOptions {
  /** Maximum shadow-casting lights to extract in `[1, 16]` (default `3`). */
  readonly maxLights?: number;
  /** Whether extracted lights enable shadow casting (default `true`). */
  readonly castShadows?: boolean;
  /** Peak luminance multiple over environment mean separating concentrated sun/key peaks (default `4.0`). */
  readonly sunThreshold?: number;
  /** Minimum angular separation in degrees between extracted light lobes (default `12`). */
  readonly minSeparationDeg?: number;
}

export interface ExtractedEnvironmentLight {
  readonly kind: "directional" | "spot";
  /** Unit world-space direction pointing TOWARD the light source (matches `HdrEquirect.ts`). */
  readonly direction: VoxelVec3;
  /** Normalized linear RGB chromaticity `[r, g, b]` with max channel = 1. */
  readonly color: VoxelVec3;
  /** Integrated irradiance intensity matching the HDRI lobe solid angle. */
  readonly intensity: number;
  /** Effective angular half-radius in radians (drives PCSS penumbra softness). */
  readonly angularRadiusRad: number;
  readonly castShadow: boolean;
  /** Fraction of total environment luminance energy captured by this lobe. */
  readonly energyFraction: number;
}

export interface EnvironmentLightExtractionResult {
  readonly lights: readonly ExtractedEnvironmentLight[];
  /** Nine-band real SH irradiance of the residual environment after subtracting extracted direct lights. */
  readonly residualAmbientSh9: readonly VoxelVec3[];
  readonly totalEnvironmentLuminance: number;
  readonly meanLuminance: number;
}

export interface LightMapBakerOptions {
  /** Hemisphere samples per texel in `[1, 4096]` (default `64`). */
  readonly samples?: number;
  /** Square lightmap resolution in `[4, 2048]` (default `64`). */
  readonly resolution?: number;
  /** Project directional irradiance into 9-band SH9 coefficients per texel (default `true`). */
  readonly sh9?: boolean;
  /** Ambient occlusion reach in world meters (default `2.5`). */
  readonly aoRadius?: number;
  /** Max indirect gather distance in world meters (default grid diagonal). */
  readonly maxDistance?: number;
}

export interface LightMapTexelSample {
  readonly x: number;
  readonly y: number;
  readonly position: VoxelVec3;
  readonly normal: VoxelVec3;
}

export interface LightMapBakeResult {
  readonly resolution: number;
  readonly samples: number;
  readonly completedTexels: number;
  readonly totalTexels: number;
  readonly progress: number;
  /** RGBA32F linear irradiance (RGB) + ambient occlusion (A). */
  readonly diffuseIrradiance: Float32Array;
  /** Scalar ambient occlusion in `[0, 1]` per texel. */
  readonly ambientOcclusion: Float32Array;
  /** 27 floats per texel (9 RGB bands) when `sh9` is true, else `null`. */
  readonly sh9Bands: Float32Array | null;
}

const PI = Math.PI;
const TWO_PI = Math.PI * 2;
const DEFAULT_BOUNDS: VoxelBounds = Object.freeze({
  min: [-16, -4, -16] as const,
  max: [16, 28, 16] as const
});

// Six canonical diffuse cone directions in tangent space (1 zenith + 5 ring at 60 deg)
// with cosine-weighted normalized lobe weights summing to 1.0 (Crassin et al. 2011).
const DIFFUSE_CONE_DIRS: readonly VoxelVec3[] = Object.freeze([
  [0, 0, 1],
  [0.8660254, 0, 0.5],
  [0.2676166, 0.8236391, 0.5],
  [-0.7006293, 0.509037, 0.5],
  [-0.7006293, -0.509037, 0.5],
  [0.2676166, -0.8236391, 0.5]
]);
const DIFFUSE_CONE_WEIGHTS: readonly number[] = Object.freeze([0.25, 0.15, 0.15, 0.15, 0.15, 0.15]);
const DIFFUSE_CONE_HALF_ANGLE = PI / 6; // 30 deg half-angle (60 deg full cone)

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function assertVec3(v: VoxelVec3, label: string): void {
  if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === "number" && Number.isFinite(n))) {
    throw new RangeError(`${label} must be three finite numbers.`);
  }
}

function validateBounds(bounds: VoxelBounds | undefined, label: string): VoxelBounds {
  const b = bounds ?? DEFAULT_BOUNDS;
  assertVec3(b.min, `${label}.min`);
  assertVec3(b.max, `${label}.max`);
  for (let i = 0; i < 3; i++) {
    if (b.max[i]! <= b.min[i]!) {
      throw new RangeError(`${label}.max[${i}] must be strictly greater than ${label}.min[${i}].`);
    }
  }
  return Object.freeze({
    min: [b.min[0], b.min[1], b.min[2]] as const,
    max: [b.max[0], b.max[1], b.max[2]] as const
  });
}

function normalize3(v: VoxelVec3, fallback: VoxelVec3 = [0, 1, 0]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len <= 1e-12) return [fallback[0], fallback[1], fallback[2]];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function cross3(a: VoxelVec3, b: VoxelVec3): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function buildOrthonormalBasis(n: VoxelVec3): readonly [VoxelVec3, VoxelVec3, VoxelVec3] {
  const N = normalize3(n, [0, 1, 0]);
  const ref: VoxelVec3 = Math.abs(N[1]) < 0.98 ? [0, 1, 0] : [1, 0, 0];
  const T = normalize3(cross3(ref, N));
  const B = normalize3(cross3(N, T));
  return [T, B, N];
}

/** Validates and normalizes `VoxelReflectionsOptions`, throwing `RangeError` on invalid options. */
export function normalizeVoxelReflectionsOptions(
  options: VoxelReflectionsOptions = {}
): NormalizedVoxelReflectionsOptions {
  const resolution = options.resolution ?? 64;
  if (resolution !== 32 && resolution !== 64 && resolution !== 128) {
    throw new RangeError(`Voxel reflection resolution must be 32, 64, or 128, got ${String(resolution)}.`);
  }
  const bounds = validateBounds(options.bounds, "Voxel reflection bounds");
  const updateIntervalFrames = options.updateIntervalFrames ?? 1;
  if (!Number.isInteger(updateIntervalFrames) || updateIntervalFrames < 1 || updateIntervalFrames > 60) {
    throw new RangeError("Voxel reflection updateIntervalFrames must be an integer in [1, 60].");
  }
  const mirrorRoughnessThreshold = options.mirrorRoughnessThreshold ?? 0.12;
  if (!Number.isFinite(mirrorRoughnessThreshold) || mirrorRoughnessThreshold < 0 || mirrorRoughnessThreshold > 1) {
    throw new RangeError("Voxel reflection mirrorRoughnessThreshold must be finite in [0, 1].");
  }
  const ssrEdgeFade = options.ssrEdgeFade ?? 0.12;
  if (!Number.isFinite(ssrEdgeFade) || ssrEdgeFade <= 0 || ssrEdgeFade >= 0.5) {
    throw new RangeError("Voxel reflection ssrEdgeFade must be finite in (0, 0.5).");
  }
  return Object.freeze({
    resolution,
    bounds,
    roughnessCones: options.roughnessCones ?? true,
    fallbackWithSsr: options.fallbackWithSsr ?? true,
    updateIntervalFrames,
    mirrorRoughnessThreshold,
    ssrEdgeFade
  });
}

/** Smooth Hermite screen-edge SSR blend mask in `[0, 1]`; eliminates off-screen SSR holes. */
export function computeSsrBlendMask(
  ssrUv: readonly [number, number],
  ssrConfidence: number,
  edgeMargin: number = 0.12
): number {
  if (!Number.isFinite(ssrUv[0]) || !Number.isFinite(ssrUv[1]) || !Number.isFinite(ssrConfidence)) {
    throw new RangeError("computeSsrBlendMask requires finite uv and confidence.");
  }
  if (!Number.isFinite(edgeMargin) || edgeMargin <= 0 || edgeMargin >= 0.5) {
    throw new RangeError("computeSsrBlendMask edgeMargin must be finite in (0, 0.5).");
  }
  const conf = clamp(ssrConfidence, 0, 1);
  if (conf <= 0 || ssrUv[0] <= 0 || ssrUv[0] >= 1 || ssrUv[1] <= 0 || ssrUv[1] >= 1) {
    return 0;
  }
  const smooth = (t: number): number => {
    const x = clamp(t, 0, 1);
    return x * x * (3 - 2 * x);
  };
  const edgeX = smooth(Math.min(ssrUv[0], 1 - ssrUv[0]) / edgeMargin);
  const edgeY = smooth(Math.min(ssrUv[1], 1 - ssrUv[1]) / edgeMargin);
  return conf * edgeX * edgeY;
}

/* ========================================================================== */
/* Camera-Independent 32³/64³/128³ Voxel Radiance Grid + DDA & 6-Cone Tracer  */
/* ========================================================================== */

interface VoxelMipLevel {
  readonly size: number;
  readonly rgba: Float32Array; // premultiplied linear RGB + opacity [0..1]
}

export class VoxelRadianceGrid {
  readonly options: NormalizedVoxelReflectionsOptions;
  readonly resolution: VoxelResolution;
  readonly bounds: VoxelBounds;
  readonly extent: VoxelVec3;
  readonly voxelSize: VoxelVec3;
  readonly minVoxelSize: number;
  readonly mipLevels: readonly VoxelMipLevel[];

  private mipDirty = false;
  private maxInjectedRadiance = 0;

  constructor(options: VoxelReflectionsOptions = {}) {
    this.options = normalizeVoxelReflectionsOptions(options);
    this.resolution = this.options.resolution;
    this.bounds = this.options.bounds;
    this.extent = [
      this.bounds.max[0] - this.bounds.min[0],
      this.bounds.max[1] - this.bounds.min[1],
      this.bounds.max[2] - this.bounds.min[2]
    ];
    this.voxelSize = [
      this.extent[0] / this.resolution,
      this.extent[1] / this.resolution,
      this.extent[2] / this.resolution
    ];
    this.minVoxelSize = Math.min(this.voxelSize[0], this.voxelSize[1], this.voxelSize[2]);

    const levels: VoxelMipLevel[] = [];
    let s = this.resolution as number;
    while (s >= 1) {
      levels.push({ size: s, rgba: new Float32Array(s * s * s * 4) });
      if (s === 1) break;
      s = Math.max(1, s >> 1);
    }
    this.mipLevels = Object.freeze(levels);
  }

  /** Clears all mip levels to zero radiance and zero opacity. */
  clear(): void {
    for (const level of this.mipLevels) {
      level.rgba.fill(0);
    }
    this.mipDirty = false;
    this.maxInjectedRadiance = 0;
  }

  /** Converts a world-space point into continuous voxel coordinates `[0, resolution)`. */
  worldToVoxelCoord(pos: VoxelVec3): [number, number, number] {
    return [
      ((pos[0] - this.bounds.min[0]) / this.extent[0]) * this.resolution,
      ((pos[1] - this.bounds.min[1]) / this.extent[1]) * this.resolution,
      ((pos[2] - this.bounds.min[2]) / this.extent[2]) * this.resolution
    ];
  }

  /** Injects a single world-space radiating voxel into mip 0 (clamped non-negative, premultiplied by opacity). */
  injectVoxel(worldPos: VoxelVec3, radiance: VoxelVec3, opacity: number = 1.0): boolean {
    assertVec3(worldPos, "Voxel worldPos");
    assertVec3(radiance, "Voxel radiance");
    if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
      throw new RangeError("Voxel opacity must be finite in [0, 1].");
    }
    const [fx, fy, fz] = this.worldToVoxelCoord(worldPos);
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const iz = Math.floor(fz);
    if (ix < 0 || ix >= this.resolution || iy < 0 || iy >= this.resolution || iz < 0 || iz >= this.resolution) {
      return false;
    }
    this.setBaseCell(ix, iy, iz, radiance, opacity);
    return true;
  }

  /** Directly writes a base-mip voxel cell by integer coordinates `(ix, iy, iz)`. */
  setBaseCell(ix: number, iy: number, iz: number, radiance: VoxelVec3, opacity: number): void {
    const n = this.resolution;
    const base = this.mipLevels[0]!.rgba;
    const off = ((iz * n + iy) * n + ix) * 4;
    const a = clamp(opacity, 0, 1);
    const r = Math.max(0, radiance[0]);
    const g = Math.max(0, radiance[1]);
    const b = Math.max(0, radiance[2]);
    this.maxInjectedRadiance = Math.max(this.maxInjectedRadiance, r, g, b);
    base[off] = r * a;
    base[off + 1] = g * a;
    base[off + 2] = b * a;
    base[off + 3] = a;
    this.mipDirty = true;
  }

  /** Fills an axis-aligned world-space box with constant radiance and opacity. */
  injectBox(boxMin: VoxelVec3, boxMax: VoxelVec3, radiance: VoxelVec3, opacity: number = 1.0): number {
    assertVec3(boxMin, "Voxel boxMin");
    assertVec3(boxMax, "Voxel boxMax");
    assertVec3(radiance, "Voxel radiance");
    const [x0f, y0f, z0f] = this.worldToVoxelCoord(boxMin);
    const [x1f, y1f, z1f] = this.worldToVoxelCoord(boxMax);
    const n = this.resolution;
    const ix0 = Math.max(0, Math.floor(Math.min(x0f, x1f)));
    const iy0 = Math.max(0, Math.floor(Math.min(y0f, y1f)));
    const iz0 = Math.max(0, Math.floor(Math.min(z0f, z1f)));
    const ix1 = Math.min(n - 1, Math.floor(Math.max(x0f, x1f)));
    const iy1 = Math.min(n - 1, Math.floor(Math.max(y0f, y1f)));
    const iz1 = Math.min(n - 1, Math.floor(Math.max(z0f, z1f)));
    let count = 0;
    for (let z = iz0; z <= iz1; z++) {
      for (let y = iy0; y <= iy1; y++) {
        for (let x = ix0; x <= ix1; x++) {
          this.setBaseCell(x, y, z, radiance, opacity);
          count++;
        }
      }
    }
    return count;
  }

  /**
   * Rebuilds the conservative 2×2×2 box-filtered radiance mip pyramid (`N³ -> ... -> 1³`).
   * Because every parent cell is the convex mean of 8 children, total radiance never increases.
   */
  rebuildMipmaps(): void {
    for (let lvl = 1; lvl < this.mipLevels.length; lvl++) {
      const prev = this.mipLevels[lvl - 1]!;
      const cur = this.mipLevels[lvl]!;
      const ps = prev.size;
      const cs = cur.size;
      const src = prev.rgba;
      const dst = cur.rgba;

      for (let z = 0; z < cs; z++) {
        const z0 = z * 2;
        const z1 = Math.min(ps - 1, z0 + 1);
        for (let y = 0; y < cs; y++) {
          const y0 = y * 2;
          const y1 = Math.min(ps - 1, y0 + 1);
          for (let x = 0; x < cs; x++) {
            const x0 = x * 2;
            const x1 = Math.min(ps - 1, x0 + 1);
            let sr = 0, sg = 0, sb = 0, sa = 0;
            const xs = [x0, x1];
            const ys = [y0, y1];
            const zs = [z0, z1];
            for (const sz of zs) {
              for (const sy of ys) {
                for (const sx of xs) {
                  const off = ((sz * ps + sy) * ps + sx) * 4;
                  sr += src[off]!;
                  sg += src[off + 1]!;
                  sb += src[off + 2]!;
                  sa += src[off + 3]!;
                }
              }
            }
            const dOff = ((z * cs + y) * cs + x) * 4;
            dst[dOff] = sr * 0.125;
            dst[dOff + 1] = sg * 0.125;
            dst[dOff + 2] = sb * 0.125;
            dst[dOff + 3] = Math.min(1, sa * 0.125);
          }
        }
      }
    }
    this.mipDirty = false;
  }

  /** Returns the peak radiance ever injected into this grid (energy conservation bound). */
  peakInjectedRadiance(): number {
    return this.maxInjectedRadiance;
  }

  /** Trilinearly samples a continuous mip level at normalized UVW in `[0, 1]^3`. */
  sampleTrilinear(u: number, v: number, w: number, mipFloat: number): [number, number, number, number] {
    if (this.mipDirty) this.rebuildMipmaps();
    if (u < 0 || u > 1 || v < 0 || v > 1 || w < 0 || w > 1) return [0, 0, 0, 0];
    const maxMip = this.mipLevels.length - 1;
    const m = clamp(mipFloat, 0, maxMip);
    const m0 = Math.floor(m);
    const m1 = Math.min(maxMip, m0 + 1);
    const mt = m - m0;

    const s0 = this.sampleLevelTrilinear(this.mipLevels[m0]!, u, v, w);
    if (m0 === m1 || mt <= 1e-6) return s0;
    const s1 = this.sampleLevelTrilinear(this.mipLevels[m1]!, u, v, w);
    return [
      s0[0] * (1 - mt) + s1[0] * mt,
      s0[1] * (1 - mt) + s1[1] * mt,
      s0[2] * (1 - mt) + s1[2] * mt,
      s0[3] * (1 - mt) + s1[3] * mt
    ];
  }

  private sampleLevelTrilinear(level: VoxelMipLevel, u: number, v: number, w: number): [number, number, number, number] {
    const s = level.size;
    const data = level.rgba;
    const fx = clamp(u * s - 0.5, 0, s - 1);
    const fy = clamp(v * s - 0.5, 0, s - 1);
    const fz = clamp(w * s - 0.5, 0, s - 1);
    const x0 = Math.floor(fx), x1 = Math.min(s - 1, x0 + 1), tx = fx - x0;
    const y0 = Math.floor(fy), y1 = Math.min(s - 1, y0 + 1), ty = fy - y0;
    const z0 = Math.floor(fz), z1 = Math.min(s - 1, z0 + 1), tz = fz - z0;

    let r = 0, g = 0, b = 0, a = 0;
    for (let dz = 0; dz <= 1; dz++) {
      const wz = dz === 0 ? 1 - tz : tz;
      const iz = dz === 0 ? z0 : z1;
      for (let dy = 0; dy <= 1; dy++) {
        const wy = dy === 0 ? 1 - ty : ty;
        const iy = dy === 0 ? y0 : y1;
        for (let dx = 0; dx <= 1; dx++) {
          const wx = dx === 0 ? 1 - tx : tx;
          const ix = dx === 0 ? x0 : x1;
          const weight = wx * wy * wz;
          const off = ((iz * s + iy) * s + ix) * 4;
          r += data[off]! * weight;
          g += data[off + 1]! * weight;
          b += data[off + 2]! * weight;
          a += data[off + 3]! * weight;
        }
      }
    }
    return [r, g, b, a];
  }

  /**
   * Exact 3D Amanatides-Woo DDA voxel mirror ray traversal (`roughness < 0.12`).
   * Traverses base mip 0 cell-by-cell with zero missed thin surfaces.
   */
  traceMirrorDda(
    origin: VoxelVec3,
    direction: VoxelVec3,
    maxDistance?: number
  ): VoxelTraceResult {
    assertVec3(origin, "DDA ray origin");
    assertVec3(direction, "DDA ray direction");
    const dir = normalize3(direction, [0, 1, 0]);
    const diag = Math.hypot(this.extent[0], this.extent[1], this.extent[2]);
    const maxDist = maxDistance ?? diag;
    if (!Number.isFinite(maxDist) || maxDist <= 0) {
      throw new RangeError("DDA maxDistance must be finite and positive.");
    }

    // Intersect ray with world AABB [min, max].
    let tMin = this.minVoxelSize * 0.75; // avoid immediate self-hit
    let tMax = maxDist;
    for (let axis = 0; axis < 3; axis++) {
      const o = origin[axis]!;
      const d = dir[axis]!;
      const bMin = this.bounds.min[axis]!;
      const bMax = this.bounds.max[axis]!;
      if (Math.abs(d) <= 1e-10) {
        if (o < bMin || o > bMax) {
          return { radiance: [0, 0, 0], transmittance: 1, hit: false, hitDistance: maxDist, steps: 0 };
        }
      } else {
        const inv = 1 / d;
        let t0 = (bMin - o) * inv;
        let t1 = (bMax - o) * inv;
        if (t0 > t1) { const tmp = t0; t0 = t1; t1 = tmp; }
        tMin = Math.max(tMin, t0);
        tMax = Math.min(tMax, t1);
        if (tMax < tMin) {
          return { radiance: [0, 0, 0], transmittance: 1, hit: false, hitDistance: maxDist, steps: 0 };
        }
      }
    }

    const startWorld: VoxelVec3 = [
      origin[0] + dir[0] * tMin,
      origin[1] + dir[1] * tMin,
      origin[2] + dir[2] * tMin
    ];
    const [vx, vy, vz] = this.worldToVoxelCoord(startWorld);
    const n = this.resolution;
    let ix = clamp(Math.floor(vx), 0, n - 1);
    let iy = clamp(Math.floor(vy), 0, n - 1);
    let iz = clamp(Math.floor(vz), 0, n - 1);

    const stepX = dir[0] >= 0 ? 1 : -1;
    const stepY = dir[1] >= 0 ? 1 : -1;
    const stepZ = dir[2] >= 0 ? 1 : -1;

    const tDeltaX = Math.abs(dir[0]) > 1e-10 ? this.voxelSize[0] / Math.abs(dir[0]) : Number.POSITIVE_INFINITY;
    const tDeltaY = Math.abs(dir[1]) > 1e-10 ? this.voxelSize[1] / Math.abs(dir[1]) : Number.POSITIVE_INFINITY;
    const tDeltaZ = Math.abs(dir[2]) > 1e-10 ? this.voxelSize[2] / Math.abs(dir[2]) : Number.POSITIVE_INFINITY;

    const nextBoundX = this.bounds.min[0] + (stepX > 0 ? ix + 1 : ix) * this.voxelSize[0];
    const nextBoundY = this.bounds.min[1] + (stepY > 0 ? iy + 1 : iy) * this.voxelSize[1];
    const nextBoundZ = this.bounds.min[2] + (stepZ > 0 ? iz + 1 : iz) * this.voxelSize[2];

    let tMaxX = Math.abs(dir[0]) > 1e-10 ? (nextBoundX - origin[0]) / dir[0] : Number.POSITIVE_INFINITY;
    let tMaxY = Math.abs(dir[1]) > 1e-10 ? (nextBoundY - origin[1]) / dir[1] : Number.POSITIVE_INFINITY;
    let tMaxZ = Math.abs(dir[2]) > 1e-10 ? (nextBoundZ - origin[2]) / dir[2] : Number.POSITIVE_INFINITY;

    const base = this.mipLevels[0]!.rgba;
    const maxSteps = n * 3;
    let accR = 0, accG = 0, accB = 0, accA = 0;
    let tCur = tMin;
    let hitDist = maxDist;
    let hit = false;
    let steps = 0;

    while (steps < maxSteps && tCur <= tMax && ix >= 0 && ix < n && iy >= 0 && iy < n && iz >= 0 && iz < n) {
      steps++;
      const off = ((iz * n + iy) * n + ix) * 4;
      const a = base[off + 3]!;
      if (a > 1e-4) {
        if (!hit) { hit = true; hitDist = tCur; }
        const remain = 1 - accA;
        accR += remain * base[off]!;
        accG += remain * base[off + 1]!;
        accB += remain * base[off + 2]!;
        accA += remain * a;
        if (accA >= 0.99) { accA = 1; break; }
      }
      if (tMaxX < tMaxY && tMaxX < tMaxZ) {
        tCur = tMaxX;
        tMaxX += tDeltaX;
        ix += stepX;
      } else if (tMaxY < tMaxZ) {
        tCur = tMaxY;
        tMaxY += tDeltaY;
        iy += stepY;
      } else {
        tCur = tMaxZ;
        tMaxZ += tDeltaZ;
        iz += stepZ;
      }
    }

    return {
      radiance: [accR, accG, accB],
      transmittance: clamp(1 - accA, 0, 1),
      hit,
      hitDistance: hitDist,
      steps
    };
  }

  /** Front-to-back mipmap cone trace conserving radiance energy (`acc += (1 - alpha) * sample`). */
  traceCone(
    origin: VoxelVec3,
    direction: VoxelVec3,
    halfAngle: number,
    maxDistance?: number
  ): VoxelTraceResult {
    assertVec3(origin, "Voxel cone origin");
    assertVec3(direction, "Voxel cone direction");
    if (!Number.isFinite(halfAngle) || halfAngle <= 0 || halfAngle >= PI * 0.49) {
      throw new RangeError("Voxel cone halfAngle must be finite in (0, PI/2).");
    }
    if (this.mipDirty) this.rebuildMipmaps();

    const dir = normalize3(direction, [0, 1, 0]);
    const diag = Math.hypot(this.extent[0], this.extent[1], this.extent[2]);
    const maxDist = maxDistance ?? diag;
    if (!Number.isFinite(maxDist) || maxDist <= 0) {
      throw new RangeError("Voxel cone maxDistance must be finite and positive.");
    }

    const tanHalf = Math.tan(halfAngle);
    let t = this.minVoxelSize * 1.15;
    let accR = 0, accG = 0, accB = 0, accA = 0;
    let hit = false;
    let hitDist = maxDist;
    let steps = 0;
    const maxSteps = 96;

    while (t < maxDist && accA < 0.985 && steps < maxSteps) {
      steps++;
      const px = origin[0] + dir[0] * t;
      const py = origin[1] + dir[1] * t;
      const pz = origin[2] + dir[2] * t;
      const u = (px - this.bounds.min[0]) / this.extent[0];
      const v = (py - this.bounds.min[1]) / this.extent[1];
      const w = (pz - this.bounds.min[2]) / this.extent[2];
      if (u < 0 || u > 1 || v < 0 || v > 1 || w < 0 || w > 1) {
        if (t > this.minVoxelSize * 2) break;
        t += this.minVoxelSize;
        continue;
      }
      const diameter = Math.max(this.minVoxelSize, 2 * t * tanHalf);
      const mip = Math.log2(diameter / this.minVoxelSize);
      const [sr, sg, sb, sa] = this.sampleTrilinear(u, v, w, mip);
      if (sa > 1e-4) {
        if (!hit) { hit = true; hitDist = t; }
        const remain = 1 - accA;
        accR += remain * sr;
        accG += remain * sg;
        accB += remain * sb;
        accA += remain * sa;
      }
      t += Math.max(this.minVoxelSize * 0.5, diameter * 0.5);
    }

    return {
      radiance: [accR, accG, accB],
      transmittance: clamp(1 - accA, 0, 1),
      hit,
      hitDistance: hitDist,
      steps
    };
  }

  /** Traces 6 cosine-weighted hemisphere diffuse radiance cones around `normal`. */
  traceDiffuseHemisphereCones(origin: VoxelVec3, normal: VoxelVec3, maxDistance?: number): {
    readonly irradiance: VoxelVec3;
    readonly visibility: number;
  } {
    const [T, B, N] = buildOrthonormalBasis(normal);
    const biasedOrigin: VoxelVec3 = [
      origin[0] + N[0] * this.minVoxelSize * 0.65,
      origin[1] + N[1] * this.minVoxelSize * 0.65,
      origin[2] + N[2] * this.minVoxelSize * 0.65
    ];
    let r = 0, g = 0, b = 0, vis = 0;
    for (let i = 0; i < DIFFUSE_CONE_DIRS.length; i++) {
      const local = DIFFUSE_CONE_DIRS[i]!;
      const weight = DIFFUSE_CONE_WEIGHTS[i]!;
      const worldDir: VoxelVec3 = [
        T[0] * local[0] + B[0] * local[1] + N[0] * local[2],
        T[1] * local[0] + B[1] * local[1] + N[1] * local[2],
        T[2] * local[0] + B[2] * local[1] + N[2] * local[2]
      ];
      const cone = this.traceCone(biasedOrigin, worldDir, DIFFUSE_CONE_HALF_ANGLE, maxDistance);
      r += cone.radiance[0] * weight;
      g += cone.radiance[1] * weight;
      b += cone.radiance[2] * weight;
      vis += cone.transmittance * weight;
    }
    return { irradiance: [r, g, b], visibility: clamp(vis, 0, 1) };
  }

  /**
   * Evaluates camera-independent voxel reflections:
   * - `roughness < mirrorRoughnessThreshold` (default `0.12`): exact 3D DDA mirror ray traversal.
   * - `roughness >= mirrorRoughnessThreshold`: roughness-widened radiance mip cone + 6-cone blend.
   * - Smoothly blends with optional SSR sample via `computeSsrBlendMask` to remove off-screen SSR holes.
   */
  evaluateReflections(
    origin: VoxelVec3,
    normal: VoxelVec3,
    viewDir: VoxelVec3,
    roughness: number,
    ssr?: VoxelSsrInput
  ): VoxelReflectionSample {
    assertVec3(origin, "Reflection origin");
    assertVec3(normal, "Reflection normal");
    assertVec3(viewDir, "Reflection viewDir");
    if (!Number.isFinite(roughness) || roughness < 0 || roughness > 1) {
      throw new RangeError("Reflection roughness must be finite in [0, 1].");
    }

    const N = normalize3(normal, [0, 1, 0]);
    const V = normalize3(viewDir, [0, 0, 1]);
    const nDotV = N[0] * V[0] + N[1] * V[1] + N[2] * V[2];
    const R = normalize3([
      2 * nDotV * N[0] - V[0],
      2 * nDotV * N[1] - V[1],
      2 * nDotV * N[2] - V[2]
    ], N);

    let voxelRadiance: VoxelVec3;
    let transmittance: number;
    let mode: "dda-mirror" | "cone-trace";

    if (roughness < this.options.mirrorRoughnessThreshold) {
      const dda = this.traceMirrorDda(origin, R);
      voxelRadiance = dda.radiance;
      transmittance = dda.transmittance;
      mode = "dda-mirror";
    } else if (this.options.roughnessCones) {
      const alpha = roughness * roughness;
      const halfAngle = clamp(alpha * PI * 0.35, 0.04, PI * 0.42);
      const specCone = this.traceCone(origin, R, halfAngle);
      const diffMix = clamp((roughness - 0.55) / 0.45, 0, 1);
      if (diffMix > 0) {
        const diff = this.traceDiffuseHemisphereCones(origin, N);
        voxelRadiance = [
          specCone.radiance[0] * (1 - diffMix) + diff.irradiance[0] * diffMix,
          specCone.radiance[1] * (1 - diffMix) + diff.irradiance[1] * diffMix,
          specCone.radiance[2] * (1 - diffMix) + diff.irradiance[2] * diffMix
        ];
        transmittance = specCone.transmittance * (1 - diffMix) + diff.visibility * diffMix;
      } else {
        voxelRadiance = specCone.radiance;
        transmittance = specCone.transmittance;
      }
      mode = "cone-trace";
    } else {
      const cone = this.traceCone(origin, R, 0.06);
      voxelRadiance = cone.radiance;
      transmittance = cone.transmittance;
      mode = "cone-trace";
    }

    const ssrMask = this.options.fallbackWithSsr && ssr
      ? computeSsrBlendMask(ssr.uv, ssr.confidence, this.options.ssrEdgeFade)
      : 0;

    const radiance: VoxelVec3 = ssr && ssrMask > 0
      ? [
          ssr.color[0] * ssrMask + voxelRadiance[0] * (1 - ssrMask),
          ssr.color[1] * ssrMask + voxelRadiance[1] * (1 - ssrMask),
          ssr.color[2] * ssrMask + voxelRadiance[2] * (1 - ssrMask)
        ]
      : voxelRadiance;

    return { radiance, voxelRadiance, ssrMask, mode, transmittance };
  }

  /** Packs grid metadata into GPU-ready 16-byte aligned uniforms. */
  packUniforms(): Readonly<Record<string, number | readonly number[]>> {
    return Object.freeze({
      u_voxelBoundsMin: [this.bounds.min[0], this.bounds.min[1], this.bounds.min[2], this.resolution] as const,
      u_voxelBoundsMax: [this.bounds.max[0], this.bounds.max[1], this.bounds.max[2], this.mipLevels.length] as const,
      u_voxelParams: [
        this.options.mirrorRoughnessThreshold,
        this.options.ssrEdgeFade,
        this.options.roughnessCones ? 1 : 0,
        this.options.fallbackWithSsr ? 1 : 0
      ] as const
    });
  }
}

/* ========================================================================== */
/* Zero-Bake Online Multi-Bounce Diffuse GI (`RadianceCacheSystem`)           */
/* ========================================================================== */

interface OccupiedSurfaceVoxel {
  readonly ix: number;
  readonly iy: number;
  readonly iz: number;
  readonly position: VoxelVec3;
  readonly normal: VoxelVec3;
  readonly albedo: VoxelVec3;
  readonly emissive: VoxelVec3;
  readonly opacity: number;
}

/** Validates and normalizes `RadianceCacheOptions`, throwing `RangeError` on invalid options. */
export function normalizeRadianceCacheOptions(
  options: RadianceCacheOptions = {}
): NormalizedRadianceCacheOptions {
  const bounces = options.bounces ?? 2;
  if (bounces !== 1 && bounces !== 2 && bounces !== 3) {
    throw new RangeError(`Radiance cache bounces must be 1, 2, or 3, got ${String(bounces)}.`);
  }
  const resolution = options.resolution ?? 32;
  if (resolution !== 32 && resolution !== 64) {
    throw new RangeError(`Radiance cache resolution must be 32 or 64, got ${String(resolution)}.`);
  }
  const bounds = validateBounds(options.bounds, "Radiance cache bounds");
  const energyConservation = options.energyConservation ?? 0.85;
  if (!Number.isFinite(energyConservation) || energyConservation <= 0 || energyConservation > 0.95) {
    throw new RangeError("Radiance cache energyConservation must be finite in (0, 0.95].");
  }
  return Object.freeze({
    bounces,
    resolution,
    bounds,
    dynamicUpdate: options.dynamicUpdate ?? true,
    energyConservation
  });
}

/**
 * Zero-bake online multi-bounce diffuse GI built atop `VoxelRadianceGrid`.
 * Reacts instantaneously to moving lights and moving geometry with strict energy conservation.
 */
export class RadianceCacheSystem {
  readonly options: NormalizedRadianceCacheOptions;
  readonly grid: VoxelRadianceGrid;

  private readonly surfaces = new Map<number, OccupiedSurfaceVoxel>();
  private lastBounceEnergies: readonly number[] = [];

  constructor(options: RadianceCacheOptions = {}) {
    this.options = normalizeRadianceCacheOptions(options);
    this.grid = new VoxelRadianceGrid({
      resolution: this.options.resolution,
      bounds: this.options.bounds,
      roughnessCones: true,
      fallbackWithSsr: false
    });
  }

  /** Registers or updates surface voxels (albedo, normal, optional emissive) in the cache. */
  setSurfaces(surfaces: readonly VoxelSurfaceInput[], replace: boolean = true): number {
    if (replace) this.surfaces.clear();
    const n = this.options.resolution;
    let added = 0;
    for (const s of surfaces) {
      assertVec3(s.position, "RadianceCache surface position");
      assertVec3(s.normal, "RadianceCache surface normal");
      assertVec3(s.albedo, "RadianceCache surface albedo");
      const [fx, fy, fz] = this.grid.worldToVoxelCoord(s.position);
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const iz = Math.floor(fz);
      if (ix < 0 || ix >= n || iy < 0 || iy >= n || iz < 0 || iz >= n) continue;
      const key = (iz * n + iy) * n + ix;
      const worldCenter: VoxelVec3 = [
        this.grid.bounds.min[0] + (ix + 0.5) * this.grid.voxelSize[0],
        this.grid.bounds.min[1] + (iy + 0.5) * this.grid.voxelSize[1],
        this.grid.bounds.min[2] + (iz + 0.5) * this.grid.voxelSize[2]
      ];
      const em = s.emissive ?? ([0, 0, 0] as const);
      this.surfaces.set(key, {
        ix,
        iy,
        iz,
        position: worldCenter,
        normal: normalize3(s.normal, [0, 1, 0]),
        // Clamp diffuse albedo <= 0.92 for physical energy conservation.
        albedo: [clamp(s.albedo[0], 0, 0.92), clamp(s.albedo[1], 0, 0.92), clamp(s.albedo[2], 0, 0.92)],
        emissive: [Math.max(0, em[0]), Math.max(0, em[1]), Math.max(0, em[2])],
        opacity: clamp(s.opacity ?? 1, 0, 1)
      });
      added++;
    }
    return added;
  }

  /**
   * Executes online direct lighting injection + `bounces` iterative 6-cone indirect propagation passes.
   * Immediately reflects moved lights or moved geometry without any pre-bake.
   */
  update(lights: readonly RadianceCacheDirectLight[], surfacesOverride?: readonly VoxelSurfaceInput[]): RadianceCacheStepSummary {
    if (surfacesOverride) {
      this.setSurfaces(surfacesOverride, true);
    }
    this.grid.clear();

    const surfaceList = Array.from(this.surfaces.values());
    const directR = new Float32Array(surfaceList.length);
    const directG = new Float32Array(surfaceList.length);
    const directB = new Float32Array(surfaceList.length);

    // Bounce 0: direct illumination + emissive injection at every occupied surface voxel.
    let directEnergy = 0;
    for (let i = 0; i < surfaceList.length; i++) {
      const sv = surfaceList[i]!;
      let ir = 0, ig = 0, ib = 0;
      for (const light of lights) {
        if (!Number.isFinite(light.intensity) || light.intensity <= 0) continue;
        let lDir: [number, number, number];
        let atten = 1;
        if (light.kind === "directional") {
          lDir = normalize3(light.positionOrDirection, [0, 1, 0]);
        } else {
          const dx = light.positionOrDirection[0] - sv.position[0];
          const dy = light.positionOrDirection[1] - sv.position[1];
          const dz = light.positionOrDirection[2] - sv.position[2];
          const d2 = dx * dx + dy * dy + dz * dz;
          const dist = Math.sqrt(Math.max(d2, 1e-6));
          lDir = [dx / dist, dy / dist, dz / dist];
          const range = light.range ?? 16;
          const windowFade = clamp(1 - Math.pow(dist / Math.max(range, 1e-3), 4), 0, 1);
          atten = (windowFade * windowFade) / (1 + d2);
        }
        const nDotL = Math.max(0, sv.normal[0] * lDir[0] + sv.normal[1] * lDir[1] + sv.normal[2] * lDir[2]);
        const scale = (nDotL * light.intensity * atten) / PI;
        ir += light.color[0] * scale;
        ig += light.color[1] * scale;
        ib += light.color[2] * scale;
      }
      const r = sv.emissive[0] + sv.albedo[0] * ir;
      const g = sv.emissive[1] + sv.albedo[1] * ig;
      const b = sv.emissive[2] + sv.albedo[2] * ib;
      directR[i] = r;
      directG[i] = g;
      directB[i] = b;
      this.grid.setBaseCell(sv.ix, sv.iy, sv.iz, [r, g, b], sv.opacity);
      directEnergy += (r + g + b) / 3;
    }
    this.grid.rebuildMipmaps();

    const bounceEnergies: number[] = [directEnergy];
    const nextR = new Float32Array(surfaceList.length);
    const nextG = new Float32Array(surfaceList.length);
    const nextB = new Float32Array(surfaceList.length);
    const eta = this.options.energyConservation;

    // Multi-bounce iterative 6-cone indirect propagation.
    for (let bounce = 0; bounce < this.options.bounces; bounce++) {
      let bounceTotal = 0;
      for (let i = 0; i < surfaceList.length; i++) {
        const sv = surfaceList[i]!;
        const gathered = this.grid.traceDiffuseHemisphereCones(sv.position, sv.normal);
        const r = directR[i]! + sv.albedo[0] * eta * gathered.irradiance[0];
        const g = directG[i]! + sv.albedo[1] * eta * gathered.irradiance[1];
        const b = directB[i]! + sv.albedo[2] * eta * gathered.irradiance[2];
        nextR[i] = r;
        nextG[i] = g;
        nextB[i] = b;
        bounceTotal += (r + g + b) / 3;
      }
      for (let i = 0; i < surfaceList.length; i++) {
        const sv = surfaceList[i]!;
        this.grid.setBaseCell(sv.ix, sv.iy, sv.iz, [nextR[i]!, nextG[i]!, nextB[i]!], sv.opacity);
      }
      this.grid.rebuildMipmaps();
      bounceEnergies.push(bounceTotal);
    }

    this.lastBounceEnergies = Object.freeze(bounceEnergies);
    return {
      bouncesExecuted: this.options.bounces,
      occupiedVoxels: surfaceList.length,
      bounceEnergies: this.lastBounceEnergies,
      totalEnergy: bounceEnergies[bounceEnergies.length - 1] ?? 0
    };
  }

  /** Queries diffuse multi-bounce indirect irradiance at any world-space shading point. */
  sampleIrradiance(worldPos: VoxelVec3, normal: VoxelVec3): VoxelVec3 {
    return this.grid.traceDiffuseHemisphereCones(worldPos, normal).irradiance;
  }

  /** Returns the recorded per-bounce energies from the most recent `update()`. */
  bounceEnergies(): readonly number[] {
    return this.lastBounceEnergies;
  }
}

/* ========================================================================== */
/* HDRI Importance-Sampled Shadow-Light Extractor (`extractLightsFromEnvironment`) */
/* ========================================================================== */

/** Maps equirectangular pixel center `(x, y)` to world-space unit direction matching `HdrEquirect.ts`. */
export function equirectPixelToDirection(x: number, y: number, width: number, height: number): [number, number, number] {
  const u = (x + 0.5) / width;
  const v = (y + 0.5) / height;
  const phi = (u - 0.5) * TWO_PI;
  const theta = v * PI;
  const sinTheta = Math.sin(theta);
  return [sinTheta * Math.cos(phi), Math.cos(theta), sinTheta * Math.sin(phi)];
}

/** Real 9-band SH basis matching `packages/rendering/src/SpecularPrefilter.ts`. */
export function shBasis9(dir: VoxelVec3): readonly [number, number, number, number, number, number, number, number, number] {
  const [x, y, z] = normalize3(dir, [0, 1, 0]);
  return [
    0.28209479177387814,
    0.4886025119029199 * y,
    0.4886025119029199 * z,
    0.4886025119029199 * x,
    1.0925484305920792 * x * y,
    1.0925484305920792 * y * z,
    0.31539156525252005 * (3 * z * z - 1),
    1.0925484305920792 * x * z,
    0.5462742152960396 * (x * x - y * y)
  ];
}

/** Evaluates cosine-convolved SH9 irradiance divided by PI (Ramamoorthi & Hanrahan). */
export function evaluateVoxelSh9Irradiance(bands: readonly VoxelVec3[], normal: VoxelVec3): VoxelVec3 {
  const [x, y, z] = normalize3(normal, [0, 1, 0]);
  const c1 = 0.429043;
  const c2 = 0.511664;
  const c3 = 0.743125;
  const c4 = 0.886227;
  const c5 = 0.247708;
  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const l00 = bands[0]?.[c] ?? 0;
    const l1m1 = bands[1]?.[c] ?? 0;
    const l10 = bands[2]?.[c] ?? 0;
    const l11 = bands[3]?.[c] ?? 0;
    const l2m2 = bands[4]?.[c] ?? 0;
    const l2m1 = bands[5]?.[c] ?? 0;
    const l20 = bands[6]?.[c] ?? 0;
    const l21 = bands[7]?.[c] ?? 0;
    const l22 = bands[8]?.[c] ?? 0;
    const irr =
      c1 * l22 * (x * x - y * y) +
      c3 * l20 * z * z +
      c4 * l00 -
      c5 * l20 +
      2 * c1 * (l2m2 * x * y + l21 * x * z + l2m1 * y * z) +
      2 * c2 * (l11 * x + l1m1 * y + l10 * z);
    out[c] = Math.max(0, irr / PI);
  }
  return out;
}

interface MedianCutRegion {
  x0: number;
  y0: number;
  x1: number; // exclusive
  y1: number; // exclusive
  energy: number;
}

/**
 * Extracts top `K` real shadow-casting directional/spot lights from any equirectangular HDRI
 * via luminance-lobe peak clustering + Debevec median-cut importance sampling, returning both
 * the extracted lights and the residual non-overlapping 9-band SH ambient irradiance.
 */
export function extractLightsFromEnvironment(
  hdr: EquirectangularHdrBuffer,
  options: EnvironmentLightExtractionOptions = {}
): EnvironmentLightExtractionResult {
  if (!Number.isInteger(hdr.width) || hdr.width < 2 || !Number.isInteger(hdr.height) || hdr.height < 2) {
    throw new RangeError("HDRI environment width and height must be integers >= 2.");
  }
  const texels = hdr.width * hdr.height;
  const channels: 3 | 4 = hdr.channels ?? (hdr.data.length === texels * 4 ? 4 : hdr.data.length === texels * 3 ? 3 : 4);
  if (hdr.data.length !== texels * channels) {
    throw new RangeError(`HDRI buffer length mismatch: expected ${texels * channels}, got ${hdr.data.length}.`);
  }

  const maxLights = options.maxLights ?? 3;
  if (!Number.isInteger(maxLights) || maxLights < 1 || maxLights > 16) {
    throw new RangeError("extractLightsFromEnvironment maxLights must be an integer in [1, 16].");
  }
  const castShadows = options.castShadows ?? true;
  const sunThreshold = options.sunThreshold ?? 4.0;
  if (!Number.isFinite(sunThreshold) || sunThreshold <= 0) {
    throw new RangeError("extractLightsFromEnvironment sunThreshold must be finite and positive.");
  }
  const minSeparationDeg = options.minSeparationDeg ?? 12;
  if (!Number.isFinite(minSeparationDeg) || minSeparationDeg < 1 || minSeparationDeg > 90) {
    throw new RangeError("extractLightsFromEnvironment minSeparationDeg must be finite in [1, 90].");
  }

  const w = hdr.width;
  const h = hdr.height;
  const deltaPhi = TWO_PI / w;
  const deltaTheta = PI / h;

  const lumaGrid = new Float64Array(texels);
  const weightGrid = new Float64Array(texels);
  const sat = new Float64Array((w + 1) * (h + 1));

  let totalEnergy = 0;
  let totalSolidAngle = 0;

  for (let y = 0; y < h; y++) {
    const theta = ((y + 0.5) / h) * PI;
    const dOmega = deltaPhi * deltaTheta * Math.sin(theta);
    let rowSum = 0;
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const off = idx * channels;
      const r = Math.max(0, Number.isFinite(hdr.data[off]!) ? hdr.data[off]! : 0);
      const g = Math.max(0, Number.isFinite(hdr.data[off + 1]!) ? hdr.data[off + 1]! : 0);
      const b = Math.max(0, Number.isFinite(hdr.data[off + 2]!) ? hdr.data[off + 2]! : 0);
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const energy = lum * dOmega;
      lumaGrid[idx] = lum;
      weightGrid[idx] = energy;
      totalEnergy += energy;
      totalSolidAngle += dOmega;
      rowSum += energy;
      sat[(y + 1) * (w + 1) + (x + 1)] = sat[y * (w + 1) + (x + 1)]! + rowSum;
    }
  }

  const meanLuminance = totalSolidAngle > 0 ? totalEnergy / totalSolidAngle : 0;
  if (totalEnergy <= 1e-12) {
    return {
      lights: [],
      residualAmbientSh9: Array.from({ length: 9 }, () => [0, 0, 0] as const),
      totalEnvironmentLuminance: 0,
      meanLuminance: 0
    };
  }

  const rectEnergy = (x0: number, y0: number, x1: number, y1: number): number => {
    const stride = w + 1;
    return (
      sat[y1 * stride + x1]! -
      sat[y0 * stride + x1]! -
      sat[y1 * stride + x0]! +
      sat[y0 * stride + x0]!
    );
  };

  interface CandidateLobe {
    dir: [number, number, number];
    rgbSum: [number, number, number];
    energy: number;
    solidAngle: number;
    peakLuma: number;
    pixels: number[];
  }

  const candidates: CandidateLobe[] = [];
  const claimed = new Uint8Array(texels);
  const cosMinSep = Math.cos((minSeparationDeg * PI) / 180);

  // Pass 1: Detect concentrated high-luminance sun / key lobes above sunThreshold * meanLuminance.
  const peakCutoff = meanLuminance * sunThreshold;
  const highIndices: number[] = [];
  for (let i = 0; i < texels; i++) {
    if (lumaGrid[i]! >= peakCutoff) highIndices.push(i);
  }
  highIndices.sort((a, b) => lumaGrid[b]! - lumaGrid[a]!);

  for (const seed of highIndices) {
    if (claimed[seed]) continue;
    if (candidates.length >= maxLights * 3) break;
    const seedLuma = lumaGrid[seed]!;
    const lobeCutoff = Math.max(peakCutoff * 0.5, seedLuma * 0.15);
    const queue: number[] = [seed];
    claimed[seed] = 1;

    let dx = 0, dy = 0, dz = 0;
    let sr = 0, sg = 0, sb = 0;
    let eSum = 0;
    let saSum = 0;
    const pixels: number[] = [];

    for (let head = 0; head < queue.length; head++) {
      const idx = queue[head]!;
      const y = Math.floor(idx / w);
      const x = idx - y * w;
      const theta = ((y + 0.5) / h) * PI;
      const dOmega = deltaPhi * deltaTheta * Math.sin(theta);
      const e = weightGrid[idx]!;
      const dir = equirectPixelToDirection(x, y, w, h);
      dx += dir[0] * e;
      dy += dir[1] * e;
      dz += dir[2] * e;
      const off = idx * channels;
      sr += Math.max(0, hdr.data[off]!) * dOmega;
      sg += Math.max(0, hdr.data[off + 1]!) * dOmega;
      sb += Math.max(0, hdr.data[off + 2]!) * dOmega;
      eSum += e;
      saSum += dOmega;
      pixels.push(idx);

      // 4-connected growth wrapping horizontally across longitude seam.
      const neighbors = [
        [x === 0 ? w - 1 : x - 1, y],
        [x === w - 1 ? 0 : x + 1, y],
        ...(y > 0 ? [[x, y - 1]] : []),
        ...(y < h - 1 ? [[x, y + 1]] : [])
      ];
      for (const [nx, ny] of neighbors) {
        const nIdx = ny! * w + nx!;
        if (!claimed[nIdx] && lumaGrid[nIdx]! >= lobeCutoff) {
          claimed[nIdx] = 1;
          queue.push(nIdx);
        }
      }
    }

    if (eSum > 0) {
      candidates.push({
        dir: normalize3([dx, dy, dz]),
        rgbSum: [sr, sg, sb],
        energy: eSum,
        solidAngle: saSum,
        peakLuma: seedLuma,
        pixels
      });
    }
  }

  // Pass 2: Debevec Median-Cut subdivision for secondary broad fill / sky / studio lobes.
  const targetRegions = Math.min(64, Math.max(4, maxLights * 4));
  const regions: MedianCutRegion[] = [{ x0: 0, y0: 0, x1: w, y1: h, energy: totalEnergy }];
  while (regions.length < targetRegions) {
    let bestIdx = -1;
    let bestEnergy = 0;
    for (let i = 0; i < regions.length; i++) {
      const reg = regions[i]!;
      if ((reg.x1 - reg.x0 > 1 || reg.y1 - reg.y0 > 1) && reg.energy > bestEnergy) {
        bestEnergy = reg.energy;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    const reg = regions.splice(bestIdx, 1)[0]!;
    const rw = reg.x1 - reg.x0;
    const rh = reg.y1 - reg.y0;
    const midTheta = ((0.5 * (reg.y0 + reg.y1)) / h) * PI;
    const splitX = rw > 1 && (rh <= 1 || rw * Math.sin(midTheta) >= rh);

    if (splitX) {
      let lo = reg.x0 + 1;
      let hi = reg.x1 - 1;
      const half = reg.energy * 0.5;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (rectEnergy(reg.x0, reg.y0, mid, reg.y1) < half) lo = mid + 1;
        else hi = mid;
      }
      const cut = clamp(lo, reg.x0 + 1, reg.x1 - 1);
      regions.push(
        { x0: reg.x0, y0: reg.y0, x1: cut, y1: reg.y1, energy: rectEnergy(reg.x0, reg.y0, cut, reg.y1) },
        { x0: cut, y0: reg.y0, x1: reg.x1, y1: reg.y1, energy: rectEnergy(cut, reg.y0, reg.x1, reg.y1) }
      );
    } else {
      let lo = reg.y0 + 1;
      let hi = reg.y1 - 1;
      const half = reg.energy * 0.5;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (rectEnergy(reg.x0, reg.y0, reg.x1, mid) < half) lo = mid + 1;
        else hi = mid;
      }
      const cut = clamp(lo, reg.y0 + 1, reg.y1 - 1);
      regions.push(
        { x0: reg.x0, y0: reg.y0, x1: reg.x1, y1: cut, energy: rectEnergy(reg.x0, reg.y0, reg.x1, cut) },
        { x0: reg.x0, y0: cut, x1: reg.x1, y1: reg.y1, energy: rectEnergy(reg.x0, cut, reg.x1, reg.y1) }
      );
    }
  }

  for (const reg of regions) {
    let dx = 0, dy = 0, dz = 0;
    let sr = 0, sg = 0, sb = 0;
    let eSum = 0;
    let saSum = 0;
    let peak = 0;
    const pixels: number[] = [];
    for (let y = reg.y0; y < reg.y1; y++) {
      const theta = ((y + 0.5) / h) * PI;
      const dOmega = deltaPhi * deltaTheta * Math.sin(theta);
      for (let x = reg.x0; x < reg.x1; x++) {
        const idx = y * w + x;
        if (claimed[idx]) continue;
        const e = weightGrid[idx]!;
        if (e <= 0) continue;
        const dir = equirectPixelToDirection(x, y, w, h);
        dx += dir[0] * e;
        dy += dir[1] * e;
        dz += dir[2] * e;
        const off = idx * channels;
        sr += Math.max(0, hdr.data[off]!) * dOmega;
        sg += Math.max(0, hdr.data[off + 1]!) * dOmega;
        sb += Math.max(0, hdr.data[off + 2]!) * dOmega;
        eSum += e;
        saSum += dOmega;
        peak = Math.max(peak, lumaGrid[idx]!);
        pixels.push(idx);
      }
    }
    if (eSum > 1e-9) {
      candidates.push({
        dir: normalize3([dx, dy, dz]),
        rgbSum: [sr, sg, sb],
        energy: eSum,
        solidAngle: saSum,
        peakLuma: peak,
        pixels
      });
    }
  }

  // Merge candidates closer than minSeparationDeg, keeping the brighter peak direction dominant.
  candidates.sort((a, b) => b.energy - a.energy);
  const selected: CandidateLobe[] = [];
  for (const cand of candidates) {
    let merged = false;
    for (const existing of selected) {
      const cosAng =
        existing.dir[0] * cand.dir[0] +
        existing.dir[1] * cand.dir[1] +
        existing.dir[2] * cand.dir[2];
      if (cosAng >= cosMinSep) {
        const wA = existing.energy;
        const wB = cand.energy;
        existing.dir = normalize3([
          existing.dir[0] * wA + cand.dir[0] * wB,
          existing.dir[1] * wA + cand.dir[1] * wB,
          existing.dir[2] * wA + cand.dir[2] * wB
        ]);
        existing.rgbSum = [
          existing.rgbSum[0] + cand.rgbSum[0],
          existing.rgbSum[1] + cand.rgbSum[1],
          existing.rgbSum[2] + cand.rgbSum[2]
        ];
        existing.energy += cand.energy;
        existing.solidAngle += cand.solidAngle;
        existing.peakLuma = Math.max(existing.peakLuma, cand.peakLuma);
        for (const p of cand.pixels) existing.pixels.push(p);
        merged = true;
        break;
      }
    }
    if (!merged && selected.length < maxLights) {
      selected.push({ ...cand, pixels: [...cand.pixels] });
    }
  }

  // Track pixels absorbed into extracted direct lights so residual ambient SH never double-lights.
  const extractedMask = new Uint8Array(texels);
  const lights: ExtractedEnvironmentLight[] = selected.map((lobe) => {
    for (const p of lobe.pixels) extractedMask[p] = 1;
    const maxCh = Math.max(lobe.rgbSum[0], lobe.rgbSum[1], lobe.rgbSum[2], 1e-8);
    const color: VoxelVec3 = [lobe.rgbSum[0] / maxCh, lobe.rgbSum[1] / maxCh, lobe.rgbSum[2] / maxCh];
    // Effective cone half-angle from spherical cap solid angle: Omega = 2*pi*(1 - cos(alpha)).
    const cosAlpha = clamp(1 - lobe.solidAngle / TWO_PI, -1, 1);
    const angularRadiusRad = Math.max(0.0045, Math.acos(cosAlpha));
    const kind: "directional" | "spot" = angularRadiusRad <= 0.32 || lobe.peakLuma >= peakCutoff ? "directional" : "spot";
    return Object.freeze({
      kind,
      direction: lobe.dir,
      color,
      intensity: maxCh,
      angularRadiusRad,
      castShadow: castShadows,
      energyFraction: clamp(lobe.energy / totalEnergy, 0, 1)
    });
  });

  // Project residual environment radiance into 9-band real SH.
  const shAccum: [number, number, number][] = Array.from({ length: 9 }, () => [0, 0, 0]);
  for (let y = 0; y < h; y++) {
    const theta = ((y + 0.5) / h) * PI;
    const dOmega = deltaPhi * deltaTheta * Math.sin(theta);
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (extractedMask[idx]) continue;
      const off = idx * channels;
      const r = Math.max(0, hdr.data[off]!);
      const g = Math.max(0, hdr.data[off + 1]!);
      const b = Math.max(0, hdr.data[off + 2]!);
      const dir = equirectPixelToDirection(x, y, w, h);
      const basis = shBasis9(dir);
      for (let band = 0; band < 9; band++) {
        const weight = basis[band]! * dOmega;
        shAccum[band]![0] += r * weight;
        shAccum[band]![1] += g * weight;
        shAccum[band]![2] += b * weight;
      }
    }
  }

  return Object.freeze({
    lights: Object.freeze(lights),
    residualAmbientSh9: Object.freeze(shAccum.map((b) => [b[0], b[1], b[2]] as const)),
    totalEnvironmentLuminance: totalEnergy,
    meanLuminance
  });
}

/* ========================================================================== */
/* Progressive In-Browser Diffuse / AO / SH9 Lightmap Baker (`LightMapBaker`) */
/* ========================================================================== */

/** Projects directional radiance samples `(direction, radiance)` into 9-band real SH coefficients. */
export function projectRadianceSamplesToSh9(
  samples: readonly { readonly direction: VoxelVec3; readonly radiance: VoxelVec3; readonly weight?: number }[]
): readonly VoxelVec3[] {
  const bands: [number, number, number][] = Array.from({ length: 9 }, () => [0, 0, 0]);
  if (samples.length === 0) return bands;
  let totalW = 0;
  for (const s of samples) {
    totalW += s.weight ?? 1;
  }
  const scale = totalW > 0 ? (4 * PI) / totalW : 0;
  for (const s of samples) {
    const w = (s.weight ?? 1) * scale;
    const basis = shBasis9(s.direction);
    for (let b = 0; b < 9; b++) {
      const wb = basis[b]! * w;
      bands[b]![0] += s.radiance[0] * wb;
      bands[b]![1] += s.radiance[1] * wb;
      bands[b]![2] += s.radiance[2] * wb;
    }
  }
  return Object.freeze(bands.map((b) => [b[0], b[1], b[2]] as const));
}

/**
 * Progressive resumable diffuse + AO + SH9 lightmap baker backed by a `VoxelRadianceGrid`
 * (matching the WebGPU compute + WebGL2 fragment accumulation shader contracts).
 */
export class LightMapBaker {
  readonly resolution: number;
  readonly samples: number;
  readonly sh9: boolean;
  readonly aoRadius: number;
  readonly maxDistance: number;

  private readonly grid: VoxelRadianceGrid;
  private readonly texels: readonly LightMapTexelSample[];
  private readonly diffuseIrradiance: Float32Array;
  private readonly ambientOcclusion: Float32Array;
  private readonly sh9Bands: Float32Array | null;
  private cursor = 0;

  constructor(
    grid: VoxelRadianceGrid,
    options: LightMapBakerOptions = {},
    texels?: readonly LightMapTexelSample[]
  ) {
    const samples = options.samples ?? 64;
    if (!Number.isInteger(samples) || samples < 1 || samples > 4096) {
      throw new RangeError("LightMapBaker samples must be an integer in [1, 4096].");
    }
    const resolution = options.resolution ?? 64;
    if (!Number.isInteger(resolution) || resolution < 4 || resolution > 2048) {
      throw new RangeError("LightMapBaker resolution must be an integer in [4, 2048].");
    }
    const aoRadius = options.aoRadius ?? 2.5;
    if (!Number.isFinite(aoRadius) || aoRadius <= 0) {
      throw new RangeError("LightMapBaker aoRadius must be finite and positive.");
    }
    const diag = Math.hypot(grid.extent[0], grid.extent[1], grid.extent[2]);
    const maxDistance = options.maxDistance ?? diag;
    if (!Number.isFinite(maxDistance) || maxDistance <= 0) {
      throw new RangeError("LightMapBaker maxDistance must be finite and positive.");
    }

    this.grid = grid;
    this.resolution = resolution;
    this.samples = samples;
    this.sh9 = options.sh9 ?? true;
    this.aoRadius = aoRadius;
    this.maxDistance = maxDistance;
    this.diffuseIrradiance = new Float32Array(resolution * resolution * 4);
    this.ambientOcclusion = new Float32Array(resolution * resolution);
    this.sh9Bands = this.sh9 ? new Float32Array(resolution * resolution * 27) : null;

    if (texels) {
      this.texels = texels;
    } else {
      // Default horizontal floor-plane texel lattice inside grid bounds.
      const autoTexels: LightMapTexelSample[] = [];
      const yPlane = grid.bounds.min[1] + grid.voxelSize[1] * 0.5;
      for (let y = 0; y < resolution; y++) {
        const wz = grid.bounds.min[2] + ((y + 0.5) / resolution) * grid.extent[2];
        for (let x = 0; x < resolution; x++) {
          const wx = grid.bounds.min[0] + ((x + 0.5) / resolution) * grid.extent[0];
          autoTexels.push({ x, y, position: [wx, yPlane, wz], normal: [0, 1, 0] });
        }
      }
      this.texels = autoTexels;
    }
  }

  reset(): void {
    this.cursor = 0;
    this.diffuseIrradiance.fill(0);
    this.ambientOcclusion.fill(0);
    this.sh9Bands?.fill(0);
  }

  progress(): number {
    return this.texels.length === 0 ? 1 : clamp(this.cursor / this.texels.length, 0, 1);
  }

  /** Processes up to `texelsPerStep` texels progressively (safe for per-frame incremental browser baking). */
  step(texelsPerStep: number = 64): LightMapBakeResult {
    if (!Number.isInteger(texelsPerStep) || texelsPerStep < 1) {
      throw new RangeError("LightMapBaker step texelsPerStep must be a positive integer.");
    }
    const end = Math.min(this.texels.length, this.cursor + texelsPerStep);
    const goldenAngle = PI * (3 - Math.sqrt(5));
    const coneHalfAngle = clamp(Math.sqrt(TWO_PI / Math.max(4, this.samples)), 0.08, PI * 0.35);

    for (let idx = this.cursor; idx < end; idx++) {
      const texel = this.texels[idx]!;
      if (texel.x < 0 || texel.x >= this.resolution || texel.y < 0 || texel.y >= this.resolution) continue;
      const [T, B, N] = buildOrthonormalBasis(texel.normal);
      const origin: VoxelVec3 = [
        texel.position[0] + N[0] * this.grid.minVoxelSize * 0.6,
        texel.position[1] + N[1] * this.grid.minVoxelSize * 0.6,
        texel.position[2] + N[2] * this.grid.minVoxelSize * 0.6
      ];

      let irrR = 0, irrG = 0, irrB = 0;
      let aoAccum = 0;
      const shSamples: { direction: VoxelVec3; radiance: VoxelVec3; weight: number }[] = [];

      for (let s = 0; s < this.samples; s++) {
        // Cosine-weighted Fibonacci hemisphere direction.
        const u = (s + 0.5) / this.samples;
        const rDisk = Math.sqrt(u);
        const phi = s * goldenAngle;
        const lx = rDisk * Math.cos(phi);
        const ly = rDisk * Math.sin(phi);
        const lz = Math.sqrt(Math.max(0, 1 - u));
        const dir: VoxelVec3 = [
          T[0] * lx + B[0] * ly + N[0] * lz,
          T[1] * lx + B[1] * ly + N[1] * lz,
          T[2] * lx + B[2] * ly + N[2] * lz
        ];
        const trace = this.grid.traceCone(origin, dir, coneHalfAngle, this.maxDistance);
        irrR += trace.radiance[0];
        irrG += trace.radiance[1];
        irrB += trace.radiance[2];

        const aoRay = trace.hit && trace.hitDistance < this.aoRadius ? trace.transmittance : 1;
        aoAccum += aoRay;

        if (this.sh9) {
          shSamples.push({ direction: dir, radiance: trace.radiance, weight: Math.max(0.05, lz) });
        }
      }

      const invS = 1 / this.samples;
      const pixelIndex = texel.y * this.resolution + texel.x;
      const ao = clamp(aoAccum * invS, 0, 1);
      this.ambientOcclusion[pixelIndex] = ao;
      const rgbaOff = pixelIndex * 4;
      this.diffuseIrradiance[rgbaOff] = irrR * invS;
      this.diffuseIrradiance[rgbaOff + 1] = irrG * invS;
      this.diffuseIrradiance[rgbaOff + 2] = irrB * invS;
      this.diffuseIrradiance[rgbaOff + 3] = ao;

      if (this.sh9 && this.sh9Bands) {
        const bands = projectRadianceSamplesToSh9(shSamples);
        const shOff = pixelIndex * 27;
        for (let b = 0; b < 9; b++) {
          this.sh9Bands[shOff + b * 3] = bands[b]![0];
          this.sh9Bands[shOff + b * 3 + 1] = bands[b]![1];
          this.sh9Bands[shOff + b * 3 + 2] = bands[b]![2];
        }
      }
    }

    this.cursor = end;
    return this.result();
  }

  /** Completes all remaining texels synchronously and returns the full bake result. */
  bakeAll(): LightMapBakeResult {
    if (this.cursor < this.texels.length) {
      return this.step(this.texels.length - this.cursor);
    }
    return this.result();
  }

  result(): LightMapBakeResult {
    return Object.freeze({
      resolution: this.resolution,
      samples: this.samples,
      completedTexels: this.cursor,
      totalTexels: this.texels.length,
      progress: this.progress(),
      diffuseIrradiance: this.diffuseIrradiance,
      ambientOcclusion: this.ambientOcclusion,
      sh9Bands: this.sh9Bands
    });
  }
}

/* ========================================================================== */
/* Dual Native WebGPU (WGSL) + WebGL2 (GLSL ES 3.00) Shaders                  */
/* ========================================================================== */

export const VOXEL_CONE_REFLECTIONS_WGSL = /* wgsl */ `
// Aura3D 6.4.0 — Camera-Independent Voxel Cone Reflections + DDA Mirror Rays + SSR Blend (WGSL)

struct VoxelReflectionParams {
  bounds_min_res: vec4<f32>,  // xyz = min, w = resolution (32 | 64 | 128)
  bounds_max_mips: vec4<f32>, // xyz = max, w = mipCount
  params: vec4<f32>,          // x = mirrorRoughness, y = ssrEdgeFade, z = roughnessCones, w = fallbackSsr
};

@group(0) @binding(0) var<uniform> u_voxel: VoxelReflectionParams;
@group(0) @binding(1) var u_voxel_sampler: sampler;
@group(0) @binding(2) var u_voxel_radiance: texture_3d<f32>;

fn voxel_ssr_blend_mask(ssr_uv: vec2<f32>, confidence: f32, edge_margin: f32) -> f32 {
  if (confidence <= 0.0 || any(ssr_uv <= vec2<f32>(0.0)) || any(ssr_uv >= vec2<f32>(1.0))) {
    return 0.0;
  }
  let margin = max(edge_margin, 1e-3);
  let fx = smoothstep(0.0, margin, min(ssr_uv.x, 1.0 - ssr_uv.x));
  let fy = smoothstep(0.0, margin, min(ssr_uv.y, 1.0 - ssr_uv.y));
  return clamp(confidence, 0.0, 1.0) * fx * fy;
}

fn voxel_trace_mirror_dda(origin: vec3<f32>, dir_in: vec3<f32>) -> vec4<f32> {
  let bmin = u_voxel.bounds_min_res.xyz;
  let bmax = u_voxel.bounds_max_mips.xyz;
  let extent = max(bmax - bmin, vec3<f32>(1e-4));
  let res = max(u_voxel.bounds_min_res.w, 32.0);
  let voxel_sz = extent / res;
  let min_sz = min(voxel_sz.x, min(voxel_sz.y, voxel_sz.z));
  let dir = normalize(dir_in);

  var acc = vec4<f32>(0.0);
  var t = min_sz * 0.85;
  let max_dist = length(extent);
  for (var step: i32 = 0; step < 96; step = step + 1) {
    if (t > max_dist || acc.a >= 0.985) { break; }
    let p = origin + dir * t;
    let uvw = (p - bmin) / extent;
    if (any(uvw < vec3<f32>(0.0)) || any(uvw > vec3<f32>(1.0))) {
      if (step > 2) { break; }
      t = t + min_sz;
      continue;
    }
    let s = textureSampleLevel(u_voxel_radiance, u_voxel_sampler, uvw, 0.0);
    let rem = 1.0 - acc.a;
    acc = vec4<f32>(acc.rgb + rem * s.rgb, acc.a + rem * s.a);
    t = t + min_sz * 0.95;
  }
  return acc;
}

fn voxel_trace_cone(origin: vec3<f32>, dir_in: vec3<f32>, half_angle: f32) -> vec4<f32> {
  let bmin = u_voxel.bounds_min_res.xyz;
  let bmax = u_voxel.bounds_max_mips.xyz;
  let extent = max(bmax - bmin, vec3<f32>(1e-4));
  let res = max(u_voxel.bounds_min_res.w, 32.0);
  let max_mip = max(u_voxel.bounds_max_mips.w - 1.0, 0.0);
  let voxel_sz = extent / res;
  let min_sz = min(voxel_sz.x, min(voxel_sz.y, voxel_sz.z));
  let dir = normalize(dir_in);
  let tan_h = tan(clamp(half_angle, 0.03, 1.35));

  var acc = vec4<f32>(0.0);
  var t = min_sz * 1.15;
  let max_dist = length(extent);
  for (var step: i32 = 0; step < 64; step = step + 1) {
    if (t > max_dist || acc.a >= 0.985) { break; }
    let p = origin + dir * t;
    let uvw = (p - bmin) / extent;
    if (any(uvw < vec3<f32>(0.0)) || any(uvw > vec3<f32>(1.0))) {
      if (step > 2) { break; }
      t = t + min_sz;
      continue;
    }
    let diam = max(min_sz, 2.0 * t * tan_h);
    let mip = clamp(log2(diam / min_sz), 0.0, max_mip);
    let s = textureSampleLevel(u_voxel_radiance, u_voxel_sampler, uvw, mip);
    let rem = 1.0 - acc.a;
    acc = vec4<f32>(acc.rgb + rem * s.rgb, acc.a + rem * s.a);
    t = t + max(min_sz * 0.5, diam * 0.5);
  }
  return acc;
}

fn voxel_evaluate_reflections(
  world_pos: vec3<f32>,
  N: vec3<f32>,
  V: vec3<f32>,
  roughness: f32,
  ssr_color: vec3<f32>,
  ssr_uv: vec2<f32>,
  ssr_confidence: f32
) -> vec3<f32> {
  let R = reflect(-normalize(V), normalize(N));
  var voxel_res: vec4<f32>;
  if (roughness < u_voxel.params.x) {
    voxel_res = voxel_trace_mirror_dda(world_pos, R);
  } else {
    let half_ang = clamp(roughness * roughness * 1.0995574, 0.04, 1.32);
    voxel_res = voxel_trace_cone(world_pos, R, half_ang);
  }
  var mask: f32 = 0.0;
  if (u_voxel.params.w > 0.5) {
    mask = voxel_ssr_blend_mask(ssr_uv, ssr_confidence, u_voxel.params.y);
  }
  return mix(voxel_res.rgb, ssr_color, mask);
}
`;

export const VOXEL_CONE_REFLECTIONS_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler3D;

// Aura3D 6.4.0 — Camera-Independent Voxel Cone Reflections + DDA Mirror Rays + SSR Blend (GLSL ES 3.00)

uniform vec4 u_voxelBoundsMin; // xyz = min, w = resolution
uniform vec4 u_voxelBoundsMax; // xyz = max, w = mipCount
uniform vec4 u_voxelParams;    // x = mirrorRoughness, y = ssrEdgeFade, z = roughnessCones, w = fallbackSsr
uniform sampler3D u_voxelRadiance;

float voxelSsrBlendMask(vec2 ssrUv, float confidence, float edgeMargin) {
  if (confidence <= 0.0 || any(lessThanEqual(ssrUv, vec2(0.0))) || any(greaterThanEqual(ssrUv, vec2(1.0)))) {
    return 0.0;
  }
  float m = max(edgeMargin, 1e-3);
  float fx = smoothstep(0.0, m, min(ssrUv.x, 1.0 - ssrUv.x));
  float fy = smoothstep(0.0, m, min(ssrUv.y, 1.0 - ssrUv.y));
  return clamp(confidence, 0.0, 1.0) * fx * fy;
}

vec4 voxelTraceMirrorDda(vec3 origin, vec3 dirIn) {
  vec3 bmin = u_voxelBoundsMin.xyz;
  vec3 bmax = u_voxelBoundsMax.xyz;
  vec3 extent = max(bmax - bmin, vec3(1e-4));
  float res = max(u_voxelBoundsMin.w, 32.0);
  vec3 voxelSz = extent / res;
  float minSz = min(voxelSz.x, min(voxelSz.y, voxelSz.z));
  vec3 dir = normalize(dirIn);

  vec4 acc = vec4(0.0);
  float t = minSz * 0.85;
  float maxDist = length(extent);
  for (int step = 0; step < 96; ++step) {
    if (t > maxDist || acc.a >= 0.985) break;
    vec3 p = origin + dir * t;
    vec3 uvw = (p - bmin) / extent;
    if (any(lessThan(uvw, vec3(0.0))) || any(greaterThan(uvw, vec3(1.0)))) {
      if (step > 2) break;
      t += minSz;
      continue;
    }
    vec4 s = textureLod(u_voxelRadiance, uvw, 0.0);
    float rem = 1.0 - acc.a;
    acc.rgb += rem * s.rgb;
    acc.a += rem * s.a;
    t += minSz * 0.95;
  }
  return acc;
}

vec4 voxelTraceCone(vec3 origin, vec3 dirIn, float halfAngle) {
  vec3 bmin = u_voxelBoundsMin.xyz;
  vec3 bmax = u_voxelBoundsMax.xyz;
  vec3 extent = max(bmax - bmin, vec3(1e-4));
  float res = max(u_voxelBoundsMin.w, 32.0);
  float maxMip = max(u_voxelBoundsMax.w - 1.0, 0.0);
  vec3 voxelSz = extent / res;
  float minSz = min(voxelSz.x, min(voxelSz.y, voxelSz.z));
  vec3 dir = normalize(dirIn);
  float tanH = tan(clamp(halfAngle, 0.03, 1.35));

  vec4 acc = vec4(0.0);
  float t = minSz * 1.15;
  float maxDist = length(extent);
  for (int step = 0; step < 64; ++step) {
    if (t > maxDist || acc.a >= 0.985) break;
    vec3 p = origin + dir * t;
    vec3 uvw = (p - bmin) / extent;
    if (any(lessThan(uvw, vec3(0.0))) || any(greaterThan(uvw, vec3(1.0)))) {
      if (step > 2) break;
      t += minSz;
      continue;
    }
    float diam = max(minSz, 2.0 * t * tanH);
    float mip = clamp(log2(diam / minSz), 0.0, maxMip);
    vec4 s = textureLod(u_voxelRadiance, uvw, mip);
    float rem = 1.0 - acc.a;
    acc.rgb += rem * s.rgb;
    acc.a += rem * s.a;
    t += max(minSz * 0.5, diam * 0.5);
  }
  return acc;
}

vec3 voxelEvaluateReflections(
  vec3 worldPos,
  vec3 N,
  vec3 V,
  float roughness,
  vec3 ssrColor,
  vec2 ssrUv,
  float ssrConfidence
) {
  vec3 R = reflect(-normalize(V), normalize(N));
  vec4 voxelRes = roughness < u_voxelParams.x
    ? voxelTraceMirrorDda(worldPos, R)
    : voxelTraceCone(worldPos, R, clamp(roughness * roughness * 1.0995574, 0.04, 1.32));
  float mask = u_voxelParams.w > 0.5 ? voxelSsrBlendMask(ssrUv, ssrConfidence, u_voxelParams.y) : 0.0;
  return mix(voxelRes.rgb, ssrColor, mask);
}
`;

export const VOXEL_CONE_REFLECTIONS_CUSTOM_PASS_GLSL = /* glsl */ `
uniform vec4 u_voxelBoundsMin;
uniform vec4 u_voxelBoundsMax;
uniform vec4 u_voxelParams;

float vr_edge_fade(vec2 uv, float margin) {
  float m = max(margin, 1e-3);
  float fx = smoothstep(0.0, m, min(uv.x, 1.0 - uv.x));
  float fy = smoothstep(0.0, m, min(uv.y, 1.0 - uv.y));
  return fx * fy;
}

void main() {
  vec4 src = texture(u_color, v_uv);
  float depth = texture(u_depthLinear, v_uv).r;
  if (depth <= 0.0001 || depth >= 1e30) {
    outColor = src;
    return;
  }
  float ssrMask = u_voxelParams.w > 0.5 ? vr_edge_fade(v_uv, u_voxelParams.y) : 0.0;
  vec3 fallbackTint = mix(src.rgb * 0.96 + vec3(0.015), src.rgb, ssrMask);
  outColor = vec4(fallbackTint, src.a);
}
`;

export const VOXEL_CONE_REFLECTIONS_CUSTOM_PASS_WGSL = /* wgsl */ `
struct VoxelReflCustomPassUniforms {
  values: array<vec4<f32>, 4>, // [0]=texel/time, [1]=boundsMin, [2]=boundsMax, [3]=params
};
@group(0) @binding(0) var<uniform> u_pass: VoxelReflCustomPassUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let sz = max(vec2<f32>(textureDimensions(u_depthLinear, 0)), vec2<f32>(1.0));
  let px = clamp(vec2<i32>(uv * sz), vec2<i32>(0), vec2<i32>(sz) - vec2<i32>(1));
  let depth = textureLoad(u_depthLinear, px, 0).r;
  if (depth <= 0.0001 || depth >= 1e30) {
    return src;
  }
  let m = max(u_pass.values[3].y, 1e-3);
  let edge = smoothstep(0.0, m, min(uv.x, 1.0 - uv.x)) * smoothstep(0.0, m, min(uv.y, 1.0 - uv.y));
  let ssr_mask = select(0.0, edge, u_pass.values[3].w > 0.5);
  let blended = mix(src.rgb * 0.96 + vec3<f32>(0.015), src.rgb, ssr_mask);
  return vec4<f32>(blended, src.a);
}
`;

export const RADIANCE_CACHE_WGSL = /* wgsl */ `
// Aura3D 6.4.0 — Online Zero-Bake Multi-Bounce Diffuse GI Radiance Cache Compute Pass (WGSL)

struct RadianceCacheUniforms {
  bounds_min_res: vec4<f32>,
  bounds_max_bounces: vec4<f32>,
  energy_params: vec4<f32>, // x = energyConservation, y = mipCount, z = dynamicUpdate, w = frameIndex
};

@group(0) @binding(0) var<uniform> u_rc: RadianceCacheUniforms;
@group(0) @binding(1) var u_rc_sampler: sampler;
@group(0) @binding(2) var u_rc_prev: texture_3d<f32>;
@group(0) @binding(3) var u_rc_albedo: texture_3d<f32>;
@group(0) @binding(4) var u_rc_direct: texture_3d<f32>;
@group(0) @binding(5) var u_rc_out: texture_storage_3d<rgba16float, write>;

const RC_DIRS: array<vec3<f32>, 6> = array<vec3<f32>, 6>(
  vec3<f32>( 1.0,  0.0,  0.0),
  vec3<f32>(-1.0,  0.0,  0.0),
  vec3<f32>( 0.0,  1.0,  0.0),
  vec3<f32>( 0.0, -1.0,  0.0),
  vec3<f32>( 0.0,  0.0,  1.0),
  vec3<f32>( 0.0,  0.0, -1.0)
);

@compute @workgroup_size(4, 4, 4)
fn cs_radiance_bounce(@builtin(global_invocation_id) gid: vec3<u32>) {
  let res = u32(u_rc.bounds_min_res.w + 0.5);
  if (gid.x >= res || gid.y >= res || gid.z >= res) { return; }

  let coord = vec3<i32>(gid);
  let direct = textureLoad(u_rc_direct, coord, 0);
  if (direct.a <= 1e-4) {
    textureStore(u_rc_out, coord, vec4<f32>(0.0));
    return;
  }

  let albedo = clamp(textureLoad(u_rc_albedo, coord, 0).rgb, vec3<f32>(0.0), vec3<f32>(0.92));
  let uvw = (vec3<f32>(gid) + vec3<f32>(0.5)) / f32(res);
  let max_mip = max(u_rc.energy_params.y - 1.0, 0.0);
  var indirect = vec3<f32>(0.0);

  for (var d: u32 = 0u; d < 6u; d = d + 1u) {
    let dir = RC_DIRS[d];
    var acc = vec4<f32>(0.0);
    var step_r: f32 = 1.5 / f32(res);
    for (var s: u32 = 0u; s < 6u; s = s + 1u) {
      let sample_uvw = uvw + dir * step_r;
      if (any(sample_uvw < vec3<f32>(0.0)) || any(sample_uvw > vec3<f32>(1.0))) { break; }
      let mip = clamp(log2(step_r * f32(res)), 0.0, max_mip);
      let v = textureSampleLevel(u_rc_prev, u_rc_sampler, sample_uvw, mip);
      let rem = 1.0 - acc.a;
      acc = vec4<f32>(acc.rgb + rem * v.rgb, acc.a + rem * v.a);
      if (acc.a >= 0.98) { break; }
      step_r = step_r * 1.75;
    }
    indirect = indirect + acc.rgb * (1.0 / 6.0);
  }

  let bounced = direct.rgb + albedo * clamp(u_rc.energy_params.x, 0.0, 0.95) * indirect;
  textureStore(u_rc_out, coord, vec4<f32>(bounced, direct.a));
}
`;

export const RADIANCE_CACHE_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler3D;

// Aura3D 6.4.0 — Online Zero-Bake Multi-Bounce Diffuse GI Slice Pass (GLSL ES 3.00)

uniform vec4 u_rcBoundsMinRes;
uniform vec4 u_rcEnergyParams; // x = energyConservation, y = mipCount, z = sliceZ, w = resolution
uniform sampler3D u_rcPrev;
uniform sampler3D u_rcAlbedo;
uniform sampler3D u_rcDirect;

in vec2 v_uv;
out vec4 outColor;

void main() {
  float res = max(u_rcEnergyParams.w, 32.0);
  vec3 uvw = vec3(v_uv, (u_rcEnergyParams.z + 0.5) / res);
  vec4 direct = textureLod(u_rcDirect, uvw, 0.0);
  if (direct.a <= 1e-4) {
    outColor = vec4(0.0);
    return;
  }
  vec3 albedo = clamp(textureLod(u_rcAlbedo, uvw, 0.0).rgb, vec3(0.0), vec3(0.92));
  float maxMip = max(u_rcEnergyParams.y - 1.0, 0.0);
  vec3 dirs[6] = vec3[6](
    vec3( 1.0,  0.0,  0.0), vec3(-1.0,  0.0,  0.0),
    vec3( 0.0,  1.0,  0.0), vec3( 0.0, -1.0,  0.0),
    vec3( 0.0,  0.0,  1.0), vec3( 0.0,  0.0, -1.0)
  );
  vec3 indirect = vec3(0.0);
  for (int d = 0; d < 6; ++d) {
    vec4 acc = vec4(0.0);
    float stepR = 1.5 / res;
    for (int s = 0; s < 6; ++s) {
      vec3 suvw = uvw + dirs[d] * stepR;
      if (any(lessThan(suvw, vec3(0.0))) || any(greaterThan(suvw, vec3(1.0)))) break;
      float mip = clamp(log2(stepR * res), 0.0, maxMip);
      vec4 v = textureLod(u_rcPrev, suvw, mip);
      float rem = 1.0 - acc.a;
      acc.rgb += rem * v.rgb;
      acc.a += rem * v.a;
      if (acc.a >= 0.98) break;
      stepR *= 1.75;
    }
    indirect += acc.rgb * (1.0 / 6.0);
  }
  vec3 bounced = direct.rgb + albedo * clamp(u_rcEnergyParams.x, 0.0, 0.95) * indirect;
  outColor = vec4(bounced, direct.a);
}
`;

export const LIGHTMAP_BAKER_WGSL = /* wgsl */ `
// Aura3D 6.4.0 — Progressive In-Browser WebGPU Diffuse / AO / SH9 Lightmap Baker (WGSL)

struct LightmapBakeParams {
  bounds_min_res: vec4<f32>,
  bounds_max_mips: vec4<f32>,
  bake_meta: vec4<f32>, // x = sampleIndex, y = totalSamples, z = aoRadius, w = atlasResolution
};

@group(0) @binding(0) var<uniform> u_bake: LightmapBakeParams;
@group(0) @binding(1) var u_bake_sampler: sampler;
@group(0) @binding(2) var u_world_pos: texture_2d<f32>;
@group(0) @binding(3) var u_world_normal: texture_2d<f32>;
@group(0) @binding(4) var u_voxel_radiance: texture_3d<f32>;
@group(0) @binding(5) var u_irradiance_out: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8, 1)
fn cs_bake_lightmap(@builtin(global_invocation_id) gid: vec3<u32>) {
  let atlas_res = u32(u_bake.bake_meta.w + 0.5);
  if (gid.x >= atlas_res || gid.y >= atlas_res) { return; }
  let coord = vec2<i32>(gid.xy);
  let pos_sample = textureLoad(u_world_pos, coord, 0);
  if (pos_sample.w <= 0.5) {
    textureStore(u_irradiance_out, coord, vec4<f32>(0.0, 0.0, 0.0, 1.0));
    return;
  }
  let N = normalize(textureLoad(u_world_normal, coord, 0).xyz);
  let ref_v = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.98);
  let T = normalize(cross(ref_v, N));
  let B = normalize(cross(N, T));

  let bmin = u_bake.bounds_min_res.xyz;
  let bmax = u_bake.bounds_max_mips.xyz;
  let extent = max(bmax - bmin, vec3<f32>(1e-4));
  let vres = max(u_bake.bounds_min_res.w, 32.0);
  let min_sz = min(extent.x, min(extent.y, extent.z)) / vres;
  let max_mip = max(u_bake.bounds_max_mips.w - 1.0, 0.0);

  let s_idx = u_bake.bake_meta.x;
  let s_tot = max(u_bake.bake_meta.y, 1.0);
  let u = (s_idx + 0.5) / s_tot;
  let r_d = sqrt(u);
  let phi = s_idx * 2.399963229728653;
  let dir = normalize(T * (r_d * cos(phi)) + B * (r_d * sin(phi)) + N * sqrt(max(0.0, 1.0 - u)));

  var acc = vec4<f32>(0.0);
  var t = min_sz * 1.1;
  var ao: f32 = 1.0;
  for (var i: u32 = 0u; i < 32u; i = i + 1u) {
    let p = pos_sample.xyz + dir * t;
    let uvw = (p - bmin) / extent;
    if (any(uvw < vec3<f32>(0.0)) || any(uvw > vec3<f32>(1.0))) { break; }
    let diam = max(min_sz, t * 0.65);
    let mip = clamp(log2(diam / min_sz), 0.0, max_mip);
    let v = textureSampleLevel(u_voxel_radiance, u_bake_sampler, uvw, mip);
    let rem = 1.0 - acc.a;
    acc = vec4<f32>(acc.rgb + rem * v.rgb, acc.a + rem * v.a);
    if (t < u_bake.bake_meta.z) { ao = min(ao, 1.0 - acc.a); }
    if (acc.a >= 0.98) { break; }
    t = t + max(min_sz * 0.5, diam * 0.5);
  }
  textureStore(u_irradiance_out, coord, vec4<f32>(acc.rgb, ao));
}
`;

export const LIGHTMAP_BAKER_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler3D;

// Aura3D 6.4.0 — Progressive Diffuse / AO / SH9 Lightmap Accumulation Pass (GLSL ES 3.00)

uniform vec4 u_bakeBoundsMinRes;
uniform vec4 u_bakeBoundsMaxMips;
uniform vec4 u_bakeMeta; // x = sampleIndex, y = totalSamples, z = aoRadius, w = prevWeight
uniform sampler2D u_worldPos;
uniform sampler2D u_worldNormal;
uniform sampler2D u_prevAccum;
uniform sampler3D u_voxelRadiance;

in vec2 v_uv;
out vec4 outColor;

void main() {
  vec4 posSample = texture(u_worldPos, v_uv);
  if (posSample.w <= 0.5) {
    outColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec3 N = normalize(texture(u_worldNormal, v_uv).xyz);
  vec3 refV = abs(N.y) < 0.98 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(refV, N));
  vec3 B = normalize(cross(N, T));

  vec3 bmin = u_bakeBoundsMinRes.xyz;
  vec3 bmax = u_bakeBoundsMaxMips.xyz;
  vec3 extent = max(bmax - bmin, vec3(1e-4));
  float vres = max(u_bakeBoundsMinRes.w, 32.0);
  float minSz = min(extent.x, min(extent.y, extent.z)) / vres;
  float maxMip = max(u_bakeBoundsMaxMips.w - 1.0, 0.0);

  float sIdx = u_bakeMeta.x;
  float sTot = max(u_bakeMeta.y, 1.0);
  float u = (sIdx + 0.5) / sTot;
  float rD = sqrt(u);
  float phi = sIdx * 2.399963229728653;
  vec3 dir = normalize(T * (rD * cos(phi)) + B * (rD * sin(phi)) + N * sqrt(max(0.0, 1.0 - u)));

  vec4 acc = vec4(0.0);
  float t = minSz * 1.1;
  float ao = 1.0;
  for (int i = 0; i < 32; ++i) {
    vec3 p = posSample.xyz + dir * t;
    vec3 uvw = (p - bmin) / extent;
    if (any(lessThan(uvw, vec3(0.0))) || any(greaterThan(uvw, vec3(1.0)))) break;
    float diam = max(minSz, t * 0.65);
    float mip = clamp(log2(diam / minSz), 0.0, maxMip);
    vec4 v = textureLod(u_voxelRadiance, uvw, mip);
    float rem = 1.0 - acc.a;
    acc.rgb += rem * v.rgb;
    acc.a += rem * v.a;
    if (t < u_bakeMeta.z) ao = min(ao, 1.0 - acc.a);
    if (acc.a >= 0.98) break;
    t += max(minSz * 0.5, diam * 0.5);
  }
  vec4 prev = texture(u_prevAccum, v_uv);
  float wPrev = clamp(u_bakeMeta.w, 0.0, 0.999);
  outColor = mix(vec4(acc.rgb, ao), prev, wPrev);
}
`;

export const VOXEL_LIGHTING_SHADER_SOURCES = Object.freeze({
  reflections: Object.freeze({
    wgsl: VOXEL_CONE_REFLECTIONS_WGSL,
    glsl: VOXEL_CONE_REFLECTIONS_GLSL,
    customPassWgsl: VOXEL_CONE_REFLECTIONS_CUSTOM_PASS_WGSL,
    customPassGlsl: VOXEL_CONE_REFLECTIONS_CUSTOM_PASS_GLSL
  }),
  radianceCache: Object.freeze({
    wgsl: RADIANCE_CACHE_WGSL,
    glsl: RADIANCE_CACHE_GLSL
  }),
  lightmapBaker: Object.freeze({
    wgsl: LIGHTMAP_BAKER_WGSL,
    glsl: LIGHTMAP_BAKER_GLSL
  })
});
