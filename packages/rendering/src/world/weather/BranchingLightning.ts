/**
 * Aura3D 6.4.0 — 3D Branching Lightning, Raymarched Volumetric Tornado & Rising Heat Haze (WP-08).
 *
 * Dual WebGPU (WGSL) + WebGL2 (GLSL ES 3.00) severe-weather & atmospheric optics systems with
 * zero top-level side effects and zero Three.js dependencies:
 *
 * 1. `generateLightningBolt`:
 *    - Deterministic seeded recursive midpoint-displacement + Laplacian smoothing 3D branching
 *      lightning bolt generator producing segmented vertex, radius, and branch-order buffers,
 *      cloud internal sheet-lightning flash spec, multi-stroke thunder directional light curve,
 *      and optional ground scorch decal descriptor + dual WGSL/GLSL emissive bolt shaders.
 *
 * 2. `VolumetricTornadoSystem`:
 *    - Dual WGSL + GLSL ES 3.00 raymarched 3D twisting funnel cloud with helical FBM turbulence
 *      and spinning ground dust skirt.
 *    - Analytical Rankine / Burgers-Rott radial vortex force field (`sampleVortexForce(worldPos)`)
 *      delivering azimuthal swirl, inward radial suction, and vertical updraft to pull particles,
 *      leaves, and debris upward and inward into the funnel.
 *
 * 3. `HeatHazePass`:
 *    - Depth-masked rising atmospheric heat-haze refractive post pass (`mask: "horizon" | "volume"`)
 *      paired in GLSL ES 3.00 + WGSL reading linear scene depth (`u_depthLinear`).
 */

import type { PortableShaderBinding } from "../../RenderDevice.js";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "../../webgpu/ProjectionClip.js";
import { LIGHTNING_BOLT_STANDALONE_VERTEX_GLSL_TEMPLATE, LIGHTNING_BOLT_STANDALONE_FRAGMENT_GLSL_TEMPLATE, TORNADO_FUNNEL_STANDALONE_VERTEX_GLSL_TEMPLATE, TORNADO_FUNNEL_STANDALONE_FRAGMENT_GLSL_TEMPLATE, STANDALONE_HEAT_HAZE_PRELUDE } from "./shaders/BranchingLightning.glsl.js";

export type StormVec3 = readonly [number, number, number];

// ============================================================================
// Deterministic Math, Seeded PRNG & Validation Helpers
// ============================================================================

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function assertFinite(v: number, name: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new RangeError(`${name} must be a finite number`);
  }
  return v;
}

function assertRange(v: number, min: number, max: number, name: string): number {
  assertFinite(v, name);
  if (v < min || v > max) {
    throw new RangeError(`${name} must be in [${min}, ${max}], received ${v}`);
  }
  return v;
}

function assertIntegerRange(v: number, min: number, max: number, name: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw new RangeError(`${name} must be an integer in [${min}, ${max}], received ${v}`);
  }
  return v;
}

function assertVec3(v: StormVec3, name: string): readonly [number, number, number] {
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

function makePrng(seed: number): () => number {
  let state = (seed >>> 0) || 0x1b873593;
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function orthonormalBasis(dir: StormVec3): readonly [StormVec3, StormVec3] {
  const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const dx = dir[0] / len;
  const dy = dir[1] / len;
  const dz = dir[2] / len;
  const ref: StormVec3 = Math.abs(dy) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let tx = dy * ref[2] - dz * ref[1];
  let ty = dz * ref[0] - dx * ref[2];
  let tz = dx * ref[1] - dy * ref[0];
  const tLen = Math.hypot(tx, ty, tz) || 1;
  tx /= tLen;
  ty /= tLen;
  tz /= tLen;
  const bx = dy * tz - dz * ty;
  const by = dz * tx - dx * tz;
  const bz = dx * ty - dy * tx;
  return [
    [tx, ty, tz],
    [bx, by, bz]
  ];
}

// ============================================================================
// 1. 3D Branching Lightning Generator (Midpoint Displacement + Laplacian)
// ============================================================================

export interface LightningBoltOptions {
  /** World-space origin point (typically cloud base). */
  readonly from: StormVec3;
  /** World-space strike target point (typically terrain/object hit). */
  readonly to: StormVec3;
  /** Primary & recursive branch budget (`0..32`, default `6`). */
  readonly branches?: number;
  /** Lateral midpoint displacement factor relative to segment length (`0..1.5`, default `0.26`). */
  readonly jitter?: number;
  /** Recursive midpoint subdivision depth for the main trunk (`2..8`, default `5`). */
  readonly subdivisions?: number;
  /** Base plasma channel radius at cloud origin in metres (default `0.18`). */
  readonly baseRadius?: number;
  /** Peak HDR flash multiplier (`0..30`, default `5.0`). */
  readonly flashIntensity?: number;
  /** Linear RGB plasma tint (default `[0.72, 0.86, 1.0]`). */
  readonly color?: StormVec3;
  /** Emit a ground impact scorch decal specification at `to` (default `true`). */
  readonly groundDecal?: boolean;
  /** Maximum recursive branch hierarchy depth (`1..5`, default `3`). */
  readonly maxBranchDepth?: number;
  /** Deterministic PRNG seed (default `0x4c494748`). */
  readonly seed?: number;
}

export interface LightningSegment {
  readonly index: number;
  readonly parentIndex: number;
  readonly start: StormVec3;
  readonly end: StormVec3;
  readonly radiusStart: number;
  readonly radiusEnd: number;
  /** `0` = main trunk, `1` = primary fork, `2+` = secondary/tertiary sub-branches. */
  readonly branchOrder: number;
  readonly energy: number;
}

export interface CloudSheetFlashSpec {
  readonly center: StormVec3;
  readonly radius: number;
  readonly peakIntensity: number;
  readonly color: StormVec3;
}

export interface GroundScorchDecalSpec {
  readonly position: StormVec3;
  readonly normal: StormVec3;
  readonly radius: number;
  readonly charIntensity: number;
  readonly emberGlow: number;
  readonly ttlSeconds: number;
}

export interface LightningFlashCurveSample {
  /** Plasma core visibility `[0..1]`. */
  readonly boltAlpha: number;
  /** Internal cloud sheet-lightning scatter intensity. */
  readonly sheetFlashIntensity: number;
  /** Scene directional thunder-flash light intensity. */
  readonly directionalLightIntensity: number;
  /** Physical acoustic thunder arrival delay in seconds (`distance / 343`). */
  readonly thunderDelaySeconds: number;
}

export interface LightningBoltGeometry {
  readonly from: StormVec3;
  readonly to: StormVec3;
  readonly seed: number;
  readonly color: StormVec3;
  readonly flashIntensity: number;
  readonly segments: readonly LightningSegment[];
  /** Interleaved segment endpoint positions `[sx, sy, sz, ex, ey, ez]` (`segmentCount × 6`). */
  readonly positions: Float32Array;
  /** Per-endpoint plasma radius `[rStart, rEnd]` (`segmentCount × 2`). */
  readonly radii: Float32Array;
  /** Per-endpoint branch hierarchy order `[orderStart, orderEnd]` (`segmentCount × 2`). */
  readonly branchOrders: Uint8Array;
  readonly segmentCount: number;
  readonly mainTrunkCount: number;
  readonly branchCount: number;
  readonly maxOrder: number;
  readonly cloudSheetFlash: CloudSheetFlashSpec;
  readonly groundDecal: GroundScorchDecalSpec | null;
  sampleFlashCurve(ageSeconds: number, distanceMeters?: number): LightningFlashCurveSample;
}

export interface LightningRibbonMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  readonly vertexCount: number;
  readonly indexCount: number;
}

function subdivideBoltPath(
  start: StormVec3,
  end: StormVec3,
  subdivisions: number,
  jitter: number,
  rand: () => number
): [number, number, number][] {
  let pts: [number, number, number][] = [
    [start[0], start[1], start[2]],
    [end[0], end[1], end[2]]
  ];
  const axis: StormVec3 = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
  const [t1, t2] = orthonormalBasis(axis);

  let scale = jitter;
  for (let level = 0; level < subdivisions; level += 1) {
    const next: [number, number, number][] = [pts[0]!];
    for (let i = 0; i < pts.length - 1; i += 1) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      const segLen = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const midX = (a[0] + b[0]) * 0.5;
      const midY = (a[1] + b[1]) * 0.5;
      const midZ = (a[2] + b[2]) * 0.5;

      const u = (rand() * 2 - 1) * segLen * scale;
      const v = (rand() * 2 - 1) * segLen * scale;
      next.push([
        midX + t1[0] * u + t2[0] * v,
        midY + t1[1] * u + t2[1] * v,
        midZ + t1[2] * u + t2[2] * v
      ]);
      next.push(b);
    }
    pts = next;
    scale *= 0.62;
  }

  // Gentle Laplacian relaxation pass (lambda = 0.22) preserving jagged stepped-leader arcs
  // while eliminating degenerate self-folding spikes.
  const smoothed: [number, number, number][] = pts.map((p) => [p[0], p[1], p[2]]);
  const lambda = 0.22;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const prev = pts[i - 1]!;
    const curr = pts[i]!;
    const next = pts[i + 1]!;
    const lapX = (prev[0] + next[0]) * 0.5 - curr[0];
    const lapY = (prev[1] + next[1]) * 0.5 - curr[1];
    const lapZ = (prev[2] + next[2]) * 0.5 - curr[2];
    smoothed[i] = [curr[0] + lapX * lambda, curr[1] + lapY * lambda, curr[2] + lapZ * lambda];
  }
  return smoothed;
}

/**
 * Generates a deterministic seeded 3D branching lightning bolt with midpoint-displaced
 * + Laplacian-relaxed geometry, recursive tapering forks, cloud sheet-lightning flash,
 * multi-return-stroke thunder light curve, and optional ground scorch decal spec.
 */
export function generateLightningBolt(options: LightningBoltOptions): LightningBoltGeometry {
  if (!options) {
    throw new RangeError("generateLightningBolt: options are required");
  }
  const from = assertVec3(options.from, "LightningBoltOptions.from");
  const to = assertVec3(options.to, "LightningBoltOptions.to");
  const spanDist = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  if (spanDist <= 1e-4) {
    throw new RangeError("generateLightningBolt: `from` and `to` must not coincide");
  }

  const branches = assertIntegerRange(options.branches ?? 6, 0, 32, "LightningBoltOptions.branches");
  const jitter = assertRange(options.jitter ?? 0.26, 0, 1.5, "LightningBoltOptions.jitter");
  const subdivisions = assertIntegerRange(options.subdivisions ?? 5, 2, 8, "LightningBoltOptions.subdivisions");
  const baseRadius = assertRange(options.baseRadius ?? 0.18, 0.005, 4.0, "LightningBoltOptions.baseRadius");
  const flashIntensity = assertRange(options.flashIntensity ?? 5.0, 0, 30, "LightningBoltOptions.flashIntensity");
  const maxBranchDepth = assertIntegerRange(options.maxBranchDepth ?? 3, 1, 5, "LightningBoltOptions.maxBranchDepth");
  const color = assertVec3(options.color ?? [0.72, 0.86, 1.0], "LightningBoltOptions.color");
  const seed = assertFinite(options.seed ?? 0x4c494748, "LightningBoltOptions.seed") >>> 0;
  const emitGroundDecal = options.groundDecal ?? true;

  const rand = makePrng(seed);
  const segments: LightningSegment[] = [];

  // 1. Main trunk (`branchOrder = 0`)
  const trunkPoints = subdivideBoltPath(from, to, subdivisions, jitter, rand);
  const mainTrunkCount = trunkPoints.length - 1;
  for (let i = 0; i < mainTrunkCount; i += 1) {
    const t0 = i / mainTrunkCount;
    const t1 = (i + 1) / mainTrunkCount;
    segments.push({
      index: segments.length,
      parentIndex: i === 0 ? -1 : i - 1,
      start: trunkPoints[i]!,
      end: trunkPoints[i + 1]!,
      radiusStart: baseRadius * (1.0 - 0.35 * t0),
      radiusEnd: baseRadius * (1.0 - 0.35 * t1),
      branchOrder: 0,
      energy: 1.0
    });
  }

  // 2. Recursive hierarchical branches (`branchOrder = 1 .. maxBranchDepth`)
  interface BranchJob {
    readonly parentSegIndex: number;
    readonly origin: StormVec3;
    readonly dir: StormVec3;
    readonly length: number;
    readonly radius: number;
    readonly order: number;
  }

  const queue: BranchJob[] = [];
  const mainDir: StormVec3 = [
    (to[0] - from[0]) / spanDist,
    (to[1] - from[1]) / spanDist,
    (to[2] - from[2]) / spanDist
  ];
  const [basisU, basisV] = orthonormalBasis(mainDir);

  let remainingBranches = branches;
  const primaryCount = Math.min(remainingBranches, Math.max(1, Math.ceil(branches * 0.65)));
  for (let b = 0; b < primaryCount && remainingBranches > 0; b += 1) {
    // Anchor forks along interior trunk nodes (15%..82% down the bolt).
    const frac = 0.15 + ((b + 0.5) / Math.max(primaryCount, 1)) * 0.67 + (rand() - 0.5) * 0.08;
    const segIdx = clamp(Math.floor(frac * mainTrunkCount), 0, mainTrunkCount - 1);
    const parentSeg = segments[segIdx]!;
    const angle = rand() * Math.PI * 2;
    const spread = 0.42 + rand() * 0.48;
    const rawDir: StormVec3 = [
      mainDir[0] * 0.78 + (Math.cos(angle) * basisU[0] + Math.sin(angle) * basisV[0]) * spread,
      mainDir[1] * 0.78 + (Math.cos(angle) * basisU[1] + Math.sin(angle) * basisV[1]) * spread,
      mainDir[2] * 0.78 + (Math.cos(angle) * basisU[2] + Math.sin(angle) * basisV[2]) * spread
    ];
    const rLen = Math.hypot(rawDir[0], rawDir[1], rawDir[2]) || 1;
    queue.push({
      parentSegIndex: segIdx,
      origin: parentSeg.end,
      dir: [rawDir[0] / rLen, rawDir[1] / rLen, rawDir[2] / rLen],
      length: spanDist * (0.24 + rand() * 0.28),
      radius: parentSeg.radiusEnd * 0.56,
      order: 1
    });
    remainingBranches -= 1;
  }

  let maxOrder = 0;
  let branchCount = 0;
  while (queue.length > 0) {
    const job = queue.shift()!;
    maxOrder = Math.max(maxOrder, job.order);
    branchCount += 1;

    const endPt: StormVec3 = [
      job.origin[0] + job.dir[0] * job.length,
      job.origin[1] + job.dir[1] * job.length,
      job.origin[2] + job.dir[2] * job.length
    ];
    const subDepth = Math.max(2, subdivisions - job.order);
    const branchPts = subdivideBoltPath(job.origin, endPt, subDepth, jitter * 1.15, rand);
    const segsInBranch = branchPts.length - 1;
    const firstSegIndex = segments.length;
    const energy = Math.pow(0.7, job.order);

    for (let i = 0; i < segsInBranch; i += 1) {
      const t0 = i / segsInBranch;
      const t1 = (i + 1) / segsInBranch;
      segments.push({
        index: segments.length,
        parentIndex: i === 0 ? job.parentSegIndex : firstSegIndex + i - 1,
        start: branchPts[i]!,
        end: branchPts[i + 1]!,
        radiusStart: Math.max(0.004, job.radius * (1 - 0.65 * t0)),
        radiusEnd: Math.max(0.002, job.radius * (1 - 0.65 * t1)),
        branchOrder: job.order,
        energy
      });
    }

    // Spawn recursive secondary/tertiary child branches while budget & depth remain.
    if (remainingBranches > 0 && job.order < maxBranchDepth) {
      const spawnCount = Math.min(remainingBranches, job.order === 1 ? 2 : 1);
      const [bU, bV] = orthonormalBasis(job.dir);
      for (let c = 0; c < spawnCount; c += 1) {
        const anchorLocal = clamp(Math.floor((0.3 + c * 0.35) * segsInBranch), 0, segsInBranch - 1);
        const parentChildSeg = segments[firstSegIndex + anchorLocal]!;
        const ang = rand() * Math.PI * 2;
        const spr = 0.5 + rand() * 0.45;
        const rx = job.dir[0] * 0.72 + (Math.cos(ang) * bU[0] + Math.sin(ang) * bV[0]) * spr;
        const ry = job.dir[1] * 0.72 + (Math.cos(ang) * bU[1] + Math.sin(ang) * bV[1]) * spr;
        const rz = job.dir[2] * 0.72 + (Math.cos(ang) * bU[2] + Math.sin(ang) * bV[2]) * spr;
        const len = Math.hypot(rx, ry, rz) || 1;
        queue.push({
          parentSegIndex: parentChildSeg.index,
          origin: parentChildSeg.end,
          dir: [rx / len, ry / len, rz / len],
          length: job.length * (0.48 + rand() * 0.24),
          radius: parentChildSeg.radiusEnd * 0.58,
          order: job.order + 1
        });
        remainingBranches -= 1;
      }
    }
  }

  // 3. Pack flat GPU buffers
  const segmentCount = segments.length;
  const positions = new Float32Array(segmentCount * 6);
  const radii = new Float32Array(segmentCount * 2);
  const branchOrders = new Uint8Array(segmentCount * 2);

  for (let i = 0; i < segmentCount; i += 1) {
    const s = segments[i]!;
    const po = i * 6;
    positions[po] = s.start[0];
    positions[po + 1] = s.start[1];
    positions[po + 2] = s.start[2];
    positions[po + 3] = s.end[0];
    positions[po + 4] = s.end[1];
    positions[po + 5] = s.end[2];

    const ro = i * 2;
    radii[ro] = s.radiusStart;
    radii[ro + 1] = s.radiusEnd;
    branchOrders[ro] = s.branchOrder;
    branchOrders[ro + 1] = s.branchOrder;
  }

  const cloudSheetFlash: CloudSheetFlashSpec = Object.freeze({
    center: Object.freeze([from[0], from[1] + spanDist * 0.08, from[2]] as const),
    radius: Math.max(12, spanDist * 0.65),
    peakIntensity: flashIntensity * 1.15,
    color
  });

  const groundDecal: GroundScorchDecalSpec | null = emitGroundDecal
    ? Object.freeze({
        position: to,
        normal: Object.freeze([0, 1, 0] as const),
        radius: clamp(baseRadius * 8.5, 0.75, 4.5),
        charIntensity: clamp01(0.65 + flashIntensity * 0.04),
        emberGlow: clamp01(0.5 + flashIntensity * 0.06),
        ttlSeconds: 18.0
      })
    : null;

  const sampleFlashCurve = (ageSeconds: number, distanceMeters = 120): LightningFlashCurveSample => {
    const t = assertFinite(ageSeconds, "LightningBoltGeometry.sampleFlashCurve.ageSeconds");
    const dist = Math.max(0, assertFinite(distanceMeters, "LightningBoltGeometry.sampleFlashCurve.distanceMeters"));
    const thunderDelaySeconds = dist / 343.0; // speed of sound in dry air ~343 m/s
    if (t < 0 || t > 1.2) {
      return {
        boltAlpha: 0,
        sheetFlashIntensity: 0,
        directionalLightIntensity: 0,
        thunderDelaySeconds
      };
    }

    // Realistic triple return-stroke pulse train (main return stroke + 2 restrike flickers).
    const pulse1 = Math.exp(-Math.pow((t - 0.025) / 0.022, 2));
    const pulse2 = 0.76 * Math.exp(-Math.pow((t - 0.105) / 0.028, 2));
    const pulse3 = 0.44 * Math.exp(-Math.pow((t - 0.21) / 0.038, 2));
    const boltAlpha = clamp01(pulse1 + pulse2 + pulse3);

    // Cloud internal sheet-lightning scatters slightly longer inside cumulonimbus anvil.
    const sheetDecay = Math.exp(-t * 4.2) * (0.45 + 0.55 * boltAlpha);
    const sheetFlashIntensity = cloudSheetFlash.peakIntensity * clamp01(sheetDecay);
    const directionalLightIntensity = flashIntensity * clamp01(boltAlpha * 0.85 + sheetDecay * 0.35);

    return {
      boltAlpha,
      sheetFlashIntensity,
      directionalLightIntensity,
      thunderDelaySeconds
    };
  };

  return {
    from,
    to,
    seed,
    color,
    flashIntensity,
    segments,
    positions,
    radii,
    branchOrders,
    segmentCount,
    mainTrunkCount,
    branchCount,
    maxOrder,
    cloudSheetFlash,
    groundDecal,
    sampleFlashCurve
  };
}

/**
 * Expands segmented 3D lightning geometry into a crossed dual-ribbon mesh (2 orthogonal quads
 * per segment) ready for direct WebGL2/WebGPU rendering without geometry shaders.
 */
export function buildLightningRibbonMesh(bolt: LightningBoltGeometry): LightningRibbonMesh {
  const quadsPerSeg = 2;
  const vertsPerQuad = 4;
  const indicesPerQuad = 6;
  const totalQuads = bolt.segmentCount * quadsPerSeg;
  const vertexCount = totalQuads * vertsPerQuad;
  const indexCount = totalQuads * indicesPerQuad;

  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices = new Uint32Array(indexCount);

  let vCursor = 0;
  let iCursor = 0;

  for (let s = 0; s < bolt.segmentCount; s += 1) {
    const seg = bolt.segments[s]!;
    const dir: StormVec3 = [
      seg.end[0] - seg.start[0],
      seg.end[1] - seg.start[1],
      seg.end[2] - seg.start[2]
    ];
    const [uAxis, vAxis] = orthonormalBasis(dir);
    const axes: readonly [StormVec3, StormVec3] = [uAxis, vAxis];
    const normAxes: readonly [StormVec3, StormVec3] = [vAxis, uAxis];

    for (let q = 0; q < quadsPerSeg; q += 1) {
      const side = axes[q]!;
      const norm = normAxes[q]!;
      const r0 = seg.radiusStart;
      const r1 = seg.radiusEnd;
      const baseV = vCursor;

      const corners: readonly StormVec3[] = [
        [seg.start[0] - side[0] * r0, seg.start[1] - side[1] * r0, seg.start[2] - side[2] * r0],
        [seg.start[0] + side[0] * r0, seg.start[1] + side[1] * r0, seg.start[2] + side[2] * r0],
        [seg.end[0] - side[0] * r1, seg.end[1] - side[1] * r1, seg.end[2] - side[2] * r1],
        [seg.end[0] + side[0] * r1, seg.end[1] + side[1] * r1, seg.end[2] + side[2] * r1]
      ];
      const quadUvs: readonly (readonly [number, number])[] = [
        [0, seg.energy],
        [1, seg.energy],
        [0, seg.energy],
        [1, seg.energy]
      ];

      for (let c = 0; c < 4; c += 1) {
        const p = corners[c]!;
        const po = vCursor * 3;
        positions[po] = p[0];
        positions[po + 1] = p[1];
        positions[po + 2] = p[2];
        normals[po] = norm[0];
        normals[po + 1] = norm[1];
        normals[po + 2] = norm[2];
        const uvo = vCursor * 2;
        uvs[uvo] = quadUvs[c]![0];
        uvs[uvo + 1] = quadUvs[c]![1];
        vCursor += 1;
      }

      indices[iCursor++] = baseV;
      indices[iCursor++] = baseV + 1;
      indices[iCursor++] = baseV + 2;
      indices[iCursor++] = baseV + 2;
      indices[iCursor++] = baseV + 1;
      indices[iCursor++] = baseV + 3;
    }
  }

  return { positions, normals, uvs, indices, vertexCount, indexCount };
}

// --- Dual Emissive Lightning Bolt Shaders (GLSL ES 3.00 + WGSL) ---

export const LIGHTNING_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_boltColor", kind: "vec4" },      // [r, g, b, flashIntensity]
  { name: "u_boltAnim", kind: "vec4" }        // [boltAlpha, time, coreWidth, glowFalloff]
];

const LIGHTNING_VERTEX_BODY_GLSL = /* glsl */ `
out vec2 v_uv;
out vec3 v_worldPos;
void main() {
  v_uv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  v_worldPos = wp.xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}
`;

export const LIGHTNING_BOLT_VERTEX_GLSL = LIGHTNING_VERTEX_BODY_GLSL;

export const LIGHTNING_BOLT_STANDALONE_VERTEX_GLSL = LIGHTNING_BOLT_STANDALONE_VERTEX_GLSL_TEMPLATE(LIGHTNING_VERTEX_BODY_GLSL);

const LIGHTNING_FRAGMENT_BODY_GLSL = /* glsl */ `
in vec2 v_uv;
in vec3 v_worldPos;
out vec4 outColor;

void main() {
  float across = abs(v_uv.x - 0.5) * 2.0;
  float energy = clamp(v_uv.y, 0.08, 1.0);
  float alphaMul = clamp(u_boltAnim.x, 0.0, 1.0);
  float coreW = max(u_boltAnim.z, 0.05);
  float glowFalloff = max(u_boltAnim.w, 0.5);

  float plasmaCore = exp(-pow(across / coreW, 2.0));
  float corona = exp(-pow(across * glowFalloff, 1.6));
  float shimmer = 0.88 + 0.12 * sin(u_boltAnim.y * 55.0 + v_worldPos.y * 2.4);

  vec3 coreCol = vec3(1.0, 0.99, 1.0) * (plasmaCore * 2.4);
  vec3 haloCol = u_boltColor.rgb * (corona * 1.15);
  vec3 emissive = (coreCol + haloCol) * u_boltColor.a * energy * alphaMul * shimmer;
  float outA = clamp((plasmaCore + corona * 0.72) * alphaMul * energy, 0.0, 1.0);
  if (outA < 0.004) discard;
  outColor = vec4(emissive, outA);
}
`;

export const LIGHTNING_BOLT_FRAGMENT_GLSL = LIGHTNING_FRAGMENT_BODY_GLSL;

export const LIGHTNING_BOLT_STANDALONE_FRAGMENT_GLSL = LIGHTNING_BOLT_STANDALONE_FRAGMENT_GLSL_TEMPLATE(LIGHTNING_FRAGMENT_BODY_GLSL);

export const LIGHTNING_BOLT_VERTEX_WGSL = /* wgsl */ `
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}

struct LightningVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) v_uv: vec2<f32>,
  @location(1) v_worldPos: vec3<f32>,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> LightningVarying {
  let _n = a_normal;
  var out: LightningVarying;
  out.v_uv = a_uv;
  out.v_worldPos = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  let clip = aura.u_modelViewProjection * vec4<f32>(a_position, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

export const LIGHTNING_BOLT_FRAGMENT_WGSL = /* wgsl */ `
/* @aura3d-bindings */
@fragment fn fs_main(
  @location(0) v_uv: vec2<f32>,
  @location(1) v_worldPos: vec3<f32>
) -> @location(0) vec4<f32> {
  let across = abs(v_uv.x - 0.5) * 2.0;
  let energy = clamp(v_uv.y, 0.08, 1.0);
  let alphaMul = clamp(aura.u_boltAnim.x, 0.0, 1.0);
  let coreW = max(aura.u_boltAnim.z, 0.05);
  let glowFalloff = max(aura.u_boltAnim.w, 0.5);

  let cRatio = across / coreW;
  let plasmaCore = exp(-(cRatio * cRatio));
  let corona = exp(-pow(max(across * glowFalloff, 1e-5), 1.6));
  let shimmer = 0.88 + 0.12 * sin(aura.u_boltAnim.y * 55.0 + v_worldPos.y * 2.4);

  let coreCol = vec3<f32>(1.0, 0.99, 1.0) * (plasmaCore * 2.4);
  let haloCol = aura.u_boltColor.rgb * (corona * 1.15);
  let emissive = (coreCol + haloCol) * aura.u_boltColor.a * energy * alphaMul * shimmer;
  let outA = clamp((plasmaCore + corona * 0.72) * alphaMul * energy, 0.0, 1.0);
  if (outA < 0.004) {
    discard;
  }
  return vec4<f32>(emissive, outA);
}
`;

export interface LightningShaderSpec {
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly standaloneGlsl: { readonly vertex: string; readonly fragment: string };
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
  readonly portableBindings: readonly PortableShaderBinding[];
  readonly uniforms: Record<string, { readonly type: string; readonly value: unknown }>;
  readonly transparent: true;
  readonly depthWrite: false;
  readonly side: "double";
}

export function createLightningShaderSpec(options: {
  readonly color?: StormVec3;
  readonly flashIntensity?: number;
  readonly boltAlpha?: number;
  readonly timeSeconds?: number;
} = {}): LightningShaderSpec {
  const col = options.color ?? [0.72, 0.86, 1.0];
  return {
    glsl: { vertex: LIGHTNING_BOLT_VERTEX_GLSL, fragment: LIGHTNING_BOLT_FRAGMENT_GLSL },
    standaloneGlsl: {
      vertex: LIGHTNING_BOLT_STANDALONE_VERTEX_GLSL,
      fragment: LIGHTNING_BOLT_STANDALONE_FRAGMENT_GLSL
    },
    wgsl: { vertex: LIGHTNING_BOLT_VERTEX_WGSL, fragment: LIGHTNING_BOLT_FRAGMENT_WGSL },
    portableBindings: LIGHTNING_PORTABLE_BINDINGS,
    uniforms: {
      u_boltColor: { type: "vec4", value: [col[0], col[1], col[2], options.flashIntensity ?? 5.0] },
      u_boltAnim: { type: "vec4", value: [options.boltAlpha ?? 1.0, options.timeSeconds ?? 0, 0.24, 1.85] }
    },
    transparent: true,
    depthWrite: false,
    side: "double"
  };
}

// ============================================================================
// 2. VolumetricTornadoSystem — Raymarched 3D Funnel Cloud + Rankine Vortex Field
// ============================================================================

export interface VolumetricTornadoOptions {
  /** Base touchdown position on the ground (default `[0, 0, 0]`). */
  readonly position?: StormVec3;
  /** Funnel vertical height in metres (`4..500`, default `48`). */
  readonly height?: number;
  /** Ground-level vortex core radius in metres (`0.5..60`, default `3.5`). */
  readonly baseRadius?: number;
  /** Cloud-wall upper funnel radius in metres (default `18`). */
  readonly topRadius?: number;
  /** Peak azimuthal swirl speed at the eyewall in m/s (`0.5..120`, default `18`). */
  readonly swirlSpeed?: number;
  /** Peak vertical updraft speed in m/s (`0.5..80`, default `11`). */
  readonly updraftSpeed?: number;
  /** Radial inward suction strength in m/s² (`0..80`, default `8.5`). */
  readonly inflowStrength?: number;
  /** Simulated swirling debris/leaf particles (`0..16384`, default `256`). */
  readonly debrisCount?: number;
  /** Enable spinning ground-contact dust skirt collar (default `true`). */
  readonly dustSkirt?: boolean;
  /** Horizontal S-curve centerline sway amplitude in metres (default `2.6`). */
  readonly bendAmplitude?: number;
  /** Deterministic PRNG seed (default `0x544f524e`). */
  readonly seed?: number;
}

export interface VortexForceSample {
  /** Total 3D vortex force/acceleration `[fx, fy, fz]` pulling debris inward, swirling, and lifting. */
  readonly force: readonly [number, number, number];
  /** Azimuthal tangential swirl component perpendicular to the radial vector. */
  readonly tangential: readonly [number, number, number];
  /** Radial inward suction component pointing toward the tornado centerline. */
  readonly radialInflow: readonly [number, number, number];
  /** Vertical updraft lift (`> 0` inside influence envelope). */
  readonly updraft: number;
  /** Local funnel eyewall radius at `worldPos.y`. */
  readonly funnelRadius: number;
  /** Horizontal distance from bent centerline at `worldPos.y`. */
  readonly radialDistance: number;
  /** Height fraction `[0, 1]` along tornado column. */
  readonly normalizedHeight: number;
}

export class VolumetricTornadoSystem {
  readonly position: readonly [number, number, number];
  readonly height: number;
  readonly baseRadius: number;
  readonly topRadius: number;
  readonly swirlSpeed: number;
  readonly updraftSpeed: number;
  readonly inflowStrength: number;
  readonly debrisCount: number;
  readonly dustSkirt: boolean;
  readonly bendAmplitude: number;
  readonly seed: number;

  /** Pre-allocated swirling debris positions `[x, y, z]` (`debrisCount × 3`). */
  readonly debrisPositions: Float32Array;
  /** Pre-allocated swirling debris velocities `[vx, vy, vz]` (`debrisCount × 3`). */
  readonly debrisVelocities: Float32Array;

  private _timeSeconds = 0;

  constructor(options: VolumetricTornadoOptions = {}) {
    this.position = assertVec3(options.position ?? [0, 0, 0], "VolumetricTornadoOptions.position");
    this.height = assertRange(options.height ?? 48, 4, 500, "VolumetricTornadoOptions.height");
    this.baseRadius = assertRange(options.baseRadius ?? 3.5, 0.5, 60, "VolumetricTornadoOptions.baseRadius");
    this.topRadius = assertRange(options.topRadius ?? 18, 0.5, 200, "VolumetricTornadoOptions.topRadius");
    if (this.topRadius < this.baseRadius * 0.5) {
      throw new RangeError("VolumetricTornadoOptions: topRadius must be at least 0.5 * baseRadius");
    }
    this.swirlSpeed = assertRange(options.swirlSpeed ?? 18, 0.5, 120, "VolumetricTornadoOptions.swirlSpeed");
    this.updraftSpeed = assertRange(options.updraftSpeed ?? 11, 0.5, 80, "VolumetricTornadoOptions.updraftSpeed");
    this.inflowStrength = assertRange(options.inflowStrength ?? 8.5, 0, 80, "VolumetricTornadoOptions.inflowStrength");
    this.debrisCount = assertIntegerRange(options.debrisCount ?? 256, 0, 16384, "VolumetricTornadoOptions.debrisCount");
    this.dustSkirt = options.dustSkirt ?? true;
    this.bendAmplitude = assertRange(options.bendAmplitude ?? 2.6, 0, 40, "VolumetricTornadoOptions.bendAmplitude");
    this.seed = assertFinite(options.seed ?? 0x544f524e, "VolumetricTornadoOptions.seed") >>> 0;

    this.debrisPositions = new Float32Array(this.debrisCount * 3);
    this.debrisVelocities = new Float32Array(this.debrisCount * 3);
    this.initializeDebris();
  }

  get timeSeconds(): number {
    return this._timeSeconds;
  }

  /** Evaluates the sinuous animated tornado centerline `(cx, cz)` at world elevation `worldY`. */
  sampleCenterline(worldY: number, time = this._timeSeconds): readonly [number, number] {
    const h = clamp01((worldY - this.position[1]) / this.height);
    const sway = this.bendAmplitude * h * (0.45 + 0.55 * h);
    const cx = this.position[0] + Math.sin(h * Math.PI * 1.65 - time * 1.1) * sway;
    const cz = this.position[2] + Math.cos(h * Math.PI * 1.35 - time * 0.85) * sway * 0.75;
    return [cx, cz];
  }

  /** Evaluates flared funnel eyewall radius at normalized height `h in [0, 1]`. */
  sampleFunnelRadius(normalizedHeight: number): number {
    const h = clamp01(normalizedHeight);
    // Smooth trumpet flare: narrow destructive touchdown base flaring rapidly into storm wall cloud.
    const flare = Math.pow(h, 1.65);
    return this.baseRadius + (this.topRadius - this.baseRadius) * flare;
  }

  /**
   * Analytical Rankine / Burgers-Rott radial vortex force field pulling particles,
   * leaves, and debris inward toward the funnel core, spinning them tangentially,
   * and lifting them upward through the twisting updraft column.
   */
  sampleVortexForce(worldPos: StormVec3, time = this._timeSeconds): VortexForceSample {
    const p = assertVec3(worldPos, "VolumetricTornadoSystem.sampleVortexForce.worldPos");
    const relY = p[1] - this.position[1];
    const h = clamp01(relY / this.height);
    const [cx, cz] = this.sampleCenterline(p[1], time);
    const funnelRadius = this.sampleFunnelRadius(h);

    const rx = p[0] - cx;
    const rz = p[2] - cz;
    const radialDistance = Math.hypot(rx, rz);

    // Outward unit radial vector & counterclockwise azimuthal tangent vector in XZ plane.
    const outX = radialDistance > 1e-6 ? rx / radialDistance : 1;
    const outZ = radialDistance > 1e-6 ? rz / radialDistance : 0;
    const tanX = -outZ;
    const tanZ = outX;

    // Vertical envelope: full power across funnel height, smooth fade above cloud base & below ground.
    const verticalEnvelope =
      relY < -2 || relY > this.height * 1.25
        ? 0
        : smoothstep(-2, 0.5, relY) * (1 - smoothstep(this.height * 0.92, this.height * 1.25, relY));

    // Rankine tangential velocity profile: solid-body rotation inside eyewall, 1/r decay outside.
    const ratio = radialDistance / Math.max(funnelRadius, 0.25);
    const rankineProfile = ratio <= 1.0 ? ratio : 1.0 / Math.pow(ratio, 0.95);
    const tangMag = this.swirlSpeed * rankineProfile * verticalEnvelope;
    const tangential: readonly [number, number, number] = [tanX * tangMag, 0, tanZ * tangMag];

    // Radial inward suction: peaks around 0.6R..2.5R (strongest near ground dust skirt), pulls strictly inward (-out).
    const groundSkirtBoost = this.dustSkirt ? 1.0 + 0.55 * (1 - smoothstep(0.0, 0.28, h)) : 1.0;
    const inflowProfile =
      radialDistance > 1e-4
        ? (ratio / (0.35 + ratio * ratio)) * 1.35 * groundSkirtBoost
        : 0;
    const inflowMag = this.inflowStrength * inflowProfile * verticalEnvelope;
    const radialInflow: readonly [number, number, number] = [-outX * inflowMag, 0, -outZ * inflowMag];

    // Vertical updraft: concentrated in the core & eyewall annular wall, tapering smoothly outward.
    const updraftRadial = Math.exp(-Math.pow(ratio / 1.85, 2));
    const updraft = this.updraftSpeed * updraftRadial * verticalEnvelope * (0.75 + 0.45 * (1 - h * 0.35));

    return {
      force: [tangential[0] + radialInflow[0], updraft, tangential[2] + radialInflow[2]],
      tangential,
      radialInflow,
      updraft,
      funnelRadius,
      radialDistance,
      normalizedHeight: h
    };
  }

  /** Steps internal swirling debris particles through the analytical vortex force field. */
  step(dt: number): void {
    const safeDt = assertFinite(dt, "VolumetricTornadoSystem.step.dt");
    if (safeDt < 0) {
      throw new RangeError("VolumetricTornadoSystem.step.dt must be non-negative");
    }
    const clampedDt = Math.min(safeDt, 0.1);
    this._timeSeconds += clampedDt;
    if (clampedDt === 0 || this.debrisCount === 0) return;

    const drag = Math.exp(-1.6 * clampedDt);
    const pos = this.debrisPositions;
    const vel = this.debrisVelocities;

    for (let i = 0; i < this.debrisCount; i += 1) {
      const o = i * 3;
      const sample = this.sampleVortexForce([pos[o]!, pos[o + 1]!, pos[o + 2]!], this._timeSeconds);
      vel[o] = vel[o]! * drag + sample.force[0] * clampedDt;
      vel[o + 1] = vel[o + 1]! * drag + (sample.force[1] - 3.2) * clampedDt;
      vel[o + 2] = vel[o + 2]! * drag + sample.force[2] * clampedDt;

      pos[o] = pos[o]! + vel[o]! * clampedDt;
      pos[o + 1] = pos[o + 1]! + vel[o + 1]! * clampedDt;
      pos[o + 2] = pos[o + 2]! + vel[o + 2]! * clampedDt;

      // Recycle particles ejected past top cloud wall or far outside suction envelope into the ground skirt.
      if (
        pos[o + 1]! > this.position[1] + this.height * 1.05 ||
        pos[o + 1]! < this.position[1] - 0.5 ||
        sample.radialDistance > this.topRadius * 3.2
      ) {
        const ang = (i * 2.3999632 + this._timeSeconds * 3.7) % (Math.PI * 2);
        const r = this.baseRadius * (0.65 + ((i % 19) / 19) * 1.9);
        pos[o] = this.position[0] + Math.cos(ang) * r;
        pos[o + 1] = this.position[1] + 0.35 + ((i % 11) / 11) * 2.8;
        pos[o + 2] = this.position[2] + Math.sin(ang) * r;
        vel[o] = -Math.sin(ang) * this.swirlSpeed * 0.4;
        vel[o + 1] = this.updraftSpeed * 0.35;
        vel[o + 2] = Math.cos(ang) * this.swirlSpeed * 0.4;
      }
    }
  }

  getShaderSpec(options: VolumetricTornadoShaderOptions = {}): VolumetricTornadoShaderSpec {
    return createVolumetricTornadoShaderSpec({ ...options, system: this });
  }

  private initializeDebris(): void {
    const rand = makePrng(this.seed);
    for (let i = 0; i < this.debrisCount; i += 1) {
      const h = rand();
      const y = this.position[1] + h * this.height;
      const [cx, cz] = this.sampleCenterline(y, 0);
      const r = this.sampleFunnelRadius(h) * (0.65 + rand() * 1.45);
      const angle = rand() * Math.PI * 2;
      const o = i * 3;
      this.debrisPositions[o] = cx + Math.cos(angle) * r;
      this.debrisPositions[o + 1] = y;
      this.debrisPositions[o + 2] = cz + Math.sin(angle) * r;
      this.debrisVelocities[o] = -Math.sin(angle) * this.swirlSpeed * 0.5;
      this.debrisVelocities[o + 1] = this.updraftSpeed * 0.4;
      this.debrisVelocities[o + 2] = Math.cos(angle) * this.swirlSpeed * 0.5;
    }
  }
}

// --- Dual Raymarched 3D Volumetric Tornado Shaders (GLSL ES 3.00 + WGSL) ---

export const TORNADO_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_tornadoOrigin", kind: "vec4" },  // [posX, posY, posZ, height]
  { name: "u_tornadoShape", kind: "vec4" },   // [baseRadius, topRadius, swirlSpeed, bendAmplitude]
  { name: "u_tornadoStyle", kind: "vec4" },   // [timeSeconds, dustSkirtFlag, densityScale, stepCount]
  { name: "u_sunDir", kind: "vec3" },
  { name: "u_cloudColor", kind: "vec3" },
  { name: "u_dustColor", kind: "vec3" }
];

const TORNADO_VERTEX_BODY_GLSL = /* glsl */ `
out vec3 v_worldPos;
out vec2 v_uv;
void main() {
  v_uv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  v_worldPos = wp.xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}
`;

export const TORNADO_FUNNEL_VERTEX_GLSL = TORNADO_VERTEX_BODY_GLSL;

export const TORNADO_FUNNEL_STANDALONE_VERTEX_GLSL = TORNADO_FUNNEL_STANDALONE_VERTEX_GLSL_TEMPLATE(TORNADO_VERTEX_BODY_GLSL);

/**
 * Funnel fragment stage. The march is confined to the slab and radius the ray can actually meet, so its samples land on
 * the cloud instead of the empty bounding cylinder. `sceneDepth` variants stop the ray at the opaque scene (the mounted
 * tornado); the portable variant has no scene to read and marches the whole volume.
 */
const tornadoFragmentGlsl = (sceneDepth: boolean): string => /* glsl */ `
in vec3 v_worldPos;
in vec2 v_uv;
out vec4 outColor;

// Value noise. The hash of a cell corner is a product of per-axis terms, so the eight corners share them.
float torNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec3 a = fract(i * vec3(0.1031, 0.1030, 0.0973));
  vec3 b = fract((i + 1.0) * vec3(0.1031, 0.1030, 0.0973));
  vec4 xs = vec4(a.x, b.x, a.x, b.x);
  vec4 ys = vec4(a.y, a.y, b.y, b.y);
  vec4 xy = xs * (ys + 33.33);
  vec4 d0 = xy + ys * (a.z + 33.33) + a.z * (xs + 33.33);
  vec4 d1 = xy + ys * (b.z + 33.33) + b.z * (xs + 33.33);
  vec4 n = mix(fract((xs + ys + 2.0 * d0) * (a.z + d0)), fract((xs + ys + 2.0 * d1) * (b.z + d1)), f.z);
  vec2 row = mix(n.xz, n.yw, f.x);
  return mix(row.x, row.y, f.y);
}

// Three octaves. A sum that cannot reach needed stops after the first one (the other two add at most 0.391). The last
// octave gives way to its mean where the march steps are longer than its features: they would only show as grain.
float torFbm(vec3 p, float detail, float needed) {
  float v = torNoise3(p) * 0.55;
  if (v + 0.391 <= needed) return v;
  p = p * 2.03 + vec3(7.1, 13.4, 5.7);
  v += torNoise3(p) * 0.264;
  return v + 0.12672 * (detail > 0.0 ? mix(0.5, torNoise3(p * 2.03 + vec3(7.1, 13.4, 5.7)), detail) : 0.5);
}

// Cloud radius at height fraction h: the gameplay funnel radius, spreading into the wall cloud at the top.
float torCloudRadius(float h) {
  return mix(u_tornadoShape.x, u_tornadoShape.y, pow(max(h, 1e-5), 1.65)) * (1.0 + 0.4 * smoothstep(0.6, 0.95, h));
}

vec2 torCenter(float h) {
  float t = u_tornadoStyle.x;
  float sway = u_tornadoShape.w * h * (0.45 + 0.55 * h);
  return u_tornadoOrigin.xz + vec2(sin(h * 5.1836 - t * 1.1) * sway, cos(h * 4.2412 - t * 0.85) * sway * 0.75);
}

// Density at height relY (fraction h) and offset d from the centre line: vec4(funnel, dust skirt, distance / cloud radius,
// strand noise 0..1).
vec4 torSampleDensity(float relY, float h, vec2 d, float radius, float stepLen) {
  float t = u_tornadoStyle.x;
  float base = u_tornadoShape.x;
  float dist = length(d);
  float r = dist / radius;
  // One turn rate for the whole column: a rate that varied with height would wind the strands ever tighter over time.
  float spin = t * 0.35 * u_tornadoShape.z / max(mix(base, u_tornadoShape.y, 0.3), 1.0);
  float funnelD = 0.0;
  float strands = 0.5;
  if (r < 1.4) {
    // Co-rotating, twisted frame: noise stretched along the helix reads as strands wrapping up the column.
    float ang = h * 7.5 - spin;
    float scale = 2.6 / radius;
    vec2 q = (d * cos(ang) + vec2(-d.y, d.x) * sin(ang)) * scale;
    strands = torFbm(vec3(q.x, relY * 0.11 - t * 0.55, q.y), clamp(2.2 - stepLen * scale * 4.12, 0.0, 1.0), 0.47 - (1.08 - r) / 1.15);
    float shell = smoothstep(0.0, 0.42, 1.08 - r + (strands - 0.47) * 1.15);
    float hollow = 0.5 + 0.5 * smoothstep(0.0, 0.5, r);
    float ragged = 1.0 - smoothstep(0.86, 1.05, h + (strands - 0.47) * 0.5 + 0.08 * r);
    funnelD = shell * hollow * ragged * mix(0.35, 1.5, smoothstep(0.3, 0.66, strands));
  }

  // Debris skirt: dust thrown out along the ground and rolled up around the foot of the funnel.
  float skirtD = 0.0;
  float rs = dist / base;
  if (u_tornadoStyle.y > 0.5 && rs < 4.1 && relY < base * 3.6) {
    float skirtTop = base * (0.45 + 1.75 * exp(-(rs - 1.35) * (rs - 1.35) * 0.62));
    if (relY < skirtTop * 1.6) {
      float ang = rs * 0.55 - spin * 1.5;
      float scale = 1.25 / base;
      vec2 q = (d * cos(ang) + vec2(-d.y, d.x) * sin(ang)) * scale;
      float dust = torFbm(vec3(q.x, relY / base * 1.15 - t * 0.7, q.y), clamp(2.2 - stepLen * scale * 4.12, 0.0, 1.0), 0.0);
      float top = skirtTop * (0.1 + 2.0 * dust * dust + 0.5 * dust);
      skirtD = smoothstep(0.0, 0.55, 1.0 - relY / top) * (1.0 - smoothstep(1.9, 3.7, rs + (0.47 - dust) * 3.0)) * smoothstep(0.3, 0.66, dust) * 0.8;
      if (skirtD > funnelD) strands = dust;
    }
  }
  return vec4(vec2(funnelD, skirtD) * u_tornadoStyle.z, r, strands);
}

// Optical depth proxy without noise, for the self-shadow sample.
float torCoarseDensity(vec3 p) {
  float height = max(u_tornadoOrigin.w, 4.0);
  float h = (p.y - u_tornadoOrigin.y) / height;
  if (h < 0.0 || h > 1.0) return 0.0;
  float r = length(p.xz - torCenter(h)) / torCloudRadius(h);
  return (1.0 - smoothstep(0.5, 1.2, r)) * (1.0 - smoothstep(0.85, 1.0, h));
}

// Premultiplied cloud colour and coverage along the view ray.
vec4 torMarch() {
  vec3 ro = cameraPosition;
  vec3 rd = normalize(v_worldPos - cameraPosition);
  float height = max(u_tornadoOrigin.w, 4.0);
  float base = u_tornadoShape.x;
  float maxR = max(u_tornadoShape.y * 1.9, base * 4.2) + u_tornadoShape.w;

  // Height slab, then the bounding cylinder, then (twice) the largest radius the cloud has over the heights left on the ray.
  float invY = 1.0 / (abs(rd.y) < 1e-5 ? 1e-5 : rd.y);
  float s0 = (u_tornadoOrigin.y - ro.y) * invY;
  float s1 = (u_tornadoOrigin.y + height * 1.06 - ro.y) * invY;
  float tNear = max(0.05, min(s0, s1));
  float tFar = max(s0, s1);
${sceneDepth ? `  tFar = min(tFar, a3dSceneLinearDepth(gl_FragCoord.xy) / max(a3dViewDepth(ro + rd), 1e-4));
` : ""}  vec2 oc = ro.xz - u_tornadoOrigin.xz;
  float a = max(dot(rd.xz, rd.xz), 1e-6);
  float b = dot(oc, rd.xz);
  float reach = maxR;
  for (int i = 0; i < 3; i++) {
    float disc = b * b - a * (dot(oc, oc) - reach * reach);
    if (disc <= 0.0) return vec4(0.0);
    float root = sqrt(disc);
    tNear = max(tNear, (-b - root) / a);
    tFar = min(tFar, (-b + root) / a);
    if (tFar <= tNear) return vec4(0.0);
    float y0 = ro.y + rd.y * tNear - u_tornadoOrigin.y;
    float y1 = ro.y + rd.y * tFar - u_tornadoOrigin.y;
    float top = clamp(max(y0, y1) / height, 0.0, 1.0);
    float cloud = torCloudRadius(top) * 1.4 + u_tornadoShape.w * top;
    float skirt = u_tornadoStyle.y > 0.5 && min(y0, y1) < base * 3.6 ? base * 4.1 : 0.0;
    reach = min(maxR, max(cloud, skirt));
  }

  // Too long a stride shows the start offsets below as grain in the strands, which widen with height. The dust is soft enough.
  float lowest = ro.y + min(rd.y * tNear, rd.y * tFar) - u_tornadoOrigin.y;
  int steps = int(clamp(u_tornadoStyle.w, 12.0, 48.0) * mix(1.0, 1.4, smoothstep(base * 3.0, base * 7.0, lowest)) + 0.5);
  float stepLen = (tFar - tNear) / float(steps);
  vec3 sun = normalize(u_sunDir);
  vec2 sunFlat = sun.xz / max(length(sun.xz), 1e-4);
  // Interleaved gradient noise: a per-pixel start offset that hides the steps with the least visible grain.
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));

  vec3 accumColor = vec3(0.0);
  float transmittance = 1.0;
  float shadow = 1.0;
  int shadowFor = -1;

  for (int i = 0; i < steps; i++) {
    if (transmittance < 0.02) break;
    float t = tNear + (float(i) + jitter) * stepLen;
    vec3 p = ro + rd * t;
    float relY = p.y - u_tornadoOrigin.y;
    float h = clamp(relY / height, 0.0, 1.0);
    float radius = torCloudRadius(h);
    vec2 offset = p.xz - torCenter(h);
    vec4 dens = torSampleDensity(relY, h, offset, radius, stepLen);
    // Soft contact where the march ends on the ground or on an object.
    float totalD = (dens.x + dens.y)${sceneDepth ? " * clamp((tFar - t) / (base * 0.3), 0.0, 1.0)" : ""};
    if (totalD <= 0.004) {
      // Above the dust, nothing is closer than the side of the column: skip the samples up to it.
      if (dens.z > 1.4 && relY > base * 3.6) i += int((dens.z - 1.4) * radius * 0.75 / stepLen);
      continue;
    }

    // The self-shadow is smooth: one lookup serves two samples.
    if (shadowFor < i) { shadow = exp(-torCoarseDensity(p + sun * radius * 0.7) * 1.5); shadowFor = i + 1; }
    vec2 outward = offset / max(dens.z * radius, 1e-3);
    float facing = 0.5 + 0.5 * dot(outward, sunFlat);
    float dustMix = dens.y / max(dens.x + dens.y, 1e-4);
    // Creases between strands and the inside of the column sit in shade; the dust lifted by the foot warms the base.
    float crease = smoothstep(0.26, 0.7, dens.w);
    float depthShade = mix(0.45, 1.0, smoothstep(0.35, 1.05, dens.z + dustMix * 0.5));
    vec3 baseCol = mix(u_cloudColor, u_dustColor, clamp(dustMix + 0.55 * (1.0 - smoothstep(0.0, 0.3, h)), 0.0, 1.0));
    float key = shadow * mix(0.18, 1.0, facing * facing);
    vec3 shaded = baseCol * (0.16 + 1.15 * key) * mix(0.42, 1.12, crease) * depthShade * (1.0 - 0.35 * smoothstep(0.72, 1.0, h)) * mix(1.0, mix(0.4, 0.95, smoothstep(0.0, base * 2.0, h * height)), dustMix);

    float alpha = 1.0 - exp(-totalD * stepLen * 0.5);
    accumColor += shaded * alpha * transmittance;
    transmittance *= (1.0 - alpha);
  }

  return vec4(accumColor, clamp(1.0 - transmittance, 0.0, 1.0));
}

void main() {
  // The start offsets of a 2 x 2 pixel block are spread evenly over a step: the mean of the block has almost no grain left.
  vec4 cloud = torMarch();
  vec2 parity = mod(floor(gl_FragCoord.xy), 2.0);
  vec2 side = (0.5 - parity) * vec2(dFdx(parity.x), dFdy(parity.y)); // a block can start on an odd row
  cloud += dFdx(cloud) * side.x;
  cloud += dFdy(cloud) * side.y;
  if (cloud.a < 0.004) discard;
  outColor = vec4(max(cloud.rgb, 0.0) / cloud.a, cloud.a);
}
`;

const TORNADO_FRAGMENT_BODY_GLSL = tornadoFragmentGlsl(false);

export const TORNADO_FUNNEL_FRAGMENT_GLSL = TORNADO_FRAGMENT_BODY_GLSL;

export const TORNADO_FUNNEL_STANDALONE_FRAGMENT_GLSL = TORNADO_FUNNEL_STANDALONE_FRAGMENT_GLSL_TEMPLATE(TORNADO_FRAGMENT_BODY_GLSL);

export const TORNADO_FUNNEL_VERTEX_WGSL = /* wgsl */ `
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}

struct TornadoVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) v_worldPos: vec3<f32>,
  @location(1) v_uv: vec2<f32>,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> TornadoVarying {
  let _n = a_normal;
  var out: TornadoVarying;
  out.v_uv = a_uv;
  out.v_worldPos = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  let clip = aura.u_modelViewProjection * vec4<f32>(a_position, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

const tornadoFragmentWgsl = (sceneDepth: boolean): string => /* wgsl */ `
/* @aura3d-bindings */
${sceneDepth ? "#include <a3d_scene_depth>" : ""}
// Value noise. The hash of a cell corner is a product of per-axis terms, so the eight corners share them.
fn tor_noise3(p: vec3<f32>) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (vec3<f32>(3.0) - 2.0 * f);
  let a = fract(i * vec3<f32>(0.1031, 0.1030, 0.0973));
  let b = fract((i + vec3<f32>(1.0)) * vec3<f32>(0.1031, 0.1030, 0.0973));
  let xs = vec4<f32>(a.x, b.x, a.x, b.x);
  let ys = vec4<f32>(a.y, a.y, b.y, b.y);
  let xy = xs * (ys + vec4<f32>(33.33));
  let d0 = xy + ys * (a.z + 33.33) + a.z * (xs + vec4<f32>(33.33));
  let d1 = xy + ys * (b.z + 33.33) + b.z * (xs + vec4<f32>(33.33));
  let n = mix(fract((xs + ys + 2.0 * d0) * (vec4<f32>(a.z) + d0)), fract((xs + ys + 2.0 * d1) * (vec4<f32>(b.z) + d1)), f.z);
  let row = mix(n.xz, n.yw, f.x);
  return mix(row.x, row.y, f.y);
}

// Three octaves. A sum that cannot reach needed stops after the first one (the other two add at most 0.391). The last
// octave gives way to its mean where the march steps are longer than its features: they would only show as grain.
fn tor_fbm(p: vec3<f32>, detail: f32, needed: f32) -> f32 {
  let v = tor_noise3(p) * 0.55;
  if (v + 0.391 <= needed) { return v; }
  let q = p * 2.03 + vec3<f32>(7.1, 13.4, 5.7);
  var fine = 0.5;
  if (detail > 0.0) { fine = mix(0.5, tor_noise3(q * 2.03 + vec3<f32>(7.1, 13.4, 5.7)), detail); }
  return v + tor_noise3(q) * 0.264 + 0.12672 * fine;
}

// Cloud radius at height fraction h: the gameplay funnel radius, spreading into the wall cloud at the top.
fn tor_cloud_radius(h: f32) -> f32 {
  return mix(aura.u_tornadoShape.x, aura.u_tornadoShape.y, pow(max(h, 1e-5), 1.65)) * (1.0 + 0.4 * smoothstep(0.6, 0.95, h));
}

fn tor_center(h: f32) -> vec2<f32> {
  let t = aura.u_tornadoStyle.x;
  let sway = aura.u_tornadoShape.w * h * (0.45 + 0.55 * h);
  return aura.u_tornadoOrigin.xz + vec2<f32>(sin(h * 5.1836 - t * 1.1) * sway, cos(h * 4.2412 - t * 0.85) * sway * 0.75);
}

// Density at height relY (fraction h) and offset d from the centre line: vec4(funnel, dust skirt, distance / cloud radius,
// strand noise 0..1).
fn tor_sample_density(relY: f32, h: f32, d: vec2<f32>, radius: f32, stepLen: f32) -> vec4<f32> {
  let t = aura.u_tornadoStyle.x;
  let base = aura.u_tornadoShape.x;
  let dist = length(d);
  let r = dist / radius;
  // One turn rate for the whole column: a rate that varied with height would wind the strands ever tighter over time.
  let spin = t * 0.35 * aura.u_tornadoShape.z / max(mix(base, aura.u_tornadoShape.y, 0.3), 1.0);
  var funnelD = 0.0;
  var strands = 0.5;
  if (r < 1.4) {
    // Co-rotating, twisted frame: noise stretched along the helix reads as strands wrapping up the column.
    let ang = h * 7.5 - spin;
    let scale = 2.6 / radius;
    let q = (d * cos(ang) + vec2<f32>(-d.y, d.x) * sin(ang)) * scale;
    strands = tor_fbm(vec3<f32>(q.x, relY * 0.11 - t * 0.55, q.y), clamp(2.2 - stepLen * scale * 4.12, 0.0, 1.0), 0.47 - (1.08 - r) / 1.15);
    let shell = smoothstep(0.0, 0.42, 1.08 - r + (strands - 0.47) * 1.15);
    let hollow = 0.5 + 0.5 * smoothstep(0.0, 0.5, r);
    let ragged = 1.0 - smoothstep(0.86, 1.05, h + (strands - 0.47) * 0.5 + 0.08 * r);
    funnelD = shell * hollow * ragged * mix(0.35, 1.5, smoothstep(0.3, 0.66, strands));
  }

  // Debris skirt: dust thrown out along the ground and rolled up around the foot of the funnel.
  var skirtD = 0.0;
  let rs = dist / base;
  if (aura.u_tornadoStyle.y > 0.5 && rs < 4.1 && relY < base * 3.6) {
    let skirtTop = base * (0.45 + 1.75 * exp(-(rs - 1.35) * (rs - 1.35) * 0.62));
    if (relY < skirtTop * 1.6) {
      let ang = rs * 0.55 - spin * 1.5;
      let scale = 1.25 / base;
      let q = (d * cos(ang) + vec2<f32>(-d.y, d.x) * sin(ang)) * scale;
      let dust = tor_fbm(vec3<f32>(q.x, relY / base * 1.15 - t * 0.7, q.y), clamp(2.2 - stepLen * scale * 4.12, 0.0, 1.0), 0.0);
      let top = skirtTop * (0.1 + 2.0 * dust * dust + 0.5 * dust);
      skirtD = smoothstep(0.0, 0.55, 1.0 - relY / top) * (1.0 - smoothstep(1.9, 3.7, rs + (0.47 - dust) * 3.0)) * smoothstep(0.3, 0.66, dust) * 0.8;
      if (skirtD > funnelD) { strands = dust; }
    }
  }
  return vec4<f32>(vec2<f32>(funnelD, skirtD) * aura.u_tornadoStyle.z, r, strands);
}

// Optical depth proxy without noise, for the self-shadow sample.
fn tor_coarse_density(p: vec3<f32>) -> f32 {
  let height = max(aura.u_tornadoOrigin.w, 4.0);
  let h = (p.y - aura.u_tornadoOrigin.y) / height;
  if (h < 0.0 || h > 1.0) { return 0.0; }
  let r = length(p.xz - tor_center(h)) / tor_cloud_radius(h);
  return (1.0 - smoothstep(0.5, 1.2, r)) * (1.0 - smoothstep(0.85, 1.0, h));
}

// Premultiplied cloud colour and coverage along the view ray.
fn tor_march(fragPos: vec4<f32>, v_worldPos: vec3<f32>) -> vec4<f32> {
  let ro = aura.u_cameraPosition;
  let rd = normalize(v_worldPos - aura.u_cameraPosition);
  let height = max(aura.u_tornadoOrigin.w, 4.0);
  let base = aura.u_tornadoShape.x;
  let maxR = max(aura.u_tornadoShape.y * 1.9, base * 4.2) + aura.u_tornadoShape.w;

  // Height slab, then the bounding cylinder, then (twice) the largest radius the cloud has over the heights left on the ray.
  let invY = 1.0 / select(rd.y, 1e-5, abs(rd.y) < 1e-5);
  let s0 = (aura.u_tornadoOrigin.y - ro.y) * invY;
  let s1 = (aura.u_tornadoOrigin.y + height * 1.06 - ro.y) * invY;
  var tNear = max(0.05, min(s0, s1));
  var tFar = max(s0, s1);
${sceneDepth ? `  tFar = min(tFar, a3dSceneLinearDepth(fragPos.xy) / max(a3dViewDepth(ro + rd), 1e-4));
` : ""}  let oc = ro.xz - aura.u_tornadoOrigin.xz;
  let a = max(dot(rd.xz, rd.xz), 1e-6);
  let b = dot(oc, rd.xz);
  var reach = maxR;
  for (var i = 0; i < 3; i = i + 1) {
    let disc = b * b - a * (dot(oc, oc) - reach * reach);
    if (disc <= 0.0) { return vec4<f32>(0.0); }
    let root = sqrt(disc);
    tNear = max(tNear, (-b - root) / a);
    tFar = min(tFar, (-b + root) / a);
    if (tFar <= tNear) { return vec4<f32>(0.0); }
    let y0 = ro.y + rd.y * tNear - aura.u_tornadoOrigin.y;
    let y1 = ro.y + rd.y * tFar - aura.u_tornadoOrigin.y;
    let top = clamp(max(y0, y1) / height, 0.0, 1.0);
    let cloud = tor_cloud_radius(top) * 1.4 + aura.u_tornadoShape.w * top;
    let skirt = select(0.0, base * 4.1, aura.u_tornadoStyle.y > 0.5 && min(y0, y1) < base * 3.6);
    reach = min(maxR, max(cloud, skirt));
  }

  // Too long a stride shows the start offsets below as grain in the strands, which widen with height. The dust is soft enough.
  let lowest = ro.y + min(rd.y * tNear, rd.y * tFar) - aura.u_tornadoOrigin.y;
  let steps = i32(clamp(aura.u_tornadoStyle.w, 12.0, 48.0) * mix(1.0, 1.4, smoothstep(base * 3.0, base * 7.0, lowest)) + 0.5);
  let stepLen = (tFar - tNear) / f32(steps);
  let sun = normalize(aura.u_sunDir);
  let sunFlat = sun.xz / max(length(sun.xz), 1e-4);
  // Interleaved gradient noise: a per-pixel start offset that hides the steps with the least visible grain.
  let jitter = fract(52.9829189 * fract(dot(fragPos.xy, vec2<f32>(0.06711056, 0.00583715))));

  var accumColor = vec3<f32>(0.0);
  var transmittance = 1.0;
  var shadow = 1.0;
  var shadowFor = -1;

  for (var i = 0; i < steps; i = i + 1) {
    if (transmittance < 0.02) { break; }
    let t = tNear + (f32(i) + jitter) * stepLen;
    let p = ro + rd * t;
    let relY = p.y - aura.u_tornadoOrigin.y;
    let h = clamp(relY / height, 0.0, 1.0);
    let radius = tor_cloud_radius(h);
    let offset = p.xz - tor_center(h);
    let dens = tor_sample_density(relY, h, offset, radius, stepLen);
    // Soft contact where the march ends on the ground or on an object.
    let totalD = (dens.x + dens.y)${sceneDepth ? " * clamp((tFar - t) / (base * 0.3), 0.0, 1.0)" : ""};
    if (totalD <= 0.004) {
      // Above the dust, nothing is closer than the side of the column: skip the samples up to it.
      if (dens.z > 1.4 && relY > base * 3.6) { i = i + i32((dens.z - 1.4) * radius * 0.75 / stepLen); }
      continue;
    }

    // The self-shadow is smooth: one lookup serves two samples.
    if (shadowFor < i) { shadow = exp(-tor_coarse_density(p + sun * radius * 0.7) * 1.5); shadowFor = i + 1; }
    let outward = offset / max(dens.z * radius, 1e-3);
    let facing = 0.5 + 0.5 * dot(outward, sunFlat);
    let dustMix = dens.y / max(dens.x + dens.y, 1e-4);
    // Creases between strands and the inside of the column sit in shade; the dust lifted by the foot warms the base.
    let crease = smoothstep(0.26, 0.7, dens.w);
    let depthShade = mix(0.45, 1.0, smoothstep(0.35, 1.05, dens.z + dustMix * 0.5));
    let baseCol = mix(aura.u_cloudColor, aura.u_dustColor, clamp(dustMix + 0.55 * (1.0 - smoothstep(0.0, 0.3, h)), 0.0, 1.0));
    let key = shadow * mix(0.18, 1.0, facing * facing);
    let shaded = baseCol * (0.16 + 1.15 * key) * mix(0.42, 1.12, crease) * depthShade * (1.0 - 0.35 * smoothstep(0.72, 1.0, h)) * mix(1.0, mix(0.4, 0.95, smoothstep(0.0, base * 2.0, h * height)), dustMix);

    let alpha = 1.0 - exp(-totalD * stepLen * 0.5);
    accumColor += shaded * alpha * transmittance;
    transmittance *= (1.0 - alpha);
  }

  return vec4<f32>(accumColor, clamp(1.0 - transmittance, 0.0, 1.0));
}

@fragment fn fs_main(
  @builtin(position) fragPos: vec4<f32>,
  @location(0) v_worldPos: vec3<f32>,
  @location(1) v_uv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _uv = v_uv;
  // The start offsets of a 2 x 2 pixel block are spread evenly over a step: the mean of the block has almost no grain left.
  var cloud = tor_march(fragPos, v_worldPos);
  let parity = floor(fragPos.xy) % vec2<f32>(2.0);
  let side = (vec2<f32>(0.5) - parity) * vec2<f32>(dpdxFine(parity.x), dpdyFine(parity.y)); // a block can start on an odd row
  cloud += dpdxFine(cloud) * side.x;
  cloud += dpdyFine(cloud) * side.y;
  if (cloud.a < 0.004) { discard; }
  return vec4<f32>(max(cloud.rgb, vec3<f32>(0.0)) / cloud.a, cloud.a);
}
`;

export const TORNADO_FUNNEL_FRAGMENT_WGSL = tornadoFragmentWgsl(false);

export interface VolumetricTornadoShaderOptions {
  readonly system?: VolumetricTornadoSystem;
  readonly sunDir?: StormVec3;
  readonly cloudColor?: StormVec3;
  readonly dustColor?: StormVec3;
  readonly densityScale?: number;
  readonly stepCount?: number;
  /**
   * Stop the march at the opaque scene and fade the cloud where it meets it. Needs a host that provides the
   * `a3d_scene_depth` chunk (`material.custom({ sceneDepth: true })`); the mounted `effects.tornado` uses it. The spec
   * then turns the fixed depth test off, because the proxy's back wall lies behind the ground the skirt stands on.
   * `standaloneGlsl` stays free of the chunk. Default false.
   */
  readonly sceneDepth?: boolean;
}

export interface VolumetricTornadoShaderSpec {
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly standaloneGlsl: { readonly vertex: string; readonly fragment: string };
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
  readonly portableBindings: readonly PortableShaderBinding[];
  readonly uniforms: Record<string, { readonly type: string; readonly value: unknown }>;
  readonly transparent: true;
  readonly depthWrite: false;
  readonly side: "back";
  /** Set with the `sceneDepth` option. */
  readonly depthTest?: false;
  /** Set with the `sceneDepth` option. */
  readonly sceneDepth?: true;
}

export function createVolumetricTornadoShaderSpec(
  options: VolumetricTornadoShaderOptions = {}
): VolumetricTornadoShaderSpec {
  const sys = options.system;
  const pos = sys?.position ?? [0, 0, 0];
  return {
    glsl: { vertex: TORNADO_FUNNEL_VERTEX_GLSL, fragment: options.sceneDepth ? tornadoFragmentGlsl(true) : TORNADO_FUNNEL_FRAGMENT_GLSL },
    standaloneGlsl: {
      vertex: TORNADO_FUNNEL_STANDALONE_VERTEX_GLSL,
      fragment: TORNADO_FUNNEL_STANDALONE_FRAGMENT_GLSL
    },
    wgsl: { vertex: TORNADO_FUNNEL_VERTEX_WGSL, fragment: options.sceneDepth ? tornadoFragmentWgsl(true) : TORNADO_FUNNEL_FRAGMENT_WGSL },
    portableBindings: TORNADO_PORTABLE_BINDINGS,
    uniforms: {
      u_tornadoOrigin: { type: "vec4", value: [pos[0], pos[1], pos[2], sys?.height ?? 48] },
      u_tornadoShape: {
        type: "vec4",
        value: [sys?.baseRadius ?? 3.5, sys?.topRadius ?? 18, sys?.swirlSpeed ?? 18, sys?.bendAmplitude ?? 2.6]
      },
      u_tornadoStyle: {
        type: "vec4",
        value: [
          sys?.timeSeconds ?? 0,
          sys?.dustSkirt ?? true ? 1 : 0,
          options.densityScale ?? 1.0,
          clamp(Math.round(options.stepCount ?? 32), 12, 48)
        ]
      },
      u_sunDir: { type: "vec3", value: [...(options.sunDir ?? [0.45, 0.78, 0.42])] },
      u_cloudColor: { type: "vec3", value: [...(options.cloudColor ?? [0.34, 0.37, 0.42])] },
      u_dustColor: { type: "vec3", value: [...(options.dustColor ?? [0.52, 0.43, 0.33])] }
    },
    transparent: true,
    depthWrite: false,
    side: "back",
    ...(options.sceneDepth ? { depthTest: false as const, sceneDepth: true as const } : {})
  };
}

// ============================================================================
// 3. HeatHazePass — Depth-Masked Rising Refractive Post Pass
// ============================================================================

export type HeatHazeMaskMode = "horizon" | "volume";

export interface HeatHazeOptions {
  /** Refractive UV shimmer amplitude (`0..0.2`, default `0.012`). */
  readonly strength?: number;
  /** Upward thermal convection scroll speed (`0..20`, default `1.45`). */
  readonly riseSpeed?: number;
  /** Linear view depth in metres where heat shimmer begins (`0..5000`, default `18`). */
  readonly startDistance?: number;
  /** Linear depth transition span from `0` to full shimmer (`0.1..5000`, default `42`). */
  readonly fadeRange?: number;
  /** Masking geometry mode: distant `"horizon"` band or localized `"volume"` plume (default `"horizon"`). */
  readonly mask?: HeatHazeMaskMode;
  /** Spatial frequency of rising refraction eddies (`1..120`, default `22`). */
  readonly turbulenceScale?: number;
  /** Subtle RGB dispersion split along thermal shimmer (`0..1`, default `0.18`). */
  readonly chromaticSplit?: number;
  /** Optional normalized screen-space volume region `[minU, minV, maxU, maxV]` when `mask === "volume"`. */
  readonly volumeScreenBounds?: readonly [number, number, number, number];
}

export interface NormalizedHeatHazeOptions {
  readonly strength: number;
  readonly riseSpeed: number;
  readonly startDistance: number;
  readonly fadeRange: number;
  readonly mask: HeatHazeMaskMode;
  readonly turbulenceScale: number;
  readonly chromaticSplit: number;
  readonly volumeScreenBounds: readonly [number, number, number, number];
}

export interface HeatHazePassDescriptor {
  readonly id: "heat-haze";
  readonly order: "after-bloom";
  readonly inputs: readonly ["color", "depth"];
  /** Standalone GLSL ES 3.00 fragment shader (with its own version line). */
  readonly glsl: string;
  /** Fragment body for Aura3D `effects.shaderPass`. */
  readonly fragmentBodyGlsl: string;
  /** Native WebGPU WGSL fullscreen post-pass fragment shader reading `u_color` + `u_depthLinear`. */
  readonly wgsl: string;
  readonly uniforms: Readonly<Record<string, readonly number[]>>;
  readonly options: NormalizedHeatHazeOptions;
}

export function normalizeHeatHazeOptions(options: HeatHazeOptions = {}): NormalizedHeatHazeOptions {
  const mask = options.mask ?? "horizon";
  if (mask !== "horizon" && mask !== "volume") {
    throw new RangeError(`HeatHazeOptions.mask must be "horizon" or "volume", received "${String(mask)}"`);
  }
  const strength = assertRange(options.strength ?? 0.012, 0, 0.2, "HeatHazeOptions.strength");
  const riseSpeed = assertRange(options.riseSpeed ?? 1.45, 0, 20, "HeatHazeOptions.riseSpeed");
  const startDistance = assertRange(options.startDistance ?? 18, 0, 5000, "HeatHazeOptions.startDistance");
  const fadeRange = assertRange(options.fadeRange ?? 42, 0.1, 5000, "HeatHazeOptions.fadeRange");
  const turbulenceScale = assertRange(options.turbulenceScale ?? 22, 1, 120, "HeatHazeOptions.turbulenceScale");
  const chromaticSplit = assertRange(options.chromaticSplit ?? 0.18, 0, 1, "HeatHazeOptions.chromaticSplit");

  const rawBounds = options.volumeScreenBounds ?? [0.25, 0.15, 0.75, 0.85];
  if (
    !Array.isArray(rawBounds) ||
    rawBounds.length !== 4 ||
    !rawBounds.every((c) => typeof c === "number" && Number.isFinite(c)) ||
    rawBounds[0] >= rawBounds[2] ||
    rawBounds[1] >= rawBounds[3]
  ) {
    throw new RangeError("HeatHazeOptions.volumeScreenBounds must be [minU, minV, maxU, maxV] with min < max");
  }

  return Object.freeze({
    strength,
    riseSpeed,
    startDistance,
    fadeRange,
    mask,
    turbulenceScale,
    chromaticSplit,
    volumeScreenBounds: Object.freeze([rawBounds[0], rawBounds[1], rawBounds[2], rawBounds[3]] as const)
  });
}

export function buildHeatHazeUniforms(options: HeatHazeOptions = {}): Readonly<Record<string, readonly number[]>> {
  const n = normalizeHeatHazeOptions(options);
  return Object.freeze({
    // [strength, riseSpeed, startDistance, fadeRange]
    u_hhParams0: Object.freeze([n.strength, n.riseSpeed, n.startDistance, n.fadeRange]),
    // [maskMode (0=horizon, 1=volume), turbulenceScale, chromaticSplit, 0]
    u_hhParams1: Object.freeze([n.mask === "volume" ? 1 : 0, n.turbulenceScale, n.chromaticSplit, 0]),
    // [minU, minV, maxU, maxV]
    u_hhBounds: Object.freeze([...n.volumeScreenBounds])
  });
}

export const HEAT_HAZE_GLSL_BODY = /* glsl */ `
uniform vec4 u_hhParams0; // [strength, riseSpeed, startDistance, fadeRange]
uniform vec4 u_hhParams1; // [maskMode, turbulenceScale, chromaticSplit, 0]
uniform vec4 u_hhBounds;  // [minU, minV, maxU, maxV]

float hhReadDepth(vec2 uv) {
  ivec2 sz = textureSize(u_depthLinear, 0);
  ivec2 p = clamp(ivec2(uv * vec2(sz)), ivec2(0), max(sz - ivec2(1), ivec2(0)));
  return texelFetch(u_depthLinear, p, 0).r;
}

float hhHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float hhNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hhHash21(i);
  float b = hhHash21(i + vec2(1.0, 0.0));
  float c = hhHash21(i + vec2(0.0, 1.0));
  float d = hhHash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void main() {
  vec4 src = texture(u_color, v_uv);
  float strength = u_hhParams0.x;
  if (strength <= 1e-5) {
    outColor = src;
    return;
  }

  float linearZ = hhReadDepth(v_uv);
  float startDist = u_hhParams0.z;
  float fadeRange = max(u_hhParams0.w, 0.1);
  float depthFade = smoothstep(startDist, startDist + fadeRange, linearZ);

  // Spatial envelope: distant horizon heat mirage vs localized rising exhaust/lava volume.
  float spatialMask = 1.0;
  if (u_hhParams1.x < 0.5) {
    // Horizon mode: strongest across lower-mid horizon band, gentle roll-off toward zenith.
    spatialMask = smoothstep(0.02, 0.18, v_uv.y) * (1.0 - smoothstep(0.55, 0.92, v_uv.y));
  } else {
    vec2 inLo = smoothstep(u_hhBounds.xy, u_hhBounds.xy + vec2(0.06), v_uv);
    vec2 inHi = 1.0 - smoothstep(u_hhBounds.zw - vec2(0.06), u_hhBounds.zw, v_uv);
    spatialMask = inLo.x * inLo.y * inHi.x * inHi.y;
  }

  float maskWeight = depthFade * spatialMask;
  if (maskWeight <= 0.001) {
    outColor = src;
    return;
  }

  float rise = u_time * u_hhParams0.y;
  float freq = u_hhParams1.y;
  vec2 p1 = vec2(v_uv.x * freq, v_uv.y * freq * 0.65 - rise * 1.8);
  vec2 p2 = vec2(v_uv.x * freq * 2.1 + 4.3, v_uv.y * freq * 1.35 - rise * 3.1);

  float dx = (hhNoise(p1) - 0.5) * 0.68 + (hhNoise(p2) - 0.5) * 0.32;
  float dy = (hhNoise(p1 + vec2(17.1, 9.2)) - 0.5) * 0.68 + (hhNoise(p2 + vec2(5.7, 13.4)) - 0.5) * 0.32;
  vec2 offset = vec2(dx, dy * 1.35) * strength * maskWeight;

  // Depth-safe foreground guard: never bleed a near foreground occluder into distant mirage.
  vec2 sampleUv = clamp(v_uv + offset, vec2(0.0), vec2(1.0));
  float targetZ = hhReadDepth(sampleUv);
  float foregroundGuard = step(startDist * 0.85, targetZ);
  offset *= foregroundGuard;

  float split = u_hhParams1.z * 0.25;
  vec3 refracted = vec3(
    texture(u_color, clamp(v_uv + offset * (1.0 + split), vec2(0.0), vec2(1.0))).r,
    texture(u_color, clamp(v_uv + offset, vec2(0.0), vec2(1.0))).g,
    texture(u_color, clamp(v_uv + offset * (1.0 - split), vec2(0.0), vec2(1.0))).b
  );

  outColor = vec4(refracted, src.a);
}
`;

export const HEAT_HAZE_GLSL = `${STANDALONE_HEAT_HAZE_PRELUDE}${HEAT_HAZE_GLSL_BODY}`;

export const HEAT_HAZE_WGSL = /* wgsl */ `
struct HeatHazeUniforms {
  // [0]=(texelX, texelY, time, 0), [1]=u_hhParams0, [2]=u_hhParams1, [3]=u_hhBounds
  values: array<vec4<f32>, 4>,
};
@group(0) @binding(0) var<uniform> u_pass: HeatHazeUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn hh_read_depth(uv: vec2<f32>) -> f32 {
  let sz = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let p = clamp(vec2<i32>(uv * vec2<f32>(sz)), vec2<i32>(0), max(sz - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, p, 0).r;
}

fn hh_hash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn hh_noise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (vec2<f32>(3.0) - 2.0 * f);
  let a = hh_hash21(i);
  let b = hh_hash21(i + vec2<f32>(1.0, 0.0));
  let c = hh_hash21(i + vec2<f32>(0.0, 1.0));
  let d = hh_hash21(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let timeSec = u_pass.values[0].z;
  let p0 = u_pass.values[1];
  let p1 = u_pass.values[2];
  let bounds = u_pass.values[3];

  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let strength = p0.x;
  if (strength <= 1e-5) {
    return src;
  }

  let linearZ = hh_read_depth(uv);
  let startDist = p0.z;
  let fadeRange = max(p0.w, 0.1);
  let depthFade = smoothstep(startDist, startDist + fadeRange, linearZ);

  var spatialMask = 1.0;
  if (p1.x < 0.5) {
    spatialMask = smoothstep(0.02, 0.18, uv.y) * (1.0 - smoothstep(0.55, 0.92, uv.y));
  } else {
    let inLo = smoothstep(bounds.xy, bounds.xy + vec2<f32>(0.06), uv);
    let inHi = vec2<f32>(1.0) - smoothstep(bounds.zw - vec2<f32>(0.06), bounds.zw, uv);
    spatialMask = inLo.x * inLo.y * inHi.x * inHi.y;
  }

  let maskWeight = depthFade * spatialMask;
  if (maskWeight <= 0.001) {
    return src;
  }

  let rise = timeSec * p0.y;
  let freq = p1.y;
  let n1 = vec2<f32>(uv.x * freq, uv.y * freq * 0.65 - rise * 1.8);
  let n2 = vec2<f32>(uv.x * freq * 2.1 + 4.3, uv.y * freq * 1.35 - rise * 3.1);

  let dx = (hh_noise(n1) - 0.5) * 0.68 + (hh_noise(n2) - 0.5) * 0.32;
  let dy = (hh_noise(n1 + vec2<f32>(17.1, 9.2)) - 0.5) * 0.68 + (hh_noise(n2 + vec2<f32>(5.7, 13.4)) - 0.5) * 0.32;
  var offset = vec2<f32>(dx, dy * 1.35) * strength * maskWeight;

  let sampleUv = clamp(uv + offset, vec2<f32>(0.0), vec2<f32>(1.0));
  let targetZ = hh_read_depth(sampleUv);
  let foregroundGuard = step(startDist * 0.85, targetZ);
  offset = offset * foregroundGuard;

  let split = p1.z * 0.25;
  let refracted = vec3<f32>(
    textureSampleLevel(u_color, u_sampler, clamp(uv + offset * (1.0 + split), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).r,
    textureSampleLevel(u_color, u_sampler, clamp(uv + offset, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).g,
    textureSampleLevel(u_color, u_sampler, clamp(uv + offset * (1.0 - split), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).b
  );
  return vec4<f32>(refracted, src.a);
}
`;

export function createHeatHazePass(options: HeatHazeOptions = {}): HeatHazePassDescriptor {
  const normalized = normalizeHeatHazeOptions(options);
  return Object.freeze({
    id: "heat-haze",
    order: "after-bloom",
    inputs: Object.freeze(["color", "depth"] as const),
    glsl: HEAT_HAZE_GLSL,
    fragmentBodyGlsl: HEAT_HAZE_GLSL_BODY,
    wgsl: HEAT_HAZE_WGSL,
    uniforms: buildHeatHazeUniforms(normalized),
    options: normalized
  });
}

function cpuHash21(x: number, y: number): number {
  const px = (x * 0.1031) - Math.floor(x * 0.1031);
  const py = (y * 0.1031) - Math.floor(y * 0.1031);
  const pz = px;
  const d = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
  const qx = px + d;
  const qy = py + d;
  const qz = pz + d;
  const v = (qx + qy) * qz;
  return v - Math.floor(v);
}

function cpuNoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let fx = x - ix;
  let fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = cpuHash21(ix, iy);
  const b = cpuHash21(ix + 1, iy);
  const c = cpuHash21(ix, iy + 1);
  const d = cpuHash21(ix + 1, iy + 1);
  return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy;
}

/**
 * Depth-masked rising heat-haze refractive post pass with analytical CPU parity methods
 * for deterministic depth-fade and thermal-eddy offset verification.
 */
export class HeatHazePass {
  readonly options: NormalizedHeatHazeOptions;

  constructor(options: HeatHazeOptions = {}) {
    this.options = normalizeHeatHazeOptions(options);
  }

  /**
   * Evaluates combined depth fade (`0` at or closer than `startDistance`) × spatial mask
   * (`"horizon"` band or `"volume"` screen bounds).
   */
  evaluateDepthMask(linearDepth: number, uvX = 0.5, uvY = 0.35): number {
    assertFinite(linearDepth, "HeatHazePass.evaluateDepthMask.linearDepth");
    assertFinite(uvX, "HeatHazePass.evaluateDepthMask.uvX");
    assertFinite(uvY, "HeatHazePass.evaluateDepthMask.uvY");
    if (linearDepth <= this.options.startDistance) return 0;

    const depthFade = smoothstep(
      this.options.startDistance,
      this.options.startDistance + this.options.fadeRange,
      linearDepth
    );
    let spatialMask = 1.0;
    if (this.options.mask === "horizon") {
      spatialMask = smoothstep(0.02, 0.18, uvY) * (1 - smoothstep(0.55, 0.92, uvY));
    } else {
      const [minU, minV, maxU, maxV] = this.options.volumeScreenBounds;
      const inLoX = smoothstep(minU, minU + 0.06, uvX);
      const inLoY = smoothstep(minV, minV + 0.06, uvY);
      const inHiX = 1 - smoothstep(maxU - 0.06, maxU, uvX);
      const inHiY = 1 - smoothstep(maxV - 0.06, maxV, uvY);
      spatialMask = inLoX * inLoY * inHiX * inHiY;
    }
    return clamp01(depthFade * spatialMask);
  }

  /** Evaluates the rising UV refraction displacement `[du, dv]` at `(u, v, linearDepth, timeSeconds)`. */
  sampleRefractionOffset(
    u: number,
    v: number,
    linearDepth: number,
    timeSeconds: number
  ): readonly [number, number] {
    assertFinite(timeSeconds, "HeatHazePass.sampleRefractionOffset.timeSeconds");
    const weight = this.evaluateDepthMask(linearDepth, u, v);
    if (weight <= 0) return [0, 0];

    const rise = timeSeconds * this.options.riseSpeed;
    const freq = this.options.turbulenceScale;
    const p1x = u * freq;
    const p1y = v * freq * 0.65 - rise * 1.8;
    const p2x = u * freq * 2.1 + 4.3;
    const p2y = v * freq * 1.35 - rise * 3.1;

    const dx = (cpuNoise2(p1x, p1y) - 0.5) * 0.68 + (cpuNoise2(p2x, p2y) - 0.5) * 0.32;
    const dy = (cpuNoise2(p1x + 17.1, p1y + 9.2) - 0.5) * 0.68 + (cpuNoise2(p2x + 5.7, p2y + 13.4) - 0.5) * 0.32;
    return [dx * this.options.strength * weight, dy * 1.35 * this.options.strength * weight];
  }

  /** Returns the paired GLSL ES 3.00 + WGSL post-pass descriptor. */
  getPassDescriptor(): HeatHazePassDescriptor {
    return createHeatHazePass(this.options);
  }
}
