/**
 * Aura3D 6.4.0 — Roof-Occluded GPU Rain & Multi-Pass Camera-Lens Raindrop Refraction (WP-08).
 *
 * Dual WebGPU (WGSL compute/vertex/fragment) + WebGL2 (GLSL ES 3.00) weather systems with
 * zero top-level side effects and zero Three.js dependencies:
 *
 * 1. `OccludedRainField`:
 *    - Top-down orthographic world-Y heightmap capturing roofs, bridges, overhangs, and vehicles.
 *    - Deterministic seeded wind-slanted raindrop trajectories that physically terminate at
 *      roof/canopy height (blocking streaks & ground splash rings underneath covered spaces).
 *    - Expanding 32-slot GPU splash-ring buffer + WGSL compute update kernel + dual raster shaders.
 *
 * 2. `LensRainPass`:
 *    - Multi-pass camera-lens precipitation post effect:
 *      (a) Wipeable condensation mist/fog coat (`64×64` dynamic mask cleared by sliding drops or wipers).
 *      (b) Sliding, volume-conserving merging spherical-cap raindrops (`R = cbrt(R1^3 + R2^3)`)
 *          with Snell dome refraction, subtle chromatic fringe, and cleared wake trails.
 */

import type { PortableShaderBinding } from "../../RenderDevice.js";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "../../webgpu/ProjectionClip.js";

export const OCCLUDED_RAIN_DEFAULT_COUNT = 8_192;
export const OCCLUDED_RAIN_MAX_COUNT = 262_144;
export const OCCLUDED_RAIN_DEFAULT_HEIGHTMAP_SIZE = 256;
export const OCCLUDED_RAIN_MAX_SPLASH_RIPPLES = 32;

export const LENS_RAIN_DEFAULT_DROPLETS = 48;
export const LENS_RAIN_MAX_DROPLETS = 96;
export const LENS_RAIN_MIST_RESOLUTION = 64;

export type WeatherVec2 = readonly [number, number];
export type WeatherVec3 = readonly [number, number, number];

export interface WeatherDualShaderStages {
  readonly vertex: string;
  readonly fragment: string;
}

// ============================================================================
// Shared deterministic math & seeded PRNG helpers (zero Math.random)
// ============================================================================

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function assertFiniteNumber(value: number, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number`);
  }
  return value;
}

function assertNumberInRange(value: number, min: number, max: number, name: string): number {
  assertFiniteNumber(value, name);
  if (value < min || value > max) {
    throw new RangeError(`${name} must be in [${min}, ${max}], received ${value}`);
  }
  return value;
}

function assertIntegerInRange(value: number, min: number, max: number, name: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer in [${min}, ${max}], received ${value}`);
  }
  return value;
}

function assertVec2(v: WeatherVec2, name: string): readonly [number, number] {
  if (!Array.isArray(v) || v.length !== 2 || !Number.isFinite(v[0]) || !Number.isFinite(v[1])) {
    throw new RangeError(`${name} must be a 2-tuple of finite numbers`);
  }
  return [v[0], v[1]];
}

function assertVec3(v: WeatherVec3, name: string): readonly [number, number, number] {
  if (
    !Array.isArray(v) ||
    v.length !== 3 ||
    !Number.isFinite(v[0]) ||
    !Number.isFinite(v[1]) ||
    !Number.isFinite(v[2])
  ) {
    throw new RangeError(`${name} must be a 3-tuple of finite numbers`);
  }
  return [v[0], v[1], v[2]];
}

/** Deterministic SplitMix32 hash -> [0, 1). */
function seededUnit(seed: number, salt: number): number {
  let h = (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) + Math.imul(salt + 1, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function makePrng(seed: number): () => number {
  let state = (seed >>> 0) || 0x6d2b79f5;
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ============================================================================
// 1. OccludedRainField — Top-Down Ortho Heightmap Roof-Occluded GPU Rain
// ============================================================================

export interface RoofOccluderBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  /** World-space Y height of the top surface of this roof/overhang/bridge/car. */
  readonly roofY: number;
  /** Optional underside Y clearance for diagnostic queries (default `groundY`). */
  readonly floorY?: number;
}

export interface RoofOccluderDisc {
  readonly centerX: number;
  readonly centerZ: number;
  readonly radius: number;
  /** World-space Y height of the circular canopy/umbrella roof. */
  readonly roofY: number;
  readonly floorY?: number;
}

export interface OccludedRainOptions {
  /** Enable roof/overhang orthographic heightmap occlusion (default `true`). */
  readonly occluded?: boolean;
  /** Number of simulated rain streaks (default `8192`, integer in `[64, 262144]`). */
  readonly count?: number;
  /** Square resolution of top-down orthographic world-Y height map (default `256`, `[16, 2048]`). */
  readonly heightMapSize?: number;
  /** World-space X/Z extent covered by the rain volume & ortho heightmap in metres (default `64`). */
  readonly worldExtent?: number;
  /** Initial volume centre X in world metres (default `0`). */
  readonly originX?: number;
  /** Initial volume centre Z in world metres (default `0`). */
  readonly originZ?: number;
  /** World-space Y ceiling where raindrops spawn (default `32`). */
  readonly ceilingY?: number;
  /** Baseline open-sky ground Y elevation (default `0`, must be `< ceilingY`). */
  readonly groundY?: number;
  /** Vertical terminal fall speed in m/s (default `18.5`). */
  readonly fallSpeed?: number;
  /** Wind velocity vector in m/s (default `[1.2, 0, 0.4]`). */
  readonly wind?: WeatherVec3;
  /** Spawn surface impact splashes (default `true`). */
  readonly splashes?: boolean;
  /** Emit expanding puddle splash rings in the 32-slot ring buffer (default `true`). */
  readonly ripples?: boolean;
  /** Deterministic PRNG seed (default `0x5241494e`). */
  readonly seed?: number;
}

export interface RaindropSample {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
  readonly length: number;
  readonly occluded: boolean;
  readonly roofHeight: number;
  readonly impactY: number;
  readonly splashTriggered: boolean;
}

export interface SplashRippleSlot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly birthTime: number;
  readonly maxRadius: number;
  readonly strength: number;
  readonly onRoof: boolean;
  readonly active: boolean;
}

export interface OccludedRainStepResult {
  readonly activeDrops: number;
  readonly occludedDrops: number;
  readonly openSkyDrops: number;
  readonly splashesTriggered: number;
  readonly activeRipples: number;
}

interface InternalRippleSlot {
  x: number;
  y: number;
  z: number;
  birthTime: number;
  maxRadius: number;
  strength: number;
  onRoof: boolean;
  active: boolean;
}

/**
 * Top-down orthographic world-Y heightmap occlusion & GPU rain simulation field.
 * Raindrops follow deterministic wind-slanted trajectories and stop physically
 * at the highest roof/bridge/car occluder directly above `(x, z)` so interior
 * floors and covered ground stay completely dry with zero spurious splashes.
 */
export class OccludedRainField {
  readonly occluded: boolean;
  readonly count: number;
  readonly heightMapSize: number;
  readonly worldExtent: number;
  readonly ceilingY: number;
  readonly groundY: number;
  readonly fallSpeed: number;
  readonly wind: readonly [number, number, number];
  readonly splashes: boolean;
  readonly ripples: boolean;
  readonly seed: number;

  /** Top-down orthographic world-Y occluder heightmap (`heightMapSize × heightMapSize`). */
  readonly heightMap: Float32Array;
  /**
   * RGBA8 uploadable heightmap texture:
   * - R, G: 16-bit normalized roof height in `[groundY, ceilingY]` (`R = hi`, `G = lo`)
   * - B: 255 if covered by roof/overhang above `groundY`, else 0
   * - A: 255 when open-sky ground splash is allowed, 0 when sheltered underneath roof
   */
  readonly heightMapPixels: Uint8Array;
  /** Raindrop world positions packed as `[x, y, z, length]` per drop. */
  readonly dropPositions: Float32Array;
  /** Per-drop horizontal drift speed & phase `[vx, vy, vz, phase]`. */
  readonly dropVelocities: Float32Array;
  /** `1` if drop column has an overhead roof occluder, else `0`. */
  readonly dropOccludedMask: Uint8Array;
  /** `1` if drop triggered a surface splash on the most recent `step()`. */
  readonly dropSplashFlags: Uint8Array;
  /** 32-slot packed splash ring buffer `[x, y, z, ageNorm]` (`32 × 4`). */
  readonly rippleData: Float32Array;
  /** `32 × 1` RGBA8 GPU ripple lookup texture `[u, v, ageNorm, radiusNorm]`. */
  readonly ripplePixels: Uint8Array;

  private _originX: number;
  private _originZ: number;
  private _timeSeconds = 0;
  private _dirty = true;
  private _revision = 0;
  private _rippleCursor = 0;
  private readonly rippleDurationSeconds = 0.72;
  private readonly rippleSlots: InternalRippleSlot[];
  private readonly uniformPack = new Float32Array(8);

  constructor(options: OccludedRainOptions = {}) {
    const count = assertIntegerInRange(
      options.count ?? OCCLUDED_RAIN_DEFAULT_COUNT,
      64,
      OCCLUDED_RAIN_MAX_COUNT,
      "OccludedRainField.count"
    );
    const heightMapSize = assertIntegerInRange(
      options.heightMapSize ?? OCCLUDED_RAIN_DEFAULT_HEIGHTMAP_SIZE,
      16,
      2048,
      "OccludedRainField.heightMapSize"
    );
    const worldExtent = assertFiniteNumber(options.worldExtent ?? 64, "OccludedRainField.worldExtent");
    if (worldExtent <= 0) {
      throw new RangeError("OccludedRainField.worldExtent must be positive");
    }
    const originX = assertFiniteNumber(options.originX ?? 0, "OccludedRainField.originX");
    const originZ = assertFiniteNumber(options.originZ ?? 0, "OccludedRainField.originZ");
    const ceilingY = assertFiniteNumber(options.ceilingY ?? 32, "OccludedRainField.ceilingY");
    const groundY = assertFiniteNumber(options.groundY ?? 0, "OccludedRainField.groundY");
    if (ceilingY <= groundY + 0.25) {
      throw new RangeError("OccludedRainField: ceilingY must be strictly greater than groundY + 0.25");
    }
    const fallSpeed = assertFiniteNumber(options.fallSpeed ?? 18.5, "OccludedRainField.fallSpeed");
    if (fallSpeed <= 0) {
      throw new RangeError("OccludedRainField.fallSpeed must be positive");
    }
    const wind = assertVec3(options.wind ?? [1.2, 0, 0.4], "OccludedRainField.wind");
    const seed = assertFiniteNumber(options.seed ?? 0x5241494e, "OccludedRainField.seed") >>> 0;

    this.occluded = options.occluded ?? true;
    this.count = count;
    this.heightMapSize = heightMapSize;
    this.worldExtent = worldExtent;
    this._originX = originX;
    this._originZ = originZ;
    this.ceilingY = ceilingY;
    this.groundY = groundY;
    this.fallSpeed = fallSpeed;
    this.wind = wind;
    this.splashes = options.splashes ?? true;
    this.ripples = options.ripples ?? true;
    this.seed = seed;

    const texelCount = heightMapSize * heightMapSize;
    this.heightMap = new Float32Array(texelCount);
    this.heightMapPixels = new Uint8Array(texelCount * 4);
    this.dropPositions = new Float32Array(count * 4);
    this.dropVelocities = new Float32Array(count * 4);
    this.dropOccludedMask = new Uint8Array(count);
    this.dropSplashFlags = new Uint8Array(count);
    this.rippleData = new Float32Array(OCCLUDED_RAIN_MAX_SPLASH_RIPPLES * 4);
    this.ripplePixels = new Uint8Array(OCCLUDED_RAIN_MAX_SPLASH_RIPPLES * 4);
    this.rippleSlots = Array.from({ length: OCCLUDED_RAIN_MAX_SPLASH_RIPPLES }, () => ({
      x: 0,
      y: groundY,
      z: 0,
      birthTime: -100,
      maxRadius: 0.35,
      strength: 0,
      onRoof: false,
      active: false
    }));

    this.clearOccluders(groundY);
    this.initializeDrops();
  }

  get originX(): number {
    return this._originX;
  }

  get originZ(): number {
    return this._originZ;
  }

  get timeSeconds(): number {
    return this._timeSeconds;
  }

  get revision(): number {
    return this._revision;
  }

  get dirty(): boolean {
    return this._dirty;
  }

  /** Converts world `(x, z)` into orthographic heightmap UV `[u, v]` in `[0, 1]`. */
  worldToHeightUv(worldX: number, worldZ: number): readonly [number, number] {
    const minX = this._originX - this.worldExtent * 0.5;
    const minZ = this._originZ - this.worldExtent * 0.5;
    return [(worldX - minX) / this.worldExtent, (worldZ - minZ) / this.worldExtent];
  }

  /** Clears all roof occluders back to flat open-sky ground elevation. */
  clearOccluders(baseGroundY = this.groundY): void {
    const gy = assertFiniteNumber(baseGroundY, "OccludedRainField.clearOccluders.baseGroundY");
    this.heightMap.fill(gy);
    this.syncHeightMapPixels();
  }

  /** Rasterizes an axis-aligned roof, bridge deck, overhang, or vehicle roof into the top-down ortho map. */
  registerBoxOccluder(box: RoofOccluderBox): void {
    const minX = assertFiniteNumber(box.minX, "RoofOccluderBox.minX");
    const maxX = assertFiniteNumber(box.maxX, "RoofOccluderBox.maxX");
    const minZ = assertFiniteNumber(box.minZ, "RoofOccluderBox.minZ");
    const maxZ = assertFiniteNumber(box.maxZ, "RoofOccluderBox.maxZ");
    const roofY = assertFiniteNumber(box.roofY, "RoofOccluderBox.roofY");
    if (minX > maxX || minZ > maxZ) {
      throw new RangeError("RoofOccluderBox: min bounds must not exceed max bounds");
    }

    const size = this.heightMapSize;
    const worldMinX = this._originX - this.worldExtent * 0.5;
    const worldMinZ = this._originZ - this.worldExtent * 0.5;
    const invSpan = size / this.worldExtent;

    const tx0 = Math.max(0, Math.floor((minX - worldMinX) * invSpan));
    const tx1 = Math.min(size - 1, Math.ceil((maxX - worldMinX) * invSpan));
    const tz0 = Math.max(0, Math.floor((minZ - worldMinZ) * invSpan));
    const tz1 = Math.min(size - 1, Math.ceil((maxZ - worldMinZ) * invSpan));
    if (tx0 > tx1 || tz0 > tz1) return;

    const clampedRoofY = clamp(roofY, this.groundY, this.ceilingY);
    for (let tz = tz0; tz <= tz1; tz += 1) {
      const wz = worldMinZ + ((tz + 0.5) / size) * this.worldExtent;
      if (wz < minZ || wz > maxZ) continue;
      const row = tz * size;
      for (let tx = tx0; tx <= tx1; tx += 1) {
        const wx = worldMinX + ((tx + 0.5) / size) * this.worldExtent;
        if (wx < minX || wx > maxX) continue;
        const idx = row + tx;
        if (clampedRoofY > this.heightMap[idx]!) {
          this.heightMap[idx] = clampedRoofY;
          this.encodeHeightTexel(idx, clampedRoofY);
        }
      }
    }

    this._dirty = true;
    this._revision += 1;
  }

  /** Rasterizes a circular canopy, dome, or umbrella occluder into the top-down ortho map. */
  registerDiscOccluder(disc: RoofOccluderDisc): void {
    const cx = assertFiniteNumber(disc.centerX, "RoofOccluderDisc.centerX");
    const cz = assertFiniteNumber(disc.centerZ, "RoofOccluderDisc.centerZ");
    const radius = assertFiniteNumber(disc.radius, "RoofOccluderDisc.radius");
    const roofY = assertFiniteNumber(disc.roofY, "RoofOccluderDisc.roofY");
    if (radius <= 0) {
      throw new RangeError("RoofOccluderDisc.radius must be positive");
    }

    const size = this.heightMapSize;
    const worldMinX = this._originX - this.worldExtent * 0.5;
    const worldMinZ = this._originZ - this.worldExtent * 0.5;
    const invSpan = size / this.worldExtent;
    const tx0 = Math.max(0, Math.floor((cx - radius - worldMinX) * invSpan));
    const tx1 = Math.min(size - 1, Math.ceil((cx + radius - worldMinX) * invSpan));
    const tz0 = Math.max(0, Math.floor((cz - radius - worldMinZ) * invSpan));
    const tz1 = Math.min(size - 1, Math.ceil((cz + radius - worldMinZ) * invSpan));
    if (tx0 > tx1 || tz0 > tz1) return;

    const r2 = radius * radius;
    const clampedRoofY = clamp(roofY, this.groundY, this.ceilingY);
    for (let tz = tz0; tz <= tz1; tz += 1) {
      const wz = worldMinZ + ((tz + 0.5) / size) * this.worldExtent;
      const dz = wz - cz;
      const dz2 = dz * dz;
      const row = tz * size;
      for (let tx = tx0; tx <= tx1; tx += 1) {
        const wx = worldMinX + ((tx + 0.5) / size) * this.worldExtent;
        const dx = wx - cx;
        if (dx * dx + dz2 > r2) continue;
        const idx = row + tx;
        if (clampedRoofY > this.heightMap[idx]!) {
          this.heightMap[idx] = clampedRoofY;
          this.encodeHeightTexel(idx, clampedRoofY);
        }
      }
    }

    this._dirty = true;
    this._revision += 1;
  }

  /**
   * Builds the full top-down orthographic world-Y heightmap from a caller-provided
   * highest-occluder height callback (e.g. raycast or scene-depth readback).
   */
  bakeHeightMap(sampleHighestOccluderY: (worldX: number, worldZ: number) => number): void {
    const size = this.heightMapSize;
    const worldMinX = this._originX - this.worldExtent * 0.5;
    const worldMinZ = this._originZ - this.worldExtent * 0.5;
    for (let tz = 0; tz < size; tz += 1) {
      const wz = worldMinZ + ((tz + 0.5) / size) * this.worldExtent;
      const row = tz * size;
      for (let tx = 0; tx < size; tx += 1) {
        const wx = worldMinX + ((tx + 0.5) / size) * this.worldExtent;
        const h = sampleHighestOccluderY(wx, wz);
        const clamped = Number.isFinite(h) ? clamp(h, this.groundY, this.ceilingY) : this.groundY;
        const idx = row + tx;
        this.heightMap[idx] = clamped;
        this.encodeHeightTexel(idx, clamped);
      }
    }
    this._dirty = true;
    this._revision += 1;
  }

  /** Recenters the orthographic rain volume around `(originX, originZ)`. */
  recenter(originX: number, originZ: number): void {
    this._originX = assertFiniteNumber(originX, "OccludedRainField.recenter.originX");
    this._originZ = assertFiniteNumber(originZ, "OccludedRainField.recenter.originZ");
    this._dirty = true;
    this._revision += 1;
  }

  /** Samples the highest occluder world-Y above `(worldX, worldZ)` (`groundY` when open sky). */
  sampleRoofHeight(worldX: number, worldZ: number): number {
    if (!Number.isFinite(worldX) || !Number.isFinite(worldZ)) return this.groundY;
    const [u, v] = this.worldToHeightUv(worldX, worldZ);
    if (u < 0 || u >= 1 || v < 0 || v >= 1) return this.groundY;
    const tx = Math.min(this.heightMapSize - 1, Math.max(0, Math.floor(u * this.heightMapSize)));
    const tz = Math.min(this.heightMapSize - 1, Math.max(0, Math.floor(v * this.heightMapSize)));
    return this.heightMap[tz * this.heightMapSize + tx]!;
  }

  /** Returns `true` when world point `(x, y, z)` lies sheltered beneath a roof/bridge/car overhang. */
  isOccluded(worldX: number, worldY: number, worldZ: number): boolean {
    if (!this.occluded) return false;
    if (!Number.isFinite(worldX) || !Number.isFinite(worldY) || !Number.isFinite(worldZ)) return false;
    const roofY = this.sampleRoofHeight(worldX, worldZ);
    return roofY > this.groundY + 1e-3 && worldY < roofY - 1e-3;
  }

  /**
   * Advances all wind-slanted raindrop trajectories by `dt` seconds.
   * Drops entering covered columns stop physically at `roofY` so no raindrop or
   * ground splash ring ever appears underneath a roof, bridge, or car overhang.
   */
  step(dt: number): OccludedRainStepResult {
    const safeDt = assertFiniteNumber(dt, "OccludedRainField.step.dt");
    if (safeDt < 0) {
      throw new RangeError("OccludedRainField.step.dt must be non-negative");
    }
    const clampedDt = Math.min(safeDt, 0.25);
    this._timeSeconds += clampedDt;

    const halfExtent = this.worldExtent * 0.5;
    const minX = this._originX - halfExtent;
    const minZ = this._originZ - halfExtent;
    const span = this.worldExtent;
    const spanY = this.ceilingY - this.groundY;
    const pos = this.dropPositions;
    const vel = this.dropVelocities;
    const occMask = this.dropOccludedMask;
    const splashFlags = this.dropSplashFlags;

    let occludedDrops = 0;
    let openSkyDrops = 0;
    let splashesTriggered = 0;

    for (let i = 0; i < this.count; i += 1) {
      const o = i * 4;
      let x = pos[o]! + vel[o]! * clampedDt;
      let y = pos[o + 1]! + vel[o + 1]! * clampedDt;
      let z = pos[o + 2]! + vel[o + 2]! * clampedDt;

      // Wrap horizontally inside the active rain volume cleanly.
      x = minX + ((((x - minX) % span) + span) % span);
      z = minZ + ((((z - minZ) % span) + span) % span);

      const roofY = this.occluded ? this.sampleRoofHeight(x, z) : this.groundY;
      const hasRoof = this.occluded && roofY > this.groundY + 1e-3;
      const impactY = hasRoof ? roofY : this.groundY;

      let splashed = false;
      if (y <= impactY) {
        splashed = this.splashes;
        if (splashed) {
          splashesTriggered += 1;
          if (this.ripples) {
            this.spawnRipple(x, impactY, z, hasRoof);
          }
        }
        // Respawn at ceiling preserving sub-frame overflow for smooth continuous flow.
        const overshoot = impactY - y;
        const respawnSpan = Math.max(0.5, this.ceilingY - impactY);
        y = this.ceilingY - (overshoot % respawnSpan);
        if (y < impactY + 0.05) {
          y = this.ceilingY - seededUnit(this.seed, i + Math.floor(this._timeSeconds * 60)) * Math.min(2.0, spanY * 0.25);
        }
      }

      pos[o] = x;
      pos[o + 1] = y;
      pos[o + 2] = z;
      occMask[i] = hasRoof ? 1 : 0;
      splashFlags[i] = splashed ? 1 : 0;

      if (hasRoof) occludedDrops += 1;
      else openSkyDrops += 1;
    }

    const activeRipples = this.packRipples();

    return {
      activeDrops: this.count,
      occludedDrops,
      openSkyDrops,
      splashesTriggered,
      activeRipples
    };
  }

  /** Inspects raindrop `index` with deterministic velocity, roof height, and occlusion status. */
  sampleDrop(index: number): RaindropSample {
    const i = assertIntegerInRange(index, 0, this.count - 1, "OccludedRainField.sampleDrop.index");
    const o = i * 4;
    const x = this.dropPositions[o]!;
    const y = this.dropPositions[o + 1]!;
    const z = this.dropPositions[o + 2]!;
    const roofHeight = this.occluded ? this.sampleRoofHeight(x, z) : this.groundY;
    const hasRoof = this.occluded && roofHeight > this.groundY + 1e-3;
    return {
      id: i,
      x,
      y,
      z,
      vx: this.dropVelocities[o]!,
      vy: this.dropVelocities[o + 1]!,
      vz: this.dropVelocities[o + 2]!,
      length: this.dropPositions[o + 3]!,
      occluded: hasRoof,
      roofHeight,
      impactY: hasRoof ? roofHeight : this.groundY,
      splashTriggered: this.dropSplashFlags[i] === 1
    };
  }

  /** Returns all currently active splash ripples (both open-sky ground rings and rooftop splashes). */
  getSplashRipples(): readonly SplashRippleSlot[] {
    const out: SplashRippleSlot[] = [];
    for (let i = 0; i < OCCLUDED_RAIN_MAX_SPLASH_RIPPLES; i += 1) {
      const slot = this.rippleSlots[i]!;
      if (!slot.active) continue;
      out.push({ ...slot });
    }
    return out;
  }

  /** Counts active ground-level splash rings (`y <= groundY + 0.05`) within `radius` of `(worldX, worldZ)`. */
  countGroundSplashesNear(worldX: number, worldZ: number, radius: number): number {
    assertFiniteNumber(worldX, "countGroundSplashesNear.worldX");
    assertFiniteNumber(worldZ, "countGroundSplashesNear.worldZ");
    assertFiniteNumber(radius, "countGroundSplashesNear.radius");
    if (radius <= 0) throw new RangeError("countGroundSplashesNear.radius must be positive");
    const r2 = radius * radius;
    let count = 0;
    for (let i = 0; i < OCCLUDED_RAIN_MAX_SPLASH_RIPPLES; i += 1) {
      const s = this.rippleSlots[i]!;
      if (!s.active || s.onRoof || s.y > this.groundY + 0.05) continue;
      const dx = s.x - worldX;
      const dz = s.z - worldZ;
      if (dx * dx + dz * dz <= r2) count += 1;
    }
    return count;
  }

  /** Packs `[originX, originZ, worldExtent, 1/worldExtent, groundY, ceilingY, fallSpeed, time]` into a reusable Float32Array. */
  packUniforms(): Float32Array {
    this.uniformPack[0] = this._originX;
    this.uniformPack[1] = this._originZ;
    this.uniformPack[2] = this.worldExtent;
    this.uniformPack[3] = 1 / this.worldExtent;
    this.uniformPack[4] = this.groundY;
    this.uniformPack[5] = this.ceilingY;
    this.uniformPack[6] = this.fallSpeed;
    this.uniformPack[7] = this._timeSeconds;
    return this.uniformPack;
  }

  consumeDirty(): boolean {
    const was = this._dirty;
    this._dirty = false;
    return was;
  }

  private initializeDrops(): void {
    const rand = makePrng(this.seed);
    const half = this.worldExtent * 0.5;
    const spanY = this.ceilingY - this.groundY;
    for (let i = 0; i < this.count; i += 1) {
      const o = i * 4;
      const x = this._originX - half + rand() * this.worldExtent;
      const z = this._originZ - half + rand() * this.worldExtent;
      const y = this.groundY + rand() * spanY;
      const speedJitter = 0.84 + rand() * 0.34;
      const vx = this.wind[0] + (rand() - 0.5) * 0.45;
      const vy = -(this.fallSpeed * speedJitter) + this.wind[1] * 0.25;
      const vz = this.wind[2] + (rand() - 0.5) * 0.45;
      const streakLength = clamp(Math.hypot(vx, vy, vz) * (0.022 + rand() * 0.014), 0.16, 1.4);

      this.dropPositions[o] = x;
      this.dropPositions[o + 1] = y;
      this.dropPositions[o + 2] = z;
      this.dropPositions[o + 3] = streakLength;

      this.dropVelocities[o] = vx;
      this.dropVelocities[o + 1] = vy;
      this.dropVelocities[o + 2] = vz;
      this.dropVelocities[o + 3] = rand();
    }
  }

  private encodeHeightTexel(idx: number, worldY: number): void {
    const spanY = Math.max(1e-4, this.ceilingY - this.groundY);
    const norm = clamp01((worldY - this.groundY) / spanY);
    const q16 = Math.round(norm * 65535);
    const hi = (q16 >>> 8) & 0xff;
    const lo = q16 & 0xff;
    const covered = worldY > this.groundY + 1e-3 ? 255 : 0;
    const o = idx * 4;
    this.heightMapPixels[o] = hi;
    this.heightMapPixels[o + 1] = lo;
    this.heightMapPixels[o + 2] = covered;
    this.heightMapPixels[o + 3] = 255 - covered;
  }

  private syncHeightMapPixels(): void {
    for (let i = 0; i < this.heightMap.length; i += 1) {
      this.encodeHeightTexel(i, this.heightMap[i]!);
    }
    this._dirty = true;
    this._revision += 1;
  }

  private spawnRipple(x: number, y: number, z: number, onRoof: boolean): void {
    const slot = this.rippleSlots[this._rippleCursor]!;
    this._rippleCursor = (this._rippleCursor + 1) % OCCLUDED_RAIN_MAX_SPLASH_RIPPLES;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.birthTime = this._timeSeconds;
    slot.maxRadius = 0.24 + seededUnit(this.seed, this._rippleCursor + Math.floor(this._timeSeconds * 100)) * 0.26;
    slot.strength = onRoof ? 0.65 : 1.0;
    slot.onRoof = onRoof;
    slot.active = true;
  }

  private packRipples(): number {
    const minX = this._originX - this.worldExtent * 0.5;
    const minZ = this._originZ - this.worldExtent * 0.5;
    const invSpan = 1 / this.worldExtent;
    let active = 0;

    for (let i = 0; i < OCCLUDED_RAIN_MAX_SPLASH_RIPPLES; i += 1) {
      const slot = this.rippleSlots[i]!;
      const o = i * 4;
      const age = this._timeSeconds - slot.birthTime;
      if (!slot.active || age < 0 || age >= this.rippleDurationSeconds) {
        slot.active = false;
        this.rippleData[o] = 0;
        this.rippleData[o + 1] = 0;
        this.rippleData[o + 2] = 0;
        this.rippleData[o + 3] = 0;
        this.ripplePixels[o] = 0;
        this.ripplePixels[o + 1] = 0;
        this.ripplePixels[o + 2] = 0;
        this.ripplePixels[o + 3] = 0;
        continue;
      }

      active += 1;
      const ageNorm = clamp01(age / this.rippleDurationSeconds);
      this.rippleData[o] = slot.x;
      this.rippleData[o + 1] = slot.y;
      this.rippleData[o + 2] = slot.z;
      this.rippleData[o + 3] = ageNorm;

      this.ripplePixels[o] = Math.round(clamp01((slot.x - minX) * invSpan) * 255);
      this.ripplePixels[o + 1] = Math.round(clamp01((slot.z - minZ) * invSpan) * 255);
      this.ripplePixels[o + 2] = Math.max(1, Math.min(254, Math.round(ageNorm * 253) + 1));
      this.ripplePixels[o + 3] = Math.max(1, Math.round(clamp01(slot.maxRadius) * 255));
    }
    return active;
  }
}

// ---------------------------------------------------------------------------
// OccludedRainField Dual WGSL (Compute + Render) & GLSL ES 3.00 Shaders
// ---------------------------------------------------------------------------

export const OCCLUDED_RAIN_COMPUTE_WGSL = /* wgsl */ `
struct RainSimParams {
  // [originX, originZ, worldExtent, invWorldExtent]
  bounds: vec4<f32>,
  // [groundY, ceilingY, fallSpeed, dt]
  vertical: vec4<f32>,
  // [windX, windY, windZ, occludedFlag]
  wind: vec4<f32>,
  // [dropCount, timeSeconds, splashEnabled, seed]
  meta: vec4<f32>,
};

struct RainDropState {
  posLen: vec4<f32>,
  velPhase: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u_sim: RainSimParams;
@group(0) @binding(1) var<storage, read_write> drops: array<RainDropState>;
@group(0) @binding(2) var u_heightSampler: sampler;
@group(0) @binding(3) var u_roofHeightMap: texture_2d<f32>;

fn a3dRainHash(id: u32, salt: f32) -> f32 {
  let x = sin(f32(id) * 12.9898 + salt * 78.233) * 43758.5453;
  return fract(x);
}

fn a3dDecodeRoofY(uv: vec2<f32>, groundY: f32, ceilingY: f32) -> f32 {
  let enc = textureSampleLevel(u_roofHeightMap, u_heightSampler, clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  let normH = (enc.r * 255.0 * 256.0 + enc.g * 255.0) / 65535.0;
  return mix(groundY, ceilingY, clamp(normH, 0.0, 1.0));
}

@compute @workgroup_size(64, 1, 1)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  let total = u32(u_sim.meta.x + 0.5);
  if (idx >= total) {
    return;
  }

  var drop = drops[idx];
  let dt = clamp(u_sim.vertical.w, 0.0, 0.25);
  let extent = max(u_sim.bounds.z, 1.0);
  let minXZ = u_sim.bounds.xy - vec2<f32>(extent * 0.5);
  let groundY = u_sim.vertical.x;
  let ceilingY = u_sim.vertical.y;

  var p = drop.posLen.xyz + drop.velPhase.xyz * dt;
  let relXZ = p.xz - minXZ;
  let wrappedXZ = relXZ - floor(relXZ * u_sim.bounds.w) * extent;
  p.x = minXZ.x + wrappedXZ.x;
  p.z = minXZ.y + wrappedXZ.y;

  let uv = (p.xz - minXZ) * u_sim.bounds.w;
  var impactY = groundY;
  if (u_sim.wind.w > 0.5) {
    impactY = a3dDecodeRoofY(uv, groundY, ceilingY);
  }

  if (p.y <= impactY) {
    let respawnSpan = max(0.5, ceilingY - impactY);
    let overshoot = impactY - p.y;
    p.y = ceilingY - (overshoot - floor(overshoot / respawnSpan) * respawnSpan);
    drop.velPhase.w = a3dRainHash(idx, u_sim.meta.y + u_sim.meta.w);
  }

  drop.posLen = vec4<f32>(p, drop.posLen.w);
  drops[idx] = drop;
}
`;

export const OCCLUDED_RAIN_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_rainBounds", kind: "vec4" },     // [originX, originZ, worldExtent, invWorldExtent]
  { name: "u_rainVertical", kind: "vec4" },   // [groundY, ceilingY, occludedFlag, time]
  { name: "u_rainWind", kind: "vec4" },       // [windX, windY, windZ, fallSpeed]
  { name: "u_rainColor", kind: "vec4" },      // [r, g, b, opacity]
  { name: "u_roofHeightMap", kind: "texture2d" }
];

const OCCLUDED_RAIN_VERTEX_BODY_GLSL = /* glsl */ `
out vec2 v_uv;
out vec3 v_worldPos;
out float v_occludedFade;
out float v_splashHint;

float a3dDecodeRoofHeight(vec2 uv, float groundY, float ceilingY) {
  vec4 enc = textureLod(u_roofHeightMap, clamp(uv, vec2(0.0), vec2(1.0)), 0.0);
  float normH = (enc.r * 255.0 * 256.0 + enc.g * 255.0) / 65535.0;
  return mix(groundY, ceilingY, clamp(normH, 0.0, 1.0));
}

void main() {
  v_uv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vec2 windSlant = u_rainWind.xz * (uv.y - 0.5) * 0.08;
  worldPos.xz += windSlant;

  vec2 minXZ = u_rainBounds.xy - vec2(u_rainBounds.z * 0.5);
  vec2 heightUv = (worldPos.xz - minXZ) * u_rainBounds.w;
  float roofY = u_rainVertical.x;
  if (u_rainVertical.z > 0.5 && heightUv.x >= 0.0 && heightUv.x <= 1.0 && heightUv.y >= 0.0 && heightUv.y <= 1.0) {
    roofY = a3dDecodeRoofHeight(heightUv, u_rainVertical.x, u_rainVertical.y);
  }

  float aboveRoof = smoothstep(roofY - 0.08, roofY + 0.12, worldPos.y);
  v_occludedFade = mix(1.0, aboveRoof, step(0.5, u_rainVertical.z));
  v_splashHint = 1.0 - smoothstep(0.0, 0.45, abs(worldPos.y - roofY));
  v_worldPos = worldPos.xyz;
  gl_Position = u_viewProjection * worldPos;
}
`;

export const OCCLUDED_RAIN_VERTEX_GLSL = OCCLUDED_RAIN_VERTEX_BODY_GLSL;

export const OCCLUDED_RAIN_STANDALONE_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 u_viewProjection;
uniform vec3 u_cameraPosition;
uniform vec4 u_rainBounds;
uniform vec4 u_rainVertical;
uniform vec4 u_rainWind;
uniform vec4 u_rainColor;
uniform sampler2D u_roofHeightMap;
${OCCLUDED_RAIN_VERTEX_BODY_GLSL}`;

const OCCLUDED_RAIN_FRAGMENT_BODY_GLSL = /* glsl */ `
in vec2 v_uv;
in vec3 v_worldPos;
in float v_occludedFade;
in float v_splashHint;
out vec4 outColor;

void main() {
  if (v_occludedFade <= 0.01) discard;
  float streakCore = exp(-pow((v_uv.x - 0.5) * 4.2, 2.0));
  float taper = smoothstep(0.0, 0.25, v_uv.y) * smoothstep(1.0, 0.65, v_uv.y);
  float splashRing = v_splashHint * exp(-pow((length(v_uv - vec2(0.5)) - 0.34) * 14.0, 2.0));
  float alpha = clamp((streakCore * taper + splashRing * 0.65) * u_rainColor.a * v_occludedFade, 0.0, 1.0);
  if (alpha < 0.004) discard;
  vec3 tint = mix(u_rainColor.rgb, vec3(0.92, 0.96, 1.0), splashRing * 0.55);
  outColor = vec4(tint, alpha);
}
`;

export const OCCLUDED_RAIN_FRAGMENT_GLSL = OCCLUDED_RAIN_FRAGMENT_BODY_GLSL;

export const OCCLUDED_RAIN_STANDALONE_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;
uniform vec4 u_rainColor;
${OCCLUDED_RAIN_FRAGMENT_BODY_GLSL}`;

export const OCCLUDED_RAIN_VERTEX_WGSL = /* wgsl */ `
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}

struct OccludedRainVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) v_uv: vec2<f32>,
  @location(1) v_worldPos: vec3<f32>,
  @location(2) v_occludedFade: f32,
  @location(3) v_splashHint: f32,
};

fn a3dDecodeRoofHeight(uv: vec2<f32>, groundY: f32, ceilingY: f32) -> f32 {
  let enc = textureSampleLevel(u_roofHeightMapTexture, u_roofHeightMapSampler, clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  let normH = (enc.r * 255.0 * 256.0 + enc.g * 255.0) / 65535.0;
  return mix(groundY, ceilingY, clamp(normH, 0.0, 1.0));
}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> OccludedRainVarying {
  let _n = a_normal;
  var out: OccludedRainVarying;
  out.v_uv = a_uv;
  var worldPos = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let windSlant = aura.u_rainWind.xz * (a_uv.y - 0.5) * 0.08;
  worldPos.x = worldPos.x + windSlant.x;
  worldPos.z = worldPos.z + windSlant.y;

  let minXZ = aura.u_rainBounds.xy - vec2<f32>(aura.u_rainBounds.z * 0.5);
  let heightUv = (worldPos.xz - minXZ) * aura.u_rainBounds.w;
  var roofY = aura.u_rainVertical.x;
  if (aura.u_rainVertical.z > 0.5 && heightUv.x >= 0.0 && heightUv.x <= 1.0 && heightUv.y >= 0.0 && heightUv.y <= 1.0) {
    roofY = a3dDecodeRoofHeight(heightUv, aura.u_rainVertical.x, aura.u_rainVertical.y);
  }

  let aboveRoof = smoothstep(roofY - 0.08, roofY + 0.12, worldPos.y);
  out.v_occludedFade = mix(1.0, aboveRoof, step(0.5, aura.u_rainVertical.z));
  out.v_splashHint = 1.0 - smoothstep(0.0, 0.45, abs(worldPos.y - roofY));
  out.v_worldPos = worldPos.xyz;
  let clip = aura.u_viewProjection * worldPos;
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

export const OCCLUDED_RAIN_FRAGMENT_WGSL = /* wgsl */ `
/* @aura3d-bindings */
@fragment fn fs_main(
  @location(0) v_uv: vec2<f32>,
  @location(1) v_worldPos: vec3<f32>,
  @location(2) v_occludedFade: f32,
  @location(3) v_splashHint: f32
) -> @location(0) vec4<f32> {
  let _wp = v_worldPos;
  if (v_occludedFade <= 0.01) {
    discard;
  }
  let dx = (v_uv.x - 0.5) * 4.2;
  let streakCore = exp(-(dx * dx));
  let taper = smoothstep(0.0, 0.25, v_uv.y) * smoothstep(1.0, 0.65, v_uv.y);
  let ringDist = (length(v_uv - vec2<f32>(0.5)) - 0.34) * 14.0;
  let splashRing = v_splashHint * exp(-(ringDist * ringDist));
  let alpha = clamp((streakCore * taper + splashRing * 0.65) * aura.u_rainColor.a * v_occludedFade, 0.0, 1.0);
  if (alpha < 0.004) {
    discard;
  }
  let tint = mix(aura.u_rainColor.rgb, vec3<f32>(0.92, 0.96, 1.0), splashRing * 0.55);
  return vec4<f32>(tint, alpha);
}
`;

export interface OccludedRainShaderSpec {
  readonly glsl: WeatherDualShaderStages;
  readonly standaloneGlsl: WeatherDualShaderStages;
  readonly wgsl: WeatherDualShaderStages & { readonly compute: string };
  readonly portableBindings: readonly PortableShaderBinding[];
  readonly uniforms: Record<string, { readonly type: string; readonly value: unknown }>;
  readonly transparent: true;
  readonly depthWrite: false;
  readonly side: "double";
}

export function createOccludedRainShaderSpec(options: {
  readonly field?: OccludedRainField;
  readonly roofHeightMap?: unknown;
  readonly color?: WeatherVec3;
  readonly opacity?: number;
} = {}): OccludedRainShaderSpec {
  const f = options.field;
  const color = options.color ?? [0.76, 0.86, 0.98];
  const opacity = clamp01(options.opacity ?? 0.68);
  const extent = f?.worldExtent ?? 64;
  return {
    glsl: { vertex: OCCLUDED_RAIN_VERTEX_GLSL, fragment: OCCLUDED_RAIN_FRAGMENT_GLSL },
    standaloneGlsl: { vertex: OCCLUDED_RAIN_STANDALONE_VERTEX_GLSL, fragment: OCCLUDED_RAIN_STANDALONE_FRAGMENT_GLSL },
    wgsl: {
      vertex: OCCLUDED_RAIN_VERTEX_WGSL,
      fragment: OCCLUDED_RAIN_FRAGMENT_WGSL,
      compute: OCCLUDED_RAIN_COMPUTE_WGSL
    },
    portableBindings: OCCLUDED_RAIN_PORTABLE_BINDINGS,
    uniforms: {
      u_rainBounds: { type: "vec4", value: [f?.originX ?? 0, f?.originZ ?? 0, extent, 1 / extent] },
      u_rainVertical: { type: "vec4", value: [f?.groundY ?? 0, f?.ceilingY ?? 32, f?.occluded ?? true ? 1 : 0, f?.timeSeconds ?? 0] },
      u_rainWind: { type: "vec4", value: [f?.wind[0] ?? 1.2, f?.wind[1] ?? 0, f?.wind[2] ?? 0.4, f?.fallSpeed ?? 18.5] },
      u_rainColor: { type: "vec4", value: [color[0], color[1], color[2], opacity] },
      ...(options.roofHeightMap !== undefined ? { u_roofHeightMap: { type: "texture2d", value: options.roofHeightMap } } : {})
    },
    transparent: true,
    depthWrite: false,
    side: "double"
  };
}

// ============================================================================
// 2. LensRainPass — Sliding/Merging Spherical-Cap Camera-Lens Drops & Mist
// ============================================================================

export interface LensRainOptions {
  /** Raindrop coverage & refraction intensity in `[0, 1]` (default `0.65`). */
  readonly intensity?: number;
  /** Condensation fog/mist coat strength in `[0, 1]` (default `0.35`). */
  readonly mist?: number;
  /** 2D screen-space wind/gravity push `[windU, windV]` (default `[0.06, -0.32]`). */
  readonly wind?: WeatherVec2;
  /** Enable volume-conserving droplet merging on contact (default `true`). */
  readonly mergingDrops?: boolean;
  /** Maximum active droplets simulated on screen (default `48`, integer in `[4, 96]`). */
  readonly maxDroplets?: number;
  /** Spherical-cap Snell UV refraction scale in `[0, 0.25]` (default `0.065`). */
  readonly refractionStrength?: number;
  /** Deterministic PRNG seed (default `0x4c454e53`). */
  readonly seed?: number;
}

export interface NormalizedLensRainOptions {
  readonly intensity: number;
  readonly mist: number;
  readonly wind: readonly [number, number];
  readonly mergingDrops: boolean;
  readonly maxDroplets: number;
  readonly refractionStrength: number;
  readonly seed: number;
}

export interface LensDroplet {
  readonly id: number;
  readonly u: number;
  readonly v: number;
  readonly radius: number;
  readonly vu: number;
  readonly vv: number;
  readonly mass: number;
  readonly trailLength: number;
  readonly active: boolean;
  readonly mergedCount: number;
}

export interface LensRainStepSummary {
  readonly activeDroplets: number;
  readonly mergeEvents: number;
  readonly totalMergeEvents: number;
  readonly averageRadius: number;
  readonly mistCoverage: number;
}

export interface LensRainPassDescriptor {
  readonly id: "lens-rain";
  readonly order: "after-tonemap";
  readonly inputs: readonly ["color"];
  /** Standalone GLSL ES 3.00 spherical-cap refraction & mist composite fragment shader. */
  readonly glsl: string;
  /** Fragment body for Aura3D `effects.shaderPass`. */
  readonly fragmentBodyGlsl: string;
  /** Native WebGPU WGSL fullscreen post-pass fragment shader. */
  readonly wgsl: string;
  /** Multi-pass condensation mist pre-blur GLSL ES 3.00 fragment shader. */
  readonly mistPassGlsl: string;
  /** Multi-pass condensation mist pre-blur WGSL fragment shader. */
  readonly mistPassWgsl: string;
  readonly uniforms: Readonly<Record<string, readonly number[]>>;
  readonly options: NormalizedLensRainOptions;
}

interface InternalLensDroplet {
  id: number;
  u: number;
  v: number;
  radius: number;
  vu: number;
  vv: number;
  mass: number;
  trailLength: number;
  active: boolean;
  mergedCount: number;
}

export function normalizeLensRainOptions(options: LensRainOptions = {}): NormalizedLensRainOptions {
  const intensity = assertNumberInRange(options.intensity ?? 0.65, 0, 1, "LensRainOptions.intensity");
  const mist = assertNumberInRange(options.mist ?? 0.35, 0, 1, "LensRainOptions.mist");
  const wind = assertVec2(options.wind ?? [0.06, -0.32], "LensRainOptions.wind");
  const maxDroplets = assertIntegerInRange(
    options.maxDroplets ?? LENS_RAIN_DEFAULT_DROPLETS,
    4,
    LENS_RAIN_MAX_DROPLETS,
    "LensRainOptions.maxDroplets"
  );
  const refractionStrength = assertNumberInRange(
    options.refractionStrength ?? 0.065,
    0,
    0.25,
    "LensRainOptions.refractionStrength"
  );
  const seed = assertFiniteNumber(options.seed ?? 0x4c454e53, "LensRainOptions.seed") >>> 0;

  return Object.freeze({
    intensity,
    mist,
    wind,
    mergingDrops: options.mergingDrops ?? true,
    maxDroplets,
    refractionStrength,
    seed
  });
}

export function buildLensRainUniforms(options: LensRainOptions = {}): Readonly<Record<string, readonly number[]>> {
  const n = normalizeLensRainOptions(options);
  return Object.freeze({
    // [intensity, mist, refractionStrength, mergingFlag]
    u_lensParams0: Object.freeze([n.intensity, n.mist, n.refractionStrength, n.mergingDrops ? 1 : 0]),
    // [windU, windV, maxDroplets, seedNormalized]
    u_lensParams1: Object.freeze([n.wind[0], n.wind[1], n.maxDroplets, (n.seed % 4096) / 4096])
  });
}

const STANDALONE_LENS_GLSL_PRELUDE = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform vec2 u_texelSize;
uniform float u_time;
in vec2 v_uv;
out vec4 outColor;
`;

export const LENS_RAIN_MIST_GLSL_BODY = /* glsl */ `
uniform vec4 u_lensParams0; // [intensity, mist, refractionStrength, mergingFlag]
uniform vec4 u_lensParams1; // [windU, windV, maxDroplets, seedNorm]

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  float mistAmt = clamp(u_lensParams0.y, 0.0, 1.0);
  vec4 center = texture(u_color, v_uv);
  if (mistAmt <= 0.001) {
    outColor = center;
    return;
  }

  // 9-tap Gaussian condensation mist blur kernel
  vec3 acc = center.rgb * 0.24;
  float r = 2.0 + mistAmt * 4.5;
  acc += texture(u_color, clamp(v_uv + vec2( r,  0.0) * tx, vec2(0.0), vec2(1.0))).rgb * 0.11;
  acc += texture(u_color, clamp(v_uv + vec2(-r,  0.0) * tx, vec2(0.0), vec2(1.0))).rgb * 0.11;
  acc += texture(u_color, clamp(v_uv + vec2(0.0,  r) * tx, vec2(0.0), vec2(1.0))).rgb * 0.11;
  acc += texture(u_color, clamp(v_uv + vec2(0.0, -r) * tx, vec2(0.0), vec2(1.0))).rgb * 0.11;
  acc += texture(u_color, clamp(v_uv + vec2( r,  r) * tx * 0.75, vec2(0.0), vec2(1.0))).rgb * 0.08;
  acc += texture(u_color, clamp(v_uv + vec2(-r,  r) * tx * 0.75, vec2(0.0), vec2(1.0))).rgb * 0.08;
  acc += texture(u_color, clamp(v_uv + vec2( r, -r) * tx * 0.75, vec2(0.0), vec2(1.0))).rgb * 0.08;
  acc += texture(u_color, clamp(v_uv + vec2(-r, -r) * tx * 0.75, vec2(0.0), vec2(1.0))).rgb * 0.08;

  // Cooler misty edge vignette condensation
  float edge = smoothstep(0.15, 0.92, length((v_uv - vec2(0.5)) * vec2(1.3, 1.0)));
  vec3 misty = mix(acc, acc * vec3(0.92, 0.96, 1.02) + vec3(0.025, 0.032, 0.042), 0.35 * mistAmt);
  outColor = vec4(mix(center.rgb, misty, clamp(mistAmt * (0.45 + 0.55 * edge), 0.0, 1.0)), center.a);
}
`;

export const LENS_RAIN_MIST_GLSL = `${STANDALONE_LENS_GLSL_PRELUDE}${LENS_RAIN_MIST_GLSL_BODY}`;

export const LENS_RAIN_MIST_WGSL = /* wgsl */ `
struct LensMistUniforms {
  // [0]=(texelX, texelY, time, 0), [1]=u_lensParams0, [2]=u_lensParams1
  values: array<vec4<f32>, 3>,
};
@group(0) @binding(0) var<uniform> u_pass: LensMistUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let mistAmt = clamp(u_pass.values[1].y, 0.0, 1.0);
  let center = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  if (mistAmt <= 0.001) {
    return center;
  }

  let r = 2.0 + mistAmt * 4.5;
  var acc = center.rgb * 0.24;
  acc = acc + textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>( r,  0.0) * tx, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.11;
  acc = acc + textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>(-r,  0.0) * tx, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.11;
  acc = acc + textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>(0.0,  r) * tx, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.11;
  acc = acc + textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>(0.0, -r) * tx, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.11;
  acc = acc + textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>( r,  r) * tx * 0.75, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.08;
  acc = acc + textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>(-r,  r) * tx * 0.75, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.08;
  acc = acc + textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>( r, -r) * tx * 0.75, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.08;
  acc = acc + textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>(-r, -r) * tx * 0.75, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.08;

  let edge = smoothstep(0.15, 0.92, length((uv - vec2<f32>(0.5)) * vec2<f32>(1.3, 1.0)));
  let misty = mix(acc, acc * vec3<f32>(0.92, 0.96, 1.02) + vec3<f32>(0.025, 0.032, 0.042), 0.35 * mistAmt);
  return vec4<f32>(mix(center.rgb, misty, clamp(mistAmt * (0.45 + 0.55 * edge), 0.0, 1.0)), center.a);
}
`;

export const LENS_RAIN_GLSL_BODY = /* glsl */ `
uniform vec4 u_lensParams0; // [intensity, mist, refractionStrength, mergingFlag]
uniform vec4 u_lensParams1; // [windU, windV, maxDroplets, seedNorm]

vec2 lrHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Evaluates one sliding/merging spherical-cap raindrop layer + cleared condensation trail.
// Returns vec4(refractU, refractV, dropMask, trailClearMask).
vec4 lrDropLayer(vec2 uv, float scale, float t, vec2 wind, float mergeFlag, float seedOff) {
  vec2 grid = vec2(scale * 1.45, scale);
  vec2 st = uv * grid;
  st.x -= wind.x * t * 0.55;
  st.y -= (wind.y - 0.28) * t * 0.72;
  vec2 id = floor(st);
  vec2 gv = fract(st) - 0.5;

  vec2 h = lrHash22(id + vec2(seedOff * 19.3, seedOff * 7.1));
  float phase = t * (0.75 + h.x * 0.65) + h.y * 6.2831853;
  // Stick-slip descent curve: droplets pause under surface tension, then surge downward.
  float surge = -sin(phase + sin(phase + 0.5 * sin(phase))) * 0.42;
  float wiggle = sin(st.y * 2.4 + h.x * 6.2831853) * 0.14 * (0.5 - abs(gv.y));
  vec2 dropPos = vec2((h.x - 0.5) * 0.48 + wiggle, surge);
  vec2 d = (gv - dropPos) * vec2(1.45, 1.0);
  float r = length(d);
  float capR = 0.21 + 0.08 * h.y;
  float dropMask = smoothstep(capR, capR * 0.25, r);

  // Secondary micro-beads trailing behind & merging when close to the main spherical cap.
  vec2 trailPos = vec2(dropPos.x, (fract(st.y * 3.0) - 0.5) * 0.35);
  float behind = smoothstep(-0.02, 0.28, gv.y - dropPos.y) * smoothstep(0.5, 0.05, gv.y - dropPos.y);
  float trailMask = smoothstep(0.11, 0.03, length((gv - trailPos) * vec2(1.45, 1.0))) * behind;
  float mergeBoost = mergeFlag > 0.5 ? smoothstep(0.32, 0.05, abs(gv.y - dropPos.y)) * 0.28 : 0.0;

  // Spherical-cap normal gradient (refracts inverted miniature scene inside dome).
  vec2 refractVec = (-d / max(capR, 0.05)) * dropMask * (1.0 + mergeBoost);
  refractVec += (-(gv - trailPos) * 2.2) * trailMask * 0.35;
  float clearTrail = clamp(dropMask + trailMask * 0.75 + behind * smoothstep(0.24, 0.02, abs(gv.x - dropPos.x)) * 0.65, 0.0, 1.0);
  return vec4(refractVec, clamp(dropMask + trailMask * 0.5, 0.0, 1.0), clearTrail);
}

void main() {
  vec4 base = texture(u_color, v_uv);
  float intensity = clamp(u_lensParams0.x, 0.0, 1.0);
  float mist = clamp(u_lensParams0.y, 0.0, 1.0);
  float refractAmt = clamp(u_lensParams0.z, 0.0, 0.25);
  float mergeFlag = u_lensParams0.w;
  vec2 wind = u_lensParams1.xy;
  float seedOff = u_lensParams1.w;

  if (intensity <= 0.001 && mist <= 0.001) {
    outColor = base;
    return;
  }

  vec4 layerA = lrDropLayer(v_uv, 6.0, u_time, wind, mergeFlag, seedOff);
  vec4 layerB = lrDropLayer(v_uv + vec2(0.37, 0.19), 11.5, u_time * 1.18 + 3.7, wind * 0.85, mergeFlag, seedOff + 1.7);

  vec2 refr = (layerA.xy + layerB.xy * 0.65) * refractAmt * intensity;
  float dropMask = clamp((layerA.z + layerB.z * 0.7) * intensity, 0.0, 1.0);
  float clearMask = clamp(max(layerA.w, layerB.w) * intensity, 0.0, 1.0);

  // Chromatic-fringed Snell refraction through spherical water cap (IOR 1.333).
  vec2 uvR = clamp(v_uv + refr * 1.08, vec2(0.0), vec2(1.0));
  vec2 uvG = clamp(v_uv + refr, vec2(0.0), vec2(1.0));
  vec2 uvB = clamp(v_uv + refr * 0.92, vec2(0.0), vec2(1.0));
  vec3 refracted = vec3(
    texture(u_color, uvR).r,
    texture(u_color, uvG).g,
    texture(u_color, uvB).b
  );

  // Soft condensation mist veil wiped clean along sliding droplet tracks.
  vec2 tx = max(u_texelSize, vec2(1.0 / 2048.0));
  vec3 blur = (
    texture(u_color, clamp(v_uv + vec2(3.0, 2.0) * tx, vec2(0.0), vec2(1.0))).rgb +
    texture(u_color, clamp(v_uv + vec2(-3.0, 2.0) * tx, vec2(0.0), vec2(1.0))).rgb +
    texture(u_color, clamp(v_uv + vec2(3.0, -2.0) * tx, vec2(0.0), vec2(1.0))).rgb +
    texture(u_color, clamp(v_uv + vec2(-3.0, -2.0) * tx, vec2(0.0), vec2(1.0))).rgb
  ) * 0.25;
  float mistWeight = mist * (1.0 - clearMask * 0.88);
  vec3 fogged = mix(base.rgb, mix(blur, blur * vec3(0.93, 0.97, 1.03) + vec3(0.02, 0.025, 0.035), 0.35), mistWeight);

  // Subtle glossy Fresnel rim highlight on spherical cap silhouette.
  float rimSpec = pow(clamp(length(layerA.xy + layerB.xy) * 1.4, 0.0, 1.0), 3.0) * 0.16 * dropMask;
  vec3 finalCol = mix(fogged, refracted, dropMask) + vec3(rimSpec);
  outColor = vec4(finalCol, base.a);
}
`;

export const LENS_RAIN_GLSL = `${STANDALONE_LENS_GLSL_PRELUDE}${LENS_RAIN_GLSL_BODY}`;

export const LENS_RAIN_WGSL = /* wgsl */ `
struct LensRainUniforms {
  // [0]=(texelX, texelY, time, 0), [1]=u_lensParams0, [2]=u_lensParams1
  values: array<vec4<f32>, 3>,
};
@group(0) @binding(0) var<uniform> u_pass: LensRainUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn lr_hash22(p: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
}

fn lr_drop_layer(uv: vec2<f32>, scale: f32, t: f32, wind: vec2<f32>, mergeFlag: f32, seedOff: f32) -> vec4<f32> {
  let grid = vec2<f32>(scale * 1.45, scale);
  var st = uv * grid;
  st.x = st.x - wind.x * t * 0.55;
  st.y = st.y - (wind.y - 0.28) * t * 0.72;
  let id = floor(st);
  let gv = fract(st) - vec2<f32>(0.5);

  let h = lr_hash22(id + vec2<f32>(seedOff * 19.3, seedOff * 7.1));
  let phase = t * (0.75 + h.x * 0.65) + h.y * 6.2831853;
  let surge = -sin(phase + sin(phase + 0.5 * sin(phase))) * 0.42;
  let wiggle = sin(st.y * 2.4 + h.x * 6.2831853) * 0.14 * (0.5 - abs(gv.y));
  let dropPos = vec2<f32>((h.x - 0.5) * 0.48 + wiggle, surge);
  let d = (gv - dropPos) * vec2<f32>(1.45, 1.0);
  let r = length(d);
  let capR = 0.21 + 0.08 * h.y;
  let dropMask = smoothstep(capR, capR * 0.25, r);

  let trailPos = vec2<f32>(dropPos.x, (fract(st.y * 3.0) - 0.5) * 0.35);
  let behind = smoothstep(-0.02, 0.28, gv.y - dropPos.y) * smoothstep(0.5, 0.05, gv.y - dropPos.y);
  let trailMask = smoothstep(0.11, 0.03, length((gv - trailPos) * vec2<f32>(1.45, 1.0))) * behind;
  let mergeBoost = select(0.0, smoothstep(0.32, 0.05, abs(gv.y - dropPos.y)) * 0.28, mergeFlag > 0.5);

  var refractVec = (-d / max(capR, 0.05)) * dropMask * (1.0 + mergeBoost);
  refractVec = refractVec + (-(gv - trailPos) * 2.2) * trailMask * 0.35;
  let clearTrail = clamp(dropMask + trailMask * 0.75 + behind * smoothstep(0.24, 0.02, abs(gv.x - dropPos.x)) * 0.65, 0.0, 1.0);
  return vec4<f32>(refractVec, clamp(dropMask + trailMask * 0.5, 0.0, 1.0), clearTrail);
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 2048.0));
  let t = u_pass.values[0].z;
  let p0 = u_pass.values[1];
  let p1 = u_pass.values[2];

  let base = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let intensity = clamp(p0.x, 0.0, 1.0);
  let mist = clamp(p0.y, 0.0, 1.0);
  let refractAmt = clamp(p0.z, 0.0, 0.25);
  let mergeFlag = p0.w;
  let wind = p1.xy;
  let seedOff = p1.w;

  if (intensity <= 0.001 && mist <= 0.001) {
    return base;
  }

  let layerA = lr_drop_layer(uv, 6.0, t, wind, mergeFlag, seedOff);
  let layerB = lr_drop_layer(uv + vec2<f32>(0.37, 0.19), 11.5, t * 1.18 + 3.7, wind * 0.85, mergeFlag, seedOff + 1.7);

  let refr = (layerA.xy + layerB.xy * 0.65) * refractAmt * intensity;
  let dropMask = clamp((layerA.z + layerB.z * 0.7) * intensity, 0.0, 1.0);
  let clearMask = clamp(max(layerA.w, layerB.w) * intensity, 0.0, 1.0);

  let uvR = clamp(uv + refr * 1.08, vec2<f32>(0.0), vec2<f32>(1.0));
  let uvG = clamp(uv + refr, vec2<f32>(0.0), vec2<f32>(1.0));
  let uvB = clamp(uv + refr * 0.92, vec2<f32>(0.0), vec2<f32>(1.0));
  let refracted = vec3<f32>(
    textureSampleLevel(u_color, u_sampler, uvR, 0.0).r,
    textureSampleLevel(u_color, u_sampler, uvG, 0.0).g,
    textureSampleLevel(u_color, u_sampler, uvB, 0.0).b
  );

  let blur = (
    textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>(3.0, 2.0) * tx, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb +
    textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>(-3.0, 2.0) * tx, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb +
    textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>(3.0, -2.0) * tx, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb +
    textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>(-3.0, -2.0) * tx, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb
  ) * 0.25;
  let mistWeight = mist * (1.0 - clearMask * 0.88);
  let fogged = mix(base.rgb, mix(blur, blur * vec3<f32>(0.93, 0.97, 1.03) + vec3<f32>(0.02, 0.025, 0.035), 0.35), mistWeight);

  let rimSpec = pow(clamp(length(layerA.xy + layerB.xy) * 1.4, 0.0, 1.0), 3.0) * 0.16 * dropMask;
  let finalCol = mix(fogged, refracted, dropMask) + vec3<f32>(rimSpec);
  return vec4<f32>(finalCol, base.a);
}
`;

export function createLensRainPass(options: LensRainOptions = {}): LensRainPassDescriptor {
  const normalized = normalizeLensRainOptions(options);
  return Object.freeze({
    id: "lens-rain",
    order: "after-tonemap",
    inputs: Object.freeze(["color"] as const),
    glsl: LENS_RAIN_GLSL,
    fragmentBodyGlsl: LENS_RAIN_GLSL_BODY,
    wgsl: LENS_RAIN_WGSL,
    mistPassGlsl: LENS_RAIN_MIST_GLSL,
    mistPassWgsl: LENS_RAIN_MIST_WGSL,
    uniforms: buildLensRainUniforms(normalized),
    options: normalized
  });
}

/**
 * Deterministic multi-pass sliding/merging camera-lens raindrop simulator & wipeable
 * condensation mist field paired with dual GLSL ES 3.00 + WGSL post-pass shaders.
 */
export class LensRainPass {
  readonly options: NormalizedLensRainOptions;
  /** Packed active droplets `[u, v, radius, trailLength]` (`maxDroplets × 4`). */
  readonly dropletData: Float32Array;
  /** `maxDroplets × 1` RGBA8 lookup texture for GPU droplet pass. */
  readonly dropletPixels: Uint8Array;
  /** `64 × 64` floating-point wipeable condensation mist density in `[0, 1]`. */
  readonly mistMap: Float32Array;
  /** `64 × 64` RGBA8 condensation mist texture upload buffer. */
  readonly mistPixels: Uint8Array;

  private readonly droplets: InternalLensDroplet[];
  private readonly rand: () => number;
  private _timeSeconds = 0;
  private _totalMergeEvents = 0;
  private _dirty = true;
  private _nextId = 1;

  constructor(options: LensRainOptions = {}) {
    this.options = normalizeLensRainOptions(options);
    this.rand = makePrng(this.options.seed);
    this.dropletData = new Float32Array(this.options.maxDroplets * 4);
    this.dropletPixels = new Uint8Array(this.options.maxDroplets * 4);

    const mistCells = LENS_RAIN_MIST_RESOLUTION * LENS_RAIN_MIST_RESOLUTION;
    this.mistMap = new Float32Array(mistCells);
    this.mistMap.fill(this.options.mist);
    this.mistPixels = new Uint8Array(mistCells * 4);
    this.syncMistPixels();

    this.droplets = [];
    const initialActive = Math.max(2, Math.round(this.options.maxDroplets * Math.max(0.25, this.options.intensity)));
    for (let i = 0; i < this.options.maxDroplets; i += 1) {
      const active = i < initialActive;
      const r = active ? 0.012 + this.rand() * 0.022 : 0;
      this.droplets.push({
        id: this._nextId++,
        u: this.rand(),
        v: this.rand(),
        radius: r,
        vu: this.options.wind[0] * 0.15,
        vv: this.options.wind[1] * (0.2 + this.rand() * 0.4),
        mass: r * r * r,
        trailLength: 0,
        active,
        mergedCount: 0
      });
    }
    this.packDroplets();
  }

  get timeSeconds(): number {
    return this._timeSeconds;
  }

  get totalMergeEvents(): number {
    return this._totalMergeEvents;
  }

  get dirty(): boolean {
    return this._dirty;
  }

  /** Clears all existing droplets (useful for deterministic test setups or dry-visor resets). */
  clearDroplets(): void {
    for (const d of this.droplets) {
      d.active = false;
      d.radius = 0;
      d.mass = 0;
      d.trailLength = 0;
      d.mergedCount = 0;
    }
    this.packDroplets();
  }

  /** Injects a specific spherical-cap droplet at screen UV `(u, v)` with radius in `(0, 0.25]`. */
  addDroplet(u: number, v: number, radius: number, vu = 0, vv = 0): number {
    const cu = assertNumberInRange(u, 0, 1, "LensRainPass.addDroplet.u");
    const cv = assertNumberInRange(v, 0, 1, "LensRainPass.addDroplet.v");
    const cr = assertNumberInRange(radius, 0.002, 0.25, "LensRainPass.addDroplet.radius");
    const cvu = assertFiniteNumber(vu, "LensRainPass.addDroplet.vu");
    const cvv = assertFiniteNumber(vv, "LensRainPass.addDroplet.vv");

    let slot = this.droplets.find((d) => !d.active);
    if (!slot) {
      slot = this.droplets[0]!;
    }
    slot.id = this._nextId++;
    slot.u = cu;
    slot.v = cv;
    slot.radius = cr;
    slot.vu = cvu;
    slot.vv = cvv;
    slot.mass = cr * cr * cr;
    slot.trailLength = 0;
    slot.active = true;
    slot.mergedCount = 0;
    this.packDroplets();
    return slot.id;
  }

  /** Wipes condensation mist inside screen-space disc `(u, v, radius)` (e.g. wiper sweep or visor wipe). */
  wipeMist(u: number, v: number, radius: number, amount = 1.0): void {
    const cu = assertNumberInRange(u, 0, 1, "LensRainPass.wipeMist.u");
    const cv = assertNumberInRange(v, 0, 1, "LensRainPass.wipeMist.v");
    const cr = assertNumberInRange(radius, 0.001, 1.5, "LensRainPass.wipeMist.radius");
    const ca = assertNumberInRange(amount, 0, 1, "LensRainPass.wipeMist.amount");

    const res = LENS_RAIN_MIST_RESOLUTION;
    const x0 = Math.max(0, Math.floor((cu - cr) * res));
    const x1 = Math.min(res - 1, Math.ceil((cu + cr) * res));
    const y0 = Math.max(0, Math.floor((cv - cr) * res));
    const y1 = Math.min(res - 1, Math.ceil((cv + cr) * res));
    const r2 = cr * cr;

    for (let y = y0; y <= y1; y += 1) {
      const py = (y + 0.5) / res;
      const dy = py - cv;
      const dy2 = dy * dy;
      const row = y * res;
      for (let x = x0; x <= x1; x += 1) {
        const px = (x + 0.5) / res;
        const dx = px - cu;
        const d2 = dx * dx + dy2;
        if (d2 > r2) continue;
        const falloff = 1 - Math.sqrt(d2) / cr;
        const idx = row + x;
        this.mistMap[idx] = Math.max(0, this.mistMap[idx]! * (1 - ca * falloff));
      }
    }
    this.syncMistPixels();
  }

  /** Samples condensation mist density in `[0, 1]` at screen UV `(u, v)`. */
  sampleMist(u: number, v: number): number {
    if (!Number.isFinite(u) || !Number.isFinite(v)) return 0;
    const res = LENS_RAIN_MIST_RESOLUTION;
    const tx = Math.min(res - 1, Math.max(0, Math.floor(clamp01(u) * res)));
    const ty = Math.min(res - 1, Math.max(0, Math.floor(clamp01(v) * res)));
    return this.mistMap[ty * res + tx]!;
  }

  /**
   * Steps droplet sliding, surface-tension stiction, condensation mist wake clearing,
   * and deterministic volume-conserving droplet coalescence (`R = cbrt(R1^3 + R2^3)`).
   */
  step(dt: number): LensRainStepSummary {
    const safeDt = assertFiniteNumber(dt, "LensRainPass.step.dt");
    if (safeDt < 0) {
      throw new RangeError("LensRainPass.step.dt must be non-negative");
    }
    const clampedDt = Math.min(safeDt, 0.25);
    this._timeSeconds += clampedDt;

    const [windU, windV] = this.options.wind;
    const stictionRadius = 0.017;
    const maxRadius = 0.095;

    // 1. Slowly re-condense mist toward target `options.mist`.
    if (this.options.mist > 0 && clampedDt > 0) {
      const regrow = 0.045 * clampedDt;
      for (let i = 0; i < this.mistMap.length; i += 1) {
        const cur = this.mistMap[i]!;
        if (cur < this.options.mist) {
          this.mistMap[i] = Math.min(this.options.mist, cur + regrow);
        }
      }
    }

    // 2. Integrate droplet velocities & wipe mist along sliding trails.
    for (const d of this.droplets) {
      if (!d.active) continue;
      // Larger droplets overcome glass surface tension and accelerate faster.
      const slipFactor = d.radius > stictionRadius ? clamp((d.radius - stictionRadius) * 28.0, 0.15, 2.5) : 0.04;
      const accelU = windU * slipFactor;
      const accelV = (windV - 0.18) * slipFactor;
      const drag = Math.exp(-2.4 * clampedDt);
      d.vu = d.vu * drag + accelU * clampedDt;
      d.vv = d.vv * drag + accelV * clampedDt;

      const prevU = d.u;
      const prevV = d.v;
      d.u += d.vu * clampedDt;
      d.v += d.vv * clampedDt;

      const moved = Math.hypot(d.u - prevU, d.v - prevV);
      d.trailLength = clamp(d.trailLength * Math.exp(-1.5 * clampedDt) + moved * 3.0, 0, 0.35);

      if (moved > 1e-4 && this.options.mist > 0) {
        this.wipeMist(clamp01(d.u), clamp01(d.v), Math.max(0.012, d.radius * 1.15), 0.72);
      }

      // Wrap or respawn droplets leaving the lens frame.
      if (d.v < -0.05 || d.v > 1.05 || d.u < -0.05 || d.u > 1.05) {
        d.u = this.rand();
        d.v = 0.92 + this.rand() * 0.07;
        d.radius = 0.01 + this.rand() * 0.02;
        d.mass = d.radius * d.radius * d.radius;
        d.vu = windU * 0.1;
        d.vv = windV * 0.15;
        d.trailLength = 0;
        d.mergedCount = 0;
      }
    }

    // 3. Deterministic volume-conserving droplet merging (ordered index scan).
    let mergeEvents = 0;
    if (this.options.mergingDrops) {
      for (let i = 0; i < this.droplets.length; i += 1) {
        const a = this.droplets[i]!;
        if (!a.active) continue;
        for (let j = i + 1; j < this.droplets.length; j += 1) {
          const b = this.droplets[j]!;
          if (!b.active) continue;
          const dist = Math.hypot(a.u - b.u, a.v - b.v);
          if (dist >= (a.radius + b.radius) * 0.95) continue;

          // Coalesce into slot `a` conserving spherical-cap volume: R = (Ra^3 + Rb^3)^(1/3).
          const totalMass = a.mass + b.mass;
          const wA = totalMass > 1e-12 ? a.mass / totalMass : 0.5;
          const wB = 1 - wA;
          const mergedRadius = Math.min(maxRadius, Math.cbrt(totalMass));

          a.u = clamp01(a.u * wA + b.u * wB);
          a.v = clamp01(a.v * wA + b.v * wB);
          a.vu = a.vu * wA + b.vu * wB;
          a.vv = a.vv * wA + b.vv * wB;
          a.radius = mergedRadius;
          a.mass = mergedRadius * mergedRadius * mergedRadius;
          a.trailLength = Math.max(a.trailLength, b.trailLength);
          a.mergedCount += 1 + b.mergedCount;

          b.active = false;
          b.radius = 0;
          b.mass = 0;
          b.trailLength = 0;
          mergeEvents += 1;
          this._totalMergeEvents += 1;
        }
      }
    }

    this.packDroplets();
    this.syncMistPixels();

    let activeDroplets = 0;
    let radiusSum = 0;
    for (const d of this.droplets) {
      if (!d.active) continue;
      activeDroplets += 1;
      radiusSum += d.radius;
    }

    let mistSum = 0;
    for (let i = 0; i < this.mistMap.length; i += 1) {
      mistSum += this.mistMap[i]!;
    }

    return {
      activeDroplets,
      mergeEvents,
      totalMergeEvents: this._totalMergeEvents,
      averageRadius: activeDroplets > 0 ? radiusSum / activeDroplets : 0,
      mistCoverage: mistSum / this.mistMap.length
    };
  }

  /** Returns an immutable snapshot of all active droplets. */
  getDroplets(): readonly LensDroplet[] {
    return this.droplets.filter((d) => d.active).map((d) => ({ ...d }));
  }

  /** Returns the paired GLSL ES 3.00 + WGSL post-pass descriptor for mounting on `app.post`. */
  getPassDescriptor(): LensRainPassDescriptor {
    return createLensRainPass(this.options);
  }

  consumeDirty(): boolean {
    const was = this._dirty;
    this._dirty = false;
    return was;
  }

  private packDroplets(): void {
    for (let i = 0; i < this.droplets.length; i += 1) {
      const d = this.droplets[i]!;
      const o = i * 4;
      if (!d.active) {
        this.dropletData[o] = 0;
        this.dropletData[o + 1] = 0;
        this.dropletData[o + 2] = 0;
        this.dropletData[o + 3] = 0;
        this.dropletPixels[o] = 0;
        this.dropletPixels[o + 1] = 0;
        this.dropletPixels[o + 2] = 0;
        this.dropletPixels[o + 3] = 0;
        continue;
      }
      this.dropletData[o] = d.u;
      this.dropletData[o + 1] = d.v;
      this.dropletData[o + 2] = d.radius;
      this.dropletData[o + 3] = d.trailLength;
      this.dropletPixels[o] = Math.round(clamp01(d.u) * 255);
      this.dropletPixels[o + 1] = Math.round(clamp01(d.v) * 255);
      this.dropletPixels[o + 2] = Math.round(clamp01(d.radius / 0.1) * 255);
      this.dropletPixels[o + 3] = Math.round(clamp01(d.trailLength / 0.35) * 255);
    }
    this._dirty = true;
  }

  private syncMistPixels(): void {
    for (let i = 0; i < this.mistMap.length; i += 1) {
      const b = Math.round(clamp01(this.mistMap[i]!) * 255);
      const o = i * 4;
      this.mistPixels[o] = b;
      this.mistPixels[o + 1] = b;
      this.mistPixels[o + 2] = b;
      this.mistPixels[o + 3] = 255;
    }
    this._dirty = true;
  }
}
