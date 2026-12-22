/**
 * Aura3D 6.4.0 (WP-16) — Deterministic Procedural City Generator, Wave Function Collapse
 * Modular Block/Facade Solver & Banked Multi-Lane Spline Road/Bridge Geometry Builder.
 *
 * Pure, deterministic TypeScript geometry & topology builders with zero external
 * dependencies, zero Three.js, and zero top-level side effects.
 */

export type CityVec2 = readonly [number, number];
export type CityVec3 = readonly [number, number, number];

export type CityRoadStyle = "grid" | "organic" | "wfc";
export type CityDistrictKind = "downtown" | "commercial" | "residential" | "industrial" | "park";
export type CityRoadKind = "arterial" | "street" | "highway" | "bridge";

/* -------------------------------------------------------------------------- */
/* Wave Function Collapse (WFC) Types                                         */
/* -------------------------------------------------------------------------- */

export interface WfcTileSockets {
  readonly north: string;
  readonly east: string;
  readonly south: string;
  readonly west: string;
}

export interface WfcTileDefinition {
  readonly id: string;
  readonly weight: number;
  readonly sockets: WfcTileSockets;
  readonly category?: string;
  readonly heightScale?: number;
  readonly windowDensity?: number;
}

export interface WfcGridOptions {
  readonly width: number;
  readonly height: number;
  readonly seed?: number;
  readonly tiles?: readonly WfcTileDefinition[];
  readonly maxBacktracks?: number;
}

export interface WfcSolvedCell {
  readonly x: number;
  readonly y: number;
  readonly tileId: string;
  readonly category: string;
  readonly sockets: WfcTileSockets;
  readonly heightScale: number;
  readonly windowDensity: number;
}

export interface WfcGridResult {
  readonly width: number;
  readonly height: number;
  readonly seed: number;
  readonly cells: readonly WfcSolvedCell[];
  readonly contradictions: number;
  readonly backtracks: number;
  readonly converged: boolean;
}

/* -------------------------------------------------------------------------- */
/* Banked Spline Road & Bridge Types                                          */
/* -------------------------------------------------------------------------- */

export interface RoadMeshBuffer {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
}

export interface RoadSplineOptions {
  /** Centerline control points (at least 2 finite 3D points). */
  readonly points: readonly CityVec3[];
  /** Number of travel lanes in `[1, 12]` (default `2`). */
  readonly lanes?: number;
  /** Width of each lane in metres in `[2.0, 6.0]` (default `3.5`). */
  readonly laneWidth?: number;
  /** Enable centripetal corner superelevation banking (default `true`). */
  readonly banking?: boolean;
  /** Maximum banking angle in degrees in `[0, 30]` (default `12`). */
  readonly maxBankAngleDeg?: number;
  /** Extrude left/right safety guardrails along road shoulders (default `true`). */
  readonly guardrails?: boolean;
  /** Auto-detect elevated spans and generate bridge piers (default `"auto"`). */
  readonly bridges?: "auto" | "none";
  /** Elevation clearance threshold in metres above ground for bridge detection (default `1.25`). */
  readonly bridgeThresholdY?: number;
  /** Optional ground elevation sampler `(x, z) => y` (default `() => 0`). */
  readonly groundHeightAt?: (x: number, z: number) => number;
  /** Streetlight spacing along curbs in metres (`0` disables, default `28`). */
  readonly streetlights?: number;
  /** Treat control points as a closed loop (default `false`). */
  readonly closed?: boolean;
  /** Subdivisions per spline control segment in `[2, 64]` (default `12`). */
  readonly samplesPerSegment?: number;
}

export interface RoadSplineSample {
  readonly s: number;
  readonly t: number;
  readonly position: CityVec3;
  readonly tangent: CityVec3;
  readonly right: CityVec3;
  readonly up: CityVec3;
  readonly curvature: number;
  readonly bankAngleRad: number;
  readonly clearance: number;
  readonly isBridge: boolean;
}

export interface RoadPierTransform {
  readonly position: CityVec3;
  readonly groundY: number;
  readonly deckY: number;
  readonly height: number;
  readonly yawRad: number;
}

export interface RoadBridgeSpan {
  readonly startS: number;
  readonly endS: number;
  readonly minClearance: number;
  readonly maxClearance: number;
  readonly deckY: number;
  readonly piers: readonly RoadPierTransform[];
}

export interface StreetlightTransform {
  readonly position: CityVec3;
  readonly forward: CityVec3;
  readonly right: CityVec3;
  readonly side: "left" | "right";
  readonly yawRad: number;
  readonly height: number;
}

export interface TrafficLaneSpline {
  readonly id: string;
  readonly roadId: string;
  readonly laneIndex: number;
  readonly direction: 1 | -1;
  readonly width: number;
  readonly speedLimitMps: number;
  readonly points: readonly CityVec3[];
  readonly nextLaneIds: readonly string[];
}

export interface RoadSplineGeometryResult {
  readonly lanes: number;
  readonly laneWidth: number;
  readonly width: number;
  readonly totalLength: number;
  readonly closed: boolean;
  readonly banking: boolean;
  readonly roadMesh: RoadMeshBuffer;
  readonly guardrailMesh: RoadMeshBuffer;
  readonly bridgePierMesh: RoadMeshBuffer;
  readonly samples: readonly RoadSplineSample[];
  readonly bridges: readonly RoadBridgeSpan[];
  readonly streetlights: readonly StreetlightTransform[];
  readonly laneGraph: readonly TrafficLaneSpline[];
}

/* -------------------------------------------------------------------------- */
/* Procedural City Layout Types                                               */
/* -------------------------------------------------------------------------- */

export interface ProceduralCityOptions {
  /** Deterministic city generation seed (finite number). */
  readonly seed: number;
  /** Square city span in metres in `[40, 4000]` (default `240`). */
  readonly size?: number;
  /** Street network topology style (default `"grid"`). */
  readonly roadStyle?: CityRoadStyle;
  /** Generate an elevated banked perimeter highway loop (default `true`). */
  readonly highways?: boolean;
  /** Generate bridge spans & piers across river/canal crossings (default `true`). */
  readonly bridges?: boolean;
  /** Tag building lots with 1-quad parallax interior seeds & metadata (default `true`). */
  readonly interiors?: boolean;
  /** Place hanging neon signage anchors along downtown/commercial facades (default `true`). */
  readonly neon?: boolean;
  /** Target city block spacing in metres in `[16, 200]` (default `48`). */
  readonly blockSize?: number;
}

export interface CityFilletArc {
  readonly fromRoadId: string;
  readonly toRoadId: string;
  readonly radius: number;
  readonly points: readonly CityVec3[];
}

export interface CityIntersection {
  readonly id: string;
  readonly position: CityVec3;
  readonly degree: number;
  readonly roadIds: readonly string[];
  readonly filletRadius: number;
  readonly filletArcs: readonly CityFilletArc[];
}

export interface CityRoadSegment {
  readonly id: string;
  readonly fromIntersectionId: string;
  readonly toIntersectionId: string;
  readonly kind: CityRoadKind;
  readonly lanes: number;
  readonly width: number;
  readonly sidewalkWidth: number;
  readonly isBridge: boolean;
  readonly centerline: readonly CityVec3[];
}

export interface CitySidewalkPolygon {
  readonly blockId: string;
  readonly outerRing: readonly CityVec2[];
  readonly innerRing: readonly CityVec2[];
  readonly curbHeight: number;
}

export interface CityBuildingLot {
  readonly id: string;
  readonly blockId: string;
  readonly district: CityDistrictKind;
  readonly center: CityVec3;
  readonly footprint: readonly CityVec2[];
  readonly width: number;
  readonly depth: number;
  readonly height: number;
  readonly floors: number;
  readonly yawRad: number;
  readonly facadeWfc: WfcGridResult;
  readonly hasParallaxInteriors: boolean;
  readonly interiorSeed: number;
}

export interface CityBlock {
  readonly id: string;
  readonly district: CityDistrictKind;
  readonly polygon: readonly CityVec2[];
  readonly centroid: CityVec2;
  readonly area: number;
  readonly lots: readonly CityBuildingLot[];
}

export interface CityBridgeSpec {
  readonly id: string;
  readonly roadSegmentId: string;
  readonly start: CityVec3;
  readonly end: CityVec3;
  readonly deckElevation: number;
  readonly clearance: number;
  readonly piers: readonly CityVec3[];
}

export interface CityNeonAnchor {
  readonly id: string;
  readonly lotId: string;
  readonly position: CityVec3;
  readonly normal: CityVec3;
  readonly yawRad: number;
  readonly label: string;
  readonly paletteHex: string;
}

export interface ProceduralCityLayout {
  readonly seed: number;
  readonly size: number;
  readonly roadStyle: CityRoadStyle;
  readonly bounds: { readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number };
  readonly intersections: readonly CityIntersection[];
  readonly roadSegments: readonly CityRoadSegment[];
  readonly sidewalks: readonly CitySidewalkPolygon[];
  readonly blocks: readonly CityBlock[];
  readonly lots: readonly CityBuildingLot[];
  readonly bridges: readonly CityBridgeSpec[];
  readonly highwayLoop: RoadSplineGeometryResult | null;
  readonly trafficLanes: readonly TrafficLaneSpline[];
  readonly neonAnchors: readonly CityNeonAnchor[];
  readonly macroWfcGrid: WfcGridResult | null;
}

/* -------------------------------------------------------------------------- */
/* Deterministic PRNG & Vector Utilities                                      */
/* -------------------------------------------------------------------------- */

function createSeededRng(seed: number): () => number {
  let state = (Math.floor(seed * 1664525) ^ 0x9e3779b9) >>> 0;
  return (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function assertFiniteNumber(value: number, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`ProceduralCityAndRoads: ${name} must be a finite number.`);
  }
  return value;
}

function assertRange(value: number, min: number, max: number, name: string): number {
  assertFiniteNumber(value, name);
  if (value < min || value > max) {
    throw new RangeError(`ProceduralCityAndRoads: ${name} must be in [${min}, ${max}], got ${value}.`);
  }
  return value;
}

function vec3Sub(a: CityVec3, b: CityVec3): [number, number, number] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function vec3Cross(a: CityVec3, b: CityVec3): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function vec3Normalize(v: CityVec3, fallback: CityVec3 = [0, 1, 0]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len <= 1e-8) return [fallback[0], fallback[1], fallback[2]];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function vec3Dist(a: CityVec3, b: CityVec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function emptyMeshBuffer(): RoadMeshBuffer {
  return Object.freeze({
    positions: new Float32Array(0),
    normals: new Float32Array(0),
    uvs: new Float32Array(0),
    indices: new Uint32Array(0),
    vertexCount: 0,
    triangleCount: 0
  });
}

/* -------------------------------------------------------------------------- */
/* Default WFC Architectural & Urban Block Tilesets                           */
/* -------------------------------------------------------------------------- */

/** Modular architectural facade & rooftop tileset with closed socket closure (zero contradictions). */
export const DEFAULT_URBAN_FACADE_WFC_TILES: readonly WfcTileDefinition[] = Object.freeze([
  Object.freeze({
    id: "facade-glass-bay",
    weight: 3.2,
    sockets: Object.freeze({ north: "G", east: "G", south: "G", west: "G" }),
    category: "facade-mid",
    heightScale: 1.0,
    windowDensity: 0.85
  }),
  Object.freeze({
    id: "facade-masonry-bay",
    weight: 2.6,
    sockets: Object.freeze({ north: "M", east: "M", south: "M", west: "M" }),
    category: "facade-mid",
    heightScale: 1.0,
    windowDensity: 0.55
  }),
  Object.freeze({
    id: "facade-transition-gm",
    weight: 1.8,
    sockets: Object.freeze({ north: "G", east: "M", south: "G", west: "G" }),
    category: "facade-corner",
    heightScale: 1.0,
    windowDensity: 0.72
  }),
  Object.freeze({
    id: "facade-transition-mg",
    weight: 1.8,
    sockets: Object.freeze({ north: "M", east: "G", south: "M", west: "M" }),
    category: "facade-corner",
    heightScale: 1.0,
    windowDensity: 0.65
  }),
  Object.freeze({
    id: "facade-cornice-gm",
    weight: 1.6,
    sockets: Object.freeze({ north: "G", east: "G", south: "M", west: "G" }),
    category: "rooftop-terrace",
    heightScale: 1.05,
    windowDensity: 0.45
  }),
  Object.freeze({
    id: "facade-cornice-mg",
    weight: 1.6,
    sockets: Object.freeze({ north: "M", east: "M", south: "G", west: "M" }),
    category: "facade-base",
    heightScale: 1.1,
    windowDensity: 0.50
  }),
  Object.freeze({
    id: "rooftop-hvac-unit",
    weight: 1.4,
    sockets: Object.freeze({ north: "M", east: "G", south: "G", west: "M" }),
    category: "rooftop-hvac",
    heightScale: 0.85,
    windowDensity: 0.10
  }),
  Object.freeze({
    id: "rooftop-penthouse",
    weight: 1.2,
    sockets: Object.freeze({ north: "G", east: "M", south: "M", west: "G" }),
    category: "rooftop-penthouse",
    heightScale: 1.35,
    windowDensity: 0.78
  })
]);

/** Macro urban city-block tileset (`R` = street socket, `B` = block/plaza socket). */
export const DEFAULT_CITY_BLOCK_WFC_TILES: readonly WfcTileDefinition[] = Object.freeze([
  Object.freeze({ id: "block-plaza", weight: 1.4, sockets: Object.freeze({ north: "B", east: "B", south: "B", west: "B" }), category: "park", heightScale: 0.1, windowDensity: 0 }),
  Object.freeze({ id: "road-cross", weight: 2.2, sockets: Object.freeze({ north: "R", east: "R", south: "R", west: "R" }), category: "downtown", heightScale: 1.4, windowDensity: 0.85 }),
  Object.freeze({ id: "road-ns", weight: 2.4, sockets: Object.freeze({ north: "R", east: "B", south: "R", west: "B" }), category: "commercial", heightScale: 1.0, windowDensity: 0.7 }),
  Object.freeze({ id: "road-ew", weight: 2.4, sockets: Object.freeze({ north: "B", east: "R", south: "B", west: "R" }), category: "commercial", heightScale: 1.0, windowDensity: 0.7 }),
  Object.freeze({ id: "road-ne", weight: 1.5, sockets: Object.freeze({ north: "R", east: "R", south: "B", west: "B" }), category: "residential", heightScale: 0.75, windowDensity: 0.6 }),
  Object.freeze({ id: "road-se", weight: 1.5, sockets: Object.freeze({ north: "B", east: "R", south: "R", west: "B" }), category: "residential", heightScale: 0.75, windowDensity: 0.6 }),
  Object.freeze({ id: "road-sw", weight: 1.5, sockets: Object.freeze({ north: "B", east: "B", south: "R", west: "R" }), category: "residential", heightScale: 0.75, windowDensity: 0.6 }),
  Object.freeze({ id: "road-nw", weight: 1.5, sockets: Object.freeze({ north: "R", east: "B", south: "B", west: "R" }), category: "residential", heightScale: 0.75, windowDensity: 0.6 }),
  Object.freeze({ id: "road-t-nes", weight: 1.8, sockets: Object.freeze({ north: "R", east: "R", south: "R", west: "B" }), category: "commercial", heightScale: 1.15, windowDensity: 0.75 }),
  Object.freeze({ id: "road-t-esw", weight: 1.8, sockets: Object.freeze({ north: "B", east: "R", south: "R", west: "R" }), category: "commercial", heightScale: 1.15, windowDensity: 0.75 }),
  Object.freeze({ id: "road-t-swn", weight: 1.8, sockets: Object.freeze({ north: "R", east: "B", south: "R", west: "R" }), category: "commercial", heightScale: 1.15, windowDensity: 0.75 }),
  Object.freeze({ id: "road-t-wne", weight: 1.8, sockets: Object.freeze({ north: "R", east: "R", south: "B", west: "R" }), category: "commercial", heightScale: 1.15, windowDensity: 0.75 }),
  Object.freeze({ id: "road-cap-n", weight: 0.5, sockets: Object.freeze({ north: "R", east: "B", south: "B", west: "B" }), category: "industrial", heightScale: 0.65, windowDensity: 0.35 }),
  Object.freeze({ id: "road-cap-e", weight: 0.5, sockets: Object.freeze({ north: "B", east: "R", south: "B", west: "B" }), category: "industrial", heightScale: 0.65, windowDensity: 0.35 }),
  Object.freeze({ id: "road-cap-s", weight: 0.5, sockets: Object.freeze({ north: "B", east: "B", south: "R", west: "B" }), category: "industrial", heightScale: 0.65, windowDensity: 0.35 }),
  Object.freeze({ id: "road-cap-w", weight: 0.5, sockets: Object.freeze({ north: "B", east: "B", south: "B", west: "R" }), category: "industrial", heightScale: 0.65, windowDensity: 0.35 })
]);

/* -------------------------------------------------------------------------- */
/* Wave Function Collapse Solver (AC-3 Propagation + Deterministic Backtrack) */
/* -------------------------------------------------------------------------- */

type WfcDirIndex = 0 | 1 | 2 | 3; // 0=north, 1=east, 2=south, 3=west
const WFC_DX: readonly [number, number, number, number] = [0, 1, 0, -1];
const WFC_DY: readonly [number, number, number, number] = [-1, 0, 1, 0];

/**
 * Deterministic Wave Function Collapse (WFC) solver on a 2D `width × height` grid.
 *
 * Enforces exact socket matching:
 * - `cell(x, y).sockets.east === cell(x + 1, y).sockets.west`
 * - `cell(x, y).sockets.south === cell(x, y + 1).sockets.north`
 */
export function solveWfcGrid(options: WfcGridOptions): WfcGridResult {
  const width = options.width;
  const height = options.height;
  if (!Number.isInteger(width) || width < 1 || width > 128) {
    throw new RangeError(`solveWfcGrid: width must be an integer in [1, 128], got ${width}.`);
  }
  if (!Number.isInteger(height) || height < 1 || height > 128) {
    throw new RangeError(`solveWfcGrid: height must be an integer in [1, 128], got ${height}.`);
  }
  const seed = assertFiniteNumber(options.seed ?? 42, "seed");
  const tiles = options.tiles ?? DEFAULT_URBAN_FACADE_WFC_TILES;
  if (tiles.length === 0) {
    throw new RangeError("solveWfcGrid: tiles must contain at least one tile definition.");
  }
  for (let i = 0; i < tiles.length; i += 1) {
    const tile = tiles[i]!;
    if (!Number.isFinite(tile.weight) || tile.weight <= 0) {
      throw new RangeError(`solveWfcGrid: tile "${tile.id}" weight must be a positive finite number.`);
    }
  }
  const maxBacktracks = options.maxBacktracks ?? 64;
  if (!Number.isInteger(maxBacktracks) || maxBacktracks < 0 || maxBacktracks > 4096) {
    throw new RangeError(`solveWfcGrid: maxBacktracks must be an integer in [0, 4096].`);
  }

  const tileCount = tiles.length;
  const cellCount = width * height;

  // Precompute adjacency lookup tables: allowedNeighbors[tileIdx][dir] -> Set of valid neighbor tile indices
  const allowed: number[][][] = Array.from({ length: tileCount }, () => [[], [], [], []]);
  const socketOf = (t: WfcTileDefinition, d: WfcDirIndex): string =>
    d === 0 ? t.sockets.north : d === 1 ? t.sockets.east : d === 2 ? t.sockets.south : t.sockets.west;
  const oppositeDir = (d: WfcDirIndex): WfcDirIndex => ((d + 2) % 4) as WfcDirIndex;

  for (let a = 0; a < tileCount; a += 1) {
    const ta = tiles[a]!;
    for (let d = 0 as WfcDirIndex; d < 4; d = (d + 1) as WfcDirIndex) {
      const opp = oppositeDir(d);
      const sockA = socketOf(ta, d);
      const list = allowed[a]![d]!;
      for (let b = 0; b < tileCount; b += 1) {
        if (sockA === socketOf(tiles[b]!, opp)) {
          list.push(b);
        }
      }
    }
  }

  const rng = createSeededRng(seed);
  const fullMask = (): Uint8Array<ArrayBuffer> => {
    const arr = new Uint8Array(cellCount * tileCount);
    arr.fill(1);
    return arr;
  };

  const propagate = (domain: Uint8Array, counts: Int32Array, queue: number[]): boolean => {
    let qHead = 0;
    while (qHead < queue.length) {
      const idx = queue[qHead++]!;
      const cx = idx % width;
      const cy = Math.floor(idx / width);
      const base = idx * tileCount;

      for (let d = 0 as WfcDirIndex; d < 4; d = (d + 1) as WfcDirIndex) {
        const nx = cx + WFC_DX[d]!;
        const ny = cy + WFC_DY[d]!;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const nIdx = ny * width + nx;
        const nBase = nIdx * tileCount;

        // Collect all tile indices supported by at least one remaining candidate at `idx`
        const supported = new Uint8Array(tileCount);
        for (let t = 0; t < tileCount; t += 1) {
          if (domain[base + t] === 0) continue;
          const compat = allowed[t]![d]!;
          for (let k = 0; k < compat.length; k += 1) {
            supported[compat[k]!] = 1;
          }
        }

        let changed = false;
        for (let nt = 0; nt < tileCount; nt += 1) {
          if (domain[nBase + nt] === 1 && supported[nt] === 0) {
            domain[nBase + nt] = 0;
            counts[nIdx] = counts[nIdx]! - 1;
            changed = true;
            if (counts[nIdx]! <= 0) return false;
          }
        }
        if (changed) {
          queue.push(nIdx);
        }
      }
    }
    return true;
  };

  interface Snapshot {
    readonly domain: Uint8Array<ArrayBuffer>;
    readonly counts: Int32Array<ArrayBuffer>;
    readonly cellIdx: number;
    readonly triedTile: number;
  }

  let domain: Uint8Array<ArrayBuffer> = fullMask();
  let counts: Int32Array<ArrayBuffer> = new Int32Array(cellCount);
  counts.fill(tileCount);
  const stack: Snapshot[] = [];
  let backtracks = 0;

  // Initial global arc-consistency pass
  const initQueue: number[] = [];
  for (let i = 0; i < cellCount; i += 1) initQueue.push(i);
  let alive = propagate(domain, counts, initQueue);

  while (alive) {
    // Pick uncollapsed cell with minimum Shannon entropy (with deterministic jitter)
    let bestCell = -1;
    let bestEntropy = Number.POSITIVE_INFINITY;

    for (let i = 0; i < cellCount; i += 1) {
      const c = counts[i]!;
      if (c <= 1) continue;
      const base = i * tileCount;
      let sumW = 0;
      let sumWLogW = 0;
      for (let t = 0; t < tileCount; t += 1) {
        if (domain[base + t] === 0) continue;
        const w = tiles[t]!.weight;
        sumW += w;
        sumWLogW += w * Math.log(w);
      }
      const entropy = Math.log(sumW) - sumWLogW / sumW + rng() * 1e-5;
      if (entropy < bestEntropy) {
        bestEntropy = entropy;
        bestCell = i;
      }
    }

    if (bestCell === -1) {
      // Every cell has count === 1 -> converged!
      break;
    }

    // Weighted choice among remaining candidates in bestCell
    const base = bestCell * tileCount;
    let totalW = 0;
    for (let t = 0; t < tileCount; t += 1) {
      if (domain[base + t] === 1) totalW += tiles[t]!.weight;
    }
    let pick = rng() * totalW;
    let chosenTile = -1;
    for (let t = 0; t < tileCount; t += 1) {
      if (domain[base + t] === 0) continue;
      chosenTile = t;
      pick -= tiles[t]!.weight;
      if (pick <= 0) break;
    }

    // Save snapshot for deterministic backtracking
    if (counts[bestCell]! > 1) {
      stack.push({
        domain: domain.slice(),
        counts: counts.slice(),
        cellIdx: bestCell,
        triedTile: chosenTile
      });
    }

    // Collapse bestCell to chosenTile
    for (let t = 0; t < tileCount; t += 1) {
      domain[base + t] = t === chosenTile ? 1 : 0;
    }
    counts[bestCell] = 1;

    if (!propagate(domain, counts, [bestCell])) {
      // Backtrack
      let recovered = false;
      while (stack.length > 0 && backtracks < maxBacktracks) {
        const snap = stack.pop()!;
        backtracks += 1;
        domain = snap.domain;
        counts = snap.counts;
        const sBase = snap.cellIdx * tileCount;
        if (domain[sBase + snap.triedTile] === 1) {
          domain[sBase + snap.triedTile] = 0;
          counts[snap.cellIdx] = counts[snap.cellIdx]! - 1;
        }
        if (counts[snap.cellIdx]! > 0 && propagate(domain, counts, [snap.cellIdx])) {
          recovered = true;
          break;
        }
      }
      if (!recovered) {
        alive = false;
      }
    }
  }

  // Verify solved cells and count contradictions
  let contradictions = 0;
  const cells: WfcSolvedCell[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      const base = idx * tileCount;
      let picked = -1;
      for (let t = 0; t < tileCount; t += 1) {
        if (domain[base + t] === 1) {
          picked = t;
          break;
        }
      }
      if (picked === -1) {
        contradictions += 1;
        picked = 0;
      }
      const tile = tiles[picked]!;
      cells.push(
        Object.freeze({
          x,
          y,
          tileId: tile.id,
          category: tile.category ?? "modular",
          sockets: tile.sockets,
          heightScale: tile.heightScale ?? 1.0,
          windowDensity: tile.windowDensity ?? 0.6
        })
      );
    }
  }

  // Also verify pairwise adjacency consistency across the entire output grid
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const cell = cells[y * width + x]!;
      if (x + 1 < width) {
        const right = cells[y * width + (x + 1)]!;
        if (cell.sockets.east !== right.sockets.west) contradictions += 1;
      }
      if (y + 1 < height) {
        const south = cells[(y + 1) * width + x]!;
        if (cell.sockets.south !== south.sockets.north) contradictions += 1;
      }
    }
  }

  return Object.freeze({
    width,
    height,
    seed,
    cells: Object.freeze(cells),
    contradictions,
    backtracks,
    converged: alive && contradictions === 0
  });
}

/* -------------------------------------------------------------------------- */
/* Centripetal Catmull-Rom Spline Road, Banking, Bridges & AI Lane Graph      */
/* -------------------------------------------------------------------------- */

function evalCentripetalCatmullRom(
  p0: CityVec3,
  p1: CityVec3,
  p2: CityVec3,
  p3: CityVec3,
  u: number
): [number, number, number] {
  const alpha = 0.5;
  const dt0 = Math.max(1e-4, Math.pow(vec3Dist(p0, p1), alpha));
  const dt1 = Math.max(1e-4, Math.pow(vec3Dist(p1, p2), alpha));
  const dt2 = Math.max(1e-4, Math.pow(vec3Dist(p2, p3), alpha));

  const t0 = 0;
  const t1 = t0 + dt0;
  const t2 = t1 + dt1;
  const t3 = t2 + dt2;
  const t = t1 + u * (t2 - t1);

  const lerp3 = (
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    ta: number,
    tb: number
  ): [number, number, number] => {
    const denom = Math.max(1e-6, tb - ta);
    const w0 = (tb - t) / denom;
    const w1 = (t - ta) / denom;
    return [w0 * a[0] + w1 * b[0], w0 * a[1] + w1 * b[1], w0 * a[2] + w1 * b[2]];
  };

  const a1 = lerp3(p0, p1, t0, t1);
  const a2 = lerp3(p1, p2, t1, t2);
  const a3 = lerp3(p2, p3, t2, t3);
  const b1 = lerp3(a1, a2, t0, t2);
  const b2 = lerp3(a2, a3, t1, t3);
  return lerp3(b1, b2, t1, t2);
}

function appendBoxMesh(
  positions: number[],
  normals: number[],
  uvs: number[],
  indices: number[],
  center: CityVec3,
  right: CityVec3,
  up: CityVec3,
  forward: CityVec3,
  halfW: number,
  halfH: number,
  halfD: number
): void {
  const corner = (sx: number, sy: number, sz: number): [number, number, number] => [
    center[0] + right[0] * (sx * halfW) + up[0] * (sy * halfH) + forward[0] * (sz * halfD),
    center[1] + right[1] * (sx * halfW) + up[1] * (sy * halfH) + forward[1] * (sz * halfD),
    center[2] + right[2] * (sx * halfW) + up[2] * (sy * halfH) + forward[2] * (sz * halfD)
  ];

  // 6 outward-wound CCW faces
  const faces: readonly {
    n: CityVec3;
    verts: readonly [CityVec3, CityVec3, CityVec3, CityVec3];
  }[] = [
    // +right
    { n: right, verts: [corner(1, -1, 1), corner(1, -1, -1), corner(1, 1, -1), corner(1, 1, 1)] },
    // -right
    { n: [-right[0], -right[1], -right[2]], verts: [corner(-1, -1, -1), corner(-1, -1, 1), corner(-1, 1, 1), corner(-1, 1, -1)] },
    // +up
    { n: up, verts: [corner(-1, 1, 1), corner(1, 1, 1), corner(1, 1, -1), corner(-1, 1, -1)] },
    // -up
    { n: [-up[0], -up[1], -up[2]], verts: [corner(-1, -1, -1), corner(1, -1, -1), corner(1, -1, 1), corner(-1, -1, 1)] },
    // +forward
    { n: forward, verts: [corner(-1, -1, 1), corner(1, -1, 1), corner(1, 1, 1), corner(-1, 1, 1)] },
    // -forward
    { n: [-forward[0], -forward[1], -forward[2]], verts: [corner(1, -1, -1), corner(-1, -1, -1), corner(-1, 1, -1), corner(1, 1, -1)] }
  ];

  const faceUvs: readonly [number, number][] = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1]
  ];

  for (const f of faces) {
    const base = positions.length / 3;
    const n = vec3Normalize(f.n);
    for (let i = 0; i < 4; i += 1) {
      const v = f.verts[i]!;
      positions.push(v[0], v[1], v[2]);
      normals.push(n[0], n[1], n[2]);
      uvs.push(faceUvs[i]![0], faceUvs[i]![1]);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

/**
 * Build a spline-extruded multi-lane road mesh with centripetal corner banking,
 * auto-detected bridge spans + piers, guardrails, streetlamp transforms, and an
 * AI traffic lane spline graph.
 */
export function buildRoadSplineGeometry(options: RoadSplineOptions): RoadSplineGeometryResult {
  const pts = options.points;
  if (!Array.isArray(pts) || pts.length < 2) {
    throw new RangeError("buildRoadSplineGeometry: points must contain at least 2 finite 3D points.");
  }
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    if (!Array.isArray(p) || p.length !== 3 || !p.every((v) => typeof v === "number" && Number.isFinite(v))) {
      throw new RangeError(`buildRoadSplineGeometry: points[${i}] must be a finite [x, y, z] tuple.`);
    }
  }

  const lanes = options.lanes ?? 2;
  if (!Number.isInteger(lanes) || lanes < 1 || lanes > 12) {
    throw new RangeError(`buildRoadSplineGeometry: lanes must be an integer in [1, 12], got ${lanes}.`);
  }
  const laneWidth = assertRange(options.laneWidth ?? 3.5, 2.0, 6.0, "laneWidth");
  const banking = options.banking ?? true;
  const maxBankAngleDeg = assertRange(options.maxBankAngleDeg ?? 12, 0, 30, "maxBankAngleDeg");
  const guardrails = options.guardrails ?? true;
  const bridgesMode = options.bridges ?? "auto";
  if (bridgesMode !== "auto" && bridgesMode !== "none") {
    throw new RangeError(`buildRoadSplineGeometry: bridges must be "auto" or "none".`);
  }
  const bridgeThresholdY = assertRange(options.bridgeThresholdY ?? 1.25, 0.1, 100, "bridgeThresholdY");
  const groundHeightAt = options.groundHeightAt ?? (() => 0);
  const streetlightSpacing = assertRange(options.streetlights ?? 28, 0, 1000, "streetlights");
  const closed = options.closed ?? false;
  if (closed && pts.length < 3) {
    throw new RangeError("buildRoadSplineGeometry: closed road spline requires at least 3 control points.");
  }
  const samplesPerSegment = options.samplesPerSegment ?? 12;
  if (!Number.isInteger(samplesPerSegment) || samplesPerSegment < 2 || samplesPerSegment > 64) {
    throw new RangeError(`buildRoadSplineGeometry: samplesPerSegment must be an integer in [2, 64].`);
  }

  // Evaluate raw centripetal Catmull-Rom positions
  const segCount = closed ? pts.length : pts.length - 1;
  const rawPositions: [number, number, number][] = [];
  const getCtrl = (idx: number): CityVec3 => {
    if (closed) {
      return pts[((idx % pts.length) + pts.length) % pts.length]!;
    }
    if (idx < 0) {
      const a = pts[0]!;
      const b = pts[1]!;
      return [2 * a[0] - b[0], 2 * a[1] - b[1], 2 * a[2] - b[2]];
    }
    if (idx >= pts.length) {
      const a = pts[pts.length - 1]!;
      const b = pts[pts.length - 2]!;
      return [2 * a[0] - b[0], 2 * a[1] - b[1], 2 * a[2] - b[2]];
    }
    return pts[idx]!;
  };

  for (let s = 0; s < segCount; s += 1) {
    const p0 = getCtrl(s - 1);
    const p1 = getCtrl(s);
    const p2 = getCtrl(s + 1);
    const p3 = getCtrl(s + 2);
    const steps = s === segCount - 1 && !closed ? samplesPerSegment : samplesPerSegment;
    const endStep = s === segCount - 1 ? steps : steps - 1;
    for (let j = 0; j <= endStep; j += 1) {
      const u = j / steps;
      const pos = evalCentripetalCatmullRom(p0, p1, p2, p3, u);
      if (
        rawPositions.length === 0 ||
        vec3Dist(rawPositions[rawPositions.length - 1]!, pos) > 1e-4 ||
        (s === segCount - 1 && j === endStep)
      ) {
        rawPositions.push(pos);
      }
    }
  }

  if (rawPositions.length < 2) {
    throw new RangeError("buildRoadSplineGeometry: control points are degenerate (zero total length).");
  }

  const n = rawPositions.length;
  const arcLengths = new Float64Array(n);
  for (let i = 1; i < n; i += 1) {
    arcLengths[i] = arcLengths[i - 1]! + vec3Dist(rawPositions[i - 1]!, rawPositions[i]!);
  }
  const totalLength = arcLengths[n - 1]!;
  if (totalLength <= 1e-4) {
    throw new RangeError("buildRoadSplineGeometry: road spline has near-zero length.");
  }

  // Compute tangents & base upright frames
  const tangents: [number, number, number][] = [];
  const baseRights: [number, number, number][] = [];
  const baseUps: [number, number, number][] = [];
  const worldUp: CityVec3 = [0, 1, 0];

  for (let i = 0; i < n; i += 1) {
    const prevIdx = i === 0 ? (closed ? n - 2 : 0) : i - 1;
    const nextIdx = i === n - 1 ? (closed ? 1 : n - 1) : i + 1;
    const dir = vec3Sub(rawPositions[nextIdx]!, rawPositions[prevIdx]!);
    const tangent = vec3Normalize(dir, [0, 0, -1]);
    // Right = normalize(forward x worldUp)
    let right = vec3Cross(tangent, worldUp);
    if (Math.hypot(right[0], right[1], right[2]) < 1e-5) {
      right = [1, 0, 0];
    } else {
      right = vec3Normalize(right, [1, 0, 0]);
    }
    const up = vec3Normalize(vec3Cross(right, tangent), [0, 1, 0]);
    tangents.push(tangent);
    baseRights.push(right);
    baseUps.push(up);
  }

  // Compute signed horizontal curvature kappa(s) and smooth for realistic banking
  const rawCurvature = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const prevIdx = i === 0 ? (closed ? n - 2 : 0) : i - 1;
    const nextIdx = i === n - 1 ? (closed ? 1 : n - 1) : i + 1;
    const tPrev = tangents[prevIdx]!;
    const tNext = tangents[nextIdx]!;
    const ds = Math.max(
      1e-3,
      closed && (i === 0 || i === n - 1)
        ? vec3Dist(rawPositions[prevIdx]!, rawPositions[i]!) + vec3Dist(rawPositions[i]!, rawPositions[nextIdx]!)
        : arcLengths[nextIdx]! - arcLengths[prevIdx]!
    );
    const dtx = (tNext[0] - tPrev[0]) / ds;
    const dty = (tNext[1] - tPrev[1]) / ds;
    const dtz = (tNext[2] - tPrev[2]) / ds;
    const r = baseRights[i]!;
    // Positive signed curvature => curve bends toward +right
    rawCurvature[i] = dtx * r[0] + dty * r[1] + dtz * r[2];
  }

  const smoothCurvature = new Float64Array(n);
  const weights = [0.1, 0.2, 0.4, 0.2, 0.1];
  for (let i = 0; i < n; i += 1) {
    let acc = 0;
    for (let k = -2; k <= 2; k += 1) {
      const idx = closed
        ? ((i + k) % (n - 1) + (n - 1)) % (n - 1)
        : Math.min(n - 1, Math.max(0, i + k));
      acc += rawCurvature[idx]! * weights[k + 2]!;
    }
    smoothCurvature[i] = acc;
  }

  const maxBankRad = (maxBankAngleDeg * Math.PI) / 180;
  const bankGain = 14.0; // maps curvature (1/m) smoothly into realistic banking angle

  const samples: RoadSplineSample[] = [];
  for (let i = 0; i < n; i += 1) {
    const pos = rawPositions[i]!;
    const tangent = tangents[i]!;
    const r0 = baseRights[i]!;
    const u0 = baseUps[i]!;
    const kappa = smoothCurvature[i]!;
    const bankRad = banking ? Math.max(-maxBankRad, Math.min(maxBankRad, Math.atan(kappa * bankGain))) : 0;
    const cb = Math.cos(bankRad);
    const sb = Math.sin(bankRad);

    // Positive bankRad (turning right) tilts normal toward +right, lowers right edge, raises left edge
    const bankedRight = vec3Normalize(
      [r0[0] * cb - u0[0] * sb, r0[1] * cb - u0[1] * sb, r0[2] * cb - u0[2] * sb],
      r0
    );
    const bankedUp = vec3Normalize(
      [r0[0] * sb + u0[0] * cb, r0[1] * sb + u0[1] * cb, r0[2] * sb + u0[2] * cb],
      u0
    );
    const groundY = groundHeightAt(pos[0], pos[2]);
    const clearance = pos[1] - groundY;
    const isBridge = bridgesMode === "auto" && clearance >= bridgeThresholdY;

    samples.push(
      Object.freeze({
        s: arcLengths[i]!,
        t: arcLengths[i]! / totalLength,
        position: Object.freeze([pos[0], pos[1], pos[2]] as const),
        tangent: Object.freeze([tangent[0], tangent[1], tangent[2]] as const),
        right: Object.freeze([bankedRight[0], bankedRight[1], bankedRight[2]] as const),
        up: Object.freeze([bankedUp[0], bankedUp[1], bankedUp[2]] as const),
        curvature: kappa,
        bankAngleRad: bankRad,
        clearance,
        isBridge
      })
    );
  }

  // Extrude road surface mesh (5 cross-section points: shoulder-L, lane-L, crown, lane-R, shoulder-R)
  const roadWidth = lanes * laneWidth;
  const shoulderWidth = 0.65;
  const halfTotal = roadWidth * 0.5 + shoulderWidth;
  const crossFractions = [-1.0, -0.5, 0.0, 0.5, 1.0];
  const crownHeight = 0.06;
  const cols = crossFractions.length;

  const roadPos = new Float32Array(n * cols * 3);
  const roadNorm = new Float32Array(n * cols * 3);
  const roadUv = new Float32Array(n * cols * 2);
  const roadIdx = new Uint32Array((n - 1) * (cols - 1) * 6);

  for (let i = 0; i < n; i += 1) {
    const smp = samples[i]!;
    for (let c = 0; c < cols; c += 1) {
      const f = crossFractions[c]!;
      const lat = f * halfTotal;
      const crown = crownHeight * (1 - f * f);
      const vIdx = i * cols + c;
      roadPos[vIdx * 3] = smp.position[0] + smp.right[0] * lat + smp.up[0] * crown;
      roadPos[vIdx * 3 + 1] = smp.position[1] + smp.right[1] * lat + smp.up[1] * crown;
      roadPos[vIdx * 3 + 2] = smp.position[2] + smp.right[2] * lat + smp.up[2] * crown;

      // Tilt normal subtly for road crown while keeping exact unit length
      const crownSlope = (-2 * crownHeight * f) / halfTotal;
      const nVec = vec3Normalize(
        [
          smp.up[0] - smp.right[0] * crownSlope,
          smp.up[1] - smp.right[1] * crownSlope,
          smp.up[2] - smp.right[2] * crownSlope
        ],
        smp.up
      );
      roadNorm[vIdx * 3] = nVec[0];
      roadNorm[vIdx * 3 + 1] = nVec[1];
      roadNorm[vIdx * 3 + 2] = nVec[2];

      roadUv[vIdx * 2] = (f + 1) * 0.5;
      roadUv[vIdx * 2 + 1] = smp.s / 8.0;
    }
  }

  let idxPtr = 0;
  for (let i = 0; i < n - 1; i += 1) {
    for (let c = 0; c < cols - 1; c += 1) {
      const v00 = i * cols + c;
      const v01 = v00 + 1;
      const v10 = (i + 1) * cols + c;
      const v11 = v10 + 1;
      // CCW upward-facing: (v00, v01, v10) and (v01, v11, v10)
      roadIdx[idxPtr++] = v00;
      roadIdx[idxPtr++] = v01;
      roadIdx[idxPtr++] = v10;
      roadIdx[idxPtr++] = v01;
      roadIdx[idxPtr++] = v11;
      roadIdx[idxPtr++] = v10;
    }
  }

  const roadMesh: RoadMeshBuffer = Object.freeze({
    positions: roadPos,
    normals: roadNorm,
    uvs: roadUv,
    indices: roadIdx,
    vertexCount: n * cols,
    triangleCount: (n - 1) * (cols - 1) * 2
  });

  // Extrude guardrails along both shoulders
  let guardrailMesh: RoadMeshBuffer = emptyMeshBuffer();
  if (guardrails) {
    const grPos: number[] = [];
    const grNorm: number[] = [];
    const grUv: number[] = [];
    const grIdx: number[] = [];
    const railOffset = halfTotal + 0.18;
    const railProfile: readonly [number, number][] = [
      [-0.08, 0.12],
      [0.08, 0.12],
      [0.08, 0.82],
      [-0.08, 0.82]
    ];

    for (const side of [-1, 1] as const) {
      const sideBaseVert = grPos.length / 3;
      for (let i = 0; i < n; i += 1) {
        const smp = samples[i]!;
        for (let p = 0; p < railProfile.length; p += 1) {
          const [dx, dy] = railProfile[p]!;
          const lat = side * railOffset + dx;
          grPos.push(
            smp.position[0] + smp.right[0] * lat + smp.up[0] * dy,
            smp.position[1] + smp.right[1] * lat + smp.up[1] * dy,
            smp.position[2] + smp.right[2] * lat + smp.up[2] * dy
          );
          const nOut = vec3Normalize(
            p === 2 || p === 3
              ? [smp.up[0], smp.up[1], smp.up[2]]
              : [smp.right[0] * (p === 1 ? 1 : -1), smp.right[1] * (p === 1 ? 1 : -1), smp.right[2] * (p === 1 ? 1 : -1)],
            smp.up
          );
          grNorm.push(nOut[0], nOut[1], nOut[2]);
          grUv.push(p / 3, smp.s / 4.0);
        }
      }
      const stride = railProfile.length;
      for (let i = 0; i < n - 1; i += 1) {
        for (let p = 0; p < stride; p += 1) {
          const pn = (p + 1) % stride;
          const a = sideBaseVert + i * stride + p;
          const b = sideBaseVert + i * stride + pn;
          const c = sideBaseVert + (i + 1) * stride + p;
          const d = sideBaseVert + (i + 1) * stride + pn;
          grIdx.push(a, b, c, b, d, c);
        }
      }
    }

    guardrailMesh = Object.freeze({
      positions: Float32Array.from(grPos),
      normals: Float32Array.from(grNorm),
      uvs: Float32Array.from(grUv),
      indices: Uint32Array.from(grIdx),
      vertexCount: grPos.length / 3,
      triangleCount: grIdx.length / 3
    });
  }

  // Auto-detect bridge spans & build piers
  const bridges: RoadBridgeSpan[] = [];
  const pierPos: number[] = [];
  const pierNorm: number[] = [];
  const pierUv: number[] = [];
  const pierIdx: number[] = [];

  if (bridgesMode === "auto") {
    let i = 0;
    while (i < n) {
      if (!samples[i]!.isBridge) {
        i += 1;
        continue;
      }
      const startIdx = i;
      while (i < n && samples[i]!.isBridge) i += 1;
      const endIdx = i - 1;

      const startS = samples[startIdx]!.s;
      const endS = samples[endIdx]!.s;
      let minClearance = Number.POSITIVE_INFINITY;
      let maxClearance = 0;
      let deckSum = 0;
      for (let k = startIdx; k <= endIdx; k += 1) {
        const s = samples[k]!;
        if (s.clearance < minClearance) minClearance = s.clearance;
        if (s.clearance > maxClearance) maxClearance = s.clearance;
        deckSum += s.position[1];
      }
      const deckY = deckSum / (endIdx - startIdx + 1);

      const piers: RoadPierTransform[] = [];
      const pierSpacing = 22.0;
      const spanLen = Math.max(0, endS - startS);
      const pierCount = Math.max(1, Math.floor(spanLen / pierSpacing) + 1);

      for (let p = 0; p < pierCount; p += 1) {
        const frac = pierCount === 1 ? 0.5 : (p + 0.5) / pierCount;
        const targetS = startS + spanLen * frac;
        // Find nearest sample in [startIdx, endIdx]
        let bestK = startIdx;
        let bestDiff = Number.POSITIVE_INFINITY;
        for (let k = startIdx; k <= endIdx; k += 1) {
          const d = Math.abs(samples[k]!.s - targetS);
          if (d < bestDiff) {
            bestDiff = d;
            bestK = k;
          }
        }
        const smp = samples[bestK]!;
        const groundY = groundHeightAt(smp.position[0], smp.position[2]);
        const pierH = Math.max(0.5, smp.position[1] - 0.35 - groundY);
        const yawRad = Math.atan2(smp.tangent[0], smp.tangent[2]);
        const pierCenterY = groundY + pierH * 0.5;

        piers.push(
          Object.freeze({
            position: Object.freeze([smp.position[0], groundY, smp.position[2]] as const),
            groundY,
            deckY: smp.position[1],
            height: pierH,
            yawRad
          })
        );

        // Twin piers or wide central column
        const pierOffsets = lanes >= 4 ? [-roadWidth * 0.28, roadWidth * 0.28] : [0];
        for (const lat of pierOffsets) {
          const px = smp.position[0] + smp.right[0] * lat;
          const pz = smp.position[2] + smp.right[2] * lat;
          appendBoxMesh(
            pierPos,
            pierNorm,
            pierUv,
            pierIdx,
            [px, pierCenterY, pz],
            smp.right,
            [0, 1, 0],
            smp.tangent,
            0.75,
            pierH * 0.5,
            0.9
          );
        }
      }

      bridges.push(
        Object.freeze({
          startS,
          endS,
          minClearance,
          maxClearance,
          deckY,
          piers: Object.freeze(piers)
        })
      );
    }
  }

  const bridgePierMesh: RoadMeshBuffer =
    pierPos.length > 0
      ? Object.freeze({
          positions: Float32Array.from(pierPos),
          normals: Float32Array.from(pierNorm),
          uvs: Float32Array.from(pierUv),
          indices: Uint32Array.from(pierIdx),
          vertexCount: pierPos.length / 3,
          triangleCount: pierIdx.length / 3
        })
      : emptyMeshBuffer();

  // Place streetlights along outer curb
  const streetlights: StreetlightTransform[] = [];
  if (streetlightSpacing > 0) {
    const lampOffset = halfTotal + 0.55;
    let nextS = streetlightSpacing * 0.5;
    let lampToggle = 0;
    for (let i = 1; i < n; i += 1) {
      const a = samples[i - 1]!;
      const b = samples[i]!;
      while (nextS <= b.s && nextS < totalLength - 1e-3) {
        const seg = Math.max(1e-6, b.s - a.s);
        const alpha = Math.min(1, Math.max(0, (nextS - a.s) / seg));
        const px = a.position[0] + (b.position[0] - a.position[0]) * alpha;
        const py = a.position[1] + (b.position[1] - a.position[1]) * alpha;
        const pz = a.position[2] + (b.position[2] - a.position[2]) * alpha;
        const fwd = vec3Normalize([
          a.tangent[0] + (b.tangent[0] - a.tangent[0]) * alpha,
          a.tangent[1] + (b.tangent[1] - a.tangent[1]) * alpha,
          a.tangent[2] + (b.tangent[2] - a.tangent[2]) * alpha
        ]);
        const rgt = vec3Normalize([
          a.right[0] + (b.right[0] - a.right[0]) * alpha,
          a.right[1] + (b.right[1] - a.right[1]) * alpha,
          a.right[2] + (b.right[2] - a.right[2]) * alpha
        ]);
        const side: "left" | "right" = lampToggle % 2 === 0 ? "right" : "left";
        const sign = side === "right" ? 1 : -1;
        streetlights.push(
          Object.freeze({
            position: Object.freeze([px + rgt[0] * lampOffset * sign, py, pz + rgt[2] * lampOffset * sign] as const),
            forward: Object.freeze([fwd[0], fwd[1], fwd[2]] as const),
            right: Object.freeze([rgt[0], rgt[1], rgt[2]] as const),
            side,
            yawRad: Math.atan2(fwd[0], fwd[2]),
            height: 7.5
          })
        );
        lampToggle += 1;
        nextS += streetlightSpacing;
      }
    }
  }

  // Construct directed AI traffic lane splines (right-hand traffic convention)
  const laneGraph: TrafficLaneSpline[] = [];
  const halfRoad = roadWidth * 0.5;
  const reverseCount = lanes >= 2 ? Math.floor(lanes / 2) : 0;

  for (let l = 0; l < lanes; l += 1) {
    const direction: 1 | -1 = l < reverseCount ? -1 : 1;
    const latOffset = -halfRoad + (l + 0.5) * laneWidth;
    const lanePts: CityVec3[] = [];
    for (let i = 0; i < n; i += 1) {
      const smp = samples[i]!;
      lanePts.push(
        Object.freeze([
          smp.position[0] + smp.right[0] * latOffset + smp.up[0] * 0.12,
          smp.position[1] + smp.right[1] * latOffset + smp.up[1] * 0.12,
          smp.position[2] + smp.right[2] * latOffset + smp.up[2] * 0.12
        ] as const)
      );
    }
    if (direction === -1) lanePts.reverse();
    const id = `road-lane-${l}`;
    laneGraph.push(
      Object.freeze({
        id,
        roadId: "spline-road",
        laneIndex: l,
        direction,
        width: laneWidth,
        speedLimitMps: lanes >= 4 ? 27.8 : 13.9,
        points: Object.freeze(lanePts),
        nextLaneIds: Object.freeze(closed ? [id] : [])
      })
    );
  }

  return Object.freeze({
    lanes,
    laneWidth,
    width: roadWidth,
    totalLength,
    closed,
    banking,
    roadMesh,
    guardrailMesh,
    bridgePierMesh,
    samples: Object.freeze(samples),
    bridges: Object.freeze(bridges),
    streetlights: Object.freeze(streetlights),
    laneGraph: Object.freeze(laneGraph)
  });
}

/* -------------------------------------------------------------------------- */
/* Deterministic Procedural City Street Graph, Blocks, Lots & Traffic         */
/* -------------------------------------------------------------------------- */

const NEON_SIGN_LABELS: readonly string[] = [
  "RAMEN 24H",
  "ARCADE",
  "HOTEL",
  "CYBER CAFE",
  "OPEN",
  "LOUNGE",
  "GARAGE",
  "CINEMA",
  "SUSHI",
  "SYNTH BAR"
];

const NEON_SIGN_PALETTE: readonly string[] = [
  "#ff2a85",
  "#00e5ff",
  "#ffb703",
  "#8338ec",
  "#38ef7d",
  "#ff595e"
];

function computeFilletArcs(
  center: CityVec3,
  incident: readonly { readonly roadId: string; readonly angle: number; readonly halfWidth: number }[],
  filletRadius: number
): readonly CityFilletArc[] {
  if (incident.length < 2) return Object.freeze([]);
  const sorted = [...incident].sort((a, b) => a.angle - b.angle);
  const arcs: CityFilletArc[] = [];

  for (let i = 0; i < sorted.length; i += 1) {
    const a = sorted[i]!;
    const b = sorted[(i + 1) % sorted.length]!;
    let delta = b.angle - a.angle;
    if (delta <= 0) delta += Math.PI * 2;
    if (delta >= Math.PI * 1.65 || delta <= 0.2) continue;

    const midAngle = a.angle + delta * 0.5;
    const cornerDist = Math.max(a.halfWidth, b.halfWidth) + filletRadius;
    const points: CityVec3[] = [];
    const arcSteps = 5;
    for (let s = 0; s <= arcSteps; s += 1) {
      const f = s / arcSteps;
      const ang = a.angle + delta * (0.15 + 0.7 * f);
      const r = cornerDist * (1 - 0.18 * Math.sin(Math.PI * f));
      points.push(
        Object.freeze([
          center[0] + Math.cos(ang) * r,
          center[1],
          center[2] + Math.sin(ang) * r
        ] as const)
      );
    }
    arcs.push(
      Object.freeze({
        fromRoadId: a.roadId,
        toRoadId: b.roadId,
        radius: Math.max(1.5, filletRadius * Math.min(1.5, 1 / Math.max(0.4, Math.sin(midAngle * 0 + delta * 0.5)))),
        points: Object.freeze(points)
      })
    );
  }
  return Object.freeze(arcs);
}

function polygonArea2D(poly: readonly CityVec2[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) * 0.5;
}

/**
 * Moves each edge of a convex quad inward by its own distance (edge `i` runs from corner `i` to `i + 1`) and returns the
 * new corners. Distances shrink together when they would leave less than a third of the block.
 */
function insetQuadEdges(poly: readonly CityVec2[], distances: readonly number[]): readonly CityVec2[] {
  const cx = poly.reduce((acc, p) => acc + p[0], 0) / poly.length;
  const cz = poly.reduce((acc, p) => acc + p[1], 0) / poly.length;
  const lines = poly.map((a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const dx = (b[0] - a[0]) / len, dz = (b[1] - a[1]) / len;
    // Normal pointing at the block centre.
    const side = -dz * (cx - a[0]) + dx * (cz - a[1]);
    const sign = side >= 0 ? 1 : -1;
    return { a, dx, dz, nx: -dz * sign, nz: dx * sign, toCentre: Math.abs(side) };
  });
  const fit = Math.min(1, ...lines.map((line, i) => (line.toCentre * 0.67) / Math.max(1e-6, distances[i]!)));
  return Object.freeze(
    poly.map((_, i) => {
      const j = (i + poly.length - 1) % poly.length;
      const l0 = lines[j]!, l1 = lines[i]!;
      const x0 = l0.a[0] + l0.nx * distances[j]! * fit, z0 = l0.a[1] + l0.nz * distances[j]! * fit;
      const x1 = l1.a[0] + l1.nx * distances[i]! * fit, z1 = l1.a[1] + l1.nz * distances[i]! * fit;
      const det = l0.dx * l1.dz - l0.dz * l1.dx;
      if (Math.abs(det) < 1e-6) return Object.freeze([x1, z1] as const);
      const t = ((x1 - x0) * l1.dz - (z1 - z0) * l1.dx) / det;
      return Object.freeze([x0 + l0.dx * t, z0 + l0.dz * t] as const);
    })
  );
}

/**
 * Control points of the elevated loop: a rounded square that passes `clearance` metres outside the street grid on every
 * side and at the corners, so no ramp or building stands in it.
 */
function highwayLoopPoints(half: number, clearance: number): CityVec3[] {
  const reach = half + clearance;
  const corner = clearance * 1.3;
  const flat = reach - corner;
  const points: CityVec3[] = [];
  for (let quarter = 0; quarter < 4; quarter += 1) {
    const turn = (quarter * Math.PI) / 2;
    const c = Math.cos(turn), n = Math.sin(turn);
    const local: [number, number][] = [[reach, 0]];
    for (let k = 0; k <= 3; k += 1) {
      const a = (k / 3) * (Math.PI / 2);
      local.push([flat + Math.cos(a) * corner, flat + Math.sin(a) * corner]);
    }
    for (const [x, z] of local) {
      const px = x * c - z * n, pz = x * n + z * c;
      points.push(Object.freeze([px, 7.5 + 2.2 * Math.sin(Math.atan2(pz, px) * 2), pz] as const));
    }
  }
  return points;
}

/**
 * Deterministic seeded procedural city generator supporting `"grid"`, `"organic"`,
 * and `"wfc"` street topologies, filleted intersections, sidewalks, subdivided
 * lots with WFC modular facades, bridges, elevated banked highway loops, AI traffic
 * lanes, and neon facade anchors.
 */
export function generateProceduralCity(options: ProceduralCityOptions): ProceduralCityLayout {
  if (!options || typeof options !== "object") {
    throw new RangeError("generateProceduralCity: options object with finite seed is required.");
  }
  const seed = assertFiniteNumber(options.seed, "seed");
  const size = assertRange(options.size ?? 240, 40, 4000, "size");
  const roadStyle: CityRoadStyle = options.roadStyle ?? "grid";
  if (roadStyle !== "grid" && roadStyle !== "organic" && roadStyle !== "wfc") {
    throw new RangeError(`generateProceduralCity: unknown roadStyle "${String(roadStyle)}".`);
  }
  const highways = options.highways ?? true;
  const bridgesEnabled = options.bridges ?? true;
  const interiors = options.interiors ?? true;
  const neon = options.neon ?? true;
  const blockSize = assertRange(options.blockSize ?? 48, 16, 200, "blockSize");

  const rng = createSeededRng(seed);
  const half = size * 0.5;
  const gridCells = Math.max(2, Math.min(18, Math.round(size / blockSize)));
  const cellSpan = size / gridCells;

  // Optional WFC macro-grid when roadStyle === "wfc"
  const macroWfcGrid =
    roadStyle === "wfc"
      ? solveWfcGrid({
          width: gridCells,
          height: gridCells,
          seed: seed * 1.17 + 19,
          tiles: DEFAULT_CITY_BLOCK_WFC_TILES
        })
      : null;

  // Build street grid nodes `(gridCells + 1) × (gridCells + 1)`
  const nodeStride = gridCells + 1;
  const nodePositions: CityVec3[] = [];
  const canalZ = bridgesEnabled ? Math.round(gridCells * 0.5) * cellSpan - half : Number.POSITIVE_INFINITY;

  for (let gz = 0; gz < nodeStride; gz += 1) {
    for (let gx = 0; gx < nodeStride; gx += 1) {
      let x = -half + gx * cellSpan;
      let z = -half + gz * cellSpan;

      if (roadStyle === "organic" && gx > 0 && gx < gridCells && gz > 0 && gz < gridCells) {
        // Perturb interior intersections organically while preventing edge crossovers
        const jitter = cellSpan * 0.24;
        x += (rng() * 2 - 1) * jitter;
        z += (rng() * 2 - 1) * jitter;
      }

      // Slight elevation rise approaching river/canal bridge crossings
      let y = 0;
      if (bridgesEnabled) {
        const distToCanal = Math.abs(z - canalZ);
        if (distToCanal < cellSpan * 0.35) {
          y = 5.2;
        }
      }
      nodePositions.push(Object.freeze([x, y, z] as const));
    }
  }

  interface EdgeDraft {
    readonly id: string;
    readonly a: number;
    readonly b: number;
    readonly kind: CityRoadKind;
    readonly lanes: number;
    readonly isBridge: boolean;
  }

  const edges: EdgeDraft[] = [];
  const incidentByNode: { roadId: string; angle: number; halfWidth: number }[][] = Array.from(
    { length: nodePositions.length },
    () => []
  );

  const addEdge = (a: number, b: number, isArterial: boolean): void => {
    const pa = nodePositions[a]!;
    const pb = nodePositions[b]!;
    const crossingCanal =
      bridgesEnabled &&
      ((pa[2] <= canalZ + 1e-3 && pb[2] >= canalZ - 1e-3) ||
        (pb[2] <= canalZ + 1e-3 && pa[2] >= canalZ - 1e-3)) &&
      Math.abs(pa[2] - pb[2]) > cellSpan * 0.25;
    const isBridge = crossingCanal;
    const lanes = isArterial ? 4 : 2;
    const kind: CityRoadKind = isBridge ? "bridge" : isArterial ? "arterial" : "street";
    const id = `road-${edges.length}`;
    edges.push({ id, a, b, kind, lanes, isBridge });

    const halfWidth = lanes * 3.5 * 0.5;
    const angAB = Math.atan2(pb[2] - pa[2], pb[0] - pa[0]);
    const angBA = Math.atan2(pa[2] - pb[2], pa[0] - pb[0]);
    incidentByNode[a]!.push({ roadId: id, angle: angAB, halfWidth });
    incidentByNode[b]!.push({ roadId: id, angle: angBA, halfWidth });
  };

  // Horizontal edges (E-W)
  for (let gz = 0; gz < nodeStride; gz += 1) {
    const isArterial = gz === 0 || gz === gridCells || gz === Math.floor(gridCells / 2);
    for (let gx = 0; gx < gridCells; gx += 1) {
      if (roadStyle === "wfc" && macroWfcGrid && gz > 0 && gz < gridCells) {
        const northCell = macroWfcGrid.cells[(gz - 1) * gridCells + gx]!;
        const southCell = macroWfcGrid.cells[gz * gridCells + gx]!;
        // Keep arterial corridors + WFC road-socket edges
        if (!isArterial && northCell.sockets.south !== "R" && southCell.sockets.north !== "R") {
          continue;
        }
      }
      addEdge(gz * nodeStride + gx, gz * nodeStride + (gx + 1), isArterial);
    }
  }

  // Vertical edges (N-S)
  for (let gz = 0; gz < gridCells; gz += 1) {
    for (let gx = 0; gx < nodeStride; gx += 1) {
      const isArterial = gx === 0 || gx === gridCells || gx === Math.floor(gridCells / 2);
      if (roadStyle === "wfc" && macroWfcGrid && gx > 0 && gx < gridCells) {
        const westCell = macroWfcGrid.cells[gz * gridCells + (gx - 1)]!;
        const eastCell = macroWfcGrid.cells[gz * gridCells + gx]!;
        if (!isArterial && westCell.sockets.east !== "R" && eastCell.sockets.west !== "R") {
          continue;
        }
      }
      addEdge(gz * nodeStride + gx, (gz + 1) * nodeStride + gx, isArterial);
    }
  }

  // Build intersections with filleted corners
  const intersections: CityIntersection[] = [];
  for (let idx = 0; idx < nodePositions.length; idx += 1) {
    const inc = incidentByNode[idx]!;
    if (inc.length === 0) continue;
    const pos = nodePositions[idx]!;
    const filletRadius = inc.length >= 4 ? 4.2 : 3.0;
    intersections.push(
      Object.freeze({
        id: `int-${idx}`,
        position: pos,
        degree: inc.length,
        roadIds: Object.freeze(inc.map((e) => e.roadId)),
        filletRadius,
        filletArcs: computeFilletArcs(pos, inc, filletRadius)
      })
    );
  }

  // Build road segments, bridges, and directed traffic lanes
  const roadSegments: CityRoadSegment[] = [];
  const bridges: CityBridgeSpec[] = [];
  const rawTrafficLanes: {
    id: string;
    roadId: string;
    laneIndex: number;
    direction: 1 | -1;
    width: number;
    speedLimitMps: number;
    fromNode: number;
    toNode: number;
    points: CityVec3[];
  }[] = [];

  for (const edge of edges) {
    const pa = nodePositions[edge.a]!;
    const pb = nodePositions[edge.b]!;
    const laneWidth = 3.5;
    const width = edge.lanes * laneWidth;
    const sidewalkWidth = edge.isBridge ? 1.8 : 3.0;

    // 5-point centerline (with vertical bridge arch if isBridge)
    const centerline: CityVec3[] = [];
    for (let k = 0; k <= 4; k += 1) {
      const f = k / 4;
      const x = pa[0] + (pb[0] - pa[0]) * f;
      const z = pa[2] + (pb[2] - pa[2]) * f;
      const baseY = pa[1] + (pb[1] - pa[1]) * f;
      const arch = edge.isBridge ? Math.sin(Math.PI * f) * 2.4 : 0;
      centerline.push(Object.freeze([x, baseY + arch, z] as const));
    }

    roadSegments.push(
      Object.freeze({
        id: edge.id,
        fromIntersectionId: `int-${edge.a}`,
        toIntersectionId: `int-${edge.b}`,
        kind: edge.kind,
        lanes: edge.lanes,
        width,
        sidewalkWidth,
        isBridge: edge.isBridge,
        centerline: Object.freeze(centerline)
      })
    );

    if (edge.isBridge) {
      const midPt = centerline[2]!;
      const p1 = centerline[1]!;
      const p3 = centerline[3]!;
      bridges.push(
        Object.freeze({
          id: `bridge-${bridges.length}`,
          roadSegmentId: edge.id,
          start: pa,
          end: pb,
          deckElevation: midPt[1],
          clearance: Math.max(4.5, midPt[1]),
          piers: Object.freeze([
            Object.freeze([p1[0], 0, p1[2]] as const),
            Object.freeze([p3[0], 0, p3[2]] as const)
          ])
        })
      );
    }

    // Create directed traffic lanes for this segment
    const dx = pb[0] - pa[0];
    const dz = pb[2] - pa[2];
    const len = Math.max(1e-4, Math.hypot(dx, dz));
    const rx = -dz / len;
    const rz = dx / len;
    const reverseCount = Math.floor(edge.lanes / 2);

    for (let l = 0; l < edge.lanes; l += 1) {
      const direction: 1 | -1 = l < reverseCount ? -1 : 1;
      const lat = -width * 0.5 + (l + 0.5) * laneWidth;
      const lanePts = centerline.map((pt) =>
        Object.freeze([pt[0] + rx * lat, pt[1] + 0.1, pt[2] + rz * lat] as const)
      );
      if (direction === -1) lanePts.reverse();
      rawTrafficLanes.push({
        id: `${edge.id}-lane-${l}`,
        roadId: edge.id,
        laneIndex: l,
        direction,
        width: laneWidth,
        speedLimitMps: edge.kind === "arterial" ? 16.7 : 11.1,
        fromNode: direction === 1 ? edge.a : edge.b,
        toNode: direction === 1 ? edge.b : edge.a,
        points: lanePts
      });
    }
  }

  // Link outgoing lanes at each intersection to form a connected AI traffic graph
  const lanesByFromNode = new Map<number, string[]>();
  for (const lane of rawTrafficLanes) {
    const arr = lanesByFromNode.get(lane.fromNode);
    if (arr) arr.push(lane.id);
    else lanesByFromNode.set(lane.fromNode, [lane.id]);
  }

  const trafficLanes: TrafficLaneSpline[] = rawTrafficLanes.map((lane) => {
    const outgoing = (lanesByFromNode.get(lane.toNode) ?? []).filter((candId) => !candId.startsWith(`${lane.roadId}-`));
    return Object.freeze({
      id: lane.id,
      roadId: lane.roadId,
      laneIndex: lane.laneIndex,
      direction: lane.direction,
      width: lane.width,
      speedLimitMps: lane.speedLimitMps,
      points: Object.freeze(lane.points),
      nextLaneIds: Object.freeze(outgoing)
    });
  });

  // Build blocks, sidewalks, subdivided building lots with WFC modular facades & neon anchors
  const blocks: CityBlock[] = [];
  const sidewalks: CitySidewalkPolygon[] = [];
  const lots: CityBuildingLot[] = [];
  const neonAnchors: CityNeonAnchor[] = [];

  for (let gz = 0; gz < gridCells; gz += 1) {
    for (let gx = 0; gx < gridCells; gx += 1) {
      const n00 = nodePositions[gz * nodeStride + gx]!;
      const n10 = nodePositions[gz * nodeStride + (gx + 1)]!;
      const n11 = nodePositions[(gz + 1) * nodeStride + (gx + 1)]!;
      const n01 = nodePositions[(gz + 1) * nodeStride + gx]!;

      const rawPoly: readonly CityVec2[] = Object.freeze([
        Object.freeze([n00[0], n00[2]] as const),
        Object.freeze([n10[0], n10[2]] as const),
        Object.freeze([n11[0], n11[2]] as const),
        Object.freeze([n01[0], n01[2]] as const)
      ]);

      const blockId = `block-${gx}-${gz}`;
      // Each curb stands just outside its own road, which is twice as wide on an arterial.
      const middle = Math.floor(gridCells / 2);
      const curb = (line: number): number => (line === 0 || line === gridCells || line === middle ? 4 : 2) * 3.5 * 0.5 + 0.4;
      const curbs = [curb(gz), curb(gx + 1), curb(gz + 1), curb(gx)];
      const outerSidewalk = insetQuadEdges(rawPoly, curbs);
      const innerBuildArea = insetQuadEdges(rawPoly, curbs.map((d) => d + 3));
      const area = polygonArea2D(innerBuildArea);
      const cx = (n00[0] + n10[0] + n11[0] + n01[0]) * 0.25;
      const cz = (n00[2] + n10[2] + n11[2] + n01[2]) * 0.25;

      sidewalks.push(
        Object.freeze({
          blockId,
          outerRing: outerSidewalk,
          innerRing: innerBuildArea,
          curbHeight: 0.16
        })
      );

      // Assign district based on WFC macro tile or radial urban gradient
      const radial = Math.hypot(cx, cz) / Math.max(1, half);
      let district: CityDistrictKind;
      if (macroWfcGrid) {
        const cat = macroWfcGrid.cells[gz * gridCells + gx]!.category;
        district =
          cat === "downtown" || cat === "commercial" || cat === "residential" || cat === "industrial" || cat === "park"
            ? cat
            : "commercial";
      } else if (radial < 0.36) {
        district = "downtown";
      } else if (radial < 0.64) {
        district = rng() < 0.12 ? "park" : "commercial";
      } else if (radial < 0.86) {
        district = rng() < 0.14 ? "park" : "residential";
      } else {
        district = rng() < 0.45 ? "industrial" : "residential";
      }

      const blockLots: CityBuildingLot[] = [];
      if (district !== "park" && area > 36) {
        // Subdivide block into a 2×2 (or 2×1) grid of building lots via bilinear coordinates
        const subX = cellSpan >= 36 ? 2 : 1;
        const subZ = cellSpan >= 36 ? 2 : 1;
        const bilerp = (u: number, v: number): CityVec2 => {
          const p00 = innerBuildArea[0]!;
          const p10 = innerBuildArea[1]!;
          const p11 = innerBuildArea[2]!;
          const p01 = innerBuildArea[3]!;
          const topX = p00[0] + (p10[0] - p00[0]) * u;
          const topZ = p00[1] + (p10[1] - p00[1]) * u;
          const botX = p01[0] + (p11[0] - p01[0]) * u;
          const botZ = p01[1] + (p11[1] - p01[1]) * u;
          return Object.freeze([topX + (botX - topX) * v, topZ + (botZ - topZ) * v] as const);
        };

        for (let sz = 0; sz < subZ; sz += 1) {
          for (let sx = 0; sx < subX; sx += 1) {
            const pad = 0.06;
            const u0 = sx / subX + pad;
            const u1 = (sx + 1) / subX - pad;
            const v0 = sz / subZ + pad;
            const v1 = (sz + 1) / subZ - pad;
            const lotPoly: readonly CityVec2[] = Object.freeze([
              bilerp(u0, v0),
              bilerp(u1, v0),
              bilerp(u1, v1),
              bilerp(u0, v1)
            ]);
            const lx = (lotPoly[0]![0] + lotPoly[1]![0] + lotPoly[2]![0] + lotPoly[3]![0]) * 0.25;
            const lz = (lotPoly[0]![1] + lotPoly[1]![1] + lotPoly[2]![1] + lotPoly[3]![1]) * 0.25;
            const lotW = Math.hypot(lotPoly[1]![0] - lotPoly[0]![0], lotPoly[1]![1] - lotPoly[0]![1]);
            const lotD = Math.hypot(lotPoly[3]![0] - lotPoly[0]![0], lotPoly[3]![1] - lotPoly[0]![1]);
            const yawRad = Math.atan2(lotPoly[1]![1] - lotPoly[0]![1], lotPoly[1]![0] - lotPoly[0]![0]);

            const floorHeight = 3.4;
            const baseFloors =
              district === "downtown"
                ? 10 + Math.floor(rng() * 18)
                : district === "commercial"
                  ? 4 + Math.floor(rng() * 8)
                  : district === "residential"
                    ? 2 + Math.floor(rng() * 5)
                    : 2 + Math.floor(rng() * 3);
            const height = Number((baseFloors * floorHeight).toFixed(2));
            const lotIndex = lots.length;
            const lotId = `lot-${gx}-${gz}-${sx}-${sz}`;
            const facadeCols = Math.max(2, Math.min(6, Math.round(lotW / 5)));
            const facadeRows = Math.max(2, Math.min(6, Math.round(baseFloors / 2)));
            const facadeWfc = solveWfcGrid({
              width: facadeCols,
              height: facadeRows,
              seed: seed * 13.37 + lotIndex * 7.91,
              tiles: DEFAULT_URBAN_FACADE_WFC_TILES
            });

            const lot: CityBuildingLot = Object.freeze({
              id: lotId,
              blockId,
              district,
              center: Object.freeze([lx, 0, lz] as const),
              footprint: lotPoly,
              width: Number(lotW.toFixed(2)),
              depth: Number(lotD.toFixed(2)),
              height,
              floors: baseFloors,
              yawRad,
              facadeWfc,
              hasParallaxInteriors: interiors,
              interiorSeed: Math.floor(seed * 97 + lotIndex * 31)
            });

            blockLots.push(lot);
            lots.push(lot);

            if (neon && (district === "downtown" || district === "commercial") && rng() < 0.65) {
              const edgeMidX = (lotPoly[0]![0] + lotPoly[1]![0]) * 0.5;
              const edgeMidZ = (lotPoly[0]![1] + lotPoly[1]![1]) * 0.5;
              const nx = Math.sin(yawRad);
              const nz = -Math.cos(yawRad);
              neonAnchors.push(
                Object.freeze({
                  id: `neon-${neonAnchors.length}`,
                  lotId,
                  position: Object.freeze([edgeMidX + nx * 0.4, Math.min(height - 1.5, 4.5 + rng() * 6), edgeMidZ + nz * 0.4] as const),
                  normal: Object.freeze([nx, 0, nz] as const),
                  yawRad,
                  label: NEON_SIGN_LABELS[neonAnchors.length % NEON_SIGN_LABELS.length]!,
                  paletteHex: NEON_SIGN_PALETTE[neonAnchors.length % NEON_SIGN_PALETTE.length]!
                })
              );
            }
          }
        }
      }

      blocks.push(
        Object.freeze({
          id: blockId,
          district,
          polygon: rawPoly,
          centroid: Object.freeze([cx, cz] as const),
          area: Number(area.toFixed(2)),
          lots: Object.freeze(blockLots)
        })
      );
    }
  }

  // Optional elevated banked perimeter highway loop
  let highwayLoop: RoadSplineGeometryResult | null = null;
  if (highways) {
    const hwPts = highwayLoopPoints(half, 18);
    highwayLoop = buildRoadSplineGeometry({
      points: hwPts,
      lanes: 4,
      banking: true,
      guardrails: true,
      bridges: bridgesEnabled ? "auto" : "none",
      streetlights: 36,
      closed: true,
      samplesPerSegment: 8
    });
    for (const hwLane of highwayLoop.laneGraph) {
      trafficLanes.push(hwLane);
    }
  }

  return Object.freeze({
    seed,
    size,
    roadStyle,
    bounds: Object.freeze({ minX: -half, maxX: half, minZ: -half, maxZ: half }),
    intersections: Object.freeze(intersections),
    roadSegments: Object.freeze(roadSegments),
    sidewalks: Object.freeze(sidewalks),
    blocks: Object.freeze(blocks),
    lots: Object.freeze(lots),
    bridges: Object.freeze(bridges),
    highwayLoop,
    trafficLanes: Object.freeze(trafficLanes),
    neonAnchors: Object.freeze(neonAnchors),
    macroWfcGrid
  });
}
