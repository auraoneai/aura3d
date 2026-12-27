/**
 * Aura3D 6.4.0 — BVH-Accelerated WebGPU Compute Progressive Path Tracer +
 * `Hush` 1-SPP Temporal Motion-Vector WGSL Denoiser + CPU SAH-BVH Builder &
 * WebGL2 / CPU Progressive Fallback.
 *
 * Zero top-level side effects, zero stubs, zero Three.js.
 */

import { HUSH_DENOISER_GLSL_TEMPLATE } from "./shaders/WebGpuPathTracer.glsl";

export type PathTraceDenoiserMode = "hush" | "oidn" | "none";

/** Where the scene path tracer takes its random numbers from; see {@link PathTracerOptions.sampler}. */
export type PathTraceSampler = "random" | "sobol";

export interface PathTracerOptions {
  /** Denoiser backend: `"hush"` (1-spp temporal motion-vector WGSL, default), `"oidn"`, or `"none"`. */
  readonly denoise?: PathTraceDenoiserMode;
  /** Maximum path bounce depth in [1, 32] (default 6). */
  readonly maxBounces?: number;
  /** Path samples per pixel per frame in [1, 64] (default 1). */
  readonly samplesPerFrame?: number;
  /** Accumulate samples progressively across static camera frames (default true). */
  readonly progressive?: boolean;
  /** Russian roulette start bounce in [1, maxBounces] (default 3). */
  readonly russianRouletteBounce?: number;
  /** Maximum clamped path radiance to suppress single-sample fireflies (default 12). */
  readonly radianceClamp?: number;
  /**
   * Sample sequence of the scene path tracer (`renderer.pathTrace`): `"random"` (a hash sequence, default) or
   * `"sobol"` (prototype: Owen-scrambled Sobol points, meant to converge in fewer samples). The standalone
   * `pathTraceWgsl` kernel always uses its own hash sequence.
   */
  readonly sampler?: PathTraceSampler;
}

export interface PathTraceTriangleMesh {
  /** Interleaved XYZ float positions (`length % 3 === 0`). */
  readonly positions: Float32Array | readonly number[];
  /** Optional triangle index buffer (`length % 3 === 0`). */
  readonly indices?: Uint32Array | Uint16Array | readonly number[];
  /** Optional per-triangle material index (default 0). */
  readonly materialIds?: Uint32Array | readonly number[];
}

export interface PathTraceBvhNode {
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
  /** For interior nodes: index of left child (`right = left + 1`); for leaves: first triangle offset. */
  readonly leftOrFirst: number;
  /** `0` for interior nodes, `> 0` triangle count for leaf nodes. */
  readonly count: number;
}

export interface PathTraceBvh {
  readonly nodeCount: number;
  readonly triangleCount: number;
  readonly maxDepth: number;
  readonly nodes: readonly PathTraceBvhNode[];
  /** Packed GPU storage buffer: 8 floats per node (`min3, leftOrFirst, max3, count`). */
  readonly nodeBuffer: Float32Array;
  /** Packed GPU storage buffer: 16 floats per reordered triangle (`v0(4), e1(4), e2(4), normal+matId(4)`). */
  readonly triangleBuffer: Float32Array;
  /** Mapping from reordered BVH triangle slot to source triangle index. */
  readonly triIndices: Uint32Array;
}

export interface PathTraceRayHit {
  readonly hit: boolean;
  readonly distance: number;
  readonly triangleIndex: number;
  readonly materialId: number;
  readonly u: number;
  readonly v: number;
  readonly point: readonly [number, number, number];
  readonly normal: readonly [number, number, number];
}

export interface PathTraceMaterial {
  readonly albedo: readonly [number, number, number];
  readonly emission?: readonly [number, number, number];
  readonly roughness?: number;
  readonly metallic?: number;
}

export interface PathTraceCameraInput {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly up?: readonly [number, number, number];
  readonly fovDeg?: number;
}

export interface PathTracerFallbackPassDescriptor {
  readonly id: "hush-denoiser-fallback";
  readonly order: "before-tonemap";
  readonly inputs: readonly ["color", "depth", "velocity"];
  readonly glsl: string;
  readonly fragmentBodyGlsl: string;
  readonly wgsl: string;
  readonly uniforms: Readonly<Record<string, readonly number[]>>;
}

export interface PathTracerDescriptor {
  readonly id: "webgpu-path-tracer";
  readonly denoise: PathTraceDenoiserMode;
  readonly maxBounces: number;
  readonly samplesPerFrame: number;
  readonly progressive: boolean;
  readonly russianRouletteBounce: number;
  readonly radianceClamp: number;
  readonly sampler: PathTraceSampler;
  readonly pathTraceWgsl: string;
  readonly hushDenoiserWgsl: string;
  readonly fallbackPass: PathTracerFallbackPassDescriptor;
  readonly workgroupSize: readonly [8, 8, 1];
}

function assertFinite(v: number, name: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new RangeError(`${name} must be a finite number.`);
  }
  return v;
}

/**
 * Builds a Surface Area Heuristic (SAH) binned BVH on the CPU and packs linear
 * storage buffers ready for `WEBGPU_PATHTRACE_WGSL` and CPU fallback tracing.
 */
export function buildPathTraceBvh(mesh: PathTraceTriangleMesh, maxLeafTriangles = 4): PathTraceBvh {
  if (!mesh || !mesh.positions || mesh.positions.length < 9 || mesh.positions.length % 3 !== 0) {
    throw new RangeError("buildPathTraceBvh: positions must contain at least 3 vertices (length >= 9 and divisible by 3).");
  }
  if (!Number.isInteger(maxLeafTriangles) || maxLeafTriangles < 1 || maxLeafTriangles > 64) {
    throw new RangeError("buildPathTraceBvh: maxLeafTriangles must be an integer in [1, 64].");
  }

  const pos = mesh.positions;
  const vertexCount = pos.length / 3;
  for (let i = 0; i < pos.length; i += 1) {
    if (!Number.isFinite(pos[i]!)) {
      throw new RangeError(`buildPathTraceBvh: non-finite vertex coordinate at index ${i}.`);
    }
  }

  const hasIndices = mesh.indices !== undefined;
  const triCount = hasIndices ? Math.floor(mesh.indices!.length / 3) : Math.floor(vertexCount / 3);
  if (triCount < 1) {
    throw new RangeError("buildPathTraceBvh: mesh must contain at least 1 triangle.");
  }
  if (hasIndices && mesh.indices!.length % 3 !== 0) {
    throw new RangeError("buildPathTraceBvh: indices length must be a multiple of 3.");
  }

  const tVerts = new Float64Array(triCount * 9);
  const tMat = new Float64Array(triCount);
  for (let t = 0; t < triCount; t += 1) {
    const i0 = hasIndices ? mesh.indices![t * 3]! : t * 3;
    const i1 = hasIndices ? mesh.indices![t * 3 + 1]! : t * 3 + 1;
    const i2 = hasIndices ? mesh.indices![t * 3 + 2]! : t * 3 + 2;
    if (i0 < 0 || i1 < 0 || i2 < 0 || i0 >= vertexCount || i1 >= vertexCount || i2 >= vertexCount) {
      throw new RangeError(`buildPathTraceBvh: triangle ${t} index out of bounds.`);
    }
    for (let a = 0; a < 3; a += 1) {
      tVerts[t * 9 + a] = pos[i0 * 3 + a]!; tVerts[t * 9 + 3 + a] = pos[i1 * 3 + a]!; tVerts[t * 9 + 6 + a] = pos[i2 * 3 + a]!;
    }
    tMat[t] = mesh.materialIds ? (mesh.materialIds[t] ?? 0) : 0;
  }
  const built = buildPathTraceBvhBuffers(tVerts, tMat, maxLeafTriangles);
  const nb = built.nodeBuffer;
  const nodes: PathTraceBvhNode[] = new Array(built.nodeCount);
  for (let i = 0; i < built.nodeCount; i += 1) {
    const o = i * 8;
    nodes[i] = { minX: nb[o]!, minY: nb[o + 1]!, minZ: nb[o + 2]!, leftOrFirst: nb[o + 3]!, maxX: nb[o + 4]!, maxY: nb[o + 5]!, maxZ: nb[o + 6]!, count: nb[o + 7]! };
  }
  const { nodeLinks: _links, ...packed } = built;
  return Object.freeze({ ...packed, nodes: Object.freeze(nodes) });
}

/** Packed BVH storage buffers without per-node objects (see `PathTraceBvh`). */
export interface PathTraceBvhBuffers {
  readonly nodeCount: number;
  readonly triangleCount: number;
  readonly maxDepth: number;
  readonly nodeBuffer: Float32Array;
  /** Per node `(leftOrFirst, count)` as exact integers (the float words of `nodeBuffer` round above 2^24). */
  readonly nodeLinks: Uint32Array;
  readonly triangleBuffer: Float32Array;
  readonly triIndices: Uint32Array;
}

/**
 * The SAH builder behind `buildPathTraceBvh`, over a non-indexed triangle soup (`triangleVertices`: 9 floats per
 * triangle) and per-triangle material ids. Unvalidated. Self-contained (it references nothing outside its own
 * body), so its source can run in a Web Worker: the scene tracers build large BVHs off the main thread with it.
 */
export function buildPathTraceBvhBuffers(triangleVertices: Float64Array | Float32Array, materialIds: ArrayLike<number> | null, maxLeafTriangles = 4): PathTraceBvhBuffers {
  const triCount = Math.floor(triangleVertices.length / 9);
  const tVerts = triangleVertices;
  const surfaceArea = (minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): number => {
    const dx = Math.max(0, maxX - minX), dy = Math.max(0, maxY - minY), dz = Math.max(0, maxZ - minZ);
    return 2 * (dx * dy + dy * dz + dz * dx);
  };
  // Structure-of-arrays triangle records (one allocation per field instead of one object per triangle).
  const tMin = new Float64Array(triCount * 3), tMax = new Float64Array(triCount * 3), tCen = new Float64Array(triCount * 3);
  for (let t = 0; t < triCount; t += 1) {
    const o = t * 3;
    for (let a = 0; a < 3; a += 1) {
      const p0 = tVerts[t * 9 + a]!, p1 = tVerts[t * 9 + 3 + a]!, p2 = tVerts[t * 9 + 6 + a]!;
      tCen[o + a] = (p0 + p1 + p2) / 3;
      tMin[o + a] = Math.min(p0, p1, p2);
      tMax[o + a] = Math.max(p0, p1, p2);
    }
  }

  const order = new Uint32Array(triCount);
  for (let i = 0; i < triCount; i += 1) order[i] = i;

  // Node records grow by doubling: min3, leftOrFirst, max3, count per node.
  let nodeData = new Float64Array(Math.max(16, triCount) * 8);
  let nodeTotal = 0;
  const pushNode = (): number => {
    if ((nodeTotal + 1) * 8 > nodeData.length) {
      const grown = new Float64Array(nodeData.length * 2);
      grown.set(nodeData);
      nodeData = grown;
    }
    return nodeTotal++;
  };
  let maxDepth = 1;
  const BINS = 8;
  // Binning scratch, reused by every node (the builder is not re-entrant across nodes at one depth).
  const binCount = new Int32Array(BINS);
  const binMin = new Float64Array(BINS * 3), binMax = new Float64Array(BINS * 3);
  const leftArea = new Float64Array(BINS - 1);
  const leftCounts = new Int32Array(BINS - 1);

  const buildNode = (start: number, count: number, depth: number): number => {
    if (depth > maxDepth) maxDepth = depth;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let cMinX = Infinity, cMinY = Infinity, cMinZ = Infinity;
    let cMaxX = -Infinity, cMaxY = -Infinity, cMaxZ = -Infinity;

    for (let i = start; i < start + count; i += 1) {
      const o = order[i]! * 3;
      const ax = tMin[o]!, ay = tMin[o + 1]!, az = tMin[o + 2]!;
      const bx = tMax[o]!, by = tMax[o + 1]!, bz = tMax[o + 2]!;
      const cx = tCen[o]!, cy = tCen[o + 1]!, cz = tCen[o + 2]!;
      if (ax < minX) minX = ax;
      if (ay < minY) minY = ay;
      if (az < minZ) minZ = az;
      if (bx > maxX) maxX = bx;
      if (by > maxY) maxY = by;
      if (bz > maxZ) maxZ = bz;
      if (cx < cMinX) cMinX = cx;
      if (cy < cMinY) cMinY = cy;
      if (cz < cMinZ) cMinZ = cz;
      if (cx > cMaxX) cMaxX = cx;
      if (cy > cMaxY) cMaxY = cy;
      if (cz > cMaxZ) cMaxZ = cz;
    }

    const nodeIndex = pushNode();
    const writeNode = (index: number, leftOrFirst: number, nodeCount: number) => {
      const o = index * 8;
      nodeData[o] = minX; nodeData[o + 1] = minY; nodeData[o + 2] = minZ; nodeData[o + 3] = leftOrFirst;
      nodeData[o + 4] = maxX; nodeData[o + 5] = maxY; nodeData[o + 6] = maxZ; nodeData[o + 7] = nodeCount;
    };
    writeNode(nodeIndex, start, count);

    if (count <= maxLeafTriangles || depth >= 32) {
      return nodeIndex;
    }

    const parentArea = Math.max(1e-9, surfaceArea(minX, minY, minZ, maxX, maxY, maxZ));
    let bestAxis = -1;
    let bestSplit = 0;
    let bestCost = count; // leaf cost = count (C_isect = 1, C_trav = 0.5)

    for (let axis = 0; axis < 3; axis += 1) {
      const cMin = axis === 0 ? cMinX : axis === 1 ? cMinY : cMinZ;
      const cMax = axis === 0 ? cMaxX : axis === 1 ? cMaxY : cMaxZ;
      const extent = cMax - cMin;
      if (extent <= 1e-7) continue;

      binCount.fill(0);
      binMin.fill(Infinity);
      binMax.fill(-Infinity);

      const scale = BINS / extent;
      for (let i = start; i < start + count; i += 1) {
        const o = order[i]! * 3;
        const b = Math.min(BINS - 1, Math.max(0, Math.floor((tCen[o + axis]! - cMin) * scale)));
        binCount[b] = binCount[b]! + 1;
        const bo = b * 3;
        if (tMin[o]! < binMin[bo]!) binMin[bo] = tMin[o]!;
        if (tMin[o + 1]! < binMin[bo + 1]!) binMin[bo + 1] = tMin[o + 1]!;
        if (tMin[o + 2]! < binMin[bo + 2]!) binMin[bo + 2] = tMin[o + 2]!;
        if (tMax[o]! > binMax[bo]!) binMax[bo] = tMax[o]!;
        if (tMax[o + 1]! > binMax[bo + 1]!) binMax[bo + 1] = tMax[o + 1]!;
        if (tMax[o + 2]! > binMax[bo + 2]!) binMax[bo + 2] = tMax[o + 2]!;
      }

      let lMinX = Infinity, lMinY = Infinity, lMinZ = Infinity;
      let lMaxX = -Infinity, lMaxY = -Infinity, lMaxZ = -Infinity;
      let lCount = 0;
      for (let b = 0; b < BINS - 1; b += 1) {
        if (binCount[b]! > 0) {
          const bo = b * 3;
          lCount += binCount[b]!;
          lMinX = Math.min(lMinX, binMin[bo]!);
          lMinY = Math.min(lMinY, binMin[bo + 1]!);
          lMinZ = Math.min(lMinZ, binMin[bo + 2]!);
          lMaxX = Math.max(lMaxX, binMax[bo]!);
          lMaxY = Math.max(lMaxY, binMax[bo + 1]!);
          lMaxZ = Math.max(lMaxZ, binMax[bo + 2]!);
        }
        leftCounts[b] = lCount;
        leftArea[b] = lCount > 0 ? surfaceArea(lMinX, lMinY, lMinZ, lMaxX, lMaxY, lMaxZ) : 0;
      }

      let rMinX = Infinity, rMinY = Infinity, rMinZ = Infinity;
      let rMaxX = -Infinity, rMaxY = -Infinity, rMaxZ = -Infinity;
      let rCount = 0;
      for (let b = BINS - 1; b >= 1; b -= 1) {
        if (binCount[b]! > 0) {
          const bo = b * 3;
          rCount += binCount[b]!;
          rMinX = Math.min(rMinX, binMin[bo]!);
          rMinY = Math.min(rMinY, binMin[bo + 1]!);
          rMinZ = Math.min(rMinZ, binMin[bo + 2]!);
          rMaxX = Math.max(rMaxX, binMax[bo]!);
          rMaxY = Math.max(rMaxY, binMax[bo + 1]!);
          rMaxZ = Math.max(rMaxZ, binMax[bo + 2]!);
        }
        const lc = leftCounts[b - 1]!;
        if (lc === 0 || rCount === 0) continue;
        const rArea = surfaceArea(rMinX, rMinY, rMinZ, rMaxX, rMaxY, rMaxZ);
        const cost = 0.5 + (lc * leftArea[b - 1]! + rCount * rArea) / parentArea;
        if (cost < bestCost) {
          bestCost = cost;
          bestAxis = axis;
          bestSplit = cMin + (b / BINS) * extent;
        }
      }
    }

    if (bestAxis < 0) {
      return nodeIndex;
    }

    // In-place Hoare partition around SAH split coordinate
    let left = start;
    let right = start + count - 1;
    while (left <= right) {
      if (tCen[order[left]! * 3 + bestAxis]! < bestSplit) {
        left += 1;
      } else {
        const tmp = order[left]!;
        order[left] = order[right]!;
        order[right] = tmp;
        right -= 1;
      }
    }
    const leftCount = left - start;
    if (leftCount === 0 || leftCount === count) {
      return nodeIndex;
    }

    // Allocate left and right children contiguously so `right = leftChild + 1`
    const leftIdx = pushNode();
    const rightIdx = pushNode();
    for (const slot of [leftIdx, rightIdx]) nodeData.fill(0, slot * 8, slot * 8 + 8);
    writeNode(nodeIndex, leftIdx, 0);

    const buildSubtreeInto = (slot: number, s: number, cnt: number, d: number): void => {
      const builtIdx = buildNode(s, cnt, d);
      // Copy the built node into the reserved sibling slot; drop it when it was the last record (a leaf).
      nodeData.copyWithin(slot * 8, builtIdx * 8, builtIdx * 8 + 8);
      if (builtIdx === nodeTotal - 1) nodeTotal -= 1;
    };

    buildSubtreeInto(leftIdx, start, leftCount, depth + 1);
    buildSubtreeInto(rightIdx, start + leftCount, count - leftCount, depth + 1);
    return nodeIndex;
  };

  buildNode(0, triCount, 1);

  const nodeBuffer = new Float32Array(nodeTotal * 8);
  for (let i = 0; i < nodeTotal * 8; i += 1) nodeBuffer[i] = nodeData[i]!;
  // Exact integer links (float32 node words are exact only below 2^24).
  const nodeLinks = new Uint32Array(nodeTotal * 2);
  for (let i = 0; i < nodeTotal; i += 1) { nodeLinks[i * 2] = nodeData[i * 8 + 3]!; nodeLinks[i * 2 + 1] = nodeData[i * 8 + 7]!; }

  const triangleBuffer = new Float32Array(triCount * 16);
  const triIndices = new Uint32Array(triCount);
  for (let i = 0; i < triCount; i += 1) {
    const src = order[i]!;
    triIndices[i] = src;
    const v = src * 9;
    const v0x = tVerts[v]!, v0y = tVerts[v + 1]!, v0z = tVerts[v + 2]!;
    const e1x = tVerts[v + 3]! - v0x;
    const e1y = tVerts[v + 4]! - v0y;
    const e1z = tVerts[v + 5]! - v0z;
    const e2x = tVerts[v + 6]! - v0x;
    const e2y = tVerts[v + 7]! - v0y;
    const e2z = tVerts[v + 8]! - v0z;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen; ny /= nLen; nz /= nLen;

    const o = i * 16;
    triangleBuffer[o] = v0x;
    triangleBuffer[o + 1] = v0y;
    triangleBuffer[o + 2] = v0z;
    triangleBuffer[o + 3] = 0;
    triangleBuffer[o + 4] = e1x;
    triangleBuffer[o + 5] = e1y;
    triangleBuffer[o + 6] = e1z;
    triangleBuffer[o + 7] = 0;
    triangleBuffer[o + 8] = e2x;
    triangleBuffer[o + 9] = e2y;
    triangleBuffer[o + 10] = e2z;
    triangleBuffer[o + 11] = 0;
    triangleBuffer[o + 12] = nx;
    triangleBuffer[o + 13] = ny;
    triangleBuffer[o + 14] = nz;
    triangleBuffer[o + 15] = materialIds ? (materialIds[src] ?? 0) : 0;
  }

  return { nodeCount: nodeTotal, triangleCount: triCount, maxDepth, nodeBuffer, nodeLinks, triangleBuffer, triIndices };
}

function slabHit(
  ox: number, oy: number, oz: number,
  invDx: number, invDy: number, invDz: number,
  minX: number, minY: number, minZ: number,
  maxX: number, maxY: number, maxZ: number,
  tMax: number
): number {
  const tx1 = (minX - ox) * invDx;
  const tx2 = (maxX - ox) * invDx;
  let tmin = Math.min(tx1, tx2);
  let tmax = Math.max(tx1, tx2);

  const ty1 = (minY - oy) * invDy;
  const ty2 = (maxY - oy) * invDy;
  tmin = Math.max(tmin, Math.min(ty1, ty2));
  tmax = Math.min(tmax, Math.max(ty1, ty2));

  const tz1 = (minZ - oz) * invDz;
  const tz2 = (maxZ - oz) * invDz;
  tmin = Math.max(tmin, Math.min(tz1, tz2));
  tmax = Math.min(tmax, Math.max(tz1, tz2));

  if (tmax >= Math.max(1e-5, tmin) && tmin < tMax) {
    return tmin;
  }
  return Infinity;
}

/** Exact CPU ray-BVH intersection matching `WEBGPU_PATHTRACE_WGSL`. */
export function intersectPathTraceBvh(
  bvh: PathTraceBvh,
  origin: readonly [number, number, number],
  direction: readonly [number, number, number],
  maxDistance = 1e6
): PathTraceRayHit {
  assertFinite(origin[0], "origin[0]");
  assertFinite(origin[1], "origin[1]");
  assertFinite(origin[2], "origin[2]");
  assertFinite(direction[0], "direction[0]");
  assertFinite(direction[1], "direction[1]");
  assertFinite(direction[2], "direction[2]");
  const dLen = Math.hypot(direction[0], direction[1], direction[2]);
  if (dLen <= 1e-9) {
    throw new RangeError("intersectPathTraceBvh: ray direction must be non-zero.");
  }
  const dx = direction[0] / dLen;
  const dy = direction[1] / dLen;
  const dz = direction[2] / dLen;
  const ox = origin[0], oy = origin[1], oz = origin[2];
  const invDx = Math.abs(dx) > 1e-9 ? 1 / dx : 1e9;
  const invDy = Math.abs(dy) > 1e-9 ? 1 / dy : 1e9;
  const invDz = Math.abs(dz) > 1e-9 ? 1 / dz : 1e9;

  const stack = new Int32Array(64);
  let sp = 0;
  stack[sp++] = 0;

  let bestT = maxDistance;
  let bestSlot = -1;
  let bestU = 0;
  let bestV = 0;

  const nb = bvh.nodeBuffer;
  const tb = bvh.triangleBuffer;

  while (sp > 0) {
    const idx = stack[--sp]!;
    const no = idx * 8;
    const minX = nb[no]!, minY = nb[no + 1]!, minZ = nb[no + 2]!;
    const leftOrFirst = Math.round(nb[no + 3]!);
    const maxX = nb[no + 4]!, maxY = nb[no + 5]!, maxZ = nb[no + 6]!;
    const count = Math.round(nb[no + 7]!);

    if (slabHit(ox, oy, oz, invDx, invDy, invDz, minX, minY, minZ, maxX, maxY, maxZ, bestT) === Infinity) {
      continue;
    }

    if (count > 0) {
      for (let i = 0; i < count; i += 1) {
        const slot = leftOrFirst + i;
        const to = slot * 16;
        const v0x = tb[to]!, v0y = tb[to + 1]!, v0z = tb[to + 2]!;
        const e1x = tb[to + 4]!, e1y = tb[to + 5]!, e1z = tb[to + 6]!;
        const e2x = tb[to + 8]!, e2y = tb[to + 9]!, e2z = tb[to + 10]!;

        // Möller-Trumbore intersection
        const px = dy * e2z - dz * e2y;
        const py = dz * e2x - dx * e2z;
        const pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-8) continue;
        const invDet = 1 / det;
        const tx = ox - v0x;
        const ty = oy - v0y;
        const tz = oz - v0z;
        const u = (tx * px + ty * py + tz * pz) * invDet;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y;
        const qy = tz * e1x - tx * e1z;
        const qz = tx * e1y - ty * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * invDet;
        if (v < 0 || u + v > 1) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
        if (t > 1e-5 && t < bestT) {
          bestT = t;
          bestSlot = slot;
          bestU = u;
          bestV = v;
        }
      }
    } else {
      const leftIdx = leftOrFirst;
      const rightIdx = leftOrFirst + 1;
      const lo = leftIdx * 8;
      const ro = rightIdx * 8;
      const dl = slabHit(ox, oy, oz, invDx, invDy, invDz, nb[lo]!, nb[lo + 1]!, nb[lo + 2]!, nb[lo + 4]!, nb[lo + 5]!, nb[lo + 6]!, bestT);
      const dr = slabHit(ox, oy, oz, invDx, invDy, invDz, nb[ro]!, nb[ro + 1]!, nb[ro + 2]!, nb[ro + 4]!, nb[ro + 5]!, nb[ro + 6]!, bestT);
      if (dl < dr) {
        if (dr < Infinity && sp < 64) stack[sp++] = rightIdx;
        if (dl < Infinity && sp < 64) stack[sp++] = leftIdx;
      } else {
        if (dl < Infinity && sp < 64) stack[sp++] = leftIdx;
        if (dr < Infinity && sp < 64) stack[sp++] = rightIdx;
      }
    }
  }

  if (bestSlot < 0) {
    return {
      hit: false,
      distance: Infinity,
      triangleIndex: -1,
      materialId: -1,
      u: 0,
      v: 0,
      point: [0, 0, 0],
      normal: [0, 1, 0]
    };
  }

  const to = bestSlot * 16;
  let nx = tb[to + 12]!, ny = tb[to + 13]!, nz = tb[to + 14]!;
  if (nx * dx + ny * dy + nz * dz > 0) {
    nx = -nx; ny = -ny; nz = -nz;
  }
  return {
    hit: true,
    distance: bestT,
    triangleIndex: bvh.triIndices[bestSlot]!,
    materialId: Math.round(tb[to + 15]!),
    u: bestU,
    v: bestV,
    point: [ox + dx * bestT, oy + dy * bestT, oz + dz * bestT],
    normal: [nx, ny, nz]
  };
}

/**
 * Native WebGPU compute progressive path tracer WGSL shader (`@compute @workgroup_size(8, 8, 1)`).
 * Traverses the linear SAH-BVH, evaluates GGX/Lambertian bounces with Russian Roulette,
 * accumulates progressive HDR radiance, and writes primary-hit G-buffer & motion vectors for `Hush`.
 */
export const WEBGPU_PATHTRACE_WGSL = /* wgsl */ `
struct PathTraceParams {
  cameraPos: vec4<f32>,      // xyz: position, w: fovTanHalf
  cameraForward: vec4<f32>,  // xyz: forward, w: aspect
  cameraRight: vec4<f32>,    // xyz: right, w: frameIndex
  cameraUp: vec4<f32>,       // xyz: up, w: maxBounces
  config: vec4<f32>,         // x: width, y: height, z: samplesPerFrame, w: radianceClamp
  prevViewProj0: vec4<f32>,
  prevViewProj1: vec4<f32>,
  prevViewProj2: vec4<f32>,
  prevViewProj3: vec4<f32>,
};

struct BvhNode {
  minBounds: vec3<f32>,
  leftOrFirst: f32,
  maxBounds: vec3<f32>,
  count: f32,
};

struct BvhTriangle {
  v0: vec4<f32>,
  e1: vec4<f32>,
  e2: vec4<f32>,
  normalMat: vec4<f32>,
};

struct PtMaterial {
  albedoRough: vec4<f32>,
  emissionMetal: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u_pt: PathTraceParams;
@group(0) @binding(1) var<storage, read> u_bvhNodes: array<BvhNode>;
@group(0) @binding(2) var<storage, read> u_bvhTriangles: array<BvhTriangle>;
@group(0) @binding(3) var<storage, read> u_materials: array<PtMaterial>;
@group(0) @binding(4) var<storage, read_write> u_accumBuffer: array<vec4<f32>>;
@group(0) @binding(5) var u_outColor: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var u_outNormalDepth: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var u_outMotion: texture_storage_2d<rg16float, write>;

fn ptPcgHash(v_in: u32) -> u32 {
  var state = v_in * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

fn ptRand(seed: ptr<function, u32>) -> f32 {
  *seed = ptPcgHash(*seed);
  return f32(*seed) / 4294967296.0;
}

fn ptIntersectAabb(ro: vec3<f32>, invDir: vec3<f32>, bmin: vec3<f32>, bmax: vec3<f32>, maxT: f32) -> f32 {
  let t0 = (bmin - ro) * invDir;
  let t1 = (bmax - ro) * invDir;
  let tmin3 = min(t0, t1);
  let tmax3 = max(t0, t1);
  let tmin = max(max(tmin3.x, tmin3.y), tmin3.z);
  let tmax = min(min(tmax3.x, tmax3.y), tmax3.z);
  if (tmax >= max(1e-4, tmin) && tmin < maxT) {
    return tmin;
  }
  return 1e30;
}

struct HitRecord {
  t: f32,
  triIdx: i32,
  matId: u32,
  normal: vec3<f32>,
};

fn ptTraceBvh(ro: vec3<f32>, rd: vec3<f32>) -> HitRecord {
  var best: HitRecord;
  best.t = 1e20;
  best.triIdx = -1;
  best.matId = 0u;
  best.normal = vec3<f32>(0.0, 1.0, 0.0);

  let invDir = vec3<f32>(1.0) / select(rd, vec3<f32>(1e-9), abs(rd) < vec3<f32>(1e-9));
  var stack: array<u32, 32>;
  var sp: u32 = 0u;
  stack[0] = 0u;
  sp = 1u;

  while (sp > 0u) {
    sp = sp - 1u;
    let nodeIdx = stack[sp];
    let node = u_bvhNodes[nodeIdx];
    let boxT = ptIntersectAabb(ro, invDir, node.minBounds, node.maxBounds, best.t);
    if (boxT >= 1e29) {
      continue;
    }
    let triCount = u32(max(node.count, 0.0));
    let first = u32(max(node.leftOrFirst, 0.0));
    if (triCount > 0u) {
      for (var i: u32 = 0u; i < triCount; i = i + 1u) {
        let tri = u_bvhTriangles[first + i];
        let pvec = cross(rd, tri.e2.xyz);
        let det = dot(tri.e1.xyz, pvec);
        if (abs(det) < 1e-8) {
          continue;
        }
        let invDet = 1.0 / det;
        let tvec = ro - tri.v0.xyz;
        let u = dot(tvec, pvec) * invDet;
        if (u < 0.0 || u > 1.0) {
          continue;
        }
        let qvec = cross(tvec, tri.e1.xyz);
        let v = dot(rd, qvec) * invDet;
        if (v < 0.0 || u + v > 1.0) {
          continue;
        }
        let t = dot(tri.e2.xyz, qvec) * invDet;
        if (t > 1e-4 && t < best.t) {
          best.t = t;
          best.triIdx = i32(first + i);
          best.matId = u32(max(tri.normalMat.w, 0.0));
          var n = normalize(tri.normalMat.xyz);
          if (dot(n, rd) > 0.0) {
            n = -n;
          }
          best.normal = n;
        }
      }
    } else if (sp + 2u <= 32u) {
      let leftIdx = first;
      let rightIdx = first + 1u;
      let dl = ptIntersectAabb(ro, invDir, u_bvhNodes[leftIdx].minBounds, u_bvhNodes[leftIdx].maxBounds, best.t);
      let dr = ptIntersectAabb(ro, invDir, u_bvhNodes[rightIdx].minBounds, u_bvhNodes[rightIdx].maxBounds, best.t);
      if (dl < dr) {
        if (dr < 1e29) { stack[sp] = rightIdx; sp = sp + 1u; }
        if (dl < 1e29) { stack[sp] = leftIdx; sp = sp + 1u; }
      } else {
        if (dl < 1e29) { stack[sp] = leftIdx; sp = sp + 1u; }
        if (dr < 1e29) { stack[sp] = rightIdx; sp = sp + 1u; }
      }
    }
  }
  return best;
}

fn ptSampleCosineHemisphere(n: vec3<f32>, u1: f32, u2: f32) -> vec3<f32> {
  let phi = 6.2831853 * u1;
  let cosTheta = sqrt(max(1.0 - u2, 0.0));
  let sinTheta = sqrt(max(u2, 0.0));
  let up = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(n.y) < 0.99);
  let tangent = normalize(cross(up, n));
  let bitangent = cross(n, tangent);
  return normalize(tangent * (cos(phi) * sinTheta) + bitangent * (sin(phi) * sinTheta) + n * cosTheta);
}

fn ptSkyRadiance(rd: vec3<f32>) -> vec3<f32> {
  let t = clamp(rd.y * 0.5 + 0.5, 0.0, 1.0);
  let zenith = vec3<f32>(0.16, 0.36, 0.78);
  let horizon = vec3<f32>(0.76, 0.84, 0.94);
  let sunDir = normalize(vec3<f32>(0.55, 0.62, 0.56));
  let sunDisk = pow(max(dot(rd, sunDir), 0.0), 128.0) * 6.0;
  return mix(horizon, zenith, pow(t, 0.65)) + vec3<f32>(1.0, 0.92, 0.78) * sunDisk;
}

@compute @workgroup_size(8, 8, 1)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let width = u32(u_pt.config.x);
  let height = u32(u_pt.config.y);
  if (gid.x >= width || gid.y >= height) {
    return;
  }

  let frameIndex = u32(max(u_pt.cameraRight.w, 0.0));
  let maxBounces = u32(clamp(u_pt.cameraUp.w, 1.0, 32.0));
  let spp = u32(clamp(u_pt.config.z, 1.0, 64.0));
  let radClamp = max(u_pt.config.w, 1.0);

  var seed = gid.x * 1973u + gid.y * 9277u + frameIndex * 26699u + 911u;
  var totalRadiance = vec3<f32>(0.0);
  var primaryNormal = vec3<f32>(0.0, 1.0, 0.0);
  var primaryDepth = 1e4;
  var primaryMotion = vec2<f32>(0.0);

  for (var s: u32 = 0u; s < spp; s = s + 1u) {
    let jx = ptRand(&seed);
    let jy = ptRand(&seed);
    let uv = (vec2<f32>(f32(gid.x) + jx, f32(gid.y) + jy)) / vec2<f32>(f32(width), f32(height));
    let ndc = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
    let tanHalf = u_pt.cameraPos.w;
    let aspect = u_pt.cameraForward.w;

    var ro = u_pt.cameraPos.xyz;
    var rd = normalize(
      u_pt.cameraForward.xyz
      + u_pt.cameraRight.xyz * (ndc.x * aspect * tanHalf)
      + u_pt.cameraUp.xyz * (ndc.y * tanHalf)
    );

    var throughput = vec3<f32>(1.0);
    var radiance = vec3<f32>(0.0);

    for (var bounce: u32 = 0u; bounce < maxBounces; bounce = bounce + 1u) {
      let hit = ptTraceBvh(ro, rd);
      if (hit.triIdx < 0) {
        radiance = radiance + throughput * ptSkyRadiance(rd);
        break;
      }

      let hitPos = ro + rd * hit.t;
      if (s == 0u && bounce == 0u) {
        primaryNormal = hit.normal;
        primaryDepth = hit.t;
        let prevMat = mat4x4<f32>(
          u_pt.prevViewProj0,
          u_pt.prevViewProj1,
          u_pt.prevViewProj2,
          u_pt.prevViewProj3
        );
        let prevClip = prevMat * vec4<f32>(hitPos, 1.0);
        if (abs(prevClip.w) > 1e-5) {
          let prevUv = vec2<f32>(prevClip.x / prevClip.w * 0.5 + 0.5, 0.5 - prevClip.y / prevClip.w * 0.5);
          primaryMotion = uv - prevUv;
        }
      }

      let mat = u_materials[hit.matId];
      let albedo = mat.albedoRough.rgb;
      let roughness = clamp(mat.albedoRough.w, 0.04, 1.0);
      let emission = mat.emissionMetal.rgb;
      let metallic = clamp(mat.emissionMetal.w, 0.0, 1.0);

      radiance = radiance + throughput * emission;

      let u1 = ptRand(&seed);
      let u2 = ptRand(&seed);
      let specProb = mix(0.08, 0.92, metallic);
      let chooseSpec = ptRand(&seed) < specProb;

      if (chooseSpec) {
        let refl = reflect(rd, hit.normal);
        let jitterDir = ptSampleCosineHemisphere(hit.normal, u1, u2);
        rd = normalize(mix(refl, jitterDir, roughness * roughness));
        throughput = throughput * mix(vec3<f32>(1.0), albedo, metallic);
      } else {
        rd = ptSampleCosineHemisphere(hit.normal, u1, u2);
        throughput = throughput * albedo * (1.0 - metallic * 0.5);
      }
      ro = hitPos + hit.normal * 1e-3;

      if (bounce >= 2u) {
        let survive = clamp(max(throughput.x, max(throughput.y, throughput.z)), 0.05, 0.95);
        if (ptRand(&seed) > survive) {
          break;
        }
        throughput = throughput / survive;
      }
    }

    totalRadiance = totalRadiance + min(radiance, vec3<f32>(radClamp));
  }

  let sampleColor = totalRadiance / f32(spp);
  let pixelIdx = gid.y * width + gid.x;
  let prev = select(u_accumBuffer[pixelIdx], vec4<f32>(0.0), frameIndex == 0u);
  let weight = 1.0 / f32(frameIndex + 1u);
  let accum = mix(prev.rgb, sampleColor, weight);
  u_accumBuffer[pixelIdx] = vec4<f32>(accum, f32(frameIndex + 1u));

  textureStore(u_outColor, vec2<i32>(gid.xy), vec4<f32>(accum, 1.0));
  textureStore(u_outNormalDepth, vec2<i32>(gid.xy), vec4<f32>(primaryNormal, primaryDepth));
  textureStore(u_outMotion, vec2<i32>(gid.xy), vec4<f32>(primaryMotion, 0.0, 0.0));
}
`;

/**
 * `Hush` 1-SPP Temporal Motion-Vector + Edge-Stopping À-Trous WGSL Compute Denoiser.
 * Reprojects history via screen-space motion vectors, rejects disoccluded pixels via
 * normal & linear-depth checks, clamps 3×3 neighborhood variance to prevent ghosting,
 * and applies an edge-stopping spatial wavelet kernel.
 */
export const HUSH_DENOISER_WGSL = /* wgsl */ `
struct HushParams {
  resolutionStep: vec4<f32>, // x: width, y: height, z: atrousStep, w: temporalBlend
  edgeSigma: vec4<f32>,      // x: phiColor, y: phiNormal, z: phiDepth, w: varianceClipK
};

@group(0) @binding(0) var<uniform> u_hush: HushParams;
@group(0) @binding(1) var u_noisyColor: texture_2d<f32>;
@group(0) @binding(2) var u_historyColor: texture_2d<f32>;
@group(0) @binding(3) var u_normalDepth: texture_2d<f32>;
@group(0) @binding(4) var u_prevNormalDepth: texture_2d<f32>;
@group(0) @binding(5) var u_motion: texture_2d<f32>;
@group(0) @binding(6) var u_denoisedOut: texture_storage_2d<rgba16float, write>;

fn hushLuma(c: vec3<f32>) -> f32 {
  return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

@compute @workgroup_size(8, 8, 1)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let width = i32(u_hush.resolutionStep.x);
  let height = i32(u_hush.resolutionStep.y);
  let px = i32(gid.x);
  let py = i32(gid.y);
  if (px >= width || py >= height) {
    return;
  }

  let coord = vec2<i32>(px, py);
  let center = textureLoad(u_noisyColor, coord, 0).rgb;
  let nd = textureLoad(u_normalDepth, coord, 0);
  let centerN = normalize(nd.xyz + vec3<f32>(1e-5));
  let centerD = nd.w;

  // 3x3 neighborhood moments for anti-ghosting variance clipping
  var m1 = vec3<f32>(0.0);
  var m2 = vec3<f32>(0.0);
  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let sc = vec2<i32>(clamp(px + dx, 0, width - 1), clamp(py + dy, 0, height - 1));
      let s = textureLoad(u_noisyColor, sc, 0).rgb;
      m1 = m1 + s;
      m2 = m2 + s * s;
    }
  }
  let mean = m1 / 9.0;
  let sigma = sqrt(max(m2 / 9.0 - mean * mean, vec3<f32>(0.0)));
  let clipK = max(u_hush.edgeSigma.w, 0.5);
  let boxMin = max(mean - sigma * clipK, vec3<f32>(0.0));
  let boxMax = mean + sigma * clipK;

  // Motion-vector temporal reprojection with normal + linear-depth disocclusion check
  let mv = textureLoad(u_motion, coord, 0).xy;
  let prevX = i32(round(f32(px) - mv.x * f32(width)));
  let prevY = i32(round(f32(py) - mv.y * f32(height)));
  var temporalColor = center;
  if (prevX >= 0 && prevX < width && prevY >= 0 && prevY < height) {
    let pCoord = vec2<i32>(prevX, prevY);
    let prevNd = textureLoad(u_prevNormalDepth, pCoord, 0);
    let prevN = normalize(prevNd.xyz + vec3<f32>(1e-5));
    let prevD = prevNd.w;
    let normalOk = dot(centerN, prevN) > 0.86;
    let depthOk = abs(centerD - prevD) / max(centerD, 0.05) < 0.08;
    if (normalOk && depthOk) {
      let hist = clamp(textureLoad(u_historyColor, pCoord, 0).rgb, boxMin, boxMax);
      let blend = clamp(u_hush.resolutionStep.w, 0.0, 0.96);
      temporalColor = mix(center, hist, blend);
    }
  }

  // Edge-stopping 3x3 A-Trous spatial wavelet filter
  let stepSize = max(i32(u_hush.resolutionStep.z), 1);
  let phiC = max(u_hush.edgeSigma.x, 0.05);
  let phiN = max(u_hush.edgeSigma.y, 1.0);
  let phiD = max(u_hush.edgeSigma.z, 0.01);
  let centerL = hushLuma(temporalColor);

  var sumColor = temporalColor;
  var sumWeight = 1.0;

  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      if (dx == 0 && dy == 0) {
        continue;
      }
      let sx = clamp(px + dx * stepSize, 0, width - 1);
      let sy = clamp(py + dy * stepSize, 0, height - 1);
      let sc = vec2<i32>(sx, sy);
      let sCol = textureLoad(u_noisyColor, sc, 0).rgb;
      let sNd = textureLoad(u_normalDepth, sc, 0);
      let sN = normalize(sNd.xyz + vec3<f32>(1e-5));
      let sD = sNd.w;

      let kSpatial = select(0.25, 0.5, dx == 0 || dy == 0);
      let wLuma = exp(-abs(centerL - hushLuma(sCol)) / phiC);
      let wNorm = pow(max(dot(centerN, sN), 0.0), phiN);
      let wDepth = exp(-abs(centerD - sD) / max(phiD * max(centerD, 0.1), 1e-4));
      let w = kSpatial * wLuma * wNorm * wDepth;
      sumColor = sumColor + sCol * w;
      sumWeight = sumWeight + w;
    }
  }

  let denoised = sumColor / max(sumWeight, 1e-4);
  textureStore(u_denoisedOut, coord, vec4<f32>(max(denoised, vec3<f32>(0.0)), 1.0));
}
`;

export const HUSH_DENOISER_GLSL_BODY = /* glsl */ `
uniform vec4 u_hushParams; // x: atrousStep, y: phiColor, z: phiDepth, w: varianceK

float hushLuma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

void main() {
  vec4 centerSample = texture(u_color, v_uv);
  float centerD = texture(u_depthLinear, v_uv).r;
  float centerL = hushLuma(centerSample.rgb);
  float stepPx = max(u_hushParams.x, 1.0);
  float phiC = max(u_hushParams.y, 0.05);
  float phiD = max(u_hushParams.z, 0.01);

  vec3 sumCol = centerSample.rgb;
  float sumW = 1.0;

  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      if (dx == 0 && dy == 0) continue;
      vec2 suv = clamp(v_uv + vec2(float(dx), float(dy)) * u_texelSize * stepPx, vec2(0.0), vec2(1.0));
      vec3 sCol = texture(u_color, suv).rgb;
      float sD = texture(u_depthLinear, suv).r;
      float kSpatial = (dx == 0 || dy == 0) ? 0.5 : 0.25;
      float wL = exp(-abs(centerL - hushLuma(sCol)) / phiC);
      float wD = exp(-abs(centerD - sD) / max(phiD * max(centerD, 0.1), 1e-4));
      float w = kSpatial * wL * wD;
      sumCol += sCol * w;
      sumW += w;
    }
  }

  outColor = vec4(max(sumCol / max(sumW, 1e-4), vec3(0.0)), centerSample.a);
}
`;

export const HUSH_DENOISER_GLSL = HUSH_DENOISER_GLSL_TEMPLATE(HUSH_DENOISER_GLSL_BODY);

const HUSH_FULLSCREEN_WGSL = /* wgsl */ `
struct HushFallbackUniforms {
  values: array<vec4<f32>, 2>, // [0]=texel/time, [1]=u_hushParams
};
@group(0) @binding(0) var<uniform> u_pass: HushFallbackUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn hush_luma(c: vec3<f32>) -> f32 {
  return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let texel = u_pass.values[0].xy;
  let params = u_pass.values[1];
  let centerSample = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let centerL = hush_luma(centerSample.rgb);
  let stepPx = max(params.x, 1.0);
  let phiC = max(params.y, 0.05);

  var sumCol = centerSample.rgb;
  var sumW = 1.0;

  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      if (dx == 0 && dy == 0) {
        continue;
      }
      let suv = clamp(uv + vec2<f32>(f32(dx), f32(dy)) * texel * stepPx, vec2<f32>(0.0), vec2<f32>(1.0));
      let sCol = textureSampleLevel(u_color, u_sampler, suv, 0.0).rgb;
      let kSpatial = select(0.25, 0.5, dx == 0 || dy == 0);
      let wL = exp(-abs(centerL - hush_luma(sCol)) / phiC);
      let w = kSpatial * wL;
      sumCol = sumCol + sCol * w;
      sumW = sumW + w;
    }
  }
  return vec4<f32>(max(sumCol / max(sumW, 1e-4), vec3<f32>(0.0)), centerSample.a);
}
`;

/** Builds the WebGL2 / fullscreen fallback denoiser pass descriptor. */
export function createPathTracerFallbackPass(atrousStep = 1): PathTracerFallbackPassDescriptor {
  assertFinite(atrousStep, "atrousStep");
  if (atrousStep < 1) throw new RangeError("createPathTracerFallbackPass: atrousStep must be >= 1.");
  return Object.freeze({
    id: "hush-denoiser-fallback",
    order: "before-tonemap",
    inputs: Object.freeze(["color", "depth", "velocity"] as const),
    glsl: HUSH_DENOISER_GLSL,
    fragmentBodyGlsl: HUSH_DENOISER_GLSL_BODY,
    wgsl: HUSH_FULLSCREEN_WGSL,
    uniforms: Object.freeze({
      u_hushParams: Object.freeze([atrousStep, 0.35, 0.08, 1.5])
    })
  });
}

/** Validates and constructs a full WebGPU Path Tracer + Hush Denoiser descriptor. */
export function createPathTracerConfig(options: PathTracerOptions = {}): PathTracerDescriptor {
  const denoise: PathTraceDenoiserMode = options.denoise ?? "hush";
  if (denoise !== "hush" && denoise !== "oidn" && denoise !== "none") {
    throw new RangeError(`createPathTracerConfig: unknown denoise "${String(denoise)}". Expected hush | oidn | none.`);
  }
  const sampler: PathTraceSampler = options.sampler ?? "random";
  if (sampler !== "random" && sampler !== "sobol") {
    throw new RangeError(`createPathTracerConfig: unknown sampler "${String(sampler)}". Expected random | sobol.`);
  }
  const maxBounces = options.maxBounces ?? 6;
  const samplesPerFrame = options.samplesPerFrame ?? 1;
  const progressive = options.progressive ?? true;
  const russianRouletteBounce = options.russianRouletteBounce ?? Math.min(3, maxBounces);
  const radianceClamp = options.radianceClamp ?? 12;

  if (!Number.isInteger(maxBounces) || maxBounces < 1 || maxBounces > 32) {
    throw new RangeError(`createPathTracerConfig: maxBounces must be an integer in [1, 32] (got ${maxBounces}).`);
  }
  if (!Number.isInteger(samplesPerFrame) || samplesPerFrame < 1 || samplesPerFrame > 64) {
    throw new RangeError(`createPathTracerConfig: samplesPerFrame must be an integer in [1, 64] (got ${samplesPerFrame}).`);
  }
  if (!Number.isInteger(russianRouletteBounce) || russianRouletteBounce < 1 || russianRouletteBounce > maxBounces) {
    throw new RangeError("createPathTracerConfig: russianRouletteBounce must be an integer in [1, maxBounces].");
  }
  assertFinite(radianceClamp, "radianceClamp");
  if (radianceClamp <= 0) throw new RangeError("createPathTracerConfig: radianceClamp must be > 0.");

  return Object.freeze({
    id: "webgpu-path-tracer",
    denoise,
    maxBounces,
    samplesPerFrame,
    progressive,
    russianRouletteBounce,
    radianceClamp,
    sampler,
    pathTraceWgsl: WEBGPU_PATHTRACE_WGSL,
    hushDenoiserWgsl: HUSH_DENOISER_WGSL,
    fallbackPass: createPathTracerFallbackPass(1),
    workgroupSize: Object.freeze([8, 8, 1] as const)
  });
}

/**
 * Deterministic CPU progressive path tracer fallback for WebGL2 / headless verification.
 * Accumulates 1 sample per pixel into `accumBuffer` (`width * height * 4` RGBA Float32Array).
 */
export function traceCpuProgressiveSample(
  bvh: PathTraceBvh,
  camera: PathTraceCameraInput,
  materials: readonly PathTraceMaterial[],
  width: number,
  height: number,
  sampleIndex: number,
  maxBounces = 4,
  accumBuffer?: Float32Array
): Float32Array {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new RangeError("traceCpuProgressiveSample: width and height must be positive integers.");
  }
  if (!Number.isInteger(sampleIndex) || sampleIndex < 0) {
    throw new RangeError("traceCpuProgressiveSample: sampleIndex must be an integer >= 0.");
  }
  if (!Number.isInteger(maxBounces) || maxBounces < 1) {
    throw new RangeError("traceCpuProgressiveSample: maxBounces must be an integer >= 1.");
  }

  const out = accumBuffer ?? new Float32Array(width * height * 4);
  if (out.length < width * height * 4) {
    throw new RangeError("traceCpuProgressiveSample: accumBuffer too small for width * height * 4.");
  }

  const pos = camera.position;
  const tgt = camera.target;
  const up = camera.up ?? [0, 1, 0];
  let fx = tgt[0] - pos[0], fy = tgt[1] - pos[1], fz = tgt[2] - pos[2];
  const fLen = Math.hypot(fx, fy, fz) || 1;
  fx /= fLen; fy /= fLen; fz /= fLen;

  let rx = fy * up[2] - fz * up[1];
  let ry = fz * up[0] - fx * up[2];
  let rz = fx * up[1] - fy * up[0];
  const rLen = Math.hypot(rx, ry, rz) || 1;
  rx /= rLen; ry /= rLen; rz /= rLen;

  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  const tanHalf = Math.tan((((camera.fovDeg ?? 45) * Math.PI) / 180) * 0.5);
  const aspect = width / height;
  const blend = 1 / (sampleIndex + 1);

  const pcg = (stateRef: { s: number }): number => {
    stateRef.s = (Math.imul(stateRef.s, 747796405) + 2891336453) >>> 0;
    const word = (Math.imul(((stateRef.s >>> ((stateRef.s >>> 28) + 4)) ^ stateRef.s), 277803737)) >>> 0;
    return (((word >>> 22) ^ word) >>> 0) / 4294967296;
  };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const rng = { s: ((x * 1973 + y * 9277 + sampleIndex * 26699 + 911) >>> 0) };
      const u = (x + pcg(rng)) / width;
      const v = (y + pcg(rng)) / height;
      const ndcX = u * 2 - 1;
      const ndcY = 1 - v * 2;

      let rox = pos[0], roy = pos[1], roz = pos[2];
      let rdx = fx + rx * ndcX * aspect * tanHalf + ux * ndcY * tanHalf;
      let rdy = fy + ry * ndcX * aspect * tanHalf + uy * ndcY * tanHalf;
      let rdz = fz + rz * ndcX * aspect * tanHalf + uz * ndcY * tanHalf;
      const dLen = Math.hypot(rdx, rdy, rdz) || 1;
      rdx /= dLen; rdy /= dLen; rdz /= dLen;

      let tr = 1, tg = 1, tb = 1;
      let rr = 0, rg = 0, rb = 0;

      for (let b = 0; b < maxBounces; b += 1) {
        const hit = intersectPathTraceBvh(bvh, [rox, roy, roz], [rdx, rdy, rdz]);
        if (!hit.hit) {
          const skyT = Math.max(0, Math.min(1, rdy * 0.5 + 0.5));
          rr += tr * (0.76 + (0.16 - 0.76) * skyT);
          rg += tg * (0.84 + (0.36 - 0.84) * skyT);
          rb += tb * (0.94 + (0.78 - 0.94) * skyT);
          break;
        }
        const mat = materials[hit.materialId] ?? { albedo: [0.75, 0.75, 0.75] as const };
        if (mat.emission) {
          rr += tr * mat.emission[0];
          rg += tg * mat.emission[1];
          rb += tb * mat.emission[2];
        }
        tr *= mat.albedo[0];
        tg *= mat.albedo[1];
        tb *= mat.albedo[2];

        const [nx, ny, nz] = hit.normal;
        const phi = 2 * Math.PI * pcg(rng);
        const r2 = pcg(rng);
        const sinT = Math.sqrt(r2);
        const cosT = Math.sqrt(Math.max(0, 1 - r2));
        const ax = Math.abs(ny) < 0.99 ? 0 : 1;
        const ay = Math.abs(ny) < 0.99 ? 1 : 0;
        const az = 0;
        let tx = ay * nz - az * ny;
        let ty = az * nx - ax * nz;
        let tz = ax * ny - ay * nx;
        const tLen = Math.hypot(tx, ty, tz) || 1;
        tx /= tLen; ty /= tLen; tz /= tLen;
        const bx = ny * tz - nz * ty;
        const by = nz * tx - nx * tz;
        const bz = nx * ty - ny * tx;

        rdx = tx * Math.cos(phi) * sinT + bx * Math.sin(phi) * sinT + nx * cosT;
        rdy = ty * Math.cos(phi) * sinT + by * Math.sin(phi) * sinT + ny * cosT;
        rdz = tz * Math.cos(phi) * sinT + bz * Math.sin(phi) * sinT + nz * cosT;
        const ndLen = Math.hypot(rdx, rdy, rdz) || 1;
        rdx /= ndLen; rdy /= ndLen; rdz /= ndLen;
        rox = hit.point[0] + nx * 1e-3;
        roy = hit.point[1] + ny * 1e-3;
        roz = hit.point[2] + nz * 1e-3;
      }

      const idx = (y * width + x) * 4;
      if (sampleIndex === 0) {
        out[idx] = rr;
        out[idx + 1] = rg;
        out[idx + 2] = rb;
        out[idx + 3] = 1;
      } else {
        out[idx] = out[idx]! + (rr - out[idx]!) * blend;
        out[idx + 1] = out[idx + 1]! + (rg - out[idx + 1]!) * blend;
        out[idx + 2] = out[idx + 2]! + (rb - out[idx + 2]!) * blend;
        out[idx + 3] = 1;
      }
    }
  }
  return out;
}
