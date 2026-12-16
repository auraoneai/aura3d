/**
 * PRD-10 §7.1.6 / T4.6 — `world.water` builder types + `AuraWaterHandle`.
 *
 * The handle's `heightAt`/`normalAt`/`isUnderwater` run the same
 * `gerstnerEvaluate` twin the `a3d_prd10_gerstner` vertex chunk implements on
 * the GPU — one source for physics and pixels (§"one source").
 *
 * As with `world.terrain`, the builder is the lane-local
 * `AuraWorldNodeBuilder` facade until qr-request #135 lands the
 * `AuraSceneNode` union carve for world kinds.
 */
import type { AuraEnvironmentProfile } from "./environmentProfile.js";
import type { Texture } from "@aura3d/rendering";
import type { AuraSplineHandle } from "./spline.js";
import type { AuraColor, AuraVec3 } from "../index.js";
import type { AuraTiered, AuraWorldNodeBase } from "./types.js";
import { AuraWorldNodeBuilder, type AuraWorldShape } from "./terrain.js";
import {
  packGerstnerWaves,
  resolveGerstnerWaves,
  gerstnerEvaluate,
  sampleFourPointBuoyancy,
  WaterWakeField,
  type GerstnerWaveSpec,
  type GerstnerWaveUniforms
} from "@aura3d/rendering/world";

// ---------------------------------------------------------------- options --

export type AuraGerstnerWave = GerstnerWaveSpec;

export type AuraWaterShape = AuraWorldShape | { readonly kind: "infinite"; readonly radius: number };

export interface AuraWaterOptions extends AuraWorldNodeBase {
  /** Stable node id (diagnostics + water records); auto-assigned when omitted. */
  readonly id?: string;
  readonly kind: "ocean" | "lake" | "river" | "pool";
  readonly shape: AuraWaterShape;
  /** World Y of the rest surface, default 0. */
  readonly height?: number;
  readonly shallowColor?: AuraColor;
  readonly deepColor?: AuraColor;
  /** Beer-Lambert absorption per metre; default ocean `[0.45, 0.09, 0.06]`. */
  readonly absorption?: readonly [number, number, number];
  readonly scatterColor?: AuraColor;
  /** Wave field — presets resolve to 4/8 waves (§4.5 tier caps apply). */
  readonly waves?: readonly AuraGerstnerWave[] | "calm" | "moderate" | "rough";
  readonly environment?: AuraEnvironmentProfile;
  /** Linear RG encodes signed XZ flow (0.5 is still). UV repeats in world space. */
  readonly flowMap?: Texture;
  /** Metres per flow-map repeat in XZ, independent of the normals. Defaults to detailSize. */
  readonly flowMapSize?: number;
  /** Two phase-offset linear tangent normals, RG in [0,1]. */
  readonly normalMaps?: readonly [Texture, Texture];
  /** World metres per repeat. */
  readonly detailSize?: number;
  readonly reflectionScale?: number;
  readonly distortion?: number;
  readonly refractionStrength?: number;
  readonly opacity?: number;
  readonly causticStrength?: number;
  readonly causticScale?: number;
  readonly normalScale?: number;
  /** Signed metres per second, multiplied by the decoded RG direction when mapped. */
  readonly normalSpeed?: number;
  readonly reflection?: AuraTiered<"ibl" | "ssr" | "planar">;
  readonly reflectionLayers?: readonly string[];
  readonly refraction?: AuraTiered<boolean>;
  readonly foam?: { readonly shoreDepth?: number; readonly crest?: number };
  /** River: scroll the detail normals along this azimuth (degrees). */
  readonly flowDirectionDeg?: number;
  readonly underwater?: boolean;
  readonly caustics?: boolean;
  /** Physical water optics mode. Default `"sierra"` (opt-out via `"classic"`). */
  readonly optics?: "sierra" | "classic";
  /** Clear-water optical clarity multiplier (higher = clearer water; default `1.0`). */
  readonly clarity?: number;
  /** Suspended sediment/turbidity [0..1] (default `0.08`). */
  readonly turbidity?: number;
  /** Spectral wind slope strength multiplier (default `1.0`). */
  readonly windStrength?: number;
  /** Specular solar glint intensity multiplier (default `1.0`). */
  readonly sunGlint?: number;
  /** Enable interactive Kelvin V-wakes and splash ripples (default `true`). */
  readonly wake?: boolean;
}

export interface AuraWaterNode extends AuraWorldNodeBase {
  readonly kind: "water";
  readonly id: string;
  readonly options: AuraWaterOptions;
}

// ----------------------------------------------------------------- handle --

export interface WaterReflectionStatus {
  readonly requested: "ibl" | "ssr" | "planar";
  readonly active: "ibl" | "ssr" | "planar";
  readonly fallback?: "scene-copy-unavailable" | "capture-unavailable";
}

export interface AuraWaterBuoyancy {
  readonly height: number;
  readonly pitch: number;
  readonly roll: number;
  readonly normal: AuraVec3;
}

export interface AuraWaterHandle {
  /** Last completed draw per view. Undefined before this surface has drawn. */
  reflectionStatus(viewId?: string | number): WaterReflectionStatus | undefined;
  readonly id: string;
  /** Surface height at world (x, z) — the vertex shader's Gerstner sum. */
  heightAt(x: number, z: number, timeSeconds: number): number;
  normalAt(x: number, z: number, timeSeconds: number): AuraVec3;
  isUnderwater(point: AuraVec3, timeSeconds: number): boolean;
  /** Emit an expanding circular splash/impact ripple at world `(x, z)`. */
  ripple(x: number, z: number, strength?: number, radius?: number): void;
  /** Track a moving hull's Kelvin V-wake and entrained bubble-lace trail. */
  setWake(id: string, x: number, z: number, dirX: number, dirZ: number, speed: number, beam?: number): void;
  /** Stop tracking a hull wake by id (existing shed segments fade out naturally). */
  clearWake(id: string): void;
  /** Four-point bow/stern/port/starboard buoyancy sample (heave, pitch, roll, surface normal). */
  sampleBuoyancy(x: number, z: number, timeSeconds: number, length?: number, beam?: number, yawRad?: number): AuraWaterBuoyancy;
}

export interface WaterRecord {
  readonly node: AuraWaterNode;
  readonly options: AuraWaterOptions;
  readonly height: number;
  readonly waves: GerstnerWaveUniforms;
  readonly wakeField?: WaterWakeField;
  readonly reflections?: Map<string | number | null, WaterReflectionStatus>;
  readonly splineXZ?: readonly (readonly [number, number])[];
}

const waterRecords = new Map<string, WaterRecord>();

export function waterRecordFor(id: string): WaterRecord | null {
  return waterRecords.get(id) ?? null;
}

export function waterRecordIds(): readonly string[] {
  return [...waterRecords.keys()];
}

/** Lane-internal: the C-36 water handler clears records on scene swap. */
export function clearWaterRecords(): void {
  waterRecords.clear();
}

/**
 * Signed distance to the shape edge (m): positive inside, negative outside (capped at 8 m on both sides of a polygon,
 * 8 m outside a circle). It feeds the §8.6 Low shore term and clips the square grid to the shape: the water programs
 * discard fragments where the interpolated value is negative. Before GU47 phase 2 the outside of a polygon read the
 * distance to its nearest vertex as "inside" fallback and the outside of a circle read 0, so polygon and circle water
 * drew the whole square grid (aura-diamond-3d's 220 x 80 m harbor drew 220 x 220 m; the part past the bay refracted
 * the far plane and came out black).
 */
export function waterShoreDistance(record: WaterRecord, x: number, z: number): number {
  const s = record.options.shape;
  if (s.kind === "infinite") return 8;
  if (s.kind === "circle") return Math.max(-8, s.radius - Math.hypot(x - s.center[0], z - s.center[1]));
  const pts = s.kind === "polygon" ? s.points : record.splineXZ ?? [];
  let inside = false;
  let best = Infinity;
  for (let i = s.kind === "spline" ? 1 : 0, j = i === 0 ? pts.length - 1 : 0; i < pts.length; j = i++) {
    const [xi, zi] = pts[i]!;
    const [xj, zj] = pts[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    const ex = xj - xi, ez = zj - zi;
    const len2 = ex * ex + ez * ez;
    const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - xi) * ex + (z - zi) * ez) / len2)) : 0;
    best = Math.min(best, Math.hypot(x - (xi + t * ex), z - (zi + t * ez)));
  }
  if (s.kind === "spline") return Math.max(-8, Math.min(8, s.width * 0.5 - best));
  const d = Math.min(8, best);
  return inside || d < 1e-6 ? d : -d;
}

export const waterGridSize = 64;

export function gridBounds(record: WaterRecord): { extent: number; center: readonly [number, number] } {
  const shape = record.options.shape;
  if (shape.kind === "circle") return { extent: shape.radius * 2, center: shape.center };
  if (shape.kind === "infinite") return { extent: shape.radius * 2, center: [0, 0] };
  const points = shape.kind === "polygon" ? shape.points : record.splineXZ ?? [];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [px, pz] of points) {
    minX = Math.min(minX, px); maxX = Math.max(maxX, px);
    minZ = Math.min(minZ, pz); maxZ = Math.max(maxZ, pz);
  }
  const padding = shape.kind === "spline" ? shape.width : 0;
  return { extent: Math.max(maxX - minX, maxZ - minZ, 1) + padding, center: [(maxX + minX) / 2, (maxZ + minZ) / 2] };
}

/** Interpolate the same two displaced triangles per cell as WaterRuntime.buildGrid.
 * The wave parameter is the rest position, not the world XZ after displacement.
 * Walk towards the cell containing the world point using the residual at each
 * step. The steepness limit keeps the horizontal displacement non-expanding.
 */
function waterSurface(record: WaterRecord, x: number, z: number, t: number) {
  const { extent, center } = gridBounds(record);
  const step = extent / (waterGridSize - 1);
  const ox = center[0] - extent / 2, oz = center[1] - extent / 2;
  const vertex = (i: number, j: number) => gerstnerEvaluate(record.waves, ox + i * step, oz + j * step, t);
  let u = (x - ox) / step, v = (z - oz) / step;
  for (let k = 0; k < 16; k++) {
    const i = Math.max(0, Math.min(waterGridSize - 2, Math.floor(u)));
    const j = Math.max(0, Math.min(waterGridSize - 2, Math.floor(v)));
    const b = vertex(i + 1, j), d = vertex(i, j + 1);
    for (const half of [0, 1]) {
      const a = vertex(i + half, j + half);
      const ax = a.position[0], az = a.position[2];
      const bx = b.position[0] - ax, bz = b.position[2] - az;
      const dx = d.position[0] - ax, dz = d.position[2] - az;
      const det = bx * dz - bz * dx;
      if (Math.abs(det) < 1e-12) continue;
      const wb = ((x - ax) * dz - (z - az) * dx) / det;
      const wd = ((z - az) * bx - (x - ax) * bz) / det;
      const wa = 1 - wb - wd;
      if (Math.min(wa, wb, wd) < -1e-7) continue;
      const normal = (c: number) => wa * a.normal[c]! + wb * b.normal[c]! + wd * d.normal[c]!;
      const nx = normal(0), ny = normal(1), nz = normal(2);
      const len = Math.hypot(nx, ny, nz) || 1;
      return { height: record.height + wa * a.position[1] + wb * b.position[1] + wd * d.position[1],
        normal: [nx / len, ny / len, nz / len] as const };
    }
    const p = vertex(u, v).position;
    u += (x - p[0]) / step;
    v += (z - p[2]) / step;
  }
  // Outside the finite mesh, height and normal queries extend the analytic wave.
  const wave = vertex(u, v);
  return { height: record.height + wave.position[1], normal: wave.normal };
}

export function waterImmersion(record: WaterRecord, point: AuraVec3, t: number): boolean {
  const enabled = record.options.underwater ?? (record.options.kind === "ocean" || record.options.kind === "lake");
  return enabled && waterShoreDistance(record, point[0], point[2]) >= 0 &&
    point[1] < waterSurface(record, point[0], point[2], t).height;
}

export function createWaterHandle(record: WaterRecord): AuraWaterHandle {
  const heightAt = (x: number, z: number, t: number) => waterSurface(record, x, z, t).height;
  return {
    id: record.node.id,
    reflectionStatus: viewId => record.reflections?.get(viewId ?? null),
    heightAt,
    normalAt: (x, z, t) => waterSurface(record, x, z, t).normal,
    isUnderwater: (point, t) => waterImmersion(record, point, t),
    ripple: (x, z, strength, radius) => {
      if (record.options.wake === false) return;
      record.wakeField?.addRipple(x, z, strength, radius);
    },
    setWake: (id, x, z, dirX, dirZ, speed, beam) => {
      if (record.options.wake === false) return;
      record.wakeField?.setWake(id, x, z, dirX, dirZ, speed, beam);
    },
    clearWake: (id) => {
      record.wakeField?.clearWake(id);
    },
    sampleBuoyancy: (x, z, timeSeconds, length = 4.2, beam = 1.6, yawRad = 0) =>
      sampleFourPointBuoyancy(heightAt, x, z, timeSeconds, length, beam, yawRad)
  };
}

// ---------------------------------------------------------------- builder --

let waterSeq = 0;

export type AuraWaterBuilder = AuraWorldNodeBuilder<AuraWaterNode> & { readonly handle: AuraWaterHandle };

/** §7.1.6 `world.water(options)` — also the flag-on body of `water.surface`. */
export function worldWater(options: AuraWaterOptions): AuraWaterBuilder {
  if (!options.shape) throw new Error("world.water: shape is required");
  if (options.shape.kind === "infinite" && (!Number.isFinite(options.shape.radius) || options.shape.radius <= 0)) {
    throw new Error("world.water: infinite shape requires a positive radius");
  }
  const shape = options.shape;
  let splineXZ: [number, number][] | undefined;
  if (shape.kind === "circle" && (!(shape.radius > 0) || !Number.isFinite(shape.radius) || !shape.center.every(Number.isFinite))) {
    throw new RangeError("world.water: invalid circle");
  }
  if (shape.kind === "polygon" && (shape.points.length < 3 || shape.points.some(p => !p.every(Number.isFinite)))) {
    throw new RangeError("world.water: polygon requires three finite points");
  }
  if (shape.kind === "spline") {
    const path = shape.spline as AuraSplineHandle;
    if (!path || typeof path.pointAt !== "function" || !Number.isFinite(path.length) || path.length <= 0 ||
      !Number.isFinite(shape.width) || shape.width <= 0) throw new RangeError("world.water: invalid river spline or width");
    const segments = Math.min(512, Math.max(8, Math.ceil(path.length * 4 / shape.width)));
    splineXZ = Array.from({ length: segments + 1 }, (_, i) => {
      const [x, , z] = path.pointAt(i / segments);
      if (!Number.isFinite(x) || !Number.isFinite(z)) throw new RangeError("world.water: nonfinite river point");
      return [x, z];
    });
  }
  for (const map of [options.flowMap, ...(options.normalMaps ?? [])]) {
    if (map && (map.colorSpace !== "linear" || map.disposed)) throw new RangeError("world.water: expected live linear flow and normal maps");
  }
  if (options.normalMaps && options.normalMaps.length !== 2) throw new RangeError("world.water: two normal maps required");
  if (options.optics !== undefined && options.optics !== "sierra" && options.optics !== "classic") {
    throw new RangeError("world.water: invalid optics");
  }
  for (const key of ["height", "normalSpeed", "flowDirectionDeg", "normalScale", "reflectionScale", "distortion", "opacity",
    "refractionStrength", "causticScale", "causticStrength", "detailSize", "flowMapSize",
    "clarity", "turbidity", "windStrength", "sunGlint"] as const) {
    const value = options[key];
    if (value === undefined) continue;
    if (!Number.isFinite(value) || (key === "opacity" && value > 1) ||
        (key === "turbidity" && value > 1) ||
        ((key === "detailSize" || key === "flowMapSize" || key === "causticScale" || key === "clarity") && value <= 0) ||
        (value < 0 && key !== "height" && key !== "normalSpeed" && key !== "flowDirectionDeg")) {
      throw new RangeError(`world.water: invalid ${key}`);
    }
  }
  if (options.absorption && (options.absorption.length !== 3 ||
    !options.absorption.every(value => Number.isFinite(value) && value >= 0))) {
    throw new RangeError("world.water: invalid absorption");
  }
  const waves = resolveGerstnerWaves(options.waves);
  if (waves.length === 0) throw new Error("world.water: at least one wave is required");
  for (const w of waves) {
    if (!Number.isFinite(w.directionDeg) || !Number.isFinite(w.speed ?? 1)) throw new RangeError("world.water: invalid wave direction or speed");
    if (!Number.isFinite(w.wavelength) || w.wavelength <= 0) {
      throw new Error("world.water: wavelength must be positive metres");
    }
    if (!Number.isFinite(w.steepness) || w.steepness < 0) {
      throw new Error("world.water: steepness must be a non-negative number");
    }
  }
  const id = options.id ?? `water-${++waterSeq}`;
  const node: AuraWaterNode = {
    kind: "water",
    id,
    name: options.name ?? id,
    options
  };
  const record: WaterRecord = {
    node,
    options,
    reflections: new Map(),
    wakeField: new WaterWakeField(),
    height: options.height ?? options.environment?.waterLevel ?? 0,
    ...(splineXZ ? { splineXZ } : {}),
    waves: packGerstnerWaves(waves)
  };
  waterRecords.set(id, record);
  const builder = new AuraWorldNodeBuilder<AuraWaterNode>({ ...node }) as AuraWaterBuilder;
  Object.defineProperty(builder, "handle", { value: createWaterHandle(record), enumerable: true });
  return builder;
}
