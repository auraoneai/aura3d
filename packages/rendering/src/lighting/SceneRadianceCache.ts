/**
 * World-space radiance cache: a voxel grid storing the outgoing diffuse radiance of the scene's surfaces, kept up
 * to date incrementally by ray tracing, and sampled by every lit draw through the renderer's voxel indirect path
 * (`a3dNativeVoxelIrradiance` in GLSL and WGSL: the irradiance gathered at the surface cells around the receiver, or
 * hemisphere cones through the cache where no cell faces its way).
 *
 * Surface cells come from the scene tracer's triangles: a cell is a surface cell when a triangle crosses it; it
 * records the triangle area-weighted albedo, emission and normal. Each update relights a budgeted slice of
 * surface cells (round robin): outgoing radiance `L = emission + albedo / π · (E_direct + E_indirect)`, where
 * `E_direct` is the shadowed direct light (BVH shadow rays) and `E_indirect` is gathered by a few cosine rays
 * whose hits read the cache's own previous radiance, so each pass adds a bounce up to `bounces` (energy scaled by
 * `energyConservation`). Results are blended with `hysteresis`, so moving lights converge continuously; a rebuild
 * after moving geometry keeps the radiance of cells that are still surfaces.
 */
import { packCellNormal, RECEIVER_CHANGE_HISTORY, RECEIVER_MAX_HISTORY } from "./radianceReceivers";
import { VoxelIndirectLighting, type VoxelLightingQuality } from "./VoxelIndirectLighting";
import type { SceneRayTracer, SceneTraceLight } from "./SceneRayTracer";
import {
  buildSceneTraceGeometry, sampleSceneTraceAlbedo, sceneTraceUv, SCENE_TRACE_MATERIAL_FLOATS,
  type SceneTraceGeometry, type SceneTraceMesh, type TraceVec3
} from "./SceneTraceGeometry";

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
  /**
   * Also gather the irradiance arriving at every surface cell, a few more rays each pass, for the draws that read this
   * cache (default false). Without it a receiver traces cones through the cells, whose few fixed directions print
   * the image of any small bright area.
   */
  readonly receivers?: boolean;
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
  readonly receivers: boolean;
  /** Gathered irradiance and packed normal per base cell, for receivers. */
  private readonly received: Float32Array | null;
  /** Passes averaged per cell; a new surface cell starts at 0. */
  private readonly receivedPasses: Uint16Array | null;
  private receiverHistory = 0;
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
    this.receivers = options.receivers === true;
    this.received = this.receivers ? new Float32Array(resolution ** 3 * 4) : null;
    this.receivedPasses = this.receivers ? new Uint16Array(resolution ** 3) : null;
  }

  /** Passes averaged into the receivers' irradiance so far. */
  get receiverPasses(): number { return this.receiverHistory; }
  /** The traced lights changed: older receiver passes give way to new ones. A rebuild does the same. */
  lightsChanged(): void { this.receiverHistory = Math.min(this.receiverHistory, RECEIVER_CHANGE_HISTORY); }

  get surfaceCells(): number { return this.cells.length; }
  /** Completed full relight passes since the last rebuild. */
  get completedPasses(): number { return this.completed; }

  /**
   * Rebuild the surface cells from the flattened scene (`SceneTraceGeometry`) or from triangle lists (world space).
   * Every triangle is voxelized (no cap); each sample point takes the material's albedo times its base-colour
   * texture at the sample's UV. Cells that remain surface cells keep their radiance.
   */
  rebuild(source: SceneTraceGeometry | readonly SceneTraceMesh[]): void {
    const geometry = Array.isArray(source) ? buildSceneTraceGeometry(source as readonly SceneTraceMesh[]) : source as SceneTraceGeometry;
    const n = this.resolution;
    const { min, max } = this.volume.bounds;
    const cell = [0, 1, 2].map((a) => (max[a]! - min[a]!) / n);
    const minCell = Math.min(...cell);
    // Per cell and per facing bucket (dominant normal axis and sign: 6 buckets) accumulate area, albedo, emission,
    // normal and centroid (13 floats per entry). A thin wall puts both faces in one cell; buckets keep them apart.
    const entryOf = new Map<number, number>();
    let entries = new Float64Array(13 * 1024);
    let entryCount = 0;
    const pos = geometry.positions, mats = geometry.materials;
    for (let t = 0; t < geometry.triangleCount; t += 1) {
      const o = t * 9;
      const ax = pos[o]!, ay = pos[o + 1]!, az = pos[o + 2]!;
      const e1x = pos[o + 3]! - ax, e1y = pos[o + 4]! - ay, e1z = pos[o + 5]! - az;
      const e2x = pos[o + 6]! - ax, e2y = pos[o + 7]! - ay, e2z = pos[o + 8]! - az;
      const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
      const twice = Math.hypot(cx, cy, cz);
      if (twice < 1e-12) continue;
      const nx = cx / twice, ny = cy / twice, nz = cz / twice;
      const axis = Math.abs(nx) >= Math.abs(ny) && Math.abs(nx) >= Math.abs(nz) ? 0 : Math.abs(ny) >= Math.abs(nz) ? 1 : 2;
      const bucket = axis * 2 + ((axis === 0 ? nx : axis === 1 ? ny : nz) >= 0 ? 0 : 1);
      const m = geometry.materialIds[t]!, mo = m * SCENE_TRACE_MATERIAL_FLOATS;
      const textured = mats[mo + 3]! >= 0;
      // Sample the triangle densely enough that every crossed cell gets at least one point.
      const longest = Math.max(Math.hypot(e1x, e1y, e1z), Math.hypot(e2x, e2y, e2z));
      const steps = Math.min(256, Math.max(1, Math.ceil(longest / (minCell * 0.5))));
      const area = twice * 0.5 / ((steps + 1) * (steps + 2) / 2);
      for (let i = 0; i <= steps; i += 1) for (let j = 0; j <= steps - i; j += 1) {
        const u = i / steps, v = j / steps;
        const px = ax + e1x * u + e2x * v, py = ay + e1y * u + e2y * v, pz = az + e1z * u + e2z * v;
        const gx = Math.floor((px - min[0]) / cell[0]!), gy = Math.floor((py - min[1]) / cell[1]!), gz = Math.floor((pz - min[2]) / cell[2]!);
        if (!(gx >= 0 && gx < n && gy >= 0 && gy < n && gz >= 0 && gz < n)) continue;
        const key = ((gz * n + gy) * n + gx) * 6 + bucket;
        let e = entryOf.get(key);
        if (e === undefined) {
          e = entryCount++;
          if (e * 13 + 13 > entries.length) { const grown = new Float64Array(entries.length * 2); grown.set(entries); entries = grown; }
          entryOf.set(key, e);
        }
        let r = mats[mo]!, g = mats[mo + 1]!, b = mats[mo + 2]!;
        if (textured) {
          const [tu, tv] = sceneTraceUv(geometry, t, u, v);
          const texel = sampleSceneTraceAlbedo(geometry.atlas, mats, m, tu, tv);
          r *= texel[0]; g *= texel[1]; b *= texel[2];
        }
        const w = e * 13;
        entries[w] += area;
        entries[w + 1] += r * area; entries[w + 2] += g * area; entries[w + 3] += b * area;
        entries[w + 4] += mats[mo + 4]! * area; entries[w + 5] += mats[mo + 5]! * area; entries[w + 6] += mats[mo + 6]! * area;
        entries[w + 7] += nx * area; entries[w + 8] += ny * area; entries[w + 9] += nz * area;
        entries[w + 10] += px * area; entries[w + 11] += py * area; entries[w + 12] += pz * area;
      }
    }
    const accum = new Map<number, number[][]>();
    for (const [key, e] of entryOf) {
      const index = Math.floor(key / 6), bucket = key % 6;
      let buckets = accum.get(index);
      if (!buckets) { buckets = []; accum.set(index, buckets); }
      buckets[bucket] = Array.from(entries.subarray(e * 13, e * 13 + 13));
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
        this.received?.fill(0, index * 4, index * 4 + 4);
        if (this.receivedPasses) this.receivedPasses[index] = 0;
      }
    }
    if (this.received) {
      for (const cell of this.cells) this.received[cell.index * 4 + 3] = this.receivedPasses![cell.index] ? packCellNormal(cell.normal) : 0;
      this.lightsChanged();
    }
    const firstBuild = this.surfaceCellsBuilt === 0;
    this.surfaceCellsBuilt += 1;
    this.cursor = 0;
    this.updatedThisPass = 0;
    if (firstBuild) { this.passes = 0; this.completed = 0; }
    this.volume.clear();
    this.publish(this.cells.map((c) => c.index));
  }

  /**
   * Surface cells packed for the WebGPU relight kernel: 4 vec4 per cell, `(center, bitcast(voxel index))`,
   * `(normal, 0)`, `(albedo, 0)`, `(emission, 0)`, followed (at vec4 offset `cellOfOffset`) by the voxel → cell
   * map (`-1` for non-surface voxels) as packed i32 words.
   */
  gpuCellData(): { readonly data: Float32Array; readonly cellCount: number; readonly cellOfOffset: number } {
    const count = this.cells.length;
    const cellOfOffset = count * 4;
    const n3 = this.resolution ** 3;
    const data = new Float32Array((cellOfOffset + Math.ceil(n3 / 4)) * 4);
    const words = new Uint32Array(data.buffer);
    this.cells.forEach((c, i) => {
      const o = i * 16;
      data[o] = c.center[0]; data[o + 1] = c.center[1]; data[o + 2] = c.center[2]; words[o + 3] = c.index;
      data[o + 4] = c.normal[0]; data[o + 5] = c.normal[1]; data[o + 6] = c.normal[2];
      data[o + 8] = c.albedo[0]; data[o + 9] = c.albedo[1]; data[o + 10] = c.albedo[2];
      data[o + 12] = c.emission[0]; data[o + 13] = c.emission[1]; data[o + 14] = c.emission[2];
    });
    new Int32Array(data.buffer, cellOfOffset * 16, n3).set(this.cellOf);
    return { data, cellCount: count, cellOfOffset };
  }

  /** True for the first surface build (radiance starts from zero); later builds keep radiance of persisting cells. */
  get builds(): number { return this.surfaceCellsBuilt; }

  /** Restart convergence from zero radiance, keeping surface cells. */
  invalidate(): void {
    this.radiance.fill(0); this.indirect.fill(0);
    this.passes = 0; this.completed = 0; this.updatedThisPass = 0; this.receiverHistory = 0;
    this.receivedPasses?.fill(0);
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
        const gathered = gatherOn || (this.received && !first) ? this.gather(tracer, lights, cell, p) : null;
        if (gathered && this.received) {
          const o4 = cell.index * 4, seen = Math.min(this.receivedPasses![cell.index]!, this.receiverHistory), blend = 1 / (seen + 1);
          this.receivedPasses![cell.index] = seen + 1;
          if (seen === 0) this.received[o4 + 3] = packCellNormal(cell.normal);
          for (let c = 0; c < 3; c += 1) this.received[o4 + c] = this.received[o4 + c]! * (1 - blend) + gathered[c]! * blend;
        }
        if (gatherOn) {
          indirect = gathered!;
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
          if (!first) this.receiverHistory = Math.min(this.receiverHistory + 1, RECEIVER_MAX_HISTORY);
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
    // Receiver averages run over many passes: one R2 low-discrepancy sequence per cell, continued from pass to pass.
    const base = this.receivers ? this.completed * this.gatherRays : -1;
    const seed = (cell.index * 0.618033989) % 1;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < this.gatherRays; i += 1) {
      const u1 = base >= 0 ? (seed + (base + i) * 0.7548776662466927) % 1 : ((i + 0.5) / this.gatherRays + rot) % 1;
      const u2 = base >= 0 ? (seed * 1.7 + (base + i) * 0.5698402909980532) % 1 : (i * 0.618033989 + rot * 1.3) % 1;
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
    if (this.received) this.volume.setCellIrradiance(this.receiverHistory > 0 ? this.received : null);
  }

  dispose(): void { this.volume.dispose(); }
}
