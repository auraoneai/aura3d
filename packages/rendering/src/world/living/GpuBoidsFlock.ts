/**
 * WP-10 Living Worlds — Spatial-Hash GPU Boids (1M+ compute WGSL + deterministic
 * CPU/WebGL2 uniform-grid prefix-sum simulator), Turbulent Wind-Map Swirling
 * Leaves, and Kuramoto Phase-Synchronized Fireflies.
 *
 * Zero external asset downloads, zero top-level side effects, zero Three.js.
 * Dual WebGPU (WGSL compute + render) & WebGL2 (GLSL ES 3.00) shaders.
 */
import type { PortableShaderBinding, ShaderSources } from "../../RenderDevice.js";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "../../webgpu/ProjectionClip.js";

// ------------------------------------------------------------ Shared Math --

const TAU = Math.PI * 2;

export type Vec3Tuple = readonly [number, number, number];
export type RgbTuple = readonly [number, number, number];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function mulberry32(seed: number): () => number {
  let s = (seed | 0) ^ 0x6d2b79f5;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseColorRgb(color: string | RgbTuple | undefined, fallback: RgbTuple): RgbTuple {
  if (!color) return fallback;
  if (Array.isArray(color)) {
    const r = Number(color[0]);
    const g = Number(color[1]);
    const b = Number(color[2]);
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
      throw new RangeError("parseColorRgb: RGB components must be finite numbers");
    }
    return [clamp(r, 0, 10), clamp(g, 0, 10), clamp(b, 0, 10)];
  }
  if (typeof color === "string") {
    const hex = color.trim().replace(/^#/, "");
    if (hex.length === 3) {
      const r = parseInt(hex[0]! + hex[0]!, 16) / 255;
      const g = parseInt(hex[1]! + hex[1]!, 16) / 255;
      const b = parseInt(hex[2]! + hex[2]!, 16) / 255;
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
    } else if (hex.length === 6) {
      const r = parseInt(hex.slice(0, 2), 16) / 255;
      const g = parseInt(hex.slice(2, 4), 16) / 255;
      const b = parseInt(hex.slice(4, 6), 16) / 255;
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
    }
  }
  return fallback;
}

// ===========================================================================
// 1. SPATIAL-HASH GPU BOIDS (1M+ Compute WGSL + Deterministic CPU Fallback)
// ===========================================================================

export const BOIDS_MAX_COUNT = 1_048_576;

export type BoidPreset = "birds" | "fish-school" | "butterflies";

export const BOID_PRESETS: readonly BoidPreset[] = [
  "birds",
  "fish-school",
  "butterflies"
] as const;

export interface BoidPresetConfig {
  readonly preset: BoidPreset;
  readonly minSpeed: number;
  readonly maxSpeed: number;
  readonly neighborRadius: number;
  readonly separationRadius: number;
  readonly separationWeight: number;
  readonly alignmentWeight: number;
  readonly cohesionWeight: number;
  readonly speciesAvoidWeight: number;
  readonly boundaryTurnWeight: number;
  readonly colliderAvoidWeight: number;
  readonly wingFlapSpeed: number;
  readonly verticalDamping: number;
  readonly wanderJitter: number;
  readonly bodyScale: number;
  readonly palette: readonly RgbTuple[];
}

export const BOID_PRESET_CONFIGS: Readonly<Record<BoidPreset, BoidPresetConfig>> = Object.freeze({
  birds: Object.freeze({
    preset: "birds",
    minSpeed: 5.5,
    maxSpeed: 13.5,
    neighborRadius: 4.5,
    separationRadius: 1.4,
    separationWeight: 2.6,
    alignmentWeight: 1.45,
    cohesionWeight: 1.05,
    speciesAvoidWeight: 1.8,
    boundaryTurnWeight: 4.5,
    colliderAvoidWeight: 12.0,
    wingFlapSpeed: 8.5,
    verticalDamping: 0.25,
    wanderJitter: 0.35,
    bodyScale: 0.42,
    palette: Object.freeze([
      [0.86, 0.88, 0.92] as const,
      [0.24, 0.27, 0.34] as const,
      [0.58, 0.44, 0.32] as const,
      [0.74, 0.68, 0.56] as const
    ])
  }),
  "fish-school": Object.freeze({
    preset: "fish-school",
    minSpeed: 2.4,
    maxSpeed: 6.8,
    neighborRadius: 2.8,
    separationRadius: 0.85,
    separationWeight: 3.1,
    alignmentWeight: 2.2,
    cohesionWeight: 1.55,
    speciesAvoidWeight: 2.8,
    boundaryTurnWeight: 5.5,
    colliderAvoidWeight: 14.0,
    wingFlapSpeed: 11.0,
    verticalDamping: 0.62,
    wanderJitter: 0.22,
    bodyScale: 0.26,
    palette: Object.freeze([
      [0.18, 0.64, 0.88] as const,
      [0.95, 0.58, 0.16] as const,
      [0.86, 0.92, 0.96] as const,
      [0.94, 0.82, 0.22] as const
    ])
  }),
  butterflies: Object.freeze({
    preset: "butterflies",
    minSpeed: 0.9,
    maxSpeed: 2.9,
    neighborRadius: 2.6,
    separationRadius: 0.7,
    separationWeight: 1.8,
    alignmentWeight: 0.55,
    cohesionWeight: 0.72,
    speciesAvoidWeight: 0.9,
    boundaryTurnWeight: 3.4,
    colliderAvoidWeight: 8.5,
    wingFlapSpeed: 14.0,
    verticalDamping: 0.12,
    wanderJitter: 1.85,
    bodyScale: 0.18,
    palette: Object.freeze([
      [0.96, 0.52, 0.10] as const,
      [0.34, 0.68, 0.98] as const,
      [0.98, 0.86, 0.28] as const,
      [0.92, 0.44, 0.78] as const
    ])
  })
});

export type BoidCollider =
  | { readonly kind: "sphere"; readonly center: Vec3Tuple; readonly radius: number }
  | { readonly kind: "box"; readonly min: Vec3Tuple; readonly max: Vec3Tuple };

export interface BoidsBounds {
  readonly min: Vec3Tuple;
  readonly max: Vec3Tuple;
}

export interface SpatialHashBoidsOptions {
  readonly preset?: BoidPreset;
  readonly count?: number;
  /** Half-extents `[hx, hy, hz]` centered on origin, or explicit `{ min, max }` box. */
  readonly bounds?: Vec3Tuple | BoidsBounds;
  /** Number of distinct schooling species (`1..16`, default `1`, or `3` for `fish-school`). */
  readonly species?: number;
  readonly wingFlapSpeed?: number;
  readonly avoidColliders?: boolean;
  readonly colliders?: readonly BoidCollider[];
  readonly neighborRadius?: number;
  readonly separationRadius?: number;
  readonly maxSpeed?: number;
  readonly minSpeed?: number;
  readonly cellSize?: number;
  readonly seed?: number;
}

export interface SpatialHashIndex {
  readonly gridDimX: number;
  readonly gridDimY: number;
  readonly gridDimZ: number;
  readonly totalCells: number;
  readonly cellSize: number;
  readonly cellCounts: Uint32Array;
  readonly cellOffsets: Uint32Array;
  readonly boidCellIndices: Uint32Array;
  readonly boidLocalOffsets: Uint32Array;
  readonly sortedIndices: Uint32Array;
}

export interface BoidSnapshot {
  readonly position: Vec3Tuple;
  readonly velocity: Vec3Tuple;
  readonly species: number;
  readonly wingPhase: number;
}

export interface BoidsSimulationMetrics {
  readonly count: number;
  readonly preset: BoidPreset;
  readonly speciesCount: number;
  readonly centerOfMass: Vec3Tuple;
  readonly meanSpeed: number;
  readonly maxSpeed: number;
  readonly polarization: number;
  readonly activeCells: number;
  readonly maxBoidsPerCell: number;
  readonly colliderAvoidanceEvents: number;
}

export interface BoidMeshGeometry {
  readonly preset: BoidPreset;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  /** Per-vertex wing/tail articulation mask in `[-1, 1]` (left/right wing or tail distance). */
  readonly wingMasks: Float32Array;
  readonly indices: Uint16Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
}

function normalizeBoidsBounds(bounds?: Vec3Tuple | BoidsBounds): BoidsBounds {
  if (!bounds) {
    return { min: [-24, -10, -24], max: [24, 18, 24] };
  }
  if (Array.isArray(bounds)) {
    const [hx, hy, hz] = bounds;
    if (!Number.isFinite(hx) || !Number.isFinite(hy) || !Number.isFinite(hz) || hx <= 0 || hy <= 0 || hz <= 0) {
      throw new RangeError("SpatialHashBoidsSystem: bounds half-extents must be positive finite numbers");
    }
    return { min: [-hx, -hy, -hz], max: [hx, hy, hz] };
  }
  const b = bounds as BoidsBounds;
  const minX = b.min[0];
  const minY = b.min[1];
  const minZ = b.min[2];
  const maxX = b.max[0];
  const maxY = b.max[1];
  const maxZ = b.max[2];
  if (
    !Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(minZ) ||
    !Number.isFinite(maxX) || !Number.isFinite(maxY) || !Number.isFinite(maxZ) ||
    maxX <= minX || maxY <= minY || maxZ <= minZ
  ) {
    throw new RangeError("SpatialHashBoidsSystem: bounds min must be strictly less than max with finite coordinates");
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

/**
 * Deterministic exclusive prefix sum (`out[0] = 0`, `out[i + 1] = out[i] + counts[i]`).
 * Matches the Blelloch workgroup prefix-sum pass in the WebGPU compute pipeline.
 */
export function computeExclusivePrefixSum(counts: Uint32Array, out?: Uint32Array): Uint32Array {
  const n = counts.length;
  const offsets = out && out.length === n ? out : new Uint32Array(n);
  let running = 0;
  for (let i = 0; i < n; i += 1) {
    offsets[i] = running;
    running += counts[i]!;
  }
  return offsets;
}

/**
 * Deterministic CPU/WebGL2 uniform spatial-hash + exclusive prefix-sum boids
 * simulator matching the WebGPU 1M+ compute pipeline layout and steering rules.
 */
export class SpatialHashBoidsSystem {
  readonly preset: BoidPreset;
  readonly config: BoidPresetConfig;
  readonly count: number;
  readonly bounds: BoidsBounds;
  readonly speciesCount: number;
  readonly wingFlapSpeed: number;
  readonly avoidColliders: boolean;
  readonly neighborRadius: number;
  readonly separationRadius: number;
  readonly minSpeed: number;
  readonly maxSpeed: number;
  readonly cellSize: number;
  readonly gridDimX: number;
  readonly gridDimY: number;
  readonly gridDimZ: number;
  readonly totalCells: number;
  readonly seed: number;

  /** Packed `[x, y, z, ...]` positions (`3 * count`). */
  readonly positions: Float32Array;
  /** Packed `[vx, vy, vz, ...]` velocities (`3 * count`). */
  readonly velocities: Float32Array;
  /** Species ID per boid (`0 .. speciesCount - 1`). */
  readonly speciesIds: Uint8Array;
  /** Per-boid wing/tail cycle phase in radians. */
  readonly wingPhases: Float32Array;
  /** Per-boid uniform visual scale multiplier. */
  readonly scales: Float32Array;

  private readonly nextPositions: Float32Array;
  private readonly nextVelocities: Float32Array;
  private readonly cellCounts: Uint32Array;
  private readonly cellOffsets: Uint32Array;
  private readonly boidCellIndices: Uint32Array;
  private readonly boidLocalOffsets: Uint32Array;
  private readonly sortedIndices: Uint32Array;
  private readonly collidersList: BoidCollider[] = [];
  private simTime = 0;
  private lastColliderAvoidanceEvents = 0;

  constructor(options: SpatialHashBoidsOptions = {}) {
    const preset: BoidPreset = options.preset ?? "birds";
    if (!BOID_PRESETS.includes(preset)) {
      throw new RangeError(`SpatialHashBoidsSystem: unsupported preset "${String(preset)}"`);
    }
    const count = options.count ?? 256;
    if (!Number.isInteger(count) || count < 1 || count > BOIDS_MAX_COUNT) {
      throw new RangeError(`SpatialHashBoidsSystem: count must be an integer in [1, ${BOIDS_MAX_COUNT}]`);
    }
    const baseCfg = BOID_PRESET_CONFIGS[preset];
    const bounds = normalizeBoidsBounds(options.bounds);
    const defaultSpecies = preset === "fish-school" ? 3 : 1;
    const speciesCount = options.species ?? defaultSpecies;
    if (!Number.isInteger(speciesCount) || speciesCount < 1 || speciesCount > 16) {
      throw new RangeError("SpatialHashBoidsSystem: species must be an integer in [1, 16]");
    }
    const wingFlapSpeed = options.wingFlapSpeed ?? baseCfg.wingFlapSpeed;
    if (!Number.isFinite(wingFlapSpeed) || wingFlapSpeed < 0) {
      throw new RangeError("SpatialHashBoidsSystem: wingFlapSpeed must be a non-negative finite number");
    }
    const neighborRadius = options.neighborRadius ?? baseCfg.neighborRadius;
    const separationRadius = options.separationRadius ?? baseCfg.separationRadius;
    if (!Number.isFinite(neighborRadius) || neighborRadius <= 0) {
      throw new RangeError("SpatialHashBoidsSystem: neighborRadius must be a positive finite number");
    }
    if (!Number.isFinite(separationRadius) || separationRadius <= 0 || separationRadius > neighborRadius) {
      throw new RangeError("SpatialHashBoidsSystem: separationRadius must be in (0, neighborRadius]");
    }
    const minSpeed = options.minSpeed ?? baseCfg.minSpeed;
    const maxSpeed = options.maxSpeed ?? baseCfg.maxSpeed;
    if (!Number.isFinite(minSpeed) || !Number.isFinite(maxSpeed) || minSpeed <= 0 || maxSpeed < minSpeed) {
      throw new RangeError("SpatialHashBoidsSystem: minSpeed and maxSpeed must satisfy 0 < minSpeed <= maxSpeed");
    }
    const cellSize = options.cellSize ?? neighborRadius;
    if (!Number.isFinite(cellSize) || cellSize <= 0) {
      throw new RangeError("SpatialHashBoidsSystem: cellSize must be a positive finite number");
    }

    this.preset = preset;
    this.config = baseCfg;
    this.count = count;
    this.bounds = bounds;
    this.speciesCount = speciesCount;
    this.wingFlapSpeed = wingFlapSpeed;
    this.avoidColliders = options.avoidColliders ?? true;
    this.neighborRadius = neighborRadius;
    this.separationRadius = separationRadius;
    this.minSpeed = minSpeed;
    this.maxSpeed = maxSpeed;
    this.cellSize = cellSize;
    this.seed = Number.isFinite(options.seed) ? Math.floor(options.seed!) : 104729;

    const spanX = bounds.max[0] - bounds.min[0];
    const spanY = bounds.max[1] - bounds.min[1];
    const spanZ = bounds.max[2] - bounds.min[2];
    this.gridDimX = Math.max(1, Math.min(128, Math.ceil(spanX / cellSize)));
    this.gridDimY = Math.max(1, Math.min(128, Math.ceil(spanY / cellSize)));
    this.gridDimZ = Math.max(1, Math.min(128, Math.ceil(spanZ / cellSize)));
    this.totalCells = this.gridDimX * this.gridDimY * this.gridDimZ;

    this.positions = new Float32Array(count * 3);
    this.velocities = new Float32Array(count * 3);
    this.nextPositions = new Float32Array(count * 3);
    this.nextVelocities = new Float32Array(count * 3);
    this.speciesIds = new Uint8Array(count);
    this.wingPhases = new Float32Array(count);
    this.scales = new Float32Array(count);

    this.cellCounts = new Uint32Array(this.totalCells);
    this.cellOffsets = new Uint32Array(this.totalCells);
    this.boidCellIndices = new Uint32Array(count);
    this.boidLocalOffsets = new Uint32Array(count);
    this.sortedIndices = new Uint32Array(count);

    if (options.colliders) {
      this.setColliders(options.colliders);
    }
    this.reset(this.seed);
  }

  get time(): number {
    return this.simTime;
  }

  get colliders(): readonly BoidCollider[] {
    return this.collidersList;
  }

  setColliders(colliders: readonly BoidCollider[]): void {
    this.collidersList.length = 0;
    for (const c of colliders) {
      this.addCollider(c);
    }
  }

  addCollider(collider: BoidCollider): void {
    if (collider.kind === "sphere") {
      if (!Number.isFinite(collider.radius) || collider.radius <= 0) {
        throw new RangeError("SpatialHashBoidsSystem: sphere collider radius must be positive and finite");
      }
    } else if (collider.kind === "box") {
      if (
        collider.max[0] <= collider.min[0] ||
        collider.max[1] <= collider.min[1] ||
        collider.max[2] <= collider.min[2]
      ) {
        throw new RangeError("SpatialHashBoidsSystem: box collider min must be strictly less than max");
      }
    } else {
      throw new RangeError("SpatialHashBoidsSystem: unsupported collider kind");
    }
    this.collidersList.push(collider);
  }

  clearColliders(): void {
    this.collidersList.length = 0;
  }

  reset(seed = this.seed): void {
    const rng = mulberry32(seed);
    const { min, max } = this.bounds;
    const spanX = max[0] - min[0];
    const spanY = max[1] - min[1];
    const spanZ = max[2] - min[2];
    const speedMid = 0.5 * (this.minSpeed + this.maxSpeed);

    for (let i = 0; i < this.count; i += 1) {
      const i3 = i * 3;
      this.positions[i3] = min[0] + (0.1 + 0.8 * rng()) * spanX;
      this.positions[i3 + 1] = min[1] + (0.1 + 0.8 * rng()) * spanY;
      this.positions[i3 + 2] = min[2] + (0.1 + 0.8 * rng()) * spanZ;

      const theta = rng() * TAU;
      const phi = (rng() - 0.5) * Math.PI * (1 - this.config.verticalDamping * 0.65);
      const speed = speedMid * (0.75 + 0.5 * rng());
      const cosPhi = Math.cos(phi);
      this.velocities[i3] = Math.cos(theta) * cosPhi * speed;
      this.velocities[i3 + 1] = Math.sin(phi) * speed;
      this.velocities[i3 + 2] = Math.sin(theta) * cosPhi * speed;

      this.speciesIds[i] = i % this.speciesCount;
      this.wingPhases[i] = rng() * TAU;
      this.scales[i] = this.config.bodyScale * (0.82 + 0.36 * rng());
    }
    this.simTime = 0;
    this.lastColliderAvoidanceEvents = 0;
    this.buildSpatialIndex();
  }

  private positionToCellCoords(x: number, y: number, z: number): [number, number, number] {
    const { min } = this.bounds;
    const cx = clamp(Math.floor((x - min[0]) / this.cellSize), 0, this.gridDimX - 1);
    const cy = clamp(Math.floor((y - min[1]) / this.cellSize), 0, this.gridDimY - 1);
    const cz = clamp(Math.floor((z - min[2]) / this.cellSize), 0, this.gridDimZ - 1);
    return [cx, cy, cz];
  }

  /**
   * Build uniform-grid spatial hash:
   *  1. Count boids per cell & record local insertion slot
   *  2. Exclusive prefix sum over `cellCounts` -> `cellOffsets`
   *  3. Counting-sort scatter into `sortedIndices`
   */
  buildSpatialIndex(): SpatialHashIndex {
    this.cellCounts.fill(0);
    const gx = this.gridDimX;
    const gxy = gx * this.gridDimY;

    for (let i = 0; i < this.count; i += 1) {
      const i3 = i * 3;
      const [cx, cy, cz] = this.positionToCellCoords(
        this.positions[i3]!,
        this.positions[i3 + 1]!,
        this.positions[i3 + 2]!
      );
      const cellIdx = cx + cy * gx + cz * gxy;
      this.boidCellIndices[i] = cellIdx;
      const localSlot = this.cellCounts[cellIdx]!;
      this.boidLocalOffsets[i] = localSlot;
      this.cellCounts[cellIdx] = localSlot + 1;
    }

    computeExclusivePrefixSum(this.cellCounts, this.cellOffsets);

    for (let i = 0; i < this.count; i += 1) {
      const cellIdx = this.boidCellIndices[i]!;
      const dst = this.cellOffsets[cellIdx]! + this.boidLocalOffsets[i]!;
      this.sortedIndices[dst] = i;
    }

    return {
      gridDimX: this.gridDimX,
      gridDimY: this.gridDimY,
      gridDimZ: this.gridDimZ,
      totalCells: this.totalCells,
      cellSize: this.cellSize,
      cellCounts: this.cellCounts,
      cellOffsets: this.cellOffsets,
      boidCellIndices: this.boidCellIndices,
      boidLocalOffsets: this.boidLocalOffsets,
      sortedIndices: this.sortedIndices
    };
  }

  step(dt: number): SpatialHashIndex {
    if (!Number.isFinite(dt) || dt < 0) {
      throw new RangeError("SpatialHashBoidsSystem.step: dt must be a non-negative finite number");
    }
    if (dt === 0) {
      return this.buildSpatialIndex();
    }

    const clampedDt = Math.min(dt, 0.1);
    const index = this.buildSpatialIndex();
    const { min, max } = this.bounds;
    const marginX = Math.max(0.5, (max[0] - min[0]) * 0.12);
    const marginY = Math.max(0.5, (max[1] - min[1]) * 0.12);
    const marginZ = Math.max(0.5, (max[2] - min[2]) * 0.12);

    const nRadSq = this.neighborRadius * this.neighborRadius;
    const sRadSq = this.separationRadius * this.separationRadius;
    const gx = this.gridDimX;
    const gy = this.gridDimY;
    const gz = this.gridDimZ;
    const gxy = gx * gy;

    const cfg = this.config;
    const pos = this.positions;
    const vel = this.velocities;
    const nextPos = this.nextPositions;
    const nextVel = this.nextVelocities;
    const sorted = this.sortedIndices;
    const counts = this.cellCounts;
    const offsets = this.cellOffsets;
    const speciesArr = this.speciesIds;
    const checkColliders = this.avoidColliders && this.collidersList.length > 0;
    let colliderEvents = 0;

    for (let i = 0; i < this.count; i += 1) {
      const i3 = i * 3;
      const px = pos[i3]!;
      const py = pos[i3 + 1]!;
      const pz = pos[i3 + 2]!;
      let vx = vel[i3]!;
      let vy = vel[i3 + 1]!;
      let vz = vel[i3 + 2]!;
      const mySpecies = speciesArr[i]!;

      const [cx, cy, cz] = this.positionToCellCoords(px, py, pz);

      let sepX = 0, sepY = 0, sepZ = 0;
      let aliX = 0, aliY = 0, aliZ = 0;
      let cohX = 0, cohY = 0, cohZ = 0;
      let sameCount = 0;
      let sepCount = 0;
      let avoidX = 0, avoidY = 0, avoidZ = 0;

      const z0 = Math.max(0, cz - 1);
      const z1 = Math.min(gz - 1, cz + 1);
      const y0 = Math.max(0, cy - 1);
      const y1 = Math.min(gy - 1, cy + 1);
      const x0 = Math.max(0, cx - 1);
      const x1 = Math.min(gx - 1, cx + 1);

      for (let nz = z0; nz <= z1; nz += 1) {
        const zBase = nz * gxy;
        for (let ny = y0; ny <= y1; ny += 1) {
          const yzBase = zBase + ny * gx;
          for (let nx = x0; nx <= x1; nx += 1) {
            const cell = yzBase + nx;
            const cCount = counts[cell]!;
            if (cCount === 0) continue;
            const start = offsets[cell]!;
            const end = start + Math.min(cCount, 64);
            for (let k = start; k < end; k += 1) {
              const j = sorted[k]!;
              if (j === i) continue;
              const j3 = j * 3;
              const dx = px - pos[j3]!;
              const dy = py - pos[j3 + 1]!;
              const dz = pz - pos[j3 + 2]!;
              const distSq = dx * dx + dy * dy + dz * dz;
              if (distSq <= 1e-8 || distSq > nRadSq) continue;

              const otherSpecies = speciesArr[j]!;
              if (distSq < sRadSq) {
                const invD = 1.0 / Math.sqrt(distSq);
                const weight = invD * (1.0 - Math.sqrt(distSq) / this.separationRadius + 0.15);
                sepX += dx * weight;
                sepY += dy * weight;
                sepZ += dz * weight;
                sepCount += 1;
              }
              if (otherSpecies === mySpecies) {
                aliX += vel[j3]!;
                aliY += vel[j3 + 1]!;
                aliZ += vel[j3 + 2]!;
                cohX += pos[j3]!;
                cohY += pos[j3 + 1]!;
                cohZ += pos[j3 + 2]!;
                sameCount += 1;
              } else {
                const invD = 1.0 / (Math.sqrt(distSq) + 0.2);
                avoidX += dx * invD;
                avoidY += dy * invD;
                avoidZ += dz * invD;
              }
            }
          }
        }
      }

      let ax = 0;
      let ay = 0;
      let az = 0;

      if (sepCount > 0) {
        ax += (sepX / sepCount) * cfg.separationWeight;
        ay += (sepY / sepCount) * cfg.separationWeight;
        az += (sepZ / sepCount) * cfg.separationWeight;
      }
      if (sameCount > 0) {
        const invSame = 1.0 / sameCount;
        ax += (aliX * invSame - vx) * cfg.alignmentWeight * 0.5;
        ay += (aliY * invSame - vy) * cfg.alignmentWeight * 0.5;
        az += (aliZ * invSame - vz) * cfg.alignmentWeight * 0.5;

        ax += (cohX * invSame - px) * cfg.cohesionWeight * 0.45;
        ay += (cohY * invSame - py) * cfg.cohesionWeight * 0.45;
        az += (cohZ * invSame - pz) * cfg.cohesionWeight * 0.45;
      }
      if (this.speciesCount > 1) {
        ax += avoidX * cfg.speciesAvoidWeight * 0.35;
        ay += avoidY * cfg.speciesAvoidWeight * 0.35;
        az += avoidZ * cfg.speciesAvoidWeight * 0.35;
      }

      // Deterministic preset wander & kinematics.
      const phase = this.wingPhases[i]!;
      const t = this.simTime;
      const wAmp = cfg.wanderJitter;
      ax += Math.sin(t * 1.7 + i * 1.37 + phase) * wAmp;
      ay += Math.cos(t * 2.3 + i * 0.91 + phase * 0.5) * wAmp * (this.preset === "butterflies" ? 1.4 : 0.45);
      az += Math.cos(t * 1.4 + i * 1.83 - phase) * wAmp;

      // Vertical damping for fish schooling or soaring birds.
      ay -= vy * cfg.verticalDamping;

      // Soft boundary steering margins.
      const bTurn = cfg.boundaryTurnWeight;
      if (px < min[0] + marginX) ax += bTurn * (1.0 - (px - min[0]) / marginX);
      else if (px > max[0] - marginX) ax -= bTurn * (1.0 - (max[0] - px) / marginX);

      if (py < min[1] + marginY) ay += bTurn * (1.0 - (py - min[1]) / marginY);
      else if (py > max[1] - marginY) ay -= bTurn * (1.0 - (max[1] - py) / marginY);

      if (pz < min[2] + marginZ) az += bTurn * (1.0 - (pz - min[2]) / marginZ);
      else if (pz > max[2] - marginZ) az -= bTurn * (1.0 - (max[2] - pz) / marginZ);

      // Collider avoidance (spheres & AABBs).
      if (checkColliders) {
        const pad = this.separationRadius * 1.5;
        for (let c = 0; c < this.collidersList.length; c += 1) {
          const col = this.collidersList[c]!;
          if (col.kind === "sphere") {
            const dx = px - col.center[0];
            const dy = py - col.center[1];
            const dz = pz - col.center[2];
            const dist = Math.hypot(dx, dy, dz);
            const avoidR = col.radius + pad;
            if (dist < avoidR) {
              const nx = dist > 1e-6 ? dx / dist : 0;
              const ny = dist > 1e-6 ? dy / dist : 1;
              const nz = dist > 1e-6 ? dz / dist : 0;
              const push = (1.0 - dist / avoidR) * cfg.colliderAvoidWeight;
              ax += nx * push;
              ay += ny * push;
              az += nz * push;
              colliderEvents += 1;
            }
          } else {
            const cxp = clamp(px, col.min[0], col.max[0]);
            const cyp = clamp(py, col.min[1], col.max[1]);
            const czp = clamp(pz, col.min[2], col.max[2]);
            const dx = px - cxp;
            const dy = py - cyp;
            const dz = pz - czp;
            const dist = Math.hypot(dx, dy, dz);
            if (dist < pad) {
              const nx = dist > 1e-6 ? dx / dist : 0;
              const ny = dist > 1e-6 ? dy / dist : 1;
              const nz = dist > 1e-6 ? dz / dist : 0;
              const push = (1.0 - dist / pad) * cfg.colliderAvoidWeight;
              ax += nx * push;
              ay += ny * push;
              az += nz * push;
              colliderEvents += 1;
            }
          }
        }
      }

      vx += ax * clampedDt;
      vy += ay * clampedDt;
      vz += az * clampedDt;

      const speed = Math.hypot(vx, vy, vz);
      if (speed < 1e-6) {
        vx = this.minSpeed;
        vy = 0;
        vz = 0;
      } else if (speed < this.minSpeed) {
        const s = this.minSpeed / speed;
        vx *= s;
        vy *= s;
        vz *= s;
      } else if (speed > this.maxSpeed) {
        const s = this.maxSpeed / speed;
        vx *= s;
        vy *= s;
        vz *= s;
      }

      let npx = px + vx * clampedDt;
      let npy = py + vy * clampedDt;
      let npz = pz + vz * clampedDt;

      // Hard bounds containment + velocity reflection on contact.
      if (npx < min[0]) { npx = min[0]; vx = Math.abs(vx); }
      else if (npx > max[0]) { npx = max[0]; vx = -Math.abs(vx); }
      if (npy < min[1]) { npy = min[1]; vy = Math.abs(vy); }
      else if (npy > max[1]) { npy = max[1]; vy = -Math.abs(vy); }
      if (npz < min[2]) { npz = min[2]; vz = Math.abs(vz); }
      else if (npz > max[2]) { npz = max[2]; vz = -Math.abs(vz); }

      // Hard sphere collider push-out when avoidColliders is enabled.
      if (checkColliders) {
        for (let c = 0; c < this.collidersList.length; c += 1) {
          const col = this.collidersList[c]!;
          if (col.kind === "sphere") {
            const dx = npx - col.center[0];
            const dy = npy - col.center[1];
            const dz = npz - col.center[2];
            const dist = Math.hypot(dx, dy, dz);
            if (dist < col.radius) {
              const nx = dist > 1e-6 ? dx / dist : 0;
              const ny = dist > 1e-6 ? dy / dist : 1;
              const nz = dist > 1e-6 ? dz / dist : 0;
              npx = clamp(col.center[0] + nx * (col.radius + 0.02), min[0], max[0]);
              npy = clamp(col.center[1] + ny * (col.radius + 0.02), min[1], max[1]);
              npz = clamp(col.center[2] + nz * (col.radius + 0.02), min[2], max[2]);
            }
          }
        }
      }

      nextPos[i3] = npx;
      nextPos[i3 + 1] = npy;
      nextPos[i3 + 2] = npz;
      nextVel[i3] = vx;
      nextVel[i3 + 1] = vy;
      nextVel[i3 + 2] = vz;

      const speedNorm = clamp((Math.hypot(vx, vy, vz) - this.minSpeed) / Math.max(this.maxSpeed - this.minSpeed, 1e-4), 0, 1);
      const climbBoost = vy > 0.2 ? 1.25 : 0.85;
      this.wingPhases[i] = (phase + clampedDt * this.wingFlapSpeed * (0.85 + 0.45 * speedNorm) * climbBoost) % TAU;
    }

    pos.set(nextPos);
    vel.set(nextVel);
    this.simTime += clampedDt;
    this.lastColliderAvoidanceEvents = colliderEvents;
    return this.buildSpatialIndex();
  }

  getBoid(index: number): BoidSnapshot {
    if (!Number.isInteger(index) || index < 0 || index >= this.count) {
      throw new RangeError(`SpatialHashBoidsSystem.getBoid: index ${index} out of range [0, ${this.count - 1}]`);
    }
    const i3 = index * 3;
    return {
      position: [this.positions[i3]!, this.positions[i3 + 1]!, this.positions[i3 + 2]!],
      velocity: [this.velocities[i3]!, this.velocities[i3 + 1]!, this.velocities[i3 + 2]!],
      species: this.speciesIds[index]!,
      wingPhase: this.wingPhases[index]!
    };
  }

  /**
   * Pack `[posX, posY, posZ, scale, velX, velY, velZ, wingPhaseAndSpecies]`
   * (8 floats per boid) for 1-draw-call WebGL2/WebGPU instanced rendering.
   */
  packInstanceBuffer(out?: Float32Array): Float32Array {
    const needed = this.count * 8;
    const buf = out && out.length >= needed ? out : new Float32Array(needed);
    for (let i = 0; i < this.count; i += 1) {
      const i3 = i * 3;
      const o = i * 8;
      buf[o] = this.positions[i3]!;
      buf[o + 1] = this.positions[i3 + 1]!;
      buf[o + 2] = this.positions[i3 + 2]!;
      buf[o + 3] = this.scales[i]!;
      buf[o + 4] = this.velocities[i3]!;
      buf[o + 5] = this.velocities[i3 + 1]!;
      buf[o + 6] = this.velocities[i3 + 2]!;
      // Pack wingPhase in [0, TAU) plus species index in integer part of 16-radian buckets.
      buf[o + 7] = this.wingPhases[i]! + this.speciesIds[i]! * 16.0;
    }
    return buf;
  }

  getMetrics(): BoidsSimulationMetrics {
    let cx = 0, cy = 0, cz = 0;
    let hx = 0, hy = 0, hz = 0;
    let speedSum = 0;
    let maxSpd = 0;
    for (let i = 0; i < this.count; i += 1) {
      const i3 = i * 3;
      cx += this.positions[i3]!;
      cy += this.positions[i3 + 1]!;
      cz += this.positions[i3 + 2]!;
      const vx = this.velocities[i3]!;
      const vy = this.velocities[i3 + 1]!;
      const vz = this.velocities[i3 + 2]!;
      const spd = Math.hypot(vx, vy, vz);
      speedSum += spd;
      if (spd > maxSpd) maxSpd = spd;
      if (spd > 1e-6) {
        hx += vx / spd;
        hy += vy / spd;
        hz += vz / spd;
      }
    }
    let activeCells = 0;
    let maxBoidsPerCell = 0;
    for (let c = 0; c < this.totalCells; c += 1) {
      const n = this.cellCounts[c]!;
      if (n > 0) activeCells += 1;
      if (n > maxBoidsPerCell) maxBoidsPerCell = n;
    }
    const invN = 1 / this.count;
    return {
      count: this.count,
      preset: this.preset,
      speciesCount: this.speciesCount,
      centerOfMass: [cx * invN, cy * invN, cz * invN],
      meanSpeed: speedSum * invN,
      maxSpeed: maxSpd,
      polarization: Math.hypot(hx, hy, hz) * invN,
      activeCells,
      maxBoidsPerCell,
      colliderAvoidanceEvents: this.lastColliderAvoidanceEvents
    };
  }
}

// -------------------------------------------- Boid Procedural Mesh Builder --

/**
 * Generates zero-asset low-poly articulated mesh geometry for `"birds"`,
 * `"fish-school"`, or `"butterflies"` with `wingMasks` for GPU vertex animation.
 */
export function createBoidMeshGeometry(preset: BoidPreset = "birds"): BoidMeshGeometry {
  if (!BOID_PRESETS.includes(preset)) {
    throw new RangeError(`createBoidMeshGeometry: unsupported preset "${String(preset)}"`);
  }

  if (preset === "birds") {
    // Sleek bird silhouette: nose, dorsal spine, tail, left wingtip, right wingtip, ventral keel.
    const positions = new Float32Array([
       0.0,  0.02,  0.55, // 0: beak/nose
       0.0,  0.08,  0.05, // 1: chest dorsal
       0.0, -0.06,  0.02, // 2: chest ventral
       0.0,  0.01, -0.58, // 3: tail tip
      -0.95, 0.06, -0.08, // 4: left wingtip
      -0.38, 0.05,  0.14, // 5: left wing leading
       0.95, 0.06, -0.08, // 6: right wingtip
       0.38, 0.05,  0.14  // 7: right wing leading
    ]);
    const normals = new Float32Array([
       0.0,  0.25,  0.97,
       0.0,  1.0,   0.0,
       0.0, -1.0,   0.0,
       0.0,  0.35, -0.94,
      -0.25, 0.96,  0.0,
      -0.15, 0.98,  0.1,
       0.25, 0.96,  0.0,
       0.15, 0.98,  0.1
    ]);
    const uvs = new Float32Array([
      0.5, 1.0,  0.5, 0.55,  0.5, 0.5,  0.5, 0.0,
      0.0, 0.45, 0.25, 0.65, 1.0, 0.45, 0.75, 0.65
    ]);
    const wingMasks = new Float32Array([0.0, 0.0, 0.0, 0.0, 1.0, 0.45, 1.0, 0.45]);
    const indices = new Uint16Array([
      0, 1, 5,  0, 5, 2,  1, 3, 4,  1, 4, 5,  2, 5, 4,  2, 4, 3,
      0, 7, 1,  0, 2, 7,  1, 6, 3,  1, 7, 6,  2, 6, 7,  2, 3, 6
    ]);
    return {
      preset,
      positions,
      normals,
      uvs,
      wingMasks,
      indices,
      vertexCount: positions.length / 3,
      triangleCount: indices.length / 3
    };
  }

  if (preset === "fish-school") {
    // Hydrodynamic fish body + caudal tail fin (`wingMasks` stores axial undulation amplitude).
    const positions = new Float32Array([
       0.0,  0.0,   0.52, // 0: snout
       0.0,  0.18,  0.10, // 1: dorsal ridge
       0.0, -0.14,  0.10, // 2: ventral belly
      -0.12, 0.0,   0.08, // 3: left flank
       0.12, 0.0,   0.08, // 4: right flank
       0.0,  0.0,  -0.34, // 5: peduncle
       0.0,  0.22, -0.62, // 6: upper tail lobe
       0.0, -0.20, -0.62  // 7: lower tail lobe
    ]);
    const normals = new Float32Array([
       0.0,  0.0,  1.0,
       0.0,  1.0,  0.0,
       0.0, -1.0,  0.0,
      -1.0,  0.0,  0.0,
       1.0,  0.0,  0.0,
       0.0,  0.0, -1.0,
      -0.8,  0.4, -0.44,
       0.8, -0.4, -0.44
    ]);
    const uvs = new Float32Array([
      0.5, 1.0,  0.5, 0.65, 0.5, 0.65, 0.15, 0.65,
      0.85, 0.65, 0.5, 0.25, 0.5, 0.0, 0.5, 0.0
    ]);
    const wingMasks = new Float32Array([0.05, 0.2, 0.2, 0.2, 0.2, 0.65, 1.0, 1.0]);
    const indices = new Uint16Array([
      0, 1, 3,  0, 4, 1,  0, 3, 2,  0, 2, 4,
      1, 5, 3,  1, 4, 5,  2, 3, 5,  2, 5, 4,
      5, 6, 7,  5, 7, 6
    ]);
    return {
      preset,
      positions,
      normals,
      uvs,
      wingMasks,
      indices,
      vertexCount: positions.length / 3,
      triangleCount: indices.length / 3
    };
  }

  // Butterflies: thorax spine + dual wide forewings & hindwings.
  const positions = new Float32Array([
     0.0,  0.0,  0.26, // 0: head
     0.0,  0.0, -0.26, // 1: abdomen
    -0.68, 0.05, 0.32, // 2: left forewing tip
    -0.52, 0.02,-0.34, // 3: left hindwing tip
     0.68, 0.05, 0.32, // 4: right forewing tip
     0.52, 0.02,-0.34  // 5: right hindwing tip
  ]);
  const normals = new Float32Array([
    0, 1, 0,  0, 1, 0,  0, 1, 0,
    0, 1, 0,  0, 1, 0,  0, 1, 0
  ]);
  const uvs = new Float32Array([
    0.5, 0.9,  0.5, 0.1,  0.0, 1.0,
    0.1, 0.0,  1.0, 1.0,  0.9, 0.0
  ]);
  const wingMasks = new Float32Array([0.0, 0.0, 1.0, 0.85, 1.0, 0.85]);
  const indices = new Uint16Array([
    0, 1, 2,  1, 3, 2,
    0, 4, 1,  1, 4, 5
  ]);
  return {
    preset,
    positions,
    normals,
    uvs,
    wingMasks,
    indices,
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3
  };
}

// -------------------------------------- WebGPU 1M+ Spatial-Hash Compute WGSL --

export interface BoidsComputePipelineSources {
  readonly workgroupSize: number;
  readonly countCellsWgsl: string;
  readonly prefixSumWgsl: string;
  readonly scatterSortWgsl: string;
  readonly simulateBoidsWgsl: string;
}

const BOIDS_COMPUTE_STRUCTS_WGSL = /* wgsl */ `
struct BoidState {
  posScale: vec4<f32>, // xyz = position, w = scale
  velMeta: vec4<f32>,  // xyz = velocity, w = wingPhase + species * 16.0
};

struct BoidsUniforms {
  boundsMin: vec4<f32>,   // xyz = min, w = cellSize
  boundsMax: vec4<f32>,   // xyz = max, w = dt
  gridDims: vec4<u32>,    // xyz = gridDimX/Y/Z, w = boidCount
  radii: vec4<f32>,       // x = neighborRadius, y = separationRadius, z = minSpeed, w = maxSpeed
  weights: vec4<f32>,     // x = sep, y = align, z = coh, w = speciesAvoid
  kinematics: vec4<f32>,  // x = wingFlapSpeed, y = verticalDamping, z = wanderJitter, w = time
  colliderInfo: vec4<f32> // x = colliderCount, y = boundaryTurnWeight, z = colliderAvoidWeight, w = presetId
};

struct BoidSphereCollider {
  centerRadius: vec4<f32>, // xyz = center, w = radius
};

fn boidCellCoord(pos: vec3<f32>, boundsMin: vec3<f32>, cellSize: f32, dims: vec3<u32>) -> vec3<u32> {
  let rel = floor((pos - boundsMin) / max(cellSize, 1e-4));
  let cx = u32(clamp(rel.x, 0.0, f32(dims.x - 1u)));
  let cy = u32(clamp(rel.y, 0.0, f32(dims.y - 1u)));
  let cz = u32(clamp(rel.z, 0.0, f32(dims.z - 1u)));
  return vec3<u32>(cx, cy, cz);
}

fn boidCellLinear(c: vec3<u32>, dims: vec3<u32>) -> u32 {
  return c.x + c.y * dims.x + c.z * dims.x * dims.y;
}
`;

export const BOIDS_COUNT_CELLS_WGSL = /* wgsl */ `
// wp10.boids-count-cells — Uniform spatial-hash histogram pass (1M+ boids).
${BOIDS_COMPUTE_STRUCTS_WGSL}

@group(0) @binding(0) var<uniform> params: BoidsUniforms;
@group(0) @binding(1) var<storage, read> boidsIn: array<BoidState>;
@group(0) @binding(2) var<storage, read_write> cellCounts: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> boidCells: array<u32>;
@group(0) @binding(4) var<storage, read_write> boidLocalOffsets: array<u32>;

@compute @workgroup_size(64, 1, 1)
fn cs_count_cells(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= params.gridDims.w) { return; }
  let b = boidsIn[idx];
  let coord = boidCellCoord(b.posScale.xyz, params.boundsMin.xyz, params.boundsMin.w, params.gridDims.xyz);
  let cell = boidCellLinear(coord, params.gridDims.xyz);
  boidCells[idx] = cell;
  boidLocalOffsets[idx] = atomicAdd(&cellCounts[cell], 1u);
}
`;

export const BOIDS_PREFIX_SUM_WGSL = /* wgsl */ `
// wp10.boids-prefix-sum — Blelloch workgroup exclusive prefix-sum over spatial-hash cellCounts.
struct PrefixUniforms {
  elementCount: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
};

@group(0) @binding(0) var<uniform> prefixParams: PrefixUniforms;
@group(0) @binding(1) var<storage, read> countsIn: array<u32>;
@group(0) @binding(2) var<storage, read_write> offsetsOut: array<u32>;
@group(0) @binding(3) var<storage, read_write> blockSums: array<u32>;

var<workgroup> sharedScan: array<u32, 128>;

@compute @workgroup_size(64, 1, 1)
fn cs_prefix_sum(
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wid: vec3<u32>
) {
  let tid = lid.x;
  let base = wid.x * 128u;
  let ai = base + tid;
  let bi = base + tid + 64u;

  sharedScan[tid] = select(0u, countsIn[ai], ai < prefixParams.elementCount);
  sharedScan[tid + 64u] = select(0u, countsIn[bi], bi < prefixParams.elementCount);

  var offset = 1u;
  for (var d = 64u; d > 0u; d = d >> 1u) {
    workgroupBarrier();
    if (tid < d) {
      let i0 = offset * (2u * tid + 1u) - 1u;
      let i1 = offset * (2u * tid + 2u) - 1u;
      sharedScan[i1] = sharedScan[i1] + sharedScan[i0];
    }
    offset = offset << 1u;
  }

  if (tid == 0u) {
    blockSums[wid.x] = sharedScan[127u];
    sharedScan[127u] = 0u;
  }

  for (var d = 1u; d < 128u; d = d << 1u) {
    offset = offset >> 1u;
    workgroupBarrier();
    if (tid < d) {
      let i0 = offset * (2u * tid + 1u) - 1u;
      let i1 = offset * (2u * tid + 2u) - 1u;
      let tmp = sharedScan[i0];
      sharedScan[i0] = sharedScan[i1];
      sharedScan[i1] = sharedScan[i1] + tmp;
    }
  }
  workgroupBarrier();

  if (ai < prefixParams.elementCount) { offsetsOut[ai] = sharedScan[tid]; }
  if (bi < prefixParams.elementCount) { offsetsOut[bi] = sharedScan[tid + 64u]; }
}
`;

export const BOIDS_SCATTER_SORT_WGSL = /* wgsl */ `
// wp10.boids-scatter-sort — Counting-sort scatter into contiguous spatial-hash buckets.
${BOIDS_COMPUTE_STRUCTS_WGSL}

@group(0) @binding(0) var<uniform> params: BoidsUniforms;
@group(0) @binding(1) var<storage, read> boidsIn: array<BoidState>;
@group(0) @binding(2) var<storage, read> cellOffsets: array<u32>;
@group(0) @binding(3) var<storage, read> boidCells: array<u32>;
@group(0) @binding(4) var<storage, read> boidLocalOffsets: array<u32>;
@group(0) @binding(5) var<storage, read_write> boidsSorted: array<BoidState>;

@compute @workgroup_size(64, 1, 1)
fn cs_scatter_sort(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= params.gridDims.w) { return; }
  let cell = boidCells[idx];
  let dst = cellOffsets[cell] + boidLocalOffsets[idx];
  boidsSorted[dst] = boidsIn[idx];
}
`;

export const BOIDS_SIMULATE_WGSL = /* wgsl */ `
// wp10.boids-simulate — 27-neighbor spatial-hash flocking, schooling, collider avoidance & bounds containment.
${BOIDS_COMPUTE_STRUCTS_WGSL}

@group(0) @binding(0) var<uniform> params: BoidsUniforms;
@group(0) @binding(1) var<storage, read> boidsSorted: array<BoidState>;
@group(0) @binding(2) var<storage, read> cellCounts: array<u32>;
@group(0) @binding(3) var<storage, read> cellOffsets: array<u32>;
@group(0) @binding(4) var<storage, read> colliders: array<BoidSphereCollider>;
@group(0) @binding(5) var<storage, read_write> boidsOut: array<BoidState>;

@compute @workgroup_size(64, 1, 1)
fn cs_simulate_boids(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= params.gridDims.w) { return; }

  let me = boidsSorted[idx];
  let pos = me.posScale.xyz;
  var vel = me.velMeta.xyz;
  let meta = me.velMeta.w;
  let mySpecies = floor(meta / 16.0);
  let myPhase = meta - mySpecies * 16.0;

  let dims = params.gridDims.xyz;
  let c = boidCellCoord(pos, params.boundsMin.xyz, params.boundsMin.w, dims);
  let nRadSq = params.radii.x * params.radii.x;
  let sRadSq = params.radii.y * params.radii.y;

  var sep = vec3<f32>(0.0);
  var ali = vec3<f32>(0.0);
  var coh = vec3<f32>(0.0);
  var avoid = vec3<f32>(0.0);
  var sameCount = 0.0;
  var sepCount = 0.0;

  let minX = select(0u, c.x - 1u, c.x > 0u);
  let maxX = min(dims.x - 1u, c.x + 1u);
  let minY = select(0u, c.y - 1u, c.y > 0u);
  let maxY = min(dims.y - 1u, c.y + 1u);
  let minZ = select(0u, c.z - 1u, c.z > 0u);
  let maxZ = min(dims.z - 1u, c.z + 1u);

  for (var nz = minZ; nz <= maxZ; nz = nz + 1u) {
    for (var ny = minY; ny <= maxY; ny = ny + 1u) {
      for (var nx = minX; nx <= maxX; nx = nx + 1u) {
        let cell = boidCellLinear(vec3<u32>(nx, ny, nz), dims);
        let cnt = min(cellCounts[cell], 64u);
        let start = cellOffsets[cell];
        for (var k = 0u; k < cnt; k = k + 1u) {
          let j = start + k;
          if (j == idx) { continue; }
          let other = boidsSorted[j];
          let d = pos - other.posScale.xyz;
          let d2 = dot(d, d);
          if (d2 <= 1e-8 || d2 > nRadSq) { continue; }
          let dist = sqrt(d2);
          if (d2 < sRadSq) {
            sep = sep + (d / dist) * (1.0 - dist / params.radii.y + 0.15);
            sepCount = sepCount + 1.0;
          }
          let otherSpecies = floor(other.velMeta.w / 16.0);
          if (abs(otherSpecies - mySpecies) < 0.5) {
            ali = ali + other.velMeta.xyz;
            coh = coh + other.posScale.xyz;
            sameCount = sameCount + 1.0;
          } else {
            avoid = avoid + d / (dist + 0.2);
          }
        }
      }
    }
  }

  var acc = vec3<f32>(0.0);
  if (sepCount > 0.0) { acc = acc + (sep / sepCount) * params.weights.x; }
  if (sameCount > 0.0) {
    acc = acc + (ali / sameCount - vel) * params.weights.y * 0.5;
    acc = acc + (coh / sameCount - pos) * params.weights.z * 0.45;
  }
  acc = acc + avoid * params.weights.w * 0.35;

  let t = params.kinematics.w;
  let wander = vec3<f32>(
    sin(t * 1.7 + f32(idx) * 1.37 + myPhase),
    cos(t * 2.3 + f32(idx) * 0.91 + myPhase * 0.5) * 0.55,
    cos(t * 1.4 + f32(idx) * 1.83 - myPhase)
  ) * params.kinematics.z;
  acc = acc + wander;
  acc.y = acc.y - vel.y * params.kinematics.y;

  // Soft boundary containment margin.
  let span = params.boundsMax.xyz - params.boundsMin.xyz;
  let margin = max(vec3<f32>(0.5), span * 0.12);
  let turnW = params.colliderInfo.y;
  let loMask = clamp((params.boundsMin.xyz + margin - pos) / margin, vec3<f32>(0.0), vec3<f32>(1.0));
  let hiMask = clamp((pos - (params.boundsMax.xyz - margin)) / margin, vec3<f32>(0.0), vec3<f32>(1.0));
  acc = acc + (loMask - hiMask) * turnW;

  // Sphere collider avoidance.
  let colCount = u32(params.colliderInfo.x);
  let pad = params.radii.y * 1.5;
  for (var ci = 0u; ci < colCount; ci = ci + 1u) {
    let col = colliders[ci].centerRadius;
    let d = pos - col.xyz;
    let dist = length(d);
    let avoidR = col.w + pad;
    if (dist < avoidR) {
      let n = select(vec3<f32>(0.0, 1.0, 0.0), d / dist, dist > 1e-5);
      acc = acc + n * ((1.0 - dist / avoidR) * params.colliderInfo.z);
    }
  }

  let dt = clamp(params.boundsMax.w, 0.0, 0.1);
  vel = vel + acc * dt;
  let spd = length(vel);
  let clampedSpd = clamp(spd, params.radii.z, params.radii.w);
  vel = select(vec3<f32>(params.radii.z, 0.0, 0.0), vel * (clampedSpd / spd), spd > 1e-5);

  var nextPos = pos + vel * dt;
  nextPos = clamp(nextPos, params.boundsMin.xyz, params.boundsMax.xyz);
  let nextPhase = (myPhase + dt * params.kinematics.x) % 6.28318530718;

  boidsOut[idx] = BoidState(
    vec4<f32>(nextPos, me.posScale.w),
    vec4<f32>(vel, nextPhase + mySpecies * 16.0)
  );
}
`;

export function createBoidsComputeShaders(): BoidsComputePipelineSources {
  return {
    workgroupSize: 64,
    countCellsWgsl: BOIDS_COUNT_CELLS_WGSL,
    prefixSumWgsl: BOIDS_PREFIX_SUM_WGSL,
    scatterSortWgsl: BOIDS_SCATTER_SORT_WGSL,
    simulateBoidsWgsl: BOIDS_SIMULATE_WGSL
  };
}

// -------------------------------------- Dual GLSL + WGSL Boids Render Shader --

const BOIDS_RENDER_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_skyColor", kind: "vec3" },
  { name: "u_flockParams", kind: "vec4" }, // [presetMode: 0=bird,1=fish,2=butterfly, wingAmp, bankingScale, translucency]
  { name: "u_speciesColor0", kind: "vec3" },
  { name: "u_speciesColor1", kind: "vec3" },
  { name: "u_speciesColor2", kind: "vec3" }
];

const BOIDS_RENDER_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.boids-flock — dual WebGL2 + WebGPU instanced boids shader with wing-flap & tail undulation.

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in float a_wingMask;
layout(location = 4) in vec4 a_instancePosScale; // xyz = world pos, w = scale
layout(location = 5) in vec4 a_instanceVelMeta;  // xyz = velocity, w = wingPhase + species * 16.0

uniform mat4 u_viewProjection;
uniform vec4 u_flockParams;
uniform vec3 u_speciesColor0;
uniform vec3 u_speciesColor1;
uniform vec3 u_speciesColor2;

out vec3 v_worldPos;
out vec3 v_normal;
out vec3 v_color;
out vec2 v_uv;

void main() {
  vec3 vel = a_instanceVelMeta.xyz;
  float spd = length(vel);
  vec3 fwd = spd > 1e-5 ? vel / spd : vec3(0.0, 0.0, 1.0);
  vec3 upRef = abs(fwd.y) < 0.94 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 right = normalize(cross(upRef, fwd));
  vec3 up = cross(fwd, right);

  float meta = a_instanceVelMeta.w;
  float speciesIdx = floor(meta / 16.0);
  float phase = meta - speciesIdx * 16.0;

  vec3 localPos = a_position;
  vec3 localNorm = a_normal;
  float mode = u_flockParams.x;
  float wingAmp = u_flockParams.y;

  if (mode < 0.5 || mode > 1.5) {
    // Birds (0) & butterflies (2): symmetric wing-flap articulation around thorax spine.
    float flapAngle = sin(phase) * wingAmp * a_wingMask;
    float side = localPos.x >= 0.0 ? 1.0 : -1.0;
    float ca = cos(flapAngle * side);
    float sa = sin(flapAngle * side);
    float nx = localPos.x * ca - localPos.y * sa;
    float ny = localPos.x * sa + localPos.y * ca;
    localPos.x = nx;
    localPos.y = ny;
    localNorm = normalize(vec3(localNorm.x * ca - localNorm.y * sa, localNorm.x * sa + localNorm.y * ca, localNorm.z));
  } else {
    // Fish schooling (1): travelling sinusoidal caudal body-tail wave.
    float sway = sin(phase - localPos.z * 5.0) * wingAmp * 0.28 * a_wingMask;
    localPos.x += sway;
  }

  float scale = a_instancePosScale.w;
  vec3 worldPos = a_instancePosScale.xyz + (right * localPos.x + up * localPos.y + fwd * localPos.z) * scale;
  vec3 worldNorm = normalize(right * localNorm.x + up * localNorm.y + fwd * localNorm.z);

  vec3 tint = speciesIdx < 0.5 ? u_speciesColor0 : (speciesIdx < 1.5 ? u_speciesColor1 : u_speciesColor2);
  v_worldPos = worldPos;
  v_normal = worldNorm;
  v_color = tint;
  v_uv = a_uv;
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

const BOIDS_RENDER_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.boids-flock — dual WebGL2 + WebGPU instanced boids fragment shader.

in vec3 v_worldPos;
in vec3 v_normal;
in vec3 v_color;
in vec2 v_uv;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
uniform vec4 u_flockParams;

out vec4 o_color;

void main() {
  vec3 N = normalize(gl_FrontFacing ? v_normal : -v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);

  float ndl = clamp((dot(N, L) + 0.2) / 1.2, 0.0, 1.0);
  float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  float backLight = pow(clamp(dot(V, -L), 0.0, 1.0), 3.0) * u_flockParams.w;
  vec3 hemi = mix(v_color * 0.25, u_skyColor * 0.48, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 wingAccent = mix(vec3(0.88), vec3(1.12), v_uv.y);
  vec3 color = v_color * wingAccent * (hemi + u_sunColor * ndl) + u_sunColor * (backLight * 0.45 + rim * 0.18);
  o_color = vec4(color, 1.0);
}
`;

const BOIDS_VARYINGS_WGSL = /* wgsl */ `
struct BoidVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) color: vec3<f32>,
  @location(3) uv: vec2<f32>,
};`;

const BOIDS_RENDER_VERT_WGSL = /* wgsl */ `
// wp10.boids-flock — dual WebGL2 + WebGPU instanced boids shader.
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${BOIDS_VARYINGS_WGSL}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(3) a_wingMask: f32,
  @location(4) a_instancePosScale: vec4<f32>,
  @location(5) a_instanceVelMeta: vec4<f32>
) -> BoidVarying {
  var out: BoidVarying;
  let vel = a_instanceVelMeta.xyz;
  let spd = length(vel);
  let fwd = select(vec3<f32>(0.0, 0.0, 1.0), vel / spd, spd > 1e-5);
  let upRef = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(fwd.y) < 0.94);
  let right = normalize(cross(upRef, fwd));
  let up = cross(fwd, right);

  let meta = a_instanceVelMeta.w;
  let speciesIdx = floor(meta / 16.0);
  let phase = meta - speciesIdx * 16.0;

  var localPos = a_position;
  var localNorm = a_normal;
  let mode = aura.u_flockParams.x;
  let wingAmp = aura.u_flockParams.y;

  if (mode < 0.5 || mode > 1.5) {
    let flapAngle = sin(phase) * wingAmp * a_wingMask;
    let side = select(-1.0, 1.0, localPos.x >= 0.0);
    let ca = cos(flapAngle * side);
    let sa = sin(flapAngle * side);
    localPos = vec3<f32>(localPos.x * ca - localPos.y * sa, localPos.x * sa + localPos.y * ca, localPos.z);
    localNorm = normalize(vec3<f32>(localNorm.x * ca - localNorm.y * sa, localNorm.x * sa + localNorm.y * ca, localNorm.z));
  } else {
    localPos.x = localPos.x + sin(phase - localPos.z * 5.0) * wingAmp * 0.28 * a_wingMask;
  }

  let scale = a_instancePosScale.w;
  let worldPos = a_instancePosScale.xyz + (right * localPos.x + up * localPos.y + fwd * localPos.z) * scale;
  let worldNorm = normalize(right * localNorm.x + up * localNorm.y + fwd * localNorm.z);

  let tint = select(
    select(aura.u_speciesColor2, aura.u_speciesColor1, speciesIdx < 1.5),
    aura.u_speciesColor0,
    speciesIdx < 0.5
  );

  out.worldPos = worldPos;
  out.normal = worldNorm;
  out.color = tint;
  out.uv = a_uv;
  let clip = aura.u_viewProjection * vec4<f32>(worldPos, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

const BOIDS_RENDER_FRAG_WGSL = /* wgsl */ `
// wp10.boids-flock — dual WebGL2 + WebGPU instanced boids fragment shader.
/* @aura3d-bindings */
${BOIDS_VARYINGS_WGSL}

@fragment fn fs_main(
  in: BoidVarying,
  @builtin(front_facing) frontFacing: bool
) -> @location(0) vec4<f32> {
  let N = normalize(select(-in.normal, in.normal, frontFacing));
  let V = normalize(aura.u_cameraPosition - in.worldPos);
  let L = normalize(aura.u_sunDirection);

  let ndl = clamp((dot(N, L) + 0.2) / 1.2, 0.0, 1.0);
  let rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  let backLight = pow(clamp(dot(V, -L), 0.0, 1.0), 3.0) * aura.u_flockParams.w;
  let hemi = mix(in.color * 0.25, aura.u_skyColor * 0.48, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  let wingAccent = mix(vec3<f32>(0.88), vec3<f32>(1.12), in.uv.y);
  let color = in.color * wingAccent * (hemi + aura.u_sunColor * ndl) + aura.u_sunColor * (backLight * 0.45 + rim * 0.18);
  return vec4<f32>(color, 1.0);
}
`;

export function createBoidsRenderShaderSources(label = "wp10-boids-flock"): ShaderSources {
  return {
    label,
    marker: "wp10.boids-flock",
    vertex: BOIDS_RENDER_VERT_GLSL,
    fragment: BOIDS_RENDER_FRAG_GLSL,
    webgpu: {
      vertex: BOIDS_RENDER_VERT_WGSL,
      fragment: BOIDS_RENDER_FRAG_WGSL
    },
    portableBindings: BOIDS_RENDER_BINDINGS
  };
}

// ===========================================================================
// 2. TURBULENT WIND-MAP SWIRLING LEAVES (Sakura / Autumn / Confetti)
// ===========================================================================

export const LEAVES_MAX_COUNT = 250_000;

export type LeafPreset = "sakura" | "autumn" | "confetti";

export const LEAF_PRESETS: readonly LeafPreset[] = [
  "sakura",
  "autumn",
  "confetti"
] as const;

export interface LeafPresetConfig {
  readonly preset: LeafPreset;
  readonly fallSpeed: number;
  readonly flutterFrequency: number;
  readonly sizeRange: readonly [number, number];
  readonly drag: number;
  readonly palette: readonly RgbTuple[];
}

export const LEAF_PRESET_CONFIGS: Readonly<Record<LeafPreset, LeafPresetConfig>> = Object.freeze({
  sakura: Object.freeze({
    preset: "sakura",
    fallSpeed: 0.72,
    flutterFrequency: 3.8,
    sizeRange: [0.055, 0.11] as const,
    drag: 2.2,
    palette: Object.freeze([
      [0.99, 0.76, 0.85] as const,
      [0.98, 0.88, 0.92] as const,
      [0.95, 0.62, 0.76] as const,
      [1.00, 0.93, 0.96] as const
    ])
  }),
  autumn: Object.freeze({
    preset: "autumn",
    fallSpeed: 1.05,
    flutterFrequency: 2.9,
    sizeRange: [0.11, 0.22] as const,
    drag: 1.65,
    palette: Object.freeze([
      [0.84, 0.26, 0.08] as const,
      [0.92, 0.56, 0.11] as const,
      [0.72, 0.18, 0.09] as const,
      [0.95, 0.76, 0.18] as const
    ])
  }),
  confetti: Object.freeze({
    preset: "confetti",
    fallSpeed: 0.95,
    flutterFrequency: 6.4,
    sizeRange: [0.06, 0.12] as const,
    drag: 2.6,
    palette: Object.freeze([
      [0.98, 0.24, 0.36] as const,
      [0.18, 0.76, 0.98] as const,
      [0.99, 0.84, 0.18] as const,
      [0.34, 0.88, 0.44] as const
    ])
  })
});

export interface SwirlingLeavesOptions {
  readonly preset?: LeafPreset;
  readonly count?: number;
  readonly windTurbulence?: number;
  readonly swirlRadius?: number;
  readonly height?: number;
  readonly windDirection?: Vec3Tuple;
  readonly seed?: number;
}

/**
 * Analytic 3D divergence-free curl-wind + swirling eddy simulator for sakura
 * petals, autumn leaves, and celebratory confetti.
 */
export class SwirlingLeavesField {
  readonly preset: LeafPreset;
  readonly config: LeafPresetConfig;
  readonly count: number;
  readonly windTurbulence: number;
  readonly swirlRadius: number;
  readonly height: number;
  readonly windDirection: Vec3Tuple;
  readonly seed: number;

  readonly positions: Float32Array;
  readonly velocities: Float32Array;
  readonly rotations: Float32Array;
  readonly sizes: Float32Array;
  readonly paletteIndices: Uint8Array;
  readonly phases: Float32Array;
  private simTime = 0;

  constructor(options: SwirlingLeavesOptions = {}) {
    const preset: LeafPreset = options.preset ?? "sakura";
    if (!LEAF_PRESETS.includes(preset)) {
      throw new RangeError(`SwirlingLeavesField: unsupported preset "${String(preset)}"`);
    }
    const count = options.count ?? 2000;
    if (!Number.isInteger(count) || count < 1 || count > LEAVES_MAX_COUNT) {
      throw new RangeError(`SwirlingLeavesField: count must be an integer in [1, ${LEAVES_MAX_COUNT}]`);
    }
    const windTurbulence = options.windTurbulence ?? 1.25;
    if (!Number.isFinite(windTurbulence) || windTurbulence < 0) {
      throw new RangeError("SwirlingLeavesField: windTurbulence must be a non-negative finite number");
    }
    const swirlRadius = options.swirlRadius ?? 18;
    if (!Number.isFinite(swirlRadius) || swirlRadius <= 0) {
      throw new RangeError("SwirlingLeavesField: swirlRadius must be a positive finite number");
    }
    const height = options.height ?? Math.max(8, swirlRadius * 0.75);
    if (!Number.isFinite(height) || height <= 0) {
      throw new RangeError("SwirlingLeavesField: height must be a positive finite number");
    }

    const wDir = options.windDirection ?? [1.0, 0.0, 0.35];
    const wLen = Math.hypot(wDir[0], wDir[1], wDir[2]);
    this.windDirection = wLen > 1e-6 ? [wDir[0] / wLen, wDir[1] / wLen, wDir[2] / wLen] : [1, 0, 0];

    this.preset = preset;
    this.config = LEAF_PRESET_CONFIGS[preset];
    this.count = count;
    this.windTurbulence = windTurbulence;
    this.swirlRadius = swirlRadius;
    this.height = height;
    this.seed = Number.isFinite(options.seed) ? Math.floor(options.seed!) : 54321;

    this.positions = new Float32Array(count * 3);
    this.velocities = new Float32Array(count * 3);
    this.rotations = new Float32Array(count * 3);
    this.sizes = new Float32Array(count);
    this.paletteIndices = new Uint8Array(count);
    this.phases = new Float32Array(count);

    this.reset(this.seed);
  }

  get time(): number {
    return this.simTime;
  }

  reset(seed = this.seed): void {
    const rng = mulberry32(seed);
    const [minSz, maxSz] = this.config.sizeRange;
    const palCount = this.config.palette.length;
    for (let i = 0; i < this.count; i += 1) {
      const i3 = i * 3;
      const angle = rng() * TAU;
      const r = Math.sqrt(rng()) * this.swirlRadius;
      this.positions[i3] = Math.cos(angle) * r;
      this.positions[i3 + 1] = rng() * this.height;
      this.positions[i3 + 2] = Math.sin(angle) * r;

      this.velocities[i3] = this.windDirection[0] * 0.6;
      this.velocities[i3 + 1] = -this.config.fallSpeed;
      this.velocities[i3 + 2] = this.windDirection[2] * 0.6;

      this.rotations[i3] = rng() * TAU;
      this.rotations[i3 + 1] = rng() * TAU;
      this.rotations[i3 + 2] = rng() * TAU;

      this.sizes[i] = minSz + rng() * (maxSz - minSz);
      this.paletteIndices[i] = Math.floor(rng() * palCount);
      this.phases[i] = rng() * TAU;
    }
    this.simTime = 0;
  }

  /** Sample the turbulent wind + vortex field at world position `(x, y, z)` and time `t`. */
  sampleWind(x: number, y: number, z: number, t = this.simTime): Vec3Tuple {
    const turb = this.windTurbulence;
    const freq = 0.24;
    // Divergence-free analytic curl-like sinusoidal eddy basis.
    const cx = Math.sin(y * freq + t * 1.1) * Math.cos(z * freq * 0.8 - t * 0.7);
    const cy = Math.sin(z * freq * 0.9 + t * 0.85) * Math.cos(x * freq * 0.7 + t * 0.6) * 0.55;
    const cz = Math.cos(x * freq + t * 1.05) * Math.sin(y * freq * 0.85 + t * 0.5);

    // Gentle tangential swirl eddy inside swirlRadius.
    const distXZ = Math.hypot(x, z);
    const swirlEnvelope = Math.exp(-(distXZ * distXZ) / (this.swirlRadius * this.swirlRadius * 0.55));
    const swirlMag = turb * 0.85 * swirlEnvelope;
    const tx = distXZ > 1e-4 ? (-z / distXZ) * swirlMag : 0;
    const tz = distXZ > 1e-4 ? (x / distXZ) * swirlMag : 0;

    return [
      this.windDirection[0] * (0.9 + 0.6 * turb) + cx * turb + tx,
      this.windDirection[1] * 0.4 + cy * turb * 0.65,
      this.windDirection[2] * (0.9 + 0.6 * turb) + cz * turb + tz
    ];
  }

  step(dt: number): void {
    if (!Number.isFinite(dt) || dt < 0) {
      throw new RangeError("SwirlingLeavesField.step: dt must be a non-negative finite number");
    }
    if (dt === 0) return;

    const clampedDt = Math.min(dt, 0.1);
    this.simTime += clampedDt;
    const t = this.simTime;
    const drag = this.config.drag;
    const fall = this.config.fallSpeed;
    const flutterFreq = this.config.flutterFrequency;
    const rMax = this.swirlRadius;
    const hMax = this.height;

    for (let i = 0; i < this.count; i += 1) {
      const i3 = i * 3;
      let px = this.positions[i3]!;
      let py = this.positions[i3 + 1]!;
      let pz = this.positions[i3 + 2]!;
      let vx = this.velocities[i3]!;
      let vy = this.velocities[i3 + 1]!;
      let vz = this.velocities[i3 + 2]!;
      const ph = this.phases[i]!;

      const [wx, wy, wz] = this.sampleWind(px, py, pz, t);
      const flutter = Math.sin(t * flutterFreq + ph);
      const targetVx = wx + flutter * 0.45;
      const targetVy = wy - fall + Math.cos(t * flutterFreq * 1.3 + ph) * 0.28;
      const targetVz = wz + Math.cos(t * flutterFreq * 0.8 + ph) * 0.45;

      const alpha = 1.0 - Math.exp(-drag * clampedDt);
      vx += (targetVx - vx) * alpha;
      vy += (targetVy - vy) * alpha;
      vz += (targetVz - vz) * alpha;

      px += vx * clampedDt;
      py += vy * clampedDt;
      pz += vz * clampedDt;

      // Wrap smoothly inside cylindrical swirl volume.
      if (py < 0) py = hMax + (py % hMax);
      else if (py > hMax) py = py % hMax;

      const distXZ = Math.hypot(px, pz);
      if (distXZ > rMax) {
        const scale = (rMax * 0.96) / distXZ;
        px = -px * scale;
        pz = -pz * scale;
      }

      this.positions[i3] = px;
      this.positions[i3 + 1] = py;
      this.positions[i3 + 2] = pz;
      this.velocities[i3] = vx;
      this.velocities[i3 + 1] = vy;
      this.velocities[i3 + 2] = vz;

      this.rotations[i3] = (this.rotations[i3]! + (1.8 + Math.abs(flutter) * 2.2) * clampedDt) % TAU;
      this.rotations[i3 + 1] = (this.rotations[i3 + 1]! + (1.1 + this.windTurbulence * 0.9) * clampedDt) % TAU;
      this.rotations[i3 + 2] = (this.rotations[i3 + 2]! + Math.sin(t * 2.5 + ph) * 2.8 * clampedDt) % TAU;
    }
  }

  /** Pack `[x, y, z, size, rotX, rotY, rotZ, paletteIndex]` (8 floats per leaf). */
  packInstanceBuffer(out?: Float32Array): Float32Array {
    const needed = this.count * 8;
    const buf = out && out.length >= needed ? out : new Float32Array(needed);
    for (let i = 0; i < this.count; i += 1) {
      const i3 = i * 3;
      const o = i * 8;
      buf[o] = this.positions[i3]!;
      buf[o + 1] = this.positions[i3 + 1]!;
      buf[o + 2] = this.positions[i3 + 2]!;
      buf[o + 3] = this.sizes[i]!;
      buf[o + 4] = this.rotations[i3]!;
      buf[o + 5] = this.rotations[i3 + 1]!;
      buf[o + 6] = this.rotations[i3 + 2]!;
      buf[o + 7] = this.paletteIndices[i]!;
    }
    return buf;
  }
}

const LEAVES_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_leafParams", kind: "vec4" }, // [presetMode: 0=sakura,1=autumn,2=confetti, translucency, curl, time]
  { name: "u_palette0", kind: "vec3" },
  { name: "u_palette1", kind: "vec3" },
  { name: "u_palette2", kind: "vec3" },
  { name: "u_palette3", kind: "vec3" }
];

const LEAVES_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.swirling-leaves — dual WebGL2 + WebGPU instanced tumbling leaf/petal/confetti shader.

layout(location = 0) in vec2 a_quad;             // [-1..1] x [-1..1]
layout(location = 1) in vec4 a_instancePosSize;  // xyz = pos, w = size
layout(location = 2) in vec4 a_instanceRotPal;   // xyz = euler rad, w = paletteIdx

uniform mat4 u_viewProjection;
uniform vec4 u_leafParams;
uniform vec3 u_palette0;
uniform vec3 u_palette1;
uniform vec3 u_palette2;
uniform vec3 u_palette3;

out vec2 v_uv;
out vec3 v_worldPos;
out vec3 v_normal;
out vec3 v_color;

mat3 a3dEulerXYZ(vec3 r) {
  vec3 c = cos(r);
  vec3 s = sin(r);
  return mat3(
    c.y * c.z, c.y * s.z, -s.y,
    s.x * s.y * c.z - c.x * s.z, s.x * s.y * s.z + c.x * c.z, s.x * c.y,
    c.x * s.y * c.z + s.x * s.z, c.x * s.y * s.z - s.x * c.z, c.x * c.y
  );
}

void main() {
  mat3 R = a3dEulerXYZ(a_instanceRotPal.xyz);
  float cup = u_leafParams.z * (a_quad.x * a_quad.x - 0.35) * 0.28;
  vec3 local = vec3(a_quad.x, cup, a_quad.y * 1.25) * a_instancePosSize.w;
  vec3 worldPos = a_instancePosSize.xyz + R * local;
  vec3 worldNorm = normalize(R * vec3(0.0, 1.0, 0.0));

  float pIdx = a_instanceRotPal.w;
  vec3 col = pIdx < 0.5 ? u_palette0 : (pIdx < 1.5 ? u_palette1 : (pIdx < 2.5 ? u_palette2 : u_palette3));

  v_uv = a_quad * 0.5 + 0.5;
  v_worldPos = worldPos;
  v_normal = worldNorm;
  v_color = col;
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

const LEAVES_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.swirling-leaves — petal, autumn leaf, or rectangular confetti cutout + translucent shading.

in vec2 v_uv;
in vec3 v_worldPos;
in vec3 v_normal;
in vec3 v_color;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec4 u_leafParams;

out vec4 o_color;

void main() {
  vec2 p = v_uv * 2.0 - 1.0;
  float mode = u_leafParams.x;
  if (mode < 0.5) {
    // Sakura notched teardrop petal.
    float notch = smoothstep(0.5, 1.0, p.y) * (1.0 - smoothstep(0.0, 0.25, abs(p.x))) * 0.35;
    float d = dot(p * vec2(1.25, 1.0), p * vec2(1.25, 1.0)) + notch;
    if (d > 0.92) discard;
  } else if (mode < 1.5) {
    // Pointed autumn leaf silhouette.
    float taper = mix(1.0, 1.9, abs(p.y));
    float d = dot(vec2(p.x * taper, p.y), vec2(p.x * taper, p.y));
    if (d > 0.95) discard;
  }
  // Mode 2 = confetti rectangular strip (no discard).

  vec3 N = normalize(gl_FrontFacing ? v_normal : -v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);
  float ndl = clamp((dot(N, L) + 0.3) / 1.3, 0.0, 1.0);
  float sss = pow(clamp(dot(V, -L), 0.0, 1.0), 3.0) * u_leafParams.y;
  vec3 color = v_color * (0.35 + u_sunColor * (ndl + sss * 0.65));
  o_color = vec4(color, 1.0);
}
`;

const LEAVES_VARYINGS_WGSL = /* wgsl */ `
struct LeafVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) worldPos: vec3<f32>,
  @location(2) normal: vec3<f32>,
  @location(3) color: vec3<f32>,
};`;

const LEAVES_VERT_WGSL = /* wgsl */ `
// wp10.swirling-leaves — dual WebGL2 + WebGPU instanced tumbling leaf/petal/confetti shader.
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${LEAVES_VARYINGS_WGSL}

fn a3dEulerXYZ(r: vec3<f32>) -> mat3x3<f32> {
  let c = cos(r);
  let s = sin(r);
  return mat3x3<f32>(
    vec3<f32>(c.y * c.z, c.y * s.z, -s.y),
    vec3<f32>(s.x * s.y * c.z - c.x * s.z, s.x * s.y * s.z + c.x * c.z, s.x * c.y),
    vec3<f32>(c.x * s.y * c.z + s.x * s.z, c.x * s.y * s.z - s.x * c.z, c.x * c.y)
  );
}

@vertex fn vs_main(
  @location(0) a_quad: vec2<f32>,
  @location(1) a_instancePosSize: vec4<f32>,
  @location(2) a_instanceRotPal: vec4<f32>
) -> LeafVarying {
  var out: LeafVarying;
  let R = a3dEulerXYZ(a_instanceRotPal.xyz);
  let cup = aura.u_leafParams.z * (a_quad.x * a_quad.x - 0.35) * 0.28;
  let local = vec3<f32>(a_quad.x, cup, a_quad.y * 1.25) * a_instancePosSize.w;
  let worldPos = a_instancePosSize.xyz + R * local;
  let worldNorm = normalize(R * vec3<f32>(0.0, 1.0, 0.0));

  let pIdx = a_instanceRotPal.w;
  let col = select(
    select(
      select(aura.u_palette3, aura.u_palette2, pIdx < 2.5),
      aura.u_palette1,
      pIdx < 1.5
    ),
    aura.u_palette0,
    pIdx < 0.5
  );

  out.uv = a_quad * 0.5 + vec2<f32>(0.5);
  out.worldPos = worldPos;
  out.normal = worldNorm;
  out.color = col;
  let clip = aura.u_viewProjection * vec4<f32>(worldPos, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

const LEAVES_FRAG_WGSL = /* wgsl */ `
// wp10.swirling-leaves — dual WebGL2 + WebGPU leaf/petal/confetti fragment shader.
/* @aura3d-bindings */
${LEAVES_VARYINGS_WGSL}

@fragment fn fs_main(
  in: LeafVarying,
  @builtin(front_facing) frontFacing: bool
) -> @location(0) vec4<f32> {
  let p = in.uv * 2.0 - vec2<f32>(1.0);
  let mode = aura.u_leafParams.x;
  if (mode < 0.5) {
    let notch = smoothstep(0.5, 1.0, p.y) * (1.0 - smoothstep(0.0, 0.25, abs(p.x))) * 0.35;
    let sc = p * vec2<f32>(1.25, 1.0);
    if (dot(sc, sc) + notch > 0.92) { discard; }
  } else if (mode < 1.5) {
    let taper = mix(1.0, 1.9, abs(p.y));
    let sp = vec2<f32>(p.x * taper, p.y);
    if (dot(sp, sp) > 0.95) { discard; }
  }

  let N = normalize(select(-in.normal, in.normal, frontFacing));
  let V = normalize(aura.u_cameraPosition - in.worldPos);
  let L = normalize(aura.u_sunDirection);
  let ndl = clamp((dot(N, L) + 0.3) / 1.3, 0.0, 1.0);
  let sss = pow(clamp(dot(V, -L), 0.0, 1.0), 3.0) * aura.u_leafParams.y;
  let color = in.color * (0.35 + aura.u_sunColor * (ndl + sss * 0.65));
  return vec4<f32>(color, 1.0);
}
`;

export function createSwirlingLeavesShaderSources(label = "wp10-swirling-leaves"): ShaderSources {
  return {
    label,
    marker: "wp10.swirling-leaves",
    vertex: LEAVES_VERT_GLSL,
    fragment: LEAVES_FRAG_GLSL,
    webgpu: {
      vertex: LEAVES_VERT_WGSL,
      fragment: LEAVES_FRAG_WGSL
    },
    portableBindings: LEAVES_PORTABLE_BINDINGS
  };
}

// ===========================================================================
// 3. KURAMOTO PHASE-SYNCHRONIZED FIREFLIES
// ===========================================================================

export const FIREFLIES_MAX_COUNT = 100_000;

export interface KuramotoFirefliesOptions {
  readonly count?: number;
  readonly color?: string | RgbTuple;
  /** Kuramoto coupling constant K >= 0 (`0` = unsynchronized, `>= 1.5` = strong phase lock). */
  readonly syncPulse?: number;
  /** Volume extent `[width, height, depth]` in metres centered on origin (y in `[0.25, height]`). */
  readonly area?: Vec3Tuple;
  /** Base flash angular frequency in rad/s (default `2.2`). */
  readonly baseFrequency?: number;
  /** Natural frequency heterogeneity spread in rad/s (default `0.35`). */
  readonly frequencySpread?: number;
  /** Pulse sharpness exponent for bioluminescent flashes (default `3.0`). */
  readonly pulseSharpness?: number;
  /** Optional local coupling radius in metres; `0` = mean-field global coupling (O(N)). */
  readonly couplingRadius?: number;
  readonly seed?: number;
}

export interface KuramotoOrderParameter {
  /** Synchronization coherence `r in [0, 1]` (`0` = incoherent, `1` = perfectly synchronized). */
  readonly r: number;
  /** Mean collective phase angle `psi in [-PI, PI]`. */
  readonly psi: number;
}

/**
 * Kuramoto coupled-oscillator firefly swarm (`dθ_i/dt = ω_i + (K/N) Σ sin(θ_j - θ_i)`).
 * Supports O(N) exact mean-field coupling (`r * sin(psi - theta_i)`) and optional
 * finite-radius spatial coupling, plus gentle 3D nocturnal wander.
 */
export class KuramotoFirefliesField {
  readonly count: number;
  readonly color: RgbTuple;
  readonly syncPulse: number;
  readonly area: Vec3Tuple;
  readonly baseFrequency: number;
  readonly frequencySpread: number;
  readonly pulseSharpness: number;
  readonly couplingRadius: number;
  readonly seed: number;

  readonly positions: Float32Array;
  readonly velocities: Float32Array;
  readonly phases: Float32Array;
  readonly naturalFrequencies: Float32Array;
  readonly intensities: Float32Array;
  readonly sizes: Float32Array;
  private readonly nextPhases: Float32Array;
  private simTime = 0;

  constructor(options: KuramotoFirefliesOptions = {}) {
    const count = options.count ?? 400;
    if (!Number.isInteger(count) || count < 1 || count > FIREFLIES_MAX_COUNT) {
      throw new RangeError(`KuramotoFirefliesField: count must be an integer in [1, ${FIREFLIES_MAX_COUNT}]`);
    }
    const syncPulse = options.syncPulse ?? 1.8;
    if (!Number.isFinite(syncPulse) || syncPulse < 0) {
      throw new RangeError("KuramotoFirefliesField: syncPulse must be a non-negative finite number");
    }
    const area: Vec3Tuple = options.area ?? [24, 6, 24];
    if (
      !Number.isFinite(area[0]) || !Number.isFinite(area[1]) || !Number.isFinite(area[2]) ||
      area[0] <= 0 || area[1] <= 0 || area[2] <= 0
    ) {
      throw new RangeError("KuramotoFirefliesField: area extents must be positive finite numbers");
    }
    const baseFrequency = options.baseFrequency ?? 2.2;
    if (!Number.isFinite(baseFrequency) || baseFrequency <= 0) {
      throw new RangeError("KuramotoFirefliesField: baseFrequency must be positive and finite");
    }
    const frequencySpread = options.frequencySpread ?? 0.35;
    if (!Number.isFinite(frequencySpread) || frequencySpread < 0) {
      throw new RangeError("KuramotoFirefliesField: frequencySpread must be non-negative and finite");
    }
    const pulseSharpness = options.pulseSharpness ?? 3.0;
    if (!Number.isFinite(pulseSharpness) || pulseSharpness <= 0) {
      throw new RangeError("KuramotoFirefliesField: pulseSharpness must be positive and finite");
    }
    const couplingRadius = options.couplingRadius ?? 0;
    if (!Number.isFinite(couplingRadius) || couplingRadius < 0) {
      throw new RangeError("KuramotoFirefliesField: couplingRadius must be non-negative and finite");
    }

    this.count = count;
    this.color = parseColorRgb(options.color, [0.78, 1.0, 0.28]);
    this.syncPulse = syncPulse;
    this.area = area;
    this.baseFrequency = baseFrequency;
    this.frequencySpread = frequencySpread;
    this.pulseSharpness = pulseSharpness;
    this.couplingRadius = couplingRadius;
    this.seed = Number.isFinite(options.seed) ? Math.floor(options.seed!) : 918273;

    this.positions = new Float32Array(count * 3);
    this.velocities = new Float32Array(count * 3);
    this.phases = new Float32Array(count);
    this.nextPhases = new Float32Array(count);
    this.naturalFrequencies = new Float32Array(count);
    this.intensities = new Float32Array(count);
    this.sizes = new Float32Array(count);

    this.reset(this.seed);
  }

  get time(): number {
    return this.simTime;
  }

  reset(seed = this.seed): void {
    const rng = mulberry32(seed);
    const halfX = this.area[0] * 0.5;
    const height = this.area[1];
    const halfZ = this.area[2] * 0.5;

    for (let i = 0; i < this.count; i += 1) {
      const i3 = i * 3;
      this.positions[i3] = (rng() * 2 - 1) * halfX;
      this.positions[i3 + 1] = 0.25 + rng() * Math.max(0.1, height - 0.25);
      this.positions[i3 + 2] = (rng() * 2 - 1) * halfZ;

      this.velocities[i3] = (rng() - 0.5) * 0.5;
      this.velocities[i3 + 1] = (rng() - 0.5) * 0.2;
      this.velocities[i3 + 2] = (rng() - 0.5) * 0.5;

      // Uniformly distributed initial phases on [0, 2π) so r starts near 0.
      const theta = rng() * TAU;
      this.phases[i] = theta;
      // Box-Muller-like bounded frequency spread centered on baseFrequency.
      const u = (rng() + rng() + rng()) / 3.0 - 0.5;
      this.naturalFrequencies[i] = Math.max(0.1, this.baseFrequency + u * 2.0 * this.frequencySpread);
      this.sizes[i] = 0.08 + rng() * 0.09;
      this.intensities[i] = Math.pow(0.5 + 0.5 * Math.cos(theta), this.pulseSharpness);
    }
    this.simTime = 0;
  }

  /**
   * Computes the complex Kuramoto order parameter `r * e^(iψ) = (1/N) Σ e^(iθ_j)`.
   */
  computeOrderParameter(): KuramotoOrderParameter {
    let sumCos = 0;
    let sumSin = 0;
    for (let i = 0; i < this.count; i += 1) {
      const theta = this.phases[i]!;
      sumCos += Math.cos(theta);
      sumSin += Math.sin(theta);
    }
    const invN = 1 / this.count;
    const cx = sumCos * invN;
    const cy = sumSin * invN;
    return {
      r: clamp(Math.hypot(cx, cy), 0, 1),
      psi: Math.atan2(cy, cx)
    };
  }

  step(dt: number): KuramotoOrderParameter {
    if (!Number.isFinite(dt) || dt < 0) {
      throw new RangeError("KuramotoFirefliesField.step: dt must be a non-negative finite number");
    }
    if (dt === 0) return this.computeOrderParameter();

    const clampedDt = Math.min(dt, 0.1);
    const { r, psi } = this.computeOrderParameter();
    const K = this.syncPulse;
    const useLocal = this.couplingRadius > 0 && this.count <= 2048;
    const radSq = this.couplingRadius * this.couplingRadius;

    // 1. Advance Kuramoto oscillator phases.
    for (let i = 0; i < this.count; i += 1) {
      const theta = this.phases[i]!;
      let couplingTerm = 0;
      if (K > 0) {
        if (!useLocal) {
          // Exact identity: (K/N) Σ_j sin(θ_j - θ_i) = K * r * sin(ψ - θ_i).
          couplingTerm = K * r * Math.sin(psi - theta);
        } else {
          const i3 = i * 3;
          const px = this.positions[i3]!;
          const py = this.positions[i3 + 1]!;
          const pz = this.positions[i3 + 2]!;
          let s = 0;
          let neighbors = 0;
          for (let j = 0; j < this.count; j += 1) {
            const j3 = j * 3;
            const dx = this.positions[j3]! - px;
            const dy = this.positions[j3 + 1]! - py;
            const dz = this.positions[j3 + 2]! - pz;
            if (dx * dx + dy * dy + dz * dz <= radSq) {
              s += Math.sin(this.phases[j]! - theta);
              neighbors += 1;
            }
          }
          couplingTerm = neighbors > 0 ? (K / neighbors) * s : K * r * Math.sin(psi - theta);
        }
      }
      let nextTheta = (theta + (this.naturalFrequencies[i]! + couplingTerm) * clampedDt) % TAU;
      if (nextTheta < 0) nextTheta += TAU;
      this.nextPhases[i] = nextTheta;
    }

    this.phases.set(this.nextPhases);
    this.simTime += clampedDt;

    // 2. Advance gentle 3D wandering positions & update bioluminescent pulse intensities.
    const halfX = this.area[0] * 0.5;
    const height = this.area[1];
    const halfZ = this.area[2] * 0.5;
    const t = this.simTime;

    for (let i = 0; i < this.count; i += 1) {
      const i3 = i * 3;
      let px = this.positions[i3]!;
      let py = this.positions[i3 + 1]!;
      let pz = this.positions[i3 + 2]!;
      let vx = this.velocities[i3]!;
      let vy = this.velocities[i3 + 1]!;
      let vz = this.velocities[i3 + 2]!;

      const ax = Math.sin(t * 0.8 + i * 1.71) * 0.45 - vx * 0.65;
      const ay = Math.cos(t * 1.1 + i * 2.13) * 0.25 - vy * 0.8;
      const az = Math.cos(t * 0.75 + i * 1.39) * 0.45 - vz * 0.65;

      vx += ax * clampedDt;
      vy += ay * clampedDt;
      vz += az * clampedDt;
      px += vx * clampedDt;
      py += vy * clampedDt;
      pz += vz * clampedDt;

      if (px < -halfX) { px = -halfX; vx = Math.abs(vx); }
      else if (px > halfX) { px = halfX; vx = -Math.abs(vx); }
      if (py < 0.2) { py = 0.2; vy = Math.abs(vy); }
      else if (py > height) { py = height; vy = -Math.abs(vy); }
      if (pz < -halfZ) { pz = -halfZ; vz = Math.abs(vz); }
      else if (pz > halfZ) { pz = halfZ; vz = -Math.abs(vz); }

      this.positions[i3] = px;
      this.positions[i3 + 1] = py;
      this.positions[i3 + 2] = pz;
      this.velocities[i3] = vx;
      this.velocities[i3 + 1] = vy;
      this.velocities[i3 + 2] = vz;

      const phase = this.phases[i]!;
      this.intensities[i] = Math.pow(0.5 + 0.5 * Math.cos(phase), this.pulseSharpness);
    }

    return this.computeOrderParameter();
  }

  /** Pack `[x, y, z, size, intensity, phase, 0, 0]` (6 floats per firefly) for GPU billboards. */
  packInstanceBuffer(out?: Float32Array): Float32Array {
    const needed = this.count * 6;
    const buf = out && out.length >= needed ? out : new Float32Array(needed);
    for (let i = 0; i < this.count; i += 1) {
      const i3 = i * 3;
      const o = i * 6;
      buf[o] = this.positions[i3]!;
      buf[o + 1] = this.positions[i3 + 1]!;
      buf[o + 2] = this.positions[i3 + 2]!;
      buf[o + 3] = this.sizes[i]!;
      buf[o + 4] = this.intensities[i]!;
      buf[o + 5] = this.phases[i]!;
    }
    return buf;
  }
}

const FIREFLIES_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_fireflyColor", kind: "vec3" },
  { name: "u_fireflyParams", kind: "vec4" } // [hdrBoost, haloSoftness, minGlow, time]
];

const FIREFLIES_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.kuramoto-fireflies — dual WebGL2 + WebGPU bioluminescent firefly billboard shader.

layout(location = 0) in vec2 a_quad;            // [-1..1] x [-1..1]
layout(location = 1) in vec4 a_instancePosSize; // xyz = worldPos, w = size
layout(location = 2) in vec2 a_instanceGlow;    // x = intensity [0..1], y = phase

uniform mat4 u_viewProjection;
uniform vec3 u_cameraPosition;
uniform vec4 u_fireflyParams;

out vec2 v_quad;
out float v_intensity;

void main() {
  vec3 center = a_instancePosSize.xyz;
  vec3 toCam = normalize(u_cameraPosition - center + vec3(1e-5, 0.0, 0.0));
  vec3 upRef = abs(toCam.y) < 0.96 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 right = normalize(cross(upRef, toCam));
  vec3 up = cross(toCam, right);

  float glow = max(u_fireflyParams.z, a_instanceGlow.x);
  float radius = a_instancePosSize.w * (0.65 + 0.85 * glow);
  vec3 worldPos = center + (right * a_quad.x + up * a_quad.y) * radius;

  v_quad = a_quad;
  v_intensity = glow;
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

const FIREFLIES_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.kuramoto-fireflies — soft radial bioluminescent core + halo glow.

in vec2 v_quad;
in float v_intensity;

uniform vec3 u_fireflyColor;
uniform vec4 u_fireflyParams;

out vec4 o_color;

void main() {
  float r2 = dot(v_quad, v_quad);
  if (r2 > 1.0) discard;
  float r = sqrt(r2);
  float core = exp(-r2 * 14.0);
  float halo = pow(clamp(1.0 - r, 0.0, 1.0), max(1.0, u_fireflyParams.y));
  float energy = (core * 1.4 + halo * 0.65) * v_intensity * u_fireflyParams.x;
  vec3 col = mix(u_fireflyColor, vec3(1.0, 0.98, 0.88), clamp(core * 0.75, 0.0, 1.0)) * energy;
  o_color = vec4(col, clamp(halo * v_intensity, 0.0, 1.0));
}
`;

const FIREFLIES_VARYINGS_WGSL = /* wgsl */ `
struct FireflyVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) quad: vec2<f32>,
  @location(1) intensity: f32,
};`;

const FIREFLIES_VERT_WGSL = /* wgsl */ `
// wp10.kuramoto-fireflies — dual WebGL2 + WebGPU bioluminescent firefly billboard shader.
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${FIREFLIES_VARYINGS_WGSL}

@vertex fn vs_main(
  @location(0) a_quad: vec2<f32>,
  @location(1) a_instancePosSize: vec4<f32>,
  @location(2) a_instanceGlow: vec2<f32>
) -> FireflyVarying {
  var out: FireflyVarying;
  let center = a_instancePosSize.xyz;
  let toCam = normalize(aura.u_cameraPosition - center + vec3<f32>(1e-5, 0.0, 0.0));
  let upRef = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(toCam.y) < 0.96);
  let right = normalize(cross(upRef, toCam));
  let up = cross(toCam, right);

  let glow = max(aura.u_fireflyParams.z, a_instanceGlow.x);
  let radius = a_instancePosSize.w * (0.65 + 0.85 * glow);
  let worldPos = center + (right * a_quad.x + up * a_quad.y) * radius;

  out.quad = a_quad;
  out.intensity = glow;
  let clip = aura.u_viewProjection * vec4<f32>(worldPos, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

const FIREFLIES_FRAG_WGSL = /* wgsl */ `
// wp10.kuramoto-fireflies — soft radial bioluminescent core + halo glow.
/* @aura3d-bindings */
${FIREFLIES_VARYINGS_WGSL}

@fragment fn fs_main(in: FireflyVarying) -> @location(0) vec4<f32> {
  let r2 = dot(in.quad, in.quad);
  if (r2 > 1.0) { discard; }
  let r = sqrt(r2);
  let core = exp(-r2 * 14.0);
  let halo = pow(clamp(1.0 - r, 0.0, 1.0), max(1.0, aura.u_fireflyParams.y));
  let energy = (core * 1.4 + halo * 0.65) * in.intensity * aura.u_fireflyParams.x;
  let col = mix(aura.u_fireflyColor, vec3<f32>(1.0, 0.98, 0.88), clamp(core * 0.75, 0.0, 1.0)) * energy;
  return vec4<f32>(col, clamp(halo * in.intensity, 0.0, 1.0));
}
`;

export function createFirefliesShaderSources(label = "wp10-kuramoto-fireflies"): ShaderSources {
  return {
    label,
    marker: "wp10.kuramoto-fireflies",
    vertex: FIREFLIES_VERT_GLSL,
    fragment: FIREFLIES_FRAG_GLSL,
    webgpu: {
      vertex: FIREFLIES_VERT_WGSL,
      fragment: FIREFLIES_FRAG_WGSL
    },
    portableBindings: FIREFLIES_PORTABLE_BINDINGS
  };
}
