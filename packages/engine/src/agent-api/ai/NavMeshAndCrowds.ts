/**
 * Aura3D 6.4.0 — UE5 Pillar 6: Pure-TS Zero-WASM Recast/Detour NavMesh,
 * Exact 2D/3D ORCA Crowd Avoidance (RVO2), Uniform Spatial Hash Grid,
 * and Shared Dijkstra Destination Flow Fields.
 *
 * Pure TypeScript, zero Three.js, zero WASM, zero top-level side effects.
 */

export type NavVec2 = readonly [number, number];
export type NavVec3 = readonly [number, number, number];
export type OffMeshLinkKind = "jump" | "climb" | "drop" | "portal";

export interface NavMeshTriangleSoup {
  readonly positions: Float32Array | readonly number[];
  readonly indices?: Uint16Array | Uint32Array | readonly number[];
}

export interface OffMeshLinkInput {
  readonly id?: string;
  readonly start: NavVec3;
  readonly end: NavVec3;
  readonly bidirectional?: boolean;
  readonly costMultiplier?: number;
  readonly kind?: OffMeshLinkKind;
  readonly areaFlags?: number;
}

export interface OffMeshLink extends OffMeshLinkInput {
  readonly id: string;
  readonly bidirectional: boolean;
  readonly costMultiplier: number;
  readonly kind: OffMeshLinkKind;
  readonly areaFlags: number;
  readonly startPoly: number;
  readonly endPoly: number;
}

export interface NavMeshBakeConfig {
  readonly cellSize?: number;
  readonly cellHeight?: number;
  readonly walkableSlopeAngleDeg?: number;
  readonly walkableClimb?: number;
  readonly walkableHeight?: number;
  readonly walkableRadius?: number;
  readonly minRegionArea?: number;
  readonly maxPolyVerts?: number;
  readonly spawnSeeds?: readonly NavVec3[];
  readonly spawnSnapDistance?: number;
  readonly offMeshLinks?: readonly OffMeshLinkInput[];
}

export interface NavPolyNeighbor {
  readonly targetPoly: number;
  readonly portalLeft: NavVec3;
  readonly portalRight: NavVec3;
  readonly costMultiplier: number;
  readonly offMeshLinkIndex: number | null;
}

export interface NavPoly {
  readonly index: number;
  readonly regionId: number;
  readonly areaFlags: number;
  readonly vertices: readonly NavVec3[];
  readonly centroid: NavVec3;
  readonly boundsMin: NavVec3;
  readonly boundsMax: NavVec3;
  readonly neighbors: readonly NavPolyNeighbor[];
}

export interface NavBvNode {
  readonly bmin: readonly [number, number, number];
  readonly bmax: readonly [number, number, number];
  /** Leaf polygon index (>= 0) or negative escape offset to skip subtree (< 0). */
  readonly i: number;
}

export interface NavMeshData {
  readonly polygons: readonly NavPoly[];
  readonly offMeshLinks: readonly OffMeshLink[];
  readonly bvTree: readonly NavBvNode[];
  readonly boundsMin: NavVec3;
  readonly boundsMax: NavVec3;
  readonly quantFactor: NavVec3;
  readonly cellSize: number;
  readonly cellHeight: number;
  readonly regionCount: number;
}

export interface NearestPolyResult { readonly polyIndex: number; readonly point: NavVec3; readonly distanceSq: number; }
export interface NavPathQueryOptions {
  readonly halfExtents?: NavVec3;
  readonly allowOffMeshLinks?: boolean;
  readonly areaCostMultipliers?: Readonly<Record<number, number>>;
  readonly maxIterations?: number;
}
export interface NavPathResult {
  readonly found: boolean;
  readonly path: readonly NavVec3[];
  readonly corridor: readonly number[];
  readonly cost: number;
  readonly startPoly: number;
  readonly endPoly: number;
}
export interface NavRaycastResult { readonly hit: boolean; readonly t: number; readonly point: NavVec3; readonly polyIndex: number; }
export interface OrcaLine { readonly point: NavVec2; readonly direction: NavVec2; }
export interface OrcaObstacleSegment { readonly start: NavVec2; readonly end: NavVec2; }

export interface OrcaAgentSpec {
  readonly id?: string;
  readonly position: NavVec3;
  readonly velocity?: NavVec3;
  readonly target?: NavVec3;
  readonly preferredVelocity?: NavVec3;
  readonly radius?: number;
  readonly maxSpeed?: number;
  readonly neighborDist?: number;
  readonly maxNeighbors?: number;
  readonly timeHorizon?: number;
  readonly timeHorizonObst?: number;
}

export interface OrcaAgentState {
  readonly id: string;
  readonly position: NavVec3;
  readonly velocity: NavVec3;
  readonly preferredVelocity: NavVec3;
  readonly target: NavVec3 | null;
  readonly radius: number;
  readonly maxSpeed: number;
  readonly speed: number;
}

export interface OrcaCrowdOptions {
  readonly mode?: "2d" | "3d";
  readonly cellSize?: number;
  readonly defaultRadius?: number;
  readonly defaultMaxSpeed?: number;
  readonly defaultNeighborDist?: number;
  readonly defaultMaxNeighbors?: number;
  readonly defaultTimeHorizon?: number;
  readonly defaultTimeHorizonObst?: number;
  readonly goalStopRadius?: number;
  readonly symmetryBias?: number;
}

export interface FlowFieldOptions {
  readonly minX: number;
  readonly minZ: number;
  readonly width: number;
  readonly depth: number;
  readonly cellSize: number;
  readonly blocked?: Uint8Array | ((gx: number, gz: number) => boolean);
  readonly costField?: Float32Array;
}

export interface DestinationFlowField {
  readonly minX: number;
  readonly minZ: number;
  readonly width: number;
  readonly depth: number;
  readonly cellSize: number;
  readonly integrationField: Float32Array;
  readonly flowX: Float32Array;
  readonly flowZ: Float32Array;
  readonly blocked: Uint8Array;
  sampleFlow(x: number, z: number): NavVec2;
  sampleCost(x: number, z: number): number;
}

const EPS = 1e-6;
const MAX_GRID_CELLS = 1_500_000;
const GOLDEN_ANGLE = 2.399963229728653;

function assertPos(v: number, name: string): number {
  if (!Number.isFinite(v) || v <= 0) throw new RangeError(`${name} must be positive finite, got ${String(v)}.`);
  return v;
}
function assertNonNeg(v: number, name: string): number {
  if (!Number.isFinite(v) || v < 0) throw new RangeError(`${name} must be non-negative finite, got ${String(v)}.`);
  return v;
}
function assertVec3(v: NavVec3, name: string): NavVec3 {
  if (!Array.isArray(v) || v.length !== 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError(`${name} must be a finite 3D tuple [x, y, z].`);
  }
  return [v[0], v[1], v[2]];
}
function assertVec2(v: NavVec2, name: string): NavVec2 {
  if (!Array.isArray(v) || v.length !== 2 || !Number.isFinite(v[0]) || !Number.isFinite(v[1])) {
    throw new RangeError(`${name} must be a finite 2D tuple [x, z].`);
  }
  return [v[0], v[1]];
}
const dist3 = (a: NavVec3, b: NavVec3): number => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
const triArea2D = (a: NavVec3, b: NavVec3, c: NavVec3): number =>
  (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]);
const eqXZ = (a: NavVec3, b: NavVec3, tolSq = 1e-10): boolean =>
  (b[0] - a[0]) ** 2 + (b[2] - a[2]) ** 2 <= tolSq;
const det2 = (a: NavVec2, b: NavVec2): number => a[0] * b[1] - a[1] * b[0];
const dot2 = (a: NavVec2, b: NavVec2): number => a[0] * b[0] + a[1] * b[1];

class MinHeap<T> {
  private readonly items: { p: number; v: T }[] = [];
  get size(): number { return this.items.length; }
  push(v: T, p: number): void {
    this.items.push({ p, v });
    for (let i = this.items.length - 1; i > 0;) {
      const parent = (i - 1) >> 1;
      if (this.items[parent]!.p <= this.items[i]!.p) break;
      [this.items[parent], this.items[i]] = [this.items[i]!, this.items[parent]!];
      i = parent;
    }
  }
  pop(): T | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0]!.v;
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      for (let i = 0, n = this.items.length;;) {
        const l = i * 2 + 1, r = l + 1;
        let s = i;
        if (l < n && this.items[l]!.p < this.items[s]!.p) s = l;
        if (r < n && this.items[r]!.p < this.items[s]!.p) s = r;
        if (s === i) break;
        [this.items[i], this.items[s]] = [this.items[s]!, this.items[i]!];
        i = s;
      }
    }
    return top;
  }
}

/* ========================================================================= */
/* 1. Pure-TS Recast-Style Voxel Heightfield & NavMesh Baker                 */
/* ========================================================================= */

interface SolidSpan { smin: number; smax: number; surfaceY: number; walkable: boolean; }
interface OpenSpan {
  readonly id: number; readonly gx: number; readonly gz: number;
  readonly y: number; readonly ceiling: number; readonly surfaceY: number;
  eroded: boolean; regionId: number; rectId: number;
  readonly neighbors: [number, number, number, number];
}
type Poly3 = [number, number, number][];

function clipPolyAxis(poly: Poly3, axis: 0 | 2, limit: number, keepGreater: boolean): Poly3 {
  if (poly.length === 0) return [];
  const out: Poly3 = [];
  let prev = poly[poly.length - 1]!;
  let prevIn = keepGreater ? prev[axis] >= limit : prev[axis] <= limit;
  for (let i = 0; i < poly.length; i++) {
    const curr = poly[i]!;
    const currIn = keepGreater ? curr[axis] >= limit : curr[axis] <= limit;
    if (currIn !== prevIn) {
      const denom = curr[axis] - prev[axis];
      const t = Math.abs(denom) > 1e-12 ? (limit - prev[axis]) / denom : 0;
      out.push([prev[0] + (curr[0] - prev[0]) * t, prev[1] + (curr[1] - prev[1]) * t, prev[2] + (curr[2] - prev[2]) * t]);
    }
    if (currIn) out.push(curr);
    prev = curr;
    prevIn = currIn;
  }
  return out;
}

function polygonAreaXZ(poly: Poly3): number {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    area += a[0] * b[2] - b[0] * a[2];
  }
  return Math.abs(area) * 0.5;
}

function addSolidSpan(col: SolidSpan[], smin: number, smax: number, surfaceY: number, walkable: boolean): void {
  let lo = smin, hi = smax, topY = surfaceY, topWalk = walkable, i = 0;
  while (i < col.length) {
    const cur = col[i]!;
    if (cur.smax < lo) { i++; continue; }
    if (cur.smin > hi) break;
    if (cur.smin < lo) lo = cur.smin;
    if (cur.smax > hi) { hi = cur.smax; topY = cur.surfaceY; topWalk = cur.walkable; }
    else if (cur.smax === hi) { topY = Math.max(topY, cur.surfaceY); topWalk = topWalk && cur.walkable; }
    col.splice(i, 1);
  }
  col.splice(i, 0, { smin: lo, smax: hi, surfaceY: topY, walkable: topWalk });
}

function buildQuantizedBvTree(polygons: readonly NavPoly[], bmin: NavVec3, qf: NavVec3): readonly NavBvNode[] {
  if (polygons.length === 0) return [];
  const quant = (v: NavVec3, up: boolean): [number, number, number] => {
    const fn = up ? Math.ceil : Math.floor;
    return [
      Math.max(0, Math.min(65535, fn((v[0] - bmin[0]) * qf[0]))),
      Math.max(0, Math.min(65535, fn((v[1] - bmin[1]) * qf[1]))),
      Math.max(0, Math.min(65535, fn((v[2] - bmin[2]) * qf[2])))
    ];
  };
  const items = polygons.map((p) => ({ polyIndex: p.index, bmin: quant(p.boundsMin, false), bmax: quant(p.boundsMax, true) }));
  const nodes: NavBvNode[] = [];
  const subdivide = (start: number, end: number): void => {
    const nodeIdx = nodes.length;
    if (end - start === 1) { nodes.push({ bmin: items[start]!.bmin, bmax: items[start]!.bmax, i: items[start]!.polyIndex }); return; }
    let min0 = 65535, min1 = 65535, min2 = 65535, max0 = 0, max1 = 0, max2 = 0;
    for (let k = start; k < end; k++) {
      const it = items[k]!;
      min0 = Math.min(min0, it.bmin[0]); min1 = Math.min(min1, it.bmin[1]); min2 = Math.min(min2, it.bmin[2]);
      max0 = Math.max(max0, it.bmax[0]); max1 = Math.max(max1, it.bmax[1]); max2 = Math.max(max2, it.bmax[2]);
    }
    const dx = max0 - min0, dy = max1 - min1, dz = max2 - min2;
    const axis: 0 | 1 | 2 = dx >= dy && dx >= dz ? 0 : dy >= dz ? 1 : 2;
    const sorted = items.slice(start, end).sort((a, b) => a.bmin[axis] - b.bmin[axis]);
    for (let k = 0; k < sorted.length; k++) items[start + k] = sorted[k]!;
    const mid = start + ((end - start) >> 1);
    nodes.push({ bmin: [min0, min1, min2], bmax: [max0, max1, max2], i: 0 });
    subdivide(start, mid);
    subdivide(mid, end);
    nodes[nodeIdx] = { bmin: [min0, min1, min2], bmax: [max0, max1, max2], i: -(nodes.length - nodeIdx) };
  };
  subdivide(0, items.length);
  return nodes;
}

function orientPortal(a: NavVec3, b: NavVec3, fromC: NavVec3, toC: NavVec3): [NavVec3, NavVec3] {
  const ref: NavVec3 = [(a[0] + b[0]) * 0.5 - (toC[0] - fromC[0]), (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5 - (toC[2] - fromC[2])];
  return triArea2D(ref, b, a) < 0 ? [a, b] : [b, a];
}

export function bakeNavMeshFromTriangles(soup: NavMeshTriangleSoup, config: NavMeshBakeConfig = {}): NavMeshData {
  const { positions, indices } = soup;
  if (!positions || positions.length < 9 || positions.length % 3 !== 0) {
    throw new RangeError("bakeNavMeshFromTriangles requires positions with length >= 9 and divisible by 3.");
  }
  const vertCount = positions.length / 3;
  const triCount = indices ? Math.floor(indices.length / 3) : Math.floor(vertCount / 3);
  if (triCount <= 0 || (indices && indices.length % 3 !== 0)) {
    throw new RangeError("bakeNavMeshFromTriangles requires at least one valid triangle.");
  }
  const cellSize = assertPos(config.cellSize ?? 0.5, "cellSize");
  const cellHeight = assertPos(config.cellHeight ?? 0.2, "cellHeight");
  const slopeDeg = config.walkableSlopeAngleDeg ?? 45;
  if (!Number.isFinite(slopeDeg) || slopeDeg < 0 || slopeDeg >= 90) {
    throw new RangeError(`walkableSlopeAngleDeg must be in [0, 90), got ${String(slopeDeg)}.`);
  }
  const walkableClimb = assertNonNeg(config.walkableClimb ?? 0.5, "walkableClimb");
  const walkableHeight = assertPos(config.walkableHeight ?? 1.8, "walkableHeight");
  const walkableRadius = assertNonNeg(config.walkableRadius ?? 0.25, "walkableRadius");
  const minRegionArea = Math.max(1, Math.floor(assertPos(config.minRegionArea ?? 1, "minRegionArea")));
  const maxPolyVerts = Math.floor(config.maxPolyVerts ?? 6);
  if (!Number.isFinite(maxPolyVerts) || maxPolyVerts < 3 || maxPolyVerts > 12) {
    throw new RangeError(`maxPolyVerts must be in [3, 12], got ${String(maxPolyVerts)}.`);
  }

  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!, y = positions[i + 1]!, z = positions[i + 2]!;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw new RangeError("Non-finite vertex position.");
    if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z;
    if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z;
  }

  const width = Math.max(1, Math.ceil((maxX - minX) / cellSize));
  const depth = Math.max(1, Math.ceil((maxZ - minZ) / cellSize));
  if (width * depth > MAX_GRID_CELLS) throw new RangeError(`Voxel grid (${width}x${depth}) exceeds cell budget.`);

  const columns: SolidSpan[][] = Array.from({ length: width * depth }, () => []);
  const minNormalY = Math.cos((slopeDeg * Math.PI) / 180) - 1e-6;
  const invCs = 1 / cellSize, invCh = 1 / cellHeight, nudge = 1e-4 * cellSize;

  for (let t = 0; t < triCount; t++) {
    const i0 = indices ? indices[t * 3]! : t * 3;
    const i1 = indices ? indices[t * 3 + 1]! : t * 3 + 1;
    const i2 = indices ? indices[t * 3 + 2]! : t * 3 + 2;
    if (i0 < 0 || i1 < 0 || i2 < 0 || i0 >= vertCount || i1 >= vertCount || i2 >= vertCount) {
      throw new RangeError(`Triangle index out of bounds at triangle ${t}.`);
    }
    const ax = positions[i0 * 3]!, ay = positions[i0 * 3 + 1]!, az = positions[i0 * 3 + 2]!;
    const bx = positions[i1 * 3]!, by = positions[i1 * 3 + 1]!, bz = positions[i1 * 3 + 2]!;
    const cx = positions[i2 * 3]!, cy = positions[i2 * 3 + 1]!, cz = positions[i2 * 3 + 2]!;
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az, e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen <= 1e-12) continue;
    const unx = nx / nLen, uny = ny / nLen, unz = nz / nLen;
    const walkable = uny >= minNormalY;
    const sx = !walkable && Math.abs(uny) < 0.15 ? -unx * nudge : 0;
    const sz = !walkable && Math.abs(uny) < 0.15 ? -unz * nudge : 0;
    const tri: Poly3 = [[ax + sx, ay, az + sz], [bx + sx, by, bz + sz], [cx + sx, cy, cz + sz]];
    const gx0 = Math.max(0, Math.min(width - 1, Math.floor((Math.min(tri[0]![0], tri[1]![0], tri[2]![0]) - minX) * invCs)));
    const gx1 = Math.max(0, Math.min(width - 1, Math.floor((Math.max(tri[0]![0], tri[1]![0], tri[2]![0]) - minX) * invCs)));
    const gz0 = Math.max(0, Math.min(depth - 1, Math.floor((Math.min(tri[0]![2], tri[1]![2], tri[2]![2]) - minZ) * invCs)));
    const gz1 = Math.max(0, Math.min(depth - 1, Math.floor((Math.max(tri[0]![2], tri[1]![2], tri[2]![2]) - minZ) * invCs)));

    for (let gz = gz0; gz <= gz1; gz++) {
      let zClip = clipPolyAxis(clipPolyAxis(tri, 2, minZ + gz * cellSize, true), 2, minZ + (gz + 1) * cellSize, false);
      if (zClip.length === 0) continue;
      for (let gx = gx0; gx <= gx1; gx++) {
        const cellPoly = clipPolyAxis(clipPolyAxis(zClip, 0, minX + gx * cellSize, true), 0, minX + (gx + 1) * cellSize, false);
        if (cellPoly.length === 0 || (walkable && polygonAreaXZ(cellPoly) < cellSize * cellSize * 0.05)) continue;
        let yLo = Infinity, yHi = -Infinity;
        for (let k = 0; k < cellPoly.length; k++) {
          const py = cellPoly[k]![1];
          if (py < yLo) yLo = py;
          if (py > yHi) yHi = py;
        }
        const smin = Math.floor((yLo - minY) * invCh);
        const smax = Math.max(smin + 1, Math.ceil((yHi - minY) * invCh) + (yHi === yLo ? 1 : 0));
        addSolidSpan(columns[gz * width + gx]!, smin, smax, yHi, walkable);
      }
    }
  }

  // Compact open-span heightfield + 4-neighbor links + radius erosion
  const walkHeightVox = Math.max(1, Math.ceil(walkableHeight * invCh));
  const walkClimbVox = Math.floor(walkableClimb * invCh);
  const openSpans: OpenSpan[] = [];
  const colStart = new Int32Array(width * depth);
  const colCount = new Int32Array(width * depth);
  for (let gz = 0; gz < depth; gz++) {
    for (let gx = 0; gx < width; gx++) {
      const ci = gz * width + gx;
      colStart[ci] = openSpans.length;
      const col = columns[ci]!;
      let cnt = 0;
      for (let s = 0; s < col.length; s++) {
        const sp = col[s]!;
        if (!sp.walkable) continue;
        const ceil = s + 1 < col.length ? col[s + 1]!.smin : 1_000_000_000;
        if (ceil - sp.smax < walkHeightVox) continue;
        openSpans.push({ id: openSpans.length, gx, gz, y: sp.smax, ceiling: ceil, surfaceY: sp.surfaceY, eroded: false, regionId: 0, rectId: -1, neighbors: [-1, -1, -1, -1] });
        cnt++;
      }
      colCount[ci] = cnt;
    }
  }

  const dX = [1, 0, -1, 0] as const, dZ = [0, 1, 0, -1] as const;
  for (let i = 0; i < openSpans.length; i++) {
    const sp = openSpans[i]!;
    for (let d = 0; d < 4; d++) {
      const nx = sp.gx + dX[d]!, nz = sp.gz + dZ[d]!;
      if (nx < 0 || nx >= width || nz < 0 || nz >= depth) continue;
      const nc = nz * width + nx;
      for (let j = colStart[nc]!, end = j + colCount[nc]!; j < end; j++) {
        const nb = openSpans[j]!;
        if (Math.min(sp.ceiling, nb.ceiling) - Math.max(sp.y, nb.y) >= walkHeightVox && Math.abs(nb.y - sp.y) <= walkClimbVox) {
          sp.neighbors[d] = j; break;
        }
      }
    }
  }

  const erodeVox = Math.floor(walkableRadius * invCs);
  if (erodeVox > 0 && openSpans.length > 0) {
    const dist = new Int32Array(openSpans.length).fill(1_000_000);
    const q: number[] = [];
    for (let i = 0; i < openSpans.length; i++) {
      if (openSpans[i]!.neighbors.some((n) => n < 0)) { dist[i] = 0; q.push(i); }
    }
    for (let h = 0; h < q.length; h++) {
      const cur = q[h]!, nd = dist[cur]! + 1;
      if (nd >= erodeVox) continue;
      for (const ni of openSpans[cur]!.neighbors) {
        if (ni >= 0 && nd < dist[ni]!) { dist[ni] = nd; q.push(ni); }
      }
    }
    for (let i = 0; i < openSpans.length; i++) if (dist[i]! < erodeVox) openSpans[i]!.eroded = true;
  }

  // Connected walkable regions (BFS)
  let regionCount = 0;
  for (let i = 0; i < openSpans.length; i++) {
    const root = openSpans[i]!;
    if (root.eroded || root.regionId !== 0) continue;
    const rid = regionCount + 1, comp = [i];
    root.regionId = rid;
    for (let h = 0; h < comp.length; h++) {
      for (const ni of openSpans[comp[h]!]!.neighbors) {
        if (ni >= 0 && !openSpans[ni]!.eroded && openSpans[ni]!.regionId === 0) { openSpans[ni]!.regionId = rid; comp.push(ni); }
      }
    }
    if (comp.length < minRegionArea) comp.forEach((id) => { openSpans[id]!.regionId = -1; });
    else regionCount = rid;
  }

  // Maximal convex axis-aligned rectangle decomposition per region
  const findSpan = (gx: number, gz: number, rid: number, refY: number): OpenSpan | null => {
    if (gx < 0 || gx >= width || gz < 0 || gz >= depth) return null;
    const ci = gz * width + gx;
    for (let s = colStart[ci]!, end = s + colCount[ci]!; s < end; s++) {
      const sp = openSpans[s]!;
      if (!sp.eroded && sp.regionId === rid && sp.rectId === -1 && Math.abs(sp.y - refY) <= walkClimbVox) return sp;
    }
    return null;
  };

  interface Rect { regionId: number; gx0: number; gx1: number; gz0: number; gz1: number; avgY: number; minY: number; maxY: number; }
  const rects: Rect[] = [];
  for (let i = 0; i < openSpans.length; i++) {
    const seed = openSpans[i]!;
    if (seed.eroded || seed.regionId <= 0 || seed.rectId !== -1) continue;
    const rid = seed.regionId, gx0 = seed.gx, gz0 = seed.gz;
    let gx1 = gx0, prev = seed;
    while (gx1 + 1 < width) {
      const rightId = prev.neighbors[0];
      if (rightId < 0) break;
      const right = openSpans[rightId]!;
      if (right.eroded || right.regionId !== rid || right.rectId !== -1 || Math.abs(right.y - seed.y) > walkClimbVox) break;
      gx1++; prev = right;
    }
    let gz1 = gz0;
    outer: while (gz1 + 1 < depth) {
      const nextZ = gz1 + 1;
      for (let x = gx0; x <= gx1; x++) {
        const above = findSpan(x, nextZ, rid, seed.y);
        if (!above) break outer;
        const pc = gz1 * width + x;
        let linked = false;
        for (let s = colStart[pc]!, end = s + colCount[pc]!; s < end; s++) {
          if (openSpans[s]!.neighbors[1] === above.id) { linked = true; break; }
        }
        if (!linked) break outer;
      }
      gz1 = nextZ;
    }
    const rIdx = rects.length;
    let sumY = 0, rMinY = Infinity, rMaxY = -Infinity, cnt = 0;
    for (let z = gz0; z <= gz1; z++) {
      for (let x = gx0; x <= gx1; x++) {
        const sp = findSpan(x, z, rid, seed.y)!;
        sp.rectId = rIdx; sumY += sp.surfaceY; rMinY = Math.min(rMinY, sp.surfaceY); rMaxY = Math.max(rMaxY, sp.surfaceY); cnt++;
      }
    }
    rects.push({ regionId: rid, gx0, gx1, gz0, gz1, avgY: sumY / Math.max(1, cnt), minY: rMinY, maxY: rMaxY });
  }

  // Exact shared portal adjacency graph
  const rawAdj = Array.from({ length: rects.length }, () =>
    new Map<number, { lo: number; hi: number; axis: "x" | "z"; fixed: number; y: number }>()
  );
  for (let i = 0; i < openSpans.length; i++) {
    const sp = openSpans[i]!;
    if (sp.rectId < 0) continue;
    for (let d = 0; d < 4; d++) {
      const ni = sp.neighbors[d]!;
      if (ni < 0) continue;
      const nb = openSpans[ni]!;
      if (nb.rectId < 0 || nb.rectId === sp.rectId) continue;
      const adj = rawAdj[sp.rectId]!;
      const cur = adj.get(nb.rectId);
      const y = (sp.surfaceY + nb.surfaceY) * 0.5;
      const isXBound = d === 0 || d === 2;
      const fixed = isXBound ? minX + (d === 0 ? sp.gx + 1 : sp.gx) * cellSize : minZ + (d === 1 ? sp.gz + 1 : sp.gz) * cellSize;
      const lo = isXBound ? minZ + sp.gz * cellSize : minX + sp.gx * cellSize;
      const hi = lo + cellSize;
      if (!cur) adj.set(nb.rectId, { lo, hi, axis: isXBound ? "z" : "x", fixed, y });
      else { if (lo < cur.lo) cur.lo = lo; if (hi > cur.hi) cur.hi = hi; }
    }
  }

  const centroids: NavVec3[] = rects.map((r) => [
    minX + (r.gx0 + r.gx1 + 1) * 0.5 * cellSize, r.avgY, minZ + (r.gz0 + r.gz1 + 1) * 0.5 * cellSize
  ]);
  const mutNeighbors: NavPolyNeighbor[][] = rects.map((_, rIdx) => {
    const list: NavPolyNeighbor[] = [];
    for (const [tIdx, e] of rawAdj[rIdx]!.entries()) {
      const p0: NavVec3 = e.axis === "x" ? [e.lo, e.y, e.fixed] : [e.fixed, e.y, e.lo];
      const p1: NavVec3 = e.axis === "x" ? [e.hi, e.y, e.fixed] : [e.fixed, e.y, e.hi];
      const [portalLeft, portalRight] = orientPortal(p0, p1, centroids[rIdx]!, centroids[tIdx]!);
      list.push({ targetPoly: tIdx, portalLeft, portalRight, costMultiplier: 1, offMeshLinkIndex: null });
    }
    return list;
  });

  const polygons: NavPoly[] = rects.map((r, rIdx) => {
    const x0 = minX + r.gx0 * cellSize, x1 = minX + (r.gx1 + 1) * cellSize;
    const z0 = minZ + r.gz0 * cellSize, z1 = minZ + (r.gz1 + 1) * cellSize, y = r.avgY;
    return {
      index: rIdx, regionId: r.regionId, areaFlags: 1,
      vertices: [[x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0]],
      centroid: centroids[rIdx]!, boundsMin: [x0, r.minY, z0], boundsMax: [x1, r.maxY, z1],
      neighbors: mutNeighbors[rIdx]!
    };
  });

  const boundsMin: NavVec3 = [minX, minY, minZ], boundsMax: NavVec3 = [maxX, maxY, maxZ];
  const qf: NavVec3 = [
    maxX - minX > EPS ? 65535 / (maxX - minX) : 1,
    maxY - minY > EPS ? 65535 / (maxY - minY) : 1,
    maxZ - minZ > EPS ? 65535 / (maxZ - minZ) : 1
  ];
  const bvTree = buildQuantizedBvTree(polygons, boundsMin, qf);

  const offMeshLinks: OffMeshLink[] = [];
  if (config.offMeshLinks?.length && polygons.length > 0) {
    const tmpQuery = new NavMeshQuery({ polygons, offMeshLinks, bvTree, boundsMin, boundsMax, quantFactor: qf, cellSize, cellHeight, regionCount });
    for (let idx = 0; idx < config.offMeshLinks.length; idx++) {
      const sp = config.offMeshLinks[idx]!;
      const start = assertVec3(sp.start, "offMeshLink.start"), end = assertVec3(sp.end, "offMeshLink.end");
      const costMultiplier = assertPos(sp.costMultiplier ?? 1.2, "offMeshLink.costMultiplier");
      const ns = tmpQuery.findNearestPoly(start), ne = tmpQuery.findNearestPoly(end);
      if (!ns || !ne) continue;
      const linkIdx = offMeshLinks.length;
      const link: OffMeshLink = {
        id: sp.id ?? `offmesh-${linkIdx}`, start, end, bidirectional: sp.bidirectional ?? true,
        costMultiplier, kind: sp.kind ?? "jump", areaFlags: sp.areaFlags ?? 2, startPoly: ns.polyIndex, endPoly: ne.polyIndex
      };
      offMeshLinks.push(link);
      mutNeighbors[link.startPoly]!.push({ targetPoly: link.endPoly, portalLeft: start, portalRight: start, costMultiplier, offMeshLinkIndex: linkIdx });
      if (link.bidirectional && link.startPoly !== link.endPoly) {
        mutNeighbors[link.endPoly]!.push({ targetPoly: link.startPoly, portalLeft: end, portalRight: end, costMultiplier, offMeshLinkIndex: linkIdx });
      }
    }
  }

  const mesh: NavMeshData = { polygons, offMeshLinks, bvTree, boundsMin, boundsMax, quantFactor: qf, cellSize, cellHeight, regionCount };
  return config.spawnSeeds?.length ? floodFillPruneIslands(mesh, config.spawnSeeds, config.spawnSnapDistance) : mesh;
}

export function floodFillPruneIslands(navMesh: NavMeshData, spawnSeeds: readonly NavVec3[], maxSnapDistance?: number): NavMeshData {
  if (spawnSeeds.length === 0 || navMesh.polygons.length === 0) return navMesh;
  const limitSq = (maxSnapDistance !== undefined ? assertPos(maxSnapDistance, "maxSnapDistance") : Math.max(4, navMesh.cellSize * 8)) ** 2;
  const query = new NavMeshQuery(navMesh);
  const reachable = new Set<number>();
  const q: number[] = [];
  for (let i = 0; i < spawnSeeds.length; i++) {
    const hit = query.findNearestPoly(assertVec3(spawnSeeds[i]!, `spawnSeeds[${i}]`));
    if (hit && hit.distanceSq <= limitSq && !reachable.has(hit.polyIndex)) { reachable.add(hit.polyIndex); q.push(hit.polyIndex); }
  }
  for (let h = 0; h < q.length; h++) {
    for (const nb of navMesh.polygons[q[h]!]!.neighbors) {
      if (!reachable.has(nb.targetPoly)) { reachable.add(nb.targetPoly); q.push(nb.targetPoly); }
    }
  }
  if (reachable.size === navMesh.polygons.length) return navMesh;

  const kept = Array.from(reachable).sort((a, b) => a - b);
  const oldToNew = new Map(kept.map((o, n) => [o, n] as const));
  const linkMap = new Map<number, number>();
  const newLinks: OffMeshLink[] = [];
  navMesh.offMeshLinks.forEach((l, i) => {
    const s = oldToNew.get(l.startPoly), e = oldToNew.get(l.endPoly);
    if (s !== undefined && e !== undefined) { linkMap.set(i, newLinks.length); newLinks.push({ ...l, startPoly: s, endPoly: e }); }
  });
  const regions = new Set<number>();
  const newPolys: NavPoly[] = kept.map((oldIdx, newIdx) => {
    const p = navMesh.polygons[oldIdx]!;
    regions.add(p.regionId);
    const neighbors: NavPolyNeighbor[] = [];
    for (const nb of p.neighbors) {
      const targetPoly = oldToNew.get(nb.targetPoly);
      if (targetPoly === undefined) continue;
      const offMeshLinkIndex = nb.offMeshLinkIndex !== null ? (linkMap.get(nb.offMeshLinkIndex) ?? null) : null;
      if (nb.offMeshLinkIndex !== null && offMeshLinkIndex === null) continue;
      neighbors.push({ ...nb, targetPoly, offMeshLinkIndex });
    }
    return { ...p, index: newIdx, neighbors };
  });
  return { ...navMesh, polygons: newPolys, offMeshLinks: newLinks, bvTree: buildQuantizedBvTree(newPolys, navMesh.boundsMin, navMesh.quantFactor), regionCount: regions.size };
}

/* ========================================================================= */
/* 2. NavMeshQuery: BV-Tree Lookup, A* Corridor & Simple Stupid Funnel       */
/* ========================================================================= */

function closestPointOnPolyXZ(poly: NavPoly, p: NavVec3): { point: NavVec3; inside: boolean; distSq: number } {
  const x = Math.max(poly.boundsMin[0], Math.min(poly.boundsMax[0], p[0]));
  const z = Math.max(poly.boundsMin[2], Math.min(poly.boundsMax[2], p[2]));
  const y = poly.centroid[1];
  const inside = p[0] >= poly.boundsMin[0] - EPS && p[0] <= poly.boundsMax[0] + EPS && p[2] >= poly.boundsMin[2] - EPS && p[2] <= poly.boundsMax[2] + EPS;
  return { point: [x, y, z], inside, distSq: (x - p[0]) ** 2 + (y - p[1]) ** 2 + (z - p[2]) ** 2 };
}

export function findStraightPathFromPortals(
  start: NavVec3,
  end: NavVec3,
  portals: readonly { readonly left: NavVec3; readonly right: NavVec3 }[]
): readonly NavVec3[] {
  const s = assertVec3(start, "start"), e = assertVec3(end, "end");
  const list = [{ left: s, right: s }, ...portals, { left: e, right: e }];
  const path: NavVec3[] = [s];
  let apex = s, pLeft = s, pRight = s, leftIdx = 0, rightIdx = 0;

  for (let i = 1; i < list.length; i++) {
    const { left, right } = list[i]!;
    if (triArea2D(apex, pRight, right) <= 0) {
      if (eqXZ(apex, pRight) || triArea2D(apex, pLeft, right) > 0) { pRight = right; rightIdx = i; }
      else {
        if (!eqXZ(path[path.length - 1]!, pLeft)) path.push(pLeft);
        apex = pLeft; pRight = apex; rightIdx = leftIdx; i = leftIdx; continue;
      }
    }
    if (triArea2D(apex, pLeft, left) >= 0) {
      if (eqXZ(apex, pLeft) || triArea2D(apex, pRight, left) < 0) { pLeft = left; leftIdx = i; }
      else {
        if (!eqXZ(path[path.length - 1]!, pRight)) path.push(pRight);
        apex = pRight; pLeft = apex; leftIdx = rightIdx; i = rightIdx; continue;
      }
    }
  }
  if (!eqXZ(path[path.length - 1]!, e) || Math.abs(path[path.length - 1]![1] - e[1]) > 1e-3) path.push(e);
  return path;
}

export class NavMeshQuery {
  readonly navMesh: NavMeshData;
  constructor(navMesh: NavMeshData) { this.navMesh = navMesh; }

  queryPolygonsInBounds(min: NavVec3, max: NavVec3): number[] {
    assertVec3(min, "min"); assertVec3(max, "max");
    const bv = this.navMesh.bvTree;
    if (bv.length === 0) return [];
    const { boundsMin: bm, quantFactor: qf } = this.navMesh;
    const qMin = [0, 1, 2].map((a) => Math.max(0, Math.min(65535, Math.floor((min[a]! - bm[a]!) * qf[a]!))));
    const qMax = [0, 1, 2].map((a) => Math.max(0, Math.min(65535, Math.ceil((max[a]! - bm[a]!) * qf[a]!))));
    const out: number[] = [];
    for (let idx = 0; idx < bv.length;) {
      const n = bv[idx]!;
      const hit = qMin[0]! <= n.bmax[0] && qMax[0]! >= n.bmin[0] && qMin[1]! <= n.bmax[1] && qMax[1]! >= n.bmin[1] && qMin[2]! <= n.bmax[2] && qMax[2]! >= n.bmin[2];
      if (n.i >= 0 && hit) out.push(n.i);
      idx += hit || n.i >= 0 ? 1 : -n.i;
    }
    return out;
  }

  findNearestPoly(point: NavVec3, halfExtents?: NavVec3): NearestPolyResult | null {
    const p = assertVec3(point, "point");
    if (this.navMesh.polygons.length === 0) return null;
    const ext = halfExtents ? assertVec3(halfExtents, "halfExtents") : ([Math.max(2, this.navMesh.cellSize * 4), 4, Math.max(2, this.navMesh.cellSize * 4)] as NavVec3);
    let cands = this.queryPolygonsInBounds([p[0] - ext[0], p[1] - ext[1], p[2] - ext[2]], [p[0] + ext[0], p[1] + ext[1], p[2] + ext[2]]);
    if (!halfExtents && cands.length === 0) cands = this.navMesh.polygons.map((poly) => poly.index);
    let best: NearestPolyResult | null = null;
    for (const pi of cands) {
      const h = closestPointOnPolyXZ(this.navMesh.polygons[pi]!, p);
      if (!best || h.distSq < best.distanceSq) best = { polyIndex: pi, point: h.point, distanceSq: h.distSq };
    }
    return best;
  }

  findPolygonCorridor(
    startPoly: number,
    endPoly: number,
    startPos: NavVec3,
    endPos: NavVec3,
    options: NavPathQueryOptions = {}
  ): { corridor: number[]; edges: NavPolyNeighbor[]; cost: number } | null {
    const polys = this.navMesh.polygons;
    if (startPoly < 0 || startPoly >= polys.length || endPoly < 0 || endPoly >= polys.length) return null;
    if (startPoly === endPoly) return { corridor: [startPoly], edges: [], cost: dist3(startPos, endPos) };
    const allowLinks = options.allowOffMeshLinks ?? true;
    const areaCosts = options.areaCostMultipliers;
    const maxIters = options.maxIterations ?? Math.max(512, polys.length * 8);
    const gScore = new Float64Array(polys.length).fill(Infinity);
    const parent = new Int32Array(polys.length).fill(-1);
    const parentEdge: (NavPolyNeighbor | null)[] = new Array(polys.length).fill(null);
    const closed = new Uint8Array(polys.length);
    gScore[startPoly] = 0;
    const open = new MinHeap<number>();
    open.push(startPoly, dist3(startPos, endPos));

    for (let iters = 0; open.size > 0 && iters < maxIters; iters++) {
      const cur = open.pop()!;
      if (closed[cur]) continue;
      if (cur === endPoly) {
        const corridor: number[] = [], edges: NavPolyNeighbor[] = [];
        for (let node = endPoly; node !== -1; node = parent[node]!) {
          corridor.push(node);
          if (parentEdge[node]) edges.push(parentEdge[node]!);
        }
        return { corridor: corridor.reverse(), edges: edges.reverse(), cost: gScore[endPoly]! };
      }
      closed[cur] = 1;
      const curC = cur === startPoly ? startPos : polys[cur]!.centroid;
      for (const nb of polys[cur]!.neighbors) {
        if ((!allowLinks && nb.offMeshLinkIndex !== null) || closed[nb.targetPoly]) continue;
        const nextPoly = polys[nb.targetPoly]!;
        const nextC = nb.targetPoly === endPoly ? endPos : nextPoly.centroid;
        const step = nb.offMeshLinkIndex !== null
          ? dist3(curC, nb.portalLeft) + dist3(this.navMesh.offMeshLinks[nb.offMeshLinkIndex]!.start, this.navMesh.offMeshLinks[nb.offMeshLinkIndex]!.end) * nb.costMultiplier
          : dist3(curC, nextC) * nb.costMultiplier * (areaCosts?.[nextPoly.areaFlags] ?? 1);
        const g = gScore[cur]! + step;
        if (g < gScore[nb.targetPoly]!) {
          gScore[nb.targetPoly] = g; parent[nb.targetPoly] = cur; parentEdge[nb.targetPoly] = nb;
          open.push(nb.targetPoly, g + dist3(nextC, endPos));
        }
      }
    }
    return null;
  }

  findStraightPath(start: NavVec3, end: NavVec3, corridor: readonly number[], corridorEdges?: readonly NavPolyNeighbor[]): readonly NavVec3[] {
    const s = assertVec3(start, "start"), e = assertVec3(end, "end");
    if (corridor.length <= 1) return eqXZ(s, e) ? [s] : [s, e];
    const edges: NavPolyNeighbor[] = corridorEdges?.length === corridor.length - 1
      ? [...corridorEdges]
      : corridor.slice(0, -1).map((fromIdx, i) => {
          const nb = this.navMesh.polygons[fromIdx]!.neighbors.find((n) => n.targetPoly === corridor[i + 1]);
          if (!nb) throw new RangeError(`Corridor polygons ${fromIdx} -> ${corridor[i + 1]} are not adjacent.`);
          return nb;
        });

    const fullPath: NavVec3[] = [];
    const append = (seg: readonly NavVec3[]): void => {
      for (const pt of seg) {
        if (fullPath.length === 0 || !eqXZ(fullPath[fullPath.length - 1]!, pt) || Math.abs(fullPath[fullPath.length - 1]![1] - pt[1]) > 1e-3) fullPath.push(pt);
      }
    };
    let segStart = s;
    let portals: { left: NavVec3; right: NavVec3 }[] = [];
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i]!;
      if (edge.offMeshLinkIndex !== null) {
        const link = this.navMesh.offMeshLinks[edge.offMeshLinkIndex]!;
        const fwd = corridor[i] === link.startPoly;
        const entry = fwd ? link.start : link.end, exit = fwd ? link.end : link.start;
        append(findStraightPathFromPortals(segStart, entry, portals));
        append([exit]);
        segStart = exit; portals = [];
      } else {
        portals.push({ left: edge.portalLeft, right: edge.portalRight });
      }
    }
    append(findStraightPathFromPortals(segStart, e, portals));
    return fullPath;
  }

  findPath(start: NavVec3, end: NavVec3, options: NavPathQueryOptions = {}): NavPathResult {
    const ns = this.findNearestPoly(assertVec3(start, "start"), options.halfExtents);
    const ne = this.findNearestPoly(assertVec3(end, "end"), options.halfExtents);
    if (!ns || !ne) return { found: false, path: [], corridor: [], cost: Infinity, startPoly: -1, endPoly: -1 };
    const search = this.findPolygonCorridor(ns.polyIndex, ne.polyIndex, ns.point, ne.point, options);
    if (!search) return { found: false, path: [], corridor: [], cost: Infinity, startPoly: ns.polyIndex, endPoly: ne.polyIndex };
    const path = this.findStraightPath(ns.point, ne.point, search.corridor, search.edges);
    let cost = 0;
    for (let i = 1; i < path.length; i++) cost += dist3(path[i - 1]!, path[i]!);
    return { found: true, path, corridor: search.corridor, cost, startPoly: ns.polyIndex, endPoly: ne.polyIndex };
  }

  raycast(start: NavVec3, end: NavVec3, stepSize?: number): NavRaycastResult {
    const s = assertVec3(start, "start"), e = assertVec3(end, "end");
    const hit0 = this.findNearestPoly(s, [this.navMesh.cellSize, 2, this.navMesh.cellSize]);
    if (!hit0 || Math.hypot(hit0.point[0] - s[0], hit0.point[2] - s[2]) > this.navMesh.cellSize * 0.55) {
      return { hit: true, t: 0, point: s, polyIndex: -1 };
    }
    const total = dist3(s, e);
    if (total <= EPS) return { hit: false, t: 1, point: e, polyIndex: hit0.polyIndex };
    const steps = Math.max(1, Math.ceil(total / (stepSize !== undefined ? assertPos(stepSize, "stepSize") : this.navMesh.cellSize * 0.25)));
    let curPoly = hit0.polyIndex, lastValid = hit0.point;
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const pt: NavVec3 = [s[0] + (e[0] - s[0]) * t, s[1] + (e[1] - s[1]) * t, s[2] + (e[2] - s[2]) * t];
      const ch = closestPointOnPolyXZ(this.navMesh.polygons[curPoly]!, pt);
      if (ch.inside) { lastValid = ch.point; continue; }
      let moved = false;
      for (const nb of this.navMesh.polygons[curPoly]!.neighbors) {
        if (nb.offMeshLinkIndex !== null) continue;
        const nh = closestPointOnPolyXZ(this.navMesh.polygons[nb.targetPoly]!, pt);
        if (nh.inside) { curPoly = nb.targetPoly; lastValid = nh.point; moved = true; break; }
      }
      if (!moved) return { hit: true, t: (k - 1) / steps, point: lastValid, polyIndex: curPoly };
    }
    return { hit: false, t: 1, point: lastValid, polyIndex: curPoly };
  }
}

/* ========================================================================= */
/* 3. SpatialHashGrid2D & Exact 2D/3D RVO2 ORCA Crowd Simulator              */
/* ========================================================================= */

export class SpatialHashGrid2D {
  readonly cellSize: number;
  private readonly invCs: number;
  private readonly buckets = new Map<number, number[]>();

  constructor(cellSize: number) {
    this.cellSize = assertPos(cellSize, "cellSize");
    this.invCs = 1 / this.cellSize;
  }
  private key(cx: number, cz: number): number { return (cx + 1_048_576) * 2_097_152 + (cz + 1_048_576); }
  clear(): void { this.buckets.clear(); }
  insert(id: number, x: number, z: number): void {
    const k = this.key(Math.floor(x * this.invCs), Math.floor(z * this.invCs));
    const b = this.buckets.get(k);
    if (b) b.push(id); else this.buckets.set(k, [id]);
  }
  queryRadius(x: number, z: number, radius: number, out: number[] = []): number[] {
    out.length = 0;
    const r = assertNonNeg(radius, "radius");
    const minX = Math.floor((x - r) * this.invCs), maxX = Math.floor((x + r) * this.invCs);
    const minZ = Math.floor((z - r) * this.invCs), maxZ = Math.floor((z + r) * this.invCs);
    for (let cz = minZ; cz <= maxZ; cz++) {
      for (let cx = minX; cx <= maxX; cx++) {
        const b = this.buckets.get(this.key(cx, cz));
        if (b) for (let i = 0; i < b.length; i++) out.push(b[i]!);
      }
    }
    return out;
  }
}

export function linearProgram1(
  lines: readonly OrcaLine[], lineNo: number, radius: number, optVel: NavVec2, dirOpt: boolean
): { feasible: boolean; velocity: NavVec2 } {
  const line = lines[lineNo]!;
  const dp = dot2(line.point, line.direction);
  const disc = dp * dp + radius * radius - dot2(line.point, line.point);
  if (disc < 0) return { feasible: false, velocity: [0, 0] };
  const sd = Math.sqrt(disc);
  let tL = -dp - sd, tR = -dp + sd;
  for (let i = 0; i < lineNo; i++) {
    const o = lines[i]!;
    const denom = det2(line.direction, o.direction);
    const numer = det2(o.direction, [line.point[0] - o.point[0], line.point[1] - o.point[1]]);
    if (Math.abs(denom) <= EPS) { if (numer < 0) return { feasible: false, velocity: [0, 0] }; continue; }
    const t = numer / denom;
    if (denom >= 0) tR = Math.min(tR, t); else tL = Math.max(tL, t);
    if (tL > tR) return { feasible: false, velocity: [0, 0] };
  }
  const t = dirOpt
    ? (dot2(optVel, line.direction) > 0 ? tR : tL)
    : Math.max(tL, Math.min(tR, dot2(line.direction, [optVel[0] - line.point[0], optVel[1] - line.point[1]])));
  return { feasible: true, velocity: [line.point[0] + t * line.direction[0], line.point[1] + t * line.direction[1]] };
}

export function linearProgram2(
  lines: readonly OrcaLine[], radius: number, optVel: NavVec2, dirOpt: boolean
): { failedLine: number; velocity: NavVec2 } {
  let res: NavVec2;
  if (dirOpt) res = [optVel[0] * radius, optVel[1] * radius];
  else if (dot2(optVel, optVel) > radius * radius) {
    const l = Math.hypot(optVel[0], optVel[1]);
    res = [(optVel[0] / l) * radius, (optVel[1] / l) * radius];
  } else res = optVel;

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i]!;
    if (det2(ln.direction, [ln.point[0] - res[0], ln.point[1] - res[1]]) > 0) {
      const lp1 = linearProgram1(lines, i, radius, optVel, dirOpt);
      if (!lp1.feasible) return { failedLine: i, velocity: res };
      res = lp1.velocity;
    }
  }
  return { failedLine: lines.length, velocity: res };
}

export function linearProgram3(
  lines: readonly OrcaLine[], numObstLines: number, beginLine: number, radius: number, initRes: NavVec2
): NavVec2 {
  let res = initRes, dist = 0;
  for (let i = beginLine; i < lines.length; i++) {
    const li = lines[i]!;
    if (det2(li.direction, [li.point[0] - res[0], li.point[1] - res[1]]) <= dist) continue;
    const proj: OrcaLine[] = lines.slice(0, numObstLines);
    for (let j = numObstLines; j < i; j++) {
      const lj = lines[j]!;
      const det = det2(li.direction, lj.direction);
      let pt: NavVec2;
      if (Math.abs(det) <= EPS) {
        if (dot2(li.direction, lj.direction) > 0) continue;
        pt = [0.5 * (li.point[0] + lj.point[0]), 0.5 * (li.point[1] + lj.point[1])];
      } else {
        const f = det2(lj.direction, [li.point[0] - lj.point[0], li.point[1] - lj.point[1]]) / det;
        pt = [li.point[0] + f * li.direction[0], li.point[1] + f * li.direction[1]];
      }
      const dx = lj.direction[0] - li.direction[0], dz = lj.direction[1] - li.direction[1], l = Math.hypot(dx, dz);
      if (l > EPS) proj.push({ point: pt, direction: [dx / l, dz / l] });
    }
    const lp2 = linearProgram2(proj, radius, [-li.direction[1], li.direction[0]], true);
    if (lp2.failedLine === proj.length) res = lp2.velocity;
    dist = det2(li.direction, [li.point[0] - res[0], li.point[1] - res[1]]);
  }
  return res;
}

interface InternalAgent {
  readonly id: string; readonly idx: number;
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  prefVx: number; prefVy: number; prefVz: number; hasExplicitPref: boolean;
  target: NavVec3 | null; radius: number; maxSpeed: number;
  neighborDist: number; maxNeighbors: number; timeHorizon: number; timeHorizonObst: number;
}

export class OrcaCrowdSimulator {
  readonly mode: "2d" | "3d";
  private readonly grid: SpatialHashGrid2D;
  private readonly list: InternalAgent[] = [];
  private readonly map = new Map<string, InternalAgent>();
  private readonly obstacles: OrcaObstacleSegment[] = [];
  private flowField: DestinationFlowField | null = null;
  private readonly defRadius: number;
  private readonly defMaxSpeed: number;
  private readonly defNeighborDist: number;
  private readonly defMaxNeighbors: number;
  private readonly defTH: number;
  private readonly defTHObst: number;
  private readonly stopRadius: number;
  private readonly symBias: number;
  private nextAutoId = 0;

  constructor(options: OrcaCrowdOptions = {}) {
    this.mode = options.mode ?? "2d";
    this.defRadius = assertPos(options.defaultRadius ?? 0.45, "defaultRadius");
    this.defMaxSpeed = assertPos(options.defaultMaxSpeed ?? 3.0, "defaultMaxSpeed");
    this.defNeighborDist = assertPos(options.defaultNeighborDist ?? 6.5, "defaultNeighborDist");
    this.defMaxNeighbors = Math.max(1, Math.floor(assertPos(options.defaultMaxNeighbors ?? 16, "defaultMaxNeighbors")));
    this.defTH = assertPos(options.defaultTimeHorizon ?? 3.0, "defaultTimeHorizon");
    this.defTHObst = assertPos(options.defaultTimeHorizonObst ?? 2.0, "defaultTimeHorizonObst");
    this.stopRadius = assertNonNeg(options.goalStopRadius ?? 0.05, "goalStopRadius");
    this.symBias = assertNonNeg(options.symmetryBias ?? 0.005, "symmetryBias");
    this.grid = new SpatialHashGrid2D(options.cellSize !== undefined ? assertPos(options.cellSize, "cellSize") : Math.max(1.0, this.defNeighborDist * 0.5));
  }

  get count(): number { return this.list.length; }

  addAgent(spec: OrcaAgentSpec): string {
    const pos = assertVec3(spec.position, "agent.position");
    const vel = spec.velocity ? assertVec3(spec.velocity, "agent.velocity") : ([0, 0, 0] as NavVec3);
    const target = spec.target ? assertVec3(spec.target, "agent.target") : null;
    const pref = spec.preferredVelocity ? assertVec3(spec.preferredVelocity, "agent.preferredVelocity") : null;
    const id = spec.id ?? `agent-${this.nextAutoId++}`;
    if (this.map.has(id)) throw new RangeError(`Duplicate ORCA agent id "${id}".`);
    const agent: InternalAgent = {
      id, idx: this.list.length, x: pos[0], y: pos[1], z: pos[2], vx: vel[0], vy: vel[1], vz: vel[2],
      prefVx: pref?.[0] ?? 0, prefVy: pref?.[1] ?? 0, prefVz: pref?.[2] ?? 0, hasExplicitPref: pref !== null, target,
      radius: spec.radius !== undefined ? assertPos(spec.radius, "agent.radius") : this.defRadius,
      maxSpeed: spec.maxSpeed !== undefined ? assertPos(spec.maxSpeed, "agent.maxSpeed") : this.defMaxSpeed,
      neighborDist: spec.neighborDist !== undefined ? assertPos(spec.neighborDist, "agent.neighborDist") : this.defNeighborDist,
      maxNeighbors: spec.maxNeighbors !== undefined ? Math.max(1, Math.floor(assertPos(spec.maxNeighbors, "agent.maxNeighbors"))) : this.defMaxNeighbors,
      timeHorizon: spec.timeHorizon !== undefined ? assertPos(spec.timeHorizon, "agent.timeHorizon") : this.defTH,
      timeHorizonObst: spec.timeHorizonObst !== undefined ? assertPos(spec.timeHorizonObst, "agent.timeHorizonObst") : this.defTHObst
    };
    this.list.push(agent); this.map.set(id, agent);
    return id;
  }

  removeAgent(id: string): boolean {
    const a = this.map.get(id);
    if (!a) return false;
    this.map.delete(id);
    const i = this.list.indexOf(a);
    if (i >= 0) this.list.splice(i, 1);
    return true;
  }

  setTarget(id: string, target: NavVec3 | null): void {
    const a = this.map.get(id);
    if (!a) throw new RangeError(`Unknown ORCA agent id "${id}".`);
    a.target = target ? assertVec3(target, "target") : null;
    a.hasExplicitPref = false;
  }

  setPreferredVelocity(id: string, velocity: NavVec3): void {
    const a = this.map.get(id);
    if (!a) throw new RangeError(`Unknown ORCA agent id "${id}".`);
    const v = assertVec3(velocity, "preferredVelocity");
    a.prefVx = v[0]; a.prefVy = v[1]; a.prefVz = v[2]; a.hasExplicitPref = true;
  }

  addObstacleSegment(start: NavVec2, end: NavVec2): void {
    const a = assertVec2(start, "obstacle.start"), b = assertVec2(end, "obstacle.end");
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= EPS) throw new RangeError("Obstacle segment must have positive length.");
    this.obstacles.push({ start: a, end: b });
  }

  setFlowField(field: DestinationFlowField | null): void { this.flowField = field; }
  getAgent(id: string): OrcaAgentState | undefined { const a = this.map.get(id); return a ? this.toState(a) : undefined; }
  agents(): readonly OrcaAgentState[] { return this.list.map((a) => this.toState(a)); }

  private toState(a: InternalAgent): OrcaAgentState {
    return {
      id: a.id, position: [a.x, a.y, a.z], velocity: [a.vx, a.vy, a.vz],
      preferredVelocity: [a.prefVx, a.prefVy, a.prefVz], target: a.target,
      radius: a.radius, maxSpeed: a.maxSpeed, speed: Math.hypot(a.vx, a.vy, a.vz)
    };
  }

  step(dt: number): readonly OrcaAgentState[] {
    const stepDt = assertPos(dt, "dt");
    const n = this.list.length;
    if (n === 0) return [];
    this.grid.clear();
    for (let i = 0; i < n; i++) this.grid.insert(i, this.list[i]!.x, this.list[i]!.z);

    const nvx = new Float64Array(n), nvy = new Float64Array(n), nvz = new Float64Array(n);
    const buf: number[] = [];

    for (let i = 0; i < n; i++) {
      const a = this.list[i]!;
      if (!a.hasExplicitPref) {
        if (a.target) {
          const dx = a.target[0] - a.x, dy = this.mode === "3d" ? a.target[1] - a.y : 0, dz = a.target[2] - a.z;
          const dist = Math.hypot(dx, dy, dz);
          if (dist <= this.stopRadius) { a.prefVx = 0; a.prefVy = 0; a.prefVz = 0; }
          else {
            const spd = Math.min(a.maxSpeed, dist / stepDt);
            let pvx = (dx / dist) * spd, pvz = (dz / dist) * spd;
            // Per-agent deterministic golden-angle tie-break avoids N-fold symmetric ring deadlock
            if (this.symBias > 0 && dist > a.radius * 1.5) {
              const ang = (a.idx * GOLDEN_ANGLE) % (Math.PI * 2);
              const j = this.symBias * a.maxSpeed;
              pvx += Math.cos(ang) * j; pvz += Math.sin(ang) * j;
              const pl = Math.hypot(pvx, pvz);
              if (pl > a.maxSpeed) { pvx = (pvx / pl) * a.maxSpeed; pvz = (pvz / pl) * a.maxSpeed; }
            }
            a.prefVx = pvx; a.prefVy = (dy / dist) * spd; a.prefVz = pvz;
          }
        } else if (this.flowField) {
          const f = this.flowField.sampleFlow(a.x, a.z);
          a.prefVx = f[0] * a.maxSpeed; a.prefVy = 0; a.prefVz = f[1] * a.maxSpeed;
        }
      }

      const lines: OrcaLine[] = [];
      const invTHObst = 1 / a.timeHorizonObst;
      for (const obs of this.obstacles) {
        const sx = obs.start[0], sz = obs.start[1], segX = obs.end[0] - sx, segZ = obs.end[1] - sz;
        const segLenSq = segX * segX + segZ * segZ;
        const t = Math.max(0, Math.min(1, ((a.x - sx) * segX + (a.z - sz) * segZ) / segLenSq));
        const dx = a.x - (sx + t * segX), dz = a.z - (sz + t * segZ), dSq = dx * dx + dz * dz;
        if (dSq > (a.radius + a.maxSpeed * a.timeHorizonObst) ** 2) continue;
        const d = Math.sqrt(dSq);
        const nx = d > EPS ? dx / d : -segZ / Math.sqrt(segLenSq);
        const nz = d > EPS ? dz / d : segX / Math.sqrt(segLenSq);
        const minN = (a.radius - d) * invTHObst * (d < a.radius ? 1.5 : 1);
        lines.push({ point: [nx * minN, nz * minN], direction: [nz, -nx] });
      }
      const numObstLines = lines.length;

      this.grid.queryRadius(a.x, a.z, a.neighborDist, buf);
      const near: { idx: number; dSq: number }[] = [];
      const maxDSq = a.neighborDist * a.neighborDist;
      for (let k = 0; k < buf.length; k++) {
        const j = buf[k]!;
        if (j === i) continue;
        const b = this.list[j]!;
        const dx = b.x - a.x, dy = this.mode === "3d" ? b.y - a.y : 0, dz = b.z - a.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq <= maxDSq && (this.mode !== "3d" || Math.abs(dy) <= a.radius + b.radius + Math.abs(a.vy - b.vy) * a.timeHorizon)) {
          near.push({ idx: j, dSq });
        }
      }
      near.sort((p, q) => p.dSq - q.dSq);
      if (near.length > a.maxNeighbors) near.length = a.maxNeighbors;

      const invTH = 1 / a.timeHorizon, invDt = 1 / stepDt;
      let vertAdj = 0;
      for (let k = 0; k < near.length; k++) {
        const b = this.list[near[k]!.idx]!;
        const rpx = b.x - a.x, rpz = b.z - a.z, rvx = a.vx - b.vx, rvz = a.vz - b.vz;
        const dSqXZ = rpx * rpx + rpz * rpz, cR = a.radius + b.radius, cRSq = cR * cR;

        if (this.mode === "3d") {
          const dy = b.y - a.y, d3Sq = dSqXZ + dy * dy;
          if (d3Sq < cRSq) {
            vertAdj += (Math.abs(dy) > EPS ? -Math.sign(dy) : (a.idx < b.idx ? -1 : 1)) * Math.min(a.maxSpeed, (cR - Math.sqrt(d3Sq)) * invDt * 0.5);
          } else if (Math.abs(dy) > cR * 0.85) {
            vertAdj += -Math.sign(dy) * 0.1 * a.maxSpeed * Math.max(0, 1 - Math.sqrt(d3Sq) / a.neighborDist);
            continue;
          }
        }

        let dir: NavVec2, ux: number, uz: number;
        if (dSqXZ > cRSq) {
          const wx = rvx - invTH * rpx, wz = rvz - invTH * rpz, wSq = wx * wx + wz * wz, dot1 = wx * rpx + wz * rpz;
          if (dot1 < 0 && dot1 * dot1 > cRSq * wSq) {
            const wl = Math.sqrt(wSq);
            const uwx = wl > EPS ? wx / wl : -rpx / Math.sqrt(dSqXZ);
            const uwz = wl > EPS ? wz / wl : -rpz / Math.sqrt(dSqXZ);
            dir = [uwz, -uwx];
            const sc = cR * invTH - wl;
            ux = sc * uwx; uz = sc * uwz;
          } else {
            const leg = Math.sqrt(Math.max(0, dSqXZ - cRSq));
            dir = det2([rpx, rpz], [wx, wz]) > 0
              ? [(rpx * leg - rpz * cR) / dSqXZ, (rpx * cR + rpz * leg) / dSqXZ]
              : [-(rpx * leg + rpz * cR) / dSqXZ, -(-rpx * cR + rpz * leg) / dSqXZ];
            const d2 = rvx * dir[0] + rvz * dir[1];
            ux = d2 * dir[0] - rvx; uz = d2 * dir[1] - rvz;
          }
        } else {
          const wx = rvx - invDt * rpx, wz = rvz - invDt * rpz, wl = Math.hypot(wx, wz);
          let uwx: number, uwz: number;
          if (wl > EPS) { uwx = wx / wl; uwz = wz / wl; }
          else if (dSqXZ > EPS) { const d = Math.sqrt(dSqXZ); uwx = -rpx / d; uwz = -rpz / d; }
          else { const ang = (a.idx * GOLDEN_ANGLE) % (Math.PI * 2); uwx = Math.cos(ang); uwz = Math.sin(ang); }
          dir = [uwz, -uwx];
          const sc = cR * invDt - wl;
          ux = sc * uwx; uz = sc * uwz;
        }
        lines.push({ point: [a.vx + 0.5 * ux, a.vz + 0.5 * uz], direction: dir });
      }

      const lp2 = linearProgram2(lines, a.maxSpeed, [a.prefVx, a.prefVz], false);
      const solved = lp2.failedLine < lines.length
        ? linearProgram3(lines, numObstLines, lp2.failedLine, a.maxSpeed, lp2.velocity)
        : lp2.velocity;

      nvx[i] = solved[0]; nvz[i] = solved[1];
      if (this.mode === "3d") {
        const vy = a.prefVy + vertAdj, s3 = Math.hypot(solved[0], vy, solved[1]);
        const sc = s3 > a.maxSpeed ? a.maxSpeed / s3 : 1;
        nvx[i] = solved[0] * sc; nvy[i] = vy * sc; nvz[i] = solved[1] * sc;
      }
    }

    for (let i = 0; i < n; i++) {
      const a = this.list[i]!;
      a.vx = nvx[i]!; a.vy = nvy[i]!; a.vz = nvz[i]!;
      a.x += a.vx * stepDt; a.y += a.vy * stepDt; a.z += a.vz * stepDt;
    }

    // Reciprocal hard-sphere depenetration guard for peak dense-vortex LP3 relaxation (no-op whenever feasible)
    let maxRad = 0;
    for (let i = 0; i < n; i++) if (this.list[i]!.radius > maxRad) maxRad = this.list[i]!.radius;
    const queryRad = maxRad * 2.05;
    for (let pass = 0; pass < 24; pass++) {
      this.grid.clear();
      for (let i = 0; i < n; i++) this.grid.insert(i, this.list[i]!.x, this.list[i]!.z);
      let anyOverlap = false;
      for (let i = 0; i < n; i++) {
        const a = this.list[i]!;
        this.grid.queryRadius(a.x, a.z, queryRad, buf);
        for (let k = 0; k < buf.length; k++) {
          const j = buf[k]!;
          if (j <= i) continue;
          const b = this.list[j]!;
          const dx = b.x - a.x, dy = this.mode === "3d" ? b.y - a.y : 0, dz = b.z - a.z;
          const minSep = a.radius + b.radius, dSq = dx * dx + dy * dy + dz * dz;
          if (dSq >= minSep * minSep - 1e-9) continue;
          anyOverlap = true;
          const d = Math.sqrt(dSq);
          const push = (minSep - d) * 0.505;
          const ux = d > EPS ? dx / d : Math.cos(i * GOLDEN_ANGLE);
          const uy = d > EPS ? dy / d : 0;
          const uz = d > EPS ? dz / d : Math.sin(i * GOLDEN_ANGLE);
          a.x -= ux * push; a.y -= uy * push; a.z -= uz * push;
          b.x += ux * push; b.y += uy * push; b.z += uz * push;
        }
      }
      if (!anyOverlap) break;
    }
    return this.agents();
  }
}

/* ========================================================================= */
/* 4. Shared Dijkstra Destination Flow Field (1,000+ RTS Crowd Units)        */
/* ========================================================================= */

export function buildDestinationFlowField(
  options: FlowFieldOptions,
  goals: NavVec3 | readonly NavVec3[]
): DestinationFlowField {
  const width = Math.floor(assertPos(options.width, "flowField.width"));
  const depth = Math.floor(assertPos(options.depth, "flowField.depth"));
  const cellSize = assertPos(options.cellSize, "flowField.cellSize");
  if (!Number.isFinite(options.minX) || !Number.isFinite(options.minZ)) throw new RangeError("flowField minX/minZ must be finite.");
  const total = width * depth;
  if (total > MAX_GRID_CELLS) throw new RangeError(`Flow field (${width}x${depth}) exceeds cell budget.`);
  const goalList: readonly NavVec3[] = Array.isArray(goals[0]) ? (goals as readonly NavVec3[]) : [goals as NavVec3];
  if (goalList.length === 0) throw new RangeError("buildDestinationFlowField requires at least one goal.");

  const blocked = new Uint8Array(total);
  if (options.blocked instanceof Uint8Array) {
    if (options.blocked.length !== total) throw new RangeError("blocked mask length must equal width * depth.");
    blocked.set(options.blocked);
  } else if (typeof options.blocked === "function") {
    for (let gz = 0; gz < depth; gz++) for (let gx = 0; gx < width; gx++) if (options.blocked(gx, gz)) blocked[gz * width + gx] = 1;
  }
  const costField = options.costField;
  if (costField && costField.length !== total) throw new RangeError("costField length must equal width * depth.");

  const integrationField = new Float32Array(total).fill(Infinity);
  const heap = new MinHeap<number>();
  const invCs = 1 / cellSize;
  for (let i = 0; i < goalList.length; i++) {
    const g = assertVec3(goalList[i]!, `goals[${i}]`);
    const gx = Math.max(0, Math.min(width - 1, Math.floor((g[0] - options.minX) * invCs)));
    const gz = Math.max(0, Math.min(depth - 1, Math.floor((g[2] - options.minZ) * invCs)));
    const idx = gz * width + gx;
    if (!blocked[idx]) { integrationField[idx] = 0; heap.push(idx, 0); }
  }

  const dxs = [1, -1, 0, 0, 1, 1, -1, -1] as const, dzs = [0, 0, 1, -1, 1, -1, 1, -1] as const;
  const dCost = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2] as const;
  while (heap.size > 0) {
    const cur = heap.pop()!, cc = integrationField[cur]!;
    const gx = cur % width, gz = (cur - gx) / width;
    for (let d = 0; d < 8; d++) {
      const nx = gx + dxs[d]!, nz = gz + dzs[d]!;
      if (nx < 0 || nx >= width || nz < 0 || nz >= depth) continue;
      const ni = nz * width + nx;
      if (blocked[ni] || (d >= 4 && (blocked[gz * width + nx] || blocked[nz * width + gx]))) continue;
      const nc = cc + dCost[d]! * (costField ? Math.max(0.01, costField[ni]!) : 1);
      if (nc < integrationField[ni]!) { integrationField[ni] = nc; heap.push(ni, nc); }
    }
  }

  const flowX = new Float32Array(total), flowZ = new Float32Array(total);
  for (let gz = 0; gz < depth; gz++) {
    for (let gx = 0; gx < width; gx++) {
      const idx = gz * width + gx;
      if (blocked[idx] || !Number.isFinite(integrationField[idx]!)) continue;
      let bestC = integrationField[idx]!, bdx = 0, bdz = 0;
      for (let d = 0; d < 8; d++) {
        const nx = gx + dxs[d]!, nz = gz + dzs[d]!;
        if (nx < 0 || nx >= width || nz < 0 || nz >= depth) continue;
        const ni = nz * width + nx;
        if (blocked[ni] || (d >= 4 && (blocked[gz * width + nx] || blocked[nz * width + gx]))) continue;
        if (integrationField[ni]! < bestC) { bestC = integrationField[ni]!; bdx = dxs[d]!; bdz = dzs[d]!; }
      }
      const len = Math.hypot(bdx, bdz);
      if (len > EPS) { flowX[idx] = bdx / len; flowZ[idx] = bdz / len; }
    }
  }

  return {
    minX: options.minX, minZ: options.minZ, width, depth, cellSize, integrationField, flowX, flowZ, blocked,
    sampleFlow(x: number, z: number): NavVec2 {
      const fx = (x - options.minX) * invCs - 0.5, fz = (z - options.minZ) * invCs - 0.5;
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(fx))), z0 = Math.max(0, Math.min(depth - 1, Math.floor(fz)));
      const x1 = Math.min(width - 1, x0 + 1), z1 = Math.min(depth - 1, z0 + 1);
      const tx = Math.max(0, Math.min(1, fx - x0)), tz = Math.max(0, Math.min(1, fz - z0));
      const i00 = z0 * width + x0, i10 = z0 * width + x1, i01 = z1 * width + x0, i11 = z1 * width + x1;
      const w00 = blocked[i00] ? 0 : (1 - tx) * (1 - tz), w10 = blocked[i10] ? 0 : tx * (1 - tz);
      const w01 = blocked[i01] ? 0 : (1 - tx) * tz, w11 = blocked[i11] ? 0 : tx * tz;
      const vx = flowX[i00]! * w00 + flowX[i10]! * w10 + flowX[i01]! * w01 + flowX[i11]! * w11;
      const vz = flowZ[i00]! * w00 + flowZ[i10]! * w10 + flowZ[i01]! * w01 + flowZ[i11]! * w11;
      const len = Math.hypot(vx, vz);
      return len > EPS ? [vx / len, vz / len] : [0, 0];
    },
    sampleCost(x: number, z: number): number {
      const gx = Math.max(0, Math.min(width - 1, Math.floor((x - options.minX) * invCs)));
      const gz = Math.max(0, Math.min(depth - 1, Math.floor((z - options.minZ) * invCs)));
      return integrationField[gz * width + gx]!;
    }
  };
}
