/**
 * Deterministic seeded procedural 3D tree geometry generator, forest placement
 * planner (10k–1M tree horizons with LOD & impostor distance bands), and dual
 * WebGL2 (GLSL 300 es) + WebGPU (WGSL) wind-animated tree & impostor shaders.
 *
 * Adapted from verified MIT-licensed vegetation generators:
 * - `dgreenheck/ez-tree` (MIT): recursive multi-level tapered branches, gnarled
 *   phototropism, bark flare, and oriented foliage leaf cards with zero GLB downloads
 * - `patch/forests` (MIT): multi-species biome presets, seasonal palettes,
 *   height/slope-aware blue-noise forest placement, and horizon impostor LOD bands
 */
import type { PortableShaderBinding, ShaderSources } from "../../RenderDevice.js";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "../../webgpu/ProjectionClip.js";

export type TreeSpecies = "oak" | "pine" | "aspen" | "ash" | "mangrove" | "palm" | "bush";

export const TREE_SPECIES: readonly TreeSpecies[] = [
  "oak",
  "pine",
  "aspen",
  "ash",
  "mangrove",
  "palm",
  "bush"
] as const;

export type TreeSeason = "spring" | "summer" | "autumn" | "winter";

export const TREE_SEASONS: readonly TreeSeason[] = [
  "spring",
  "summer",
  "autumn",
  "winter"
] as const;

export type TreeRgb = readonly [number, number, number];

export interface TreeSpeciesPreset {
  readonly species: TreeSpecies;
  readonly evergreen: boolean;
  readonly trunkHeight: number;
  readonly trunkRadius: number;
  readonly trunkTaper: number;
  readonly baseFlare: number;
  readonly trunkSegments: number;
  readonly radialSegments: number;
  readonly levels: number;
  readonly childrenPerLevel: readonly [number, number, number];
  readonly branchLengthScale: number;
  readonly branchRadiusScale: number;
  readonly branchStartFraction: number;
  readonly branchAngleDeg: number;
  readonly gnarl: number;
  readonly phototropism: number;
  readonly leafCardsPerTip: number;
  readonly leafCardSize: number;
  readonly barkBaseColor: TreeRgb;
  readonly barkTipColor: TreeRgb;
  readonly seasonalFoliage: Readonly<Record<TreeSeason, readonly [TreeRgb, TreeRgb]>>;
}

export const TREE_SPECIES_PRESETS: Readonly<Record<TreeSpecies, TreeSpeciesPreset>> = Object.freeze({
  oak: Object.freeze({
    species: "oak",
    evergreen: false,
    trunkHeight: 4.8,
    trunkRadius: 0.42,
    trunkTaper: 0.56,
    baseFlare: 1.65,
    trunkSegments: 7,
    radialSegments: 7,
    levels: 3,
    childrenPerLevel: [5, 4, 3] as const,
    branchLengthScale: 0.68,
    branchRadiusScale: 0.55,
    branchStartFraction: 0.36,
    branchAngleDeg: 48,
    gnarl: 0.24,
    phototropism: 0.14,
    leafCardsPerTip: 6,
    leafCardSize: 0.92,
    barkBaseColor: [0.19, 0.14, 0.10] as const,
    barkTipColor: [0.28, 0.22, 0.16] as const,
    seasonalFoliage: Object.freeze({
      spring: [[0.24, 0.54, 0.16], [0.46, 0.72, 0.24]] as const,
      summer: [[0.11, 0.34, 0.09], [0.24, 0.52, 0.14]] as const,
      autumn: [[0.64, 0.26, 0.07], [0.86, 0.54, 0.11]] as const,
      winter: [[0.32, 0.27, 0.22], [0.45, 0.40, 0.36]] as const
    })
  }),
  pine: Object.freeze({
    species: "pine",
    evergreen: true,
    trunkHeight: 8.6,
    trunkRadius: 0.28,
    trunkTaper: 0.16,
    baseFlare: 1.38,
    trunkSegments: 9,
    radialSegments: 6,
    levels: 2,
    childrenPerLevel: [16, 4, 0] as const,
    branchLengthScale: 0.34,
    branchRadiusScale: 0.36,
    branchStartFraction: 0.24,
    branchAngleDeg: 78,
    gnarl: 0.08,
    phototropism: -0.10,
    leafCardsPerTip: 5,
    leafCardSize: 0.78,
    barkBaseColor: [0.22, 0.13, 0.09] as const,
    barkTipColor: [0.32, 0.20, 0.13] as const,
    seasonalFoliage: Object.freeze({
      spring: [[0.08, 0.26, 0.12], [0.18, 0.42, 0.18]] as const,
      summer: [[0.06, 0.22, 0.10], [0.13, 0.34, 0.15]] as const,
      autumn: [[0.08, 0.23, 0.11], [0.18, 0.32, 0.14]] as const,
      winter: [[0.10, 0.26, 0.18], [0.58, 0.68, 0.72]] as const
    })
  }),
  aspen: Object.freeze({
    species: "aspen",
    evergreen: false,
    trunkHeight: 7.4,
    trunkRadius: 0.19,
    trunkTaper: 0.28,
    baseFlare: 1.28,
    trunkSegments: 8,
    radialSegments: 6,
    levels: 3,
    childrenPerLevel: [6, 3, 2] as const,
    branchLengthScale: 0.46,
    branchRadiusScale: 0.48,
    branchStartFraction: 0.46,
    branchAngleDeg: 36,
    gnarl: 0.12,
    phototropism: 0.32,
    leafCardsPerTip: 6,
    leafCardSize: 0.62,
    barkBaseColor: [0.68, 0.66, 0.60] as const,
    barkTipColor: [0.84, 0.83, 0.78] as const,
    seasonalFoliage: Object.freeze({
      spring: [[0.34, 0.64, 0.18], [0.56, 0.78, 0.26]] as const,
      summer: [[0.18, 0.48, 0.14], [0.34, 0.64, 0.20]] as const,
      autumn: [[0.84, 0.66, 0.08], [0.98, 0.84, 0.16]] as const,
      winter: [[0.62, 0.60, 0.56], [0.76, 0.75, 0.72]] as const
    })
  }),
  ash: Object.freeze({
    species: "ash",
    evergreen: false,
    trunkHeight: 6.2,
    trunkRadius: 0.32,
    trunkTaper: 0.44,
    baseFlare: 1.48,
    trunkSegments: 7,
    radialSegments: 6,
    levels: 3,
    childrenPerLevel: [6, 4, 2] as const,
    branchLengthScale: 0.62,
    branchRadiusScale: 0.52,
    branchStartFraction: 0.40,
    branchAngleDeg: 38,
    gnarl: 0.16,
    phototropism: 0.24,
    leafCardsPerTip: 5,
    leafCardSize: 0.82,
    barkBaseColor: [0.27, 0.25, 0.22] as const,
    barkTipColor: [0.39, 0.36, 0.32] as const,
    seasonalFoliage: Object.freeze({
      spring: [[0.22, 0.50, 0.16], [0.42, 0.68, 0.24]] as const,
      summer: [[0.12, 0.38, 0.12], [0.25, 0.54, 0.18]] as const,
      autumn: [[0.58, 0.22, 0.16], [0.84, 0.56, 0.16]] as const,
      winter: [[0.35, 0.33, 0.30], [0.48, 0.46, 0.44]] as const
    })
  }),
  mangrove: Object.freeze({
    species: "mangrove",
    evergreen: true,
    trunkHeight: 3.8,
    trunkRadius: 0.26,
    trunkTaper: 0.48,
    baseFlare: 1.25,
    trunkSegments: 6,
    radialSegments: 6,
    levels: 3,
    childrenPerLevel: [5, 3, 2] as const,
    branchLengthScale: 0.66,
    branchRadiusScale: 0.58,
    branchStartFraction: 0.48,
    branchAngleDeg: 52,
    gnarl: 0.34,
    phototropism: 0.08,
    leafCardsPerTip: 6,
    leafCardSize: 0.76,
    barkBaseColor: [0.24, 0.19, 0.15] as const,
    barkTipColor: [0.34, 0.28, 0.22] as const,
    seasonalFoliage: Object.freeze({
      spring: [[0.14, 0.44, 0.16], [0.30, 0.62, 0.22]] as const,
      summer: [[0.09, 0.34, 0.13], [0.21, 0.50, 0.19]] as const,
      autumn: [[0.14, 0.36, 0.13], [0.32, 0.48, 0.16]] as const,
      winter: [[0.10, 0.32, 0.14], [0.20, 0.46, 0.19]] as const
    })
  }),
  palm: Object.freeze({
    species: "palm",
    evergreen: true,
    trunkHeight: 7.2,
    trunkRadius: 0.24,
    trunkTaper: 0.58,
    baseFlare: 1.55,
    trunkSegments: 12,
    radialSegments: 7,
    levels: 1,
    childrenPerLevel: [12, 0, 0] as const,
    branchLengthScale: 0.42,
    branchRadiusScale: 0.16,
    branchStartFraction: 0.96,
    branchAngleDeg: 62,
    gnarl: 0.10,
    phototropism: -0.25,
    leafCardsPerTip: 10,
    leafCardSize: 0.68,
    barkBaseColor: [0.30, 0.24, 0.18] as const,
    barkTipColor: [0.42, 0.35, 0.26] as const,
    seasonalFoliage: Object.freeze({
      spring: [[0.18, 0.50, 0.15], [0.36, 0.68, 0.20]] as const,
      summer: [[0.12, 0.42, 0.12], [0.28, 0.58, 0.17]] as const,
      autumn: [[0.18, 0.40, 0.12], [0.38, 0.52, 0.15]] as const,
      winter: [[0.14, 0.38, 0.14], [0.26, 0.52, 0.18]] as const
    })
  }),
  bush: Object.freeze({
    species: "bush",
    evergreen: false,
    trunkHeight: 1.35,
    trunkRadius: 0.08,
    trunkTaper: 0.42,
    baseFlare: 1.15,
    trunkSegments: 4,
    radialSegments: 5,
    levels: 2,
    childrenPerLevel: [5, 3, 0] as const,
    branchLengthScale: 0.68,
    branchRadiusScale: 0.54,
    branchStartFraction: 0.18,
    branchAngleDeg: 56,
    gnarl: 0.30,
    phototropism: 0.18,
    leafCardsPerTip: 7,
    leafCardSize: 0.58,
    barkBaseColor: [0.21, 0.16, 0.11] as const,
    barkTipColor: [0.30, 0.24, 0.16] as const,
    seasonalFoliage: Object.freeze({
      spring: [[0.20, 0.54, 0.16], [0.78, 0.62, 0.72]] as const,
      summer: [[0.10, 0.36, 0.10], [0.24, 0.54, 0.15]] as const,
      autumn: [[0.66, 0.24, 0.10], [0.88, 0.52, 0.12]] as const,
      winter: [[0.30, 0.24, 0.19], [0.42, 0.36, 0.30]] as const
    })
  })
});

// ------------------------------------------------ Deterministic Math/PRNG --

const TAU = Math.PI * 2;
const DEG2RAD = Math.PI / 180;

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

type Vec3 = [number, number, number];

function normalize3(x: number, y: number, z: number): Vec3 {
  const len = Math.hypot(x, y, z);
  if (len < 1e-8) return [0, 1, 0];
  return [x / len, y / len, z / len];
}

function cross3(a: readonly [number, number, number], b: readonly [number, number, number]): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function buildOrthonormalBasis(dir: Vec3): { readonly right: Vec3; readonly forward: Vec3 } {
  const ref: Vec3 = Math.abs(dir[1]) < 0.92 ? [0, 1, 0] : [1, 0, 0];
  const rRaw = cross3(ref, dir);
  const right = normalize3(rRaw[0], rRaw[1], rRaw[2]);
  const fRaw = cross3(dir, right);
  const forward = normalize3(fRaw[0], fRaw[1], fRaw[2]);
  return { right, forward };
}

function lerpRgb(a: TreeRgb, b: TreeRgb, t: number): TreeRgb {
  const u = clamp(t, 0, 1);
  return [
    a[0] + (b[0] - a[0]) * u,
    a[1] + (b[1] - a[1]) * u,
    a[2] + (b[2] - a[2]) * u
  ];
}

// -------------------------------------------------- Submesh Accumulator ----

export interface ProceduralTreeSubmesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly colors: Float32Array;
  /** Scalar `a_windWeight` in `[0, 1]` (0 at trunk root, rising along branches to leaf tips). */
  readonly windWeights: Float32Array;
  /** 4-channel Aura3D `a3dWindOffset` weights `[bend, flutter, phase, canopyAO]`. */
  readonly windChannels: Float32Array;
  readonly indices: Uint32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
}

class MeshBuilder {
  private readonly pos: number[] = [];
  private readonly norm: number[] = [];
  private readonly uv: number[] = [];
  private readonly col: number[] = [];
  private readonly windW: number[] = [];
  private readonly windCh: number[] = [];
  private readonly idx: number[] = [];

  addVertex(
    px: number, py: number, pz: number,
    nx: number, ny: number, nz: number,
    u: number, v: number,
    cr: number, cg: number, cb: number,
    windWeight: number,
    bend: number, flutter: number, phase: number, ao: number
  ): number {
    const [unx, uny, unz] = normalize3(nx, ny, nz);
    const id = this.pos.length / 3;
    this.pos.push(px, py, pz);
    this.norm.push(unx, uny, unz);
    this.uv.push(u, v);
    this.col.push(cr, cg, cb);
    this.windW.push(clamp(windWeight, 0, 1));
    this.windCh.push(clamp(bend, 0, 1), clamp(flutter, 0, 1), clamp(phase, 0, 1), clamp(ao, 0, 1));
    return id;
  }

  addTriangle(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  build(): ProceduralTreeSubmesh {
    const vertexCount = this.pos.length / 3;
    return {
      positions: Float32Array.from(this.pos),
      normals: Float32Array.from(this.norm),
      uvs: Float32Array.from(this.uv),
      colors: Float32Array.from(this.col),
      windWeights: Float32Array.from(this.windW),
      windChannels: Float32Array.from(this.windCh),
      indices: Uint32Array.from(this.idx),
      vertexCount,
      triangleCount: this.idx.length / 3
    };
  }
}

// ------------------------------------------------ Tree Geometry Generator --

export interface ProceduralTreeOptions {
  readonly species?: TreeSpecies;
  readonly season?: TreeSeason;
  /** Maturity / growth factor in `[0.2, 1.5]` (default `1.0`). */
  readonly age?: number;
  /** Deterministic PRNG seed (default `42`). */
  readonly seed?: number;
}

export interface ProceduralTreeBounds {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
  readonly height: number;
  readonly crownRadius: number;
  readonly boundingSphereRadius: number;
}

export interface ProceduralTreeGeometry {
  readonly species: TreeSpecies;
  readonly season: TreeSeason;
  readonly age: number;
  readonly seed: number;
  readonly evergreen: boolean;
  readonly barkColor: TreeRgb;
  readonly foliageColor: TreeRgb;
  readonly trunk: ProceduralTreeSubmesh;
  readonly leaves: ProceduralTreeSubmesh;
  readonly bounds: ProceduralTreeBounds;
  readonly stats: {
    readonly branchCount: number;
    readonly leafCardCount: number;
    readonly totalVertices: number;
    readonly totalTriangles: number;
  };
}

interface BranchRingPoint {
  readonly pos: Vec3;
  readonly dir: Vec3;
  readonly radius: number;
  readonly t: number;
}

function appendTaperedTube(
  mesh: MeshBuilder,
  spine: readonly BranchRingPoint[],
  radialSegments: number,
  barkBase: TreeRgb,
  barkTip: TreeRgb,
  heightNorm: number,
  branchPhase: number,
  isRootStrut: boolean
): void {
  const segs = Math.max(3, radialSegments);
  const ringStride = segs + 1;
  const ringBaseIndices: number[] = [];

  for (let s = 0; s < spine.length; s += 1) {
    const pt = spine[s]!;
    const { right, forward } = buildOrthonormalBasis(pt.dir);
    const ringStart = mesh.addVertex(
      pt.pos[0] + right[0] * pt.radius,
      pt.pos[1] + right[1] * pt.radius,
      pt.pos[2] + right[2] * pt.radius,
      right[0], right[1], right[2],
      0, pt.t,
      ...lerpRgb(barkBase, barkTip, pt.t),
      isRootStrut ? 0 : clamp((pt.pos[1] / Math.max(heightNorm, 0.5)) * 0.72, 0, 0.85),
      isRootStrut ? 0 : clamp((pt.pos[1] / Math.max(heightNorm, 0.5)) * 0.85, 0, 1),
      isRootStrut ? 0 : pt.t * 0.12,
      branchPhase,
      0.55 + 0.45 * pt.t
    );
    ringBaseIndices.push(ringStart);

    const col = lerpRgb(barkBase, barkTip, pt.t);
    const wHeight = isRootStrut ? 0 : clamp(pt.pos[1] / Math.max(heightNorm, 0.5), 0, 1);
    const windW = isRootStrut ? 0 : clamp(wHeight * 0.72, 0, 0.85);
    const bendW = isRootStrut ? 0 : clamp(wHeight * 0.85, 0, 1);
    const flutterW = isRootStrut ? 0 : pt.t * 0.12;
    const ao = 0.55 + 0.45 * pt.t;

    for (let r = 1; r <= segs; r += 1) {
      const ang = (r / segs) * TAU;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const nx = right[0] * ca + forward[0] * sa;
      const ny = right[1] * ca + forward[1] * sa;
      const nz = right[2] * ca + forward[2] * sa;
      mesh.addVertex(
        pt.pos[0] + nx * pt.radius,
        pt.pos[1] + ny * pt.radius,
        pt.pos[2] + nz * pt.radius,
        nx, ny, nz,
        r / segs, pt.t,
        col[0], col[1], col[2],
        windW, bendW, flutterW, branchPhase, ao
      );
    }

    if (s > 0) {
      const prevBase = ringBaseIndices[s - 1]!;
      for (let r = 0; r < segs; r += 1) {
        const i0 = prevBase + r;
        const i1 = prevBase + r + 1;
        const i2 = ringStart + r;
        const i3 = ringStart + r + 1;
        mesh.addTriangle(i0, i2, i1);
        mesh.addTriangle(i1, i2, i3);
      }
    }
  }

  // Cap branch tip cleanly so no open holes exist.
  const tip = spine[spine.length - 1]!;
  const lastRingStart = ringBaseIndices[ringBaseIndices.length - 1]!;
  const tipCol = barkTip;
  const tipH = isRootStrut ? 0 : clamp(tip.pos[1] / Math.max(heightNorm, 0.5), 0, 1);
  const tipCenter = mesh.addVertex(
    tip.pos[0] + tip.dir[0] * tip.radius * 0.4,
    tip.pos[1] + tip.dir[1] * tip.radius * 0.4,
    tip.pos[2] + tip.dir[2] * tip.radius * 0.4,
    tip.dir[0], tip.dir[1], tip.dir[2],
    0.5, 1,
    tipCol[0], tipCol[1], tipCol[2],
    isRootStrut ? 0 : clamp(tipH * 0.8, 0, 0.9),
    isRootStrut ? 0 : tipH,
    isRootStrut ? 0 : 0.18,
    branchPhase,
    1.0
  );
  for (let r = 0; r < segs; r += 1) {
    mesh.addTriangle(lastRingStart + r, tipCenter, lastRingStart + r + 1);
  }
  void ringStride;
}

function appendLeafCard(
  mesh: MeshBuilder,
  center: Vec3,
  normalDir: Vec3,
  size: number,
  color: TreeRgb,
  heightNorm: number,
  phase: number,
  twistRad: number
): void {
  const n = normalize3(normalDir[0], normalDir[1], normalDir[2]);
  const { right: r0, forward: f0 } = buildOrthonormalBasis(n);
  const ct = Math.cos(twistRad);
  const st = Math.sin(twistRad);
  const right: Vec3 = [
    r0[0] * ct + f0[0] * st,
    r0[1] * ct + f0[1] * st,
    r0[2] * ct + f0[2] * st
  ];
  const up: Vec3 = [
    -r0[0] * st + f0[0] * ct,
    -r0[1] * st + f0[1] * ct,
    -r0[2] * st + f0[2] * ct
  ];

  const halfW = size * 0.52;
  const halfH = size * 0.58;
  const bend = clamp(center[1] / Math.max(heightNorm, 0.5), 0.15, 1.0);
  const baseWind = clamp(0.45 + 0.35 * bend, 0, 0.92);
  const tipWind = clamp(0.75 + 0.25 * bend, 0, 1.0);

  // Gently cup the quad vertices slightly along normal so leaf silhouettes feel volumetric.
  const cup = size * 0.08;
  const v0 = mesh.addVertex(
    center[0] - right[0] * halfW - up[0] * halfH,
    center[1] - right[1] * halfW - up[1] * halfH,
    center[2] - right[2] * halfW - up[2] * halfH,
    n[0] - right[0] * 0.25, n[1] - right[1] * 0.25, n[2] - right[2] * 0.25,
    0, 0,
    color[0] * 0.85, color[1] * 0.85, color[2] * 0.85,
    baseWind, bend, 0.45, phase, 0.65
  );
  const v1 = mesh.addVertex(
    center[0] + right[0] * halfW - up[0] * halfH,
    center[1] + right[1] * halfW - up[1] * halfH,
    center[2] + right[2] * halfW - up[2] * halfH,
    n[0] + right[0] * 0.25, n[1] + right[1] * 0.25, n[2] + right[2] * 0.25,
    1, 0,
    color[0] * 0.9, color[1] * 0.9, color[2] * 0.9,
    baseWind, bend, 0.5, phase, 0.72
  );
  const v2 = mesh.addVertex(
    center[0] + right[0] * halfW + up[0] * halfH + n[0] * cup,
    center[1] + right[1] * halfW + up[1] * halfH + n[1] * cup,
    center[2] + right[2] * halfW + up[2] * halfH + n[2] * cup,
    n[0] + right[0] * 0.2 + up[0] * 0.2, n[1] + right[1] * 0.2 + up[1] * 0.2, n[2] + right[2] * 0.2 + up[2] * 0.2,
    1, 1,
    color[0] * 1.08, color[1] * 1.08, color[2] * 1.08,
    tipWind, bend, 1.0, phase, 1.0
  );
  const v3 = mesh.addVertex(
    center[0] - right[0] * halfW + up[0] * halfH + n[0] * cup,
    center[1] - right[1] * halfW + up[1] * halfH + n[1] * cup,
    center[2] - right[2] * halfW + up[2] * halfH + n[2] * cup,
    n[0] - right[0] * 0.2 + up[0] * 0.2, n[1] - right[1] * 0.2 + up[1] * 0.2, n[2] - right[2] * 0.2 + up[2] * 0.2,
    0, 1,
    color[0] * 1.04, color[1] * 1.04, color[2] * 1.04,
    tipWind, bend, 0.95, phase, 0.95
  );

  mesh.addTriangle(v0, v1, v2);
  mesh.addTriangle(v0, v2, v3);
}

/**
 * Generate a deterministic procedural 3D tree with indexed trunk, recursive
 * multi-level tapered branches, oriented foliage leaf cards, and `a_windWeight`
 * vertex attributes — zero GLB downloads required.
 */
export function generateProceduralTree(options: ProceduralTreeOptions = {}): ProceduralTreeGeometry {
  const species: TreeSpecies = options.species ?? "oak";
  if (!(species in TREE_SPECIES_PRESETS)) {
    throw new RangeError(`generateProceduralTree: unsupported species "${String(species)}"`);
  }
  const season: TreeSeason = options.season ?? "summer";
  if (!TREE_SEASONS.includes(season)) {
    throw new RangeError(`generateProceduralTree: unsupported season "${String(season)}"`);
  }
  const age = clamp(Number.isFinite(options.age) ? options.age! : 1.0, 0.2, 1.5);
  const seed = Number.isFinite(options.seed) ? Math.floor(options.seed!) : 42;

  const preset = TREE_SPECIES_PRESETS[species];
  const rng = mulberry32(seed ^ (species.charCodeAt(0) * 73856093) ^ (species.charCodeAt(species.length - 1) * 19349663));
  const [leafDark, leafBright] = preset.seasonalFoliage[season];
  const isBareWinter = season === "winter" && !preset.evergreen;

  const trunkMesh = new MeshBuilder();
  const leafMesh = new MeshBuilder();

  const scaleH = 0.45 + 0.55 * age;
  const scaleR = 0.4 + 0.6 * age;
  const approxHeight = preset.trunkHeight * scaleH * (species === "palm" ? 1.15 : 1.45);

  let branchCount = 0;
  let leafCardCount = 0;

  const emitFoliageCluster = (tipPos: Vec3, tipDir: Vec3, count: number, cardSize: number): void => {
    if (isBareWinter || count <= 0) return;
    for (let i = 0; i < count; i += 1) {
      const az = (i / count) * TAU + rng() * 0.9;
      const elev = (rng() - 0.25) * 1.1;
      const spread = cardSize * (0.28 + 0.52 * rng());
      const ox = Math.cos(az) * Math.cos(elev) * spread;
      const oy = Math.sin(elev) * spread * 0.65 + cardSize * 0.12;
      const oz = Math.sin(az) * Math.cos(elev) * spread;
      const center: Vec3 = [tipPos[0] + ox, tipPos[1] + oy, tipPos[2] + oz];
      const outward = normalize3(
        ox + tipDir[0] * 0.35 + (rng() - 0.5) * 0.4,
        Math.max(0.25, oy + 0.55),
        oz + tipDir[2] * 0.35 + (rng() - 0.5) * 0.4
      );
      const col = lerpRgb(leafDark, leafBright, clamp(0.25 + 0.55 * rng() + 0.2 * (center[1] / Math.max(approxHeight, 1)), 0, 1));
      const sz = cardSize * (0.75 + 0.45 * rng()) * (0.7 + 0.3 * age);
      const phase = rng();
      appendLeafCard(leafMesh, center, outward, sz, col, approxHeight, phase, rng() * TAU);
      // Crossed companion card for full 3D silhouette from oblique angles.
      const perpNormal = normalize3(-outward[2], outward[1] * 0.8 + 0.25, outward[0]);
      appendLeafCard(leafMesh, center, perpNormal, sz * 0.92, col, approxHeight, phase, rng() * TAU);
      leafCardCount += 2;
    }
  };

  // Species-specific trunk & branching generators.
  if (species === "palm") {
    // Curved ringed tropical palm trunk + crownshaft + arching pinnate fronds.
    const leanAngle = rng() * TAU;
    const leanMag = 0.18 + rng() * 0.26;
    const trunkH = preset.trunkHeight * scaleH;
    const baseR = preset.trunkRadius * scaleR;
    const segs = preset.trunkSegments;
    const spine: BranchRingPoint[] = [];

    let px = 0;
    let py = 0;
    let pz = 0;
    const stepLen = trunkH / segs;
    for (let s = 0; s <= segs; s += 1) {
      const t = s / segs;
      const curve = Math.sin(t * Math.PI * 0.85) * leanMag;
      const dir = normalize3(Math.cos(leanAngle) * curve, 1.0, Math.sin(leanAngle) * curve);
      // Subtle palm leaf-scar ring modulation + basal root swell.
      const flare = t < 0.18 ? 1 + (preset.baseFlare - 1) * (1 - t / 0.18) ** 2 : 1;
      const scarRing = 1 + 0.05 * Math.sin(t * segs * Math.PI * 2);
      const radius = baseR * (1 - (1 - preset.trunkTaper) * t) * flare * scarRing;
      spine.push({ pos: [px, py, pz], dir, radius, t });
      px += dir[0] * stepLen;
      py += dir[1] * stepLen;
      pz += dir[2] * stepLen;
    }
    appendTaperedTube(trunkMesh, spine, preset.radialSegments, preset.barkBaseColor, preset.barkTipColor, approxHeight, rng(), false);
    branchCount += 1;

    const apex = spine[spine.length - 1]!.pos;
    const frondCount = Math.max(8, Math.round(preset.childrenPerLevel[0] * (0.75 + 0.25 * age)));
    for (let f = 0; f < frondCount; f += 1) {
      const az = (f / frondCount) * TAU + (rng() - 0.5) * 0.22;
      const tierLift = f % 2 === 0 ? 0.62 : 0.28;
      const frondLen = trunkH * preset.branchLengthScale * (0.85 + 0.3 * rng());
      const frondSegs = 6;
      const rachis: BranchRingPoint[] = [];
      let fx = apex[0];
      let fy = apex[1];
      let fz = apex[2];
      const fStep = frondLen / frondSegs;
      const fPhase = rng();

      for (let s = 0; s <= frondSegs; s += 1) {
        const t = s / frondSegs;
        const archY = tierLift * (1 - t * 1.45) - t * t * 0.55;
        const dir = normalize3(Math.cos(az), archY, Math.sin(az));
        const r = Math.max(0.015, baseR * preset.branchRadiusScale * (1 - 0.85 * t));
        rachis.push({ pos: [fx, fy, fz], dir, radius: r, t });

        if (s > 0) {
          // Paired feathered leaflet blades radiating out along both sides of the rachis.
          const sideX = -Math.sin(az);
          const sideZ = Math.cos(az);
          const leafletLen = preset.leafCardSize * Math.sin(t * Math.PI * 0.92 + 0.15) * (0.85 + 0.25 * age);
          const col = lerpRgb(leafDark, leafBright, 0.3 + 0.5 * t + 0.2 * rng());
          for (const side of [-1, 1] as const) {
            const center: Vec3 = [
              fx + sideX * side * leafletLen * 0.42,
              fy - leafletLen * 0.14,
              fz + sideZ * side * leafletLen * 0.42
            ];
            const nrm = normalize3(sideX * side * 0.35 + dir[0] * 0.15, 0.92, sideZ * side * 0.35 + dir[2] * 0.15);
            appendLeafCard(leafMesh, center, nrm, leafletLen, col, approxHeight, fPhase, az + side * 0.45);
            leafCardCount += 1;
          }
        }
        fx += dir[0] * fStep;
        fy += dir[1] * fStep;
        fz += dir[2] * fStep;
      }
      appendTaperedTube(trunkMesh, rachis, 4, leafDark, leafBright, approxHeight, fPhase, false);
      branchCount += 1;
    }
  } else {
    // Recursive multi-level branch builder shared by oak, pine, aspen, ash, mangrove, bush.
    const growBranch = (
      origin: Vec3,
      initDir: Vec3,
      length: number,
      radius: number,
      level: number,
      radialSegs: number,
      segs: number,
      taper: number,
      flare: number
    ): void => {
      const spine: BranchRingPoint[] = [];
      let curPos: Vec3 = [origin[0], origin[1], origin[2]];
      let curDir: Vec3 = normalize3(initDir[0], initDir[1], initDir[2]);
      const step = length / segs;
      const phase = rng();

      for (let s = 0; s <= segs; s += 1) {
        const t = s / segs;
        const baseSw = level === 0 && t < 0.22 ? 1 + (flare - 1) * (1 - t / 0.22) ** 2 : 1;
        const r = Math.max(0.012, radius * (1 - (1 - taper) * t) * baseSw);
        spine.push({ pos: [curPos[0], curPos[1], curPos[2]], dir: [curDir[0], curDir[1], curDir[2]], radius: r, t });

        if (s < segs) {
          curPos = [
            curPos[0] + curDir[0] * step,
            curPos[1] + curDir[1] * step,
            curPos[2] + curDir[2] * step
          ];
          const gnarlAmt = preset.gnarl * (level === 0 ? 0.55 : 1.0);
          curDir = normalize3(
            curDir[0] + (rng() - 0.5) * gnarlAmt,
            curDir[1] + preset.phototropism * 0.28 + (rng() - 0.5) * gnarlAmt * 0.6,
            curDir[2] + (rng() - 0.5) * gnarlAmt
          );
        }
      }

      appendTaperedTube(trunkMesh, spine, radialSegs, preset.barkBaseColor, preset.barkTipColor, approxHeight, phase, false);
      branchCount += 1;

      const maxLevel = preset.levels;
      const childCount = level < maxLevel ? preset.childrenPerLevel[level] ?? 0 : 0;

      if (level < maxLevel && childCount > 0) {
        const startFrac = level === 0 ? preset.branchStartFraction : 0.25;
        const goldenAngle = 2.399963229728653;
        const baseAz = rng() * TAU;

        for (let c = 0; c < childCount; c += 1) {
          const frac = childCount === 1
            ? 0.85
            : startFrac + ((1 - startFrac) * (c + 0.35 * rng())) / childCount;
          const clampedFrac = clamp(frac, 0.12, 0.98);
          const spIdx = Math.min(spine.length - 1, Math.floor(clampedFrac * (spine.length - 1)));
          const anchor = spine[spIdx]!;

          const az = baseAz + c * goldenAngle + (rng() - 0.5) * 0.35;
          const { right, forward } = buildOrthonormalBasis(anchor.dir);
          const pitchRad = (preset.branchAngleDeg + (rng() - 0.5) * 14) * DEG2RAD;
          // Conifer pine branches shorten strongly toward the spire apex.
          const coniferProfile = species === "pine" && level === 0 ? 1.15 - 0.82 * clampedFrac : 1.0 - 0.28 * clampedFrac;
          const radialDirX = right[0] * Math.cos(az) + forward[0] * Math.sin(az);
          const radialDirY = right[1] * Math.cos(az) + forward[1] * Math.sin(az);
          const radialDirZ = right[2] * Math.cos(az) + forward[2] * Math.sin(az);

          const cDir = normalize3(
            anchor.dir[0] * Math.cos(pitchRad) + radialDirX * Math.sin(pitchRad),
            anchor.dir[1] * Math.cos(pitchRad) + radialDirY * Math.sin(pitchRad),
            anchor.dir[2] * Math.cos(pitchRad) + radialDirZ * Math.sin(pitchRad)
          );

          const cLen = length * preset.branchLengthScale * coniferProfile * (0.82 + 0.34 * rng());
          const cRad = Math.max(0.015, anchor.radius * preset.branchRadiusScale * (0.85 + 0.25 * rng()));

          growBranch(
            anchor.pos,
            cDir,
            cLen,
            cRad,
            level + 1,
            Math.max(4, radialSegs - 1),
            Math.max(3, segs - 2),
            0.32,
            1.0
          );
        }
      }

      // Emit foliage cards at terminal & sub-terminal twigs (and pine apex spire).
      if (level >= maxLevel - 1 || (species === "pine" && level === maxLevel)) {
        const tipPt = spine[spine.length - 1]!;
        const cardCount = Math.max(2, Math.round(preset.leafCardsPerTip * (level === maxLevel ? 1.0 : 0.45)));
        emitFoliageCluster(tipPt.pos, tipPt.dir, cardCount, preset.leafCardSize);
      }
    };

    if (species === "bush") {
      // Multi-stemmed woody shrub radiating from root crown close to the ground.
      const stemCount = 5;
      for (let i = 0; i < stemCount; i += 1) {
        const az = (i / stemCount) * TAU + (rng() - 0.5) * 0.4;
        const tilt = 0.45 + rng() * 0.35;
        const dir = normalize3(Math.cos(az) * tilt, 0.9, Math.sin(az) * tilt);
        growBranch(
          [Math.cos(az) * 0.06, 0, Math.sin(az) * 0.06],
          dir,
          preset.trunkHeight * scaleH * (0.78 + 0.36 * rng()),
          preset.trunkRadius * scaleR,
          0,
          preset.radialSegments,
          preset.trunkSegments,
          preset.trunkTaper,
          preset.baseFlare
        );
      }
    } else {
      // Primary trunk.
      const leanX = (rng() - 0.5) * (species === "pine" ? 0.03 : 0.10);
      const leanZ = (rng() - 0.5) * (species === "pine" ? 0.03 : 0.10);
      growBranch(
        [0, 0, 0],
        normalize3(leanX, 1, leanZ),
        preset.trunkHeight * scaleH,
        preset.trunkRadius * scaleR,
        0,
        preset.radialSegments,
        preset.trunkSegments,
        preset.trunkTaper,
        preset.baseFlare
      );

      // Mangrove coastal arching prop/stilt roots descending from lower trunk into mud.
      if (species === "mangrove") {
        const propCount = 8;
        const rootBaseR = preset.trunkRadius * scaleR * 0.34;
        for (let p = 0; p < propCount; p += 1) {
          const az = (p / propCount) * TAU + (rng() - 0.5) * 0.32;
          const attachY = (0.7 + 0.95 * rng()) * scaleH;
          const reach = (0.85 + 0.75 * rng()) * scaleH;
          const propSpine: BranchRingPoint[] = [];
          const pSegs = 5;
          for (let s = 0; s <= pSegs; s += 1) {
            const t = s / pSegs;
            const out = reach * Math.sin(t * Math.PI * 0.55);
            const y = attachY * (1 - t * t) - 0.25 * t;
            const x = Math.cos(az) * out;
            const z = Math.sin(az) * out;
            const dx = Math.cos(az) * reach * 0.55 * Math.PI * Math.cos(t * Math.PI * 0.55);
            const dy = -2 * attachY * t - 0.25;
            const dz = Math.sin(az) * reach * 0.55 * Math.PI * Math.cos(t * Math.PI * 0.55);
            propSpine.push({
              pos: [x, y, z],
              dir: normalize3(dx, dy, dz),
              radius: Math.max(0.02, rootBaseR * (1 - 0.45 * t)),
              t
            });
          }
          appendTaperedTube(trunkMesh, propSpine, 5, preset.barkBaseColor, preset.barkTipColor, approxHeight, 0, true);
          branchCount += 1;
        }
      }
    }
  }

  const trunk = trunkMesh.build();
  const leaves = leafMesh.build();

  // Compute tight axis-aligned & bounding-sphere extents across both submeshes.
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const accumulateBounds = (arr: Float32Array): void => {
    for (let i = 0; i < arr.length; i += 3) {
      const x = arr[i]!;
      const y = arr[i + 1]!;
      const z = arr[i + 2]!;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
  };
  accumulateBounds(trunk.positions);
  accumulateBounds(leaves.positions);
  if (!Number.isFinite(minX)) {
    minX = minY = minZ = 0;
    maxX = maxY = maxZ = 0;
  }

  const height = Math.max(0, maxY - minY);
  const crownRadius = Math.max(Math.abs(minX), Math.abs(maxX), Math.abs(minZ), Math.abs(maxZ));
  const boundingSphereRadius = Math.hypot(crownRadius, height * 0.5);

  return {
    species,
    season,
    age,
    seed,
    evergreen: preset.evergreen,
    barkColor: preset.barkBaseColor,
    foliageColor: leafBright,
    trunk,
    leaves,
    bounds: {
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
      height,
      crownRadius,
      boundingSphereRadius
    },
    stats: {
      branchCount,
      leafCardCount,
      totalVertices: trunk.vertexCount + leaves.vertexCount,
      totalTriangles: trunk.triangleCount + leaves.triangleCount
    }
  };
}

// ---------------------------------------------- Forest Placement Planner ---

export type ForestBoundsInput =
  | { readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number }
  | { readonly min: readonly [number, number]; readonly max: readonly [number, number] };

export interface ForestLodDistances {
  /** Near hero mesh band (0 .. lod0). Default `45` m. */
  readonly lod0: number;
  /** Mid reduced mesh band (lod0 .. lod1). Default `110` m. */
  readonly lod1: number;
  /** Horizon octahedral impostor band (lod1 .. impostor). Default `600` m. */
  readonly impostor: number;
  /** Hard horizon cull distance. Default `2000` m. */
  readonly cull: number;
}

export interface ForestPlacementOptions {
  readonly count: number;
  readonly bounds: ForestBoundsInput;
  readonly seed?: number;
  readonly species?: TreeSpecies | readonly TreeSpecies[];
  /** Minimum spacing in metres between neighbouring trees (auto-derived if omitted). */
  readonly minSpacing?: number;
  /** Optional world ground heightfield sampler `(x, z) => y`. */
  readonly heightAt?: (x: number, z: number) => number;
  /** Maximum terrain slope in degrees where trees can root (default `38`). */
  readonly maxSlopeDeg?: number;
  /** Optional elevation clip `[minY, maxY]`. */
  readonly elevationRange?: readonly [number, number];
  /** Uniform per-tree scale range (default `[0.78, 1.28]`). */
  readonly scaleRange?: readonly [number, number];
  /** LOD & impostor horizon switch thresholds in metres. */
  readonly lodDistances?: Partial<ForestLodDistances>;
  /** Optional camera XZ for immediate LOD band classification. */
  readonly cameraXZ?: readonly [number, number];
}

export interface ForestLodClassification {
  readonly lod0Indices: Uint32Array;
  readonly lod1Indices: Uint32Array;
  readonly impostorIndices: Uint32Array;
  readonly culledCount: number;
  readonly counts: {
    readonly lod0: number;
    readonly lod1: number;
    readonly impostor: number;
    readonly culled: number;
  };
}

export interface ForestPlacementResult {
  readonly count: number;
  readonly species: readonly TreeSpecies[];
  readonly bounds: { readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number };
  readonly seed: number;
  readonly minSpacing: number;
  readonly lodDistances: ForestLodDistances;
  /** Packed `[x, y, z, ...]` world positions (`3 * count`). */
  readonly positions: Float32Array;
  /** Per-instance Y rotation in radians (`count`). */
  readonly yaws: Float32Array;
  /** Per-instance uniform scale (`count`). */
  readonly scales: Float32Array;
  /** Index into `species` array per tree (`count`). */
  readonly speciesIndices: Uint8Array;
  /** Per-instance hue/value shift in `[0, 1]` (`count`). */
  readonly colorVariations: Float32Array;
  /** Row-major 3x4 transform matrices (`12 * count`) for GPU instancing. */
  readonly matrices: Float32Array;
  /** Populated immediately when `cameraXZ` is provided to `generateForestPlacement`. */
  readonly lod?: ForestLodClassification;
}

function normalizeBounds(bounds: ForestBoundsInput): { minX: number; maxX: number; minZ: number; maxZ: number } {
  if ("min" in bounds) {
    const [minX, minZ] = bounds.min;
    const [maxX, maxZ] = bounds.max;
    return { minX: Math.min(minX, maxX), maxX: Math.max(minX, maxX), minZ: Math.min(minZ, maxZ), maxZ: Math.max(minZ, maxZ) };
  }
  return {
    minX: Math.min(bounds.minX, bounds.maxX),
    maxX: Math.max(bounds.minX, bounds.maxX),
    minZ: Math.min(bounds.minZ, bounds.maxZ),
    maxZ: Math.max(bounds.minZ, bounds.maxZ)
  };
}

/**
 * Classify placed trees into `lod0` (full hero mesh), `lod1` (simplified branch mesh),
 * `impostor` (octahedral billboard card for 10k–1M horizons), and `culled` bands.
 */
export function classifyForestLodBands(
  placement: Pick<ForestPlacementResult, "count" | "positions" | "lodDistances">,
  cameraXZ: readonly [number, number],
  overrides?: Partial<ForestLodDistances>
): ForestLodClassification {
  const cx = Number.isFinite(cameraXZ[0]) ? cameraXZ[0] : 0;
  const cz = Number.isFinite(cameraXZ[1]) ? cameraXZ[1] : 0;
  const d0 = overrides?.lod0 ?? placement.lodDistances.lod0;
  const d1 = overrides?.lod1 ?? placement.lodDistances.lod1;
  const dImp = overrides?.impostor ?? placement.lodDistances.impostor;
  const dCull = Math.max(dImp, overrides?.cull ?? placement.lodDistances.cull);

  const d0Sq = d0 * d0;
  const d1Sq = d1 * d1;
  const dCullSq = dCull * dCull;

  const lod0: number[] = [];
  const lod1: number[] = [];
  const imp: number[] = [];
  let culledCount = 0;

  const pos = placement.positions;
  for (let i = 0; i < placement.count; i += 1) {
    const dx = pos[i * 3]! - cx;
    const dz = pos[i * 3 + 2]! - cz;
    const dist2 = dx * dx + dz * dz;
    if (dist2 <= d0Sq) {
      lod0.push(i);
    } else if (dist2 <= d1Sq) {
      lod1.push(i);
    } else if (dist2 <= dCullSq) {
      imp.push(i);
    } else {
      culledCount += 1;
    }
  }

  return {
    lod0Indices: Uint32Array.from(lod0),
    lod1Indices: Uint32Array.from(lod1),
    impostorIndices: Uint32Array.from(imp),
    culledCount,
    counts: {
      lod0: lod0.length,
      lod1: lod1.length,
      impostor: imp.length,
      culled: culledCount
    }
  };
}

/**
 * Deterministic Poisson / stratified blue-noise forest placement planner with
 * terrain elevation & slope filtering and LOD/impostor band support scaling
 * smoothly from small groves up to 10k–1M tree horizons.
 */
export function generateForestPlacement(options: ForestPlacementOptions): ForestPlacementResult {
  const requestedCount = Math.floor(options.count);
  if (!Number.isInteger(requestedCount) || requestedCount < 0 || requestedCount > 1_000_000) {
    throw new RangeError("generateForestPlacement: count must be an integer in [0, 1_000_000]");
  }

  const bounds = normalizeBounds(options.bounds);
  const spanX = bounds.maxX - bounds.minX;
  const spanZ = bounds.maxZ - bounds.minZ;
  if (!Number.isFinite(spanX) || !Number.isFinite(spanZ) || spanX <= 0 || spanZ <= 0) {
    throw new RangeError("generateForestPlacement: bounds must have positive finite width and depth");
  }

  const seed = Number.isFinite(options.seed) ? Math.floor(options.seed!) : 101;
  const speciesList: readonly TreeSpecies[] = options.species
    ? (Array.isArray(options.species) ? options.species : [options.species])
    : (["oak", "pine", "aspen"] as const);
  if (speciesList.length === 0) {
    throw new RangeError("generateForestPlacement: species list must be non-empty");
  }

  const area = spanX * spanZ;
  const autoSpacing = requestedCount > 0 ? Math.max(0.5, Math.sqrt(area / Math.max(requestedCount, 1)) * 0.55) : 2.0;
  const minSpacing = Math.max(0.1, Number.isFinite(options.minSpacing) ? options.minSpacing! : autoSpacing);
  const maxSlopeDeg = clamp(Number.isFinite(options.maxSlopeDeg) ? options.maxSlopeDeg! : 38, 0, 89.9);
  const maxSlopeTan = Math.tan(maxSlopeDeg * DEG2RAD);
  const scaleMin = Number.isFinite(options.scaleRange?.[0]) ? Math.max(0.1, options.scaleRange![0]) : 0.78;
  const scaleMax = Number.isFinite(options.scaleRange?.[1]) ? Math.max(scaleMin, options.scaleRange![1]) : 1.28;
  const elevMin = options.elevationRange?.[0] ?? -Infinity;
  const elevMax = options.elevationRange?.[1] ?? Infinity;

  const impDist = Math.max(10, options.lodDistances?.impostor ?? 160);
  const lod0 = clamp(options.lodDistances?.lod0 ?? Math.min(45, impDist * 0.35), 5, impDist);
  const lod1 = clamp(options.lodDistances?.lod1 ?? Math.min(110, impDist * 0.72), lod0, impDist);
  const cull = Math.max(impDist, options.lodDistances?.cull ?? Math.max(impDist * 4, Math.hypot(spanX, spanZ)));
  const lodDistances: ForestLodDistances = { lod0, lod1, impostor: impDist, cull };

  const rng = mulberry32(seed);
  const heightAt = options.heightAt;
  const slopeEps = Math.max(0.35, Math.min(2.0, minSpacing * 0.35));

  const acceptedX: number[] = [];
  const acceptedY: number[] = [];
  const acceptedZ: number[] = [];

  const testCandidate = (x: number, z: number): number | null => {
    const y = heightAt ? heightAt(x, z) : 0;
    if (!Number.isFinite(y) || y < elevMin || y > elevMax) return null;
    if (heightAt) {
      const hL = heightAt(x - slopeEps, z);
      const hR = heightAt(x + slopeEps, z);
      const hD = heightAt(x, z - slopeEps);
      const hU = heightAt(x, z + slopeEps);
      if (!Number.isFinite(hL) || !Number.isFinite(hR) || !Number.isFinite(hD) || !Number.isFinite(hU)) return null;
      const gx = (hR - hL) / (2 * slopeEps);
      const gz = (hU - hD) / (2 * slopeEps);
      if (Math.hypot(gx, gz) > maxSlopeTan) return null;
    }
    return y;
  };

  if (requestedCount > 0 && requestedCount <= 25_000) {
    // Spatial-hash Poisson-disk dart throwing with guaranteed minimum spacing.
    const cellSize = minSpacing / Math.SQRT2;
    const gridW = Math.max(1, Math.ceil(spanX / cellSize));
    const gridH = Math.max(1, Math.ceil(spanZ / cellSize));
    const grid = new Map<number, number>();
    const minDistSq = minSpacing * minSpacing;
    const maxAttempts = Math.min(requestedCount * 14, 300_000);

    for (let attempt = 0; attempt < maxAttempts && acceptedX.length < requestedCount; attempt += 1) {
      const x = bounds.minX + rng() * spanX;
      const z = bounds.minZ + rng() * spanZ;
      const gx = Math.floor((x - bounds.minX) / cellSize);
      const gz = Math.floor((z - bounds.minZ) / cellSize);

      let blocked = false;
      for (let dz = -2; dz <= 2 && !blocked; dz += 1) {
        const nz = gz + dz;
        if (nz < 0 || nz >= gridH) continue;
        const row = nz * gridW;
        for (let dx = -2; dx <= 2; dx += 1) {
          const nx = gx + dx;
          if (nx < 0 || nx >= gridW) continue;
          const existing = grid.get(row + nx);
          if (existing !== undefined) {
            const ddx = acceptedX[existing]! - x;
            const ddz = acceptedZ[existing]! - z;
            if (ddx * ddx + ddz * ddz < minDistSq) {
              blocked = true;
              break;
            }
          }
        }
      }
      if (blocked) continue;

      const y = testCandidate(x, z);
      if (y === null) continue;

      const idx = acceptedX.length;
      acceptedX.push(x);
      acceptedY.push(y);
      acceptedZ.push(z);
      grid.set(gz * gridW + gx, idx);
    }
  } else if (requestedCount > 25_000) {
    // O(N) stratified jittered blue-noise horizon generator supporting up to 1M trees.
    const aspect = spanX / spanZ;
    const cols = Math.max(1, Math.round(Math.sqrt(requestedCount * aspect)));
    const rows = Math.max(1, Math.ceil(requestedCount / cols));
    const cellW = spanX / cols;
    const cellH = spanZ / rows;
    const jitter = 0.72;
    const margin = (1 - jitter) * 0.5;

    for (let rz = 0; rz < rows && acceptedX.length < requestedCount; rz += 1) {
      for (let cx = 0; cx < cols && acceptedX.length < requestedCount; cx += 1) {
        const x = bounds.minX + (cx + margin + rng() * jitter) * cellW;
        const z = bounds.minZ + (rz + margin + rng() * jitter) * cellH;
        const y = testCandidate(x, z);
        if (y === null) continue;
        acceptedX.push(x);
        acceptedY.push(y);
        acceptedZ.push(z);
      }
    }
  }

  const count = acceptedX.length;
  const positions = new Float32Array(count * 3);
  const yaws = new Float32Array(count);
  const scales = new Float32Array(count);
  const speciesIndices = new Uint8Array(count);
  const colorVariations = new Float32Array(count);
  const matrices = new Float32Array(count * 12);

  for (let i = 0; i < count; i += 1) {
    const x = acceptedX[i]!;
    const y = acceptedY[i]!;
    const z = acceptedZ[i]!;
    const yaw = rng() * TAU;
    const s = scaleMin + rng() * (scaleMax - scaleMin);
    const spIdx = Math.min(speciesList.length - 1, Math.floor(rng() * speciesList.length));
    const cVar = rng();

    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    yaws[i] = yaw;
    scales[i] = s;
    speciesIndices[i] = spIdx;
    colorVariations[i] = cVar;

    const c = Math.cos(yaw) * s;
    const sn = Math.sin(yaw) * s;
    const m = i * 12;
    matrices[m] = c;
    matrices[m + 1] = 0;
    matrices[m + 2] = sn;
    matrices[m + 3] = x;
    matrices[m + 4] = 0;
    matrices[m + 5] = s;
    matrices[m + 6] = 0;
    matrices[m + 7] = y;
    matrices[m + 8] = -sn;
    matrices[m + 9] = 0;
    matrices[m + 10] = c;
    matrices[m + 11] = z;
  }

  const result: ForestPlacementResult = {
    count,
    species: speciesList,
    bounds,
    seed,
    minSpacing,
    lodDistances,
    positions,
    yaws,
    scales,
    speciesIndices,
    colorVariations,
    matrices
  };

  if (options.cameraXZ) {
    return {
      ...result,
      lod: classifyForestLodBands(result, options.cameraXZ)
    };
  }
  return result;
}

// -------------------------------- Dual GLSL 300 es + WGSL Tree Shaders ----

const TREE_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_modelMatrix", kind: "mat4" },
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_time", kind: "float" },
  { name: "u_windParams", kind: "vec4" },    // [dirX, dirZ, strength, gustFreq]
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_skyColor", kind: "vec3" },
  { name: "u_foliageParams", kind: "vec4" }  // [isLeafMode, translucency, alphaCutoff, windScale]
];

const TREE_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.procedural-tree — dual WebGL2 + WebGPU wind-animated procedural tree shader marker.

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec3 a_color;
layout(location = 4) in float a_windWeight;

uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjection;
uniform float u_time;
uniform vec4 u_windParams;
uniform vec4 u_foliageParams;

out vec3 v_worldPos;
out vec3 v_normal;
out vec2 v_uv;
out vec3 v_color;
out float v_windWeight;

void main() {
  vec4 world4 = u_modelMatrix * vec4(a_position, 1.0);
  vec3 worldPos = world4.xyz;
  vec2 windDir = normalize(u_windParams.xy + vec2(1e-5, 0.0));
  float strength = u_windParams.z * u_foliageParams.w;
  float w = clamp(a_windWeight, 0.0, 1.0);

  // Trunk/branch harmonic sway + high-frequency leaf flutter weighted by a_windWeight.
  float phase = dot(worldPos.xz, windDir) * u_windParams.w - u_time * 1.65;
  float sway = (0.55 + 0.45 * sin(phase) + 0.2 * sin(phase * 2.3)) * strength * w * w;
  float flutter = sin(u_time * 7.2 + dot(a_position, vec3(3.1, 2.7, 3.7))) * 0.045 * strength * w * u_foliageParams.x;

  worldPos.xz += windDir * (sway * 0.55) + vec2(-windDir.y, windDir.x) * flutter;
  worldPos.y += flutter * 0.35 - sway * sway * 0.06;

  v_worldPos = worldPos;
  v_normal = normalize(mat3(u_modelMatrix) * a_normal);
  v_uv = a_uv;
  v_color = a_color;
  v_windWeight = w;
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

const TREE_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.procedural-tree — dual WebGL2 + WebGPU wind-animated procedural tree shader marker.

in vec3 v_worldPos;
in vec3 v_normal;
in vec2 v_uv;
in vec3 v_color;
in float v_windWeight;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
uniform vec4 u_foliageParams;

out vec4 o_color;

void main() {
  // Procedural leaf-card silhouette alpha cutout when rendering foliage submesh.
  if (u_foliageParams.x > 0.5) {
    vec2 centered = v_uv * 2.0 - 1.0;
    float leafShape = 1.0 - dot(centered * vec2(1.15, 0.92), centered * vec2(1.15, 0.92));
    float lobe = 0.14 * sin(atan(centered.y, centered.x) * 5.0);
    if (leafShape + lobe < u_foliageParams.z) discard;
  }

  vec3 N = normalize(gl_FrontFacing ? v_normal : -v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);

  float ndl = clamp((dot(N, L) + 0.25 * u_foliageParams.x) / (1.0 + 0.25 * u_foliageParams.x), 0.0, 1.0);
  float backLight = pow(clamp(dot(V, -L), 0.0, 1.0), 3.5) * u_foliageParams.x * u_foliageParams.y;
  vec3 sss = v_color * vec3(1.1, 1.25, 0.45) * backLight * u_sunColor;
  vec3 hemi = mix(v_color * 0.28, u_skyColor * 0.48, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  float ao = mix(0.68, 1.0, v_windWeight);

  vec3 color = (v_color * (hemi + u_sunColor * ndl) + sss) * ao;
  o_color = vec4(color, 1.0);
}
`;

const TREE_VARYINGS_WGSL = /* wgsl */ `
struct TreeVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) color: vec3<f32>,
  @location(4) windWeight: f32,
};`;

const TREE_VERT_WGSL = /* wgsl */ `
// prd10.procedural-tree — dual WebGL2 + WebGPU wind-animated procedural tree shader marker.
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${TREE_VARYINGS_WGSL}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(3) a_color: vec3<f32>,
  @location(4) a_windWeight: f32
) -> TreeVarying {
  var out: TreeVarying;
  var worldPos = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  let windDir = normalize(aura.u_windParams.xy + vec2<f32>(1e-5, 0.0));
  let strength = aura.u_windParams.z * aura.u_foliageParams.w;
  let w = clamp(a_windWeight, 0.0, 1.0);

  let phase = dot(worldPos.xz, windDir) * aura.u_windParams.w - aura.u_time * 1.65;
  let sway = (0.55 + 0.45 * sin(phase) + 0.2 * sin(phase * 2.3)) * strength * w * w;
  let flutter = sin(aura.u_time * 7.2 + dot(a_position, vec3<f32>(3.1, 2.7, 3.7))) * 0.045 * strength * w * aura.u_foliageParams.x;

  worldPos = vec3<f32>(
    worldPos.x + windDir.x * (sway * 0.55) - windDir.y * flutter,
    worldPos.y + flutter * 0.35 - sway * sway * 0.06,
    worldPos.z + windDir.y * (sway * 0.55) + windDir.x * flutter
  );

  let m3 = mat3x3<f32>(
    aura.u_modelMatrix[0].xyz,
    aura.u_modelMatrix[1].xyz,
    aura.u_modelMatrix[2].xyz
  );
  out.worldPos = worldPos;
  out.normal = normalize(m3 * a_normal);
  out.uv = a_uv;
  out.color = a_color;
  out.windWeight = w;
  let clip = aura.u_viewProjection * vec4<f32>(worldPos, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

const TREE_FRAG_WGSL = /* wgsl */ `
// prd10.procedural-tree — dual WebGL2 + WebGPU wind-animated procedural tree shader marker.
/* @aura3d-bindings */
${TREE_VARYINGS_WGSL}

@fragment fn fs_main(
  in: TreeVarying,
  @builtin(front_facing) frontFacing: bool
) -> @location(0) vec4<f32> {
  if (aura.u_foliageParams.x > 0.5) {
    let centered = in.uv * 2.0 - vec2<f32>(1.0);
    let scaled = centered * vec2<f32>(1.15, 0.92);
    let leafShape = 1.0 - dot(scaled, scaled);
    let lobe = 0.14 * sin(atan2(centered.y, centered.x) * 5.0);
    if (leafShape + lobe < aura.u_foliageParams.z) { discard; }
  }

  let N = normalize(select(-in.normal, in.normal, frontFacing));
  let V = normalize(aura.u_cameraPosition - in.worldPos);
  let L = normalize(aura.u_sunDirection);

  let wrap = 0.25 * aura.u_foliageParams.x;
  let ndl = clamp((dot(N, L) + wrap) / (1.0 + wrap), 0.0, 1.0);
  let backLight = pow(clamp(dot(V, -L), 0.0, 1.0), 3.5) * aura.u_foliageParams.x * aura.u_foliageParams.y;
  let sss = in.color * vec3<f32>(1.1, 1.25, 0.45) * backLight * aura.u_sunColor;
  let hemi = mix(in.color * 0.28, aura.u_skyColor * 0.48, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  let ao = mix(0.68, 1.0, in.windWeight);

  let color = (in.color * (hemi + aura.u_sunColor * ndl) + sss) * ao;
  return vec4<f32>(color, 1.0);
}
`;

/** Dual WebGL2 + WebGPU `ShaderSources` for wind-animated procedural trees (`a_windWeight`). */
export function createProceduralTreeShaderSources(label = "prd10-procedural-tree"): ShaderSources {
  return {
    label,
    marker: "prd10.procedural-tree",
    vertex: TREE_VERT_GLSL,
    fragment: TREE_FRAG_GLSL,
    webgpu: {
      vertex: TREE_VERT_WGSL,
      fragment: TREE_FRAG_WGSL
    },
    portableBindings: TREE_PORTABLE_BINDINGS
  };
}

// ------------------------- Horizon Forest Impostor Dual GLSL + WGSL -------

const IMPOSTOR_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_time", kind: "float" },
  { name: "u_windParams", kind: "vec4" },
  { name: "u_lodDistances", kind: "vec4" }, // [lod1, impostor, cull, crossfade]
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_skyColor", kind: "vec3" },
  { name: "u_canopyColor", kind: "vec3" },
  { name: "u_trunkColor", kind: "vec3" }
];

const FOREST_IMPOSTOR_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.forest-impostor — dual WebGL2 + WebGPU 10k-1M horizon forest impostor marker.

layout(location = 0) in vec2 a_quad;             // [-1..1] x [0..1]
layout(location = 1) in vec4 a_instancePosScale; // [x, y, z, scale]
layout(location = 2) in vec2 a_instanceMeta;     // [yaw, colorVar]

uniform mat4 u_viewProjection;
uniform vec3 u_cameraPosition;
uniform float u_time;
uniform vec4 u_windParams;
uniform vec4 u_lodDistances;

out vec2 v_uv;
out float v_fade;
out float v_colorVar;

void main() {
  vec3 basePos = a_instancePosScale.xyz;
  float s = a_instancePosScale.w;
  vec3 toCam = u_cameraPosition - basePos;
  vec3 horiz = vec3(toCam.x, 0.0, toCam.z);
  vec3 fwd = dot(horiz, horiz) > 1e-8 ? normalize(horiz) : vec3(0.0, 0.0, 1.0);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));

  float sway = sin(u_time * 1.4 + dot(basePos.xz, vec2(0.17, 0.29))) * u_windParams.z * 0.22 * a_quad.y * a_quad.y;
  vec3 worldPos = basePos
    + right * (a_quad.x * 3.2 * s + sway)
    + vec3(0.0, a_quad.y * 7.5 * s, 0.0);

  float d = length(toCam);
  float enterFade = smoothstep(u_lodDistances.x, u_lodDistances.x + max(u_lodDistances.w, 1.0), d);
  float exitFade = 1.0 - smoothstep(u_lodDistances.z * 0.88, u_lodDistances.z, d);
  v_fade = enterFade * exitFade;
  v_uv = vec2(a_quad.x * 0.5 + 0.5, a_quad.y);
  v_colorVar = a_instanceMeta.y;

  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

const FOREST_IMPOSTOR_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.forest-impostor — dual WebGL2 + WebGPU 10k-1M horizon forest impostor marker.

in vec2 v_uv;
in float v_fade;
in float v_colorVar;

uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
uniform vec3 u_canopyColor;
uniform vec3 u_trunkColor;

out vec4 o_color;

float a3dForestBayer4(vec2 fragCoord) {
  ivec2 p = ivec2(fragCoord) & 3;
  const mat4 b = mat4(
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (b[p.x][p.y] + 0.5) / 16.0;
}

void main() {
  if (a3dForestBayer4(gl_FragCoord.xy) > v_fade) discard;

  // Procedural spherical canopy + vertical trunk silhouette for zero-texture horizon forests.
  vec2 crownP = (v_uv - vec2(0.5, 0.62)) / vec2(0.42, 0.36);
  float crownR2 = dot(crownP, crownP);
  float edgeRipple = 0.14 * sin(atan(crownP.y, crownP.x) * 7.0 + v_colorVar * 19.0);
  bool inCrown = crownR2 < (1.0 + edgeRipple);
  bool inTrunk = abs(v_uv.x - 0.5) < mix(0.06, 0.03, v_uv.y) && v_uv.y < 0.42;

  if (!inCrown && !inTrunk) discard;

  vec3 L = normalize(u_sunDirection);
  vec3 N = inCrown
    ? normalize(vec3(crownP.x, crownP.y + 0.35, sqrt(max(1.0 - min(crownR2, 0.99), 0.01))))
    : normalize(vec3((v_uv.x - 0.5) * 14.0, 0.1, 1.0));

  vec3 base = inCrown
    ? u_canopyColor * (0.86 + 0.28 * v_colorVar)
    : u_trunkColor;

  float ndl = clamp((dot(N, L) + 0.25) / 1.25, 0.0, 1.0);
  vec3 hemi = mix(base * 0.32, u_skyColor * 0.45, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  o_color = vec4(base * (hemi + u_sunColor * ndl), 1.0);
}
`;

const FOREST_IMPOSTOR_VARYINGS_WGSL = /* wgsl */ `
struct ForestImpostorVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) fade: f32,
  @location(2) colorVar: f32,
};`;

const FOREST_IMPOSTOR_VERT_WGSL = /* wgsl */ `
// prd10.forest-impostor — dual WebGL2 + WebGPU 10k-1M horizon forest impostor marker.
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${FOREST_IMPOSTOR_VARYINGS_WGSL}

@vertex fn vs_main(
  @location(0) a_quad: vec2<f32>,
  @location(1) a_instancePosScale: vec4<f32>,
  @location(2) a_instanceMeta: vec2<f32>
) -> ForestImpostorVarying {
  var out: ForestImpostorVarying;
  let basePos = a_instancePosScale.xyz;
  let s = a_instancePosScale.w;
  let toCam = aura.u_cameraPosition - basePos;
  let horiz = vec3<f32>(toCam.x, 0.0, toCam.z);
  let fwd = select(vec3<f32>(0.0, 0.0, 1.0), normalize(horiz), dot(horiz, horiz) > 1e-8);
  let right = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), fwd));

  let sway = sin(aura.u_time * 1.4 + dot(basePos.xz, vec2<f32>(0.17, 0.29))) * aura.u_windParams.z * 0.22 * a_quad.y * a_quad.y;
  let worldPos = basePos
    + right * (a_quad.x * 3.2 * s + sway)
    + vec3<f32>(0.0, a_quad.y * 7.5 * s, 0.0);

  let d = length(toCam);
  let enterFade = smoothstep(aura.u_lodDistances.x, aura.u_lodDistances.x + max(aura.u_lodDistances.w, 1.0), d);
  let exitFade = 1.0 - smoothstep(aura.u_lodDistances.z * 0.88, aura.u_lodDistances.z, d);
  out.fade = enterFade * exitFade;
  out.uv = vec2<f32>(a_quad.x * 0.5 + 0.5, a_quad.y);
  out.colorVar = a_instanceMeta.y;

  let clip = aura.u_viewProjection * vec4<f32>(worldPos, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

const FOREST_IMPOSTOR_FRAG_WGSL = /* wgsl */ `
// prd10.forest-impostor — dual WebGL2 + WebGPU 10k-1M horizon forest impostor marker.
/* @aura3d-bindings */
${FOREST_IMPOSTOR_VARYINGS_WGSL}

fn a3dForestBayer4(fragCoord: vec2<f32>) -> f32 {
  let x = u32(fragCoord.x) & 3u;
  let y = u32(fragCoord.y) & 3u;
  let bayer = array<f32, 16>(
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (bayer[y * 4u + x] + 0.5) / 16.0;
}

@fragment fn fs_main(in: ForestImpostorVarying) -> @location(0) vec4<f32> {
  if (a3dForestBayer4(in.position.xy) > in.fade) { discard; }

  let crownP = (in.uv - vec2<f32>(0.5, 0.62)) / vec2<f32>(0.42, 0.36);
  let crownR2 = dot(crownP, crownP);
  let edgeRipple = 0.14 * sin(atan2(crownP.y, crownP.x) * 7.0 + in.colorVar * 19.0);
  let inCrown = crownR2 < (1.0 + edgeRipple);
  let inTrunk = abs(in.uv.x - 0.5) < mix(0.06, 0.03, in.uv.y) && in.uv.y < 0.42;

  if (!inCrown && !inTrunk) { discard; }

  let L = normalize(aura.u_sunDirection);
  let crownN = normalize(vec3<f32>(crownP.x, crownP.y + 0.35, sqrt(max(1.0 - min(crownR2, 0.99), 0.01))));
  let trunkN = normalize(vec3<f32>((in.uv.x - 0.5) * 14.0, 0.1, 1.0));
  let N = select(trunkN, crownN, inCrown);
  let base = select(aura.u_trunkColor, aura.u_canopyColor * (0.86 + 0.28 * in.colorVar), inCrown);

  let ndl = clamp((dot(N, L) + 0.25) / 1.25, 0.0, 1.0);
  let hemi = mix(base * 0.32, aura.u_skyColor * 0.45, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  return vec4<f32>(base * (hemi + aura.u_sunColor * ndl), 1.0);
}
`;

/** Dual WebGL2 + WebGPU `ShaderSources` for horizon forest impostors (10k–1M tree bands). */
export function createForestImpostorShaderSources(label = "prd10-forest-impostor"): ShaderSources {
  return {
    label,
    marker: "prd10.forest-impostor",
    vertex: FOREST_IMPOSTOR_VERT_GLSL,
    fragment: FOREST_IMPOSTOR_FRAG_GLSL,
    webgpu: {
      vertex: FOREST_IMPOSTOR_VERT_WGSL,
      fragment: FOREST_IMPOSTOR_FRAG_WGSL
    },
    portableBindings: IMPOSTOR_PORTABLE_BINDINGS
  };
}
