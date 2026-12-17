/**
 * Aura3D 6.4.1 (WP-10) — Public Pure Builders for Living Worlds:
 *   - `worldFlock`            — 1M+ spatial-hash GPU boids (birds, fish-school, butterflies)
 *   - `worldLeaves`           — turbulent curl-wind sakura, autumn leaves & confetti
 *   - `worldFireflies`        — Kuramoto phase-synchronized bioluminescent fireflies
 *   - `worldCrowd`            — 1-draw-call GPU VAT + animated octahedral impostor crowds
 *   - `lodOctahedralImpostor` — universal 64/144-view hemi-octahedral impostor LOD
 *   - `worldFoliageRustle`    — proximity-reactive damped-spring foliage rustle
 *   - `worldUnderstory`       — layered ferns, shrubs, hanging ivy & distance-adaptive alpha
 *   - `worldLivingTree`       — 38 botanical species + 3-tier hierarchical wind/contact physics
 *
 * Pure, deterministic, zero top-level side effects, zero Three.js.
 */

import type { ShaderSources } from "@aura3d/rendering";
import {
  BOIDS_MAX_COUNT,
  BOID_PRESETS,
  BOID_PRESET_CONFIGS,
  BOTANICAL_SPECIES_38,
  BOTANICAL_SPECIES_38_MAP,
  BOTANICAL_SPECIES_IDS,
  BotanicalUnderstoryField,
  CROWD_MAX_COUNT,
  CROWD_STANDARD_CLIPS,
  FIREFLIES_MAX_COUNT,
  FoliageRustleField,
  GpuCrowdController,
  KuramotoFirefliesField,
  LEAVES_MAX_COUNT,
  LEAF_PRESETS,
  LEAF_PRESET_CONFIGS,
  LivingTreePhysicsController,
  OCTAHEDRAL_VIEW_COUNTS,
  OctahedralImpostorBaker,
  SpatialHashBoidsSystem,
  SwirlingLeavesField,
  bakeAnimatedCrowdImpostorAtlas,
  bakeVertexAnimationTexture,
  computeAlphaCoverage,
  computeDistanceAdaptiveAlphaCutoff,
  computeExclusivePrefixSum,
  createBoidMeshGeometry,
  createBoidsComputeShaders,
  createBoidsRenderShaderSources,
  createCrowdImpostorShaderSources,
  createCrowdVatShaderSources,
  createFirefliesShaderSources,
  createOctahedralImpostorShaderSources,
  createSpectatorProxyMesh,
  createStandardCrowdClips,
  createSwirlingLeavesShaderSources,
  float16ToFloat32,
  float32ToFloat16,
  generateBotanicalTreeProxyMesh,
  generateCoveragePreservingMipChain,
  generateStadiumSeats,
  getBotanicalSpecies,
  octahedralDecode,
  octahedralEncode,
  sampleOctahedralTriplet,
  sampleVatVertexAtTime,
  unpackVatVertexFrame,
  type AnimatedCrowdImpostorOptions,
  type BakedAnimatedCrowdImpostorAtlas,
  type BakedOctahedralImpostorAtlas,
  type BakedVatAtlas,
  type BoidCollider,
  type BoidMeshGeometry,
  type BoidPreset,
  type BoidPresetConfig,
  type BoidSnapshot,
  type BoidsBounds,
  type BoidsComputePipelineSources,
  type BoidsSimulationMetrics,
  type BotanicalArchetype,
  type BotanicalBiomeGroup,
  type BotanicalSpeciesDescriptor,
  type BotanicalSpeciesId,
  type BotanicalUnderstoryOptions,
  type CrowdLodClassification,
  type CrowdRenderMode,
  type CrowdStandardClipName,
  type DistanceAdaptiveAlphaOptions,
  type FoliageRustleInteractor,
  type FoliageRustleOptions,
  type FoliageRustleSample,
  type GpuCrowdControllerOptions,
  type KuramotoFirefliesOptions,
  type KuramotoOrderParameter,
  type LeafPreset,
  type LeafPresetConfig,
  type LivingTreePhysicsOptions,
  type LivingTreePhysicsState,
  type OctahedralBakeOptions,
  type OctahedralMeshInput,
  type OctahedralMipLevel,
  type OctahedralParallaxSample,
  type OctahedralRgb,
  type OctahedralVec3,
  type OctahedralViewCount,
  type OctahedralViewTriplet,
  type OctahedralWorkerJobPayload,
  type SpatialHashBoidsOptions,
  type SpatialHashIndex,
  type SpectatorProxyMesh,
  type StadiumSeatingOptions,
  type SwirlingLeavesOptions,
  type UnderstoryFernInstance,
  type UnderstoryIvyTendril,
  type UnderstoryShrubInstance,
  type VatAnimationClipInput,
  type VatBakeOptions,
  type VatClipRange,
  type VatClipTrack,
  type VatMeshInput,
  type VatMorphTarget,
  type VatTextureFormat,
  type VatVertexSample
} from "@aura3d/rendering/world";
import type { AuraAssetRef, AuraColor, AuraVec3 } from "../nodes/types.js";
import { parsePureAuraColorLinear } from "../sceneMathCore.js";
import type { AuraWorldNodeBase } from "./types.js";
import { AuraWorldNodeBuilder } from "./worldNodeBuilder.js";

export {
  BOIDS_MAX_COUNT,
  BOID_PRESETS,
  BOID_PRESET_CONFIGS,
  BOTANICAL_SPECIES_38,
  BOTANICAL_SPECIES_38_MAP,
  BOTANICAL_SPECIES_IDS,
  BotanicalUnderstoryField,
  CROWD_MAX_COUNT,
  CROWD_STANDARD_CLIPS,
  FIREFLIES_MAX_COUNT,
  FoliageRustleField,
  GpuCrowdController,
  KuramotoFirefliesField,
  LEAVES_MAX_COUNT,
  LEAF_PRESETS,
  LEAF_PRESET_CONFIGS,
  LivingTreePhysicsController,
  OCTAHEDRAL_VIEW_COUNTS,
  OctahedralImpostorBaker,
  SpatialHashBoidsSystem,
  SwirlingLeavesField,
  bakeAnimatedCrowdImpostorAtlas,
  bakeVertexAnimationTexture,
  computeAlphaCoverage,
  computeDistanceAdaptiveAlphaCutoff,
  computeExclusivePrefixSum,
  createBoidMeshGeometry,
  createBoidsComputeShaders,
  createBoidsRenderShaderSources,
  createCrowdImpostorShaderSources,
  createCrowdVatShaderSources,
  createFirefliesShaderSources,
  createOctahedralImpostorShaderSources,
  createSpectatorProxyMesh,
  createStandardCrowdClips,
  createSwirlingLeavesShaderSources,
  float16ToFloat32,
  float32ToFloat16,
  generateBotanicalTreeProxyMesh,
  generateCoveragePreservingMipChain,
  generateStadiumSeats,
  getBotanicalSpecies,
  octahedralDecode,
  octahedralEncode,
  sampleOctahedralTriplet,
  sampleVatVertexAtTime,
  unpackVatVertexFrame
};

export type {
  AnimatedCrowdImpostorOptions,
  BakedAnimatedCrowdImpostorAtlas,
  BakedOctahedralImpostorAtlas,
  BakedVatAtlas,
  BoidCollider,
  BoidMeshGeometry,
  BoidPreset,
  BoidPresetConfig,
  BoidSnapshot,
  BoidsBounds,
  BoidsComputePipelineSources,
  BoidsSimulationMetrics,
  BotanicalArchetype,
  BotanicalBiomeGroup,
  BotanicalSpeciesDescriptor,
  BotanicalSpeciesId,
  BotanicalUnderstoryOptions,
  CrowdLodClassification,
  CrowdRenderMode,
  CrowdStandardClipName,
  DistanceAdaptiveAlphaOptions,
  FoliageRustleInteractor,
  FoliageRustleOptions,
  FoliageRustleSample,
  GpuCrowdControllerOptions,
  KuramotoFirefliesOptions,
  KuramotoOrderParameter,
  LeafPreset,
  LeafPresetConfig,
  LivingTreePhysicsOptions,
  LivingTreePhysicsState,
  OctahedralBakeOptions,
  OctahedralMeshInput,
  OctahedralMipLevel,
  OctahedralParallaxSample,
  OctahedralRgb,
  OctahedralVec3,
  OctahedralViewCount,
  OctahedralViewTriplet,
  OctahedralWorkerJobPayload,
  SpatialHashBoidsOptions,
  SpatialHashIndex,
  SpectatorProxyMesh,
  StadiumSeatingOptions,
  SwirlingLeavesOptions,
  UnderstoryFernInstance,
  UnderstoryIvyTendril,
  UnderstoryShrubInstance,
  VatAnimationClipInput,
  VatBakeOptions,
  VatClipRange,
  VatClipTrack,
  VatMeshInput,
  VatMorphTarget,
  VatTextureFormat,
  VatVertexSample
};

/* -------------------------------------------------------------------------- */
/* Internal Pure Helpers                                                      */
/* -------------------------------------------------------------------------- */

function toVec3(v: AuraVec3): readonly [number, number, number] {
  return [v[0], v[1], v[2]];
}

function resolveRgb(
  color: AuraColor | readonly [number, number, number] | undefined,
  fallback: readonly [number, number, number]
): readonly [number, number, number] {
  if (color === undefined) return fallback;
  if (Array.isArray(color) && color.length === 3) {
    return [color[0], color[1], color[2]];
  }
  const [r, g, b] = parsePureAuraColorLinear(color as AuraColor);
  return [r, g, b];
}

function normalizeRustleInteractors(raw: readonly unknown[]): FoliageRustleInteractor[] {
  const out: FoliageRustleInteractor[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item) continue;
    if (Array.isArray(item) && item.length >= 3 && typeof item[0] === "number") {
      out.push({ id: `interactor-${i}`, position: [item[0], item[1] as number, item[2] as number] });
      continue;
    }
    if (typeof item === "object") {
      const rec = item as Record<string, unknown>;
      const json = typeof rec.toJSON === "function" ? (rec.toJSON() as Record<string, unknown>) : rec;
      const pos = json.position ?? rec.position;
      if (Array.isArray(pos) && pos.length >= 3 && typeof pos[0] === "number") {
        const vel = json.velocity ?? rec.velocity;
        const radius = typeof json.radius === "number" ? json.radius : (typeof rec.radius === "number" ? rec.radius : undefined);
        out.push({
          id: typeof json.id === "string" ? json.id : `interactor-${i}`,
          position: [pos[0], pos[1] as number, pos[2] as number],
          ...(Array.isArray(vel) && vel.length >= 3 ? { velocity: [vel[0] as number, vel[1] as number, vel[2] as number] } : {}),
          ...(radius !== undefined ? { radius } : {})
        });
      }
    }
  }
  return out;
}

function describeTargetId(target: unknown, fallback: string): string {
  if (typeof target === "string" && target.length > 0) return target;
  if (target && typeof target === "object") {
    const rec = target as Record<string, unknown>;
    const json = typeof rec.toJSON === "function" ? (rec.toJSON() as Record<string, unknown>) : rec;
    if (typeof json.id === "string" && json.id.length > 0) return json.id;
    if (typeof json.name === "string" && json.name.length > 0) return json.name;
    if (typeof json.key === "string" && json.key.length > 0) return json.key;
  }
  return fallback;
}

/* -------------------------------------------------------------------------- */
/* 1. worldFlock                                                              */
/* -------------------------------------------------------------------------- */

export interface AuraWorldFlockOptions extends AuraWorldNodeBase, Omit<SpatialHashBoidsOptions, "bounds"> {
  readonly id?: string;
  readonly bounds?: AuraVec3 | BoidsBounds;
  readonly position?: AuraVec3;
}

export interface AuraWorldFlockNode extends AuraWorldNodeBase {
  readonly kind: "living-flock";
  readonly id: string;
  readonly options: AuraWorldFlockOptions;
  readonly position?: AuraVec3;
}

export interface AuraWorldFlockHandle {
  readonly id: string;
  readonly preset: BoidPreset;
  readonly system: SpatialHashBoidsSystem;
  readonly mesh: BoidMeshGeometry;
  readonly computeShaders: BoidsComputePipelineSources;
  readonly renderShaders: ShaderSources;
  step(dt: number): SpatialHashIndex;
  getMetrics(): BoidsSimulationMetrics;
  addCollider(collider: BoidCollider): void;
}

export type AuraWorldFlockBuilder = AuraWorldNodeBuilder<AuraWorldFlockNode> & {
  readonly handle: AuraWorldFlockHandle;
  readonly system: SpatialHashBoidsSystem;
  readonly step: AuraWorldFlockHandle["step"];
};

export function worldFlock(options: AuraWorldFlockOptions = {}): AuraWorldFlockBuilder {
  const { id: optId, name, diagnosticsLabel, position, bounds, ...boidsOpts } = options;
  const resolvedBounds: readonly [number, number, number] | BoidsBounds | undefined = bounds === undefined
    ? undefined
    : (Array.isArray(bounds) ? toVec3(bounds as AuraVec3) : (bounds as BoidsBounds));
  const system = new SpatialHashBoidsSystem({ ...boidsOpts, ...(resolvedBounds ? { bounds: resolvedBounds } : {}) });
  const mesh = createBoidMeshGeometry(system.preset);
  const computeShaders = createBoidsComputeShaders();
  const renderShaders = createBoidsRenderShaderSources();
  const id = optId ?? `flock-${system.preset}-${system.seed}`;

  const handle: AuraWorldFlockHandle = {
    id,
    preset: system.preset,
    system,
    mesh,
    computeShaders,
    renderShaders,
    step: (dt) => system.step(dt),
    getMetrics: () => system.getMetrics(),
    addCollider: (c) => system.addCollider(c)
  };
  const node: AuraWorldFlockNode = {
    kind: "living-flock",
    id,
    name: name ?? id,
    ...(diagnosticsLabel ? { diagnosticsLabel } : {}),
    ...(position ? { position } : {}),
    options
  };
  const builder = new AuraWorldNodeBuilder<AuraWorldFlockNode>({ ...node }) as AuraWorldFlockBuilder;
  Object.defineProperties(builder, {
    handle: { value: handle, enumerable: true },
    system: { value: system, enumerable: true },
    step: { value: handle.step, enumerable: true }
  });
  return builder;
}

/* -------------------------------------------------------------------------- */
/* 2. worldLeaves                                                             */
/* -------------------------------------------------------------------------- */

export interface AuraWorldLeavesOptions extends AuraWorldNodeBase, Omit<SwirlingLeavesOptions, "windDirection"> {
  readonly id?: string;
  readonly windDirection?: AuraVec3;
  readonly position?: AuraVec3;
}

export interface AuraWorldLeavesNode extends AuraWorldNodeBase {
  readonly kind: "living-leaves";
  readonly id: string;
  readonly options: AuraWorldLeavesOptions;
  readonly position?: AuraVec3;
}

export interface AuraWorldLeavesHandle {
  readonly id: string;
  readonly preset: LeafPreset;
  readonly field: SwirlingLeavesField;
  readonly shaderSources: ShaderSources;
  step(dt: number): void;
  packInstanceBuffer(out?: Float32Array): Float32Array;
}

export type AuraWorldLeavesBuilder = AuraWorldNodeBuilder<AuraWorldLeavesNode> & {
  readonly handle: AuraWorldLeavesHandle;
  readonly field: SwirlingLeavesField;
  readonly step: AuraWorldLeavesHandle["step"];
};

export function worldLeaves(options: AuraWorldLeavesOptions = {}): AuraWorldLeavesBuilder {
  const { id: optId, name, diagnosticsLabel, position, windDirection, ...leafOpts } = options;
  const field = new SwirlingLeavesField({
    ...leafOpts,
    ...(windDirection ? { windDirection: toVec3(windDirection) } : {})
  });
  const shaderSources = createSwirlingLeavesShaderSources();
  const id = optId ?? `leaves-${field.preset}-${field.seed}`;

  const handle: AuraWorldLeavesHandle = {
    id,
    preset: field.preset,
    field,
    shaderSources,
    step: (dt) => field.step(dt),
    packInstanceBuffer: (out) => field.packInstanceBuffer(out)
  };
  const node: AuraWorldLeavesNode = {
    kind: "living-leaves",
    id,
    name: name ?? id,
    ...(diagnosticsLabel ? { diagnosticsLabel } : {}),
    ...(position ? { position } : {}),
    options
  };
  const builder = new AuraWorldNodeBuilder<AuraWorldLeavesNode>({ ...node }) as AuraWorldLeavesBuilder;
  Object.defineProperties(builder, {
    handle: { value: handle, enumerable: true },
    field: { value: field, enumerable: true },
    step: { value: handle.step, enumerable: true }
  });
  return builder;
}

/* -------------------------------------------------------------------------- */
/* 3. worldFireflies                                                          */
/* -------------------------------------------------------------------------- */

export interface AuraWorldFirefliesOptions extends AuraWorldNodeBase, Omit<KuramotoFirefliesOptions, "color" | "area"> {
  readonly id?: string;
  readonly color?: AuraColor | readonly [number, number, number];
  readonly area?: AuraVec3;
  readonly position?: AuraVec3;
}

export interface AuraWorldFirefliesNode extends AuraWorldNodeBase {
  readonly kind: "living-fireflies";
  readonly id: string;
  readonly options: AuraWorldFirefliesOptions;
  readonly position?: AuraVec3;
}

export interface AuraWorldFirefliesHandle {
  readonly id: string;
  readonly field: KuramotoFirefliesField;
  readonly shaderSources: ShaderSources;
  step(dt: number): KuramotoOrderParameter;
  computeOrderParameter(): KuramotoOrderParameter;
  packInstanceBuffer(out?: Float32Array): Float32Array;
}

export type AuraWorldFirefliesBuilder = AuraWorldNodeBuilder<AuraWorldFirefliesNode> & {
  readonly handle: AuraWorldFirefliesHandle;
  readonly field: KuramotoFirefliesField;
  readonly step: AuraWorldFirefliesHandle["step"];
};

export function worldFireflies(options: AuraWorldFirefliesOptions = {}): AuraWorldFirefliesBuilder {
  const { id: optId, name, diagnosticsLabel, position, color, area, ...ffOpts } = options;
  const field = new KuramotoFirefliesField({
    ...ffOpts,
    color: resolveRgb(color, [0.78, 1.0, 0.28]),
    ...(area ? { area: toVec3(area) } : {})
  });
  const shaderSources = createFirefliesShaderSources();
  const id = optId ?? `fireflies-${field.seed}`;

  const handle: AuraWorldFirefliesHandle = {
    id,
    field,
    shaderSources,
    step: (dt) => field.step(dt),
    computeOrderParameter: () => field.computeOrderParameter(),
    packInstanceBuffer: (out) => field.packInstanceBuffer(out)
  };
  const node: AuraWorldFirefliesNode = {
    kind: "living-fireflies",
    id,
    name: name ?? id,
    ...(diagnosticsLabel ? { diagnosticsLabel } : {}),
    ...(position ? { position } : {}),
    options
  };
  const builder = new AuraWorldNodeBuilder<AuraWorldFirefliesNode>({ ...node }) as AuraWorldFirefliesBuilder;
  Object.defineProperties(builder, {
    handle: { value: handle, enumerable: true },
    field: { value: field, enumerable: true },
    step: { value: handle.step, enumerable: true }
  });
  return builder;
}

/* -------------------------------------------------------------------------- */
/* 4. worldCrowd                                                              */
/* -------------------------------------------------------------------------- */

export interface AuraWorldCrowdOptions extends AuraWorldNodeBase, Omit<GpuCrowdControllerOptions, "seats"> {
  readonly id?: string;
  readonly model?: AuraAssetRef | string;
  readonly seats?: readonly AuraVec3[];
  readonly vatFormat?: VatTextureFormat;
  readonly position?: AuraVec3;
}

export interface AuraWorldCrowdNode extends AuraWorldNodeBase {
  readonly kind: "living-crowd";
  readonly id: string;
  readonly model?: AuraAssetRef | string;
  readonly options: AuraWorldCrowdOptions;
  readonly position?: AuraVec3;
}

export interface AuraWorldCrowdHandle {
  readonly id: string;
  readonly mode: CrowdRenderMode;
  readonly controller: GpuCrowdController;
  readonly proxyMesh: SpectatorProxyMesh;
  readonly vatAtlas: BakedVatAtlas;
  readonly impostorAtlas: BakedAnimatedCrowdImpostorAtlas | null;
  readonly vatShaders: ShaderSources;
  readonly impostorShaders: ShaderSources;
  step(dt: number): void;
  classifyLod(cameraPosition: AuraVec3): CrowdLodClassification;
  triggerStadiumWave(startAngleRad?: number, angularSpeedRad?: number, widthRad?: number): void;
  setExcitement(level: number): void;
}

export type AuraWorldCrowdBuilder = AuraWorldNodeBuilder<AuraWorldCrowdNode> & {
  readonly handle: AuraWorldCrowdHandle;
  readonly controller: GpuCrowdController;
  readonly step: AuraWorldCrowdHandle["step"];
};

export function worldCrowd(options: AuraWorldCrowdOptions = {}): AuraWorldCrowdBuilder {
  const { id: optId, name, diagnosticsLabel, position, model, seats, vatFormat, ...crowdOpts } = options;
  const controller = new GpuCrowdController({
    ...crowdOpts,
    ...(seats ? { seats: seats.map(toVec3) } : {})
  });
  const proxyMesh = createSpectatorProxyMesh();
  const clipNames = controller.clips.filter((c): c is CrowdStandardClipName =>
    (CROWD_STANDARD_CLIPS as readonly string[]).includes(c)
  );
  const clipDefs = createStandardCrowdClips(clipNames.length > 0 ? clipNames : undefined);
  const vatAtlas = bakeVertexAnimationTexture(proxyMesh, clipDefs, {
    fps: 12,
    format: vatFormat ?? "rgba16f"
  });
  const impostorAtlas = controller.mode === "vat"
    ? null
    : bakeAnimatedCrowdImpostorAtlas(proxyMesh, vatAtlas, { viewGridDim: 6, poseFramesPerClip: 2, tileResolution: 8 });
  const vatShaders = createCrowdVatShaderSources();
  const impostorShaders = createCrowdImpostorShaderSources();
  const id = optId ?? `crowd-${controller.mode}-${controller.seed}`;

  const handle: AuraWorldCrowdHandle = {
    id,
    mode: controller.mode,
    controller,
    proxyMesh,
    vatAtlas,
    impostorAtlas,
    vatShaders,
    impostorShaders,
    step: (dt) => controller.step(dt),
    classifyLod: (cam) => controller.classifyLod(toVec3(cam)),
    triggerStadiumWave: (start, speed, width) => controller.triggerStadiumWave(start, speed, width),
    setExcitement: (lvl) => controller.setExcitement(lvl)
  };
  const node: AuraWorldCrowdNode = {
    kind: "living-crowd",
    id,
    name: name ?? id,
    ...(model !== undefined ? { model } : {}),
    ...(diagnosticsLabel ? { diagnosticsLabel } : {}),
    ...(position ? { position } : {}),
    options
  };
  const builder = new AuraWorldNodeBuilder<AuraWorldCrowdNode>({ ...node }) as AuraWorldCrowdBuilder;
  Object.defineProperties(builder, {
    handle: { value: handle, enumerable: true },
    controller: { value: controller, enumerable: true },
    step: { value: handle.step, enumerable: true }
  });
  return builder;
}

/* -------------------------------------------------------------------------- */
/* 5. lodOctahedralImpostor                                                   */
/* -------------------------------------------------------------------------- */

export type AuraOctahedralImpostorTarget =
  | AuraAssetRef
  | OctahedralMeshInput
  | BotanicalSpeciesId
  | { readonly id?: string; readonly mesh?: OctahedralMeshInput; readonly species?: BotanicalSpeciesId; readonly toJSON?: () => unknown }
  | string;

export interface AuraOctahedralImpostorOptions extends AuraWorldNodeBase, OctahedralBakeOptions {
  readonly id?: string;
  readonly position?: AuraVec3;
}

export interface AuraOctahedralImpostorNode extends AuraWorldNodeBase {
  readonly kind: "lod-octahedral-impostor";
  readonly id: string;
  readonly targetId: string;
  readonly options: AuraOctahedralImpostorOptions;
  readonly position?: AuraVec3;
}

export interface AuraOctahedralImpostorHandle {
  readonly id: string;
  readonly targetId: string;
  readonly baker: OctahedralImpostorBaker;
  readonly atlas: BakedOctahedralImpostorAtlas | null;
  readonly shaderSources: ShaderSources;
  bake(mesh: OctahedralMeshInput): BakedOctahedralImpostorAtlas;
  bakeAsync(mesh: OctahedralMeshInput): Promise<BakedOctahedralImpostorAtlas>;
}

export type AuraOctahedralImpostorBuilder = AuraWorldNodeBuilder<AuraOctahedralImpostorNode> & {
  readonly handle: AuraOctahedralImpostorHandle;
  readonly baker: OctahedralImpostorBaker;
  readonly atlas: BakedOctahedralImpostorAtlas | null;
};

function extractTargetMesh(target: AuraOctahedralImpostorTarget): OctahedralMeshInput | null {
  if (typeof target === "string" && target in BOTANICAL_SPECIES_38_MAP) {
    return generateBotanicalTreeProxyMesh(target as BotanicalSpeciesId);
  }
  if (target && typeof target === "object") {
    const rec = target as Record<string, unknown>;
    if (rec.positions instanceof Float32Array && (rec.indices instanceof Uint16Array || rec.indices instanceof Uint32Array)) {
      return rec as unknown as OctahedralMeshInput;
    }
    if (rec.mesh && typeof rec.mesh === "object") {
      return rec.mesh as OctahedralMeshInput;
    }
    if (typeof rec.species === "string" && rec.species in BOTANICAL_SPECIES_38_MAP) {
      return generateBotanicalTreeProxyMesh(rec.species as BotanicalSpeciesId);
    }
  }
  return null;
}

export function lodOctahedralImpostor(
  target: AuraOctahedralImpostorTarget,
  options: AuraOctahedralImpostorOptions = {}
): AuraOctahedralImpostorBuilder {
  const { id: optId, name, diagnosticsLabel, position, ...bakeOpts } = options;
  const baker = new OctahedralImpostorBaker(bakeOpts);
  const shaderSources = createOctahedralImpostorShaderSources();
  const targetId = describeTargetId(target, "mesh");
  const mesh = extractTargetMesh(target);
  const atlas = mesh ? baker.bake(mesh) : null;
  const id = optId ?? `oct-impostor-${targetId}-${baker.views}`;

  const handle: AuraOctahedralImpostorHandle = {
    id,
    targetId,
    baker,
    atlas,
    shaderSources,
    bake: (m) => baker.bake(m),
    bakeAsync: (m) => baker.bakeAsync(m)
  };
  const node: AuraOctahedralImpostorNode = {
    kind: "lod-octahedral-impostor",
    id,
    targetId,
    name: name ?? id,
    ...(diagnosticsLabel ? { diagnosticsLabel } : {}),
    ...(position ? { position } : {}),
    options
  };
  const builder = new AuraWorldNodeBuilder<AuraOctahedralImpostorNode>({ ...node }) as AuraOctahedralImpostorBuilder;
  Object.defineProperties(builder, {
    handle: { value: handle, enumerable: true },
    baker: { value: baker, enumerable: true },
    atlas: { value: atlas, enumerable: true }
  });
  return builder;
}

/* -------------------------------------------------------------------------- */
/* 6. worldFoliageRustle                                                      */
/* -------------------------------------------------------------------------- */

export interface AuraFoliageRustleOptions extends AuraWorldNodeBase, FoliageRustleOptions {
  readonly id?: string;
  readonly interactors: readonly unknown[];
  readonly position?: AuraVec3;
}

export interface AuraFoliageRustleNode extends AuraWorldNodeBase {
  readonly kind: "living-foliage-rustle";
  readonly id: string;
  readonly foliageTargetId: string;
  readonly options: AuraFoliageRustleOptions;
  readonly position?: AuraVec3;
}

export interface AuraFoliageRustleHandle {
  readonly id: string;
  readonly foliageTargetId: string;
  readonly field: FoliageRustleField;
  setInteractors(interactors: readonly unknown[]): void;
  evaluateAt(point: AuraVec3, windDir?: readonly [number, number]): FoliageRustleSample;
  step(dt: number, anchor?: AuraVec3, windDir?: readonly [number, number]): FoliageRustleSample;
}

export type AuraFoliageRustleBuilder = AuraWorldNodeBuilder<AuraFoliageRustleNode> & {
  readonly handle: AuraFoliageRustleHandle;
  readonly field: FoliageRustleField;
  readonly step: AuraFoliageRustleHandle["step"];
};

export function worldFoliageRustle(
  foliageNode: unknown,
  options: AuraFoliageRustleOptions
): AuraFoliageRustleBuilder {
  const { id: optId, name, diagnosticsLabel, position, interactors, ...rustleOpts } = options;
  const field = new FoliageRustleField(rustleOpts);
  field.setInteractors(normalizeRustleInteractors(interactors));
  const foliageTargetId = describeTargetId(foliageNode, "foliage");
  const id = optId ?? `foliage-rustle-${foliageTargetId}`;

  const handle: AuraFoliageRustleHandle = {
    id,
    foliageTargetId,
    field,
    setInteractors: (list) => field.setInteractors(normalizeRustleInteractors(list)),
    evaluateAt: (pt, windDir) => field.evaluateAt(toVec3(pt), windDir),
    step: (dt, anchor, windDir) => field.step(dt, anchor ? toVec3(anchor) : [0, 0, 0], windDir)
  };
  const node: AuraFoliageRustleNode = {
    kind: "living-foliage-rustle",
    id,
    foliageTargetId,
    name: name ?? id,
    ...(diagnosticsLabel ? { diagnosticsLabel } : {}),
    ...(position ? { position } : {}),
    options
  };
  const builder = new AuraWorldNodeBuilder<AuraFoliageRustleNode>({ ...node }) as AuraFoliageRustleBuilder;
  Object.defineProperties(builder, {
    handle: { value: handle, enumerable: true },
    field: { value: field, enumerable: true },
    step: { value: handle.step, enumerable: true }
  });
  return builder;
}

/* -------------------------------------------------------------------------- */
/* 7. worldUnderstory                                                         */
/* -------------------------------------------------------------------------- */

export interface AuraWorldUnderstoryOptions extends AuraWorldNodeBase, BotanicalUnderstoryOptions {
  readonly id?: string;
  readonly position?: AuraVec3;
}

export interface AuraWorldUnderstoryNode extends AuraWorldNodeBase {
  readonly kind: "living-understory";
  readonly id: string;
  readonly options: AuraWorldUnderstoryOptions;
  readonly position?: AuraVec3;
}

export interface AuraWorldUnderstoryHandle {
  readonly id: string;
  readonly field: BotanicalUnderstoryField;
  readonly shaderSources: ShaderSources;
  step(dt: number, windX?: number, windZ?: number): void;
  computeAlphaCutoff(distance: number): number;
  packInstanceBuffer(): Float32Array;
}

export type AuraWorldUnderstoryBuilder = AuraWorldNodeBuilder<AuraWorldUnderstoryNode> & {
  readonly handle: AuraWorldUnderstoryHandle;
  readonly field: BotanicalUnderstoryField;
  readonly step: AuraWorldUnderstoryHandle["step"];
};

export function worldUnderstory(options: AuraWorldUnderstoryOptions = {}): AuraWorldUnderstoryBuilder {
  const { id: optId, name, diagnosticsLabel, position, ...understoryOpts } = options;
  const field = new BotanicalUnderstoryField(understoryOpts);
  const shaderSources = createOctahedralImpostorShaderSources("wp10-understory-canopy");
  const id = optId ?? `understory-${field.seed}`;

  const handle: AuraWorldUnderstoryHandle = {
    id,
    field,
    shaderSources,
    step: (dt, wx, wz) => field.step(dt, wx, wz),
    computeAlphaCutoff: (d) => field.computeAlphaCutoff(d),
    packInstanceBuffer: () => field.packInstanceBuffer()
  };
  const node: AuraWorldUnderstoryNode = {
    kind: "living-understory",
    id,
    name: name ?? id,
    ...(diagnosticsLabel ? { diagnosticsLabel } : {}),
    ...(position ? { position } : {}),
    options
  };
  const builder = new AuraWorldNodeBuilder<AuraWorldUnderstoryNode>({ ...node }) as AuraWorldUnderstoryBuilder;
  Object.defineProperties(builder, {
    handle: { value: handle, enumerable: true },
    field: { value: field, enumerable: true },
    step: { value: handle.step, enumerable: true }
  });
  return builder;
}

/* -------------------------------------------------------------------------- */
/* 8. worldLivingTree                                                         */
/* -------------------------------------------------------------------------- */

export interface AuraWorldLivingTreeOptions extends AuraWorldNodeBase {
  readonly id?: string;
  readonly species?: BotanicalSpeciesId;
  readonly seed?: number;
  readonly position?: AuraVec3;
  readonly livingPhysics?: boolean | Omit<LivingTreePhysicsOptions, "species" | "anchor">;
  readonly distanceAlphaPreservation?: boolean;
}

export interface AuraWorldLivingTreeNode extends AuraWorldNodeBase {
  readonly kind: "living-tree";
  readonly id: string;
  readonly species: BotanicalSpeciesId;
  readonly options: AuraWorldLivingTreeOptions;
  readonly position?: AuraVec3;
}

export interface AuraWorldLivingTreeHandle {
  readonly id: string;
  readonly species: BotanicalSpeciesId;
  readonly descriptor: BotanicalSpeciesDescriptor;
  readonly mesh: OctahedralMeshInput;
  readonly physics: LivingTreePhysicsController | null;
  readonly shaderSources: ShaderSources;
  step(dt: number, wind?: readonly [number, number], interactors?: readonly FoliageRustleInteractor[]): LivingTreePhysicsState | null;
  computeAlphaCutoff(distance: number): number;
}

export type AuraWorldLivingTreeBuilder = AuraWorldNodeBuilder<AuraWorldLivingTreeNode> & {
  readonly handle: AuraWorldLivingTreeHandle;
  readonly descriptor: BotanicalSpeciesDescriptor;
  readonly mesh: OctahedralMeshInput;
  readonly physics: LivingTreePhysicsController | null;
};

export function worldLivingTree(options: AuraWorldLivingTreeOptions = {}): AuraWorldLivingTreeBuilder {
  const species: BotanicalSpeciesId = options.species ?? "oak";
  const descriptor = getBotanicalSpecies(species);
  const seed = Number.isFinite(options.seed) ? Math.floor(options.seed!) : 42;
  const anchor = options.position ? toVec3(options.position) : ([0, 0, 0] as const);
  const mesh = generateBotanicalTreeProxyMesh(species, seed);
  const physics = options.livingPhysics === false
    ? null
    : new LivingTreePhysicsController({
        species,
        anchor,
        ...(typeof options.livingPhysics === "object" ? options.livingPhysics : {})
      });
  const preserveAlpha = options.distanceAlphaPreservation ?? true;
  const shaderSources = createOctahedralImpostorShaderSources(`wp10-living-tree-${species}`);
  const id = options.id ?? `living-tree-${species}-${seed}`;

  const handle: AuraWorldLivingTreeHandle = {
    id,
    species,
    descriptor,
    mesh,
    physics,
    shaderSources,
    step: (dt, wind, interactors) => (physics ? physics.step(dt, wind, interactors) : null),
    computeAlphaCutoff: (d) => (preserveAlpha ? computeDistanceAdaptiveAlphaCutoff(d) : 0.5)
  };
  const node: AuraWorldLivingTreeNode = {
    kind: "living-tree",
    id,
    species,
    name: options.name ?? id,
    ...(options.diagnosticsLabel ? { diagnosticsLabel: options.diagnosticsLabel } : {}),
    ...(options.position ? { position: options.position } : {}),
    options
  };
  const builder = new AuraWorldNodeBuilder<AuraWorldLivingTreeNode>({ ...node }) as AuraWorldLivingTreeBuilder;
  Object.defineProperties(builder, {
    handle: { value: handle, enumerable: true },
    descriptor: { value: descriptor, enumerable: true },
    mesh: { value: mesh, enumerable: true },
    physics: { value: physics, enumerable: true }
  });
  return builder;
}
