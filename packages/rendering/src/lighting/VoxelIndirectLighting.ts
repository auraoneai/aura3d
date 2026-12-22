import { Vector3 } from "@aura3d/math";
import { toMathMat4, type Scene, type SceneGeometryResolver, type SceneNode } from "@aura3d/scene";
import { Texture } from "../Texture";
import { NativeLightingResourceEvents, type NativeLightingResourceChange } from "./NativeLightingResourceEvents";

/** A portable, bounded CPU voxel volume for precomputed/updated indirect light.
 *
 * Values are linear RGB radiance and coverage. Triangles must already carry
 * emitted or direct-lit outgoing radiance; this class does not light geometry
 * on the caller's behalf. Manual volumes use a filtered pyramid. Scene volumes
 * sample base cells on three rays per cone to preserve visibility at depth edges.
 * Both modes composite radiance front to back.
 */
/**
 * Three numbers used by the voxel volume: a world-space position or direction, a cell index or per-axis
 * resolution, or a linear RGB value.
 */
export type VoxelVector3 = readonly [number, number, number];
/**
 * The size tier of a voxel volume. It caps the cells per axis (16, 32 or 64), the triangles per
 * collection and the steps per cone, and sets how many cones `sampleIndirect` traces (1, 5 or 9).
 */
export type VoxelLightingQuality = "low" | "medium" | "high";
/**
 * The back end requested for building a voxel volume. The volume is always built on the CPU; the request
 * and the reason it was not honoured are reported in the volume's `execution` field.
 */
export type VoxelLightingBackend = "cpu" | "webgl2" | "webgpu";

/**
 * Constructor options of a voxel volume: the world-space box it covers, the quality tier (default
 * `"medium"`), the number of cells per axis as one number or three (default the tier's maximum) and the
 * requested back end (default `"cpu"`).
 */
export interface VoxelLightingOptions {
  readonly bounds: { readonly min: VoxelVector3; readonly max: VoxelVector3 };
  readonly quality?: VoxelLightingQuality;
  /** Number of cells per axis. Defaults to the tier's maximum. */
  readonly resolution?: number | VoxelVector3;
  /** Requested volume-construction backend; volume construction currently runs on the CPU. */
  readonly backend?: VoxelLightingBackend;
  /**
   * Treat occupied cells as opaque surfaces for visibility, as scene volumes do: cones are traced as three base-cell
   * rays and a receiver inside an occupied cell starts outside it, so a surface never lights itself. Use it for
   * volumes filled with `setVoxels` from surface radiance (the radiance cache). Default false.
   */
  readonly surfaceVisibility?: boolean;
}

/**
 * One lit surface triangle to write into a voxel volume: three world-space vertices, the linear RGB
 * light it gives off (each channel 0 to 1,000,000) and how much it blocks light behind it (`opacity`,
 * 0..1, default 1).
 */
export interface VoxelSurfaceTriangle {
  readonly vertices: readonly [VoxelVector3, VoxelVector3, VoxelVector3];
  readonly radiance: VoxelVector3;
  readonly opacity?: number;
}

/**
 * The content of one voxel cell: the linear RGB light it gives off and its opacity (0 for empty, 1 for
 * solid).
 */
export interface VoxelLightingValue {
  readonly radiance: VoxelVector3;
  readonly opacity: number;
}

/**
 * One cone to trace through a voxel volume: where it starts and which way it points (the direction need
 * not be normalized). `maxDistance` defaults to the volume's diagonal and may not exceed four diagonals;
 * `startDistance` defaults to half the smallest cell.
 */
export interface VoxelConeTraceOptions {
  readonly origin: VoxelVector3;
  readonly direction: VoxelVector3;
  /** Cone half-angle in radians, from 0 to less than π/2. */
  readonly halfAngle?: number;
  readonly maxDistance?: number;
  /** World-space distance to skip from the origin, useful for surface self-intersection. */
  readonly startDistance?: number;
}

/**
 * What a cone gathered: the accumulated light, the fraction of light that passed through unblocked
 * (`transmittance`, 1 when nothing was hit) and the number of samples taken.
 */
export interface VoxelConeTraceResult {
  readonly radiance: VoxelVector3;
  readonly transmittance: number;
  readonly samples: number;
  /** True when the quality-tier step cap prevents reaching the ray exit. */
  readonly truncated: boolean;
}

/**
 * A copy of a voxel volume's cells taken by `snapshot()`: four floats per cell, with its bounds,
 * resolution and revision.
 */
export interface VoxelVolumeSnapshot {
  readonly bounds: { readonly min: VoxelVector3; readonly max: VoxelVector3 };
  readonly resolution: VoxelVector3;
  readonly revision: number;
  /** RGBA32F, x-fastest; RGB is premultiplied by opacity. The caller owns this copy. */
  readonly rgba: Float32Array;
}

/**
 * One level of a voxel volume's filtered pyramid inside its flat texture: its size in cells, how many
 * base cells one of its cells spans, and the index of its first texel.
 */
export interface VoxelRenderLevel {
  readonly dimensions: VoxelVector3;
  /** Number of base-level cells covered by a full cell on each axis. */
  readonly scale: number;
  /** First texel of this level, measured in the flattened texture. */
  readonly offset: number;
}

/**
 * Grid-owned, uploadable texture containing the CPU-filtered volume pyramid.
 * Each level is x-fastest and sequential in a flat RGBA32F 2D texture. For
 * (x,y,z), the texel index is offset + ((z*ny+y)*nx+x), then texture
 * coordinates are (index % width, floor(index / width)). RGB is premultiplied
 * by opacity. Levels use ceil-halving and edge cells are weighted by their
 * actual base-cell footprint, including on odd-sized axes.
 *
 * Use exact integer texel loads and implement spatial/LOD interpolation in the
 * shader: float32 linear filtering is not universally available. Bind a
 * nearest/non-filtering sampler where the renderer requires one. This resource
 * alone does not bind a shader or perform GPU cone tracing. Call `renderData`
 * before a consuming draw after edits; this volume owns and disposes the
 * texture and consumers must not mutate or dispose it.
 */
export interface VoxelIndirectRenderData {
  readonly texture: Texture;
  readonly bounds: { readonly min: VoxelVector3; readonly max: VoxelVector3 };
  readonly resolution: VoxelVector3;
  readonly levels: readonly VoxelRenderLevel[];
  readonly maxConeSteps: number;
  readonly hemisphereCones: number;
  /** Scene volumes use base-cell visibility to prevent light leaking through thin walls. */
  readonly sceneVisibility?: boolean;
  /**
   * One more block of `resolution` texels follows the pyramid: the irradiance gathered at each surface cell (rgb) and its
   * packed normal (`packCellNormal`, 0 where there is no surface). Receivers read it instead of tracing cones.
   */
  readonly cellIrradiance?: boolean;
  readonly revision: number;
}

/** Resolve current packed geometry and linear outgoing radiance for visible rigid meshes.
 * Return null to omit a mesh entirely. Non-emitting walls should return black, opacity one. */
export interface VoxelSceneSource {
  readonly scene: Scene;
  readonly geometry: SceneGeometryResolver;
  readonly surface: (material: string, node: SceneNode) => Pick<VoxelSurfaceTriangle, "radiance" | "opacity"> | null;
}

/** Diagnostics for scene collection. Byte counts cover numeric voxel storage, excluding JS metadata. */
export interface VoxelSceneUpdate {
  readonly triangles: number;
  readonly dirtyBricks: number;
  readonly totalBricks: number;
  readonly voxelWrites: number;
  /** RGBA32F base volume only. */
  readonly baseBytes: number;
  /** Resident CPU mip arrays including the base, plus the packed texture when available. */
  readonly volumeBytes: number;
  readonly updateMs: number;
}

const BRICK = 4;

function sameBrick(a: PreparedTriangle[], b: PreparedTriangle[]): boolean {
  return a.length === b.length && a.every((t, i) => {
    const other = b[i];
    return t.opacity === other.opacity && t.radiance.every((v, c) => v === other.radiance[c])
      && t.vertices.every((point, j) => point.every((v, c) => v === other.vertices[j][c]));
  });
}

interface TierLimits {
  readonly maxResolution: number;
  readonly maxTriangles: number;
  readonly maxCandidateCells: number;
  readonly maxConeSteps: number;
  readonly hemisphereCones: number;
}

/** Fixed limits make both memory and per-call traversal bounded. */
export const VOXEL_LIGHTING_LIMITS: Readonly<Record<VoxelLightingQuality, TierLimits>> = Object.freeze({
  low: Object.freeze({ maxResolution: 16, maxTriangles: 4096, maxCandidateCells: 262144, maxConeSteps: 32, hemisphereCones: 1 }),
  medium: Object.freeze({ maxResolution: 32, maxTriangles: 16384, maxCandidateCells: 1048576, maxConeSteps: 64, hemisphereCones: 5 }),
  high: Object.freeze({ maxResolution: 64, maxTriangles: 65536, maxCandidateCells: 4194304, maxConeSteps: 128, hemisphereCones: 9 })
});

interface Level {
  readonly dimensions: VoxelVector3;
  /** Base-level cells covered per axis by a complete cell at this level. */
  readonly scale: number;
  readonly rgba: Float32Array;
}

interface PreparedTriangle {
  readonly vertices: readonly [VoxelVector3, VoxelVector3, VoxelVector3];
  readonly radiance: VoxelVector3;
  readonly opacity: number;
  readonly first: VoxelVector3;
  readonly last: VoxelVector3;
}

const MAX_RADIANCE = 1e6;
const MAX_COORDINATE = 1e12;

type MutableVector3 = [number, number, number];

function vector(value: VoxelVector3, name: string): MutableVector3 {
  if (!value || value.length !== 3 || !value.every((n) => Number.isFinite(n) && Math.abs(n) <= MAX_COORDINATE)) {
    throw new RangeError(`${name} must contain three finite coordinates within ±${MAX_COORDINATE}.`);
  }
  return [value[0], value[1], value[2]];
}

function radiance(value: VoxelVector3): MutableVector3 {
  const result = vector(value, "radiance");
  if (result.some((n) => n < 0 || n > MAX_RADIANCE)) {
    throw new RangeError(`radiance components must be in [0, ${MAX_RADIANCE}].`);
  }
  return result;
}

function opacity(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new RangeError("opacity must be finite and in [0, 1].");
  }
  return value;
}

function normalized(value: VoxelVector3, name: string): MutableVector3 {
  const v = vector(value, name);
  const length = Math.hypot(...v);
  if (length < 1e-12) throw new RangeError(`${name} must be nonzero.`);
  return [v[0] / length, v[1] / length, v[2] / length];
}

function indexOf(x: number, y: number, z: number, size: VoxelVector3): number {
  return ((z * size[1] + y) * size[0] + x) * 4;
}

function cross(a: VoxelVector3, b: VoxelVector3): MutableVector3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a: VoxelVector3, b: VoxelVector3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Separating-axis test of a triangle against one axis-aligned cell. */
function overlapsCell(vertices: readonly [VoxelVector3, VoxelVector3, VoxelVector3], center: VoxelVector3, half: VoxelVector3): boolean {
  const v = vertices.map((p) => [p[0] - center[0], p[1] - center[1], p[2] - center[2]] as MutableVector3);
  const edges: MutableVector3[] = [
    [v[1][0] - v[0][0], v[1][1] - v[0][1], v[1][2] - v[0][2]],
    [v[2][0] - v[1][0], v[2][1] - v[1][1], v[2][2] - v[1][2]],
    [v[0][0] - v[2][0], v[0][1] - v[2][1], v[0][2] - v[2][2]]
  ];
  const axes: VoxelVector3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1], cross(edges[0], edges[1])];
  for (const edge of edges) axes.push([0, edge[2], -edge[1]], [-edge[2], 0, edge[0]], [edge[1], -edge[0], 0]);
  for (const axis of axes) {
    const magnitude = Math.hypot(...axis);
    if (magnitude === 0) continue;
    const a = dot(axis, v[0]);
    const b = dot(axis, v[1]);
    const c = dot(axis, v[2]);
    const radius = Math.abs(axis[0]) * half[0] + Math.abs(axis[1]) * half[1] + Math.abs(axis[2]) * half[2];
    // The tolerance is scaled to the projection rather than the world origin.
    const tolerance = 1e-10 * (radius + magnitude);
    if (Math.min(a, b, c) > radius + tolerance || Math.max(a, b, c) < -radius - tolerance) return false;
  }
  return true;
}

/**
 * A box of voxels holding the light that surfaces give off, used to estimate bounced light. Fill it
 * with `collectTriangles` or `updateVoxel`, then query it with `traceCone` for one direction or
 * `sampleIndirect` for a whole hemisphere above a surface. Everything runs on the CPU and is bounded by
 * the quality tier. `dispose()` frees its storage and texture; later calls throw.
 *
 * @example
 * ```ts
 * import { VoxelIndirectLighting } from "@aura3d/engine/lighting";
 *
 * const volume = new VoxelIndirectLighting({ bounds: { min: [-2, 0, -2], max: [2, 4, 2] }, quality: "low", resolution: 8 });
 * // A ceiling that gives off light: one triangle just under the top of the box.
 * volume.collectTriangles([{ vertices: [[-2, 3.9, -2], [2, 3.9, -2], [0, 3.9, 2]], radiance: [4, 4, 4] }]);
 * const up = volume.traceCone({ origin: [0, 0.5, 0], direction: [0, 1, 0] });
 * console.log(up.radiance[0], up.transmittance); // about 0.97 and 0.76: part of the cone reached the ceiling
 * console.log(volume.sampleIndirect([0, 0.5, 0], [0, 1, 0])); // about [0.73, 0.73, 0.73] bounced onto the floor
 * volume.dispose();
 * ```
 */
export class VoxelIndirectLighting {
  readonly quality: VoxelLightingQuality;
  readonly resolution: VoxelVector3;
  readonly bounds: { readonly min: VoxelVector3; readonly max: VoxelVector3 };
  readonly execution: { readonly requestedBackend: VoxelLightingBackend; readonly implementation: "cpu"; readonly fallbackReason: string | null };
  private readonly cellSize: VoxelVector3;
  private readonly limits: TierLimits;
  private readonly diagonal: number;
  private data: Float32Array;
  private levels: Level[] | null = null;
  private disposed = false;
  private version = 0;
  private bricks: PreparedTriangle[][] | null = null;
  private readonly surfaceVisibility: boolean;
  private get visibilityRays(): boolean { return this.surfaceVisibility || this.bricks !== null; }
  private sceneUpdate: VoxelSceneUpdate | null = null;
  private cellIrradiance: Float32Array | null = null;
  get lastSceneUpdate(): VoxelSceneUpdate | null { return this.sceneUpdate; }
  private renderTexture: Texture | null = null;
  private renderLevels: readonly VoxelRenderLevel[] = [];
  private renderVersion = -1;
  private readonly changes = new NativeLightingResourceEvents();

  constructor(options: VoxelLightingOptions) {
    if (!options || !options.bounds) throw new TypeError("voxel bounds are required.");
    const quality = options.quality ?? "medium";
    if (!Object.hasOwn(VOXEL_LIGHTING_LIMITS, quality)) throw new RangeError(`Unknown voxel lighting quality: ${quality}.`);
    const backend = options.backend ?? "cpu";
    if (backend !== "cpu" && backend !== "webgl2" && backend !== "webgpu") throw new RangeError(`Unknown voxel backend: ${backend}.`);
    this.quality = quality;
    this.limits = VOXEL_LIGHTING_LIMITS[quality];
    const min = vector(options.bounds.min, "bounds.min");
    const max = vector(options.bounds.max, "bounds.max");
    if (min.some((n, i) => n >= max[i])) throw new RangeError("Each bounds.max component must exceed bounds.min.");
    const source = options.resolution ?? this.limits.maxResolution;
    const size: MutableVector3 = typeof source === "number" ? [source, source, source] : vector(source, "resolution");
    if (size.some((n) => !Number.isInteger(n) || n < 1 || n > this.limits.maxResolution)) {
      throw new RangeError(`resolution must contain integers between 1 and ${this.limits.maxResolution} for ${quality} quality.`);
    }
    const cells: MutableVector3 = [(max[0] - min[0]) / size[0], (max[1] - min[1]) / size[1], (max[2] - min[2]) / size[2]];
    if (cells.some((n) => !Number.isFinite(n) || n < 1e-9)) throw new RangeError("Each voxel cell must be at least 1e-9 world units wide.");
    this.bounds = Object.freeze({ min: Object.freeze(min), max: Object.freeze(max) });
    this.resolution = Object.freeze(size);
    this.cellSize = cells;
    this.diagonal = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
    this.execution = Object.freeze({ requestedBackend: backend, implementation: "cpu", fallbackReason: backend === "cpu" ? null
      : "GPU voxelization is unavailable; using the bounded CPU volume. A compatible renderer may trace that volume on the GPU." });
    this.data = new Float32Array(size[0] * size[1] * size[2] * 4);
    this.surfaceVisibility = options.surfaceVisibility === true;
  }

  get revision(): number { return this.version; }

  /**
   * Observe committed edits and disposal. The returned function detaches this
   * subscription; it never disposes the volume or its texture. Notifications
   * are ordered even when an observer makes another edit, and observer
   * exceptions do not interrupt other subscribers. A late subscriber receives
   * disposal immediately. A nested edit can advance the resource beyond the
   * revision reported by an earlier event.
   */
  onChange(listener: (change: NativeLightingResourceChange) => void): () => void {
    return this.changes.subscribe(listener);
  }

  /** Replace a single cell; null clears it. Changes invalidate the mip pyramid. */
  updateVoxel(coordinates: VoxelVector3, value: VoxelLightingValue | null): void {
    this.assertLive();
    const pos = vector(coordinates, "voxel index");
    if (pos.some((n, i) => !Number.isInteger(n) || n < 0 || n >= this.resolution[i])) throw new RangeError("voxel index is outside the volume.");
    const color = value ? radiance(value.radiance) : [0, 0, 0] as MutableVector3;
    const alpha = value ? opacity(value.opacity) : 0;
    const i = indexOf(pos[0], pos[1], pos[2], this.resolution);
    this.data.set([color[0] * alpha, color[1] * alpha, color[2] * alpha, alpha], i);
    this.changed();
  }

  /** Per-cell irradiance block for receivers (four floats per base cell, see `VoxelIndirectRenderData.cellIrradiance`). Kept, not copied. */
  setCellIrradiance(rgbn: Float32Array | null): void {
    this.assertLive();
    if (rgbn && (!this.visibilityRays || rgbn.length !== this.data.length)) throw new RangeError("cell irradiance needs four values per cell of a surface-visibility volume.");
    this.cellIrradiance = rgbn;
    this.version += 1;
    this.changes.emit(this.version);
  }

  /**
   * Replace many cells in one revision: `cells` holds flat base-level cell indices (x-fastest) and `rgba`
   * four floats per entry (linear radiance, opacity; radiance is premultiplied here). Every value is validated
   * before any cell changes. Listeners are notified once.
   */
  setVoxels(cells: ArrayLike<number>, rgba: ArrayLike<number>): void {
    this.assertLive();
    const total = this.resolution[0] * this.resolution[1] * this.resolution[2];
    if (rgba.length !== cells.length * 4) throw new RangeError("setVoxels needs four values per cell.");
    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i]!;
      if (!Number.isInteger(cell) || cell < 0 || cell >= total) throw new RangeError("voxel index is outside the volume.");
      const alpha = rgba[i * 4 + 3]!;
      if (!(alpha >= 0 && alpha <= 1)) throw new RangeError("opacity must be finite and in [0, 1].");
      for (let c = 0; c < 3; c += 1) {
        const v = rgba[i * 4 + c]!;
        if (!(v >= 0 && v <= MAX_RADIANCE)) throw new RangeError(`radiance components must be in [0, ${MAX_RADIANCE}].`);
      }
    }
    for (let i = 0; i < cells.length; i += 1) {
      const o = cells[i]! * 4, alpha = rgba[i * 4 + 3]!;
      this.data[o] = rgba[i * 4]! * alpha; this.data[o + 1] = rgba[i * 4 + 1]! * alpha; this.data[o + 2] = rgba[i * 4 + 2]! * alpha; this.data[o + 3] = alpha;
    }
    if (cells.length > 0) this.changed();
  }

  /**
   * Voxelize surface triangles using a triangle/cell separating-axis test.
   * Existing cell values are front-to-back composited unless `replace` clears
   * the volume first. Work is validated before the existing volume is changed.
   */
  collectTriangles(triangles: readonly VoxelSurfaceTriangle[], options: { readonly replace?: boolean } = {}): { readonly triangles: number; readonly voxelWrites: number } {
    this.assertLive();
    if (!options || (options.replace !== undefined && typeof options.replace !== "boolean")) throw new TypeError("replace must be a boolean.");
    const prepared = this.prepare(triangles);
    if (options.replace) this.data.fill(0);
    const writes = this.rasterize(prepared);
    if (options.replace || writes > 0) this.changed();
    return { triangles: prepared.length, voxelWrites: writes };
  }

  /** Replace volume contents with the current scene, replaying only changed 4³ bricks.
   * Ordered, copied triangle lists detect in-place edits, removals and changes in compositing order.
   * All input and work limits are checked before clearing any previous radiance. */
  collectScene(source: VoxelSceneSource): VoxelSceneUpdate {
    this.assertLive();
    const start = performance.now();
    const triangles: VoxelSurfaceTriangle[] = [];
    source.scene.update();
    source.scene.root.traverseVisible(node => {
      const draw = node.renderable;
      if (!draw) return;
      const surface = source.surface(draw.material, node);
      if (surface === null) return;
      if (draw.skinning || draw.instanceTransforms || draw.morphWeights.some(weight => weight !== 0)) {
        throw new RangeError("Scene voxelization requires rigid, uninstanced meshes");
      }
      const { positions, indices } = source.geometry(draw.geometry, node);
      const count = positions.length / 3;
      const length = indices?.length ?? count;
      if (!Number.isSafeInteger(count) || count < 3 || !Number.isSafeInteger(length) || length < 3 || length % 3 ||
          triangles.length + length / 3 > this.limits.maxTriangles) throw new RangeError("Invalid or oversized voxel geometry");
      const world = toMathMat4(node.transform.worldMatrix);
      function vertex(i: number): VoxelVector3 {
        const index = indices ? indices[i] : i;
        if (!Number.isInteger(index) || index < 0 || index >= count) throw new RangeError("Invalid voxel geometry index");
        return world.transformPoint(Vector3.fromArray(positions, index * 3)).toArray();
      }
      for (let i = 0; i < length; i += 3) {
        triangles.push({ vertices: [vertex(i), vertex(i+1), vertex(i+2)], radiance: surface.radiance, opacity: surface.opacity });
      }
    });
    const prepared = this.prepare(triangles);
    const [nx, ny, nz] = this.resolution.map(n => Math.ceil(n / BRICK));
    const bins = Array.from({ length: nx * ny * nz }, (): PreparedTriangle[] => []);
    for (const t of prepared) {
      const [x0, y0, z0] = t.first.map(n => Math.floor(n / BRICK));
      const [x1, y1, z1] = t.last.map(n => Math.floor(n / BRICK));
      for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        bins[(z * ny + y) * nx + x].push(t);
      }
    }
    let dirtyBricks = 0, voxelWrites = 0;
    for (let i = 0; i < bins.length; i++) {
      if (this.bricks && sameBrick(this.bricks[i], bins[i])) continue;
      dirtyBricks++;
      const first: VoxelVector3 = [(i % nx) * BRICK, (Math.floor(i / nx) % ny) * BRICK, Math.floor(i / (nx * ny)) * BRICK];
      const last = first.map((n, axis) => Math.min(n + BRICK, this.resolution[axis]) - 1);
      for (let z = first[2]; z <= last[2]; z++) for (let y = first[1]; y <= last[1]; y++) {
        this.data.fill(0, indexOf(first[0], y, z, this.resolution), indexOf(last[0]+1, y, z, this.resolution));
      }
      voxelWrites += this.rasterize(bins[i], first, last);
      // A rendered volume already has a pyramid. Repair only ancestors of this brick.
      if (this.levels) for (let level = 1; level < this.levels.length; level++) {
        const target = this.levels[level];
        this.filterRegion(this.levels[level - 1], target,
          first.map(n => Math.floor(n / target.scale)), last.map(n => Math.floor(n / target.scale)));
      }
    }
    this.bricks = bins;
    const report = Object.freeze({ triangles: prepared.length, dirtyBricks, totalBricks: bins.length,
      voxelWrites, baseBytes: this.data.byteLength,
      volumeBytes: (this.levels?.reduce((sum, level) => sum + level.rgba.byteLength, 0) ?? this.data.byteLength)
        + (this.renderTexture && !this.renderTexture.disposed ? this.renderTexture.width * this.renderTexture.height * 16 : 0),
      updateMs: performance.now() - start });
    this.sceneUpdate = report;
    if (dirtyBricks) this.changed(true);
    return report;
  }

  private prepare(triangles: readonly VoxelSurfaceTriangle[]): PreparedTriangle[] {
    if (!Array.isArray(triangles) || triangles.length > this.limits.maxTriangles) throw new RangeError(`At most ${this.limits.maxTriangles} triangles are allowed per collection.`);
    const prepared: PreparedTriangle[] = [];
    let candidateCells = 0;
    for (const triangle of triangles) {
      if (!triangle || !Array.isArray(triangle.vertices) || triangle.vertices.length !== 3) throw new TypeError("Each triangle needs exactly three vertices.");
      const vertices = [vector(triangle.vertices[0], "triangle vertex"), vector(triangle.vertices[1], "triangle vertex"), vector(triangle.vertices[2], "triangle vertex")] as const;
      const color = radiance(triangle.radiance);
      const alpha = opacity(triangle.opacity ?? 1);
      const a: MutableVector3 = [vertices[1][0] - vertices[0][0], vertices[1][1] - vertices[0][1], vertices[1][2] - vertices[0][2]];
      const b: MutableVector3 = [vertices[2][0] - vertices[0][0], vertices[2][1] - vertices[0][1], vertices[2][2] - vertices[0][2]];
      const area = Math.hypot(...cross(a, b));
      if (area <= 1e-18) throw new RangeError("Degenerate triangles cannot be voxelized.");
      const first: MutableVector3 = [0, 0, 0];
      const last: MutableVector3 = [0, 0, 0];
      let overlaps = true;
      for (let axis = 0; axis < 3; axis += 1) {
        const lo = Math.min(vertices[0][axis], vertices[1][axis], vertices[2][axis]);
        const hi = Math.max(vertices[0][axis], vertices[1][axis], vertices[2][axis]);
        if (hi < this.bounds.min[axis] || lo > this.bounds.max[axis]) { overlaps = false; break; }
        first[axis] = Math.max(0, Math.min(this.resolution[axis] - 1, Math.floor((lo - this.bounds.min[axis]) / this.cellSize[axis] - 1e-9)));
        last[axis] = Math.max(0, Math.min(this.resolution[axis] - 1, Math.floor((hi - this.bounds.min[axis]) / this.cellSize[axis] + 1e-9)));
      }
      if (!overlaps || alpha === 0) continue;
      candidateCells += (last[0] - first[0] + 1) * (last[1] - first[1] + 1) * (last[2] - first[2] + 1);
      if (candidateCells > this.limits.maxCandidateCells) throw new RangeError(`Voxel collection exceeds the ${this.limits.maxCandidateCells} candidate-cell limit.`);
      prepared.push({ vertices, radiance: color, opacity: alpha, first, last });
    }
    return prepared;
  }

  private rasterize(prepared: PreparedTriangle[], first = [0, 0, 0] as VoxelVector3, last: readonly number[] = this.resolution): number {
    let writes = 0;
    const half: VoxelVector3 = [this.cellSize[0] / 2, this.cellSize[1] / 2, this.cellSize[2] / 2];
    for (const triangle of prepared) {
      for (let z = Math.max(first[2], triangle.first[2]); z <= Math.min(last[2], triangle.last[2]); z += 1) {
        for (let y = Math.max(first[1], triangle.first[1]); y <= Math.min(last[1], triangle.last[1]); y += 1) {
          for (let x = Math.max(first[0], triangle.first[0]); x <= Math.min(last[0], triangle.last[0]); x += 1) {
            const center: VoxelVector3 = [this.bounds.min[0] + (x + 0.5) * this.cellSize[0], this.bounds.min[1] + (y + 0.5) * this.cellSize[1], this.bounds.min[2] + (z + 0.5) * this.cellSize[2]];
            if (!overlapsCell(triangle.vertices, center, half)) continue;
            const i = indexOf(x, y, z, this.resolution);
            const remaining = 1 - this.data[i + 3];
            for (let channel = 0; channel < 3; channel += 1) this.data[i + channel] += remaining * triangle.opacity * triangle.radiance[channel];
            this.data[i + 3] += remaining * triangle.opacity;
            writes += 1;
          }
        }
      }
    }
    return writes;
  }

  clear(): void {
    this.assertLive();
    this.data.fill(0);
    this.changed();
  }

  /** Tracing limits the shaders read with this volume (also used by GPU-produced copies of it). */
  get tracingLimits(): { readonly sceneVisibility: boolean; readonly maxConeSteps: number; readonly hemisphereCones: number } {
    return { sceneVisibility: this.visibilityRays, maxConeSteps: this.limits.maxConeSteps, hemisphereCones: this.limits.hemisphereCones };
  }

  /** Return a caller-owned immutable-by-convention copy for upload or inspection. */
  snapshot(): VoxelVolumeSnapshot {
    this.assertLive();
    return { bounds: this.bounds, resolution: this.resolution, revision: this.version, rgba: this.data.slice() };
  }

  /** Synchronize the complete filtered pyramid for an explicit renderer consumer. */
  renderData(): VoxelIndirectRenderData {
    this.assertLive();
    if (!this.renderTexture || this.renderTexture.disposed || this.renderVersion !== this.version) {
      const levels = this.getLevels();
      const metadata: VoxelRenderLevel[] = [];
      let texels = 0;
      for (const level of levels) {
        metadata.push(Object.freeze({ dimensions: Object.freeze([...level.dimensions]) as VoxelVector3, scale: level.scale, offset: texels }));
        texels += level.rgba.length / 4;
      }
      const irradianceOffset = texels;
      if (this.cellIrradiance) texels += this.cellIrradiance.length / 4;
      const width = Math.min(1024, this.data.length / 4);
      const height = Math.ceil(texels / width);
      const packed = new Float32Array(width * height * 4);
      for (let level = 0; level < levels.length; level += 1) packed.set(levels[level].rgba, metadata[level].offset * 4);
      if (this.cellIrradiance) packed.set(this.cellIrradiance, irradianceOffset * 4);
      if (this.renderTexture && !this.renderTexture.disposed && this.renderTexture.height !== height) this.renderTexture.dispose();
      if (!this.renderTexture || this.renderTexture.disposed) {
        this.renderTexture = new Texture({ width, height, format: "rgba32f", colorSpace: "linear", data: packed, dynamic: true,
          generateMipmaps: false, label: "voxel-indirect-lighting" });
      } else {
        this.renderTexture.updateMip(0, packed);
      }
      this.renderLevels = Object.freeze(metadata);
      this.renderVersion = this.version;
    }
    return { texture: this.renderTexture, bounds: this.bounds, resolution: this.resolution, levels: this.renderLevels,
      sceneVisibility: this.visibilityRays, ...(this.cellIrradiance ? { cellIrradiance: true } : {}), maxConeSteps: this.limits.maxConeSteps, hemisphereCones: this.limits.hemisphereCones, revision: this.renderVersion };
  }

  /** Trilinearly sample the unfiltered base volume at a world-space location. */
  sampleVoxel(position: VoxelVector3): VoxelLightingValue {
    this.assertLive();
    const rgba = this.sampleLevel({ dimensions: this.resolution, scale: 1, rgba: this.data }, vector(position, "position"));
    const alpha = rgba[3];
    return { radiance: alpha > 0 ? [rgba[0] / alpha, rgba[1] / alpha, rgba[2] / alpha] : [0, 0, 0], opacity: alpha };
  }

  /** Trace one bounded cone using filtered premultiplied radiance and coverage. */
  traceCone(options: VoxelConeTraceOptions): VoxelConeTraceResult {
    this.assertLive();
    if (!options) throw new TypeError("cone options are required.");
    const origin = vector(options.origin, "cone origin");
    const direction = normalized(options.direction, "cone direction");
    const halfAngle = options.halfAngle ?? Math.PI / 6;
    if (!Number.isFinite(halfAngle) || halfAngle < 0 || halfAngle >= Math.PI / 2) throw new RangeError("halfAngle must be in [0, π/2).");
    const maximum = options.maxDistance ?? this.diagonal;
    const start = options.startDistance ?? Math.min(maximum, Math.min(...this.cellSize) * 0.5);
    if (!Number.isFinite(maximum) || maximum <= 0 || maximum > this.diagonal * 4) throw new RangeError("maxDistance must be positive and no more than four volume diagonals.");
    if (!Number.isFinite(start) || start < 0 || start > maximum) throw new RangeError("startDistance must be between zero and maxDistance.");
    // Spatial filtering across depth mixes bright and opaque surfaces before visibility
    // is known. For scene volumes integrate three independent visibility rays per cone.
    if (this.visibilityRays && halfAngle > 0) {
      const side = normalized(cross(Math.abs(direction[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], direction), "cone tangent");
      const rays = [0, -1, 1].map(sign => {
        const spread = sign * Math.tan(halfAngle * 0.5);
        return this.traceCone({ ...options, halfAngle: 0, direction: [
          direction[0] + spread * side[0], direction[1] + spread * side[1], direction[2] + spread * side[2]
        ] });
      });
      const average = (a: number, b: number, c: number) => (2*a + b + c) / 4;
      const [a, b, c] = rays;
      const channel = (i: number) => average(a.radiance[i], b.radiance[i], c.radiance[i]);
      return { radiance: [channel(0), channel(1), channel(2)],
        transmittance: average(a.transmittance, b.transmittance, c.transmittance),
        samples: a.samples + b.samples + c.samples, truncated: rays.some(ray => ray.truncated) };
    }
    let enter = start;
    let exit = maximum;
    for (let axis = 0; axis < 3; axis += 1) {
      if (Math.abs(direction[axis]) < 1e-12) {
        if (origin[axis] < this.bounds.min[axis] || origin[axis] > this.bounds.max[axis]) return { radiance: [0, 0, 0], transmittance: 1, samples: 0, truncated: false };
        continue;
      }
      const d0 = (this.bounds.min[axis] - origin[axis]) / direction[axis];
      const d1 = (this.bounds.max[axis] - origin[axis]) / direction[axis];
      enter = Math.max(enter, Math.min(d0, d1));
      exit = Math.min(exit, Math.max(d0, d1));
    }
    if (enter > exit) return { radiance: [0, 0, 0], transmittance: 1, samples: 0, truncated: false };
    const levels = this.visibilityRays ? [] : this.getLevels();
    // A world-space step must advance at most one cell along the ray even
    // when the grid has different cell sizes along its axes.
    const base = 1 / Math.hypot(direction[0] / this.cellSize[0], direction[1] / this.cellSize[1], direction[2] / this.cellSize[2]);
    let distance = enter;
    let transmittance = 1;
    let count = 0;
    const result: MutableVector3 = [0, 0, 0];
    let lastCell = -1;
    while (distance <= exit && count < this.limits.maxConeSteps && transmittance > 1e-4) {
      if (this.visibilityRays) {
        const cell = (axis: number) => Math.min(this.resolution[axis] - 1, Math.max(0,
          Math.floor((origin[axis] + direction[axis] * distance - this.bounds.min[axis]) / this.cellSize[axis])));
        const i = indexOf(cell(0), cell(1), cell(2), this.resolution);
        if (lastCell !== i) {
          for (let c = 0; c < 3; c++) result[c] += transmittance * this.data[i + c];
          transmittance *= 1 - this.data[i + 3];
          lastCell = i;
        }
        count++;
        distance += base;
        continue;
      }
      const diameter = Math.max(base, 2 * distance * Math.tan(halfAngle));
      const lod = Math.min(levels.length - 1, Math.max(0, Math.log2(diameter / base)));
      const low = Math.floor(lod);
      const high = Math.min(levels.length - 1, low + 1);
      const fraction = lod - low;
      const point: VoxelVector3 = [origin[0] + direction[0] * distance, origin[1] + direction[1] * distance, origin[2] + direction[2] * distance];
      const a = this.sampleLevel(levels[low], point);
      const b = high === low ? a : this.sampleLevel(levels[high], point);
      const alpha = a[3] + (b[3] - a[3]) * fraction;
      for (let channel = 0; channel < 3; channel += 1) result[channel] += transmittance * (a[channel] + (b[channel] - a[channel]) * fraction);
      transmittance *= 1 - alpha;
      count += 1;
      distance += Math.max(base, diameter * 0.5);
    }
    return { radiance: result, transmittance, samples: count, truncated: distance <= exit && transmittance > 1e-4 };
  }

  /** Approximate Lambertian outgoing radiance for unit albedo by hemisphere cones. */
  sampleIndirect(position: VoxelVector3, normal: VoxelVector3, maxDistance?: number): VoxelVector3 {
    this.assertLive();
    const n = normalized(normal, "surface normal");
    const tangent = normalized(cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n), "tangent");
    const bitangent = cross(n, tangent);
    // Start outside the receiver's own voxel, even on an exact cell boundary.
    let origin = position;
    if (this.visibilityRays) {
      const cell = position.map((v, i) => Math.floor((v - this.bounds.min[i]) / this.cellSize[i]));
      if (cell.every((v, i) => v >= 0 && v < this.resolution[i]) && this.data[indexOf(cell[0], cell[1], cell[2], this.resolution) + 3]) {
        const bias = 1 / Math.max(...n.map((v, i) => Math.abs(v / this.cellSize[i])));
        origin = [position[0] + n[0]*bias, position[1] + n[1]*bias, position[2] + n[2]*bias];
      }
    }
    const count = this.limits.hemisphereCones;
    const result: MutableVector3 = [0, 0, 0];
    let weightSum = 0;
    for (let i = 0; i < count; i += 1) {
      const ring = i === 0 ? 0 : Math.SQRT1_2;
      const weight = i === 0 ? 1 : Math.SQRT1_2;
      const azimuth = 2 * Math.PI * (i - 1) / Math.max(1, count - 1);
      const u = Math.cos(azimuth) * ring;
      const v = Math.sin(azimuth) * ring;
      const direction: VoxelVector3 = [n[0] * weight + tangent[0] * u + bitangent[0] * v, n[1] * weight + tangent[1] * u + bitangent[1] * v, n[2] * weight + tangent[2] * u + bitangent[2] * v];
      const sampled = this.traceCone({ origin, direction, maxDistance, halfAngle: count === 1 ? Math.PI / 4 : Math.PI / 6 });
      for (let channel = 0; channel < 3; channel += 1) result[channel] += sampled.radiance[channel] * weight;
      weightSum += weight;
    }
    return [result[0] / weightSum, result[1] / weightSum, result[2] / weightSum];
  }

  /** Frees this volume's owned storage; snapshots already returned remain valid. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.bricks = null;
    this.sceneUpdate = null;
    this.renderTexture?.dispose();
    this.renderTexture = null;
    this.renderLevels = [];
    this.data = new Float32Array(0);
    this.levels = null;
    this.changes.emit(this.version, true);
  }

  private assertLive(): void { if (this.disposed) throw new Error("Voxel indirect lighting volume has been disposed."); }
  private changed(scene = false): void {
    if (!scene) { this.bricks = null; this.sceneUpdate = null; this.levels = null; }
    this.version += 1;
    this.changes.emit(this.version);
  }

  private getLevels(): Level[] {
    if (this.levels) return this.levels;
    const levels: Level[] = [{ dimensions: this.resolution, scale: 1, rgba: this.data }];
    let previous = levels[0];
    while (previous.dimensions.some((n) => n > 1)) {
      const dims: VoxelVector3 = [Math.ceil(previous.dimensions[0] / 2), Math.ceil(previous.dimensions[1] / 2), Math.ceil(previous.dimensions[2] / 2)];
      const data = new Float32Array(dims[0] * dims[1] * dims[2] * 4);
      const target = { dimensions: dims, scale: previous.scale * 2, rgba: data };
      this.filterRegion(previous, target, [0, 0, 0], dims.map(n => n - 1));
      previous = target;
      levels.push(previous);
    }
    this.levels = levels;
    return levels;
  }

  private filterRegion(previous: Level, target: Level, first: readonly number[], last: readonly number[]): void {
    const { dimensions: dims, rgba: data } = target;
    for (let z = first[2]; z <= last[2]; z++) for (let y = first[1]; y <= last[1]; y++) for (let x = first[0]; x <= last[0]; x++) {
      const dest = indexOf(x, y, z, dims);
      data.fill(0, dest, dest + 4);
      let cells = 0;
      for (let dz = 0; dz < 2; dz += 1) for (let dy = 0; dy < 2; dy += 1) for (let dx = 0; dx < 2; dx += 1) {
        const sx = x * 2 + dx; const sy = y * 2 + dy; const sz = z * 2 + dz;
        if (sx >= previous.dimensions[0] || sy >= previous.dimensions[1] || sz >= previous.dimensions[2]) continue;
        const source = indexOf(sx, sy, sz, previous.dimensions);
        // An odd-sized edge cell covers fewer base cells. Weighting by its
        // actual footprint preserves the volume average at every level.
        const weight = Math.min(previous.scale, this.resolution[0] - sx * previous.scale)
          * Math.min(previous.scale, this.resolution[1] - sy * previous.scale)
          * Math.min(previous.scale, this.resolution[2] - sz * previous.scale);
        for (let channel = 0; channel < 4; channel += 1) data[dest + channel] += previous.rgba[source + channel] * weight;
        cells += weight;
      }
      for (let channel = 0; channel < 4; channel += 1) data[dest + channel] /= cells;
    }
  }

  private sampleLevel(level: Level, position: VoxelVector3): [number, number, number, number] {
    if (position.some((n, axis) => n < this.bounds.min[axis] || n > this.bounds.max[axis])) return [0, 0, 0, 0];
    const lower: MutableVector3 = [0, 0, 0];
    const upper: MutableVector3 = [0, 0, 0];
    const fraction: MutableVector3 = [0, 0, 0];
    for (let axis = 0; axis < 3; axis += 1) {
      const p = (position[axis] - this.bounds.min[axis]) / (this.bounds.max[axis] - this.bounds.min[axis]) * this.resolution[axis];
      const last = level.dimensions[axis] - 1;
      const center = (i: number): number => (i * level.scale + Math.min((i + 1) * level.scale, this.resolution[axis])) / 2;
      if (last === 0 || p <= center(0)) {
        lower[axis] = upper[axis] = 0;
        fraction[axis] = 0;
      } else if (p >= center(last)) {
        lower[axis] = upper[axis] = last;
        fraction[axis] = 0;
      } else {
        const raw = Math.min(last - 1, Math.max(0, Math.floor(p / level.scale - 0.5)));
        lower[axis] = raw;
        upper[axis] = raw + 1;
        fraction[axis] = (p - center(raw)) / (center(raw + 1) - center(raw));
      }
    }
    const out: [number, number, number, number] = [0, 0, 0, 0];
    for (let z = 0; z < 2; z += 1) for (let y = 0; y < 2; y += 1) for (let x = 0; x < 2; x += 1) {
      const weight = (x ? fraction[0] : 1 - fraction[0]) * (y ? fraction[1] : 1 - fraction[1]) * (z ? fraction[2] : 1 - fraction[2]);
      const i = indexOf(x ? upper[0] : lower[0], y ? upper[1] : lower[1], z ? upper[2] : lower[2], level.dimensions);
      for (let channel = 0; channel < 4; channel += 1) out[channel] += level.rgba[i + channel] * weight;
    }
    return out;
  }
}

/**
 * Create a voxel volume for bounced light. Same as `new VoxelIndirectLighting(options)`: it throws a
 * `RangeError` for bounds, a quality or a resolution outside the limits. The caller owns the volume and
 * must `dispose()` it.
 *
 * @example
 * ```ts
 * import { createVoxelIndirectLighting } from "@aura3d/engine/lighting";
 *
 * const volume = createVoxelIndirectLighting({ bounds: { min: [0, 0, 0], max: [8, 4, 8] }, quality: "medium" });
 * console.log(volume.resolution); // [32, 32, 32], the medium tier's maximum
 * volume.updateVoxel([16, 31, 16], { radiance: [5, 5, 5], opacity: 1 }); // one bright cell at the top
 * console.log(volume.revision); // 1
 * ```
 */
export function createVoxelIndirectLighting(options: VoxelLightingOptions): VoxelIndirectLighting {
  return new VoxelIndirectLighting(options);
}
