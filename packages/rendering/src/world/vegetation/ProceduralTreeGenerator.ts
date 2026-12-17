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

function applyClusterHueShift(base: TreeRgb, clusterHue: number): TreeRgb {
  // Subtle per-cluster botanical hue shift: negative -> cool emerald, positive -> warm olive.
  const h = clamp(clusterHue, -1, 1);
  const rScale = h >= 0 ? 1.0 + 0.10 * h : 1.0 + 0.07 * h;
  const gScale = h >= 0 ? 1.0 + 0.02 * h : 1.0 - 0.04 * h;
  const bScale = h >= 0 ? 1.0 - 0.10 * h : 1.0 - 0.08 * h;
  return [
    Math.max(0, base[0] * rScale),
    Math.max(0, base[1] * gScale),
    Math.max(0, base[2] * bScale)
  ];
}

function appendOrientedLeafCard(
  mesh: MeshBuilder,
  center: Vec3,
  right: Vec3,
  up: Vec3,
  faceNormal: Vec3,
  size: number,
  color: TreeRgb,
  heightNorm: number,
  phase: number
): void {
  // Generous card footprint compensates for negative space carved out by the botanical SDF alpha cutout.
  const halfW = size * 0.62;
  const baseDrop = size * 0.36;
  const tipReach = size * 0.88;
  const bend = clamp(center[1] / Math.max(heightNorm, 0.5), 0.15, 1.0);
  const baseWind = clamp(0.45 + 0.35 * bend, 0, 0.92);
  const tipWind = clamp(0.75 + 0.25 * bend, 0, 1.0);

  // Gently cup the quad vertices along faceNormal so leaf sprays feel volumetric.
  const cup = size * 0.11;
  const n = faceNormal;

  const v0 = mesh.addVertex(
    center[0] - right[0] * halfW - up[0] * baseDrop,
    center[1] - right[1] * halfW - up[1] * baseDrop,
    center[2] - right[2] * halfW - up[2] * baseDrop,
    n[0] - right[0] * 0.28 - up[0] * 0.12,
    n[1] - right[1] * 0.28 - up[1] * 0.12,
    n[2] - right[2] * 0.28 - up[2] * 0.12,
    0, 0,
    color[0] * 0.94, color[1] * 0.94, color[2] * 0.94,
    baseWind, bend, 0.35, phase, 0.65
  );
  const v1 = mesh.addVertex(
    center[0] + right[0] * halfW - up[0] * baseDrop,
    center[1] + right[1] * halfW - up[1] * baseDrop,
    center[2] + right[2] * halfW - up[2] * baseDrop,
    n[0] + right[0] * 0.28 - up[0] * 0.12,
    n[1] + right[1] * 0.28 - up[1] * 0.12,
    n[2] + right[2] * 0.28 - up[2] * 0.12,
    1, 0,
    color[0] * 0.96, color[1] * 0.96, color[2] * 0.96,
    baseWind, bend, 0.40, phase, 0.72
  );
  const v2 = mesh.addVertex(
    center[0] + right[0] * halfW + up[0] * tipReach + n[0] * cup,
    center[1] + right[1] * halfW + up[1] * tipReach + n[1] * cup,
    center[2] + right[2] * halfW + up[2] * tipReach + n[2] * cup,
    n[0] + right[0] * 0.24 + up[0] * 0.22,
    n[1] + right[1] * 0.24 + up[1] * 0.22,
    n[2] + right[2] * 0.24 + up[2] * 0.22,
    1, 1,
    color[0] * 1.06, color[1] * 1.06, color[2] * 1.06,
    tipWind, bend, 1.0, phase, 1.0
  );
  const v3 = mesh.addVertex(
    center[0] - right[0] * halfW + up[0] * tipReach + n[0] * cup,
    center[1] - right[1] * halfW + up[1] * tipReach + n[1] * cup,
    center[2] - right[2] * halfW + up[2] * tipReach + n[2] * cup,
    n[0] - right[0] * 0.24 + up[0] * 0.22,
    n[1] - right[1] * 0.24 + up[1] * 0.22,
    n[2] - right[2] * 0.24 + up[2] * 0.22,
    0, 1,
    color[0] * 1.04, color[1] * 1.04, color[2] * 1.04,
    tipWind, bend, 0.95, phase, 0.95
  );

  mesh.addTriangle(v0, v1, v2);
  mesh.addTriangle(v0, v2, v3);
}

/**
 * Emit a true 3D orthogonal X-crossed twin leaf-spray pair sharing the spray stem axis
 * so foliage holds a rich 360-degree silhouette without edge-on disappearance.
 */
function appendCrossedLeafPair(
  mesh: MeshBuilder,
  center: Vec3,
  sprayDir: Vec3,
  size: number,
  color: TreeRgb,
  heightNorm: number,
  phase: number,
  twistRad: number
): void {
  const up = normalize3(sprayDir[0], sprayDir[1], sprayDir[2]);
  const { right: r0, forward: f0 } = buildOrthonormalBasis(up);
  const ct = Math.cos(twistRad);
  const st = Math.sin(twistRad);
  const uAxis: Vec3 = [
    r0[0] * ct + f0[0] * st,
    r0[1] * ct + f0[1] * st,
    r0[2] * ct + f0[2] * st
  ];
  const vAxis: Vec3 = [
    -r0[0] * st + f0[0] * ct,
    -r0[1] * st + f0[1] * ct,
    -r0[2] * st + f0[2] * ct
  ];

  // Primary card lies in (uAxis, up) plane with face normal vAxis.
  appendOrientedLeafCard(mesh, center, uAxis, up, vAxis, size, color, heightNorm, phase);

  // Crossed twin card rotated 90 degrees around the stem axis in (vAxis, up) plane with face normal -uAxis.
  const twinNormal: Vec3 = [-uAxis[0], -uAxis[1], -uAxis[2]];
  const twinColor: TreeRgb = [color[0] * 0.96, color[1] * 0.97, color[2] * 0.96];
  appendOrientedLeafCard(mesh, center, vAxis, up, twinNormal, size * 0.94, twinColor, heightNorm, phase);
}

/**
 * Post-pass on generated leaf geometry:
 * 1. Blends every leaf vertex normal with 70% outward radial vector from the canopy crown
 *    center + 30% cupped card normal for smooth volumetric hemispherical crown shading.
 * 2. Bakes smooth radial inner-to-outer canopy AO (0.42 dark core -> 1.12 sunlit outer tips)
 *    plus warm golden sunlit outer-tip tint into vertex colors and canopyAO wind channel.
 */
function applyCrownNormalsAndCanopyAo(leaves: ProceduralTreeSubmesh): void {
  const count = leaves.vertexCount;
  if (count === 0) return;

  const pos = leaves.positions;
  const nrm = leaves.normals;
  const col = leaves.colors;
  const wch = leaves.windChannels;

  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < count; i += 1) {
    const o = i * 3;
    const x = pos[o]!;
    const y = pos[o + 1]!;
    const z = pos[o + 2]!;
    sumX += x;
    sumY += y;
    sumZ += z;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const cx = sumX / count;
  const cy = sumY / count;
  const cz = sumZ / count;
  const rx = Math.max((maxX - minX) * 0.5, 0.25);
  const ry = Math.max((maxY - minY) * 0.5, 0.25);
  const rz = Math.max((maxZ - minZ) * 0.5, 0.25);

  let maxDist = 1e-4;
  for (let i = 0; i < count; i += 1) {
    const o = i * 3;
    const d = Math.hypot(pos[o]! - cx, pos[o + 1]! - cy, pos[o + 2]! - cz);
    if (d > maxDist) maxDist = d;
  }

  const INNER_AO = 0.42;
  const OUTER_AO = 1.12;

  for (let i = 0; i < count; i += 1) {
    const o = i * 3;
    const dx = pos[o]! - cx;
    const dy = pos[o + 1]! - cy;
    const dz = pos[o + 2]! - cz;
    const dist = Math.hypot(dx, dy, dz);

    // 70% outward radial vector from canopy crown center + 30% cupped card normal.
    const radX = dist > 1e-6 ? dx / dist : 0;
    const radY = dist > 1e-6 ? dy / dist : 1;
    const radZ = dist > 1e-6 ? dz / dist : 0;
    const cardNx = nrm[o]!;
    const cardNy = nrm[o + 1]!;
    const cardNz = nrm[o + 2]!;
    const [blendedNx, blendedNy, blendedNz] = normalize3(
      radX * 0.70 + cardNx * 0.30,
      radY * 0.70 + cardNy * 0.30,
      radZ * 0.70 + cardNz * 0.30
    );
    nrm[o] = blendedNx;
    nrm[o + 1] = blendedNy;
    nrm[o + 2] = blendedNz;

    // Smooth radial inner-to-outer canopy AO (0.42 deep core -> 1.12 bright sunlit outer tips).
    const rEuclid = clamp(dist / maxDist, 0, 1);
    const rEllip = clamp(Math.hypot(dx / rx, dy / ry, dz / rz) / 1.32, 0, 1);
    const radialT = clamp(0.65 * rEuclid + 0.35 * rEllip, 0, 1);
    const skyBias = clamp((dy / ry) * 0.5 + 0.5, 0, 1);
    const aoProgress = clamp(radialT * 0.88 + skyBias * 0.12, 0, 1);
    const aoFactor = INNER_AO + (OUTER_AO - INNER_AO) * aoProgress;

    // Subtle golden sunlit tip shift on upper outer canopy + cool deep shade inside core.
    const sunTip = clamp((radialT - 0.52) / 0.48, 0, 1) * clamp((skyBias - 0.35) / 0.65, 0, 1);
    const coreCool = (1.0 - radialT) * 0.06;

    const r = col[o]! * aoFactor * (1.0 + 0.09 * sunTip - coreCool * 0.4);
    const g = col[o + 1]! * aoFactor * (1.0 + 0.04 * sunTip);
    const b = col[o + 2]! * aoFactor * (1.0 - 0.06 * sunTip + coreCool);
    col[o] = Math.max(0, r);
    col[o + 1] = Math.max(0, g);
    col[o + 2] = Math.max(0, b);

    wch[i * 4 + 3] = clamp(INNER_AO + (1.0 - INNER_AO) * aoProgress, 0, 1);
  }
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
    const clusterHue = (rng() - 0.5) * 2.0;
    for (let i = 0; i < count; i += 1) {
      const az = (i / count) * TAU + rng() * 0.9;
      const elev = (rng() - 0.25) * 1.1;
      const spread = cardSize * (0.28 + 0.52 * rng());
      const ox = Math.cos(az) * Math.cos(elev) * spread;
      const oy = Math.sin(elev) * spread * 0.65 + cardSize * 0.12;
      const oz = Math.sin(az) * Math.cos(elev) * spread;
      const center: Vec3 = [tipPos[0] + ox, tipPos[1] + oy, tipPos[2] + oz];
      const sprayAxis = normalize3(
        ox + tipDir[0] * 0.45 + (rng() - 0.5) * 0.35,
        Math.max(0.22, oy + 0.42 + tipDir[1] * 0.25),
        oz + tipDir[2] * 0.45 + (rng() - 0.5) * 0.35
      );
      const baseCol = lerpRgb(leafDark, leafBright, clamp(0.28 + 0.50 * rng() + 0.22 * (center[1] / Math.max(approxHeight, 1)), 0, 1));
      const col = applyClusterHueShift(baseCol, clamp(clusterHue * 0.72 + (rng() - 0.5) * 0.56, -1, 1));
      const sz = cardSize * (0.78 + 0.42 * rng()) * (0.7 + 0.3 * age);
      const phase = rng();
      appendCrossedLeafPair(leafMesh, center, sprayAxis, sz, col, approxHeight, phase, rng() * TAU);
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
          // Paired crossed feathered leaflet blades radiating out along both sides of the rachis.
          const sideX = -Math.sin(az);
          const sideZ = Math.cos(az);
          const leafletLen = preset.leafCardSize * Math.sin(t * Math.PI * 0.92 + 0.15) * (0.85 + 0.25 * age);
          const baseCol = lerpRgb(leafDark, leafBright, 0.3 + 0.5 * t + 0.2 * rng());
          const col = applyClusterHueShift(baseCol, (rng() - 0.5) * 1.4);
          for (const side of [-1, 1] as const) {
            const center: Vec3 = [
              fx + sideX * side * leafletLen * 0.42,
              fy - leafletLen * 0.10,
              fz + sideZ * side * leafletLen * 0.42
            ];
            const sprayAxis = normalize3(
              sideX * side * 0.78 + dir[0] * 0.42,
              0.22 - t * 0.38,
              sideZ * side * 0.78 + dir[2] * 0.42
            );
            appendCrossedLeafPair(leafMesh, center, sprayAxis, leafletLen, col, approxHeight, fPhase, az + side * 0.45);
            leafCardCount += 2;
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
  applyCrownNormalsAndCanopyAo(leaves);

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

float a3dTreeHash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float a3dTreeNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(a3dTreeHash21(i), a3dTreeHash21(i + vec2(1.0, 0.0)), u.x),
    mix(a3dTreeHash21(i + vec2(0.0, 1.0)), a3dTreeHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

vec2 a3dTreeLeafBlade(vec2 uv, vec2 pivot, float angle, vec2 scale, float lobeFreq, float lobeAmp) {
  vec2 d = uv - pivot;
  float ca = cos(angle);
  float sa = sin(angle);
  vec2 p = vec2(d.x * ca + d.y * sa, -d.x * sa + d.y * ca);
  float lx = p.x / scale.x;
  float ly = p.y / scale.y;
  if (ly < -0.05 || ly > 1.06) return vec2(0.0);
  float t = clamp(ly, 0.0, 1.0);
  float baseCurve = pow(max(sin(t * 3.14159265), 0.0), 0.65) * (0.72 + 0.36 * smoothstep(0.0, 0.65, t));
  float halfW = max(0.02, baseCurve + lobeAmp * sin(t * lobeFreq - 0.5) * sin(t * 3.14159265));
  float edge = 1.0 - abs(lx) / halfW;
  float yCaps = smoothstep(-0.02, 0.08, ly) * smoothstep(1.04, 0.90, ly);
  float cov = clamp(smoothstep(-0.06, 0.22, edge) * yCaps, 0.0, 1.0);
  float midrib = exp(-abs(lx) * 24.0) * smoothstep(0.0, 0.1, t) * smoothstep(1.0, 0.15, t);
  float lat = pow(max(0.0, 1.0 - abs(fract(t * 14.0 - abs(lx) * 9.0) - 0.5) * 4.5), 2.0) * (1.0 - abs(lx) / max(halfW, 0.05));
  float vein = clamp(midrib * 0.85 + lat * 0.42, 0.0, 1.0) * cov;
  return vec2(cov, vein);
}

void main() {
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);
  vec3 N = normalize(gl_FrontFacing ? v_normal : -v_normal);
  vec3 albedo = v_color;
  float veinMask = 0.0;

  // Procedural multi-leaflet botanical spray cutout with distance-adaptive alpha threshold.
  if (u_foliageParams.x > 0.5) {
    float cov = 0.0;
    float shade = 1.0;
    vec2 b0 = a3dTreeLeafBlade(v_uv, vec2(0.48, 0.18), 0.90, vec2(0.22, 0.42), 16.0, 0.22);
    vec2 b1 = a3dTreeLeafBlade(v_uv, vec2(0.52, 0.22), -0.86, vec2(0.22, 0.42), 16.0, 0.22);
    vec2 b2 = a3dTreeLeafBlade(v_uv, vec2(0.48, 0.42), 0.54, vec2(0.24, 0.45), 16.0, 0.22);
    vec2 b3 = a3dTreeLeafBlade(v_uv, vec2(0.52, 0.46), -0.52, vec2(0.24, 0.45), 16.0, 0.22);
    vec2 b4 = a3dTreeLeafBlade(v_uv, vec2(0.50, 0.50), 0.04, vec2(0.25, 0.44), 16.0, 0.22);
    if (b0.x > cov) { cov = b0.x; veinMask = b0.y; shade = 0.85; }
    if (b1.x > cov) { cov = b1.x; veinMask = b1.y; shade = 0.89; }
    if (b2.x > cov) { cov = b2.x; veinMask = b2.y; shade = 0.98; }
    if (b3.x > cov) { cov = b3.x; veinMask = b3.y; shade = 1.02; }
    if (b4.x > cov) { cov = b4.x; veinMask = b4.y; shade = 1.12; }
    float stem = smoothstep(0.024, 0.008, abs(v_uv.x - 0.5 - 0.015 * sin(v_uv.y * 5.0))) * smoothstep(0.02, 0.08, v_uv.y) * smoothstep(0.76, 0.66, v_uv.y);
    cov = max(cov, stem * 0.85);
    float borderFade = smoothstep(0.0, 0.045, v_uv.x) * smoothstep(0.0, 0.045, 1.0 - v_uv.x)
                     * smoothstep(0.0, 0.045, v_uv.y) * smoothstep(0.0, 0.045, 1.0 - v_uv.y);
    cov *= borderFade;

    float camDist = length(u_cameraPosition - v_worldPos);
    float distFactor = smoothstep(35.0, 180.0, camDist);
    float adaptiveCutoff = mix(u_foliageParams.z, u_foliageParams.z * 0.34, distFactor);
    if (cov < adaptiveCutoff) discard;

    albedo = v_color * shade * mix(vec3(1.0), vec3(1.14, 1.18, 0.82), veinMask * 0.45);
  } else {
    // Grooved vertical bark fissures + crevice moss + root-flare darkening.
    vec2 bUv = vec2(v_uv.x * 16.0, v_uv.y * 4.2);
    float groove = a3dTreeNoise2(bUv) * 0.65 + a3dTreeNoise2(bUv * 2.3 + vec2(3.1, 1.7)) * 0.35;
    float grooveDx = a3dTreeNoise2(bUv + vec2(0.18, 0.0)) * 0.65 + a3dTreeNoise2((bUv + vec2(0.18, 0.0)) * 2.3 + vec2(3.1, 1.7)) * 0.35;
    float grooveDy = a3dTreeNoise2(bUv + vec2(0.0, 0.18)) * 0.65 + a3dTreeNoise2((bUv + vec2(0.0, 0.18)) * 2.3 + vec2(3.1, 1.7)) * 0.35;
    vec3 upRef = abs(N.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 T = normalize(cross(upRef, N));
    vec3 B = cross(N, T);
    N = normalize(N + (T * (groove - grooveDx) + B * (groove - grooveDy)) * 1.45);
    float creviceAo = mix(0.58, 1.08, smoothstep(0.22, 0.82, groove));
    float rootDark = mix(0.52, 1.0, smoothstep(0.0, 0.24, v_uv.y));
    float mossNoise = a3dTreeNoise2(v_worldPos.xz * 2.4 + vec2(v_worldPos.y * 1.5, 0.0));
    float mossMask = clamp((smoothstep(0.2, 0.75, N.y) * 0.6 + (1.0 - groove) * 0.45 * (1.0 - smoothstep(0.0, 0.55, v_uv.y))) * smoothstep(0.35, 0.75, mossNoise) * 0.65, 0.0, 0.8);
    albedo = mix(v_color * creviceAo, vec3(0.12, 0.27, 0.08), mossMask) * rootDark;
  }

  float wrap = 0.32 * u_foliageParams.x;
  float ndl = clamp((dot(N, L) + wrap) / (1.0 + wrap), 0.0, 1.0);
  float backLight = pow(max(dot(-L, V), 0.0), 3.0) * u_foliageParams.x * u_foliageParams.y * (0.78 + 0.42 * veinMask);
  vec3 sss = albedo * vec3(1.28, 1.16, 0.46) * backLight * u_sunColor;
  vec3 hemi = mix(albedo * 0.26, u_skyColor * 0.48, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  float ao = mix(0.76, 1.0, v_windWeight);

  vec3 color = (albedo * (hemi + u_sunColor * ndl) + sss) * ao;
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

fn a3dTreeHash21(p0: vec2<f32>) -> f32 {
  var p = fract(p0 * vec2<f32>(127.1, 311.7));
  p = p + vec2<f32>(dot(p, p + vec2<f32>(34.23)));
  return fract(p.x * p.y);
}

fn a3dTreeNoise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(a3dTreeHash21(i), a3dTreeHash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(a3dTreeHash21(i + vec2<f32>(0.0, 1.0)), a3dTreeHash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn a3dTreeLeafBlade(uv: vec2<f32>, pivot: vec2<f32>, angle: f32, scale: vec2<f32>, lobeFreq: f32, lobeAmp: f32) -> vec2<f32> {
  let d = uv - pivot;
  let ca = cos(angle);
  let sa = sin(angle);
  let p = vec2<f32>(d.x * ca + d.y * sa, -d.x * sa + d.y * ca);
  let lx = p.x / scale.x;
  let ly = p.y / scale.y;
  if (ly < -0.05 || ly > 1.06) { return vec2<f32>(0.0); }
  let t = clamp(ly, 0.0, 1.0);
  let baseCurve = pow(max(sin(t * 3.14159265), 0.0), 0.65) * (0.72 + 0.36 * smoothstep(0.0, 0.65, t));
  let halfW = max(0.02, baseCurve + lobeAmp * sin(t * lobeFreq - 0.5) * sin(t * 3.14159265));
  let edge = 1.0 - abs(lx) / halfW;
  let yCaps = smoothstep(-0.02, 0.08, ly) * smoothstep(1.04, 0.90, ly);
  let cov = clamp(smoothstep(-0.06, 0.22, edge) * yCaps, 0.0, 1.0);
  let midrib = exp(-abs(lx) * 24.0) * smoothstep(0.0, 0.1, t) * smoothstep(1.0, 0.15, t);
  let lat = pow(max(0.0, 1.0 - abs(fract(t * 14.0 - abs(lx) * 9.0) - 0.5) * 4.5), 2.0) * (1.0 - abs(lx) / max(halfW, 0.05));
  let vein = clamp(midrib * 0.85 + lat * 0.42, 0.0, 1.0) * cov;
  return vec2<f32>(cov, vein);
}

@fragment fn fs_main(
  in: TreeVarying,
  @builtin(front_facing) frontFacing: bool
) -> @location(0) vec4<f32> {
  let V = normalize(aura.u_cameraPosition - in.worldPos);
  let L = normalize(aura.u_sunDirection);
  var N = normalize(select(-in.normal, in.normal, frontFacing));
  var albedo = in.color;
  var veinMask: f32 = 0.0;

  if (aura.u_foliageParams.x > 0.5) {
    var cov: f32 = 0.0;
    var shade: f32 = 1.0;
    let b0 = a3dTreeLeafBlade(in.uv, vec2<f32>(0.48, 0.18), 0.90, vec2<f32>(0.22, 0.42), 16.0, 0.22);
    let b1 = a3dTreeLeafBlade(in.uv, vec2<f32>(0.52, 0.22), -0.86, vec2<f32>(0.22, 0.42), 16.0, 0.22);
    let b2 = a3dTreeLeafBlade(in.uv, vec2<f32>(0.48, 0.42), 0.54, vec2<f32>(0.24, 0.45), 16.0, 0.22);
    let b3 = a3dTreeLeafBlade(in.uv, vec2<f32>(0.52, 0.46), -0.52, vec2<f32>(0.24, 0.45), 16.0, 0.22);
    let b4 = a3dTreeLeafBlade(in.uv, vec2<f32>(0.50, 0.50), 0.04, vec2<f32>(0.25, 0.44), 16.0, 0.22);
    if (b0.x > cov) { cov = b0.x; veinMask = b0.y; shade = 0.85; }
    if (b1.x > cov) { cov = b1.x; veinMask = b1.y; shade = 0.89; }
    if (b2.x > cov) { cov = b2.x; veinMask = b2.y; shade = 0.98; }
    if (b3.x > cov) { cov = b3.x; veinMask = b3.y; shade = 1.02; }
    if (b4.x > cov) { cov = b4.x; veinMask = b4.y; shade = 1.12; }
    let stem = smoothstep(0.024, 0.008, abs(in.uv.x - 0.5 - 0.015 * sin(in.uv.y * 5.0))) * smoothstep(0.02, 0.08, in.uv.y) * smoothstep(0.76, 0.66, in.uv.y);
    cov = max(cov, stem * 0.85);
    let borderFade = smoothstep(0.0, 0.045, in.uv.x) * smoothstep(0.0, 0.045, 1.0 - in.uv.x)
                   * smoothstep(0.0, 0.045, in.uv.y) * smoothstep(0.0, 0.045, 1.0 - in.uv.y);
    cov = cov * borderFade;

    let camDist = length(aura.u_cameraPosition - in.worldPos);
    let distFactor = smoothstep(35.0, 180.0, camDist);
    let adaptiveCutoff = mix(aura.u_foliageParams.z, aura.u_foliageParams.z * 0.34, distFactor);
    if (cov < adaptiveCutoff) { discard; }

    albedo = in.color * shade * mix(vec3<f32>(1.0), vec3<f32>(1.14, 1.18, 0.82), veinMask * 0.45);
  } else {
    let bUv = vec2<f32>(in.uv.x * 16.0, in.uv.y * 4.2);
    let groove = a3dTreeNoise2(bUv) * 0.65 + a3dTreeNoise2(bUv * 2.3 + vec2<f32>(3.1, 1.7)) * 0.35;
    let grooveDx = a3dTreeNoise2(bUv + vec2<f32>(0.18, 0.0)) * 0.65 + a3dTreeNoise2((bUv + vec2<f32>(0.18, 0.0)) * 2.3 + vec2<f32>(3.1, 1.7)) * 0.35;
    let grooveDy = a3dTreeNoise2(bUv + vec2<f32>(0.0, 0.18)) * 0.65 + a3dTreeNoise2((bUv + vec2<f32>(0.0, 0.18)) * 2.3 + vec2<f32>(3.1, 1.7)) * 0.35;
    let upRef = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.92);
    let T = normalize(cross(upRef, N));
    let B = cross(N, T);
    N = normalize(N + (T * (groove - grooveDx) + B * (groove - grooveDy)) * 1.45);
    let creviceAo = mix(0.58, 1.08, smoothstep(0.22, 0.82, groove));
    let rootDark = mix(0.52, 1.0, smoothstep(0.0, 0.24, in.uv.y));
    let mossNoise = a3dTreeNoise2(in.worldPos.xz * 2.4 + vec2<f32>(in.worldPos.y * 1.5, 0.0));
    let mossMask = clamp((smoothstep(0.2, 0.75, N.y) * 0.6 + (1.0 - groove) * 0.45 * (1.0 - smoothstep(0.0, 0.55, in.uv.y))) * smoothstep(0.35, 0.75, mossNoise) * 0.65, 0.0, 0.8);
    albedo = mix(in.color * creviceAo, vec3<f32>(0.12, 0.27, 0.08), mossMask) * rootDark;
  }

  let wrap = 0.32 * aura.u_foliageParams.x;
  let ndl = clamp((dot(N, L) + wrap) / (1.0 + wrap), 0.0, 1.0);
  let backLight = pow(max(dot(-L, V), 0.0), 3.0) * aura.u_foliageParams.x * aura.u_foliageParams.y * (0.78 + 0.42 * veinMask);
  let sss = albedo * vec3<f32>(1.28, 1.16, 0.46) * backLight * aura.u_sunColor;
  let hemi = mix(albedo * 0.26, aura.u_skyColor * 0.48, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  let ao = mix(0.76, 1.0, in.windWeight);

  let color = (albedo * (hemi + aura.u_sunColor * ndl) + sss) * ao;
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

// ---------- Botanical Alpha-Cutout Leaf Spray & Grooved Bark Material Specs -

export type BotanicalTreeUniformType = "f32" | "i32" | "u32" | "bool" | "vec2" | "vec3" | "vec4";

export interface BotanicalTreeUniformSpec {
  readonly type: BotanicalTreeUniformType;
  readonly value: number | boolean | readonly number[];
}

export interface BotanicalTreeMaterialShaderSpec {
  readonly id: "botanical-tree-leaves" | "botanical-tree-bark";
  readonly species: TreeSpecies;
  readonly season: TreeSeason;
  /** Aura3D `material.custom` compatible stages (engine prepends `#version 300 es` + prelude). */
  readonly glsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  /** Standalone GLSL ES 3.00 stages (`#version 300 es`) directly valid in WebGL2 and `glslangValidator`. */
  readonly standaloneGlsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  /** Native WebGPU WGSL stages matching Aura3D's `/* @aura3d-bindings *\/` portable material ABI. */
  readonly wgsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  /** Paired alpha-cutout shadow depth stages for dappled botanical shadows (`material.custom({ castShadow: true, shadowDepth })`). */
  readonly shadowDepth?: {
    readonly glsl: string;
    readonly wgsl: string;
    readonly standaloneGlsl: string;
  };
  readonly uniforms: Readonly<Record<string, BotanicalTreeUniformSpec>>;
  readonly doubleSided: boolean;
  readonly castShadow: boolean;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export interface BotanicalTreeMaterialOptions {
  readonly windStrength?: number;
  readonly windDirection?: readonly [number, number];
  readonly sunDirection?: readonly [number, number, number];
  readonly sunColor?: readonly [number, number, number];
  readonly skyColor?: readonly [number, number, number];
  readonly alphaCutoff?: number;
  readonly translucency?: number;
  readonly mossStrength?: number;
  readonly barkGrooveDepth?: number;
  readonly castShadow?: boolean;
}

export interface BotanicalTreeMaterialSpecs {
  readonly species: TreeSpecies;
  readonly season: TreeSeason;
  readonly bark: BotanicalTreeMaterialShaderSpec;
  readonly leaves: BotanicalTreeMaterialShaderSpec;
}

const BOTANICAL_SPECIES_CODE: Readonly<Record<TreeSpecies, number>> = Object.freeze({
  oak: 0,
  pine: 1,
  palm: 2,
  aspen: 3,
  ash: 4,
  mangrove: 5,
  bush: 6
});

const BOTANICAL_SEASON_CODE: Readonly<Record<TreeSeason, number>> = Object.freeze({
  spring: 0,
  summer: 1,
  autumn: 2,
  winter: 3
});

const BOTANICAL_SPECIES_TUNING: Readonly<Record<TreeSpecies, {
  readonly translucency: number;
  readonly alphaCutoff: number;
  readonly mossStrength: number;
  readonly barkGrooveDepth: number;
}>> = Object.freeze({
  oak: Object.freeze({ translucency: 0.84, alphaCutoff: 0.46, mossStrength: 0.62, barkGrooveDepth: 0.95 }),
  pine: Object.freeze({ translucency: 0.62, alphaCutoff: 0.42, mossStrength: 0.48, barkGrooveDepth: 0.86 }),
  palm: Object.freeze({ translucency: 0.88, alphaCutoff: 0.44, mossStrength: 0.22, barkGrooveDepth: 0.74 }),
  aspen: Object.freeze({ translucency: 0.92, alphaCutoff: 0.45, mossStrength: 0.34, barkGrooveDepth: 0.46 }),
  ash: Object.freeze({ translucency: 0.82, alphaCutoff: 0.45, mossStrength: 0.56, barkGrooveDepth: 0.84 }),
  mangrove: Object.freeze({ translucency: 0.68, alphaCutoff: 0.46, mossStrength: 0.78, barkGrooveDepth: 0.80 }),
  bush: Object.freeze({ translucency: 0.80, alphaCutoff: 0.44, mossStrength: 0.50, barkGrooveDepth: 0.58 })
});

const BOTANICAL_GLSL_UNIFORM_TYPES: Readonly<Record<BotanicalTreeUniformType, string>> = Object.freeze({
  f32: "float",
  i32: "int",
  u32: "uint",
  bool: "bool",
  vec2: "vec2",
  vec3: "vec3",
  vec4: "vec4"
});

function buildStandaloneBotanicalGlsl(
  vertexBody: string,
  fragmentBody: string,
  uniforms: Readonly<Record<string, BotanicalTreeUniformSpec>>,
  shadowDepthBody?: string
): { readonly vertex: string; readonly fragment: string; readonly shadowDepth?: string } {
  const uniformDecls = Object.entries(uniforms)
    .map(([name, spec]) => `uniform ${BOTANICAL_GLSL_UNIFORM_TYPES[spec.type]} ${name};`)
    .join("\n");

  const sharedBuiltins = `uniform mat4 u_modelViewProjection;
uniform mat4 u_modelMatrix;
uniform mat4 u_normalMatrix;
uniform mat4 u_viewMatrix;
uniform mat4 u_projectionMatrix;
uniform vec3 u_cameraPosition;
uniform float u_time;
uniform vec2 u_resolution;
${uniformDecls}
#define uTime u_time
#define uResolution u_resolution
#define modelMatrix u_modelMatrix
#define viewMatrix u_viewMatrix
#define projectionMatrix u_projectionMatrix
#define modelViewMatrix (u_viewMatrix * u_modelMatrix)
#define modelViewProjectionMatrix u_modelViewProjection
#define normalMatrix mat3(u_normalMatrix)
#define cameraPosition u_cameraPosition
`;

  const vertexPrelude = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
uniform float u_a3dInstancing;
layout(location = 8) in vec4 a_instanceMatrix0;
layout(location = 9) in vec4 a_instanceMatrix1;
layout(location = 10) in vec4 a_instanceMatrix2;
layout(location = 11) in vec4 a_instanceMatrix3;
#define instanceMatrix (u_a3dInstancing > 0.5 ? mat4(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3) : mat4(1.0))
#define position a_position
#define normal a_normal
#define uv a_uv
${sharedBuiltins}
`;

  const fragmentPrelude = `#version 300 es
precision highp float;
precision highp int;
${sharedBuiltins}
`;

  return Object.freeze({
    vertex: `${vertexPrelude}${vertexBody}`,
    fragment: `${fragmentPrelude}${fragmentBody}`,
    ...(shadowDepthBody !== undefined ? { shadowDepth: `${fragmentPrelude}${shadowDepthBody}` } : {})
  });
}

// ---------- Botanical Leaf Spray Vertex & SDF Shaders (GLSL ES 3.00 + WGSL) -

const BOTANICAL_LEAF_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
layout(location = 4) in vec4 a_color;

out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vLocalPos;
out vec2 vUv;
out vec3 vColor;

void main() {
  mat4 instM = instanceMatrix;
  vec4 wp = modelMatrix * instM * vec4(position, 1.0);
  vec2 windDir = normalize(u_windParams.xy + vec2(1e-5, 0.0));
  float windStr = max(u_windParams.z, 0.0);
  float hNorm = clamp(position.y / max(u_windParams.w, 0.5), 0.0, 1.0);

  // Harmonic crown sway + leaf-tip flutter (zero at stem base uv.y = 0, extra shimmer on aspen).
  float aspenBoost = (u_botanicalParams.x > 2.5 && u_botanicalParams.x < 3.5) ? 1.45 : 1.0;
  float gustPhase = dot(wp.xz, windDir) * 0.16 - uTime * 1.55;
  float sway = (0.55 + 0.45 * sin(gustPhase) + 0.22 * sin(gustPhase * 2.17 + wp.x * 0.23)) * windStr * hNorm * hNorm;
  float flutterPhase = uTime * 6.8 + dot(wp.xyz, vec3(2.9, 2.3, 3.4)) + uv.x * 6.2831853;
  float flutter = sin(flutterPhase) * 0.042 * windStr * aspenBoost * clamp(uv.y, 0.0, 1.0) * (0.35 + 0.65 * hNorm);

  wp.xz += windDir * (sway * 0.48) + vec2(-windDir.y, windDir.x) * flutter;
  wp.y += flutter * 0.32 - sway * sway * 0.04;

  mat3 instBasis = mat3(instM);
  vec3 instN = abs(determinant(instBasis)) > 1e-12
    ? transpose(inverse(instBasis)) * normal
    : instBasis * normal;

  vWorldPos = wp.xyz;
  vWorldNormal = normalize(normalMatrix * instN);
  vLocalPos = position;
  vUv = uv;
  vColor = dot(a_color.rgb, a_color.rgb) > 1e-5 ? a_color.rgb : u_baseColor;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const BOTANICAL_LEAF_SDF_GLSL = /* glsl */ `
vec2 a3dEvalSingleLeaflet(vec2 uv, vec2 pivot, float angle, vec2 scale, float lobeFreq, float lobeAmp, float tipSharp) {
  vec2 d = uv - pivot;
  float ca = cos(angle);
  float sa = sin(angle);
  vec2 p = vec2(d.x * ca + d.y * sa, -d.x * sa + d.y * ca);
  float lx = p.x / scale.x;
  float ly = p.y / scale.y;
  if (ly < -0.05 || ly > 1.08) return vec2(0.0);
  float t = clamp(ly, 0.0, 1.0);
  float baseCurve = pow(max(sin(t * 3.14159265), 0.0), tipSharp) * (0.72 + 0.38 * smoothstep(0.0, 0.65, t));
  float lobeWave = lobeAmp * sin(t * lobeFreq - 0.5) * sin(t * 3.14159265);
  float halfW = max(0.02, baseCurve + lobeWave);
  float edge = 1.0 - abs(lx) / halfW;
  float yCaps = smoothstep(-0.02, 0.08, ly) * smoothstep(1.04, 0.90, ly);
  float cov = clamp(smoothstep(-0.06, 0.22, edge) * yCaps, 0.0, 1.0);
  float midrib = exp(-abs(lx) * 26.0) * smoothstep(0.0, 0.1, t) * smoothstep(1.0, 0.15, t);
  float veinCoord = t * 14.0 - abs(lx) * 9.5;
  float latVein = pow(max(0.0, 1.0 - abs(fract(veinCoord) - 0.5) * 4.5), 2.0)
                * smoothstep(0.08, 0.25, t) * smoothstep(0.95, 0.65, t)
                * (1.0 - abs(lx) / max(halfW, 0.05));
  float vein = clamp(midrib * 0.88 + latVein * 0.45, 0.0, 1.0) * cov;
  return vec2(cov, vein);
}

vec2 a3dEvalPineFan(vec2 uv, vec2 node, float aimAngle, float fanRadius, float needleCount) {
  vec2 d = uv - node;
  float ca = cos(aimAngle);
  float sa = sin(aimAngle);
  vec2 p = vec2(d.x * ca + d.y * sa, -d.x * sa + d.y * ca);
  float r = length(p);
  if (r > fanRadius * 1.15) return vec2(0.0);
  float theta = atan(p.x, max(p.y, -0.05));
  float angMask = smoothstep(-1.42, -0.82, theta) * smoothstep(1.42, 0.82, theta);
  float ridge = 0.5 + 0.5 * cos(theta * needleCount + r * 4.2);
  float needles = pow(max(ridge, 0.0), 1.45);
  float needleReach = fanRadius * (0.64 + 0.36 * needles);
  float radial = smoothstep(0.0, 0.04, r) * smoothstep(needleReach + 0.03, needleReach - 0.08, r);
  float cov = clamp(radial * angMask * (0.48 + 0.62 * needles), 0.0, 1.0);
  float sheenVein = pow(max(ridge, 0.0), 3.0) * radial * angMask;
  return vec2(cov, sheenVein);
}

// Returns vec4(coverage, veinMask, leafShade, accentMask).
vec4 a3dBotanicalLeafSpray(vec2 uv, float speciesCode, float seasonCode) {
  float cov = 0.0;
  float vein = 0.0;
  float shade = 1.0;
  float accent = 0.0;

  if (speciesCode < 0.5) {
    // 0: OAK — lobed multi-leaf cluster radiating along a curved twig.
    float stemCurve = 0.5 + 0.018 * sin(uv.y * 5.2);
    float stem = smoothstep(0.022, 0.007, abs(uv.x - stemCurve)) * smoothstep(0.02, 0.08, uv.y) * smoothstep(0.76, 0.66, uv.y);
    cov = stem * 0.85;
    shade = 0.72;
    vec2 l0 = a3dEvalSingleLeaflet(uv, vec2(0.48, 0.16),  0.94, vec2(0.22, 0.42), 16.0, 0.24, 0.68);
    vec2 l1 = a3dEvalSingleLeaflet(uv, vec2(0.52, 0.20), -0.90, vec2(0.22, 0.42), 16.0, 0.24, 0.68);
    vec2 l2 = a3dEvalSingleLeaflet(uv, vec2(0.48, 0.40),  0.56, vec2(0.24, 0.46), 16.0, 0.24, 0.68);
    vec2 l3 = a3dEvalSingleLeaflet(uv, vec2(0.52, 0.44), -0.54, vec2(0.24, 0.46), 16.0, 0.24, 0.68);
    vec2 l4 = a3dEvalSingleLeaflet(uv, vec2(0.50, 0.48),  0.04, vec2(0.25, 0.46), 16.0, 0.24, 0.68);
    if (l0.x > cov) { cov = l0.x; vein = l0.y; shade = 0.84; }
    if (l1.x > cov) { cov = l1.x; vein = l1.y; shade = 0.88; }
    if (l2.x > cov) { cov = l2.x; vein = l2.y; shade = 0.98; }
    if (l3.x > cov) { cov = l3.x; vein = l3.y; shade = 1.03; }
    if (l4.x > cov) { cov = l4.x; vein = l4.y; shade = 1.13; }
  } else if (speciesCode < 1.5) {
    // 1: PINE — radiating conifer needle bough with splayed needle fans.
    float shoot = smoothstep(0.024, 0.008, abs(uv.x - 0.5)) * smoothstep(0.03, 0.09, uv.y) * smoothstep(0.86, 0.72, uv.y);
    cov = shoot * 0.82;
    shade = 0.70;
    vec2 f0 = a3dEvalPineFan(uv, vec2(0.47, 0.20),  0.58, 0.36, 26.0);
    vec2 f1 = a3dEvalPineFan(uv, vec2(0.53, 0.24), -0.58, 0.36, 26.0);
    vec2 f2 = a3dEvalPineFan(uv, vec2(0.48, 0.46),  0.40, 0.38, 28.0);
    vec2 f3 = a3dEvalPineFan(uv, vec2(0.52, 0.50), -0.40, 0.38, 28.0);
    vec2 f4 = a3dEvalPineFan(uv, vec2(0.50, 0.60),  0.00, 0.36, 24.0);
    if (f0.x > cov) { cov = f0.x; vein = f0.y; shade = 0.86; }
    if (f1.x > cov) { cov = f1.x; vein = f1.y; shade = 0.90; }
    if (f2.x > cov) { cov = f2.x; vein = f2.y; shade = 0.98; }
    if (f3.x > cov) { cov = f3.x; vein = f3.y; shade = 1.03; }
    if (f4.x > cov) { cov = f4.x; vein = f4.y; shade = 1.12; }
    if (seasonCode > 2.5) accent = smoothstep(0.52, 0.90, uv.y) * cov * 0.65; // Winter snow frost on pine tips.
  } else if (speciesCode < 2.5) {
    // 2: PALM — serrated tropical feather frond with paired sweeping pinnae.
    float t = clamp(uv.y, 0.0, 1.0);
    float xCenter = 0.5 + 0.035 * sin(t * 3.14159265);
    float side = abs(uv.x - xCenter);
    float rachisW = mix(0.028, 0.008, t);
    float rachis = smoothstep(rachisW, rachisW * 0.35, side) * smoothstep(0.01, 0.06, t) * smoothstep(0.99, 0.92, t);
    float frondSpan = 0.45 * sin(t * 2.95 + 0.14);
    float pinnaPhase = t * 14.0 - side * 7.6;
    float pinnaWave = 0.5 + 0.5 * cos(pinnaPhase * 6.2831853);
    float splitMask = mix(0.28, 0.92, smoothstep(0.04, max(frondSpan, 0.08), side));
    float bladeWidth = frondSpan * (0.72 + 0.28 * pinnaWave);
    float withinSpan = smoothstep(bladeWidth + 0.02, bladeWidth - 0.06, side);
    float pinnaCov = withinSpan * smoothstep(splitMask * 0.48, splitMask * 0.48 + 0.28, pinnaWave);
    cov = clamp(max(rachis, pinnaCov * smoothstep(0.03, 0.10, t) * smoothstep(0.98, 0.88, t)), 0.0, 1.0);
    float pinnaRib = pow(max(pinnaWave, 0.0), 4.0) * withinSpan;
    vein = clamp(rachis * 0.9 + pinnaRib * 0.65, 0.0, 1.0);
    shade = mix(0.84, 1.12, smoothstep(0.0, 0.42, side)) * (0.94 + 0.12 * pinnaWave);
  } else if (speciesCode < 3.5) {
    // 3: ASPEN — quaking heart-shaped multi-leaf birch/aspen spray with fine serration.
    float stem = smoothstep(0.016, 0.005, abs(uv.x - 0.5)) * smoothstep(0.03, 0.09, uv.y) * smoothstep(0.80, 0.70, uv.y);
    cov = stem * 0.80;
    shade = 0.76;
    vec2 a0 = a3dEvalSingleLeaflet(uv, vec2(0.46, 0.16),  1.05, vec2(0.18, 0.30), 26.0, 0.06, 0.52);
    vec2 a1 = a3dEvalSingleLeaflet(uv, vec2(0.54, 0.20), -1.02, vec2(0.18, 0.30), 26.0, 0.06, 0.52);
    vec2 a2 = a3dEvalSingleLeaflet(uv, vec2(0.42, 0.38),  0.72, vec2(0.19, 0.31), 26.0, 0.06, 0.52);
    vec2 a3 = a3dEvalSingleLeaflet(uv, vec2(0.58, 0.40), -0.68, vec2(0.19, 0.31), 26.0, 0.06, 0.52);
    vec2 a4 = a3dEvalSingleLeaflet(uv, vec2(0.46, 0.56),  0.38, vec2(0.18, 0.30), 26.0, 0.06, 0.52);
    vec2 a5 = a3dEvalSingleLeaflet(uv, vec2(0.54, 0.58), -0.35, vec2(0.18, 0.30), 26.0, 0.06, 0.52);
    vec2 a6 = a3dEvalSingleLeaflet(uv, vec2(0.50, 0.62),  0.02, vec2(0.19, 0.32), 26.0, 0.06, 0.52);
    if (a0.x > cov) { cov = a0.x; vein = a0.y; shade = 0.86; }
    if (a1.x > cov) { cov = a1.x; vein = a1.y; shade = 0.89; }
    if (a2.x > cov) { cov = a2.x; vein = a2.y; shade = 0.96; }
    if (a3.x > cov) { cov = a3.x; vein = a3.y; shade = 1.00; }
    if (a4.x > cov) { cov = a4.x; vein = a4.y; shade = 1.06; }
    if (a5.x > cov) { cov = a5.x; vein = a5.y; shade = 1.09; }
    if (a6.x > cov) { cov = a6.x; vein = a6.y; shade = 1.14; }
  } else if (speciesCode < 4.5) {
    // 4: ASH — pinnate compound spray with narrow opposite serrated leaflets + apical tip.
    float rachis = smoothstep(0.017, 0.006, abs(uv.x - 0.5)) * smoothstep(0.02, 0.08, uv.y) * smoothstep(0.76, 0.66, uv.y);
    cov = rachis * 0.82;
    shade = 0.74;
    vec2 s0 = a3dEvalSingleLeaflet(uv, vec2(0.49, 0.18),  1.05, vec2(0.12, 0.36), 24.0, 0.05, 0.78);
    vec2 s1 = a3dEvalSingleLeaflet(uv, vec2(0.51, 0.18), -1.05, vec2(0.12, 0.36), 24.0, 0.05, 0.78);
    vec2 s2 = a3dEvalSingleLeaflet(uv, vec2(0.49, 0.40),  0.88, vec2(0.12, 0.38), 24.0, 0.05, 0.78);
    vec2 s3 = a3dEvalSingleLeaflet(uv, vec2(0.51, 0.40), -0.88, vec2(0.12, 0.38), 24.0, 0.05, 0.78);
    vec2 s4 = a3dEvalSingleLeaflet(uv, vec2(0.49, 0.60),  0.62, vec2(0.11, 0.34), 24.0, 0.05, 0.78);
    vec2 s5 = a3dEvalSingleLeaflet(uv, vec2(0.51, 0.60), -0.62, vec2(0.11, 0.34), 24.0, 0.05, 0.78);
    vec2 s6 = a3dEvalSingleLeaflet(uv, vec2(0.50, 0.62),  0.00, vec2(0.12, 0.34), 24.0, 0.05, 0.78);
    if (s0.x > cov) { cov = s0.x; vein = s0.y; shade = 0.85; }
    if (s1.x > cov) { cov = s1.x; vein = s1.y; shade = 0.88; }
    if (s2.x > cov) { cov = s2.x; vein = s2.y; shade = 0.96; }
    if (s3.x > cov) { cov = s3.x; vein = s3.y; shade = 1.00; }
    if (s4.x > cov) { cov = s4.x; vein = s4.y; shade = 1.06; }
    if (s5.x > cov) { cov = s5.x; vein = s5.y; shade = 1.09; }
    if (s6.x > cov) { cov = s6.x; vein = s6.y; shade = 1.14; }
  } else if (speciesCode < 5.5) {
    // 5: MANGROVE — glossy leathery broad-elliptical coastal rosette.
    float node = smoothstep(0.026, 0.008, length(uv - vec2(0.5, 0.36)));
    cov = node * 0.80;
    shade = 0.76;
    vec2 m0 = a3dEvalSingleLeaflet(uv, vec2(0.49, 0.34),  1.18, vec2(0.18, 0.40), 4.0, 0.02, 0.56);
    vec2 m1 = a3dEvalSingleLeaflet(uv, vec2(0.51, 0.34), -1.18, vec2(0.18, 0.40), 4.0, 0.02, 0.56);
    vec2 m2 = a3dEvalSingleLeaflet(uv, vec2(0.49, 0.38),  0.56, vec2(0.20, 0.45), 4.0, 0.02, 0.56);
    vec2 m3 = a3dEvalSingleLeaflet(uv, vec2(0.51, 0.38), -0.56, vec2(0.20, 0.45), 4.0, 0.02, 0.56);
    vec2 m4 = a3dEvalSingleLeaflet(uv, vec2(0.50, 0.42),  0.00, vec2(0.21, 0.48), 4.0, 0.02, 0.56);
    if (m0.x > cov) { cov = m0.x; vein = m0.y; shade = 0.86; }
    if (m1.x > cov) { cov = m1.x; vein = m1.y; shade = 0.90; }
    if (m2.x > cov) { cov = m2.x; vein = m2.y; shade = 1.00; }
    if (m3.x > cov) { cov = m3.x; vein = m3.y; shade = 1.04; }
    if (m4.x > cov) { cov = m4.x; vein = m4.y; shade = 1.13; }
  } else {
    // 6: BUSH — dense hedgerow multi-leaf cluster with optional spring blossom accents.
    vec2 h0 = a3dEvalSingleLeaflet(uv, vec2(0.44, 0.14),  1.05, vec2(0.18, 0.32), 20.0, 0.07, 0.58);
    vec2 h1 = a3dEvalSingleLeaflet(uv, vec2(0.56, 0.16), -1.02, vec2(0.18, 0.32), 20.0, 0.07, 0.58);
    vec2 h2 = a3dEvalSingleLeaflet(uv, vec2(0.38, 0.36),  0.76, vec2(0.20, 0.34), 20.0, 0.07, 0.58);
    vec2 h3 = a3dEvalSingleLeaflet(uv, vec2(0.62, 0.36), -0.74, vec2(0.20, 0.34), 20.0, 0.07, 0.58);
    vec2 h4 = a3dEvalSingleLeaflet(uv, vec2(0.46, 0.50),  0.34, vec2(0.20, 0.36), 20.0, 0.07, 0.58);
    vec2 h5 = a3dEvalSingleLeaflet(uv, vec2(0.54, 0.52), -0.32, vec2(0.20, 0.36), 20.0, 0.07, 0.58);
    vec2 h6 = a3dEvalSingleLeaflet(uv, vec2(0.50, 0.56),  0.02, vec2(0.21, 0.36), 20.0, 0.07, 0.58);
    if (h0.x > cov) { cov = h0.x; vein = h0.y; shade = 0.84; }
    if (h1.x > cov) { cov = h1.x; vein = h1.y; shade = 0.88; }
    if (h2.x > cov) { cov = h2.x; vein = h2.y; shade = 0.96; }
    if (h3.x > cov) { cov = h3.x; vein = h3.y; shade = 1.00; }
    if (h4.x > cov) { cov = h4.x; vein = h4.y; shade = 1.06; }
    if (h5.x > cov) { cov = h5.x; vein = h5.y; shade = 1.09; }
    if (h6.x > cov) { cov = h6.x; vein = h6.y; shade = 1.14; }
    if (seasonCode < 0.5) {
      float blossom = smoothstep(0.11, 0.03, length(uv - vec2(0.50, 0.78)))
                    + smoothstep(0.09, 0.025, length(uv - vec2(0.32, 0.58)))
                    + smoothstep(0.09, 0.025, length(uv - vec2(0.68, 0.60)));
      accent = clamp(blossom, 0.0, 1.0) * cov;
    }
  }

  // Soft quad-border fade ensures zero hard card edges even at far adaptive cutoff.
  float borderFade = smoothstep(0.0, 0.045, uv.x) * smoothstep(0.0, 0.045, 1.0 - uv.x)
                   * smoothstep(0.0, 0.045, uv.y) * smoothstep(0.0, 0.045, 1.0 - uv.y);
  return vec4(cov * borderFade, vein * borderFade, shade, accent);
}
`;

const BOTANICAL_LEAF_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
in vec3 vColor;

out vec4 outColor;

${BOTANICAL_LEAF_SDF_GLSL}

void main() {
  float speciesCode = u_botanicalParams.x;
  float translucency = u_botanicalParams.y;
  float baseCutoff = u_botanicalParams.z;
  float seasonCode = u_botanicalParams.w;

  vec4 spray = a3dBotanicalLeafSpray(vUv, speciesCode, seasonCode);

  // Distance-adaptive alpha cutoff so distant crowns remain dense instead of thinning into bare sticks.
  float camDist = length(cameraPosition - vWorldPos);
  float distFactor = smoothstep(35.0, 180.0, camDist);
  float adaptiveCutoff = mix(baseCutoff, baseCutoff * 0.34, distFactor);
  if (spray.x < adaptiveCutoff) discard;

  // Double-sided normal flip + subtle vein micro-relief.
  vec3 N = normalize(gl_FrontFacing ? vWorldNormal : -vWorldNormal);
  vec3 L = normalize(u_sunDirection);
  vec3 V = normalize(cameraPosition - vWorldPos);

  vec3 baseAlbedo = vColor * spray.z;
  // Crisp center-vein & serration micro-detail: lighter yellow-green veins on live foliage.
  baseAlbedo = mix(baseAlbedo, baseAlbedo * vec3(1.16, 1.22, 0.80), spray.y * 0.45);
  // Seasonal species accents (winter pine snow-frost tips or spring shrub blossom flecks).
  if (spray.w > 0.01) {
    vec3 accentCol = seasonCode > 2.5 ? vec3(0.84, 0.90, 0.95) : vec3(0.95, 0.72, 0.82);
    baseAlbedo = mix(baseAlbedo, accentCol, spray.w * 0.62);
  }

  // Soft wrapped diffuse across hemispherical crown normal.
  float ndl = clamp((dot(N, L) + 0.32) / 1.32, 0.0, 1.0);

  // Warm golden backlit subsurface translucency through thin leaves & veins.
  float backLight = pow(max(dot(-L, V), 0.0), 3.0);
  float thinForward = clamp(dot(-N, L) * 0.5 + 0.5, 0.0, 1.0);
  float sssMask = (backLight * 0.85 + thinForward * 0.22) * translucency * (0.76 + 0.44 * spray.y);
  vec3 sss = baseAlbedo * vec3(1.28, 1.16, 0.46) * sssMask * u_sunColor;

  // Waxy cuticle botanical specular sheen (stronger on glossy mangrove & conifer needles).
  float glossy = (speciesCode > 0.5 && speciesCode < 1.5) || (speciesCode > 4.5 && speciesCode < 5.5) ? 1.0 : 0.45;
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), mix(22.0, 44.0, glossy)) * (0.04 + 0.07 * glossy) * ndl;

  // Hemispherical sky + shaded forest-floor bounce ambient.
  vec3 groundBounce = baseAlbedo * vec3(0.24, 0.28, 0.16);
  vec3 hemi = mix(groundBounce, u_skyColor * 0.46, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));

  vec3 color = baseAlbedo * (hemi + u_sunColor * (0.94 * ndl)) + sss + u_sunColor * spec;
  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;

const BOTANICAL_LEAF_SHADOW_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
in vec3 vColor;

out vec4 a3dDepthColor;

${BOTANICAL_LEAF_SDF_GLSL}

void main() {
  vec4 spray = a3dBotanicalLeafSpray(vUv, u_botanicalParams.x, u_botanicalParams.w);
  float camDist = length(cameraPosition - vWorldPos);
  float distFactor = smoothstep(35.0, 180.0, camDist);
  float adaptiveCutoff = mix(u_botanicalParams.z * 0.92, u_botanicalParams.z * 0.36, distFactor);
  if (spray.x < adaptiveCutoff) discard;
  a3dDepthColor = vec4(vec3(gl_FragCoord.z), 1.0);
}
`;

const BOTANICAL_TREE_VARYINGS_WGSL = /* wgsl */ `
struct BotanicalTreeVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
  @location(4) vColor: vec3<f32>,
};`;

const BOTANICAL_LEAF_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dBotanicalRasterPos(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
${BOTANICAL_TREE_VARYINGS_WGSL}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(4) a_color: vec4<f32>,
  @location(8) a_instanceMatrix0: vec4<f32>,
  @location(9) a_instanceMatrix1: vec4<f32>,
  @location(10) a_instanceMatrix2: vec4<f32>,
  @location(11) a_instanceMatrix3: vec4<f32>
) -> BotanicalTreeVertexOutput {
  let instM = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  var wp = aura.u_modelMatrix * instM * vec4<f32>(a_position, 1.0);
  let windDir = normalize(aura.u_windParams.xy + vec2<f32>(1e-5, 0.0));
  let windStr = max(aura.u_windParams.z, 0.0);
  let hNorm = clamp(a_position.y / max(aura.u_windParams.w, 0.5), 0.0, 1.0);

  let aspenBoost = select(1.0, 1.45, aura.u_botanicalParams.x > 2.5 && aura.u_botanicalParams.x < 3.5);
  let gustPhase = dot(wp.xz, windDir) * 0.16 - aura.u_time * 1.55;
  let sway = (0.55 + 0.45 * sin(gustPhase) + 0.22 * sin(gustPhase * 2.17 + wp.x * 0.23)) * windStr * hNorm * hNorm;
  let flutterPhase = aura.u_time * 6.8 + dot(wp.xyz, vec3<f32>(2.9, 2.3, 3.4)) + a_uv.x * 6.2831853;
  let flutter = sin(flutterPhase) * 0.042 * windStr * aspenBoost * clamp(a_uv.y, 0.0, 1.0) * (0.35 + 0.65 * hNorm);

  wp = vec4<f32>(
    wp.x + windDir.x * (sway * 0.48) - windDir.y * flutter,
    wp.y + flutter * 0.32 - sway * sway * 0.04,
    wp.z + windDir.y * (sway * 0.48) + windDir.x * flutter,
    1.0
  );

  let c0 = instM[0].xyz;
  let c1 = instM[1].xyz;
  let c2 = instM[2].xyz;
  let co = mat3x3<f32>(cross(c1, c2), cross(c2, c0), cross(c0, c1));
  let det = dot(c0, co[0]);
  var instN = mat3x3<f32>(c0, c1, c2) * a_normal;
  if (abs(det) > 1e-12) {
    instN = (co * a_normal) / det;
  }

  var out: BotanicalTreeVertexOutput;
  out.vWorldPos = wp.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(instN, 0.0)).xyz);
  out.vLocalPos = a_position;
  out.vUv = a_uv;
  out.vColor = select(aura.u_baseColor, a_color.rgb, dot(a_color.rgb, a_color.rgb) > 1e-5);
  out.position = a3dBotanicalRasterPos(aura.u_projectionMatrix * aura.u_viewMatrix * wp);
  return out;
}
`;

const BOTANICAL_LEAF_SDF_WGSL = /* wgsl */ `
fn a3dEvalSingleLeaflet(uv: vec2<f32>, pivot: vec2<f32>, angle: f32, scale: vec2<f32>, lobeFreq: f32, lobeAmp: f32, tipSharp: f32) -> vec2<f32> {
  let d = uv - pivot;
  let ca = cos(angle);
  let sa = sin(angle);
  let p = vec2<f32>(d.x * ca + d.y * sa, -d.x * sa + d.y * ca);
  let lx = p.x / scale.x;
  let ly = p.y / scale.y;
  if (ly < -0.05 || ly > 1.08) { return vec2<f32>(0.0); }
  let t = clamp(ly, 0.0, 1.0);
  let baseCurve = pow(max(sin(t * 3.14159265), 0.0), tipSharp) * (0.72 + 0.38 * smoothstep(0.0, 0.65, t));
  let lobeWave = lobeAmp * sin(t * lobeFreq - 0.5) * sin(t * 3.14159265);
  let halfW = max(0.02, baseCurve + lobeWave);
  let edge = 1.0 - abs(lx) / halfW;
  let yCaps = smoothstep(-0.02, 0.08, ly) * smoothstep(1.04, 0.90, ly);
  let cov = clamp(smoothstep(-0.06, 0.22, edge) * yCaps, 0.0, 1.0);
  let midrib = exp(-abs(lx) * 26.0) * smoothstep(0.0, 0.1, t) * smoothstep(1.0, 0.15, t);
  let veinCoord = t * 14.0 - abs(lx) * 9.5;
  let latVein = pow(max(0.0, 1.0 - abs(fract(veinCoord) - 0.5) * 4.5), 2.0)
              * smoothstep(0.08, 0.25, t) * smoothstep(0.95, 0.65, t)
              * (1.0 - abs(lx) / max(halfW, 0.05));
  let vein = clamp(midrib * 0.88 + latVein * 0.45, 0.0, 1.0) * cov;
  return vec2<f32>(cov, vein);
}

fn a3dEvalPineFan(uv: vec2<f32>, node: vec2<f32>, aimAngle: f32, fanRadius: f32, needleCount: f32) -> vec2<f32> {
  let d = uv - node;
  let ca = cos(aimAngle);
  let sa = sin(aimAngle);
  let p = vec2<f32>(d.x * ca + d.y * sa, -d.x * sa + d.y * ca);
  let r = length(p);
  if (r > fanRadius * 1.15) { return vec2<f32>(0.0); }
  let theta = atan2(p.x, max(p.y, -0.05));
  let angMask = smoothstep(-1.42, -0.82, theta) * smoothstep(1.42, 0.82, theta);
  let ridge = 0.5 + 0.5 * cos(theta * needleCount + r * 4.2);
  let needles = pow(max(ridge, 0.0), 1.45);
  let needleReach = fanRadius * (0.64 + 0.36 * needles);
  let radial = smoothstep(0.0, 0.04, r) * smoothstep(needleReach + 0.03, needleReach - 0.08, r);
  let cov = clamp(radial * angMask * (0.48 + 0.62 * needles), 0.0, 1.0);
  let sheenVein = pow(max(ridge, 0.0), 3.0) * radial * angMask;
  return vec2<f32>(cov, sheenVein);
}

fn a3dBotanicalLeafSpray(uv: vec2<f32>, speciesCode: f32, seasonCode: f32) -> vec4<f32> {
  var cov: f32 = 0.0;
  var vein: f32 = 0.0;
  var shade: f32 = 1.0;
  var accent: f32 = 0.0;

  if (speciesCode < 0.5) {
    let stemCurve = 0.5 + 0.018 * sin(uv.y * 5.2);
    let stem = smoothstep(0.022, 0.007, abs(uv.x - stemCurve)) * smoothstep(0.02, 0.08, uv.y) * smoothstep(0.76, 0.66, uv.y);
    cov = stem * 0.85;
    shade = 0.72;
    let l0 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.48, 0.16),  0.94, vec2<f32>(0.22, 0.42), 16.0, 0.24, 0.68);
    let l1 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.52, 0.20), -0.90, vec2<f32>(0.22, 0.42), 16.0, 0.24, 0.68);
    let l2 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.48, 0.40),  0.56, vec2<f32>(0.24, 0.46), 16.0, 0.24, 0.68);
    let l3 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.52, 0.44), -0.54, vec2<f32>(0.24, 0.46), 16.0, 0.24, 0.68);
    let l4 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.50, 0.48),  0.04, vec2<f32>(0.25, 0.46), 16.0, 0.24, 0.68);
    if (l0.x > cov) { cov = l0.x; vein = l0.y; shade = 0.84; }
    if (l1.x > cov) { cov = l1.x; vein = l1.y; shade = 0.88; }
    if (l2.x > cov) { cov = l2.x; vein = l2.y; shade = 0.98; }
    if (l3.x > cov) { cov = l3.x; vein = l3.y; shade = 1.03; }
    if (l4.x > cov) { cov = l4.x; vein = l4.y; shade = 1.13; }
  } else if (speciesCode < 1.5) {
    let shoot = smoothstep(0.024, 0.008, abs(uv.x - 0.5)) * smoothstep(0.03, 0.09, uv.y) * smoothstep(0.86, 0.72, uv.y);
    cov = shoot * 0.82;
    shade = 0.70;
    let f0 = a3dEvalPineFan(uv, vec2<f32>(0.47, 0.20),  0.58, 0.36, 26.0);
    let f1 = a3dEvalPineFan(uv, vec2<f32>(0.53, 0.24), -0.58, 0.36, 26.0);
    let f2 = a3dEvalPineFan(uv, vec2<f32>(0.48, 0.46),  0.40, 0.38, 28.0);
    let f3 = a3dEvalPineFan(uv, vec2<f32>(0.52, 0.50), -0.40, 0.38, 28.0);
    let f4 = a3dEvalPineFan(uv, vec2<f32>(0.50, 0.60),  0.00, 0.36, 24.0);
    if (f0.x > cov) { cov = f0.x; vein = f0.y; shade = 0.86; }
    if (f1.x > cov) { cov = f1.x; vein = f1.y; shade = 0.90; }
    if (f2.x > cov) { cov = f2.x; vein = f2.y; shade = 0.98; }
    if (f3.x > cov) { cov = f3.x; vein = f3.y; shade = 1.03; }
    if (f4.x > cov) { cov = f4.x; vein = f4.y; shade = 1.12; }
    if (seasonCode > 2.5) { accent = smoothstep(0.52, 0.90, uv.y) * cov * 0.65; }
  } else if (speciesCode < 2.5) {
    let t = clamp(uv.y, 0.0, 1.0);
    let xCenter = 0.5 + 0.035 * sin(t * 3.14159265);
    let side = abs(uv.x - xCenter);
    let rachisW = mix(0.028, 0.008, t);
    let rachis = smoothstep(rachisW, rachisW * 0.35, side) * smoothstep(0.01, 0.06, t) * smoothstep(0.99, 0.92, t);
    let frondSpan = 0.45 * sin(t * 2.95 + 0.14);
    let pinnaPhase = t * 14.0 - side * 7.6;
    let pinnaWave = 0.5 + 0.5 * cos(pinnaPhase * 6.2831853);
    let splitMask = mix(0.28, 0.92, smoothstep(0.04, max(frondSpan, 0.08), side));
    let bladeWidth = frondSpan * (0.72 + 0.28 * pinnaWave);
    let withinSpan = smoothstep(bladeWidth + 0.02, bladeWidth - 0.06, side);
    let pinnaCov = withinSpan * smoothstep(splitMask * 0.48, splitMask * 0.48 + 0.28, pinnaWave);
    cov = clamp(max(rachis, pinnaCov * smoothstep(0.03, 0.10, t) * smoothstep(0.98, 0.88, t)), 0.0, 1.0);
    let pinnaRib = pow(max(pinnaWave, 0.0), 4.0) * withinSpan;
    vein = clamp(rachis * 0.9 + pinnaRib * 0.65, 0.0, 1.0);
    shade = mix(0.84, 1.12, smoothstep(0.0, 0.42, side)) * (0.94 + 0.12 * pinnaWave);
  } else if (speciesCode < 3.5) {
    let stem = smoothstep(0.016, 0.005, abs(uv.x - 0.5)) * smoothstep(0.03, 0.09, uv.y) * smoothstep(0.80, 0.70, uv.y);
    cov = stem * 0.80;
    shade = 0.76;
    let a0 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.46, 0.16),  1.05, vec2<f32>(0.18, 0.30), 26.0, 0.06, 0.52);
    let a1 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.54, 0.20), -1.02, vec2<f32>(0.18, 0.30), 26.0, 0.06, 0.52);
    let a2 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.42, 0.38),  0.72, vec2<f32>(0.19, 0.31), 26.0, 0.06, 0.52);
    let a3 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.58, 0.40), -0.68, vec2<f32>(0.19, 0.31), 26.0, 0.06, 0.52);
    let a4 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.46, 0.56),  0.38, vec2<f32>(0.18, 0.30), 26.0, 0.06, 0.52);
    let a5 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.54, 0.58), -0.35, vec2<f32>(0.18, 0.30), 26.0, 0.06, 0.52);
    let a6 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.50, 0.62),  0.02, vec2<f32>(0.19, 0.32), 26.0, 0.06, 0.52);
    if (a0.x > cov) { cov = a0.x; vein = a0.y; shade = 0.86; }
    if (a1.x > cov) { cov = a1.x; vein = a1.y; shade = 0.89; }
    if (a2.x > cov) { cov = a2.x; vein = a2.y; shade = 0.96; }
    if (a3.x > cov) { cov = a3.x; vein = a3.y; shade = 1.00; }
    if (a4.x > cov) { cov = a4.x; vein = a4.y; shade = 1.06; }
    if (a5.x > cov) { cov = a5.x; vein = a5.y; shade = 1.09; }
    if (a6.x > cov) { cov = a6.x; vein = a6.y; shade = 1.14; }
  } else if (speciesCode < 4.5) {
    let rachis = smoothstep(0.017, 0.006, abs(uv.x - 0.5)) * smoothstep(0.02, 0.08, uv.y) * smoothstep(0.76, 0.66, uv.y);
    cov = rachis * 0.82;
    shade = 0.74;
    let s0 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.49, 0.18),  1.05, vec2<f32>(0.12, 0.36), 24.0, 0.05, 0.78);
    let s1 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.51, 0.18), -1.05, vec2<f32>(0.12, 0.36), 24.0, 0.05, 0.78);
    let s2 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.49, 0.40),  0.88, vec2<f32>(0.12, 0.38), 24.0, 0.05, 0.78);
    let s3 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.51, 0.40), -0.88, vec2<f32>(0.12, 0.38), 24.0, 0.05, 0.78);
    let s4 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.49, 0.60),  0.62, vec2<f32>(0.11, 0.34), 24.0, 0.05, 0.78);
    let s5 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.51, 0.60), -0.62, vec2<f32>(0.11, 0.34), 24.0, 0.05, 0.78);
    let s6 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.50, 0.62),  0.00, vec2<f32>(0.12, 0.34), 24.0, 0.05, 0.78);
    if (s0.x > cov) { cov = s0.x; vein = s0.y; shade = 0.85; }
    if (s1.x > cov) { cov = s1.x; vein = s1.y; shade = 0.88; }
    if (s2.x > cov) { cov = s2.x; vein = s2.y; shade = 0.96; }
    if (s3.x > cov) { cov = s3.x; vein = s3.y; shade = 1.00; }
    if (s4.x > cov) { cov = s4.x; vein = s4.y; shade = 1.06; }
    if (s5.x > cov) { cov = s5.x; vein = s5.y; shade = 1.09; }
    if (s6.x > cov) { cov = s6.x; vein = s6.y; shade = 1.14; }
  } else if (speciesCode < 5.5) {
    let node = smoothstep(0.026, 0.008, length(uv - vec2<f32>(0.5, 0.36)));
    cov = node * 0.80;
    shade = 0.76;
    let m0 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.49, 0.34),  1.18, vec2<f32>(0.18, 0.40), 4.0, 0.02, 0.56);
    let m1 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.51, 0.34), -1.18, vec2<f32>(0.18, 0.40), 4.0, 0.02, 0.56);
    let m2 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.49, 0.38),  0.56, vec2<f32>(0.20, 0.45), 4.0, 0.02, 0.56);
    let m3 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.51, 0.38), -0.56, vec2<f32>(0.20, 0.45), 4.0, 0.02, 0.56);
    let m4 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.50, 0.42),  0.00, vec2<f32>(0.21, 0.48), 4.0, 0.02, 0.56);
    if (m0.x > cov) { cov = m0.x; vein = m0.y; shade = 0.86; }
    if (m1.x > cov) { cov = m1.x; vein = m1.y; shade = 0.90; }
    if (m2.x > cov) { cov = m2.x; vein = m2.y; shade = 1.00; }
    if (m3.x > cov) { cov = m3.x; vein = m3.y; shade = 1.04; }
    if (m4.x > cov) { cov = m4.x; vein = m4.y; shade = 1.13; }
  } else {
    let h0 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.44, 0.14),  1.05, vec2<f32>(0.18, 0.32), 20.0, 0.07, 0.58);
    let h1 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.56, 0.16), -1.02, vec2<f32>(0.18, 0.32), 20.0, 0.07, 0.58);
    let h2 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.38, 0.36),  0.76, vec2<f32>(0.20, 0.34), 20.0, 0.07, 0.58);
    let h3 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.62, 0.36), -0.74, vec2<f32>(0.20, 0.34), 20.0, 0.07, 0.58);
    let h4 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.46, 0.50),  0.34, vec2<f32>(0.20, 0.36), 20.0, 0.07, 0.58);
    let h5 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.54, 0.52), -0.32, vec2<f32>(0.20, 0.36), 20.0, 0.07, 0.58);
    let h6 = a3dEvalSingleLeaflet(uv, vec2<f32>(0.50, 0.56),  0.02, vec2<f32>(0.21, 0.36), 20.0, 0.07, 0.58);
    if (h0.x > cov) { cov = h0.x; vein = h0.y; shade = 0.84; }
    if (h1.x > cov) { cov = h1.x; vein = h1.y; shade = 0.88; }
    if (h2.x > cov) { cov = h2.x; vein = h2.y; shade = 0.96; }
    if (h3.x > cov) { cov = h3.x; vein = h3.y; shade = 1.00; }
    if (h4.x > cov) { cov = h4.x; vein = h4.y; shade = 1.06; }
    if (h5.x > cov) { cov = h5.x; vein = h5.y; shade = 1.09; }
    if (h6.x > cov) { cov = h6.x; vein = h6.y; shade = 1.14; }
    if (seasonCode < 0.5) {
      let blossom = smoothstep(0.11, 0.03, length(uv - vec2<f32>(0.50, 0.78)))
                  + smoothstep(0.09, 0.025, length(uv - vec2<f32>(0.32, 0.58)))
                  + smoothstep(0.09, 0.025, length(uv - vec2<f32>(0.68, 0.60)));
      accent = clamp(blossom, 0.0, 1.0) * cov;
    }
  }

  let borderFade = smoothstep(0.0, 0.045, uv.x) * smoothstep(0.0, 0.045, 1.0 - uv.x)
                 * smoothstep(0.0, 0.045, uv.y) * smoothstep(0.0, 0.045, 1.0 - uv.y);
  return vec4<f32>(cov * borderFade, vein * borderFade, shade, accent);
}
`;

const BOTANICAL_LEAF_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
${BOTANICAL_TREE_VARYINGS_WGSL}
${BOTANICAL_LEAF_SDF_WGSL}

@fragment fn fs_main(
  in: BotanicalTreeVertexOutput,
  @builtin(front_facing) frontFacing: bool
) -> @location(0) vec4<f32> {
  let speciesCode = aura.u_botanicalParams.x;
  let translucency = aura.u_botanicalParams.y;
  let baseCutoff = aura.u_botanicalParams.z;
  let seasonCode = aura.u_botanicalParams.w;

  let spray = a3dBotanicalLeafSpray(in.vUv, speciesCode, seasonCode);

  let camDist = length(aura.u_cameraPosition - in.vWorldPos);
  let distFactor = smoothstep(35.0, 180.0, camDist);
  let adaptiveCutoff = mix(baseCutoff, baseCutoff * 0.34, distFactor);
  if (spray.x < adaptiveCutoff) { discard; }

  let N = normalize(select(-in.vWorldNormal, in.vWorldNormal, frontFacing));
  let L = normalize(aura.u_sunDirection);
  let V = normalize(aura.u_cameraPosition - in.vWorldPos);

  var baseAlbedo = in.vColor * spray.z;
  baseAlbedo = mix(baseAlbedo, baseAlbedo * vec3<f32>(1.16, 1.22, 0.80), spray.y * 0.45);
  if (spray.w > 0.01) {
    let accentCol = select(vec3<f32>(0.95, 0.72, 0.82), vec3<f32>(0.84, 0.90, 0.95), seasonCode > 2.5);
    baseAlbedo = mix(baseAlbedo, accentCol, spray.w * 0.62);
  }

  let ndl = clamp((dot(N, L) + 0.32) / 1.32, 0.0, 1.0);
  let backLight = pow(max(dot(-L, V), 0.0), 3.0);
  let thinForward = clamp(dot(-N, L) * 0.5 + 0.5, 0.0, 1.0);
  let sssMask = (backLight * 0.85 + thinForward * 0.22) * translucency * (0.76 + 0.44 * spray.y);
  let sss = baseAlbedo * vec3<f32>(1.28, 1.16, 0.46) * sssMask * aura.u_sunColor;

  let isGlossy = (speciesCode > 0.5 && speciesCode < 1.5) || (speciesCode > 4.5 && speciesCode < 5.5);
  let glossy = select(0.45, 1.0, isGlossy);
  let H = normalize(L + V);
  let spec = pow(max(dot(N, H), 0.0), mix(22.0, 44.0, glossy)) * (0.04 + 0.07 * glossy) * ndl;

  let groundBounce = baseAlbedo * vec3<f32>(0.24, 0.28, 0.16);
  let hemi = mix(groundBounce, aura.u_skyColor * 0.46, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));

  let color = baseAlbedo * (hemi + aura.u_sunColor * (0.94 * ndl)) + sss + aura.u_sunColor * spec;
  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;

const BOTANICAL_LEAF_SHADOW_WGSL = /* wgsl */ `/* @aura3d-bindings */
${BOTANICAL_TREE_VARYINGS_WGSL}
${BOTANICAL_LEAF_SDF_WGSL}

@fragment fn fs_main(in: BotanicalTreeVertexOutput) -> @location(0) vec4<f32> {
  let spray = a3dBotanicalLeafSpray(in.vUv, aura.u_botanicalParams.x, aura.u_botanicalParams.w);
  let camDist = length(aura.u_cameraPosition - in.vWorldPos);
  let distFactor = smoothstep(35.0, 180.0, camDist);
  let adaptiveCutoff = mix(aura.u_botanicalParams.z * 0.92, aura.u_botanicalParams.z * 0.36, distFactor);
  if (spray.x < adaptiveCutoff) { discard; }
  return vec4<f32>(in.position.z, in.position.z, in.position.z, 1.0);
}
`;

// ---------- Grooved Bark Vertex & Fragment Shaders (GLSL ES 3.00 + WGSL) ----

const BOTANICAL_BARK_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
layout(location = 4) in vec4 a_color;

out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vLocalPos;
out vec2 vUv;
out vec3 vColor;

void main() {
  mat4 instM = instanceMatrix;
  vec4 wp = modelMatrix * instM * vec4(position, 1.0);
  vec2 windDir = normalize(u_windParams.xy + vec2(1e-5, 0.0));
  float windStr = max(u_windParams.z, 0.0);
  // Root anchored at y <= 0; branches sway in lockstep with foliage canopy.
  float hNorm = clamp(position.y / max(u_windParams.w, 0.5), 0.0, 1.0);
  float gustPhase = dot(wp.xz, windDir) * 0.16 - uTime * 1.55;
  float sway = (0.55 + 0.45 * sin(gustPhase) + 0.22 * sin(gustPhase * 2.17 + wp.x * 0.23)) * windStr * hNorm * hNorm;
  wp.xz += windDir * (sway * 0.42);
  wp.y -= sway * sway * 0.03;

  mat3 instBasis = mat3(instM);
  vec3 instN = abs(determinant(instBasis)) > 1e-12
    ? transpose(inverse(instBasis)) * normal
    : instBasis * normal;

  vWorldPos = wp.xyz;
  vWorldNormal = normalize(normalMatrix * instN);
  vLocalPos = position;
  vUv = uv;
  vColor = dot(a_color.rgb, a_color.rgb) > 1e-5 ? a_color.rgb : u_baseColor;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const BOTANICAL_BARK_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
in vec3 vColor;

out vec4 outColor;

float a3dBarkHash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float a3dBarkNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(a3dBarkHash21(i), a3dBarkHash21(i + vec2(1.0, 0.0)), u.x),
    mix(a3dBarkHash21(i + vec2(0.0, 1.0)), a3dBarkHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float a3dBarkFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * a3dBarkNoise2(p);
    p = p * 2.05 + vec2(7.3, 13.1);
    a *= 0.5;
  }
  return s;
}

float a3dBarkHeight(vec2 uv, float speciesCode, float localY) {
  // Wrap horizontal bark coordinate seamlessly around cylindrical branch circumference.
  float uWrap = uv.x * 6.2831853;
  vec2 cyl = vec2(cos(uWrap), sin(uWrap));
  vec2 warp = vec2(a3dBarkNoise2(vec2(cyl.x * 2.2 + cyl.y * 1.4, localY * 1.6)) * 0.65, 0.0);

  if (speciesCode > 1.5 && speciesCode < 2.5) {
    // PALM: distinct horizontal annular leaf-scar rings + vertical fibers.
    float ring = 0.5 + 0.5 * sin(localY * 14.5 + a3dBarkNoise2(vec2(uv.x * 8.0, localY * 2.0)) * 1.4);
    float fiber = a3dBarkFbm(vec2(uv.x * 26.0, localY * 2.8));
    return clamp(ring * 0.62 + fiber * 0.38, 0.0, 1.0);
  } else if (speciesCode > 2.5 && speciesCode < 3.5) {
    // ASPEN: smooth chalky birch bark with horizontal dark lenticel bands & rough basal cork.
    float lenticel = smoothstep(0.62, 0.88, a3dBarkNoise2(vec2(uv.x * 5.0, localY * 18.0 + cyl.x * 1.8)));
    float basalRough = (1.0 - smoothstep(0.2, 1.6, localY)) * (1.0 - a3dBarkFbm(vec2(uv.x * 18.0, localY * 5.0)));
    return clamp(0.86 - lenticel * 0.55 - basalRough * 0.45, 0.0, 1.0);
  } else if (speciesCode > 0.5 && speciesCode < 1.5) {
    // PINE: scaly plated vertical bark plates separated by deep warm crevices.
    float plateX = a3dBarkFbm(vec2(uv.x * 15.0, localY * 2.2) + warp);
    float crossCrack = a3dBarkNoise2(vec2(uv.x * 9.0, localY * 5.5));
    float ridge = smoothstep(0.24, 0.72, plateX) * smoothstep(0.18, 0.52, crossCrack);
    return clamp(ridge, 0.0, 1.0);
  } else {
    // OAK / ASH / MANGROVE / BUSH: deep furrowed longitudinal bark ridges & crisscrossing fissures.
    float furrow = a3dBarkFbm(vec2(uv.x * 19.0 + warp.x * 2.2, localY * 2.4));
    float fineGrain = a3dBarkNoise2(vec2(uv.x * 38.0, localY * 7.5));
    float ridge = smoothstep(0.22, 0.78, furrow * 0.78 + fineGrain * 0.22);
    return clamp(ridge, 0.0, 1.0);
  }
}

void main() {
  float speciesCode = u_barkParams.x;
  float mossStrength = u_barkParams.y;
  float grooveDepth = u_barkParams.z;
  float seasonCode = u_barkParams.w;

  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(u_sunDirection);
  vec3 V = normalize(cameraPosition - vWorldPos);

  // Finite-difference bark fissure gradient -> tangent-space normal perturbation.
  float hC = a3dBarkHeight(vUv, speciesCode, vLocalPos.y);
  float hU = a3dBarkHeight(vUv + vec2(0.012, 0.0), speciesCode, vLocalPos.y);
  float hV = a3dBarkHeight(vUv, speciesCode, vLocalPos.y + 0.045);

  vec3 upRef = abs(N.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(upRef, N));
  vec3 B = cross(N, T);
  vec3 perturbedN = normalize(N + (T * (hC - hU) * 2.8 + B * (hC - hV) * 1.9) * grooveDepth);

  // Darken deep vertical bark fissures, warm highlight on timber ridges.
  float creviceAo = mix(0.50, 1.10, hC);
  vec3 barkAlbedo = vColor * creviceAo;
  if (speciesCode > 0.5 && speciesCode < 1.5) {
    // Subtle warm cinnamon inner-crevice tint on pine bark plates.
    barkAlbedo = mix(barkAlbedo * vec3(1.18, 0.86, 0.72), barkAlbedo, smoothstep(0.15, 0.65, hC));
  }

  // Moss-crevice upward-normal tint (thrives on upper branch faces and lower damp crevices).
  float upMask = smoothstep(0.16, 0.76, perturbedN.y);
  float lowerDamp = 1.0 - smoothstep(0.35, 5.2, vLocalPos.y);
  float mossNoise = a3dBarkFbm(vWorldPos.xz * 2.1 + vec2(vLocalPos.y * 1.35, 0.0));
  float mossMask = clamp((upMask * 0.68 + (1.0 - hC) * 0.48 * lowerDamp) * smoothstep(0.30, 0.70, mossNoise) * mossStrength, 0.0, 0.85);
  vec3 mossCol = seasonCode > 2.5 ? vec3(0.32, 0.39, 0.34) : vec3(0.11, 0.27, 0.08);
  barkAlbedo = mix(barkAlbedo, mossCol, mossMask);

  // Root-flare soil & moisture darkening near trunk ground contact.
  float rootDarken = mix(0.44, 1.0, smoothstep(-0.15, 1.25, vLocalPos.y));
  float soilStain = smoothstep(0.55, -0.05, vLocalPos.y);
  barkAlbedo = mix(barkAlbedo, barkAlbedo * vec3(0.76, 0.68, 0.56), soilStain * 0.55) * rootDarken;

  // Timber matte shading + subtle grazing rim from sky hemisphere.
  float ndl = max(dot(perturbedN, L), 0.0);
  vec3 H = normalize(L + V);
  float barkSpec = pow(max(dot(perturbedN, H), 0.0), 12.0) * (0.025 + 0.03 * hC) * ndl;
  vec3 groundBounce = barkAlbedo * vec3(0.22, 0.19, 0.15);
  vec3 hemi = mix(groundBounce, u_skyColor * 0.40, clamp(perturbedN.y * 0.5 + 0.5, 0.0, 1.0));

  vec3 color = barkAlbedo * (hemi + u_sunColor * (0.90 * ndl)) + u_sunColor * barkSpec;
  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;

const BOTANICAL_BARK_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dBarkRasterPos(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
${BOTANICAL_TREE_VARYINGS_WGSL}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(4) a_color: vec4<f32>,
  @location(8) a_instanceMatrix0: vec4<f32>,
  @location(9) a_instanceMatrix1: vec4<f32>,
  @location(10) a_instanceMatrix2: vec4<f32>,
  @location(11) a_instanceMatrix3: vec4<f32>
) -> BotanicalTreeVertexOutput {
  let instM = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  var wp = aura.u_modelMatrix * instM * vec4<f32>(a_position, 1.0);
  let windDir = normalize(aura.u_windParams.xy + vec2<f32>(1e-5, 0.0));
  let windStr = max(aura.u_windParams.z, 0.0);
  let hNorm = clamp(a_position.y / max(aura.u_windParams.w, 0.5), 0.0, 1.0);
  let gustPhase = dot(wp.xz, windDir) * 0.16 - aura.u_time * 1.55;
  let sway = (0.55 + 0.45 * sin(gustPhase) + 0.22 * sin(gustPhase * 2.17 + wp.x * 0.23)) * windStr * hNorm * hNorm;
  wp = vec4<f32>(
    wp.x + windDir.x * (sway * 0.42),
    wp.y - sway * sway * 0.03,
    wp.z + windDir.y * (sway * 0.42),
    1.0
  );

  let c0 = instM[0].xyz;
  let c1 = instM[1].xyz;
  let c2 = instM[2].xyz;
  let co = mat3x3<f32>(cross(c1, c2), cross(c2, c0), cross(c0, c1));
  let det = dot(c0, co[0]);
  var instN = mat3x3<f32>(c0, c1, c2) * a_normal;
  if (abs(det) > 1e-12) {
    instN = (co * a_normal) / det;
  }

  var out: BotanicalTreeVertexOutput;
  out.vWorldPos = wp.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(instN, 0.0)).xyz);
  out.vLocalPos = a_position;
  out.vUv = a_uv;
  out.vColor = select(aura.u_baseColor, a_color.rgb, dot(a_color.rgb, a_color.rgb) > 1e-5);
  out.position = a3dBarkRasterPos(aura.u_projectionMatrix * aura.u_viewMatrix * wp);
  return out;
}
`;

const BOTANICAL_BARK_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
${BOTANICAL_TREE_VARYINGS_WGSL}

fn a3dBarkHash21(p0: vec2<f32>) -> f32 {
  var p = fract(p0 * vec2<f32>(127.1, 311.7));
  p = p + vec2<f32>(dot(p, p + vec2<f32>(34.23)));
  return fract(p.x * p.y);
}

fn a3dBarkNoise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(a3dBarkHash21(i), a3dBarkHash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(a3dBarkHash21(i + vec2<f32>(0.0, 1.0)), a3dBarkHash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn a3dBarkFbm(p0: vec2<f32>) -> f32 {
  var p = p0;
  var s: f32 = 0.0;
  var a: f32 = 0.5;
  for (var i: i32 = 0; i < 4; i = i + 1) {
    s = s + a * a3dBarkNoise2(p);
    p = p * 2.05 + vec2<f32>(7.3, 13.1);
    a = a * 0.5;
  }
  return s;
}

fn a3dBarkHeight(uv: vec2<f32>, speciesCode: f32, localY: f32) -> f32 {
  let uWrap = uv.x * 6.2831853;
  let cyl = vec2<f32>(cos(uWrap), sin(uWrap));
  let warp = vec2<f32>(a3dBarkNoise2(vec2<f32>(cyl.x * 2.2 + cyl.y * 1.4, localY * 1.6)) * 0.65, 0.0);

  if (speciesCode > 1.5 && speciesCode < 2.5) {
    let ring = 0.5 + 0.5 * sin(localY * 14.5 + a3dBarkNoise2(vec2<f32>(uv.x * 8.0, localY * 2.0)) * 1.4);
    let fiber = a3dBarkFbm(vec2<f32>(uv.x * 26.0, localY * 2.8));
    return clamp(ring * 0.62 + fiber * 0.38, 0.0, 1.0);
  } else if (speciesCode > 2.5 && speciesCode < 3.5) {
    let lenticel = smoothstep(0.62, 0.88, a3dBarkNoise2(vec2<f32>(uv.x * 5.0, localY * 18.0 + cyl.x * 1.8)));
    let basalRough = (1.0 - smoothstep(0.2, 1.6, localY)) * (1.0 - a3dBarkFbm(vec2<f32>(uv.x * 18.0, localY * 5.0)));
    return clamp(0.86 - lenticel * 0.55 - basalRough * 0.45, 0.0, 1.0);
  } else if (speciesCode > 0.5 && speciesCode < 1.5) {
    let plateX = a3dBarkFbm(vec2<f32>(uv.x * 15.0, localY * 2.2) + warp);
    let crossCrack = a3dBarkNoise2(vec2<f32>(uv.x * 9.0, localY * 5.5));
    return clamp(smoothstep(0.24, 0.72, plateX) * smoothstep(0.18, 0.52, crossCrack), 0.0, 1.0);
  } else {
    let furrow = a3dBarkFbm(vec2<f32>(uv.x * 19.0 + warp.x * 2.2, localY * 2.4));
    let fineGrain = a3dBarkNoise2(vec2<f32>(uv.x * 38.0, localY * 7.5));
    return clamp(smoothstep(0.22, 0.78, furrow * 0.78 + fineGrain * 0.22), 0.0, 1.0);
  }
}

@fragment fn fs_main(in: BotanicalTreeVertexOutput) -> @location(0) vec4<f32> {
  let speciesCode = aura.u_barkParams.x;
  let mossStrength = aura.u_barkParams.y;
  let grooveDepth = aura.u_barkParams.z;
  let seasonCode = aura.u_barkParams.w;

  let N = normalize(in.vWorldNormal);
  let L = normalize(aura.u_sunDirection);
  let V = normalize(aura.u_cameraPosition - in.vWorldPos);

  let hC = a3dBarkHeight(in.vUv, speciesCode, in.vLocalPos.y);
  let hU = a3dBarkHeight(in.vUv + vec2<f32>(0.012, 0.0), speciesCode, in.vLocalPos.y);
  let hV = a3dBarkHeight(in.vUv, speciesCode, in.vLocalPos.y + 0.045);

  let upRef = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.92);
  let T = normalize(cross(upRef, N));
  let B = cross(N, T);
  let perturbedN = normalize(N + (T * (hC - hU) * 2.8 + B * (hC - hV) * 1.9) * grooveDepth);

  let creviceAo = mix(0.50, 1.10, hC);
  var barkAlbedo = in.vColor * creviceAo;
  if (speciesCode > 0.5 && speciesCode < 1.5) {
    barkAlbedo = mix(barkAlbedo * vec3<f32>(1.18, 0.86, 0.72), barkAlbedo, smoothstep(0.15, 0.65, hC));
  }

  let upMask = smoothstep(0.16, 0.76, perturbedN.y);
  let lowerDamp = 1.0 - smoothstep(0.35, 5.2, in.vLocalPos.y);
  let mossNoise = a3dBarkFbm(in.vWorldPos.xz * 2.1 + vec2<f32>(in.vLocalPos.y * 1.35, 0.0));
  let mossMask = clamp((upMask * 0.68 + (1.0 - hC) * 0.48 * lowerDamp) * smoothstep(0.30, 0.70, mossNoise) * mossStrength, 0.0, 0.85);
  let mossCol = select(vec3<f32>(0.11, 0.27, 0.08), vec3<f32>(0.32, 0.39, 0.34), seasonCode > 2.5);
  barkAlbedo = mix(barkAlbedo, mossCol, mossMask);

  let rootDarken = mix(0.44, 1.0, smoothstep(-0.15, 1.25, in.vLocalPos.y));
  let soilStain = smoothstep(0.55, -0.05, in.vLocalPos.y);
  barkAlbedo = mix(barkAlbedo, barkAlbedo * vec3<f32>(0.76, 0.68, 0.56), soilStain * 0.55) * rootDarken;

  let ndl = max(dot(perturbedN, L), 0.0);
  let H = normalize(L + V);
  let barkSpec = pow(max(dot(perturbedN, H), 0.0), 12.0) * (0.025 + 0.03 * hC) * ndl;
  let groundBounce = barkAlbedo * vec3<f32>(0.22, 0.19, 0.15);
  let hemi = mix(groundBounce, aura.u_skyColor * 0.40, clamp(perturbedN.y * 0.5 + 0.5, 0.0, 1.0));

  let color = barkAlbedo * (hemi + aura.u_sunColor * (0.90 * ndl)) + aura.u_sunColor * barkSpec;
  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;

/**
 * Build ready-to-use dual WebGL2 (GLSL ES 3.00) + WebGPU (WGSL) custom material shader specs
 * for procedural botanical alpha-cutout leaf sprays (with dappled shadow-depth cutout,
 * distance-adaptive alpha cutoff, veins, and warm backlit SSS) and grooved moss-crevice bark.
 */
export function createBotanicalTreeMaterialSpecs(
  species: TreeSpecies = "oak",
  season: TreeSeason = "summer",
  options: BotanicalTreeMaterialOptions = {}
): BotanicalTreeMaterialSpecs {
  if (!(species in TREE_SPECIES_PRESETS)) {
    throw new RangeError(`createBotanicalTreeMaterialSpecs: unsupported species "${String(species)}"`);
  }
  if (!TREE_SEASONS.includes(season)) {
    throw new RangeError(`createBotanicalTreeMaterialSpecs: unsupported season "${String(season)}"`);
  }

  const preset = TREE_SPECIES_PRESETS[species];
  const tuning = BOTANICAL_SPECIES_TUNING[species];
  const speciesCode = BOTANICAL_SPECIES_CODE[species];
  const seasonCode = BOTANICAL_SEASON_CODE[season];
  const castShadow = options.castShadow ?? true;

  const windDirRaw = options.windDirection ?? [0.88, 0.47];
  const windLen = Math.hypot(windDirRaw[0], windDirRaw[1]);
  const windDirX = windLen > 1e-6 ? windDirRaw[0] / windLen : 1;
  const windDirZ = windLen > 1e-6 ? windDirRaw[1] / windLen : 0;
  const windStrength = Number.isFinite(options.windStrength) ? Math.max(0, options.windStrength!) : 0.35;
  const canopyHeight = Math.max(1.0, preset.trunkHeight * (species === "palm" ? 1.15 : 1.45));

  const sunRaw = options.sunDirection ?? [0.46, 0.78, 0.42];
  const sunDir = normalize3(sunRaw[0], sunRaw[1], sunRaw[2]);
  const sunColor: readonly [number, number, number] = options.sunColor ?? [1.05, 0.96, 0.80];
  const skyColor: readonly [number, number, number] = options.skyColor ?? [0.58, 0.76, 0.98];

  const translucency = Number.isFinite(options.translucency)
    ? clamp(options.translucency!, 0, 2.0)
    : tuning.translucency;
  const alphaCutoff = Number.isFinite(options.alphaCutoff)
    ? clamp(options.alphaCutoff!, 0.05, 0.95)
    : tuning.alphaCutoff;
  const mossStrength = Number.isFinite(options.mossStrength)
    ? clamp(options.mossStrength!, 0, 1.5)
    : tuning.mossStrength;
  const barkGrooveDepth = Number.isFinite(options.barkGrooveDepth)
    ? clamp(options.barkGrooveDepth!, 0, 2.5)
    : tuning.barkGrooveDepth;

  const [leafDark, leafBright] = preset.seasonalFoliage[season];
  const fallbackLeafColor = lerpRgb(leafDark, leafBright, 0.55);
  const fallbackBarkColor = lerpRgb(preset.barkBaseColor, preset.barkTipColor, 0.35);

  const leafUniforms: Readonly<Record<string, BotanicalTreeUniformSpec>> = Object.freeze({
    u_windParams: Object.freeze({ type: "vec4" as const, value: [windDirX, windDirZ, windStrength, canopyHeight] }),
    u_botanicalParams: Object.freeze({ type: "vec4" as const, value: [speciesCode, translucency, alphaCutoff, seasonCode] }),
    u_sunDirection: Object.freeze({ type: "vec3" as const, value: [sunDir[0], sunDir[1], sunDir[2]] }),
    u_sunColor: Object.freeze({ type: "vec3" as const, value: [sunColor[0], sunColor[1], sunColor[2]] }),
    u_skyColor: Object.freeze({ type: "vec3" as const, value: [skyColor[0], skyColor[1], skyColor[2]] }),
    u_baseColor: Object.freeze({ type: "vec3" as const, value: [fallbackLeafColor[0], fallbackLeafColor[1], fallbackLeafColor[2]] })
  });

  const barkUniforms: Readonly<Record<string, BotanicalTreeUniformSpec>> = Object.freeze({
    u_windParams: Object.freeze({ type: "vec4" as const, value: [windDirX, windDirZ, windStrength, canopyHeight] }),
    u_barkParams: Object.freeze({ type: "vec4" as const, value: [speciesCode, mossStrength, barkGrooveDepth, seasonCode] }),
    u_sunDirection: Object.freeze({ type: "vec3" as const, value: [sunDir[0], sunDir[1], sunDir[2]] }),
    u_sunColor: Object.freeze({ type: "vec3" as const, value: [sunColor[0], sunColor[1], sunColor[2]] }),
    u_skyColor: Object.freeze({ type: "vec3" as const, value: [skyColor[0], skyColor[1], skyColor[2]] }),
    u_baseColor: Object.freeze({ type: "vec3" as const, value: [fallbackBarkColor[0], fallbackBarkColor[1], fallbackBarkColor[2]] })
  });

  const leafStandalone = buildStandaloneBotanicalGlsl(
    BOTANICAL_LEAF_VERTEX_GLSL,
    BOTANICAL_LEAF_FRAGMENT_GLSL,
    leafUniforms,
    BOTANICAL_LEAF_SHADOW_GLSL
  );
  const barkStandalone = buildStandaloneBotanicalGlsl(
    BOTANICAL_BARK_VERTEX_GLSL,
    BOTANICAL_BARK_FRAGMENT_GLSL,
    barkUniforms
  );

  const leaves: BotanicalTreeMaterialShaderSpec = Object.freeze({
    id: "botanical-tree-leaves",
    species,
    season,
    glsl: Object.freeze({
      vertex: BOTANICAL_LEAF_VERTEX_GLSL,
      fragment: BOTANICAL_LEAF_FRAGMENT_GLSL
    }),
    standaloneGlsl: Object.freeze({
      vertex: leafStandalone.vertex,
      fragment: leafStandalone.fragment
    }),
    wgsl: Object.freeze({
      vertex: BOTANICAL_LEAF_VERTEX_WGSL,
      fragment: BOTANICAL_LEAF_FRAGMENT_WGSL
    }),
    shadowDepth: Object.freeze({
      glsl: BOTANICAL_LEAF_SHADOW_GLSL,
      wgsl: BOTANICAL_LEAF_SHADOW_WGSL,
      standaloneGlsl: leafStandalone.shadowDepth!
    }),
    uniforms: leafUniforms,
    doubleSided: true,
    castShadow,
    metadata: Object.freeze({
      species,
      season,
      speciesCode,
      seasonCode,
      alphaCutoff,
      translucency,
      distanceAdaptiveCutoffRange: [35, 180] as const
    })
  });

  const bark: BotanicalTreeMaterialShaderSpec = Object.freeze({
    id: "botanical-tree-bark",
    species,
    season,
    glsl: Object.freeze({
      vertex: BOTANICAL_BARK_VERTEX_GLSL,
      fragment: BOTANICAL_BARK_FRAGMENT_GLSL
    }),
    standaloneGlsl: Object.freeze({
      vertex: barkStandalone.vertex,
      fragment: barkStandalone.fragment
    }),
    wgsl: Object.freeze({
      vertex: BOTANICAL_BARK_VERTEX_WGSL,
      fragment: BOTANICAL_BARK_FRAGMENT_WGSL
    }),
    uniforms: barkUniforms,
    doubleSided: false,
    castShadow,
    metadata: Object.freeze({
      species,
      season,
      speciesCode,
      seasonCode,
      mossStrength,
      barkGrooveDepth
    })
  });

  return Object.freeze({
    species,
    season,
    bark,
    leaves
  });
}
