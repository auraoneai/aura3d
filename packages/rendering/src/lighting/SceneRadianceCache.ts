/**
 * World-space radiance cache: a voxel grid storing the outgoing diffuse radiance of the scene's surfaces, kept up
 * to date incrementally by ray tracing, and sampled by every lit draw through the renderer's voxel indirect path
 * (`a3dNativeVoxelIrradiance` in GLSL and WGSL: hemisphere cones through the cache with surface visibility).
 *
 * Surface cells come from the scene tracer's triangles: a cell is a surface cell when a triangle crosses it; it
 * records the triangle area-weighted albedo, emission and normal. Each update relights a budgeted slice of
 * surface cells (round robin): outgoing radiance `L = emission + albedo / π · (E_direct + E_indirect)`, where
 * `E_direct` is the shadowed direct light (BVH shadow rays) and `E_indirect` is gathered by a few cosine rays
 * whose hits read the cache's own previous radiance, so each pass adds a bounce up to `bounces` (energy scaled by
 * `energyConservation`). Results are blended with `hysteresis`, so moving lights converge continuously; a rebuild
 * after moving geometry keeps the radiance of cells that are still surfaces.
 */
import { VoxelIndirectLighting, type VoxelLightingQuality } from "./VoxelIndirectLighting";
import type { SceneRayTracer, SceneTraceLight, TraceVec3 } from "./SceneRayTracer";

export interface SceneRadianceCacheOptions {
  readonly bounds: { readonly min: TraceVec3; readonly max: TraceVec3 };
  /** Cells per axis: 16 on low, 32 on medium (default), 64 on high. */
  readonly resolution?: 16 | 32 | 64;
  /** Indirect bounces through the cache in [1, 3] (default 2). */
  readonly bounces?: 1 | 2 | 3;
  /** Scale on each bounce in (0, 0.95] (default 0.85). */
  readonly energyConservation?: number;
  /** Indirect gather rays per surface cell update (default 8). */
  readonly gatherRays?: number;
  /** Temporal blend (default 0.6). */
  readonly hysteresis?: number;
  readonly sky?: TraceVec3;
}

export interface SceneRadianceCacheUpdate {
  readonly cellsUpdated: number;
  readonly surfaceCells: number;
  readonly milliseconds: number;
  readonly pass: number;
}

interface SurfaceCell {
  readonly index: number;
  readonly center: TraceVec3;
  readonly normal: TraceVec3;
  readonly albedo: TraceVec3;
  readonly emission: TraceVec3;
}

/** Voxel limits by cache size: 5 hemisphere cones at 16³, 9 cones at 32³ and 64³ (one cone only sees straight up). */
function qualityFor(resolution: number): VoxelLightingQuality { return resolution <= 16 ? "medium" : "high"; }

export class SceneRadianceCache {
  readonly volume: VoxelIndirectLighting;
  readonly resolution: number;
  readonly bounces: number;
  readonly energyConservation: number;
  readonly gatherRays: number;
  readonly hysteresis: number;
  readonly sky: TraceVec3;
  private readonly radiance: Float32Array;
  /** Last gathered indirect irradiance per cell, reused once `bounces` passes have run. */
  private readonly indirect: Float32Array;
  private cells: SurfaceCell[] = [];
  private cellOf = new Int32Array(0);
  private surfaceCellsBuilt = 0;
  private cursor = 0;
  private passes = 0;
  private completed = 0;
  private updatedThisPass = 0;
  private frame = 0;

  constructor(options: SceneRadianceCacheOptions) {
    const resolution = options.resolution ?? 32;
    if (resolution !== 16 && resolution !== 32 && resolution !== 64) throw new RangeError("radiance cache resolution must be 16, 32 or 64.");
    this.resolution = resolution;
    this.volume = new VoxelIndirectLighting({ bounds: options.bounds, resolution, quality: qualityFor(resolution), surfaceVisibility: true });
    this.bounces = options.bounces ?? 2;
    this.energyConservation = Math.min(0.95, Math.max(1e-3, options.energyConservation ?? 0.85));
    this.gatherRays = Math.max(1, Math.min(64, Math.round(options.gatherRays ?? 8)));
    this.hysteresis = Math.min(0.95, Math.max(0, options.hysteresis ?? 0.6));
    this.sky = options.sky ?? [0.25, 0.3, 0.38];
    this.radiance = new Float32Array(resolution ** 3 * 3);
    this.indirect = new Float32Array(resolution ** 3 * 3);
  }

  get surfaceCells(): number { return this.cells.length; }
  /** Completed full relight passes since the last rebuild. */
  get completedPasses(): number { return this.completed; }

  /** Rebuild the surface cells from triangle lists (world space). Clears cached radiance. */
  rebuild(meshes: readonly { readonly positions: ArrayLike<number>; readonly indices?: ArrayLike<number>; readonly albedo: TraceVec3; readonly emission?: TraceVec3 }[]): void {
    const n = this.resolution;
    const { min, max } = this.volume.bounds;
    const cell = [0, 1, 2].map((a) => (max[a]! - min[a]!) / n);
    // Per cell and per facing bucket (dominant normal axis and sign: 6 buckets) accumulate area, albedo, emission,
    // normal and centroid. A thin wall puts both of its faces in one cell; separate buckets keep them from cancelling.
    const accum = new Map<number, number[][]>();
    for (const mesh of meshes) {
      const count = mesh.indices ? mesh.indices.length : mesh.positions.length / 3;
      const emission = mesh.emission ?? [0, 0, 0];
      for (let t = 0; t + 2 < count; t += 3) {
        const v = [0, 1, 2].map((k) => {
          const i = mesh.indices ? mesh.indices[t + k]! : t + k;
          return [mesh.positions[i * 3]!, mesh.positions[i * 3 + 1]!, mesh.positions[i * 3 + 2]!];
        });
        const e1 = [0, 1, 2].map((a) => v[1]![a]! - v[0]![a]!), e2 = [0, 1, 2].map((a) => v[2]![a]! - v[0]![a]!);
        const cr = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
        const twice = Math.hypot(cr[0]!, cr[1]!, cr[2]!);
        if (twice < 1e-12) continue;
        const normal = cr.map((c) => c / twice);
        const axis = Math.abs(normal[0]!) >= Math.abs(normal[1]!) && Math.abs(normal[0]!) >= Math.abs(normal[2]!) ? 0 : Math.abs(normal[1]!) >= Math.abs(normal[2]!) ? 1 : 2;
        const bucket = axis * 2 + (normal[axis]! >= 0 ? 0 : 1);
        // Sample the triangle densely enough that every crossed cell gets at least one point.
        const longest = Math.max(Math.hypot(e1[0]!, e1[1]!, e1[2]!), Math.hypot(e2[0]!, e2[1]!, e2[2]!));
        const steps = Math.min(256, Math.max(1, Math.ceil(longest / (Math.min(...cell) * 0.5))));
        const samples = (steps + 1) * (steps + 2) / 2;
        const area = twice * 0.5 / samples;
        for (let i = 0; i <= steps; i += 1) for (let j = 0; j <= steps - i; j += 1) {
          const a = i / steps, b = j / steps;
          const p = [0, 1, 2].map((k) => v[0]![k]! + e1[k]! * a + e2[k]! * b);
          const c = p.map((x, k) => Math.floor((x - min[k]!) / cell[k]!));
          if (c.some((x) => x < 0 || x >= n || !Number.isFinite(x))) continue;
          const index = (c[2]! * n + c[1]!) * n + c[0]!;
          let buckets = accum.get(index);
          if (!buckets) { buckets = []; accum.set(index, buckets); }
          let entry = buckets[bucket];
          if (!entry) { entry = new Array(13).fill(0); buckets[bucket] = entry; }
          entry[0] += area;
          for (let k = 0; k < 3; k += 1) {
            entry[1 + k] += mesh.albedo[k]! * area;
            entry[4 + k] += emission[k]! * area;
            entry[7 + k] += normal[k]! * area;
            entry[10 + k] += p[k]! * area;
          }
        }
      }
    }
    const previousCells = this.cellOf;
    this.cells = [];
    this.cellOf = new Int32Array(n ** 3).fill(-1);
    const boundsCenter = [0, 1, 2].map((a) => (min[a]! + max[a]!) * 0.5);
    for (const [index, buckets] of accum) {
      // One facing per cell: the bucket with the most area, ties broken toward the volume centre (the interior a
      // receiver sees). Both faces of a wall are rarely visible from the same receivers.
      let best: number[] | undefined, bestScore = -Infinity;
      for (const entry of buckets) {
        if (!entry) continue;
        const centroid = [entry[10]! / entry[0]!, entry[11]! / entry[0]!, entry[12]! / entry[0]!];
        const nl = Math.hypot(entry[7]!, entry[8]!, entry[9]!) || 1;
        const toCenter = [0, 1, 2].map((a) => boundsCenter[a]! - centroid[a]!);
        const tl = Math.hypot(toCenter[0]!, toCenter[1]!, toCenter[2]!) || 1;
        const facing = (entry[7]! * toCenter[0]! + entry[8]! * toCenter[1]! + entry[9]! * toCenter[2]!) / (nl * tl);
        const score = entry[0]! * (1.5 + facing);
        if (score > bestScore) { bestScore = score; best = entry; }
      }
      const e = best!;
      const nl = Math.hypot(e[7]!, e[8]!, e[9]!) || 1;
      this.cellOf[index] = this.cells.length;
      this.cells.push({
        index,
        // The surface point the cell stands for: the area-weighted centroid of its chosen facing's samples.
        center: [e[10]! / e[0]!, e[11]! / e[0]!, e[12]! / e[0]!],
        normal: [e[7]! / nl, e[8]! / nl, e[9]! / nl],
        albedo: [e[1]! / e[0]!, e[2]! / e[0]!, e[3]! / e[0]!],
        emission: [e[4]! / e[0]!, e[5]! / e[0]!, e[6]! / e[0]!]
      });
    }
    // Cells that remain surface cells keep their radiance (a moving object does not blank the cache); cells that
    // stopped being surfaces are cleared. A first build starts from zero and gathers from pass 1.
    const keep = previousCells;
    for (let index = 0; index < keep.length; index += 1) {
      if (keep[index]! >= 0 && !accum.has(index)) {
        this.radiance.fill(0, index * 3, index * 3 + 3);
        this.indirect.fill(0, index * 3, index * 3 + 3);
      }
    }
    const firstBuild = this.surfaceCellsBuilt === 0;
    this.surfaceCellsBuilt += 1;
    this.cursor = 0;
    this.updatedThisPass = 0;
    if (firstBuild) { this.passes = 0; this.completed = 0; }
    this.volume.clear();
    this.publish(this.cells.map((c) => c.index));
  }

  /** Restart convergence from zero radiance, keeping surface cells. */
  invalidate(): void {
    this.radiance.fill(0); this.indirect.fill(0);
    this.passes = 0; this.completed = 0; this.updatedThisPass = 0;
    this.publish(this.cells.map((c) => c.index));
  }

  /** Cached outgoing radiance of the surface cell containing `point`, or null outside a surface cell. */
  radianceAt(point: TraceVec3): [number, number, number] | null {
    const n = this.resolution;
    const { min, max } = this.volume.bounds;
    const c = [0, 1, 2].map((a) => Math.floor((point[a]! - min[a]!) / (max[a]! - min[a]!) * n));
    if (c.some((x) => x < 0 || x >= n)) return null;
    const index = (c[2]! * n + c[1]!) * n + c[0]!;
    if (this.cellOf[index]! < 0) return null;
    return [this.radiance[index * 3]!, this.radiance[index * 3 + 1]!, this.radiance[index * 3 + 2]!];
  }

  /** Relight surface cells round robin until `budgetMs` is spent (at least one cell), then publish them. */
  update(tracer: SceneRayTracer, lights: readonly SceneTraceLight[], budgetMs: number): SceneRadianceCacheUpdate {
    const started = performance.now();
    this.frame += 1;
    const touched: number[] = [];
    if (this.cells.length > 0) {
      // Pass k gathers the radiance of pass k - 1, so pass k carries k bounces; gathering stops at `bounces`.
      // Pass p (counted from 0) gathers the radiance left by pass p - 1, so it carries p bounces. Passes 1..bounces
      // gather; later passes keep refining direct light and reuse each cell's last gathered indirect term, so the
      // cache never holds more than `bounces` bounces.
      const gatherOn = this.passes > 0 && this.passes <= this.bounces;
      const first = this.passes === 0;
      const blend = first ? 1 : 1 - this.hysteresis;
      do {
        const cell = this.cells[this.cursor]!;
        this.cursor = (this.cursor + 1) % this.cells.length;
        const p: TraceVec3 = [cell.center[0] + cell.normal[0] * 1e-3, cell.center[1] + cell.normal[1] * 1e-3, cell.center[2] + cell.normal[2] * 1e-3];
        const direct = tracer.directIrradiance(p, cell.normal, lights);
        const o3 = cell.index * 3;
        let indirect: readonly number[];
        if (gatherOn) {
          indirect = this.gather(tracer, lights, cell, p);
          this.indirect[o3] = indirect[0]!; this.indirect[o3 + 1] = indirect[1]!; this.indirect[o3 + 2] = indirect[2]!;
        } else indirect = this.passes === 0 ? [0, 0, 0] : [this.indirect[o3]!, this.indirect[o3 + 1]!, this.indirect[o3 + 2]!];
        for (let c = 0; c < 3; c += 1) {
          const next = cell.emission[c]! + cell.albedo[c]! / Math.PI * (direct[c]! + indirect[c]! * this.energyConservation);
          const o = cell.index * 3 + c;
          this.radiance[o] = this.radiance[o]! * (1 - blend) + next * blend;
        }
        touched.push(cell.index);
        this.updatedThisPass += 1;
        if (this.updatedThisPass >= this.cells.length) {
          this.passes = Math.min(this.passes + 1, this.bounces + 1);
          this.completed += 1;
          this.updatedThisPass = 0;
          break;
        }
      } while (performance.now() - started < budgetMs);
      this.publish(touched);
    }
    return { cellsUpdated: touched.length, surfaceCells: this.cells.length, milliseconds: performance.now() - started, pass: this.passes };
  }

  private gather(tracer: SceneRayTracer, lights: readonly SceneTraceLight[], cell: SurfaceCell, origin: TraceVec3): [number, number, number] {
    const n = cell.normal;
    const up: TraceVec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const t = [up[1] * n[2] - up[2] * n[1], up[2] * n[0] - up[0] * n[2], up[0] * n[1] - up[1] * n[0]];
    const tl = Math.hypot(t[0]!, t[1]!, t[2]!) || 1;
    const tx = t[0]! / tl, ty = t[1]! / tl, tz = t[2]! / tl;
    const bx = n[1] * tz - n[2] * ty, by = n[2] * tx - n[0] * tz, bz = n[0] * ty - n[1] * tx;
    const rot = ((cell.index * 0.754877666 + this.frame * 0.569840291) % 1);
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < this.gatherRays; i += 1) {
      const u1 = ((i + 0.5) / this.gatherRays + rot) % 1, u2 = (i * 0.618033989 + rot * 1.3) % 1;
      const radius = Math.sqrt(u1), phi = 2 * Math.PI * u2;
      const x = radius * Math.cos(phi), y = radius * Math.sin(phi), z = Math.sqrt(Math.max(0, 1 - u1));
      const dir: TraceVec3 = [tx * x + bx * y + n[0] * z, ty * x + by * y + n[1] * z, tz * x + bz * y + n[2] * z];
      const hit = tracer.trace(origin, dir);
      if (!hit) { r += this.sky[0]; g += this.sky[1]; b += this.sky[2]; continue; }
      if (hit.backface) continue;
      const cached = this.radianceAt([hit.point[0] - dir[0] * 1e-3, hit.point[1] - dir[1] * 1e-3, hit.point[2] - dir[2] * 1e-3]);
      if (cached) { r += cached[0]; g += cached[1]; b += cached[2]; }
      else {
        // A hit outside the cache volume: evaluate one bounce of direct light there.
        const direct = tracer.directIrradiance(hit.point, hit.normal, lights);
        r += hit.emission[0] + hit.albedo[0] / Math.PI * direct[0];
        g += hit.emission[1] + hit.albedo[1] / Math.PI * direct[1];
        b += hit.emission[2] + hit.albedo[2] / Math.PI * direct[2];
      }
    }
    const scale = Math.PI / this.gatherRays;
    return [r * scale, g * scale, b * scale];
  }

  private publish(indices: readonly number[]): void {
    if (indices.length === 0) return;
    const rgba = new Float32Array(indices.length * 4);
    for (let i = 0; i < indices.length; i += 1) {
      const o = indices[i]! * 3;
      rgba[i * 4] = this.radiance[o]!; rgba[i * 4 + 1] = this.radiance[o + 1]!; rgba[i * 4 + 2] = this.radiance[o + 2]!; rgba[i * 4 + 3] = 1;
    }
    this.volume.setVoxels(indices, rgba);
  }

  dispose(): void { this.volume.dispose(); }
}
