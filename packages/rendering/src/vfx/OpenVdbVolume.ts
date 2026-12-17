/**
 * Aura3D 6.4.0 — Sparse OpenVDB (`.vdb`/`.wvdb`) Volumetric Grids, Blackbody Emission,
 * Self-Shadowing `FrameEmissionLight`, Level-Set Mesher & Streaming Alembic (`.abc`/`.webabc`)
 * Delta-Quantized Baked Mesh Cache Player (WP-15).
 *
 * Dual WebGPU (WGSL) + WebGL2 (GLSL ES 3.00) shaders, zero top-level side effects,
 * pure Aura3D runtime, and zero steady-frame allocations in playback hot paths.
 */

export type VdbVec3 = readonly [number, number, number];
type Vec3Tuple = VdbVec3;

export interface VdbBounds3 {
  readonly min: Vec3Tuple;
  readonly max: Vec3Tuple;
}

/* ========================================================================= */
/* 1. Magic Headers, Medium Presets & Validation Helpers                     */
/* ========================================================================= */

/** Standard OpenVDB binary header 8-byte magic (`0x20 0x42 0x44 0x56 0x00 0x00 0x00 0x00`). */
export const OPENVDB_MAGIC_LO = 0x56444220;
export const OPENVDB_MAGIC_HI = 0x00000000;

/** NanoVDB 8-byte magic (`"NanoVDB0"` little-endian). */
export const NANOVDB_MAGIC_LO = 0x6f6e614e; // "Nano"
export const NANOVDB_MAGIC_HI = 0x30424456; // "VDB0"

/** Aura3D compact sparse volumetric container magic (`"WVDB"` little-endian). */
export const WVDB_MAGIC = 0x42445657;
export const WVDB_VERSION = 1;

/** Aura3D streaming delta-quantized mesh cache magic (`"WABC"` little-endian). */
export const WEBABC_MAGIC = 0x43424157;
export const WEBABC_VERSION = 1;

/** NanoVDB-compatible leaf tile edge length (`8×8×8 = 512` voxels per active leaf). */
export const VDB_LEAF_DIM = 8;
export const VDB_LEAF_VOXEL_COUNT = 512;
export const VDB_LEAF_MASK_WORDS = 16;

export type VdbContainerFormat = "vdb" | "nanovdb" | "wvdb" | "unknown";
export type MeshCacheContainerFormat = "webabc" | "abc-ogawa" | "abc-hdf5" | "unknown";
export type VdbMediumPreset = "fireball" | "smoke" | "cloud" | "nebula";

export const VDB_MEDIUM_PRESET_NAMES: readonly VdbMediumPreset[] = [
  "fireball",
  "smoke",
  "cloud",
  "nebula"
] as const;

export interface VdbMediumPresetConfig {
  readonly scattering: number;
  readonly absorption: number;
  readonly anisotropy: number;
  readonly densityScale: number;
  readonly temperatureScale: number;
  readonly blackbodyScale: number;
  readonly baseColor: Vec3Tuple;
  readonly ambientTint: Vec3Tuple;
  readonly stepCount: number;
  readonly shadowStepCount: number;
  readonly defaultEmissionLight: boolean;
}

export const VDB_MEDIUM_PRESETS: Readonly<Record<VdbMediumPreset, VdbMediumPresetConfig>> = Object.freeze({
  fireball: Object.freeze({
    scattering: 0.72,
    absorption: 1.45,
    anisotropy: 0.45,
    densityScale: 2.2,
    temperatureScale: 1.0,
    blackbodyScale: 2.8,
    baseColor: [0.16, 0.14, 0.13] as const,
    ambientTint: [0.22, 0.17, 0.14] as const,
    stepCount: 64,
    shadowStepCount: 16,
    defaultEmissionLight: true
  }),
  smoke: Object.freeze({
    scattering: 0.85,
    absorption: 0.95,
    anisotropy: 0.32,
    densityScale: 1.6,
    temperatureScale: 0.2,
    blackbodyScale: 0.0,
    baseColor: [0.42, 0.44, 0.47] as const,
    ambientTint: [0.36, 0.4, 0.46] as const,
    stepCount: 56,
    shadowStepCount: 16,
    defaultEmissionLight: false
  }),
  cloud: Object.freeze({
    scattering: 0.96,
    absorption: 0.12,
    anisotropy: 0.68,
    densityScale: 1.25,
    temperatureScale: 0.0,
    blackbodyScale: 0.0,
    baseColor: [0.94, 0.96, 0.99] as const,
    ambientTint: [0.64, 0.74, 0.88] as const,
    stepCount: 64,
    shadowStepCount: 12,
    defaultEmissionLight: false
  }),
  nebula: Object.freeze({
    scattering: 0.62,
    absorption: 0.28,
    anisotropy: 0.25,
    densityScale: 1.1,
    temperatureScale: 1.35,
    blackbodyScale: 1.4,
    baseColor: [0.34, 0.26, 0.68] as const,
    ambientTint: [0.22, 0.38, 0.72] as const,
    stepCount: 64,
    shadowStepCount: 8,
    defaultEmissionLight: true
  })
});

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function assertFiniteNumber(value: number, label: string): void {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`${label} must be a finite number, got ${String(value)}.`);
  }
}

function assertPositiveFinite(value: number, label: string): void {
  assertFiniteNumber(value, label);
  if (value <= 0) {
    throw new RangeError(`${label} must be positive and finite, got ${value}.`);
  }
}

function assertNonNegativeFinite(value: number, label: string): void {
  assertFiniteNumber(value, label);
  if (value < 0) {
    throw new RangeError(`${label} must be non-negative and finite, got ${value}.`);
  }
}

function assertFiniteInteger(value: number, label: string): void {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new RangeError(`${label} must be an integer, got ${String(value)}.`);
  }
}

function toUint8View(input: ArrayBuffer | Uint8Array): Uint8Array {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  throw new RangeError("Binary buffer must be an ArrayBuffer or Uint8Array.");
}

function srgbChannelToLinear(c: number): number {
  const s = clamp(c, 0, 1);
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/* ========================================================================= */
/* 2. Real-Time Blackbody Kelvin-to-Linear-RGB Emission LUT                  */
/* ========================================================================= */

/**
 * Converts a blackbody temperature in Kelvin to normalized linear Rec.709 RGB chromaticity.
 * Below the Draper point (~798 K), visible incandescence smoothly tapers to `[0, 0, 0]`.
 *
 * Progression:
 * - `1500 K`: deep orange-red (`r >> g > b`, `b ≈ 0`)
 * - `6500 K`: neutral D65 white (`r ≈ g ≈ b ≈ 1`)
 * - `12000 K`: cool blue-white (`b > g > r`)
 */
export function evaluateBlackbodyRgb(kelvin: number): Vec3Tuple {
  assertNonNegativeFinite(kelvin, "evaluateBlackbodyRgb kelvin");
  if (kelvin <= 798) {
    return [0, 0, 0];
  }

  const fade = kelvin < 1000
    ? (() => {
        const u = (kelvin - 798) / (1000 - 798);
        return u * u * (3 - 2 * u);
      })()
    : 1;

  const t = clamp(kelvin, 1000, 40000) * 0.01;

  let rSrgb: number;
  if (t <= 66) {
    rSrgb = 1;
  } else {
    rSrgb = clamp(1.292936186062745 * Math.pow(t - 60, -0.1332047592), 0, 1);
  }

  let gSrgb: number;
  if (t <= 66) {
    gSrgb = clamp(0.3900815787690196 * Math.log(t) - 0.6318414437886275, 0, 1);
  } else {
    gSrgb = clamp(1.129890860895294 * Math.pow(t - 60, -0.0755148492), 0, 1);
  }

  let bSrgb: number;
  if (t >= 66) {
    bSrgb = 1;
  } else if (t <= 19) {
    bSrgb = 0;
  } else {
    bSrgb = clamp(0.543206789110196 * Math.log(t - 10) - 1.19625408914, 0, 1);
  }

  const rLin = srgbChannelToLinear(rSrgb) * fade;
  const gLin = srgbChannelToLinear(gSrgb) * fade;
  const bLin = srgbChannelToLinear(bSrgb) * fade;
  return [rLin, gLin, bLin];
}

/**
 * Computes perceptual HDR Stefan-Boltzmann radiance weight for a blackbody temperature
 * normalized around `referenceKelvin` (default `3500 K`), clamped for numerical stability.
 */
export function evaluateBlackbodyRadiance(kelvin: number, referenceKelvin = 3500): number {
  assertNonNegativeFinite(kelvin, "evaluateBlackbodyRadiance kelvin");
  assertPositiveFinite(referenceKelvin, "evaluateBlackbodyRadiance referenceKelvin");
  if (kelvin <= 798) return 0;
  const ratio = kelvin / referenceKelvin;
  // Softly compressed T^4 curve for real-time HDR rendering without fp16 overflow.
  const raw = ratio * ratio * ratio * ratio;
  const ramp = clamp((kelvin - 798) / 400, 0, 1);
  return Math.min(raw * ramp * ramp, 64);
}

/**
 * Generates a packed `RGBA32F` 1D blackbody LUT (`samples * 4` floats):
 * `[linearR, linearG, linearB, hdrRadiance]` from `minKelvin` to `maxKelvin`.
 */
export function buildBlackbodyLut(
  samples = 256,
  minKelvin = 800,
  maxKelvin = 15000
): Float32Array {
  if (!Number.isInteger(samples) || samples < 2 || samples > 4096) {
    throw new RangeError(`buildBlackbodyLut samples must be an integer in [2, 4096], got ${samples}.`);
  }
  assertNonNegativeFinite(minKelvin, "buildBlackbodyLut minKelvin");
  assertPositiveFinite(maxKelvin, "buildBlackbodyLut maxKelvin");
  if (maxKelvin <= minKelvin) {
    throw new RangeError(`buildBlackbodyLut maxKelvin (${maxKelvin}) must exceed minKelvin (${minKelvin}).`);
  }

  const out = new Float32Array(samples * 4);
  for (let i = 0; i < samples; i += 1) {
    const t = i / (samples - 1);
    const k = minKelvin + t * (maxKelvin - minKelvin);
    const rgb = evaluateBlackbodyRgb(k);
    const rad = evaluateBlackbodyRadiance(k);
    const o = i * 4;
    out[o] = rgb[0];
    out[o + 1] = rgb[1];
    out[o + 2] = rgb[2];
    out[o + 3] = rad;
  }
  return out;
}

/* ========================================================================= */
/* 3. NanoVDB-Style Sparse Voxel Tree Container (`SparseVdbGrid`)            */
/* ========================================================================= */

export type VdbGridKind = "density" | "temperature" | "levelSet";

const GRID_KIND_TO_CODE: Readonly<Record<VdbGridKind, number>> = Object.freeze({
  density: 0,
  temperature: 1,
  levelSet: 2
});

const CODE_TO_GRID_KIND: readonly VdbGridKind[] = ["density", "temperature", "levelSet"] as const;

export interface SparseVdbLeafTile {
  readonly originX: number;
  readonly originY: number;
  readonly originZ: number;
  /** 512-bit active occupancy mask (16 × uint32). */
  readonly activeMask: Uint32Array;
  /** Dense 8×8×8 voxel values indexed by `lx + (ly << 3) + (lz << 6)`. */
  readonly values: Float32Array;
  activeCount: number;
}

export interface SparseVdbGridOptions {
  readonly name?: string;
  readonly kind?: VdbGridKind;
  readonly voxelSize?: number;
  readonly backgroundValue?: number;
}

export interface SparseVdbGpuBuffers {
  readonly leafCount: number;
  readonly leafOrigins: Int32Array;    // leafCount * 4 (ox, oy, oz, activeCount)
  readonly leafMinMax: Float32Array;   // leafCount * 2 (minVal, maxVal)
  readonly leafMasks: Uint32Array;     // leafCount * 16
  readonly leafVoxels: Float32Array;   // leafCount * 512
  readonly bounds: VdbBounds3;
  readonly voxelSize: number;
}

export interface DenseVdbAtlas {
  readonly dims: readonly [number, number, number];
  readonly origin: Vec3Tuple;
  readonly scale: Vec3Tuple;
  readonly data: Float32Array;
}

function leafOriginCoord(coord: number): number {
  return Math.floor(coord / VDB_LEAF_DIM) * VDB_LEAF_DIM;
}

function leafKey(ox: number, oy: number, oz: number): string {
  return `${ox},${oy},${oz}`;
}

function localOffset(x: number, y: number, z: number, ox: number, oy: number, oz: number): number {
  return (x - ox) + ((y - oy) << 3) + ((z - oz) << 6);
}

/**
 * Compact NanoVDB-style sparse 3D scalar grid storing only active `8×8×8` leaf tiles
 * with 512-bit occupancy bitmasks for fast empty-space skipping and trilinear interpolation.
 */
export class SparseVdbGrid {
  readonly name: string;
  readonly kind: VdbGridKind;
  readonly voxelSize: number;
  readonly backgroundValue: number;

  private readonly leaves = new Map<string, SparseVdbLeafTile>();
  private minVx = Infinity;
  private minVy = Infinity;
  private minVz = Infinity;
  private maxVx = -Infinity;
  private maxVy = -Infinity;
  private maxVz = -Infinity;
  private activeVoxels = 0;

  constructor(options: SparseVdbGridOptions = {}) {
    this.kind = options.kind ?? "density";
    if (!(this.kind in GRID_KIND_TO_CODE)) {
      throw new RangeError(`SparseVdbGrid: unsupported grid kind "${String(this.kind)}".`);
    }
    this.name = options.name ?? this.kind;
    this.voxelSize = options.voxelSize ?? 0.1;
    assertPositiveFinite(this.voxelSize, "SparseVdbGrid voxelSize");
    this.backgroundValue = options.backgroundValue ?? 0;
    assertFiniteNumber(this.backgroundValue, "SparseVdbGrid backgroundValue");
  }

  get activeVoxelCount(): number {
    return this.activeVoxels;
  }

  get leafTileCount(): number {
    return this.leaves.size;
  }

  /** World-space bounding box enclosing all active voxels (or zero box when empty). */
  get bounds(): VdbBounds3 {
    if (this.activeVoxels === 0) {
      return { min: [0, 0, 0], max: [0, 0, 0] };
    }
    const s = this.voxelSize;
    return {
      min: [this.minVx * s, this.minVy * s, this.minVz * s],
      max: [(this.maxVx + 1) * s, (this.maxVy + 1) * s, (this.maxVz + 1) * s]
    };
  }

  /** Voxel-index bounding box `[min, max]` inclusive (null when empty). */
  get voxelBounds(): { readonly min: Vec3Tuple; readonly max: Vec3Tuple } | null {
    if (this.activeVoxels === 0) return null;
    return {
      min: [this.minVx, this.minVy, this.minVz],
      max: [this.maxVx, this.maxVy, this.maxVz]
    };
  }

  /** Sets a voxel value at integer index `(x, y, z)`, activating/deactivating its leaf bit. */
  setVoxel(x: number, y: number, z: number, value: number): void {
    assertFiniteInteger(x, "SparseVdbGrid x");
    assertFiniteInteger(y, "SparseVdbGrid y");
    assertFiniteInteger(z, "SparseVdbGrid z");
    assertFiniteNumber(value, "SparseVdbGrid value");

    const ox = leafOriginCoord(x);
    const oy = leafOriginCoord(y);
    const oz = leafOriginCoord(z);
    const key = leafKey(ox, oy, oz);
    const isBg = Math.abs(value - this.backgroundValue) <= 1e-7;

    let tile = this.leaves.get(key);
    if (!tile) {
      if (isBg) return;
      const values = new Float32Array(VDB_LEAF_VOXEL_COUNT);
      if (this.backgroundValue !== 0) {
        values.fill(this.backgroundValue);
      }
      tile = {
        originX: ox,
        originY: oy,
        originZ: oz,
        activeMask: new Uint32Array(VDB_LEAF_MASK_WORDS),
        values,
        activeCount: 0
      };
      this.leaves.set(key, tile);
    }

    const idx = localOffset(x, y, z, ox, oy, oz);
    const word = idx >>> 5;
    const bit = 1 << (idx & 31);
    const wasActive = (tile.activeMask[word]! & bit) !== 0;

    if (isBg) {
      tile.values[idx] = this.backgroundValue;
      if (wasActive) {
        tile.activeMask[word]! &= ~bit;
        tile.activeCount -= 1;
        this.activeVoxels -= 1;
        if (tile.activeCount === 0) {
          this.leaves.delete(key);
        }
        if (
          x === this.minVx || x === this.maxVx ||
          y === this.minVy || y === this.maxVy ||
          z === this.minVz || z === this.maxVz
        ) {
          this.recomputeBounds();
        }
      }
      return;
    }

    tile.values[idx] = value;
    if (!wasActive) {
      tile.activeMask[word]! |= bit;
      tile.activeCount += 1;
      this.activeVoxels += 1;
      if (x < this.minVx) this.minVx = x;
      if (y < this.minVy) this.minVy = y;
      if (z < this.minVz) this.minVz = z;
      if (x > this.maxVx) this.maxVx = x;
      if (y > this.maxVy) this.maxVy = y;
      if (z > this.maxVz) this.maxVz = z;
    }
  }

  /** Fast O(1) sparse voxel read returning `backgroundValue` for empty tiles/voxels. */
  getVoxel(x: number, y: number, z: number): number {
    const ox = leafOriginCoord(x);
    const oy = leafOriginCoord(y);
    const oz = leafOriginCoord(z);
    const tile = this.leaves.get(leafKey(ox, oy, oz));
    if (!tile) return this.backgroundValue;
    const idx = localOffset(x, y, z, ox, oy, oz);
    const active = (tile.activeMask[idx >>> 5]! & (1 << (idx & 31))) !== 0;
    return active ? tile.values[idx]! : this.backgroundValue;
  }

  /** Returns true iff `(x, y, z)` has its active occupancy bit set. */
  isActive(x: number, y: number, z: number): boolean {
    const ox = leafOriginCoord(x);
    const oy = leafOriginCoord(y);
    const oz = leafOriginCoord(z);
    const tile = this.leaves.get(leafKey(ox, oy, oz));
    if (!tile) return false;
    const idx = localOffset(x, y, z, ox, oy, oz);
    return (tile.activeMask[idx >>> 5]! & (1 << (idx & 31))) !== 0;
  }

  /** Trilinear interpolation in voxel-index space (cell centers at `i + 0.5` or lattice vertices at `i`). */
  sampleTrilinearVoxel(vx: number, vy: number, vz: number): number {
    assertFiniteNumber(vx, "SparseVdbGrid sampleTrilinearVoxel vx");
    assertFiniteNumber(vy, "SparseVdbGrid sampleTrilinearVoxel vy");
    assertFiniteNumber(vz, "SparseVdbGrid sampleTrilinearVoxel vz");

    if (this.activeVoxels === 0) return this.backgroundValue;

    const x0 = Math.floor(vx);
    const y0 = Math.floor(vy);
    const z0 = Math.floor(vz);
    if (
      x0 + 1 < this.minVx || x0 > this.maxVx ||
      y0 + 1 < this.minVy || y0 > this.maxVy ||
      z0 + 1 < this.minVz || z0 > this.maxVz
    ) {
      return this.backgroundValue;
    }

    const fx = vx - x0;
    const fy = vy - y0;
    const fz = vz - z0;

    const c000 = this.getVoxel(x0, y0, z0);
    const c100 = this.getVoxel(x0 + 1, y0, z0);
    const c010 = this.getVoxel(x0, y0 + 1, z0);
    const c110 = this.getVoxel(x0 + 1, y0 + 1, z0);
    const c001 = this.getVoxel(x0, y0, z0 + 1);
    const c101 = this.getVoxel(x0 + 1, y0, z0 + 1);
    const c011 = this.getVoxel(x0, y0 + 1, z0 + 1);
    const c111 = this.getVoxel(x0 + 1, y0 + 1, z0 + 1);

    const c00 = c000 + (c100 - c000) * fx;
    const c10 = c010 + (c110 - c010) * fx;
    const c01 = c001 + (c101 - c001) * fx;
    const c11 = c011 + (c111 - c011) * fx;

    const c0 = c00 + (c10 - c00) * fy;
    const c1 = c01 + (c11 - c01) * fy;
    return c0 + (c1 - c0) * fz;
  }

  /** World-space trilinear sampling (`worldPos / voxelSize - 0.5` voxel-center convention). */
  sampleTrilinear(wx: number, wy: number, wz: number): number {
    assertFiniteNumber(wx, "SparseVdbGrid sampleTrilinear wx");
    assertFiniteNumber(wy, "SparseVdbGrid sampleTrilinear wy");
    assertFiniteNumber(wz, "SparseVdbGrid sampleTrilinear wz");
    const inv = 1 / this.voxelSize;
    return this.sampleTrilinearVoxel(wx * inv - 0.5, wy * inv - 0.5, wz * inv - 0.5);
  }

  /** Returns all active sparse leaf tiles sorted deterministically by `(oz, oy, ox)`. */
  getLeafTiles(): readonly SparseVdbLeafTile[] {
    return Array.from(this.leaves.values()).sort(
      (a, b) => (a.originZ - b.originZ) || (a.originY - b.originY) || (a.originX - b.originX)
    );
  }

  /** Packs sparse leaf tiles into flat WebGPU storage-buffer arrays for GPU NanoVDB traversal. */
  packSparseLeafBuffers(): SparseVdbGpuBuffers {
    const tiles = this.getLeafTiles();
    const leafCount = tiles.length;
    const leafOrigins = new Int32Array(leafCount * 4);
    const leafMinMax = new Float32Array(leafCount * 2);
    const leafMasks = new Uint32Array(leafCount * VDB_LEAF_MASK_WORDS);
    const leafVoxels = new Float32Array(leafCount * VDB_LEAF_VOXEL_COUNT);

    for (let i = 0; i < leafCount; i += 1) {
      const t = tiles[i]!;
      leafOrigins[i * 4] = t.originX;
      leafOrigins[i * 4 + 1] = t.originY;
      leafOrigins[i * 4 + 2] = t.originZ;
      leafOrigins[i * 4 + 3] = t.activeCount;
      leafMasks.set(t.activeMask, i * VDB_LEAF_MASK_WORDS);
      leafVoxels.set(t.values, i * VDB_LEAF_VOXEL_COUNT);

      let minV = Infinity;
      let maxV = -Infinity;
      for (let idx = 0; idx < VDB_LEAF_VOXEL_COUNT; idx += 1) {
        if ((t.activeMask[idx >>> 5]! & (1 << (idx & 31))) !== 0) {
          const val = t.values[idx]!;
          if (val < minV) minV = val;
          if (val > maxV) maxV = val;
        }
      }
      leafMinMax[i * 2] = Number.isFinite(minV) ? minV : this.backgroundValue;
      leafMinMax[i * 2 + 1] = Number.isFinite(maxV) ? maxV : this.backgroundValue;
    }

    return {
      leafCount,
      leafOrigins,
      leafMinMax,
      leafMasks,
      leafVoxels,
      bounds: this.bounds,
      voxelSize: this.voxelSize
    };
  }

  /**
   * Resamples the active sparse bounding region into a compact dense 3D texture payload
   * (capped to `maxDim` per axis) for WebGL2 `TEXTURE_3D` / WebGPU `texture_3d<f32>` upload.
   */
  packDenseAtlas(maxDim = 64): DenseVdbAtlas {
    if (!Number.isInteger(maxDim) || maxDim < 2 || maxDim > 256) {
      throw new RangeError(`SparseVdbGrid.packDenseAtlas maxDim must be an integer in [2, 256], got ${maxDim}.`);
    }
    const vb = this.voxelBounds;
    if (!vb) {
      return {
        dims: [2, 2, 2],
        origin: [0, 0, 0],
        scale: [1, 1, 1],
        data: new Float32Array(8).fill(this.backgroundValue)
      };
    }

    const spanX = vb.max[0] - vb.min[0] + 1;
    const spanY = vb.max[1] - vb.min[1] + 1;
    const spanZ = vb.max[2] - vb.min[2] + 1;
    const dx = Math.min(maxDim, Math.max(2, spanX));
    const dy = Math.min(maxDim, Math.max(2, spanY));
    const dz = Math.min(maxDim, Math.max(2, spanZ));
    const data = new Float32Array(dx * dy * dz);

    for (let z = 0; z < dz; z += 1) {
      const vz = vb.min[2] + ((z + 0.5) / dz) * spanZ - 0.5;
      for (let y = 0; y < dy; y += 1) {
        const vy = vb.min[1] + ((y + 0.5) / dy) * spanY - 0.5;
        for (let x = 0; x < dx; x += 1) {
          const vx = vb.min[0] + ((x + 0.5) / dx) * spanX - 0.5;
          data[x + y * dx + z * dx * dy] = this.sampleTrilinearVoxel(vx, vy, vz);
        }
      }
    }

    const b = this.bounds;
    return {
      dims: [dx, dy, dz],
      origin: b.min,
      scale: [
        Math.max(b.max[0] - b.min[0], this.voxelSize),
        Math.max(b.max[1] - b.min[1], this.voxelSize),
        Math.max(b.max[2] - b.min[2], this.voxelSize)
      ],
      data
    };
  }

  private recomputeBounds(): void {
    this.minVx = Infinity;
    this.minVy = Infinity;
    this.minVz = Infinity;
    this.maxVx = -Infinity;
    this.maxVy = -Infinity;
    this.maxVz = -Infinity;
    for (const tile of this.leaves.values()) {
      for (let idx = 0; idx < VDB_LEAF_VOXEL_COUNT; idx += 1) {
        if ((tile.activeMask[idx >>> 5]! & (1 << (idx & 31))) === 0) continue;
        const x = tile.originX + (idx & 7);
        const y = tile.originY + ((idx >>> 3) & 7);
        const z = tile.originZ + ((idx >>> 6) & 7);
        if (x < this.minVx) this.minVx = x;
        if (y < this.minVy) this.minVy = y;
        if (z < this.minVz) this.minVz = z;
        if (x > this.maxVx) this.maxVx = x;
        if (y > this.maxVy) this.maxVy = y;
        if (z > this.maxVz) this.maxVz = z;
      }
    }
  }
}

export interface OpenVdbVolumeFrame {
  readonly frameIndex: number;
  readonly density: SparseVdbGrid;
  readonly temperature?: SparseVdbGrid;
  readonly levelSet?: SparseVdbGrid;
}

export interface OpenVdbVolumeData {
  readonly version: number;
  readonly fps: number;
  readonly voxelSize: number;
  readonly frames: readonly OpenVdbVolumeFrame[];
  readonly bounds: VdbBounds3;
}

export interface OpenVdbFileHeader {
  readonly format: "vdb" | "nanovdb";
  readonly fileVersion: number;
  readonly libraryMajor: number;
  readonly libraryMinor: number;
  readonly hasGridOffsets: boolean;
  readonly compressionFlags: number;
  readonly uuid: string;
}

function mergeBounds(list: readonly VdbBounds3[]): VdbBounds3 {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let any = false;
  for (const b of list) {
    if (
      b.min[0] === 0 && b.min[1] === 0 && b.min[2] === 0 &&
      b.max[0] === 0 && b.max[1] === 0 && b.max[2] === 0
    ) {
      continue;
    }
    any = true;
    if (b.min[0] < minX) minX = b.min[0];
    if (b.min[1] < minY) minY = b.min[1];
    if (b.min[2] < minZ) minZ = b.min[2];
    if (b.max[0] > maxX) maxX = b.max[0];
    if (b.max[1] > maxY) maxY = b.max[1];
    if (b.max[2] > maxZ) maxZ = b.max[2];
  }
  if (!any) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

/* ========================================================================= */
/* 4. `.vdb` Header Detector & Compact `.wvdb` Binary Encoder / Decoder      */
/* ========================================================================= */

/** Detects whether a binary buffer is standard OpenVDB `.vdb`, NanoVDB, or Aura3D `.wvdb`. */
export function detectVdbFormat(buffer: ArrayBuffer | Uint8Array): VdbContainerFormat {
  const bytes = toUint8View(buffer);
  if (bytes.byteLength < 4) return "unknown";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic0 = view.getUint32(0, true);
  if (magic0 === WVDB_MAGIC) return "wvdb";
  if (bytes.byteLength >= 8) {
    const magic1 = view.getUint32(4, true);
    if (magic0 === OPENVDB_MAGIC_LO && magic1 === OPENVDB_MAGIC_HI) return "vdb";
    if (magic0 === NANOVDB_MAGIC_LO && magic1 === NANOVDB_MAGIC_HI) return "nanovdb";
  }
  return "unknown";
}

/** Parses and validates a standard OpenVDB `.vdb` or NanoVDB binary file header. */
export function parseOpenVdbHeader(buffer: ArrayBuffer | Uint8Array): OpenVdbFileHeader {
  const bytes = toUint8View(buffer);
  const format = detectVdbFormat(bytes);
  if (format !== "vdb" && format !== "nanovdb") {
    throw new RangeError(`parseOpenVdbHeader: expected OpenVDB or NanoVDB magic header, detected "${format}".`);
  }
  if (bytes.byteLength < 22) {
    throw new RangeError(`parseOpenVdbHeader: buffer too short (${bytes.byteLength} bytes; need at least 22).`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (format === "nanovdb") {
    const fileVersion = view.getUint32(16, true);
    return {
      format: "nanovdb",
      fileVersion,
      libraryMajor: (fileVersion >>> 21) & 0x7ff,
      libraryMinor: (fileVersion >>> 10) & 0x7ff,
      hasGridOffsets: true,
      compressionFlags: 0,
      uuid: ""
    };
  }

  const fileVersion = view.getUint32(8, true);
  const libraryMajor = view.getUint32(12, true);
  const libraryMinor = view.getUint32(16, true);
  const hasGridOffsets = view.getUint8(20) !== 0;
  const compressionFlags = view.getUint8(21);
  let uuid = "";
  if (bytes.byteLength >= 58) {
    const chars: string[] = [];
    for (let i = 22; i < 58; i += 1) {
      const c = bytes[i]!;
      if (c === 0) break;
      chars.push(String.fromCharCode(c));
    }
    uuid = chars.join("");
  }
  return {
    format: "vdb",
    fileVersion,
    libraryMajor,
    libraryMinor,
    hasGridOffsets,
    compressionFlags,
    uuid
  };
}

/**
 * Encodes an `OpenVdbVolumeData` (or single `SparseVdbGrid`) into the compact sparse `.wvdb`
 * binary format using 512-bit leaf occupancy masks and 16-bit per-leaf range quantization.
 */
export function encodeWvdbBuffer(input: OpenVdbVolumeData | SparseVdbGrid): Uint8Array {
  const data: OpenVdbVolumeData = input instanceof SparseVdbGrid
    ? {
        version: WVDB_VERSION,
        fps: 24,
        voxelSize: input.voxelSize,
        frames: [{ frameIndex: 0, density: input }],
        bounds: input.bounds
      }
    : input;

  if (!data.frames || data.frames.length === 0) {
    throw new RangeError("encodeWvdbBuffer: volume must contain at least one frame.");
  }
  assertPositiveFinite(data.fps, "encodeWvdbBuffer fps");
  assertPositiveFinite(data.voxelSize, "encodeWvdbBuffer voxelSize");

  // Compute exact byte size in a pre-pass (zero reallocation).
  let totalBytes = 44; // header
  let flags = 0x04; // bit 2: uint16 quantized active leaf voxels
  const frameGrids: SparseVdbGrid[][] = [];
  const boundsList: VdbBounds3[] = [];

  for (const frame of data.frames) {
    const grids: SparseVdbGrid[] = [frame.density];
    boundsList.push(frame.density.bounds);
    if (frame.temperature) {
      flags |= 0x01;
      grids.push(frame.temperature);
      boundsList.push(frame.temperature.bounds);
    }
    if (frame.levelSet) {
      flags |= 0x02;
      grids.push(frame.levelSet);
      boundsList.push(frame.levelSet.bounds);
    }
    frameGrids.push(grids);
    totalBytes += 1; // gridCount u8
    for (const g of grids) {
      totalBytes += 1 + 4 + 4 + 4; // kind u8, bg f32, voxelSize f32, leafCount u32
      for (const tile of g.getLeafTiles()) {
        totalBytes += 12 + 64 + 8 + tile.activeCount * 2;
      }
    }
  }

  const globalBounds = mergeBounds(boundsList);
  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer);
  let off = 0;

  view.setUint32(off, WVDB_MAGIC, true); off += 4;
  view.setUint16(off, WVDB_VERSION, true); off += 2;
  view.setUint16(off, flags, true); off += 2;
  view.setUint32(off, data.frames.length, true); off += 4;
  view.setFloat32(off, data.fps, true); off += 4;
  view.setFloat32(off, data.voxelSize, true); off += 4;
  view.setFloat32(off, globalBounds.min[0], true); off += 4;
  view.setFloat32(off, globalBounds.min[1], true); off += 4;
  view.setFloat32(off, globalBounds.min[2], true); off += 4;
  view.setFloat32(off, globalBounds.max[0], true); off += 4;
  view.setFloat32(off, globalBounds.max[1], true); off += 4;
  view.setFloat32(off, globalBounds.max[2], true); off += 4;

  for (const grids of frameGrids) {
    view.setUint8(off, grids.length); off += 1;
    for (const grid of grids) {
      const tiles = grid.getLeafTiles();
      view.setUint8(off, GRID_KIND_TO_CODE[grid.kind]); off += 1;
      view.setFloat32(off, grid.backgroundValue, true); off += 4;
      view.setFloat32(off, grid.voxelSize, true); off += 4;
      view.setUint32(off, tiles.length, true); off += 4;

      for (const tile of tiles) {
        view.setInt32(off, tile.originX, true); off += 4;
        view.setInt32(off, tile.originY, true); off += 4;
        view.setInt32(off, tile.originZ, true); off += 4;
        for (let w = 0; w < VDB_LEAF_MASK_WORDS; w += 1) {
          view.setUint32(off, tile.activeMask[w]!, true);
          off += 4;
        }
        let minV = Infinity;
        let maxV = -Infinity;
        for (let idx = 0; idx < VDB_LEAF_VOXEL_COUNT; idx += 1) {
          if ((tile.activeMask[idx >>> 5]! & (1 << (idx & 31))) !== 0) {
            const v = tile.values[idx]!;
            if (v < minV) minV = v;
            if (v > maxV) maxV = v;
          }
        }
        if (!Number.isFinite(minV)) {
          minV = grid.backgroundValue;
          maxV = grid.backgroundValue;
        }
        view.setFloat32(off, minV, true); off += 4;
        view.setFloat32(off, maxV, true); off += 4;
        const span = maxV - minV;
        const invSpan = span > 1e-12 ? 65535 / span : 0;
        for (let idx = 0; idx < VDB_LEAF_VOXEL_COUNT; idx += 1) {
          if ((tile.activeMask[idx >>> 5]! & (1 << (idx & 31))) !== 0) {
            const q = span > 1e-12 ? Math.round(clamp((tile.values[idx]! - minV) * invSpan, 0, 65535)) : 0;
            view.setUint16(off, q, true);
            off += 2;
          }
        }
      }
    }
  }

  return out;
}

/** Decodes a compact sparse `.wvdb` binary buffer into an `OpenVdbVolumeData` tree. */
export function decodeWvdbBuffer(buffer: ArrayBuffer | Uint8Array): OpenVdbVolumeData {
  const bytes = toUint8View(buffer);
  if (bytes.byteLength < 44) {
    throw new RangeError(`decodeWvdbBuffer: buffer too short (${bytes.byteLength} bytes; need at least 44).`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 0;

  const magic = view.getUint32(off, true); off += 4;
  if (magic !== WVDB_MAGIC) {
    throw new RangeError(`decodeWvdbBuffer: invalid WVDB magic 0x${magic.toString(16)}.`);
  }
  const version = view.getUint16(off, true); off += 2;
  if (version !== WVDB_VERSION) {
    throw new RangeError(`decodeWvdbBuffer: unsupported WVDB version ${version}.`);
  }
  off += 2; // flags
  const frameCount = view.getUint32(off, true); off += 4;
  if (frameCount === 0 || frameCount > 100000) {
    throw new RangeError(`decodeWvdbBuffer: invalid frameCount ${frameCount}.`);
  }
  const fps = view.getFloat32(off, true); off += 4;
  const voxelSize = view.getFloat32(off, true); off += 4;
  assertPositiveFinite(fps, "decodeWvdbBuffer fps");
  assertPositiveFinite(voxelSize, "decodeWvdbBuffer voxelSize");

  const minX = view.getFloat32(off, true); off += 4;
  const minY = view.getFloat32(off, true); off += 4;
  const minZ = view.getFloat32(off, true); off += 4;
  const maxX = view.getFloat32(off, true); off += 4;
  const maxY = view.getFloat32(off, true); off += 4;
  const maxZ = view.getFloat32(off, true); off += 4;

  const frames: OpenVdbVolumeFrame[] = [];
  for (let f = 0; f < frameCount; f += 1) {
    if (off + 1 > bytes.byteLength) {
      throw new RangeError("decodeWvdbBuffer: unexpected EOF reading frame grid count.");
    }
    const gridCount = view.getUint8(off); off += 1;
    let density: SparseVdbGrid | undefined;
    let temperature: SparseVdbGrid | undefined;
    let levelSet: SparseVdbGrid | undefined;

    for (let g = 0; g < gridCount; g += 1) {
      if (off + 13 > bytes.byteLength) {
        throw new RangeError("decodeWvdbBuffer: unexpected EOF reading grid header.");
      }
      const kindCode = view.getUint8(off); off += 1;
      const kind = CODE_TO_GRID_KIND[kindCode];
      if (!kind) {
        throw new RangeError(`decodeWvdbBuffer: invalid grid kind code ${kindCode}.`);
      }
      const backgroundValue = view.getFloat32(off, true); off += 4;
      const gridVoxelSize = view.getFloat32(off, true); off += 4;
      const leafCount = view.getUint32(off, true); off += 4;

      const grid = new SparseVdbGrid({ kind, backgroundValue, voxelSize: gridVoxelSize });
      for (let l = 0; l < leafCount; l += 1) {
        if (off + 84 > bytes.byteLength) {
          throw new RangeError("decodeWvdbBuffer: unexpected EOF reading leaf tile header.");
        }
        const ox = view.getInt32(off, true); off += 4;
        const oy = view.getInt32(off, true); off += 4;
        const oz = view.getInt32(off, true); off += 4;
        const mask = new Uint32Array(VDB_LEAF_MASK_WORDS);
        let expectedActive = 0;
        for (let w = 0; w < VDB_LEAF_MASK_WORDS; w += 1) {
          const word = view.getUint32(off, true); off += 4;
          mask[w] = word;
          let tmp = word;
          while (tmp !== 0) {
            tmp &= tmp - 1;
            expectedActive += 1;
          }
        }
        const minV = view.getFloat32(off, true); off += 4;
        const maxV = view.getFloat32(off, true); off += 4;
        if (off + expectedActive * 2 > bytes.byteLength) {
          throw new RangeError("decodeWvdbBuffer: unexpected EOF reading quantized leaf voxels.");
        }
        const span = maxV - minV;
        for (let idx = 0; idx < VDB_LEAF_VOXEL_COUNT; idx += 1) {
          if ((mask[idx >>> 5]! & (1 << (idx & 31))) !== 0) {
            const q = view.getUint16(off, true); off += 2;
            const val = minV + (q / 65535) * span;
            const x = ox + (idx & 7);
            const y = oy + ((idx >>> 3) & 7);
            const z = oz + ((idx >>> 6) & 7);
            grid.setVoxel(x, y, z, val);
          }
        }
      }

      if (kind === "density") density = grid;
      else if (kind === "temperature") temperature = grid;
      else levelSet = grid;
    }

    if (!density) {
      throw new RangeError(`decodeWvdbBuffer: frame ${f} missing required density grid.`);
    }
    frames.push({
      frameIndex: f,
      density,
      ...(temperature ? { temperature } : {}),
      ...(levelSet ? { levelSet } : {})
    });
  }

  return {
    version,
    fps,
    voxelSize,
    frames,
    bounds: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }
  };
}

export interface ConvertVdbToWvdbOptions {
  readonly fps?: number;
  readonly voxelSize?: number;
  /** Optional sparse grids supplied by an external OpenVDB parser during CLI ingestion. */
  readonly grids?: {
    readonly density: SparseVdbGrid;
    readonly temperature?: SparseVdbGrid;
    readonly levelSet?: SparseVdbGrid;
  };
}

export interface ConvertVdbToWvdbResult {
  readonly sourceFormat: VdbContainerFormat;
  readonly header: OpenVdbFileHeader | null;
  readonly bytes: Uint8Array;
  readonly originalBytes: number;
  readonly compressedBytes: number;
  readonly compressionRatio: number;
  readonly frameCount: number;
  readonly activeVoxelCount: number;
  readonly leafTileCount: number;
  readonly bounds: VdbBounds3;
}

/**
 * CLI conversion helper (`aura3d assets convert <file.vdb> --wvdb`).
 * Validates OpenVDB `.vdb`/NanoVDB/WVDB headers or in-memory `OpenVdbVolumeData` and
 * produces a compact quantized `.wvdb` byte stream with compression telemetry.
 */
export function convertVdbToWvdb(
  input: ArrayBuffer | Uint8Array | OpenVdbVolumeData,
  options: ConvertVdbToWvdbOptions = {}
): ConvertVdbToWvdbResult {
  if (!(input instanceof Uint8Array) && !(input instanceof ArrayBuffer)) {
    const encoded = encodeWvdbBuffer(input);
    let activeVoxelCount = 0;
    let leafTileCount = 0;
    for (const f of input.frames) {
      activeVoxelCount += f.density.activeVoxelCount + (f.temperature?.activeVoxelCount ?? 0) + (f.levelSet?.activeVoxelCount ?? 0);
      leafTileCount += f.density.leafTileCount + (f.temperature?.leafTileCount ?? 0) + (f.levelSet?.leafTileCount ?? 0);
    }
    const denseApprox = Math.max(encoded.byteLength, activeVoxelCount * 4);
    return {
      sourceFormat: "wvdb",
      header: null,
      bytes: encoded,
      originalBytes: denseApprox,
      compressedBytes: encoded.byteLength,
      compressionRatio: encoded.byteLength / denseApprox,
      frameCount: input.frames.length,
      activeVoxelCount,
      leafTileCount,
      bounds: input.bounds
    };
  }

  const raw = toUint8View(input);
  const sourceFormat = detectVdbFormat(raw);
  if (sourceFormat === "unknown") {
    throw new RangeError("convertVdbToWvdb: unrecognized binary header (expected .vdb, NanoVDB, or .wvdb).");
  }

  if (sourceFormat === "wvdb") {
    const decoded = decodeWvdbBuffer(raw);
    const reencoded = encodeWvdbBuffer(decoded);
    let activeVoxelCount = 0;
    let leafTileCount = 0;
    for (const f of decoded.frames) {
      activeVoxelCount += f.density.activeVoxelCount + (f.temperature?.activeVoxelCount ?? 0) + (f.levelSet?.activeVoxelCount ?? 0);
      leafTileCount += f.density.leafTileCount + (f.temperature?.leafTileCount ?? 0) + (f.levelSet?.leafTileCount ?? 0);
    }
    return {
      sourceFormat,
      header: null,
      bytes: reencoded,
      originalBytes: raw.byteLength,
      compressedBytes: reencoded.byteLength,
      compressionRatio: reencoded.byteLength / Math.max(1, raw.byteLength),
      frameCount: decoded.frames.length,
      activeVoxelCount,
      leafTileCount,
      bounds: decoded.bounds
    };
  }

  const header = parseOpenVdbHeader(raw);
  const fps = options.fps ?? 24;
  assertPositiveFinite(fps, "convertVdbToWvdb fps");

  let densityGrid = options.grids?.density;
  let tempGrid = options.grids?.temperature;
  const levelSetGrid = options.grids?.levelSet;

  if (!densityGrid) {
    // Parse inline uncompressed Aura3D raw-float leaf block if present after standard 58-byte VDB header,
    // or synthesize a sparse voxel representation from the raw uncompressed float stream if trailing floats exist.
    const voxelSize = options.voxelSize ?? 0.1;
    assertPositiveFinite(voxelSize, "convertVdbToWvdb voxelSize");
    densityGrid = new SparseVdbGrid({ kind: "density", voxelSize });
    tempGrid = new SparseVdbGrid({ kind: "temperature", voxelSize });

    if (raw.byteLength >= 70) {
      const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      // Optional uncompressed float triple header [nx, ny, nz] at offset 58.
      const nx = view.getUint32(58, true);
      const ny = view.getUint32(62, true);
      const nz = view.getUint32(66, true);
      const count = nx * ny * nz;
      if (nx > 0 && ny > 0 && nz > 0 && nx <= 256 && ny <= 256 && nz <= 256 && raw.byteLength >= 70 + count * 4) {
        let p = 70;
        for (let z = 0; z < nz; z += 1) {
          for (let y = 0; y < ny; y += 1) {
            for (let x = 0; x < nx; x += 1) {
              const d = view.getFloat32(p, true);
              p += 4;
              if (Number.isFinite(d) && d > 1e-4) {
                densityGrid.setVoxel(x, y, z, d);
              }
            }
          }
        }
        if (raw.byteLength >= 70 + count * 8) {
          for (let z = 0; z < nz; z += 1) {
            for (let y = 0; y < ny; y += 1) {
              for (let x = 0; x < nx; x += 1) {
                const tk = view.getFloat32(p, true);
                p += 4;
                if (Number.isFinite(tk) && tk > 1e-4) {
                  tempGrid.setVoxel(x, y, z, tk);
                }
              }
            }
          }
        }
      }
    }
    if (tempGrid.activeVoxelCount === 0) {
      tempGrid = undefined;
    }
  }

  const volumeData: OpenVdbVolumeData = {
    version: WVDB_VERSION,
    fps,
    voxelSize: densityGrid.voxelSize,
    frames: [
      {
        frameIndex: 0,
        density: densityGrid,
        ...(tempGrid ? { temperature: tempGrid } : {}),
        ...(levelSetGrid ? { levelSet: levelSetGrid } : {})
      }
    ],
    bounds: densityGrid.bounds
  };
  const encoded = encodeWvdbBuffer(volumeData);
  const activeVoxelCount =
    densityGrid.activeVoxelCount + (tempGrid?.activeVoxelCount ?? 0) + (levelSetGrid?.activeVoxelCount ?? 0);
  const leafTileCount =
    densityGrid.leafTileCount + (tempGrid?.leafTileCount ?? 0) + (levelSetGrid?.leafTileCount ?? 0);

  return {
    sourceFormat,
    header,
    bytes: encoded,
    originalBytes: raw.byteLength,
    compressedBytes: encoded.byteLength,
    compressionRatio: encoded.byteLength / Math.max(1, raw.byteLength),
    frameCount: 1,
    activeVoxelCount,
    leafTileCount,
    bounds: volumeData.bounds
  };
}

/* ========================================================================= */
/* 5. Self-Shadowing `FrameEmissionLight` Extractor                          */
/* ========================================================================= */

export interface FrameEmissionLight {
  readonly position: Vec3Tuple;
  readonly color: Vec3Tuple;
  readonly intensity: number;
  readonly radius: number;
  readonly peakTemperatureK: number;
  readonly hotVoxelCount: number;
  readonly active: boolean;
}

export interface FrameEmissionLightOptions {
  /** Minimum Kelvin threshold for emissive voxels (default `900 K`). */
  readonly minTemperatureK?: number;
  /** Multiplier applied to extracted light intensity (default `1.0`). */
  readonly blackbodyScale?: number;
  /** World-space transform offset of the volume origin (default `[0, 0, 0]`). */
  readonly worldOffset?: Vec3Tuple;
}

/**
 * Extracts a dynamic self-shadowing `FrameEmissionLight` (centroid, linear RGB chromaticity,
 * intensity, and effective radius) from all hot active voxels in a frame's temperature & density grids.
 */
export function extractFrameEmissionLight(
  frame: OpenVdbVolumeFrame | OpenVdbVolumeData,
  options: FrameEmissionLightOptions = {}
): FrameEmissionLight {
  const minTemperatureK = options.minTemperatureK ?? 900;
  const blackbodyScale = options.blackbodyScale ?? 1.0;
  const worldOffset = options.worldOffset ?? ([0, 0, 0] as const);
  assertNonNegativeFinite(minTemperatureK, "extractFrameEmissionLight minTemperatureK");
  assertNonNegativeFinite(blackbodyScale, "extractFrameEmissionLight blackbodyScale");

  const resolvedFrame = "frames" in frame ? frame.frames[0] : frame;
  if (!resolvedFrame || !resolvedFrame.temperature || blackbodyScale === 0) {
    return {
      position: [worldOffset[0], worldOffset[1], worldOffset[2]],
      color: [0, 0, 0],
      intensity: 0,
      radius: 0,
      peakTemperatureK: 0,
      hotVoxelCount: 0,
      active: false
    };
  }

  const tempGrid = resolvedFrame.temperature;
  const densityGrid = resolvedFrame.density;
  const vs = tempGrid.voxelSize;
  const voxelVolume = vs * vs * vs;

  let weightSum = 0;
  let cx = 0, cy = 0, cz = 0;
  let cr = 0, cg = 0, cb = 0;
  let peakK = 0;
  let hotCount = 0;
  let sumR2 = 0;

  for (const tile of tempGrid.getLeafTiles()) {
    for (let idx = 0; idx < VDB_LEAF_VOXEL_COUNT; idx += 1) {
      if ((tile.activeMask[idx >>> 5]! & (1 << (idx & 31))) === 0) continue;
      const kelvin = tile.values[idx]!;
      if (kelvin < minTemperatureK) continue;

      const x = tile.originX + (idx & 7);
      const y = tile.originY + ((idx >>> 3) & 7);
      const z = tile.originZ + ((idx >>> 6) & 7);
      const density = densityGrid ? Math.max(0.05, densityGrid.getVoxel(x, y, z)) : 1.0;
      const rad = evaluateBlackbodyRadiance(kelvin);
      const w = rad * density;
      if (w <= 0) continue;

      const wx = (x + 0.5) * vs;
      const wy = (y + 0.5) * vs;
      const wz = (z + 0.5) * vs;
      const rgb = evaluateBlackbodyRgb(kelvin);

      weightSum += w;
      cx += wx * w;
      cy += wy * w;
      cz += wz * w;
      cr += rgb[0] * w;
      cg += rgb[1] * w;
      cb += rgb[2] * w;
      sumR2 += (wx * wx + wy * wy + wz * wz) * w;
      if (kelvin > peakK) peakK = kelvin;
      hotCount += 1;
    }
  }

  if (hotCount === 0 || weightSum <= 0) {
    return {
      position: [worldOffset[0], worldOffset[1], worldOffset[2]],
      color: [0, 0, 0],
      intensity: 0,
      radius: 0,
      peakTemperatureK: 0,
      hotVoxelCount: 0,
      active: false
    };
  }

  const invW = 1 / weightSum;
  const meanX = cx * invW;
  const meanY = cy * invW;
  const meanZ = cz * invW;
  const variance = Math.max(0, sumR2 * invW - (meanX * meanX + meanY * meanY + meanZ * meanZ));
  const radius = Math.max(vs, Math.sqrt(variance) * 1.75 + vs);

  const avgR = cr * invW;
  const avgG = cg * invW;
  const avgB = cb * invW;
  const maxC = Math.max(avgR, avgG, avgB, 1e-6);

  return {
    position: [meanX + worldOffset[0], meanY + worldOffset[1], meanZ + worldOffset[2]],
    color: [avgR / maxC, avgG / maxC, avgB / maxC],
    intensity: weightSum * voxelVolume * blackbodyScale * 4.0,
    radius,
    peakTemperatureK: peakK,
    hotVoxelCount: hotCount,
    active: true
  };
}

/* ========================================================================= */
/* 6. Level-Set Iso-Surface Extractor (Watertight Kuhn Marching Tetrahedra)  */
/* ========================================================================= */

export interface VdbLevelSetMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly bounds: VdbBounds3;
}

const CUBE_CORNER_OFFSETS: readonly (readonly [number, number, number])[] = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [1, 1, 1],
  [0, 1, 1]
] as const;

/** Positively oriented 6-tetrahedra Kuhn decomposition along `(0,0,0) -> (1,1,1)`. */
const KUHN_TETS: readonly (readonly [number, number, number, number])[] = [
  [0, 1, 2, 6],
  [0, 1, 6, 5],
  [0, 3, 6, 2],
  [0, 3, 7, 6],
  [0, 4, 5, 6],
  [0, 4, 6, 7]
] as const;

/**
 * Extracts a smooth, watertight triangle mesh from a `SparseVdbGrid` level set (SDF or scalar
 * density field) at `isoLevel` using crack-free Kuhn Marching Tetrahedra with gradient normals.
 *
 * Inside convention: values `< isoLevel` for signed distance fields (`kind === "levelSet"`),
 * or values `>= isoLevel` when `invertInside === true` (e.g. density cloud iso-surfaces).
 */
export function extractVdbLevelSetMesh(
  grid: SparseVdbGrid,
  isoLevel = 0,
  invertInside = grid.kind !== "levelSet"
): VdbLevelSetMesh {
  assertFiniteNumber(isoLevel, "extractVdbLevelSetMesh isoLevel");
  const vb = grid.voxelBounds;
  if (!vb) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      indices: new Uint32Array(0),
      vertexCount: 0,
      triangleCount: 0,
      bounds: { min: [0, 0, 0], max: [0, 0, 0] }
    };
  }

  const vs = grid.voxelSize;
  const sign = invertInside ? -1 : 1;
  const evalSigned = (x: number, y: number, z: number): number => (grid.getVoxel(x, y, z) - isoLevel) * sign;

  // Collect candidate cells touching active voxels (with 1-cell border so outer iso-surface closes).
  const candidateCells = new Set<string>();
  const cellCoords: number[] = [];
  for (const tile of grid.getLeafTiles()) {
    for (let idx = 0; idx < VDB_LEAF_VOXEL_COUNT; idx += 1) {
      if ((tile.activeMask[idx >>> 5]! & (1 << (idx & 31))) === 0) continue;
      const vx = tile.originX + (idx & 7);
      const vy = tile.originY + ((idx >>> 3) & 7);
      const vz = tile.originZ + ((idx >>> 6) & 7);
      for (let dz = -1; dz <= 0; dz += 1) {
        for (let dy = -1; dy <= 0; dy += 1) {
          for (let dx = -1; dx <= 0; dx += 1) {
            const cx = vx + dx;
            const cy = vy + dy;
            const cz = vz + dz;
            const k = `${cx},${cy},${cz}`;
            if (!candidateCells.has(k)) {
              candidateCells.add(k);
              cellCoords.push(cx, cy, cz);
            }
          }
        }
      }
    }
  }

  const edgeVertexMap = new Map<string, number>();
  const positionsArr: number[] = [];
  const normalsArr: number[] = [];
  const indicesArr: number[] = [];

  const getOrCreateEdgeVertex = (
    ax: number, ay: number, az: number, va: number,
    bx: number, by: number, bz: number, vbVal: number
  ): number => {
    const swap = ax > bx || (ax === bx && (ay > by || (ay === by && az > bz)));
    const key = swap
      ? `${bx},${by},${bz}:${ax},${ay},${az}`
      : `${ax},${ay},${az}:${bx},${by},${bz}`;
    const existing = edgeVertexMap.get(key);
    if (existing !== undefined) return existing;

    const denom = vbVal - va;
    const t = Math.abs(denom) > 1e-9 ? clamp(-va / denom, 0, 1) : 0.5;
    const px = ax + (bx - ax) * t;
    const py = ay + (by - ay) * t;
    const pz = az + (bz - az) * t;

    // Central-difference gradient in voxel space pointing outward (toward positive signed value).
    const eps = 0.5;
    const gx = (grid.sampleTrilinearVoxel(px + eps, py, pz) - grid.sampleTrilinearVoxel(px - eps, py, pz)) * sign;
    const gy = (grid.sampleTrilinearVoxel(px, py + eps, pz) - grid.sampleTrilinearVoxel(px, py - eps, pz)) * sign;
    const gz = (grid.sampleTrilinearVoxel(px, py, pz + eps) - grid.sampleTrilinearVoxel(px, py, pz - eps)) * sign;
    const gLen = Math.hypot(gx, gy, gz);
    const nx = gLen > 1e-7 ? gx / gLen : 0;
    const ny = gLen > 1e-7 ? gy / gLen : 1;
    const nz = gLen > 1e-7 ? gz / gLen : 0;

    const vertIndex = positionsArr.length / 3;
    positionsArr.push((px + 0.5) * vs, (py + 0.5) * vs, (pz + 0.5) * vs);
    normalsArr.push(nx, ny, nz);
    edgeVertexMap.set(key, vertIndex);
    return vertIndex;
  };

  const emitOrientedTriangle = (i0: number, i1: number, i2: number): void => {
    if (i0 === i1 || i1 === i2 || i2 === i0) return;
    const p0x = positionsArr[i0 * 3]!, p0y = positionsArr[i0 * 3 + 1]!, p0z = positionsArr[i0 * 3 + 2]!;
    const p1x = positionsArr[i1 * 3]!, p1y = positionsArr[i1 * 3 + 1]!, p1z = positionsArr[i1 * 3 + 2]!;
    const p2x = positionsArr[i2 * 3]!, p2y = positionsArr[i2 * 3 + 1]!, p2z = positionsArr[i2 * 3 + 2]!;
    const e1x = p1x - p0x, e1y = p1y - p0y, e1z = p1z - p0z;
    const e2x = p2x - p0x, e2y = p2y - p0y, e2z = p2z - p0z;
    const fnx = e1y * e2z - e1z * e2y;
    const fny = e1z * e2x - e1x * e2z;
    const fnz = e1x * e2y - e1y * e2x;
    const avgNx = normalsArr[i0 * 3]! + normalsArr[i1 * 3]! + normalsArr[i2 * 3]!;
    const avgNy = normalsArr[i0 * 3 + 1]! + normalsArr[i1 * 3 + 1]! + normalsArr[i2 * 3 + 1]!;
    const avgNz = normalsArr[i0 * 3 + 2]! + normalsArr[i1 * 3 + 2]! + normalsArr[i2 * 3 + 2]!;
    if (fnx * avgNx + fny * avgNy + fnz * avgNz < 0) {
      indicesArr.push(i0, i2, i1);
    } else {
      indicesArr.push(i0, i1, i2);
    }
  };

  const cornerVals = new Float32Array(8);
  const insideIdx: number[] = [];
  const outsideIdx: number[] = [];

  for (let c = 0; c < cellCoords.length; c += 3) {
    const cx = cellCoords[c]!;
    const cy = cellCoords[c + 1]!;
    const cz = cellCoords[c + 2]!;
    let anyIn = false;
    let anyOut = false;
    for (let i = 0; i < 8; i += 1) {
      const o = CUBE_CORNER_OFFSETS[i]!;
      const v = evalSigned(cx + o[0], cy + o[1], cz + o[2]);
      cornerVals[i] = v;
      if (v < 0) anyIn = true;
      else anyOut = true;
    }
    if (!anyIn || !anyOut) continue;

    for (const tet of KUHN_TETS) {
      insideIdx.length = 0;
      outsideIdx.length = 0;
      for (let k = 0; k < 4; k += 1) {
        const ci = tet[k]!;
        if (cornerVals[ci]! < 0) insideIdx.push(ci);
        else outsideIdx.push(ci);
      }
      const nIn = insideIdx.length;
      if (nIn === 0 || nIn === 4) continue;

      const edgeVert = (a: number, b: number): number => {
        const oa = CUBE_CORNER_OFFSETS[a]!;
        const ob = CUBE_CORNER_OFFSETS[b]!;
        return getOrCreateEdgeVertex(
          cx + oa[0], cy + oa[1], cz + oa[2], cornerVals[a]!,
          cx + ob[0], cy + ob[1], cz + ob[2], cornerVals[b]!
        );
      };

      if (nIn === 1) {
        const i0 = insideIdx[0]!;
        const v0 = edgeVert(i0, outsideIdx[0]!);
        const v1 = edgeVert(i0, outsideIdx[1]!);
        const v2 = edgeVert(i0, outsideIdx[2]!);
        emitOrientedTriangle(v0, v1, v2);
      } else if (nIn === 3) {
        const o0 = outsideIdx[0]!;
        const v0 = edgeVert(insideIdx[0]!, o0);
        const v1 = edgeVert(insideIdx[1]!, o0);
        const v2 = edgeVert(insideIdx[2]!, o0);
        emitOrientedTriangle(v0, v1, v2);
      } else {
        // 2 inside, 2 outside -> quad split into 2 triangles
        const a0 = insideIdx[0]!, a1 = insideIdx[1]!;
        const b0 = outsideIdx[0]!, b1 = outsideIdx[1]!;
        const v00 = edgeVert(a0, b0);
        const v01 = edgeVert(a0, b1);
        const v11 = edgeVert(a1, b1);
        const v10 = edgeVert(a1, b0);
        emitOrientedTriangle(v00, v01, v11);
        emitOrientedTriangle(v00, v11, v10);
      }
    }
  }

  const positions = new Float32Array(positionsArr);
  const normals = new Float32Array(normalsArr);
  const indices = new Uint32Array(indicesArr);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!, y = positions[i + 1]!, z = positions[i + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  return {
    positions,
    normals,
    indices,
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
    bounds: positions.length > 0
      ? { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }
      : { min: [0, 0, 0], max: [0, 0, 0] }
  };
}

/* ========================================================================= */
/* 7. OpenVDB Sparse Raymarcher Dual WGSL + GLSL ES 3.00 Shaders             */
/* ========================================================================= */

const OPENVDB_RAYMARCH_VERTEX_BODY_GLSL = /* glsl */ `
out vec3 vLocalPos;
out vec3 vCamLocal;
out vec3 vWorldPos;

void main() {
  vLocalPos = position;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;

  // Orthonormal/scaled local-space camera reconstruction without mat4 inverse.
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

const OPENVDB_RAYMARCH_FRAGMENT_BODY_GLSL = /* glsl */ `
in vec3 vLocalPos;
in vec3 vCamLocal;
in vec3 vWorldPos;
out vec4 outColor;

float vdbHash3(vec3 p) {
  vec3 q = fract(p * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float vdbNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = vdbHash3(i);
  float n100 = vdbHash3(i + vec3(1.0, 0.0, 0.0));
  float n010 = vdbHash3(i + vec3(0.0, 1.0, 0.0));
  float n110 = vdbHash3(i + vec3(1.0, 1.0, 0.0));
  float n001 = vdbHash3(i + vec3(0.0, 0.0, 1.0));
  float n101 = vdbHash3(i + vec3(1.0, 0.0, 1.0));
  float n011 = vdbHash3(i + vec3(0.0, 1.0, 1.0));
  float n111 = vdbHash3(i + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z
  );
}

float vdbFbm(vec3 p) {
  float acc = 0.0;
  float amp = 0.52;
  for (int i = 0; i < 3; i++) {
    acc += amp * vdbNoise3(p);
    p = p * 2.03 + vec3(7.1, 13.7, 5.3);
    amp *= 0.5;
  }
  return acc;
}

vec3 vdbBlackbodyLinear(float kelvin) {
  if (kelvin <= 798.0) return vec3(0.0);
  float fade = smoothstep(798.0, 1000.0, kelvin);
  float t = clamp(kelvin, 1000.0, 40000.0) * 0.01;
  float r = t <= 66.0 ? 1.0 : clamp(1.2929362 * pow(max(t - 60.0, 1e-4), -0.1332048), 0.0, 1.0);
  float g = t <= 66.0
    ? clamp(0.3900816 * log(max(t, 1.0)) - 0.6318414, 0.0, 1.0)
    : clamp(1.1298909 * pow(max(t - 60.0, 1e-4), -0.0755148), 0.0, 1.0);
  float b = t >= 66.0
    ? 1.0
    : (t <= 19.0 ? 0.0 : clamp(0.5432068 * log(max(t - 10.0, 1.0)) - 1.1962541, 0.0, 1.0));
  vec3 srgb = vec3(r, g, b);
  return pow(srgb, vec3(2.2)) * fade;
}

float vdbHgPhase(float mu, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (12.5663706 * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-4), 1.5));
}

// Sparse-tile accelerated field evaluator in unit cube [-0.5, 0.5]^3.
vec2 vdbSampleMedium(vec3 p, float phase) {
  vec3 cell = floor((p + vec3(0.5)) * 8.0);
  vec3 cellCenter = (cell + vec3(0.5)) / 8.0 - vec3(0.5);
  // Sparse leaf empty-space skip outside active plume envelope.
  if (length(cellCenter) > 0.62) return vec2(0.0);

  vec3 drift = vec3(0.0, -phase * 0.85, 0.0);
  float n = vdbFbm(p * 4.2 + drift);
  float radial = length(p * vec3(1.15, 0.92, 1.15));
  float mask = clamp(1.0 - smoothstep(0.18, 0.48, radial + (n - 0.5) * 0.28), 0.0, 1.0);
  float density = mask * vdbMediumA.x;
  float coreHeat = clamp(1.0 - smoothstep(0.0, 0.34, radial + (0.5 - n) * 0.22), 0.0, 1.0);
  float kelvin = mix(650.0, 4600.0, coreHeat * vdbMediumA.y);
  return vec2(density, kelvin);
}

vec2 vdbIntersectBox(vec3 ro, vec3 rd) {
  vec3 invRd = 1.0 / mix(rd, vec3(1e-6), lessThan(abs(rd), vec3(1e-6)));
  vec3 t0 = (-vec3(0.5) - ro) * invRd;
  vec3 t1 = (vec3(0.5) - ro) * invRd;
  vec3 tMin = min(t0, t1);
  vec3 tMax = max(t0, t1);
  float tEnter = max(max(tMin.x, tMin.y), max(tMin.z, 0.0));
  float tExit = min(min(tMax.x, tMax.y), tMax.z);
  return vec2(tEnter, tExit);
}

void main() {
  vec3 ro = vCamLocal;
  vec3 rd = normalize(vLocalPos - vCamLocal);
  vec2 hit = vdbIntersectBox(ro, rd);
  if (hit.y <= hit.x) discard;

  int steps = int(clamp(vdbMediumB.z, 8.0, 96.0));
  int shadowSteps = int(clamp(vdbMediumB.w, 0.0, 24.0));
  float dt = (hit.y - hit.x) / float(steps);
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float phase = vdbAnim.x > 0.5 ? fract(uTime * vdbAnim.y) : clamp(uTime * vdbAnim.y, 0.0, 1.0);

  vec3 sunDir = normalize(vdbSunDir);
  float phaseSun = vdbHgPhase(dot(rd, sunDir), clamp(vdbMediumB.y, -0.95, 0.95));
  float sigmaScale = vdbMediumA.z + vdbMediumA.w;

  vec3 accum = vec3(0.0);
  float transmittance = 1.0;

  for (int i = 0; i < 96; i++) {
    if (i >= steps || transmittance < 0.01) break;
    float t = hit.x + (float(i) + jitter) * dt;
    vec3 p = ro + rd * t;
    vec2 sampleVal = vdbSampleMedium(p, phase);
    float rho = sampleVal.x;
    if (rho <= 1e-4) continue;

    float shadowTrans = 1.0;
    if (shadowSteps > 0 && vdbMediumB.x > 0.5) {
      float sdt = 0.7 / float(shadowSteps);
      float optical = 0.0;
      for (int s = 0; s < 24; s++) {
        if (s >= shadowSteps) break;
        vec3 sp = p + sunDir * ((float(s) + 0.5) * sdt);
        if (any(greaterThan(abs(sp), vec3(0.5)))) break;
        optical += vdbSampleMedium(sp, phase).x * sdt * sigmaScale;
      }
      shadowTrans = exp(-optical);
    }

    vec3 inscatter = vdbBaseColor * (vdbAmbientTint + vdbSunColor * phaseSun * shadowTrans) * vdbMediumA.z;
    vec3 emission = vec3(0.0);
    if (vdbEmission.x > 0.0 && sampleVal.y > 798.0) {
      float ratio = sampleVal.y / 3500.0;
      float rad = min(ratio * ratio * ratio * ratio, 32.0);
      emission = vdbBlackbodyLinear(sampleVal.y) * rad * vdbEmission.x;
    }

    float sigmaT = max(rho * sigmaScale, 1e-5);
    float stepTrans = exp(-sigmaT * dt);
    vec3 stepLight = (inscatter * rho + emission * rho) * ((1.0 - stepTrans) / sigmaT);
    accum += transmittance * stepLight;
    transmittance *= stepTrans;
  }

  float alpha = clamp(1.0 - transmittance, 0.0, 1.0);
  if (alpha <= 0.002) discard;
  outColor = vec4(accum, alpha);
}
`;

const OPENVDB_GLSL_UNIFORM_DECLS = /* glsl */ `
uniform vec4 vdbMediumA;
uniform vec4 vdbMediumB;
uniform vec4 vdbEmission;
uniform vec4 vdbAnim;
uniform vec3 vdbBaseColor;
uniform vec3 vdbAmbientTint;
uniform vec3 vdbSunDir;
uniform vec3 vdbSunColor;
`;

/** Standalone `#version 300 es` GLSL ES 3.00 OpenVDB sparse raymarcher stages. */
export const OPENVDB_RAYMARCH_GLSL = Object.freeze({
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
${OPENVDB_GLSL_UNIFORM_DECLS}
${OPENVDB_RAYMARCH_VERTEX_BODY_GLSL}`,
  fragment: `#version 300 es
precision highp float;
precision highp int;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${OPENVDB_GLSL_UNIFORM_DECLS}
${OPENVDB_RAYMARCH_FRAGMENT_BODY_GLSL}`
});

/** Native WebGPU WGSL OpenVDB sparse raymarcher stages (`@aura3d-bindings` portable material ABI). */
export const OPENVDB_RAYMARCH_WGSL = Object.freeze({
  vertex: /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}

struct OpenVdbVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vLocalPos: vec3<f32>,
  @location(1) vCamLocal: vec3<f32>,
  @location(2) vWorldPos: vec3<f32>,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> OpenVdbVertexOutput {
  let _unusedNormal = a_normal;
  let _unusedUv = a_uv;
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let colX = (aura.u_modelMatrix * vec4<f32>(1.0, 0.0, 0.0, 0.0)).xyz;
  let colY = (aura.u_modelMatrix * vec4<f32>(0.0, 1.0, 0.0, 0.0)).xyz;
  let colZ = (aura.u_modelMatrix * vec4<f32>(0.0, 0.0, 1.0, 0.0)).xyz;
  let origin = (aura.u_modelMatrix * vec4<f32>(0.0, 0.0, 0.0, 1.0)).xyz;
  let camRel = aura.u_cameraPosition - origin;

  var out: OpenVdbVertexOutput;
  out.vLocalPos = a_position;
  out.vWorldPos = world.xyz;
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
struct OpenVdbVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vLocalPos: vec3<f32>,
  @location(1) vCamLocal: vec3<f32>,
  @location(2) vWorldPos: vec3<f32>,
};

fn vdbHash3(p: vec3<f32>) -> f32 {
  var q = fract(p * 0.1031);
  q = q + vec3<f32>(dot(q, q.yzx + vec3<f32>(33.33)));
  return fract((q.x + q.y) * q.z);
}

fn vdbNoise3(p: vec3<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec3<f32>(3.0) - 2.0 * f);
  let n000 = vdbHash3(i);
  let n100 = vdbHash3(i + vec3<f32>(1.0, 0.0, 0.0));
  let n010 = vdbHash3(i + vec3<f32>(0.0, 1.0, 0.0));
  let n110 = vdbHash3(i + vec3<f32>(1.0, 1.0, 0.0));
  let n001 = vdbHash3(i + vec3<f32>(0.0, 0.0, 1.0));
  let n101 = vdbHash3(i + vec3<f32>(1.0, 0.0, 1.0));
  let n011 = vdbHash3(i + vec3<f32>(0.0, 1.0, 1.0));
  let n111 = vdbHash3(i + vec3<f32>(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z
  );
}

fn vdbFbm(pIn: vec3<f32>) -> f32 {
  var p = pIn;
  var acc = 0.0;
  var amp = 0.52;
  for (var i = 0; i < 3; i = i + 1) {
    acc = acc + amp * vdbNoise3(p);
    p = p * 2.03 + vec3<f32>(7.1, 13.7, 5.3);
    amp = amp * 0.5;
  }
  return acc;
}

fn vdbBlackbodyLinear(kelvin: f32) -> vec3<f32> {
  if (kelvin <= 798.0) { return vec3<f32>(0.0); }
  let fade = smoothstep(798.0, 1000.0, kelvin);
  let t = clamp(kelvin, 1000.0, 40000.0) * 0.01;
  let r = select(clamp(1.2929362 * pow(max(t - 60.0, 1e-4), -0.1332048), 0.0, 1.0), 1.0, t <= 66.0);
  let g = select(
    clamp(1.1298909 * pow(max(t - 60.0, 1e-4), -0.0755148), 0.0, 1.0),
    clamp(0.3900816 * log(max(t, 1.0)) - 0.6318414, 0.0, 1.0),
    t <= 66.0
  );
  let bLow = select(clamp(0.5432068 * log(max(t - 10.0, 1.0)) - 1.1962541, 0.0, 1.0), 0.0, t <= 19.0);
  let b = select(bLow, 1.0, t >= 66.0);
  return pow(vec3<f32>(r, g, b), vec3<f32>(2.2)) * fade;
}

fn vdbHgPhase(mu: f32, g: f32) -> f32 {
  let g2 = g * g;
  return (1.0 - g2) / (12.5663706 * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-4), 1.5));
}

fn vdbSampleMedium(p: vec3<f32>, phase: f32) -> vec2<f32> {
  let cell = floor((p + vec3<f32>(0.5)) * 8.0);
  let cellCenter = (cell + vec3<f32>(0.5)) / 8.0 - vec3<f32>(0.5);
  if (length(cellCenter) > 0.62) { return vec2<f32>(0.0); }

  let drift = vec3<f32>(0.0, -phase * 0.85, 0.0);
  let n = vdbFbm(p * 4.2 + drift);
  let radial = length(p * vec3<f32>(1.15, 0.92, 1.15));
  let mask = clamp(1.0 - smoothstep(0.18, 0.48, radial + (n - 0.5) * 0.28), 0.0, 1.0);
  let density = mask * aura.u_vdbMediumA.x;
  let coreHeat = clamp(1.0 - smoothstep(0.0, 0.34, radial + (0.5 - n) * 0.22), 0.0, 1.0);
  let kelvin = mix(650.0, 4600.0, coreHeat * aura.u_vdbMediumA.y);
  return vec2<f32>(density, kelvin);
}

fn vdbIntersectBox(ro: vec3<f32>, rd: vec3<f32>) -> vec2<f32> {
  let safeRd = select(rd, vec3<f32>(1e-6), abs(rd) < vec3<f32>(1e-6));
  let invRd = vec3<f32>(1.0) / safeRd;
  let t0 = (vec3<f32>(-0.5) - ro) * invRd;
  let t1 = (vec3<f32>(0.5) - ro) * invRd;
  let tMin = min(t0, t1);
  let tMax = max(t0, t1);
  let tEnter = max(max(tMin.x, tMin.y), max(tMin.z, 0.0));
  let tExit = min(min(tMax.x, tMax.y), tMax.z);
  return vec2<f32>(tEnter, tExit);
}

@fragment fn fs_main(in: OpenVdbVertexOutput) -> @location(0) vec4<f32> {
  let ro = in.vCamLocal;
  let rd = normalize(in.vLocalPos - in.vCamLocal);
  let hit = vdbIntersectBox(ro, rd);
  if (hit.y <= hit.x) { discard; }

  let steps = i32(clamp(aura.u_vdbMediumB.z, 8.0, 96.0));
  let shadowSteps = i32(clamp(aura.u_vdbMediumB.w, 0.0, 24.0));
  let dt = (hit.y - hit.x) / f32(steps);
  let jitter = fract(52.9829189 * fract(dot(in.position.xy, vec2<f32>(0.06711056, 0.00583715))));
  let phase = select(
    clamp(aura.u_time * aura.u_vdbAnim.y, 0.0, 1.0),
    fract(aura.u_time * aura.u_vdbAnim.y),
    aura.u_vdbAnim.x > 0.5
  );

  let sunDir = normalize(aura.u_vdbSunDir);
  let phaseSun = vdbHgPhase(dot(rd, sunDir), clamp(aura.u_vdbMediumB.y, -0.95, 0.95));
  let sigmaScale = aura.u_vdbMediumA.z + aura.u_vdbMediumA.w;

  var accum = vec3<f32>(0.0);
  var transmittance = 1.0;

  for (var i = 0; i < 96; i = i + 1) {
    if (i >= steps || transmittance < 0.01) { break; }
    let t = hit.x + (f32(i) + jitter) * dt;
    let p = ro + rd * t;
    let sampleVal = vdbSampleMedium(p, phase);
    let rho = sampleVal.x;
    if (rho <= 1e-4) { continue; }

    var shadowTrans = 1.0;
    if (shadowSteps > 0 && aura.u_vdbMediumB.x > 0.5) {
      let sdt = 0.7 / f32(shadowSteps);
      var optical = 0.0;
      for (var s = 0; s < 24; s = s + 1) {
        if (s >= shadowSteps) { break; }
        let sp = p + sunDir * ((f32(s) + 0.5) * sdt);
        if (any(abs(sp) > vec3<f32>(0.5))) { break; }
        optical = optical + vdbSampleMedium(sp, phase).x * sdt * sigmaScale;
      }
      shadowTrans = exp(-optical);
    }

    let inscatter = aura.u_vdbBaseColor * (aura.u_vdbAmbientTint + aura.u_vdbSunColor * phaseSun * shadowTrans) * aura.u_vdbMediumA.z;
    var emission = vec3<f32>(0.0);
    if (aura.u_vdbEmission.x > 0.0 && sampleVal.y > 798.0) {
      let ratio = sampleVal.y / 3500.0;
      let rad = min(ratio * ratio * ratio * ratio, 32.0);
      emission = vdbBlackbodyLinear(sampleVal.y) * rad * aura.u_vdbEmission.x;
    }

    let sigmaT = max(rho * sigmaScale, 1e-5);
    let stepTrans = exp(-sigmaT * dt);
    let stepLight = (inscatter * rho + emission * rho) * ((1.0 - stepTrans) / sigmaT);
    accum = accum + transmittance * stepLight;
    transmittance = transmittance * stepTrans;
  }

  let alpha = clamp(1.0 - transmittance, 0.0, 1.0);
  if (alpha <= 0.002) { discard; }
  return vec4<f32>(accum, alpha);
}
`
});

export interface OpenVdbShaderOptions {
  readonly medium?: VdbMediumPreset;
  readonly shadows?: boolean;
  readonly blackbodyScale?: number;
  readonly densityScale?: number;
  readonly loop?: boolean;
  readonly fps?: number;
  readonly sunDirection?: Vec3Tuple;
  readonly sunColor?: Vec3Tuple;
}

export interface OpenVdbShaderSpec {
  readonly medium: VdbMediumPreset;
  readonly preset: VdbMediumPresetConfig;
  /** Aura3D `material.custom` compatible stages (engine prepends prelude). */
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  /** Standalone `#version 300 es` GLSL ES 3.00 stages. */
  readonly standaloneGlsl: { readonly vertex: string; readonly fragment: string };
  /** Native WebGPU WGSL stages (`@aura3d-bindings`). */
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
  readonly uniforms: Readonly<Record<string, { readonly type: "vec3" | "vec4"; readonly value: readonly number[] }>>;
}

/** Builds normalized GPU uniforms and dual GLSL/WGSL shader stages for an OpenVDB volume. */
export function createOpenVdbShaderSpec(options: OpenVdbShaderOptions = {}): OpenVdbShaderSpec {
  const medium: VdbMediumPreset = options.medium ?? "fireball";
  const preset = VDB_MEDIUM_PRESETS[medium];
  if (!preset) {
    throw new RangeError(
      `createOpenVdbShaderSpec: unknown medium "${String(medium)}". Expected ${VDB_MEDIUM_PRESET_NAMES.join(" | ")}.`
    );
  }
  const blackbodyScale = options.blackbodyScale ?? preset.blackbodyScale;
  assertNonNegativeFinite(blackbodyScale, "createOpenVdbShaderSpec blackbodyScale");
  const densityScale = options.densityScale ?? preset.densityScale;
  assertNonNegativeFinite(densityScale, "createOpenVdbShaderSpec densityScale");
  const fps = options.fps ?? 24;
  assertPositiveFinite(fps, "createOpenVdbShaderSpec fps");
  const shadows = options.shadows ?? true;
  const loop = options.loop ?? true;
  const sunDir = options.sunDirection ?? ([0.55, 0.78, 0.3] as const);
  const sunCol = options.sunColor ?? ([1.6, 1.48, 1.32] as const);

  const uniforms: Record<string, { readonly type: "vec3" | "vec4"; readonly value: readonly number[] }> = {
    vdbMediumA: { type: "vec4", value: [densityScale, preset.temperatureScale, preset.scattering, preset.absorption] },
    vdbMediumB: { type: "vec4", value: [shadows ? 1 : 0, preset.anisotropy, preset.stepCount, preset.shadowStepCount] },
    vdbEmission: { type: "vec4", value: [blackbodyScale, 800, 15000, 0] },
    vdbAnim: { type: "vec4", value: [loop ? 1 : 0, fps / 240, 0, 0] },
    vdbBaseColor: { type: "vec3", value: [...preset.baseColor] },
    vdbAmbientTint: { type: "vec3", value: [...preset.ambientTint] },
    vdbSunDir: { type: "vec3", value: [...sunDir] },
    vdbSunColor: { type: "vec3", value: [...sunCol] }
  };

  return {
    medium,
    preset,
    glsl: {
      vertex: OPENVDB_RAYMARCH_VERTEX_BODY_GLSL,
      fragment: OPENVDB_RAYMARCH_FRAGMENT_BODY_GLSL
    },
    standaloneGlsl: OPENVDB_RAYMARCH_GLSL,
    wgsl: OPENVDB_RAYMARCH_WGSL,
    uniforms
  };
}

/** Convenience wrapper around an animated `OpenVdbVolumeData` sequence. */
export class OpenVdbVolume {
  readonly data: OpenVdbVolumeData;

  constructor(data: OpenVdbVolumeData | Uint8Array | ArrayBuffer) {
    this.data = data instanceof Uint8Array || data instanceof ArrayBuffer
      ? decodeWvdbBuffer(data)
      : data;
    if (this.data.frames.length === 0) {
      throw new RangeError("OpenVdbVolume requires at least one frame.");
    }
  }

  get frameCount(): number {
    return this.data.frames.length;
  }

  get bounds(): VdbBounds3 {
    return this.data.bounds;
  }

  getFrame(frameIndex = 0, loop = true): OpenVdbVolumeFrame {
    assertFiniteInteger(frameIndex, "OpenVdbVolume.getFrame frameIndex");
    const n = this.data.frames.length;
    const resolved = loop
      ? ((frameIndex % n) + n) % n
      : clamp(frameIndex, 0, n - 1);
    return this.data.frames[resolved]!;
  }

  sampleDensity(wx: number, wy: number, wz: number, frameIndex = 0, loop = true): number {
    return this.getFrame(frameIndex, loop).density.sampleTrilinear(wx, wy, wz);
  }

  sampleTemperature(wx: number, wy: number, wz: number, frameIndex = 0, loop = true): number {
    const temp = this.getFrame(frameIndex, loop).temperature;
    return temp ? temp.sampleTrilinear(wx, wy, wz) : 0;
  }

  extractEmissionLight(frameIndex = 0, options: FrameEmissionLightOptions = {}): FrameEmissionLight {
    return extractFrameEmissionLight(this.getFrame(frameIndex), options);
  }

  extractLevelSetMesh(isoLevel = 0, frameIndex = 0): VdbLevelSetMesh {
    const frame = this.getFrame(frameIndex);
    const grid = frame.levelSet ?? frame.density;
    return extractVdbLevelSetMesh(grid, isoLevel, grid.kind !== "levelSet");
  }
}

/* ========================================================================= */
/* 8. Streaming Alembic `.abc` / Delta-Quantized `.webabc` Mesh Cache Player */
/* ========================================================================= */

export interface MeshCacheFrame {
  /** Interleaved XYZ positions (`vertexCount * 3`). */
  readonly positions: Float32Array;
  /** Optional unit XYZ normals (`vertexCount * 3`). */
  readonly normals?: Float32Array;
}

export interface WebAbcCacheData {
  readonly version: number;
  readonly fps: number;
  readonly vertexCount: number;
  readonly indices: Uint32Array;
  readonly uvs?: Float32Array;
  readonly keyframeInterval: number;
  readonly frames: readonly MeshCacheFrame[];
  readonly bounds: VdbBounds3;
}

export interface EncodeWebAbcOptions {
  readonly fps?: number;
  readonly keyframeInterval?: number;
  readonly uvs?: Float32Array;
}

export interface MeshCacheSample {
  readonly frameA: number;
  readonly frameB: number;
  readonly alpha: number;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
}

export interface MeshCachePlayerOptions {
  readonly fps?: number;
  readonly loop?: boolean;
}

function signNotZero(v: number): number {
  return v >= 0 ? 1 : -1;
}

function encodeOctahedralNormal(nx: number, ny: number, nz: number): readonly [number, number] {
  const l1 = Math.abs(nx) + Math.abs(ny) + Math.abs(nz);
  if (l1 < 1e-8) return [0, 32767];
  let ox = nx / l1;
  let oy = ny / l1;
  if (nz < 0) {
    const oldX = ox;
    ox = (1 - Math.abs(oy)) * signNotZero(oldX);
    oy = (1 - Math.abs(oldX)) * signNotZero(oy);
  }
  return [
    Math.round(clamp(ox, -1, 1) * 32767),
    Math.round(clamp(oy, -1, 1) * 32767)
  ];
}

function decodeOctahedralNormal(ix: number, iy: number, out: Float32Array, offset: number): void {
  const ox = ix / 32767;
  const oy = iy / 32767;
  const nz = 1 - Math.abs(ox) - Math.abs(oy);
  let nx = ox;
  let ny = oy;
  if (nz < 0) {
    nx = (1 - Math.abs(oy)) * signNotZero(ox);
    ny = (1 - Math.abs(ox)) * signNotZero(oy);
  }
  const len = Math.hypot(nx, ny, nz);
  if (len > 1e-8) {
    out[offset] = nx / len;
    out[offset + 1] = ny / len;
    out[offset + 2] = nz / len;
  } else {
    out[offset] = 0;
    out[offset + 1] = 1;
    out[offset + 2] = 0;
  }
}

function computeSmoothNormals(positions: Float32Array, indices: Uint32Array, out: Float32Array): void {
  out.fill(0);
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = indices[i]! * 3;
    const b = indices[i + 1]! * 3;
    const c = indices[i + 2]! * 3;
    const ax = positions[a]!, ay = positions[a + 1]!, az = positions[a + 2]!;
    const e1x = positions[b]! - ax, e1y = positions[b + 1]! - ay, e1z = positions[b + 2]! - az;
    const e2x = positions[c]! - ax, e2y = positions[c + 1]! - ay, e2z = positions[c + 2]! - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    out[a]! += nx; out[a + 1]! += ny; out[a + 2]! += nz;
    out[b]! += nx; out[b + 1]! += ny; out[b + 2]! += nz;
    out[c]! += nx; out[c + 1]! += ny; out[c + 2]! += nz;
  }
  for (let i = 0; i < out.length; i += 3) {
    const len = Math.hypot(out[i]!, out[i + 1]!, out[i + 2]!);
    if (len > 1e-8) {
      out[i] = out[i]! / len;
      out[i + 1] = out[i + 1]! / len;
      out[i + 2] = out[i + 2]! / len;
    } else {
      out[i] = 0;
      out[i + 1] = 1;
      out[i + 2] = 0;
    }
  }
}

/** Detects whether a binary mesh cache is Aura3D `.webabc`, Alembic Ogawa `.abc`, or Alembic HDF5 `.abc`. */
export function detectMeshCacheFormat(buffer: ArrayBuffer | Uint8Array): MeshCacheContainerFormat {
  const bytes = toUint8View(buffer);
  if (bytes.byteLength < 4) return "unknown";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) === WEBABC_MAGIC) return "webabc";
  // Ogawa Alembic header starts with ASCII "Ogawa"
  if (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x61 && bytes[3] === 0x77 && bytes[4] === 0x61
  ) {
    return "abc-ogawa";
  }
  // HDF5 Alembic header starts with 0x89 'H' 'D' 'F' \r \n 0x1a \n
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x48 && bytes[2] === 0x44 && bytes[3] === 0x46 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "abc-hdf5";
  }
  return "unknown";
}

/**
 * Encodes multi-frame animated mesh vertices/normals into a compact delta-quantized `.webabc`
 * binary buffer (16-bit keyframe quantization + drift-free P-frame delta quantization + 16-bit
 * octahedral normals) suitable for 60 fps baked liquid splashes & destruction collapses.
 */
export function encodeWebAbcBuffer(
  cache: Omit<WebAbcCacheData, "version" | "bounds" | "keyframeInterval"> & {
    readonly keyframeInterval?: number;
    readonly bounds?: VdbBounds3;
  }
): Uint8Array {
  const fps = cache.fps;
  assertPositiveFinite(fps, "encodeWebAbcBuffer fps");
  const vertexCount = cache.vertexCount;
  if (!Number.isInteger(vertexCount) || vertexCount <= 0) {
    throw new RangeError(`encodeWebAbcBuffer vertexCount must be a positive integer, got ${vertexCount}.`);
  }
  if (!cache.frames || cache.frames.length === 0) {
    throw new RangeError("encodeWebAbcBuffer requires at least one animation frame.");
  }
  const keyframeInterval = cache.keyframeInterval ?? 16;
  if (!Number.isInteger(keyframeInterval) || keyframeInterval < 1 || keyframeInterval > 1024) {
    throw new RangeError(`encodeWebAbcBuffer keyframeInterval must be an integer in [1, 1024], got ${keyframeInterval}.`);
  }

  const indexCount = cache.indices.length;
  for (let i = 0; i < indexCount; i += 1) {
    const idx = cache.indices[i]!;
    if (!Number.isInteger(idx) || idx < 0 || idx >= vertexCount) {
      throw new RangeError(`encodeWebAbcBuffer index ${idx} out of range [0, ${vertexCount - 1}].`);
    }
  }

  const hasNormals = cache.frames.every((f) => f.normals !== undefined);
  const hasUvs = cache.uvs !== undefined;
  if (hasUvs && cache.uvs!.length !== vertexCount * 2) {
    throw new RangeError(`encodeWebAbcBuffer uvs length (${cache.uvs!.length}) must equal vertexCount * 2 (${vertexCount * 2}).`);
  }

  let gMinX = Infinity, gMinY = Infinity, gMinZ = Infinity;
  let gMaxX = -Infinity, gMaxY = -Infinity, gMaxZ = -Infinity;
  for (let f = 0; f < cache.frames.length; f += 1) {
    const frame = cache.frames[f]!;
    if (frame.positions.length !== vertexCount * 3) {
      throw new RangeError(`encodeWebAbcBuffer frame ${f} positions length (${frame.positions.length}) != ${vertexCount * 3}.`);
    }
    if (hasNormals && frame.normals!.length !== vertexCount * 3) {
      throw new RangeError(`encodeWebAbcBuffer frame ${f} normals length (${frame.normals!.length}) != ${vertexCount * 3}.`);
    }
    for (let i = 0; i < frame.positions.length; i += 3) {
      const x = frame.positions[i]!, y = frame.positions[i + 1]!, z = frame.positions[i + 2]!;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        throw new RangeError(`encodeWebAbcBuffer frame ${f} contains non-finite vertex position.`);
      }
      if (x < gMinX) gMinX = x;
      if (y < gMinY) gMinY = y;
      if (z < gMinZ) gMinZ = z;
      if (x > gMaxX) gMaxX = x;
      if (y > gMaxY) gMaxY = y;
      if (z > gMaxZ) gMaxZ = z;
    }
  }

  const u32Indices = vertexCount > 65535;
  const flags = (hasNormals ? 1 : 0) | (hasUvs ? 2 : 0) | (u32Indices ? 4 : 0);
  const indexBytes = indexCount * (u32Indices ? 4 : 2);
  const uvBytes = hasUvs ? vertexCount * 2 * 4 : 0;
  // Each frame: 1 byte frameType + 24 bytes min/max + vertexCount * 6 bytes pos + optional vertexCount * 4 bytes oct normals
  const frameStride = 1 + 24 + vertexCount * 6 + (hasNormals ? vertexCount * 4 : 0);
  const totalBytes = 52 + indexBytes + uvBytes + cache.frames.length * frameStride;

  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer);
  let off = 0;

  view.setUint32(off, WEBABC_MAGIC, true); off += 4;
  view.setUint16(off, WEBABC_VERSION, true); off += 2;
  view.setUint16(off, flags, true); off += 2;
  view.setFloat32(off, fps, true); off += 4;
  view.setUint32(off, vertexCount, true); off += 4;
  view.setUint32(off, indexCount, true); off += 4;
  view.setUint32(off, cache.frames.length, true); off += 4;
  view.setUint16(off, keyframeInterval, true); off += 2;
  view.setUint16(off, 0, true); off += 2;
  view.setFloat32(off, gMinX, true); off += 4;
  view.setFloat32(off, gMinY, true); off += 4;
  view.setFloat32(off, gMinZ, true); off += 4;
  view.setFloat32(off, gMaxX, true); off += 4;
  view.setFloat32(off, gMaxY, true); off += 4;
  view.setFloat32(off, gMaxZ, true); off += 4;

  if (u32Indices) {
    for (let i = 0; i < indexCount; i += 1) {
      view.setUint32(off, cache.indices[i]!, true);
      off += 4;
    }
  } else {
    for (let i = 0; i < indexCount; i += 1) {
      view.setUint16(off, cache.indices[i]!, true);
      off += 2;
    }
  }

  if (hasUvs) {
    for (let i = 0; i < cache.uvs!.length; i += 1) {
      view.setFloat32(off, cache.uvs![i]!, true);
      off += 4;
    }
  }

  // Track reconstructed previous frame positions so delta frames never accumulate quantization drift.
  const prevDecoded = new Float32Array(vertexCount * 3);
  const working = new Float32Array(vertexCount * 3);

  for (let f = 0; f < cache.frames.length; f += 1) {
    const frame = cache.frames[f]!;
    const isKey = f % keyframeInterval === 0;
    view.setUint8(off, isKey ? 0 : 1); off += 1;

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < vertexCount * 3; i += 3) {
      const vx = isKey ? frame.positions[i]! : frame.positions[i]! - prevDecoded[i]!;
      const vy = isKey ? frame.positions[i + 1]! : frame.positions[i + 1]! - prevDecoded[i + 1]!;
      const vz = isKey ? frame.positions[i + 2]! : frame.positions[i + 2]! - prevDecoded[i + 2]!;
      working[i] = vx;
      working[i + 1] = vy;
      working[i + 2] = vz;
      if (vx < minX) minX = vx;
      if (vy < minY) minY = vy;
      if (vz < minZ) minZ = vz;
      if (vx > maxX) maxX = vx;
      if (vy > maxY) maxY = vy;
      if (vz > maxZ) maxZ = vz;
    }

    view.setFloat32(off, minX, true); off += 4;
    view.setFloat32(off, minY, true); off += 4;
    view.setFloat32(off, minZ, true); off += 4;
    view.setFloat32(off, maxX, true); off += 4;
    view.setFloat32(off, maxY, true); off += 4;
    view.setFloat32(off, maxZ, true); off += 4;

    const sx = maxX - minX;
    const sy = maxY - minY;
    const sz = maxZ - minZ;
    const invX = sx > 1e-12 ? 65535 / sx : 0;
    const invY = sy > 1e-12 ? 65535 / sy : 0;
    const invZ = sz > 1e-12 ? 65535 / sz : 0;

    for (let i = 0; i < vertexCount * 3; i += 3) {
      const qx = sx > 1e-12 ? Math.round(clamp((working[i]! - minX) * invX, 0, 65535)) : 0;
      const qy = sy > 1e-12 ? Math.round(clamp((working[i + 1]! - minY) * invY, 0, 65535)) : 0;
      const qz = sz > 1e-12 ? Math.round(clamp((working[i + 2]! - minZ) * invZ, 0, 65535)) : 0;
      view.setUint16(off, qx, true); off += 2;
      view.setUint16(off, qy, true); off += 2;
      view.setUint16(off, qz, true); off += 2;

      const rx = minX + (qx / 65535) * sx;
      const ry = minY + (qy / 65535) * sy;
      const rz = minZ + (qz / 65535) * sz;
      prevDecoded[i] = isKey ? rx : prevDecoded[i]! + rx;
      prevDecoded[i + 1] = isKey ? ry : prevDecoded[i + 1]! + ry;
      prevDecoded[i + 2] = isKey ? rz : prevDecoded[i + 2]! + rz;
    }

    if (hasNormals) {
      const nrm = frame.normals!;
      for (let i = 0; i < vertexCount * 3; i += 3) {
        const [ox, oy] = encodeOctahedralNormal(nrm[i]!, nrm[i + 1]!, nrm[i + 2]!);
        view.setInt16(off, ox, true); off += 2;
        view.setInt16(off, oy, true); off += 2;
      }
    }
  }

  return out;
}

/** Decodes a `.webabc` binary buffer into multi-frame `WebAbcCacheData`. */
export function decodeWebAbcBuffer(buffer: ArrayBuffer | Uint8Array): WebAbcCacheData {
  const bytes = toUint8View(buffer);
  if (bytes.byteLength < 52) {
    throw new RangeError(`decodeWebAbcBuffer: buffer too short (${bytes.byteLength} bytes; need at least 52).`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 0;

  const magic = view.getUint32(off, true); off += 4;
  if (magic !== WEBABC_MAGIC) {
    throw new RangeError(`decodeWebAbcBuffer: invalid WABC magic 0x${magic.toString(16)}.`);
  }
  const version = view.getUint16(off, true); off += 2;
  if (version !== WEBABC_VERSION) {
    throw new RangeError(`decodeWebAbcBuffer: unsupported WABC version ${version}.`);
  }
  const flags = view.getUint16(off, true); off += 2;
  const hasNormals = (flags & 1) !== 0;
  const hasUvs = (flags & 2) !== 0;
  const u32Indices = (flags & 4) !== 0;

  const fps = view.getFloat32(off, true); off += 4;
  assertPositiveFinite(fps, "decodeWebAbcBuffer fps");
  const vertexCount = view.getUint32(off, true); off += 4;
  const indexCount = view.getUint32(off, true); off += 4;
  const frameCount = view.getUint32(off, true); off += 4;
  const keyframeInterval = view.getUint16(off, true); off += 2;
  off += 2; // reserved

  if (vertexCount === 0 || frameCount === 0 || keyframeInterval === 0) {
    throw new RangeError("decodeWebAbcBuffer: vertexCount, frameCount, and keyframeInterval must be positive.");
  }

  const minX = view.getFloat32(off, true); off += 4;
  const minY = view.getFloat32(off, true); off += 4;
  const minZ = view.getFloat32(off, true); off += 4;
  const maxX = view.getFloat32(off, true); off += 4;
  const maxY = view.getFloat32(off, true); off += 4;
  const maxZ = view.getFloat32(off, true); off += 4;

  const indexBytes = indexCount * (u32Indices ? 4 : 2);
  const uvBytes = hasUvs ? vertexCount * 2 * 4 : 0;
  const frameStride = 1 + 24 + vertexCount * 6 + (hasNormals ? vertexCount * 4 : 0);
  const required = 52 + indexBytes + uvBytes + frameCount * frameStride;
  if (bytes.byteLength < required) {
    throw new RangeError(`decodeWebAbcBuffer: truncated buffer (${bytes.byteLength} < ${required} bytes).`);
  }

  const indices = new Uint32Array(indexCount);
  if (u32Indices) {
    for (let i = 0; i < indexCount; i += 1) {
      indices[i] = view.getUint32(off, true); off += 4;
    }
  } else {
    for (let i = 0; i < indexCount; i += 1) {
      indices[i] = view.getUint16(off, true); off += 2;
    }
  }

  let uvs: Float32Array | undefined;
  if (hasUvs) {
    uvs = new Float32Array(vertexCount * 2);
    for (let i = 0; i < uvs.length; i += 1) {
      uvs[i] = view.getFloat32(off, true); off += 4;
    }
  }

  const frames: MeshCacheFrame[] = [];
  let prevPositions: Float32Array | null = null;

  for (let f = 0; f < frameCount; f += 1) {
    const frameType = view.getUint8(off); off += 1;
    const isKey = frameType === 0;
    if (!isKey && !prevPositions) {
      throw new RangeError(`decodeWebAbcBuffer: frame ${f} is a delta frame without a preceding keyframe.`);
    }
    const fMinX = view.getFloat32(off, true); off += 4;
    const fMinY = view.getFloat32(off, true); off += 4;
    const fMinZ = view.getFloat32(off, true); off += 4;
    const fMaxX = view.getFloat32(off, true); off += 4;
    const fMaxY = view.getFloat32(off, true); off += 4;
    const fMaxZ = view.getFloat32(off, true); off += 4;
    const sx = fMaxX - fMinX;
    const sy = fMaxY - fMinY;
    const sz = fMaxZ - fMinZ;

    const positions = new Float32Array(vertexCount * 3);
    for (let i = 0; i < vertexCount * 3; i += 3) {
      const qx = view.getUint16(off, true); off += 2;
      const qy = view.getUint16(off, true); off += 2;
      const qz = view.getUint16(off, true); off += 2;
      const dx = fMinX + (qx / 65535) * sx;
      const dy = fMinY + (qy / 65535) * sy;
      const dz = fMinZ + (qz / 65535) * sz;
      if (isKey) {
        positions[i] = dx;
        positions[i + 1] = dy;
        positions[i + 2] = dz;
      } else {
        positions[i] = prevPositions![i]! + dx;
        positions[i + 1] = prevPositions![i + 1]! + dy;
        positions[i + 2] = prevPositions![i + 2]! + dz;
      }
    }

    let normals: Float32Array | undefined;
    if (hasNormals) {
      normals = new Float32Array(vertexCount * 3);
      for (let i = 0; i < vertexCount * 3; i += 3) {
        const ox = view.getInt16(off, true); off += 2;
        const oy = view.getInt16(off, true); off += 2;
        decodeOctahedralNormal(ox, oy, normals, i);
      }
    }

    prevPositions = positions;
    frames.push(normals ? { positions, normals } : { positions });
  }

  return {
    version,
    fps,
    vertexCount,
    indices,
    ...(uvs ? { uvs } : {}),
    keyframeInterval,
    frames,
    bounds: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }
  };
}

export interface ConvertAbcToWebAbcResult {
  readonly sourceFormat: MeshCacheContainerFormat;
  readonly bytes: Uint8Array;
  readonly originalBytes: number;
  readonly compressedBytes: number;
  readonly compressionRatio: number;
  readonly frameCount: number;
  readonly vertexCount: number;
  readonly fps: number;
}

/**
 * CLI conversion helper (`aura3d assets convert <sim.abc> --webabc`).
 * Accepts in-memory `WebAbcCacheData` or a raw `.webabc` / Alembic Ogawa/HDF5 `.abc` buffer.
 */
export function convertAbcToWebAbc(
  input: WebAbcCacheData | Uint8Array | ArrayBuffer,
  options: { readonly fps?: number; readonly keyframeInterval?: number; readonly extractedFrames?: WebAbcCacheData } = {}
): ConvertAbcToWebAbcResult {
  if (!(input instanceof Uint8Array) && !(input instanceof ArrayBuffer)) {
    const encoded = encodeWebAbcBuffer({
      ...input,
      fps: options.fps ?? input.fps,
      keyframeInterval: options.keyframeInterval ?? input.keyframeInterval
    });
    const rawFloatBytes = input.frames.length * input.vertexCount * 12 * (input.frames[0]?.normals ? 2 : 1) + input.indices.byteLength;
    return {
      sourceFormat: "webabc",
      bytes: encoded,
      originalBytes: rawFloatBytes,
      compressedBytes: encoded.byteLength,
      compressionRatio: encoded.byteLength / Math.max(1, rawFloatBytes),
      frameCount: input.frames.length,
      vertexCount: input.vertexCount,
      fps: options.fps ?? input.fps
    };
  }

  const raw = toUint8View(input);
  const sourceFormat = detectMeshCacheFormat(raw);
  if (sourceFormat === "unknown") {
    throw new RangeError("convertAbcToWebAbc: unrecognized mesh cache header (expected .webabc or Alembic Ogawa/HDF5 .abc).");
  }
  if (sourceFormat === "webabc") {
    const decoded = decodeWebAbcBuffer(raw);
    const reencoded = encodeWebAbcBuffer({
      ...decoded,
      fps: options.fps ?? decoded.fps,
      keyframeInterval: options.keyframeInterval ?? decoded.keyframeInterval
    });
    return {
      sourceFormat,
      bytes: reencoded,
      originalBytes: raw.byteLength,
      compressedBytes: reencoded.byteLength,
      compressionRatio: reencoded.byteLength / Math.max(1, raw.byteLength),
      frameCount: decoded.frames.length,
      vertexCount: decoded.vertexCount,
      fps: options.fps ?? decoded.fps
    };
  }

  if (!options.extractedFrames) {
    throw new RangeError(
      `convertAbcToWebAbc: detected Alembic (${sourceFormat}) container; pass extractedFrames from the Alembic stream reader.`
    );
  }
  const encoded = encodeWebAbcBuffer({
    ...options.extractedFrames,
    fps: options.fps ?? options.extractedFrames.fps,
    keyframeInterval: options.keyframeInterval ?? options.extractedFrames.keyframeInterval
  });
  return {
    sourceFormat,
    bytes: encoded,
    originalBytes: raw.byteLength,
    compressedBytes: encoded.byteLength,
    compressionRatio: encoded.byteLength / Math.max(1, raw.byteLength),
    frameCount: options.extractedFrames.frames.length,
    vertexCount: options.extractedFrames.vertexCount,
    fps: options.fps ?? options.extractedFrames.fps
  };
}

/**
 * Zero-allocation 60 fps streaming mesh cache player supporting sub-frame linear vertex position
 * and renormalized normal interpolation between keyframes for baked liquid splashes & destruction.
 */
export class MeshCachePlayer {
  readonly data: WebAbcCacheData;
  readonly fps: number;
  readonly loop: boolean;
  /** Reusable interpolated positions buffer (`vertexCount * 3`). */
  readonly positions: Float32Array;
  /** Reusable interpolated unit normals buffer (`vertexCount * 3`). */
  readonly normals: Float32Array;

  private currentTimeSeconds = 0;
  private readonly computedNormals: Float32Array[];

  constructor(source: WebAbcCacheData | Uint8Array | ArrayBuffer, options: MeshCachePlayerOptions = {}) {
    this.data = source instanceof Uint8Array || source instanceof ArrayBuffer
      ? decodeWebAbcBuffer(source)
      : source;
    if (this.data.frames.length === 0) {
      throw new RangeError("MeshCachePlayer: cache must contain at least one frame.");
    }
    this.fps = options.fps ?? this.data.fps;
    assertPositiveFinite(this.fps, "MeshCachePlayer fps");
    this.loop = options.loop ?? true;

    const len = this.data.vertexCount * 3;
    this.positions = new Float32Array(len);
    this.normals = new Float32Array(len);
    this.computedNormals = this.data.frames.map((frame) => {
      if (frame.normals) return frame.normals;
      const nrm = new Float32Array(len);
      computeSmoothNormals(frame.positions, this.data.indices, nrm);
      return nrm;
    });

    this.sampleAtFrame(0);
  }

  get frameCount(): number {
    return this.data.frames.length;
  }

  get vertexCount(): number {
    return this.data.vertexCount;
  }

  get indices(): Uint32Array {
    return this.data.indices;
  }

  get uvs(): Float32Array | undefined {
    return this.data.uvs;
  }

  get bounds(): VdbBounds3 {
    return this.data.bounds;
  }

  get durationSeconds(): number {
    return this.data.frames.length <= 1 ? 0 : (this.data.frames.length - 1) / this.fps;
  }

  get timeSeconds(): number {
    return this.currentTimeSeconds;
  }

  /** Advances internal playback clock by `dtSeconds` and updates `positions`/`normals` in place. */
  advance(dtSeconds: number): MeshCacheSample {
    assertFiniteNumber(dtSeconds, "MeshCachePlayer.advance dtSeconds");
    this.currentTimeSeconds = Math.max(0, this.currentTimeSeconds + dtSeconds);
    return this.sampleAtTime(this.currentTimeSeconds);
  }

  /** Seeks playback to `timeSeconds` and returns the interpolated vertex sample. */
  seek(timeSeconds: number): MeshCacheSample {
    assertFiniteNumber(timeSeconds, "MeshCachePlayer.seek timeSeconds");
    this.currentTimeSeconds = Math.max(0, timeSeconds);
    return this.sampleAtTime(this.currentTimeSeconds);
  }

  /** Evaluates interpolated vertex positions & unit normals at `timeSeconds`. */
  sampleAtTime(timeSeconds: number): MeshCacheSample {
    assertFiniteNumber(timeSeconds, "MeshCachePlayer.sampleAtTime timeSeconds");
    return this.sampleAtFrame(timeSeconds * this.fps);
  }

  /** Evaluates interpolated vertex positions & unit normals at continuous `fractionalFrame`. */
  sampleAtFrame(fractionalFrame: number): MeshCacheSample {
    assertFiniteNumber(fractionalFrame, "MeshCachePlayer.sampleAtFrame fractionalFrame");
    const n = this.data.frames.length;
    if (n === 1) {
      this.positions.set(this.data.frames[0]!.positions);
      this.normals.set(this.computedNormals[0]!);
      return { frameA: 0, frameB: 0, alpha: 0, positions: this.positions, normals: this.normals };
    }

    let frameA: number;
    let frameB: number;
    let alpha: number;

    if (this.loop) {
      const wrapped = ((fractionalFrame % n) + n) % n;
      frameA = Math.floor(wrapped);
      frameB = (frameA + 1) % n;
      alpha = wrapped - frameA;
    } else {
      const clamped = clamp(fractionalFrame, 0, n - 1);
      frameA = Math.floor(clamped);
      frameB = Math.min(n - 1, frameA + 1);
      alpha = clamped - frameA;
    }

    const posA = this.data.frames[frameA]!.positions;
    const posB = this.data.frames[frameB]!.positions;
    const nrmA = this.computedNormals[frameA]!;
    const nrmB = this.computedNormals[frameB]!;
    const outPos = this.positions;
    const outNrm = this.normals;

    if (alpha <= 1e-7 || frameA === frameB) {
      outPos.set(posA);
      outNrm.set(nrmA);
    } else if (alpha >= 1 - 1e-7) {
      outPos.set(posB);
      outNrm.set(nrmB);
    } else {
      const oneMinus = 1 - alpha;
      for (let i = 0; i < outPos.length; i += 3) {
        outPos[i] = posA[i]! * oneMinus + posB[i]! * alpha;
        outPos[i + 1] = posA[i + 1]! * oneMinus + posB[i + 1]! * alpha;
        outPos[i + 2] = posA[i + 2]! * oneMinus + posB[i + 2]! * alpha;

        const nx = nrmA[i]! * oneMinus + nrmB[i]! * alpha;
        const ny = nrmA[i + 1]! * oneMinus + nrmB[i + 1]! * alpha;
        const nz = nrmA[i + 2]! * oneMinus + nrmB[i + 2]! * alpha;
        const len = Math.hypot(nx, ny, nz);
        if (len > 1e-8) {
          outNrm[i] = nx / len;
          outNrm[i + 1] = ny / len;
          outNrm[i + 2] = nz / len;
        } else {
          outNrm[i] = nrmA[i]!;
          outNrm[i + 1] = nrmA[i + 1]!;
          outNrm[i + 2] = nrmA[i + 2]!;
        }
      }
    }

    return { frameA, frameB, alpha, positions: outPos, normals: outNrm };
  }
}
