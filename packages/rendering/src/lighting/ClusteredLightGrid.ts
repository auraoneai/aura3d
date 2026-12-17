/**
 * Exponential-Z 3D Frustum Clustered Light Grid (`<= 2048` dynamic lights)
 * with Dual WebGPU Compute Culling (WGSL) + Compute-Less WebGL2 RGBA8 `texelFetch`
 * 3D Spatial-Grid LUT Binning (`wizgrav/cl2` algorithm, GLSL ES 3.00),
 * Hierarchical Shadow Atlas Allocation, and Localized Parallax-Corrected Reflection Probe Blending.
 *
 * Zero top-level side effects, strict `RangeError` option guards, and deterministic CPU binning.
 */

export type ClusteredTileSize = 16 | 32 | 64;
export type ClusteredShadowMode = "none" | "atlas";
export type ClusteredBackendMode = "auto" | "compute" | "raster-webgl2";
export type ClusteredVec3 = readonly [number, number, number];
export type ClusteredLightKind = "point" | "spot" | "area";

export const MAX_CLUSTERED_DYNAMIC_LIGHTS = 2048;

export interface ClusteredLightGridConfig {
  /** Maximum dynamic lights in `[1, 2048]` (default `1024`). */
  readonly maxLights?: number;
  /** Screen-space tile size in pixels (`16 | 32 | 64`, default `32`). */
  readonly tileSize?: ClusteredTileSize;
  /** Exponential-Z depth slice count in `[1, 64]` (default `24`). */
  readonly depthSlices?: number;
  /** Maximum light indices stored per cluster in `[1, 256]` (default `64`). */
  readonly maxLightsPerCluster?: number;
  /** Shadow handling mode (`"none" | "atlas"`, default `"atlas"`). */
  readonly shadows?: ClusteredShadowMode;
  /** Square shadow atlas resolution in `[256, 8192]` power-of-two (default `2048`). */
  readonly shadowAtlasSize?: number;
  /** Execution backend (`"auto" | "compute" | "raster-webgl2"`, default `"auto"`). */
  readonly backend?: ClusteredBackendMode;
  /** Camera near clip plane in positive meters (default `0.1`). */
  readonly near?: number;
  /** Camera far clip plane in positive meters (default `500`). */
  readonly far?: number;
}

export interface NormalizedClusteredLightGridConfig {
  readonly maxLights: number;
  readonly tileSize: ClusteredTileSize;
  readonly depthSlices: number;
  readonly maxLightsPerCluster: number;
  readonly shadows: ClusteredShadowMode;
  readonly shadowAtlasSize: number;
  readonly backend: ClusteredBackendMode;
  readonly resolvedBackend: "compute" | "raster-webgl2";
  readonly near: number;
  readonly far: number;
}

export interface ClusteredLightEntry {
  readonly id?: string;
  readonly kind?: ClusteredLightKind;
  readonly position: ClusteredVec3;
  readonly radius: number;
  readonly color?: ClusteredVec3;
  readonly intensity?: number;
  /** Unit direction for spot/area lights (optional for point lights). */
  readonly direction?: ClusteredVec3;
  /** Outer cone cosine for spot lights in `[-1, 1]` (default `0.7`). */
  readonly outerConeCos?: number;
  /** Inner cone cosine for spot lights in `[-1, 1]` (default `0.85`). */
  readonly innerConeCos?: number;
  readonly castShadow?: boolean;
  /** Optional priority override for shadow atlas allocation. */
  readonly shadowPriority?: number;
}

export interface ClusteredCameraParams {
  /** Column-major 4×4 view matrix (world -> camera view space looking down `-Z`). Defaults to identity. */
  readonly viewMatrix?: ArrayLike<number>;
  /** Vertical field-of-view in radians (default `Math.PI / 3` = 60°). */
  readonly fovYRad?: number;
  /** Camera near plane override (falls back to config.near). */
  readonly near?: number;
  /** Camera far plane override (falls back to config.far). */
  readonly far?: number;
}

export interface ClusterAabb {
  readonly min: ClusteredVec3;
  readonly max: ClusteredVec3;
}

export interface ShadowAtlasSlot {
  readonly lightIndex: number;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  /** Normalized `[u0, v0, uScale, vScale]` UV rectangle inside the shadow atlas. */
  readonly uvRect: readonly [number, number, number, number];
}

export interface ClusteredLightGridStats {
  readonly gridX: number;
  readonly gridY: number;
  readonly depthSlices: number;
  readonly totalClusters: number;
  readonly submittedLights: number;
  readonly activeLights: number;
  readonly culledLights: number;
  readonly nonEmptyClusters: number;
  readonly maxLightsInAnyCluster: number;
  readonly overflowClusters: number;
  readonly totalLightAssignments: number;
  readonly shadowAtlasAllocated: number;
}

export interface ClusteredLightGridBinResult {
  readonly config: NormalizedClusteredLightGridConfig;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly gridX: number;
  readonly gridY: number;
  readonly depthSlices: number;
  readonly sliceScale: number;
  readonly sliceBias: number;
  /** Per-cluster prefix-sum offset into `lightIndexList` (WebGPU compute SSBO layout). */
  readonly clusterOffsets: Uint32Array;
  /** Per-cluster light count (`<= maxLightsPerCluster`). */
  readonly clusterCounts: Uint32Array;
  /** Compacted global light index array referenced by `[offset, offset + count)`. */
  readonly lightIndexList: Uint32Array;
  /** Aligned GPU light data buffer (`activeLights * 12` floats = 3 × `vec4` per light). */
  readonly packedLights: Float32Array;
  /** Compute-less WebGL2 `wizgrav/cl2` RGBA8 3D spatial-grid LUT (`width = gridX * depthSlices`, `height = gridY`). */
  readonly webgl2LutWidth: number;
  readonly webgl2LutHeight: number;
  readonly webgl2LutRgba8: Uint8Array;
  /** Compute-less WebGL2 RGBA8 light-index texture storing 2 uint16 light indices per RGBA8 texel. */
  readonly webgl2IndexTexWidth: number;
  readonly webgl2IndexTexHeight: number;
  readonly webgl2IndexTexRgba8: Uint8Array;
  /** Allocated shadow atlas tiles (empty when `shadows === "none"`). */
  readonly shadowAtlasSlots: readonly ShadowAtlasSlot[];
  readonly stats: ClusteredLightGridStats;
}

export interface ClusteredReflectionProbe {
  readonly id: string;
  readonly position: ClusteredVec3;
  readonly boxMin: ClusteredVec3;
  readonly boxMax: ClusteredVec3;
  /** Smooth fade border width in world meters (default `1.0`). */
  readonly blendDistance?: number;
  /** Higher priority probes take precedence in overlapping interiors (default `0`). */
  readonly priority?: number;
  readonly intensity?: number;
}

export interface BlendedReflectionProbeWeight {
  readonly id: string;
  readonly weight: number;
  readonly probe: ClusteredReflectionProbe;
}

export interface ReflectionProbeBlendResult {
  readonly activeProbes: readonly BlendedReflectionProbeWeight[];
  /** Remaining weight `[0, 1]` falling back to global sky / environment IBL. */
  readonly globalIblWeight: number;
}

const VALID_TILE_SIZES: readonly ClusteredTileSize[] = [16, 32, 64];
const VALID_SHADOW_MODES: readonly ClusteredShadowMode[] = ["none", "atlas"];
const VALID_BACKENDS: readonly ClusteredBackendMode[] = ["auto", "compute", "raster-webgl2"];

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}

function assertVec3(v: ClusteredVec3, label: string): void {
  if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === "number" && Number.isFinite(n))) {
    throw new RangeError(`${label} must be three finite numbers.`);
  }
}

/** Validates and normalizes `ClusteredLightGridConfig`, throwing `RangeError` on invalid inputs. */
export function normalizeClusteredLightGridConfig(
  config: ClusteredLightGridConfig = {},
  hasWebGpuCompute: boolean = true
): NormalizedClusteredLightGridConfig {
  const maxLights = config.maxLights ?? 1024;
  if (!Number.isInteger(maxLights) || maxLights < 1 || maxLights > MAX_CLUSTERED_DYNAMIC_LIGHTS) {
    throw new RangeError(`Clustered light grid maxLights must be an integer in [1, ${MAX_CLUSTERED_DYNAMIC_LIGHTS}], got ${String(maxLights)}.`);
  }
  const tileSize = config.tileSize ?? 32;
  if (!VALID_TILE_SIZES.includes(tileSize)) {
    throw new RangeError(`Clustered light grid tileSize must be 16, 32, or 64, got ${String(tileSize)}.`);
  }
  const depthSlices = config.depthSlices ?? 24;
  if (!Number.isInteger(depthSlices) || depthSlices < 1 || depthSlices > 64) {
    throw new RangeError(`Clustered light grid depthSlices must be an integer in [1, 64], got ${String(depthSlices)}.`);
  }
  const maxLightsPerCluster = config.maxLightsPerCluster ?? 64;
  if (!Number.isInteger(maxLightsPerCluster) || maxLightsPerCluster < 1 || maxLightsPerCluster > 256) {
    throw new RangeError("Clustered light grid maxLightsPerCluster must be an integer in [1, 256].");
  }
  const shadows = config.shadows ?? "atlas";
  if (!VALID_SHADOW_MODES.includes(shadows)) {
    throw new RangeError(`Clustered light grid shadows must be "none" | "atlas", got "${String(shadows)}".`);
  }
  const shadowAtlasSize = config.shadowAtlasSize ?? 2048;
  if (!isPowerOfTwo(shadowAtlasSize) || shadowAtlasSize < 256 || shadowAtlasSize > 8192) {
    throw new RangeError("Clustered light grid shadowAtlasSize must be a power of two in [256, 8192].");
  }
  const backend = config.backend ?? "auto";
  if (!VALID_BACKENDS.includes(backend)) {
    throw new RangeError(`Clustered light grid backend must be "auto" | "compute" | "raster-webgl2", got "${String(backend)}".`);
  }
  const near = config.near ?? 0.1;
  const far = config.far ?? 500;
  if (!Number.isFinite(near) || near <= 0 || !Number.isFinite(far) || far <= near) {
    throw new RangeError("Clustered light grid near and far must be finite with 0 < near < far.");
  }

  const resolvedBackend: "compute" | "raster-webgl2" =
    backend === "auto" ? (hasWebGpuCompute ? "compute" : "raster-webgl2") : backend;

  return Object.freeze({
    maxLights,
    tileSize,
    depthSlices,
    maxLightsPerCluster,
    shadows,
    shadowAtlasSize,
    backend,
    resolvedBackend,
    near,
    far
  });
}

/* ========================================================================== */
/* Exponential-Z Frustum Slicing & Sphere-AABB Intersection Math              */
/* ========================================================================== */

/** Computes exponential-Z slice boundary depth `z(k) = near * (far / near)^(k / depthSlices)`. */
export function computeClusterSliceDepth(
  sliceIndex: number,
  depthSlices: number,
  near: number,
  far: number
): number {
  if (!Number.isFinite(near) || near <= 0 || !Number.isFinite(far) || far <= near) {
    throw new RangeError("computeClusterSliceDepth requires 0 < near < far.");
  }
  if (!Number.isInteger(depthSlices) || depthSlices < 1) {
    throw new RangeError("computeClusterSliceDepth requires depthSlices >= 1.");
  }
  const t = clamp(sliceIndex / depthSlices, 0, 1);
  return near * Math.pow(far / near, t);
}

/** Precomputes `(scale, bias)` for `slice = floor(log(linearDepth) * scale + bias)`. */
export function computeClusterSliceScaleBias(
  depthSlices: number,
  near: number,
  far: number
): { readonly scale: number; readonly bias: number } {
  if (!Number.isFinite(near) || near <= 0 || !Number.isFinite(far) || far <= near || !Number.isInteger(depthSlices) || depthSlices < 1) {
    throw new RangeError("computeClusterSliceScaleBias requires 0 < near < far and depthSlices >= 1.");
  }
  const logRatio = Math.log(far / near);
  const scale = depthSlices / logRatio;
  const bias = (-depthSlices * Math.log(near)) / logRatio;
  return { scale, bias };
}

/** Maps a positive linear view depth to its exponential-Z cluster slice index in `[0, depthSlices - 1]`. */
export function computeClusterSliceIndex(
  linearDepth: number,
  depthSlices: number,
  near: number,
  far: number
): number {
  if (!Number.isFinite(linearDepth)) {
    throw new RangeError("computeClusterSliceIndex requires finite linearDepth.");
  }
  if (linearDepth <= near) return 0;
  if (linearDepth >= far) return depthSlices - 1;
  const { scale, bias } = computeClusterSliceScaleBias(depthSlices, near, far);
  return clamp(Math.floor(Math.log(linearDepth) * scale + bias), 0, depthSlices - 1);
}

/**
 * Computes the exact view-space AABB (right-handed camera looking down `-Z`) for frustum cluster `(tx, ty, tz)`.
 */
export function computeClusterAabbViewSpace(
  tx: number,
  ty: number,
  tz: number,
  gridX: number,
  gridY: number,
  depthSlices: number,
  near: number,
  far: number,
  fovYRad: number,
  aspect: number
): ClusterAabb {
  const zNear = computeClusterSliceDepth(tz, depthSlices, near, far);
  const zFar = computeClusterSliceDepth(tz + 1, depthSlices, near, far);
  const tanHalfY = Math.tan(fovYRad * 0.5);
  const tanHalfX = tanHalfY * aspect;

  const ndcX0 = (tx / gridX) * 2 - 1;
  const ndcX1 = ((tx + 1) / gridX) * 2 - 1;
  const ndcY0 = (ty / gridY) * 2 - 1;
  const ndcY1 = ((ty + 1) / gridY) * 2 - 1;

  const x0Near = ndcX0 * tanHalfX * zNear;
  const x1Near = ndcX1 * tanHalfX * zNear;
  const x0Far = ndcX0 * tanHalfX * zFar;
  const x1Far = ndcX1 * tanHalfX * zFar;

  const y0Near = ndcY0 * tanHalfY * zNear;
  const y1Near = ndcY1 * tanHalfY * zNear;
  const y0Far = ndcY0 * tanHalfY * zFar;
  const y1Far = ndcY1 * tanHalfY * zFar;

  return {
    min: [
      Math.min(x0Near, x1Near, x0Far, x1Far),
      Math.min(y0Near, y1Near, y0Far, y1Far),
      -zFar
    ],
    max: [
      Math.max(x0Near, x1Near, x0Far, x1Far),
      Math.max(y0Near, y1Near, y0Far, y1Far),
      -zNear
    ]
  };
}

/** Exact closest-point squared distance test between a sphere and an axis-aligned bounding box. */
export function testSphereIntersectsAabb(
  center: ClusteredVec3,
  radius: number,
  aabb: ClusterAabb
): boolean {
  let sqDist = 0;
  for (let axis = 0; axis < 3; axis++) {
    const c = center[axis]!;
    const lo = aabb.min[axis]!;
    const hi = aabb.max[axis]!;
    if (c < lo) sqDist += (lo - c) * (lo - c);
    else if (c > hi) sqDist += (c - hi) * (c - hi);
  }
  return sqDist <= radius * radius;
}

/**
 * Allocates non-overlapping hierarchical square tiles (`512`, `256`, `128`) in a square shadow atlas
 * using a clean shelf/quad-grid allocator ranked by light shadow priority & intensity.
 */
export function allocateShadowAtlasSlots(
  lights: readonly ClusteredLightEntry[],
  atlasSize: number
): readonly ShadowAtlasSlot[] {
  if (!isPowerOfTwo(atlasSize) || atlasSize < 256) {
    throw new RangeError("allocateShadowAtlasSlots requires a power-of-two atlasSize >= 256.");
  }
  const ranked: { index: number; score: number }[] = [];
  for (let i = 0; i < lights.length; i++) {
    const light = lights[i]!;
    if (!light.castShadow) continue;
    const score = light.shadowPriority ?? ((light.intensity ?? 1) * Math.max(0.5, light.radius));
    ranked.push({ index: i, score });
  }
  ranked.sort((a, b) => b.score - a.score);

  const slots: ShadowAtlasSlot[] = [];
  // Simple deterministic shelf packer across descending power-of-two tile sizes.
  let curX = 0;
  let curY = 0;
  let rowH = 0;

  for (let rank = 0; rank < ranked.length; rank++) {
    const item = ranked[rank]!;
    // Hero lights get 512px (when atlas >= 1024), medium lights 256px, fill lights 128px.
    const desired =
      rank < 4 && atlasSize >= 1024 ? 512 :
      rank < 16 && atlasSize >= 512 ? 256 : 128;
    const tile = Math.min(desired, atlasSize);

    if (curX + tile > atlasSize) {
      curX = 0;
      curY += rowH;
      rowH = 0;
    }
    if (curY + tile > atlasSize) break; // Atlas full

    slots.push(Object.freeze({
      lightIndex: item.index,
      x: curX,
      y: curY,
      size: tile,
      uvRect: [curX / atlasSize, curY / atlasSize, tile / atlasSize, tile / atlasSize] as const
    }));
    curX += tile;
    rowH = Math.max(rowH, tile);
  }
  return Object.freeze(slots);
}

/* ========================================================================== */
/* Localized Parallax-Corrected Cubemap Reflection Probe Blending             */
/* ========================================================================== */

/**
 * Lagarde 2012 box-projected parallax-corrected reflection direction for localized interior cubemaps.
 */
export function computeParallaxCorrectedReflectionDir(
  worldPos: ClusteredVec3,
  reflectDir: ClusteredVec3,
  boxMin: ClusteredVec3,
  boxMax: ClusteredVec3,
  probePos: ClusteredVec3
): ClusteredVec3 {
  assertVec3(worldPos, "Parallax worldPos");
  assertVec3(reflectDir, "Parallax reflectDir");
  assertVec3(boxMin, "Parallax boxMin");
  assertVec3(boxMax, "Parallax boxMax");
  assertVec3(probePos, "Parallax probePos");

  const rLen = Math.hypot(reflectDir[0], reflectDir[1], reflectDir[2]);
  if (rLen <= 1e-10) return [0, 1, 0];
  const rx = reflectDir[0] / rLen;
  const ry = reflectDir[1] / rLen;
  const rz = reflectDir[2] / rLen;

  const tMaxX = Math.abs(rx) > 1e-8 ? Math.max((boxMin[0] - worldPos[0]) / rx, (boxMax[0] - worldPos[0]) / rx) : Number.POSITIVE_INFINITY;
  const tMaxY = Math.abs(ry) > 1e-8 ? Math.max((boxMin[1] - worldPos[1]) / ry, (boxMax[1] - worldPos[1]) / ry) : Number.POSITIVE_INFINITY;
  const tMaxZ = Math.abs(rz) > 1e-8 ? Math.max((boxMin[2] - worldPos[2]) / rz, (boxMax[2] - worldPos[2]) / rz) : Number.POSITIVE_INFINITY;
  const tHit = Math.max(0, Math.min(tMaxX, tMaxY, tMaxZ));

  if (!Number.isFinite(tHit)) return [rx, ry, rz];
  const hitX = worldPos[0] + rx * tHit - probePos[0];
  const hitY = worldPos[1] + ry * tHit - probePos[1];
  const hitZ = worldPos[2] + rz * tHit - probePos[2];
  const hLen = Math.hypot(hitX, hitY, hitZ);
  if (hLen <= 1e-10) return [rx, ry, rz];
  return [hitX / hLen, hitY / hLen, hitZ / hLen];
}

/**
 * Smoothly blends localized cubemap reflection probes by priority and inner-box fade distance,
 * keeping total probe weights `<= 1` and routing remaining weight to global sky/IBL.
 */
export function blendReflectionProbes(
  worldPos: ClusteredVec3,
  probes: readonly ClusteredReflectionProbe[]
): ReflectionProbeBlendResult {
  assertVec3(worldPos, "blendReflectionProbes worldPos");
  if (probes.length === 0) {
    return { activeProbes: [], globalIblWeight: 1 };
  }

  const scored: { probe: ClusteredReflectionProbe; rawWeight: number; priority: number }[] = [];
  for (const probe of probes) {
    const blend = Math.max(1e-4, probe.blendDistance ?? 1.0);
    // Distance inside box from nearest face (positive inside, negative outside).
    const dx = Math.min(worldPos[0] - probe.boxMin[0], probe.boxMax[0] - worldPos[0]);
    const dy = Math.min(worldPos[1] - probe.boxMin[1], probe.boxMax[1] - worldPos[1]);
    const dz = Math.min(worldPos[2] - probe.boxMin[2], probe.boxMax[2] - worldPos[2]);
    const minFaceDist = Math.min(dx, dy, dz);
    if (minFaceDist <= 0) continue;
    const t = clamp(minFaceDist / blend, 0, 1);
    const smoothWeight = t * t * (3 - 2 * t);
    if (smoothWeight > 1e-5) {
      scored.push({ probe, rawWeight: smoothWeight, priority: probe.priority ?? 0 });
    }
  }

  if (scored.length === 0) {
    return { activeProbes: [], globalIblWeight: 1 };
  }

  // Higher priority first, then stronger interior coverage.
  scored.sort((a, b) => (b.priority !== a.priority ? b.priority - a.priority : b.rawWeight - a.rawWeight));

  const active: BlendedReflectionProbeWeight[] = [];
  let remaining = 1.0;
  for (const entry of scored) {
    if (remaining <= 1e-5) break;
    const w = Math.min(remaining, entry.rawWeight);
    active.push({ id: entry.probe.id, weight: w, probe: entry.probe });
    remaining -= w;
  }

  return Object.freeze({
    activeProbes: Object.freeze(active),
    globalIblWeight: clamp(remaining, 0, 1)
  });
}

/* ========================================================================== */
/* Exponential-Z Clustered Light Grid + Dual Compute & WebGL2 RGBA8 LUT Packer */
/* ========================================================================== */

function transformPointByViewMatrix(p: ClusteredVec3, m?: ArrayLike<number>): [number, number, number] {
  if (!m || m.length < 16) return [p[0], p[1], p[2]];
  // Column-major 4×4 matrix transform.
  return [
    m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!,
    m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!,
    m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!
  ];
}

export class ClusteredLightGrid {
  readonly config: NormalizedClusteredLightGridConfig;

  constructor(config: ClusteredLightGridConfig = {}, hasWebGpuCompute: boolean = true) {
    this.config = normalizeClusteredLightGridConfig(config, hasWebGpuCompute);
  }

  /**
   * Bins up to `maxLights` (`<= 2048`) dynamic lights into the exponential-Z 3D frustum cluster grid
   * and generates BOTH the WebGPU compute SSBO arrays and the compute-less WebGL2 `wizgrav/cl2`
   * RGBA8 spatial-grid LUT textures.
   */
  binLights(
    lights: readonly ClusteredLightEntry[],
    viewportWidth: number,
    viewportHeight: number,
    camera: ClusteredCameraParams = {}
  ): ClusteredLightGridBinResult {
    if (!Number.isInteger(viewportWidth) || viewportWidth <= 0 || !Number.isInteger(viewportHeight) || viewportHeight <= 0) {
      throw new RangeError("ClusteredLightGrid viewportWidth and viewportHeight must be positive integers.");
    }
    if (lights.length > MAX_CLUSTERED_DYNAMIC_LIGHTS) {
      throw new RangeError(`ClusteredLightGrid supports at most ${MAX_CLUSTERED_DYNAMIC_LIGHTS} dynamic lights, got ${lights.length}.`);
    }

    const near = camera.near ?? this.config.near;
    const far = camera.far ?? this.config.far;
    if (!Number.isFinite(near) || near <= 0 || !Number.isFinite(far) || far <= near) {
      throw new RangeError("ClusteredLightGrid camera near/far must satisfy 0 < near < far.");
    }
    const fovYRad = camera.fovYRad ?? (Math.PI / 3);
    if (!Number.isFinite(fovYRad) || fovYRad <= 0 || fovYRad >= Math.PI) {
      throw new RangeError("ClusteredLightGrid camera fovYRad must be finite in (0, PI).");
    }

    const aspect = viewportWidth / viewportHeight;
    const gridX = Math.max(1, Math.ceil(viewportWidth / this.config.tileSize));
    const gridY = Math.max(1, Math.ceil(viewportHeight / this.config.tileSize));
    const depthSlices = this.config.depthSlices;
    const totalClusters = gridX * gridY * depthSlices;
    const { scale: sliceScale, bias: sliceBias } = computeClusterSliceScaleBias(depthSlices, near, far);

    const activeCount = Math.min(lights.length, this.config.maxLights);
    const tanHalfY = Math.tan(fovYRad * 0.5);
    const tanHalfX = tanHalfY * aspect;

    // Precompute cluster AABBs once per frame for tight sphere-AABB culling.
    const aabbs: ClusterAabb[] = new Array(totalClusters);
    for (let tz = 0; tz < depthSlices; tz++) {
      for (let ty = 0; ty < gridY; ty++) {
        for (let tx = 0; tx < gridX; tx++) {
          const cid = (tz * gridY + ty) * gridX + tx;
          aabbs[cid] = computeClusterAabbViewSpace(tx, ty, tz, gridX, gridY, depthSlices, near, far, fovYRad, aspect);
        }
      }
    }

    const clusterBuckets: number[][] = Array.from({ length: totalClusters }, () => []);
    const packedLights = new Float32Array(activeCount * 12);
    let culledLights = 0;
    let overflowClusters = 0;
    const overflowSet = new Set<number>();

    for (let i = 0; i < activeCount; i++) {
      const light = lights[i]!;
      assertVec3(light.position, `Clustered light[${i}].position`);
      if (!Number.isFinite(light.radius) || light.radius <= 0) {
        throw new RangeError(`Clustered light[${i}].radius must be finite and positive.`);
      }
      const color = light.color ?? ([1, 1, 1] as const);
      const intensity = Math.max(0, light.intensity ?? 1);
      const dir = light.direction ?? ([0, -1, 0] as const);
      const kindCode = light.kind === "spot" ? 1 : light.kind === "area" ? 2 : 0;

      // Pack 3 × vec4 per light.
      const base = i * 12;
      packedLights[base] = light.position[0];
      packedLights[base + 1] = light.position[1];
      packedLights[base + 2] = light.position[2];
      packedLights[base + 3] = light.radius;
      packedLights[base + 4] = color[0];
      packedLights[base + 5] = color[1];
      packedLights[base + 6] = color[2];
      packedLights[base + 7] = intensity;
      packedLights[base + 8] = dir[0];
      packedLights[base + 9] = dir[1];
      packedLights[base + 10] = dir[2];
      packedLights[base + 11] = kindCode + (light.outerConeCos ?? 0.7) * 0.25;

      // Transform light center into view space (camera looks down -Z, so depth = -vz).
      const viewPos = transformPointByViewMatrix(light.position, camera.viewMatrix);
      const depth = -viewPos[2];
      const r = light.radius;

      // Frustum near/far cull.
      if (depth + r <= near || depth - r >= far) {
        culledLights++;
        continue;
      }

      const zMin = Math.max(near, depth - r);
      const zMax = Math.min(far, depth + r);
      const minTz = computeClusterSliceIndex(zMin, depthSlices, near, far);
      const maxTz = computeClusterSliceIndex(zMax, depthSlices, near, far);

      // Conservative screen-space NDC bounding box of the view-space sphere.
      let minTx = 0, maxTx = gridX - 1;
      let minTy = 0, maxTy = gridY - 1;
      if (depth - r > near) {
        const halfWAtClosest = tanHalfX * zMin;
        const halfHAtClosest = tanHalfY * zMin;
        const ndcMinX = (viewPos[0] - r) / Math.max(1e-6, halfWAtClosest);
        const ndcMaxX = (viewPos[0] + r) / Math.max(1e-6, halfWAtClosest);
        const ndcMinY = (viewPos[1] - r) / Math.max(1e-6, halfHAtClosest);
        const ndcMaxY = (viewPos[1] + r) / Math.max(1e-6, halfHAtClosest);

        if (ndcMaxX < -1 || ndcMinX > 1 || ndcMaxY < -1 || ndcMinY > 1) {
          culledLights++;
          continue;
        }
        minTx = clamp(Math.floor(((ndcMinX + 1) * 0.5) * gridX), 0, gridX - 1);
        maxTx = clamp(Math.floor(((ndcMaxX + 1) * 0.5) * gridX), 0, gridX - 1);
        minTy = clamp(Math.floor(((ndcMinY + 1) * 0.5) * gridY), 0, gridY - 1);
        maxTy = clamp(Math.floor(((ndcMaxY + 1) * 0.5) * gridY), 0, gridY - 1);
      }

      let assignedAny = false;
      for (let tz = minTz; tz <= maxTz; tz++) {
        for (let ty = minTy; ty <= maxTy; ty++) {
          for (let tx = minTx; tx <= maxTx; tx++) {
            const cid = (tz * gridY + ty) * gridX + tx;
            if (!testSphereIntersectsAabb(viewPos, r, aabbs[cid]!)) continue;
            assignedAny = true;
            const bucket = clusterBuckets[cid]!;
            if (bucket.length < this.config.maxLightsPerCluster) {
              bucket.push(i);
            } else if (!overflowSet.has(cid)) {
              overflowSet.add(cid);
              overflowClusters++;
            }
          }
        }
      }
      if (!assignedAny) culledLights++;
    }

    // Build compact prefix-sum offset table + global light index list.
    const clusterOffsets = new Uint32Array(totalClusters);
    const clusterCounts = new Uint32Array(totalClusters);
    let totalAssignments = 0;
    let nonEmptyClusters = 0;
    let maxInCluster = 0;

    for (let cid = 0; cid < totalClusters; cid++) {
      const cnt = clusterBuckets[cid]!.length;
      clusterOffsets[cid] = totalAssignments;
      clusterCounts[cid] = cnt;
      totalAssignments += cnt;
      if (cnt > 0) nonEmptyClusters++;
      if (cnt > maxInCluster) maxInCluster = cnt;
    }

    const lightIndexList = new Uint32Array(totalAssignments);
    for (let cid = 0; cid < totalClusters; cid++) {
      const bucket = clusterBuckets[cid]!;
      const off = clusterOffsets[cid]!;
      for (let k = 0; k < bucket.length; k++) {
        lightIndexList[off + k] = bucket[k]!;
      }
    }

    // Pack compute-less WebGL2 wizgrav/cl2 RGBA8 3D spatial-grid LUT:
    // Each texel at (tz * gridX + tx, ty) stores (count, offsetByte0, offsetByte1, offsetByte2).
    const webgl2LutWidth = gridX * depthSlices;
    const webgl2LutHeight = gridY;
    const webgl2LutRgba8 = new Uint8Array(webgl2LutWidth * webgl2LutHeight * 4);
    for (let tz = 0; tz < depthSlices; tz++) {
      for (let ty = 0; ty < gridY; ty++) {
        for (let tx = 0; tx < gridX; tx++) {
          const cid = (tz * gridY + ty) * gridX + tx;
          const cnt = Math.min(255, clusterCounts[cid]!);
          const off = clusterOffsets[cid]!;
          const lutX = tz * gridX + tx;
          const pix = (ty * webgl2LutWidth + lutX) * 4;
          webgl2LutRgba8[pix] = cnt;
          webgl2LutRgba8[pix + 1] = off & 0xff;
          webgl2LutRgba8[pix + 2] = (off >>> 8) & 0xff;
          webgl2LutRgba8[pix + 3] = (off >>> 16) & 0xff;
        }
      }
    }

    // Pack global light indices into RGBA8 texture (2 uint16 indices per texel).
    const indexTexels = Math.max(1, Math.ceil(totalAssignments / 2));
    const webgl2IndexTexWidth = Math.min(1024, indexTexels);
    const webgl2IndexTexHeight = Math.max(1, Math.ceil(indexTexels / webgl2IndexTexWidth));
    const webgl2IndexTexRgba8 = new Uint8Array(webgl2IndexTexWidth * webgl2IndexTexHeight * 4);
    for (let t = 0; t < indexTexels; t++) {
      const i0 = t * 2 < totalAssignments ? lightIndexList[t * 2]! : 0;
      const i1 = t * 2 + 1 < totalAssignments ? lightIndexList[t * 2 + 1]! : 0;
      const pix = t * 4;
      webgl2IndexTexRgba8[pix] = i0 & 0xff;
      webgl2IndexTexRgba8[pix + 1] = (i0 >>> 8) & 0xff;
      webgl2IndexTexRgba8[pix + 2] = i1 & 0xff;
      webgl2IndexTexRgba8[pix + 3] = (i1 >>> 8) & 0xff;
    }

    const shadowAtlasSlots = this.config.shadows === "atlas"
      ? allocateShadowAtlasSlots(lights.slice(0, activeCount), this.config.shadowAtlasSize)
      : Object.freeze([]);

    return Object.freeze({
      config: this.config,
      viewportWidth,
      viewportHeight,
      gridX,
      gridY,
      depthSlices,
      sliceScale,
      sliceBias,
      clusterOffsets,
      clusterCounts,
      lightIndexList,
      packedLights,
      webgl2LutWidth,
      webgl2LutHeight,
      webgl2LutRgba8,
      webgl2IndexTexWidth,
      webgl2IndexTexHeight,
      webgl2IndexTexRgba8,
      shadowAtlasSlots,
      stats: Object.freeze({
        gridX,
        gridY,
        depthSlices,
        totalClusters,
        submittedLights: lights.length,
        activeLights: activeCount,
        culledLights,
        nonEmptyClusters,
        maxLightsInAnyCluster: maxInCluster,
        overflowClusters,
        totalLightAssignments: totalAssignments,
        shadowAtlasAllocated: shadowAtlasSlots.length
      })
    });
  }
}

/* ========================================================================== */
/* Dual Native WebGPU Compute (WGSL) + WebGL2 RGBA8 LUT (GLSL ES 3.00) Shaders */
/* ========================================================================== */

export const CLUSTERED_LIGHT_GRID_WGSL = /* wgsl */ `
// Aura3D 6.4.0 — WebGPU Exponential-Z 3D Frustum Clustered Light Culling Compute Shader (WGSL)
// Supports <= 2048 dynamic lights + shadow atlas UV rects + localized parallax reflection probe blending.

struct ClusterGridUniforms {
  grid_dims: vec4<u32>,     // x = gridX, y = gridY, z = depthSlices, w = lightCount
  frustum_meta: vec4<f32>,  // x = near, y = far, z = sliceScale, w = sliceBias
  fov_aspect: vec4<f32>,    // x = tanHalfX, y = tanHalfY, z = maxPerCluster, w = tileSize
  view_matrix: mat4x4<f32>,
};

struct PackedDynamicLight {
  pos_radius: vec4<f32>,    // xyz = world position, w = radius
  color_intensity: vec4<f32>,
  dir_kind: vec4<f32>,      // xyz = direction, w = kind + spot pack
};

struct ClusterHeader {
  offset: u32,
  count: u32,
};

struct ReflectionProbeBox {
  pos_blend: vec4<f32>,     // xyz = probe center, w = blendDistance
  box_min_prio: vec4<f32>,  // xyz = boxMin, w = priority
  box_max_int: vec4<f32>,   // xyz = boxMax, w = intensity
};

@group(0) @binding(0) var<uniform> u_cluster: ClusterGridUniforms;
@group(0) @binding(1) var<storage, read> s_lights: array<PackedDynamicLight>;
@group(0) @binding(2) var<storage, read_write> s_headers: array<ClusterHeader>;
@group(0) @binding(3) var<storage, read_write> s_indices: array<u32>;
@group(0) @binding(4) var<storage, read_write> s_global_counter: atomic<u32>;

fn cluster_slice_depth(k: f32, slices: f32, z_near: f32, z_far: f32) -> f32 {
  return z_near * pow(z_far / z_near, clamp(k / slices, 0.0, 1.0));
}

fn cluster_slice_index(linear_depth: f32) -> u32 {
  let raw = floor(log(max(linear_depth, u_cluster.frustum_meta.x)) * u_cluster.frustum_meta.z + u_cluster.frustum_meta.w);
  return u32(clamp(raw, 0.0, f32(u_cluster.grid_dims.z - 1u)));
}

fn sphere_intersects_aabb(center: vec3<f32>, radius: f32, bmin: vec3<f32>, bmax: vec3<f32>) -> bool {
  let closest = clamp(center, bmin, bmax);
  let delta = center - closest;
  return dot(delta, delta) <= radius * radius;
}

fn parallax_correct_reflection(
  world_pos: vec3<f32>,
  reflect_dir: vec3<f32>,
  probe: ReflectionProbeBox
) -> vec3<f32> {
  let r = normalize(reflect_dir);
  let inv_r = vec3<f32>(1.0) / select(r, vec3<f32>(1e-6), abs(r) < vec3<f32>(1e-6));
  let t0 = (probe.box_min_prio.xyz - world_pos) * inv_r;
  let t1 = (probe.box_max_int.xyz - world_pos) * inv_r;
  let tmax = max(t0, t1);
  let dist = max(0.0, min(tmax.x, min(tmax.y, tmax.z)));
  let hit = world_pos + r * dist;
  return normalize(hit - probe.pos_blend.xyz);
}

@compute @workgroup_size(4, 4, 4)
fn cs_cull_cluster_lights(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u_cluster.grid_dims.x || gid.y >= u_cluster.grid_dims.y || gid.z >= u_cluster.grid_dims.z) {
    return;
  }
  let gx = f32(u_cluster.grid_dims.x);
  let gy = f32(u_cluster.grid_dims.y);
  let gz = f32(u_cluster.grid_dims.z);

  let z0 = cluster_slice_depth(f32(gid.z), gz, u_cluster.frustum_meta.x, u_cluster.frustum_meta.y);
  let z1 = cluster_slice_depth(f32(gid.z + 1u), gz, u_cluster.frustum_meta.x, u_cluster.frustum_meta.y);
  let nx0 = (f32(gid.x) / gx) * 2.0 - 1.0;
  let nx1 = (f32(gid.x + 1u) / gx) * 2.0 - 1.0;
  let ny0 = (f32(gid.y) / gy) * 2.0 - 1.0;
  let ny1 = (f32(gid.y + 1u) / gy) * 2.0 - 1.0;
  let thx = u_cluster.fov_aspect.x;
  let thy = u_cluster.fov_aspect.y;

  let bmin = vec3<f32>(
    min(min(nx0 * thx * z0, nx1 * thx * z0), min(nx0 * thx * z1, nx1 * thx * z1)),
    min(min(ny0 * thy * z0, ny1 * thy * z0), min(ny0 * thy * z1, ny1 * thy * z1)),
    -z1
  );
  let bmax = vec3<f32>(
    max(max(nx0 * thx * z0, nx1 * thx * z0), max(nx0 * thx * z1, nx1 * thx * z1)),
    max(max(ny0 * thy * z0, ny1 * thy * z0), max(ny0 * thy * z1, ny1 * thy * z1)),
    -z0
  );

  let max_per = min(u32(u_cluster.fov_aspect.z + 0.5), 64u);
  var local_ids: array<u32, 64>;
  var count: u32 = 0u;
  let light_count = min(u_cluster.grid_dims.w, 2048u);

  for (var i: u32 = 0u; i < light_count; i = i + 1u) {
    let L = s_lights[i];
    let vp = (u_cluster.view_matrix * vec4<f32>(L.pos_radius.xyz, 1.0)).xyz;
    if (sphere_intersects_aabb(vp, L.pos_radius.w, bmin, bmax)) {
      if (count < max_per) {
        local_ids[count] = i;
        count = count + 1u;
      }
    }
  }

  let offset = atomicAdd(&s_global_counter, count);
  let cid = (gid.z * u_cluster.grid_dims.y + gid.y) * u_cluster.grid_dims.x + gid.x;
  s_headers[cid] = ClusterHeader(offset, count);
  for (var k: u32 = 0u; k < count; k = k + 1u) {
    s_indices[offset + k] = local_ids[k];
  }
}
`;

export const CLUSTERED_LIGHT_GRID_GLSL = /* glsl */ `#version 300 es
precision highp float;

// Aura3D 6.4.0 — Compute-Less WebGL2 Exponential-Z Clustered Lighting via RGBA8 texelFetch LUT
// (wizgrav/cl2 algorithm) + Localized Parallax-Corrected Cubemap Reflection Probe Blending (GLSL ES 3.00)

uniform vec4 u_cl2GridDims;      // x = gridX, y = gridY, z = depthSlices, w = tileSize
uniform vec4 u_cl2FrustumMeta;   // x = near, y = far, z = sliceScale, w = sliceBias
uniform vec4 u_cl2IndexTexSize;  // x = indexTexWidth, y = indexTexHeight, z = activeLights, w = shadowAtlasSize

uniform sampler2D u_cl2ClusterLut;  // RGBA8: (count, offsetLo, offsetMid, offsetHi)
uniform sampler2D u_cl2LightIndices;// RGBA8: 2 × uint16 light indices per texel
uniform sampler2D u_cl2LightData;   // RGBA32F: 3 texels wide × activeLights high

int cl2ComputeClusterSlice(float linearDepth) {
  float raw = floor(log(max(linearDepth, u_cl2FrustumMeta.x)) * u_cl2FrustumMeta.z + u_cl2FrustumMeta.w);
  return clamp(int(raw), 0, int(u_cl2GridDims.z) - 1);
}

void cl2FetchClusterHeader(vec2 fragCoord, float linearDepth, out int offset, out int count) {
  int gridX = int(u_cl2GridDims.x);
  int gridY = int(u_cl2GridDims.y);
  int tx = clamp(int(fragCoord.x / u_cl2GridDims.w), 0, gridX - 1);
  int ty = clamp(int(fragCoord.y / u_cl2GridDims.w), 0, gridY - 1);
  int tz = cl2ComputeClusterSlice(linearDepth);
  vec4 packed = texelFetch(u_cl2ClusterLut, ivec2(tz * gridX + tx, ty), 0);
  int b0 = int(packed.r * 255.0 + 0.5);
  int b1 = int(packed.g * 255.0 + 0.5);
  int b2 = int(packed.b * 255.0 + 0.5);
  int b3 = int(packed.a * 255.0 + 0.5);
  count = b0;
  offset = b1 + (b2 << 8) + (b3 << 16);
}

int cl2FetchLightIndex(int listPos) {
  int texelIdx = listPos >> 1;
  int texW = max(1, int(u_cl2IndexTexSize.x));
  ivec2 coord = ivec2(texelIdx % texW, texelIdx / texW);
  vec4 packed = texelFetch(u_cl2LightIndices, coord, 0);
  int lo = int(((listPos & 1) == 0 ? packed.r : packed.b) * 255.0 + 0.5);
  int hi = int(((listPos & 1) == 0 ? packed.g : packed.a) * 255.0 + 0.5);
  return lo + (hi << 8);
}

vec3 cl2ParallaxCorrectReflection(
  vec3 worldPos,
  vec3 reflectDir,
  vec3 boxMin,
  vec3 boxMax,
  vec3 probePos
) {
  vec3 r = normalize(reflectDir);
  vec3 safeR = vec3(
    abs(r.x) < 1e-6 ? 1e-6 : r.x,
    abs(r.y) < 1e-6 ? 1e-6 : r.y,
    abs(r.z) < 1e-6 ? 1e-6 : r.z
  );
  vec3 t0 = (boxMin - worldPos) / safeR;
  vec3 t1 = (boxMax - worldPos) / safeR;
  vec3 tmax = max(t0, t1);
  float dist = max(0.0, min(tmax.x, min(tmax.y, tmax.z)));
  return normalize((worldPos + r * dist) - probePos);
}

vec3 cl2EvaluateClusteredLights(vec2 fragCoord, float linearDepth, vec3 worldPos, vec3 N, vec3 diffuseAlbedo) {
  int offset;
  int count;
  cl2FetchClusterHeader(fragCoord, linearDepth, offset, count);
  vec3 accum = vec3(0.0);
  int capped = min(count, 64);
  for (int i = 0; i < 64; ++i) {
    if (i >= capped) break;
    int lightIdx = cl2FetchLightIndex(offset + i);
    vec4 posRadius = texelFetch(u_cl2LightData, ivec2(0, lightIdx), 0);
    vec4 colorInt = texelFetch(u_cl2LightData, ivec2(1, lightIdx), 0);
    vec3 toLight = posRadius.xyz - worldPos;
    float d2 = dot(toLight, toLight);
    float rad = max(posRadius.w, 1e-4);
    if (d2 >= rad * rad) continue;
    float dist = sqrt(max(d2, 1e-6));
    vec3 L = toLight / dist;
    float ndl = max(dot(N, L), 0.0);
    float ratio = dist / rad;
    float win = clamp(1.0 - ratio * ratio * ratio * ratio, 0.0, 1.0);
    float atten = (win * win) / (1.0 + d2);
    accum += (diffuseAlbedo / 3.14159265) * colorInt.rgb * (colorInt.a * ndl * atten);
  }
  return accum;
}
`;

export const CLUSTERED_LIGHT_GRID_SHADER_SOURCES = Object.freeze({
  wgsl: CLUSTERED_LIGHT_GRID_WGSL,
  glsl: CLUSTERED_LIGHT_GRID_GLSL
});
