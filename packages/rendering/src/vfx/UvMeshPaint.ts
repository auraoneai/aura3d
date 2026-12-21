/**
 * Aura3D 6.4.0 — WP-04: Persistent O(1) UV-Space GPU Mesh Painting.
 *
 * Dual WebGPU (WGSL RenderTarget / StorageTexture) + WebGL2 (GLSL ES 3.00 MRT RenderTarget)
 * mesh painting system:
 * - Fast binary Triangle BVH (`UvPaintTriangleBvh`, adapted from MIT `three-mesh-bvh` algorithm)
 *   for O(log N) world-space hit point + brush radius -> UV contact footprint queries
 * - UV-space rasterization (`gl_Position = vec4(a_uv * 2.0 - 1.0, 0.0, 1.0)`) stamping
 *   persistent `paint` / `mud` / `burn` / `blood` / `scratch` brushes into `albedo`,
 *   `roughness`, `normal`, and `emissive` channels at O(1) draw-call growth
 * - WGSL compute storage-texture UV-seam gutter dilation pass (`UV_MESH_PAINT_SEAM_DILATE_WGSL`)
 * - Real sparse tiled CPU shadow-mask accumulator so `.splat(...)`, `.clear()`, `.coverage()`,
 *   and `.sampleAtUv(...)` return exact `[0, 1]` coverage & channel data in headless/unit tests
 *
 * Zero top-level side effects, zero Three.js dependencies, zero silent no-ops.
 */

export type UvPaintVec3 = readonly [number, number, number];
export type UvPaintVec2 = readonly [number, number];

export type UvMeshPaintResolution = 512 | 1024 | 2048;
export type UvMeshPaintChannel = "albedo" | "roughness" | "normal" | "emissive";
export type UvMeshPaintMode = "uv-bake" | "decal";
export type UvPaintBrushKind = "paint" | "mud" | "burn" | "blood" | "scratch";

export const UV_PAINT_RESOLUTIONS: readonly UvMeshPaintResolution[] = [512, 1024, 2048] as const;
export const UV_PAINT_CHANNELS: readonly UvMeshPaintChannel[] = ["albedo", "roughness", "normal", "emissive"] as const;
export const UV_PAINT_MODES: readonly UvMeshPaintMode[] = ["uv-bake", "decal"] as const;
export const UV_PAINT_BRUSH_KINDS: readonly UvPaintBrushKind[] = ["paint", "mud", "burn", "blood", "scratch"] as const;

export interface UvPaintMeshData {
  readonly positions: Float32Array | readonly number[] | readonly UvPaintVec3[];
  readonly normals?: Float32Array | readonly number[] | readonly UvPaintVec3[];
  readonly uvs: Float32Array | readonly number[] | readonly UvPaintVec2[];
  readonly indices?: Uint16Array | Uint32Array | readonly number[];
}

export interface UvMeshPaintOptions {
  /** Off-screen GPU RenderTarget / StorageTexture resolution (`512 | 1024 | 2048`, default `1024`). */
  readonly resolution?: UvMeshPaintResolution;
  /** Persistent PBR channels stamped by brushes (default `["albedo", "roughness", "normal"]`). */
  readonly channels?: readonly UvMeshPaintChannel[];
  /** Baking strategy (`"uv-bake" | "decal"`, default `"uv-bake"`). */
  readonly mode?: UvMeshPaintMode;
}

export interface UvPaintBrush {
  readonly kind: UvPaintBrushKind;
  /** World-space brush radius in metres (must be finite and > 0). */
  readonly radius: number;
  /** Optional linear RGB tuple `[r, g, b]` in `[0, 1]` or CSS hex string (defaults to kind preset). */
  readonly color?: UvPaintVec3 | string;
  /** Edge hardness in `[0, 1]` (0 = soft airbrush, 1 = crisp stamp). */
  readonly hardness?: number;
  /** Surface wetness in `[0, 1]` driving low roughness / specular sheen. */
  readonly wetness?: number;
  /** Optional brush opacity multiplier in `(0, 1]` (default `1`). */
  readonly opacity?: number;
  /** Allow stamping triangles facing away from `normal` (default `false`). */
  readonly allowBackface?: boolean;
}

export interface UvPaintBrushPreset {
  readonly code: number;
  readonly defaultColor: UvPaintVec3;
  readonly defaultHardness: number;
  readonly defaultWetness: number;
  readonly dryRoughness: number;
  readonly wetRoughness: number;
  readonly emissiveColor: UvPaintVec3;
  readonly emissiveStrength: number;
  readonly normalRelief: number;
  readonly edgeNoise: number;
}

export const UV_PAINT_BRUSH_PRESETS: Readonly<Record<UvPaintBrushKind, UvPaintBrushPreset>> = Object.freeze({
  paint: Object.freeze({
    code: 0,
    defaultColor: [0.16, 0.56, 0.96] as const,
    defaultHardness: 0.68,
    defaultWetness: 0.45,
    dryRoughness: 0.36,
    wetRoughness: 0.08,
    emissiveColor: [0, 0, 0] as const,
    emissiveStrength: 0,
    normalRelief: 0.25,
    edgeNoise: 0.08
  }),
  mud: Object.freeze({
    code: 1,
    defaultColor: [0.24, 0.16, 0.09] as const,
    defaultHardness: 0.38,
    defaultWetness: 0.35,
    dryRoughness: 0.9,
    wetRoughness: 0.28,
    emissiveColor: [0, 0, 0] as const,
    emissiveStrength: 0,
    normalRelief: 0.65,
    edgeNoise: 0.34
  }),
  burn: Object.freeze({
    code: 2,
    defaultColor: [0.04, 0.03, 0.025] as const,
    defaultHardness: 0.42,
    defaultWetness: 0,
    dryRoughness: 0.94,
    wetRoughness: 0.94,
    emissiveColor: [1.0, 0.32, 0.06] as const,
    emissiveStrength: 0.85,
    normalRelief: 0.4,
    edgeNoise: 0.26
  }),
  blood: Object.freeze({
    code: 3,
    defaultColor: [0.38, 0.02, 0.03] as const,
    defaultHardness: 0.58,
    defaultWetness: 0.88,
    dryRoughness: 0.26,
    wetRoughness: 0.06,
    emissiveColor: [0, 0, 0] as const,
    emissiveStrength: 0,
    normalRelief: 0.3,
    edgeNoise: 0.22
  }),
  scratch: Object.freeze({
    code: 4,
    defaultColor: [0.76, 0.8, 0.84] as const,
    defaultHardness: 0.88,
    defaultWetness: 0,
    dryRoughness: 0.24,
    wetRoughness: 0.18,
    emissiveColor: [0, 0, 0] as const,
    emissiveStrength: 0,
    normalRelief: 0.85,
    edgeNoise: 0.16
  })
});

export interface UvPaintTriangleContact {
  readonly triangleIndex: number;
  readonly closestPoint: readonly [number, number, number];
  readonly barycentric: readonly [number, number, number];
  readonly distance: number;
  readonly uv: readonly [number, number];
  readonly faceNormal: readonly [number, number, number];
  readonly posA: readonly [number, number, number];
  readonly posB: readonly [number, number, number];
  readonly posC: readonly [number, number, number];
  readonly uvA: readonly [number, number];
  readonly uvB: readonly [number, number];
  readonly uvC: readonly [number, number];
  readonly worldToUvScale: number;
}

export interface UvPaintContactFootprint {
  readonly contacts: readonly UvPaintTriangleContact[];
  readonly hitUv: readonly [number, number] | null;
  readonly uvBounds: { readonly minU: number; readonly minV: number; readonly maxU: number; readonly maxV: number } | null;
  readonly estimatedUvRadius: number;
  readonly visitedNodes: number;
}

export interface UvPaintStampCommand {
  readonly sequence: number;
  readonly hitPoint: readonly [number, number, number];
  readonly normal: readonly [number, number, number];
  readonly kind: UvPaintBrushKind;
  readonly kindCode: number;
  readonly radius: number;
  readonly color: readonly [number, number, number];
  readonly hardness: number;
  readonly wetness: number;
  readonly opacity: number;
  readonly touchedTriangles: number;
  readonly uvBounds: { readonly minU: number; readonly minV: number; readonly maxU: number; readonly maxV: number } | null;
}

export interface UvPaintRenderTargetDescriptor {
  readonly channel: UvMeshPaintChannel;
  readonly width: UvMeshPaintResolution;
  readonly height: UvMeshPaintResolution;
  readonly format: "rgba8unorm" | "r8unorm";
  readonly usage: readonly ("render-attachment" | "storage-binding" | "texture-binding")[];
}

export interface UvPaintTexelSample {
  readonly coverage: number;
  readonly albedo: readonly [number, number, number];
  readonly roughness: number;
  readonly normal: readonly [number, number, number];
  readonly emissive: readonly [number, number, number];
}

export interface UvMeshPaintStats {
  readonly resolution: UvMeshPaintResolution;
  readonly shadowResolution: number;
  readonly channels: readonly UvMeshPaintChannel[];
  readonly mode: UvMeshPaintMode;
  readonly triangleCount: number;
  readonly bvhNodeCount: number;
  readonly splatCount: number;
  readonly pendingGpuStamps: number;
  readonly touchedTiles: number;
  readonly coverage: number;
  /** Persistent UV-space painting keeps steady-state scene rendering strictly O(1). */
  readonly steadyStateDrawCalls: 1;
}

export interface UvPaintDualShaderStages {
  readonly vertex: string;
  readonly fragment: string;
}

/* ========================================================================= */
/* Validation & Math Helpers                                                 */
/* ========================================================================= */

const VALID_RESOLUTIONS = new Set<number>(UV_PAINT_RESOLUTIONS);
const VALID_CHANNELS = new Set<string>(UV_PAINT_CHANNELS);
const VALID_MODES = new Set<string>(UV_PAINT_MODES);
const VALID_BRUSH_KINDS = new Set<string>(UV_PAINT_BRUSH_KINDS);

function assertFiniteVec3(v: unknown, label: string): [number, number, number] {
  if (
    !Array.isArray(v) ||
    v.length !== 3 ||
    typeof v[0] !== "number" ||
    typeof v[1] !== "number" ||
    typeof v[2] !== "number" ||
    !Number.isFinite(v[0]) ||
    !Number.isFinite(v[1]) ||
    !Number.isFinite(v[2])
  ) {
    throw new RangeError(`UvMeshPaint: ${label} must contain 3 finite numbers.`);
  }
  return [v[0], v[1], v[2]];
}

function normalizeVec3(v: readonly [number, number, number], label: string): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len <= 1e-8) {
    throw new RangeError(`UvMeshPaint: ${label} must be non-zero.`);
  }
  return [v[0] / len, v[1] / len, v[2] / len];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function parseColorInput(input: UvPaintVec3 | string | undefined, fallback: UvPaintVec3): [number, number, number] {
  if (input === undefined) return [fallback[0], fallback[1], fallback[2]];
  if (Array.isArray(input)) {
    const rgb = assertFiniteVec3(input, "brush.color");
    return [clamp01(rgb[0]), clamp01(rgb[1]), clamp01(rgb[2])];
  }
  if (typeof input === "string") {
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(input.trim())?.[1];
    if (hex) {
      const expand = (c: string) => (hex.length === 3 ? parseInt(c + c, 16) : parseInt(c, 16)) / 255;
      const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
      const r = hex.length === 3 ? expand(hex[0]!) : expand(hex.slice(0, 2));
      const g = hex.length === 3 ? expand(hex[1]!) : expand(hex.slice(2, 4));
      const b = hex.length === 3 ? expand(hex[2]!) : expand(hex.slice(4, 6));
      return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
    }
    throw new RangeError(`UvMeshPaint: brush.color "${input}" must be a #rgb/#rrggbb hex string or [r,g,b] tuple.`);
  }
  throw new RangeError("UvMeshPaint: invalid brush.color value.");
}

function flattenVec3Stream(
  src: Float32Array | readonly number[] | readonly UvPaintVec3[],
  label: string
): Float32Array {
  if (src instanceof Float32Array) {
    if (src.length === 0 || src.length % 3 !== 0) {
      throw new RangeError(`UvMeshPaint: ${label} Float32Array length must be a positive multiple of 3.`);
    }
    for (let i = 0; i < src.length; i += 1) {
      if (!Number.isFinite(src[i]!)) {
        throw new RangeError(`UvMeshPaint: ${label}[${i}] must be finite.`);
      }
    }
    return src;
  }
  if (!Array.isArray(src) || src.length === 0) {
    throw new RangeError(`UvMeshPaint: ${label} must be a non-empty array.`);
  }
  if (typeof src[0] === "number") {
    const flat = src as readonly number[];
    if (flat.length % 3 !== 0) {
      throw new RangeError(`UvMeshPaint: flat ${label} length must be a multiple of 3.`);
    }
    const out = new Float32Array(flat.length);
    for (let i = 0; i < flat.length; i += 1) {
      const v = flat[i]!;
      if (typeof v !== "number" || !Number.isFinite(v)) {
        throw new RangeError(`UvMeshPaint: ${label}[${i}] must be finite.`);
      }
      out[i] = v;
    }
    return out;
  }
  const tuples = src as readonly UvPaintVec3[];
  const out = new Float32Array(tuples.length * 3);
  for (let i = 0; i < tuples.length; i += 1) {
    const t = assertFiniteVec3(tuples[i], `${label}[${i}]`);
    out[i * 3] = t[0];
    out[i * 3 + 1] = t[1];
    out[i * 3 + 2] = t[2];
  }
  return out;
}

function flattenVec2Stream(
  src: Float32Array | readonly number[] | readonly UvPaintVec2[],
  vertexCount: number
): Float32Array {
  if (src instanceof Float32Array) {
    if (src.length !== vertexCount * 2) {
      throw new RangeError(`UvMeshPaint: uvs Float32Array length ${src.length} does not match vertexCount * 2 (${vertexCount * 2}).`);
    }
    for (let i = 0; i < src.length; i += 1) {
      if (!Number.isFinite(src[i]!)) {
        throw new RangeError(`UvMeshPaint: uvs[${i}] must be finite.`);
      }
    }
    return src;
  }
  if (!Array.isArray(src) || src.length === 0) {
    throw new RangeError("UvMeshPaint: uvs must be a non-empty array.");
  }
  if (typeof src[0] === "number") {
    const flat = src as readonly number[];
    if (flat.length !== vertexCount * 2) {
      throw new RangeError(`UvMeshPaint: flat uvs length ${flat.length} does not match vertexCount * 2 (${vertexCount * 2}).`);
    }
    const out = new Float32Array(flat.length);
    for (let i = 0; i < flat.length; i += 1) {
      const v = flat[i]!;
      if (typeof v !== "number" || !Number.isFinite(v)) {
        throw new RangeError(`UvMeshPaint: uvs[${i}] must be finite.`);
      }
      out[i] = v;
    }
    return out;
  }
  const tuples = src as readonly UvPaintVec2[];
  if (tuples.length !== vertexCount) {
    throw new RangeError(`UvMeshPaint: uvs tuple count ${tuples.length} does not match vertexCount (${vertexCount}).`);
  }
  const out = new Float32Array(vertexCount * 2);
  for (let i = 0; i < vertexCount; i += 1) {
    const uv = tuples[i];
    if (!Array.isArray(uv) || uv.length !== 2 || !Number.isFinite(uv[0]) || !Number.isFinite(uv[1])) {
      throw new RangeError(`UvMeshPaint: uvs[${i}] must be a finite [u, v] pair.`);
    }
    out[i * 2] = uv[0];
    out[i * 2 + 1] = uv[1];
  }
  return out;
}

function normalizeIndices(
  indices: Uint16Array | Uint32Array | readonly number[] | undefined,
  vertexCount: number
): Uint32Array {
  if (indices === undefined) {
    if (vertexCount < 3 || vertexCount % 3 !== 0) {
      throw new RangeError("UvMeshPaint: unindexed mesh vertexCount must be a positive multiple of 3.");
    }
    const out = new Uint32Array(vertexCount);
    for (let i = 0; i < vertexCount; i += 1) out[i] = i;
    return out;
  }
  if (indices.length === 0 || indices.length % 3 !== 0) {
    throw new RangeError("UvMeshPaint: indices length must be a positive multiple of 3.");
  }
  const out = new Uint32Array(indices.length);
  for (let i = 0; i < indices.length; i += 1) {
    const idx = indices[i]!;
    if (!Number.isInteger(idx) || idx < 0 || idx >= vertexCount) {
      throw new RangeError(`UvMeshPaint: index ${idx} at [${i}] out of range [0, ${vertexCount - 1}].`);
    }
    out[i] = idx;
  }
  return out;
}

/* ========================================================================= */
/* Exact Closest Point on Triangle (Ericson, Real-Time Collision Detection)  */
/* ========================================================================= */

function closestPointOnTriangle(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number
): {
  readonly point: [number, number, number];
  readonly bary: [number, number, number];
  readonly distSq: number;
} {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) {
    return { point: [ax, ay, az], bary: [1, 0, 0], distSq: apx * apx + apy * apy + apz * apz };
  }

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) {
    return { point: [bx, by, bz], bary: [0, 1, 0], distSq: bpx * bpx + bpy * bpy + bpz * bpz };
  }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const qx = ax + v * abx, qy = ay + v * aby, qz = az + v * abz;
    const dx = px - qx, dy = py - qy, dz = pz - qz;
    return { point: [qx, qy, qz], bary: [1 - v, v, 0], distSq: dx * dx + dy * dy + dz * dz };
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) {
    return { point: [cx, cy, cz], bary: [0, 0, 1], distSq: cpx * cpx + cpy * cpy + cpz * cpz };
  }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const qx = ax + w * acx, qy = ay + w * acy, qz = az + w * acz;
    const dx = px - qx, dy = py - qy, dz = pz - qz;
    return { point: [qx, qy, qz], bary: [1 - w, 0, w], distSq: dx * dx + dy * dy + dz * dz };
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    const qx = bx + w * (cx - bx), qy = by + w * (cy - by), qz = bz + w * (cz - bz);
    const dx = px - qx, dy = py - qy, dz = pz - qz;
    return { point: [qx, qy, qz], bary: [0, 1 - w, w], distSq: dx * dx + dy * dy + dz * dz };
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  const u = 1 - v - w;
  const qx = ax + abx * v + acx * w;
  const qy = ay + aby * v + acy * w;
  const qz = az + abz * v + acz * w;
  const dx = px - qx, dy = py - qy, dz = pz - qz;
  return { point: [qx, qy, qz], bary: [u, v, w], distSq: dx * dx + dy * dy + dz * dz };
}

/* ========================================================================= */
/* Triangle BVH (three-mesh-bvh midpoint-split spatial acceleration)         */
/* ========================================================================= */

interface BvhNode {
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
  readonly left: number;      // -1 for leaf
  readonly right: number;     // -1 for leaf
  readonly triStart: number;  // leaf start in triangleOrder
  readonly triCount: number;  // 0 for interior
}

const MAX_LEAF_TRIANGLES = 4;

/**
 * Spatial Triangle BVH accelerating world-space sphere/brush contact -> UV footprint queries.
 */
export class UvPaintTriangleBvh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  readonly triangleCount: number;
  readonly nodeCount: number;

  private readonly nodes: readonly BvhNode[];
  private readonly triangleOrder: Uint32Array;
  private readonly faceNormals: Float32Array;
  private readonly triWorldToUvScale: Float32Array;

  constructor(mesh: UvPaintMeshData) {
    if (!mesh || typeof mesh !== "object") {
      throw new RangeError("UvPaintTriangleBvh: mesh must be an object with positions and uvs.");
    }
    const positions = flattenVec3Stream(mesh.positions, "positions");
    const vertexCount = positions.length / 3;
    const uvs = flattenVec2Stream(mesh.uvs, vertexCount);
    const indices = normalizeIndices(mesh.indices, vertexCount);
    const normals = mesh.normals
      ? flattenVec3Stream(mesh.normals, "normals")
      : computeVertexNormals(positions, indices);
    if (normals.length !== positions.length) {
      throw new RangeError("UvPaintTriangleBvh: normals length must match positions length.");
    }

    this.positions = positions;
    this.normals = normals;
    this.uvs = uvs;
    this.indices = indices;
    this.triangleCount = indices.length / 3;

    const tc = this.triangleCount;
    const triMinX = new Float32Array(tc);
    const triMinY = new Float32Array(tc);
    const triMinZ = new Float32Array(tc);
    const triMaxX = new Float32Array(tc);
    const triMaxY = new Float32Array(tc);
    const triMaxZ = new Float32Array(tc);
    const triCx = new Float32Array(tc);
    const triCy = new Float32Array(tc);
    const triCz = new Float32Array(tc);
    this.faceNormals = new Float32Array(tc * 3);
    this.triWorldToUvScale = new Float32Array(tc);
    this.triangleOrder = new Uint32Array(tc);

    for (let t = 0; t < tc; t += 1) {
      this.triangleOrder[t] = t;
      const ia = indices[t * 3]!;
      const ib = indices[t * 3 + 1]!;
      const ic = indices[t * 3 + 2]!;

      const ax = positions[ia * 3]!, ay = positions[ia * 3 + 1]!, az = positions[ia * 3 + 2]!;
      const bx = positions[ib * 3]!, by = positions[ib * 3 + 1]!, bz = positions[ib * 3 + 2]!;
      const cx = positions[ic * 3]!, cy = positions[ic * 3 + 1]!, cz = positions[ic * 3 + 2]!;

      triMinX[t] = Math.min(ax, bx, cx);
      triMinY[t] = Math.min(ay, by, cy);
      triMinZ[t] = Math.min(az, bz, cz);
      triMaxX[t] = Math.max(ax, bx, cx);
      triMaxY[t] = Math.max(ay, by, cy);
      triMaxZ[t] = Math.max(az, bz, cz);
      triCx[t] = (ax + bx + cx) / 3;
      triCy[t] = (ay + by + cy) / 3;
      triCz[t] = (az + bz + cz) / 3;

      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      const fnx = e1y * e2z - e1z * e2y;
      const fny = e1z * e2x - e1x * e2z;
      const fnz = e1x * e2y - e1y * e2x;
      const twiceArea3D = Math.hypot(fnx, fny, fnz);
      if (twiceArea3D > 1e-10) {
        this.faceNormals[t * 3] = fnx / twiceArea3D;
        this.faceNormals[t * 3 + 1] = fny / twiceArea3D;
        this.faceNormals[t * 3 + 2] = fnz / twiceArea3D;
      } else {
        this.faceNormals[t * 3] = 0;
        this.faceNormals[t * 3 + 1] = 1;
        this.faceNormals[t * 3 + 2] = 0;
      }

      const ua = uvs[ia * 2]!, va = uvs[ia * 2 + 1]!;
      const ub = uvs[ib * 2]!, vb = uvs[ib * 2 + 1]!;
      const uc = uvs[ic * 2]!, vc = uvs[ic * 2 + 1]!;
      const twiceAreaUv = Math.abs((ub - ua) * (vc - va) - (vb - va) * (uc - ua));
      this.triWorldToUvScale[t] = twiceArea3D > 1e-10 ? Math.sqrt(twiceAreaUv / twiceArea3D) : 0;
    }

    const nodes: BvhNode[] = [];
    const order = this.triangleOrder;

    const buildNode = (start: number, count: number): number => {
      let minX = Number.POSITIVE_INFINITY, minY = Number.POSITIVE_INFINITY, minZ = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY, maxY = Number.NEGATIVE_INFINITY, maxZ = Number.NEGATIVE_INFINITY;
      let cMinX = Number.POSITIVE_INFINITY, cMinY = Number.POSITIVE_INFINITY, cMinZ = Number.POSITIVE_INFINITY;
      let cMaxX = Number.NEGATIVE_INFINITY, cMaxY = Number.NEGATIVE_INFINITY, cMaxZ = Number.NEGATIVE_INFINITY;

      for (let i = start; i < start + count; i += 1) {
        const t = order[i]!;
        if (triMinX[t]! < minX) minX = triMinX[t]!;
        if (triMinY[t]! < minY) minY = triMinY[t]!;
        if (triMinZ[t]! < minZ) minZ = triMinZ[t]!;
        if (triMaxX[t]! > maxX) maxX = triMaxX[t]!;
        if (triMaxY[t]! > maxY) maxY = triMaxY[t]!;
        if (triMaxZ[t]! > maxZ) maxZ = triMaxZ[t]!;

        const cx = triCx[t]!, cy = triCy[t]!, cz = triCz[t]!;
        if (cx < cMinX) cMinX = cx;
        if (cy < cMinY) cMinY = cy;
        if (cz < cMinZ) cMinZ = cz;
        if (cx > cMaxX) cMaxX = cx;
        if (cy > cMaxY) cMaxY = cy;
        if (cz > cMaxZ) cMaxZ = cz;
      }

      const nodeIdx = nodes.length;
      if (count <= MAX_LEAF_TRIANGLES) {
        nodes.push({ minX, minY, minZ, maxX, maxY, maxZ, left: -1, right: -1, triStart: start, triCount: count });
        return nodeIdx;
      }

      const spanX = cMaxX - cMinX;
      const spanY = cMaxY - cMinY;
      const spanZ = cMaxZ - cMinZ;
      const axis = spanX >= spanY && spanX >= spanZ ? 0 : spanY >= spanZ ? 1 : 2;
      const centroidArr = axis === 0 ? triCx : axis === 1 ? triCy : triCz;
      const splitPos = axis === 0 ? (cMinX + cMaxX) * 0.5 : axis === 1 ? (cMinY + cMaxY) * 0.5 : (cMinZ + cMaxZ) * 0.5;

      let leftEnd = start;
      let rightStart = start + count - 1;
      while (leftEnd <= rightStart) {
        if (centroidArr[order[leftEnd]!]! < splitPos) {
          leftEnd += 1;
        } else {
          const tmp = order[leftEnd]!;
          order[leftEnd] = order[rightStart]!;
          order[rightStart] = tmp;
          rightStart -= 1;
        }
      }

      let leftCount = leftEnd - start;
      if (leftCount === 0 || leftCount === count) {
        leftCount = count >> 1;
      }

      // Reserve placeholder slot before recursing
      nodes.push({ minX, minY, minZ, maxX, maxY, maxZ, left: -1, right: -1, triStart: 0, triCount: 0 });
      const leftIdx = buildNode(start, leftCount);
      const rightIdx = buildNode(start + leftCount, count - leftCount);
      nodes[nodeIdx] = { minX, minY, minZ, maxX, maxY, maxZ, left: leftIdx, right: rightIdx, triStart: 0, triCount: 0 };
      return nodeIdx;
    };

    buildNode(0, tc);
    this.nodes = nodes;
    this.nodeCount = nodes.length;
  }

  /**
   * Query all mesh triangles whose closest point to `center` lies within `radius`.
   * Returns exact UV contact coordinates, barycentrics, and traversal telemetry.
   */
  querySphere(
    center: UvPaintVec3,
    radius: number,
    normal?: UvPaintVec3,
    allowBackface = false
  ): UvPaintContactFootprint {
    const c = assertFiniteVec3(center, "hitPoint");
    if (!Number.isFinite(radius) || radius <= 0) {
      throw new RangeError(`UvPaintTriangleBvh.querySphere: radius must be finite and > 0, received ${radius}.`);
    }
    const filterNormal = normal !== undefined ? normalizeVec3(assertFiniteVec3(normal, "normal"), "normal") : null;
    const rSq = radius * radius;

    const contacts: UvPaintTriangleContact[] = [];
    const stack: number[] = [0];
    let visitedNodes = 0;

    let minU = Number.POSITIVE_INFINITY;
    let minV = Number.POSITIVE_INFINITY;
    let maxU = Number.NEGATIVE_INFINITY;
    let maxV = Number.NEGATIVE_INFINITY;
    let closestDist = Number.POSITIVE_INFINITY;
    let closestUv: [number, number] | null = null;
    let uvScaleSum = 0;

    const pos = this.positions;
    const uvs = this.uvs;
    const idx = this.indices;

    while (stack.length > 0) {
      const nodeIdx = stack.pop()!;
      const node = this.nodes[nodeIdx]!;
      visitedNodes += 1;

      const dx = c[0] < node.minX ? node.minX - c[0] : c[0] > node.maxX ? c[0] - node.maxX : 0;
      const dy = c[1] < node.minY ? node.minY - c[1] : c[1] > node.maxY ? c[1] - node.maxY : 0;
      const dz = c[2] < node.minZ ? node.minZ - c[2] : c[2] > node.maxZ ? c[2] - node.maxZ : 0;
      if (dx * dx + dy * dy + dz * dz > rSq) continue;

      if (node.triCount > 0) {
        for (let i = node.triStart; i < node.triStart + node.triCount; i += 1) {
          const t = this.triangleOrder[i]!;
          const fnx = this.faceNormals[t * 3]!;
          const fny = this.faceNormals[t * 3 + 1]!;
          const fnz = this.faceNormals[t * 3 + 2]!;
          if (filterNormal && !allowBackface) {
            const alignment = fnx * filterNormal[0] + fny * filterNormal[1] + fnz * filterNormal[2];
            if (alignment < -0.25) continue;
          }

          const ia = idx[t * 3]!, ib = idx[t * 3 + 1]!, ic = idx[t * 3 + 2]!;
          const ax = pos[ia * 3]!, ay = pos[ia * 3 + 1]!, az = pos[ia * 3 + 2]!;
          const bx = pos[ib * 3]!, by = pos[ib * 3 + 1]!, bz = pos[ib * 3 + 2]!;
          const cx = pos[ic * 3]!, cy = pos[ic * 3 + 1]!, cz = pos[ic * 3 + 2]!;

          const cp = closestPointOnTriangle(c[0], c[1], c[2], ax, ay, az, bx, by, bz, cx, cy, cz);
          if (cp.distSq > rSq) continue;

          const ua = uvs[ia * 2]!, va = uvs[ia * 2 + 1]!;
          const ub = uvs[ib * 2]!, vb = uvs[ib * 2 + 1]!;
          const uc = uvs[ic * 2]!, vc = uvs[ic * 2 + 1]!;
          const hitU = ua * cp.bary[0] + ub * cp.bary[1] + uc * cp.bary[2];
          const hitV = va * cp.bary[0] + vb * cp.bary[1] + vc * cp.bary[2];
          const dist = Math.sqrt(cp.distSq);
          const scale = this.triWorldToUvScale[t]!;

          contacts.push({
            triangleIndex: t,
            closestPoint: cp.point,
            barycentric: cp.bary,
            distance: dist,
            uv: [hitU, hitV],
            faceNormal: [fnx, fny, fnz],
            posA: [ax, ay, az],
            posB: [bx, by, bz],
            posC: [cx, cy, cz],
            uvA: [ua, va],
            uvB: [ub, vb],
            uvC: [uc, vc],
            worldToUvScale: scale
          });

          const rUv = radius * scale;
          minU = Math.min(minU, Math.max(0, Math.min(ua, ub, uc, hitU - rUv)));
          minV = Math.min(minV, Math.max(0, Math.min(va, vb, vc, hitV - rUv)));
          maxU = Math.max(maxU, Math.min(1, Math.max(ua, ub, uc, hitU + rUv)));
          maxV = Math.max(maxV, Math.min(1, Math.max(va, vb, vc, hitV + rUv)));
          uvScaleSum += scale;

          if (dist < closestDist) {
            closestDist = dist;
            closestUv = [hitU, hitV];
          }
        }
      } else {
        if (node.right >= 0) stack.push(node.right);
        if (node.left >= 0) stack.push(node.left);
      }
    }

    const estimatedUvRadius = contacts.length > 0 ? (uvScaleSum / contacts.length) * radius : 0;
    return {
      contacts,
      hitUv: closestUv,
      uvBounds: contacts.length > 0 ? { minU, minV, maxU, maxV } : null,
      estimatedUvRadius,
      visitedNodes
    };
  }
}

function computeVertexNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i]!, ib = indices[i + 1]!, ic = indices[i + 2]!;
    const ax = positions[ia * 3]!, ay = positions[ia * 3 + 1]!, az = positions[ia * 3 + 2]!;
    const bx = positions[ib * 3]!, by = positions[ib * 3 + 1]!, bz = positions[ib * 3 + 2]!;
    const cx = positions[ic * 3]!, cy = positions[ic * 3 + 1]!, cz = positions[ic * 3 + 2]!;
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    normals[ia * 3]! += nx; normals[ia * 3 + 1]! += ny; normals[ia * 3 + 2]! += nz;
    normals[ib * 3]! += nx; normals[ib * 3 + 1]! += ny; normals[ib * 3 + 2]! += nz;
    normals[ic * 3]! += nx; normals[ic * 3 + 1]! += ny; normals[ic * 3 + 2]! += nz;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!);
    if (len > 1e-8) {
      normals[i] = normals[i]! / len;
      normals[i + 1] = normals[i + 1]! / len;
      normals[i + 2] = normals[i + 2]! / len;
    } else {
      normals[i] = 0;
      normals[i + 1] = 1;
      normals[i + 2] = 0;
    }
  }
  return normals;
}

/** Build a spatial Triangle BVH for fast world-to-UV brush contact queries. */
export function buildUvPaintTriangleBvh(mesh: UvPaintMeshData): UvPaintTriangleBvh {
  return new UvPaintTriangleBvh(mesh);
}

/* ========================================================================= */
/* Sparse Tiled CPU Shadow-Mask + Persistent GPU UV-Space Paint Surface      */
/* ========================================================================= */

const SHADOW_TILE_SIZE = 32;
const SHADOW_TEXELS_PER_TILE = SHADOW_TILE_SIZE * SHADOW_TILE_SIZE;

interface ShadowTile {
  readonly mask: Uint8Array;
  readonly albedo: Uint8Array | null;
  readonly roughness: Uint8Array | null;
  readonly normal: Uint8Array | null;
  readonly emissive: Uint8Array | null;
}

/** Deterministic spatial hash for organic brush edge breakup (matches shader hash). */
function brushEdgeNoise3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Persistent UV-space GPU RenderTarget / StorageTexture mesh painting surface with
 * BVH-accelerated world-to-UV brush contact, O(1) steady-state rendering draw-call growth,
 * and a sparse tiled CPU shadow-mask providing exact `.coverage()` and channel readback.
 */
export class UvMeshPaintSurface {
  readonly resolution: UvMeshPaintResolution;
  readonly shadowResolution: number;
  readonly channels: readonly UvMeshPaintChannel[];
  readonly mode: UvMeshPaintMode;
  readonly bvh: UvPaintTriangleBvh;

  private readonly hasAlbedo: boolean;
  private readonly hasRoughness: boolean;
  private readonly hasNormal: boolean;
  private readonly hasEmissive: boolean;

  private readonly tilesPerAxis: number;
  private readonly tiles = new Map<number, ShadowTile>();
  private readonly paintableBits: Uint8Array;
  private readonly paintableTexelCount: number;
  private readonly pendingStamps: UvPaintStampCommand[] = [];

  private totalMaskSum = 0;
  private _splatCount = 0;
  private _stampSeq = 0;
  private _revision = 0;
  private _needsGpuClear = true;

  constructor(mesh: UvPaintMeshData, options: UvMeshPaintOptions = {}) {
    const resolution: UvMeshPaintResolution = options.resolution ?? 1024;
    if (!VALID_RESOLUTIONS.has(resolution)) {
      throw new RangeError(`UvMeshPaintSurface: resolution must be 512, 1024, or 2048, received ${String(resolution)}.`);
    }

    const mode: UvMeshPaintMode = options.mode ?? "uv-bake";
    if (!VALID_MODES.has(mode)) {
      throw new RangeError(`UvMeshPaintSurface: mode must be "uv-bake" or "decal", received "${String(mode)}".`);
    }

    const rawChannels = options.channels ?? (["albedo", "roughness", "normal"] as const);
    if (!Array.isArray(rawChannels) || rawChannels.length === 0) {
      throw new RangeError("UvMeshPaintSurface: channels must be a non-empty array.");
    }
    const deduped: UvMeshPaintChannel[] = [];
    for (const ch of rawChannels) {
      if (!VALID_CHANNELS.has(ch)) {
        throw new RangeError(`UvMeshPaintSurface: unsupported channel "${String(ch)}". Expected albedo | roughness | normal | emissive.`);
      }
      if (!deduped.includes(ch)) deduped.push(ch);
    }

    this.resolution = resolution;
    this.shadowResolution = Math.min(resolution, 256);
    this.tilesPerAxis = this.shadowResolution / SHADOW_TILE_SIZE;
    this.channels = Object.freeze(deduped);
    this.mode = mode;
    this.hasAlbedo = deduped.includes("albedo");
    this.hasRoughness = deduped.includes("roughness");
    this.hasNormal = deduped.includes("normal");
    this.hasEmissive = deduped.includes("emissive");
    this.bvh = new UvPaintTriangleBvh(mesh);

    // Precompute exact set of paintable UV texels occupied by this mesh's UV layout
    const sr = this.shadowResolution;
    this.paintableBits = new Uint8Array(sr * sr);
    let paintableCount = 0;
    const uvs = this.bvh.uvs;
    const indices = this.bvh.indices;

    for (let t = 0; t < this.bvh.triangleCount; t += 1) {
      const ia = indices[t * 3]!, ib = indices[t * 3 + 1]!, ic = indices[t * 3 + 2]!;
      const ua = uvs[ia * 2]!, va = uvs[ia * 2 + 1]!;
      const ub = uvs[ib * 2]!, vb = uvs[ib * 2 + 1]!;
      const uc = uvs[ic * 2]!, vc = uvs[ic * 2 + 1]!;

      const denom = (vb - vc) * (ua - uc) + (uc - ub) * (va - vc);
      if (Math.abs(denom) < 1e-10) continue;
      const invDenom = 1 / denom;

      const minTx = Math.max(0, Math.floor(Math.min(ua, ub, uc) * sr));
      const maxTx = Math.min(sr - 1, Math.floor(Math.max(ua, ub, uc) * sr));
      const minTy = Math.max(0, Math.floor(Math.min(va, vb, vc) * sr));
      const maxTy = Math.min(sr - 1, Math.floor(Math.max(va, vb, vc) * sr));

      for (let ty = minTy; ty <= maxTy; ty += 1) {
        const v = (ty + 0.5) / sr;
        const row = ty * sr;
        for (let tx = minTx; tx <= maxTx; tx += 1) {
          const u = (tx + 0.5) / sr;
          const w0 = ((vb - vc) * (u - uc) + (uc - ub) * (v - vc)) * invDenom;
          const w1 = ((vc - va) * (u - uc) + (ua - uc) * (v - vc)) * invDenom;
          const w2 = 1 - w0 - w1;
          if (w0 >= -1e-4 && w1 >= -1e-4 && w2 >= -1e-4) {
            const bitIdx = row + tx;
            if (this.paintableBits[bitIdx] === 0) {
              this.paintableBits[bitIdx] = 1;
              paintableCount += 1;
            }
          }
        }
      }
    }

    this.paintableTexelCount = Math.max(1, paintableCount);
  }

  get splatCount(): number {
    return this._splatCount;
  }

  get revision(): number {
    return this._revision;
  }

  get needsGpuClear(): boolean {
    return this._needsGpuClear;
  }

  /** Query the BVH for the UV footprint touched by a world-space sphere brush without mutating state. */
  queryContactFootprint(
    hitPoint: UvPaintVec3,
    radius: number,
    normal?: UvPaintVec3,
    allowBackface = false
  ): UvPaintContactFootprint {
    return this.bvh.querySphere(hitPoint, radius, normal, allowBackface);
  }

  /**
   * Stamp a persistent 3D brush (`paint | mud | burn | blood | scratch`) at `hitPoint` onto
   * the mesh's UV-space shadow mask and queue the GPU UV-rasterizer stamp command.
   */
  splat(hitPoint: UvPaintVec3, normal: UvPaintVec3, brush: UvPaintBrush): UvPaintStampCommand {
    const hp = assertFiniteVec3(hitPoint, "hitPoint");
    const hn = normalizeVec3(assertFiniteVec3(normal, "normal"), "normal");

    if (!brush || typeof brush !== "object") {
      throw new RangeError("UvMeshPaintSurface.splat: brush must be an object.");
    }
    if (!VALID_BRUSH_KINDS.has(brush.kind)) {
      throw new RangeError(
        `UvMeshPaintSurface.splat: unsupported brush kind "${String(brush.kind)}". Expected ${UV_PAINT_BRUSH_KINDS.join(" | ")}.`
      );
    }
    if (!Number.isFinite(brush.radius) || brush.radius <= 0) {
      throw new RangeError(`UvMeshPaintSurface.splat: brush.radius must be finite and > 0, received ${brush.radius}.`);
    }

    const preset = UV_PAINT_BRUSH_PRESETS[brush.kind];
    const hardness = brush.hardness ?? preset.defaultHardness;
    if (!Number.isFinite(hardness) || hardness < 0 || hardness > 1) {
      throw new RangeError(`UvMeshPaintSurface.splat: brush.hardness must be in [0, 1], received ${hardness}.`);
    }
    const wetness = brush.wetness ?? preset.defaultWetness;
    if (!Number.isFinite(wetness) || wetness < 0 || wetness > 1) {
      throw new RangeError(`UvMeshPaintSurface.splat: brush.wetness must be in [0, 1], received ${wetness}.`);
    }
    const opacity = brush.opacity ?? 1;
    if (!Number.isFinite(opacity) || opacity <= 0 || opacity > 1) {
      throw new RangeError(`UvMeshPaintSurface.splat: brush.opacity must be in (0, 1], received ${opacity}.`);
    }

    const color = parseColorInput(brush.color, preset.defaultColor);
    const radius = brush.radius;
    const invRadius = 1 / radius;
    const innerEdge = hardness * 0.92;
    const targetRoughness = preset.dryRoughness + (preset.wetRoughness - preset.dryRoughness) * wetness;

    const footprint = this.bvh.querySphere(hp, radius, hn, brush.allowBackface === true);
    const sr = this.shadowResolution;
    const tpa = this.tilesPerAxis;

    for (let ci = 0; ci < footprint.contacts.length; ci += 1) {
      const contact = footprint.contacts[ci]!;
      const [ua, va] = contact.uvA;
      const [ub, vb] = contact.uvB;
      const [uc, vc] = contact.uvC;
      const [ax, ay, az] = contact.posA;
      const [bx, by, bz] = contact.posB;
      const [cx, cy, cz] = contact.posC;

      const denom = (vb - vc) * (ua - uc) + (uc - ub) * (va - vc);
      if (Math.abs(denom) < 1e-10) continue;
      const invDenom = 1 / denom;

      const minTx = Math.max(0, Math.floor(Math.min(ua, ub, uc) * sr));
      const maxTx = Math.min(sr - 1, Math.floor(Math.max(ua, ub, uc) * sr));
      const minTy = Math.max(0, Math.floor(Math.min(va, vb, vc) * sr));
      const maxTy = Math.min(sr - 1, Math.floor(Math.max(va, vb, vc) * sr));

      for (let ty = minTy; ty <= maxTy; ty += 1) {
        const v = (ty + 0.5) / sr;
        const tileY = ty >> 5; // / 32
        const localY = ty & 31;
        const bitRow = ty * sr;

        for (let tx = minTx; tx <= maxTx; tx += 1) {
          const u = (tx + 0.5) / sr;
          const w0 = ((vb - vc) * (u - uc) + (uc - ub) * (v - vc)) * invDenom;
          const w1 = ((vc - va) * (u - uc) + (ua - uc) * (v - vc)) * invDenom;
          const w2 = 1 - w0 - w1;
          if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;

          // Exact 3D world position interpolated across triangle
          const wx = ax * w0 + bx * w1 + cx * w2;
          const wy = ay * w0 + by * w1 + cy * w2;
          const wz = az * w0 + bz * w1 + cz * w2;

          const dx = wx - hp[0];
          const dy = wy - hp[1];
          const dz = wz - hp[2];
          const dist = Math.hypot(dx, dy, dz);
          if (dist >= radius) continue;

          let normDist = dist * invRadius;
          if (preset.edgeNoise > 0) {
            const n = (brushEdgeNoise3(wx * 9.7, wy * 9.7, wz * 9.7) - 0.5) * preset.edgeNoise;
            normDist = clamp01(normDist + n * smoothstep(0.15, 0.9, normDist));
          }
          const falloff = (1 - smoothstep(innerEdge, 1, normDist)) * opacity;
          if (falloff <= 1e-4) continue;

          const tileX = tx >> 5;
          const localX = tx & 31;
          const tile = this.getOrCreateTile(tileY * tpa + tileX);
          const localIdx = (localY << 5) + localX;

          const prevMaskByte = tile.mask[localIdx]!;
          const prevMask = prevMaskByte / 255;
          const nextMask = clamp01(prevMask + falloff * (1 - prevMask));
          const nextMaskByte = Math.round(nextMask * 255);
          if (nextMaskByte > prevMaskByte) {
            tile.mask[localIdx] = nextMaskByte;
            if (this.paintableBits[bitRow + tx] === 1) {
              this.totalMaskSum += nextMaskByte - prevMaskByte;
            }
          }

          if (tile.albedo) {
            const o = localIdx * 3;
            tile.albedo[o] = Math.round(tile.albedo[o]! * (1 - falloff) + color[0] * 255 * falloff);
            tile.albedo[o + 1] = Math.round(tile.albedo[o + 1]! * (1 - falloff) + color[1] * 255 * falloff);
            tile.albedo[o + 2] = Math.round(tile.albedo[o + 2]! * (1 - falloff) + color[2] * 255 * falloff);
          }

          if (tile.roughness) {
            tile.roughness[localIdx] = Math.round(tile.roughness[localIdx]! * (1 - falloff) + targetRoughness * 255 * falloff);
          }

          if (tile.normal) {
            const o = localIdx * 3;
            // Subtle radial rim perturbation for wet meniscus / mud / scratch groove
            const rim = smoothstep(0.5, 0.85, normDist) * (1 - smoothstep(0.85, 1.0, normDist)) * preset.normalRelief;
            const dirLen = Math.max(dist, 1e-4);
            const nrx = clamp01((dx / dirLen) * rim * 0.5 + 0.5);
            const nry = clamp01((dy / dirLen) * rim * 0.5 + 0.5);
            const nrz = clamp01(Math.sqrt(Math.max(0.01, 1 - rim * rim)) * 0.5 + 0.5);
            tile.normal[o] = Math.round(tile.normal[o]! * (1 - falloff) + nrx * 255 * falloff);
            tile.normal[o + 1] = Math.round(tile.normal[o + 1]! * (1 - falloff) + nry * 255 * falloff);
            tile.normal[o + 2] = Math.round(tile.normal[o + 2]! * (1 - falloff) + nrz * 255 * falloff);
          }

          if (tile.emissive && preset.emissiveStrength > 0) {
            const o = localIdx * 3;
            // Burn ember ring peaks along outer char boundary
            const ember = smoothstep(0.25, 0.72, normDist) * (1 - smoothstep(0.75, 1.0, normDist)) * preset.emissiveStrength * opacity;
            tile.emissive[o] = Math.min(255, Math.round(tile.emissive[o]! + preset.emissiveColor[0] * ember * 255));
            tile.emissive[o + 1] = Math.min(255, Math.round(tile.emissive[o + 1]! + preset.emissiveColor[1] * ember * 255));
            tile.emissive[o + 2] = Math.min(255, Math.round(tile.emissive[o + 2]! + preset.emissiveColor[2] * ember * 255));
          }
        }
      }
    }

    this._splatCount += 1;
    this._revision += 1;
    const command: UvPaintStampCommand = {
      sequence: ++this._stampSeq,
      hitPoint: hp,
      normal: hn,
      kind: brush.kind,
      kindCode: preset.code,
      radius,
      color,
      hardness,
      wetness,
      opacity,
      touchedTriangles: footprint.contacts.length,
      uvBounds: footprint.uvBounds
    };
    this.pendingStamps.push(command);
    return command;
  }

  /** Reset all painted channels and coverage to 0 and mark GPU RenderTargets for clear. */
  clear(): void {
    this.tiles.clear();
    this.pendingStamps.length = 0;
    this.totalMaskSum = 0;
    this._splatCount = 0;
    this._needsGpuClear = true;
    this._revision += 1;
  }

  /** Return exact `[0, 1]` painted fraction over the mesh's UV surface. */
  coverage(): number {
    return clamp01(this.totalMaskSum / (255 * this.paintableTexelCount));
  }

  /** Sample the persistent CPU shadow-mask channels at normalized UV `(u, v) in [0, 1]^2`. */
  sampleAtUv(u: number, v: number): UvPaintTexelSample {
    if (!Number.isFinite(u) || !Number.isFinite(v)) {
      throw new RangeError("UvMeshPaintSurface.sampleAtUv: u and v must be finite.");
    }
    const sr = this.shadowResolution;
    const tx = Math.max(0, Math.min(sr - 1, Math.floor(clamp01(u) * sr)));
    const ty = Math.max(0, Math.min(sr - 1, Math.floor(clamp01(v) * sr)));
    const tile = this.tiles.get((ty >> 5) * this.tilesPerAxis + (tx >> 5));
    if (!tile) {
      return {
        coverage: 0,
        albedo: [0, 0, 0],
        roughness: 0.5,
        normal: [0, 0, 1],
        emissive: [0, 0, 0]
      };
    }
    const idx = ((ty & 31) << 5) + (tx & 31);
    const o = idx * 3;
    return {
      coverage: tile.mask[idx]! / 255,
      albedo: tile.albedo
        ? [tile.albedo[o]! / 255, tile.albedo[o + 1]! / 255, tile.albedo[o + 2]! / 255]
        : [0, 0, 0],
      roughness: tile.roughness ? tile.roughness[idx]! / 255 : 0.5,
      normal: tile.normal
        ? [tile.normal[o]! / 255 * 2 - 1, tile.normal[o + 1]! / 255 * 2 - 1, tile.normal[o + 2]! / 255 * 2 - 1]
        : [0, 0, 1],
      emissive: tile.emissive
        ? [tile.emissive[o]! / 255, tile.emissive[o + 1]! / 255, tile.emissive[o + 2]! / 255]
        : [0, 0, 0]
    };
  }

  /**
   * Write the painted albedo and coverage of the CPU shadow mask into `target` as RGBA8 (`shadowResolution`² texels,
   * row `ty` = `floor(v · shadowResolution)`, the same addressing as {@link sampleAtUv}): rgb = painted albedo bytes
   * (linear, as splatted; white when the surface has no albedo channel), a = coverage. Untouched tiles are written as
   * transparent black. Returns `target`.
   */
  writeAlbedoCoverage(target: Uint8Array = new Uint8Array(this.shadowResolution * this.shadowResolution * 4)): Uint8Array {
    const sr = this.shadowResolution;
    if (target.length < sr * sr * 4) {
      throw new RangeError(`UvMeshPaintSurface.writeAlbedoCoverage: target needs ${sr * sr * 4} bytes, got ${target.length}.`);
    }
    target.fill(0, 0, sr * sr * 4);
    for (const [key, tile] of this.tiles) {
      const tileX = (key % this.tilesPerAxis) * 32;
      const tileY = Math.floor(key / this.tilesPerAxis) * 32;
      for (let ly = 0; ly < 32; ly += 1) {
        const ty = tileY + ly;
        if (ty >= sr) break;
        for (let lx = 0; lx < 32; lx += 1) {
          const tx = tileX + lx;
          if (tx >= sr) break;
          const idx = (ly << 5) + lx;
          const a = tile.mask[idx]!;
          if (a === 0) continue;
          const o = (ty * sr + tx) * 4;
          if (tile.albedo) {
            target[o] = tile.albedo[idx * 3]!;
            target[o + 1] = tile.albedo[idx * 3 + 1]!;
            target[o + 2] = tile.albedo[idx * 3 + 2]!;
          } else {
            target[o] = 255;
            target[o + 1] = 255;
            target[o + 2] = 255;
          }
          target[o + 3] = a;
        }
      }
    }
    return target;
  }

  /** Drain queued GPU UV-rasterizer stamp commands for the active render frame. */
  consumePendingStamps(): { readonly clearFirst: boolean; readonly stamps: readonly UvPaintStampCommand[] } {
    const clearFirst = this._needsGpuClear;
    this._needsGpuClear = false;
    const stamps = this.pendingStamps.splice(0, this.pendingStamps.length);
    return { clearFirst, stamps };
  }

  /** Describe the off-screen GPU RenderTarget / StorageTexture attachments required for this surface. */
  getRenderTargetDescriptors(): readonly UvPaintRenderTargetDescriptor[] {
    return this.channels.map((channel) => ({
      channel,
      width: this.resolution,
      height: this.resolution,
      format: channel === "roughness" ? "r8unorm" : "rgba8unorm",
      usage: ["render-attachment", "storage-binding", "texture-binding"] as const
    }));
  }

  /** Return live diagnostics confirming O(1) steady-state draw calls and BVH telemetry. */
  stats(): UvMeshPaintStats {
    return {
      resolution: this.resolution,
      shadowResolution: this.shadowResolution,
      channels: this.channels,
      mode: this.mode,
      triangleCount: this.bvh.triangleCount,
      bvhNodeCount: this.bvh.nodeCount,
      splatCount: this._splatCount,
      pendingGpuStamps: this.pendingStamps.length,
      touchedTiles: this.tiles.size,
      coverage: this.coverage(),
      steadyStateDrawCalls: 1
    };
  }

  private getOrCreateTile(tileKey: number): ShadowTile {
    let tile = this.tiles.get(tileKey);
    if (!tile) {
      const normalBuf = this.hasNormal ? new Uint8Array(SHADOW_TEXELS_PER_TILE * 3) : null;
      if (normalBuf) {
        for (let i = 0; i < SHADOW_TEXELS_PER_TILE; i += 1) {
          normalBuf[i * 3] = 128;
          normalBuf[i * 3 + 1] = 128;
          normalBuf[i * 3 + 2] = 255;
        }
      }
      const roughBuf = this.hasRoughness ? new Uint8Array(SHADOW_TEXELS_PER_TILE) : null;
      if (roughBuf) roughBuf.fill(128);

      tile = {
        mask: new Uint8Array(SHADOW_TEXELS_PER_TILE),
        albedo: this.hasAlbedo ? new Uint8Array(SHADOW_TEXELS_PER_TILE * 3) : null,
        roughness: roughBuf,
        normal: normalBuf,
        emissive: this.hasEmissive ? new Uint8Array(SHADOW_TEXELS_PER_TILE * 3) : null
      };
      this.tiles.set(tileKey, tile);
    }
    return tile;
  }
}

/** Factory creating a persistent UV-space GPU mesh paint surface with BVH contact acceleration. */
export function createUvMeshPaintSurface(
  mesh: UvPaintMeshData,
  options?: UvMeshPaintOptions
): UvMeshPaintSurface {
  return new UvMeshPaintSurface(mesh, options);
}

/* ========================================================================= */
/* Dual Shaders — 1. UV-Space Brush Rasterizer Stamp Pass (GLSL + WGSL)      */
/* ========================================================================= */

const UV_MESH_PAINT_STAMP_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;

uniform mat4 u_modelMatrix;

out vec3 v_worldPos;
out vec3 v_worldNormal;
out vec2 v_uv;

void main() {
  vec4 world = u_modelMatrix * vec4(a_position, 1.0);
  v_worldPos = world.xyz;
  v_worldNormal = normalize(mat3(u_modelMatrix) * a_normal);
  v_uv = a_uv;
  // Rasterize triangles directly into persistent UV texture space
  gl_Position = vec4(a_uv * 2.0 - 1.0, 0.0, 1.0);
}
`;

const UV_MESH_PAINT_STAMP_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;

uniform vec3 u_brushCenter;
uniform vec3 u_brushNormal;
uniform vec3 u_brushColor;
uniform vec4 u_brushParams; // radius, hardness, wetness, opacity
uniform vec4 u_brushMeta;   // kindCode (0..4), edgeNoise, normalRelief, allowBackface

layout(location = 0) out vec4 o_albedo;
layout(location = 1) out vec4 o_roughness;
layout(location = 2) out vec4 o_normal;
layout(location = 3) out vec4 o_emissive;

float a3dBrushHash(vec3 p) {
  return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
}

void main() {
  vec3 nW = normalize(v_worldNormal);
  if (u_brushMeta.w < 0.5 && dot(nW, normalize(u_brushNormal)) < -0.25) {
    discard;
  }

  vec3 delta = v_worldPos - u_brushCenter;
  float dist = length(delta);
  float radius = max(u_brushParams.x, 1e-5);
  if (dist >= radius) {
    discard;
  }

  float normDist = dist / radius;
  float noise = (a3dBrushHash(v_worldPos * 9.7) - 0.5) * u_brushMeta.y;
  normDist = clamp(normDist + noise * smoothstep(0.15, 0.9, normDist), 0.0, 1.0);

  float innerEdge = u_brushParams.y * 0.92;
  float alpha = (1.0 - smoothstep(innerEdge, 1.0, normDist)) * u_brushParams.w;
  if (alpha <= 0.001) {
    discard;
  }

  float kindCode = u_brushMeta.x;
  float wetness = u_brushParams.z;
  float dryRough = kindCode < 0.5 ? 0.36 : (kindCode < 1.5 ? 0.90 : (kindCode < 2.5 ? 0.94 : (kindCode < 3.5 ? 0.26 : 0.24)));
  float wetRough = kindCode < 0.5 ? 0.08 : (kindCode < 1.5 ? 0.28 : (kindCode < 2.5 ? 0.94 : (kindCode < 3.5 ? 0.06 : 0.18)));
  float roughnessVal = mix(dryRough, wetRough, wetness);

  // Meniscus / mud bump / scratch groove radial normal relief
  float rim = smoothstep(0.5, 0.85, normDist) * (1.0 - smoothstep(0.85, 1.0, normDist)) * u_brushMeta.z;
  vec3 radial = delta / max(dist, 1e-4);
  vec3 perturbedN = normalize(vec3(radial.xy * rim, sqrt(max(0.01, 1.0 - rim * rim))));

  // Burn brush (kindCode == 2) emits a hot ember glow along the outer char rim
  float isBurn = (kindCode > 1.5 && kindCode < 2.5) ? 1.0 : 0.0;
  float emberRing = isBurn * smoothstep(0.25, 0.72, normDist) * (1.0 - smoothstep(0.75, 1.0, normDist)) * 0.85 * u_brushParams.w;
  vec3 emissiveCol = vec3(1.0, 0.32, 0.06) * emberRing;

  o_albedo = vec4(u_brushColor, alpha);
  o_roughness = vec4(roughnessVal, roughnessVal, roughnessVal, alpha);
  o_normal = vec4(perturbedN * 0.5 + 0.5, alpha);
  o_emissive = vec4(emissiveCol, max(alpha * isBurn, emberRing));
}
`;

export const UV_MESH_PAINT_STAMP_GLSL: UvPaintDualShaderStages = Object.freeze({
  vertex: UV_MESH_PAINT_STAMP_VERTEX_GLSL,
  fragment: UV_MESH_PAINT_STAMP_FRAGMENT_GLSL
});

const UV_MESH_PAINT_STAMP_VERTEX_WGSL = /* wgsl */ `
struct UvPaintStampUniforms {
  modelMatrix: mat4x4<f32>,
  brushCenter: vec4<f32>, // xyz = hitPoint, w = uvFlipY (1.0 or -1.0)
  brushNormal: vec4<f32>, // xyz = normal, w = allowBackface
  brushColor: vec4<f32>,  // rgb = linear color, w = opacity
  brushParams: vec4<f32>, // radius, hardness, wetness, kindCode
  brushMeta: vec4<f32>,   // edgeNoise, normalRelief, emissiveStrength, pad
};

@group(0) @binding(0) var<uniform> u_stamp: UvPaintStampUniforms;

struct UvPaintVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) worldNormal: vec3<f32>,
  @location(2) uv: vec2<f32>,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> UvPaintVarying {
  let world = u_stamp.modelMatrix * vec4<f32>(a_position, 1.0);
  var out: UvPaintVarying;
  out.worldPos = world.xyz;
  out.worldNormal = normalize((u_stamp.modelMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  let uvClip = a_uv * 2.0 - vec2<f32>(1.0);
  out.position = vec4<f32>(uvClip.x, uvClip.y * u_stamp.brushCenter.w, 0.0, 1.0);
  return out;
}
`;

const UV_MESH_PAINT_STAMP_FRAGMENT_WGSL = /* wgsl */ `
struct UvPaintStampUniforms {
  modelMatrix: mat4x4<f32>,
  brushCenter: vec4<f32>,
  brushNormal: vec4<f32>,
  brushColor: vec4<f32>,
  brushParams: vec4<f32>,
  brushMeta: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u_stamp: UvPaintStampUniforms;

struct UvPaintVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) worldNormal: vec3<f32>,
  @location(2) uv: vec2<f32>,
};

struct UvPaintMrtOutput {
  @location(0) albedo: vec4<f32>,
  @location(1) roughness: vec4<f32>,
  @location(2) normal: vec4<f32>,
  @location(3) emissive: vec4<f32>,
};

fn a3dBrushHash(p: vec3<f32>) -> f32 {
  return fract(sin(dot(p, vec3<f32>(12.9898, 78.233, 37.719))) * 43758.5453);
}

@fragment fn fs_main(v: UvPaintVarying) -> UvPaintMrtOutput {
  let nW = normalize(v.worldNormal);
  if (u_stamp.brushNormal.w < 0.5 && dot(nW, normalize(u_stamp.brushNormal.xyz)) < -0.25) {
    discard;
  }

  let delta = v.worldPos - u_stamp.brushCenter.xyz;
  let dist = length(delta);
  let radius = max(u_stamp.brushParams.x, 1e-5);
  if (dist >= radius) {
    discard;
  }

  var normDist = dist / radius;
  let noise = (a3dBrushHash(v.worldPos * 9.7) - 0.5) * u_stamp.brushMeta.x;
  normDist = clamp(normDist + noise * smoothstep(0.15, 0.9, normDist), 0.0, 1.0);

  let innerEdge = u_stamp.brushParams.y * 0.92;
  let alpha = (1.0 - smoothstep(innerEdge, 1.0, normDist)) * u_stamp.brushColor.w;
  if (alpha <= 0.001) {
    discard;
  }

  let kindCode = u_stamp.brushParams.w;
  let wetness = u_stamp.brushParams.z;
  var dryRough = 0.24;
  var wetRough = 0.18;
  if (kindCode < 0.5) {
    dryRough = 0.36;
    wetRough = 0.08;
  } else if (kindCode < 1.5) {
    dryRough = 0.90;
    wetRough = 0.28;
  } else if (kindCode < 2.5) {
    dryRough = 0.94;
    wetRough = 0.94;
  } else if (kindCode < 3.5) {
    dryRough = 0.26;
    wetRough = 0.06;
  }
  let roughnessVal = mix(dryRough, wetRough, wetness);

  let rim = smoothstep(0.5, 0.85, normDist) * (1.0 - smoothstep(0.85, 1.0, normDist)) * u_stamp.brushMeta.y;
  let radial = delta / max(dist, 1e-4);
  let perturbedN = normalize(vec3<f32>(radial.xy * rim, sqrt(max(0.01, 1.0 - rim * rim))));

  let isBurn = select(0.0, 1.0, kindCode > 1.5 && kindCode < 2.5);
  let emberRing = isBurn * smoothstep(0.25, 0.72, normDist) * (1.0 - smoothstep(0.75, 1.0, normDist)) * u_stamp.brushMeta.z * u_stamp.brushColor.w;
  let emissiveCol = vec3<f32>(1.0, 0.32, 0.06) * emberRing;

  var out: UvPaintMrtOutput;
  out.albedo = vec4<f32>(u_stamp.brushColor.rgb, alpha);
  out.roughness = vec4<f32>(roughnessVal, roughnessVal, roughnessVal, alpha);
  out.normal = vec4<f32>(perturbedN * 0.5 + vec3<f32>(0.5), alpha);
  out.emissive = vec4<f32>(emissiveCol, max(alpha * isBurn, emberRing));
  return out;
}
`;

export const UV_MESH_PAINT_STAMP_WGSL: UvPaintDualShaderStages = Object.freeze({
  vertex: UV_MESH_PAINT_STAMP_VERTEX_WGSL,
  fragment: UV_MESH_PAINT_STAMP_FRAGMENT_WGSL
});

/**
 * WebGPU compute StorageTexture pass that dilates UV island borders by 1 texel into gutter pixels
 * so bilinear/mipmap filtering across UV seams never introduces dark edge fringes.
 */
export const UV_MESH_PAINT_SEAM_DILATE_WGSL = /* wgsl */ `
@group(0) @binding(0) var u_srcMap: texture_2d<f32>;
@group(0) @binding(1) var u_dstMap: texture_storage_2d<rgba8unorm, write>;

@compute @workgroup_size(8, 8, 1)
fn cs_dilate_seams(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dims = textureDimensions(u_srcMap);
  if (gid.x >= dims.x || gid.y >= dims.y) {
    return;
  }
  let coord = vec2<i32>(i32(gid.x), i32(gid.y));
  let center = textureLoad(u_srcMap, coord, 0);
  if (center.a > 0.002) {
    textureStore(u_dstMap, coord, center);
    return;
  }

  var accum = vec4<f32>(0.0);
  var weight = 0.0;
  for (var oy = -1; oy <= 1; oy += 1) {
    for (var ox = -1; ox <= 1; ox += 1) {
      if (ox == 0 && oy == 0) {
        continue;
      }
      let nc = clamp(coord + vec2<i32>(ox, oy), vec2<i32>(0), vec2<i32>(i32(dims.x) - 1, i32(dims.y) - 1));
      let s = textureLoad(u_srcMap, nc, 0);
      if (s.a > 0.002) {
        accum += vec4<f32>(s.rgb * s.a, s.a);
        weight += s.a;
      }
    }
  }

  if (weight > 0.001) {
    textureStore(u_dstMap, coord, vec4<f32>(accum.rgb / weight, accum.a / 8.0));
  } else {
    textureStore(u_dstMap, coord, center);
  }
}
`;

/* ========================================================================= */
/* Dual Shaders — 2. O(1) Mesh Surface Composite Material (GLSL + WGSL)      */
/* ========================================================================= */

const UV_MESH_PAINT_COMPOSITE_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;

uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjection;

out vec3 v_worldPos;
out vec3 v_worldNormal;
out vec2 v_uv;

void main() {
  vec4 world = u_modelMatrix * vec4(a_position, 1.0);
  v_worldPos = world.xyz;
  v_worldNormal = normalize(mat3(u_modelMatrix) * a_normal);
  v_uv = a_uv;
  gl_Position = u_viewProjection * world;
}
`;

const UV_MESH_PAINT_COMPOSITE_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;

uniform vec3 u_baseColor;
uniform float u_baseRoughness;
uniform vec3 u_sunDirection;
uniform vec3 u_cameraPosition;

uniform sampler2D u_paintAlbedo;
uniform sampler2D u_paintRoughness;
uniform sampler2D u_paintNormal;
uniform sampler2D u_paintEmissive;

layout(location = 0) out vec4 o_color;

vec3 a3dRnmBlend(vec3 baseN, vec3 detailN) {
  vec3 t = baseN + vec3(0.0, 0.0, 1.0);
  vec3 u = detailN * vec3(-1.0, -1.0, 1.0);
  return normalize(t * (dot(t, u) / max(t.z, 1e-4)) - u);
}

void main() {
  vec4 pAlbedo = texture(u_paintAlbedo, v_uv);
  vec4 pRough = texture(u_paintRoughness, v_uv);
  vec4 pNorm = texture(u_paintNormal, v_uv);
  vec4 pEmissive = texture(u_paintEmissive, v_uv);

  float mask = pAlbedo.a;
  vec3 albedo = mix(u_baseColor, pAlbedo.rgb, mask);
  float roughness = mix(u_baseRoughness, pRough.r, pRough.a);

  vec3 N = normalize(v_worldNormal);
  vec3 detailN = normalize(pNorm.xyz * 2.0 - 1.0);
  vec3 blendedN = a3dRnmBlend(vec3(0.0, 0.0, 1.0), normalize(mix(vec3(0.0, 0.0, 1.0), detailN, pNorm.a)));
  vec3 upRef = abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(upRef, N));
  vec3 B = cross(N, T);
  N = normalize(mat3(T, B, N) * blendedN);

  vec3 L = normalize(u_sunDirection);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 H = normalize(L + V);
  float ndl = max(dot(N, L), 0.0);
  float ndh = max(dot(N, H), 0.0);
  float specPow = mix(96.0, 4.0, roughness);
  float spec = pow(ndh, specPow) * (1.0 - roughness * 0.75) * 0.35;

  vec3 lit = albedo * (0.2 + 0.8 * ndl) + vec3(spec) + pEmissive.rgb;
  o_color = vec4(lit, 1.0);
}
`;

export const UV_MESH_PAINT_COMPOSITE_GLSL: UvPaintDualShaderStages = Object.freeze({
  vertex: UV_MESH_PAINT_COMPOSITE_VERTEX_GLSL,
  fragment: UV_MESH_PAINT_COMPOSITE_FRAGMENT_GLSL
});

const UV_MESH_PAINT_COMPOSITE_VERTEX_WGSL = /* wgsl */ `
override a3dZeroToOneProjection: bool = false;

struct UvPaintCompositeUniforms {
  modelMatrix: mat4x4<f32>,
  viewProjection: mat4x4<f32>,
  baseColorRoughness: vec4<f32>, // rgb = baseColor, w = baseRoughness
  sunDirection: vec4<f32>,
  cameraPosition: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u_mat: UvPaintCompositeUniforms;

struct CompositeVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) worldNormal: vec3<f32>,
  @location(2) uv: vec2<f32>,
};

fn a3dRasterClip(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> CompositeVarying {
  let world = u_mat.modelMatrix * vec4<f32>(a_position, 1.0);
  var out: CompositeVarying;
  out.worldPos = world.xyz;
  out.worldNormal = normalize((u_mat.modelMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  out.position = a3dRasterClip(u_mat.viewProjection * world);
  return out;
}
`;

const UV_MESH_PAINT_COMPOSITE_FRAGMENT_WGSL = /* wgsl */ `
struct UvPaintCompositeUniforms {
  modelMatrix: mat4x4<f32>,
  viewProjection: mat4x4<f32>,
  baseColorRoughness: vec4<f32>,
  sunDirection: vec4<f32>,
  cameraPosition: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u_mat: UvPaintCompositeUniforms;
@group(0) @binding(1) var u_linearSampler: sampler;
@group(0) @binding(2) var u_paintAlbedo: texture_2d<f32>;
@group(0) @binding(3) var u_paintRoughness: texture_2d<f32>;
@group(0) @binding(4) var u_paintNormal: texture_2d<f32>;
@group(0) @binding(5) var u_paintEmissive: texture_2d<f32>;

struct CompositeVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) worldNormal: vec3<f32>,
  @location(2) uv: vec2<f32>,
};

fn a3dRnmBlend(baseN: vec3<f32>, detailN: vec3<f32>) -> vec3<f32> {
  let t = baseN + vec3<f32>(0.0, 0.0, 1.0);
  let u = detailN * vec3<f32>(-1.0, -1.0, 1.0);
  return normalize(t * (dot(t, u) / max(t.z, 1e-4)) - u);
}

@fragment fn fs_main(v: CompositeVarying) -> @location(0) vec4<f32> {
  let pAlbedo = textureSample(u_paintAlbedo, u_linearSampler, v.uv);
  let pRough = textureSample(u_paintRoughness, u_linearSampler, v.uv);
  let pNorm = textureSample(u_paintNormal, u_linearSampler, v.uv);
  let pEmissive = textureSample(u_paintEmissive, u_linearSampler, v.uv);

  let albedo = mix(u_mat.baseColorRoughness.rgb, pAlbedo.rgb, pAlbedo.a);
  let roughness = mix(u_mat.baseColorRoughness.w, pRough.r, pRough.a);

  var N = normalize(v.worldNormal);
  let detailN = normalize(pNorm.xyz * 2.0 - vec3<f32>(1.0));
  let blendedN = a3dRnmBlend(vec3<f32>(0.0, 0.0, 1.0), normalize(mix(vec3<f32>(0.0, 0.0, 1.0), detailN, pNorm.a)));
  let upRef = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.99);
  let T = normalize(cross(upRef, N));
  let B = cross(N, T);
  N = normalize(mat3x3<f32>(T, B, N) * blendedN);

  let L = normalize(u_mat.sunDirection.xyz);
  let V = normalize(u_mat.cameraPosition.xyz - v.worldPos);
  let H = normalize(L + V);
  let ndl = max(dot(N, L), 0.0);
  let ndh = max(dot(N, H), 0.0);
  let specPow = mix(96.0, 4.0, roughness);
  let spec = pow(ndh, specPow) * (1.0 - roughness * 0.75) * 0.35;

  let lit = albedo * (0.2 + 0.8 * ndl) + vec3<f32>(spec) + pEmissive.rgb;
  return vec4<f32>(lit, 1.0);
}
`;

export const UV_MESH_PAINT_COMPOSITE_WGSL: UvPaintDualShaderStages = Object.freeze({
  vertex: UV_MESH_PAINT_COMPOSITE_VERTEX_WGSL,
  fragment: UV_MESH_PAINT_COMPOSITE_FRAGMENT_WGSL
});
