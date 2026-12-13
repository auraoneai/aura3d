import { NativeLightmapBake, type NativeBakeAtlas, type NativeBakeLightmapOptions, type NativeBakeMesh, type NativeBakeStep, type NativeBakedLightmap, type NativeBakeStatus, type NativeBakeVec3 } from "./NativeLightBaking";

/** World-space triangles that block bake light: xyz triples and triangle indices. The baker never writes to them. */
export interface NativeSceneBakeOccluder {
  readonly positions: ArrayLike<number>;
  readonly indices: ArrayLike<number>;
}

/**
 * Options of `NativeSceneBake`: the lightmap options without `visibility`, plus the scene's occluders. The receiving
 * mesh occludes itself unless `selfShadow` is false. `bias` (world units, default 1e-3) offsets shadow rays from the
 * surface. `accelerate` (default true) builds a uniform grid over occluder triangles; false tests every triangle, and
 * both give the same visibility.
 */
export interface NativeSceneBakeOptions extends Omit<NativeBakeLightmapOptions, "visibility"> {
  readonly occluders?: readonly NativeSceneBakeOccluder[];
  readonly selfShadow?: boolean;
  readonly bias?: number;
  readonly accelerate?: boolean;
}

const MAX_OCCLUDER_TRIANGLES = 1 << 20;

/**
 * Secondary-UV validation for a lightmap atlas: every UV is finite in [0, 1], every triangle belongs to exactly one
 * chart, and every vertex of a chart's triangles lies inside that chart's pixel rectangle (excluding the gutter).
 * Returns the first problem as a message, or `null` when the layout is valid.
 */
export function validateLightmapUVs(mesh: NativeBakeMesh, atlas: NativeBakeAtlas): string | null {
  const triangleCount = Math.floor(mesh.indices.length / 3);
  const vertexCount = Math.floor(mesh.positions.length / 3);
  if (mesh.uvs.length !== vertexCount * 2) return `uvs hold ${mesh.uvs.length} values; expected ${vertexCount * 2}`;
  for (let i = 0; i < mesh.uvs.length; i += 1) {
    const value = mesh.uvs[i]!;
    if (!Number.isFinite(value) || value < 0 || value > 1) return `uv ${Math.floor(i / 2)} is outside [0, 1]`;
  }
  const owner = new Int32Array(triangleCount).fill(-1);
  for (let c = 0; c < atlas.charts.length; c += 1) {
    const chart = atlas.charts[c]!;
    const slack = 0.5;
    for (const t of chart.triangles) {
      if (!Number.isInteger(t) || t < 0 || t >= triangleCount) return `chart ${c} names missing triangle ${t}`;
      if (owner[t] !== -1) return `triangle ${t} belongs to charts ${owner[t]} and ${c}`;
      owner[t] = c;
      for (let k = 0; k < 3; k += 1) {
        const v = mesh.indices[t * 3 + k]!;
        const x = mesh.uvs[v * 2]! * atlas.width, y = mesh.uvs[v * 2 + 1]! * atlas.height;
        if (x < chart.x - slack || x > chart.x + chart.width + slack || y < chart.y - slack || y > chart.y + chart.height + slack) {
          return `triangle ${t} vertex ${v} lies outside chart ${c}`;
        }
      }
    }
  }
  const orphan = owner.indexOf(-1);
  return orphan === -1 ? null : `triangle ${orphan} belongs to no chart`;
}

interface Triangles { readonly data: Float64Array; readonly count: number }

function collectTriangles(sources: readonly NativeSceneBakeOccluder[]): Triangles {
  let count = 0;
  for (const source of sources) count += Math.floor(source.indices.length / 3);
  if (count > MAX_OCCLUDER_TRIANGLES) throw new RangeError(`at most ${MAX_OCCLUDER_TRIANGLES} occluder triangles are supported`);
  const data = new Float64Array(count * 9);
  let o = 0;
  for (const source of sources) {
    const vertexCount = Math.floor(source.positions.length / 3);
    for (let i = 0; i + 2 < source.indices.length; i += 3) {
      for (let k = 0; k < 3; k += 1) {
        const v = source.indices[i + k]!;
        if (!Number.isInteger(v) || v < 0 || v >= vertexCount) throw new RangeError(`occluder index ${v} is out of range`);
        for (let a = 0; a < 3; a += 1) {
          const value = source.positions[v * 3 + a]!;
          if (!Number.isFinite(value)) throw new RangeError("occluder positions must be finite");
          data[o++] = value;
        }
      }
    }
  }
  return { data, count };
}

/** Barycentric slack so rays through a shared edge cannot slip between two triangles. */
const EDGE_EPSILON = 1e-7;

/** Möller-Trumbore, both faces; returns the hit distance along the unit direction or Infinity. */
function intersect(t: Float64Array, i: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
  const b = i * 9;
  const e1x = t[b + 3]! - t[b]!, e1y = t[b + 4]! - t[b + 1]!, e1z = t[b + 5]! - t[b + 2]!;
  const e2x = t[b + 6]! - t[b]!, e2y = t[b + 7]! - t[b + 1]!, e2z = t[b + 8]! - t[b + 2]!;
  const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return Infinity;
  const inv = 1 / det;
  const sx = ox - t[b]!, sy = oy - t[b + 1]!, sz = oz - t[b + 2]!;
  const u = (sx * px + sy * py + sz * pz) * inv;
  if (u < -EDGE_EPSILON || u > 1 + EDGE_EPSILON) return Infinity;
  const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v < -EDGE_EPSILON || u + v > 1 + EDGE_EPSILON) return Infinity;
  const distance = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return distance > 0 ? distance : Infinity;
}

/** Uniform grid over triangle bounds; a ray marches cells (3D-DDA) and tests each triangle once per query. */
class TriangleGrid {
  private readonly min: NativeBakeVec3;
  private readonly cell: NativeBakeVec3;
  private readonly res: NativeBakeVec3;
  private readonly start: Uint32Array;
  private readonly items: Uint32Array;
  private readonly stamp: Uint32Array;
  private query = 0;

  constructor(private readonly tris: Triangles) {
    const t = tris.data;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < t.length; i += 3) for (let a = 0; a < 3; a += 1) { lo[a] = Math.min(lo[a]!, t[i + a]!); hi[a] = Math.max(hi[a]!, t[i + a]!); }
    const extent = hi.map((h, a) => Math.max(h - lo[a]!, 1e-6));
    const side = Math.max(1, Math.min(64, Math.round(Math.cbrt(Math.max(1, tris.count)) * 2)));
    const longest = Math.max(...extent);
    const res = extent.map((e) => Math.max(1, Math.min(64, Math.ceil((side * e) / longest)))) as unknown as NativeBakeVec3;
    this.min = lo.map((v, a) => v - extent[a]! * 1e-6) as unknown as NativeBakeVec3;
    this.cell = extent.map((e, a) => (e * (1 + 2e-6)) / res[a]!) as unknown as NativeBakeVec3;
    this.res = res;
    const cells = res[0] * res[1] * res[2];
    const counts = new Uint32Array(cells + 1);
    const visit = (i: number, fn: (cell: number) => void): void => {
      const r0 = [0, 0, 0], r1 = [0, 0, 0];
      for (let a = 0; a < 3; a += 1) {
        const values = [t[i * 9 + a]!, t[i * 9 + 3 + a]!, t[i * 9 + 6 + a]!];
        r0[a] = this.clampCell(Math.floor((Math.min(...values) - this.min[a]) / this.cell[a]), a);
        r1[a] = this.clampCell(Math.floor((Math.max(...values) - this.min[a]) / this.cell[a]), a);
      }
      for (let z = r0[2]!; z <= r1[2]!; z += 1) for (let y = r0[1]!; y <= r1[1]!; y += 1) for (let x = r0[0]!; x <= r1[0]!; x += 1) fn((z * res[1] + y) * res[0] + x);
    };
    for (let i = 0; i < tris.count; i += 1) visit(i, (c) => { counts[c + 1]! += 1; });
    for (let c = 0; c < cells; c += 1) counts[c + 1]! += counts[c]!;
    this.start = counts;
    this.items = new Uint32Array(counts[cells]!);
    const fill = counts.slice(0, cells);
    for (let i = 0; i < tris.count; i += 1) visit(i, (c) => { this.items[fill[c]!++] = i; });
    this.stamp = new Uint32Array(tris.count);
  }

  private clampCell(value: number, axis: number): number { return Math.min(this.res[axis]! - 1, Math.max(0, value)); }

  occluded(o: NativeBakeVec3, d: NativeBakeVec3, maxDistance: number): boolean {
    this.query = (this.query + 1) >>> 0 || 1;
    let tEnter = 0, tExit = maxDistance;
    for (let a = 0; a < 3; a += 1) {
      const lo = this.min[a]!, hi = lo + this.cell[a]! * this.res[a]!;
      if (Math.abs(d[a]!) < 1e-15) { if (o[a]! < lo || o[a]! > hi) return false; continue; }
      let t0 = (lo - o[a]!) / d[a]!, t1 = (hi - o[a]!) / d[a]!;
      if (t0 > t1) [t0, t1] = [t1, t0];
      tEnter = Math.max(tEnter, t0);
      tExit = Math.min(tExit, t1);
      if (tEnter > tExit) return false;
    }
    const cell = [0, 0, 0], step = [0, 0, 0], next = [0, 0, 0], delta = [0, 0, 0];
    for (let a = 0; a < 3; a += 1) {
      cell[a] = this.clampCell(Math.floor((o[a]! + d[a]! * tEnter - this.min[a]!) / this.cell[a]!), a);
      step[a] = d[a]! > 0 ? 1 : d[a]! < 0 ? -1 : 0;
      delta[a] = step[a] === 0 ? Infinity : this.cell[a]! / Math.abs(d[a]!);
      const boundary = this.min[a]! + (cell[a]! + (step[a]! > 0 ? 1 : 0)) * this.cell[a]!;
      next[a] = step[a] === 0 ? Infinity : (boundary - o[a]!) / d[a]!;
    }
    for (;;) {
      const c = (cell[2]! * this.res[1] + cell[1]!) * this.res[0] + cell[0]!;
      for (let k = this.start[c]!; k < this.start[c + 1]!; k += 1) {
        const i = this.items[k]!;
        if (this.stamp[i] === this.query) continue;
        this.stamp[i] = this.query;
        if (intersect(this.tris.data, i, o[0], o[1], o[2], d[0], d[1], d[2]) < maxDistance) return true;
      }
      const a = next[0]! < next[1]! ? (next[0]! < next[2]! ? 0 : 2) : (next[1]! < next[2]! ? 1 : 2);
      if (next[a]! > tExit) return false;
      cell[a]! += step[a]!;
      if (cell[a]! < 0 || cell[a]! >= this.res[a]!) return false;
      next[a]! += delta[a]!;
    }
  }
}

/**
 * Scene lightmap bake (`lighting.bakeScene` in three.js r187 terms): validates the receiver's secondary UVs, then runs
 * `NativeLightmapBake` with shadow-ray visibility against the occluders (and the receiver itself). Work is resumable
 * in any step size with byte-identical results, and `cancel()` or the abort signal stops it without publishing.
 */
export class NativeSceneBake {
  private readonly bake: NativeLightmapBake;

  constructor(options: NativeSceneBakeOptions) {
    const problem = validateLightmapUVs(options.mesh, options.atlas);
    if (problem) throw new RangeError(`lightmap UVs are invalid: ${problem}`);
    const bias = options.bias ?? 1e-3;
    if (!Number.isFinite(bias) || bias < 0) throw new RangeError("bias must be a finite non-negative number");
    const sources = [...(options.occluders ?? []), ...(options.selfShadow === false ? [] : [{ positions: options.mesh.positions, indices: options.mesh.indices }])];
    const tris = collectTriangles(sources);
    const grid = options.accelerate === false || tris.count === 0 ? undefined : new TriangleGrid(tris);
    const visibility: NativeBakeLightmapOptions["visibility"] = (position, direction, distance) => {
      const origin: NativeBakeVec3 = [position[0] + direction[0] * bias, position[1] + direction[1] * bias, position[2] + direction[2] * bias];
      const limit = Number.isFinite(distance) ? distance - 2 * bias : Infinity;
      if (grid) return grid.occluded(origin, direction, limit) ? 0 : 1;
      for (let i = 0; i < tris.count; i += 1) if (intersect(tris.data, i, origin[0], origin[1], origin[2], direction[0], direction[1], direction[2]) < limit) return 0;
      return 1;
    };
    const { occluders: _occluders, selfShadow: _self, bias: _bias, accelerate: _accelerate, ...rest } = options;
    this.bake = new NativeLightmapBake({ ...rest, visibility });
  }

  get status(): NativeBakeStatus { return this.bake.status; }
  step(maxWork?: number): NativeBakeStep { return this.bake.step(maxWork); }
  cancel(): void { this.bake.cancel(); }
  result(): NativeBakedLightmap { return this.bake.result(); }
}
