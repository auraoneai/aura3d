/**
 * Aura3D 6.4.0 — Real-Time 3D/2.5D Impact-Concentrated Voronoi Convex Half-Space
 * Mesh Fracturing, Watertight Planar Cap Triangulation, Multi-Generation Refracture
 * & Shatter-to-Reform Morph Transition VFX.
 *
 * Pure deterministic tier-0 TypeScript with zero external dependencies and zero
 * top-level side effects.
 */

import type {
  SliceableMeshData,
  SlicedMeshGroup,
  Vec3
} from "./AvbdDestruction.js";

export type VoronoiShatterMode = "voronoi-3d" | "voronoi-2.5d";

export interface VoronoiShatterOptions {
  /** World/local impact point concentrating Voronoi fracture cell density. */
  readonly impactPoint: Vec3;
  /** Target Voronoi fracture cell count (`>= 2`, default `16`). */
  readonly shards?: number;
  /** `"voronoi-3d"` volumetric cells or `"voronoi-2.5d"` through-thickness slab shards (default `"voronoi-3d"`). */
  readonly mode?: VoronoiShatterMode;
  /** How tightly Voronoi sites cluster near `impactPoint` (`[0, 1]`, default `0.65`). */
  readonly concentration?: number;
  /** Deterministic PRNG seed (default `1337`). */
  readonly seed?: number;
  /** Outward radial blast impulse scale imparted to shards (default `6.0`). */
  readonly impulse?: number;
  /** World-space planar UV scale on interior fracture caps (default `1.0`). */
  readonly capUvScale?: number;
  /** Material group index assigned to newly created interior fracture caps (default `1`). */
  readonly innerMaterialIndex?: number;
  /** Recursive secondary fracture generations near `impactPoint` (`>= 0`, default `0`). */
  readonly refractureDepth?: number;
  /** Optional explicit slab normal for `"voronoi-2.5d"` mode (defaults to thinnest mesh AABB axis). */
  readonly planeNormal25D?: Vec3;
  /** Minimum shard signed volume threshold below which tiny numerical slivers are discarded (default `1e-5`). */
  readonly minShardVolume?: number;
}

export interface VoronoiMeshBounds {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

export interface VoronoiShard {
  readonly id: string;
  readonly site: readonly [number, number, number];
  readonly centroid: readonly [number, number, number];
  readonly volume: number;
  readonly bounds: VoronoiMeshBounds;
  /** Local-space vertex positions centered around `centroid` (ready for rigid-body placement at `centroid`). */
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  readonly groups: readonly SlicedMeshGroup[];
  readonly outerTriangleCount: number;
  readonly capTriangleCount: number;
  readonly initialVelocity: readonly [number, number, number];
  readonly initialAngularVelocity: readonly [number, number, number];
  readonly generation: number;
}

export interface VoronoiShatterResult {
  readonly shards: readonly VoronoiShard[];
  readonly mode: VoronoiShatterMode;
  readonly impactPoint: readonly [number, number, number];
  readonly sourceVolume: number;
  readonly totalShardVolume: number;
  readonly volumeConservationRatio: number;
  readonly sites: readonly (readonly [number, number, number])[];
}

/* ========================================================================= */
/* Deterministic PRNG & mesh geometry helpers                                */
/* ========================================================================= */

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function assertFiniteVec3(v: Vec3, label: string): void {
  if (!Array.isArray(v) || v.length !== 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError(`${label} must be a finite [x, y, z] tuple.`);
  }
}

/** Exact signed volume of a closed CCW triangle mesh via divergence theorem `sum(v0 · (v1 × v2)) / 6`. */
export function computeSignedMeshVolume(mesh: Pick<SliceableMeshData, "positions" | "indices">): number {
  const p = mesh.positions;
  const idx = mesh.indices;
  const triCount = idx ? Math.floor(idx.length / 3) : Math.floor(p.length / 9);
  let vol6 = 0;
  for (let t = 0; t < triCount; t++) {
    const i0 = (idx ? idx[t * 3]! : t * 3) * 3;
    const i1 = (idx ? idx[t * 3 + 1]! : t * 3 + 1) * 3;
    const i2 = (idx ? idx[t * 3 + 2]! : t * 3 + 2) * 3;
    const ax = p[i0]!, ay = p[i0 + 1]!, az = p[i0 + 2]!;
    const bx = p[i1]!, by = p[i1 + 1]!, bz = p[i1 + 2]!;
    const cx = p[i2]!, cy = p[i2 + 1]!, cz = p[i2 + 2]!;
    vol6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  return vol6 / 6;
}

/** Exact volume-weighted centroid & signed volume of a closed CCW triangle mesh. */
export function computeMeshCentroidAndVolume(mesh: Pick<SliceableMeshData, "positions" | "indices">): {
  readonly volume: number;
  readonly centroid: [number, number, number];
  readonly bounds: VoronoiMeshBounds;
} {
  const p = mesh.positions;
  const idx = mesh.indices;
  const triCount = idx ? Math.floor(idx.length / 3) : Math.floor(p.length / 9);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const vCount = Math.floor(p.length / 3);
  for (let i = 0; i < vCount; i++) {
    const x = p[i * 3]!, y = p[i * 3 + 1]!, z = p[i * 3 + 2]!;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }

  let vol6 = 0;
  let cx = 0, cy = 0, cz = 0;
  for (let t = 0; t < triCount; t++) {
    const i0 = (idx ? idx[t * 3]! : t * 3) * 3;
    const i1 = (idx ? idx[t * 3 + 1]! : t * 3 + 1) * 3;
    const i2 = (idx ? idx[t * 3 + 2]! : t * 3 + 2) * 3;
    const ax = p[i0]!, ay = p[i0 + 1]!, az = p[i0 + 2]!;
    const bx = p[i1]!, by = p[i1 + 1]!, bz = p[i1 + 2]!;
    const cx0 = p[i2]!, cy0 = p[i2 + 1]!, cz0 = p[i2 + 2]!;
    const tet6 = ax * (by * cz0 - bz * cy0) + ay * (bz * cx0 - bx * cz0) + az * (bx * cy0 - by * cx0);
    vol6 += tet6;
    cx += (ax + bx + cx0) * tet6;
    cy += (ay + by + cy0) * tet6;
    cz += (az + bz + cz0) * tet6;
  }

  const volume = vol6 / 6;
  const centroid: [number, number, number] =
    Math.abs(vol6) > 1e-12
      ? [cx / (4 * vol6), cy / (4 * vol6), cz / (4 * vol6)]
      : vCount > 0
        ? [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5]
        : [0, 0, 0];

  return {
    volume,
    centroid,
    bounds: {
      min: Number.isFinite(minX) ? [minX, minY, minZ] : [0, 0, 0],
      max: Number.isFinite(maxX) ? [maxX, maxY, maxZ] : [0, 0, 0]
    }
  };
}

/* ========================================================================= */
/* Multi-material half-space clipper (preserves outer vs interior cap mats)  */
/* ========================================================================= */

interface ClipVertex {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly u: number;
  readonly v: number;
}

interface ClipTriangle {
  readonly a: ClipVertex;
  readonly b: ClipVertex;
  readonly c: ClipVertex;
  readonly materialIndex: number;
}

function lerpClipVertex(a: ClipVertex, b: ClipVertex, t: number): ClipVertex {
  const s = 1 - t;
  let nx = a.nx * s + b.nx * t;
  let ny = a.ny * s + b.ny * t;
  let nz = a.nz * s + b.nz * t;
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen > 1e-8) {
    nx /= nLen; ny /= nLen; nz /= nLen;
  } else {
    nx = 0; ny = 1; nz = 0;
  }
  return {
    x: a.x * s + b.x * t,
    y: a.y * s + b.y * t,
    z: a.z * s + b.z * t,
    nx, ny, nz,
    u: a.u * s + b.u * t,
    v: a.v * s + b.v * t
  };
}

function buildOrthonormalBasis(normal: Vec3): { readonly u: [number, number, number]; readonly v: [number, number, number] } {
  const nx = normal[0], ny = normal[1], nz = normal[2];
  const refX = Math.abs(ny) < 0.9 ? 0 : 1;
  const refY = Math.abs(ny) < 0.9 ? 1 : 0;
  const refZ = 0;
  let ux = refY * nz - refZ * ny;
  let uy = refZ * nx - refX * nz;
  let uz = refX * ny - refY * nx;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen; uy /= uLen; uz /= uLen;
  const vx = ny * uz - nz * uy;
  const vy = nz * ux - nx * uz;
  const vz = nx * uy - ny * ux;
  return { u: [ux, uy, uz], v: [vx, vy, vz] };
}

function cross2D(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function pointInTri2D(
  px: number, py: number,
  ax: number, ay: number,
  bx: number, by: number,
  cx: number, cy: number
): boolean {
  return (
    cross2D(ax, ay, bx, by, px, py) >= -1e-9 &&
    cross2D(bx, by, cx, cy, px, py) >= -1e-9 &&
    cross2D(cx, cy, ax, ay, px, py) >= -1e-9
  );
}

function earClipLoop2D(pts: readonly (readonly [number, number])[]): [number, number, number][] {
  const n = pts.length;
  if (n < 3) return [];

  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % n]!;
    area2 += p[0] * q[1] - q[0] * p[1];
  }
  const ring: number[] = [];
  if (area2 >= 0) {
    for (let i = 0; i < n; i++) ring.push(i);
  } else {
    for (let i = n - 1; i >= 0; i--) ring.push(i);
  }

  const tris: [number, number, number][] = [];
  let guard = n * n + 16;

  while (ring.length > 3 && guard-- > 0) {
    const m = ring.length;
    let clipped = false;
    for (let i = 0; i < m; i++) {
      const iPrev = ring[(i - 1 + m) % m]!;
      const iCurr = ring[i]!;
      const iNext = ring[(i + 1) % m]!;
      const a = pts[iPrev]!, b = pts[iCurr]!, c = pts[iNext]!;
      if (cross2D(a[0], a[1], b[0], b[1], c[0], c[1]) <= 1e-10) continue;

      let inside = false;
      for (let j = 0; j < m; j++) {
        const idx = ring[j]!;
        if (idx === iPrev || idx === iCurr || idx === iNext) continue;
        const p = pts[idx]!;
        if (pointInTri2D(p[0], p[1], a[0], a[1], b[0], b[1], c[0], c[1])) {
          inside = true;
          break;
        }
      }
      if (inside) continue;

      tris.push([iPrev, iCurr, iNext]);
      ring.splice(i, 1);
      clipped = true;
      break;
    }

    if (!clipped) {
      let bestI = 0;
      let bestArea = -Infinity;
      for (let i = 0; i < m; i++) {
        const a = pts[ring[(i - 1 + m) % m]!]!;
        const b = pts[ring[i]!]!;
        const c = pts[ring[(i + 1) % m]!]!;
        const area = cross2D(a[0], a[1], b[0], b[1], c[0], c[1]);
        if (area > bestArea) { bestArea = area; bestI = i; }
      }
      const iPrev = ring[(bestI - 1 + m) % m]!;
      const iCurr = ring[bestI]!;
      const iNext = ring[(bestI + 1) % m]!;
      if (Math.abs(bestArea) > 1e-12) tris.push([iPrev, iCurr, iNext]);
      ring.splice(bestI, 1);
    }
  }

  if (ring.length === 3) tris.push([ring[0]!, ring[1]!, ring[2]!]);
  return tris;
}

/**
 * Exact watertight half-space clip retaining `dot(n, p) <= d` and sealing any
 * newly opened cross-section loops with planar ear-clipped interior cap triangles
 * carrying `capMaterialIndex` while preserving existing triangle material indices.
 */
function clipTrianglesToHalfSpace(
  triangles: readonly ClipTriangle[],
  nx: number,
  ny: number,
  nz: number,
  planeOffset: number,
  capMaterialIndex: number,
  capUvScale: number
): ClipTriangle[] {
  if (triangles.length === 0) return [];
  const eps = 1e-6;

  // Quick reject / early accept over all vertices
  let minD = Infinity;
  let maxD = -Infinity;
  for (let i = 0; i < triangles.length; i++) {
    const tri = triangles[i]!;
    const d0 = nx * tri.a.x + ny * tri.a.y + nz * tri.a.z - planeOffset;
    const d1 = nx * tri.b.x + ny * tri.b.y + nz * tri.b.z - planeOffset;
    const d2 = nx * tri.c.x + ny * tri.c.y + nz * tri.c.z - planeOffset;
    if (d0 < minD) minD = d0; if (d0 > maxD) maxD = d0;
    if (d1 < minD) minD = d1; if (d1 > maxD) maxD = d1;
    if (d2 < minD) minD = d2; if (d2 > maxD) maxD = d2;
  }

  if (maxD <= eps) return triangles as ClipTriangle[]; // Entirely inside half-space
  if (minD >= -eps) return []; // Entirely outside half-space

  const kept: ClipTriangle[] = [];
  const rawSegments: { readonly a: [number, number, number]; readonly b: [number, number, number] }[] = [];

  for (let i = 0; i < triangles.length; i++) {
    const tri = triangles[i]!;
    const v0 = tri.a, v1 = tri.b, v2 = tri.c;
    const r0 = nx * v0.x + ny * v0.y + nz * v0.z - planeOffset;
    const r1 = nx * v1.x + ny * v1.y + nz * v1.z - planeOffset;
    const r2 = nx * v2.x + ny * v2.y + nz * v2.z - planeOffset;

    const d0 = Math.abs(r0) <= eps ? 0 : r0;
    const d1 = Math.abs(r1) <= eps ? 0 : r1;
    const d2 = Math.abs(r2) <= eps ? 0 : r2;

    const s0 = d0 > 0 ? 1 : d0 < 0 ? -1 : 0;
    const s1 = d1 > 0 ? 1 : d1 < 0 ? -1 : 0;
    const s2 = d2 > 0 ? 1 : d2 < 0 ? -1 : 0;

    // Entirely outside
    if (s0 >= 0 && s1 >= 0 && s2 >= 0) {
      // Coplanar face with all 3 vertices on plane
      if (s0 === 0 && s1 === 0 && s2 === 0) {
        const fnx = (v1.y - v0.y) * (v2.z - v0.z) - (v1.z - v0.z) * (v2.y - v0.y);
        const fny = (v1.z - v0.z) * (v2.x - v0.x) - (v1.x - v0.x) * (v2.z - v0.z);
        const fnz = (v1.x - v0.x) * (v2.y - v0.y) - (v1.y - v0.y) * (v2.x - v0.x);
        if (fnx * nx + fny * ny + fnz * nz > 0) {
          kept.push(tri);
          // Cancel already-covered boundary edges against any adjacent kept side faces
          rawSegments.push(
            { a: [v1.x, v1.y, v1.z], b: [v0.x, v0.y, v0.z] },
            { a: [v2.x, v2.y, v2.z], b: [v1.x, v1.y, v1.z] },
            { a: [v0.x, v0.y, v0.z], b: [v2.x, v2.y, v2.z] }
          );
        }
      }
      continue;
    }

    // Entirely inside (at least one vertex strictly < 0)
    if (s0 <= 0 && s1 <= 0 && s2 <= 0) {
      kept.push(tri);
      // If exactly 2 vertices lie on the plane, emit reversed cap-closing edge
      if (s0 === 0 && s1 === 0) rawSegments.push({ a: [v1.x, v1.y, v1.z], b: [v0.x, v0.y, v0.z] });
      else if (s1 === 0 && s2 === 0) rawSegments.push({ a: [v2.x, v2.y, v2.z], b: [v1.x, v1.y, v1.z] });
      else if (s2 === 0 && s0 === 0) rawSegments.push({ a: [v0.x, v0.y, v0.z], b: [v2.x, v2.y, v2.z] });
      continue;
    }

    const verts: [ClipVertex, ClipVertex, ClipVertex] = [v0, v1, v2];
    const dists: [number, number, number] = [d0, d1, d2];
    const signs: [number, number, number] = [s0, s1, s2];

    const zeroIdx = signs.indexOf(0);
    if (zeroIdx !== -1) {
      const va = verts[zeroIdx]!;
      const vb = verts[(zeroIdx + 1) % 3]!;
      const vc = verts[(zeroIdx + 2) % 3]!;
      const db = dists[(zeroIdx + 1) % 3]!;
      const dc = dists[(zeroIdx + 2) % 3]!;
      const vCross = lerpClipVertex(vb, vc, db / (db - dc));
      if (db < 0) {
        kept.push({ a: va, b: vb, c: vCross, materialIndex: tri.materialIndex });
        rawSegments.push({ a: [va.x, va.y, va.z], b: [vCross.x, vCross.y, vCross.z] });
      } else {
        kept.push({ a: va, b: vCross, c: vc, materialIndex: tri.materialIndex });
        rawSegments.push({ a: [vCross.x, vCross.y, vCross.z], b: [va.x, va.y, va.z] });
      }
      continue;
    }

    // No vertex on plane: 1 vertex isolated on one side, 2 on the other
    const negCount = (s0 < 0 ? 1 : 0) + (s1 < 0 ? 1 : 0) + (s2 < 0 ? 1 : 0);
    const loneSide = negCount === 1 ? -1 : 1;
    const loneIdx = signs.indexOf(loneSide);
    const va = verts[loneIdx]!;
    const vb = verts[(loneIdx + 1) % 3]!;
    const vc = verts[(loneIdx + 2) % 3]!;
    const da = dists[loneIdx]!;
    const db = dists[(loneIdx + 1) % 3]!;
    const dc = dists[(loneIdx + 2) % 3]!;
    const pAB = lerpClipVertex(va, vb, da / (da - db));
    const pAC = lerpClipVertex(va, vc, da / (da - dc));

    if (loneSide === -1) {
      // Negative keeps 1 triangle (va, pAB, pAC)
      kept.push({ a: va, b: pAB, c: pAC, materialIndex: tri.materialIndex });
      rawSegments.push({ a: [pAC.x, pAC.y, pAC.z], b: [pAB.x, pAB.y, pAB.z] });
    } else {
      // Negative keeps quad (pAB, vb, vc, pAC)
      kept.push({ a: pAB, b: vb, c: vc, materialIndex: tri.materialIndex });
      kept.push({ a: pAB, b: vc, c: pAC, materialIndex: tri.materialIndex });
      rawSegments.push({ a: [pAB.x, pAB.y, pAB.z], b: [pAC.x, pAC.y, pAC.z] });
    }
  }

  if (rawSegments.length < 3) return kept;

  // Spatial welding + opposite directed half-edge cancellation
  const weldTol = 1e-4;
  const invTol = 1 / weldTol;
  const points: [number, number, number][] = [];
  const keyToId = new Map<string, number>();

  const getPointId = (p: readonly [number, number, number]): number => {
    const k = `${Math.round(p[0] * invTol)},${Math.round(p[1] * invTol)},${Math.round(p[2] * invTol)}`;
    const existing = keyToId.get(k);
    if (existing !== undefined) return existing;
    const id = points.length;
    points.push([p[0], p[1], p[2]]);
    keyToId.set(k, id);
    return id;
  };

  // Multi-set of directed half-edges with opposite cancellation
  const edgeCounts = new Map<string, number>();
  const addEdge = (from: number, to: number): void => {
    if (from === to) return;
    const revKey = `${to}->${from}`;
    const revCount = edgeCounts.get(revKey) ?? 0;
    if (revCount > 0) {
      if (revCount === 1) edgeCounts.delete(revKey);
      else edgeCounts.set(revKey, revCount - 1);
      return;
    }
    const fwdKey = `${from}->${to}`;
    edgeCounts.set(fwdKey, (edgeCounts.get(fwdKey) ?? 0) + 1);
  };

  for (let i = 0; i < rawSegments.length; i++) {
    const seg = rawSegments[i]!;
    addEdge(getPointId(seg.a), getPointId(seg.b));
  }

  const edges: { from: number; to: number; used: boolean }[] = [];
  const outgoing = new Map<number, number[]>();
  for (const [key, count] of edgeCounts.entries()) {
    const sep = key.indexOf("->");
    const from = Number(key.slice(0, sep));
    const to = Number(key.slice(sep + 2));
    for (let c = 0; c < count; c++) {
      const idx = edges.length;
      edges.push({ from, to, used: false });
      let list = outgoing.get(from);
      if (!list) { list = []; outgoing.set(from, list); }
      list.push(idx);
    }
  }

  if (edges.length < 3) return kept;

  const basis = buildOrthonormalBasis([nx, ny, nz]);

  for (let eIdx = 0; eIdx < edges.length; eIdx++) {
    const startEdge = edges[eIdx]!;
    if (startEdge.used) continue;

    const loopIds: number[] = [startEdge.from];
    startEdge.used = true;
    let curr = startEdge.to;
    let steps = 0;
    const guard = edges.length + 2;

    while (curr !== startEdge.from && steps < guard) {
      steps++;
      loopIds.push(curr);
      const nextList = outgoing.get(curr);
      let picked = -1;
      if (nextList) {
        for (let j = 0; j < nextList.length; j++) {
          const cand = nextList[j]!;
          if (!edges[cand]!.used) { picked = cand; break; }
        }
      }
      if (picked === -1) {
        let bestDist = weldTol * 12;
        const cp = points[curr]!;
        for (let j = 0; j < edges.length; j++) {
          if (edges[j]!.used) continue;
          const sp = points[edges[j]!.from]!;
          const d = Math.hypot(sp[0] - cp[0], sp[1] - cp[1], sp[2] - cp[2]);
          if (d < bestDist) { bestDist = d; picked = j; }
        }
      }
      if (picked === -1) break;
      edges[picked]!.used = true;
      curr = edges[picked]!.to;
    }

    if (loopIds.length < 3) continue;

    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < loopIds.length; i++) {
      const p = points[loopIds[i]!]!;
      cx += p[0]; cy += p[1]; cz += p[2];
    }
    cx /= loopIds.length; cy /= loopIds.length; cz /= loopIds.length;

    const pts2D: [number, number][] = [];
    for (let i = 0; i < loopIds.length; i++) {
      const p = points[loopIds[i]!]!;
      const rx = p[0] - cx, ry = p[1] - cy, rz = p[2] - cz;
      pts2D.push([
        rx * basis.u[0] + ry * basis.u[1] + rz * basis.u[2],
        rx * basis.v[0] + ry * basis.v[1] + rz * basis.v[2]
      ]);
    }

    const capTris = earClipLoop2D(pts2D);
    for (let t = 0; t < capTris.length; t++) {
      const [ia, ib, ic] = capTris[t]!;
      const pa = points[loopIds[ia]!]!;
      const pb = points[loopIds[ib]!]!;
      const pc = points[loopIds[ic]!]!;
      const uva = pts2D[ia]!, uvb = pts2D[ib]!, uvc = pts2D[ic]!;

      // Negative half-space cap faces +planeNormal (CCW in right-handed (u, v, n) basis)
      kept.push({
        a: { x: pa[0], y: pa[1], z: pa[2], nx, ny, nz, u: uva[0] * capUvScale + 0.5, v: uva[1] * capUvScale + 0.5 },
        b: { x: pb[0], y: pb[1], z: pb[2], nx, ny, nz, u: uvb[0] * capUvScale + 0.5, v: uvb[1] * capUvScale + 0.5 },
        c: { x: pc[0], y: pc[1], z: pc[2], nx, ny, nz, u: uvc[0] * capUvScale + 0.5, v: uvc[1] * capUvScale + 0.5 },
        materialIndex: capMaterialIndex
      });
    }
  }

  return kept;
}

function readSourceTriangles(mesh: SliceableMeshData): ClipTriangle[] {
  const pos = mesh.positions;
  const norm = mesh.normals;
  const uv = mesh.uvs;
  const idx = mesh.indices;
  const vCount = Math.floor(pos.length / 3);
  const triCount = idx ? Math.floor(idx.length / 3) : Math.floor(vCount / 3);

  const readV = (i: number, fn: Vec3): ClipVertex => ({
    x: pos[i * 3]!,
    y: pos[i * 3 + 1]!,
    z: pos[i * 3 + 2]!,
    nx: norm && i * 3 + 2 < norm.length ? norm[i * 3]! : fn[0],
    ny: norm && i * 3 + 2 < norm.length ? norm[i * 3 + 1]! : fn[1],
    nz: norm && i * 3 + 2 < norm.length ? norm[i * 3 + 2]! : fn[2],
    u: uv && i * 2 + 1 < uv.length ? uv[i * 2]! : 0,
    v: uv && i * 2 + 1 < uv.length ? uv[i * 2 + 1]! : 0
  });

  const tris: ClipTriangle[] = [];
  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx[t * 3]! : t * 3;
    const i1 = idx ? idx[t * 3 + 1]! : t * 3 + 1;
    const i2 = idx ? idx[t * 3 + 2]! : t * 3 + 2;
    const p0x = pos[i0 * 3]!, p0y = pos[i0 * 3 + 1]!, p0z = pos[i0 * 3 + 2]!;
    const p1x = pos[i1 * 3]!, p1y = pos[i1 * 3 + 1]!, p1z = pos[i1 * 3 + 2]!;
    const p2x = pos[i2 * 3]!, p2y = pos[i2 * 3 + 1]!, p2z = pos[i2 * 3 + 2]!;
    let fnx = (p1y - p0y) * (p2z - p0z) - (p1z - p0z) * (p2y - p0y);
    let fny = (p1z - p0z) * (p2x - p0x) - (p1x - p0x) * (p2z - p0z);
    let fnz = (p1x - p0x) * (p2y - p0y) - (p1y - p0y) * (p2x - p0x);
    const fLen = Math.hypot(fnx, fny, fnz) || 1;
    fnx /= fLen; fny /= fLen; fnz /= fLen;
    const fn: Vec3 = [fnx, fny, fnz];
    tris.push({
      a: readV(i0, fn),
      b: readV(i1, fn),
      c: readV(i2, fn),
      materialIndex: 0
    });
  }
  return tris;
}

function finalizeShardFromTriangles(
  id: string,
  site: readonly [number, number, number],
  tris: readonly ClipTriangle[],
  impactPoint: Vec3,
  impulse: number,
  generation: number,
  innerMaterialIndex: number,
  minShardVolume: number
): VoronoiShard | null {
  if (tris.length < 4) return null;

  // Separate outer (mat 0) and interior cap (innerMaterialIndex) triangles into contiguous groups
  const outerTris: ClipTriangle[] = [];
  const capTris: ClipTriangle[] = [];
  for (let i = 0; i < tris.length; i++) {
    const t = tris[i]!;
    if (t.materialIndex === 0) outerTris.push(t);
    else capTris.push(t);
  }
  const ordered = [...outerTris, ...capTris];
  const vertCount = ordered.length * 3;
  const rawPos = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = new Uint32Array(vertCount);

  for (let t = 0; t < ordered.length; t++) {
    const tri = ordered[t]!;
    const vs = [tri.a, tri.b, tri.c] as const;
    for (let k = 0; k < 3; k++) {
      const vi = t * 3 + k;
      const v = vs[k]!;
      rawPos[vi * 3] = v.x;
      rawPos[vi * 3 + 1] = v.y;
      rawPos[vi * 3 + 2] = v.z;
      normals[vi * 3] = v.nx;
      normals[vi * 3 + 1] = v.ny;
      normals[vi * 3 + 2] = v.nz;
      uvs[vi * 2] = v.u;
      uvs[vi * 2 + 1] = v.v;
      indices[vi] = vi;
    }
  }

  const { volume, centroid, bounds } = computeMeshCentroidAndVolume({ positions: rawPos, indices });
  if (!Number.isFinite(volume) || volume < minShardVolume) return null;

  // Recenter vertex positions around exact volume-weighted centroid
  const localPos = new Float32Array(rawPos.length);
  for (let i = 0; i < vertCount; i++) {
    localPos[i * 3] = rawPos[i * 3]! - centroid[0];
    localPos[i * 3 + 1] = rawPos[i * 3 + 1]! - centroid[1];
    localPos[i * 3 + 2] = rawPos[i * 3 + 2]! - centroid[2];
  }

  const groups: SlicedMeshGroup[] = [];
  if (outerTris.length > 0) {
    groups.push({ start: 0, count: outerTris.length * 3, materialIndex: 0 });
  }
  if (capTris.length > 0) {
    groups.push({ start: outerTris.length * 3, count: capTris.length * 3, materialIndex: innerMaterialIndex });
  }

  const dx = centroid[0] - impactPoint[0];
  const dy = centroid[1] - impactPoint[1];
  const dz = centroid[2] - impactPoint[2];
  const dist = Math.hypot(dx, dy, dz);
  const invD = dist > 1e-5 ? 1 / dist : 0;
  const speed = impulse / (0.35 + dist);
  const initialVelocity: [number, number, number] = [
    dx * invD * speed,
    (dy * invD + 0.18) * speed,
    dz * invD * speed
  ];
  const initialAngularVelocity: [number, number, number] = [
    (dz * invD) * speed * 1.4,
    ((dx - dz) * invD) * speed * 0.9,
    -(dx * invD) * speed * 1.4
  ];

  return {
    id,
    site,
    centroid,
    volume,
    bounds,
    positions: localPos,
    normals,
    uvs,
    indices,
    groups,
    outerTriangleCount: outerTris.length,
    capTriangleCount: capTris.length,
    initialVelocity,
    initialAngularVelocity,
    generation
  };
}

function generateVoronoiSites(
  count: number,
  bounds: VoronoiMeshBounds,
  impactPoint: Vec3,
  mode: VoronoiShatterMode,
  concentration: number,
  seed: number,
  planeNormal25D?: Vec3
): [number, number, number][] {
  const rng = createMulberry32(seed);
  const sx = Math.max(1e-4, bounds.max[0] - bounds.min[0]);
  const sy = Math.max(1e-4, bounds.max[1] - bounds.min[1]);
  const sz = Math.max(1e-4, bounds.max[2] - bounds.min[2]);
  const diag = Math.hypot(sx, sy, sz);
  const minSep = (diag / Math.cbrt(count + 1)) * 0.18;

  // Clamp impact anchor inside AABB so Voronoi cluster always hits the mesh interior
  const cx = Math.max(bounds.min[0], Math.min(bounds.max[0], impactPoint[0]));
  const cy = Math.max(bounds.min[1], Math.min(bounds.max[1], impactPoint[1]));
  const cz = Math.max(bounds.min[2], Math.min(bounds.max[2], impactPoint[2]));

  // Determine 2.5D projection axis (defaults to thinnest AABB dimension)
  let pNorm: [number, number, number] = [0, 0, 1];
  if (mode === "voronoi-2.5d") {
    if (planeNormal25D) {
      assertFiniteVec3(planeNormal25D, "planeNormal25D");
      const l = Math.hypot(planeNormal25D[0], planeNormal25D[1], planeNormal25D[2]);
      if (l < 1e-8) throw new RangeError("planeNormal25D must be non-zero.");
      pNorm = [planeNormal25D[0] / l, planeNormal25D[1] / l, planeNormal25D[2] / l];
    } else if (sx <= sy && sx <= sz) {
      pNorm = [1, 0, 0];
    } else if (sy <= sx && sy <= sz) {
      pNorm = [0, 1, 0];
    } else {
      pNorm = [0, 0, 1];
    }
  }
  const basis25 = buildOrthonormalBasis(pNorm);
  const midX = (bounds.min[0] + bounds.max[0]) * 0.5;
  const midY = (bounds.min[1] + bounds.max[1]) * 0.5;
  const midZ = (bounds.min[2] + bounds.max[2]) * 0.5;

  const sites: [number, number, number][] = [];
  const radialPower = 1 + concentration * 2.2;
  const maxAttempts = count * 40;
  let attempts = 0;

  while (sites.length < count && attempts < maxAttempts) {
    attempts++;
    let x: number, y: number, z: number;

    if (mode === "voronoi-2.5d") {
      // Sample radially around impact point projected onto slab plane
      const angle = rng() * Math.PI * 2;
      const r = Math.pow(rng(), radialPower) * diag * 0.62;
      const ox = cx + (Math.cos(angle) * basis25.u[0] + Math.sin(angle) * basis25.v[0]) * r;
      const oy = cy + (Math.cos(angle) * basis25.u[1] + Math.sin(angle) * basis25.v[1]) * r;
      const oz = cz + (Math.cos(angle) * basis25.u[2] + Math.sin(angle) * basis25.v[2]) * r;
      // Project onto mid-plane orthogonal to `pNorm` so bisector planes cut purely through slab thickness
      const proj = (ox - midX) * pNorm[0] + (oy - midY) * pNorm[1] + (oz - midZ) * pNorm[2];
      x = Math.max(bounds.min[0] + sx * 0.02, Math.min(bounds.max[0] - sx * 0.02, ox - proj * pNorm[0]));
      y = Math.max(bounds.min[1] + sy * 0.02, Math.min(bounds.max[1] - sy * 0.02, oy - proj * pNorm[1]));
      z = Math.max(bounds.min[2] + sz * 0.02, Math.min(bounds.max[2] - sz * 0.02, oz - proj * pNorm[2]));
    } else if (sites.length < Math.ceil(count * concentration)) {
      // Impact-concentrated 3D spherical sampling
      const u = rng() * 2 - 1;
      const theta = rng() * Math.PI * 2;
      const sinPhi = Math.sqrt(Math.max(0, 1 - u * u));
      const r = Math.pow(rng(), radialPower) * diag * 0.58;
      x = Math.max(bounds.min[0] + sx * 0.02, Math.min(bounds.max[0] - sx * 0.02, cx + sinPhi * Math.cos(theta) * r));
      y = Math.max(bounds.min[1] + sy * 0.02, Math.min(bounds.max[1] - sy * 0.02, cy + u * r));
      z = Math.max(bounds.min[2] + sz * 0.02, Math.min(bounds.max[2] - sz * 0.02, cz + sinPhi * Math.sin(theta) * r));
    } else {
      // Uniform AABB coverage so outer regions fracture cleanly too
      x = bounds.min[0] + (0.04 + 0.92 * rng()) * sx;
      y = bounds.min[1] + (0.04 + 0.92 * rng()) * sy;
      z = bounds.min[2] + (0.04 + 0.92 * rng()) * sz;
    }

    let tooClose = false;
    for (let i = 0; i < sites.length; i++) {
      const s = sites[i]!;
      if (Math.hypot(x - s[0], y - s[1], z - s[2]) < minSep) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) sites.push([x, y, z]);
  }

  // Deterministic fallback fill if rejection threshold was tight
  while (sites.length < count) {
    const idx = sites.length;
    const t = (idx + 0.5) / count;
    const x = bounds.min[0] + (0.1 + 0.8 * ((idx * 0.6180339887) % 1)) * sx;
    const y = bounds.min[1] + (0.1 + 0.8 * t) * sy;
    const z = bounds.min[2] + (0.1 + 0.8 * ((idx * 0.3819660113) % 1)) * sz;
    sites.push([x, y, z]);
  }

  return sites;
}

/**
 * Real-time 3D/2.5D impact-concentrated Voronoi convex half-space mesh fracturing.
 * Clips a watertight triangle mesh against all Voronoi bisector planes, sealing
 * every interior fracture face with watertight ear-clipped planar caps + planar
 * UVs (`materialIndex = innerMaterialIndex`), conserving total mesh volume, and
 * optionally refracturing impact-adjacent shards to `refractureDepth`.
 */
export function shatterMeshVoronoi(
  mesh: SliceableMeshData,
  options: VoronoiShatterOptions
): VoronoiShatterResult {
  if (!mesh || !mesh.positions || mesh.positions.length < 9) {
    throw new RangeError("shatterMeshVoronoi requires a mesh with at least one triangle.");
  }
  assertFiniteVec3(options.impactPoint, "shatterMeshVoronoi.impactPoint");

  const shardCount = options.shards ?? 16;
  if (!Number.isFinite(shardCount) || !Number.isInteger(shardCount) || shardCount < 2 || shardCount > 512) {
    throw new RangeError(`shatterMeshVoronoi shards must be an integer in [2, 512], got ${String(shardCount)}.`);
  }

  const mode: VoronoiShatterMode = options.mode ?? "voronoi-3d";
  if (mode !== "voronoi-3d" && mode !== "voronoi-2.5d") {
    throw new RangeError(`shatterMeshVoronoi unsupported mode "${String(mode)}".`);
  }

  const concentration = options.concentration ?? 0.65;
  if (!Number.isFinite(concentration) || concentration < 0 || concentration > 1) {
    throw new RangeError(`shatterMeshVoronoi concentration must be in [0, 1], got ${String(concentration)}.`);
  }

  const impulse = options.impulse ?? 6.0;
  if (!Number.isFinite(impulse) || impulse < 0) {
    throw new RangeError(`shatterMeshVoronoi impulse must be non-negative and finite, got ${String(impulse)}.`);
  }

  const capUvScale = options.capUvScale ?? 1.0;
  if (!Number.isFinite(capUvScale) || capUvScale <= 0) {
    throw new RangeError(`shatterMeshVoronoi capUvScale must be positive and finite, got ${String(capUvScale)}.`);
  }

  const refractureDepth = options.refractureDepth ?? 0;
  if (!Number.isFinite(refractureDepth) || !Number.isInteger(refractureDepth) || refractureDepth < 0 || refractureDepth > 4) {
    throw new RangeError(`shatterMeshVoronoi refractureDepth must be an integer in [0, 4], got ${String(refractureDepth)}.`);
  }

  const innerMaterialIndex = options.innerMaterialIndex ?? 1;
  const seed = options.seed ?? 1337;
  const minShardVolume = options.minShardVolume ?? 1e-5;

  const { volume: sourceVolume, bounds } = computeMeshCentroidAndVolume(mesh);
  const sourceTris = readSourceTriangles(mesh);

  const sites = generateVoronoiSites(
    shardCount,
    bounds,
    options.impactPoint,
    mode,
    concentration,
    seed,
    options.planeNormal25D
  );

  // Clip source mesh against every Voronoi half-space bisector for each site `i`
  const primaryShards: VoronoiShard[] = [];
  for (let i = 0; i < sites.length; i++) {
    const si = sites[i]!;
    // Order neighbor sites nearest-first so early half-space cuts shrink geometry fastest
    const neighborOrder: number[] = [];
    for (let j = 0; j < sites.length; j++) {
      if (j !== i) neighborOrder.push(j);
    }
    neighborOrder.sort((a, b) => {
      const sa = sites[a]!, sb = sites[b]!;
      const da = (sa[0] - si[0]) ** 2 + (sa[1] - si[1]) ** 2 + (sa[2] - si[2]) ** 2;
      const db = (sb[0] - si[0]) ** 2 + (sb[1] - si[1]) ** 2 + (sb[2] - si[2]) ** 2;
      return da - db;
    });

    let cellTris: ClipTriangle[] = sourceTris;
    for (let k = 0; k < neighborOrder.length; k++) {
      const sj = sites[neighborOrder[k]!]!;
      const dx = sj[0] - si[0];
      const dy = sj[1] - si[1];
      const dz = sj[2] - si[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 1e-7) continue;

      const nx = dx / dist;
      const ny = dy / dist;
      const nz = dz / dist;
      const mx = (si[0] + sj[0]) * 0.5;
      const my = (si[1] + sj[1]) * 0.5;
      const mz = (si[2] + sj[2]) * 0.5;
      const offset = nx * mx + ny * my + nz * mz;

      cellTris = clipTrianglesToHalfSpace(cellTris, nx, ny, nz, offset, innerMaterialIndex, capUvScale);
      if (cellTris.length === 0) break;
    }

    const shard = finalizeShardFromTriangles(
      `shard-${i}`,
      si,
      cellTris,
      options.impactPoint,
      impulse,
      0,
      innerMaterialIndex,
      minShardVolume
    );
    if (shard) primaryShards.push(shard);
  }

  // Recursive secondary refracture near impact point (`refractureDepth > 0`)
  let finalShards: VoronoiShard[] = primaryShards;
  if (refractureDepth > 0 && finalShards.length > 0) {
    finalShards = applyRefractureGenerations(
      finalShards,
      options.impactPoint,
      mode,
      concentration,
      impulse,
      capUvScale,
      innerMaterialIndex,
      minShardVolume,
      refractureDepth,
      seed + 7919,
      options.planeNormal25D
    );
  }

  let totalShardVolume = 0;
  for (let i = 0; i < finalShards.length; i++) {
    totalShardVolume += finalShards[i]!.volume;
  }

  return {
    shards: finalShards,
    mode,
    impactPoint: [options.impactPoint[0], options.impactPoint[1], options.impactPoint[2]],
    sourceVolume,
    totalShardVolume,
    volumeConservationRatio: Math.abs(sourceVolume) > 1e-10 ? totalShardVolume / sourceVolume : 1,
    sites
  };
}

function applyRefractureGenerations(
  shards: VoronoiShard[],
  impactPoint: Vec3,
  mode: VoronoiShatterMode,
  concentration: number,
  impulse: number,
  capUvScale: number,
  innerMaterialIndex: number,
  minShardVolume: number,
  remainingDepth: number,
  seed: number,
  planeNormal25D?: Vec3
): VoronoiShard[] {
  let current = shards.slice();
  for (let gen = 1; gen <= remainingDepth; gen++) {
    // Pick up to 2 shards closest to impactPoint that are large enough to refracture
    const ranked = current
      .map((s, idx) => ({
        idx,
        shard: s,
        dist: Math.hypot(
          s.centroid[0] - impactPoint[0],
          s.centroid[1] - impactPoint[1],
          s.centroid[2] - impactPoint[2]
        )
      }))
      .filter((item) => item.shard.volume > minShardVolume * 6)
      .sort((a, b) => a.dist - b.dist);

    const targets = ranked.slice(0, Math.min(2, ranked.length));
    if (targets.length === 0) break;

    const toReplace = new Set(targets.map((t) => t.idx));
    const next: VoronoiShard[] = [];
    for (let i = 0; i < current.length; i++) {
      if (!toReplace.has(i)) next.push(current[i]!);
    }

    for (let t = 0; t < targets.length; t++) {
      const parent = targets[t]!.shard;
      // Reconstruct parent world-space positions for recursive shatter
      const worldPos = new Float32Array(parent.positions.length);
      for (let v = 0; v < parent.positions.length; v += 3) {
        worldPos[v] = parent.positions[v]! + parent.centroid[0];
        worldPos[v + 1] = parent.positions[v + 1]! + parent.centroid[1];
        worldPos[v + 2] = parent.positions[v + 2]! + parent.centroid[2];
      }
      const subRes = shatterMeshVoronoi(
        {
          positions: worldPos,
          normals: parent.normals,
          uvs: parent.uvs,
          indices: parent.indices
        },
        {
          impactPoint,
          shards: 3,
          mode,
          concentration,
          seed: seed + gen * 997 + t * 131,
          impulse: impulse * 1.15,
          capUvScale,
          innerMaterialIndex,
          refractureDepth: 0,
          planeNormal25D,
          minShardVolume
        }
      );
      for (let k = 0; k < subRes.shards.length; k++) {
        const sub = subRes.shards[k]!;
        next.push({
          ...sub,
          id: `${parent.id}-g${gen}-${k}`,
          generation: gen
        });
      }
    }
    current = next;
  }
  return current;
}

/* ========================================================================= */
/* ShatterReformTransition — Shatter-to-Target Morph VFX (`effects.shatterReform`) */
/* ========================================================================= */

export interface ShatterReformOptions {
  /** Number of shards for source & target fracture morph (default `16`). */
  readonly shards?: number;
  /** Transition duration in seconds (`> 0`, default `1.6`). */
  readonly duration?: number;
  /** Emissive fracture glow RGB linear color `[r, g, b]` (default `[0.25, 0.78, 1.0]`). */
  readonly glowColor?: readonly [number, number, number];
  /** Radial explosion scatter distance during mid-flight (default `1.2`). */
  readonly scatterRadius?: number;
  /** Voronoi fracture mode (default `"voronoi-3d"`). */
  readonly mode?: VoronoiShatterMode;
  /** Deterministic PRNG seed (default `4242`). */
  readonly seed?: number;
}

export interface ShatterReformShardState {
  readonly index: number;
  readonly position: [number, number, number];
  readonly rotation: [number, number, number, number];
  readonly scale: number;
  readonly glowIntensity: number;
  readonly morphFactor: number;
}

export interface ShatterReformShaderSpec {
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
  readonly uniforms: Record<string, { readonly type: string; readonly value: unknown }>;
  readonly transparent: boolean;
}

function axisAngleToQuat(ax: number, ay: number, az: number, angle: number): [number, number, number, number] {
  const len = Math.hypot(ax, ay, az);
  if (len < 1e-8 || Math.abs(angle) < 1e-8) return [0, 0, 0, 1];
  const half = angle * 0.5;
  const s = Math.sin(half) / len;
  return [ax * s, ay * s, az * s, Math.cos(half)];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Dual GLSL 300 es + WebGPU WGSL emissive fracture-seam glow shader for `effects.shatterReform`. */
export function createShatterReformShaderSpec(
  glowColor: readonly [number, number, number] = [0.25, 0.78, 1.0],
  glowIntensity = 1.0
): ShatterReformShaderSpec {
  const glslVertex = `#version 300 es
precision highp float;
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 uv;
uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjectionMatrix;
out vec3 vNormal;
out vec2 vUv;
void main() {
  vNormal = normalize(mat3(u_modelMatrix) * normal);
  vUv = uv;
  gl_Position = u_viewProjectionMatrix * u_modelMatrix * vec4(position, 1.0);
}
`;
  const glslFragment = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec2 vUv;
uniform vec3 u_glowColor;
uniform float u_glowIntensity;
uniform float u_progress;
out vec4 outColor;
void main() {
  float ndl = max(dot(normalize(vNormal), normalize(vec3(0.4, 0.85, 0.35))), 0.15);
  float edgeGlow = pow(1.0 - abs(vNormal.z), 1.8) * u_glowIntensity;
  vec3 col = vec3(0.22, 0.25, 0.30) * ndl + u_glowColor * (0.65 * u_glowIntensity + edgeGlow);
  outColor = vec4(col, 1.0);
}
`;
  const wgslVertex = `/* @aura3d-bindings */
struct VsIn {
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
};
struct VsOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vUv: vec2<f32>,
};
@vertex fn vs_main(in: VsIn) -> VsOut {
  var out: VsOut;
  out.vNormal = normalize((aura.u_modelMatrix * vec4<f32>(in.normal, 0.0)).xyz);
  out.vUv = in.uv;
  out.clipPos = aura.u_viewProjectionMatrix * aura.u_modelMatrix * vec4<f32>(in.position, 1.0);
  return out;
}
`;
  const wgslFragment = `/* @aura3d-bindings */
struct FsIn {
  @location(0) vNormal: vec3<f32>,
  @location(1) vUv: vec2<f32>,
};
@fragment fn fs_main(in: FsIn) -> @location(0) vec4<f32> {
  let n = normalize(in.vNormal);
  let ndl = max(dot(n, normalize(vec3<f32>(0.4, 0.85, 0.35))), 0.15);
  let edgeGlow = pow(1.0 - abs(n.z), 1.8) * aura.u_glowIntensity;
  let col = vec3<f32>(0.22, 0.25, 0.30) * ndl + aura.u_glowColor * (0.65 * aura.u_glowIntensity + edgeGlow);
  return vec4<f32>(col, 1.0);
}
`;
  return {
    glsl: { vertex: glslVertex, fragment: glslFragment },
    wgsl: { vertex: wgslVertex, fragment: wgslFragment },
    uniforms: {
      u_glowColor: { type: "vec3", value: [glowColor[0], glowColor[1], glowColor[2]] },
      u_glowIntensity: { type: "float", value: glowIntensity },
      u_progress: { type: "float", value: 0 }
    },
    transparent: false
  };
}

/**
 * Animates a source mesh shattering into Voronoi shards, swirling through mid-air
 * with emissive fracture glow, and reforming seamlessly into a target mesh.
 */
export class ShatterReformTransition {
  readonly fromShards: readonly VoronoiShard[];
  readonly toShards: readonly VoronoiShard[];
  readonly duration: number;
  readonly glowColor: readonly [number, number, number];
  readonly scatterRadius: number;
  readonly shaderSpec: ShatterReformShaderSpec;

  private readonly pairCount: number;
  private readonly targetMatchIndices: readonly number[];
  private readonly spinAxes: readonly (readonly [number, number, number])[];
  private readonly arcOffsets: readonly (readonly [number, number, number])[];
  private elapsed = 0;

  constructor(
    fromMesh: SliceableMeshData,
    toMesh: SliceableMeshData,
    options: ShatterReformOptions = {}
  ) {
    const shards = options.shards ?? 16;
    const duration = options.duration ?? 1.6;
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new RangeError(`ShatterReformTransition duration must be positive and finite, got ${String(duration)}.`);
    }
    const scatterRadius = options.scatterRadius ?? 1.2;
    if (!Number.isFinite(scatterRadius) || scatterRadius < 0) {
      throw new RangeError(`ShatterReformTransition scatterRadius must be non-negative and finite.`);
    }

    this.duration = duration;
    this.scatterRadius = scatterRadius;
    this.glowColor = options.glowColor ?? [0.25, 0.78, 1.0];
    const seed = options.seed ?? 4242;
    const mode = options.mode ?? "voronoi-3d";

    const fromCenter = computeMeshCentroidAndVolume(fromMesh).centroid;
    const toCenter = computeMeshCentroidAndVolume(toMesh).centroid;

    const fromRes = shatterMeshVoronoi(fromMesh, {
      impactPoint: fromCenter,
      shards,
      mode,
      seed,
      concentration: 0.45
    });
    const toRes = shatterMeshVoronoi(toMesh, {
      impactPoint: toCenter,
      shards,
      mode,
      seed: seed + 101,
      concentration: 0.45
    });

    this.fromShards = fromRes.shards;
    this.toShards = toRes.shards;
    this.pairCount = Math.max(this.fromShards.length, this.toShards.length);

    // Greedy nearest-centroid pairing between source and target shards for minimal-cross trajectories
    const usedTarget = new Set<number>();
    const matches: number[] = [];
    for (let i = 0; i < this.pairCount; i++) {
      const src = this.fromShards[i % this.fromShards.length]!;
      let bestIdx = i % this.toShards.length;
      let bestDist = Infinity;
      for (let j = 0; j < this.toShards.length; j++) {
        if (usedTarget.has(j) && usedTarget.size < this.toShards.length) continue;
        const dst = this.toShards[j]!;
        const d = Math.hypot(
          dst.centroid[0] - src.centroid[0],
          dst.centroid[1] - src.centroid[1],
          dst.centroid[2] - src.centroid[2]
        );
        if (d < bestDist) { bestDist = d; bestIdx = j; }
      }
      usedTarget.add(bestIdx);
      matches.push(bestIdx);
    }
    this.targetMatchIndices = matches;

    const rng = createMulberry32(seed + 555);
    const axes: [number, number, number][] = [];
    const arcs: [number, number, number][] = [];
    for (let i = 0; i < this.pairCount; i++) {
      const ax = rng() * 2 - 1, ay = rng() * 2 - 1, az = rng() * 2 - 1;
      const al = Math.hypot(ax, ay, az) || 1;
      axes.push([ax / al, ay / al, az / al]);

      const src = this.fromShards[i % this.fromShards.length]!;
      const rx = src.centroid[0] - fromCenter[0];
      const ry = src.centroid[1] - fromCenter[1];
      const rz = src.centroid[2] - fromCenter[2];
      const rl = Math.hypot(rx, ry, rz) || 1;
      arcs.push([
        (rx / rl) * scatterRadius + (rng() - 0.5) * scatterRadius * 0.4,
        (ry / rl + 0.35) * scatterRadius + (rng() - 0.5) * scatterRadius * 0.3,
        (rz / rl) * scatterRadius + (rng() - 0.5) * scatterRadius * 0.4
      ]);
    }
    this.spinAxes = axes;
    this.arcOffsets = arcs;
    this.shaderSpec = createShatterReformShaderSpec(this.glowColor, 0);
  }

  get progress(): number {
    return Math.max(0, Math.min(1, this.elapsed / this.duration));
  }

  get isComplete(): boolean {
    return this.elapsed >= this.duration - 1e-6;
  }

  reset(): void {
    this.elapsed = 0;
  }

  step(dt: number): readonly ShatterReformShardState[] {
    if (!Number.isFinite(dt) || dt < 0) {
      throw new RangeError(`ShatterReformTransition.step(dt) requires finite dt >= 0, got ${String(dt)}.`);
    }
    this.elapsed = Math.min(this.duration, this.elapsed + dt);
    if (this.elapsed >= this.duration - 1e-9) this.elapsed = this.duration;
    return this.evaluate(this.progress);
  }

  /** Stateless deterministic evaluation of all shard transforms & glow at normalized `progress ∈ [0, 1]`. */
  evaluate(progress: number): readonly ShatterReformShardState[] {
    const t = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
    const states: ShatterReformShardState[] = [];
    const burstEnvelope = Math.sin(t * Math.PI); // 0 at t=0, peaks at 1.0 at t=0.5, 0 at t=1
    const morphBlend = smoothstep(0.28, 0.72, t);
    const travel = smoothstep(0.0, 1.0, t);
    const glow = Math.pow(burstEnvelope, 1.35);

    for (let i = 0; i < this.pairCount; i++) {
      const src = this.fromShards[i % this.fromShards.length]!;
      const dst = this.toShards[this.targetMatchIndices[i]!]!;
      const arc = this.arcOffsets[i]!;
      const axis = this.spinAxes[i]!;

      // Quadratic Bezier arc from source centroid through scatter apex to target centroid
      const px = src.centroid[0] * (1 - travel) + dst.centroid[0] * travel + arc[0] * burstEnvelope;
      const py = src.centroid[1] * (1 - travel) + dst.centroid[1] * travel + arc[1] * burstEnvelope;
      const pz = src.centroid[2] * (1 - travel) + dst.centroid[2] * travel + arc[2] * burstEnvelope;

      const spinAngle = burstEnvelope * Math.PI * 2.0;
      const rotation = axisAngleToQuat(axis[0], axis[1], axis[2], spinAngle);
      const scale = 1.0 - 0.14 * burstEnvelope;

      states.push({
        index: i,
        position: [px, py, pz],
        rotation,
        scale,
        glowIntensity: glow,
        morphFactor: morphBlend
      });
    }

    this.shaderSpec.uniforms.u_progress = { type: "float", value: t };
    this.shaderSpec.uniforms.u_glowIntensity = { type: "float", value: glow };
    return states;
  }
}
