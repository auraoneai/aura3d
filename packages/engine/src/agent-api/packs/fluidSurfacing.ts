/**
 * Fluid surfacing builders: `physics.fluidSurface` (a particle fluid drawn as a liquid mesh) and `physics.whitewater`
 * (spray, foam and bubbles for a particle fluid).
 *
 * The surface follows Yu & Turk 2013 and the whitewater Ihmsen et al. 2012; both solvers live in `@aura3d/physics`
 * (written after `anomalyco/bloodshot`, MIT). This file joins them to `extractMarchingCubesMesh` from
 * `@aura3d/rendering`, which the physics package must not import, and to the app loop.
 *
 * Reached only through `nodes/physicsExtensions.ts`, so an app that does not use these builders does not load them.
 */

import {
  ParticleSurfaceField,
  PbfFluidSolver,
  WhitewaterSolver,
  type ParticleSurfaceOptions,
  type PbfBounds,
  type PbfStepMetrics,
  type WhitewaterOptions,
  type WhitewaterStepMetrics
} from "@aura3d/physics/solverless";
import { extractMarchingCubesMesh } from "@aura3d/rendering/world";
import { defineAuraDynamicGeometry } from "../RootGeometry.js";
import { auraColorToHex } from "../color.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import { pointStream, pointStreamOf } from "../nodes/pointStream.js";
import { primitive } from "../nodes/primitives.js";
import { markStudioMaterial } from "../nodes/studioMaterial.js";
import {
  MeshSimDriver,
  SimDriverBase,
  attachSimDriver,
  collidePointSet,
  defaultSimRuntimeId,
  hexToLinear,
  type AuraSimColliderWorld,
  type AuraSimCollisionStats,
  type AuraSimDriveOptions,
  type AuraSimFrameContext,
  type MeshFrame,
  type SimTransform
} from "../physics/simDrivers.js";
import type {
  AuraColor,
  AuraMaterialSpec,
  AuraPointsNode,
  AuraPrimitiveNode,
  AuraRuntimeNodeHandle,
  AuraVec3
} from "../nodes/types.js";

/* ========================================================================= */
/* 1. physicsFluidSurface                                                    */
/* ========================================================================= */

/** Options for `physics.fluidSurface`. */
export interface PhysicsFluidSurfaceOptions extends AuraSimDriveOptions {
  readonly maxParticles?: number;
  /**
   * Container walls in the node's local space (default 2 x 2 x 2 units, from `[-1, 0, -1]` to `[1, 2, 1]`). The surface grid
   * is fixed to them, so tight bounds give finer detail.
   */
  readonly bounds?: PbfBounds;
  readonly viscosity?: number;
  /**
   * Interaction radius of the solver (default `0.22`, sized for 1,024 particles in the default bounds). `emitBlock` spaces
   * particles 0.55 times this apart. Scale it with `bounds`: a settled layer thinner than the radius has too few neighbours
   * per particle for a smooth surface. The surface has its own radius (`surface.smoothingRadius`).
   */
  readonly smoothingRadius?: number;
  readonly restDensity?: number;
  readonly gravity?: AuraVec3;
  /** Surface reconstruction settings. `smoothingRadius` defaults to twice the default `emitBlock` spacing, `resolution` to `32`. */
  readonly surface?: ParticleSurfaceOptions;
  /** Most mesh rebuilds per second of app time (default `30`). The solver still steps every frame. */
  readonly maxUpdatesPerSecond?: number;
  /**
   * Replaces the default clear-water material. Like `material.studioGlass`, the default binds the softbox environment in a
   * scene that declares none, because clear water has nothing else to reflect or refract.
   */
  readonly material?: AuraMaterialSpec;
  readonly name?: string;
  readonly position?: AuraVec3;
}

/**
 * Default container, solver radius and grid. The solver's own defaults (8 x 6 x 8 units, radius 0.36) suit loose points: there
 * 1,024 particles settle into a layer one particle deep, which has no smooth surface. Here they settle about 0.3 units deep.
 */
const DEFAULT_BOUNDS: PbfBounds = { min: [-1, 0, -1], max: [1, 2, 1] };
const DEFAULT_SMOOTHING_RADIUS = 0.22;
const DEFAULT_RESOLUTION = 32;
/** `PbfFluidSolver.emitBlock` spacing in units of its smoothing radius. */
const PBF_SPACING = 0.55;
/** A surface is rebuilt only when a particle moved this far, in grid cells, since the last rebuild. */
const REST_TOLERANCE_CELLS = 0.02;

/** Edge length in cells of the blocks handed to the polygonizer. */
const BLOCK_CELLS = 6;

interface SurfaceMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
}

/** Whether the block starting at grid point (x0, y0, z0) has grid points on both sides of the surface. */
function blockHasSurface(field: ParticleSurfaceField, x0: number, y0: number, z0: number): boolean {
  const { values, resolution } = field;
  const stride = resolution + 1;
  const x1 = Math.min(resolution, x0 + BLOCK_CELLS), y1 = Math.min(resolution, y0 + BLOCK_CELLS), z1 = Math.min(resolution, z0 + BLOCK_CELLS);
  const inside = values[(z0 * stride + y0) * stride + x0]! < 0;
  for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) {
    const row = (z * stride + y) * stride;
    for (let x = x0; x <= x1; x++) if (values[row + x]! < 0 !== inside) return true;
  }
  return false;
}

/**
 * The field's surface as one welded mesh, or `undefined` when there is no liquid. A liquid fills a small part of its grid,
 * so `extractMarchingCubesMesh` runs only on the blocks the surface crosses. Blocks are extracted in grid coordinates, where
 * a vertex shared by two blocks has the same coordinates in both, and those vertices are merged by grid edge.
 */
function extractFluidMesh(field: ParticleSurfaceField): SurfaceMesh | undefined {
  const { resolution, bounds } = field;
  const cell = (bounds.max[0] - bounds.min[0]) / resolution;
  const stride = resolution + 1;
  const blocks: { readonly mesh: SurfaceMesh; readonly remap: Uint32Array }[] = [];
  const shared = new Map<number, number>();
  let vertexCount = 0, indexCount = 0;
  for (let z0 = 0; z0 < resolution; z0 += BLOCK_CELLS) for (let y0 = 0; y0 < resolution; y0 += BLOCK_CELLS) for (let x0 = 0; x0 < resolution; x0 += BLOCK_CELLS) {
    if (!blockHasSurface(field, x0, y0, z0)) continue;
    // A last block that overhangs the grid reads the empty outer layer there and adds nothing.
    const mesh = extractMarchingCubesMesh(field.sampleGrid, {
      resolution: BLOCK_CELLS,
      bounds: { min: [x0, y0, z0], max: [x0 + BLOCK_CELLS, y0 + BLOCK_CELLS, z0 + BLOCK_CELLS] },
      isoLevel: 0
    });
    const remap = new Uint32Array(mesh.vertexCount);
    for (let i = 0; i < mesh.vertexCount; i++) {
      const x = mesh.positions[i * 3]!, y = mesh.positions[i * 3 + 1]!, z = mesh.positions[i * 3 + 2]!;
      if (x % BLOCK_CELLS !== 0 && y % BLOCK_CELLS !== 0 && z % BLOCK_CELLS !== 0) {
        remap[i] = vertexCount++;
        continue;
      }
      // Each vertex lies on a grid edge: two integer coordinates, and a fraction along the third (none at a corner).
      const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
      const key = ((iz * stride + iy) * stride + ix) * 4 + (x !== ix ? 1 : y !== iy ? 2 : z !== iz ? 3 : 0);
      const known = shared.get(key);
      if (known !== undefined) remap[i] = known;
      else {
        shared.set(key, vertexCount);
        remap[i] = vertexCount++;
      }
    }
    blocks.push({ mesh, remap });
    indexCount += mesh.indices.length;
  }

  const positions = new Float32Array(vertexCount * 3), normals = new Float32Array(vertexCount * 3), uvs = new Float32Array(vertexCount * 2);
  const indices = new Uint32Array(indexCount);
  let written = 0;
  for (const { mesh, remap } of blocks) {
    for (let i = 0; i < remap.length; i++) {
      const v = remap[i]!;
      for (let a = 0; a < 3; a++) {
        positions[v * 3 + a] = bounds.min[a]! + mesh.positions[i * 3 + a]! * cell;
        normals[v * 3 + a] = mesh.normals[i * 3 + a]!;
      }
      uvs[v * 2] = mesh.uvs[i * 2]!;
      uvs[v * 2 + 1] = mesh.uvs[i * 2 + 1]!;
    }
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const a = remap[mesh.indices[t]!]!, b = remap[mesh.indices[t + 1]!]!, c = remap[mesh.indices[t + 2]!]!;
      if (a === b || b === c || c === a) continue;
      indices[written++] = a;
      indices[written++] = b;
      indices[written++] = c;
    }
  }
  return written === 0 ? undefined : { positions, normals, uvs, indices: written === indexCount ? indices : indices.slice(0, written) };
}

/** A separate piece of liquid with at most this many triangles is a drop or a few: too coarse on the grid to look round. */
const DROPLET_MAX_TRIANGLES = 260;
/** Times a small piece may be split; a drop one grid cell in radius (about 30 triangles) needs both. */
const DROPLET_SPLITS = 2;
const EDGE_KEY = 2 ** 26;

/**
 * Rounds the small separate pieces of the mesh: every triangle of such a piece is split into four and its vertices are moved
 * onto the field evaluated from the kernels. Whole pieces are split, so the mesh stays closed, and the choice depends only on
 * a piece's triangles, so a drop that moves without crossing a grid point keeps its topology. A larger body is not changed.
 */
function roundDroplets(mesh: SurfaceMesh, field: ParticleSurfaceField, splits = DROPLET_SPLITS): SurfaceMesh {
  if (splits === 0) return mesh;
  const { indices } = mesh;
  const vertexCount = mesh.positions.length / 3;
  // Pieces: union-find over the triangles' vertices.
  const parent = new Uint32Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) parent[i] = i;
  const find = (vertex: number): number => {
    let root = vertex;
    while (parent[root]! !== root) { parent[root] = parent[parent[root]!]!; root = parent[root]!; }
    return root;
  };
  for (let t = 0; t < indices.length; t += 3) {
    const a = find(indices[t]!);
    parent[find(indices[t + 1]!)] = a;
    parent[find(indices[t + 2]!)] = a;
  }
  const triangles = new Uint32Array(vertexCount);
  for (let t = 0; t < indices.length; t += 3) { const root = find(indices[t]!); triangles[root] = triangles[root]! + 1; }
  let split = 0;
  for (let i = 0; i < vertexCount; i++) if (triangles[i]! <= DROPLET_MAX_TRIANGLES) split += triangles[i]!;
  if (split === 0) return mesh;

  // Each edge of a split triangle gains one vertex; shared edges leave the arrays part empty until the final slice.
  const capacity = vertexCount + 3 * split;
  const positions = new Float32Array(capacity * 3), normals = new Float32Array(capacity * 3), uvs = new Float32Array(capacity * 2);
  positions.set(mesh.positions);
  normals.set(mesh.normals);
  uvs.set(mesh.uvs);
  const { bounds, gradient } = field;
  const maxMove = (0.5 * (bounds.max[0] - bounds.min[0])) / field.resolution;

  /** Move a vertex onto the surface with a few bounded Newton steps and take its normal there. */
  const project = (vertex: number): void => {
    const o = vertex * 3;
    for (let step = 0; step < 4; step++) {
      const value = field.evaluate(positions[o]!, positions[o + 1]!, positions[o + 2]!);
      const slope = Math.hypot(gradient[0]!, gradient[1]!, gradient[2]!);
      // Halfway between two joined drops the field can be flat: keep what the grid gave.
      if (slope * maxMove < 1e-3) break;
      for (let a = 0; a < 3; a++) normals[o + a] = gradient[a]! / slope;
      if (Math.abs(value) < 1e-4) break;
      const move = Math.min(maxMove, Math.max(-maxMove, -value / slope)) / slope;
      for (let a = 0; a < 3; a++) positions[o + a] = Math.min(bounds.max[a]!, Math.max(bounds.min[a]!, positions[o + a]! + gradient[a]! * move));
    }
    // The polygonizer's mapping: longitude and latitude of the normal.
    uvs[vertex * 2] = Math.atan2(normals[o + 2]!, normals[o]!) / (2 * Math.PI) + 0.5;
    uvs[vertex * 2 + 1] = Math.acos(Math.max(-1, Math.min(1, normals[o + 1]!))) / Math.PI;
  };

  for (let i = 0; i < vertexCount; i++) if (triangles[find(i)]! <= DROPLET_MAX_TRIANGLES) project(i);
  let count = vertexCount;
  const midpoints = new Map<number, number>();
  const middle = (a: number, b: number): number => {
    const key = a < b ? a * EDGE_KEY + b : b * EDGE_KEY + a;
    const known = midpoints.get(key);
    if (known !== undefined) return known;
    const vertex = count++;
    let length = 0;
    for (let k = 0; k < 3; k++) {
      positions[vertex * 3 + k] = (positions[a * 3 + k]! + positions[b * 3 + k]!) * 0.5;
      normals[vertex * 3 + k] = normals[a * 3 + k]! + normals[b * 3 + k]!;
      length += normals[vertex * 3 + k]! ** 2;
    }
    length = Math.sqrt(length);
    for (let k = 0; k < 3; k++) normals[vertex * 3 + k] = length > 1e-6 ? normals[vertex * 3 + k]! / length : normals[a * 3 + k]!;
    project(vertex);
    midpoints.set(key, vertex);
    return vertex;
  };
  const out = new Uint32Array(indices.length + split * 9);
  let written = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]!, b = indices[t + 1]!, c = indices[t + 2]!;
    if (triangles[find(a)]! > DROPLET_MAX_TRIANGLES) {
      out[written++] = a; out[written++] = b; out[written++] = c;
      continue;
    }
    const ab = middle(a, b), bc = middle(b, c), ca = middle(c, a);
    out.set([a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca], written);
    written += 12;
  }
  return roundDroplets({ positions: positions.slice(0, count * 3), normals: normals.slice(0, count * 3), uvs: uvs.slice(0, count * 2), indices: out }, field, splits - 1);
}

function sameIndices(a: Uint32Array, b: Uint32Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Steps a liquid and publishes its isosurface: `updateAttribute` while the triangles are unchanged, else `setGeometry`. */
class FluidSurfaceDriver extends MeshSimDriver<PbfStepMetrics> {
  readonly kind = "physics.fluidSurface";
  /** Mesh rebuilds so far. */
  remeshes = 0;
  private mesh: SurfaceMesh;
  private readonly emptyMesh: SurfaceMesh;
  private readonly meshedPositions: Float32Array;
  private meshedCount = 0;
  private readonly restTolerance: number;
  private sinceRemesh: number;
  /** An edit outside a step (emit) is shown at once, also while the app is paused. */
  private forceRemesh = true;
  private pending = false;
  private unpublished = false;

  constructor(readonly solver: PbfFluidSolver, readonly field: ParticleSurfaceField, private readonly remeshInterval: number, options: AuraSimDriveOptions | undefined) {
    super(options, 0.01);
    const { min, max } = field.bounds;
    const center = [(min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5, (min[2] + max[2]) * 0.5];
    // An empty geometry is not a valid update, so "no liquid" is one zero-area triangle.
    this.emptyMesh = {
      positions: new Float32Array([...center, ...center, ...center]),
      normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
      uvs: new Float32Array(6),
      indices: new Uint32Array([0, 1, 2])
    };
    this.mesh = this.emptyMesh;
    this.meshedPositions = new Float32Array(solver.positions.length);
    this.restTolerance = (REST_TOLERANCE_CELLS * (max[0] - min[0])) / field.resolution;
    this.sinceRemesh = remeshInterval;
    this.seedPublished(this.mesh);
  }

  override markDirty(): void {
    this.forceRemesh = true;
    super.markDirty();
  }

  override frame(context: AuraSimFrameContext): void {
    this.sinceRemesh += Math.max(0, context.dt);
    super.frame(context);
    // A skipped rebuild stays due, so the last state still appears when stepping stops.
    if (this.pending) this.dirty = true;
  }

  protected advance(dt: number): PbfStepMetrics { return this.solver.step(dt); }

  protected collide(world: AuraSimColliderWorld | undefined, transform: SimTransform, dt: number): AuraSimCollisionStats {
    const { positions, velocities, count, smoothingRadius } = this.solver;
    return collidePointSet({ positions, velocities, count, radius: smoothingRadius * 0.35 }, world, transform, this.coupling, dt);
  }

  protected meshFrame(): MeshFrame { return this.mesh; }

  /** Geometry the node starts with: the empty surface, replaced on the first frame. */
  initialGeometry(): SurfaceMesh { return this.emptyMesh; }

  protected override publish(handle: AuraRuntimeNodeHandle): void {
    this.pending = !this.forceRemesh && this.sinceRemesh < this.remeshInterval - 1e-6;
    if (!this.pending) {
      this.sinceRemesh = Math.min(Math.max(0, this.sinceRemesh - this.remeshInterval), this.remeshInterval * 0.5);
      this.forceRemesh = false;
      if (this.moved()) {
        this.remesh();
        this.unpublished = true;
      }
    }
    if (!this.unpublished) return;
    super.publish(handle);
    this.unpublished = false;
  }

  /** Whether the liquid changed visibly since the last rebuild; a fluid at rest keeps its mesh. */
  private moved(): boolean {
    const { positions, count } = this.solver;
    if (count !== this.meshedCount) return true;
    const meshed = this.meshedPositions, tolerance = this.restTolerance;
    for (let o = 0; o < count * 3; o++) if (Math.abs(positions[o]! - meshed[o]!) > tolerance) return true;
    return false;
  }

  /** Rebuild the surface mesh from the solver's current particles. */
  remesh(): MeshFrame {
    const { solver, field } = this;
    const count = solver.count;
    field.update(solver.positions, count);
    this.meshedPositions.set(solver.positions.subarray(0, count * 3));
    this.meshedCount = count;
    this.remeshes += 1;
    const extracted = extractFluidMesh(field);
    const next = extracted && roundDroplets(extracted, field);
    if (!next) this.mesh = this.emptyMesh;
    // Keeping the index array tells the base driver that only vertices changed.
    else if (sameIndices(next.indices, this.mesh.indices)) this.mesh = { ...next, indices: this.mesh.indices };
    else this.mesh = next;
    return this.mesh;
  }
}

/** Node builder returned by `physics.fluidSurface`. */
export class AuraFluidSurfaceNodeBuilder extends AuraNodeBuilder<AuraPrimitiveNode> {
  readonly solver: PbfFluidSolver;
  /** @internal App-loop driver. */
  readonly driver: FluidSurfaceDriver;

  constructor(node: AuraPrimitiveNode, solver: PbfFluidSolver, driver: FluidSurfaceDriver) {
    super(node);
    this.solver = solver;
    this.driver = driver;
  }

  /** Advance the fluid now (replaces this frame's automatic step when called during a frame). */
  step(dt: number): PbfStepMetrics {
    return this.driver.manualStep(dt);
  }

  /** Add a block of liquid. `center` is in the node's local space; returns the number of particles added. */
  emitBlock(center: AuraVec3, counts: readonly [number, number, number], spacing?: number): number {
    const added = this.solver.emitBlock(center, counts, spacing);
    this.driver.markDirty();
    return added;
  }
}

/**
 * 1-line liquid drawn as a smooth surface: the `"liquid"` solver of `physics.particleFluids` with an anisotropic-kernel
 * isosurface in place of points.
 *
 * Mounted in `createAuraApp`, the solver steps every frame (`autoStep`) and the mesh is rebuilt at most
 * `maxUpdatesPerSecond` times a second. Particles collide with every non-sensor collider of the app's physics world
 * (`coupling`). Simulation and meshing run on the CPU on both backends, so this is for small scenes: the default is 1,024
 * particles in a 2 x 2 x 2 container on a 32-cell grid. Give a larger container more particles or a larger
 * `smoothingRadius`, or the liquid settles too thin to be smooth. Features thinner than about one grid cell (longest side of `bounds` / `resolution`) are lost;
 * shrink `bounds` or raise `surface.resolution` (at cubic cost) for finer detail.
 *
 * @example
 * ```ts
 * const water = physics.fluidSurface();
 * water.emitBlock([-0.4, 1, 0], [8, 16, 8]);
 * const world = scene().add(water).add(physics.whitewater({ source: water }));
 * ```
 */
export function physicsFluidSurface(options: PhysicsFluidSurfaceOptions = {}): AuraFluidSurfaceNodeBuilder {
  const updates = options.maxUpdatesPerSecond ?? 30;
  if (!Number.isFinite(updates) || updates <= 0) throw new RangeError("physicsFluidSurface: maxUpdatesPerSecond must be positive and finite.");
  const solver = new PbfFluidSolver({
    mode: "liquid",
    maxParticles: options.maxParticles,
    bounds: options.bounds ?? DEFAULT_BOUNDS,
    viscosity: options.viscosity,
    smoothingRadius: options.smoothingRadius ?? DEFAULT_SMOOTHING_RADIUS,
    restDensity: options.restDensity,
    gravity: options.gravity
  });
  const field = new ParticleSurfaceField(solver.bounds, {
    ...options.surface,
    resolution: options.surface?.resolution ?? DEFAULT_RESOLUTION,
    smoothingRadius: options.surface?.smoothingRadius ?? 2 * PBF_SPACING * solver.smoothingRadius
  });
  const driver = new FluidSurfaceDriver(solver, field, 1 / updates, options);

  const name = options.name ?? "fluid-surface";
  // Clear water: physical transmission at water's index of refraction, tinted by absorption through the volume.
  const material: AuraMaterialSpec = options.material ?? markStudioMaterial({
    color: "#f2fbff",
    roughness: 0.04,
    metallic: 0,
    transmission: 1,
    ior: 1.333,
    thickness: solver.smoothingRadius * 2,
    attenuationColor: "#5fb8d9",
    attenuationDistance: 2,
    envMapIntensity: 1.25
  });
  const node = attachSimDriver(primitive("custom", {
    name,
    position: options.position,
    geometry: defineAuraDynamicGeometry(driver.initialGeometry()),
    material,
    castShadow: true,
    receiveShadow: true,
    // The liquid moves every vertex: bounds from the first mesh would cull a splash.
    frustumCulled: false,
    userData: {
      auraPhysics: "fluid-surface",
      maxParticles: solver.maxParticles,
      bounds: solver.bounds,
      resolution: field.resolution
    }
  }).runtime({ id: defaultSimRuntimeId("fluid-surface") }).toJSON(), driver);

  return new AuraFluidSurfaceNodeBuilder(node, solver, driver);
}

/* ========================================================================= */
/* 2. physicsWhitewater                                                      */
/* ========================================================================= */

/** Options for `physics.whitewater`. */
export interface PhysicsWhitewaterOptions extends WhitewaterOptions, AuraSimDriveOptions {
  /** The fluid to follow: a `physics.fluidSurface` or `physics.particleFluids` builder, or any holder of a `PbfFluidSolver`. */
  readonly source: { readonly solver: PbfFluidSolver };
  readonly color?: AuraColor;
  /** Rendered particle diameter in world units (default: 0.2 times the smoothing radius). */
  readonly particleSize?: number;
  readonly name?: string;
  /** Particles live in the source's local space: give both nodes the same position. */
  readonly position?: AuraVec3;
}

/** Opacity by kind: spray, foam, bubble. */
const WHITEWATER_ALPHA = [0.75, 0.9, 0.4] as const;
/** Particles fade over this last share of their life. */
const WHITEWATER_FADE = 0.3;

/** Advances a `WhitewaterSolver` after the frame's fluid step and streams its particles. Never steps the fluid. */
class WhitewaterDriver extends SimDriverBase<WhitewaterStepMetrics> {
  readonly kind = "physics.whitewater";
  private readonly colors: Float32Array;

  constructor(readonly solver: WhitewaterSolver, private readonly radius: number, private readonly color: readonly [number, number, number], options: AuraSimDriveOptions | undefined) {
    super(options, 0.001);
    this.colors = new Float32Array(solver.maxParticles * 4);
  }

  protected advance(dt: number): WhitewaterStepMetrics { return this.solver.step(dt); }

  protected collide(world: AuraSimColliderWorld | undefined, transform: SimTransform, dt: number): AuraSimCollisionStats {
    const { positions, velocities, count } = this.solver;
    return collidePointSet({ positions, velocities, count, radius: this.radius }, world, transform, this.coupling, dt);
  }

  protected publish(handle: AuraRuntimeNodeHandle): void {
    this.recordCpuDisplay();
    const { solver, colors, color } = this;
    const stream = pointStreamOf(handle);
    const count = Math.min(solver.count, stream.capacity);
    if (count === 0) { stream.setDrawCount(0); return; }
    for (let i = 0; i < count; i++) {
      const o = i * 4;
      const kind = solver.kinds[i]!;
      const left = solver.lifetimes[i]! / solver.initialLifetimes[i]!;
      colors[o] = color[0];
      colors[o + 1] = color[1];
      colors[o + 2] = color[2];
      colors[o + 3] = WHITEWATER_ALPHA[kind]! * Math.min(1, left / WHITEWATER_FADE);
    }
    stream.write(solver.positions, { count, colors: colors.subarray(0, count * 4) });
  }
}

/** Node builder returned by `physics.whitewater`. */
export class AuraWhitewaterNodeBuilder extends AuraNodeBuilder<AuraPointsNode> {
  readonly solver: WhitewaterSolver;
  /** @internal App-loop driver. */
  readonly driver: WhitewaterDriver;

  constructor(node: AuraPointsNode, solver: WhitewaterSolver, driver: WhitewaterDriver) {
    super(node);
    this.solver = solver;
    this.driver = driver;
  }

  /** Advance the whitewater now, after the fluid's own step (replaces this frame's automatic step). */
  step(dt: number): WhitewaterStepMetrics {
    return this.driver.manualStep(dt);
  }
}

/**
 * 1-line spray, foam and bubbles for a particle fluid, drawn as a `points.stream` of round, fading particles.
 *
 * It reads the source solver and never steps it, so the fluid behaves the same with or without it. Add it to the scene after
 * the fluid so it sees the current frame's motion. Particles appear where fast fluid traps air or forms a crest: calm
 * water emits nothing and existing particles fade out. The thresholds are in SI units; for a scene slower than about 1 m/s
 * lower `kineticEnergy` and `trappedAir`. The same seed and steps give the same particles.
 */
export function physicsWhitewater(options: PhysicsWhitewaterOptions): AuraWhitewaterNodeBuilder {
  const fluid = options?.source?.solver;
  if (!(fluid?.positions instanceof Float32Array) || !(fluid.velocities instanceof Float32Array)) {
    throw new TypeError("physicsWhitewater: source must be a physics.fluidSurface or physics.particleFluids builder.");
  }
  const solver = new WhitewaterSolver(fluid, options);
  const size = options.particleSize ?? solver.smoothingRadius * 0.2;
  if (!Number.isFinite(size) || size <= 0) throw new RangeError("physicsWhitewater: particleSize must be positive and finite.");
  const color = options.color === undefined ? "#ffffff" : auraColorToHex(options.color, "physicsWhitewater({ color })") as string;
  const driver = new WhitewaterDriver(solver, size * 0.5, hexToLinear(color), options);
  const node = attachSimDriver(pointStream({
    name: options.name ?? "whitewater",
    capacity: solver.maxParticles,
    colors: "f32x4",
    size,
    sizeAttenuation: true,
    round: true,
    transparent: true,
    material: { depthWrite: false } as AuraMaterialSpec,
    runtime: { id: defaultSimRuntimeId("whitewater") },
    ...(options.position ? { position: options.position } : {})
  }).toJSON(), driver);
  (node as { userData?: unknown }).userData = {
    auraPhysics: "whitewater",
    maxParticles: solver.maxParticles,
    smoothingRadius: solver.smoothingRadius
  };
  return new AuraWhitewaterNodeBuilder(node, solver, driver);
}
