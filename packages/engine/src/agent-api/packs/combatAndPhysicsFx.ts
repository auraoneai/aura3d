/**
 * Aura3D 6.3.0 — 1-Line Combat VFX, Cloth Physics, AVBD Structural Destruction,
 * Solid Mesh Slicing & PBF Particle Fluid Scene Builders.
 *
 * Tree-shakeable standalone module (`0 B` minimal WebGL2 cube startup impact).
 * Reuses native dual WebGPU (WGSL) + WebGL2 (GLSL 300 es) VFX shaders from `@aura3d/rendering`
 * and deterministic tier-0 solvers from `@aura3d/physics`.
 */

import {
  BladeSlashRibbon,
  CLOTH_PRESETS,
  ClothSimulation,
  DepthSoftVfxShaders,
  ELEMENTAL_SPELL_KINDS,
  ELEMENTAL_SPELL_PRESETS,
  createBladeSlashShaderSpec,
  createDepthSoftParticleShaderSpec,
  createElementalSpellShaderSpec,
  getElementalSpellShaders,
  type BladeSlashRibbonOptions,
  type ClothCollider,
  type ClothPinMode,
  type ClothPreset,
  type CustomMaterialShaderDescriptor,
  type DualShaderStageSources,
  type ElementalSpellKind,
  type Vec3Tuple
} from "@aura3d/rendering";
import {
  AvbdStructureSolver,
  sliceMeshByPlane,
  type AvbdBlockSpec,
  type AvbdMaterialPreset,
  type AvbdStepStats,
  type AvbdWeldSpec,
  type SliceMeshOptions,
  type SliceableMeshData,
  type SlicedMeshHalf
} from "@aura3d/physics/solverless";
import {
  PbfFluidSolver,
  type PbfBounds,
  type PbfFluidMode,
  type PbfStepMetrics
} from "@aura3d/physics/solverless";
import {
  defineAuraCustomGeometry,
  defineAuraDynamicGeometry,
  normalizeGeometryAttributes,
  type AuraCustomGeometrySpec
} from "../RootGeometry.js";
import { auraColorToHex, parseAuraColorLinear } from "../color.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import { group } from "../nodes/groups.js";
import { primitive } from "../nodes/primitives.js";
import type {
  AuraColor,
  AuraCustomMaterialSpec,
  AuraEffectNode,
  AuraGroupNode,
  AuraMaterialSpec,
  AuraPrimitiveNode,
  AuraPrimitiveOptions,
  AuraVec3
} from "../nodes/types.js";

function toLinearRgb(color: AuraColor | Vec3Tuple | undefined, fallback: Vec3Tuple): Vec3Tuple {
  if (color === undefined) return fallback;
  if (Array.isArray(color) && color.length === 3) {
    return [Number(color[0]), Number(color[1]), Number(color[2])];
  }
  const rgba = parseAuraColorLinear(color as string | number);
  return [rgba[0], rgba[1], rgba[2]];
}

function toHexColor(color: AuraColor | undefined, fallback: string, where: string): string {
  if (color === undefined) return fallback;
  return auraColorToHex(color, where) as string;
}

function toCustomMaterial(spec: CustomMaterialShaderDescriptor): AuraMaterialSpec {
  return {
    kind: "custom",
    custom: spec as unknown as AuraCustomMaterialSpec
  };
}

/* ========================================================================= */
/* 1. effectsCloth                                                           */
/* ========================================================================= */

export interface EffectsClothOptions {
  readonly preset?: ClothPreset;
  readonly width?: number;
  readonly height?: number;
  readonly segmentsX?: number;
  readonly segmentsY?: number;
  readonly pinMode?: ClothPinMode;
  readonly pinnedIndices?: readonly number[];
  readonly wind?: AuraVec3;
  readonly gravity?: AuraVec3;
  readonly colliders?: readonly ClothCollider[];
  readonly color?: AuraColor;
  readonly name?: string;
  readonly position?: AuraVec3;
}

export class AuraClothNodeBuilder extends AuraNodeBuilder<AuraPrimitiveNode> {
  readonly simulation: ClothSimulation;

  constructor(node: AuraPrimitiveNode, simulation: ClothSimulation) {
    super(node);
    this.simulation = simulation;
  }

  step(dt: number): void {
    this.simulation.step(dt);
  }
}

/** 1-line deterministic Verlet/XPBD cloth mesh node (`"net" | "cape" | "flag" | "sail"`). */
export function effectsCloth(options: EffectsClothOptions = {}): AuraClothNodeBuilder {
  const preset: ClothPreset = options.preset ?? "flag";
  const presetDefaults = CLOTH_PRESETS[preset];
  if (!presetDefaults) {
    throw new RangeError(`effectsCloth: unsupported preset "${String(preset)}".`);
  }

  const simulation = new ClothSimulation({
    preset,
    width: options.width,
    height: options.height,
    segmentsX: options.segmentsX,
    segmentsY: options.segmentsY,
    pinMode: options.pinMode,
    pinnedIndices: options.pinnedIndices,
    wind: options.wind,
    gravity: options.gravity,
    colliders: options.colliders
  });

  const colorHex = toHexColor(options.color, presetDefaults.defaultColor, "effectsCloth({ color })");
  const geo = defineAuraDynamicGeometry({
    positions: simulation.positions,
    normals: simulation.normals,
    uvs: simulation.uvs,
    indices: simulation.indices
  });

  const mat: AuraMaterialSpec = {
    color: colorHex,
    roughness: preset === "net" ? 0.86 : preset === "sail" ? 0.78 : 0.72,
    metallic: 0,
    doubleSided: true,
    ...(preset === "net" ? { opacity: 0.84, alphaMode: "blend" as const } : {})
  };

  const node = primitive("custom", {
    name: options.name ?? `cloth-${preset}`,
    position: options.position,
    geometry: geo,
    material: mat,
    castShadow: preset !== "net",
    receiveShadow: true,
    userData: {
      auraVfx: "cloth",
      preset,
      width: simulation.width,
      height: simulation.height,
      segmentsX: simulation.segmentsX,
      segmentsY: simulation.segmentsY,
      pinMode: simulation.pinMode,
      color: colorHex
    }
  }).toJSON();

  return new AuraClothNodeBuilder(node, simulation);
}

/* ========================================================================= */
/* 2. effectsBladeSlash                                                      */
/* ========================================================================= */

export interface EffectsBladeSlashOptions extends BladeSlashRibbonOptions {
  readonly color?: AuraColor | Vec3Tuple;
  readonly coreColor?: AuraColor | Vec3Tuple;
  readonly intensity?: number;
  readonly progress?: number;
  readonly name?: string;
  readonly position?: AuraVec3;
}

export class AuraBladeSlashNodeBuilder extends AuraNodeBuilder<AuraPrimitiveNode> {
  readonly ribbon: BladeSlashRibbon;
  readonly shaderSpec: CustomMaterialShaderDescriptor;
  readonly shaders: DualShaderStageSources;

  constructor(node: AuraPrimitiveNode, ribbon: BladeSlashRibbon, shaderSpec: CustomMaterialShaderDescriptor) {
    super(node);
    this.ribbon = ribbon;
    this.shaderSpec = shaderSpec;
    this.shaders = DepthSoftVfxShaders.bladeSlash;
  }

  trigger(): void {
    this.ribbon.trigger();
  }

  update(dt: number): number {
    return this.ribbon.update(dt);
  }
}

/** 1-line swept 3D blade slash arc ribbon with dual GLSL/WGSL Fresnel + noise dissolution shader & hit-sparks. */
export function effectsBladeSlash(options: EffectsBladeSlashOptions = {}): AuraBladeSlashNodeBuilder {
  const ribbon = new BladeSlashRibbon({
    arcDeg: options.arcDeg,
    startAngleDeg: options.startAngleDeg,
    radius: options.radius,
    width: options.width,
    segments: options.segments,
    tiltDeg: options.tiltDeg,
    twistDeg: options.twistDeg,
    verticalArc: options.verticalArc,
    duration: options.duration,
    maxSparks: options.maxSparks
  });

  const colorRgb = toLinearRgb(options.color, [0.16, 0.72, 1.0]);
  const coreRgb = toLinearRgb(options.coreColor, [1.5, 1.75, 2.2]);
  const shaderSpec = createBladeSlashShaderSpec({
    color: colorRgb,
    coreColor: coreRgb,
    intensity: options.intensity,
    progress: options.progress
  });

  const geo = defineAuraCustomGeometry({
    positions: ribbon.geometry.positions,
    normals: ribbon.geometry.normals,
    uvs: ribbon.geometry.uvs,
    indices: ribbon.geometry.indices
  });

  const node = primitive("custom", {
    name: options.name ?? "blade-slash-ribbon",
    position: options.position,
    geometry: geo,
    material: toCustomMaterial(shaderSpec),
    castShadow: false,
    receiveShadow: false,
    userData: {
      auraVfx: "blade-slash",
      arcDeg: ribbon.arcDeg,
      radius: ribbon.radius,
      duration: ribbon.duration
    }
  }).toJSON();

  return new AuraBladeSlashNodeBuilder(node, ribbon, shaderSpec);
}

/* ========================================================================= */
/* 3. effectsSpell                                                           */
/* ========================================================================= */

export interface EffectsSpellOptions {
  readonly color?: AuraColor | Vec3Tuple;
  readonly coreColor?: AuraColor | Vec3Tuple;
  readonly scale?: number;
  readonly speed?: number;
  readonly intensity?: number;
  readonly distortion?: number;
  readonly softFadeDistance?: number;
  readonly name?: string;
  readonly position?: AuraVec3;
}

export class AuraSpellNodeBuilder extends AuraNodeBuilder<AuraPrimitiveNode> {
  readonly spellKind: ElementalSpellKind;
  readonly shaderSpec: CustomMaterialShaderDescriptor;
  readonly shaders: DualShaderStageSources;

  constructor(node: AuraPrimitiveNode, spellKind: ElementalSpellKind, shaderSpec: CustomMaterialShaderDescriptor) {
    super(node);
    this.spellKind = spellKind;
    this.shaderSpec = shaderSpec;
    this.shaders = getElementalSpellShaders(spellKind);
  }
}

/** 1-line procedural GPU elemental spell node (dual GLSL 300 es + WGSL across all 8 spells). */
export function effectsSpell(kind: ElementalSpellKind, options: EffectsSpellOptions = {}): AuraSpellNodeBuilder {
  const preset = ELEMENTAL_SPELL_PRESETS[kind];
  if (!preset) {
    throw new RangeError(
      `effectsSpell: unsupported spell "${String(kind)}"; expected one of ${ELEMENTAL_SPELL_KINDS.join(", ")}.`
    );
  }

  const shaderSpec = createElementalSpellShaderSpec(kind, {
    primaryColor: options.color !== undefined ? toLinearRgb(options.color, preset.primaryColor) : preset.primaryColor,
    coreColor: options.coreColor !== undefined ? toLinearRgb(options.coreColor, preset.coreColor) : preset.coreColor,
    speed: options.speed,
    intensity: options.intensity,
    distortion: options.distortion,
    softFadeDistance: options.softFadeDistance
  });

  const scale = options.scale ?? preset.scale;
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new RangeError("effectsSpell: scale must be positive and finite.");
  }

  let carrierPrimitive: AuraPrimitiveNode["primitive"];
  let size: AuraVec3;
  switch (preset.geometryHint) {
    case "ribbon":
      carrierPrimitive = "plane";
      size = [scale * 3.0, 1, scale * 0.65];
      break;
    case "ring":
      carrierPrimitive = "plane";
      size = [scale * 2.0, 1, scale * 2.0];
      break;
    case "crystal":
      carrierPrimitive = "cone";
      size = [scale * 0.7, scale * 1.8, scale * 0.7];
      break;
    case "cylinder":
      carrierPrimitive = "cylinder";
      size = [scale * 1.2, scale * 3.2, scale * 1.2];
      break;
    default:
      carrierPrimitive = "sphere";
      size = [scale, scale, scale];
      break;
  }

  const node = primitive(carrierPrimitive, {
    name: options.name ?? `spell-${kind}`,
    position: options.position,
    size,
    material: toCustomMaterial(shaderSpec),
    castShadow: false,
    receiveShadow: false,
    userData: {
      auraVfx: "elemental-spell",
      spellKind: kind,
      scale
    }
  }).toJSON();

  return new AuraSpellNodeBuilder(node, kind, shaderSpec);
}

/* ========================================================================= */
/* 4. effectsSoftParticles                                                   */
/* ========================================================================= */

export interface EffectsSoftParticlesOptions {
  readonly count?: number;
  readonly color?: AuraColor;
  readonly size?: number;
  readonly softFadeDistance?: number;
  readonly blend?: "normal" | "additive";
  readonly opacity?: number;
  readonly intensity?: number;
  readonly name?: string;
  readonly position?: AuraVec3;
}

export class AuraSoftParticlesNodeBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly shaderSpec: CustomMaterialShaderDescriptor;
  readonly shaders: DualShaderStageSources;

  constructor(node: AuraEffectNode, shaderSpec: CustomMaterialShaderDescriptor) {
    super(node);
    this.shaderSpec = shaderSpec;
    this.shaders = DepthSoftVfxShaders.softParticle;
  }
}

/** 1-line depth-soft particle emitter node with dual GLSL 300 es + WGSL ground/wall intersection fade. */
export function effectsSoftParticles(options: EffectsSoftParticlesOptions = {}): AuraSoftParticlesNodeBuilder {
  const count = Math.max(1, Math.floor(options.count ?? 256));
  const size = options.size ?? 0.45;
  const softFadeDistance = options.softFadeDistance ?? 0.75;
  const blend = options.blend ?? "normal";
  if (!Number.isFinite(size) || size <= 0) throw new RangeError("effectsSoftParticles: size must be positive and finite.");
  if (!Number.isFinite(softFadeDistance) || softFadeDistance <= 0) {
    throw new RangeError("effectsSoftParticles: softFadeDistance must be positive and finite.");
  }

  const colorHex = toHexColor(options.color, "#cfe8ff", "effectsSoftParticles({ color })");
  const colorRgb = toLinearRgb(options.color, [0.78, 0.9, 1.0]);
  const shaderSpec = createDepthSoftParticleShaderSpec({
    color: colorRgb,
    opacity: options.opacity,
    intensity: options.intensity,
    softFadeDistance,
    depthEnabled: true,
    blend
  });

  const node = {
    kind: "effect" as const,
    effect: "particles" as const,
    name: options.name ?? "soft-particles",
    ...(options.position ? { position: options.position } : {}),
    particleCount: count,
    color: colorHex,
    size,
    softParticles: true,
    softFadeDistance,
    blend,
    materialMode: blend === "additive" ? "additive-glow" : "soft-alpha",
    intensity: options.intensity ?? 1.0
  } as unknown as AuraEffectNode;

  return new AuraSoftParticlesNodeBuilder(node, shaderSpec);
}

/* ========================================================================= */
/* 5. worldDestructible                                                      */
/* ========================================================================= */

export interface WorldDestructibleOptions {
  readonly material?: AvbdMaterialPreset;
  readonly blocks: readonly AvbdBlockSpec[];
  readonly welds?: readonly AvbdWeldSpec[];
  readonly breakThreshold?: number;
  readonly gravity?: AuraVec3;
  readonly groundY?: number;
  readonly iterations?: number;
  readonly substeps?: number;
  readonly name?: string;
  readonly position?: AuraVec3;
}

const DESTRUCTIBLE_PBR: Readonly<Record<AvbdMaterialPreset, AuraMaterialSpec>> = {
  timber: { color: "#9c6b43", roughness: 0.78, metallic: 0.02 },
  brick: { color: "#9e4b3a", roughness: 0.88, metallic: 0.02 },
  concrete: { color: "#8e9399", roughness: 0.84, metallic: 0.04 },
  glass: { color: "#d8f0ff", roughness: 0.08, metallic: 0, opacity: 0.42, alphaMode: "blend", ior: 1.52 }
};

export class AuraDestructibleNodeBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly solver: AvbdStructureSolver;

  constructor(node: AuraGroupNode, solver: AvbdStructureSolver) {
    super(node);
    this.solver = solver;
  }

  step(dt: number): AvbdStepStats {
    return this.solver.step(dt);
  }

  applyImpulse(bodyIndex: number, impulse: AuraVec3, worldPoint?: AuraVec3): void {
    this.solver.applyImpulse(bodyIndex, impulse, worldPoint);
  }

  applyExplosion(center: AuraVec3, radius: number, impulseStrength: number): void {
    this.solver.applyExplosion(center, radius, impulseStrength);
  }
}

/** 1-line AVBD load-bearing breakable structural group (`"timber" | "brick" | "concrete" | "glass"`). */
export function worldDestructible(options: WorldDestructibleOptions): AuraDestructibleNodeBuilder {
  const matPreset: AvbdMaterialPreset = options.material ?? "brick";
  if (!DESTRUCTIBLE_PBR[matPreset]) {
    throw new RangeError(`worldDestructible: unsupported material "${String(matPreset)}".`);
  }
  if (!Array.isArray(options.blocks) || options.blocks.length === 0) {
    throw new RangeError("worldDestructible: blocks must contain at least one block spec.");
  }

  const solver = new AvbdStructureSolver({
    material: matPreset,
    breakThreshold: options.breakThreshold,
    gravity: options.gravity,
    groundY: options.groundY,
    iterations: options.iterations,
    substeps: options.substeps
  }).createStructure(options.blocks, options.welds);

  const children = solver.bodies.map((body) =>
    primitive("box", {
      name: body.id,
      position: [...body.position] as AuraVec3,
      quaternion: [...body.rotation] as [number, number, number, number],
      size: [body.halfExtents[0] * 2, body.halfExtents[1] * 2, body.halfExtents[2] * 2],
      material: DESTRUCTIBLE_PBR[body.material],
      castShadow: body.material !== "glass",
      receiveShadow: true
    })
  );

  const root = group(options.name ?? `destructible-${matPreset}`, children, {
    position: options.position,
    userData: {
      auraPhysics: "avbd-destructible",
      material: matPreset,
      blockCount: solver.bodies.length,
      weldCount: solver.welds.length,
      breakThreshold: options.breakThreshold ?? 1.0
    }
  }).toJSON();

  return new AuraDestructibleNodeBuilder(root, solver);
}

/* ========================================================================= */
/* 6. geometrySliceSolid                                                     */
/* ========================================================================= */

export interface GeometrySliceSolidResult {
  readonly positive: AuraCustomGeometrySpec;
  readonly negative: AuraCustomGeometrySpec;
  readonly cutLoopCount: number;
  readonly planeNormal: readonly [number, number, number];
  readonly planeOffset: number;
  readonly positiveStats: { readonly outerTriangles: number; readonly capTriangles: number };
  readonly negativeStats: { readonly outerTriangles: number; readonly capTriangles: number };
  positiveNode(options?: Omit<AuraPrimitiveOptions, "geometry">): AuraNodeBuilder<AuraPrimitiveNode>;
  negativeNode(options?: Omit<AuraPrimitiveOptions, "geometry">): AuraNodeBuilder<AuraPrimitiveNode>;
}

function halfToCustomGeometrySpec(half: SlicedMeshHalf): AuraCustomGeometrySpec {
  return defineAuraCustomGeometry({
    positions: half.positions,
    normals: half.normals,
    uvs: half.uvs,
    indices: half.indices,
    groups: half.groups.map((g) => ({ start: g.start, count: g.count, materialIndex: g.materialIndex }))
  });
}

/** 1-line exact runtime solid mesh plane-slicer returning closed capped `{ positive, negative }` geometries. */
export function geometrySliceSolid(
  geometryInput: AuraCustomGeometrySpec | SliceableMeshData,
  planeNormal: AuraVec3,
  planeOffset: number,
  options: SliceMeshOptions = {}
): GeometrySliceSolidResult {
  let meshData: SliceableMeshData;
  if ("kind" in geometryInput && geometryInput.kind === "aura-custom-geometry") {
    const normalized = normalizeGeometryAttributes(geometryInput);
    meshData = {
      positions: normalized.positions,
      normals: normalized.normals,
      uvs: normalized.uvs,
      indices: normalized.indices
    };
  } else {
    meshData = geometryInput as SliceableMeshData;
  }

  const sliced = sliceMeshByPlane(meshData, planeNormal, planeOffset, options);
  const positive = halfToCustomGeometrySpec(sliced.positive);
  const negative = halfToCustomGeometrySpec(sliced.negative);

  return {
    positive,
    negative,
    cutLoopCount: sliced.cutLoopCount,
    planeNormal: sliced.planeNormal,
    planeOffset: sliced.planeOffset,
    positiveStats: {
      outerTriangles: sliced.positive.outerTriangleCount,
      capTriangles: sliced.positive.capTriangleCount
    },
    negativeStats: {
      outerTriangles: sliced.negative.outerTriangleCount,
      capTriangles: sliced.negative.capTriangleCount
    },
    positiveNode: (nodeOpts = {}) => primitive("custom", { ...nodeOpts, geometry: positive }),
    negativeNode: (nodeOpts = {}) => primitive("custom", { ...nodeOpts, geometry: negative })
  };
}

/* ========================================================================= */
/* 7. physicsParticleFluids                                                  */
/* ========================================================================= */

export interface PhysicsParticleFluidsOptions {
  readonly mode?: PbfFluidMode;
  readonly maxParticles?: number;
  readonly bounds?: PbfBounds;
  readonly viscosity?: number;
  readonly smoothingRadius?: number;
  readonly restDensity?: number;
  readonly gravity?: AuraVec3;
  readonly stiffness?: number;
  readonly buoyancy?: number;
  readonly turbulence?: number;
  readonly color?: AuraColor;
  readonly name?: string;
  readonly position?: AuraVec3;
}

const FLUID_DEFAULT_COLORS: Readonly<Record<PbfFluidMode, string>> = {
  liquid: "#2ea8ff",
  jelly: "#ff4f9a",
  smoke: "#cbd5e1"
};

export class AuraParticleFluidsNodeBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly solver: PbfFluidSolver;

  constructor(node: AuraEffectNode, solver: PbfFluidSolver) {
    super(node);
    this.solver = solver;
  }

  step(dt: number): PbfStepMetrics {
    return this.solver.step(dt);
  }

  emitBlock(center: AuraVec3, counts: readonly [number, number, number], spacing?: number): number {
    return this.solver.emitBlock(center, counts, spacing);
  }
}

/** 1-line spatial-hash PBF/XPBD particle fluid, soft-body jelly, or buoyant smoke solver node. */
export function physicsParticleFluids(options: PhysicsParticleFluidsOptions = {}): AuraParticleFluidsNodeBuilder {
  const mode: PbfFluidMode = options.mode ?? "liquid";
  const solver = new PbfFluidSolver({
    mode,
    maxParticles: options.maxParticles,
    bounds: options.bounds,
    viscosity: options.viscosity,
    smoothingRadius: options.smoothingRadius,
    restDensity: options.restDensity,
    gravity: options.gravity,
    stiffness: options.stiffness,
    buoyancy: options.buoyancy,
    turbulence: options.turbulence
  });

  const colorHex = toHexColor(options.color, FLUID_DEFAULT_COLORS[mode], "physicsParticleFluids({ color })");
  const node = {
    kind: "effect" as const,
    effect: "particles" as const,
    name: options.name ?? `pbf-fluid-${mode}`,
    ...(options.position ? { position: options.position } : {}),
    particleCount: solver.maxParticles,
    color: colorHex,
    softParticles: mode === "smoke",
    materialMode: mode === "smoke" ? "soft-alpha" : "additive-glow",
    userData: {
      auraPhysics: "pbf-fluid",
      mode,
      maxParticles: solver.maxParticles,
      bounds: solver.bounds,
      viscosity: solver.viscosity
    }
  } as unknown as AuraEffectNode;

  return new AuraParticleFluidsNodeBuilder(node, solver);
}
