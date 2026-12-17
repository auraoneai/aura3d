/**
 * WP-10 Living Worlds — Universal 64/144-View Hemi-Octahedral Impostor Baker
 * (3-view per-pixel depth parallax, dynamic sun/sky/shadow relighting, coverage-preserving
 * alpha mips & wind sway), Distance-Adaptive Canopy Alpha Preservation, Layered Botanical
 * Understory & Hanging Ivy, Proximity Foliage Rustle, 3-Tier Hierarchical Living Tree Physics,
 * and 38 Botanical Species Descriptors (temperate, alpine, tropical, desert, palm, succulent).
 *
 * Dual WGSL + GLSL ES 3.00 shaders; zero external assets, zero top-level side effects, zero Three.js.
 */
import type { PortableShaderBinding, ShaderSources } from "../../RenderDevice.js";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "../../webgpu/ProjectionClip.js";

export type OctahedralVec3 = readonly [number, number, number];
export type OctahedralRgb = readonly [number, number, number];
export type OctahedralViewCount = 64 | 144;
export const OCTAHEDRAL_VIEW_COUNTS: readonly OctahedralViewCount[] = [64, 144] as const;

const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

function mulberry32(seed: number): () => number {
  let s = (seed | 0) ^ 0x6d2b79f5;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalize3(x: number, y: number, z: number): OctahedralVec3 {
  const len = Math.hypot(x, y, z);
  return len > 1e-12 ? [x / len, y / len, z / len] : [0, 1, 0];
}

function assertFiniteVec3(v: OctahedralVec3, where: string): void {
  if (!Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError(`${where}: vector components must be finite numbers`);
  }
}

// ===========================================================================
// 1. EXACT HEMI-OCTAHEDRAL UV ENCODE / DECODE & 3-VIEW BARYCENTRIC TRIPLET
// ===========================================================================

export interface OctahedralViewTriplet {
  readonly cell0: readonly [number, number];
  readonly cell1: readonly [number, number];
  readonly cell2: readonly [number, number];
  readonly weights: readonly [number, number, number];
  readonly uv: readonly [number, number];
}

/** Exact upper-hemisphere octahedral projection mapping unit direction (y >= 0) -> UV in [0, 1]^2. */
export function octahedralEncode(dir: OctahedralVec3): readonly [number, number] {
  assertFiniteVec3(dir, "octahedralEncode");
  const len = Math.hypot(dir[0], Math.max(dir[1], 0), dir[2]);
  if (len <= 1e-12) return [0.5, 0.5];
  const x = dir[0] / len;
  const y = Math.max(dir[1], 0) / len;
  const z = dir[2] / len;
  const l1 = Math.abs(x) + y + Math.abs(z);
  const px = x / l1;
  const pz = z / l1;
  return [(px + pz) * 0.5 + 0.5, (px - pz) * 0.5 + 0.5];
}

/** Exact inverse hemi-octahedral projection mapping UV in [0, 1]^2 -> unit upper-hemisphere direction. */
export function octahedralDecode(u: number, v: number): OctahedralVec3 {
  if (!Number.isFinite(u) || !Number.isFinite(v)) {
    throw new RangeError("octahedralDecode: u and v must be finite numbers");
  }
  const ox = clamp(u, 0, 1) * 2 - 1;
  const oz = clamp(v, 0, 1) * 2 - 1;
  const px = (ox + oz) * 0.5;
  const pz = (ox - oz) * 0.5;
  const py = Math.max(0, 1 - Math.abs(px) - Math.abs(pz));
  return normalize3(px, py, pz);
}

/** Locate the 3 surrounding hemi-octahedral grid cells and exact barycentric weights for parallax blending. */
export function sampleOctahedralTriplet(dir: OctahedralVec3, gridDim: number): OctahedralViewTriplet {
  if (!Number.isInteger(gridDim) || gridDim < 2 || gridDim > 64) {
    throw new RangeError("sampleOctahedralTriplet: gridDim must be an integer in [2, 64]");
  }
  const uv = octahedralEncode(dir);
  const maxCell = gridDim - 1;
  const gx = clamp(uv[0] * maxCell, 0, maxCell);
  const gy = clamp(uv[1] * maxCell, 0, maxCell);
  const x0 = Math.min(Math.floor(gx), maxCell - 1);
  const y0 = Math.min(Math.floor(gy), maxCell - 1);
  const fx = gx - x0;
  const fy = gy - y0;
  if (fx >= fy) {
    return {
      cell0: [x0, y0],
      cell1: [x0 + 1, y0],
      cell2: [x0 + 1, y0 + 1],
      weights: [1 - fx, fx - fy, fy],
      uv
    };
  }
  return {
    cell0: [x0, y0],
    cell1: [x0, y0 + 1],
    cell2: [x0 + 1, y0 + 1],
    weights: [1 - fy, fy - fx, fx],
    uv
  };
}

// ===========================================================================
// 2. UNIVERSAL 64/144-VIEW OCTAHEDRAL IMPOSTOR BAKER & COVERAGE-PRESERVING MIPS
// ===========================================================================

export interface OctahedralMeshInput {
  readonly positions: Float32Array;
  readonly normals?: Float32Array;
  readonly colors?: Float32Array;
  readonly indices: Uint16Array | Uint32Array;
}

export interface OctahedralBakeOptions {
  readonly views?: OctahedralViewCount;
  readonly tileResolution?: number;
  readonly parallax?: boolean;
  readonly coverageMips?: boolean;
  readonly windSway?: boolean;
  readonly alphaCutoff?: number;
  readonly mipLevels?: number;
}

export interface OctahedralMipLevel {
  readonly level: number;
  readonly width: number;
  readonly height: number;
  readonly albedoAtlas: Uint8Array;
  readonly normalDepthAtlas: Uint8Array;
  readonly alphaScale: number;
  readonly coverage: number;
}

export interface BakedOctahedralImpostorAtlas {
  readonly views: OctahedralViewCount;
  readonly gridDim: number;
  readonly tileResolution: number;
  readonly atlasWidth: number;
  readonly atlasHeight: number;
  readonly center: OctahedralVec3;
  readonly boundingRadius: number;
  readonly parallax: boolean;
  readonly coverageMips: boolean;
  readonly windSway: boolean;
  readonly alphaCutoff: number;
  readonly albedoAtlas: Uint8Array;
  readonly normalDepthAtlas: Uint8Array;
  readonly mipChain: readonly OctahedralMipLevel[];
}

export interface OctahedralWorkerJobPayload {
  readonly jobType: "aura3d.octahedral-impostor-bake.v1";
  readonly options: Required<OctahedralBakeOptions>;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly positions: Float32Array;
  readonly normals: Float32Array | null;
  readonly colors: Float32Array | null;
  readonly indices: Uint16Array | Uint32Array;
}

export interface OctahedralParallaxSample {
  readonly albedo: OctahedralRgb;
  readonly normal: OctahedralVec3;
  readonly depth: number;
  readonly alpha: number;
  readonly triplet: OctahedralViewTriplet;
}

/** Fraction of texels whose alpha channel meets or exceeds `cutoff` in `(0, 1)`. */
export function computeAlphaCoverage(rgba: Uint8Array, cutoff: number): number {
  if (!Number.isFinite(cutoff) || cutoff <= 0 || cutoff >= 1) {
    throw new RangeError("computeAlphaCoverage: cutoff must be in (0, 1)");
  }
  const pixels = Math.floor(rgba.length / 4);
  if (pixels === 0) return 0;
  const thresh = Math.round(cutoff * 255);
  let passed = 0;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i]! >= thresh) passed += 1;
  }
  return passed / pixels;
}

/** Generate a mip chain with binary-searched alpha rescaling to preserve mip-0 silhouette coverage. */
export function generateCoveragePreservingMipChain(
  albedoAtlas: Uint8Array,
  normalDepthAtlas: Uint8Array,
  width: number,
  height: number,
  levels: number,
  alphaCutoff = 0.5,
  preserveCoverage = true
): readonly OctahedralMipLevel[] {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new RangeError("generateCoveragePreservingMipChain: width and height must be positive integers");
  }
  if (!Number.isInteger(levels) || levels < 1 || levels > 8) {
    throw new RangeError("generateCoveragePreservingMipChain: levels must be an integer in [1, 8]");
  }
  const expectedBytes = width * height * 4;
  if (albedoAtlas.length < expectedBytes || normalDepthAtlas.length < expectedBytes) {
    throw new RangeError("generateCoveragePreservingMipChain: atlas buffers are smaller than width * height * 4");
  }
  const baseCoverage = computeAlphaCoverage(albedoAtlas, alphaCutoff);
  const chain: OctahedralMipLevel[] = [{
    level: 0, width, height, albedoAtlas, normalDepthAtlas, alphaScale: 1, coverage: baseCoverage
  }];
  let prevAlb = albedoAtlas;
  let prevNd = normalDepthAtlas;
  let prevW = width;
  let prevH = height;

  for (let lvl = 1; lvl < levels && (prevW > 1 || prevH > 1); lvl += 1) {
    const nextW = Math.max(1, prevW >> 1);
    const nextH = Math.max(1, prevH >> 1);
    const nextAlb = new Uint8Array(nextW * nextH * 4);
    const nextNd = new Uint8Array(nextW * nextH * 4);
    const rawAlphas = new Float32Array(nextW * nextH);

    for (let y = 0; y < nextH; y += 1) {
      const sy0 = Math.min(prevH - 1, y * 2);
      const sy1 = Math.min(prevH - 1, y * 2 + 1);
      for (let x = 0; x < nextW; x += 1) {
        const sx0 = Math.min(prevW - 1, x * 2);
        const sx1 = Math.min(prevW - 1, x * 2 + 1);
        const i00 = (sy0 * prevW + sx0) * 4;
        const i10 = (sy0 * prevW + sx1) * 4;
        const i01 = (sy1 * prevW + sx0) * 4;
        const i11 = (sy1 * prevW + sx1) * 4;
        const o = (y * nextW + x) * 4;

        const w00 = prevAlb[i00 + 3]!;
        const w10 = prevAlb[i10 + 3]!;
        const w01 = prevAlb[i01 + 3]!;
        const w11 = prevAlb[i11 + 3]!;
        const wSum = w00 + w10 + w01 + w11;

        for (let c = 0; c < 3; c += 1) {
          nextAlb[o + c] = wSum > 0
            ? Math.round((prevAlb[i00 + c]! * w00 + prevAlb[i10 + c]! * w10 + prevAlb[i01 + c]! * w01 + prevAlb[i11 + c]! * w11) / wSum)
            : (prevAlb[i00 + c]! + prevAlb[i10 + c]! + prevAlb[i01 + c]! + prevAlb[i11 + c]!) >> 2;
          nextNd[o + c] = (prevNd[i00 + c]! + prevNd[i10 + c]! + prevNd[i01 + c]! + prevNd[i11 + c]!) >> 2;
        }
        const avgA = wSum * 0.25 / 255;
        rawAlphas[y * nextW + x] = avgA;
        nextAlb[o + 3] = Math.round(clamp(avgA, 0, 1) * 255);
        nextNd[o + 3] = (prevNd[i00 + 3]! + prevNd[i10 + 3]! + prevNd[i01 + 3]! + prevNd[i11 + 3]!) >> 2;
      }
    }

    let alphaScale = 1;
    if (preserveCoverage && baseCoverage > 0) {
      let lo = 0.5;
      let hi = 4.0;
      for (let iter = 0; iter < 12; iter += 1) {
        const mid = 0.5 * (lo + hi);
        let hits = 0;
        for (let p = 0; p < rawAlphas.length; p += 1) {
          if (Math.min(1, rawAlphas[p]! * mid) >= alphaCutoff) hits += 1;
        }
        if (hits / rawAlphas.length < baseCoverage) lo = mid;
        else hi = mid;
      }
      alphaScale = 0.5 * (lo + hi);
      for (let p = 0; p < rawAlphas.length; p += 1) {
        nextAlb[p * 4 + 3] = Math.round(clamp(rawAlphas[p]! * alphaScale, 0, 1) * 255);
      }
    }

    chain.push({
      level: lvl,
      width: nextW,
      height: nextH,
      albedoAtlas: nextAlb,
      normalDepthAtlas: nextNd,
      alphaScale,
      coverage: computeAlphaCoverage(nextAlb, alphaCutoff)
    });
    prevAlb = nextAlb;
    prevNd = nextNd;
    prevW = nextW;
    prevH = nextH;
  }
  return chain;
}

function buildViewBasis(viewDir: OctahedralVec3): readonly [OctahedralVec3, OctahedralVec3, OctahedralVec3] {
  const fwd = normalize3(viewDir[0], viewDir[1], viewDir[2]);
  const ref: OctahedralVec3 = Math.abs(fwd[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
  const rx = ref[1] * fwd[2] - ref[2] * fwd[1];
  const ry = ref[2] * fwd[0] - ref[0] * fwd[2];
  const rz = ref[0] * fwd[1] - ref[1] * fwd[0];
  const right = normalize3(rx, ry, rz);
  const up: OctahedralVec3 = [
    fwd[1] * right[2] - fwd[2] * right[1],
    fwd[2] * right[0] - fwd[0] * right[2],
    fwd[0] * right[1] - fwd[1] * right[0]
  ];
  return [right, up, fwd];
}

/**
 * Deterministic universal 64-view (8x8) or 144-view (12x12) hemi-octahedral impostor baker
 * for any indexed 3D mesh, producing albedo+coverage and normal+depth atlases plus optional
 * coverage-preserving mipmaps and off-thread worker job payloads.
 */
export class OctahedralImpostorBaker {
  readonly views: OctahedralViewCount;
  readonly gridDim: number;
  readonly tileResolution: number;
  readonly parallax: boolean;
  readonly coverageMips: boolean;
  readonly windSway: boolean;
  readonly alphaCutoff: number;
  readonly mipLevels: number;

  constructor(options: OctahedralBakeOptions = {}) {
    const views = options.views ?? 144;
    if (views !== 64 && views !== 144) {
      throw new RangeError(`OctahedralImpostorBaker: views must be 64 or 144 (received ${String(views)})`);
    }
    const tileResolution = options.tileResolution ?? 16;
    if (!Number.isInteger(tileResolution) || tileResolution < 4 || tileResolution > 128) {
      throw new RangeError("OctahedralImpostorBaker: tileResolution must be an integer in [4, 128]");
    }
    const alphaCutoff = options.alphaCutoff ?? 0.5;
    if (!Number.isFinite(alphaCutoff) || alphaCutoff <= 0 || alphaCutoff >= 1) {
      throw new RangeError("OctahedralImpostorBaker: alphaCutoff must be in (0, 1)");
    }
    const mipLevels = options.mipLevels ?? 3;
    if (!Number.isInteger(mipLevels) || mipLevels < 1 || mipLevels > 6) {
      throw new RangeError("OctahedralImpostorBaker: mipLevels must be an integer in [1, 6]");
    }
    this.views = views;
    this.gridDim = views === 64 ? 8 : 12;
    this.tileResolution = tileResolution;
    this.parallax = options.parallax ?? true;
    this.coverageMips = options.coverageMips ?? true;
    this.windSway = options.windSway ?? true;
    this.alphaCutoff = alphaCutoff;
    this.mipLevels = mipLevels;
  }

  private validateMesh(mesh: OctahedralMeshInput): { vertexCount: number; center: OctahedralVec3; radius: number } {
    const vertexCount = Math.floor(mesh.positions.length / 3);
    if (vertexCount < 3 || mesh.positions.length % 3 !== 0) {
      throw new RangeError("OctahedralImpostorBaker: mesh.positions must contain at least 3 xyz vertices");
    }
    if (mesh.indices.length < 3 || mesh.indices.length % 3 !== 0) {
      throw new RangeError("OctahedralImpostorBaker: mesh.indices must contain whole triangles");
    }
    for (let i = 0; i < mesh.indices.length; i += 1) {
      if (mesh.indices[i]! >= vertexCount) {
        throw new RangeError(`OctahedralImpostorBaker: index ${mesh.indices[i]} out of range for ${vertexCount} vertices`);
      }
    }
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const x = mesh.positions[i]!, y = mesh.positions[i + 1]!, z = mesh.positions[i + 2]!;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        throw new RangeError("OctahedralImpostorBaker: mesh contains non-finite vertex positions");
      }
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const cx = 0.5 * (minX + maxX), cy = 0.5 * (minY + maxY), cz = 0.5 * (minZ + maxZ);
    let maxR2 = 0;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const dx = mesh.positions[i]! - cx, dy = mesh.positions[i + 1]! - cy, dz = mesh.positions[i + 2]! - cz;
      const r2 = dx * dx + dy * dy + dz * dz;
      if (r2 > maxR2) maxR2 = r2;
    }
    return { vertexCount, center: [cx, cy, cz], radius: Math.max(0.05, Math.sqrt(maxR2) * 1.04) };
  }

  /** Build a structured-cloneable job payload for off-thread Web Worker atlas baking. */
  createWorkerJobPayload(mesh: OctahedralMeshInput): OctahedralWorkerJobPayload {
    const { vertexCount } = this.validateMesh(mesh);
    return {
      jobType: "aura3d.octahedral-impostor-bake.v1",
      options: {
        views: this.views,
        tileResolution: this.tileResolution,
        parallax: this.parallax,
        coverageMips: this.coverageMips,
        windSway: this.windSway,
        alphaCutoff: this.alphaCutoff,
        mipLevels: this.mipLevels
      },
      vertexCount,
      triangleCount: mesh.indices.length / 3,
      positions: mesh.positions,
      normals: mesh.normals ?? null,
      colors: mesh.colors ?? null,
      indices: mesh.indices
    };
  }

  /** Async off-thread friendly bake entry point (resolves deterministically in Node/Browser). */
  async bakeAsync(mesh: OctahedralMeshInput): Promise<BakedOctahedralImpostorAtlas> {
    return Promise.resolve(this.bake(mesh));
  }

  /** Synchronously bake the 64/144-view hemi-octahedral albedo + normal/depth atlas and mip chain. */
  bake(mesh: OctahedralMeshInput): BakedOctahedralImpostorAtlas {
    const { vertexCount, center, radius } = this.validateMesh(mesh);
    const g = this.gridDim;
    const res = this.tileResolution;
    const atlasWidth = g * res;
    const atlasHeight = g * res;
    const albedoAtlas = new Uint8Array(atlasWidth * atlasHeight * 4);
    const normalDepthAtlas = new Uint8Array(atlasWidth * atlasHeight * 4);
    const depthBuf = new Float32Array(res * res);
    const projX = new Float32Array(vertexCount);
    const projY = new Float32Array(vertexCount);
    const projZ = new Float32Array(vertexCount);
    const inv2R = 0.5 / radius;

    for (let gy = 0; gy < g; gy += 1) {
      for (let gx = 0; gx < g; gx += 1) {
        const viewDir = octahedralDecode(gx / (g - 1), gy / (g - 1));
        const [right, up, fwd] = buildViewBasis(viewDir);
        depthBuf.fill(-Infinity);

        for (let v = 0; v < vertexCount; v += 1) {
          const px = mesh.positions[v * 3]! - center[0];
          const py = mesh.positions[v * 3 + 1]! - center[1];
          const pz = mesh.positions[v * 3 + 2]! - center[2];
          projX[v] = ((px * right[0] + py * right[1] + pz * right[2]) * inv2R + 0.5) * (res - 1);
          projY[v] = ((px * up[0] + py * up[1] + pz * up[2]) * inv2R + 0.5) * (res - 1);
          projZ[v] = (px * fwd[0] + py * fwd[1] + pz * fwd[2]) * inv2R + 0.5;
        }

        const ox = gx * res;
        const oy = gy * res;
        for (let t = 0; t < mesh.indices.length; t += 3) {
          const i0 = mesh.indices[t]!, i1 = mesh.indices[t + 1]!, i2 = mesh.indices[t + 2]!;
          const x0 = projX[i0]!, y0 = projY[i0]!, z0 = projZ[i0]!;
          const x1 = projX[i1]!, y1 = projY[i1]!, z1 = projZ[i1]!;
          const x2 = projX[i2]!, y2 = projY[i2]!, z2 = projZ[i2]!;
          const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
          if (Math.abs(area) < 1e-6) continue;
          const invArea = 1 / area;

          const minPx = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
          const maxPx = Math.min(res - 1, Math.ceil(Math.max(x0, x1, x2)));
          const minPy = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
          const maxPy = Math.min(res - 1, Math.ceil(Math.max(y0, y1, y2)));

          let fnx = 0, fny = 1, fnz = 0;
          if (!mesh.normals) {
            const e1x = mesh.positions[i1 * 3]! - mesh.positions[i0 * 3]!;
            const e1y = mesh.positions[i1 * 3 + 1]! - mesh.positions[i0 * 3 + 1]!;
            const e1z = mesh.positions[i1 * 3 + 2]! - mesh.positions[i0 * 3 + 2]!;
            const e2x = mesh.positions[i2 * 3]! - mesh.positions[i0 * 3]!;
            const e2y = mesh.positions[i2 * 3 + 1]! - mesh.positions[i0 * 3 + 1]!;
            const e2z = mesh.positions[i2 * 3 + 2]! - mesh.positions[i0 * 3 + 2]!;
            [fnx, fny, fnz] = normalize3(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
          }

          for (let py = minPy; py <= maxPy; py += 1) {
            for (let px = minPx; px <= maxPx; px += 1) {
              const w0 = ((x1 - px) * (y2 - py) - (y1 - py) * (x2 - px)) * invArea;
              const w1 = ((x2 - px) * (y0 - py) - (y2 - py) * (x0 - px)) * invArea;
              const w2 = 1 - w0 - w1;
              if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
              const depth = clamp(w0 * z0 + w1 * z1 + w2 * z2, 0, 1);
              const dIdx = py * res + px;
              if (depth <= depthBuf[dIdx]!) continue;
              depthBuf[dIdx] = depth;

              const aIdx = ((oy + py) * atlasWidth + (ox + px)) * 4;
              const r = mesh.colors ? w0 * mesh.colors[i0 * 3]! + w1 * mesh.colors[i1 * 3]! + w2 * mesh.colors[i2 * 3]! : 0.48;
              const gr = mesh.colors ? w0 * mesh.colors[i0 * 3 + 1]! + w1 * mesh.colors[i1 * 3 + 1]! + w2 * mesh.colors[i2 * 3 + 1]! : 0.62;
              const b = mesh.colors ? w0 * mesh.colors[i0 * 3 + 2]! + w1 * mesh.colors[i1 * 3 + 2]! + w2 * mesh.colors[i2 * 3 + 2]! : 0.36;
              albedoAtlas[aIdx] = Math.round(clamp(r, 0, 1) * 255);
              albedoAtlas[aIdx + 1] = Math.round(clamp(gr, 0, 1) * 255);
              albedoAtlas[aIdx + 2] = Math.round(clamp(b, 0, 1) * 255);
              albedoAtlas[aIdx + 3] = 255;

              const [nx, ny, nz] = mesh.normals
                ? normalize3(
                    w0 * mesh.normals[i0 * 3]! + w1 * mesh.normals[i1 * 3]! + w2 * mesh.normals[i2 * 3]!,
                    w0 * mesh.normals[i0 * 3 + 1]! + w1 * mesh.normals[i1 * 3 + 1]! + w2 * mesh.normals[i2 * 3 + 1]!,
                    w0 * mesh.normals[i0 * 3 + 2]! + w1 * mesh.normals[i1 * 3 + 2]! + w2 * mesh.normals[i2 * 3 + 2]!
                  )
                : [fnx, fny, fnz];
              normalDepthAtlas[aIdx] = Math.round((nx * 0.5 + 0.5) * 255);
              normalDepthAtlas[aIdx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
              normalDepthAtlas[aIdx + 2] = Math.round(depth * 255);
              normalDepthAtlas[aIdx + 3] = Math.round((nz * 0.5 + 0.5) * 255);
            }
          }
        }
      }
    }

    const mipChain = generateCoveragePreservingMipChain(
      albedoAtlas,
      normalDepthAtlas,
      atlasWidth,
      atlasHeight,
      this.mipLevels,
      this.alphaCutoff,
      this.coverageMips
    );

    return {
      views: this.views,
      gridDim: g,
      tileResolution: res,
      atlasWidth,
      atlasHeight,
      center,
      boundingRadius: radius,
      parallax: this.parallax,
      coverageMips: this.coverageMips,
      windSway: this.windSway,
      alphaCutoff: this.alphaCutoff,
      albedoAtlas,
      normalDepthAtlas,
      mipChain
    };
  }

  /** CPU reference evaluation of 3-view depth-parallax sampling for deterministic testing & QA. */
  sampleParallaxView(
    atlas: BakedOctahedralImpostorAtlas,
    viewDir: OctahedralVec3,
    localUv: readonly [number, number]
  ): OctahedralParallaxSample {
    const triplet = sampleOctahedralTriplet(viewDir, atlas.gridDim);
    const cells = [triplet.cell0, triplet.cell1, triplet.cell2] as const;
    const g = atlas.gridDim;
    const res = atlas.tileResolution;
    const vNorm = normalize3(viewDir[0], Math.max(viewDir[1], 0), viewDir[2]);
    let ar = 0, ag = 0, ab = 0, aa = 0, nx = 0, ny = 0, nz = 0, depthAcc = 0;

    for (let k = 0; k < 3; k += 1) {
      const w = triplet.weights[k]!;
      const [cx, cy] = cells[k]!;
      const cellDir = octahedralDecode(cx / (g - 1), cy / (g - 1));
      const [right, up] = buildViewBasis(cellDir);
      let u = clamp(localUv[0], 0, 1);
      let v = clamp(localUv[1], 0, 1);
      const basePx = cx * res + Math.min(res - 1, Math.floor(u * res));
      const basePy = cy * res + Math.min(res - 1, Math.floor(v * res));
      const baseOff = (basePy * atlas.atlasWidth + basePx) * 4;
      const d0 = atlas.normalDepthAtlas[baseOff + 2]! / 255;

      if (atlas.parallax) {
        const dx = vNorm[0] - cellDir[0], dy = vNorm[1] - cellDir[1], dz = vNorm[2] - cellDir[2];
        const shift = (d0 - 0.5) * 0.18;
        u = clamp(u + (dx * right[0] + dy * right[1] + dz * right[2]) * shift, 0, 0.999);
        v = clamp(v + (dx * up[0] + dy * up[1] + dz * up[2]) * shift, 0, 0.999);
      }
      const px = cx * res + Math.min(res - 1, Math.floor(u * res));
      const py = cy * res + Math.min(res - 1, Math.floor(v * res));
      const off = (py * atlas.atlasWidth + px) * 4;
      ar += (atlas.albedoAtlas[off]! / 255) * w;
      ag += (atlas.albedoAtlas[off + 1]! / 255) * w;
      ab += (atlas.albedoAtlas[off + 2]! / 255) * w;
      aa += (atlas.albedoAtlas[off + 3]! / 255) * w;
      nx += ((atlas.normalDepthAtlas[off]! / 255) * 2 - 1) * w;
      ny += ((atlas.normalDepthAtlas[off + 1]! / 255) * 2 - 1) * w;
      nz += ((atlas.normalDepthAtlas[off + 3]! / 255) * 2 - 1) * w;
      depthAcc += (atlas.normalDepthAtlas[off + 2]! / 255) * w;
    }

    return {
      albedo: [ar, ag, ab],
      normal: normalize3(nx, ny, nz),
      depth: depthAcc,
      alpha: aa,
      triplet
    };
  }
}

// ===========================================================================
// 3. DUAL WGSL + GLSL ES 3.00 OCTAHEDRAL IMPOSTOR & UNDERSTORY SHADERS
// ===========================================================================

const UNIVERSAL_IMPOSTOR_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_skyColor", kind: "vec3" },
  { name: "u_time", kind: "float" },
  { name: "u_impostorParams", kind: "vec4" }, // [gridDim, boundingRadius, parallaxStrength, windSwayStrength]
  { name: "u_alphaParams", kind: "vec4" },    // [baseCutoff, minCutoff, nearDist, farDist]
  { name: "u_windDirShadow", kind: "vec4" },  // [windX, windZ, shadowFactor, crossfade]
  { name: "u_impostorAlbedo", kind: "texture2d" },
  { name: "u_impostorNormalDepth", kind: "texture2d" }
];

const UNIVERSAL_IMPOSTOR_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.universal-octahedral-impostor — 64/144-view parallax + dynamic relighting + wind sway.

layout(location = 0) in vec2 a_quad;
layout(location = 1) in vec4 a_instancePosScale;
layout(location = 2) in vec4 a_instanceTintYaw;

uniform mat4 u_viewProjection;
uniform vec3 u_cameraPosition;
uniform float u_time;
uniform vec4 u_impostorParams;
uniform vec4 u_windDirShadow;

out vec2 v_localUv;
out vec2 v_octUv;
out vec3 v_viewObj;
out vec3 v_tint;
out float v_cameraDist;

vec2 a3dOctEncode(vec3 d) {
  vec3 v = normalize(vec3(d.x, max(d.y, 0.0), d.z));
  float l1 = abs(v.x) + v.y + abs(v.z);
  vec2 p = v.xz / max(l1, 1e-6);
  return vec2(p.x + p.y, p.x - p.y) * 0.5 + 0.5;
}

void main() {
  vec3 center = a_instancePosScale.xyz;
  float radius = u_impostorParams.y * a_instancePosScale.w;
  vec3 toCam = u_cameraPosition - center;
  v_cameraDist = length(toCam);
  vec3 fwd = normalize(toCam + vec3(0.0, 1e-5, 0.0));
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));
  vec3 up = cross(fwd, right);

  float yaw = a_instanceTintYaw.w;
  float c = cos(-yaw);
  float s = sin(-yaw);
  vec3 viewObj = normalize(vec3(toCam.x * c + toCam.z * s, toCam.y, -toCam.x * s + toCam.z * c));

  float swayHeight = clamp(a_quad.y * 0.5 + 0.5, 0.0, 1.0);
  float swayPhase = sin(u_time * 1.9 + center.x * 0.37 + center.z * 0.29) * u_impostorParams.w * swayHeight * swayHeight;
  vec3 windOffset = vec3(u_windDirShadow.x, 0.0, u_windDirShadow.y) * swayPhase * radius * 0.14;
  vec3 worldPos = center + right * (a_quad.x * radius) + up * (a_quad.y * radius) + windOffset;

  v_localUv = a_quad * 0.5 + 0.5;
  v_octUv = a3dOctEncode(viewObj);
  v_viewObj = viewObj;
  v_tint = a_instanceTintYaw.rgb;
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

const UNIVERSAL_IMPOSTOR_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.universal-octahedral-impostor — 3-view per-pixel depth parallax, distance-adaptive alpha & relighting.

in vec2 v_localUv;
in vec2 v_octUv;
in vec3 v_viewObj;
in vec3 v_tint;
in float v_cameraDist;

uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
uniform vec4 u_impostorParams;
uniform vec4 u_alphaParams;
uniform vec4 u_windDirShadow;
uniform sampler2D u_impostorAlbedo;
uniform sampler2D u_impostorNormalDepth;

out vec4 o_color;

vec2 a3dParallaxTileUv(vec2 cell, float g, vec2 localUv) {
  vec2 baseUv = (cell + clamp(localUv, vec2(0.002), vec2(0.998))) / g;
  float depth = texture(u_impostorNormalDepth, baseUv).b;
  vec2 cellUv = cell / max(g - 1.0, 1.0);
  vec2 parallaxDelta = (v_octUv - cellUv) * (depth - 0.5) * u_impostorParams.z;
  return (cell + clamp(localUv + parallaxDelta, vec2(0.002), vec2(0.998))) / g;
}

float a3dDistanceAlphaCutoff(float dist) {
  float t = clamp((dist - u_alphaParams.z) / max(u_alphaParams.w - u_alphaParams.z, 1.0), 0.0, 1.0);
  float s = t * t * (3.0 - 2.0 * t);
  return mix(u_alphaParams.x, u_alphaParams.y, s);
}

void main() {
  float g = max(u_impostorParams.x, 2.0);
  vec2 gp = clamp(v_octUv * (g - 1.0), vec2(0.0), vec2(g - 1.0001));
  vec2 c0 = floor(gp);
  vec2 f = gp - c0;
  vec2 c1 = f.x >= f.y ? c0 + vec2(1.0, 0.0) : c0 + vec2(0.0, 1.0);
  vec2 c2 = c0 + vec2(1.0, 1.0);
  vec3 w = f.x >= f.y ? vec3(1.0 - f.x, f.x - f.y, f.y) : vec3(1.0 - f.y, f.y - f.x, f.x);

  vec2 uv0 = a3dParallaxTileUv(c0, g, v_localUv);
  vec2 uv1 = a3dParallaxTileUv(c1, g, v_localUv);
  vec2 uv2 = a3dParallaxTileUv(c2, g, v_localUv);

  vec4 alb = texture(u_impostorAlbedo, uv0) * w.x + texture(u_impostorAlbedo, uv1) * w.y + texture(u_impostorAlbedo, uv2) * w.z;
  if (alb.a < a3dDistanceAlphaCutoff(v_cameraDist)) discard;

  vec4 nd = texture(u_impostorNormalDepth, uv0) * w.x + texture(u_impostorNormalDepth, uv1) * w.y + texture(u_impostorNormalDepth, uv2) * w.z;
  vec3 N = normalize(vec3(nd.x * 2.0 - 1.0, nd.y * 2.0 - 1.0, nd.a * 2.0 - 1.0));
  vec3 L = normalize(u_sunDirection);
  float ndl = max(dot(N, L), 0.0) * clamp(u_windDirShadow.z, 0.15, 1.0);
  float wrapSss = clamp((dot(-N, L) + 0.35) / 1.35, 0.0, 1.0) * 0.22;
  vec3 hemi = mix(vec3(0.14, 0.15, 0.12), u_skyColor * 0.48, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  o_color = vec4(alb.rgb * v_tint * (hemi + u_sunColor * (ndl + wrapSss)), 1.0);
}
`;

const UNIVERSAL_IMPOSTOR_VARYINGS_WGSL = /* wgsl */ `
struct UniversalImpostorVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) localUv: vec2<f32>,
  @location(1) octUv: vec2<f32>,
  @location(2) viewObj: vec3<f32>,
  @location(3) tint: vec3<f32>,
  @location(4) cameraDist: f32,
};`;

const UNIVERSAL_IMPOSTOR_VERT_WGSL = /* wgsl */ `
// wp10.universal-octahedral-impostor — WebGPU 64/144-view parallax + wind sway.
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${UNIVERSAL_IMPOSTOR_VARYINGS_WGSL}

fn a3dOctEncode(d: vec3<f32>) -> vec2<f32> {
  let v = normalize(vec3<f32>(d.x, max(d.y, 0.0), d.z));
  let l1 = abs(v.x) + v.y + abs(v.z);
  let p = v.xz / max(l1, 1e-6);
  return vec2<f32>(p.x + p.y, p.x - p.y) * 0.5 + vec2<f32>(0.5);
}

@vertex fn vs_main(
  @location(0) a_quad: vec2<f32>,
  @location(1) a_instancePosScale: vec4<f32>,
  @location(2) a_instanceTintYaw: vec4<f32>
) -> UniversalImpostorVarying {
  var out: UniversalImpostorVarying;
  let center = a_instancePosScale.xyz;
  let radius = aura.u_impostorParams.y * a_instancePosScale.w;
  let toCam = aura.u_cameraPosition - center;
  out.cameraDist = length(toCam);
  let fwd = normalize(toCam + vec3<f32>(0.0, 1e-5, 0.0));
  let right = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), fwd));
  let up = cross(fwd, right);

  let yaw = a_instanceTintYaw.w;
  let c = cos(-yaw);
  let s = sin(-yaw);
  let viewObj = normalize(vec3<f32>(toCam.x * c + toCam.z * s, toCam.y, -toCam.x * s + toCam.z * c));
  let swayH = clamp(a_quad.y * 0.5 + 0.5, 0.0, 1.0);
  let sway = sin(aura.u_time * 1.9 + center.x * 0.37 + center.z * 0.29) * aura.u_impostorParams.w * swayH * swayH;
  let worldPos = center + right * (a_quad.x * radius) + up * (a_quad.y * radius)
    + vec3<f32>(aura.u_windDirShadow.x, 0.0, aura.u_windDirShadow.y) * (sway * radius * 0.14);

  out.localUv = a_quad * 0.5 + vec2<f32>(0.5);
  out.octUv = a3dOctEncode(viewObj);
  out.viewObj = viewObj;
  out.tint = a_instanceTintYaw.rgb;
  let clip = aura.u_viewProjection * vec4<f32>(worldPos, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

const UNIVERSAL_IMPOSTOR_FRAG_WGSL = /* wgsl */ `
// wp10.universal-octahedral-impostor — WebGPU 3-view depth parallax & distance-adaptive alpha.
/* @aura3d-bindings */
${UNIVERSAL_IMPOSTOR_VARYINGS_WGSL}

fn a3dParallaxTileUv(cell: vec2<f32>, g: f32, localUv: vec2<f32>, octUv: vec2<f32>) -> vec2<f32> {
  let baseUv = (cell + clamp(localUv, vec2<f32>(0.002), vec2<f32>(0.998))) / g;
  let depth = textureSampleLevel(u_impostorNormalDepthTexture, u_impostorNormalDepthSampler, baseUv, 0.0).b;
  let cellUv = cell / max(g - 1.0, 1.0);
  let delta = (octUv - cellUv) * (depth - 0.5) * aura.u_impostorParams.z;
  return (cell + clamp(localUv + delta, vec2<f32>(0.002), vec2<f32>(0.998))) / g;
}

@fragment fn fs_main(in: UniversalImpostorVarying) -> @location(0) vec4<f32> {
  let g = max(aura.u_impostorParams.x, 2.0);
  let gp = clamp(in.octUv * (g - 1.0), vec2<f32>(0.0), vec2<f32>(g - 1.0001));
  let c0 = floor(gp);
  let f = gp - c0;
  let lower = f.x >= f.y;
  let c1 = select(c0 + vec2<f32>(0.0, 1.0), c0 + vec2<f32>(1.0, 0.0), lower);
  let c2 = c0 + vec2<f32>(1.0, 1.0);
  let w = select(vec3<f32>(1.0 - f.y, f.y - f.x, f.x), vec3<f32>(1.0 - f.x, f.x - f.y, f.y), lower);

  let uv0 = a3dParallaxTileUv(c0, g, in.localUv, in.octUv);
  let uv1 = a3dParallaxTileUv(c1, g, in.localUv, in.octUv);
  let uv2 = a3dParallaxTileUv(c2, g, in.localUv, in.octUv);

  let alb = textureSampleLevel(u_impostorAlbedoTexture, u_impostorAlbedoSampler, uv0, 0.0) * w.x
    + textureSampleLevel(u_impostorAlbedoTexture, u_impostorAlbedoSampler, uv1, 0.0) * w.y
    + textureSampleLevel(u_impostorAlbedoTexture, u_impostorAlbedoSampler, uv2, 0.0) * w.z;

  let t = clamp((in.cameraDist - aura.u_alphaParams.z) / max(aura.u_alphaParams.w - aura.u_alphaParams.z, 1.0), 0.0, 1.0);
  let cutoff = mix(aura.u_alphaParams.x, aura.u_alphaParams.y, t * t * (3.0 - 2.0 * t));
  if (alb.a < cutoff) { discard; }

  let nd = textureSampleLevel(u_impostorNormalDepthTexture, u_impostorNormalDepthSampler, uv0, 0.0) * w.x
    + textureSampleLevel(u_impostorNormalDepthTexture, u_impostorNormalDepthSampler, uv1, 0.0) * w.y
    + textureSampleLevel(u_impostorNormalDepthTexture, u_impostorNormalDepthSampler, uv2, 0.0) * w.z;
  let N = normalize(vec3<f32>(nd.x * 2.0 - 1.0, nd.y * 2.0 - 1.0, nd.a * 2.0 - 1.0));
  let L = normalize(aura.u_sunDirection);
  let ndl = max(dot(N, L), 0.0) * clamp(aura.u_windDirShadow.z, 0.15, 1.0);
  let wrapSss = clamp((dot(-N, L) + 0.35) / 1.35, 0.0, 1.0) * 0.22;
  let hemi = mix(vec3<f32>(0.14, 0.15, 0.12), aura.u_skyColor * 0.48, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  return vec4<f32>(alb.rgb * in.tint * (hemi + aura.u_sunColor * (ndl + wrapSss)), 1.0);
}
`;

export function createOctahedralImpostorShaderSources(label = "wp10-universal-octahedral-impostor"): ShaderSources {
  return {
    label,
    marker: "wp10.universal-octahedral-impostor",
    vertex: UNIVERSAL_IMPOSTOR_VERT_GLSL,
    fragment: UNIVERSAL_IMPOSTOR_FRAG_GLSL,
    webgpu: { vertex: UNIVERSAL_IMPOSTOR_VERT_WGSL, fragment: UNIVERSAL_IMPOSTOR_FRAG_WGSL },
    portableBindings: UNIVERSAL_IMPOSTOR_BINDINGS
  };
}

// ===========================================================================
// 4. DISTANCE-ADAPTIVE CANOPY ALPHA PRESERVATION
// ===========================================================================

export interface DistanceAdaptiveAlphaOptions {
  readonly baseCutoff?: number;
  readonly minCutoff?: number;
  readonly nearDistance?: number;
  readonly farDistance?: number;
  readonly canopyDensity?: number;
}

/**
 * Monotonically non-increasing alpha-test cutoff across camera distance so distant
 * foliage canopies retain lush silhouette volume instead of thinning into bare sticks.
 */
export function computeDistanceAdaptiveAlphaCutoff(
  distance: number,
  options: DistanceAdaptiveAlphaOptions = {}
): number {
  if (!Number.isFinite(distance) || distance < 0) {
    throw new RangeError("computeDistanceAdaptiveAlphaCutoff: distance must be a non-negative finite number");
  }
  const baseCutoff = options.baseCutoff ?? 0.5;
  const minCutoff = options.minCutoff ?? 0.18;
  const nearDistance = options.nearDistance ?? 12;
  const farDistance = options.farDistance ?? 140;
  const canopyDensity = options.canopyDensity ?? 1.0;

  if (!Number.isFinite(baseCutoff) || baseCutoff <= 0 || baseCutoff >= 1) {
    throw new RangeError("computeDistanceAdaptiveAlphaCutoff: baseCutoff must be in (0, 1)");
  }
  if (!Number.isFinite(minCutoff) || minCutoff <= 0 || minCutoff > baseCutoff) {
    throw new RangeError("computeDistanceAdaptiveAlphaCutoff: minCutoff must be in (0, baseCutoff]");
  }
  if (!Number.isFinite(nearDistance) || !Number.isFinite(farDistance) || nearDistance < 0 || farDistance <= nearDistance) {
    throw new RangeError("computeDistanceAdaptiveAlphaCutoff: require 0 <= nearDistance < farDistance");
  }
  if (!Number.isFinite(canopyDensity) || canopyDensity <= 0) {
    throw new RangeError("computeDistanceAdaptiveAlphaCutoff: canopyDensity must be positive");
  }

  const t = clamp((distance - nearDistance) / (farDistance - nearDistance), 0, 1);
  const smooth = t * t * (3 - 2 * t);
  const effectiveMin = clamp(minCutoff / Math.sqrt(clamp(canopyDensity, 0.5, 2.0)), 0.05, baseCutoff);
  return baseCutoff + (effectiveMin - baseCutoff) * smooth;
}

// ===========================================================================
// 5. LAYERED BOTANICAL UNDERSTORY & HANGING IVY
// ===========================================================================

export interface BotanicalUnderstoryOptions {
  readonly ferns?: number;
  readonly shrubs?: number;
  readonly hangingIvy?: boolean;
  readonly ivyTendrils?: number;
  readonly distanceAlphaPreservation?: boolean;
  readonly area?: readonly [number, number];
  readonly canopyHeight?: number;
  readonly seed?: number;
  readonly heightAt?: (x: number, z: number) => number;
}

export interface UnderstoryFernInstance {
  readonly position: OctahedralVec3;
  readonly yaw: number;
  readonly scale: number;
  readonly frondCount: number;
  readonly tint: OctahedralRgb;
}

export interface UnderstoryShrubInstance {
  readonly position: OctahedralVec3;
  readonly yaw: number;
  readonly scale: number;
  readonly lobeCount: number;
  readonly tint: OctahedralRgb;
}

export interface UnderstoryIvyTendril {
  readonly anchor: OctahedralVec3;
  readonly length: number;
  readonly segmentCount: number;
  readonly leafPairs: number;
  readonly swayPhase: number;
  swayOffset: readonly [number, number];
}

export class BotanicalUnderstoryField {
  readonly fernCount: number;
  readonly shrubCount: number;
  readonly hangingIvy: boolean;
  readonly distanceAlphaPreservation: boolean;
  readonly area: readonly [number, number];
  readonly canopyHeight: number;
  readonly seed: number;
  readonly ferns: readonly UnderstoryFernInstance[];
  readonly shrubs: readonly UnderstoryShrubInstance[];
  readonly ivyTendrils: readonly UnderstoryIvyTendril[];
  private simTime = 0;

  constructor(options: BotanicalUnderstoryOptions = {}) {
    const fernCount = options.ferns ?? 120;
    const shrubCount = options.shrubs ?? 60;
    if (!Number.isInteger(fernCount) || fernCount < 0 || fernCount > 50_000) {
      throw new RangeError("BotanicalUnderstoryField: ferns must be an integer in [0, 50000]");
    }
    if (!Number.isInteger(shrubCount) || shrubCount < 0 || shrubCount > 50_000) {
      throw new RangeError("BotanicalUnderstoryField: shrubs must be an integer in [0, 50000]");
    }
    const hangingIvy = options.hangingIvy ?? true;
    const ivyCount = hangingIvy ? (options.ivyTendrils ?? 48) : 0;
    if (!Number.isInteger(ivyCount) || ivyCount < 0 || ivyCount > 20_000) {
      throw new RangeError("BotanicalUnderstoryField: ivyTendrils must be an integer in [0, 20000]");
    }
    const area: readonly [number, number] = options.area ?? [32, 32];
    if (!Number.isFinite(area[0]) || !Number.isFinite(area[1]) || area[0] <= 0 || area[1] <= 0) {
      throw new RangeError("BotanicalUnderstoryField: area dimensions must be positive finite numbers");
    }
    const canopyHeight = options.canopyHeight ?? 6.5;
    if (!Number.isFinite(canopyHeight) || canopyHeight <= 0) {
      throw new RangeError("BotanicalUnderstoryField: canopyHeight must be positive");
    }

    this.fernCount = fernCount;
    this.shrubCount = shrubCount;
    this.hangingIvy = hangingIvy;
    this.distanceAlphaPreservation = options.distanceAlphaPreservation ?? true;
    this.area = area;
    this.canopyHeight = canopyHeight;
    this.seed = Number.isFinite(options.seed) ? Math.floor(options.seed!) : 104729;

    const rng = mulberry32(this.seed);
    const heightAt = options.heightAt ?? (() => 0);

    const ferns: UnderstoryFernInstance[] = [];
    for (let i = 0; i < fernCount; i += 1) {
      const x = (rng() - 0.5) * area[0];
      const z = (rng() - 0.5) * area[1];
      ferns.push({
        position: [x, heightAt(x, z), z],
        yaw: rng() * TAU,
        scale: 0.65 + rng() * 0.85,
        frondCount: 6 + Math.floor(rng() * 5),
        tint: [0.18 + rng() * 0.1, 0.42 + rng() * 0.18, 0.12 + rng() * 0.08]
      });
    }
    const shrubs: UnderstoryShrubInstance[] = [];
    for (let i = 0; i < shrubCount; i += 1) {
      const x = (rng() - 0.5) * area[0];
      const z = (rng() - 0.5) * area[1];
      shrubs.push({
        position: [x, heightAt(x, z), z],
        yaw: rng() * TAU,
        scale: 0.8 + rng() * 1.1,
        lobeCount: 3 + Math.floor(rng() * 4),
        tint: [0.14 + rng() * 0.1, 0.34 + rng() * 0.15, 0.10 + rng() * 0.06]
      });
    }
    const ivy: UnderstoryIvyTendril[] = [];
    for (let i = 0; i < ivyCount; i += 1) {
      const x = (rng() - 0.5) * area[0] * 0.9;
      const z = (rng() - 0.5) * area[1] * 0.9;
      const y = heightAt(x, z) + canopyHeight * (0.65 + rng() * 0.35);
      const length = 1.2 + rng() * Math.min(4.2, canopyHeight * 0.55);
      ivy.push({
        anchor: [x, y, z],
        length,
        segmentCount: 5 + Math.floor(rng() * 5),
        leafPairs: 6 + Math.floor(rng() * 8),
        swayPhase: rng() * TAU,
        swayOffset: [0, 0]
      });
    }
    this.ferns = ferns;
    this.shrubs = shrubs;
    this.ivyTendrils = ivy;
  }

  get time(): number { return this.simTime; }

  step(dt: number, windX = 0.6, windZ = 0.25): void {
    if (!Number.isFinite(dt) || dt < 0) {
      throw new RangeError("BotanicalUnderstoryField.step: dt must be a non-negative finite number");
    }
    this.simTime += dt;
    for (let i = 0; i < this.ivyTendrils.length; i += 1) {
      const t = this.ivyTendrils[i]!;
      const pend = Math.sin(this.simTime * (1.8 / Math.sqrt(t.length)) + t.swayPhase);
      const amp = 0.14 * t.length;
      t.swayOffset = [windX * amp * (0.55 + 0.45 * pend), windZ * amp * (0.55 + 0.45 * pend)];
    }
  }

  computeAlphaCutoff(distance: number): number {
    return this.distanceAlphaPreservation
      ? computeDistanceAdaptiveAlphaCutoff(distance, { baseCutoff: 0.48, minCutoff: 0.16 })
      : 0.48;
  }

  /** Pack `[x, y, z, scale, yaw, layerKind(0=fern,1=shrub,2=ivy), r, g]` (8 floats per instance). */
  packInstanceBuffer(): Float32Array {
    const total = this.ferns.length + this.shrubs.length + this.ivyTendrils.length;
    const out = new Float32Array(total * 8);
    let idx = 0;
    for (const f of this.ferns) {
      out.set([f.position[0], f.position[1], f.position[2], f.scale, f.yaw, 0, f.tint[0], f.tint[1]], idx * 8);
      idx += 1;
    }
    for (const s of this.shrubs) {
      out.set([s.position[0], s.position[1], s.position[2], s.scale, s.yaw, 1, s.tint[0], s.tint[1]], idx * 8);
      idx += 1;
    }
    for (const v of this.ivyTendrils) {
      out.set([v.anchor[0], v.anchor[1], v.anchor[2], v.length, v.swayPhase, 2, v.swayOffset[0], v.swayOffset[1]], idx * 8);
      idx += 1;
    }
    return out;
  }
}

// ===========================================================================
// 6. PROXIMITY FOLIAGE RUSTLE & 3-TIER HIERARCHICAL LIVING TREE PHYSICS
// ===========================================================================

export interface FoliageRustleInteractor {
  readonly id?: string;
  readonly position: OctahedralVec3;
  readonly velocity?: OctahedralVec3;
  readonly radius?: number;
}

export interface FoliageRustleOptions {
  readonly bendRadius?: number;
  readonly windGust?: number;
  readonly springReturn?: number;
  readonly damping?: number;
  readonly maxInteractors?: number;
}

export interface FoliageRustleSample {
  readonly bend: readonly [number, number];
  readonly rustleIntensity: number;
  readonly activeInteractors: number;
}

export class FoliageRustleField {
  readonly bendRadius: number;
  readonly windGust: number;
  readonly springReturn: number;
  readonly damping: number;
  readonly maxInteractors: number;

  private interactors: FoliageRustleInteractor[] = [];
  private bendX = 0;
  private bendZ = 0;
  private velX = 0;
  private velZ = 0;
  private rustle = 0;
  private simTime = 0;

  constructor(options: FoliageRustleOptions = {}) {
    const bendRadius = options.bendRadius ?? 2.2;
    const windGust = options.windGust ?? 0.85;
    const springReturn = options.springReturn ?? 8.0;
    const damping = options.damping ?? 0.82;
    const maxInteractors = options.maxInteractors ?? 16;
    if (!Number.isFinite(bendRadius) || bendRadius <= 0) throw new RangeError("FoliageRustleField: bendRadius must be positive");
    if (!Number.isFinite(windGust) || windGust < 0) throw new RangeError("FoliageRustleField: windGust must be non-negative");
    if (!Number.isFinite(springReturn) || springReturn <= 0) throw new RangeError("FoliageRustleField: springReturn must be positive");
    if (!Number.isFinite(damping) || damping <= 0 || damping > 1) throw new RangeError("FoliageRustleField: damping must be in (0, 1]");
    if (!Number.isInteger(maxInteractors) || maxInteractors < 1 || maxInteractors > 64) {
      throw new RangeError("FoliageRustleField: maxInteractors must be an integer in [1, 64]");
    }
    this.bendRadius = bendRadius;
    this.windGust = windGust;
    this.springReturn = springReturn;
    this.damping = damping;
    this.maxInteractors = maxInteractors;
  }

  setInteractors(interactors: readonly FoliageRustleInteractor[]): void {
    this.interactors = interactors.slice(0, this.maxInteractors);
  }

  evaluateAt(point: OctahedralVec3, windDir: readonly [number, number] = [1, 0]): FoliageRustleSample {
    assertFiniteVec3(point, "FoliageRustleField.evaluateAt");
    let pushX = 0, pushZ = 0, energy = 0, hits = 0;
    for (const inter of this.interactors) {
      const dx = point[0] - inter.position[0];
      const dy = point[1] - inter.position[1];
      const dz = point[2] - inter.position[2];
      const r = this.bendRadius + (inter.radius ?? 0.45);
      const dist = Math.hypot(dx, dy, dz);
      if (dist >= r) continue;
      hits += 1;
      const falloff = 1 - dist / r;
      const horiz = Math.hypot(dx, dz) || 1;
      const speed = inter.velocity ? Math.hypot(inter.velocity[0], inter.velocity[1], inter.velocity[2]) : 1.0;
      const strength = falloff * falloff * (0.65 + 0.35 * Math.min(speed, 6));
      pushX += (dx / horiz) * strength;
      pushZ += (dz / horiz) * strength;
      energy += strength;
    }
    const gust = this.windGust * (0.5 + 0.5 * Math.sin(this.simTime * 2.7 + point[0] * 0.4 + point[2] * 0.3));
    return {
      bend: [pushX + windDir[0] * gust * 0.2, pushZ + windDir[1] * gust * 0.2],
      rustleIntensity: clamp(energy + gust * 0.35, 0, 2.5),
      activeInteractors: hits
    };
  }

  step(dt: number, anchor: OctahedralVec3 = [0, 0, 0], windDir: readonly [number, number] = [1, 0]): FoliageRustleSample {
    if (!Number.isFinite(dt) || dt < 0) {
      throw new RangeError("FoliageRustleField.step: dt must be non-negative and finite");
    }
    this.simTime += dt;
    const sample = this.evaluateAt(anchor, windDir);
    const sub = Math.min(dt, 0.05);
    const c = 2 * this.damping * Math.sqrt(this.springReturn);
    const ax = (sample.bend[0] - this.bendX) * this.springReturn - c * this.velX;
    const az = (sample.bend[1] - this.bendZ) * this.springReturn - c * this.velZ;
    this.velX += ax * sub;
    this.velZ += az * sub;
    this.bendX += this.velX * sub;
    this.bendZ += this.velZ * sub;
    this.rustle = this.rustle + (sample.rustleIntensity - this.rustle) * Math.min(1, sub * 10);
    return {
      bend: [this.bendX, this.bendZ],
      rustleIntensity: this.rustle,
      activeInteractors: sample.activeInteractors
    };
  }

  /** Pack `[x, y, z, radius]` for up to `maxInteractors` slots for GPU rustle uniform buffers. */
  packUniformBuffer(): Float32Array {
    const out = new Float32Array(this.maxInteractors * 4);
    for (let i = 0; i < this.interactors.length; i += 1) {
      const it = this.interactors[i]!;
      out[i * 4] = it.position[0];
      out[i * 4 + 1] = it.position[1];
      out[i * 4 + 2] = it.position[2];
      out[i * 4 + 3] = this.bendRadius + (it.radius ?? 0.45);
    }
    return out;
  }
}

export interface LivingTreePhysicsOptions {
  readonly species?: BotanicalSpeciesId;
  readonly trunkStiffness?: number;
  readonly branchFlex?: number;
  readonly leafContact?: boolean;
  readonly branchCount?: number;
  readonly canopyRadius?: number;
  readonly anchor?: OctahedralVec3;
}

export interface LivingTreePhysicsState {
  readonly time: number;
  readonly trunkBend: readonly [number, number];
  readonly branchBends: Float32Array;
  readonly twigFlutter: number;
  readonly leafContactDisplacement: OctahedralVec3;
  readonly totalTipDisplacement: number;
}

/**
 * 3-tier hierarchical wind & contact physics for living trees:
 * Tier 0 (trunk sway) -> Tier 1 (primary branch flex) -> Tier 2 (twig flutter + leaf contact).
 */
export class LivingTreePhysicsController {
  readonly trunkStiffness: number;
  readonly branchFlex: number;
  readonly leafContact: boolean;
  readonly branchCount: number;
  readonly canopyRadius: number;
  readonly anchor: OctahedralVec3;

  private simTime = 0;
  private trunkX = 0;
  private trunkZ = 0;
  private trunkVx = 0;
  private trunkVz = 0;
  private readonly branchBends: Float32Array;
  private readonly branchVels: Float32Array;
  private twigFlutter = 0;
  private leafDisp: [number, number, number] = [0, 0, 0];

  constructor(options: LivingTreePhysicsOptions = {}) {
    const preset = options.species ? getBotanicalSpecies(options.species) : null;
    const trunkStiffness = options.trunkStiffness ?? preset?.trunkStiffness ?? 1.0;
    const branchFlex = options.branchFlex ?? preset?.branchFlex ?? 0.65;
    const branchCount = options.branchCount ?? 6;
    const canopyRadius = options.canopyRadius ?? preset?.canopySpread ?? 3.2;

    if (!Number.isFinite(trunkStiffness) || trunkStiffness <= 0) {
      throw new RangeError("LivingTreePhysicsController: trunkStiffness must be positive and finite");
    }
    if (!Number.isFinite(branchFlex) || branchFlex < 0) {
      throw new RangeError("LivingTreePhysicsController: branchFlex must be non-negative and finite");
    }
    if (!Number.isInteger(branchCount) || branchCount < 1 || branchCount > 32) {
      throw new RangeError("LivingTreePhysicsController: branchCount must be an integer in [1, 32]");
    }
    if (!Number.isFinite(canopyRadius) || canopyRadius <= 0) {
      throw new RangeError("LivingTreePhysicsController: canopyRadius must be positive");
    }
    this.trunkStiffness = trunkStiffness;
    this.branchFlex = branchFlex;
    this.leafContact = options.leafContact ?? true;
    this.branchCount = branchCount;
    this.canopyRadius = canopyRadius;
    this.anchor = options.anchor ?? [0, 0, 0];
    this.branchBends = new Float32Array(branchCount * 2);
    this.branchVels = new Float32Array(branchCount * 2);
  }

  reset(): void {
    this.simTime = 0;
    this.trunkX = 0;
    this.trunkZ = 0;
    this.trunkVx = 0;
    this.trunkVz = 0;
    this.branchBends.fill(0);
    this.branchVels.fill(0);
    this.twigFlutter = 0;
    this.leafDisp = [0, 0, 0];
  }

  step(
    dt: number,
    wind: readonly [number, number] = [2.4, 0.8],
    interactors: readonly FoliageRustleInteractor[] = []
  ): LivingTreePhysicsState {
    if (!Number.isFinite(dt) || dt < 0) {
      throw new RangeError("LivingTreePhysicsController.step: dt must be non-negative and finite");
    }
    if (!Number.isFinite(wind[0]) || !Number.isFinite(wind[1])) {
      throw new RangeError("LivingTreePhysicsController.step: wind must be finite");
    }
    this.simTime += dt;
    const h = Math.min(dt, 0.05);
    const gust = 1.0 + 0.35 * Math.sin(this.simTime * 1.7) + 0.18 * Math.cos(this.simTime * 3.9);
    const windSpeed = Math.hypot(wind[0], wind[1]);

    // Tier 0: Trunk spring-damper
    const kTrunk = 6.5 * this.trunkStiffness;
    const cTrunk = 2.2 * Math.sqrt(kTrunk);
    const fx = (wind[0] * gust * 0.42) - kTrunk * this.trunkX - cTrunk * this.trunkVx;
    const fz = (wind[1] * gust * 0.42) - kTrunk * this.trunkZ - cTrunk * this.trunkVz;
    this.trunkVx += fx * h;
    this.trunkVz += fz * h;
    this.trunkX += this.trunkVx * h;
    this.trunkZ += this.trunkVz * h;

    // Tier 1: Primary branches inheriting trunk acceleration + flexible harmonic sway
    const kBranch = 16.0 / (0.45 + this.branchFlex);
    const cBranch = 1.8 * Math.sqrt(kBranch);
    for (let b = 0; b < this.branchCount; b += 1) {
      const phase = (b / this.branchCount) * TAU;
      const harmonic = 0.75 + 0.35 * Math.sin(this.simTime * (3.2 + (b % 3) * 0.65) + phase);
      const targetBx = this.trunkX + wind[0] * this.branchFlex * 0.22 * harmonic;
      const targetBz = this.trunkZ + wind[1] * this.branchFlex * 0.22 * harmonic;
      const bx = this.branchBends[b * 2]!, bz = this.branchBends[b * 2 + 1]!;
      const bvx = this.branchVels[b * 2]!, bvz = this.branchVels[b * 2 + 1]!;
      const nvx = bvx + ((targetBx - bx) * kBranch - cBranch * bvx) * h;
      const nvz = bvz + ((targetBz - bz) * kBranch - cBranch * bvz) * h;
      this.branchVels[b * 2] = nvx;
      this.branchVels[b * 2 + 1] = nvz;
      this.branchBends[b * 2] = bx + nvx * h;
      this.branchBends[b * 2 + 1] = bz + nvz * h;
    }

    // Tier 2: High-frequency twig flutter + character/projectile leaf-contact pushback
    this.twigFlutter = Math.sin(this.simTime * 11.5) * Math.min(1.5, windSpeed * 0.08 * (0.4 + this.branchFlex));
    let lx = 0, ly = 0, lz = 0;
    if (this.leafContact) {
      const canopyCenterY = this.anchor[1] + this.canopyRadius * 1.1;
      for (const inter of interactors) {
        const dx = this.anchor[0] - inter.position[0];
        const dy = canopyCenterY - inter.position[1];
        const dz = this.anchor[2] - inter.position[2];
        const reach = this.canopyRadius + (inter.radius ?? 0.6);
        const dist = Math.hypot(dx, dy, dz);
        if (dist < reach && dist > 1e-5) {
          const push = (1 - dist / reach) * 0.85;
          lx += (dx / dist) * push;
          ly += (dy / dist) * push * 0.4;
          lz += (dz / dist) * push;
        }
      }
    }
    const blend = Math.min(1, h * 14);
    this.leafDisp[0] += (lx - this.leafDisp[0]) * blend;
    this.leafDisp[1] += (ly - this.leafDisp[1]) * blend;
    this.leafDisp[2] += (lz - this.leafDisp[2]) * blend;

    return this.getState();
  }

  getState(): LivingTreePhysicsState {
    let maxBranch = 0;
    for (let b = 0; b < this.branchCount; b += 1) {
      const mag = Math.hypot(this.branchBends[b * 2]!, this.branchBends[b * 2 + 1]!);
      if (mag > maxBranch) maxBranch = mag;
    }
    const leafMag = Math.hypot(this.leafDisp[0], this.leafDisp[1], this.leafDisp[2]);
    return {
      time: this.simTime,
      trunkBend: [this.trunkX, this.trunkZ],
      branchBends: new Float32Array(this.branchBends),
      twigFlutter: this.twigFlutter,
      leafContactDisplacement: [this.leafDisp[0], this.leafDisp[1], this.leafDisp[2]],
      totalTipDisplacement: maxBranch + Math.abs(this.twigFlutter) + leafMag
    };
  }

  /** Evaluate hierarchical 3D displacement at a vertex given normalized height, branch index, and leaf mask. */
  evaluateVertexDisplacement(heightFrac: number, branchIndex: number, leafMask: number): OctahedralVec3 {
    const h = clamp(heightFrac, 0, 1);
    const h2 = h * h;
    const bIdx = ((branchIndex % this.branchCount) + this.branchCount) % this.branchCount;
    const lm = clamp(leafMask, 0, 1);
    const dx = this.trunkX * h2 + (this.branchBends[bIdx * 2]! - this.trunkX) * h * 0.8 + (this.twigFlutter + this.leafDisp[0]) * lm;
    const dy = -0.15 * (this.trunkX * this.trunkX + this.trunkZ * this.trunkZ) * h2 + this.leafDisp[1] * lm;
    const dz = this.trunkZ * h2 + (this.branchBends[bIdx * 2 + 1]! - this.trunkZ) * h * 0.8 + (this.twigFlutter * 0.7 + this.leafDisp[2]) * lm;
    return [dx, dy, dz];
  }
}

// ===========================================================================
// 7. EXPANDED 38 BOTANICAL SPECIES CATALOG (TEMPERATE / ALPINE / TROPICAL / DESERT / PALM / SUCCULENT)
// ===========================================================================

export type BotanicalBiomeGroup = "temperate" | "alpine" | "tropical" | "desert" | "palm" | "succulent";
export type BotanicalArchetype = "broadleaf" | "conifer" | "palm" | "succulent" | "shrub" | "banyan" | "bamboo";

export type BotanicalSpeciesId =
  | "oak" | "aspen" | "ash" | "bush" | "maple" | "birch" | "beech" | "willow" | "sakura" | "redwood" | "cypress"
  | "pine" | "spruce" | "fir" | "larch" | "cedar" | "juniper"
  | "mangrove" | "banyan" | "baobab" | "kapok" | "bamboo" | "jacaranda" | "acacia"
  | "joshua-tree" | "mesquite" | "palo-verde" | "ironwood" | "ocotillo"
  | "palm" | "coconut-palm" | "date-palm" | "fan-palm" | "royal-palm"
  | "saguaro" | "prickly-pear" | "agave" | "aloe-tree";

export interface BotanicalSpeciesDescriptor {
  readonly id: BotanicalSpeciesId;
  readonly name: string;
  readonly biome: BotanicalBiomeGroup;
  readonly archetype: BotanicalArchetype;
  readonly evergreen: boolean;
  readonly trunkHeight: number;
  readonly trunkRadius: number;
  readonly canopySpread: number;
  readonly branchLevels: number;
  readonly trunkStiffness: number;
  readonly branchFlex: number;
  readonly leafDensity: number;
  readonly barkColor: OctahedralRgb;
  readonly foliageColor: OctahedralRgb;
  readonly autumnColor: OctahedralRgb;
}

type SpeciesRow = readonly [
  BotanicalSpeciesId, string, BotanicalBiomeGroup, BotanicalArchetype, boolean,
  number, number, number, number, number, number, number,
  OctahedralRgb, OctahedralRgb, OctahedralRgb
];

const SPECIES_ROWS_38: readonly SpeciesRow[] = [
  // Temperate (11)
  ["oak", "English Oak", "temperate", "broadleaf", false, 5.2, 0.44, 4.4, 3, 1.35, 0.55, 0.88, [0.22, 0.16, 0.11], [0.16, 0.38, 0.11], [0.68, 0.34, 0.08]],
  ["aspen", "Quaking Aspen", "temperate", "broadleaf", false, 6.8, 0.22, 2.5, 3, 0.78, 0.85, 0.80, [0.76, 0.75, 0.70], [0.28, 0.54, 0.15], [0.92, 0.76, 0.12]],
  ["ash", "European Ash", "temperate", "broadleaf", false, 6.2, 0.34, 3.8, 3, 1.15, 0.62, 0.82, [0.34, 0.32, 0.28], [0.18, 0.44, 0.13], [0.80, 0.64, 0.18]],
  ["bush", "Woodland Shrub", "temperate", "shrub", false, 1.4, 0.12, 1.6, 2, 0.55, 0.95, 0.92, [0.26, 0.20, 0.14], [0.18, 0.46, 0.14], [0.58, 0.30, 0.10]],
  ["maple", "Japanese Maple", "temperate", "broadleaf", false, 4.6, 0.30, 3.9, 3, 0.98, 0.72, 0.86, [0.30, 0.24, 0.20], [0.22, 0.44, 0.14], [0.86, 0.16, 0.08]],
  ["birch", "Silver Birch", "temperate", "broadleaf", false, 6.4, 0.20, 2.6, 3, 0.72, 0.88, 0.76, [0.84, 0.82, 0.78], [0.26, 0.52, 0.16], [0.88, 0.72, 0.14]],
  ["beech", "Copper Beech", "temperate", "broadleaf", false, 7.0, 0.46, 4.8, 3, 1.40, 0.50, 0.90, [0.42, 0.40, 0.38], [0.15, 0.36, 0.11], [0.74, 0.38, 0.12]],
  ["willow", "Weeping Willow", "temperate", "broadleaf", false, 5.0, 0.40, 5.2, 3, 0.86, 1.15, 0.94, [0.28, 0.22, 0.16], [0.28, 0.52, 0.18], [0.76, 0.68, 0.22]],
  ["sakura", "Cherry Blossom", "temperate", "broadleaf", false, 4.4, 0.28, 4.2, 3, 0.92, 0.76, 0.90, [0.26, 0.18, 0.16], [0.96, 0.74, 0.84], [0.86, 0.36, 0.18]],
  ["redwood", "Coast Redwood", "temperate", "conifer", true, 18.0, 0.95, 4.6, 4, 2.10, 0.32, 0.84, [0.36, 0.16, 0.10], [0.10, 0.28, 0.11], [0.10, 0.28, 0.11]],
  ["cypress", "Italian Cypress", "temperate", "conifer", true, 9.2, 0.26, 1.4, 3, 1.25, 0.46, 0.92, [0.30, 0.24, 0.18], [0.12, 0.30, 0.12], [0.12, 0.30, 0.12]],
  // Alpine / Boreal (6)
  ["pine", "Scots Pine", "alpine", "conifer", true, 8.4, 0.34, 3.2, 3, 1.20, 0.48, 0.82, [0.34, 0.20, 0.12], [0.10, 0.30, 0.13], [0.10, 0.30, 0.13]],
  ["spruce", "Norway Spruce", "alpine", "conifer", true, 10.5, 0.36, 3.0, 4, 1.30, 0.44, 0.90, [0.24, 0.17, 0.12], [0.09, 0.27, 0.14], [0.09, 0.27, 0.14]],
  ["fir", "Douglas Fir", "alpine", "conifer", true, 12.0, 0.42, 3.4, 4, 1.45, 0.40, 0.88, [0.28, 0.20, 0.14], [0.11, 0.32, 0.15], [0.11, 0.32, 0.15]],
  ["larch", "Alpine Larch", "alpine", "conifer", false, 8.2, 0.30, 2.8, 3, 1.05, 0.56, 0.78, [0.32, 0.22, 0.15], [0.22, 0.46, 0.16], [0.92, 0.72, 0.14]],
  ["cedar", "Atlas Cedar", "alpine", "conifer", true, 9.6, 0.48, 4.4, 4, 1.48, 0.42, 0.86, [0.29, 0.24, 0.20], [0.16, 0.34, 0.26], [0.16, 0.34, 0.26]],
  ["juniper", "Mountain Juniper", "alpine", "shrub", true, 3.2, 0.22, 2.4, 3, 1.10, 0.54, 0.84, [0.36, 0.26, 0.18], [0.18, 0.36, 0.22], [0.18, 0.36, 0.22]],
  // Tropical (7)
  ["mangrove", "Red Mangrove", "tropical", "broadleaf", true, 4.2, 0.30, 3.8, 3, 0.90, 0.74, 0.86, [0.28, 0.18, 0.12], [0.14, 0.40, 0.12], [0.18, 0.42, 0.14]],
  ["banyan", "Sacred Banyan", "tropical", "banyan", true, 7.8, 0.88, 7.6, 4, 1.85, 0.48, 0.95, [0.34, 0.28, 0.22], [0.12, 0.39, 0.10], [0.16, 0.42, 0.12]],
  ["baobab", "African Baobab", "tropical", "broadleaf", false, 8.6, 1.35, 5.4, 3, 2.20, 0.28, 0.66, [0.44, 0.36, 0.30], [0.20, 0.44, 0.14], [0.58, 0.46, 0.18]],
  ["kapok", "Ceiba Kapok", "tropical", "broadleaf", false, 14.5, 0.85, 7.2, 4, 1.75, 0.42, 0.84, [0.40, 0.38, 0.32], [0.15, 0.44, 0.12], [0.42, 0.48, 0.16]],
  ["bamboo", "Giant Moso Bamboo", "tropical", "bamboo", true, 8.5, 0.10, 1.8, 2, 0.48, 1.25, 0.78, [0.36, 0.56, 0.18], [0.22, 0.56, 0.16], [0.26, 0.54, 0.18]],
  ["jacaranda", "Blue Jacaranda", "tropical", "broadleaf", false, 5.8, 0.34, 4.6, 3, 0.96, 0.74, 0.88, [0.34, 0.28, 0.24], [0.48, 0.36, 0.86], [0.58, 0.42, 0.82]],
  ["acacia", "Umbrella Acacia", "tropical", "broadleaf", true, 5.4, 0.32, 6.0, 3, 1.12, 0.60, 0.74, [0.32, 0.24, 0.16], [0.24, 0.46, 0.14], [0.40, 0.44, 0.16]],
  // Desert (5)
  ["joshua-tree", "Joshua Tree", "desert", "succulent", true, 4.2, 0.26, 2.2, 3, 1.55, 0.22, 0.58, [0.38, 0.31, 0.22], [0.30, 0.42, 0.18], [0.30, 0.42, 0.18]],
  ["mesquite", "Honey Mesquite", "desert", "broadleaf", false, 3.8, 0.28, 4.0, 3, 1.05, 0.64, 0.66, [0.28, 0.20, 0.14], [0.26, 0.44, 0.16], [0.62, 0.52, 0.18]],
  ["palo-verde", "Blue Palo Verde", "desert", "broadleaf", false, 4.0, 0.22, 3.6, 3, 0.95, 0.70, 0.62, [0.32, 0.48, 0.22], [0.46, 0.58, 0.20], [0.84, 0.74, 0.14]],
  ["ironwood", "Desert Ironwood", "desert", "broadleaf", true, 4.6, 0.34, 3.8, 3, 1.70, 0.36, 0.68, [0.36, 0.32, 0.28], [0.28, 0.40, 0.24], [0.34, 0.40, 0.24]],
  ["ocotillo", "Desert Ocotillo", "desert", "shrub", false, 3.4, 0.08, 1.9, 2, 0.62, 0.92, 0.42, [0.34, 0.28, 0.22], [0.34, 0.46, 0.16], [0.86, 0.24, 0.10]],
  // Palm (5)
  ["palm", "Coastal Palm", "palm", "palm", true, 7.6, 0.24, 3.4, 1, 0.68, 1.05, 0.74, [0.38, 0.30, 0.21], [0.18, 0.48, 0.14], [0.18, 0.48, 0.14]],
  ["coconut-palm", "Coconut Palm", "palm", "palm", true, 9.2, 0.22, 4.0, 1, 0.58, 1.18, 0.76, [0.44, 0.36, 0.26], [0.20, 0.52, 0.15], [0.20, 0.52, 0.15]],
  ["date-palm", "Medjool Date Palm", "palm", "palm", true, 8.8, 0.36, 3.8, 1, 0.92, 0.84, 0.80, [0.36, 0.26, 0.18], [0.24, 0.44, 0.22], [0.24, 0.44, 0.22]],
  ["fan-palm", "California Fan Palm", "palm", "palm", true, 10.4, 0.38, 3.2, 1, 0.98, 0.78, 0.82, [0.42, 0.32, 0.20], [0.22, 0.46, 0.16], [0.22, 0.46, 0.16]],
  ["royal-palm", "Cuban Royal Palm", "palm", "palm", true, 12.2, 0.34, 4.2, 1, 0.86, 0.88, 0.78, [0.68, 0.66, 0.62], [0.16, 0.50, 0.14], [0.16, 0.50, 0.14]],
  // Succulent (4)
  ["saguaro", "Giant Saguaro", "succulent", "succulent", true, 5.6, 0.34, 1.8, 2, 2.40, 0.12, 0.35, [0.22, 0.44, 0.20], [0.24, 0.48, 0.22], [0.24, 0.48, 0.22]],
  ["prickly-pear", "Prickly Pear Cactus", "succulent", "succulent", true, 1.6, 0.16, 1.8, 2, 1.60, 0.18, 0.45, [0.24, 0.46, 0.20], [0.28, 0.50, 0.22], [0.84, 0.36, 0.18]],
  ["agave", "Blue Century Agave", "succulent", "succulent", true, 1.4, 0.20, 2.0, 1, 1.80, 0.16, 0.52, [0.24, 0.42, 0.40], [0.28, 0.48, 0.46], [0.28, 0.48, 0.46]],
  ["aloe-tree", "Quiver Aloe Tree", "succulent", "succulent", true, 3.8, 0.36, 2.4, 2, 1.95, 0.20, 0.56, [0.58, 0.48, 0.34], [0.26, 0.46, 0.30], [0.26, 0.46, 0.30]]
];

export const BOTANICAL_SPECIES_38: readonly BotanicalSpeciesDescriptor[] = Object.freeze(
  SPECIES_ROWS_38.map((r) => Object.freeze({
    id: r[0], name: r[1], biome: r[2], archetype: r[3], evergreen: r[4],
    trunkHeight: r[5], trunkRadius: r[6], canopySpread: r[7], branchLevels: r[8],
    trunkStiffness: r[9], branchFlex: r[10], leafDensity: r[11],
    barkColor: r[12], foliageColor: r[13], autumnColor: r[14]
  }))
);

export const BOTANICAL_SPECIES_IDS: readonly BotanicalSpeciesId[] = Object.freeze(
  BOTANICAL_SPECIES_38.map((s) => s.id)
);

export const BOTANICAL_SPECIES_38_MAP: Readonly<Record<BotanicalSpeciesId, BotanicalSpeciesDescriptor>> = Object.freeze(
  Object.fromEntries(BOTANICAL_SPECIES_38.map((s) => [s.id, s])) as Record<BotanicalSpeciesId, BotanicalSpeciesDescriptor>
);

export function getBotanicalSpecies(id: BotanicalSpeciesId): BotanicalSpeciesDescriptor {
  const entry = BOTANICAL_SPECIES_38_MAP[id];
  if (!entry) {
    throw new RangeError(`getBotanicalSpecies: unknown botanical species "${String(id)}"`);
  }
  return entry;
}

/** Generate a lightweight deterministic 3D trunk + crown mesh for any of the 38 species (ready for impostor baking). */
export function generateBotanicalTreeProxyMesh(speciesId: BotanicalSpeciesId, seed = 42): OctahedralMeshInput {
  const sp = getBotanicalSpecies(speciesId);
  const rng = mulberry32(seed ^ (speciesId.charCodeAt(0) * 2654435761));
  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];

  const pushBox = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, rgb: OctahedralRgb): void => {
    const base = pos.length / 3;
    const verts: readonly OctahedralVec3[] = [
      [-sx, -sy, sz], [sx, -sy, sz], [sx, sy, sz], [-sx, sy, sz],
      [-sx, -sy, -sz], [-sx, sy, -sz], [sx, sy, -sz], [sx, -sy, -sz]
    ];
    for (const [vx, vy, vz] of verts) {
      pos.push(cx + vx, cy + vy, cz + vz);
      const [nx, ny, nz] = normalize3(vx, vy, vz);
      norm.push(nx, ny, nz);
      col.push(rgb[0], rgb[1], rgb[2]);
    }
    const faces = [
      0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7,
      3, 2, 6, 3, 6, 5, 0, 4, 7, 0, 7, 1,
      1, 7, 6, 1, 6, 2, 0, 3, 5, 0, 5, 4
    ];
    for (const f of faces) idx.push(base + f);
  };

  // Trunk column
  pushBox(0, sp.trunkHeight * 0.5, 0, sp.trunkRadius, sp.trunkHeight * 0.5, sp.trunkRadius, sp.barkColor);
  // Archetype canopy / arm lobes
  const lobes = sp.archetype === "palm" ? 6 : sp.archetype === "conifer" ? 4 : sp.archetype === "succulent" ? 3 : 5;
  for (let i = 0; i < lobes; i += 1) {
    const ang = (i / lobes) * TAU + rng() * 0.35;
    const r = sp.archetype === "conifer" ? sp.canopySpread * (0.55 - i * 0.1) : sp.canopySpread * (0.35 + rng() * 0.25);
    const y = sp.archetype === "conifer"
      ? sp.trunkHeight * (0.42 + i * 0.16)
      : sp.trunkHeight * (0.78 + rng() * 0.28);
    const sx = sp.archetype === "palm" ? sp.canopySpread * 0.42 : Math.max(0.35, r * 0.55);
    const sy = sp.archetype === "palm" ? 0.24 : sp.archetype === "succulent" ? sp.trunkHeight * 0.32 : Math.max(0.4, r * 0.45);
    pushBox(Math.cos(ang) * r * 0.5, y, Math.sin(ang) * r * 0.5, sx, sy, sx, sp.foliageColor);
  }

  return {
    positions: Float32Array.from(pos),
    normals: Float32Array.from(norm),
    colors: Float32Array.from(col),
    indices: Uint16Array.from(idx)
  };
}
