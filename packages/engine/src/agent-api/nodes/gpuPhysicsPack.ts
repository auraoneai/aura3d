/**
 * Aura3D 6.4.2 — Public 1-Line GPU Physics Scene Builders (`WP-13`).
 *
 * Pure, tree-shakeable scene builders for:
 *  - `physicsDeformable`: 26.8 KB FP16 WebGPU 3-level multigrid deformable mesh (`softbody`, `hairRods`, `tearingCloth`)
 *  - `physicsMpm`: 100k-particle WebGPU MLS-MPM continuum (`snow`, `sand`, `jelly`, `ink`, `mud`, `wet-sand`)
 *  - `physicsGpuAvbd`: parallel graph-colored GPU AVBD structural destruction (`solver: "auto" | "gpu-avbd" | "cpu-avbd"`)
 *
 * Zero top-level side effects (`0 B` minimal cube boot impact).
 */

import {
  AVBD_MATERIALS,
  AvbdStructureSolver,
  CLOTH_WEAVE_PRESETS,
  DEFORMABLE_MODES,
  GPU_AVBD_WGSL,
  GpuAvbdSolver,
  MLS_MPM_MATERIALS,
  MLS_MPM_MATERIAL_NAMES,
  MLS_MPM_MAX_COLLIDERS,
  MLS_MPM_WGSL,
  MlsMpmSolver,
  NEURAL_DEFORMABLE_WGSL,
  ND_MAX_WORLD_COLLIDERS,
  NeuralDeformableSolver,
  SDF_RESOLUTIONS,
  bakeMeshToSdf3D,
  type AvbdBlockSpec,
  type AvbdMaterialPreset,
  type AvbdStepStats,
  type AvbdWeldSpec,
  type ClothWeavePreset,
  type DeformableMeshInput,
  type DeformableMode,
  type GpuAvbdStepStats,
  type MlsMpmBoundaryMode,
  type MlsMpmBounds,
  type MlsMpmCollider,
  type MlsMpmMaterialPreset,
  type MlsMpmStepMetrics,
  type NeuralDeformableStepStats,
  type SdfResolution,
  type SdfVolume3D,
  type WebGpuComputeDeviceLike
} from "@aura3d/physics/solverless";
import {
  defineAuraDynamicGeometry,
  normalizeGeometryAttributes,
  type AuraCustomGeometrySpec
} from "../RootGeometry.js";
import { auraColorToHex } from "../color.js";
import { AuraNodeBuilder } from "./builder.js";
import { primitive } from "./primitives.js";
import { pointStream } from "./pointStream.js";
import { withDrawnNode } from "./sceneNodeLowering.js";
import { AvbdFragmentDriver, buildFragmentGroup } from "./avbdFragments.js";
import {
  GpuSolverBinding,
  KinematicVelocityTracker,
  MeshSimDriver,
  ParticleSimDriver,
  analyticColliders,
  attachSimDriver,
  collidePointSet,
  defaultSimRuntimeId,
  hexToLinear,
  recomputeVertexNormals,
  splitAnalyticColliders,
  type AuraSimColliderWorld,
  type AuraSimCollisionStats,
  type AuraSimDriveOptions,
  type AuraSimFrameContext,
  type AuraSimGpuBuffer,
  type AuraSimMovingCollider,
  type GpuSolverLike,
  type MeshFrame,
  type ParticleLook,
  type SimTransform
} from "../physics/simDrivers.js";
import type {
  AuraColor,
  AuraGroupNode,
  AuraMaterialSpec,
  AuraEffectNode,
  AuraPrimitiveNode,
  AuraVec3
} from "./types.js";

function toHexColor(color: AuraColor | undefined, fallback: string, where: string): string {
  if (color === undefined) return fallback;
  return auraColorToHex(color, where) as string;
}

/* ========================================================================= */
/* 1. physicsDeformable                                                      */
/* ========================================================================= */

export type DeformableColliderInput =
  | SdfVolume3D
  | AuraCustomGeometrySpec
  | {
      readonly positions: Float32Array | readonly number[];
      readonly indices: Uint16Array | Uint32Array | readonly number[];
      readonly resolution?: SdfResolution;
    };

export type DeformableMeshSource =
  | AuraCustomGeometrySpec
  | DeformableMeshInput
  | AuraNodeBuilder<AuraPrimitiveNode>
  | AuraPrimitiveNode
  | null
  | undefined;

export interface PhysicsDeformableOptions extends AuraSimDriveOptions {
  readonly mode: DeformableMode;
  readonly weave?: ClothWeavePreset;
  readonly tearThreshold?: number;
  readonly sdfColliders?: readonly DeformableColliderInput[];
  readonly resolution?: SdfResolution;
  readonly gravity?: AuraVec3;
  readonly wind?: AuraVec3;
  readonly substeps?: number;
  readonly vCycles?: number;
  readonly damping?: number;
  readonly youngsModulus?: number;
  readonly poissonsRatio?: number;
  readonly bendStiffness?: number;
  readonly twistStiffness?: number;
  readonly contactMargin?: number;
  readonly groundY?: number;
  readonly pinnedIndices?: readonly number[];
  readonly color?: AuraColor;
  readonly name?: string;
  readonly position?: AuraVec3;
}

const DEFORMABLE_DEFAULT_COLORS: Readonly<Record<DeformableMode, string>> = Object.freeze({
  softbody: "#38bdf8",
  hairRods: "#4a3222",
  tearingCloth: "#e2e8f0"
});

function isSdfVolume3D(candidate: unknown): candidate is SdfVolume3D {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    "distances" in candidate &&
    (candidate as SdfVolume3D).distances instanceof Float32Array &&
    typeof (candidate as SdfVolume3D).sample === "function" &&
    typeof (candidate as SdfVolume3D).sampleGradient === "function"
  );
}

function isCustomGeometrySpec(candidate: unknown): candidate is AuraCustomGeometrySpec {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    "kind" in candidate &&
    (candidate as { readonly kind?: unknown }).kind === "aura-custom-geometry"
  );
}

function resolveSdfCollider(input: DeformableColliderInput, defaultResolution: SdfResolution): SdfVolume3D {
  if (isSdfVolume3D(input)) return input;
  if (isCustomGeometrySpec(input)) {
    const norm = normalizeGeometryAttributes(input);
    const indices = norm.indices ?? Uint32Array.from({ length: Math.floor(norm.positions.length / 3) }, (_, i) => i);
    return bakeMeshToSdf3D(norm.positions, indices, defaultResolution);
  }
  if (typeof input === "object" && input !== null && "positions" in input && "indices" in input) {
    const res = input.resolution ?? defaultResolution;
    return bakeMeshToSdf3D(input.positions, input.indices, res);
  }
  throw new RangeError("physicsDeformable: each entry in sdfColliders must be an SdfVolume3D, AuraCustomGeometrySpec, or { positions, indices } mesh.");
}

function extractDeformableMesh(mesh: DeformableMeshSource, pinnedIndices?: readonly number[]): DeformableMeshInput | undefined {
  if (mesh === null || mesh === undefined) {
    return pinnedIndices ? { pinnedIndices } : undefined;
  }
  if (mesh instanceof AuraNodeBuilder) {
    const node = mesh.toJSON();
    return extractDeformableMesh(node, pinnedIndices);
  }
  if (typeof mesh === "object" && "kind" in mesh) {
    if (mesh.kind === "aura-custom-geometry") {
      const norm = normalizeGeometryAttributes(mesh);
      return {
        positions: norm.positions,
        indices: norm.indices,
        ...(norm.uvs ? { uvs: norm.uvs } : {}),
        ...(pinnedIndices ? { pinnedIndices } : {})
      };
    }
    if (mesh.kind === "primitive" && mesh.geometry) {
      const norm = normalizeGeometryAttributes(mesh.geometry);
      return {
        positions: norm.positions,
        indices: norm.indices,
        ...(norm.uvs ? { uvs: norm.uvs } : {}),
        ...(pinnedIndices ? { pinnedIndices } : {})
      };
    }
    return pinnedIndices ? { pinnedIndices } : undefined;
  }
  const input = mesh as DeformableMeshInput;
  return pinnedIndices ? { ...input, pinnedIndices } : input;
}

/** CPU budget used when the deformable cannot run on WebGPU (WebGL2 or a failed device). */
const DEFORMABLE_CPU_BUDGET = { substeps: 2, vCycles: 1 } as const;

/** Drives a `NeuralDeformableSolver` into its custom-geometry node; tears are published with `setGeometry`. */
class DeformableSimDriver extends MeshSimDriver<NeuralDeformableStepStats> {
  readonly kind = "physics.deformable";
  constructor(readonly solver: NeuralDeformableSolver, options: AuraSimDriveOptions | undefined) {
    super(options, 0.02);
    this.gpu = new GpuSolverBinding(solver as unknown as GpuSolverLike, "physics.deformable", DEFORMABLE_CPU_BUDGET,
      () => `${solver.vertexCount} vertices, ${DEFORMABLE_CPU_BUDGET.substeps} substeps, ${DEFORMABLE_CPU_BUDGET.vCycles} V-cycle`);
    // Same-frame display on WebGPU: the node's custom geometry record is position, normal (24 bytes) plus uv when the
    // mesh has one (32 bytes); the solver packs exactly that record each GPU step.
    const hasUv = solver.uvs.length >= solver.vertexCount * 2 && solver.vertexCount > 0;
    solver.enableGpuDisplay(hasUv ? { strideBytes: 32, uvOffsetBytes: 24 } : { strideBytes: 24 });
    this.seedPublished(this.meshFrame());
  }
  /** Spheres, boxes and capsules collide inside the compute step: a CPU edit lands two or three frames late, long enough to cut through. */
  protected override gpuCollides(world: AuraSimColliderWorld | undefined, transform: SimTransform): boolean {
    return this.solverColliders(world, transform) !== undefined;
  }
  private solverColliders(world: AuraSimColliderWorld | undefined, transform: SimTransform) {
    if (!this.coupling.collide) return [];
    return this.coupling.twoWay ? undefined : analyticColliders(world, transform, ND_MAX_WORLD_COLLIDERS);
  }
  protected advance(dt: number): NeuralDeformableStepStats {
    if (this.solver.backend === "webgpu") this.solver.setWorldColliders(this.solverColliders(this.lastWorld, this.lastTransform) ?? []);
    return this.solver.step(dt);
  }
  protected collide(world: AuraSimColliderWorld | undefined, transform: SimTransform, dt: number): AuraSimCollisionStats {
    const sv = this.solver;
    const stats = collidePointSet({ positions: sv.positions, velocities: sv.velocities, inverseMass: sv.invMasses, count: sv.vertexCount, radius: 0.01 }, world, transform, this.coupling, dt);
    if (stats.contacts > 0) recomputeVertexNormals(sv.positions, sv.indices, sv.normals);
    return stats;
  }
  protected meshFrame(): MeshFrame {
    const sv = this.solver;
    return { positions: sv.positions, normals: sv.normals, uvs: sv.uvs, indices: sv.indices };
  }
  protected override gpuVertexStream(): AuraSimGpuBuffer | undefined {
    return this.solver.gpuDisplayBuffers();
  }
}

export class AuraDeformableNodeBuilder extends AuraNodeBuilder<AuraPrimitiveNode> {
  readonly solver: NeuralDeformableSolver;
  readonly wgsl: string;
  /** @internal App-loop driver. */
  readonly driver: DeformableSimDriver;

  constructor(node: AuraPrimitiveNode, solver: NeuralDeformableSolver, driver: DeformableSimDriver) {
    super(node);
    this.solver = solver;
    this.wgsl = NEURAL_DEFORMABLE_WGSL;
    this.driver = driver;
  }

  /** Advance the mesh now (replaces this frame's automatic step when called during a frame). */
  step(dt: number): NeuralDeformableStepStats {
    return this.driver.manualStep(dt);
  }

  /**
   * Attach a WebGPU device yourself. Inside `createAuraApp` this is automatic: the app's device is attached when the
   * app renders with WebGPU, and the CPU solver runs otherwise (with a `PHYSICS_FX_CPU_FALLBACK` diagnostic).
   */
  attachWebGpuDevice(device: WebGpuComputeDeviceLike): boolean {
    return this.solver.attachWebGpuDevice(device);
  }

  bakeCollider(
    positions: Float32Array | readonly number[],
    indices: Uint16Array | Uint32Array | readonly number[],
    resolution: SdfResolution = this.solver.resolution
  ): SdfVolume3D {
    const volume = bakeMeshToSdf3D(positions, indices, resolution);
    this.solver.addSdfCollider(volume);
    return volume;
  }
}

/**
 * 1-line WebGPU 3-level multigrid FP16 neural deformable mesh node
 * (`"softbody" | "hairRods" | "tearingCloth"` with `"silk" | "linen" | "denim"` weave & 3D SDF colliders).
 *
 * Mounted in `createAuraApp`, the solver steps every frame (`autoStep`): on WebGPU on the app's device (the solver packs the vertex
 * records that the renderer binds in the same frame; results are read back asynchronously for queries and collision only), otherwise on the CPU at a lower budget (2 substeps, 1 V-cycle) with a
 * `PHYSICS_FX_CPU_FALLBACK` diagnostic. Vertices and normals stream into the node with `updateAttribute`; a tear is
 * published with `setGeometry`. Vertices collide with the app's Rapier colliders (`coupling`) as well as `sdfColliders`.
 */
export function physicsDeformable(
  mesh: DeformableMeshSource,
  options: PhysicsDeformableOptions
): AuraDeformableNodeBuilder {
  if (!options || !DEFORMABLE_MODES.includes(options.mode)) {
    throw new RangeError(
      `physicsDeformable: mode must be one of ${DEFORMABLE_MODES.join(", ")}, received "${String(options?.mode)}".`
    );
  }
  const weave: ClothWeavePreset = options.weave ?? "linen";
  if (!CLOTH_WEAVE_PRESETS.includes(weave)) {
    throw new RangeError(
      `physicsDeformable: weave must be one of ${CLOTH_WEAVE_PRESETS.join(", ")}, received "${String(weave)}".`
    );
  }
  const resolution: SdfResolution = options.resolution ?? 32;
  if (!SDF_RESOLUTIONS.includes(resolution)) {
    throw new RangeError(`physicsDeformable: resolution must be 32 or 64, received ${String(resolution)}.`);
  }

  const sdfColliders = options.sdfColliders
    ? options.sdfColliders.map((c) => resolveSdfCollider(c, resolution))
    : [];

  const solver = new NeuralDeformableSolver({
    mode: options.mode,
    weave,
    tearThreshold: options.tearThreshold,
    sdfColliders,
    resolution,
    gravity: options.gravity,
    wind: options.wind,
    substeps: options.substeps,
    vCycles: options.vCycles,
    damping: options.damping,
    youngsModulus: options.youngsModulus,
    poissonsRatio: options.poissonsRatio,
    bendStiffness: options.bendStiffness,
    twistStiffness: options.twistStiffness,
    contactMargin: options.contactMargin,
    groundY: options.groundY,
    mesh: extractDeformableMesh(mesh, options.pinnedIndices)
  });

  const colorHex = toHexColor(options.color, DEFORMABLE_DEFAULT_COLORS[options.mode], "physicsDeformable({ color })");
  const geo = defineAuraDynamicGeometry({
    positions: solver.positions,
    normals: solver.normals,
    uvs: solver.uvs,
    indices: solver.indices
  });

  const mat: AuraMaterialSpec = {
    color: colorHex,
    roughness: options.mode === "tearingCloth" ? (weave === "silk" ? 0.38 : weave === "linen" ? 0.82 : 0.9) : 0.55,
    metallic: 0,
    doubleSided: options.mode !== "softbody"
  };

  const driver = new DeformableSimDriver(solver, options);
  const node = attachSimDriver(primitive("custom", {
    name: options.name ?? `deformable-${options.mode}`,
    position: options.position,
    geometry: geo,
    material: mat,
    castShadow: true,
    receiveShadow: true,
    userData: {
      auraPhysics: "neural-deformable",
      mode: options.mode,
      weave,
      tearThreshold: solver.tearThreshold,
      resolution,
      vertexCount: solver.vertexCount,
      sdfColliderCount: sdfColliders.length,
      fp16WeightBytes: solver.weights.byteLength
    },
    frustumCulled: false
  }).runtime({ id: defaultSimRuntimeId("deformable") }).toJSON(), driver);

  return new AuraDeformableNodeBuilder(node, solver, driver);
}

/* ========================================================================= */
/* 2. physicsMpm                                                             */
/* ========================================================================= */

export interface PhysicsMpmOptions extends AuraSimDriveOptions {
  readonly material?: MlsMpmMaterialPreset;
  readonly particles?: number;
  readonly cpuParticleCap?: number;
  readonly gridResolution?: number;
  readonly bounds?: MlsMpmBounds;
  readonly gravity?: AuraVec3;
  /**
   * Substeps per step (default `4`), or `"auto"` to choose 1 to 32 from the cell size, the material stiffness and the
   * fastest particle or collider. The CPU fallback runs at most 2.
   */
  readonly substeps?: number | "auto";
  readonly boundaryMode?: MlsMpmBoundaryMode;
  readonly color?: AuraColor;
  /** Rendered particle diameter in world units. Default: 0.9 grid cells. */
  readonly particleSize?: number;
  readonly name?: string;
  readonly position?: AuraVec3;
}

/** CPU budget when MLS-MPM cannot run on WebGPU. */
const MPM_CPU_BUDGET = { substeps: 2 } as const;

/**
 * Drives an `MlsMpmSolver`. Spheres, boxes and capsules near the continuum are handed to the solver, which resolves them
 * with friction inside the step on both backends. The particle pass of {@link ParticleSimDriver} runs only when another
 * shape is in reach, when there are more than `MLS_MPM_MAX_COLLIDERS`, or for two-way coupling (it applies the impulses).
 */
class MpmSimDriver extends ParticleSimDriver<MlsMpmStepMetrics> {
  private readonly kinematics = new KinematicVelocityTracker();
  /** The latest step kept the particles out of every collider by itself. */
  private solverCollides = false;
  private solverColliders = 0;

  constructor(private readonly mpm: MlsMpmSolver, private readonly clearance: number, look: ParticleLook, capacity: number, options: AuraSimDriveOptions | undefined) {
    super("physics.mpm", mpm, clearance, look, capacity, options, 0.01);
    this.gpu = new GpuSolverBinding(mpm as unknown as GpuSolverLike, "physics.mpm", MPM_CPU_BUDGET,
      () => `${mpm.maxParticles} of ${mpm.requestedParticles} particles, ${MPM_CPU_BUDGET.substeps} substeps`);
  }
  protected override prepare(context: AuraSimFrameContext): void {
    super.prepare(context);
    const { min, max } = this.mpm.bounds;
    this.kinematics.sample(context.world, context.dt, Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * this.lastTransform.s);
  }
  protected override advance(dt: number): MlsMpmStepMetrics {
    if (this.coupling.collide && !this.coupling.twoWay) {
      const { min, max } = this.mpm.bounds, c = this.clearance;
      const { analytic, complete } = splitAnalyticColliders(this.lastWorld, this.lastTransform, MLS_MPM_MAX_COLLIDERS,
        { min: [min[0] - c, min[1] - c, min[2] - c], max: [max[0] + c, max[1] + c, max[2] + c] }, (body) => this.kinematics.velocityOf(body));
      this.mpm.setColliders(analytic.map((collider) => growCollider(collider, c)));
      this.solverCollides = complete;
      this.solverColliders = analytic.length;
    } else {
      this.mpm.setColliders([]);
      this.solverCollides = false;
    }
    return super.advance(dt);
  }
  protected override gpuCollides(): boolean { return this.solverCollides; }
  protected override collide(world: AuraSimColliderWorld | undefined, transform: SimTransform, dt: number): AuraSimCollisionStats {
    return this.solverCollides ? { colliders: this.solverColliders, contacts: 0 } : super.collide(world, transform, dt);
  }
}

/** The solver treats particles as points: grow a collider by the clearance the particle pass keeps to its surface. */
function growCollider(collider: AuraSimMovingCollider, by: number): MlsMpmCollider {
  const d = collider.dimensions;
  return { ...collider, dimensions: collider.shape === "box" ? [d[0] + by, d[1] + by, d[2] + by] : [d[0] + by, d[1], d[2]] };
}

export class AuraMpmNodeBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly solver: MlsMpmSolver;
  readonly wgsl: string;
  /** @internal App-loop driver. */
  readonly driver: ParticleSimDriver<MlsMpmStepMetrics>;

  constructor(node: AuraEffectNode, solver: MlsMpmSolver, driver: ParticleSimDriver<MlsMpmStepMetrics>) {
    super(node);
    this.solver = solver;
    this.wgsl = MLS_MPM_WGSL;
    this.driver = driver;
  }

  /** Advance the continuum now (replaces this frame's automatic step when called during a frame). */
  step(dt: number): MlsMpmStepMetrics {
    return this.driver.manualStep(dt);
  }

  /** Add a lattice block of particles; `material` defaults to the node's own, so one node can mix materials. */
  emitBlock(
    center: AuraVec3,
    counts: readonly [number, number, number],
    spacing?: number,
    velocity?: AuraVec3,
    material?: MlsMpmMaterialPreset
  ): number {
    const added = this.solver.emitBlock(center, counts, spacing, velocity, material);
    this.driver.markDirty();
    return added;
  }

  /** Add a sphere of particles; see `emitBlock` for `material`. */
  emitSphere(center: AuraVec3, radius: number, spacing?: number, velocity?: AuraVec3, material?: MlsMpmMaterialPreset): number {
    const added = this.solver.emitSphere(center, radius, spacing, velocity, material);
    this.driver.markDirty();
    return added;
  }

  /** Attach a WebGPU device yourself. Inside `createAuraApp` the app's device is attached automatically on WebGPU. */
  attachWebGpuDevice(device: WebGpuComputeDeviceLike): boolean {
    return this.solver.attachWebGpuDevice(device);
  }
}

/**
 * 1-line WebGPU 100k-particle MLS-MPM continuum solver node (`"snow" | "sand" | "jelly" | "ink" | "mud" | "wet-sand"`).
 *
 * The node draws as a `points.stream` of round, size-attenuated particles (capacity `particles`). Mounted in `createAuraApp`
 * the solver steps every frame (`autoStep`): on WebGPU on the app's device with up to `particles` particles (drawn the same frame as instanced unit spheres
 * from GPU-packed buffers; results are read back asynchronously for queries and collision only), otherwise on the CPU with up to `cpuParticleCap` particles and 2 substeps, with a
 * `PHYSICS_FX_CPU_FALLBACK` diagnostic. Particles collide with the app's Rapier colliders (`coupling`): up to 16 spheres,
 * boxes and capsules within `bounds` push and drag the material inside the solver, with each collider's friction; other
 * shapes, more colliders and `coupling.twoWay` correct the particles after the step. A collider thinner than about 1.5
 * grid cells can leak material; raise `gridResolution` for thin blades.
 */
export function physicsMpm(options: PhysicsMpmOptions = {}): AuraMpmNodeBuilder {
  const material: MlsMpmMaterialPreset = options.material ?? "snow";
  if (!MLS_MPM_MATERIAL_NAMES.includes(material)) {
    throw new RangeError(
      `physicsMpm: unsupported material "${String(material)}"; expected one of ${MLS_MPM_MATERIAL_NAMES.join(", ")}.`
    );
  }

  const solver = new MlsMpmSolver({
    material,
    particles: options.particles,
    cpuParticleCap: options.cpuParticleCap,
    gridResolution: options.gridResolution,
    bounds: options.bounds,
    gravity: options.gravity,
    substeps: options.substeps,
    boundaryMode: options.boundaryMode
  });

  const matInfo = MLS_MPM_MATERIALS[material];
  const colorHex = toHexColor(options.color, matInfo.defaultColor, "physicsMpm({ color })");
  const base = hexToLinear(colorHex);
  const size = options.particleSize ?? solver.dx * 0.9;
  if (!Number.isFinite(size) || size <= 0) throw new RangeError("physicsMpm: particleSize must be positive and finite.");
  const capacity = Math.max(solver.requestedParticles, solver.maxParticles);
  const lighten = (c: readonly [number, number, number]): [number, number, number] => [Math.min(1, c[0] * 0.6 + 0.4), Math.min(1, c[1] * 0.6 + 0.4), Math.min(1, c[2] * 0.6 + 0.4)];
  // `color` paints the node's own material; other materials emitted into it keep their own colour.
  const palette = MLS_MPM_MATERIAL_NAMES.map((name) => {
    const own = name === material ? base : hexToLinear(MLS_MPM_MATERIALS[name].defaultColor);
    return { base: own, fast: lighten(own) };
  });
  const look = { base, fast: lighten(base), foamSpeed: 4, alpha: material === "ink" ? 0.6 : 1, palette };
  const driver = new MpmSimDriver(solver, solver.dx * 0.3, look, capacity, options);
  // Same-frame display on WebGPU: one unit sphere per particle, `size` across, coloured by the same speed ramp.
  solver.enableGpuDisplay({ diameter: size, ...look });

  const node = attachSimDriver(pointStream({
    name: options.name ?? `mpm-${material}`,
    capacity,
    colors: "f32x4",
    size,
    sizeAttenuation: true,
    round: true,
    ...(material === "ink" ? { transparent: true, material: { depthWrite: false } as AuraMaterialSpec } : {}),
    runtime: { id: defaultSimRuntimeId("mpm") },
    ...(options.position ? { position: options.position } : {})
  }).toJSON(), driver);
  const userData = {
    auraPhysics: "mls-mpm",
    material,
    requestedParticles: solver.requestedParticles,
    cpuFallbackCap: solver.maxParticles,
    bounds: solver.bounds,
    gridDims: solver.gridDims,
    boundaryMode: solver.boundaryMode
  };
  (node as { userData?: unknown }).userData = userData;
  const descriptor = {
    kind: "effect",
    effect: "particles",
    name: options.name ?? `mpm-${material}`,
    ...(options.position ? { position: options.position } : {}),
    particleCount: solver.requestedParticles,
    color: colorHex,
    softParticles: material === "snow" || material === "ink",
    materialMode: material === "ink" || material === "jelly" ? "soft-alpha" : "opaque",
    userData
  } as unknown as AuraEffectNode;

  return new AuraMpmNodeBuilder(withDrawnNode(descriptor, node), solver, driver);
}

/* ========================================================================= */
/* 3. physicsGpuAvbd (`physics.destructible({ solver: "gpu-avbd" })`)        */
/* ========================================================================= */

export type AvbdSolverSelection = "auto" | "gpu-avbd" | "cpu-avbd";

export const AVBD_SOLVER_SELECTIONS: readonly AvbdSolverSelection[] = [
  "auto",
  "gpu-avbd",
  "cpu-avbd"
] as const;

export interface PhysicsGpuAvbdOptions extends AuraSimDriveOptions {
  readonly solver?: AvbdSolverSelection;
  readonly material?: AvbdMaterialPreset;
  readonly blocks: readonly AvbdBlockSpec[];
  readonly welds?: readonly AvbdWeldSpec[];
  readonly breakThreshold?: number;
  readonly gravity?: AuraVec3;
  readonly groundY?: number;
  readonly iterations?: number;
  readonly substeps?: number;
  readonly damping?: number;
  readonly angularDamping?: number;
  readonly beta?: number;
  readonly gamma?: number;
  readonly name?: string;
  readonly position?: AuraVec3;
}

const GPU_AVBD_PBR: Readonly<Record<AvbdMaterialPreset, AuraMaterialSpec>> = Object.freeze({
  timber: { color: "#9c6b43", roughness: 0.78, metallic: 0.02 },
  brick: { color: "#9e4b3a", roughness: 0.88, metallic: 0.02 },
  concrete: { color: "#8e9399", roughness: 0.84, metallic: 0.04 },
  glass: { color: "#d8f0ff", roughness: 0.08, metallic: 0, opacity: 0.42, alphaMode: "blend", ior: 1.52 }
});

/** CPU budget when GPU AVBD cannot run on WebGPU. */
const GPU_AVBD_CPU_BUDGET = { iterations: 6, substeps: 1 } as const;

export class AuraGpuAvbdNodeBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly solver: GpuAvbdSolver | AvbdStructureSolver;
  readonly solverMode: "gpu-avbd" | "cpu-avbd";
  readonly wgsl: string;
  /** @internal App-loop driver. */
  readonly driver: AvbdFragmentDriver<GpuAvbdStepStats | AvbdStepStats>;

  constructor(node: AuraGroupNode, solver: GpuAvbdSolver | AvbdStructureSolver, solverMode: "gpu-avbd" | "cpu-avbd", driver: AvbdFragmentDriver<GpuAvbdStepStats | AvbdStepStats>) {
    super(node);
    this.solver = solver;
    this.solverMode = solverMode;
    this.wgsl = GPU_AVBD_WGSL;
    this.driver = driver;
  }

  /** Advance the structure now (replaces this frame's automatic step when called during a frame). */
  step(dt: number): GpuAvbdStepStats | AvbdStepStats {
    return this.driver.manualStep(dt);
  }

  applyImpulse(bodyIndex: number, impulse: AuraVec3, worldPoint?: AuraVec3): void {
    this.solver.applyImpulse(bodyIndex, impulse, worldPoint);
    this.driver.markDirty();
  }

  applyExplosion(center: AuraVec3, radius: number, impulseStrength: number): void {
    this.solver.applyExplosion(center, radius, impulseStrength);
    this.driver.markDirty();
  }

  /** Attach a WebGPU device yourself. Inside `createAuraApp` the app's device is attached automatically on WebGPU. */
  attachWebGpuDevice(device: WebGpuComputeDeviceLike): boolean {
    if (this.solver instanceof GpuAvbdSolver) {
      return this.solver.attachWebGpuDevice(device);
    }
    return false;
  }
}

/**
 * 1-line parallel graph-colored GPU AVBD destructible structure builder
 * (`solver: "auto" | "gpu-avbd" | "cpu-avbd"`).
 *
 * The node is a group of instanced unit-box fragment batches (one per material). Mounted in `createAuraApp`, the
 * structure steps every frame (`autoStep`) and every fragment pose is written with `setInstanceMatrices`.
 * `"auto"` and `"gpu-avbd"` run the graph-colored solver on the app's WebGPU device (drawn the same frame from the GPU: the solver packs instance matrices that the renderer binds directly; poses are read back asynchronously for queries and collision only);
 * on WebGL2 or a failed device the same model runs on the CPU at 6 iterations / 1 substep with a
 * `PHYSICS_FX_CPU_FALLBACK` / `PHYSICS_FX_GPU_FALLBACK` diagnostic. `"cpu-avbd"` always runs the CPU solver at the
 * configured budget. Fragments collide with the app's Rapier colliders (`coupling`).
 */
export function physicsGpuAvbd(options: PhysicsGpuAvbdOptions): AuraGpuAvbdNodeBuilder {
  const selection: AvbdSolverSelection = options.solver ?? "auto";
  if (!AVBD_SOLVER_SELECTIONS.includes(selection)) {
    throw new RangeError(
      `physicsGpuAvbd: solver must be one of ${AVBD_SOLVER_SELECTIONS.join(", ")}, received "${String(selection)}".`
    );
  }

  const matPreset: AvbdMaterialPreset = options.material ?? "brick";
  if (!AVBD_MATERIALS[matPreset]) {
    throw new RangeError(`physicsGpuAvbd: unsupported material "${String(matPreset)}".`);
  }
  if (!Array.isArray(options.blocks) || options.blocks.length === 0) {
    throw new RangeError("physicsGpuAvbd: blocks must contain at least one block spec.");
  }

  const resolvedMode: "gpu-avbd" | "cpu-avbd" = selection === "cpu-avbd" ? "cpu-avbd" : "gpu-avbd";
  const solverConfig = {
    material: matPreset,
    breakThreshold: options.breakThreshold,
    gravity: options.gravity,
    groundY: options.groundY,
    iterations: options.iterations,
    substeps: options.substeps,
    damping: options.damping,
    angularDamping: options.angularDamping,
    beta: options.beta,
    gamma: options.gamma
  };

  const solver: GpuAvbdSolver | AvbdStructureSolver =
    resolvedMode === "gpu-avbd"
      ? new GpuAvbdSolver(solverConfig).createStructure(options.blocks, options.welds)
      : new AvbdStructureSolver(solverConfig).createStructure(options.blocks, options.welds);

  const name = options.name ?? `destructible-${resolvedMode}-${matPreset}`;
  const { node, batches } = buildFragmentGroup(name, solver.bodies, GPU_AVBD_PBR, defaultSimRuntimeId("gpu-avbd"), options.position, {
    auraPhysics: resolvedMode,
    material: matPreset,
    blockCount: solver.bodies.length,
    weldCount: solver.welds.length,
    constraintColors: solver instanceof GpuAvbdSolver ? solver.constraintColoring.colorCount : 0,
    bodyColors: solver instanceof GpuAvbdSolver ? solver.bodyColoring.colorCount : 0,
    breakThreshold: options.breakThreshold ?? 1.0
  });
  const gpu = solver instanceof GpuAvbdSolver
    ? new GpuSolverBinding(solver as unknown as GpuSolverLike, "physics.gpuAvbd", GPU_AVBD_CPU_BUDGET,
        () => `${solver.bodies.length} blocks, ${GPU_AVBD_CPU_BUDGET.iterations} iterations, ${GPU_AVBD_CPU_BUDGET.substeps} substep`)
    : undefined;
  if (solver instanceof GpuAvbdSolver) solver.enableGpuDisplay(batches.map((batch) => batch.bodyIndices));
  const driver = new AvbdFragmentDriver<GpuAvbdStepStats | AvbdStepStats>("physics.gpuAvbd", solver, batches, options, gpu,
    solver instanceof GpuAvbdSolver ? () => solver.gpuDisplayBuffers() : undefined);
  return new AuraGpuAvbdNodeBuilder(attachSimDriver(node, driver), solver, resolvedMode, driver);
}
