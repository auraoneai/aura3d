/**
 * Aura3D 6.4.0 — Public 1-Line GPU Physics Scene Builders (`WP-13`).
 *
 * Pure, tree-shakeable scene builders for:
 *  - `physicsDeformable`: 26.8 KB FP16 WebGPU 3-level multigrid deformable mesh (`softbody`, `hairRods`, `tearingCloth`)
 *  - `physicsMpm`: 100k-particle WebGPU MLS-MPM continuum (`snow`, `sand`, `jelly`, `ink`, `mud`)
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
  MLS_MPM_WGSL,
  MlsMpmSolver,
  NEURAL_DEFORMABLE_WGSL,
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
import { group } from "./groups.js";
import { primitive } from "./primitives.js";
import type {
  AuraColor,
  AuraEffectNode,
  AuraGroupNode,
  AuraMaterialSpec,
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

export interface PhysicsDeformableOptions {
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
        ...(pinnedIndices ? { pinnedIndices } : {})
      };
    }
    if (mesh.kind === "primitive" && mesh.geometry) {
      const norm = normalizeGeometryAttributes(mesh.geometry);
      return {
        positions: norm.positions,
        indices: norm.indices,
        ...(pinnedIndices ? { pinnedIndices } : {})
      };
    }
    return pinnedIndices ? { pinnedIndices } : undefined;
  }
  const input = mesh as DeformableMeshInput;
  return pinnedIndices ? { ...input, pinnedIndices } : input;
}

export class AuraDeformableNodeBuilder extends AuraNodeBuilder<AuraPrimitiveNode> {
  readonly solver: NeuralDeformableSolver;
  readonly wgsl: string;

  constructor(node: AuraPrimitiveNode, solver: NeuralDeformableSolver) {
    super(node);
    this.solver = solver;
    this.wgsl = NEURAL_DEFORMABLE_WGSL;
  }

  step(dt: number): NeuralDeformableStepStats {
    return this.solver.step(dt);
  }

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

  const node = primitive("custom", {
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
    }
  }).toJSON();

  return new AuraDeformableNodeBuilder(node, solver);
}

/* ========================================================================= */
/* 2. physicsMpm                                                             */
/* ========================================================================= */

export interface PhysicsMpmOptions {
  readonly material?: MlsMpmMaterialPreset;
  readonly particles?: number;
  readonly cpuParticleCap?: number;
  readonly gridResolution?: number;
  readonly bounds?: MlsMpmBounds;
  readonly gravity?: AuraVec3;
  readonly substeps?: number;
  readonly boundaryMode?: MlsMpmBoundaryMode;
  readonly color?: AuraColor;
  readonly name?: string;
  readonly position?: AuraVec3;
}

export class AuraMpmNodeBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly solver: MlsMpmSolver;
  readonly wgsl: string;

  constructor(node: AuraEffectNode, solver: MlsMpmSolver) {
    super(node);
    this.solver = solver;
    this.wgsl = MLS_MPM_WGSL;
  }

  step(dt: number): MlsMpmStepMetrics {
    return this.solver.step(dt);
  }

  emitBlock(
    center: AuraVec3,
    counts: readonly [number, number, number],
    spacing?: number,
    velocity?: AuraVec3
  ): number {
    return this.solver.emitBlock(center, counts, spacing, velocity);
  }

  emitSphere(center: AuraVec3, radius: number, spacing?: number, velocity?: AuraVec3): number {
    return this.solver.emitSphere(center, radius, spacing, velocity);
  }

  attachWebGpuDevice(device: WebGpuComputeDeviceLike): boolean {
    return this.solver.attachWebGpuDevice(device);
  }
}

/** 1-line WebGPU 100k-particle MLS-MPM continuum solver node (`"snow" | "sand" | "jelly" | "ink" | "mud"`). */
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

  const node = {
    kind: "effect" as const,
    effect: "particles" as const,
    name: options.name ?? `mpm-${material}`,
    ...(options.position ? { position: options.position } : {}),
    particleCount: solver.requestedParticles,
    color: colorHex,
    softParticles: material === "snow" || material === "ink",
    materialMode: material === "ink" || material === "jelly" ? "soft-alpha" : "opaque",
    userData: {
      auraPhysics: "mls-mpm",
      material,
      requestedParticles: solver.requestedParticles,
      cpuFallbackCap: solver.maxParticles,
      bounds: solver.bounds,
      gridDims: solver.gridDims,
      boundaryMode: solver.boundaryMode
    }
  } as unknown as AuraEffectNode;

  return new AuraMpmNodeBuilder(node, solver);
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

export interface PhysicsGpuAvbdOptions {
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

export class AuraGpuAvbdNodeBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly solver: GpuAvbdSolver | AvbdStructureSolver;
  readonly solverMode: "gpu-avbd" | "cpu-avbd";
  readonly wgsl: string;

  constructor(node: AuraGroupNode, solver: GpuAvbdSolver | AvbdStructureSolver, solverMode: "gpu-avbd" | "cpu-avbd") {
    super(node);
    this.solver = solver;
    this.solverMode = solverMode;
    this.wgsl = GPU_AVBD_WGSL;
  }

  step(dt: number): GpuAvbdStepStats | AvbdStepStats {
    return this.solver.step(dt);
  }

  applyImpulse(bodyIndex: number, impulse: AuraVec3, worldPoint?: AuraVec3): void {
    this.solver.applyImpulse(bodyIndex, impulse, worldPoint);
  }

  applyExplosion(center: AuraVec3, radius: number, impulseStrength: number): void {
    this.solver.applyExplosion(center, radius, impulseStrength);
  }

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

  const children = solver.bodies.map((body) =>
    primitive("box", {
      name: body.id,
      position: [...body.position] as AuraVec3,
      quaternion: [...body.rotation] as [number, number, number, number],
      size: [body.halfExtents[0] * 2, body.halfExtents[1] * 2, body.halfExtents[2] * 2],
      material: GPU_AVBD_PBR[body.material],
      castShadow: body.material !== "glass",
      receiveShadow: true
    })
  );

  const root = group(options.name ?? `destructible-${resolvedMode}-${matPreset}`, children, {
    position: options.position,
    userData: {
      auraPhysics: resolvedMode,
      material: matPreset,
      blockCount: solver.bodies.length,
      weldCount: solver.welds.length,
      constraintColors: solver instanceof GpuAvbdSolver ? solver.constraintColoring.colorCount : 0,
      bodyColors: solver instanceof GpuAvbdSolver ? solver.bodyColoring.colorCount : 0,
      breakThreshold: options.breakThreshold ?? 1.0
    }
  }).toJSON();

  return new AuraGpuAvbdNodeBuilder(root, solver, resolvedMode);
}
