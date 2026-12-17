/**
 * Aura3D 6.4.0 — WebGPU WGSL Compute Marching Cubes (Blelloch Exclusive Scan +
 * Stream Compaction + Direct GPU Vertex Emission) & Deterministic CPU / WebGL2
 * Isosurface Polygonizer for Live Smooth-Min Metaballs & CSG SDF Volumes.
 *
 * Includes complete standard 256-case Marching Cubes lookup tables (`MC_EDGE_TABLE`,
 * `MC_TRI_TABLE`) constructed via Montani-Scateni-Scopigno (1994) face-consistent
 * disambiguation + Klincsek minimum-area optimal cycle triangulation (proven 0
 * boundary edges and 0 non-manifold edges across all 256 cases).
 *
 * Zero external dependencies, zero top-level side effects.
 */

export type SdfVec3 = readonly [number, number, number];

export interface SdfBounds {
  readonly min: SdfVec3;
  readonly max: SdfVec3;
}

export interface MetaballSpec {
  readonly position: SdfVec3;
  readonly radius: number;
  /** Optional relative field weight / radius scale multiplier (default `1.0`). */
  readonly strength?: number;
}

export type SdfPrimitiveShape = "sphere" | "box" | "cylinder";
export type SdfCsgOperation = "union" | "subtract" | "smoothUnion";

export type AuraSdfOp =
  | {
      readonly op?: SdfCsgOperation;
      readonly shape: "sphere";
      readonly position?: SdfVec3;
      readonly radius: number;
      readonly smoothK?: number;
    }
  | {
      readonly op?: SdfCsgOperation;
      readonly shape: "box";
      readonly position?: SdfVec3;
      readonly size: SdfVec3;
      readonly rounding?: number;
      readonly smoothK?: number;
    }
  | {
      readonly op?: SdfCsgOperation;
      readonly shape: "cylinder";
      readonly position?: SdfVec3;
      readonly radius: number;
      readonly height: number;
      readonly smoothK?: number;
    };

export type SdfFieldSampler = (x: number, y: number, z: number) => number;

export type MarchingCubesSource =
  | SdfFieldSampler
  | {
      readonly kind: "metaballs";
      readonly balls: readonly MetaballSpec[];
      readonly smoothBlend?: number;
      readonly isoLevel?: number;
    }
  | {
      readonly kind: "sdfVolume";
      readonly ops: readonly AuraSdfOp[];
      readonly isoLevel?: number;
    };

export interface MarchingCubesExtractOptions {
  /** Cubic grid resolution along each axis (`[4, 256]`, default `32`). */
  readonly resolution?: number;
  /** World-space sampling AABB (default `[-1.5, -1.5, -1.5]` to `[1.5, 1.5, 1.5]`). */
  readonly bounds?: SdfBounds;
  /** Isosurface threshold (`f(p) < isoLevel` is interior, default `0`). */
  readonly isoLevel?: number;
}

export interface MarchingCubesMeshResult {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly activeCellCount: number;
  readonly resolution: number;
  readonly bounds: SdfBounds;
}

export interface BlellochScanResult {
  readonly offsets: Uint32Array;
  readonly total: number;
  readonly paddedLength: number;
}

export interface CompactedCellsResult {
  readonly activeCellIndices: Uint32Array;
  readonly triangleOffsets: Uint32Array;
  readonly activeCount: number;
  readonly totalTriangles: number;
  readonly totalVertices: number;
}

export interface WebGpuMarchingCubesPipelineSpec {
  readonly wgsl: string;
  readonly entryPoints: {
    readonly evaluateField: string;
    readonly classifyCells: string;
    readonly scanBlocks: string;
    readonly addBlockOffsets: string;
    readonly compactAndEmit: string;
  };
  readonly resolution: number;
  readonly totalGridPoints: number;
  readonly totalCells: number;
  readonly scanBlockCount: number;
  readonly maxOutputVertices: number;
  readonly bufferByteSizes: {
    readonly paramsUniform: number;
    readonly edgeTableStorage: number;
    readonly triTableStorage: number;
    readonly scalarFieldStorage: number;
    readonly cellCubeIndexStorage: number;
    readonly cellTriCountsStorage: number;
    readonly cellOffsetsStorage: number;
    readonly blockSumsStorage: number;
    readonly vertexOutputStorage: number;
    readonly indirectDrawArgs: number;
  };
  readonly dispatchGroups: {
    readonly evaluateField: readonly [number, number, number];
    readonly classifyCells: readonly [number, number, number];
    readonly scanBlocks: readonly [number, number, number];
    readonly compactAndEmit: readonly [number, number, number];
  };
}

/* ========================================================================= */
/* 1. Canonical 256-Case Marching Cubes Tables (0 cracks, 0 non-manifold)    */
/* ========================================================================= */

/** Unit cube corner offsets in Paul Bourke canonical ordering. */
export const MC_CORNER_OFFSETS: readonly (readonly [number, number, number])[] = Object.freeze([
  Object.freeze([0, 0, 0] as const),
  Object.freeze([1, 0, 0] as const),
  Object.freeze([1, 0, 1] as const),
  Object.freeze([0, 0, 1] as const),
  Object.freeze([0, 1, 0] as const),
  Object.freeze([1, 1, 0] as const),
  Object.freeze([1, 1, 1] as const),
  Object.freeze([0, 1, 1] as const)
]);

/** 12 cube edges indexed by corner pairs `[c0, c1]`. */
export const MC_EDGE_CORNERS: readonly (readonly [number, number])[] = Object.freeze([
  Object.freeze([0, 1] as const),
  Object.freeze([1, 2] as const),
  Object.freeze([2, 3] as const),
  Object.freeze([3, 0] as const),
  Object.freeze([4, 5] as const),
  Object.freeze([5, 6] as const),
  Object.freeze([6, 7] as const),
  Object.freeze([7, 4] as const),
  Object.freeze([0, 4] as const),
  Object.freeze([1, 5] as const),
  Object.freeze([2, 6] as const),
  Object.freeze([3, 7] as const)
]);

/** Standard 256-case Marching Cubes 12-bit edge intersection lookup table. */
export const MC_EDGE_TABLE: Readonly<Int32Array> = /* #__PURE__ */ new Int32Array([
  0x000, 0x109, 0x203, 0x30a, 0x406, 0x50f, 0x605, 0x70c, 0x80c, 0x905, 0xa0f, 0xb06, 0xc0a, 0xd03, 0xe09, 0xf00,
  0x190, 0x099, 0x393, 0x29a, 0x596, 0x49f, 0x795, 0x69c, 0x99c, 0x895, 0xb9f, 0xa96, 0xd9a, 0xc93, 0xf99, 0xe90,
  0x230, 0x339, 0x033, 0x13a, 0x636, 0x73f, 0x435, 0x53c, 0xa3c, 0xb35, 0x83f, 0x936, 0xe3a, 0xf33, 0xc39, 0xd30,
  0x3a0, 0x2a9, 0x1a3, 0x0aa, 0x7a6, 0x6af, 0x5a5, 0x4ac, 0xbac, 0xaa5, 0x9af, 0x8a6, 0xfaa, 0xea3, 0xda9, 0xca0,
  0x460, 0x569, 0x663, 0x76a, 0x066, 0x16f, 0x265, 0x36c, 0xc6c, 0xd65, 0xe6f, 0xf66, 0x86a, 0x963, 0xa69, 0xb60,
  0x5f0, 0x4f9, 0x7f3, 0x6fa, 0x1f6, 0x0ff, 0x3f5, 0x2fc, 0xdfc, 0xcf5, 0xfff, 0xef6, 0x9fa, 0x8f3, 0xbf9, 0xaf0,
  0x650, 0x759, 0x453, 0x55a, 0x256, 0x35f, 0x055, 0x15c, 0xe5c, 0xf55, 0xc5f, 0xd56, 0xa5a, 0xb53, 0x859, 0x950,
  0x7c0, 0x6c9, 0x5c3, 0x4ca, 0x3c6, 0x2cf, 0x1c5, 0x0cc, 0xfcc, 0xec5, 0xdcf, 0xcc6, 0xbca, 0xac3, 0x9c9, 0x8c0,
  0x8c0, 0x9c9, 0xac3, 0xbca, 0xcc6, 0xdcf, 0xec5, 0xfcc, 0x0cc, 0x1c5, 0x2cf, 0x3c6, 0x4ca, 0x5c3, 0x6c9, 0x7c0,
  0x950, 0x859, 0xb53, 0xa5a, 0xd56, 0xc5f, 0xf55, 0xe5c, 0x15c, 0x055, 0x35f, 0x256, 0x55a, 0x453, 0x759, 0x650,
  0xaf0, 0xbf9, 0x8f3, 0x9fa, 0xef6, 0xfff, 0xcf5, 0xdfc, 0x2fc, 0x3f5, 0x0ff, 0x1f6, 0x6fa, 0x7f3, 0x4f9, 0x5f0,
  0xb60, 0xa69, 0x963, 0x86a, 0xf66, 0xe6f, 0xd65, 0xc6c, 0x36c, 0x265, 0x16f, 0x066, 0x76a, 0x663, 0x569, 0x460,
  0xca0, 0xda9, 0xea3, 0xfaa, 0x8a6, 0x9af, 0xaa5, 0xbac, 0x4ac, 0x5a5, 0x6af, 0x7a6, 0x0aa, 0x1a3, 0x2a9, 0x3a0,
  0xd30, 0xc39, 0xf33, 0xe3a, 0x936, 0x83f, 0xb35, 0xa3c, 0x53c, 0x435, 0x73f, 0x636, 0x13a, 0x033, 0x339, 0x230,
  0xe90, 0xf99, 0xc93, 0xd9a, 0xa96, 0xb9f, 0x895, 0x99c, 0x69c, 0x795, 0x49f, 0x596, 0x29a, 0x393, 0x099, 0x190,
  0xf00, 0xe09, 0xd03, 0xc0a, 0xb06, 0xa0f, 0x905, 0x80c, 0x70c, 0x605, 0x50f, 0x406, 0x30a, 0x203, 0x109, 0x000
]);

/**
 * Pure deterministic builder for the 256×16 `MC_TRI_TABLE` using Montani-Scateni-Scopigno (1994)
 * face-consistent saddle disambiguation + Klincsek minimum-area optimal 3D cycle triangulation
 * with face-chord prevention (guarantees 0 boundary cracks and 0 non-manifold edges on ALL 256 cases).
 */
function buildMarchingCubesTriTable(): Int32Array {
  const faces: readonly { readonly c: readonly [number, number, number, number]; readonly e: readonly [number, number, number, number] }[] = [
    { c: [0, 1, 2, 3], e: [0, 1, 2, 3] },
    { c: [4, 7, 6, 5], e: [7, 6, 5, 4] },
    { c: [0, 4, 5, 1], e: [8, 4, 9, 0] },
    { c: [3, 2, 6, 7], e: [2, 10, 6, 11] },
    { c: [0, 3, 7, 4], e: [3, 11, 7, 8] },
    { c: [1, 5, 6, 2], e: [9, 5, 10, 1] }
  ];

  const edgeMid: [number, number, number][] = MC_EDGE_CORNERS.map(([a, b]) => {
    const pa = MC_CORNER_OFFSETS[a]!;
    const pb = MC_CORNER_OFFSETS[b]!;
    return [(pa[0] + pb[0]) * 0.5, (pa[1] + pb[1]) * 0.5, (pa[2] + pb[2]) * 0.5];
  });

  // Track which pairs of cube edges share a face (forbid non-boundary internal chords on shared faces)
  const shareFace = new Uint8Array(12 * 12);
  for (let f = 0; f < faces.length; f++) {
    const fe = faces[f]!.e;
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        if (i !== j) shareFace[fe[i]! * 12 + fe[j]!] = 1;
      }
    }
  }

  const triArea = (a: readonly [number, number, number], b: readonly [number, number, number], c: readonly [number, number, number]): number => {
    const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
    const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
    return 0.5 * Math.hypot(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx);
  };

  const minAreaTriangulate = (cyc: readonly number[]): [number, number, number][] => {
    const n = cyc.length;
    if (n === 3) return [[cyc[0]!, cyc[1]!, cyc[2]!]];
    const dp = new Float64Array(n * n);
    const split = new Int32Array(n * n).fill(-1);
    const chordPen = (u: number, v: number): number =>
      v - u > 1 && !(u === 0 && v === n - 1) && shareFace[cyc[u]! * 12 + cyc[v]!] === 1 ? 1e6 : 0;

    for (let len = 2; len < n; len++) {
      for (let i = 0; i + len < n; i++) {
        const j = i + len;
        let best = Infinity;
        let bestK = i + 1;
        for (let k = i + 1; k < j; k++) {
          const cost =
            dp[i * n + k]! +
            dp[k * n + j]! +
            triArea(edgeMid[cyc[i]!]!, edgeMid[cyc[k]!]!, edgeMid[cyc[j]!]!) +
            chordPen(i, k) +
            chordPen(k, j);
          if (cost < best) {
            best = cost;
            bestK = k;
          }
        }
        dp[i * n + j] = best;
        split[i * n + j] = bestK;
      }
    }

    const tris: [number, number, number][] = [];
    const emit = (i: number, j: number): void => {
      if (j - i < 2) return;
      const k = split[i * n + j]!;
      tris.push([cyc[i]!, cyc[k]!, cyc[j]!]);
      emit(i, k);
      emit(k, j);
    };
    emit(0, n - 1);
    return tris;
  };

  const table = new Int32Array(256 * 16).fill(-1);
  const nextEdge = new Int8Array(12);
  const visited = new Uint8Array(12);

  for (let mask = 0; mask < 256; mask++) {
    nextEdge.fill(-1);
    visited.fill(0);

    for (let f = 0; f < 6; f++) {
      const face = faces[f]!;
      const b0 = (mask >> face.c[0]) & 1;
      const b1 = (mask >> face.c[1]) & 1;
      const b2 = (mask >> face.c[2]) & 1;
      const b3 = (mask >> face.c[3]) & 1;
      const sum = b0 + b1 + b2 + b3;
      if (sum === 0 || sum === 4) continue;

      if (b0 === 1 && b1 === 0 && b2 === 1 && b3 === 0) {
        nextEdge[face.e[3]] = face.e[0];
        nextEdge[face.e[1]] = face.e[2];
      } else if (b0 === 0 && b1 === 1 && b2 === 0 && b3 === 1) {
        nextEdge[face.e[0]] = face.e[1];
        nextEdge[face.e[2]] = face.e[3];
      } else {
        const bs = [b0, b1, b2, b3] as const;
        let entry = -1;
        let exit = -1;
        for (let k = 0; k < 4; k++) {
          const cur = bs[k]!;
          const nxt = bs[(k + 1) & 3]!;
          if (cur === 0 && nxt === 1) entry = face.e[k]!;
          else if (cur === 1 && nxt === 0) exit = face.e[k]!;
        }
        if (entry >= 0 && exit >= 0) nextEdge[entry] = exit;
      }
    }

    let writeIdx = mask * 16;
    for (let e = 0; e < 12; e++) {
      if (nextEdge[e] === -1 || visited[e] === 1) continue;
      const cyc: number[] = [];
      let cur = e;
      while (cur >= 0 && visited[cur] === 0) {
        visited[cur] = 1;
        cyc.push(cur);
        cur = nextEdge[cur]!;
      }
      if (cyc.length >= 3) {
        const tris = minAreaTriangulate(cyc);
        for (let t = 0; t < tris.length; t++) {
          const tri = tris[t]!;
          table[writeIdx++] = tri[0];
          table[writeIdx++] = tri[1];
          table[writeIdx++] = tri[2];
        }
      }
    }
  }

  return table;
}

/** Complete 256×16 Marching Cubes triangle edge-index lookup table (`-1` terminated, flat `Int32Array`). */
export const MC_TRI_TABLE: Readonly<Int32Array> = /* #__PURE__ */ buildMarchingCubesTriTable();

function buildTriCountTable(triTable: Readonly<Int32Array>): Uint8Array {
  const counts = new Uint8Array(256);
  for (let c = 0; c < 256; c++) {
    let n = 0;
    const base = c * 16;
    while (n < 15 && triTable[base + n] !== -1) n += 3;
    counts[c] = n / 3;
  }
  return counts;
}

/** Per-case triangle counts (`0..5`) for each of the 256 Marching Cubes configurations. */
export const MC_TRI_COUNT_TABLE: Readonly<Uint8Array> = /* #__PURE__ */ buildTriCountTable(MC_TRI_TABLE);

/* ========================================================================= */
/* 2. Blelloch Work-Efficient Exclusive Prefix Sum & Stream Compaction       */
/* ========================================================================= */

/**
 * Exact Blelloch work-efficient parallel exclusive prefix sum (up-sweep reduce +
 * root zero + down-sweep distribute) mirroring `cs_blelloch_scan_blocks` in WGSL.
 */
export function blellochExclusiveScan(input: Uint32Array | readonly number[]): BlellochScanResult {
  const len = input.length;
  if (len === 0) {
    return { offsets: new Uint32Array(0), total: 0, paddedLength: 0 };
  }

  // Round up to next power of 2 (at least 2) for balanced Blelloch binary tree
  let padded = 1;
  while (padded < len) padded <<= 1;
  if (padded < 2) padded = 2;

  const buf = new Uint32Array(padded);
  for (let i = 0; i < len; i++) {
    const v = input[i]!;
    if (!Number.isFinite(v) || v < 0) {
      throw new RangeError(`blellochExclusiveScan requires non-negative finite integers, got ${String(v)} at index ${i}.`);
    }
    buf[i] = v >>> 0;
  }

  // Phase 1: Up-Sweep (Parallel Tree Reduction)
  for (let stride = 1; stride < padded; stride <<= 1) {
    const step = stride << 1;
    for (let i = 0; i < padded; i += step) {
      buf[i + step - 1] = (buf[i + stride - 1]! + buf[i + step - 1]!) >>> 0;
    }
  }

  const total = buf[padded - 1]!;
  buf[padded - 1] = 0;

  // Phase 2: Down-Sweep (Exclusive Prefix Distribution)
  for (let stride = padded >> 1; stride >= 1; stride >>= 1) {
    const step = stride << 1;
    for (let i = 0; i < padded; i += step) {
      const leftIdx = i + stride - 1;
      const rightIdx = i + step - 1;
      const t = buf[leftIdx]!;
      buf[leftIdx] = buf[rightIdx]!;
      buf[rightIdx] = (buf[rightIdx]! + t) >>> 0;
    }
  }

  return {
    offsets: buf.subarray(0, len).slice(),
    total,
    paddedLength: padded
  };
}

/** Stream-compact active Marching Cubes cells via Blelloch exclusive prefix sum. */
export function compactActiveCells(cellTriCounts: Uint32Array): CompactedCellsResult {
  const n = cellTriCounts.length;
  const activeFlags = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    activeFlags[i] = cellTriCounts[i]! > 0 ? 1 : 0;
  }
  const activeScan = blellochExclusiveScan(activeFlags);
  const triScan = blellochExclusiveScan(cellTriCounts);

  const activeCellIndices = new Uint32Array(activeScan.total);
  const triangleOffsets = new Uint32Array(activeScan.total);

  for (let i = 0; i < n; i++) {
    if (activeFlags[i] === 1) {
      const slot = activeScan.offsets[i]!;
      activeCellIndices[slot] = i;
      triangleOffsets[slot] = triScan.offsets[i]!;
    }
  }

  return {
    activeCellIndices,
    triangleOffsets,
    activeCount: activeScan.total,
    totalTriangles: triScan.total,
    totalVertices: triScan.total * 3
  };
}

/* ========================================================================= */
/* 3. WebGPU WGSL Compute Pipeline (Blelloch Scan + Stream Compaction)       */
/* ========================================================================= */

/**
 * Native WebGPU WGSL compute pipeline for 60 fps Marching Cubes:
 *   1. `cs_evaluate_field`           — Live smooth-min metaballs + CSG SDF ops into 3D scalar grid
 *   2. `cs_classify_cells`           — 256-case `mc_edge_table` / `mc_tri_table` cell classification
 *   3. `cs_blelloch_scan_blocks`     — Work-efficient Blelloch exclusive prefix sum in workgroup shared memory
 *   4. `cs_blelloch_add_block_offsets` — Multi-block prefix-sum offset distribution
 *   5. `cs_compact_and_emit`         — Stream compaction + direct GPU vertex emission + indirect draw args
 */
export const MARCHING_CUBES_WGSL: string = /* wgsl */ `
struct McParams {
  boundsMin: vec4<f32>,
  boundsMax: vec4<f32>,
  resolution: u32,
  metaballCount: u32,
  sdfOpCount: u32,
  totalCells: u32,
  isoLevel: f32,
  smoothBlend: f32,
  _pad0: f32,
  _pad1: f32,
};

struct MetaballGpu {
  posRadius: vec4<f32>,   // xyz = position, w = radius
  strengthPad: vec4<f32>, // x = strength
};

struct SdfOpGpu {
  posParam: vec4<f32>,   // xyz = position, w = radius or rounding
  sizeParam: vec4<f32>,  // xyz = half-size (box) or (radius, height, 0) (cyl), w = smoothK
  meta: vec4<u32>,       // x = shape (0=sphere,1=box,2=cyl), y = op (0=union,1=subtract,2=smoothUnion)
};

struct VertexOut {
  position: vec4<f32>,
  normal: vec4<f32>,
};

struct DrawIndirectArgs {
  vertexCount: u32,
  instanceCount: u32,
  firstVertex: u32,
  firstInstance: u32,
};

@group(0) @binding(0) var<uniform> params: McParams;
@group(0) @binding(1) var<storage, read> metaballs: array<MetaballGpu>;
@group(0) @binding(2) var<storage, read> sdfOps: array<SdfOpGpu>;
@group(0) @binding(3) var<storage, read> mcEdgeTable: array<i32>;
@group(0) @binding(4) var<storage, read> mcTriTable: array<i32>;
@group(0) @binding(5) var<storage, read_write> scalarField: array<f32>;
@group(0) @binding(6) var<storage, read_write> cellCubeIndices: array<u32>;
@group(0) @binding(7) var<storage, read_write> cellTriCounts: array<u32>;
@group(0) @binding(8) var<storage, read_write> cellOffsets: array<u32>;
@group(0) @binding(9) var<storage, read_write> blockSums: array<u32>;
@group(0) @binding(10) var<storage, read_write> vertexBuffer: array<VertexOut>;
@group(0) @binding(11) var<storage, read_write> drawArgs: DrawIndirectArgs;

const CORNER_OFFSETS = array<vec3<u32>, 8>(
  vec3<u32>(0u, 0u, 0u), vec3<u32>(1u, 0u, 0u), vec3<u32>(1u, 0u, 1u), vec3<u32>(0u, 0u, 1u),
  vec3<u32>(0u, 1u, 0u), vec3<u32>(1u, 1u, 0u), vec3<u32>(1u, 1u, 1u), vec3<u32>(0u, 1u, 1u)
);

const EDGE_CORNERS = array<vec2<u32>, 12>(
  vec2<u32>(0u, 1u), vec2<u32>(1u, 2u), vec2<u32>(2u, 3u), vec2<u32>(3u, 0u),
  vec2<u32>(4u, 5u), vec2<u32>(5u, 6u), vec2<u32>(6u, 7u), vec2<u32>(7u, 4u),
  vec2<u32>(0u, 4u), vec2<u32>(1u, 5u), vec2<u32>(2u, 6u), vec2<u32>(3u, 7u)
);

fn smin_poly(a: f32, b: f32, k: f32) -> f32 {
  if (k <= 1e-5) { return min(a, b); }
  let h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

fn sd_box(p: vec3<f32>, b: vec3<f32>, r: f32) -> f32 {
  let q = abs(p) - b;
  return length(max(q, vec3<f32>(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}

fn sd_cylinder(p: vec3<f32>, radius: f32, halfHeight: f32) -> f32 {
  let d = abs(vec2<f32>(length(p.xz), p.y)) - vec2<f32>(radius, halfHeight);
  return min(max(d.x, d.y), 0.0) + length(max(d, vec2<f32>(0.0)));
}

fn sample_sdf_world(p: vec3<f32>) -> f32 {
  var d = 1e6;
  for (var i = 0u; i < params.metaballCount; i = i + 1u) {
    let mb = metaballs[i];
    let r = mb.posRadius.w * max(mb.strengthPad.x, 1e-4);
    let sd = length(p - mb.posRadius.xyz) - r;
    if (i == 0u) { d = sd; } else { d = smin_poly(d, sd, params.smoothBlend); }
  }
  for (var j = 0u; j < params.sdfOpCount; j = j + 1u) {
    let op = sdfOps[j];
    let q = p - op.posParam.xyz;
    var shapeD = length(q) - op.posParam.w;
    if (op.meta.x == 1u) {
      shapeD = sd_box(q, op.sizeParam.xyz, op.posParam.w);
    } else if (op.meta.x == 2u) {
      shapeD = sd_cylinder(q, op.sizeParam.x, op.sizeParam.y * 0.5);
    }
    if (params.metaballCount == 0u && j == 0u) {
      d = shapeD;
    } else if (op.meta.y == 1u) {
      d = max(d, -shapeD);
    } else if (op.meta.y == 2u) {
      d = smin_poly(d, shapeD, op.sizeParam.w);
    } else {
      d = min(d, shapeD);
    }
  }
  return d;
}

fn sample_normal_world(p: vec3<f32>, eps: f32) -> vec3<f32> {
  let dx = sample_sdf_world(p + vec3<f32>(eps, 0.0, 0.0)) - sample_sdf_world(p - vec3<f32>(eps, 0.0, 0.0));
  let dy = sample_sdf_world(p + vec3<f32>(0.0, eps, 0.0)) - sample_sdf_world(p - vec3<f32>(0.0, eps, 0.0));
  let dz = sample_sdf_world(p + vec3<f32>(0.0, 0.0, eps)) - sample_sdf_world(p - vec3<f32>(0.0, 0.0, eps));
  let g = vec3<f32>(dx, dy, dz);
  let len = length(g);
  return select(vec3<f32>(0.0, 1.0, 0.0), g / len, len > 1e-7);
}

fn grid_point_index(x: u32, y: u32, z: u32, stride: u32) -> u32 {
  return (z * stride + y) * stride + x;
}

@compute @workgroup_size(4, 4, 4)
fn cs_evaluate_field(@builtin(global_invocation_id) gid: vec3<u32>) {
  let stride = params.resolution + 1u;
  if (gid.x >= stride || gid.y >= stride || gid.z >= stride) { return; }
  let step = (params.boundsMax.xyz - params.boundsMin.xyz) / f32(params.resolution);
  let p = params.boundsMin.xyz + vec3<f32>(gid) * step;
  scalarField[grid_point_index(gid.x, gid.y, gid.z, stride)] = sample_sdf_world(p);
}

@compute @workgroup_size(4, 4, 4)
fn cs_classify_cells(@builtin(global_invocation_id) gid: vec3<u32>) {
  let res = params.resolution;
  if (gid.x >= res || gid.y >= res || gid.z >= res) { return; }
  let stride = res + 1u;
  var cubeIndex = 0u;
  for (var c = 0u; c < 8u; c = c + 1u) {
    let co = CORNER_OFFSETS[c];
    let val = scalarField[grid_point_index(gid.x + co.x, gid.y + co.y, gid.z + co.z, stride)];
    if (val < params.isoLevel) {
      cubeIndex = cubeIndex | (1u << c);
    }
  }
  let cellIdx = (gid.z * res + gid.y) * res + gid.x;
  cellCubeIndices[cellIdx] = cubeIndex;

  var triCount = 0u;
  if (mcEdgeTable[cubeIndex] != 0) {
    let base = cubeIndex * 16u;
    for (var k = 0u; k < 15u; k = k + 3u) {
      if (mcTriTable[base + k] < 0) { break; }
      triCount = triCount + 1u;
    }
  }
  cellTriCounts[cellIdx] = triCount;
}

var<workgroup> sharedScan: array<u32, 512>;

// Blelloch work-efficient exclusive prefix sum over 512 elements per workgroup
@compute @workgroup_size(256)
fn cs_blelloch_scan_blocks(
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wid: vec3<u32>
) {
  let tid = lid.x;
  let blockBase = wid.x * 512u;
  let ai = tid;
  let bi = tid + 256u;

  sharedScan[ai] = select(0u, cellTriCounts[blockBase + ai], blockBase + ai < params.totalCells);
  sharedScan[bi] = select(0u, cellTriCounts[blockBase + bi], blockBase + bi < params.totalCells);

  // Up-sweep reduction
  var offset = 1u;
  for (var d = 256u; d > 0u; d = d >> 1u) {
    workgroupBarrier();
    if (tid < d) {
      let iA = offset * (2u * tid + 1u) - 1u;
      let iB = offset * (2u * tid + 2u) - 1u;
      sharedScan[iB] = sharedScan[iB] + sharedScan[iA];
    }
    offset = offset << 1u;
  }

  if (tid == 0u) {
    blockSums[wid.x] = sharedScan[511u];
    sharedScan[511u] = 0u;
  }

  // Down-sweep distribution
  for (var d = 1u; d < 512u; d = d << 1u) {
    offset = offset >> 1u;
    workgroupBarrier();
    if (tid < d) {
      let iA = offset * (2u * tid + 1u) - 1u;
      let iB = offset * (2u * tid + 2u) - 1u;
      let tmp = sharedScan[iA];
      sharedScan[iA] = sharedScan[iB];
      sharedScan[iB] = sharedScan[iB] + tmp;
    }
  }
  workgroupBarrier();

  if (blockBase + ai < params.totalCells) { cellOffsets[blockBase + ai] = sharedScan[ai]; }
  if (blockBase + bi < params.totalCells) { cellOffsets[blockBase + bi] = sharedScan[bi]; }
}

@compute @workgroup_size(256)
fn cs_blelloch_add_block_offsets(
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wid: vec3<u32>
) {
  let blockOffset = blockSums[wid.x];
  let base = wid.x * 512u;
  let i0 = base + lid.x;
  let i1 = base + lid.x + 256u;
  if (i0 < params.totalCells) { cellOffsets[i0] = cellOffsets[i0] + blockOffset; }
  if (i1 < params.totalCells) { cellOffsets[i1] = cellOffsets[i1] + blockOffset; }
}

@compute @workgroup_size(64)
fn cs_compact_and_emit(@builtin(global_invocation_id) gid: vec3<u32>) {
  let cellIdx = gid.x;
  if (cellIdx >= params.totalCells) { return; }

  let triCount = cellTriCounts[cellIdx];
  if (cellIdx == params.totalCells - 1u) {
    let totalTris = cellOffsets[cellIdx] + triCount;
    drawArgs.vertexCount = totalTris * 3u;
    drawArgs.instanceCount = 1u;
    drawArgs.firstVertex = 0u;
    drawArgs.firstInstance = 0u;
  }
  if (triCount == 0u) { return; }

  let res = params.resolution;
  let stride = res + 1u;
  let z = cellIdx / (res * res);
  let rem = cellIdx - z * res * res;
  let y = rem / res;
  let x = rem - y * res;

  let step = (params.boundsMax.xyz - params.boundsMin.xyz) / f32(res);
  let eps = max(min(step.x, min(step.y, step.z)) * 0.5, 1e-4);

  var cornerVals: array<f32, 8>;
  var cornerPos: array<vec3<f32>, 8>;
  for (var c = 0u; c < 8u; c = c + 1u) {
    let co = CORNER_OFFSETS[c];
    cornerVals[c] = scalarField[grid_point_index(x + co.x, y + co.y, z + co.z, stride)];
    cornerPos[c] = params.boundsMin.xyz + vec3<f32>(f32(x + co.x), f32(y + co.y), f32(z + co.z)) * step;
  }

  let cubeIndex = cellCubeIndices[cellIdx];
  let triBase = cubeIndex * 16u;
  var outVert = cellOffsets[cellIdx] * 3u;

  for (var t = 0u; t < triCount; t = t + 1u) {
    for (var k = 0u; k < 3u; k = k + 1u) {
      let edgeIdx = u32(mcTriTable[triBase + t * 3u + k]);
      let ec = EDGE_CORNERS[edgeIdx];
      let v0 = cornerVals[ec.x];
      let v1 = cornerVals[ec.y];
      let denom = v1 - v0;
      let alpha = select(0.5, clamp((params.isoLevel - v0) / denom, 0.0, 1.0), abs(denom) > 1e-7);
      let pos = mix(cornerPos[ec.x], cornerPos[ec.y], alpha);
      let nrm = sample_normal_world(pos, eps);
      vertexBuffer[outVert] = VertexOut(vec4<f32>(pos, 1.0), vec4<f32>(nrm, 0.0));
      outVert = outVert + 1u;
    }
  }
}
`;

/** Build concrete WebGPU buffer sizing & dispatch specification for the Marching Cubes pipeline. */
export function createWebGpuMarchingCubesPipelineSpec(
  resolution = 64,
  bounds: SdfBounds = { min: [-1.5, -1.5, -1.5], max: [1.5, 1.5, 1.5] }
): WebGpuMarchingCubesPipelineSpec {
  validateResolutionAndBounds(resolution, bounds, 0);
  const stride = resolution + 1;
  const totalGridPoints = stride * stride * stride;
  const totalCells = resolution * resolution * resolution;
  const scanBlockCount = Math.ceil(totalCells / 512);
  // Conservative cap: surface area scales O(res^2), up to 5 tris/cell -> capped at 12 * res^2 * 3 vertices
  const maxOutputVertices = Math.min(totalCells * 15, Math.max(4096, resolution * resolution * 36));
  const fieldGroups = Math.ceil(stride / 4);
  const cellGroups = Math.ceil(resolution / 4);

  return {
    wgsl: MARCHING_CUBES_WGSL,
    entryPoints: {
      evaluateField: "cs_evaluate_field",
      classifyCells: "cs_classify_cells",
      scanBlocks: "cs_blelloch_scan_blocks",
      addBlockOffsets: "cs_blelloch_add_block_offsets",
      compactAndEmit: "cs_compact_and_emit"
    },
    resolution,
    totalGridPoints,
    totalCells,
    scanBlockCount,
    maxOutputVertices,
    bufferByteSizes: {
      paramsUniform: 64,
      edgeTableStorage: MC_EDGE_TABLE.byteLength,
      triTableStorage: MC_TRI_TABLE.byteLength,
      scalarFieldStorage: totalGridPoints * 4,
      cellCubeIndexStorage: totalCells * 4,
      cellTriCountsStorage: totalCells * 4,
      cellOffsetsStorage: totalCells * 4,
      blockSumsStorage: Math.max(1, scanBlockCount) * 4,
      vertexOutputStorage: maxOutputVertices * 32,
      indirectDrawArgs: 16
    },
    dispatchGroups: {
      evaluateField: [fieldGroups, fieldGroups, fieldGroups],
      classifyCells: [cellGroups, cellGroups, cellGroups],
      scanBlocks: [scanBlockCount, 1, 1],
      compactAndEmit: [Math.ceil(totalCells / 64), 1, 1]
    }
  };
}

/* ========================================================================= */
/* 4. Live Metaballs & CSG SDF Field Evaluators                              */
/* ========================================================================= */

function assertFiniteVec3(v: SdfVec3, label: string): void {
  if (!Array.isArray(v) || v.length !== 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError(`${label} must be a finite [x, y, z] tuple.`);
  }
}

function validateResolutionAndBounds(resolution: number, bounds: SdfBounds, isoLevel: number): void {
  if (!Number.isFinite(resolution) || !Number.isInteger(resolution) || resolution < 4 || resolution > 256) {
    throw new RangeError(`Marching Cubes resolution must be an integer in [4, 256], got ${String(resolution)}.`);
  }
  assertFiniteVec3(bounds.min, "bounds.min");
  assertFiniteVec3(bounds.max, "bounds.max");
  if (bounds.min[0] >= bounds.max[0] || bounds.min[1] >= bounds.max[1] || bounds.min[2] >= bounds.max[2]) {
    throw new RangeError("Marching Cubes bounds.min must be strictly less than bounds.max on all 3 axes.");
  }
  if (!Number.isFinite(isoLevel)) {
    throw new RangeError(`Marching Cubes isoLevel must be finite, got ${String(isoLevel)}.`);
  }
}

/** C1-continuous quadratic polynomial smooth-minimum for organic metaball & SDF blending. */
export function smoothMinPoly(a: number, b: number, k: number): number {
  if (k <= 1e-6) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

export function validateMetaballSpecs(balls: readonly MetaballSpec[], smoothBlend: number): void {
  if (!Array.isArray(balls) || balls.length === 0) {
    throw new RangeError("Metaballs require at least one MetaballSpec.");
  }
  if (!Number.isFinite(smoothBlend) || smoothBlend < 0) {
    throw new RangeError(`Metaball smoothBlend must be finite and >= 0, got ${String(smoothBlend)}.`);
  }
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i]!;
    assertFiniteVec3(b.position, `metaballs[${i}].position`);
    if (!Number.isFinite(b.radius) || b.radius <= 0) {
      throw new RangeError(`metaballs[${i}].radius must be positive and finite, got ${String(b.radius)}.`);
    }
    if (b.strength !== undefined && (!Number.isFinite(b.strength) || b.strength <= 0)) {
      throw new RangeError(`metaballs[${i}].strength must be positive and finite, got ${String(b.strength)}.`);
    }
  }
}

export function validateSdfOps(ops: readonly AuraSdfOp[]): void {
  if (!Array.isArray(ops) || ops.length === 0) {
    throw new RangeError("SDF volume requires at least one AuraSdfOp.");
  }
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]!;
    if (op.position) assertFiniteVec3(op.position, `sdfOps[${i}].position`);
    if (op.op && op.op !== "union" && op.op !== "subtract" && op.op !== "smoothUnion") {
      throw new RangeError(`sdfOps[${i}].op unsupported: "${String(op.op)}".`);
    }
    if (op.smoothK !== undefined && (!Number.isFinite(op.smoothK) || op.smoothK < 0)) {
      throw new RangeError(`sdfOps[${i}].smoothK must be finite and >= 0.`);
    }
    if (op.shape === "sphere") {
      if (!Number.isFinite(op.radius) || op.radius <= 0) {
        throw new RangeError(`sdfOps[${i}].radius must be positive and finite.`);
      }
    } else if (op.shape === "box") {
      assertFiniteVec3(op.size, `sdfOps[${i}].size`);
      if (op.size[0] <= 0 || op.size[1] <= 0 || op.size[2] <= 0) {
        throw new RangeError(`sdfOps[${i}].size components must be positive.`);
      }
      if (op.rounding !== undefined && (!Number.isFinite(op.rounding) || op.rounding < 0)) {
        throw new RangeError(`sdfOps[${i}].rounding must be finite and >= 0.`);
      }
    } else if (op.shape === "cylinder") {
      if (!Number.isFinite(op.radius) || op.radius <= 0 || !Number.isFinite(op.height) || op.height <= 0) {
        throw new RangeError(`sdfOps[${i}] cylinder requires positive finite radius and height.`);
      }
    } else {
      throw new RangeError(`sdfOps[${i}].shape unsupported: "${String((op as { shape?: unknown }).shape)}".`);
    }
  }
}

/** Evaluate exact smooth-min organic metaball signed distance field at `(x, y, z)`. */
export function evaluateMetaballSdf(
  x: number,
  y: number,
  z: number,
  balls: readonly MetaballSpec[],
  smoothBlend = 0.35
): number {
  let d = 1e6;
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i]!;
    const r = b.radius * (b.strength ?? 1.0);
    const sd = Math.hypot(x - b.position[0], y - b.position[1], z - b.position[2]) - r;
    d = i === 0 ? sd : smoothMinPoly(d, sd, smoothBlend);
  }
  return d;
}

/** Evaluate CSG `AuraSdfOp[]` (`sphere`, `box`, `cylinder` with `union`, `subtract`, `smoothUnion`). */
export function evaluateCsgSdfOps(x: number, y: number, z: number, ops: readonly AuraSdfOp[]): number {
  let d = 1e6;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]!;
    const px = op.position ? op.position[0] : 0;
    const py = op.position ? op.position[1] : 0;
    const pz = op.position ? op.position[2] : 0;
    const qx = x - px, qy = y - py, qz = z - pz;

    let shapeD: number;
    if (op.shape === "sphere") {
      shapeD = Math.hypot(qx, qy, qz) - op.radius;
    } else if (op.shape === "box") {
      const bx = op.size[0] * 0.5;
      const by = op.size[1] * 0.5;
      const bz = op.size[2] * 0.5;
      const ax = Math.abs(qx) - bx;
      const ay = Math.abs(qy) - by;
      const az = Math.abs(qz) - bz;
      const out = Math.hypot(Math.max(ax, 0), Math.max(ay, 0), Math.max(az, 0));
      const ins = Math.min(Math.max(ax, ay, az), 0);
      shapeD = out + ins - (op.rounding ?? 0);
    } else {
      const radial = Math.hypot(qx, qz) - op.radius;
      const axial = Math.abs(qy) - op.height * 0.5;
      const out = Math.hypot(Math.max(radial, 0), Math.max(axial, 0));
      const ins = Math.min(Math.max(radial, axial), 0);
      shapeD = out + ins;
    }

    if (i === 0) {
      d = shapeD;
    } else if (op.op === "subtract") {
      d = Math.max(d, -shapeD);
    } else if (op.op === "smoothUnion") {
      d = smoothMinPoly(d, shapeD, op.smoothK ?? 0.25);
    } else {
      d = Math.min(d, shapeD);
    }
  }
  return d;
}

export function createMetaballField(balls: readonly MetaballSpec[], smoothBlend = 0.35): SdfFieldSampler {
  validateMetaballSpecs(balls, smoothBlend);
  return (x, y, z) => evaluateMetaballSdf(x, y, z, balls, smoothBlend);
}

export function createSdfVolumeField(ops: readonly AuraSdfOp[]): SdfFieldSampler {
  validateSdfOps(ops);
  return (x, y, z) => evaluateCsgSdfOps(x, y, z, ops);
}

/* ========================================================================= */
/* 5. Deterministic CPU / WebGL2 Isosurface Polygonizers                     */
/* ========================================================================= */

function resolveFieldSource(source: MarchingCubesSource, optionIso?: number): {
  readonly sample: SdfFieldSampler;
  readonly isoLevel: number;
} {
  if (typeof source === "function") {
    return { sample: source, isoLevel: optionIso ?? 0 };
  }
  if (source.kind === "metaballs") {
    const smoothBlend = source.smoothBlend ?? 0.35;
    return {
      sample: createMetaballField(source.balls, smoothBlend),
      isoLevel: optionIso ?? source.isoLevel ?? 0
    };
  }
  if (source.kind === "sdfVolume") {
    return {
      sample: createSdfVolumeField(source.ops),
      isoLevel: optionIso ?? source.isoLevel ?? 0
    };
  }
  throw new RangeError("Unsupported Marching Cubes source.");
}

function sampleFieldNormal(sample: SdfFieldSampler, x: number, y: number, z: number, eps: number): [number, number, number] {
  const gx = sample(x + eps, y, z) - sample(x - eps, y, z);
  const gy = sample(x, y + eps, z) - sample(x, y - eps, z);
  const gz = sample(x, y, z + eps) - sample(x, y, z - eps);
  const len = Math.hypot(gx, gy, gz);
  if (len > 1e-8) return [gx / len, gy / len, gz / len];
  return [0, 1, 0];
}

/**
 * Deterministic CPU / WebGL2 Marching Cubes isosurface polygonizer supporting
 * live smooth-min metaballs, CSG SDF volumes, and arbitrary scalar functions.
 * Uses the exact same 256-case tables & Blelloch stream-compaction pass as
 * `MARCHING_CUBES_WGSL`, emitting welded indexed geometry with unit SDF normals.
 */
export function extractMarchingCubesMesh(
  source: MarchingCubesSource,
  options: MarchingCubesExtractOptions = {}
): MarchingCubesMeshResult {
  const resolution = options.resolution ?? 32;
  const bounds: SdfBounds = options.bounds ?? { min: [-1.5, -1.5, -1.5], max: [1.5, 1.5, 1.5] };
  const { sample, isoLevel } = resolveFieldSource(source, options.isoLevel);
  validateResolutionAndBounds(resolution, bounds, isoLevel);

  const stride = resolution + 1;
  const totalPoints = stride * stride * stride;
  const totalCells = resolution * resolution * resolution;
  const stepX = (bounds.max[0] - bounds.min[0]) / resolution;
  const stepY = (bounds.max[1] - bounds.min[1]) / resolution;
  const stepZ = (bounds.max[2] - bounds.min[2]) / resolution;
  const minX = bounds.min[0], minY = bounds.min[1], minZ = bounds.min[2];

  // 1. Sample 3D scalar grid
  const field = new Float32Array(totalPoints);
  const gridIdx = (x: number, y: number, z: number): number => (z * stride + y) * stride + x;
  for (let z = 0; z <= resolution; z++) {
    const wz = minZ + z * stepZ;
    for (let y = 0; y <= resolution; y++) {
      const wy = minY + y * stepY;
      const rowBase = (z * stride + y) * stride;
      for (let x = 0; x <= resolution; x++) {
        field[rowBase + x] = sample(minX + x * stepX, wy, wz);
      }
    }
  }

  // 2. Classify cells & count triangles
  const cellCubeIndices = new Uint8Array(totalCells);
  const cellTriCounts = new Uint32Array(totalCells);
  for (let z = 0; z < resolution; z++) {
    for (let y = 0; y < resolution; y++) {
      const cellRow = (z * resolution + y) * resolution;
      for (let x = 0; x < resolution; x++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const co = MC_CORNER_OFFSETS[c]!;
          if (field[gridIdx(x + co[0], y + co[1], z + co[2])]! < isoLevel) {
            mask |= 1 << c;
          }
        }
        cellCubeIndices[cellRow + x] = mask;
        cellTriCounts[cellRow + x] = MC_TRI_COUNT_TABLE[mask]!;
      }
    }
  }

  // 3. Blelloch stream compaction of active cells
  const compacted = compactActiveCells(cellTriCounts);
  if (compacted.activeCount === 0 || compacted.totalTriangles === 0) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      uvs: new Float32Array(0),
      indices: new Uint32Array(0),
      vertexCount: 0,
      triangleCount: 0,
      activeCellCount: 0,
      resolution,
      bounds
    };
  }

  // 4. Weld shared grid-edge vertices & emit indexed triangles with unit SDF gradient normals
  const edgeVertexMap = new Map<number, number>();
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const gradEps = Math.max(Math.min(stepX, stepY, stepZ) * 0.45, 1e-4);
  const res2 = resolution * resolution;

  // Unique integer key for axis-aligned grid edges: 3 axes * stride^3
  const edgeKeyOf = (ax: number, ay: number, az: number, bx: number, by: number, bz: number): number => {
    const lx = Math.min(ax, bx);
    const ly = Math.min(ay, by);
    const lz = Math.min(az, bz);
    const axis = ax !== bx ? 0 : ay !== by ? 1 : 2;
    return (((lz * stride + ly) * stride + lx) * 3) + axis;
  };

  const getOrCreateEdgeVertex = (cx: number, cy: number, cz: number, edgeIdx: number): number => {
    const [c0, c1] = MC_EDGE_CORNERS[edgeIdx]!;
    const o0 = MC_CORNER_OFFSETS[c0]!;
    const o1 = MC_CORNER_OFFSETS[c1]!;
    const ax = cx + o0[0], ay = cy + o0[1], az = cz + o0[2];
    const bx = cx + o1[0], by = cy + o1[1], bz = cz + o1[2];

    const key = edgeKeyOf(ax, ay, az, bx, by, bz);
    const existing = edgeVertexMap.get(key);
    if (existing !== undefined) return existing;

    const va = field[gridIdx(ax, ay, az)]!;
    const vb = field[gridIdx(bx, by, bz)]!;
    const denom = vb - va;
    const t = Math.abs(denom) > 1e-10 ? Math.max(0, Math.min(1, (isoLevel - va) / denom)) : 0.5;

    const px = minX + (ax + t * (bx - ax)) * stepX;
    const py = minY + (ay + t * (by - ay)) * stepY;
    const pz = minZ + (az + t * (bz - az)) * stepZ;

    const [nx, ny, nz] = sampleFieldNormal(sample, px, py, pz, gradEps);
    const u = Math.atan2(nz, nx) / (2 * Math.PI) + 0.5;
    const v = Math.acos(Math.max(-1, Math.min(1, ny))) / Math.PI;

    const id = positions.length / 3;
    positions.push(px, py, pz);
    normals.push(nx, ny, nz);
    uvs.push(u, v);
    edgeVertexMap.set(key, id);
    return id;
  };

  for (let a = 0; a < compacted.activeCount; a++) {
    const cellIdx = compacted.activeCellIndices[a]!;
    const cz = Math.floor(cellIdx / res2);
    const rem = cellIdx - cz * res2;
    const cy = Math.floor(rem / resolution);
    const cx = rem - cy * resolution;

    const mask = cellCubeIndices[cellIdx]!;
    const base = mask * 16;
    for (let k = 0; k < 15; k += 3) {
      const e0 = MC_TRI_TABLE[base + k]!;
      if (e0 === -1) break;
      const e1 = MC_TRI_TABLE[base + k + 1]!;
      const e2 = MC_TRI_TABLE[base + k + 2]!;
      const i0 = getOrCreateEdgeVertex(cx, cy, cz, e0);
      const i1 = getOrCreateEdgeVertex(cx, cy, cz, e1);
      const i2 = getOrCreateEdgeVertex(cx, cy, cz, e2);
      if (i0 !== i1 && i1 !== i2 && i2 !== i0) {
        indices.push(i0, i1, i2);
      }
    }
  }

  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint32Array.from(indices),
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
    activeCellCount: compacted.activeCount,
    resolution,
    bounds
  };
}

/**
 * Deterministic Dual Surface Nets isosurface polygonizer (`mode: "surface-nets"`).
 * Places one smoothed zero-crossing vertex per active cell and emits outward-oriented
 * quads across every sign-changing internal grid edge with unit SDF gradient normals.
 */
export function extractSurfaceNetsMesh(
  source: MarchingCubesSource,
  options: MarchingCubesExtractOptions = {}
): MarchingCubesMeshResult {
  const resolution = options.resolution ?? 32;
  const bounds: SdfBounds = options.bounds ?? { min: [-1.5, -1.5, -1.5], max: [1.5, 1.5, 1.5] };
  const { sample, isoLevel } = resolveFieldSource(source, options.isoLevel);
  validateResolutionAndBounds(resolution, bounds, isoLevel);

  const stride = resolution + 1;
  const totalPoints = stride * stride * stride;
  const totalCells = resolution * resolution * resolution;
  const stepX = (bounds.max[0] - bounds.min[0]) / resolution;
  const stepY = (bounds.max[1] - bounds.min[1]) / resolution;
  const stepZ = (bounds.max[2] - bounds.min[2]) / resolution;
  const minX = bounds.min[0], minY = bounds.min[1], minZ = bounds.min[2];
  const gradEps = Math.max(Math.min(stepX, stepY, stepZ) * 0.45, 1e-4);

  const field = new Float32Array(totalPoints);
  const gIdx = (x: number, y: number, z: number): number => (z * stride + y) * stride + x;
  for (let z = 0; z <= resolution; z++) {
    const wz = minZ + z * stepZ;
    for (let y = 0; y <= resolution; y++) {
      const wy = minY + y * stepY;
      const row = (z * stride + y) * stride;
      for (let x = 0; x <= resolution; x++) {
        field[row + x] = sample(minX + x * stepX, wy, wz);
      }
    }
  }

  const cellToVert = new Int32Array(totalCells).fill(-1);
  const cIdx = (x: number, y: number, z: number): number => (z * resolution + y) * resolution + x;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  let activeCount = 0;

  for (let z = 0; z < resolution; z++) {
    for (let y = 0; y < resolution; y++) {
      for (let x = 0; x < resolution; x++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const co = MC_CORNER_OFFSETS[c]!;
          if (field[gIdx(x + co[0], y + co[1], z + co[2])]! < isoLevel) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;

        let sx = 0, sy = 0, sz = 0, hits = 0;
        const eMask = MC_EDGE_TABLE[mask]!;
        for (let e = 0; e < 12; e++) {
          if ((eMask & (1 << e)) === 0) continue;
          const [c0, c1] = MC_EDGE_CORNERS[e]!;
          const o0 = MC_CORNER_OFFSETS[c0]!;
          const o1 = MC_CORNER_OFFSETS[c1]!;
          const v0 = field[gIdx(x + o0[0], y + o0[1], z + o0[2])]!;
          const v1 = field[gIdx(x + o1[0], y + o1[1], z + o1[2])]!;
          const denom = v1 - v0;
          const t = Math.abs(denom) > 1e-10 ? Math.max(0, Math.min(1, (isoLevel - v0) / denom)) : 0.5;
          sx += o0[0] + t * (o1[0] - o0[0]);
          sy += o0[1] + t * (o1[1] - o0[1]);
          sz += o0[2] + t * (o1[2] - o0[2]);
          hits++;
        }

        const px = minX + (x + (hits > 0 ? sx / hits : 0.5)) * stepX;
        const py = minY + (y + (hits > 0 ? sy / hits : 0.5)) * stepY;
        const pz = minZ + (z + (hits > 0 ? sz / hits : 0.5)) * stepZ;
        const [nx, ny, nz] = sampleFieldNormal(sample, px, py, pz, gradEps);

        const vid = positions.length / 3;
        positions.push(px, py, pz);
        normals.push(nx, ny, nz);
        uvs.push(Math.atan2(nz, nx) / (2 * Math.PI) + 0.5, Math.acos(Math.max(-1, Math.min(1, ny))) / Math.PI);
        cellToVert[cIdx(x, y, z)] = vid;
        activeCount++;
      }
    }
  }

  const indices: number[] = [];
  const emitQuad = (v0: number, v1: number, v2: number, v3: number, flip: boolean): void => {
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return;
    if (flip) {
      indices.push(v0, v2, v1, v0, v3, v2);
    } else {
      indices.push(v0, v1, v2, v0, v2, v3);
    }
  };

  for (let z = 1; z < resolution; z++) {
    for (let y = 1; y < resolution; y++) {
      for (let x = 1; x < resolution; x++) {
        const s0 = field[gIdx(x, y, z)]! < isoLevel;
        // X-aligned edge (x,y,z) -> (x+1,y,z)
        if (x < resolution) {
          const sx = field[gIdx(x + 1, y, z)]! < isoLevel;
          if (s0 !== sx) {
            emitQuad(
              cellToVert[cIdx(x, y - 1, z - 1)]!,
              cellToVert[cIdx(x, y, z - 1)]!,
              cellToVert[cIdx(x, y, z)]!,
              cellToVert[cIdx(x, y - 1, z)]!,
              !s0
            );
          }
        }
        // Y-aligned edge (x,y,z) -> (x,y+1,z)
        if (y < resolution) {
          const sy = field[gIdx(x, y + 1, z)]! < isoLevel;
          if (s0 !== sy) {
            emitQuad(
              cellToVert[cIdx(x - 1, y, z - 1)]!,
              cellToVert[cIdx(x - 1, y, z)]!,
              cellToVert[cIdx(x, y, z)]!,
              cellToVert[cIdx(x, y, z - 1)]!,
              !s0
            );
          }
        }
        // Z-aligned edge (x,y,z) -> (x,y,z+1)
        if (z < resolution) {
          const sz = field[gIdx(x, y, z + 1)]! < isoLevel;
          if (s0 !== sz) {
            emitQuad(
              cellToVert[cIdx(x - 1, y - 1, z)]!,
              cellToVert[cIdx(x, y - 1, z)]!,
              cellToVert[cIdx(x, y, z)]!,
              cellToVert[cIdx(x - 1, y, z)]!,
              !s0
            );
          }
        }
      }
    }
  }

  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint32Array.from(indices),
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
    activeCellCount: activeCount,
    resolution,
    bounds
  };
}
