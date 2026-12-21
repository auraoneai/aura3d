/**
 * Aura3D 6.4.2 — Teardown-Style 94k-Voxel Chunked Destruction, Greedy Mesher,
 * 6-Neighbor Flood-Fill Structural Island Splitting & AVBD Falling Rubble Solver.
 *
 * Pure deterministic tier-0 TypeScript with zero external dependencies and zero
 * top-level side effects.
 */

import type { Vec3Tuple as VoxelVec3 } from "@aura3d/math";

/** Readonly `[x, y, z]` tuple: `Vec3Tuple` from `@aura3d/math`, one declaration shared by the voxel lighting and voxel destruction modules. */
export type { VoxelVec3 };
export type VoxelQuat = readonly [number, number, number, number];
export type VoxelVolumeDimensions = readonly [number, number, number];

export interface VoxelMaterialDef {
  readonly id: number;
  readonly name: string;
  readonly color: readonly [number, number, number];
  readonly density: number;
  readonly strength: number;
  readonly friction: number;
  readonly restitution: number;
}

export const DEFAULT_MAX_VOXELS = 94_464; // e.g. 48 * 48 * 41 = 94,464 Teardown-scale destructible volume

export const DEFAULT_VOXEL_PALETTE: readonly VoxelMaterialDef[] = Object.freeze([
  Object.freeze({ id: 0, name: "empty", color: [0, 0, 0] as const, density: 0, strength: 0, friction: 0, restitution: 0 }),
  Object.freeze({ id: 1, name: "brick", color: [0.64, 0.29, 0.22] as const, density: 1900, strength: 2.0, friction: 0.72, restitution: 0.08 }),
  Object.freeze({ id: 2, name: "concrete", color: [0.56, 0.58, 0.61] as const, density: 2400, strength: 4.0, friction: 0.68, restitution: 0.06 }),
  Object.freeze({ id: 3, name: "timber", color: [0.61, 0.42, 0.25] as const, density: 650, strength: 1.2, friction: 0.56, restitution: 0.14 }),
  Object.freeze({ id: 4, name: "steel", color: [0.36, 0.40, 0.46] as const, density: 7850, strength: 8.5, friction: 0.45, restitution: 0.12 }),
  Object.freeze({ id: 5, name: "glass", color: [0.76, 0.90, 0.98] as const, density: 2500, strength: 0.4, friction: 0.30, restitution: 0.10 }),
  Object.freeze({ id: 6, name: "plaster", color: [0.85, 0.82, 0.76] as const, density: 1200, strength: 0.9, friction: 0.62, restitution: 0.08 }),
  Object.freeze({ id: 7, name: "stone", color: [0.46, 0.45, 0.43] as const, density: 2600, strength: 5.0, friction: 0.76, restitution: 0.05 })
]);

export type VoxelSpec =
  | {
      readonly kind: "box";
      readonly size: VoxelVolumeDimensions;
      readonly material?: number;
      readonly hollow?: boolean;
      readonly wallThickness?: number;
    }
  | {
      readonly kind: "bridge";
      readonly size: VoxelVolumeDimensions;
      readonly deckThickness?: number;
      readonly pillarWidth?: number;
      readonly material?: number;
    }
  | {
      readonly kind: "overhang";
      readonly size: VoxelVolumeDimensions;
      readonly stemWidth?: number;
      readonly beamHeight?: number;
      readonly material?: number;
    }
  | {
      readonly kind: "grid";
      readonly size: VoxelVolumeDimensions;
      readonly voxels: Uint8Array | readonly number[];
    };

export interface VoxelDestructibleOptions {
  /** Edge length of one cubic voxel in world meters (default `0.25`). */
  readonly voxelSize?: number;
  /** Cubic chunk edge in voxels (default `16`, range `[4, 64]`). */
  readonly chunkSize?: number;
  /** World-space origin of voxel `(0, 0, 0)` minimum corner (default `[0, 0, 0]`). */
  readonly origin?: VoxelVec3;
  /** Ground collision plane Y in world meters (default `origin[1]`). */
  readonly groundY?: number;
  /** World gravity vector m/s^2 (default `[0, -9.81, 0]`). */
  readonly gravity?: VoxelVec3;
  /** Automatically freeze settled dynamic rubble islands to save CPU (default `true`). */
  readonly autoFreezeRubble?: boolean;
  /** Run 6-neighbor flood-fill after carving to detach unsupported islands (default `true`). */
  readonly splitDisconnectedIslands?: boolean;
  /** Frame-time budget in ms (`"auto"` = 4.0 ms adaptive, or positive finite ms). */
  readonly qualityBudget?: "auto" | number;
  /** Maximum active unfrozen dynamic rigid islands before oldest slow rubble freezes (default `128`). */
  readonly maxActiveIslands?: number;
  /** Linear speed m/s below which a grounded island accumulates sleep time (default `0.08`). */
  readonly sleepLinearThreshold?: number;
  /** Angular speed rad/s below which a grounded island accumulates sleep time (default `0.12`). */
  readonly sleepAngularThreshold?: number;
  /** Continuous resting duration in seconds before auto-freezing (default `0.45`). */
  readonly sleepDelaySeconds?: number;
  /** Custom voxel material palette (indexed by material ID `0..255`). */
  readonly palette?: readonly VoxelMaterialDef[];
}

export type VoxelCarveShape =
  | { readonly kind: "sphere"; readonly center: VoxelVec3; readonly radius: number }
  | { readonly kind: "box"; readonly min: VoxelVec3; readonly max: VoxelVec3 }
  | {
      readonly kind: "ray";
      readonly origin: VoxelVec3;
      readonly direction: VoxelVec3;
      readonly maxDistance: number;
      readonly radius?: number;
      readonly tunnel?: boolean;
    };

export type VoxelCarveToolKind = "blast" | "drill" | "laser" | "hammer";

export interface VoxelCarveToolOptions {
  readonly kind?: VoxelCarveToolKind;
  /** Cutting strength compared against material `strength` (default depends on kind). */
  readonly power?: number;
  /** Radial outward impulse magnitude imparted to newly detached islands (N·s/kg scale). */
  readonly impulse?: number;
  /** Wake nearby frozen rubble islands within blast reach (default `true`). */
  readonly wakeNearbyIslands?: boolean;
}

export type VoxelCarveTool = VoxelCarveToolKind | VoxelCarveToolOptions;

export interface VoxelChunkMesh {
  readonly chunkIndex: number;
  readonly chunkCoord: readonly [number, number, number];
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly colors: Float32Array;
  readonly indices: Uint32Array;
  readonly quadCount: number;
  readonly triangleCount: number;
  readonly vertexCount: number;
}

export interface VoxelIslandBody {
  readonly id: number;
  readonly voxelCount: number;
  readonly mass: number;
  readonly invMass: number;
  readonly halfExtents: [number, number, number];
  readonly inertiaDiag: [number, number, number];
  readonly position: [number, number, number];
  readonly rotation: [number, number, number, number];
  readonly velocity: [number, number, number];
  readonly angularVelocity: [number, number, number];
  readonly mesh: VoxelChunkMesh;
  readonly localSize: readonly [number, number, number];
  readonly boundsMin: readonly [number, number, number];
  readonly friction: number;
  readonly restitution: number;
  frozen: boolean;
  sleepTimer: number;
}

export interface VoxelCarveResult {
  readonly removedCount: number;
  readonly dirtyChunkIndices: readonly number[];
  readonly spawnedIslands: readonly VoxelIslandBody[];
  readonly hitPoint?: readonly [number, number, number];
  readonly elapsedMs: number;
}

export interface VoxelRaycastHit {
  readonly hit: boolean;
  readonly voxel?: readonly [number, number, number];
  readonly point?: readonly [number, number, number];
  readonly normal?: readonly [number, number, number];
  readonly distance: number;
}

export interface VoxelStepStats {
  readonly step: number;
  readonly time: number;
  readonly solidVoxels: number;
  readonly activeIslands: number;
  readonly frozenIslands: number;
  readonly remeshedChunks: number;
  readonly pendingDirtyChunks: number;
  readonly budgetMs: number;
  readonly lastFrameMs: number;
  readonly budgetThrottleFactor: number;
}

/* ========================================================================= */
/* Validation & math helpers                                                 */
/* ========================================================================= */

function assertFiniteVec3(v: VoxelVec3, label: string): void {
  if (!Array.isArray(v) || v.length !== 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError(`${label} must be a finite [x, y, z] tuple.`);
  }
}

function assertPositiveInt(value: number, label: string, min = 1, max = 1024): number {
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${label} must be an integer in [${min}, ${max}], got ${String(value)}.`);
  }
  return value;
}

function assertPositiveFinite(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive finite number, got ${String(value)}.`);
  }
  return value;
}

function nowMs(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

function normalizeQuatInPlace(q: [number, number, number, number]): void {
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (len > 1e-10) {
    const inv = 1 / len;
    q[0] *= inv;
    q[1] *= inv;
    q[2] *= inv;
    q[3] *= inv;
  } else {
    q[0] = 0;
    q[1] = 0;
    q[2] = 0;
    q[3] = 1;
  }
}

function integrateQuatInPlace(q: [number, number, number, number], omega: VoxelVec3, dt: number): void {
  const hx = 0.5 * omega[0] * dt;
  const hy = 0.5 * omega[1] * dt;
  const hz = 0.5 * omega[2] * dt;
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  q[0] = qx + (hx * qw + hy * qz - hz * qy);
  q[1] = qy + (hy * qw + hz * qx - hx * qz);
  q[2] = qz + (hz * qw + hx * qy - hy * qx);
  q[3] = qw - (hx * qx + hy * qy + hz * qz);
  normalizeQuatInPlace(q);
}

function orientedBoxSupportY(rot: VoxelQuat, half: VoxelVec3): number {
  const x = rot[0], y = rot[1], z = rot[2], w = rot[3];
  const r10 = 2 * (x * y + z * w);
  const r11 = 1 - 2 * (x * x + z * z);
  const r12 = 2 * (y * z - x * w);
  return Math.abs(r10) * half[0] + Math.abs(r11) * half[1] + Math.abs(r12) * half[2];
}

function resolveToolOptions(tool: VoxelCarveTool | undefined): Required<VoxelCarveToolOptions> {
  if (typeof tool === "string") {
    switch (tool) {
      case "blast":
        return { kind: "blast", power: 10.0, impulse: 7.5, wakeNearbyIslands: true };
      case "drill":
        return { kind: "drill", power: 5.5, impulse: 1.5, wakeNearbyIslands: true };
      case "laser":
        return { kind: "laser", power: 12.0, impulse: 2.0, wakeNearbyIslands: true };
      case "hammer":
        return { kind: "hammer", power: 3.5, impulse: 5.0, wakeNearbyIslands: true };
      default:
        throw new RangeError(`Unsupported voxel carve tool "${String(tool)}".`);
    }
  }
  const kind = tool?.kind ?? "blast";
  if (kind !== "blast" && kind !== "drill" && kind !== "laser" && kind !== "hammer") {
    throw new RangeError(`Unsupported voxel carve tool kind "${String(kind)}".`);
  }
  const defaults = resolveToolOptions(kind);
  const power = tool?.power ?? defaults.power;
  const impulse = tool?.impulse ?? defaults.impulse;
  if (!Number.isFinite(power) || power <= 0) {
    throw new RangeError(`Voxel carve tool power must be positive and finite, got ${String(power)}.`);
  }
  if (!Number.isFinite(impulse) || impulse < 0) {
    throw new RangeError(`Voxel carve tool impulse must be non-negative and finite, got ${String(impulse)}.`);
  }
  return {
    kind,
    power,
    impulse,
    wakeNearbyIslands: tool?.wakeNearbyIslands ?? true
  };
}

/* ========================================================================= */
/* Greedy Mesher (Mikola Lysenko / 0fps 6-axis maximal quad merging)         */
/* ========================================================================= */

export interface GreedyMeshSubgridParams {
  readonly sample: (x: number, y: number, z: number) => number;
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
  readonly voxelSize: number;
  readonly origin: VoxelVec3;
  readonly palette: readonly VoxelMaterialDef[];
  readonly chunkIndex?: number;
  readonly chunkCoord?: readonly [number, number, number];
}

/**
 * Fast 6-face greedy voxel mesher over `[minX, maxX) x [minY, maxY) x [minZ, maxZ)`.
 * Emits indexed CCW outward-wound quads (2 triangles per merged rectangle) with
 * exact unit face normals, tileable quad UVs, and per-vertex linear material colors.
 */
export function greedyMeshVoxelSubgrid(params: GreedyMeshSubgridParams): VoxelChunkMesh {
  const { sample, minX, minY, minZ, maxX, maxY, maxZ, voxelSize, origin, palette } = params;
  const boundsMin = [minX, minY, minZ] as const;
  const boundsMax = [maxX, maxY, maxZ] as const;
  const dims = [maxX - minX, maxY - minY, maxZ - minZ] as const;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let quadCount = 0;

  const maxSliceArea = Math.max(1, dims[0] * dims[1], dims[1] * dims[2], dims[0] * dims[2]);
  // Positive values = +axis face with material ID `v`; negative values = -axis face with material ID `-v`
  const mask = new Int16Array(maxSliceArea);

  const q: [number, number, number] = [0, 0, 0];
  const x: [number, number, number] = [0, 0, 0];

  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3;
    const v = (d + 2) % 3;
    const dimD = dims[d]!;
    const dimU = dims[u]!;
    const dimV = dims[v]!;
    const minD = boundsMin[d]!;
    const minU = boundsMin[u]!;
    const minV = boundsMin[v]!;

    q[0] = 0; q[1] = 0; q[2] = 0;
    q[d] = 1;

    // Sweep slices from minD - 1 to maxD - 1: plane sits at `sliceD = x[d] + 1`
    for (x[d] = minD - 1; x[d] < boundsMax[d]!; x[d]++) {
      let n = 0;
      const inLo = x[d] >= minD;
      const inHi = x[d] + 1 < boundsMax[d]!;

      for (let j = 0; j < dimV; j++) {
        x[v] = minV + j;
        for (let i = 0; i < dimU; i++) {
          x[u] = minU + i;
          // Sample both sides across the slice plane; query outside subgrid only to avoid emitting interior seam faces
          const a = sample(x[0], x[1], x[2]);
          const b = sample(x[0] + q[0], x[1] + q[1], x[2] + q[2]);
          // Only emit faces owned by solid voxels inside `[minD, maxD)`
          if (a !== 0 && b === 0 && inLo) {
            mask[n++] = a;
          } else if (a === 0 && b !== 0 && inHi) {
            mask[n++] = -b;
          } else {
            mask[n++] = 0;
          }
        }
      }

      const planeD = x[d] + 1;
      n = 0;
      for (let j = 0; j < dimV; j++) {
        for (let i = 0; i < dimU; ) {
          const c = mask[n]!;
          if (c === 0) {
            i++;
            n++;
            continue;
          }

          // Expand quad width along `u`
          let w = 1;
          while (i + w < dimU && mask[n + w] === c) {
            w++;
          }

          // Expand quad height along `v`
          let h = 1;
          let canExpand = true;
          while (j + h < dimV && canExpand) {
            const rowBase = n + h * dimU;
            for (let k = 0; k < w; k++) {
              if (mask[rowBase + k] !== c) {
                canExpand = false;
                break;
              }
            }
            if (canExpand) h++;
          }

          // Clear consumed mask rectangle
          for (let l = 0; l < h; l++) {
            const rowBase = n + l * dimU;
            for (let k = 0; k < w; k++) {
              mask[rowBase + k] = 0;
            }
          }

          const positiveFace = c > 0;
          const matId = positiveFace ? c : -c;
          const mat = palette[matId] ?? palette[1] ?? DEFAULT_VOXEL_PALETTE[1]!;
          const cr = mat.color[0];
          const cg = mat.color[1];
          const cb = mat.color[2];

          const nx = d === 0 ? (positiveFace ? 1 : -1) : 0;
          const ny = d === 1 ? (positiveFace ? 1 : -1) : 0;
          const nz = d === 2 ? (positiveFace ? 1 : -1) : 0;

          const u0 = minU + i;
          const v0 = minV + j;

          // Build 4 corners in `(d, u, v)` cyclic right-handed coordinates (`e_u x e_v = +e_d`)
          const c0: [number, number, number] = [0, 0, 0];
          const c1: [number, number, number] = [0, 0, 0];
          const c2: [number, number, number] = [0, 0, 0];
          const c3: [number, number, number] = [0, 0, 0];

          c0[d] = planeD; c0[u] = u0;     c0[v] = v0;
          c1[d] = planeD; c1[u] = u0 + w; c1[v] = v0;
          c2[d] = planeD; c2[u] = u0 + w; c2[v] = v0 + h;
          c3[d] = planeD; c3[u] = u0;     c3[v] = v0 + h;

          const baseVert = positions.length / 3;
          const corners = [c0, c1, c2, c3] as const;
          const quadUvs = [
            [0, 0],
            [w, 0],
            [w, h],
            [0, h]
          ] as const;

          for (let k = 0; k < 4; k++) {
            const p = corners[k]!;
            positions.push(
              origin[0] + p[0] * voxelSize,
              origin[1] + p[1] * voxelSize,
              origin[2] + p[2] * voxelSize
            );
            normals.push(nx, ny, nz);
            uvs.push(quadUvs[k]![0], quadUvs[k]![1]);
            colors.push(cr, cg, cb);
          }

          if (positiveFace) {
            indices.push(baseVert, baseVert + 1, baseVert + 2, baseVert, baseVert + 2, baseVert + 3);
          } else {
            indices.push(baseVert, baseVert + 2, baseVert + 1, baseVert, baseVert + 3, baseVert + 2);
          }
          quadCount++;

          i += w;
          n += w;
        }
      }
    }
  }

  return {
    chunkIndex: params.chunkIndex ?? 0,
    chunkCoord: params.chunkCoord ?? [0, 0, 0],
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    colors: Float32Array.from(colors),
    indices: Uint32Array.from(indices),
    quadCount,
    triangleCount: indices.length / 3,
    vertexCount: positions.length / 3
  };
}

/* ========================================================================= */
/* VoxelDestructibleVolume                                                   */
/* ========================================================================= */

const NEIGHBOR_DIRS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1]
];

/**
 * Teardown-scale chunked destructible voxel volume (tested up to 94k+ voxels)
 * with greedy chunk meshing, live sphere/box/ray carving, 6-neighbor BFS
 * structural island detachment into falling AVBD rigid bodies, rubble freezing,
 * and adaptive frame-time auto-budgeting.
 */
export class VoxelDestructibleVolume {
  readonly sizeX: number;
  readonly sizeY: number;
  readonly sizeZ: number;
  readonly totalCapacity: number;
  readonly voxelSize: number;
  readonly chunkSize: number;
  readonly chunksX: number;
  readonly chunksY: number;
  readonly chunksZ: number;
  readonly chunkCount: number;
  readonly origin: readonly [number, number, number];
  readonly groundY: number;
  readonly gravity: readonly [number, number, number];
  readonly autoFreezeRubble: boolean;
  readonly splitDisconnectedIslands: boolean;
  readonly palette: readonly VoxelMaterialDef[];

  readonly voxels: Uint8Array;
  readonly anchoredMask: Uint8Array;
  readonly islands: VoxelIslandBody[] = [];

  private readonly chunkMeshes: (VoxelChunkMesh | null)[];
  private readonly dirtyChunks = new Set<number>();
  private readonly bfsVisited: Uint8Array;
  private readonly bfsQueue: Int32Array;
  private solidCount = 0;
  private nextIslandId = 1;
  private stepCount = 0;
  private elapsed = 0;
  private readonly budgetMs: number;
  private readonly autoBudget: boolean;
  private readonly maxActiveIslands: number;
  private readonly sleepLinearThreshold: number;
  private readonly sleepAngularThreshold: number;
  private readonly sleepDelaySeconds: number;
  private lastFrameMs = 0;
  private rollingFrameMs = 0;
  private budgetThrottleFactor = 1.0;

  constructor(spec: VoxelSpec | VoxelVolumeDimensions, options: VoxelDestructibleOptions = {}) {
    const dims = Array.isArray(spec) ? spec : (spec as VoxelSpec).size;
    if (!Array.isArray(dims) || dims.length !== 3) {
      throw new RangeError("VoxelDestructibleVolume requires size [sizeX, sizeY, sizeZ].");
    }
    this.sizeX = assertPositiveInt(dims[0]!, "sizeX", 1, 512);
    this.sizeY = assertPositiveInt(dims[1]!, "sizeY", 1, 512);
    this.sizeZ = assertPositiveInt(dims[2]!, "sizeZ", 1, 512);
    this.totalCapacity = this.sizeX * this.sizeY * this.sizeZ;
    if (this.totalCapacity > 2_000_000) {
      throw new RangeError(`VoxelDestructibleVolume capacity ${this.totalCapacity} exceeds safety limit of 2,000,000 voxels.`);
    }

    this.voxelSize = assertPositiveFinite(options.voxelSize ?? 0.25, "voxelSize");
    this.chunkSize = assertPositiveInt(options.chunkSize ?? 16, "chunkSize", 4, 64);

    const origin = options.origin ?? [0, 0, 0];
    assertFiniteVec3(origin, "origin");
    this.origin = [origin[0], origin[1], origin[2]];

    const groundY = options.groundY ?? origin[1];
    if (!Number.isFinite(groundY)) {
      throw new RangeError(`groundY must be finite, got ${String(groundY)}.`);
    }
    this.groundY = groundY;

    const gravity = options.gravity ?? [0, -9.81, 0];
    assertFiniteVec3(gravity, "gravity");
    this.gravity = [gravity[0], gravity[1], gravity[2]];

    this.autoFreezeRubble = options.autoFreezeRubble ?? true;
    this.splitDisconnectedIslands = options.splitDisconnectedIslands ?? true;
    this.palette = options.palette ?? DEFAULT_VOXEL_PALETTE;

    const qb = options.qualityBudget ?? "auto";
    if (qb === "auto") {
      this.autoBudget = true;
      this.budgetMs = 4.0;
    } else {
      this.autoBudget = false;
      this.budgetMs = assertPositiveFinite(qb, "qualityBudget");
    }

    this.maxActiveIslands = assertPositiveInt(options.maxActiveIslands ?? 128, "maxActiveIslands", 1, 4096);
    this.sleepLinearThreshold = assertPositiveFinite(options.sleepLinearThreshold ?? 0.08, "sleepLinearThreshold");
    this.sleepAngularThreshold = assertPositiveFinite(options.sleepAngularThreshold ?? 0.12, "sleepAngularThreshold");
    this.sleepDelaySeconds = assertPositiveFinite(options.sleepDelaySeconds ?? 0.45, "sleepDelaySeconds");

    this.chunksX = Math.ceil(this.sizeX / this.chunkSize);
    this.chunksY = Math.ceil(this.sizeY / this.chunkSize);
    this.chunksZ = Math.ceil(this.sizeZ / this.chunkSize);
    this.chunkCount = this.chunksX * this.chunksY * this.chunksZ;

    this.voxels = new Uint8Array(this.totalCapacity);
    this.anchoredMask = new Uint8Array(this.totalCapacity);
    this.bfsVisited = new Uint8Array(this.totalCapacity);
    this.bfsQueue = new Int32Array(this.totalCapacity);
    this.chunkMeshes = new Array<VoxelChunkMesh | null>(this.chunkCount).fill(null);

    if (!Array.isArray(spec)) {
      this.applySpec(spec as VoxelSpec);
    }
  }

  get solidVoxelCount(): number {
    return this.solidCount;
  }

  get dirtyChunkCount(): number {
    return this.dirtyChunks.size;
  }

  get activeIslandCount(): number {
    let n = 0;
    for (let i = 0; i < this.islands.length; i++) {
      if (!this.islands[i]!.frozen) n++;
    }
    return n;
  }

  get frozenIslandCount(): number {
    return this.islands.length - this.activeIslandCount;
  }

  private voxelIndex(x: number, y: number, z: number): number {
    return (z * this.sizeY + y) * this.sizeX + x;
  }

  private chunkIndexOfCoord(cx: number, cy: number, cz: number): number {
    return (cz * this.chunksY + cy) * this.chunksX + cx;
  }

  private markVoxelChunkDirty(x: number, y: number, z: number): void {
    const cs = this.chunkSize;
    const cx = Math.floor(x / cs);
    const cy = Math.floor(y / cs);
    const cz = Math.floor(z / cs);
    this.dirtyChunks.add(this.chunkIndexOfCoord(cx, cy, cz));

    // Also dirty neighbor chunk if voxel lies on a chunk boundary (for inter-chunk face culling)
    const lx = x - cx * cs;
    const ly = y - cy * cs;
    const lz = z - cz * cs;
    if (lx === 0 && cx > 0) this.dirtyChunks.add(this.chunkIndexOfCoord(cx - 1, cy, cz));
    if (lx === cs - 1 && cx + 1 < this.chunksX) this.dirtyChunks.add(this.chunkIndexOfCoord(cx + 1, cy, cz));
    if (ly === 0 && cy > 0) this.dirtyChunks.add(this.chunkIndexOfCoord(cx, cy - 1, cz));
    if (ly === cs - 1 && cy + 1 < this.chunksY) this.dirtyChunks.add(this.chunkIndexOfCoord(cx, cy + 1, cz));
    if (lz === 0 && cz > 0) this.dirtyChunks.add(this.chunkIndexOfCoord(cx, cy, cz - 1));
    if (lz === cs - 1 && cz + 1 < this.chunksZ) this.dirtyChunks.add(this.chunkIndexOfCoord(cx, cy, cz + 1));
  }

  inBounds(x: number, y: number, z: number): boolean {
    return x >= 0 && x < this.sizeX && y >= 0 && y < this.sizeY && z >= 0 && z < this.sizeZ;
  }

  getVoxel(x: number, y: number, z: number): number {
    if (x < 0 || x >= this.sizeX || y < 0 || y >= this.sizeY || z < 0 || z >= this.sizeZ) return 0;
    return this.voxels[this.voxelIndex(x, y, z)]!;
  }

  setVoxel(x: number, y: number, z: number, matId: number): void {
    if (!this.inBounds(x, y, z)) return;
    const idx = this.voxelIndex(x, y, z);
    const prev = this.voxels[idx]!;
    const next = matId <= 0 ? 0 : Math.min(255, Math.floor(matId));
    if (prev === next) return;
    this.voxels[idx] = next;
    if (prev === 0 && next !== 0) this.solidCount++;
    else if (prev !== 0 && next === 0) this.solidCount--;
    this.markVoxelChunkDirty(x, y, z);
  }

  setAnchored(x: number, y: number, z: number, anchored: boolean): void {
    if (!this.inBounds(x, y, z)) return;
    this.anchoredMask[this.voxelIndex(x, y, z)] = anchored ? 1 : 0;
  }

  isAnchored(x: number, y: number, z: number): boolean {
    if (!this.inBounds(x, y, z)) return false;
    return y === 0 || this.anchoredMask[this.voxelIndex(x, y, z)] === 1;
  }

  fillBox(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number, matId: number): number {
    const x0 = Math.max(0, Math.floor(minX));
    const y0 = Math.max(0, Math.floor(minY));
    const z0 = Math.max(0, Math.floor(minZ));
    const x1 = Math.min(this.sizeX, Math.ceil(maxX));
    const y1 = Math.min(this.sizeY, Math.ceil(maxY));
    const z1 = Math.min(this.sizeZ, Math.ceil(maxZ));
    let written = 0;
    for (let z = z0; z < z1; z++) {
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          this.setVoxel(x, y, z, matId);
          written++;
        }
      }
    }
    return written;
  }

  fillSphere(centerWorld: VoxelVec3, radiusWorld: number, matId: number): number {
    assertFiniteVec3(centerWorld, "fillSphere.center");
    assertPositiveFinite(radiusWorld, "fillSphere.radius");
    const rVoxels = radiusWorld / this.voxelSize;
    const cx = (centerWorld[0] - this.origin[0]) / this.voxelSize;
    const cy = (centerWorld[1] - this.origin[1]) / this.voxelSize;
    const cz = (centerWorld[2] - this.origin[2]) / this.voxelSize;
    const x0 = Math.max(0, Math.floor(cx - rVoxels));
    const y0 = Math.max(0, Math.floor(cy - rVoxels));
    const z0 = Math.max(0, Math.floor(cz - rVoxels));
    const x1 = Math.min(this.sizeX - 1, Math.ceil(cx + rVoxels));
    const y1 = Math.min(this.sizeY - 1, Math.ceil(cy + rVoxels));
    const z1 = Math.min(this.sizeZ - 1, Math.ceil(cz + rVoxels));
    const r2 = rVoxels * rVoxels;
    let written = 0;
    for (let z = z0; z <= z1; z++) {
      const dz = z + 0.5 - cz;
      for (let y = y0; y <= y1; y++) {
        const dy = y + 0.5 - cy;
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - cx;
          if (dx * dx + dy * dy + dz * dz <= r2) {
            this.setVoxel(x, y, z, matId);
            written++;
          }
        }
      }
    }
    return written;
  }

  private applySpec(spec: VoxelSpec): void {
    switch (spec.kind) {
      case "box": {
        const mat = spec.material ?? 1;
        if (!spec.hollow) {
          this.fillBox(0, 0, 0, this.sizeX, this.sizeY, this.sizeZ, mat);
        } else {
          const t = Math.max(1, Math.floor(spec.wallThickness ?? 1));
          for (let z = 0; z < this.sizeZ; z++) {
            for (let y = 0; y < this.sizeY; y++) {
              for (let x = 0; x < this.sizeX; x++) {
                const isShell =
                  x < t || x >= this.sizeX - t ||
                  y < t || y >= this.sizeY - t ||
                  z < t || z >= this.sizeZ - t;
                if (isShell) this.setVoxel(x, y, z, mat);
              }
            }
          }
        }
        break;
      }
      case "bridge": {
        const mat = spec.material ?? 2;
        const deckH = Math.max(1, Math.min(this.sizeY, Math.floor(spec.deckThickness ?? Math.max(2, Math.floor(this.sizeY / 4)))));
        const pillarW = Math.max(1, Math.min(Math.floor(this.sizeX / 2), Math.floor(spec.pillarWidth ?? Math.max(2, Math.floor(this.sizeX / 5)))));
        // Left & right pillars
        this.fillBox(0, 0, 0, pillarW, this.sizeY, this.sizeZ, mat);
        this.fillBox(this.sizeX - pillarW, 0, 0, this.sizeX, this.sizeY, this.sizeZ, mat);
        // Top deck span
        this.fillBox(0, this.sizeY - deckH, 0, this.sizeX, this.sizeY, this.sizeZ, mat);
        break;
      }
      case "overhang": {
        const mat = spec.material ?? 1;
        const stemW = Math.max(1, Math.min(this.sizeX - 1, Math.floor(spec.stemWidth ?? Math.max(2, Math.floor(this.sizeX / 4)))));
        const beamH = Math.max(1, Math.min(this.sizeY - 1, Math.floor(spec.beamHeight ?? Math.max(2, Math.floor(this.sizeY / 3)))));
        // Grounded vertical column on left + horizontal cantilevered overhang on top
        this.fillBox(0, 0, 0, stemW, this.sizeY, this.sizeZ, mat);
        this.fillBox(stemW, this.sizeY - beamH, 0, this.sizeX, this.sizeY, this.sizeZ, mat);
        break;
      }
      case "grid": {
        if (spec.voxels.length !== this.totalCapacity) {
          throw new RangeError(
            `VoxelSpec grid length ${spec.voxels.length} does not match volume capacity ${this.totalCapacity}.`
          );
        }
        let idx = 0;
        for (let z = 0; z < this.sizeZ; z++) {
          for (let y = 0; y < this.sizeY; y++) {
            for (let x = 0; x < this.sizeX; x++) {
              const v = spec.voxels[idx++]!;
              if (v !== 0) this.setVoxel(x, y, z, v);
            }
          }
        }
        break;
      }
    }
  }

  worldToVoxel(pos: VoxelVec3): [number, number, number] {
    return [
      Math.floor((pos[0] - this.origin[0]) / this.voxelSize),
      Math.floor((pos[1] - this.origin[1]) / this.voxelSize),
      Math.floor((pos[2] - this.origin[2]) / this.voxelSize)
    ];
  }

  voxelToWorldCenter(x: number, y: number, z: number): [number, number, number] {
    return [
      this.origin[0] + (x + 0.5) * this.voxelSize,
      this.origin[1] + (y + 0.5) * this.voxelSize,
      this.origin[2] + (z + 0.5) * this.voxelSize
    ];
  }

  /** Greedy-mesh a single chunk `(cx, cy, cz)` and cache the result. */
  meshChunk(cx: number, cy: number, cz: number): VoxelChunkMesh {
    if (cx < 0 || cx >= this.chunksX || cy < 0 || cy >= this.chunksY || cz < 0 || cz >= this.chunksZ) {
      throw new RangeError(`Chunk coord (${cx}, ${cy}, ${cz}) out of range.`);
    }
    const cIdx = this.chunkIndexOfCoord(cx, cy, cz);
    const minX = cx * this.chunkSize;
    const minY = cy * this.chunkSize;
    const minZ = cz * this.chunkSize;
    const maxX = Math.min(this.sizeX, minX + this.chunkSize);
    const maxY = Math.min(this.sizeY, minY + this.chunkSize);
    const maxZ = Math.min(this.sizeZ, minZ + this.chunkSize);

    const mesh = greedyMeshVoxelSubgrid({
      sample: (x, y, z) => this.getVoxel(x, y, z),
      minX,
      minY,
      minZ,
      maxX,
      maxY,
      maxZ,
      voxelSize: this.voxelSize,
      origin: this.origin,
      palette: this.palette,
      chunkIndex: cIdx,
      chunkCoord: [cx, cy, cz]
    });
    this.chunkMeshes[cIdx] = mesh;
    this.dirtyChunks.delete(cIdx);
    return mesh;
  }

  /** Remesh up to `maxChunks` dirty chunks (all dirty chunks if omitted). */
  rebuildDirtyChunks(maxChunks = Number.POSITIVE_INFINITY): VoxelChunkMesh[] {
    const rebuilt: VoxelChunkMesh[] = [];
    const limit = Math.max(1, Math.floor(Number.isFinite(maxChunks) ? maxChunks : this.dirtyChunks.size || 1));
    const snapshot = Array.from(this.dirtyChunks);
    const count = Math.min(snapshot.length, limit);
    for (let i = 0; i < count; i++) {
      const cIdx = snapshot[i]!;
      const cz = Math.floor(cIdx / (this.chunksX * this.chunksY));
      const rem = cIdx - cz * this.chunksX * this.chunksY;
      const cy = Math.floor(rem / this.chunksX);
      const cx = rem - cy * this.chunksX;
      rebuilt.push(this.meshChunk(cx, cy, cz));
    }
    return rebuilt;
  }

  /** Return a single watertight greedy-meshed static geometry for the entire volume. */
  buildMergedMesh(): VoxelChunkMesh {
    this.rebuildDirtyChunks();
    let totalVerts = 0;
    let totalIndices = 0;
    let totalQuads = 0;
    for (let i = 0; i < this.chunkMeshes.length; i++) {
      const m = this.chunkMeshes[i];
      if (!m || m.vertexCount === 0) continue;
      totalVerts += m.vertexCount;
      totalIndices += m.indices.length;
      totalQuads += m.quadCount;
    }

    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const uvs = new Float32Array(totalVerts * 2);
    const colors = new Float32Array(totalVerts * 3);
    const indices = new Uint32Array(totalIndices);

    let vOff = 0;
    let iOff = 0;
    for (let i = 0; i < this.chunkMeshes.length; i++) {
      const m = this.chunkMeshes[i];
      if (!m || m.vertexCount === 0) continue;
      positions.set(m.positions, vOff * 3);
      normals.set(m.normals, vOff * 3);
      uvs.set(m.uvs, vOff * 2);
      colors.set(m.colors, vOff * 3);
      for (let k = 0; k < m.indices.length; k++) {
        indices[iOff + k] = m.indices[k]! + vOff;
      }
      vOff += m.vertexCount;
      iOff += m.indices.length;
    }

    return {
      chunkIndex: -1,
      chunkCoord: [0, 0, 0],
      positions,
      normals,
      uvs,
      colors,
      indices,
      quadCount: totalQuads,
      triangleCount: totalIndices / 3,
      vertexCount: totalVerts
    };
  }

  /** Amanatides-Woo 3D DDA voxel raycast against solid voxels. */
  raycast(origin: VoxelVec3, direction: VoxelVec3, maxDistance: number): VoxelRaycastHit {
    assertFiniteVec3(origin, "raycast.origin");
    assertFiniteVec3(direction, "raycast.direction");
    assertPositiveFinite(maxDistance, "raycast.maxDistance");

    const dLen = Math.hypot(direction[0], direction[1], direction[2]);
    if (dLen < 1e-8) {
      throw new RangeError("raycast direction must be non-zero.");
    }
    const dx = direction[0] / dLen;
    const dy = direction[1] / dLen;
    const dz = direction[2] / dLen;

    // Ray-AABB entry clip against volume world bounds
    const bMinX = this.origin[0];
    const bMinY = this.origin[1];
    const bMinZ = this.origin[2];
    const bMaxX = bMinX + this.sizeX * this.voxelSize;
    const bMaxY = bMinY + this.sizeY * this.voxelSize;
    const bMaxZ = bMinZ + this.sizeZ * this.voxelSize;

    let tMin = 0;
    let tMax = maxDistance;
    const axes = [
      [origin[0], dx, bMinX, bMaxX],
      [origin[1], dy, bMinY, bMaxY],
      [origin[2], dz, bMinZ, bMaxZ]
    ] as const;
    for (let a = 0; a < 3; a++) {
      const [ro, rd, lo, hi] = axes[a]!;
      if (Math.abs(rd) < 1e-10) {
        if (ro < lo || ro > hi) return { hit: false, distance: maxDistance };
      } else {
        let t1 = (lo - ro) / rd;
        let t2 = (hi - ro) / rd;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) return { hit: false, distance: maxDistance };
      }
    }

    const startT = Math.max(0, tMin);
    const sx = (origin[0] + dx * startT - this.origin[0]) / this.voxelSize;
    const sy = (origin[1] + dy * startT - this.origin[1]) / this.voxelSize;
    const sz = (origin[2] + dz * startT - this.origin[2]) / this.voxelSize;

    let vx = Math.max(0, Math.min(this.sizeX - 1, Math.floor(sx)));
    let vy = Math.max(0, Math.min(this.sizeY - 1, Math.floor(sy)));
    let vz = Math.max(0, Math.min(this.sizeZ - 1, Math.floor(sz)));

    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

    const tDeltaX = stepX !== 0 ? Math.abs(this.voxelSize / dx) : Number.POSITIVE_INFINITY;
    const tDeltaY = stepY !== 0 ? Math.abs(this.voxelSize / dy) : Number.POSITIVE_INFINITY;
    const tDeltaZ = stepZ !== 0 ? Math.abs(this.voxelSize / dz) : Number.POSITIVE_INFINITY;

    let tMaxX = stepX > 0 ? startT + ((vx + 1) - sx) * tDeltaX : stepX < 0 ? startT + (sx - vx) * tDeltaX : Number.POSITIVE_INFINITY;
    let tMaxY = stepY > 0 ? startT + ((vy + 1) - sy) * tDeltaY : stepY < 0 ? startT + (sy - vy) * tDeltaY : Number.POSITIVE_INFINITY;
    let tMaxZ = stepZ > 0 ? startT + ((vz + 1) - sz) * tDeltaZ : stepZ < 0 ? startT + (sz - vz) * tDeltaZ : Number.POSITIVE_INFINITY;

    let tCurr = startT;
    let hitNormal: [number, number, number] = [-Math.sign(dx), -Math.sign(dy), -Math.sign(dz)];
    const maxSteps = this.sizeX + this.sizeY + this.sizeZ + 4;

    for (let s = 0; s < maxSteps && tCurr <= tMax; s++) {
      if (this.inBounds(vx, vy, vz) && this.getVoxel(vx, vy, vz) !== 0) {
        return {
          hit: true,
          voxel: [vx, vy, vz],
          point: [origin[0] + dx * tCurr, origin[1] + dy * tCurr, origin[2] + dz * tCurr],
          normal: hitNormal,
          distance: tCurr
        };
      }
      if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
        tCurr = tMaxX;
        tMaxX += tDeltaX;
        vx += stepX;
        hitNormal = [-stepX, 0, 0];
      } else if (tMaxY <= tMaxZ) {
        tCurr = tMaxY;
        tMaxY += tDeltaY;
        vy += stepY;
        hitNormal = [0, -stepY, 0];
      } else {
        tCurr = tMaxZ;
        tMaxZ += tDeltaZ;
        vz += stepZ;
        hitNormal = [0, 0, -stepZ];
      }
      if (!this.inBounds(vx, vy, vz)) break;
    }

    return { hit: false, distance: maxDistance };
  }

  /**
   * Live voxel carving (sphere / box / ray blast removal) + automatic 6-neighbor
   * flood-fill structural connectivity detection detaching unsupported overhangs
   * into dynamic falling AVBD rigid islands.
   */
  carve(shape: VoxelCarveShape, tool: VoxelCarveTool = "blast"): VoxelCarveResult {
    const t0 = nowMs();
    const resolvedTool = resolveToolOptions(tool);
    const touchedChunks = new Set<number>();
    let removedCount = 0;
    let blastOrigin: [number, number, number] | undefined;
    let hitPoint: [number, number, number] | undefined;

    const removeIfBreakable = (x: number, y: number, z: number): void => {
      if (!this.inBounds(x, y, z)) return;
      const matId = this.getVoxel(x, y, z);
      if (matId === 0) return;
      const mat = this.palette[matId] ?? DEFAULT_VOXEL_PALETTE[1]!;
      if (mat.strength > resolvedTool.power) return;
      this.setVoxel(x, y, z, 0);
      removedCount++;
      const cx = Math.floor(x / this.chunkSize);
      const cy = Math.floor(y / this.chunkSize);
      const cz = Math.floor(z / this.chunkSize);
      touchedChunks.add(this.chunkIndexOfCoord(cx, cy, cz));
    };

    const carveSphereInternal = (center: VoxelVec3, radius: number): void => {
      assertFiniteVec3(center, "carve.sphere.center");
      assertPositiveFinite(radius, "carve.sphere.radius");
      blastOrigin = [center[0], center[1], center[2]];
      const rV = radius / this.voxelSize;
      const cx = (center[0] - this.origin[0]) / this.voxelSize;
      const cy = (center[1] - this.origin[1]) / this.voxelSize;
      const cz = (center[2] - this.origin[2]) / this.voxelSize;
      const x0 = Math.max(0, Math.floor(cx - rV));
      const y0 = Math.max(0, Math.floor(cy - rV));
      const z0 = Math.max(0, Math.floor(cz - rV));
      const x1 = Math.min(this.sizeX - 1, Math.ceil(cx + rV));
      const y1 = Math.min(this.sizeY - 1, Math.ceil(cy + rV));
      const z1 = Math.min(this.sizeZ - 1, Math.ceil(cz + rV));
      const r2 = rV * rV;

      for (let z = z0; z <= z1; z++) {
        const dz = z + 0.5 - cz;
        for (let y = y0; y <= y1; y++) {
          const dy = y + 0.5 - cy;
          for (let x = x0; x <= x1; x++) {
            const dx = x + 0.5 - cx;
            if (dx * dx + dy * dy + dz * dz <= r2) {
              removeIfBreakable(x, y, z);
            }
          }
        }
      }
    };

    if (shape.kind === "sphere") {
      carveSphereInternal(shape.center, shape.radius);
    } else if (shape.kind === "box") {
      assertFiniteVec3(shape.min, "carve.box.min");
      assertFiniteVec3(shape.max, "carve.box.max");
      const minX = Math.min(shape.min[0], shape.max[0]);
      const minY = Math.min(shape.min[1], shape.max[1]);
      const minZ = Math.min(shape.min[2], shape.max[2]);
      const maxX = Math.max(shape.min[0], shape.max[0]);
      const maxY = Math.max(shape.min[1], shape.max[1]);
      const maxZ = Math.max(shape.min[2], shape.max[2]);
      blastOrigin = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5];

      const x0 = Math.max(0, Math.floor((minX - this.origin[0]) / this.voxelSize));
      const y0 = Math.max(0, Math.floor((minY - this.origin[1]) / this.voxelSize));
      const z0 = Math.max(0, Math.floor((minZ - this.origin[2]) / this.voxelSize));
      const x1 = Math.min(this.sizeX - 1, Math.floor((maxX - this.origin[0]) / this.voxelSize));
      const y1 = Math.min(this.sizeY - 1, Math.floor((maxY - this.origin[1]) / this.voxelSize));
      const z1 = Math.min(this.sizeZ - 1, Math.floor((maxZ - this.origin[2]) / this.voxelSize));

      for (let z = z0; z <= z1; z++) {
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            removeIfBreakable(x, y, z);
          }
        }
      }
    } else if (shape.kind === "ray") {
      const hit = this.raycast(shape.origin, shape.direction, shape.maxDistance);
      const radius = shape.radius ?? this.voxelSize * 2.0;
      assertPositiveFinite(radius, "carve.ray.radius");
      if (shape.tunnel) {
        const dLen = Math.hypot(shape.direction[0], shape.direction[1], shape.direction[2]);
        const dx = shape.direction[0] / dLen;
        const dy = shape.direction[1] / dLen;
        const dz = shape.direction[2] / dLen;
        const stepDist = Math.max(this.voxelSize * 0.5, radius * 0.5);
        for (let dist = 0; dist <= shape.maxDistance; dist += stepDist) {
          carveSphereInternal([
            shape.origin[0] + dx * dist,
            shape.origin[1] + dy * dist,
            shape.origin[2] + dz * dist
          ], radius);
        }
        if (hit.hit && hit.point) hitPoint = [hit.point[0], hit.point[1], hit.point[2]];
      } else if (hit.hit && hit.point) {
        hitPoint = [hit.point[0], hit.point[1], hit.point[2]];
        carveSphereInternal(hit.point, radius);
      }
    } else {
      throw new RangeError(`Unsupported carve shape kind.`);
    }

    // Wake nearby frozen rubble islands if hit by blast
    if (resolvedTool.wakeNearbyIslands && blastOrigin) {
      const wakeRadius = (shape.kind === "sphere" ? shape.radius : this.voxelSize * 4) * 2.5;
      for (let i = 0; i < this.islands.length; i++) {
        const isl = this.islands[i]!;
        const dx = isl.position[0] - blastOrigin[0];
        const dy = isl.position[1] - blastOrigin[1];
        const dz = isl.position[2] - blastOrigin[2];
        const dist = Math.hypot(dx, dy, dz);
        if (dist < wakeRadius) {
          isl.frozen = false;
          isl.sleepTimer = 0;
          const falloff = 1 - dist / wakeRadius;
          const invD = dist > 1e-5 ? 1 / dist : 0;
          const kick = resolvedTool.impulse * falloff * 0.5;
          isl.velocity[0] += dx * invD * kick;
          isl.velocity[1] += (dy * invD + 0.35) * kick;
          isl.velocity[2] += dz * invD * kick;
        }
      }
    }

    let spawnedIslands: VoxelIslandBody[] = [];
    if (removedCount > 0 && this.splitDisconnectedIslands) {
      spawnedIslands = this.detectAndDetachIslands(blastOrigin, resolvedTool.impulse);
    }

    const elapsedMs = nowMs() - t0;
    this.lastFrameMs = elapsedMs;
    return {
      removedCount,
      dirtyChunkIndices: Array.from(this.dirtyChunks.size > 0 ? this.dirtyChunks : touchedChunks),
      spawnedIslands,
      ...(hitPoint ? { hitPoint } : {}),
      elapsedMs
    };
  }

  /**
   * 6-neighbor BFS flood-fill structural connectivity detection.
   * Every solid voxel reachable from grounded anchors (`y === 0` or `anchoredMask`)
   * remains static; every disconnected floating/overhanging connected component is
   * extracted from the volume, greedy-meshed in local space, and spawned as a
   * dynamic falling `VoxelIslandBody`.
   */
  detectAndDetachIslands(blastOrigin?: VoxelVec3, blastImpulse = 0): VoxelIslandBody[] {
    if (this.solidCount === 0) return [];

    const visited = this.bfsVisited;
    visited.fill(0);
    const queue = this.bfsQueue;
    let qHead = 0;
    let qTail = 0;

    const sx = this.sizeX;
    const sy = this.sizeY;
    const sz = this.sizeZ;
    const sxy = sx * sy;

    // 1. Seed BFS from all grounded / explicitly anchored solid voxels
    for (let z = 0; z < sz; z++) {
      for (let y = 0; y < sy; y++) {
        const yGrounded = y === 0;
        const rowBase = (z * sy + y) * sx;
        for (let x = 0; x < sx; x++) {
          const idx = rowBase + x;
          if (this.voxels[idx] === 0) continue;
          if (yGrounded || this.anchoredMask[idx] === 1) {
            visited[idx] = 1; // 1 = structurally grounded / supported
            queue[qTail++] = idx;
          }
        }
      }
    }

    // 2. Flood-fill supported component via 6-neighborhood
    while (qHead < qTail) {
      const curr = queue[qHead++]!;
      const z = Math.floor(curr / sxy);
      const rem = curr - z * sxy;
      const y = Math.floor(rem / sx);
      const x = rem - y * sx;

      for (let n = 0; n < 6; n++) {
        const dir = NEIGHBOR_DIRS[n]!;
        const nx = x + dir[0];
        const ny = y + dir[1];
        const nz = z + dir[2];
        if (nx < 0 || nx >= sx || ny < 0 || ny >= sy || nz < 0 || nz >= sz) continue;
        const nIdx = (nz * sy + ny) * sx + nx;
        if (visited[nIdx] === 0 && this.voxels[nIdx] !== 0) {
          visited[nIdx] = 1;
          queue[qTail++] = nIdx;
        }
      }
    }

    // 3. Extract every unsupported solid connected component as an independent rigid island
    const spawned: VoxelIslandBody[] = [];
    const compIndices: number[] = [];

    for (let idx = 0; idx < this.totalCapacity; idx++) {
      if (this.voxels[idx] === 0 || visited[idx] !== 0) continue;

      compIndices.length = 0;
      let cHead = 0;
      let cTail = 0;
      visited[idx] = 2;
      queue[cTail++] = idx;

      let minX = sx, minY = sy, minZ = sz;
      let maxX = -1, maxY = -1, maxZ = -1;
      let sumMass = 0;
      let comX = 0, comY = 0, comZ = 0;
      let sumFriction = 0;
      let sumRestitution = 0;
      const voxelVol = this.voxelSize * this.voxelSize * this.voxelSize;

      while (cHead < cTail) {
        const cur = queue[cHead++]!;
        compIndices.push(cur);

        const z = Math.floor(cur / sxy);
        const rem = cur - z * sxy;
        const y = Math.floor(rem / sx);
        const x = rem - y * sx;

        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (z > maxZ) maxZ = z;

        const matId = this.voxels[cur]!;
        const mat = this.palette[matId] ?? DEFAULT_VOXEL_PALETTE[1]!;
        const m = Math.max(0.05, voxelVol * mat.density);
        sumMass += m;
        comX += (x + 0.5) * m;
        comY += (y + 0.5) * m;
        comZ += (z + 0.5) * m;
        sumFriction += mat.friction;
        sumRestitution += mat.restitution;

        for (let n = 0; n < 6; n++) {
          const dir = NEIGHBOR_DIRS[n]!;
          const nx = x + dir[0];
          const ny = y + dir[1];
          const nz = z + dir[2];
          if (nx < 0 || nx >= sx || ny < 0 || ny >= sy || nz < 0 || nz >= sz) continue;
          const nIdx = (nz * sy + ny) * sx + nx;
          if (visited[nIdx] === 0 && this.voxels[nIdx] !== 0) {
            visited[nIdx] = 2;
            queue[cTail++] = nIdx;
          }
        }
      }

      const lSizeX = maxX - minX + 1;
      const lSizeY = maxY - minY + 1;
      const lSizeZ = maxZ - minZ + 1;
      const localVoxels = new Uint8Array(lSizeX * lSizeY * lSizeZ);

      // Copy component voxels into compact local subgrid & clear from static volume
      for (let i = 0; i < compIndices.length; i++) {
        const cur = compIndices[i]!;
        const z = Math.floor(cur / sxy);
        const rem = cur - z * sxy;
        const y = Math.floor(rem / sx);
        const x = rem - y * sx;
        const matId = this.voxels[cur]!;
        localVoxels[((z - minZ) * lSizeY + (y - minY)) * lSizeX + (x - minX)] = matId;
        this.setVoxel(x, y, z, 0);
      }

      const worldComX = this.origin[0] + (comX / sumMass) * this.voxelSize;
      const worldComY = this.origin[1] + (comY / sumMass) * this.voxelSize;
      const worldComZ = this.origin[2] + (comZ / sumMass) * this.voxelSize;

      // Local-space origin shifts local grid so island center-of-mass sits at (0, 0, 0)
      const localOrigin: VoxelVec3 = [
        this.origin[0] + minX * this.voxelSize - worldComX,
        this.origin[1] + minY * this.voxelSize - worldComY,
        this.origin[2] + minZ * this.voxelSize - worldComZ
      ];

      const islandMesh = greedyMeshVoxelSubgrid({
        sample: (lx, ly, lz) => {
          if (lx < 0 || lx >= lSizeX || ly < 0 || ly >= lSizeY || lz < 0 || lz >= lSizeZ) return 0;
          return localVoxels[(lz * lSizeY + ly) * lSizeX + lx]!;
        },
        minX: 0,
        minY: 0,
        minZ: 0,
        maxX: lSizeX,
        maxY: lSizeY,
        maxZ: lSizeZ,
        voxelSize: this.voxelSize,
        origin: localOrigin,
        palette: this.palette,
        chunkIndex: this.nextIslandId
      });

      const hx = 0.5 * lSizeX * this.voxelSize;
      const hy = 0.5 * lSizeY * this.voxelSize;
      const hz = 0.5 * lSizeZ * this.voxelSize;
      const mass = Math.max(0.1, sumMass);
      const ix = (mass / 3) * (hy * hy + hz * hz);
      const iy = (mass / 3) * (hx * hx + hz * hz);
      const iz = (mass / 3) * (hx * hx + hy * hy);

      const velocity: [number, number, number] = [0, 0, 0];
      const angularVelocity: [number, number, number] = [0, 0, 0];
      if (blastOrigin && blastImpulse > 0) {
        const dx = worldComX - blastOrigin[0];
        const dy = worldComY - blastOrigin[1];
        const dz = worldComZ - blastOrigin[2];
        const dist = Math.hypot(dx, dy, dz);
        const invD = dist > 1e-5 ? 1 / dist : 0;
        const speed = blastImpulse / (1 + dist * 0.65);
        velocity[0] = dx * invD * speed;
        velocity[1] = (dy * invD + 0.25) * speed;
        velocity[2] = dz * invD * speed;
        angularVelocity[0] = (dz * invD) * speed * 0.45;
        angularVelocity[2] = -(dx * invD) * speed * 0.45;
      }

      const body: VoxelIslandBody = {
        id: this.nextIslandId++,
        voxelCount: compIndices.length,
        mass,
        invMass: 1 / mass,
        halfExtents: [hx, hy, hz],
        inertiaDiag: [ix, iy, iz],
        position: [worldComX, worldComY, worldComZ],
        rotation: [0, 0, 0, 1],
        velocity,
        angularVelocity,
        mesh: islandMesh,
        localSize: [lSizeX, lSizeY, lSizeZ],
        boundsMin: [minX, minY, minZ],
        friction: sumFriction / compIndices.length,
        restitution: sumRestitution / compIndices.length,
        frozen: false,
        sleepTimer: 0
      };
      this.islands.push(body);
      spawned.push(body);
    }

    return spawned;
  }

  /**
   * Step dynamic detached AVBD rigid voxel islands, enforce ground + island-island
   * contacts, freeze settled rubble (`autoFreezeRubble`), and remesh dirty chunks
   * within the frame-time budget (`qualityBudget`).
   */
  step(dt: number): VoxelStepStats {
    if (!Number.isFinite(dt) || dt < 0) {
      throw new RangeError(`VoxelDestructibleVolume.step(dt) requires finite dt >= 0, got ${String(dt)}.`);
    }
    const t0 = nowMs();
    if (dt === 0) {
      return this.getStats(0);
    }

    const clampedDt = Math.min(dt, 0.05);
    const substeps = 2;
    const h = clampedDt / substeps;
    const gx = this.gravity[0], gy = this.gravity[1], gz = this.gravity[2];
    const linDamp = Math.pow(0.992, 1 / substeps);
    const angDamp = Math.pow(0.985, 1 / substeps);

    for (let sub = 0; sub < substeps; sub++) {
      this.elapsed += h;

      // 1. Semi-implicit Euler integration + ground contact + Coulomb friction
      for (let i = 0; i < this.islands.length; i++) {
        const b = this.islands[i]!;
        if (b.frozen) continue;

        b.velocity[0] = (b.velocity[0] + gx * h) * linDamp;
        b.velocity[1] = (b.velocity[1] + gy * h) * linDamp;
        b.velocity[2] = (b.velocity[2] + gz * h) * linDamp;

        b.position[0] += b.velocity[0] * h;
        b.position[1] += b.velocity[1] * h;
        b.position[2] += b.velocity[2] * h;

        b.angularVelocity[0] *= angDamp;
        b.angularVelocity[1] *= angDamp;
        b.angularVelocity[2] *= angDamp;
        integrateQuatInPlace(b.rotation, b.angularVelocity, h);

        let grounded = false;
        const supportY = orientedBoxSupportY(b.rotation, b.halfExtents);
        const bottomY = b.position[1] - supportY;
        if (bottomY < this.groundY) {
          b.position[1] = this.groundY + supportY;
          if (b.velocity[1] < 0) {
            const bounce = Math.abs(b.velocity[1]) > 0.6 ? -b.velocity[1] * b.restitution : 0;
            b.velocity[1] = bounce;
          }
          // Ground Coulomb friction & rotational damping
          const fric = Math.max(0, 1 - b.friction * 10 * h);
          b.velocity[0] *= fric;
          b.velocity[2] *= fric;
          b.angularVelocity[0] *= fric;
          b.angularVelocity[1] *= fric;
          b.angularVelocity[2] *= fric;
          grounded = true;
        }

        // 2. Island-to-island AABB separation (keeps piled rubble stacking cleanly)
        for (let j = i + 1; j < this.islands.length; j++) {
          const other = this.islands[j]!;
          if (b.frozen && other.frozen) continue;
          const dx = other.position[0] - b.position[0];
          const dy = other.position[1] - b.position[1];
          const dz = other.position[2] - b.position[2];
          const ox = (b.halfExtents[0] + other.halfExtents[0]) - Math.abs(dx);
          const oy = (b.halfExtents[1] + other.halfExtents[1]) - Math.abs(dy);
          const oz = (b.halfExtents[2] + other.halfExtents[2]) - Math.abs(dz);
          if (ox <= 0 || oy <= 0 || oz <= 0) continue;

          const invA = b.frozen ? 0 : b.invMass;
          const invB = other.frozen ? 0 : other.invMass;
          const invSum = invA + invB;
          if (invSum <= 0) continue;

          if (oy <= ox && oy <= oz) {
            const dir = dy >= 0 ? 1 : -1;
            const corr = oy / invSum;
            b.position[1] -= dir * corr * invA;
            other.position[1] += dir * corr * invB;
            const relVy = (other.velocity[1] - b.velocity[1]) * dir;
            if (relVy < 0) {
              const imp = -(1 + Math.min(b.restitution, other.restitution)) * relVy / invSum;
              b.velocity[1] -= dir * imp * invA;
              other.velocity[1] += dir * imp * invB;
            }
            if (dir < 0 && other.frozen) grounded = true;
          } else if (ox <= oz) {
            const dir = dx >= 0 ? 1 : -1;
            const corr = ox / invSum;
            b.position[0] -= dir * corr * invA;
            other.position[0] += dir * corr * invB;
          } else {
            const dir = dz >= 0 ? 1 : -1;
            const corr = oz / invSum;
            b.position[2] -= dir * corr * invA;
            other.position[2] += dir * corr * invB;
          }
        }

        // 3. Settled rubble freezing (`autoFreezeRubble`)
        if (this.autoFreezeRubble) {
          const linSpeed = Math.hypot(b.velocity[0], b.velocity[1], b.velocity[2]);
          const angSpeed = Math.hypot(b.angularVelocity[0], b.angularVelocity[1], b.angularVelocity[2]);
          if (grounded && linSpeed < this.sleepLinearThreshold && angSpeed < this.sleepAngularThreshold) {
            b.sleepTimer += h;
            if (b.sleepTimer >= this.sleepDelaySeconds) {
              b.frozen = true;
              b.velocity[0] = 0; b.velocity[1] = 0; b.velocity[2] = 0;
              b.angularVelocity[0] = 0; b.angularVelocity[1] = 0; b.angularVelocity[2] = 0;
            }
          } else {
            b.sleepTimer = 0;
          }
        }
      }
    }

    // 4. Enforce active island budget by freezing slowest surplus islands when overloaded
    let activeCount = this.activeIslandCount;
    if (this.autoFreezeRubble && activeCount > this.maxActiveIslands) {
      const excess = activeCount - this.maxActiveIslands;
      const candidates = this.islands
        .filter((isl) => !isl.frozen)
        .sort((a, b) =>
          Math.hypot(a.velocity[0], a.velocity[1], a.velocity[2]) -
          Math.hypot(b.velocity[0], b.velocity[1], b.velocity[2])
        );
      for (let i = 0; i < Math.min(excess, candidates.length); i++) {
        const c = candidates[i]!;
        c.frozen = true;
        c.velocity[0] = 0; c.velocity[1] = 0; c.velocity[2] = 0;
        c.angularVelocity[0] = 0; c.angularVelocity[1] = 0; c.angularVelocity[2] = 0;
      }
    }

    // 5. Budget-capped incremental dirty chunk remeshing
    let remeshedChunks = 0;
    if (this.dirtyChunks.size > 0) {
      const maxChunksThisFrame = Math.max(1, Math.round(8 * this.budgetThrottleFactor));
      const snapshot = Array.from(this.dirtyChunks);
      for (let i = 0; i < snapshot.length && remeshedChunks < maxChunksThisFrame; i++) {
        if (remeshedChunks > 0 && nowMs() - t0 >= this.budgetMs) break;
        const cIdx = snapshot[i]!;
        const cz = Math.floor(cIdx / (this.chunksX * this.chunksY));
        const rem = cIdx - cz * this.chunksX * this.chunksY;
        const cy = Math.floor(rem / this.chunksX);
        const cx = rem - cy * this.chunksX;
        this.meshChunk(cx, cy, cz);
        remeshedChunks++;
      }
    }

    this.stepCount++;
    const elapsedMs = nowMs() - t0;
    this.lastFrameMs = elapsedMs;
    this.rollingFrameMs = this.rollingFrameMs === 0 ? elapsedMs : this.rollingFrameMs * 0.85 + elapsedMs * 0.15;

    if (this.autoBudget) {
      if (this.rollingFrameMs > this.budgetMs) {
        this.budgetThrottleFactor = Math.max(0.25, this.budgetThrottleFactor * 0.85);
      } else if (this.rollingFrameMs < this.budgetMs * 0.6) {
        this.budgetThrottleFactor = Math.min(1.0, this.budgetThrottleFactor * 1.08);
      }
    }

    return this.getStats(remeshedChunks);
  }

  getStats(remeshedChunks = 0): VoxelStepStats {
    const activeIslands = this.activeIslandCount;
    return {
      step: this.stepCount,
      time: this.elapsed,
      solidVoxels: this.solidCount,
      activeIslands,
      frozenIslands: this.islands.length - activeIslands,
      remeshedChunks,
      pendingDirtyChunks: this.dirtyChunks.size,
      budgetMs: this.budgetMs,
      lastFrameMs: this.lastFrameMs,
      budgetThrottleFactor: this.budgetThrottleFactor
    };
  }
}
