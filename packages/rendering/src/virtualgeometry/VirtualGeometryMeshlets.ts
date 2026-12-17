/**
 * Aura3D 6.4.0 — UE5 Pillar 1: Browser Nanite Virtual Geometry
 *
 * GPU Meshlets (64-vert / 128-tri, 16-byte quantized vertices, u8x3 micro-indices),
 * backface normal-cone culling, watertight Cluster LOD DAG with monotonic screen-space
 * error bounds, single-pass 4-mip LDS Hi-Z pyramid WGSL builder (odd-dimension `end_cell`
 * safe), two-phase Cluster DAG culling WGSL (<= 8 storage buffers/stage, phase-1 retry
 * list, 4-bucket `drawIndexedIndirect` compaction), and WebGL2 GLSL ES 3.00 +
 * `WEBGL_multi_draw` fallback sharing the exact same binary DAG format.
 *
 * Zero top-level side effects, zero stubs, zero Three.js.
 */

export const MESHLET_MAX_VERTICES = 64 as const;
export const MESHLET_MAX_TRIANGLES = 128 as const;
export const QUANTIZED_VERTEX_STRIDE_BYTES = 16 as const;
export const QUANTIZED_VERTEX_STRIDE_WORDS = 4 as const;
export const MICRO_INDEX_STRIDE_BYTES = 3 as const;
export const HIZ_MIPS_PER_PASS = 4 as const;
export const INDIRECT_DRAW_BUCKET_COUNT = 4 as const;
export const VIRTUAL_GEOMETRY_MAX_STORAGE_BUFFERS = 8 as const;
export const GPU_CLUSTER_STRIDE_FLOATS = 24 as const;

export type VirtualGeometryVec3 = readonly [number, number, number];
export interface VirtualGeometryBoundingSphere { readonly center: VirtualGeometryVec3; readonly radius: number; }

export interface MeshletNormalCone {
  readonly axis: VirtualGeometryVec3;
  /** `sin(halfAngle)` in `[0, 1]`; `>= 1` disables backface cone culling. */
  readonly cutoff: number;
  readonly apex: VirtualGeometryVec3;
  readonly canCull: boolean;
  readonly axisS8: readonly [number, number, number];
  readonly cutoffS8: number;
}

export interface VirtualGeometryMeshInput {
  readonly positions: Float32Array | readonly number[];
  readonly indices?: Uint32Array | Uint16Array | readonly number[];
  readonly normals?: Float32Array | readonly number[];
  readonly uvs?: Float32Array | readonly number[];
  readonly materialIds?: Uint32Array | Uint16Array | readonly number[];
}

export interface BuildMeshletsOptions { readonly maxVertices?: number; readonly maxTriangles?: number; }
export interface BuildClusterLodDagOptions extends BuildMeshletsOptions { readonly maxLodLevels?: number; readonly groupSize?: number; }

export interface MeshletDescriptor {
  readonly id: number; readonly lodLevel: number; readonly bucket: number; readonly materialId: number;
  readonly vertexOffset: number; readonly vertexCount: number; readonly triangleOffset: number; readonly triangleCount: number;
  readonly microIndexOffset: number; readonly firstGlobalIndex: number;
  readonly aabbMin: VirtualGeometryVec3; readonly aabbMax: VirtualGeometryVec3;
  readonly boundingSphere: VirtualGeometryBoundingSphere; readonly normalCone: MeshletNormalCone;
  readonly sourceTriangles: Uint32Array;
}

export interface MeshletBuildResult {
  readonly meshlets: readonly MeshletDescriptor[];
  readonly quantizedVertices: Uint32Array;
  readonly microIndices: Uint8Array;
  readonly globalIndices: Uint32Array;
  readonly totalVertices: number; readonly totalTriangles: number;
  readonly maxVerticesPerMeshlet: number; readonly maxTrianglesPerMeshlet: number;
}

export interface ClusterDagNode extends MeshletDescriptor {
  readonly childGroupId: number; readonly parentGroupId: number;
  readonly ownError: number; readonly parentError: number;
  readonly lodBounds: VirtualGeometryBoundingSphere; readonly parentBounds: VirtualGeometryBoundingSphere;
  readonly isLeaf: boolean; readonly isRoot: boolean;
}

export interface ClusterLodGroup {
  readonly id: number; readonly lodLevel: number;
  readonly childClusterIds: readonly number[]; readonly parentClusterIds: readonly number[];
  readonly bounds: VirtualGeometryBoundingSphere; readonly error: number;
}

export interface ClusterLodDag {
  readonly clusters: readonly ClusterDagNode[];
  readonly groups: readonly ClusterLodGroup[];
  readonly leafClusterIds: readonly number[]; readonly rootClusterIds: readonly number[];
  readonly lodLevelCount: number;
  readonly quantizedVertices: Uint32Array; readonly microIndices: Uint8Array; readonly globalIndices: Uint32Array;
  /** Packed 96-byte (24-float) GPU buffer matching `struct GpuCluster` in `CLUSTER_DAG_CULL_WGSL`. */
  readonly gpuClusterBuffer: Float32Array;
  readonly totalLeafTriangles: number; readonly maxVerticesPerMeshlet: number; readonly maxTrianglesPerMeshlet: number;
}

export interface ClusterDagCamera {
  readonly position: VirtualGeometryVec3;
  readonly fovYRad: number;
  readonly viewportHeightPx: number;
  readonly viewportWidthPx?: number;
  readonly viewProj?: Float32Array | readonly number[];
  /** Clip-space Z range of `viewProj`: `"zero-to-one"` (WebGPU default) or `"neg-one-to-one"` (WebGL2). */
  readonly clipSpaceZ?: "zero-to-one" | "neg-one-to-one";
}

export interface HiZMipLevel { readonly level: number; readonly width: number; readonly height: number; readonly data: Float32Array; }
export interface HiZPyramid {
  readonly width: number; readonly height: number; readonly reversedZ: boolean;
  readonly passCount: number; readonly mips: readonly HiZMipLevel[];
}

export interface SelectClusterDagCutOptions {
  readonly frustumCull?: boolean; readonly coneCull?: boolean; readonly doubleSided?: boolean;
  readonly hizPyramid?: HiZPyramid;
  readonly twoPhaseHiZ?: { readonly prevHiZ: HiZPyramid; readonly currentHiZ: HiZPyramid };
}

export interface ClusterDagCutResult {
  readonly errorThresholdPx: number;
  readonly cutClusterIds: readonly number[]; readonly visibleClusterIds: readonly number[];
  readonly phase1RetryClusterIds: readonly number[]; readonly phase2RescuedClusterIds: readonly number[];
  readonly culledFrustum: number; readonly culledCone: number; readonly culledHiZ: number;
  readonly totalCutTriangles: number; readonly totalVisibleTriangles: number;
  readonly lodHistogram: readonly number[];
}

export interface WebGl2MultiDrawBatch {
  readonly bucket: number; readonly mode: "multi-draw" | "draw-elements-fallback"; readonly indexType: "uint32" | "uint16";
  readonly drawCount: number; readonly clusterIds: Uint32Array; readonly counts: Int32Array; readonly offsets: Int32Array;
  readonly totalIndices: number; readonly totalTriangles: number;
}

export interface BuildWebGl2MultiDrawOptions {
  readonly supportsMultiDraw?: boolean; readonly indexType?: "uint32" | "uint16"; readonly maxDrawsPerBatch?: number;
}

export interface ClusterBoundsTextureData { readonly width: number; readonly height: number; readonly data: Float32Array; }
export interface UnpackedMeshletVertex {
  readonly position: VirtualGeometryVec3; readonly normal: VirtualGeometryVec3; readonly uv: readonly [number, number];
  readonly clusterId: number; readonly bucket: number;
}

/* --- Validation & 16-Byte Quantization Helpers --- */

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

function assertFinite(v: number, label: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new RangeError(`${label} must be a finite number.`);
  return v;
}

function assertIntRange(v: number, min: number, max: number, label: string): number {
  if (!Number.isInteger(v) || v < min || v > max) throw new RangeError(`${label} must be an integer in [${min}, ${max}].`);
  return v;
}

function encodeOctNormalU16(nx: number, ny: number, nz: number): number {
  const len = Math.hypot(nx, ny, nz);
  const [x, y, z] = len > 1e-8 ? [nx / len, ny / len, nz / len] : [0, 1, 0];
  const invL1 = 1 / Math.max(Math.abs(x) + Math.abs(y) + Math.abs(z), 1e-8);
  let ox = x * invL1, oy = y * invL1;
  if (z < 0) { const tx = (1 - Math.abs(oy)) * (ox >= 0 ? 1 : -1); oy = (1 - Math.abs(ox)) * (oy >= 0 ? 1 : -1); ox = tx; }
  return (clamp(Math.round((ox * 0.5 + 0.5) * 255), 0, 255) & 0xff) | ((clamp(Math.round((oy * 0.5 + 0.5) * 255), 0, 255) & 0xff) << 8);
}

function decodeOctNormalU16(packed: number): VirtualGeometryVec3 {
  let nx = (packed & 0xff) * (2 / 255) - 1, ny = ((packed >>> 8) & 0xff) * (2 / 255) - 1;
  const nz = 1 - Math.abs(nx) - Math.abs(ny);
  if (nz < 0) { const t = -nz; nx += nx >= 0 ? -t : t; ny += ny >= 0 ? -t : t; }
  const len = Math.hypot(nx, ny, nz);
  return len > 1e-8 ? [nx / len, ny / len, nz / len] : [0, 1, 0];
}

export function packQuantizedMeshletVertex(
  px: number, py: number, pz: number, nx: number, ny: number, nz: number, u: number, v: number,
  aabbMin: VirtualGeometryVec3, aabbMax: VirtualGeometryVec3,
  clusterId: number, bucket: number, out: Uint32Array, wordOffset: number
): void {
  const sx = aabbMax[0] - aabbMin[0], sy = aabbMax[1] - aabbMin[1], sz = aabbMax[2] - aabbMin[2];
  const qx = sx > 1e-9 ? clamp(Math.round(((px - aabbMin[0]) / sx) * 65535), 0, 65535) : 0;
  const qy = sy > 1e-9 ? clamp(Math.round(((py - aabbMin[1]) / sy) * 65535), 0, 65535) : 0;
  const qz = sz > 1e-9 ? clamp(Math.round(((pz - aabbMin[2]) / sz) * 65535), 0, 65535) : 0;
  out[wordOffset + 0] = ((qx & 0xffff) | ((qy & 0xffff) << 16)) >>> 0;
  out[wordOffset + 1] = ((qz & 0xffff) | ((encodeOctNormalU16(nx, ny, nz) & 0xffff) << 16)) >>> 0;
  out[wordOffset + 2] = ((clamp(Math.round(clamp(u, 0, 1) * 65535), 0, 65535) & 0xffff) |
    ((clamp(Math.round(clamp(v, 0, 1) * 65535), 0, 65535) & 0xffff) << 16)) >>> 0;
  out[wordOffset + 3] = ((clusterId & 0x00ffffff) | ((bucket & 0xff) << 24)) >>> 0;
}

export function unpackQuantizedMeshletVertex(
  quantizedVertices: Uint32Array, wordOffset: number,
  aabbMin: VirtualGeometryVec3, aabbMax: VirtualGeometryVec3
): UnpackedMeshletVertex {
  const w0 = quantizedVertices[wordOffset] ?? 0, w1 = quantizedVertices[wordOffset + 1] ?? 0;
  const w2 = quantizedVertices[wordOffset + 2] ?? 0, w3 = quantizedVertices[wordOffset + 3] ?? 0;
  const inv = 1 / 65535;
  return {
    position: [
      aabbMin[0] + (w0 & 0xffff) * inv * (aabbMax[0] - aabbMin[0]),
      aabbMin[1] + ((w0 >>> 16) & 0xffff) * inv * (aabbMax[1] - aabbMin[1]),
      aabbMin[2] + (w1 & 0xffff) * inv * (aabbMax[2] - aabbMin[2])
    ],
    normal: decodeOctNormalU16((w1 >>> 16) & 0xffff),
    uv: [(w2 & 0xffff) * inv, ((w2 >>> 16) & 0xffff) * inv],
    clusterId: w3 & 0x00ffffff,
    bucket: (w3 >>> 24) & 0xff
  };
}

function expand10(v: number): number {
  let x = clamp(v | 0, 0, 1023);
  x = (x | (x << 16)) & 0x030000ff; x = (x | (x << 8)) & 0x0300f00f;
  x = (x | (x << 4)) & 0x030c30c3; x = (x | (x << 2)) & 0x09249249;
  return x >>> 0;
}

const morton3D = (x: number, y: number, z: number, mx: number, my: number, mz: number, ix: number, iy: number, iz: number): number =>
  ((expand10(Math.floor(clamp((x - mx) * ix, 0, 1) * 1023)) << 2) |
    (expand10(Math.floor(clamp((y - my) * iy, 0, 1) * 1023)) << 1) |
    expand10(Math.floor(clamp((z - mz) * iz, 0, 1) * 1023))) >>> 0;

function normalizeMesh(mesh: VirtualGeometryMeshInput) {
  if (!mesh || !mesh.positions || mesh.positions.length < 9 || mesh.positions.length % 3 !== 0) {
    throw new RangeError("VirtualGeometry: positions must have >= 3 vertices (length >= 9 and divisible by 3).");
  }
  const positions = mesh.positions instanceof Float32Array ? mesh.positions : Float32Array.from(mesh.positions);
  for (let i = 0; i < positions.length; i += 1) assertFinite(positions[i]!, `VirtualGeometry.positions[${i}]`);
  const vertexCount = positions.length / 3;

  let indices: Uint32Array;
  if (mesh.indices !== undefined) {
    if (mesh.indices.length < 3 || mesh.indices.length % 3 !== 0) {
      throw new RangeError("VirtualGeometry: indices length must be >= 3 and divisible by 3.");
    }
    indices = mesh.indices instanceof Uint32Array ? mesh.indices : Uint32Array.from(mesh.indices);
    for (let i = 0; i < indices.length; i += 1) {
      if (!Number.isInteger(indices[i]!) || indices[i]! < 0 || indices[i]! >= vertexCount) {
        throw new RangeError(`VirtualGeometry: index ${indices[i]} out of range [0, ${vertexCount - 1}].`);
      }
    }
  } else {
    const usable = Math.floor(vertexCount / 3) * 3;
    if (usable < 3) throw new RangeError("VirtualGeometry: mesh must contain at least 1 triangle.");
    indices = Uint32Array.from({ length: usable }, (_, i) => i);
  }
  const triCount = indices.length / 3;

  let normals: Float32Array;
  if (mesh.normals !== undefined) {
    if (mesh.normals.length !== positions.length) throw new RangeError("VirtualGeometry: normals length must match positions.");
    normals = mesh.normals instanceof Float32Array ? mesh.normals : Float32Array.from(mesh.normals);
  } else {
    normals = new Float32Array(positions.length);
    for (let t = 0; t < triCount; t += 1) {
      const i0 = indices[t * 3]!, i1 = indices[t * 3 + 1]!, i2 = indices[t * 3 + 2]!;
      const ax = positions[i0 * 3]!, ay = positions[i0 * 3 + 1]!, az = positions[i0 * 3 + 2]!;
      const e1x = positions[i1 * 3]! - ax, e1y = positions[i1 * 3 + 1]! - ay, e1z = positions[i1 * 3 + 2]! - az;
      const e2x = positions[i2 * 3]! - ax, e2y = positions[i2 * 3 + 1]! - ay, e2z = positions[i2 * 3 + 2]! - az;
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      for (const vi of [i0, i1, i2]) { normals[vi * 3]! += nx; normals[vi * 3 + 1]! += ny; normals[vi * 3 + 2]! += nz; }
    }
    for (let v = 0; v < vertexCount; v += 1) {
      const len = Math.hypot(normals[v * 3]!, normals[v * 3 + 1]!, normals[v * 3 + 2]!);
      if (len > 1e-8) { normals[v * 3]! /= len; normals[v * 3 + 1]! /= len; normals[v * 3 + 2]! /= len; }
      else { normals[v * 3] = 0; normals[v * 3 + 1] = 1; normals[v * 3 + 2] = 0; }
    }
  }

  let uvs: Float32Array;
  if (mesh.uvs !== undefined) {
    if (mesh.uvs.length !== vertexCount * 2) throw new RangeError("VirtualGeometry: uvs length must equal vertexCount * 2.");
    uvs = mesh.uvs instanceof Float32Array ? mesh.uvs : Float32Array.from(mesh.uvs);
  } else {
    uvs = new Float32Array(vertexCount * 2);
  }

  let materialIds: Uint32Array;
  if (mesh.materialIds !== undefined) {
    if (mesh.materialIds.length !== triCount) throw new RangeError("VirtualGeometry: materialIds length must equal triangleCount.");
    materialIds = mesh.materialIds instanceof Uint32Array ? mesh.materialIds : Uint32Array.from(mesh.materialIds);
  } else {
    materialIds = new Uint32Array(triCount);
  }
  return { positions, indices, normals, uvs, materialIds, vertexCount, triCount };
}

/* --- Normal Cone Computation & Backface Cone Culling --- */

export function computeMeshletNormalCone(
  positions: Float32Array | readonly number[],
  triangleIndices: Uint32Array | Uint16Array | readonly number[],
  boundingSphere: VirtualGeometryBoundingSphere
): MeshletNormalCone {
  const triCount = Math.floor(triangleIndices.length / 3);
  if (triCount < 1) throw new RangeError("computeMeshletNormalCone: triangleIndices must contain >= 1 triangle.");
  const faceNormals = new Float32Array(triCount * 3);
  let valid = 0, ax = 0, ay = 0, az = 0;
  for (let t = 0; t < triCount; t += 1) {
    const i0 = triangleIndices[t * 3]!, i1 = triangleIndices[t * 3 + 1]!, i2 = triangleIndices[t * 3 + 2]!;
    const p0x = positions[i0 * 3]!, p0y = positions[i0 * 3 + 1]!, p0z = positions[i0 * 3 + 2]!;
    const e1x = positions[i1 * 3]! - p0x, e1y = positions[i1 * 3 + 1]! - p0y, e1z = positions[i1 * 3 + 2]! - p0z;
    const e2x = positions[i2 * 3]! - p0x, e2y = positions[i2 * 3 + 1]! - p0y, e2z = positions[i2 * 3 + 2]! - p0z;
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-10) {
      faceNormals[valid * 3] = nx / len; faceNormals[valid * 3 + 1] = ny / len; faceNormals[valid * 3 + 2] = nz / len;
      ax += nx / len; ay += ny / len; az += nz / len; valid += 1;
    }
  }
  const axisLen = Math.hypot(ax, ay, az);
  if (valid === 0 || axisLen < 1e-6) {
    return { axis: [0, 1, 0], cutoff: 1, apex: boundingSphere.center, canCull: false, axisS8: [0, 127, 0], cutoffS8: 127 };
  }
  ax /= axisLen; ay /= axisLen; az /= axisLen;
  let minDot = 1;
  for (let i = 0; i < valid; i += 1) {
    const d = faceNormals[i * 3]! * ax + faceNormals[i * 3 + 1]! * ay + faceNormals[i * 3 + 2]! * az;
    if (d < minDot) minDot = d;
  }
  const axisS8: readonly [number, number, number] = [clamp(Math.round(ax * 127), -127, 127), clamp(Math.round(ay * 127), -127, 127), clamp(Math.round(az * 127), -127, 127)];
  if (minDot <= 0.05) return { axis: [ax, ay, az], cutoff: 1, apex: boundingSphere.center, canCull: false, axisS8, cutoffS8: 127 };
  const cutoff = Math.sqrt(Math.max(0, 1 - minDot * minDot));
  const [cx, cy, cz] = boundingSphere.center;
  const r = boundingSphere.radius;
  return {
    axis: [ax, ay, az], cutoff, apex: [cx - ax * r, cy - ay * r, cz - az * r],
    canCull: cutoff < 0.995, axisS8, cutoffS8: clamp(Math.ceil(cutoff * 127), -127, 127)
  };
}

export function isMeshletConeCulled(
  cone: MeshletNormalCone, boundingSphere: VirtualGeometryBoundingSphere, cameraPosition: VirtualGeometryVec3
): boolean {
  if (!cone.canCull || cone.cutoff >= 0.995) return false;
  const dx = boundingSphere.center[0] - cameraPosition[0];
  const dy = boundingSphere.center[1] - cameraPosition[1];
  const dz = boundingSphere.center[2] - cameraPosition[2];
  const dist = Math.hypot(dx, dy, dz);
  if (dist <= boundingSphere.radius) return false;
  return dx * cone.axis[0] + dy * cone.axis[1] + dz * cone.axis[2] >= cone.cutoff * dist + boundingSphere.radius * (1 + cone.cutoff);
}

/* --- Deterministic Greedy Meshlet Builder (64-vert / 128-tri) --- */

function computeVertsBounds(positions: Float32Array, vertIds: readonly number[]) {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let cx = 0, cy = 0, cz = 0;
  for (const v of vertIds) {
    const x = positions[v * 3]!, y = positions[v * 3 + 1]!, z = positions[v * 3 + 2]!;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    cx += x; cy += y; cz += z;
  }
  const inv = 1 / Math.max(vertIds.length, 1); cx *= inv; cy *= inv; cz *= inv;
  let maxR2 = 0;
  for (const v of vertIds) {
    const r2 = (positions[v * 3]! - cx) ** 2 + (positions[v * 3 + 1]! - cy) ** 2 + (positions[v * 3 + 2]! - cz) ** 2;
    if (r2 > maxR2) maxR2 = r2;
  }
  return {
    aabbMin: [minX, minY, minZ] as VirtualGeometryVec3,
    aabbMax: [maxX, maxY, maxZ] as VirtualGeometryVec3,
    sphere: { center: [cx, cy, cz] as VirtualGeometryVec3, radius: Math.sqrt(maxR2) }
  };
}

export function buildMeshlets(mesh: VirtualGeometryMeshInput, options: BuildMeshletsOptions = {}): MeshletBuildResult {
  const maxVertices = assertIntRange(options.maxVertices ?? MESHLET_MAX_VERTICES, 3, MESHLET_MAX_VERTICES, "buildMeshlets.maxVertices");
  const maxTriangles = assertIntRange(options.maxTriangles ?? MESHLET_MAX_TRIANGLES, 1, MESHLET_MAX_TRIANGLES, "buildMeshlets.maxTriangles");
  const { positions, indices, normals, uvs, materialIds, vertexCount, triCount } = normalizeMesh(mesh);

  let gMinX = Infinity, gMinY = Infinity, gMinZ = Infinity, gMaxX = -Infinity, gMaxY = -Infinity, gMaxZ = -Infinity;
  const triCx = new Float32Array(triCount), triCy = new Float32Array(triCount), triCz = new Float32Array(triCount);
  const vDeg = new Int32Array(vertexCount);
  for (let t = 0; t < triCount; t += 1) {
    const i0 = indices[t * 3]!, i1 = indices[t * 3 + 1]!, i2 = indices[t * 3 + 2]!;
    vDeg[i0]! += 1; vDeg[i1]! += 1; vDeg[i2]! += 1;
    const cx = (positions[i0 * 3]! + positions[i1 * 3]! + positions[i2 * 3]!) / 3;
    const cy = (positions[i0 * 3 + 1]! + positions[i1 * 3 + 1]! + positions[i2 * 3 + 1]!) / 3;
    const cz = (positions[i0 * 3 + 2]! + positions[i1 * 3 + 2]! + positions[i2 * 3 + 2]!) / 3;
    triCx[t] = cx; triCy[t] = cy; triCz[t] = cz;
    if (cx < gMinX) gMinX = cx; if (cx > gMaxX) gMaxX = cx;
    if (cy < gMinY) gMinY = cy; if (cy > gMaxY) gMaxY = cy;
    if (cz < gMinZ) gMinZ = cz; if (cz > gMaxZ) gMaxZ = cz;
  }

  const adjOff = new Int32Array(vertexCount + 1);
  for (let v = 0; v < vertexCount; v += 1) adjOff[v + 1] = adjOff[v]! + vDeg[v]!;
  const adjCur = adjOff.slice(0, vertexCount), adjTris = new Uint32Array(triCount * 3);
  for (let t = 0; t < triCount; t += 1) {
    for (let k = 0; k < 3; k += 1) { const v = indices[t * 3 + k]!; adjTris[adjCur[v]!] = t; adjCur[v]! += 1; }
  }

  const invX = gMaxX > gMinX ? 1 / (gMaxX - gMinX) : 0, invY = gMaxY > gMinY ? 1 / (gMaxY - gMinY) : 0, invZ = gMaxZ > gMinZ ? 1 / (gMaxZ - gMinZ) : 0;
  const morton = new Uint32Array(triCount), seedOrder = Uint32Array.from({ length: triCount }, (_, i) => i);
  for (let t = 0; t < triCount; t += 1) morton[t] = morton3D(triCx[t]!, triCy[t]!, triCz[t]!, gMinX, gMinY, gMinZ, invX, invY, invZ);
  seedOrder.sort((a, b) => (materialIds[a]! - materialIds[b]!) || (morton[a]! - morton[b]!) || (a - b));

  const triUsed = new Uint8Array(triCount), vStamp = new Int32Array(vertexCount), vLocal = new Int32Array(vertexCount), fStamp = new Int32Array(triCount);
  const meshlets: MeshletDescriptor[] = [], packedChunks: Uint32Array[] = [], microChunks: Uint8Array[] = [];
  const globalIndices = new Uint32Array(triCount * 3), frontier: number[] = [];
  let stamp = 0, seedCursor = 0, totalVerts = 0, totalTris = 0;

  while (seedCursor < triCount) {
    while (seedCursor < triCount && triUsed[seedOrder[seedCursor]!] !== 0) seedCursor += 1;
    if (seedCursor >= triCount) break;
    const seedTri = seedOrder[seedCursor]!, matId = materialIds[seedTri]!, bucket = matId & (INDIRECT_DRAW_BUCKET_COUNT - 1);
    stamp += 1; frontier.length = 0;
    const localVerts: number[] = [], mTris: number[] = [], localMicro: number[] = [];
    let sumCx = 0, sumCy = 0, sumCz = 0;

    const addTri = (t: number) => {
      triUsed[t] = 1; mTris.push(t); sumCx += triCx[t]!; sumCy += triCy[t]!; sumCz += triCz[t]!;
      for (let k = 0; k < 3; k += 1) {
        const v = indices[t * 3 + k]!;
        if (vStamp[v] !== stamp) {
          vStamp[v] = stamp; vLocal[v] = localVerts.length; localVerts.push(v);
          for (let a = adjOff[v]!; a < adjOff[v + 1]!; a += 1) {
            const nt = adjTris[a]!;
            if (triUsed[nt] === 0 && fStamp[nt] !== stamp && materialIds[nt] === matId) { fStamp[nt] = stamp; frontier.push(nt); }
          }
        }
        localMicro.push(vLocal[v]!);
      }
    };
    addTri(seedTri);

    while (mTris.length < maxTriangles && frontier.length > 0) {
      const mcx = sumCx / mTris.length, mcy = sumCy / mTris.length, mcz = sumCz / mTris.length;
      let bestPos = -1, bestNew = 4, bestD2 = Infinity, bestId = Infinity;
      for (let f = frontier.length - 1; f >= 0; f -= 1) {
        const cand = frontier[f]!;
        if (triUsed[cand] !== 0) { frontier[f] = frontier[frontier.length - 1]!; frontier.pop(); continue; }
        const i0 = indices[cand * 3]!, i1 = indices[cand * 3 + 1]!, i2 = indices[cand * 3 + 2]!;
        let addV = 0;
        if (vStamp[i0] !== stamp) addV += 1;
        if (i1 !== i0 && vStamp[i1] !== stamp) addV += 1;
        if (i2 !== i0 && i2 !== i1 && vStamp[i2] !== stamp) addV += 1;
        if (localVerts.length + addV > maxVertices) continue;
        const d2 = (triCx[cand]! - mcx) ** 2 + (triCy[cand]! - mcy) ** 2 + (triCz[cand]! - mcz) ** 2;
        if (addV < bestNew || (addV === bestNew && (d2 < bestD2 - 1e-12 || (Math.abs(d2 - bestD2) <= 1e-12 && cand < bestId)))) {
          bestNew = addV; bestD2 = d2; bestId = cand; bestPos = f;
        }
      }
      if (bestPos < 0) break;
      const chosen = frontier[bestPos]!;
      frontier[bestPos] = frontier[frontier.length - 1]!; frontier.pop();
      addTri(chosen);
    }

    const id = meshlets.length;
    const { aabbMin, aabbMax, sphere } = computeVertsBounds(positions, localVerts);
    const triGlob = new Uint32Array(mTris.length * 3);
    for (let i = 0; i < mTris.length; i += 1) {
      const t = mTris[i]!;
      triGlob[i * 3] = indices[t * 3]!; triGlob[i * 3 + 1] = indices[t * 3 + 1]!; triGlob[i * 3 + 2] = indices[t * 3 + 2]!;
    }
    const normalCone = computeMeshletNormalCone(positions, triGlob, sphere);
    const packed = new Uint32Array(localVerts.length * QUANTIZED_VERTEX_STRIDE_WORDS);
    for (let i = 0; i < localVerts.length; i += 1) {
      const v = localVerts[i]!;
      packQuantizedMeshletVertex(
        positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!,
        normals[v * 3]!, normals[v * 3 + 1]!, normals[v * 3 + 2]!, uvs[v * 2]!, uvs[v * 2 + 1]!,
        aabbMin, aabbMax, id, bucket, packed, i * QUANTIZED_VERTEX_STRIDE_WORDS
      );
    }
    const microArr = Uint8Array.from(localMicro), firstGlobalIndex = totalTris * 3;
    for (let i = 0; i < localMicro.length; i += 1) globalIndices[firstGlobalIndex + i] = totalVerts + localMicro[i]!;

    meshlets.push({
      id, lodLevel: 0, bucket, materialId: matId, vertexOffset: totalVerts, vertexCount: localVerts.length,
      triangleOffset: totalTris, triangleCount: mTris.length, microIndexOffset: totalTris * MICRO_INDEX_STRIDE_BYTES,
      firstGlobalIndex, aabbMin, aabbMax, boundingSphere: sphere, normalCone, sourceTriangles: Uint32Array.from(mTris)
    });
    packedChunks.push(packed); microChunks.push(microArr);
    totalVerts += localVerts.length; totalTris += mTris.length;
  }

  const quantizedVertices = new Uint32Array(totalVerts * QUANTIZED_VERTEX_STRIDE_WORDS);
  let off = 0; for (const c of packedChunks) { quantizedVertices.set(c, off); off += c.length; }
  const microIndices = new Uint8Array(totalTris * MICRO_INDEX_STRIDE_BYTES);
  off = 0; for (const c of microChunks) { microIndices.set(c, off); off += c.length; }
  return { meshlets, quantizedVertices, microIndices, globalIndices, totalVertices: totalVerts, totalTriangles: totalTris, maxVerticesPerMeshlet: maxVertices, maxTrianglesPerMeshlet: maxTriangles };
}

/* --- Cluster LOD DAG Builder & Watertight Residency Cut Selector --- */

function enclosingSphere(spheres: readonly VirtualGeometryBoundingSphere[]): VirtualGeometryBoundingSphere {
  let cx = 0, cy = 0, cz = 0;
  for (const s of spheres) { cx += s.center[0]; cy += s.center[1]; cz += s.center[2]; }
  const inv = 1 / Math.max(spheres.length, 1); cx *= inv; cy *= inv; cz *= inv;
  let radius = 0;
  for (const s of spheres) radius = Math.max(radius, Math.hypot(s.center[0] - cx, s.center[1] - cy, s.center[2] - cz) + s.radius);
  return { center: [cx, cy, cz], radius };
}

function simplifyGroupMesh(
  positions: Float32Array, normals: Float32Array, uvs: Float32Array,
  groupIndices: Uint32Array, lockedGlobal: ReadonlySet<number>, targetTris: number
) {
  const g2l = new Map<number, number>(), l2g: number[] = [];
  const lTris = new Uint32Array(groupIndices.length);
  for (let i = 0; i < groupIndices.length; i += 1) {
    const gv = groupIndices[i]!;
    let lv = g2l.get(gv);
    if (lv === undefined) { lv = l2g.length; g2l.set(gv, lv); l2g.push(gv); }
    lTris[i] = lv;
  }
  const vCount = l2g.length, triCount = lTris.length / 3;
  const pos = new Float32Array(vCount * 3), norm = new Float32Array(vCount * 3), uv = new Float32Array(vCount * 2);
  const locked = new Uint8Array(vCount), parent = Int32Array.from({ length: vCount }, (_, i) => i), disp = new Float32Array(vCount);
  for (let i = 0; i < vCount; i += 1) {
    const gv = l2g[i]!;
    pos.set(positions.subarray(gv * 3, gv * 3 + 3), i * 3);
    norm.set(normals.subarray(gv * 3, gv * 3 + 3), i * 3);
    uv[i * 2] = uvs[gv * 2]!; uv[i * 2 + 1] = uvs[gv * 2 + 1]!;
    locked[i] = lockedGlobal.has(gv) ? 1 : 0;
  }
  const find = (a: number): number => {
    let r = a; while (parent[r]! !== r) r = parent[r]!;
    let c = a; while (parent[c]! !== r) { const n = parent[c]!; parent[c] = r; c = n; }
    return r;
  };

  const edgeMap = new Map<number, { u: number; v: number; len: number; bnd: boolean }>();
  for (let t = 0; t < triCount; t += 1) {
    const a = lTris[t * 3]!, b = lTris[t * 3 + 1]!, c = lTris[t * 3 + 2]!;
    for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
      const u = p < q ? p : q, v = p < q ? q : p, key = u * vCount + v;
      if (!edgeMap.has(key)) {
        edgeMap.set(key, {
          u, v, len: Math.hypot(pos[u * 3]! - pos[v * 3]!, pos[u * 3 + 1]! - pos[v * 3 + 1]!, pos[u * 3 + 2]! - pos[v * 3 + 2]!),
          bnd: locked[u] === 1 || locked[v] === 1
        });
      }
    }
  }
  const edges = Array.from(edgeMap.values()).sort((a, b) =>
    (Number(a.bnd) - Number(b.bnd)) || (Math.abs(a.len - b.len) > 1e-12 ? a.len - b.len : (a.u - b.u) || (a.v - b.v))
  );

  let aliveTris = triCount, maxError = 0;
  const alive = new Uint8Array(triCount).fill(1);
  for (const allowBnd of [false, true]) {
    for (const e of edges) {
      if (aliveTris <= targetTris) break;
      if (!allowBnd && e.bnd) continue;
      const ru = find(e.u), rv = find(e.v);
      if (ru === rv || (!allowBnd && (locked[ru] === 1 || locked[rv] === 1))) continue;
      const [dst, src] = locked[rv] === 1 && locked[ru] === 0 ? [rv, ru] : [ru, rv];
      const mid = locked[dst] === 0 && locked[src] === 0;
      const nx = mid ? 0.5 * (pos[dst * 3]! + pos[src * 3]!) : pos[dst * 3]!;
      const ny = mid ? 0.5 * (pos[dst * 3 + 1]! + pos[src * 3 + 1]!) : pos[dst * 3 + 1]!;
      const nz = mid ? 0.5 * (pos[dst * 3 + 2]! + pos[src * 3 + 2]!) : pos[dst * 3 + 2]!;
      let degen = 0;
      for (let t = 0; t < triCount; t += 1) {
        if (alive[t] === 0) continue;
        const a = find(lTris[t * 3]!), b = find(lTris[t * 3 + 1]!), c = find(lTris[t * 3 + 2]!);
        const ra = a === src ? dst : a, rb = b === src ? dst : b, rc = c === src ? dst : c;
        if (ra === rb || rb === rc || ra === rc) degen += 1;
      }
      if (degen === 0 || aliveTris - degen < 1) continue;
      const dDstX = nx - pos[dst * 3]!, dDstY = ny - pos[dst * 3 + 1]!, dDstZ = nz - pos[dst * 3 + 2]!;
      const dSrcX = nx - pos[src * 3]!, dSrcY = ny - pos[src * 3 + 1]!, dSrcZ = nz - pos[src * 3 + 2]!;
      const perpDst = Math.abs(dDstX * norm[dst * 3]! + dDstY * norm[dst * 3 + 1]! + dDstZ * norm[dst * 3 + 2]!);
      const perpSrc = Math.abs(dSrcX * norm[src * 3]! + dSrcY * norm[src * 3 + 1]! + dSrcZ * norm[src * 3 + 2]!);
      const err = Math.max(
        disp[dst]! + Math.hypot(perpDst, 0.05 * Math.hypot(dDstX, dDstY, dDstZ)),
        disp[src]! + Math.hypot(perpSrc, 0.05 * Math.hypot(dSrcX, dSrcY, dSrcZ))
      );
      parent[src] = dst; pos[dst * 3] = nx; pos[dst * 3 + 1] = ny; pos[dst * 3 + 2] = nz;
      const nmx = norm[dst * 3]! + norm[src * 3]!, nmy = norm[dst * 3 + 1]! + norm[src * 3 + 1]!, nmz = norm[dst * 3 + 2]! + norm[src * 3 + 2]!;
      const nl = Math.hypot(nmx, nmy, nmz);
      if (nl > 1e-8) { norm[dst * 3] = nmx / nl; norm[dst * 3 + 1] = nmy / nl; norm[dst * 3 + 2] = nmz / nl; }
      uv[dst * 2] = 0.5 * (uv[dst * 2]! + uv[src * 2]!); uv[dst * 2 + 1] = 0.5 * (uv[dst * 2 + 1]! + uv[src * 2 + 1]!);
      disp[dst] = err; if (err > maxError) maxError = err;
      for (let t = 0; t < triCount; t += 1) {
        if (alive[t] === 0) continue;
        const a = find(lTris[t * 3]!), b = find(lTris[t * 3 + 1]!), c = find(lTris[t * 3 + 2]!);
        if (a === b || b === c || a === c) { alive[t] = 0; aliveTris -= 1; }
      }
    }
  }

  const remap = new Map<number, number>();
  const outPos: number[] = [], outNorm: number[] = [], outUv: number[] = [], outIdx: number[] = [];
  for (let t = 0; t < triCount; t += 1) {
    if (alive[t] === 0) continue;
    for (let k = 0; k < 3; k += 1) {
      const r = find(lTris[t * 3 + k]!);
      let ci = remap.get(r);
      if (ci === undefined) {
        ci = remap.size; remap.set(r, ci);
        outPos.push(pos[r * 3]!, pos[r * 3 + 1]!, pos[r * 3 + 2]!);
        outNorm.push(norm[r * 3]!, norm[r * 3 + 1]!, norm[r * 3 + 2]!);
        outUv.push(uv[r * 2]!, uv[r * 2 + 1]!);
      }
      outIdx.push(ci);
    }
  }
  return { positions: Float32Array.from(outPos), normals: Float32Array.from(outNorm), uvs: Float32Array.from(outUv), indices: Uint32Array.from(outIdx), maxError };
}

interface DagBuildRec {
  id: number; lodLevel: number; bucket: number; materialId: number;
  aabbMin: VirtualGeometryVec3; aabbMax: VirtualGeometryVec3;
  boundingSphere: VirtualGeometryBoundingSphere; normalCone: MeshletNormalCone;
  lodBounds: VirtualGeometryBoundingSphere; parentBounds: VirtualGeometryBoundingSphere;
  ownError: number; parentError: number; childGroupId: number; parentGroupId: number;
  isLeaf: boolean; isRoot: boolean; sourceTriangles: Uint32Array;
  qVerts: Uint32Array; micro: Uint8Array; vertexCount: number; triangleCount: number;
  wPos: Float32Array; wNorm: Float32Array; wUv: Float32Array; wIdx: Uint32Array;
}

export function buildClusterLodDag(mesh: VirtualGeometryMeshInput, options: BuildClusterLodDagOptions = {}): ClusterLodDag {
  const maxVertices = assertIntRange(options.maxVertices ?? MESHLET_MAX_VERTICES, 3, MESHLET_MAX_VERTICES, "buildClusterLodDag.maxVertices");
  const maxTriangles = assertIntRange(options.maxTriangles ?? MESHLET_MAX_TRIANGLES, 1, MESHLET_MAX_TRIANGLES, "buildClusterLodDag.maxTriangles");
  const maxLodLevels = assertIntRange(options.maxLodLevels ?? 6, 1, 12, "buildClusterLodDag.maxLodLevels");
  const groupSize = assertIntRange(options.groupSize ?? 4, 2, 8, "buildClusterLodDag.groupSize");

  const norm = normalizeMesh(mesh);
  const lod0 = buildMeshlets(mesh, { maxVertices, maxTriangles });
  const recs: DagBuildRec[] = [], groups: ClusterLodGroup[] = [];
  let activeIds: number[] = [];

  const pushFromMeshlet = (
    m: MeshletDescriptor, build: MeshletBuildResult, lodLevel: number, ownError: number, lodBounds: VirtualGeometryBoundingSphere,
    childGroupId: number, isLeaf: boolean, wPos: Float32Array, wNorm: Float32Array, wUv: Float32Array, srcIdx: Uint32Array
  ): number => {
    const id = recs.length, wIdx = new Uint32Array(m.triangleCount * 3);
    for (let i = 0; i < m.triangleCount; i += 1) {
      const t = m.sourceTriangles[i]!;
      wIdx[i * 3] = srcIdx[t * 3]!; wIdx[i * 3 + 1] = srcIdx[t * 3 + 1]!; wIdx[i * 3 + 2] = srcIdx[t * 3 + 2]!;
    }
    recs.push({
      id, lodLevel, bucket: m.bucket, materialId: m.materialId, aabbMin: m.aabbMin, aabbMax: m.aabbMax,
      boundingSphere: m.boundingSphere, normalCone: m.normalCone, lodBounds, parentBounds: lodBounds,
      ownError, parentError: Infinity, childGroupId, parentGroupId: -1, isLeaf, isRoot: true,
      sourceTriangles: m.sourceTriangles,
      qVerts: build.quantizedVertices.slice(m.vertexOffset * 4, (m.vertexOffset + m.vertexCount) * 4),
      micro: build.microIndices.slice(m.microIndexOffset, m.microIndexOffset + m.triangleCount * 3),
      vertexCount: m.vertexCount, triangleCount: m.triangleCount, wPos, wNorm, wUv, wIdx
    });
    return id;
  };

  for (const m of lod0.meshlets) {
    activeIds.push(pushFromMeshlet(m, lod0, 0, 0, m.boundingSphere, -1, true, norm.positions, norm.normals, norm.uvs, norm.indices));
  }

  let highestLod = 0;
  const vKey = (p: Float32Array, i: number) => `${Math.round(p[i * 3]! * 1e4)}:${Math.round(p[i * 3 + 1]! * 1e4)}:${Math.round(p[i * 3 + 2]! * 1e4)}`;

  for (let lod = 0; lod < maxLodLevels - 1 && activeIds.length > 1; lod += 1) {
    const byMat = new Map<number, number[]>();
    for (const cid of activeIds) {
      const m = recs[cid]!.materialId;
      const list = byMat.get(m); if (list) list.push(cid); else byMat.set(m, [cid]);
    }
    const nextActive: number[] = [];
    let grew = false;

    for (const [matId, matCids] of byMat.entries()) {
      if (matCids.length <= 1) { nextActive.push(...matCids); continue; }
      const globalUse = new Map<string, number>();
      let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (const cid of matCids) {
        const r = recs[cid]!, [x, y, z] = r.boundingSphere.center;
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
        const seen = new Set<string>();
        for (let i = 0; i < r.wIdx.length; i += 1) seen.add(vKey(r.wPos, r.wIdx[i]!));
        for (const k of seen) globalUse.set(k, (globalUse.get(k) ?? 0) + 1);
      }
      const ix = maxX > minX ? 1 / (maxX - minX) : 0, iy = maxY > minY ? 1 / (maxY - minY) : 0, iz = maxZ > minZ ? 1 / (maxZ - minZ) : 0;
      matCids.sort((a, b) => {
        const ca = recs[a]!.boundingSphere.center, cb = recs[b]!.boundingSphere.center;
        return (morton3D(ca[0], ca[1], ca[2], minX, minY, minZ, ix, iy, iz) - morton3D(cb[0], cb[1], cb[2], minX, minY, minZ, ix, iy, iz)) || (a - b);
      });

      for (let i = 0; i < matCids.length; ) {
        const rem = matCids.length - i;
        const take = rem <= groupSize + 1 && rem > groupSize ? Math.ceil(rem / 2) : Math.min(groupSize, rem);
        const childIds = matCids.slice(i, i + take);
        i += take;
        if (childIds.length < 2) { nextActive.push(...childIds); continue; }

        const k2m = new Map<string, number>(), gUse = new Map<string, number>();
        const mPos: number[] = [], mNorm: number[] = [], mUv: number[] = [], mIdx: number[] = [];
        for (const cid of childIds) {
          const r = recs[cid]!, seen = new Set<string>();
          for (let j = 0; j < r.wIdx.length; j += 1) {
            const vi = r.wIdx[j]!, k = vKey(r.wPos, vi);
            seen.add(k);
            let mi = k2m.get(k);
            if (mi === undefined) {
              mi = k2m.size; k2m.set(k, mi);
              mPos.push(r.wPos[vi * 3]!, r.wPos[vi * 3 + 1]!, r.wPos[vi * 3 + 2]!);
              mNorm.push(r.wNorm[vi * 3]!, r.wNorm[vi * 3 + 1]!, r.wNorm[vi * 3 + 2]!);
              mUv.push(r.wUv[vi * 2]!, r.wUv[vi * 2 + 1]!);
            }
            mIdx.push(mi);
          }
          for (const k of seen) gUse.set(k, (gUse.get(k) ?? 0) + 1);
        }
        const lockedVerts = new Set<number>();
        for (const [k, mi] of k2m.entries()) if ((globalUse.get(k) ?? 0) > (gUse.get(k) ?? 0)) lockedVerts.add(mi);

        const groupBounds = enclosingSphere(childIds.map((c) => recs[c]!.lodBounds));
        const maxChildErr = Math.max(...childIds.map((c) => recs[c]!.ownError));
        const simp = simplifyGroupMesh(Float32Array.from(mPos), Float32Array.from(mNorm), Float32Array.from(mUv), Uint32Array.from(mIdx), lockedVerts, Math.max(1, Math.floor((mIdx.length / 3) * 0.5)));
        const groupErr = Math.max(maxChildErr + Math.max(1e-5, groupBounds.radius * 1e-4), simp.maxError, Math.max(1e-5, groupBounds.radius * 0.005 * (lod + 1)));

        const pBuild = buildMeshlets(
          { positions: simp.positions, normals: simp.normals, uvs: simp.uvs, indices: simp.indices, materialIds: new Uint32Array(simp.indices.length / 3).fill(matId) },
          { maxVertices, maxTriangles }
        );
        const groupId = groups.length, parentIds: number[] = [];
        for (const pm of pBuild.meshlets) {
          const pid = pushFromMeshlet(pm, pBuild, lod + 1, groupErr, groupBounds, groupId, false, simp.positions, simp.normals, simp.uvs, simp.indices);
          parentIds.push(pid); nextActive.push(pid);
        }
        for (const cid of childIds) {
          const ch = recs[cid]!;
          ch.parentGroupId = groupId; ch.parentError = groupErr; ch.parentBounds = groupBounds; ch.isRoot = false;
        }
        groups.push({ id: groupId, lodLevel: lod + 1, childClusterIds: childIds, parentClusterIds: parentIds, bounds: groupBounds, error: groupErr });
        grew = true; highestLod = lod + 1;
      }
    }
    if (!grew) break;
    activeIds = nextActive;
  }

  let totalVerts = 0, totalTris = 0;
  for (const r of recs) { totalVerts += r.vertexCount; totalTris += r.triangleCount; }
  const quantizedVertices = new Uint32Array(totalVerts * 4);
  const microIndices = new Uint8Array(totalTris * 3);
  const globalIndices = new Uint32Array(totalTris * 3);
  const gpuClusterBuffer = new Float32Array(recs.length * GPU_CLUSTER_STRIDE_FLOATS);
  const gpuU32 = new Uint32Array(gpuClusterBuffer.buffer);
  const clusters: ClusterDagNode[] = [], leafClusterIds: number[] = [], rootClusterIds: number[] = [];
  let vCur = 0, tCur = 0;

  for (const r of recs) {
    const firstGlobalIndex = tCur * 3, microIndexOffset = tCur * 3;
    for (let i = 0; i < r.vertexCount; i += 1) {
      const dst = (vCur + i) * 4, src = i * 4;
      quantizedVertices[dst] = r.qVerts[src]!; quantizedVertices[dst + 1] = r.qVerts[src + 1]!;
      quantizedVertices[dst + 2] = r.qVerts[src + 2]!;
      quantizedVertices[dst + 3] = ((r.id & 0x00ffffff) | ((r.bucket & 0xff) << 24)) >>> 0;
    }
    microIndices.set(r.micro, microIndexOffset);
    for (let i = 0; i < r.triangleCount * 3; i += 1) globalIndices[firstGlobalIndex + i] = vCur + r.micro[i]!;

    const base = r.id * GPU_CLUSTER_STRIDE_FLOATS;
    gpuClusterBuffer.set([
      ...r.boundingSphere.center, r.boundingSphere.radius,
      ...r.lodBounds.center, r.lodBounds.radius,
      ...r.parentBounds.center, r.parentBounds.radius,
      ...r.normalCone.axis, r.normalCone.canCull ? r.normalCone.cutoff : 1.0,
      r.ownError, Number.isFinite(r.parentError) ? r.parentError : 1e30
    ], base);
    gpuU32[base + 18] = firstGlobalIndex >>> 0; gpuU32[base + 19] = (r.triangleCount * 3) >>> 0;
    gpuU32[base + 20] = vCur >>> 0; gpuU32[base + 21] = ((r.bucket & 3) | (r.isRoot ? 8 : 0)) >>> 0;
    gpuU32[base + 22] = r.lodLevel >>> 0; gpuU32[base + 23] = r.id >>> 0;

    if (r.isLeaf) leafClusterIds.push(r.id);
    if (r.isRoot) rootClusterIds.push(r.id);
    clusters.push({
      id: r.id, lodLevel: r.lodLevel, bucket: r.bucket, materialId: r.materialId,
      vertexOffset: vCur, vertexCount: r.vertexCount, triangleOffset: tCur, triangleCount: r.triangleCount,
      microIndexOffset, firstGlobalIndex, aabbMin: r.aabbMin, aabbMax: r.aabbMax,
      boundingSphere: r.boundingSphere, normalCone: r.normalCone, sourceTriangles: r.sourceTriangles,
      childGroupId: r.childGroupId, parentGroupId: r.parentGroupId, ownError: r.ownError, parentError: r.parentError,
      lodBounds: r.lodBounds, parentBounds: r.parentBounds, isLeaf: r.isLeaf, isRoot: r.isRoot
    });
    vCur += r.vertexCount; tCur += r.triangleCount;
  }

  return {
    clusters, groups, leafClusterIds, rootClusterIds, lodLevelCount: highestLod + 1,
    quantizedVertices, microIndices, globalIndices, gpuClusterBuffer,
    totalLeafTriangles: lod0.totalTriangles, maxVerticesPerMeshlet: maxVertices, maxTrianglesPerMeshlet: maxTriangles
  };
}

export function computeClusterProjectedErrorPx(
  bounds: VirtualGeometryBoundingSphere, geometricError: number, camera: ClusterDagCamera
): number {
  if (!Number.isFinite(geometricError)) return Infinity;
  if (geometricError <= 0) return 0;
  const dist = Math.max(1e-4, Math.hypot(bounds.center[0] - camera.position[0], bounds.center[1] - camera.position[1], bounds.center[2] - camera.position[2]) - bounds.radius);
  return (geometricError * (1 / Math.max(Math.tan(camera.fovYRad * 0.5), 1e-6)) * camera.viewportHeightPx * 0.5) / dist;
}

function extractFrustumPlanes(
  m: Float32Array | readonly number[],
  clipSpaceZ: "zero-to-one" | "neg-one-to-one" = "zero-to-one"
): readonly [number, number, number, number][] {
  const row = (r: number) => [m[r]!, m[r + 4]!, m[r + 8]!, m[r + 12]!] as const;
  const [r0, r1, r2, r3] = [row(0), row(1), row(2), row(3)];
  const nearPlane: [number, number, number, number] =
    clipSpaceZ === "neg-one-to-one"
      ? [r3[0] + r2[0], r3[1] + r2[1], r3[2] + r2[2], r3[3] + r2[3]]
      : [r2[0], r2[1], r2[2], r2[3]];
  const raw: [number, number, number, number][] = [
    [r3[0] + r0[0], r3[1] + r0[1], r3[2] + r0[2], r3[3] + r0[3]],
    [r3[0] - r0[0], r3[1] - r0[1], r3[2] - r0[2], r3[3] - r0[3]],
    [r3[0] + r1[0], r3[1] + r1[1], r3[2] + r1[2], r3[3] + r1[3]],
    [r3[0] - r1[0], r3[1] - r1[1], r3[2] - r1[2], r3[3] - r1[3]],
    nearPlane,
    [r3[0] - r2[0], r3[1] - r2[1], r3[2] - r2[2], r3[3] - r2[3]]
  ];
  return raw.map(([a, b, c, d]) => { const inv = 1 / Math.max(Math.hypot(a, b, c), 1e-8); return [a * inv, b * inv, c * inv, d * inv]; });
}

function projectSphereRect(
  sphere: VirtualGeometryBoundingSphere,
  m: Float32Array | readonly number[],
  clipSpaceZ: "zero-to-one" | "neg-one-to-one" = "zero-to-one"
) {
  const [cx, cy, cz] = sphere.center, r = sphere.radius;
  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity, minDepth = Infinity, maxDepth = -Infinity;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const px = cx + sx * r, py = cy + sy * r, pz = cz + sz * r;
    const cw = m[3]! * px + m[7]! * py + m[11]! * pz + m[15]!;
    if (cw <= 1e-4) return null;
    const u = ((m[0]! * px + m[4]! * py + m[8]! * pz + m[12]!) / cw) * 0.5 + 0.5;
    const v = 0.5 - ((m[1]! * px + m[5]! * py + m[9]! * pz + m[13]!) / cw) * 0.5;
    const rawZ = (m[2]! * px + m[6]! * py + m[10]! * pz + m[14]!) / cw;
    const d = clamp(clipSpaceZ === "neg-one-to-one" ? rawZ * 0.5 + 0.5 : rawZ, 0, 1);
    if (u < minU) minU = u; if (u > maxU) maxU = u; if (v < minV) minV = v; if (v > maxV) maxV = v;
    if (d < minDepth) minDepth = d; if (d > maxDepth) maxDepth = d;
  }
  return { minU: clamp(minU, 0, 1), minV: clamp(minV, 0, 1), maxU: clamp(maxU, 0, 1), maxV: clamp(maxV, 0, 1), minDepth, maxDepth };
}

/* --- Conservative 4-Mip Hi-Z Pyramid Builder (Odd-Dimension end_cell Safe) --- */

export function buildHiZPyramid4Mip(
  depthBuffer: Float32Array | readonly number[], width: number, height: number, options: { readonly reversedZ?: boolean } = {}
): HiZPyramid {
  assertIntRange(width, 1, 16384, "buildHiZPyramid4Mip.width");
  assertIntRange(height, 1, 16384, "buildHiZPyramid4Mip.height");
  if (depthBuffer.length !== width * height) {
    throw new RangeError(`buildHiZPyramid4Mip: depthBuffer length (${depthBuffer.length}) must equal width * height (${width * height}).`);
  }
  const reversedZ = options.reversedZ === true;
  const combine = (a: number, b: number) => (reversedZ ? (a < b ? a : b) : (a > b ? a : b));
  const mip0 = depthBuffer instanceof Float32Array ? new Float32Array(depthBuffer) : Float32Array.from(depthBuffer);
  for (let i = 0; i < mip0.length; i += 1) assertFinite(mip0[i]!, `buildHiZPyramid4Mip.depthBuffer[${i}]`);

  const mips: HiZMipLevel[] = [{ level: 0, width, height, data: mip0 }];
  let srcW = width, srcH = height, src = mip0, level = 1;
  while (srcW > 1 || srcH > 1) {
    const dstW = Math.max(1, srcW >>> 1), dstH = Math.max(1, srcH >>> 1), dst = new Float32Array(dstW * dstH);
    const oddW = (srcW & 1) !== 0 && srcW > 1, oddH = (srcH & 1) !== 0 && srcH > 1;
    for (let y = 0; y < dstH; y += 1) {
      const sy0 = y * 2, sy1 = Math.min(sy0 + 1, srcH - 1), endY = oddH && y === dstH - 1, sy2 = endY ? Math.min(sy0 + 2, srcH - 1) : sy1;
      for (let x = 0; x < dstW; x += 1) {
        const sx0 = x * 2, sx1 = Math.min(sx0 + 1, srcW - 1), endX = oddW && x === dstW - 1, sx2 = endX ? Math.min(sx0 + 2, srcW - 1) : sx1;
        let d = combine(combine(src[sy0 * srcW + sx0]!, src[sy0 * srcW + sx1]!), combine(src[sy1 * srcW + sx0]!, src[sy1 * srcW + sx1]!));
        if (endX) d = combine(d, combine(src[sy0 * srcW + sx2]!, src[sy1 * srcW + sx2]!));
        if (endY) d = combine(d, combine(src[sy2 * srcW + sx0]!, src[sy2 * srcW + sx1]!));
        if (endX && endY) d = combine(d, src[sy2 * srcW + sx2]!);
        dst[y * dstW + x] = d;
      }
    }
    mips.push({ level, width: dstW, height: dstH, data: dst });
    srcW = dstW; srcH = dstH; src = dst; level += 1;
  }
  return { width, height, reversedZ, passCount: mips.length <= 1 ? 0 : Math.ceil((mips.length - 1) / HIZ_MIPS_PER_PASS), mips };
}

export function sampleHiZRectDepth(pyramid: HiZPyramid, minU: number, minV: number, maxU: number, maxV: number): number {
  const spanPx = Math.max((maxU - minU) * pyramid.width, (maxV - minV) * pyramid.height, 1);
  const mip = pyramid.mips[clamp(Math.ceil(Math.log2(spanPx)), 0, pyramid.mips.length - 1)]!;
  const x0 = clamp(Math.floor(minU * mip.width), 0, mip.width - 1), x1 = clamp(Math.floor(maxU * mip.width), 0, mip.width - 1);
  const y0 = clamp(Math.floor(minV * mip.height), 0, mip.height - 1), y1 = clamp(Math.floor(maxV * mip.height), 0, mip.height - 1);
  let res = mip.data[y0 * mip.width + x0]!;
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
    const v = mip.data[y * mip.width + x]!;
    res = pyramid.reversedZ ? (v < res ? v : res) : (v > res ? v : res);
  }
  return res;
}

export function selectClusterDagCut(
  dag: ClusterLodDag, camera: ClusterDagCamera, errorThresholdPx: number, options: SelectClusterDagCutOptions = {}
): ClusterDagCutResult {
  if (assertFinite(errorThresholdPx, "selectClusterDagCut.errorThresholdPx") <= 0) {
    throw new RangeError("selectClusterDagCut.errorThresholdPx must be > 0.");
  }
  if (assertFinite(camera.fovYRad, "selectClusterDagCut.camera.fovYRad") <= 0 || camera.fovYRad >= Math.PI) {
    throw new RangeError("selectClusterDagCut.camera.fovYRad must be in (0, PI).");
  }
  if (assertFinite(camera.viewportHeightPx, "selectClusterDagCut.camera.viewportHeightPx") <= 0) {
    throw new RangeError("selectClusterDagCut.camera.viewportHeightPx must be > 0.");
  }
  for (let i = 0; i < 3; i += 1) assertFinite(camera.position[i]!, `selectClusterDagCut.camera.position[${i}]`);

  const clipZ = camera.clipSpaceZ ?? "zero-to-one";
  const planes = options.frustumCull !== false && camera.viewProj ? extractFrustumPlanes(camera.viewProj, clipZ) : null;
  const coneCull = options.coneCull !== false && options.doubleSided !== true;
  const cutClusterIds: number[] = [], visibleClusterIds: number[] = [], phase1RetryClusterIds: number[] = [], phase2RescuedClusterIds: number[] = [];
  const lodHistogram = new Array<number>(dag.lodLevelCount).fill(0);
  let culledFrustum = 0, culledCone = 0, culledHiZ = 0, totalCutTriangles = 0, totalVisibleTriangles = 0;

  const occluded = (c: ClusterDagNode, hiz: HiZPyramid): boolean => {
    if (!camera.viewProj) return false;
    const rect = projectSphereRect(c.boundingSphere, camera.viewProj, clipZ);
    if (!rect) return false;
    const d = sampleHiZRectDepth(hiz, rect.minU, rect.minV, rect.maxU, rect.maxV);
    return hiz.reversedZ ? rect.maxDepth < d : rect.minDepth > d;
  };

  for (const c of dag.clusters) {
    const ownPx = computeClusterProjectedErrorPx(c.lodBounds, c.ownError, camera);
    const parentPx = c.isRoot ? Infinity : computeClusterProjectedErrorPx(c.parentBounds, c.parentError, camera);
    if (!(ownPx <= errorThresholdPx && parentPx > errorThresholdPx)) continue;
    cutClusterIds.push(c.id); totalCutTriangles += c.triangleCount; lodHistogram[c.lodLevel] = (lodHistogram[c.lodLevel] ?? 0) + 1;

    if (planes && planes.some((p) => p[0] * c.boundingSphere.center[0] + p[1] * c.boundingSphere.center[1] + p[2] * c.boundingSphere.center[2] + p[3] < -c.boundingSphere.radius)) {
      culledFrustum += 1; continue;
    }
    if (coneCull && isMeshletConeCulled(c.normalCone, c.boundingSphere, camera.position)) { culledCone += 1; continue; }
    if (options.twoPhaseHiZ) {
      if (occluded(c, options.twoPhaseHiZ.prevHiZ)) {
        phase1RetryClusterIds.push(c.id);
        if (occluded(c, options.twoPhaseHiZ.currentHiZ)) { culledHiZ += 1; continue; }
        phase2RescuedClusterIds.push(c.id);
      }
    } else if (options.hizPyramid && occluded(c, options.hizPyramid)) { culledHiZ += 1; continue; }

    visibleClusterIds.push(c.id); totalVisibleTriangles += c.triangleCount;
  }

  return {
    errorThresholdPx, cutClusterIds, visibleClusterIds, phase1RetryClusterIds, phase2RescuedClusterIds,
    culledFrustum, culledCone, culledHiZ, totalCutTriangles, totalVisibleTriangles, lodHistogram
  };
}

/* --- WebGL2 WEBGL_multi_draw Batching & Cluster Bounds Texture --- */

export function packClusterBoundsTexture(dag: ClusterLodDag): ClusterBoundsTextureData {
  const height = Math.max(1, dag.clusters.length), data = new Float32Array(2 * height * 4);
  for (let i = 0; i < dag.clusters.length; i += 1) {
    const c = dag.clusters[i]!;
    data.set([c.aabbMin[0], c.aabbMin[1], c.aabbMin[2], c.lodLevel, c.aabbMax[0] - c.aabbMin[0], c.aabbMax[1] - c.aabbMin[1], c.aabbMax[2] - c.aabbMin[2], c.bucket], i * 8);
  }
  return { width: 2, height, data };
}

export function buildWebGl2MultiDrawBatches(
  dag: ClusterLodDag, cut: ClusterDagCutResult, options: BuildWebGl2MultiDrawOptions = {}
): readonly WebGl2MultiDrawBatch[] {
  const indexType = options.indexType ?? "uint32";
  if (indexType !== "uint32" && indexType !== "uint16") throw new RangeError(`buildWebGl2MultiDrawBatches: invalid indexType "${String(indexType)}".`);
  const maxDraws = assertIntRange(options.maxDrawsPerBatch ?? 4096, 1, 65536, "buildWebGl2MultiDrawBatches.maxDrawsPerBatch");
  const mode = options.supportsMultiDraw !== false ? "multi-draw" : "draw-elements-fallback";
  const bpi = indexType === "uint32" ? 4 : 2;
  const buckets: ClusterDagNode[][] = Array.from({ length: INDIRECT_DRAW_BUCKET_COUNT }, () => []);
  for (const cid of cut.visibleClusterIds) {
    const c = dag.clusters[cid];
    if (!c) throw new RangeError(`buildWebGl2MultiDrawBatches: invalid cluster id ${cid}.`);
    buckets[c.bucket & (INDIRECT_DRAW_BUCKET_COUNT - 1)]!.push(c);
  }
  const batches: WebGl2MultiDrawBatch[] = [];
  for (let b = 0; b < INDIRECT_DRAW_BUCKET_COUNT; b += 1) {
    const list = buckets[b]!;
    for (let s = 0; s < list.length; s += maxDraws) {
      const slice = list.slice(s, s + maxDraws), n = slice.length;
      const clusterIds = new Uint32Array(n), counts = new Int32Array(n), offsets = new Int32Array(n);
      let totalIndices = 0, totalTriangles = 0;
      for (let i = 0; i < n; i += 1) {
        const c = slice[i]!;
        clusterIds[i] = c.id; counts[i] = c.triangleCount * 3; offsets[i] = c.firstGlobalIndex * bpi;
        totalIndices += c.triangleCount * 3; totalTriangles += c.triangleCount;
      }
      batches.push({ bucket: b, mode, indexType, drawCount: n, clusterIds, counts, offsets, totalIndices, totalTriangles });
    }
  }
  return batches;
}

/* --- Native WebGPU WGSL Shaders (<= 8 Storage Buffers / Stage) --- */

/** Single-pass 4-mip LDS (16x16 -> 1x1) Hi-Z builder with odd-dimension `end_cell` safety (0 storage buffers). */
export const HIZ_BUILD_4MIP_WGSL = /* wgsl */ `
struct HiZUniforms {
  src_size: vec2<u32>, mip1_size: vec2<u32>, mip2_size: vec2<u32>, mip3_size: vec2<u32>, mip4_size: vec2<u32>,
  mip_count: u32, is_reversed_z: u32,
};
@group(0) @binding(0) var<uniform> params: HiZUniforms;
@group(0) @binding(1) var src_depth: texture_2d<f32>;
@group(0) @binding(2) var dst_mip1: texture_storage_2d<r32float, write>;
@group(0) @binding(3) var dst_mip2: texture_storage_2d<r32float, write>;
@group(0) @binding(4) var dst_mip3: texture_storage_2d<r32float, write>;
@group(0) @binding(5) var dst_mip4: texture_storage_2d<r32float, write>;
var<workgroup> lds_depth: array<f32, 256>;

fn combine_depth(a: f32, b: f32) -> f32 { return select(max(a, b), min(a, b), params.is_reversed_z != 0u); }
fn load_src(coord: vec2<u32>) -> f32 {
  let c = min(coord, vec2<u32>(max(params.src_size.x, 1u) - 1u, max(params.src_size.y, 1u) - 1u));
  return textureLoad(src_depth, vec2<i32>(i32(c.x), i32(c.y)), 0).r;
}
fn reduce_lds_cell(lx: u32, ly: u32, tile_dim: u32, dst_coord: vec2<u32>, prev_size: vec2<u32>, dst_size: vec2<u32>) -> f32 {
  let sx = lx * 2u; let sy = ly * 2u; let lim = tile_dim - 1u;
  var d = combine_depth(
    combine_depth(lds_depth[sy * 16u + sx], lds_depth[sy * 16u + min(sx + 1u, lim)]),
    combine_depth(lds_depth[min(sy + 1u, lim) * 16u + sx], lds_depth[min(sy + 1u, lim) * 16u + min(sx + 1u, lim)])
  );
  let end_cell_x = ((prev_size.x & 1u) != 0u) && (prev_size.x > 1u) && (dst_coord.x == dst_size.x - 1u);
  let end_cell_y = ((prev_size.y & 1u) != 0u) && (prev_size.y > 1u) && (dst_coord.y == dst_size.y - 1u);
  if (end_cell_x && sx + 2u < tile_dim) {
    d = combine_depth(d, combine_depth(lds_depth[sy * 16u + sx + 2u], lds_depth[min(sy + 1u, lim) * 16u + sx + 2u]));
  }
  if (end_cell_y && sy + 2u < tile_dim) {
    d = combine_depth(d, combine_depth(lds_depth[(sy + 2u) * 16u + sx], lds_depth[(sy + 2u) * 16u + min(sx + 1u, lim)]));
  }
  if (end_cell_x && end_cell_y && sx + 2u < tile_dim && sy + 2u < tile_dim) {
    d = combine_depth(d, lds_depth[(sy + 2u) * 16u + sx + 2u]);
  }
  return d;
}

@compute @workgroup_size(16, 16, 1)
fn cs_main(@builtin(workgroup_id) wg_id: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let lx = lid.x; let ly = lid.y;
  lds_depth[ly * 16u + lx] = load_src(wg_id.xy * 16u + lid.xy);
  workgroupBarrier();

  var d1: f32 = 0.0;
  let valid1 = params.mip_count >= 1u && lx < 8u && ly < 8u;
  if (valid1) {
    let dst = wg_id.xy * 8u + lid.xy;
    if (dst.x < params.mip1_size.x && dst.y < params.mip1_size.y) {
      d1 = reduce_lds_cell(lx, ly, 16u, dst, params.src_size, params.mip1_size);
      let end_cell_x = ((params.src_size.x & 1u) != 0u) && (params.src_size.x > 1u) && (dst.x == params.mip1_size.x - 1u);
      let end_cell_y = ((params.src_size.y & 1u) != 0u) && (params.src_size.y > 1u) && (dst.y == params.mip1_size.y - 1u);
      let gx = dst.x * 2u; let gy = dst.y * 2u;
      if (end_cell_x) { d1 = combine_depth(d1, combine_depth(load_src(vec2<u32>(gx + 2u, gy)), load_src(vec2<u32>(gx + 2u, gy + 1u)))); }
      if (end_cell_y) { d1 = combine_depth(d1, combine_depth(load_src(vec2<u32>(gx, gy + 2u)), load_src(vec2<u32>(gx + 1u, gy + 2u)))); }
      if (end_cell_x && end_cell_y) { d1 = combine_depth(d1, load_src(vec2<u32>(gx + 2u, gy + 2u))); }
      textureStore(dst_mip1, vec2<i32>(i32(dst.x), i32(dst.y)), vec4<f32>(d1, 0.0, 0.0, 1.0));
    }
  }
  workgroupBarrier();
  if (valid1) { lds_depth[ly * 16u + lx] = d1; }
  workgroupBarrier();

  var d2: f32 = 0.0;
  let valid2 = params.mip_count >= 2u && lx < 4u && ly < 4u;
  if (valid2) {
    let dst = wg_id.xy * 4u + lid.xy;
    if (dst.x < params.mip2_size.x && dst.y < params.mip2_size.y) {
      d2 = reduce_lds_cell(lx, ly, 8u, dst, params.mip1_size, params.mip2_size);
      textureStore(dst_mip2, vec2<i32>(i32(dst.x), i32(dst.y)), vec4<f32>(d2, 0.0, 0.0, 1.0));
    }
  }
  workgroupBarrier();
  if (valid2) { lds_depth[ly * 16u + lx] = d2; }
  workgroupBarrier();

  var d3: f32 = 0.0;
  let valid3 = params.mip_count >= 3u && lx < 2u && ly < 2u;
  if (valid3) {
    let dst = wg_id.xy * 2u + lid.xy;
    if (dst.x < params.mip3_size.x && dst.y < params.mip3_size.y) {
      d3 = reduce_lds_cell(lx, ly, 4u, dst, params.mip2_size, params.mip3_size);
      textureStore(dst_mip3, vec2<i32>(i32(dst.x), i32(dst.y)), vec4<f32>(d3, 0.0, 0.0, 1.0));
    }
  }
  workgroupBarrier();
  if (valid3) { lds_depth[ly * 16u + lx] = d3; }
  workgroupBarrier();

  if (params.mip_count >= 4u && lx == 0u && ly == 0u) {
    let dst = wg_id.xy;
    if (dst.x < params.mip4_size.x && dst.y < params.mip4_size.y) {
      let d4 = combine_depth(combine_depth(lds_depth[0u], lds_depth[1u]), combine_depth(lds_depth[16u], lds_depth[17u]));
      textureStore(dst_mip4, vec2<i32>(i32(dst.x), i32(dst.y)), vec4<f32>(d4, 0.0, 0.0, 1.0));
    }
  }
}
`;

/** Two-phase Cluster DAG culling + phase-1 retry list + 4-bucket `drawIndexedIndirect` compaction (5 storage buffers <= 8). */
export const CLUSTER_DAG_CULL_WGSL = /* wgsl */ `
struct CullUniforms {
  view_proj: mat4x4<f32>,
  frustum_planes: array<vec4<f32>, 6>,
  camera_pos: vec4<f32>,    // xyz = cameraPos, w = cot(fovY * 0.5) * viewportHeight * 0.5
  cull_params: vec4<f32>,   // x = errorThresholdPx, y = hizW, z = hizH, w = hizMipCount
  dispatch_meta: vec4<u32>, // x = clusterCount, y = phase (0|1), z = maxDrawsPerBucket, w = flags
};
struct GpuCluster {
  cull_sphere: vec4<f32>, lod_sphere: vec4<f32>, parent_sphere: vec4<f32>,
  cone_axis_cutoff: vec4<f32>, errors_and_draw: vec4<f32>, meta: vec4<u32>,
};
struct CullCounters {
  retry_count: atomic<u32>,
  bucket_counts: array<atomic<u32>, 4>,
  culled_frustum: atomic<u32>, culled_cone: atomic<u32>, culled_hiz: atomic<u32>,
};
struct DrawIndexedIndirectArgs {
  index_count: u32, instance_count: u32, first_index: u32, base_vertex: i32, first_instance: u32,
};

@group(0) @binding(0) var<uniform> params: CullUniforms;
@group(0) @binding(1) var hiz_texture: texture_2d<f32>;
@group(0) @binding(2) var<storage, read> clusters: array<GpuCluster>;
@group(0) @binding(3) var<storage, read_write> retry_ids: array<u32>;
@group(0) @binding(4) var<storage, read_write> counters: CullCounters;
@group(0) @binding(5) var<storage, read_write> indirect_args: array<DrawIndexedIndirectArgs>;
@group(0) @binding(6) var<storage, read_write> visible_cluster_meta: array<u32>;

fn project_error_px(sphere: vec4<f32>, geo_error: f32) -> f32 {
  if (geo_error <= 0.0) { return 0.0; }
  return (geo_error * params.camera_pos.w) / max(1e-4, length(sphere.xyz - params.camera_pos.xyz) - sphere.w);
}
fn sphere_in_frustum(sphere: vec4<f32>) -> bool {
  for (var i = 0u; i < 6u; i = i + 1u) {
    let p = params.frustum_planes[i];
    if (dot(p.xyz, sphere.xyz) + p.w < -sphere.w) { return false; }
  }
  return true;
}
fn cone_is_backfacing(sphere: vec4<f32>, cone: vec4<f32>) -> bool {
  if (cone.w >= 0.995) { return false; }
  let v = sphere.xyz - params.camera_pos.xyz;
  let dist = length(v);
  if (dist <= sphere.w) { return false; }
  return dot(v, cone.xyz) >= cone.w * dist + sphere.w * (1.0 + cone.w);
}
fn sphere_occluded_by_hiz(sphere: vec4<f32>, rev_z: bool) -> bool {
  let clip = params.view_proj * vec4<f32>(sphere.xyz, 1.0);
  if (clip.w <= sphere.w + 1e-4) { return false; }
  let ndc = clip.xyz / clip.w;
  let uvc = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  let ruv = clamp(sphere.w / max(clip.w, 1e-4), 0.0, 0.5);
  let uv0 = clamp(uvc - vec2<f32>(ruv), vec2<f32>(0.0), vec2<f32>(1.0));
  let uv1 = clamp(uvc + vec2<f32>(ruv), vec2<f32>(0.0), vec2<f32>(1.0));
  let span = max((uv1.x - uv0.x) * params.cull_params.y, (uv1.y - uv0.y) * params.cull_params.z);
  let mip = clamp(i32(ceil(log2(max(span, 1.0)))), 0, max(i32(params.cull_params.w) - 1, 0));
  let dim = vec2<f32>(textureDimensions(hiz_texture, mip));
  let p0 = vec2<i32>(clamp(uv0 * dim, vec2<f32>(0.0), dim - vec2<f32>(1.0)));
  let p1 = vec2<i32>(clamp(uv1 * dim, vec2<f32>(0.0), dim - vec2<f32>(1.0)));
  let d00 = textureLoad(hiz_texture, vec2<i32>(p0.x, p0.y), mip).r;
  let d10 = textureLoad(hiz_texture, vec2<i32>(p1.x, p0.y), mip).r;
  let d01 = textureLoad(hiz_texture, vec2<i32>(p0.x, p1.y), mip).r;
  let d11 = textureLoad(hiz_texture, vec2<i32>(p1.x, p1.y), mip).r;
  let hiz_d = select(max(max(d00, d10), max(d01, d11)), min(min(d00, d10), min(d01, d11)), rev_z);
  let delta_z = sphere.w / max(clip.w, 1e-4);
  let near_d = clamp(ndc.z + select(-delta_z, delta_z, rev_z), 0.0, 1.0);
  return select(near_d > hiz_d, near_d < hiz_d, rev_z);
}
fn emit_draw_command(c: GpuCluster) {
  let bucket = c.meta.y & 3u;
  let slot = atomicAdd(&counters.bucket_counts[bucket], 1u);
  if (slot < params.dispatch_meta.z) {
    let out_idx = bucket * params.dispatch_meta.z + slot;
    indirect_args[out_idx] = DrawIndexedIndirectArgs(bitcast<u32>(c.errors_and_draw.w), 1u, bitcast<u32>(c.errors_and_draw.z), 0, c.meta.w);
    visible_cluster_meta[out_idx] = c.meta.w;
  }
}

@compute @workgroup_size(64, 1, 1)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let phase = params.dispatch_meta.y; let flags = params.dispatch_meta.w; let rev_z = (flags & 8u) != 0u;
  if (phase == 1u) {
    if (gid.x >= atomicLoad(&counters.retry_count)) { return; }
    let c = clusters[retry_ids[gid.x]];
    if ((flags & 4u) != 0u && sphere_occluded_by_hiz(c.cull_sphere, rev_z)) { atomicAdd(&counters.culled_hiz, 1u); return; }
    emit_draw_command(c); return;
  }
  if (gid.x >= params.dispatch_meta.x) { return; }
  let c = clusters[gid.x];
  let own_px = project_error_px(c.lod_sphere, c.errors_and_draw.x);
  let parent_px = select(project_error_px(c.parent_sphere, c.errors_and_draw.y), 1e30, (c.meta.y & 8u) != 0u);
  if (!(own_px <= params.cull_params.x && parent_px > params.cull_params.x)) { return; }
  if ((flags & 1u) != 0u && !sphere_in_frustum(c.cull_sphere)) { atomicAdd(&counters.culled_frustum, 1u); return; }
  if ((flags & 2u) != 0u && (c.meta.y & 4u) == 0u && cone_is_backfacing(c.cull_sphere, c.cone_axis_cutoff)) { atomicAdd(&counters.culled_cone, 1u); return; }
  if ((flags & 4u) != 0u && sphere_occluded_by_hiz(c.cull_sphere, rev_z)) { retry_ids[atomicAdd(&counters.retry_count, 1u)] = gid.x; return; }
  emit_draw_command(c);
}
`;

/* --- Dual WebGL2 GLSL ES 3.00 Fallback Shaders --- */

export const VIRTUAL_GEOMETRY_GLSL_VERT = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

layout(location = 0) in uvec4 a_packedVertex;
uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjMatrix;
uniform sampler2D u_clusterBoundsTex;

out vec3 v_worldPos;
out vec3 v_worldNormal;
out vec2 v_uv;
flat out uint v_clusterId;
flat out uint v_lodLevel;

vec3 decodeOctNormal(uint packed) {
  vec2 e = vec2(float(packed & 255u), float((packed >> 8u) & 255u)) * (2.0 / 255.0) - 1.0;
  vec3 n = vec3(e.x, e.y, 1.0 - abs(e.x) - abs(e.y));
  float t = max(-n.z, 0.0);
  n.x += (n.x >= 0.0) ? -t : t;
  n.y += (n.y >= 0.0) ? -t : t;
  return normalize(n);
}

void main() {
  uint clusterId = a_packedVertex.w & 0x00ffffffu;
  int row = int(clusterId);
  vec4 bMinLod = texelFetch(u_clusterBoundsTex, ivec2(0, row), 0);
  vec4 bExtBkt = texelFetch(u_clusterBoundsTex, ivec2(1, row), 0);
  const float inv16 = 1.0 / 65535.0;
  vec3 qPos = vec3(float(a_packedVertex.x & 0xffffu), float((a_packedVertex.x >> 16u) & 0xffffu), float(a_packedVertex.y & 0xffffu)) * inv16;
  vec3 localPos = bMinLod.xyz + qPos * bExtBkt.xyz;
  vec4 worldPos = u_modelMatrix * vec4(localPos, 1.0);
  v_worldPos = worldPos.xyz;
  v_worldNormal = normalize(mat3(u_modelMatrix) * decodeOctNormal((a_packedVertex.y >> 16u) & 0xffffu));
  v_uv = vec2(float(a_packedVertex.z & 0xffffu), float((a_packedVertex.z >> 16u) & 0xffffu)) * inv16;
  v_clusterId = clusterId;
  v_lodLevel = uint(max(bMinLod.w, 0.0) + 0.5);
  gl_Position = u_viewProjMatrix * worldPos;
}
`;

export const VIRTUAL_GEOMETRY_GLSL_FRAG = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;
flat in uint v_clusterId;
flat in uint v_lodLevel;

uniform vec3 u_baseColor;
uniform vec3 u_sunDirection;
uniform vec3 u_cameraPos;
uniform float u_roughness;
uniform float u_metallic;
uniform int u_debugMode;

layout(location = 0) out vec4 o_color;

vec3 hashClusterColor(uint id) {
  float h = fract(float(id) * 0.61803398875);
  float s = 0.65 + 0.25 * fract(float(id) * 0.38196601125);
  vec3 rgb = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  return mix(vec3(0.85), rgb, s);
}

void main() {
  vec3 n = normalize(v_worldNormal);
  vec3 l = normalize(u_sunDirection);
  vec3 v = normalize(u_cameraPos - v_worldPos);
  float ndotl = max(dot(n, l), 0.0);
  float ndoth = max(dot(n, normalize(l + v)), 0.0);
  float rough = clamp(u_roughness, 0.04, 1.0);
  float spec = pow(ndoth, mix(128.0, 4.0, rough * rough)) * mix(0.08, 0.65, 1.0 - rough);
  vec3 hemi = mix(vec3(0.14, 0.16, 0.20), vec3(0.42, 0.48, 0.56), n.y * 0.5 + 0.5);
  vec3 albedo = u_baseColor;
  if (u_debugMode == 1) {
    albedo = hashClusterColor(v_clusterId);
  } else if (u_debugMode == 2) {
    float t = clamp(float(v_lodLevel) / 5.0, 0.0, 1.0);
    albedo = vec3(t, 1.0 - abs(t * 2.0 - 1.0), 1.0 - t);
  }
  float metal = clamp(u_metallic, 0.0, 1.0);
  vec3 lit = albedo * (1.0 - metal * 0.65) * (hemi + vec3(1.15, 1.12, 1.05) * ndotl) + mix(vec3(1.0), albedo, metal) * spec;
  o_color = vec4(lit, 1.0);
}
`;
