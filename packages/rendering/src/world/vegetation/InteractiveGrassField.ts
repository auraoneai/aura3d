/**
 * Interactive touch-reactive GPU grass field (up to 200k blades in 1 instanced draw)
 * with persistent toroidal world-space RGBA8 ground-memory state (trample, mow,
 * optional cellular wind-advected wildfire/scorch, gradual regrowth) and dual
 * WebGL2 (GLSL 300 es) + WebGPU (WGSL) clipmap shaders.
 *
 * Adapted from verified MIT-licensed foliage & interactive grass systems:
 * - `blendi/touch-grass` (MIT): persistent trample bend memory & backlit curved blades
 * - `patch/soil-and-grass` (MIT): mowable cut-height & scorch/regrowth ground memory
 * - `siliconjungle/inkwell-webgpu-grass` (MIT): camera-snapped multi-ring WebGPU clipmap
 * - `maxliebscher/WeedsJS` (MIT): multi-species wildflower/reed tip tinting & gust waves
 */
import type { PortableShaderBinding, ShaderSources } from "../../RenderDevice.js";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "../../webgpu/ProjectionClip.js";
import {
  GRASS_BLADE_VERTS,
  GRASS_CARD_VERTS,
  grassBladeIndices,
  grassBladeVertices,
  grassCardVertices
} from "./GrassField.js";

export {
  GRASS_BLADE_VERTS,
  GRASS_CARD_VERTS,
  grassBladeIndices,
  grassBladeVertices,
  grassCardVertices
};

export const INTERACTIVE_GRASS_MAX_BLADES = 200_000;
export const INTERACTIVE_GRASS_DEFAULT_RESOLUTION = 256;
export const INTERACTIVE_GRASS_DEFAULT_EXTENT = 64;
export const INTERACTIVE_GRASS_CLIPMAP_RINGS = 4;

/**
 * RGBA8 toroidal ground-memory channel packing:
 * - R: signed X bend in [-1, 1] encoded around 128 (`round(128 + bx * 127)`)
 * - G: signed Z bend in [-1, 1] encoded around 128 (`round(128 + bz * 127)`)
 * - B: cut/mow height multiplier in [0, 1] (`round(h * 255)`, 255 = uncut full height)
 * - A: fire/scorch state:
 *      0        = healthy unburned grass
 *      1..159   = scorched/charred ash (`scorch = A / 159`)
 *      160..255 = actively burning flame front (`burnIntensity = (A - 160) / 95`)
 */
const SCORCH_BYTE_MAX = 159;
const FIRE_BYTE_MIN = 160;
const FIRE_BYTE_SPAN = 95;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapMod(i: number, n: number): number {
  const m = i % n;
  return m < 0 ? m + n : m;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export interface GrassDirtyRect {
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly height: number;
}

export interface InteractiveGrassSample {
  readonly bendX: number;
  readonly bendZ: number;
  readonly cutHeight: number;
  readonly scorch: number;
  readonly burning: boolean;
  readonly fireIntensity: number;
}

export interface InteractiveGrassStateOptions {
  /** Texels per side for the toroidal RGBA8 state texture (default `256`). */
  readonly resolution?: number;
  /** World-space span covered by the toroidal grid in metres (default `64`). */
  readonly worldExtent?: number;
  /** Initial active window centre X in world metres (default `0`). */
  readonly originX?: number;
  /** Initial active window centre Z in world metres (default `0`). */
  readonly originZ?: number;
  /** Trample bend spring recovery speed per second (default `0.35`). */
  readonly bendRecoveryRate?: number;
  /** Cut grass vertical regrowth rate per second (default `0.06`). */
  readonly heightRegrowRate?: number;
  /** Scorched ash fade recovery rate per second (default `0.025`). */
  readonly scorchRecoveryRate?: number;
  /** Base wildfire spread rate in metres per second (default `1.6`). */
  readonly fireSpreadSpeed?: number;
  /** Fuel consumption rate per second while burning (default `0.45`). */
  readonly fireBurnRate?: number;
  /** Directional wind advection gain for wildfire propagation (default `2.4`). */
  readonly fireWindGain?: number;
}

/**
 * Persistent world-space RGBA8 toroidal ground-memory state grid with tight
 * dirty-rect tracking for GPU sub-rectangle uploads (`texSubImage2D` / `writeTexture`).
 */
export class InteractiveGrassState {
  readonly resolution: number;
  readonly worldExtent: number;
  readonly texelSize: number;

  private readonly bendRecoveryRate: number;
  private readonly heightRegrowRate: number;
  private readonly scorchRecoveryRate: number;
  private readonly fireSpreadSpeed: number;
  private readonly fireBurnRate: number;
  private readonly fireWindGain: number;

  private readonly rgba: Uint8Array;
  private readonly bendX: Float32Array;
  private readonly bendZ: Float32Array;
  private readonly cutHeight: Float32Array;
  private readonly scorch: Float32Array;
  private readonly burn: Float32Array;
  private fireScratch: Float32Array | null = null;
  private readonly uniformPack = new Float32Array(4);

  private centerCellX: number;
  private centerCellZ: number;
  private dirtyMinX = Infinity;
  private dirtyMaxX = -1;
  private dirtyMinZ = Infinity;
  private dirtyMaxZ = -1;
  private activeFireCells = 0;

  constructor(options: InteractiveGrassStateOptions = {}) {
    const resolution = Math.floor(options.resolution ?? INTERACTIVE_GRASS_DEFAULT_RESOLUTION);
    if (!Number.isInteger(resolution) || resolution < 16 || resolution > 2048) {
      throw new RangeError("InteractiveGrassState: resolution must be an integer in [16, 2048]");
    }
    const worldExtent = options.worldExtent ?? INTERACTIVE_GRASS_DEFAULT_EXTENT;
    if (!Number.isFinite(worldExtent) || worldExtent <= 0) {
      throw new RangeError("InteractiveGrassState: worldExtent must be a positive finite number");
    }

    this.resolution = resolution;
    this.worldExtent = worldExtent;
    this.texelSize = worldExtent / resolution;
    this.bendRecoveryRate = Math.max(0, options.bendRecoveryRate ?? 0.35);
    this.heightRegrowRate = Math.max(0, options.heightRegrowRate ?? 0.06);
    this.scorchRecoveryRate = Math.max(0, options.scorchRecoveryRate ?? 0.025);
    this.fireSpreadSpeed = Math.max(0, options.fireSpreadSpeed ?? 1.6);
    this.fireBurnRate = Math.max(0.05, options.fireBurnRate ?? 0.45);
    this.fireWindGain = Math.max(0, options.fireWindGain ?? 2.4);

    const cellCount = resolution * resolution;
    this.rgba = new Uint8Array(cellCount * 4);
    this.bendX = new Float32Array(cellCount);
    this.bendZ = new Float32Array(cellCount);
    this.cutHeight = new Float32Array(cellCount);
    this.scorch = new Float32Array(cellCount);
    this.burn = new Float32Array(cellCount);

    const ox = Number.isFinite(options.originX) ? options.originX! : 0;
    const oz = Number.isFinite(options.originZ) ? options.originZ! : 0;
    this.centerCellX = Math.floor(ox / this.texelSize);
    this.centerCellZ = Math.floor(oz / this.texelSize);

    this.reset(false);
  }

  /** Underlying RGBA8 pixel buffer ready for WebGL2/WebGPU texture upload. */
  get data(): Uint8Array {
    return this.rgba;
  }

  /** Current active window centre X in world metres. */
  get originX(): number {
    return this.centerCellX * this.texelSize;
  }

  /** Current active window centre Z in world metres. */
  get originZ(): number {
    return this.centerCellZ * this.texelSize;
  }

  /** Number of cells currently carrying active combustion. */
  get activeFireCellCount(): number {
    return this.activeFireCells;
  }

  /** Current dirty texel bounding box since the last `consumeDirtyRect()`, or `null` if clean. */
  get dirtyRect(): GrassDirtyRect | null {
    if (this.dirtyMaxX < 0 || this.dirtyMaxZ < 0) return null;
    return {
      x: this.dirtyMinX,
      z: this.dirtyMinZ,
      width: this.dirtyMaxX - this.dirtyMinX + 1,
      height: this.dirtyMaxZ - this.dirtyMinZ + 1
    };
  }

  /** Return and clear the accumulated dirty texel rectangle after uploading to the GPU. */
  consumeDirtyRect(): GrassDirtyRect | null {
    const rect = this.dirtyRect;
    this.dirtyMinX = Infinity;
    this.dirtyMaxX = -1;
    this.dirtyMinZ = Infinity;
    this.dirtyMaxZ = -1;
    return rect;
  }

  /** Pack `[originX, originZ, worldExtent, 1 / worldExtent]` into a reusable vec4 uniform. */
  packUniforms(): Float32Array {
    this.uniformPack[0] = this.originX;
    this.uniformPack[1] = this.originZ;
    this.uniformPack[2] = this.worldExtent;
    this.uniformPack[3] = 1 / this.worldExtent;
    return this.uniformPack;
  }

  /** Reset every cell back to pristine uncut, unbent, unburned grass. */
  reset(markDirty = true): void {
    const cellCount = this.resolution * this.resolution;
    this.bendX.fill(0);
    this.bendZ.fill(0);
    this.cutHeight.fill(1);
    this.scorch.fill(0);
    this.burn.fill(0);
    this.activeFireCells = 0;

    for (let i = 0; i < cellCount; i += 1) {
      const o = i * 4;
      this.rgba[o] = 128;
      this.rgba[o + 1] = 128;
      this.rgba[o + 2] = 255;
      this.rgba[o + 3] = 0;
    }

    if (markDirty) {
      this.dirtyMinX = 0;
      this.dirtyMaxX = this.resolution - 1;
      this.dirtyMinZ = 0;
      this.dirtyMaxZ = this.resolution - 1;
    } else {
      this.dirtyMinX = Infinity;
      this.dirtyMaxX = -1;
      this.dirtyMinZ = Infinity;
      this.dirtyMaxZ = -1;
    }
  }

  /**
   * Scroll the toroidal active window to centre around `(cameraX, cameraZ)`,
   * clearing only newly uncovered strips while preserving all untouched interior footprints.
   */
  recenter(cameraX: number, cameraZ: number): void {
    if (!Number.isFinite(cameraX) || !Number.isFinite(cameraZ)) return;
    const nextCX = Math.floor(cameraX / this.texelSize);
    const nextCZ = Math.floor(cameraZ / this.texelSize);
    const dx = nextCX - this.centerCellX;
    const dz = nextCZ - this.centerCellZ;
    if (dx === 0 && dz === 0) return;

    const res = this.resolution;
    if (Math.abs(dx) >= res || Math.abs(dz) >= res) {
      this.centerCellX = nextCX;
      this.centerCellZ = nextCZ;
      this.reset(true);
      return;
    }

    const half = res >> 1;
    // Clear newly entered X columns.
    if (dx > 0) {
      const oldEnd = this.centerCellX - half + res;
      for (let wx = oldEnd; wx < oldEnd + dx; wx += 1) {
        const tx = wrapMod(wx, res);
        for (let tz = 0; tz < res; tz += 1) {
          this.clearTexel(tx, tz);
        }
      }
    } else if (dx < 0) {
      const oldStart = this.centerCellX - half;
      for (let wx = oldStart + dx; wx < oldStart; wx += 1) {
        const tx = wrapMod(wx, res);
        for (let tz = 0; tz < res; tz += 1) {
          this.clearTexel(tx, tz);
        }
      }
    }

    // Clear newly entered Z rows.
    if (dz > 0) {
      const oldEnd = this.centerCellZ - half + res;
      for (let wz = oldEnd; wz < oldEnd + dz; wz += 1) {
        const tz = wrapMod(wz, res);
        for (let tx = 0; tx < res; tx += 1) {
          this.clearTexel(tx, tz);
        }
      }
    } else if (dz < 0) {
      const oldStart = this.centerCellZ - half;
      for (let wz = oldStart + dz; wz < oldStart; wz += 1) {
        const tz = wrapMod(wz, res);
        for (let tx = 0; tx < res; tx += 1) {
          this.clearTexel(tx, tz);
        }
      }
    }

    this.centerCellX = nextCX;
    this.centerCellZ = nextCZ;
  }

  /**
   * Stamp a footprint, rolling ball, or wheel trample impulse at world `(x, z)`
   * pushing blades along `(dirX, dirZ)` (falling back to outward radial push when zero).
   */
  stamp(x: number, z: number, radius: number, dirX: number, dirZ: number, strength = 1.0): void {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(radius) || radius <= 0) return;
    const str = Number.isFinite(strength) ? clamp(strength, 0, 2) : 1.0;
    if (str <= 0) return;

    const dLen = Math.hypot(Number.isFinite(dirX) ? dirX : 0, Number.isFinite(dirZ) ? dirZ : 0);
    const hasDir = dLen > 1e-5;
    const ndx = hasDir ? dirX / dLen : 0;
    const ndz = hasDir ? dirZ / dLen : 0;

    this.forEachDiskCell(x, z, radius, (tx, tz, idx, worldX, worldZ, dist) => {
      const falloff = 1 - smoothstep(radius * 0.15, radius, dist);
      if (falloff <= 0) return;

      const rx = worldX - x;
      const rz = worldZ - z;
      const rLen = Math.hypot(rx, rz);
      const radX = rLen > 1e-5 ? rx / rLen : 1;
      const radZ = rLen > 1e-5 ? rz / rLen : 0;

      // Blend directional travel impulse with radial parting around the contact footprint.
      const pushX = hasDir ? ndx * 0.72 + radX * 0.28 : radX;
      const pushZ = hasDir ? ndz * 0.72 + radZ * 0.28 : radZ;
      const pLen = Math.hypot(pushX, pushZ) || 1;
      const w = clamp(falloff * str, 0, 1);

      let bx = this.bendX[idx]! * (1 - w * 0.65) + (pushX / pLen) * w;
      let bz = this.bendZ[idx]! * (1 - w * 0.65) + (pushZ / pLen) * w;
      const mag = Math.hypot(bx, bz);
      if (mag > 1) {
        bx /= mag;
        bz /= mag;
      }

      this.bendX[idx] = bx;
      this.bendZ[idx] = bz;
      this.syncTexel(tx, tz, idx);
    });
  }

  /**
   * Mow / trim grass blades inside `radius` around world `(x, z)` down to `cutHeight` (`[0..1]`).
   * Never raises blades that were already cut shorter.
   */
  mow(x: number, z: number, radius: number, cutHeight = 0.2): void {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(radius) || radius <= 0) return;
    const target = clamp(Number.isFinite(cutHeight) ? cutHeight : 0.2, 0, 1);

    this.forEachDiskCell(x, z, radius, (tx, tz, idx, _wx, _wz, dist) => {
      const edge = 1 - smoothstep(radius * 0.7, radius, dist);
      if (edge <= 0) return;
      const current = this.cutHeight[idx]!;
      const desired = current + (target - current) * edge;
      if (desired < current) {
        this.cutHeight[idx] = desired;
        // Shorter mowed stems retain less lean.
        const keep = clamp(desired / Math.max(current, 1e-3), 0.15, 1);
        this.bendX[idx] = this.bendX[idx]! * keep;
        this.bendZ[idx] = this.bendZ[idx]! * keep;
        this.syncTexel(tx, tz, idx);
      }
    });
  }

  /**
   * Ignite flammable grass inside `radius` around world `(x, z)` to start a
   * cellular wind-advected wildfire front (advances on subsequent `regrow(dt, wind)` ticks).
   */
  ignite(x: number, z: number, radius: number, intensity = 1.0): void {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(radius) || radius <= 0) return;
    const heat = clamp(Number.isFinite(intensity) ? intensity : 1.0, 0.1, 1.0);

    this.forEachDiskCell(x, z, radius, (tx, tz, idx, _wx, _wz, dist) => {
      const falloff = 1 - smoothstep(radius * 0.2, radius, dist);
      if (falloff <= 0) return;
      // Require remaining unburned grass fuel before igniting.
      if (this.cutHeight[idx]! < 0.12 || this.scorch[idx]! > 0.92) return;
      const prevBurn = this.burn[idx]!;
      const nextBurn = Math.max(prevBurn, clamp(falloff * heat, 0.25, 1.0));
      if (nextBurn > prevBurn) {
        if (prevBurn <= 0.01) this.activeFireCells += 1;
        this.burn[idx] = nextBurn;
        this.scorch[idx] = Math.max(this.scorch[idx]!, 0.18 * falloff);
        this.syncTexel(tx, tz, idx);
      }
    });
  }

  /**
   * Advance ground memory by `dt` seconds:
   * - Propagates any active cellular wind-advected wildfire and consumes fuel into scorched ash
   * - Springs trample bends `(R, G)` gradually upright
   * - Regrows mowed height `(B)` toward `1.0`
   * - Fades scorched ash `(A)` gradually back to healthy green turf
   */
  regrow(dt: number, wind: readonly [number, number] = [0, 0]): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const clampedDt = Math.min(dt, 0.5);
    const res = this.resolution;
    const cellCount = res * res;

    // 1. Optional cellular wind-advected wildfire pass (skipped in O(1) when unignited).
    if (this.activeFireCells > 0) {
      this.stepWildfire(clampedDt, wind);
    }

    // 2. Gradual recovery of bend, cut height, and residual scorch.
    const bendStep = this.bendRecoveryRate * clampedDt;
    const heightStep = this.heightRegrowRate * clampedDt;
    const scorchStep = this.scorchRecoveryRate * clampedDt;

    for (let idx = 0; idx < cellCount; idx += 1) {
      const bx = this.bendX[idx]!;
      const bz = this.bendZ[idx]!;
      const h = this.cutHeight[idx]!;
      const sc = this.scorch[idx]!;
      const bn = this.burn[idx]!;

      if (bx === 0 && bz === 0 && h === 1 && sc === 0 && bn === 0) continue;

      let touched = false;

      if (bx !== 0 || bz !== 0) {
        const mag = Math.hypot(bx, bz);
        if (mag <= bendStep) {
          this.bendX[idx] = 0;
          this.bendZ[idx] = 0;
        } else {
          const s = (mag - bendStep) / mag;
          this.bendX[idx] = bx * s;
          this.bendZ[idx] = bz * s;
        }
        touched = true;
      }

      // Active flames suppress regrowth until extinguished.
      if (bn <= 0.01) {
        if (sc > 0) {
          this.scorch[idx] = Math.max(0, sc - scorchStep);
          touched = true;
        }
        if (h < 1) {
          const scorchBrake = 1 - 0.65 * this.scorch[idx]!;
          this.cutHeight[idx] = Math.min(1, h + heightStep * scorchBrake);
          touched = true;
        }
      }

      if (touched) {
        const tz = (idx / res) | 0;
        const tx = idx - tz * res;
        this.syncTexel(tx, tz, idx);
      }
    }
  }

  /** Sample the decoded ground-memory state at world `(x, z)`. */
  sample(x: number, z: number): InteractiveGrassSample {
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      return { bendX: 0, bendZ: 0, cutHeight: 1, scorch: 0, burning: false, fireIntensity: 0 };
    }
    const wxCell = Math.floor(x / this.texelSize);
    const wzCell = Math.floor(z / this.texelSize);
    if (!this.isCellInWindow(wxCell, wzCell)) {
      return { bendX: 0, bendZ: 0, cutHeight: 1, scorch: 0, burning: false, fireIntensity: 0 };
    }
    const tx = wrapMod(wxCell, this.resolution);
    const tz = wrapMod(wzCell, this.resolution);
    const idx = tz * this.resolution + tx;
    const fire = this.burn[idx]!;
    return {
      bendX: this.bendX[idx]!,
      bendZ: this.bendZ[idx]!,
      cutHeight: this.cutHeight[idx]!,
      scorch: this.scorch[idx]!,
      burning: fire > 0.01,
      fireIntensity: fire
    };
  }

  private stepWildfire(dt: number, wind: readonly [number, number]): void {
    const res = this.resolution;
    const cellCount = res * res;
    if (!this.fireScratch || this.fireScratch.length !== cellCount) {
      this.fireScratch = new Float32Array(cellCount);
    }
    const nextBurn = this.fireScratch;
    nextBurn.set(this.burn);

    const wx = Number.isFinite(wind[0]) ? wind[0] : 0;
    const wz = Number.isFinite(wind[1]) ? wind[1] : 0;
    const windSpeed = Math.hypot(wx, wz);
    const wDirX = windSpeed > 1e-5 ? wx / windSpeed : 0;
    const wDirZ = windSpeed > 1e-5 ? wz / windSpeed : 0;
    const windScale = clamp(windSpeed, 0, 3);

    const half = res >> 1;
    const minWX = this.centerCellX - half;
    const maxWX = minWX + res - 1;
    const minWZ = this.centerCellZ - half;
    const maxWZ = minWZ + res - 1;

    const baseSpread = (this.fireSpreadSpeed / Math.max(this.texelSize, 0.05)) * dt;
    const burnRate = this.fireBurnRate * dt;

    // 8-connected Moore neighborhood with normalized direction offsets and distance weights.
    const offsets: readonly (readonly [number, number, number, number, number])[] = [
      [1, 0, 1, 0, 1.0],
      [-1, 0, -1, 0, 1.0],
      [0, 1, 0, 1, 1.0],
      [0, -1, 0, -1, 1.0],
      [1, 1, 0.70710678, 0.70710678, 0.70710678],
      [-1, 1, -0.70710678, 0.70710678, 0.70710678],
      [1, -1, 0.70710678, -0.70710678, 0.70710678],
      [-1, -1, -0.70710678, -0.70710678, 0.70710678]
    ];

    for (let wzCell = minWZ; wzCell <= maxWZ; wzCell += 1) {
      const tz = wrapMod(wzCell, res);
      const row = tz * res;
      for (let wxCell = minWX; wxCell <= maxWX; wxCell += 1) {
        const tx = wrapMod(wxCell, res);
        const idx = row + tx;
        const b = this.burn[idx]!;
        if (b <= 0.01) continue;

        // Consume local grass fuel and char the soil.
        const fuel = this.cutHeight[idx]!;
        const consumed = burnRate * (0.45 + 0.55 * b);
        const nextFuel = Math.max(0.08, fuel - consumed);
        this.cutHeight[idx] = nextFuel;
        this.scorch[idx] = Math.min(1.0, this.scorch[idx]! + consumed * 1.65);

        // Spread embers to neighboring unburned cells inside the active window.
        if (b > 0.12 && fuel > 0.14) {
          for (let n = 0; n < offsets.length; n += 1) {
            const [ox, oz, dirX, dirZ, distWeight] = offsets[n]!;
            const nwx = wxCell + ox;
            const nwz = wzCell + oz;
            if (nwx < minWX || nwx > maxWX || nwz < minWZ || nwz > maxWZ) continue;
            const nIdx = wrapMod(nwz, res) * res + wrapMod(nwx, res);
            if (this.cutHeight[nIdx]! < 0.16 || this.scorch[nIdx]! > 0.78) continue;

            const align = dirX * wDirX + dirZ * wDirZ;
            const advect = windSpeed > 1e-5
              ? align >= 0
                ? 1.0 + align * this.fireWindGain * windScale
                : Math.max(0.04, 1.0 + align * 0.92 * Math.min(1, windScale))
              : 1.0;
            const heatTransfer = Math.min(0.85, b * baseSpread * distWeight * advect * 0.35);
            if (heatTransfer > 0) {
              nextBurn[nIdx] = Math.min(1.0, nextBurn[nIdx]! + heatTransfer);
            }
          }
        }

        // Extinguish once fuel is spent or scorch saturates.
        if (nextFuel <= 0.13 || this.scorch[idx]! >= 0.96) {
          nextBurn[idx] = Math.max(0, b - dt * 1.8);
        } else {
          // Self-sustain active flame front slightly until fuel burns down.
          nextBurn[idx] = Math.min(1.0, Math.max(nextBurn[idx]!, b * 0.98 + dt * 0.25));
        }
      }
    }

    let activeCount = 0;
    for (let idx = 0; idx < cellCount; idx += 1) {
      const nb = nextBurn[idx]! <= 0.01 ? 0 : nextBurn[idx]!;
      const changed = nb !== this.burn[idx]!;
      this.burn[idx] = nb;
      if (nb > 0) activeCount += 1;
      if (changed || nb > 0) {
        const tz = (idx / res) | 0;
        const tx = idx - tz * res;
        this.syncTexel(tx, tz, idx);
      }
    }
    this.activeFireCells = activeCount;
  }

  private isCellInWindow(wxCell: number, wzCell: number): boolean {
    const half = this.resolution >> 1;
    const minX = this.centerCellX - half;
    const minZ = this.centerCellZ - half;
    return wxCell >= minX && wxCell < minX + this.resolution && wzCell >= minZ && wzCell < minZ + this.resolution;
  }

  private forEachDiskCell(
    x: number,
    z: number,
    radius: number,
    fn: (tx: number, tz: number, idx: number, worldX: number, worldZ: number, dist: number) => void
  ): void {
    const res = this.resolution;
    const half = res >> 1;
    const minWinX = this.centerCellX - half;
    const maxWinX = minWinX + res - 1;
    const minWinZ = this.centerCellZ - half;
    const maxWinZ = minWinZ + res - 1;

    const minX = Math.max(minWinX, Math.floor((x - radius) / this.texelSize));
    const maxX = Math.min(maxWinX, Math.floor((x + radius) / this.texelSize));
    const minZ = Math.max(minWinZ, Math.floor((z - radius) / this.texelSize));
    const maxZ = Math.min(maxWinZ, Math.floor((z + radius) / this.texelSize));
    if (minX > maxX || minZ > maxZ) return;

    const r2 = radius * radius;
    for (let wzCell = minZ; wzCell <= maxZ; wzCell += 1) {
      const worldZ = (wzCell + 0.5) * this.texelSize;
      const dz = worldZ - z;
      const dz2 = dz * dz;
      const tz = wrapMod(wzCell, res);
      const row = tz * res;
      for (let wxCell = minX; wxCell <= maxX; wxCell += 1) {
        const worldX = (wxCell + 0.5) * this.texelSize;
        const dx = worldX - x;
        const d2 = dx * dx + dz2;
        if (d2 > r2) continue;
        const tx = wrapMod(wxCell, res);
        fn(tx, tz, row + tx, worldX, worldZ, Math.sqrt(d2));
      }
    }
  }

  private clearTexel(tx: number, tz: number): void {
    const idx = tz * this.resolution + tx;
    if (this.burn[idx]! > 0.01) {
      this.activeFireCells = Math.max(0, this.activeFireCells - 1);
    }
    this.bendX[idx] = 0;
    this.bendZ[idx] = 0;
    this.cutHeight[idx] = 1;
    this.scorch[idx] = 0;
    this.burn[idx] = 0;
    this.syncTexel(tx, tz, idx);
  }

  private syncTexel(tx: number, tz: number, idx: number): void {
    const r = clamp(Math.round(128 + this.bendX[idx]! * 127), 0, 255);
    const g = clamp(Math.round(128 + this.bendZ[idx]! * 127), 0, 255);
    const b = clamp(Math.round(this.cutHeight[idx]! * 255), 0, 255);
    const fire = this.burn[idx]!;
    const a = fire > 0.01
      ? clamp(Math.round(FIRE_BYTE_MIN + fire * FIRE_BYTE_SPAN), FIRE_BYTE_MIN, 255)
      : clamp(Math.round(this.scorch[idx]! * SCORCH_BYTE_MAX), 0, SCORCH_BYTE_MAX);

    const o = idx * 4;
    if (
      this.rgba[o] === r &&
      this.rgba[o + 1] === g &&
      this.rgba[o + 2] === b &&
      this.rgba[o + 3] === a
    ) {
      return;
    }

    this.rgba[o] = r;
    this.rgba[o + 1] = g;
    this.rgba[o + 2] = b;
    this.rgba[o + 3] = a;

    if (tx < this.dirtyMinX) this.dirtyMinX = tx;
    if (tx > this.dirtyMaxX) this.dirtyMaxX = tx;
    if (tz < this.dirtyMinZ) this.dirtyMinZ = tz;
    if (tz > this.dirtyMaxZ) this.dirtyMaxZ = tz;
  }
}

// ------------------------------------------------ Clipmap Ring Planner ----

export interface InteractiveGrassClipmapRing {
  readonly ringIndex: number;
  /** World-locked snapped grid origin X (multiple of `cellSize`). */
  readonly snapOriginX: number;
  /** World-locked snapped grid origin Z (multiple of `cellSize`). */
  readonly snapOriginZ: number;
  /** Cell spacing in metres (doubles per ring outward). */
  readonly cellSize: number;
  /** Half-width of outer square ring in grid cells (`M`). */
  readonly outerHalfCells: number;
  /** Half-width of inner excluded square hole in grid cells (`K`, `0` for ring 0). */
  readonly innerHalfCells: number;
  /** Inclusive start instance offset in the single instanced draw call. */
  readonly instanceOffset: number;
  /** Exact number of blades in this ring annulus (`4 * (M^2 - K^2)`). */
  readonly instanceCount: number;
}

export interface InteractiveGrassClipmapPlan {
  readonly totalBlades: number;
  readonly radius: number;
  readonly rings: readonly InteractiveGrassClipmapRing[];
  /** `vec4[4]`: `[snapOriginX, snapOriginZ, cellSize, outerHalfCells]` per ring. */
  readonly ringOrigins: Float32Array;
  /** `vec4[4]`: `[innerHalfCells, instanceOffset, instanceCount, ringIndex]` per ring. */
  readonly ringBounds: Float32Array;
}

/**
 * Compute camera-snapped concentric multi-ring clipmap layout so up to 200,000
 * world-locked grass blades render in **1 instanced draw call** with zero
 * camera-swimming artifacts and zero wasted degenerate instances.
 */
export function planInteractiveGrassClipmap(options: {
  readonly cameraXZ?: readonly [number, number];
  readonly radius?: number;
  readonly targetCount?: number;
  readonly ringCount?: number;
} = {}): InteractiveGrassClipmapPlan {
  const cameraX = Number.isFinite(options.cameraXZ?.[0]) ? options.cameraXZ![0] : 0;
  const cameraZ = Number.isFinite(options.cameraXZ?.[1]) ? options.cameraXZ![1] : 0;
  const radius = Math.max(4, Number.isFinite(options.radius) ? options.radius! : 48);
  const targetCount = clamp(
    Math.floor(Number.isFinite(options.targetCount) ? options.targetCount! : 120_000),
    64,
    INTERACTIVE_GRASS_MAX_BLADES
  );
  const ringCount = clamp(Math.floor(options.ringCount ?? INTERACTIVE_GRASS_CLIPMAP_RINGS), 1, INTERACTIVE_GRASS_CLIPMAP_RINGS);

  // Each ring doubles cell spacing: ring 0 has M cells half-width (hole K = 0);
  // outer rings have M cells half-width with inner hole K = M / 2 so rings tile
  // seamlessly without gaps or overlap. Total instances across R rings:
  // 4*M^2 + (R - 1) * 3*M^2 = (3*R + 1) * M^2 <= targetCount.
  const denom = 3 * ringCount + 1;
  let halfM = Math.max(4, Math.floor(Math.sqrt(targetCount / denom)));
  // Keep M even so inner hole K = M / 2 aligns on exact cell boundaries across rings.
  if (halfM % 2 !== 0) halfM = Math.max(4, halfM - 1);
  while (denom * halfM * halfM > INTERACTIVE_GRASS_MAX_BLADES && halfM > 4) {
    halfM -= 2;
  }

  // Outer extent of final ring equals `radius`: halfM * baseCell * 2^(ringCount - 1) = radius.
  const outerScale = 1 << (ringCount - 1);
  const baseCellSize = radius / (halfM * outerScale);

  const rings: InteractiveGrassClipmapRing[] = [];
  const ringOrigins = new Float32Array(INTERACTIVE_GRASS_CLIPMAP_RINGS * 4);
  const ringBounds = new Float32Array(INTERACTIVE_GRASS_CLIPMAP_RINGS * 4);

  let offset = 0;
  for (let r = 0; r < ringCount; r += 1) {
    const cellSize = baseCellSize * (1 << r);
    const innerHalfCells = r === 0 ? 0 : halfM >> 1;
    const snapStep = cellSize * 2;
    const snapOriginX = Math.floor(cameraX / snapStep) * snapStep;
    const snapOriginZ = Math.floor(cameraZ / snapStep) * snapStep;
    const count = 4 * (halfM * halfM - innerHalfCells * innerHalfCells);

    rings.push({
      ringIndex: r,
      snapOriginX,
      snapOriginZ,
      cellSize,
      outerHalfCells: halfM,
      innerHalfCells,
      instanceOffset: offset,
      instanceCount: count
    });

    const o = r * 4;
    ringOrigins[o] = snapOriginX;
    ringOrigins[o + 1] = snapOriginZ;
    ringOrigins[o + 2] = cellSize;
    ringOrigins[o + 3] = halfM;

    ringBounds[o] = innerHalfCells;
    ringBounds[o + 1] = offset;
    ringBounds[o + 2] = count;
    ringBounds[o + 3] = r;

    offset += count;
  }

  return {
    totalBlades: offset,
    radius,
    rings,
    ringOrigins,
    ringBounds
  };
}

// ----------------------------------------- Dual GLSL 300 es + WGSL Shaders --

export interface InteractiveGrassShaderOptions {
  /** Label tag on the returned `ShaderSources` (default `"prd10-interactive-grass"`). */
  readonly label?: string;
}

const INTERACTIVE_GRASS_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_time", kind: "float" },
  { name: "u_ringOrigins", kind: "vec4", arrayLength: INTERACTIVE_GRASS_CLIPMAP_RINGS },
  { name: "u_ringBounds", kind: "vec4", arrayLength: INTERACTIVE_GRASS_CLIPMAP_RINGS },
  { name: "u_ringCount", kind: "float" },
  { name: "u_grassRadius", kind: "float" },
  { name: "u_bladeParams", kind: "vec4" },      // [heightMin, heightMax, width, curve]
  { name: "u_windParams", kind: "vec4" },       // [dirX, dirZ, strength, gustFreq]
  { name: "u_stateOriginExtent", kind: "vec4" },// [originX, originZ, worldExtent, invWorldExtent]
  { name: "u_terrainBounds", kind: "vec4" },    // [originX, originZ, invSizeX, heightScale]
  { name: "u_speciesParams", kind: "vec4" },    // [wildflowerRatio, reedRatio, clumpScale, seed]
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_skyColor", kind: "vec3" },
  { name: "u_rootColor", kind: "vec3" },
  { name: "u_tipColor", kind: "vec3" },
  { name: "u_scorchColor", kind: "vec3" },
  { name: "u_grassState", kind: "texture2d" },
  { name: "u_heightMap", kind: "texture2d" }
];

const INTERACTIVE_GRASS_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
// prd10.interactive-grass — dual WebGL2 + WebGPU clipmap grass shader marker.

layout(location = 0) in vec2 a_bladeData; // [t in 0..1 root->tip, side in -1..1]

uniform mat4 u_viewProjection;
uniform vec3 u_cameraPosition;
uniform float u_time;
uniform vec4 u_ringOrigins[4];       // [snapOriginX, snapOriginZ, cellSize, outerHalfCells]
uniform vec4 u_ringBounds[4];        // [innerHalfCells, instanceOffset, instanceCount, ringIndex]
uniform float u_ringCount;
uniform float u_grassRadius;
uniform vec4 u_bladeParams;          // [heightMin, heightMax, width, curve]
uniform vec4 u_windParams;           // [dirX, dirZ, strength, gustFreq]
uniform vec4 u_stateOriginExtent;    // [originX, originZ, worldExtent, invWorldExtent]
uniform vec4 u_terrainBounds;        // [originX, originZ, invSize, heightScale]
uniform vec4 u_speciesParams;        // [wildflowerRatio, reedRatio, clumpScale, seed]
uniform sampler2D u_grassState;      // RGBA8 toroidal ground memory
uniform sampler2D u_heightMap;       // R32F/RGBA8 heightfield (bypassed when heightScale == 0)

out vec3 v_worldPos;
out vec3 v_normal;
out float v_t;
out float v_bladeHash;
out float v_species;
out float v_scorch;
out float v_burn;
out float v_ao;

vec4 a3dGrassCellHash(vec2 cellId, float seed) {
  vec2 p = cellId + vec2(seed * 17.31, seed * 43.17);
  vec4 p4 = fract(vec4(p.xyxy) * vec4(0.1031, 0.1030, 0.0973, 0.1099));
  p4 += dot(p4, p4.wzxy + 33.33);
  return fract((p4.xxyz + p4.yzzw) * p4.zywx);
}

// Map a flat instance ID in O(1) to an exact (cellX, cellZ) inside a hollow square annulus.
ivec2 a3dAnnulusCell(int localId, int outerHalf, int innerHalf) {
  int width = outerHalf * 2;
  int band = outerHalf - innerHalf;
  int topBottomCount = width * band;
  if (localId < topBottomCount) {
    int cx = localId % width;
    int cz = localId / width;
    return ivec2(cx - outerHalf, -outerHalf + cz);
  }
  localId -= topBottomCount;
  if (localId < topBottomCount) {
    int cx = localId % width;
    int cz = localId / width;
    return ivec2(cx - outerHalf, innerHalf + cz);
  }
  localId -= topBottomCount;
  int midRows = innerHalf * 2;
  int sideCount = band * midRows;
  if (localId < sideCount) {
    int cx = localId % band;
    int cz = localId / band;
    return ivec2(-outerHalf + cx, -innerHalf + cz);
  }
  localId -= sideCount;
  int cx = localId % max(band, 1);
  int cz = localId / max(band, 1);
  return ivec2(innerHalf + cx, -innerHalf + cz);
}

void main() {
  int inst = gl_InstanceID;
  int ringCount = int(u_ringCount + 0.5);
  int chosenRing = 0;
  int localId = inst;
  for (int r = 0; r < 4; r++) {
    if (r >= ringCount) break;
    int startIdx = int(u_ringBounds[r].y + 0.5);
    int count = int(u_ringBounds[r].z + 0.5);
    if (inst >= startIdx && inst < startIdx + count) {
      chosenRing = r;
      localId = inst - startIdx;
      break;
    }
  }

  vec4 rOrig = u_ringOrigins[chosenRing];
  vec4 rBnd = u_ringBounds[chosenRing];
  int outerHalf = max(int(rOrig.w + 0.5), 1);
  int innerHalf = max(int(rBnd.x + 0.5), 0);
  float cellSize = max(rOrig.z, 0.01);

  ivec2 localCell = a3dAnnulusCell(localId, outerHalf, innerHalf);
  vec2 baseXZ = rOrig.xy + (vec2(localCell) + 0.5) * cellSize;
  // Quantized world cell ID keeps every blade strictly world-locked across camera movement.
  vec2 worldCellId = floor(baseXZ / cellSize + 0.5);
  vec4 h = a3dGrassCellHash(worldCellId, u_speciesParams.w);
  vec2 worldXZ = baseXZ + (h.xy - 0.5) * (cellSize * 0.92);

  // Terrain elevation lookup (zero when heightScale == 0).
  float groundY = 0.0;
  if (abs(u_terrainBounds.w) > 1e-5) {
    vec2 terrainUv = clamp((worldXZ - u_terrainBounds.xy) * u_terrainBounds.z, 0.0, 1.0);
    groundY = textureLod(u_heightMap, terrainUv, 0.0).r * u_terrainBounds.w;
  }

  // Persistent toroidal RGBA8 ground-memory lookup (trample, mow height, wildfire/scorch).
  vec2 stateDelta = abs(worldXZ - u_stateOriginExtent.xy);
  float halfExtent = u_stateOriginExtent.z * 0.5;
  vec2 trampleBend = vec2(0.0);
  float cutHeight = 1.0;
  float scorch = 0.0;
  float burn = 0.0;
  if (stateDelta.x < halfExtent && stateDelta.y < halfExtent && u_stateOriginExtent.w > 0.0) {
    vec2 stateUv = fract(worldXZ * u_stateOriginExtent.w);
    vec4 st = textureLod(u_grassState, stateUv, 0.0);
    trampleBend = clamp((st.rg * 255.0 - 128.0) / 127.0, -1.0, 1.0);
    cutHeight = st.b;
    float aByte = st.a * 255.0;
    if (aByte >= 160.0) {
      burn = clamp((aByte - 160.0) / 95.0, 0.0, 1.0);
      scorch = 0.55 + 0.45 * burn;
    } else {
      scorch = clamp(aByte / 159.0, 0.0, 1.0);
    }
  }

  // Smooth circular radius falloff.
  float camDist = length(worldXZ - u_cameraPosition.xz);
  float radiusFade = 1.0 - smoothstep(u_grassRadius * 0.78, u_grassRadius, camDist);

  // Species classification: 0 = grass, 1 = wildflower, 2 = tall golden reed.
  float speciesRoll = fract(h.z * 13.73 + h.w * 7.19);
  float species = 0.0;
  float speciesHeightMul = 1.0;
  float speciesWidthMul = 1.0;
  if (speciesRoll < u_speciesParams.x) {
    species = 1.0;
    speciesHeightMul = 1.18;
    speciesWidthMul = 1.45;
  } else if (speciesRoll < u_speciesParams.x + u_speciesParams.y) {
    species = 2.0;
    speciesHeightMul = 1.65;
    speciesWidthMul = 0.85;
  }

  // Clump macro-height modulation.
  float clump = 0.8 + 0.4 * sin(worldXZ.x * u_speciesParams.z + 0.7) * cos(worldXZ.y * u_speciesParams.z - 0.5);
  float bladeHeight = mix(u_bladeParams.x, u_bladeParams.y, h.w) * speciesHeightMul * clump * cutHeight * radiusFade;
  float trampleMag = min(length(trampleBend), 1.0);
  bladeHeight *= mix(1.0, 0.34, trampleMag);

  float t = a_bladeData.x;
  float side = a_bladeData.y;
  float yaw = h.z * 6.28318530718;
  vec2 facing = vec2(cos(yaw), sin(yaw));
  vec2 rightV = vec2(-facing.y, facing.x);

  // Multi-frequency rolling wind gust waves + tip flutter.
  vec2 windDir = normalize(u_windParams.xy + vec2(1e-5, 0.0));
  float gustPhase = dot(worldXZ, windDir) * u_windParams.w - u_time * (1.8 + u_windParams.z * 0.9);
  float gust = 0.55 + 0.45 * sin(gustPhase) + 0.25 * sin(gustPhase * 2.13 + worldXZ.x * 0.41);
  float flutter = sin(u_time * 6.4 + h.x * 6.2831853 + t * 2.5) * 0.08 * u_windParams.z;
  vec2 windLean = windDir * (u_windParams.z * gust * 0.45 + flutter) * (1.0 - 0.75 * trampleMag);

  // Quadratic-Bezier curved blade combining natural droop, wind gusts, and persistent trample memory.
  float naturalLean = u_bladeParams.w * (0.4 + 0.8 * h.y);
  vec2 totalLean = facing * naturalLean + windLean + trampleBend * 1.15;
  float bendWeight = t * t;
  vec2 horizOffset = totalLean * (bladeHeight * bendWeight);

  // Length-preserving vertical compression as the blade bends over.
  float leanSq = dot(totalLean, totalLean);
  float verticalScale = inversesqrt(1.0 + leanSq * bendWeight * 0.85);
  float widthTaper = mix(1.0, 0.06, t * t) * (1.0 + 0.35 * step(0.5, species) * smoothstep(0.65, 0.92, t));
  float bladeWidth = u_bladeParams.z * speciesWidthMul * widthTaper * (bladeHeight > 0.005 ? 1.0 : 0.0);

  vec3 localPos = vec3(
    worldXZ.x + horizOffset.x + rightV.x * (bladeWidth * side),
    groundY + bladeHeight * t * verticalScale,
    worldXZ.y + horizOffset.y + rightV.y * (bladeWidth * side)
  );

  // Analytical curved blade normal with cylindrical cross-section bevel for specular glint.
  vec3 tangent = normalize(vec3(totalLean.x * 2.0 * t, max(verticalScale, 0.15), totalLean.y * 2.0 * t));
  vec3 bitangent = vec3(rightV.x, 0.0, rightV.y);
  vec3 nBase = normalize(cross(bitangent, tangent));
  v_normal = normalize(nBase + bitangent * (side * 0.35));
  v_worldPos = localPos;
  v_t = t;
  v_bladeHash = h.z;
  v_species = species;
  v_scorch = scorch;
  v_burn = burn;
  v_ao = mix(0.32, 1.0, smoothstep(0.0, 0.72, t)) * mix(1.0, 0.65, trampleMag);

  gl_Position = u_viewProjection * vec4(localPos, 1.0);
}
`;

const INTERACTIVE_GRASS_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.interactive-grass — dual WebGL2 + WebGPU clipmap grass shader marker.

in vec3 v_worldPos;
in vec3 v_normal;
in float v_t;
in float v_bladeHash;
in float v_species;
in float v_scorch;
in float v_burn;
in float v_ao;

uniform vec3 u_cameraPosition;
uniform float u_time;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
uniform vec3 u_rootColor;
uniform vec3 u_tipColor;
uniform vec3 u_scorchColor;

out vec4 o_color;

vec3 a3dWildflowerColor(float h) {
  if (h < 0.28) return vec3(0.98, 0.80, 0.16); // buttercup gold
  if (h < 0.54) return vec3(0.72, 0.52, 0.96); // meadow lavender
  if (h < 0.78) return vec3(0.96, 0.34, 0.24); // field poppy coral
  return vec3(0.96, 0.96, 0.92);               // white clover
}

void main() {
  vec3 N = normalize(gl_FrontFacing ? v_normal : -v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);

  // Per-blade chlorophyll variation + root-to-tip gradient.
  vec3 rootCol = u_rootColor * (0.88 + 0.24 * v_bladeHash);
  vec3 tipCol = u_tipColor * (0.90 + 0.22 * fract(v_bladeHash * 3.7));
  vec3 albedo = mix(rootCol, tipCol, smoothstep(0.08, 0.95, v_t));

  // Optional wildflower blossom tips and tall golden-tipped reeds.
  if (v_species > 0.5 && v_species < 1.5) {
    float petalMask = smoothstep(0.66, 0.92, v_t);
    albedo = mix(albedo, a3dWildflowerColor(v_bladeHash), petalMask * (1.0 - v_scorch));
  } else if (v_species >= 1.5) {
    float reedTip = smoothstep(0.55, 0.96, v_t);
    albedo = mix(albedo, vec3(0.76, 0.64, 0.30), reedTip * (1.0 - v_scorch));
  }

  // Charred ash darkening when scorched.
  albedo = mix(albedo, u_scorchColor, clamp(v_scorch, 0.0, 1.0));

  // Wrap diffuse + sky hemisphere ambient + backlit subsurface sun translucency.
  float ndl = clamp((dot(N, L) + 0.35) / 1.35, 0.0, 1.0);
  float backLight = pow(clamp(dot(V, -L), 0.0, 1.0), 4.0) * smoothstep(0.15, 0.95, v_t);
  vec3 sss = albedo * vec3(1.15, 1.25, 0.45) * backLight * 0.75 * u_sunColor * (1.0 - 0.85 * v_scorch);

  vec3 H = normalize(L + V);
  float spec = pow(clamp(dot(N, H), 0.0, 1.0), 28.0) * 0.14 * (1.0 - v_scorch) * smoothstep(0.25, 1.0, v_t);

  vec3 hemi = mix(u_rootColor * 0.35, u_skyColor * 0.55, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 color = (albedo * (hemi + u_sunColor * ndl * 0.95) + sss + u_sunColor * spec) * v_ao;

  // Active cellular wildfire glowing ember / flame edge.
  if (v_burn > 0.01) {
    float flicker = 0.75 + 0.25 * sin(u_time * 18.0 + v_worldPos.x * 5.0 + v_worldPos.z * 7.0);
    float flameBand = smoothstep(0.05, 0.85, v_t) * v_burn * flicker;
    vec3 ember = mix(vec3(1.2, 0.22, 0.02), vec3(2.4, 1.35, 0.25), smoothstep(0.25, 0.95, v_burn * v_t));
    color += ember * flameBand;
  }

  o_color = vec4(color, 1.0);
}
`;

const INTERACTIVE_GRASS_VARYINGS_WGSL = /* wgsl */ `
struct GrassVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) t: f32,
  @location(3) bladeHash: f32,
  @location(4) species: f32,
  @location(5) scorch: f32,
  @location(6) burn: f32,
  @location(7) ao: f32,
};`;

const INTERACTIVE_GRASS_VERT_WGSL = /* wgsl */ `
// prd10.interactive-grass — dual WebGL2 + WebGPU clipmap grass shader marker.
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${INTERACTIVE_GRASS_VARYINGS_WGSL}

fn a3dGrassCellHash(cellId: vec2<f32>, seed: f32) -> vec4<f32> {
  let p = cellId + vec2<f32>(seed * 17.31, seed * 43.17);
  var p4 = fract(vec4<f32>(p.x, p.y, p.x, p.y) * vec4<f32>(0.1031, 0.1030, 0.0973, 0.1099));
  p4 = p4 + dot(p4, p4.wzxy + vec4<f32>(33.33));
  return fract((p4.xxyz + p4.yzzw) * p4.zywx);
}

fn a3dAnnulusCell(localIdIn: i32, outerHalf: i32, innerHalf: i32) -> vec2<i32> {
  var localId = localIdIn;
  let width = outerHalf * 2;
  let band = outerHalf - innerHalf;
  let topBottomCount = width * band;
  if (localId < topBottomCount) {
    let cx = localId % width;
    let cz = localId / width;
    return vec2<i32>(cx - outerHalf, -outerHalf + cz);
  }
  localId = localId - topBottomCount;
  if (localId < topBottomCount) {
    let cx = localId % width;
    let cz = localId / width;
    return vec2<i32>(cx - outerHalf, innerHalf + cz);
  }
  localId = localId - topBottomCount;
  let midRows = innerHalf * 2;
  let sideCount = band * midRows;
  if (localId < sideCount) {
    let cx = localId % band;
    let cz = localId / band;
    return vec2<i32>(-outerHalf + cx, -innerHalf + cz);
  }
  localId = localId - sideCount;
  let safeBand = max(band, 1);
  let cx = localId % safeBand;
  let cz = localId / safeBand;
  return vec2<i32>(innerHalf + cx, -innerHalf + cz);
}

@vertex fn vs_main(
  @location(0) a_bladeData: vec2<f32>,
  @builtin(instance_index) instanceIndex: u32
) -> GrassVarying {
  var out: GrassVarying;
  let inst = i32(instanceIndex);
  let ringCount = i32(aura.u_ringCount + 0.5);
  var chosenRing = 0;
  var localId = inst;
  for (var r = 0; r < 4; r = r + 1) {
    if (r >= ringCount) { break; }
    let startIdx = i32(aura.u_ringBounds[r].y + 0.5);
    let count = i32(aura.u_ringBounds[r].z + 0.5);
    if (inst >= startIdx && inst < startIdx + count) {
      chosenRing = r;
      localId = inst - startIdx;
      break;
    }
  }

  let rOrig = aura.u_ringOrigins[chosenRing];
  let rBnd = aura.u_ringBounds[chosenRing];
  let outerHalf = max(i32(rOrig.w + 0.5), 1);
  let innerHalf = max(i32(rBnd.x + 0.5), 0);
  let cellSize = max(rOrig.z, 0.01);

  let localCell = a3dAnnulusCell(localId, outerHalf, innerHalf);
  let baseXZ = rOrig.xy + (vec2<f32>(f32(localCell.x), f32(localCell.y)) + vec2<f32>(0.5)) * cellSize;
  let worldCellId = floor(baseXZ / cellSize + vec2<f32>(0.5));
  let h = a3dGrassCellHash(worldCellId, aura.u_speciesParams.w);
  let worldXZ = baseXZ + (h.xy - vec2<f32>(0.5)) * (cellSize * 0.92);

  var groundY = 0.0;
  if (abs(aura.u_terrainBounds.w) > 1e-5) {
    let terrainUv = clamp((worldXZ - aura.u_terrainBounds.xy) * aura.u_terrainBounds.z, vec2<f32>(0.0), vec2<f32>(1.0));
    groundY = textureSampleLevel(u_heightMapTexture, u_heightMapSampler, terrainUv, 0.0).r * aura.u_terrainBounds.w;
  }

  let stateDelta = abs(worldXZ - aura.u_stateOriginExtent.xy);
  let halfExtent = aura.u_stateOriginExtent.z * 0.5;
  var trampleBend = vec2<f32>(0.0);
  var cutHeight = 1.0;
  var scorch = 0.0;
  var burn = 0.0;
  if (stateDelta.x < halfExtent && stateDelta.y < halfExtent && aura.u_stateOriginExtent.w > 0.0) {
    let stateUv = fract(worldXZ * aura.u_stateOriginExtent.w);
    let st = textureSampleLevel(u_grassStateTexture, u_grassStateSampler, stateUv, 0.0);
    trampleBend = clamp((st.rg * 255.0 - vec2<f32>(128.0)) / 127.0, vec2<f32>(-1.0), vec2<f32>(1.0));
    cutHeight = st.b;
    let aByte = st.a * 255.0;
    if (aByte >= 160.0) {
      burn = clamp((aByte - 160.0) / 95.0, 0.0, 1.0);
      scorch = 0.55 + 0.45 * burn;
    } else {
      scorch = clamp(aByte / 159.0, 0.0, 1.0);
    }
  }

  let camDist = length(worldXZ - aura.u_cameraPosition.xz);
  let radiusFade = 1.0 - smoothstep(aura.u_grassRadius * 0.78, aura.u_grassRadius, camDist);

  let speciesRoll = fract(h.z * 13.73 + h.w * 7.19);
  var species = 0.0;
  var speciesHeightMul = 1.0;
  var speciesWidthMul = 1.0;
  if (speciesRoll < aura.u_speciesParams.x) {
    species = 1.0;
    speciesHeightMul = 1.18;
    speciesWidthMul = 1.45;
  } else if (speciesRoll < aura.u_speciesParams.x + aura.u_speciesParams.y) {
    species = 2.0;
    speciesHeightMul = 1.65;
    speciesWidthMul = 0.85;
  }

  let clump = 0.8 + 0.4 * sin(worldXZ.x * aura.u_speciesParams.z + 0.7) * cos(worldXZ.y * aura.u_speciesParams.z - 0.5);
  let trampleMag = min(length(trampleBend), 1.0);
  let bladeHeight = mix(aura.u_bladeParams.x, aura.u_bladeParams.y, h.w) * speciesHeightMul * clump * cutHeight * radiusFade * mix(1.0, 0.34, trampleMag);

  let t = a_bladeData.x;
  let side = a_bladeData.y;
  let yaw = h.z * 6.28318530718;
  let facing = vec2<f32>(cos(yaw), sin(yaw));
  let rightV = vec2<f32>(-facing.y, facing.x);

  let windDir = normalize(aura.u_windParams.xy + vec2<f32>(1e-5, 0.0));
  let gustPhase = dot(worldXZ, windDir) * aura.u_windParams.w - aura.u_time * (1.8 + aura.u_windParams.z * 0.9);
  let gust = 0.55 + 0.45 * sin(gustPhase) + 0.25 * sin(gustPhase * 2.13 + worldXZ.x * 0.41);
  let flutter = sin(aura.u_time * 6.4 + h.x * 6.2831853 + t * 2.5) * 0.08 * aura.u_windParams.z;
  let windLean = windDir * (aura.u_windParams.z * gust * 0.45 + flutter) * (1.0 - 0.75 * trampleMag);

  let naturalLean = aura.u_bladeParams.w * (0.4 + 0.8 * h.y);
  let totalLean = facing * naturalLean + windLean + trampleBend * 1.15;
  let bendWeight = t * t;
  let horizOffset = totalLean * (bladeHeight * bendWeight);

  let leanSq = dot(totalLean, totalLean);
  let verticalScale = inverseSqrt(1.0 + leanSq * bendWeight * 0.85);
  let widthTaper = mix(1.0, 0.06, t * t) * (1.0 + 0.35 * step(0.5, species) * smoothstep(0.65, 0.92, t));
  let bladeWidth = aura.u_bladeParams.z * speciesWidthMul * widthTaper * select(0.0, 1.0, bladeHeight > 0.005);

  let localPos = vec3<f32>(
    worldXZ.x + horizOffset.x + rightV.x * (bladeWidth * side),
    groundY + bladeHeight * t * verticalScale,
    worldXZ.y + horizOffset.y + rightV.y * (bladeWidth * side)
  );

  let tangent = normalize(vec3<f32>(totalLean.x * 2.0 * t, max(verticalScale, 0.15), totalLean.y * 2.0 * t));
  let bitangent = vec3<f32>(rightV.x, 0.0, rightV.y);
  let nBase = normalize(cross(bitangent, tangent));

  out.worldPos = localPos;
  out.normal = normalize(nBase + bitangent * (side * 0.35));
  out.t = t;
  out.bladeHash = h.z;
  out.species = species;
  out.scorch = scorch;
  out.burn = burn;
  out.ao = mix(0.32, 1.0, smoothstep(0.0, 0.72, t)) * mix(1.0, 0.65, trampleMag);

  let clip = aura.u_viewProjection * vec4<f32>(localPos, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

const INTERACTIVE_GRASS_FRAG_WGSL = /* wgsl */ `
// prd10.interactive-grass — dual WebGL2 + WebGPU clipmap grass shader marker.
/* @aura3d-bindings */
${INTERACTIVE_GRASS_VARYINGS_WGSL}

fn a3dWildflowerColor(h: f32) -> vec3<f32> {
  if (h < 0.28) { return vec3<f32>(0.98, 0.80, 0.16); }
  if (h < 0.54) { return vec3<f32>(0.72, 0.52, 0.96); }
  if (h < 0.78) { return vec3<f32>(0.96, 0.34, 0.24); }
  return vec3<f32>(0.96, 0.96, 0.92);
}

@fragment fn fs_main(
  in: GrassVarying,
  @builtin(front_facing) frontFacing: bool
) -> @location(0) vec4<f32> {
  let N = normalize(select(-in.normal, in.normal, frontFacing));
  let V = normalize(aura.u_cameraPosition - in.worldPos);
  let L = normalize(aura.u_sunDirection);

  let rootCol = aura.u_rootColor * (0.88 + 0.24 * in.bladeHash);
  let tipCol = aura.u_tipColor * (0.90 + 0.22 * fract(in.bladeHash * 3.7));
  var albedo = mix(rootCol, tipCol, smoothstep(0.08, 0.95, in.t));

  if (in.species > 0.5 && in.species < 1.5) {
    let petalMask = smoothstep(0.66, 0.92, in.t);
    albedo = mix(albedo, a3dWildflowerColor(in.bladeHash), petalMask * (1.0 - in.scorch));
  } else if (in.species >= 1.5) {
    let reedTip = smoothstep(0.55, 0.96, in.t);
    albedo = mix(albedo, vec3<f32>(0.76, 0.64, 0.30), reedTip * (1.0 - in.scorch));
  }

  albedo = mix(albedo, aura.u_scorchColor, clamp(in.scorch, 0.0, 1.0));

  let ndl = clamp((dot(N, L) + 0.35) / 1.35, 0.0, 1.0);
  let backLight = pow(clamp(dot(V, -L), 0.0, 1.0), 4.0) * smoothstep(0.15, 0.95, in.t);
  let sss = albedo * vec3<f32>(1.15, 1.25, 0.45) * backLight * 0.75 * aura.u_sunColor * (1.0 - 0.85 * in.scorch);

  let H = normalize(L + V);
  let spec = pow(clamp(dot(N, H), 0.0, 1.0), 28.0) * 0.14 * (1.0 - in.scorch) * smoothstep(0.25, 1.0, in.t);

  let hemi = mix(aura.u_rootColor * 0.35, aura.u_skyColor * 0.55, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  var color = (albedo * (hemi + aura.u_sunColor * ndl * 0.95) + sss + aura.u_sunColor * spec) * in.ao;

  if (in.burn > 0.01) {
    let flicker = 0.75 + 0.25 * sin(aura.u_time * 18.0 + in.worldPos.x * 5.0 + in.worldPos.z * 7.0);
    let flameBand = smoothstep(0.05, 0.85, in.t) * in.burn * flicker;
    let ember = mix(vec3<f32>(1.2, 0.22, 0.02), vec3<f32>(2.4, 1.35, 0.25), smoothstep(0.25, 0.95, in.burn * in.t));
    color = color + ember * flameBand;
  }

  return vec4<f32>(color, 1.0);
}
`;

/**
 * Dual WebGL2 (GLSL 300 es) + WebGPU (WGSL) `ShaderSources` for the camera-snapped
 * multi-ring clipmap interactive grass renderer (up to 200k blades in 1 draw).
 */
export function createInteractiveGrassShaderSources(options: InteractiveGrassShaderOptions = {}): ShaderSources {
  return {
    label: options.label ?? "prd10-interactive-grass",
    marker: "prd10.interactive-grass",
    vertex: INTERACTIVE_GRASS_VERT_GLSL,
    fragment: INTERACTIVE_GRASS_FRAG_GLSL,
    webgpu: {
      vertex: INTERACTIVE_GRASS_VERT_WGSL,
      fragment: INTERACTIVE_GRASS_FRAG_WGSL
    },
    portableBindings: INTERACTIVE_GRASS_PORTABLE_BINDINGS
  };
}
