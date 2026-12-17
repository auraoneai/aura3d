/**
 * Aura3D 6.4.0 — UE5 Pillar 2: Virtual Shadow Maps (VSM), Cached Local-Light
 * Buddy Shadow Atlas & Edge-Sparse Compute Ray-Traced Sun Shadows.
 *
 * Dual WebGPU (WGSL) + WebGL2 (GLSL ES 3.00) shaders with exact Float64/Float32
 * CPU controllers, zero top-level side effects, and `RangeError` input guards.
 */

export type VsmVec3 = readonly [number, number, number];
export type VsmPoolProfile = "desktop" | "mobile";
export interface VsmAabb { readonly min: VsmVec3; readonly max: VsmVec3; }

export const VSM_CLIPMAP_LEVELS = 6;
export const VSM_VIRTUAL_PAGES_PER_AXIS = 64;
export const VSM_PAGE_TEXELS = 128;
export const VSM_LEVEL0_EXTENT_METERS = 16;
export const VSM_LEVEL_SCALE_FACTOR = 4; // L0=16 m -> L5=16,384 m (16.384 km)
export const VSM_DESKTOP_POOL_SIZE = 4096; // 32x32 = 1024 physical pages
export const VSM_MOBILE_POOL_SIZE = 2048; // 16x16 = 256 physical pages

export const VSM_PAGE_INDEX_MASK = 0x3ff;
export const VSM_PAGE_ALLOCATED = 1 << 10;
export const VSM_PAGE_DIRTY = 1 << 11;
export const VSM_PAGE_STATIC_CACHED = 1 << 12;
export const VSM_PAGE_DYNAMIC_OVERLAY = 1 << 13;
export const VSM_PAGE_REQUESTED = 1 << 14;

function assertRange(v: number, min: number, max: number, label: string): void {
  if (!Number.isFinite(v) || v < min || v > max) throw new RangeError(`${label} must be in [${min}, ${max}], got ${v}`);
}
function assertIntRange(v: number, min: number, max: number, label: string): void {
  if (!Number.isInteger(v) || v < min || v > max) throw new RangeError(`${label} must be an integer in [${min}, ${max}], got ${v}`);
}
function assertPowerOfTwo(v: number, min: number, max: number, label: string): void {
  assertIntRange(v, min, max, label);
  if ((v & (v - 1)) !== 0) throw new RangeError(`${label} must be a power of 2, got ${v}`);
}
function assertVec3(v: VsmVec3, label: string): void {
  if (!v || v.length !== 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError(`${label} must be a finite 3-element vector`);
  }
}
function normalizeVec3F64(v: VsmVec3, label: string): readonly [number, number, number] {
  assertVec3(v, label);
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len <= 1e-9) throw new RangeError(`${label} must be non-zero`);
  return [v[0] / len, v[1] / len, v[2] / len];
}
const crossF64 = (a: VsmVec3, b: VsmVec3): readonly [number, number, number] => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]
];
const dotF64 = (a: VsmVec3, b: VsmVec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const modPos = (n: number, m: number): number => ((n % m) + m) % m;
const cleanZero = (v: number): number => (v === 0 ? 0 : v);

/* ========================================================================== */
/* 1. Directional Virtual Shadow Map (`VirtualShadowMapController`)           */
/* ========================================================================== */

export interface VsmPageEntry {
  readonly physicalIndex: number;
  readonly allocated: boolean;
  readonly dirty: boolean;
  readonly staticCached: boolean;
  readonly dynamicOverlay: boolean;
  readonly requested: boolean;
}

export function packVsmPageEntry(e: VsmPageEntry): number {
  assertIntRange(e.physicalIndex, 0, VSM_PAGE_INDEX_MASK, "vsm.physicalIndex");
  return ((e.physicalIndex & VSM_PAGE_INDEX_MASK) | (e.allocated ? VSM_PAGE_ALLOCATED : 0) |
    (e.dirty ? VSM_PAGE_DIRTY : 0) | (e.staticCached ? VSM_PAGE_STATIC_CACHED : 0) |
    (e.dynamicOverlay ? VSM_PAGE_DYNAMIC_OVERLAY : 0) | (e.requested ? VSM_PAGE_REQUESTED : 0)) >>> 0;
}

export function unpackVsmPageEntry(bits: number): VsmPageEntry {
  const u = bits >>> 0;
  return {
    physicalIndex: u & VSM_PAGE_INDEX_MASK, allocated: (u & VSM_PAGE_ALLOCATED) !== 0,
    dirty: (u & VSM_PAGE_DIRTY) !== 0, staticCached: (u & VSM_PAGE_STATIC_CACHED) !== 0,
    dynamicOverlay: (u & VSM_PAGE_DYNAMIC_OVERLAY) !== 0, requested: (u & VSM_PAGE_REQUESTED) !== 0
  };
}

export interface SnappedClipmapOrigin {
  readonly pageOriginX: number; readonly pageOriginY: number; readonly pageOriginZ: number;
  readonly pageWorldSize: number; readonly texelWorldSize: number;
  readonly snappedSunU: number; readonly snappedSunV: number; readonly snappedSunW: number;
  readonly snappedWorldCenter: VsmVec3;
  readonly sunRight: VsmVec3; readonly sunUp: VsmVec3; readonly sunForward: VsmVec3;
  readonly viewProjection: Float32Array;
}

/** Float64 sun-space integer page snapping for zero camera-motion shadow shimmer. */
export function snapSunClipmapOrigin(
  cameraPosition: VsmVec3,
  sunDirection: VsmVec3,
  levelExtentMeters: number,
  pagesPerAxis: number = VSM_VIRTUAL_PAGES_PER_AXIS,
  pageTexels: number = VSM_PAGE_TEXELS
): SnappedClipmapOrigin {
  assertVec3(cameraPosition, "snapSunClipmapOrigin.cameraPosition");
  const forward = normalizeVec3F64(sunDirection, "snapSunClipmapOrigin.sunDirection");
  assertRange(levelExtentMeters, 1e-3, 1e7, "snapSunClipmapOrigin.levelExtentMeters");
  assertPowerOfTwo(pagesPerAxis, 4, 256, "snapSunClipmapOrigin.pagesPerAxis");
  assertPowerOfTwo(pageTexels, 16, 512, "snapSunClipmapOrigin.pageTexels");

  const refUp: VsmVec3 = Math.abs(forward[1]) > 0.999 ? [1, 0, 0] : [0, 1, 0];
  const right = normalizeVec3F64(crossF64(refUp, forward), "snapSunClipmapOrigin.right");
  const up = crossF64(forward, right);
  const pageWorldSize = levelExtentMeters / pagesPerAxis;
  const texelWorldSize = pageWorldSize / pageTexels;
  const depthSnap = Math.max(pageWorldSize * 4, 1);

  const pageOriginX = cleanZero(Math.floor(dotF64(cameraPosition, right) / pageWorldSize + 0.5));
  const pageOriginY = cleanZero(Math.floor(dotF64(cameraPosition, up) / pageWorldSize + 0.5));
  const pageOriginZ = cleanZero(Math.floor(dotF64(cameraPosition, forward) / depthSnap + 0.5));
  const snappedSunU = cleanZero(pageOriginX * pageWorldSize);
  const snappedSunV = cleanZero(pageOriginY * pageWorldSize);
  const snappedSunW = cleanZero(pageOriginZ * depthSnap);
  const snappedWorldCenter: VsmVec3 = [
    right[0] * snappedSunU + up[0] * snappedSunV + forward[0] * snappedSunW,
    right[1] * snappedSunU + up[1] * snappedSunV + forward[1] * snappedSunW,
    right[2] * snappedSunU + up[2] * snappedSunV + forward[2] * snappedSunW
  ];

  const halfExtent = levelExtentMeters * 0.5;
  const halfDepth = Math.max(levelExtentMeters * 2, 256) * 0.5;
  const sx = 1 / halfExtent, sy = 1 / halfExtent, sz = 1 / (2 * halfDepth);
  const viewProjection = new Float32Array([
    right[0] * sx, up[0] * sy, forward[0] * sz, 0,
    right[1] * sx, up[1] * sy, forward[1] * sz, 0,
    right[2] * sx, up[2] * sy, forward[2] * sz, 0,
    -snappedSunU * sx, -snappedSunV * sy, -snappedSunW * sz + 0.5, 1
  ]);
  return {
    pageOriginX, pageOriginY, pageOriginZ, pageWorldSize, texelWorldSize,
    snappedSunU, snappedSunV, snappedSunW, snappedWorldCenter,
    sunRight: right, sunUp: up, sunForward: forward, viewProjection
  };
}

export interface VirtualShadowMapOptions {
  readonly levels?: number; readonly pagesPerAxis?: number; readonly pageTexels?: number;
  readonly level0ExtentMeters?: number; readonly levelScaleFactor?: number;
  readonly poolProfile?: VsmPoolProfile; readonly sunAngleEpsilon?: number;
  readonly bias?: number; readonly normalBias?: number; readonly pcfRadius?: number;
}
export interface NormalizedVirtualShadowMapOptions extends Required<VirtualShadowMapOptions> {
  readonly poolResolution: number; readonly poolPagesPerAxis: number; readonly maxPhysicalPages: number;
}

export function normalizeVirtualShadowMapOptions(options: VirtualShadowMapOptions = {}): NormalizedVirtualShadowMapOptions {
  const levels = options.levels ?? VSM_CLIPMAP_LEVELS;
  const pagesPerAxis = options.pagesPerAxis ?? VSM_VIRTUAL_PAGES_PER_AXIS;
  const pageTexels = options.pageTexels ?? VSM_PAGE_TEXELS;
  const level0ExtentMeters = options.level0ExtentMeters ?? VSM_LEVEL0_EXTENT_METERS;
  const levelScaleFactor = options.levelScaleFactor ?? VSM_LEVEL_SCALE_FACTOR;
  const poolProfile = options.poolProfile ?? "desktop";
  const sunAngleEpsilon = options.sunAngleEpsilon ?? 1e-5;
  const bias = options.bias ?? 0.0005;
  const normalBias = options.normalBias ?? 0.02;
  const pcfRadius = options.pcfRadius ?? 1.25;

  assertIntRange(levels, 1, 8, "vsm.levels");
  assertPowerOfTwo(pagesPerAxis, 8, 128, "vsm.pagesPerAxis");
  assertPowerOfTwo(pageTexels, 32, 256, "vsm.pageTexels");
  assertRange(level0ExtentMeters, 1, 1024, "vsm.level0ExtentMeters");
  assertRange(levelScaleFactor, 2, 8, "vsm.levelScaleFactor");
  if (poolProfile !== "desktop" && poolProfile !== "mobile") throw new RangeError(`vsm.poolProfile must be "desktop" or "mobile"`);
  assertRange(sunAngleEpsilon, 0, 0.25, "vsm.sunAngleEpsilon");
  assertRange(bias, 0, 0.1, "vsm.bias");
  assertRange(normalBias, 0, 1, "vsm.normalBias");
  assertRange(pcfRadius, 0, 8, "vsm.pcfRadius");

  const poolResolution = poolProfile === "desktop" ? VSM_DESKTOP_POOL_SIZE : VSM_MOBILE_POOL_SIZE;
  const poolPagesPerAxis = Math.max(1, Math.floor(poolResolution / pageTexels));
  const maxPhysicalPages = Math.min(VSM_PAGE_INDEX_MASK + 1, poolPagesPerAxis * poolPagesPerAxis);
  return {
    levels, pagesPerAxis, pageTexels, level0ExtentMeters, levelScaleFactor, poolProfile,
    poolResolution, poolPagesPerAxis, maxPhysicalPages, sunAngleEpsilon, bias, normalBias, pcfRadius
  };
}

export interface VsmPageRequest { readonly level: number; readonly pageX: number; readonly pageY: number; }
export interface VsmClipmapLevelState {
  readonly level: number; readonly extentMeters: number; readonly virtualResolution: number; readonly origin: SnappedClipmapOrigin;
}
export interface VsmFrameStats {
  readonly frameIndex: number; readonly requestedPages: number; readonly allocatedPages: number;
  readonly dirtyPages: number; readonly staticCacheHits: number; readonly cowCopies: number;
  readonly cowRestores: number; readonly evictedPages: number; readonly toroidalInvalidatedPages: number;
  readonly poolUtilization: number;
}
interface VsmPhysicalSlot {
  readonly physicalIndex: number; readonly poolX: number; readonly poolY: number;
  level: number; wrapX: number; wrapY: number; inUse: boolean; dirty: boolean;
  staticCached: boolean; dynamicOverlay: boolean; staticBackupSlot: number; lastUsedFrame: number;
}

export class VirtualShadowMapController {
  readonly config: NormalizedVirtualShadowMapOptions;
  readonly pageTable: Uint32Array;
  private readonly slots: VsmPhysicalSlot[] = [];
  private readonly freeList: number[] = [];
  private readonly levelOrigins: (SnappedClipmapOrigin | null)[];
  private readonly dynamicTouchedPrev = new Set<number>();
  private prevSunDir: VsmVec3 | null = null;
  private frameIndex = 0;

  constructor(options: VirtualShadowMapOptions = {}) {
    this.config = normalizeVirtualShadowMapOptions(options);
    const { levels, pagesPerAxis, poolPagesPerAxis, maxPhysicalPages } = this.config;
    this.pageTable = new Uint32Array(levels * pagesPerAxis * pagesPerAxis);
    this.levelOrigins = Array.from({ length: levels }, () => null);
    for (let i = 0; i < maxPhysicalPages; i += 1) {
      this.slots.push({
        physicalIndex: i, poolX: i % poolPagesPerAxis, poolY: Math.floor(i / poolPagesPerAxis),
        level: -1, wrapX: -1, wrapY: -1, inUse: false, dirty: false,
        staticCached: false, dynamicOverlay: false, staticBackupSlot: -1, lastUsedFrame: -1
      });
      this.freeList.push(maxPhysicalPages - 1 - i);
    }
  }

  getLevelExtent(level: number): number {
    assertIntRange(level, 0, this.config.levels - 1, "vsm.level");
    return this.config.level0ExtentMeters * Math.pow(this.config.levelScaleFactor, level);
  }

  getLevelStates(): readonly VsmClipmapLevelState[] {
    const out: VsmClipmapLevelState[] = [];
    const virtualResolution = this.config.pagesPerAxis * this.config.pageTexels;
    for (let l = 0; l < this.config.levels; l += 1) {
      const origin = this.levelOrigins[l];
      if (origin) out.push({ level: l, extentMeters: this.getLevelExtent(l), virtualResolution, origin });
    }
    return out;
  }

  private idx(level: number, wx: number, wy: number): number {
    return (level * this.config.pagesPerAxis + wy) * this.config.pagesPerAxis + wx;
  }

  private syncSlot(s: VsmPhysicalSlot, requested: boolean): void {
    this.pageTable[this.idx(s.level, s.wrapX, s.wrapY)] = packVsmPageEntry({
      physicalIndex: s.physicalIndex, allocated: s.inUse, dirty: s.dirty,
      staticCached: s.staticCached, dynamicOverlay: s.dynamicOverlay, requested
    });
  }

  private releaseCell(level: number, wx: number, wy: number): number {
    const i = this.idx(level, wx, wy);
    const bits = this.pageTable[i]!;
    if ((bits & VSM_PAGE_ALLOCATED) === 0) return 0;
    const s = this.slots[bits & VSM_PAGE_INDEX_MASK]!;
    s.inUse = s.dirty = s.staticCached = s.dynamicOverlay = false;
    s.staticBackupSlot = s.level = s.wrapX = s.wrapY = -1;
    this.freeList.push(s.physicalIndex);
    this.pageTable[i] = 0;
    this.dynamicTouchedPrev.delete(i);
    return 1;
  }

  private acquireSlot(): { slot: VsmPhysicalSlot; evicted: boolean } {
    const freeIdx = this.freeList.pop();
    if (freeIdx !== undefined) return { slot: this.slots[freeIdx]!, evicted: false };
    let victim = this.slots[0]!;
    for (let i = 1; i < this.slots.length; i += 1) {
      if (this.slots[i]!.lastUsedFrame < victim.lastUsedFrame) victim = this.slots[i]!;
    }
    if (victim.inUse) {
      const oldIdx = this.idx(victim.level, victim.wrapX, victim.wrapY);
      this.pageTable[oldIdx] = 0;
      this.dynamicTouchedPrev.delete(oldIdx);
    }
    victim.inUse = victim.staticCached = victim.dynamicOverlay = false;
    victim.staticBackupSlot = -1;
    return { slot: victim, evicted: true };
  }

  update(params: {
    readonly cameraPosition: VsmVec3;
    readonly sunDirection: VsmVec3;
    readonly requestedPages?: readonly VsmPageRequest[];
    readonly dynamicCasters?: readonly VsmAabb[];
  }): VsmFrameStats {
    const sunDir = normalizeVec3F64(params.sunDirection, "vsm.update.sunDirection");
    assertVec3(params.cameraPosition, "vsm.update.cameraPosition");
    this.frameIndex += 1;
    const sunChanged = this.prevSunDir !== null &&
      Math.acos(Math.max(-1, Math.min(1, dotF64(this.prevSunDir, sunDir)))) > this.config.sunAngleEpsilon;
    this.prevSunDir = sunDir;

    const n = this.config.pagesPerAxis, halfN = n >> 1;
    let toroidalInvalidatedPages = 0;
    for (let l = 0; l < this.config.levels; l += 1) {
      const next = snapSunClipmapOrigin(params.cameraPosition, sunDir, this.getLevelExtent(l), n, this.config.pageTexels);
      const prev = this.levelOrigins[l];
      this.levelOrigins[l] = next;
      if (!prev) continue;
      const dx = next.pageOriginX - prev.pageOriginX, dy = next.pageOriginY - prev.pageOriginY;
      if (sunChanged || Math.abs(dx) >= n || Math.abs(dy) >= n) {
        for (let wy = 0; wy < n; wy += 1) for (let wx = 0; wx < n; wx += 1) toroidalInvalidatedPages += this.releaseCell(l, wx, wy);
      } else {
        const sx = dx > 0 ? prev.pageOriginX + halfN : next.pageOriginX - halfN;
        for (let k = 0; k < Math.abs(dx); k += 1) {
          const wx = modPos(sx + k, n);
          for (let wy = 0; wy < n; wy += 1) toroidalInvalidatedPages += this.releaseCell(l, wx, wy);
        }
        const sy = dy > 0 ? prev.pageOriginY + halfN : next.pageOriginY - halfN;
        for (let k = 0; k < Math.abs(dy); k += 1) {
          const wy = modPos(sy + k, n);
          for (let wx = 0; wx < n; wx += 1) toroidalInvalidatedPages += this.releaseCell(l, wx, wy);
        }
      }
    }

    let cowCopies = 0, cowRestores = 0;
    const touchedNow = new Set<number>();
    for (const aabb of params.dynamicCasters ?? []) {
      assertVec3(aabb.min, "vsm.dynamicCaster.min");
      assertVec3(aabb.max, "vsm.dynamicCaster.max");
      for (let l = 0; l < this.config.levels; l += 1) {
        const o = this.levelOrigins[l]!;
        let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
        for (let m = 0; m < 8; m += 1) {
          const px = (m & 1) ? aabb.max[0] : aabb.min[0];
          const py = (m & 2) ? aabb.max[1] : aabb.min[1];
          const pz = (m & 4) ? aabb.max[2] : aabb.min[2];
          const u = px * o.sunRight[0] + py * o.sunRight[1] + pz * o.sunRight[2];
          const v = px * o.sunUp[0] + py * o.sunUp[1] + pz * o.sunUp[2];
          if (u < minU) minU = u; if (u > maxU) maxU = u;
          if (v < minV) minV = v; if (v > maxV) maxV = v;
        }
        const gx0 = Math.max(o.pageOriginX - halfN, Math.floor(minU / o.pageWorldSize));
        const gx1 = Math.min(o.pageOriginX + halfN - 1, Math.floor(maxU / o.pageWorldSize));
        const gy0 = Math.max(o.pageOriginY - halfN, Math.floor(minV / o.pageWorldSize));
        const gy1 = Math.min(o.pageOriginY + halfN - 1, Math.floor(maxV / o.pageWorldSize));
        for (let gy = gy0; gy <= gy1; gy += 1) for (let gx = gx0; gx <= gx1; gx += 1) {
          const i = this.idx(l, modPos(gx, n), modPos(gy, n));
          const bits = this.pageTable[i]!;
          if ((bits & VSM_PAGE_ALLOCATED) === 0) continue;
          touchedNow.add(i);
          const s = this.slots[bits & VSM_PAGE_INDEX_MASK]!;
          if (s.staticCached) cowCopies += 1;
          s.dynamicOverlay = s.dirty = true;
          this.syncSlot(s, (bits & VSM_PAGE_REQUESTED) !== 0);
        }
      }
    }
    for (const prevIdx of this.dynamicTouchedPrev) {
      if (touchedNow.has(prevIdx)) continue;
      const bits = this.pageTable[prevIdx]!;
      if ((bits & VSM_PAGE_ALLOCATED) === 0) continue;
      const s = this.slots[bits & VSM_PAGE_INDEX_MASK]!;
      if (s.staticCached && s.dynamicOverlay) {
        s.dynamicOverlay = s.dirty = false;
        cowRestores += 1;
        this.syncSlot(s, (bits & VSM_PAGE_REQUESTED) !== 0);
      }
    }
    this.dynamicTouchedPrev.clear();
    for (const i of touchedNow) this.dynamicTouchedPrev.add(i);

    let requestedPages = 0, staticCacheHits = 0, evictedPages = 0;
    for (const req of params.requestedPages ?? []) {
      assertIntRange(req.level, 0, this.config.levels - 1, "vsm.request.level");
      assertIntRange(req.pageX, 0, n - 1, "vsm.request.pageX");
      assertIntRange(req.pageY, 0, n - 1, "vsm.request.pageY");
      requestedPages += 1;
      const o = this.levelOrigins[req.level]!;
      const wx = modPos(o.pageOriginX - halfN + req.pageX, n);
      const wy = modPos(o.pageOriginY - halfN + req.pageY, n);
      const bits = this.pageTable[this.idx(req.level, wx, wy)]!;
      if ((bits & VSM_PAGE_ALLOCATED) !== 0) {
        const s = this.slots[bits & VSM_PAGE_INDEX_MASK]!;
        s.lastUsedFrame = this.frameIndex;
        if (!s.dirty && s.staticCached && !s.dynamicOverlay) staticCacheHits += 1;
        this.syncSlot(s, true);
      } else {
        const { slot: s, evicted } = this.acquireSlot();
        if (evicted) evictedPages += 1;
        s.inUse = s.dirty = true;
        s.staticCached = s.dynamicOverlay = false;
        s.staticBackupSlot = -1;
        s.level = req.level; s.wrapX = wx; s.wrapY = wy;
        s.lastUsedFrame = this.frameIndex;
        this.syncSlot(s, true);
      }
    }

    let allocatedPages = 0, dirtyPages = 0;
    for (const s of this.slots) if (s.inUse) { allocatedPages += 1; if (s.dirty) dirtyPages += 1; }
    return {
      frameIndex: this.frameIndex, requestedPages, allocatedPages, dirtyPages, staticCacheHits,
      cowCopies, cowRestores, evictedPages, toroidalInvalidatedPages, poolUtilization: allocatedPages / this.config.maxPhysicalPages
    };
  }

  commitRenderedPages(): number {
    let committed = 0;
    for (const s of this.slots) {
      if (!s.inUse || !s.dirty) continue;
      if (!s.staticCached) { s.staticCached = true; s.staticBackupSlot = s.physicalIndex; }
      s.dirty = false;
      this.syncSlot(s, true);
      committed += 1;
    }
    return committed;
  }

  getPageEntry(level: number, pageX: number, pageY: number): VsmPageEntry {
    assertIntRange(level, 0, this.config.levels - 1, "vsm.level");
    const n = this.config.pagesPerAxis;
    assertIntRange(pageX, 0, n - 1, "vsm.pageX");
    assertIntRange(pageY, 0, n - 1, "vsm.pageY");
    const o = this.levelOrigins[level], halfN = n >> 1;
    const wx = o ? modPos(o.pageOriginX - halfN + pageX, n) : pageX;
    const wy = o ? modPos(o.pageOriginY - halfN + pageY, n) : pageY;
    return unpackVsmPageEntry(this.pageTable[this.idx(level, wx, wy)]!);
  }
}

/* ========================================================================== */
/* 2. Local-Light Cached Soft Shadow Atlas (`ShadowAtlasBuddyAllocator`)      */
/* ========================================================================== */

export interface ShadowAtlasBuddyOptions {
  readonly atlasSize?: number; readonly minTileSize?: number; readonly maxTileSize?: number;
  readonly holdFrames?: number; readonly hysteresisMargin?: number;
}
export type NormalizedShadowAtlasBuddyOptions = Required<ShadowAtlasBuddyOptions>;

export function normalizeShadowAtlasBuddyOptions(options: ShadowAtlasBuddyOptions = {}): NormalizedShadowAtlasBuddyOptions {
  const atlasSize = options.atlasSize ?? 4096;
  const minTileSize = options.minTileSize ?? 128;
  const maxTileSize = options.maxTileSize ?? Math.min(1024, atlasSize);
  const holdFrames = options.holdFrames ?? 8;
  const hysteresisMargin = options.hysteresisMargin ?? 0.15;
  assertPowerOfTwo(atlasSize, 256, 8192, "shadowAtlas.atlasSize");
  assertPowerOfTwo(minTileSize, 32, atlasSize, "shadowAtlas.minTileSize");
  assertPowerOfTwo(maxTileSize, minTileSize, atlasSize, "shadowAtlas.maxTileSize");
  assertIntRange(holdFrames, 0, 120, "shadowAtlas.holdFrames");
  assertRange(hysteresisMargin, 0, 1, "shadowAtlas.hysteresisMargin");
  return { atlasSize, minTileSize, maxTileSize, holdFrames, hysteresisMargin };
}

export interface ShadowAtlasLightRequest {
  readonly id: string; readonly priority: number; readonly desiredSize?: number;
  readonly transformHash?: number; readonly dirty?: boolean;
}
export interface ShadowAtlasSlot {
  readonly lightId: string; readonly allocated: boolean; readonly failOpen: boolean;
  readonly defaultVisibility: 1.0; readonly x: number; readonly y: number; readonly size: number;
  readonly uvRect: readonly [number, number, number, number]; readonly priority: number;
  readonly needsRender: boolean; readonly cached: boolean; readonly holdUntilFrame: number;
}
export interface ShadowAtlasUpdateStats {
  readonly frameIndex: number; readonly requestedLights: number; readonly allocatedLights: number;
  readonly failOpenLights: number; readonly dirtyLights: number; readonly cachedLights: number;
  readonly halvedLights: number; readonly heldLights: number; readonly evictedLights: number;
  readonly splitNodeCount: number; readonly freeLeafCount: number; readonly utilization: number;
}
export interface ShadowAtlasUpdateResult {
  readonly slots: ReadonlyMap<string, ShadowAtlasSlot>;
  readonly dirtyLightIds: readonly string[];
  readonly evictedLightIds: readonly string[];
  readonly stats: ShadowAtlasUpdateStats;
}
interface BuddyNode {
  readonly x: number; readonly y: number; readonly size: number;
  state: "free" | "split" | "occupied"; lightId: string | null;
  readonly parent: BuddyNode | null;
  children: [BuddyNode, BuddyNode, BuddyNode, BuddyNode] | null;
}
interface LiveSlotRecord {
  node: BuddyNode; priority: number; transformHash: number;
  needsRender: boolean; cached: boolean; holdUntilFrame: number;
}

export class ShadowAtlasBuddyAllocator {
  readonly config: NormalizedShadowAtlasBuddyOptions;
  private readonly root: BuddyNode;
  private readonly records = new Map<string, LiveSlotRecord>();
  private readonly manualDirty = new Set<string>();
  private frameIndex = 0;

  constructor(options: ShadowAtlasBuddyOptions = {}) {
    this.config = normalizeShadowAtlasBuddyOptions(options);
    this.root = { x: 0, y: 0, size: this.config.atlasSize, state: "free", lightId: null, parent: null, children: null };
  }

  private findBestFit(node: BuddyNode, size: number, best: BuddyNode | null): BuddyNode | null {
    if (node.size < size || node.state === "occupied") return best;
    if (node.state === "free") return best === null || node.size < best.size ? node : best;
    let cur = best;
    for (const c of node.children ?? []) { cur = this.findBestFit(c, size, cur); if (cur && cur.size === size) return cur; }
    return cur;
  }

  private allocNode(lightId: string, size: number): BuddyNode | null {
    let target: BuddyNode | null = this.findBestFit(this.root, size, null);
    if (!target) return null;
    while (target.size > size) {
      const h: number = target.size >> 1;
      target.state = "split";
      target.children = [
        { x: target.x, y: target.y, size: h, state: "free", lightId: null, parent: target, children: null },
        { x: target.x + h, y: target.y, size: h, state: "free", lightId: null, parent: target, children: null },
        { x: target.x, y: target.y + h, size: h, state: "free", lightId: null, parent: target, children: null },
        { x: target.x + h, y: target.y + h, size: h, state: "free", lightId: null, parent: target, children: null }
      ];
      target = target.children[0];
    }
    target.state = "occupied";
    target.lightId = lightId;
    return target;
  }

  private freeNode(node: BuddyNode): void {
    node.state = "free";
    node.lightId = null;
    let p = node.parent;
    while (p && p.children && p.children.every((c) => c.state === "free")) { p.children = null; p.state = "free"; p = p.parent; }
  }

  private snapDesiredSize(desired: number | undefined): number {
    const { minTileSize, maxTileSize } = this.config;
    if (desired === undefined) return Math.min(256, maxTileSize);
    assertRange(desired, 1e-6, 1e6, "shadowAtlas.request.desiredSize");
    let size = minTileSize;
    while (size < maxTileSize && size < desired) size <<= 1;
    return Math.min(maxTileSize, Math.max(minTileSize, size));
  }

  private failOpenSlot(lightId: string, priority: number): ShadowAtlasSlot {
    return { lightId, allocated: false, failOpen: true, defaultVisibility: 1.0, x: 0, y: 0, size: 0, uvRect: [0, 0, 0, 0], priority, needsRender: false, cached: false, holdUntilFrame: this.frameIndex };
  }

  private toSlot(lightId: string, r: LiveSlotRecord): ShadowAtlasSlot {
    const inv = 1 / this.config.atlasSize;
    return {
      lightId, allocated: true, failOpen: false, defaultVisibility: 1.0, x: r.node.x, y: r.node.y, size: r.node.size,
      uvRect: [r.node.x * inv, r.node.y * inv, r.node.size * inv, r.node.size * inv],
      priority: r.priority, needsRender: r.needsRender, cached: r.cached, holdUntilFrame: r.holdUntilFrame
    };
  }

  markDirty(lightId: string): void { this.manualDirty.add(lightId); }
  release(lightId: string): boolean {
    const rec = this.records.get(lightId);
    if (!rec) return false;
    this.freeNode(rec.node); this.records.delete(lightId); this.manualDirty.delete(lightId);
    return true;
  }
  releaseAll(): void { for (const id of [...this.records.keys()]) this.release(id); }
  isFullyCoalesced(): boolean { return this.root.state === "free" && this.root.children === null && this.records.size === 0; }
  sampleVisibility(slot: ShadowAtlasSlot, sampleAtlasDepth?: () => number): number {
    return !slot.allocated || slot.failOpen || slot.uvRect[2] <= 0 ? 1.0 : (sampleAtlasDepth ? sampleAtlasDepth() : 1.0);
  }
  commitRendered(lightId?: string): number {
    if (lightId !== undefined) {
      const r = this.records.get(lightId);
      if (!r || !r.needsRender) return 0;
      r.needsRender = false; r.cached = true; return 1;
    }
    let count = 0;
    for (const r of this.records.values()) if (r.needsRender) { r.needsRender = false; r.cached = true; count += 1; }
    return count;
  }

  updateLights(requests: readonly ShadowAtlasLightRequest[]): ShadowAtlasUpdateResult {
    this.frameIndex += 1;
    const seen = new Set<string>();
    const normalized = requests.map((r) => {
      if (!r.id || typeof r.id !== "string") throw new RangeError("shadowAtlas.request.id must be a non-empty string");
      if (seen.has(r.id)) throw new RangeError(`shadowAtlas duplicate light id "${r.id}"`);
      seen.add(r.id);
      assertRange(r.priority, 0, 1e9, `shadowAtlas.request(${r.id}).priority`);
      if (r.transformHash !== undefined && !Number.isFinite(r.transformHash)) throw new RangeError("shadowAtlas.request.transformHash must be finite");
      return { id: r.id, priority: r.priority, desiredSize: this.snapDesiredSize(r.desiredSize), transformHash: r.transformHash ?? 0, dirty: r.dirty === true || this.manualDirty.has(r.id) };
    });
    this.manualDirty.clear();
    for (const id of [...this.records.keys()]) if (!seen.has(id)) this.release(id);
    normalized.sort((a, b) => (b.priority !== a.priority ? b.priority - a.priority : a.id.localeCompare(b.id)));

    const { minTileSize, holdFrames, hysteresisMargin } = this.config;
    const slots = new Map<string, ShadowAtlasSlot>();
    const evictedSet = new Set<string>();
    const dirtyLightIds: string[] = [];
    let halvedLights = 0, heldLights = 0;

    // Pressure-aware graceful resolution halving: halve lowest-priority lights until total area fits atlas.
    const atlasArea = this.config.atlasSize * this.config.atlasSize;
    let totalArea = normalized.reduce((acc, r) => acc + r.desiredSize * r.desiredSize, 0);
    while (totalArea > atlasArea) {
      let reduced = false;
      for (let i = normalized.length - 1; i >= 0 && totalArea > atlasArea; i -= 1) {
        const req = normalized[i]!;
        if (req.desiredSize <= minTileSize) continue;
        const nextSize = req.desiredSize >> 1;
        totalArea -= req.desiredSize * req.desiredSize - nextSize * nextSize;
        req.desiredSize = nextSize;
        halvedLights += 1;
        reduced = true;
      }
      if (!reduced) break;
    }

    const allocWithHalving = (id: string, desired: number): BuddyNode | null => {
      let sz = desired, n: BuddyNode | null = null;
      while (sz >= minTileSize && !(n = this.allocNode(id, sz))) {
        if (sz === minTileSize) break;
        sz >>= 1; halvedLights += 1;
      }
      return n;
    };

    const findVictim = (prio: number, excludeId: string, halvableOnly: boolean): [string, LiveSlotRecord] | null => {
      let best: [string, LiveSlotRecord] | null = null;
      for (const [id, rec] of this.records.entries()) {
        if (id === excludeId || (halvableOnly && rec.node.size <= minTileSize)) continue;
        const held = this.frameIndex < rec.holdUntilFrame;
        if (held ? prio < rec.priority + hysteresisMargin : prio <= rec.priority) continue;
        if (!best || rec.priority < best[1].priority) best = [id, rec];
      }
      return best;
    };

    for (const req of normalized) {
      if (evictedSet.has(req.id)) continue;
      const existing = this.records.get(req.id);
      if (existing) {
        const held = this.frameIndex < existing.holdUntilFrame;
        if (existing.node.size === req.desiredSize || (held && Math.abs(req.priority - existing.priority) < hysteresisMargin)) {
          if (held && existing.node.size !== req.desiredSize) heldLights += 1;
          const moved = req.transformHash !== existing.transformHash;
          existing.priority = req.priority; existing.transformHash = req.transformHash;
          if (req.dirty || moved) { existing.needsRender = true; existing.cached = false; }
          continue;
        }
        const prevSize = existing.node.size;
        this.freeNode(existing.node);
        const nextNode = allocWithHalving(req.id, req.desiredSize) ?? this.allocNode(req.id, prevSize);
        if (nextNode) {
          existing.node = nextNode; existing.priority = req.priority; existing.transformHash = req.transformHash;
          existing.needsRender = true; existing.cached = false; existing.holdUntilFrame = this.frameIndex + holdFrames;
        } else {
          this.records.delete(req.id); evictedSet.add(req.id); slots.set(req.id, this.failOpenSlot(req.id, req.priority));
        }
        continue;
      }

      let node = allocWithHalving(req.id, req.desiredSize);
      while (!node) {
        const hv = findVictim(req.priority, req.id, true);
        if (!hv) break;
        const [vid, vrec] = hv;
        this.freeNode(vrec.node);
        const shrunk = this.allocNode(vid, vrec.node.size >> 1);
        if (!shrunk) break;
        vrec.node = shrunk; vrec.needsRender = true; vrec.cached = false; vrec.holdUntilFrame = this.frameIndex + holdFrames;
        halvedLights += 1;
        node = this.allocNode(req.id, minTileSize);
      }
      while (!node) {
        const ev = findVictim(req.priority, req.id, false);
        if (!ev) break;
        const [vid, vrec] = ev;
        this.freeNode(vrec.node); this.records.delete(vid);
        evictedSet.add(vid); slots.set(vid, this.failOpenSlot(vid, vrec.priority));
        node = this.allocNode(req.id, minTileSize);
      }
      if (node) {
        this.records.set(req.id, { node, priority: req.priority, transformHash: req.transformHash, needsRender: true, cached: false, holdUntilFrame: this.frameIndex + holdFrames });
      } else {
        evictedSet.add(req.id); slots.set(req.id, this.failOpenSlot(req.id, req.priority));
      }
    }

    const evictedLightIds = [...evictedSet];

    let dirtyLights = 0, cachedLights = 0, occupiedArea = 0, splitNodeCount = 0, freeLeafCount = 0;
    for (const [id, rec] of this.records.entries()) {
      slots.set(id, this.toSlot(id, rec));
      occupiedArea += rec.node.size * rec.node.size;
      if (rec.needsRender) { dirtyLights += 1; dirtyLightIds.push(id); } else cachedLights += 1;
    }
    const walk = (n: BuddyNode): void => {
      if (n.state === "split" && n.children) { splitNodeCount += 1; for (const c of n.children) walk(c); }
      else if (n.state === "free") freeLeafCount += 1;
    };
    walk(this.root);

    return {
      slots, dirtyLightIds, evictedLightIds,
      stats: {
        frameIndex: this.frameIndex, requestedLights: normalized.length, allocatedLights: this.records.size,
        failOpenLights: normalized.length - this.records.size, dirtyLights, cachedLights, halvedLights,
        heldLights, evictedLights: evictedLightIds.length, splitNodeCount, freeLeafCount,
        utilization: occupiedArea / (this.config.atlasSize * this.config.atlasSize)
      }
    };
  }
}

/* ========================================================================== */
/* 3. Hybrid Edge-Sparse Compute Ray-Traced Sun Shadows (`RayTracedShadowSystem`) */
/* ========================================================================== */

export interface BvhNode {
  readonly minX: number; readonly minY: number; readonly minZ: number;
  readonly maxX: number; readonly maxY: number; readonly maxZ: number;
  readonly leftOrFirst: number; readonly count: number;
}
export interface BlasMeshInput { readonly positions: Float32Array; readonly indices?: Uint32Array; }
export interface BlasBvh {
  readonly nodes: readonly BvhNode[]; readonly triIndices: Uint32Array;
  readonly positions: Float32Array; readonly indices: Uint32Array; readonly triangleCount: number;
}
export interface RayTracedInstanceInput {
  readonly blasIndex: number; readonly transform?: Float32Array; readonly inverseTransform?: Float32Array;
}
export interface TlasInstance {
  readonly blasIndex: number; readonly inverseTransform: Float32Array;
  readonly minX: number; readonly minY: number; readonly minZ: number;
  readonly maxX: number; readonly maxY: number; readonly maxZ: number;
}
export interface TlasBvh { readonly nodes: readonly BvhNode[]; readonly instanceOrder: Uint32Array; readonly instances: readonly TlasInstance[]; }

const IDENTITY_MAT4 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function invertAffineMat4(m: Float32Array): Float32Array {
  if (m.length !== 16) throw new RangeError(`Expected 16-element matrix, got ${m.length}`);
  const [a00, a10, a20, , a01, a11, a21, , a02, a12, a22, , tx, ty, tz] = m;
  const c00 = a11! * a22! - a12! * a21!, c01 = -(a10! * a22! - a12! * a20!), c02 = a10! * a21! - a11! * a20!;
  const det = a00! * c00 + a01! * c01 + a02! * c02;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) throw new RangeError("RayTracedShadowSystem instance transform is singular");
  const inv = 1 / det;
  const r00 = c00 * inv, r01 = (a02! * a21! - a01! * a22!) * inv, r02 = (a01! * a12! - a02! * a11!) * inv;
  const r10 = c01 * inv, r11 = (a00! * a22! - a02! * a20!) * inv, r12 = (a02! * a10! - a00! * a12!) * inv;
  const r20 = c02 * inv, r21 = (a01! * a20! - a00! * a21!) * inv, r22 = (a00! * a11! - a01! * a10!) * inv;
  return new Float32Array([
    r00, r10, r20, 0, r01, r11, r21, 0, r02, r12, r22, 0,
    -(r00 * tx! + r01 * ty! + r02 * tz!), -(r10 * tx! + r11 * ty! + r12 * tz!), -(r20 * tx! + r21 * ty! + r22 * tz!), 1
  ]);
}

const surfaceArea = (b: readonly number[]): number => {
  const dx = Math.max(0, b[3]! - b[0]!), dy = Math.max(0, b[4]! - b[1]!), dz = Math.max(0, b[5]! - b[2]!);
  return 2 * (dx * dy + dy * dz + dz * dx);
};

/** 8-bin SAH BVH builder; `aabbs` packs `[minX,minY,minZ,maxX,maxY,maxZ]` (6 floats/prim), `centroids` packs 3 floats/prim. */
function buildSahBvh(aabbs: Float32Array, centroids: Float32Array, count: number, maxLeaf = 4): { nodes: BvhNode[]; order: Uint32Array } {
  const order = Uint32Array.from({ length: count }, (_, i) => i);
  const nodes: BvhNode[] = [];
  if (count === 0) return { nodes, order };

  const BINS = 8;
  const binCount = new Int32Array(BINS);
  const binBox = new Float32Array(BINS * 6);

  const measure = (start: number, end: number) => {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    const cb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = start; i < end; i += 1) {
      const p6 = order[i]! * 6, p3 = order[i]! * 3;
      for (let k = 0; k < 3; k += 1) {
        if (aabbs[p6 + k]! < b[k]!) b[k] = aabbs[p6 + k]!;
        if (aabbs[p6 + 3 + k]! > b[3 + k]!) b[3 + k] = aabbs[p6 + 3 + k]!;
        const c = centroids[p3 + k]!;
        if (c < cb[k]!) cb[k] = c;
        if (c > cb[3 + k]!) cb[3 + k] = c;
      }
    }
    return { b, cb };
  };

  const makeNode = (b: number[], leftOrFirst: number, cnt: number): BvhNode => ({
    minX: b[0]!, minY: b[1]!, minZ: b[2]!, maxX: b[3]!, maxY: b[4]!, maxZ: b[5]!, leftOrFirst, count: cnt
  });

  nodes.push(makeNode(measure(0, count).b, 0, count));
  const stack: { idx: number; start: number; end: number }[] = [{ idx: 0, start: 0, end: count }];

  while (stack.length > 0) {
    const { idx, start, end } = stack.pop()!;
    if (end - start <= maxLeaf) continue;
    const { b, cb } = measure(start, end);
    const ex = cb[3]! - cb[0]!, ey = cb[4]! - cb[1]!, ez = cb[5]! - cb[2]!;
    const axis = ex >= ey && ex >= ez ? 0 : ey >= ez ? 1 : 2;
    const cSpan = cb[3 + axis]! - cb[axis]!;
    if (cSpan < 1e-7) continue;

    binCount.fill(0);
    for (let bi = 0; bi < BINS; bi += 1) {
      binBox[bi * 6] = binBox[bi * 6 + 1] = binBox[bi * 6 + 2] = Infinity;
      binBox[bi * 6 + 3] = binBox[bi * 6 + 4] = binBox[bi * 6 + 5] = -Infinity;
    }
    for (let i = start; i < end; i += 1) {
      const p = order[i]!;
      const bi = Math.min(BINS - 1, Math.max(0, Math.floor(((centroids[p * 3 + axis]! - cb[axis]!) / cSpan) * BINS)));
      binCount[bi] = binCount[bi]! + 1;
      for (let k = 0; k < 3; k += 1) {
        if (aabbs[p * 6 + k]! < binBox[bi * 6 + k]!) binBox[bi * 6 + k] = aabbs[p * 6 + k]!;
        if (aabbs[p * 6 + 3 + k]! > binBox[bi * 6 + 3 + k]!) binBox[bi * 6 + 3 + k] = aabbs[p * 6 + 3 + k]!;
      }
    }

    let bestCost = Infinity, bestSplit = BINS >> 1;
    for (let s = 1; s < BINS; s += 1) {
      let lc = 0, rc = 0;
      const lb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      const rb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (let bi = 0; bi < BINS; bi += 1) {
        if (!binCount[bi]!) continue;
        const dst = bi < s ? lb : rb;
        if (bi < s) lc += binCount[bi]!; else rc += binCount[bi]!;
        for (let k = 0; k < 3; k += 1) {
          dst[k] = Math.min(dst[k]!, binBox[bi * 6 + k]!);
          dst[3 + k] = Math.max(dst[3 + k]!, binBox[bi * 6 + 3 + k]!);
        }
      }
      if (lc && rc) {
        const cost = lc * surfaceArea(lb) + rc * surfaceArea(rb);
        if (cost < bestCost) { bestCost = cost; bestSplit = s; }
      }
    }

    const splitPos = cb[axis]! + (bestSplit / BINS) * cSpan;
    let mid = start;
    for (let i = start; i < end; i += 1) {
      const p = order[i]!;
      if (centroids[p * 3 + axis]! < splitPos) { order[i] = order[mid]!; order[mid] = p; mid += 1; }
    }
    if (mid === start || mid === end) mid = (start + end) >> 1;

    const leftIdx = nodes.length;
    nodes[idx] = makeNode(b, leftIdx, 0);
    nodes.push(makeNode(measure(start, mid).b, start, mid - start), makeNode(measure(mid, end).b, mid, end - mid));
    stack.push({ idx: leftIdx + 1, start: mid, end }, { idx: leftIdx, start, end: mid });
  }
  return { nodes, order };
}

export function buildBlasBvh(mesh: BlasMeshInput): BlasBvh {
  if (!(mesh.positions instanceof Float32Array) || mesh.positions.length === 0 || mesh.positions.length % 3 !== 0) {
    throw new RangeError("buildBlasBvh positions must be a non-empty Float32Array divisible by 3");
  }
  const vCount = mesh.positions.length / 3;
  const indices = mesh.indices ?? (() => {
    if (vCount % 3 !== 0) throw new RangeError("buildBlasBvh unindexed positions must form complete triangles");
    return Uint32Array.from({ length: vCount }, (_, i) => i);
  })();
  if (!(indices instanceof Uint32Array) || indices.length === 0 || indices.length % 3 !== 0) {
    throw new RangeError("buildBlasBvh indices must be a non-empty Uint32Array divisible by 3");
  }
  const triCount = indices.length / 3, pos = mesh.positions;
  const aabbs = new Float32Array(triCount * 6), centroids = new Float32Array(triCount * 3);
  for (let t = 0; t < triCount; t += 1) {
    const i0 = indices[t * 3]!, i1 = indices[t * 3 + 1]!, i2 = indices[t * 3 + 2]!;
    if (i0 >= vCount || i1 >= vCount || i2 >= vCount) throw new RangeError(`buildBlasBvh triangle ${t} index out of bounds`);
    for (let k = 0; k < 3; k += 1) {
      const a = pos[i0 * 3 + k]!, b = pos[i1 * 3 + k]!, c = pos[i2 * 3 + k]!;
      aabbs[t * 6 + k] = Math.min(a, b, c);
      aabbs[t * 6 + 3 + k] = Math.max(a, b, c);
      centroids[t * 3 + k] = (a + b + c) / 3;
    }
  }
  const { nodes, order } = buildSahBvh(aabbs, centroids, triCount, 4);
  return { nodes, triIndices: order, positions: pos, indices, triangleCount: triCount };
}

export function buildTlasBvh(blases: readonly BlasBvh[], instancesInput: readonly RayTracedInstanceInput[]): TlasBvh {
  const count = instancesInput.length;
  const instances: TlasInstance[] = [];
  const aabbs = new Float32Array(count * 6), centroids = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    const inp = instancesInput[i]!;
    assertIntRange(inp.blasIndex, 0, blases.length - 1, `tlas.instance(${i}).blasIndex`);
    const root = blases[inp.blasIndex]!.nodes[0]!;
    const m = inp.transform ?? IDENTITY_MAT4;
    if (m.length !== 16) throw new RangeError(`tlas.instance(${i}).transform must have 16 elements`);
    const invM = inp.inverseTransform ?? (inp.transform ? invertAffineMat4(inp.transform) : IDENTITY_MAT4);
    if (invM.length !== 16) throw new RangeError(`tlas.instance(${i}).inverseTransform must have 16 elements`);
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let b = 0; b < 8; b += 1) {
      const lx = (b & 1) ? root.maxX : root.minX, ly = (b & 2) ? root.maxY : root.minY, lz = (b & 4) ? root.maxZ : root.minZ;
      const wx = m[0]! * lx + m[4]! * ly + m[8]! * lz + m[12]!;
      const wy = m[1]! * lx + m[5]! * ly + m[9]! * lz + m[13]!;
      const wz = m[2]! * lx + m[6]! * ly + m[10]! * lz + m[14]!;
      if (wx < x0) x0 = wx; if (wx > x1) x1 = wx; if (wy < y0) y0 = wy; if (wy > y1) y1 = wy; if (wz < z0) z0 = wz; if (wz > z1) z1 = wz;
    }
    instances.push({ blasIndex: inp.blasIndex, inverseTransform: invM, minX: x0, minY: y0, minZ: z0, maxX: x1, maxY: y1, maxZ: z1 });
    aabbs.set([x0, y0, z0, x1, y1, z1], i * 6);
    centroids.set([(x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5], i * 3);
  }
  const { nodes, order } = buildSahBvh(aabbs, centroids, count, 2);
  return { nodes, instanceOrder: order, instances };
}

function intersectRayAabb(ox: number, oy: number, oz: number, ix: number, iy: number, iz: number, n: BvhNode, tMin: number, tMax: number): boolean {
  const tx1 = (n.minX - ox) * ix, tx2 = (n.maxX - ox) * ix;
  let t0 = Math.max(tMin, Math.min(tx1, tx2)), t1 = Math.min(tMax, Math.max(tx1, tx2));
  if (t1 < t0) return false;
  const ty1 = (n.minY - oy) * iy, ty2 = (n.maxY - oy) * iy;
  t0 = Math.max(t0, Math.min(ty1, ty2)); t1 = Math.min(t1, Math.max(ty1, ty2));
  if (t1 < t0) return false;
  const tz1 = (n.minZ - oz) * iz, tz2 = (n.maxZ - oz) * iz;
  return Math.min(t1, Math.max(tz1, tz2)) >= Math.max(t0, Math.min(tz1, tz2));
}

function intersectRayTriAnyHit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, pos: Float32Array, i0: number, i1: number, i2: number, tMin: number, tMax: number): boolean {
  const v0x = pos[i0 * 3]!, v0y = pos[i0 * 3 + 1]!, v0z = pos[i0 * 3 + 2]!;
  const e1x = pos[i1 * 3]! - v0x, e1y = pos[i1 * 3 + 1]! - v0y, e1z = pos[i1 * 3 + 2]! - v0z;
  const e2x = pos[i2 * 3]! - v0x, e2y = pos[i2 * 3 + 1]! - v0y, e2z = pos[i2 * 3 + 2]! - v0z;
  const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-8) return false;
  const invDet = 1 / det, tx = ox - v0x, ty = oy - v0y, tz = oz - v0z;
  const u = (tx * px + ty * py + tz * pz) * invDet;
  if (u < 0 || u > 1) return false;
  const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * invDet;
  if (v < 0 || u + v > 1) return false;
  const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
  return t >= tMin && t <= tMax;
}

export interface RayTracedShadowOptions {
  readonly edgeThreshold?: number; readonly edgeLow?: number; readonly edgeHigh?: number;
  readonly sunAngularRadius?: number; readonly normalBias?: number; readonly maxRayDistance?: number;
  readonly svgfAlpha?: number; readonly depthRejectThreshold?: number; readonly normalRejectDot?: number;
}
export type NormalizedRayTracedShadowOptions = Required<RayTracedShadowOptions>;

export function normalizeRayTracedShadowOptions(options: RayTracedShadowOptions = {}): NormalizedRayTracedShadowOptions {
  const edgeThreshold = options.edgeThreshold ?? 0.08, edgeLow = options.edgeLow ?? 0.04, edgeHigh = options.edgeHigh ?? 0.96;
  const sunAngularRadius = options.sunAngularRadius ?? 0.00465, normalBias = options.normalBias ?? 0.015;
  const maxRayDistance = options.maxRayDistance ?? 1000, svgfAlpha = options.svgfAlpha ?? 0.2;
  const depthRejectThreshold = options.depthRejectThreshold ?? 0.05, normalRejectDot = options.normalRejectDot ?? 0.9;
  assertRange(edgeThreshold, 0.001, 1, "rayTracedShadows.edgeThreshold");
  assertRange(edgeLow, 0, 0.5, "rayTracedShadows.edgeLow");
  assertRange(edgeHigh, 0.5, 1, "rayTracedShadows.edgeHigh");
  if (edgeLow >= edgeHigh) throw new RangeError("rayTracedShadows.edgeLow must be < edgeHigh");
  assertRange(sunAngularRadius, 0, 0.25, "rayTracedShadows.sunAngularRadius");
  assertRange(normalBias, 0, 1, "rayTracedShadows.normalBias");
  assertRange(maxRayDistance, 1, 1e6, "rayTracedShadows.maxRayDistance");
  assertRange(svgfAlpha, 0.01, 1, "rayTracedShadows.svgfAlpha");
  assertRange(depthRejectThreshold, 0.001, 1, "rayTracedShadows.depthRejectThreshold");
  assertRange(normalRejectDot, 0, 1, "rayTracedShadows.normalRejectDot");
  return { edgeThreshold, edgeLow, edgeHigh, sunAngularRadius, normalBias, maxRayDistance, svgfAlpha, depthRejectThreshold, normalRejectDot };
}

export interface ShadowEdgeMaskResult {
  readonly mask: Uint8Array; readonly width: number; readonly height: number;
  readonly edgePixelCount: number; readonly totalPixels: number; readonly rayReductionRatio: number;
}
export interface RayTracedShadowFrameInput {
  readonly width: number; readonly height: number; readonly coarseVisibility: Float32Array;
  readonly worldPositions: Float32Array; readonly worldNormals: Float32Array;
  readonly linearDepths?: Float32Array; readonly sunDirection: VsmVec3; readonly frameIndex?: number;
}
export interface RayTracedShadowFrameResult {
  readonly visibility: Float32Array; readonly rawVisibility: Float32Array; readonly edgeMask: Uint8Array;
  readonly tracedRays: number; readonly totalPixels: number; readonly rayReductionRatio: number;
}

export class RayTracedShadowSystem {
  readonly config: NormalizedRayTracedShadowOptions;
  private blases: BlasBvh[] = [];
  private tlas: TlasBvh = { nodes: [], instanceOrder: new Uint32Array(0), instances: [] };
  private historyVis: Float32Array | null = null;
  private historyMom2: Float32Array | null = null;
  private historyDepth: Float32Array | null = null;
  private historyNormals: Float32Array | null = null;
  private historyW = 0;
  private historyH = 0;

  constructor(options: RayTracedShadowOptions = {}) { this.config = normalizeRayTracedShadowOptions(options); }

  setScene(meshes: readonly BlasMeshInput[], instances?: readonly RayTracedInstanceInput[]): void {
    this.blases = meshes.map((m) => buildBlasBvh(m));
    this.tlas = buildTlasBvh(this.blases, instances ?? this.blases.map((_, blasIndex) => ({ blasIndex })));
  }

  resetHistory(): void { this.historyVis = this.historyMom2 = this.historyDepth = this.historyNormals = null; }

  traceShadowRay(origin: VsmVec3, direction: VsmVec3, tMin = 1e-4, tMax = this.config.maxRayDistance): boolean {
    assertVec3(origin, "traceShadowRay.origin");
    const [dx, dy, dz] = normalizeVec3F64(direction, "traceShadowRay.direction");
    assertRange(tMax, 1e-6, 1e9, "traceShadowRay.tMax");
    if (!Number.isFinite(tMin) || tMin < 0 || tMin >= tMax) throw new RangeError("traceShadowRay tMin must be in [0, tMax)");
    if (this.tlas.nodes.length === 0) return false;

    const [ox, oy, oz] = origin;
    const ix = Math.abs(dx) > 1e-12 ? 1 / dx : 1e12, iy = Math.abs(dy) > 1e-12 ? 1 / dy : 1e12, iz = Math.abs(dz) > 1e-12 ? 1 / dz : 1e12;
    const tStack = [0], bStack: number[] = [];
    while (tStack.length > 0) {
      const node = this.tlas.nodes[tStack.pop()!]!;
      if (!intersectRayAabb(ox, oy, oz, ix, iy, iz, node, tMin, tMax)) continue;
      if (node.count > 0) {
        for (let k = 0; k < node.count; k += 1) {
          const inst = this.tlas.instances[this.tlas.instanceOrder[node.leftOrFirst + k]!]!;
          const blas = this.blases[inst.blasIndex]!;
          if (blas.nodes.length === 0) continue;
          const m = inst.inverseTransform;
          const lox = m[0]! * ox + m[4]! * oy + m[8]! * oz + m[12]!, loy = m[1]! * ox + m[5]! * oy + m[9]! * oz + m[13]!, loz = m[2]! * ox + m[6]! * oy + m[10]! * oz + m[14]!;
          const ldx = m[0]! * dx + m[4]! * dy + m[8]! * dz, ldy = m[1]! * dx + m[5]! * dy + m[9]! * dz, ldz = m[2]! * dx + m[6]! * dy + m[10]! * dz;
          const lix = Math.abs(ldx) > 1e-12 ? 1 / ldx : 1e12, liy = Math.abs(ldy) > 1e-12 ? 1 / ldy : 1e12, liz = Math.abs(ldz) > 1e-12 ? 1 / ldz : 1e12;
          bStack.length = 0; bStack.push(0);
          while (bStack.length > 0) {
            const bn = blas.nodes[bStack.pop()!]!;
            if (!intersectRayAabb(lox, loy, loz, lix, liy, liz, bn, tMin, tMax)) continue;
            if (bn.count > 0) {
              for (let t = 0; t < bn.count; t += 1) {
                const tri = blas.triIndices[bn.leftOrFirst + t]!;
                if (intersectRayTriAnyHit(lox, loy, loz, ldx, ldy, ldz, blas.positions, blas.indices[tri * 3]!, blas.indices[tri * 3 + 1]!, blas.indices[tri * 3 + 2]!, tMin, tMax)) return true;
              }
            } else bStack.push(bn.leftOrFirst + 1, bn.leftOrFirst);
          }
        }
      } else tStack.push(node.leftOrFirst + 1, node.leftOrFirst);
    }
    return false;
  }

  detectShadowEdges(coarseVisibility: Float32Array, width: number, height: number): ShadowEdgeMaskResult {
    assertIntRange(width, 1, 8192, "detectShadowEdges.width");
    assertIntRange(height, 1, 8192, "detectShadowEdges.height");
    const totalPixels = width * height;
    if (coarseVisibility.length !== totalPixels) throw new RangeError(`detectShadowEdges expected ${totalPixels} samples`);
    const mask = new Uint8Array(totalPixels);
    const { edgeThreshold, edgeLow, edgeHigh } = this.config;
    let edgePixelCount = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = y * width + x, center = coarseVisibility[idx]!;
        let minV = center, maxV = center;
        for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny += 1) {
          for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx += 1) {
            const v = coarseVisibility[ny * width + nx]!;
            if (v < minV) minV = v; if (v > maxV) maxV = v;
          }
        }
        if (maxV - minV >= edgeThreshold || (center > edgeLow && center < edgeHigh)) { mask[idx] = 1; edgePixelCount += 1; }
      }
    }
    return { mask, width, height, edgePixelCount, totalPixels, rayReductionRatio: 1 - edgePixelCount / totalPixels };
  }

  evaluateFrame(input: RayTracedShadowFrameInput): RayTracedShadowFrameResult {
    const { width, height, coarseVisibility, worldPositions, worldNormals } = input;
    const edge = this.detectShadowEdges(coarseVisibility, width, height);
    const totalPixels = edge.totalPixels;
    if (worldPositions.length !== totalPixels * 3 || worldNormals.length !== totalPixels * 3) {
      throw new RangeError(`evaluateFrame positions/normals length must be ${totalPixels * 3}`);
    }
    if (input.linearDepths && input.linearDepths.length !== totalPixels) throw new RangeError(`evaluateFrame linearDepths length must be ${totalPixels}`);
    const sunDir = normalizeVec3F64(input.sunDirection, "evaluateFrame.sunDirection");
    const tangent = normalizeVec3F64(crossF64(Math.abs(sunDir[1]) > 0.999 ? [1, 0, 0] : [0, 1, 0], sunDir), "evaluateFrame.tangent");
    const bitangent = crossF64(sunDir, tangent);
    const frameIdx = input.frameIndex ?? 0;

    const rawVisibility = new Float32Array(totalPixels);
    let tracedRays = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        if (edge.mask[i] === 0) { rawVisibility[i] = coarseVisibility[i]!; continue; }
        const b = i * 3;
        const ro: VsmVec3 = [
          worldPositions[b]! + worldNormals[b]! * this.config.normalBias,
          worldPositions[b + 1]! + worldNormals[b + 1]! * this.config.normalBias,
          worldPositions[b + 2]! + worldNormals[b + 2]! * this.config.normalBias
        ];
        let rd = sunDir;
        if (this.config.sunAngularRadius > 0) {
          const h1 = modPos(Math.sin((x + 0.5) * 12.9898 + (y + 0.5) * 78.233 + frameIdx * 37.719) * 43758.5453, 1);
          const h2 = modPos(Math.sin((x + 0.5) * 39.346 + (y + 0.5) * 11.135 + frameIdx * 17.131) * 24634.6345, 1);
          const r = Math.sqrt(h1) * this.config.sunAngularRadius, th = h2 * Math.PI * 2;
          const ox = Math.cos(th) * r, oy = Math.sin(th) * r;
          rd = [sunDir[0] + tangent[0] * ox + bitangent[0] * oy, sunDir[1] + tangent[1] * ox + bitangent[1] * oy, sunDir[2] + tangent[2] * ox + bitangent[2] * oy];
        }
        rawVisibility[i] = this.traceShadowRay(ro, rd, 1e-4, this.config.maxRayDistance) ? 0 : 1;
        tracedRays += 1;
      }
    }

    const canReuse = this.historyVis !== null && this.historyMom2 !== null && this.historyW === width && this.historyH === height;
    const visibility = new Float32Array(totalPixels), nextMom2 = new Float32Array(totalPixels);
    const alpha = this.config.svgfAlpha;
    for (let i = 0; i < totalPixels; i += 1) {
      const cur = rawVisibility[i]!;
      let disoccluded = !canReuse;
      if (!disoccluded && input.linearDepths && this.historyDepth) {
        const d = input.linearDepths[i]!;
        if (Math.abs(d - this.historyDepth[i]!) / Math.max(Math.abs(d), 0.1) > this.config.depthRejectThreshold) disoccluded = true;
      }
      if (!disoccluded && this.historyNormals) {
        const b = i * 3;
        const ndot = worldNormals[b]! * this.historyNormals[b]! + worldNormals[b + 1]! * this.historyNormals[b + 1]! + worldNormals[b + 2]! * this.historyNormals[b + 2]!;
        if (ndot < this.config.normalRejectDot) disoccluded = true;
      }
      visibility[i] = disoccluded ? cur : this.historyVis![i]! * (1 - alpha) + cur * alpha;
      nextMom2[i] = disoccluded ? cur * cur : this.historyMom2![i]! * (1 - alpha) + cur * cur * alpha;
    }
    this.historyVis = new Float32Array(visibility);
    this.historyMom2 = nextMom2;
    this.historyDepth = input.linearDepths ? new Float32Array(input.linearDepths) : null;
    this.historyNormals = new Float32Array(worldNormals);
    this.historyW = width; this.historyH = height;

    return { visibility, rawVisibility, edgeMask: edge.mask, tracedRays, totalPixels, rayReductionRatio: 1 - tracedRays / totalPixels };
  }
}

/* ========================================================================== */
/* 4. Dual WebGPU (WGSL) + WebGL2 (GLSL ES 3.00) Shaders                      */
/* ========================================================================== */

export const VSM_MARK_ALLOC_WGSL = /* wgsl */ `
struct VsmMarkUniforms { invViewProj: mat4x4<f32>, cameraPos: vec4<f32>, clipExtents: array<vec4<f32>, 6>, sunRight: vec4<f32>, sunUp: vec4<f32>, params: vec4<u32>, };
@group(0) @binding(0) var<uniform> u_vsm: VsmMarkUniforms;
@group(0) @binding(1) var u_depth: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> vsmRequests: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> vsmPoolCounter: atomic<u32>;

@compute @workgroup_size(8, 8, 1)
fn cs_vsm_mark_alloc(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dims = textureDimensions(u_depth, 0);
  if (gid.x >= dims.x || gid.y >= dims.y) { return; }
  let depth = textureLoad(u_depth, vec2<i32>(gid.xy), 0).r;
  if (depth <= 0.0 || depth >= 1.0) { return; }
  let uv = (vec2<f32>(gid.xy) + vec2<f32>(0.5)) / vec2<f32>(dims);
  let wh = u_vsm.invViewProj * vec4<f32>(uv.x * 2.0 - 1.0, (1.0 - uv.y) * 2.0 - 1.0, depth, 1.0);
  let wp = wh.xyz / max(abs(wh.w), 1e-6);
  let dist = length(wp - u_vsm.cameraPos.xyz);
  var level: u32 = u_vsm.params.y - 1u;
  for (var l: u32 = 0u; l < 6u; l = l + 1u) { if (l >= u_vsm.params.y) { break; } if (dist <= u_vsm.clipExtents[l].w * 0.45) { level = l; break; } }
  let n = i32(u_vsm.params.x);
  let pageSize = u_vsm.clipExtents[level].z;
  let wx = ((i32(floor(dot(wp, u_vsm.sunRight.xyz) / pageSize)) % n) + n) % n;
  let wy = ((i32(floor(dot(wp, u_vsm.sunUp.xyz) / pageSize)) % n) + n) % n;
  let flatIdx = (level * u_vsm.params.x + u32(wy)) * u_vsm.params.x + u32(wx);
  if ((atomicOr(&vsmRequests[flatIdx], 0x4000u) & 0x400u) == 0u) {
    let slot = atomicAdd(&vsmPoolCounter, 1u);
    if (slot < u_vsm.params.z) { atomicOr(&vsmRequests[flatIdx], (slot & 0x3ffu) | 0x400u | 0x800u); }
  }
}
`;

export const VSM_RECEIVER_WGSL = /* wgsl */ `
struct VsmReceiverUniforms { lightVP: array<mat4x4<f32>, 6>, clipOrigins: array<vec4<f32>, 6>, poolParams: vec4<f32>, cameraPos: vec4<f32>, };
@group(0) @binding(0) var vsmPageTable: texture_2d_array<u32>;
@group(0) @binding(1) var vsmPhysicalPool: texture_depth_2d;
@group(0) @binding(2) var vsmShadowSampler: sampler_comparison;
@group(0) @binding(3) var<uniform> u_vsmRecv: VsmReceiverUniforms;

fn sampleVsmVisibility(worldPos: vec3<f32>, worldNormal: vec3<f32>) -> f32 {
  let dist = length(worldPos - u_vsmRecv.cameraPos.xyz);
  var level: u32 = 5u;
  for (var l: u32 = 0u; l < 6u; l = l + 1u) { if (dist <= u_vsmRecv.clipOrigins[l].w * 0.45) { level = l; break; } }
  let clip = u_vsmRecv.lightVP[level] * vec4<f32>(worldPos + worldNormal * 0.02, 1.0);
  let uv = clip.xy * 0.5 + vec2<f32>(0.5);
  if (any(uv < vec2<f32>(0.0)) || any(uv >= vec2<f32>(1.0))) { return 1.0; }
  let n = i32(u_vsmRecv.poolParams.x);
  let pageCoord = uv * f32(n);
  let lp = clamp(vec2<i32>(floor(pageCoord)), vec2<i32>(0), vec2<i32>(n - 1));
  let op = vec2<i32>(u_vsmRecv.clipOrigins[level].xy);
  let wx = (((op.x - (n / 2) + lp.x) % n) + n) % n;
  let wy = (((op.y - (n / 2) + lp.y) % n) + n) % n;
  let entry = textureLoad(vsmPageTable, vec2<i32>(wx, wy), i32(level), 0).r;
  if ((entry & 0x400u) == 0u) { return 1.0; }
  let phys = entry & 0x3ffu;
  let pp = u32(max(u_vsmRecv.poolParams.y, 1.0));
  let tuv = (vec2<f32>(f32(phys % pp), f32(phys / pp)) + clamp(fract(pageCoord), vec2<f32>(0.01), vec2<f32>(0.99))) / f32(pp);
  let refZ = clamp(clip.z - u_vsmRecv.poolParams.z, 0.0, 1.0);
  let r = u_vsmRecv.poolParams.w / (f32(pp) * 128.0);
  return 0.25 * (
    textureSampleCompareLevel(vsmPhysicalPool, vsmShadowSampler, tuv + vec2<f32>(-r, -r), refZ) +
    textureSampleCompareLevel(vsmPhysicalPool, vsmShadowSampler, tuv + vec2<f32>( r, -r), refZ) +
    textureSampleCompareLevel(vsmPhysicalPool, vsmShadowSampler, tuv + vec2<f32>(-r,  r), refZ) +
    textureSampleCompareLevel(vsmPhysicalPool, vsmShadowSampler, tuv + vec2<f32>( r,  r), refZ)
  );
}
@fragment fn fs_vsm_receiver(@location(0) wp: vec3<f32>, @location(1) wn: vec3<f32>) -> @location(0) vec4<f32> {
  let v = sampleVsmVisibility(wp, normalize(wn));
  return vec4<f32>(v, v, v, 1.0);
}
`;

export const VSM_FALLBACK_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2DArrayShadow;
uniform mat4 u_csmLightVP[4];
uniform vec4 u_csmSplits;
uniform vec4 u_csmParams;
uniform vec3 u_cameraPos;
uniform sampler2DArrayShadow u_csmDepthArray;
in vec3 v_worldPos;
in vec3 v_worldNormal;
out vec4 outColor;

float sampleCsmCascade(int idx, vec3 wp, vec3 n) {
  vec3 uvw = (u_csmLightVP[idx] * vec4(wp + n * u_csmParams.y, 1.0)).xyz * 0.5 + 0.5;
  if (any(lessThan(uvw.xy, vec2(0.0))) || any(greaterThan(uvw.xy, vec2(1.0))) || uvw.z > 1.0) return 1.0;
  float refZ = max(uvw.z - u_csmParams.x, 0.0), r = u_csmParams.z * u_csmParams.w, layer = float(idx);
  return 0.25 * (
    texture(u_csmDepthArray, vec4(uvw.xy + vec2(-r, -r), layer, refZ)) +
    texture(u_csmDepthArray, vec4(uvw.xy + vec2( r, -r), layer, refZ)) +
    texture(u_csmDepthArray, vec4(uvw.xy + vec2(-r,  r), layer, refZ)) +
    texture(u_csmDepthArray, vec4(uvw.xy + vec2( r,  r), layer, refZ))
  );
}
void main() {
  float d = length(v_worldPos - u_cameraPos);
  int idx = d < u_csmSplits.x ? 0 : (d < u_csmSplits.y ? 1 : (d < u_csmSplits.z ? 2 : 3));
  float vis = sampleCsmCascade(idx, v_worldPos, normalize(v_worldNormal));
  outColor = vec4(vis, vis, vis, 1.0);
}
`;

export const RT_SHADOW_EDGE_DETECT_WGSL = /* wgsl */ `
struct RtEdgeUniforms { dims: vec2<u32>, edgeThreshold: f32, edgeLow: f32, edgeHigh: f32, _p0: f32, _p1: f32, _p2: f32, };
@group(0) @binding(0) var<uniform> u_edge: RtEdgeUniforms;
@group(0) @binding(1) var u_coarseShadow: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> outEdgeMask: array<u32>;

@compute @workgroup_size(8, 8, 1)
fn cs_rt_shadow_edge_detect(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u_edge.dims.x || gid.y >= u_edge.dims.y) { return; }
  let mc = vec2<i32>(u_edge.dims) - vec2<i32>(1);
  let p = vec2<i32>(gid.xy);
  let c = textureLoad(u_coarseShadow, p, 0).r;
  var mn = c; var mx = c;
  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let v = textureLoad(u_coarseShadow, clamp(p + vec2<i32>(dx, dy), vec2<i32>(0), mc), 0).r;
      mn = min(mn, v); mx = max(mx, v);
    }
  }
  outEdgeMask[gid.y * u_edge.dims.x + gid.x] = select(0u, 1u, (mx - mn >= u_edge.edgeThreshold) || (c > u_edge.edgeLow && c < u_edge.edgeHigh));
}
`;

export const RT_SHADOW_TRACE_WGSL = /* wgsl */ `
struct BvhNodeGpu { minB: vec3<f32>, leftOrFirst: u32, maxB: vec3<f32>, count: u32, };
struct TriGpu { v0: vec4<f32>, e1: vec4<f32>, e2: vec4<f32>, };
struct RtShadowUniforms { dims: vec2<u32>, frameIndex: u32, nodeCount: u32, sunDir: vec4<f32>, params: vec4<f32>, };
@group(0) @binding(0) var<uniform> u_rt: RtShadowUniforms;
@group(0) @binding(1) var<storage, read> bvhNodes: array<BvhNodeGpu>;
@group(0) @binding(2) var<storage, read> bvhTris: array<TriGpu>;
@group(0) @binding(3) var<storage, read> edgeMask: array<u32>;
@group(0) @binding(4) var u_worldPos: texture_2d<f32>;
@group(0) @binding(5) var u_worldNormal: texture_2d<f32>;
@group(0) @binding(6) var u_coarseShadow: texture_2d<f32>;
@group(0) @binding(7) var u_historyShadow: texture_2d<f32>;
@group(0) @binding(8) var u_outShadow: texture_storage_2d<r32float, write>;

fn intersectAabb(ro: vec3<f32>, invD: vec3<f32>, mn: vec3<f32>, mx: vec3<f32>, tMin: f32, tMax: f32) -> bool {
  let t1 = (mn - ro) * invD; let t2 = (mx - ro) * invD;
  let a = min(t1, t2); let b = max(t1, t2);
  return min(tMax, min(b.x, min(b.y, b.z))) >= max(tMin, max(a.x, max(a.y, a.z)));
}

fn traceShadowRay(origin: vec3<f32>, direction: vec3<f32>, tMin: f32, tMax: f32) -> bool {
  if (u_rt.nodeCount == 0u) { return false; }
  let invD = vec3<f32>(1.0) / select(direction, vec3<f32>(1e-9), abs(direction) < vec3<f32>(1e-9));
  var stack: array<u32, 32>; var sp: i32 = 1; stack[0] = 0u;
  while (sp > 0) {
    sp = sp - 1;
    let node = bvhNodes[stack[sp]];
    if (!intersectAabb(origin, invD, node.minB, node.maxB, tMin, tMax)) { continue; }
    if (node.count > 0u) {
      for (var i: u32 = 0u; i < node.count; i = i + 1u) {
        let tri = bvhTris[node.leftOrFirst + i];
        let p = cross(direction, tri.e2.xyz);
        let det = dot(tri.e1.xyz, p);
        if (abs(det) < 1e-8) { continue; }
        let invDet = 1.0 / det; let tv = origin - tri.v0.xyz;
        let u = dot(tv, p) * invDet; if (u < 0.0 || u > 1.0) { continue; }
        let q = cross(tv, tri.e1.xyz);
        let v = dot(direction, q) * invDet; if (v < 0.0 || u + v > 1.0) { continue; }
        let t = dot(tri.e2.xyz, q) * invDet; if (t >= tMin && t <= tMax) { return true; }
      }
    } else if (sp + 2 <= 32) { stack[sp] = node.leftOrFirst + 1u; stack[sp + 1] = node.leftOrFirst; sp = sp + 2; }
  }
  return false;
}

@compute @workgroup_size(8, 8, 1)
fn cs_rt_shadow_trace(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u_rt.dims.x || gid.y >= u_rt.dims.y) { return; }
  let p = vec2<i32>(gid.xy);
  var vis = textureLoad(u_coarseShadow, p, 0).r;
  if (edgeMask[gid.y * u_rt.dims.x + gid.x] != 0u) {
    let ro = textureLoad(u_worldPos, p, 0).xyz + normalize(textureLoad(u_worldNormal, p, 0).xyz) * u_rt.params.x;
    vis = select(1.0, 0.0, traceShadowRay(ro, normalize(u_rt.sunDir.xyz), 1e-4, u_rt.params.y));
  }
  textureStore(u_outShadow, p, vec4<f32>(mix(textureLoad(u_historyShadow, p, 0).r, vis, u_rt.params.z), 0.0, 0.0, 1.0));
}
`;

export const RT_SHADOW_ANYHIT_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_bvhNodes;
uniform sampler2D u_bvhTris;
uniform int u_bvhTexWidth;
uniform int u_nodeCount;
uniform vec3 u_sunDir;
uniform float u_normalBias;
uniform float u_maxRayDist;
in vec3 v_worldPos;
in vec3 v_worldNormal;
out vec4 outColor;

vec4 fetchTexel(sampler2D tex, int idx) { int y = idx / u_bvhTexWidth; return texelFetch(tex, ivec2(idx - y * u_bvhTexWidth, y), 0); }
bool intersectAabb(vec3 ro, vec3 invD, vec3 mn, vec3 mx, float tMin, float tMax) {
  vec3 t1 = (mn - ro) * invD, t2 = (mx - ro) * invD, a = min(t1, t2), b = max(t1, t2);
  return min(tMax, min(b.x, min(b.y, b.z))) >= max(tMin, max(a.x, max(a.y, a.z)));
}
bool bvhAnyHit(vec3 ro, vec3 rd, float tMin, float tMax) {
  if (u_nodeCount <= 0) return false;
  vec3 invD = 1.0 / vec3(abs(rd.x) < 1e-9 ? 1e-9 : rd.x, abs(rd.y) < 1e-9 ? 1e-9 : rd.y, abs(rd.z) < 1e-9 ? 1e-9 : rd.z);
  int stack[32]; int sp = 1; stack[0] = 0;
  for (int iter = 0; iter < 128; ++iter) {
    if (sp <= 0) break;
    int ni = stack[--sp];
    vec4 n0 = fetchTexel(u_bvhNodes, ni * 2), n1 = fetchTexel(u_bvhNodes, ni * 2 + 1);
    if (!intersectAabb(ro, invD, n0.xyz, n1.xyz, tMin, tMax)) continue;
    int lof = int(n0.w + 0.5), cnt = int(n1.w + 0.5);
    if (cnt > 0) {
      for (int i = 0; i < 8; ++i) {
        if (i >= cnt) break;
        int tb = (lof + i) * 3;
        vec3 v0 = fetchTexel(u_bvhTris, tb).xyz, e1 = fetchTexel(u_bvhTris, tb + 1).xyz, e2 = fetchTexel(u_bvhTris, tb + 2).xyz;
        vec3 p = cross(rd, e2); float det = dot(e1, p);
        if (abs(det) < 1e-8) continue;
        float invDet = 1.0 / det; vec3 tv = ro - v0;
        float u = dot(tv, p) * invDet; if (u < 0.0 || u > 1.0) continue;
        vec3 q = cross(tv, e1);
        float v = dot(rd, q) * invDet; if (v < 0.0 || u + v > 1.0) continue;
        float t = dot(e2, q) * invDet; if (t >= tMin && t <= tMax) return true;
      }
    } else if (sp + 2 <= 32) { stack[sp++] = lof + 1; stack[sp++] = lof; }
  }
  return false;
}
void main() {
  float vis = bvhAnyHit(v_worldPos + normalize(v_worldNormal) * u_normalBias, normalize(u_sunDir), 1e-4, u_maxRayDist) ? 0.0 : 1.0;
  outColor = vec4(vis, vis, vis, 1.0);
}
`;

export const VIRTUAL_SHADOWS_SHADER_SOURCES = Object.freeze({
  vsmMarkAllocWgsl: VSM_MARK_ALLOC_WGSL,
  vsmReceiverWgsl: VSM_RECEIVER_WGSL,
  vsmFallbackGlsl: VSM_FALLBACK_GLSL,
  rtShadowEdgeDetectWgsl: RT_SHADOW_EDGE_DETECT_WGSL,
  rtShadowTraceWgsl: RT_SHADOW_TRACE_WGSL,
  rtShadowAnyHitGlsl: RT_SHADOW_ANYHIT_GLSL
});
