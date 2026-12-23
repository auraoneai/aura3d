/**
 * Next-gen vegetation, procedural trees, million-tree forest impostors,
 * droplet-eroded terrain, and waterfall 1-line world builders for Aura3D.
 *
 * Zero external GLB/texture downloads; dual WebGL2 (GLSL 300 es) + WebGPU (WGSL).
 */
import { noteWorldRecordCall } from "./recordCalls.js";
import type { AuraCustomMaterialSpec, AuraCustomUniformSpec, AuraGroupNode, AuraMaterialSpec, AuraSceneNode, AuraTransformSpec, AuraVec3 } from "../nodes/types.js";
import { assertPureCustomMaterialSpec } from "../sceneMathCore.js";
import { geometry as geometryNodes } from "../nodes/geometry.js";
import { group } from "../nodes/groups.js";
import { instances } from "../nodes/instances.js";
import type { AuraWorldNodeBase } from "./types.js";
import { AuraWorldNodeBuilder } from "./worldNodeBuilder.js";
import { OctahedralImpostorBaker, type BakedOctahedralImpostorAtlas } from "@aura3d/rendering/world";
import { octahedralImpostorCardGeometry, octahedralImpostorCardMaterial } from "./octahedralImpostorMaterial.js";
import { ensureForestLodContributor, type ForestLodTag } from "./forestLod.js";
import { simplifyProceduralTreeForLod } from "@aura3d/rendering/world";
import { WATERFALL_FRAGMENT_GLSL, WATERFALL_FRAGMENT_WGSL, WATERFALL_VERTEX_GLSL, WATERFALL_VERTEX_WGSL } from "./waterfallMaterial.js";
import type { ShaderSources } from "@aura3d/rendering";
import {
  INTERACTIVE_GRASS_MAX_BLADES,
  InteractiveGrassState,
  createInteractiveGrassShaderSources,
  planInteractiveGrassClipmap,
  type InteractiveGrassClipmapPlan,
  type InteractiveGrassSample
} from "@aura3d/rendering/world";
import {
  TREE_SEASONS,
  TREE_SPECIES,
  classifyForestLodBands,
  createBotanicalTreeMaterialSpecs,
  createForestImpostorShaderSources,
  createProceduralTreeShaderSources,
  generateForestPlacement,
  generateProceduralTree,
  type BotanicalTreeMaterialOptions,
  type BotanicalTreeMaterialShaderSpec,
  type BotanicalTreeMaterialSpecs,
  type BotanicalTreeUniformSpec,
  type BotanicalTreeUniformType,
  type ForestBoundsInput,
  type ForestLodClassification,
  type ForestLodDistances,
  type ForestPlacementResult,
  type ProceduralTreeGeometry,
  type TreeSeason,
  type TreeSpecies
} from "@aura3d/rendering/world";
import {
  createTriplanarTerrainShaderSources,
  createWaterfallGeometry,
  createWaterfallShaderSources,
  erodeHeightfield,
  packErosionMapsRgba,
  type HydraulicErosionOptions,
  type HydraulicErosionResult,
  type WaterfallGeometryData
} from "@aura3d/rendering/world";

export {
  erodeHeightfield,
  packErosionMapsRgba,
  createTriplanarTerrainShaderSources,
  createWaterfallShaderSources,
  createBotanicalTreeMaterialSpecs,
  TREE_SPECIES,
  TREE_SEASONS
};
export type {
  BotanicalTreeMaterialOptions,
  BotanicalTreeMaterialShaderSpec,
  BotanicalTreeMaterialSpecs,
  BotanicalTreeUniformSpec,
  BotanicalTreeUniformType,
  HydraulicErosionOptions,
  HydraulicErosionResult,
  TreeSpecies,
  TreeSeason,
  ProceduralTreeGeometry,
  ForestBoundsInput,
  ForestLodDistances,
  ForestLodClassification,
  ForestPlacementResult,
  InteractiveGrassClipmapPlan,
  InteractiveGrassSample,
  WaterfallGeometryData
};

export type AuraVegetationHeightSampler = (x: number, z: number) => number;

export interface AuraGrassWindOption {
  readonly direction?: readonly [number, number];
  readonly strength?: number;
  readonly gustFrequency?: number;
}

// -------------------------------------------- worldInteractiveGrass -------

export interface AuraInteractiveGrassOptions extends AuraWorldNodeBase {
  readonly id?: string;
  /** Target instanced blade count across clipmap rings (`1 .. 200_000`, default `120_000`). */
  readonly count?: number;
  /** Clipmap grass radius around camera in metres (default `48`). */
  readonly radius?: number;
  /** Scalar blade height or `[min, max]` range in metres (default `[0.22, 0.48]`). */
  readonly bladeHeight?: number | readonly [number, number];
  /** Scalar wind strength or wind vector/gust settings (default `0.65`). */
  readonly wind?: number | AuraGrassWindOption;
  /** Enable meadow wildflowers (`true` = 0.06 ratio) or explicit fraction in `[0, 0.5]`. */
  readonly wildflowers?: boolean | number;
  /** Optional tall reed blade fraction in `[0, 0.35]` (default `0.03`). */
  readonly reeds?: number;
  /** Allow interactive trample footprints/balls/wheels via `stamp(...)` (default `true`). */
  readonly interactive?: boolean;
  /** Allow mowing/trimming via `mow(...)` (default `true`). */
  readonly mowable?: boolean;
  /** Allow cellular wind-advected wildfire via `ignite(...)` (default `true`). */
  readonly flammable?: boolean;
  /** Toroidal RGBA8 ground-memory resolution per side (default `256`). */
  readonly stateResolution?: number;
  /** World-space span of the toroidal state texture in metres. */
  readonly stateExtent?: number;
  /** Optional terrain heightfield sampler `(x, z) => y`. */
  readonly heightAt?: AuraVegetationHeightSampler;
  /**
   * Runtime node ids (`.runtime({ id })`) that trample the grass while mounted: each frame their world position is
   * stamped into the ground memory along their direction of travel, so blades bend around them and recover after.
   */
  readonly trampleBy?: readonly string[];
  /** Footprint radius in metres for `trampleBy` stamps (default `0.8`). */
  readonly trampleRadius?: number;
}

export interface AuraInteractiveGrassNode extends AuraWorldNodeBase {
  readonly kind: "interactive-grass";
  readonly id: string;
  readonly options: AuraInteractiveGrassOptions;
}

export interface AuraInteractiveGrassHandle {
  readonly id: string;
  readonly state: InteractiveGrassState;
  readonly clipmap: InteractiveGrassClipmapPlan;
  readonly shaderSources: ShaderSources;
  /** Stamp a trample impulse at world `(x, z)` along `(dirX, dirZ)`. */
  stamp(x: number, z: number, radius?: number, dirX?: number, dirZ?: number, strength?: number): void;
  /** Mow grass blades inside `radius` down to `cutHeight` (`[0..1]`). */
  mow(x: number, z: number, radius?: number, cutHeight?: number): void;
  /** Ignite flammable grass inside `radius` for cellular wind-advected wildfire. */
  ignite(x: number, z: number, radius?: number, intensity?: number): void;
  /** Advance regrowth/wildfire simulation by `dt` seconds and optionally recenter clipmap. */
  step(dt: number, cameraXZ?: readonly [number, number]): InteractiveGrassClipmapPlan;
  /** Sample ground-memory trample/cut/scorch/fire state at world `(x, z)`. */
  sample(x: number, z: number): InteractiveGrassSample;
  /** Sample ground elevation at world `(x, z)`. */
  heightAt(x: number, z: number): number;
}

/**
 * `world.interactiveGrass(...)`: `scene().add(grass)` draws a world-locked blade mesh (up to 80,000 blades over
 * `radius` around the node) on WebGL2 and WebGPU. Each frame the mounted scene stamps the `trampleBy` nodes, advances
 * regrowth and wildfire with `step`, and uploads the ground-memory texture, so `stamp`, `mow` and `ignite` calls show
 * as bent, cut and burning blades. `.handle` keeps the simulation, clipmap plan and clipmap shader sources.
 */
export type AuraInteractiveGrassBuilder = AuraWorldNodeBuilder<AuraInteractiveGrassNode> & {
  readonly handle: AuraInteractiveGrassHandle;
  readonly stamp: AuraInteractiveGrassHandle["stamp"];
  readonly mow: AuraInteractiveGrassHandle["mow"];
  readonly ignite: AuraInteractiveGrassHandle["ignite"];
  readonly step: AuraInteractiveGrassHandle["step"];
};

export interface InteractiveGrassRecord {
  readonly node: AuraInteractiveGrassNode;
  readonly handle: AuraInteractiveGrassHandle;
  readonly state: InteractiveGrassState;
  readonly windDirection: readonly [number, number];
  readonly windStrength: number;
  readonly wildflowerRatio: number;
  readonly bladeHeightRange: readonly [number, number];
}

// -------------------------------------------------- worldTree -------------

export interface AuraTreeMaterials {
  readonly bark: AuraMaterialSpec;
  readonly leaves: AuraMaterialSpec;
}

export interface AuraTreeOptions extends AuraWorldNodeBase {
  readonly id?: string;
  readonly species?: TreeSpecies;
  readonly season?: TreeSeason;
  readonly age?: number;
  readonly seed?: number;
  readonly position?: AuraVec3;
  readonly scale?: number | AuraVec3;
  readonly wind?: boolean | number;
  /** Cast dappled botanical foliage & trunk shadows (default `true`). */
  readonly castShadow?: boolean;
  /** Optional shader overrides for the botanical alpha-cutout leaf spray & grooved bark materials. */
  readonly materialOptions?: BotanicalTreeMaterialOptions;
}

export interface AuraTreeNode extends AuraWorldNodeBase {
  readonly kind: "procedural-tree";
  readonly id: string;
  readonly options: AuraTreeOptions;
  readonly position?: AuraVec3;
  readonly scale?: number | AuraVec3;
  readonly castShadow: boolean;
}

export interface AuraTreeHandle {
  readonly id: string;
  readonly species: TreeSpecies;
  readonly season: TreeSeason;
  readonly age: number;
  readonly seed: number;
  readonly windScale: number;
  readonly castShadow: boolean;
  readonly geometry: ProceduralTreeGeometry;
  readonly materials: AuraTreeMaterials;
  readonly shaderSources: ShaderSources;
}

/**
 * `world.tree(...)`: `scene().add(tree)` mounts a group of two custom-geometry meshes (bark and leaves, with
 * `.materials`); `.geometry`, `.materials` and `.handle` stay available for instancing the tree yourself.
 */
export type AuraTreeBuilder = AuraWorldNodeBuilder<AuraTreeNode> & {
  readonly handle: AuraTreeHandle;
  readonly geometry: ProceduralTreeGeometry;
  readonly materials: AuraTreeMaterials;
};

// ------------------------------------------------- worldForest ------------

export interface AuraForestOptions extends AuraWorldNodeBase {
  readonly id?: string;
  readonly species?: TreeSpecies | readonly TreeSpecies[];
  readonly season?: TreeSeason;
  readonly count?: number;
  readonly bounds?: ForestBoundsInput;
  readonly seed?: number;
  readonly minSpacing?: number;
  readonly maxSlopeDeg?: number;
  readonly impostorDistance?: number;
  readonly lodDistances?: Partial<ForestLodDistances>;
  readonly heightAt?: AuraVegetationHeightSampler;
  readonly wind?: boolean | number;
  /** Cast dappled botanical foliage & trunk shadows (default `true`). */
  readonly castShadow?: boolean;
  /** Optional shader overrides for the botanical alpha-cutout leaf spray & grooved bark materials. */
  readonly materialOptions?: BotanicalTreeMaterialOptions;
}

export interface AuraForestNode extends AuraWorldNodeBase {
  readonly kind: "procedural-forest";
  readonly id: string;
  readonly options: AuraForestOptions;
  readonly castShadow: boolean;
}

export interface AuraForestHandle {
  readonly id: string;
  readonly species: readonly TreeSpecies[];
  readonly season: TreeSeason;
  readonly instanceCount: number;
  readonly windScale: number;
  readonly castShadow: boolean;
  readonly placement: ForestPlacementResult;
  readonly speciesTemplates: Readonly<Partial<Record<TreeSpecies, ProceduralTreeGeometry>>>;
  readonly speciesMaterials: Readonly<Partial<Record<TreeSpecies, AuraTreeMaterials>>>;
  readonly materials: AuraTreeMaterials;
  readonly shaderSources: ShaderSources;
  readonly impostorShaderSources: ShaderSources;
  classifyLod(cameraXZ: readonly [number, number]): ForestLodClassification;
  /** Side length in metres of the square spatial cells `scene().add(forest)` mounts (per-cell frustum culling; LOD is per tree). */
  readonly lodCellSize: number;
}

/**
 * `world.forest(...)`: `scene().add(forest)` mounts the forest as spatial cells of `.handle.lodCellSize` metres
 * (frustum-culled per cell) and switches every tree on its own planar camera distance, with the same bands as
 * `.handle.classifyLod` (`placement.lodDistances`) plus a small per-tree hysteresis: up to `lod0` the full hero bark
 * and leaf meshes with shadows, up to `lod1` a simplified mesh (vertex-clustered trunk, one leaf pair in three
 * enlarged to keep crown coverage) without shadow casting, up to `cull` an octahedral impostor card per species (atlas
 * baked from that species' procedural tree on the first mount), and nothing beyond. Off-screen `lod1` and impostor
 * trees are skipped per tree. Selection runs in the `prd10.forestLod` collect contributor on WebGL2 and WebGPU.
 */
export type AuraForestBuilder = AuraWorldNodeBuilder<AuraForestNode> & {
  readonly handle: AuraForestHandle;
  readonly placement: ForestPlacementResult;
  readonly materials: AuraTreeMaterials;
};

// ------------------------------------------------ worldWaterfall ----------

export interface AuraWaterfallOptions extends AuraWorldNodeBase {
  readonly id?: string;
  readonly position?: AuraVec3;
  readonly width?: number;
  readonly height?: number;
  readonly flowSpeed?: number;
  readonly mist?: boolean;
  readonly waterColor?: readonly [number, number, number];
  readonly foamColor?: readonly [number, number, number];
}

export interface AuraWaterfallNode extends AuraWorldNodeBase {
  readonly kind: "waterfall";
  readonly id: string;
  readonly options: AuraWaterfallOptions;
  readonly position?: AuraVec3;
}

export interface AuraWaterfallHandle {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly flowSpeed: number;
  readonly mist: boolean;
  readonly geometry: WaterfallGeometryData;
  readonly shaderSources: ShaderSources;
  /** Pack live uniform map for WebGL2 / WebGPU rendering at `timeSeconds`. */
  uniformValues(timeSeconds: number): Readonly<Record<string, number | Float32Array>>;
}

/**
 * `world.waterfall(...)`: `scene().add(fall)` mounts an `AuraGroupNode` (see {@link worldWaterfall}); `.handle` keeps
 * the raw geometry, the standalone shader sources and the uniform packer for custom render paths.
 */
export type AuraWaterfallBuilder = AuraWorldNodeBuilder<AuraWaterfallNode> & {
  readonly handle: AuraWaterfallHandle;
};

// -------------------------------------------------- Registries ------------

const interactiveGrassRecords = new Map<string, InteractiveGrassRecord>();
const treeRecords = new Map<string, AuraTreeHandle>();
const forestRecords = new Map<string, AuraForestHandle>();
const waterfallRecords = new Map<string, AuraWaterfallHandle>();

let grassSeq = 0;
let treeSeq = 0;
let forestSeq = 0;
let waterfallSeq = 0;

export function interactiveGrassRecordFor(id: string): InteractiveGrassRecord | null {
  return interactiveGrassRecords.get(id) ?? null;
}

export function treeRecordFor(id: string): AuraTreeHandle | null {
  return treeRecords.get(id) ?? null;
}

export function forestRecordFor(id: string): AuraForestHandle | null {
  return forestRecords.get(id) ?? null;
}

export function waterfallRecordFor(id: string): AuraWaterfallHandle | null {
  return waterfallRecords.get(id) ?? null;
}

export function clearVegetationRecords(): void {
  interactiveGrassRecords.clear();
  treeRecords.clear();
  forestRecords.clear();
  waterfallRecords.clear();
}

// ------------------------------------------------- 1-Line Builders --------

function resolveBladeHeightRange(bladeHeight: AuraInteractiveGrassOptions["bladeHeight"]): readonly [number, number] {
  if (bladeHeight === undefined) return [0.22, 0.48];
  if (typeof bladeHeight === "number") {
    if (!Number.isFinite(bladeHeight) || bladeHeight <= 0) {
      throw new RangeError("worldInteractiveGrass: bladeHeight must be a positive finite number");
    }
    return [bladeHeight * 0.7, bladeHeight * 1.3];
  }
  const [lo, hi] = bladeHeight;
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo <= 0 || hi < lo) {
    throw new RangeError("worldInteractiveGrass: bladeHeight range must satisfy 0 < min <= max");
  }
  return [lo, hi];
}

function resolveWind(wind: AuraInteractiveGrassOptions["wind"]): {
  readonly dir: readonly [number, number];
  readonly strength: number;
  readonly gustFrequency: number;
} {
  if (wind === undefined) return { dir: [0.95, 0.31], strength: 0.65, gustFrequency: 0.14 };
  if (typeof wind === "number") {
    if (!Number.isFinite(wind) || wind < 0) {
      throw new RangeError("worldInteractiveGrass: wind strength must be a non-negative finite number");
    }
    return { dir: [0.95, 0.31], strength: wind, gustFrequency: 0.14 };
  }
  const dx = wind.direction?.[0] ?? 0.95;
  const dz = wind.direction?.[1] ?? 0.31;
  const len = Math.hypot(dx, dz);
  const strength = wind.strength ?? 0.65;
  const gustFrequency = wind.gustFrequency ?? 0.14;
  if (!Number.isFinite(strength) || strength < 0 || !Number.isFinite(gustFrequency) || gustFrequency < 0) {
    throw new RangeError("worldInteractiveGrass: invalid wind settings");
  }
  return {
    dir: len > 1e-6 ? [dx / len, dz / len] : [1, 0],
    strength,
    gustFrequency
  };
}

/**
 * 1-line builder for touch-reactive GPU clipmap grass (up to 200k blades in 1 draw)
 * with persistent trample, mow, optional wildfire/scorch, and gradual regrowth.
 */
export function worldInteractiveGrass(options: AuraInteractiveGrassOptions = {}): AuraInteractiveGrassBuilder {
  const count = options.count ?? 120_000;
  if (!Number.isFinite(count) || count < 1 || count > INTERACTIVE_GRASS_MAX_BLADES) {
    throw new RangeError(`worldInteractiveGrass: count must be in [1, ${INTERACTIVE_GRASS_MAX_BLADES}]`);
  }
  const radius = options.radius ?? 48;
  if (!Number.isFinite(radius) || radius <= 0) {
    throw new RangeError("worldInteractiveGrass: radius must be a positive finite number");
  }
  const bladeHeightRange = resolveBladeHeightRange(options.bladeHeight);
  const windSpec = resolveWind(options.wind);

  const wildflowerRatio = typeof options.wildflowers === "number"
    ? Math.max(0, Math.min(0.5, options.wildflowers))
    : options.wildflowers === true
      ? 0.08
      : 0;

  const interactive = options.interactive ?? true;
  const mowable = options.mowable ?? true;
  const flammable = options.flammable ?? true;

  const stateResolution = options.stateResolution ?? 256;
  const stateExtent = options.stateExtent ?? Math.min(128, Math.max(32, radius * 1.5));
  const state = new InteractiveGrassState({
    resolution: stateResolution,
    worldExtent: stateExtent
  });

  let currentClipmap = planInteractiveGrassClipmap({
    cameraXZ: [0, 0],
    radius,
    targetCount: count
  });
  const shaderSources = createInteractiveGrassShaderSources();
  const id = options.id ?? `interactive-grass-${++grassSeq}`;
  const heightSampler = options.heightAt ?? (() => 0);

  const stamp: AuraInteractiveGrassHandle["stamp"] = (x, z, r = 0.85, dirX = 0, dirZ = 0, strength = 1.0) => {
    if (!interactive) return;
    state.stamp(x, z, r, dirX, dirZ, strength);
    noteWorldRecordCall(id, "stamp", [x, z, r, dirX, dirZ, strength]);
  };
  const mow: AuraInteractiveGrassHandle["mow"] = (x, z, r = 1.2, cutHeight = 0.2) => {
    if (!mowable) return;
    state.mow(x, z, r, cutHeight);
    noteWorldRecordCall(id, "mow", [x, z, r, cutHeight]);
  };
  const ignite: AuraInteractiveGrassHandle["ignite"] = (x, z, r = 1.0, intensity = 1.0) => {
    if (!flammable) return;
    state.ignite(x, z, r, intensity);
    noteWorldRecordCall(id, "ignite", [x, z, r, intensity]);
  };
  const step: AuraInteractiveGrassHandle["step"] = (dt, cameraXZ) => {
    if (cameraXZ) {
      state.recenter(cameraXZ[0], cameraXZ[1]);
      currentClipmap = planInteractiveGrassClipmap({
        cameraXZ,
        radius,
        targetCount: count
      });
    }
    state.regrow(dt, [windSpec.dir[0] * windSpec.strength, windSpec.dir[1] * windSpec.strength]);
    return currentClipmap;
  };

  const handle: AuraInteractiveGrassHandle = {
    id,
    state,
    get clipmap() {
      return currentClipmap;
    },
    shaderSources,
    stamp,
    mow,
    ignite,
    step,
    sample: (x, z) => state.sample(x, z),
    heightAt: (x, z) => heightSampler(x, z)
  };

  const node: AuraInteractiveGrassNode = {
    kind: "interactive-grass",
    id,
    name: options.name ?? id,
    options
  };

  interactiveGrassRecords.set(id, {
    node,
    handle,
    state,
    windDirection: windSpec.dir,
    windStrength: windSpec.strength,
    wildflowerRatio,
    bladeHeightRange
  });

  const builder = new AuraWorldNodeBuilder<AuraInteractiveGrassNode>({ ...node }) as AuraInteractiveGrassBuilder;
  Object.defineProperties(builder, {
    handle: { value: handle, enumerable: true },
    stamp: { value: stamp, enumerable: true },
    mow: { value: mow, enumerable: true },
    ignite: { value: ignite, enumerable: true },
    step: { value: step, enumerable: true }
  });
  return builder;
}

function lowerBotanicalTreeSpec(spec: BotanicalTreeMaterialShaderSpec, owner: string): AuraMaterialSpec {
  const uniforms: Record<string, AuraCustomUniformSpec> = {};
  for (const [name, u] of Object.entries(spec.uniforms)) {
    uniforms[name] = {
      type: u.type,
      value: Array.isArray(u.value) ? [...u.value] : u.value
    } as AuraCustomUniformSpec;
  }
  const custom: AuraCustomMaterialSpec = {
    glsl: { vertex: spec.glsl.vertex, fragment: spec.glsl.fragment },
    wgsl: { vertex: spec.wgsl.vertex, fragment: spec.wgsl.fragment },
    uniforms,
    side: spec.doubleSided ? "double" : "front",
    castShadow: spec.castShadow,
    ...(spec.castShadow && spec.shadowDepth
      ? { shadowDepth: { glsl: spec.shadowDepth.glsl, wgsl: spec.shadowDepth.wgsl } }
      : {})
  };
  assertPureCustomMaterialSpec(custom, owner);
  return {
    kind: "custom",
    custom,
    side: spec.doubleSided ? "double" : "front",
    userData: {
      aura3dBotanicalTree: spec.id,
      ...spec.metadata
    }
  };
}

/**
 * Pure, zero top-level side-effect helper returning ready-to-mount `AuraMaterialSpec`
 * pairs (`{ bark, leaves }`) with procedural species-aware alpha-cutout multi-leaflet
 * botanical sprays, distance-adaptive alpha cutoff, backlit golden SSS, dappled
 * shadow-depth cutouts, and grooved moss-crevice bark (dual WebGL2 + WebGPU).
 */
export function createTreeMaterials(
  species: TreeSpecies = "oak",
  season: TreeSeason = "summer",
  options: BotanicalTreeMaterialOptions = {}
): AuraTreeMaterials {
  const specs = createBotanicalTreeMaterialSpecs(species, season, options);
  return Object.freeze({
    bark: lowerBotanicalTreeSpec(specs.bark, `createTreeMaterials(${species}/${season}).bark`),
    leaves: lowerBotanicalTreeSpec(specs.leaves, `createTreeMaterials(${species}/${season}).leaves`)
  });
}

/** Transform fields a world descriptor carries (from options or the chained `position`/`rotate`/`scale`). */
function transformOf(descriptor: object): AuraTransformSpec {
  const { position, rotation, scale } = descriptor as AuraTransformSpec;
  return {
    ...(position !== undefined ? { position } : {}),
    ...(rotation !== undefined ? { rotation } : {}),
    ...(scale !== undefined ? { scale } : {})
  };
}

function treeGeometrySpec(mesh: ProceduralTreeGeometry["trunk"]) {
  return geometryNodes.define({
    positions: mesh.positions,
    normals: mesh.normals,
    uvs: mesh.uvs,
    colors: mesh.colors,
    indices: mesh.indices
  });
}

function treeSubmeshNode(
  mesh: ProceduralTreeGeometry["trunk"],
  name: string,
  surface: AuraMaterialSpec,
  castShadow: boolean
): AuraSceneNode {
  return geometryNodes.custom(treeGeometrySpec(mesh), { name, material: surface, castShadow, receiveShadow: true }).toJSON();
}

/** Cell partition of a forest placement: square cells holding the indices of their trees. */
interface ForestLodCell {
  readonly ix: number;
  readonly iz: number;
  readonly center: AuraVec3;
  readonly trees: number[];
}

/** Square LOD cell size: half the hero band, at least 1/6 of the forest span (at most 36 cells per side pair). */
function forestLodCellSize(placement: ForestPlacementResult): number {
  const span = Math.max(placement.bounds.maxX - placement.bounds.minX, placement.bounds.maxZ - placement.bounds.minZ, 1);
  return Math.max(placement.lodDistances.lod0 * 0.5, span / 6, 4);
}

function forestLodCells(placement: ForestPlacementResult, cellSize: number): ForestLodCell[] {
  const cells = new Map<string, ForestLodCell>();
  const { minX, minZ } = placement.bounds;
  for (let i = 0; i < placement.count; i += 1) {
    const x = placement.positions[i * 3]!;
    const z = placement.positions[i * 3 + 2]!;
    const ix = Math.floor((x - minX) / cellSize);
    const iz = Math.floor((z - minZ) / cellSize);
    const key = `${ix}:${iz}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = { ix, iz, center: [minX + (ix + 0.5) * cellSize, 0, minZ + (iz + 0.5) * cellSize], trees: [] };
      cells.set(key, cell);
    }
    cell.trees.push(i);
  }
  for (const cell of cells.values()) {
    let y = 0;
    for (const i of cell.trees) y += placement.positions[i * 3 + 1]!;
    (cell.center as [number, number, number])[1] = y / cell.trees.length;
  }
  return [...cells.values()];
}

/** One species template merged (trunk + leaves) into an impostor bake input with RGB vertex colours. */
function bakeForestSpeciesImpostor(template: ProceduralTreeGeometry): BakedOctahedralImpostorAtlas {
  const parts = [template.trunk, template.leaves];
  const vertexCount = parts.reduce((sum, part) => sum + part.vertexCount, 0);
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const indexCount = parts.reduce((sum, part) => sum + part.indices.length, 0);
  const indices = new Uint32Array(indexCount);
  let v = 0;
  let k = 0;
  for (const part of parts) {
    positions.set(part.positions.subarray(0, part.vertexCount * 3), v * 3);
    normals.set(part.normals.subarray(0, part.vertexCount * 3), v * 3);
    const stride = part.colors.length >= part.vertexCount * 4 ? 4 : 3;
    for (let i = 0; i < part.vertexCount; i += 1) {
      colors[(v + i) * 3] = part.colors[i * stride]!;
      colors[(v + i) * 3 + 1] = part.colors[i * stride + 1]!;
      colors[(v + i) * 3 + 2] = part.colors[i * stride + 2]!;
    }
    for (let i = 0; i < part.indices.length; i += 1) indices[k + i] = part.indices[i]! + v;
    v += part.vertexCount;
    k += part.indices.length;
  }
  return new OctahedralImpostorBaker({ views: 64, tileResolution: 32, mipLevels: 1, alphaCutoff: 0.5 }).bake({ positions, normals, colors, indices });
}

const forestImpostorAtlases = new WeakMap<ProceduralTreeGeometry, BakedOctahedralImpostorAtlas>();

function forestSpeciesImpostor(template: ProceduralTreeGeometry): BakedOctahedralImpostorAtlas {
  let atlas = forestImpostorAtlases.get(template);
  if (!atlas) {
    atlas = bakeForestSpeciesImpostor(template);
    forestImpostorAtlases.set(template, atlas);
  }
  return atlas;
}

const forestLod1Templates = new WeakMap<ProceduralTreeGeometry, ProceduralTreeGeometry>();

/** The species' LOD1 mesh: vertex-clustered trunk and thinned, enlarged leaf cards (`simplifyProceduralTreeForLod`). */
function forestSpeciesLod1(template: ProceduralTreeGeometry): ProceduralTreeGeometry {
  let lod1 = forestLod1Templates.get(template);
  if (!lod1) {
    lod1 = simplifyProceduralTreeForLod(template);
    forestLod1Templates.set(template, lod1);
  }
  return lod1;
}

/**
 * The forest as spatial cells (see `AuraForestBuilder`). Each cell is a group at its centre holding, per species,
 * the three band draws over the same tree list (hero bark + leaves, simplified bark + leaves, impostor card), each
 * tagged `userData.aura3dForestLod`; the `prd10.forestLod` collect contributor hands every band only its trees.
 */
function forestLodCellNodes(
  id: string,
  placement: ForestPlacementResult,
  templates: Readonly<Partial<Record<TreeSpecies, ProceduralTreeGeometry>>>,
  speciesMaterials: Readonly<Partial<Record<TreeSpecies, AuraTreeMaterials>>>,
  castShadow: boolean,
  cellSize: number
): AuraSceneNode[] {
  const { lod0, lod1, impostor, cull } = placement.lodDistances;
  const thresholds: readonly [number, number, number] = [lod0, lod1, Math.max(impostor, cull)];
  const hysteresis = Math.min(2, Math.max(0.5, lod0 * 0.04));
  ensureForestLodContributor();
  // One template node per species, band and part: every cell shares its geometry spec object, so the renderer hashes
  // and uploads each species mesh once.
  const speciesNodes = new Map<TreeSpecies, { bark0: AuraSceneNode; leaves0: AuraSceneNode; bark1: AuraSceneNode; leaves1: AuraSceneNode; card: AuraSceneNode; radius: number }>();
  placement.species.forEach((species) => {
    const template = templates[species];
    const surfaces = speciesMaterials[species];
    if (!template || !surfaces || speciesNodes.has(species)) return;
    const one = [{ position: [0, 0, 0] as AuraVec3 }];
    const atlas = forestSpeciesImpostor(template);
    const simple = forestSpeciesLod1(template);
    const part = (mesh: ProceduralTreeGeometry["trunk"], name: string, surface: AuraMaterialSpec, shadows: boolean) =>
      instances.custom(treeGeometrySpec(mesh), { name, transforms: one, material: surface, castShadow: shadows, receiveShadow: true }).toJSON();
    speciesNodes.set(species, {
      bark0: part(template.trunk, `${id}-${species}-bark`, surfaces.bark, castShadow),
      leaves0: part(template.leaves, `${id}-${species}-leaves`, surfaces.leaves, castShadow),
      bark1: part(simple.trunk, `${id}-${species}-bark`, surfaces.bark, false),
      leaves1: part(simple.leaves, `${id}-${species}-leaves`, surfaces.leaves, false),
      card: instances.custom(octahedralImpostorCardGeometry(atlas), { name: `${id}-${species}-impostor`, transforms: one, material: octahedralImpostorCardMaterial(atlas), castShadow: false, receiveShadow: false }).toJSON(),
      radius: Math.max(template.bounds.boundingSphereRadius, template.bounds.height * 0.6)
    });
  });
  const nodes: AuraSceneNode[] = [];
  for (const cell of forestLodCells(placement, cellSize)) {
    const [cx, cy, cz] = cell.center;
    const cellName = `${id}-cell-${cell.ix}-${cell.iz}`;
    const children: AuraSceneNode[] = [];
    placement.species.forEach((species, speciesIndex) => {
      const shared = speciesNodes.get(species);
      if (!shared) return;
      const transforms: AuraTransformSpec[] = [];
      for (const i of cell.trees) {
        if (placement.speciesIndices[i] !== speciesIndex) continue;
        transforms.push({
          position: [placement.positions[i * 3]! - cx, placement.positions[i * 3 + 1]! - cy, placement.positions[i * 3 + 2]! - cz],
          rotation: [0, placement.yaws[i]!, 0],
          scale: placement.scales[i]!
        });
      }
      if (transforms.length === 0) return;
      const key = `${cellName}:${species}`;
      const tag = (node: AuraSceneNode, band: 0 | 1 | 2, label: string, shadows: boolean): AuraSceneNode => {
        const lodTag: ForestLodTag = { key, band, thresholds, hysteresis, radius: shared.radius };
        const userData = { ...((node as { readonly userData?: Record<string, unknown> }).userData ?? {}), aura3dForestLod: lodTag };
        return { ...node, name: `${(node as { readonly name?: string }).name}-${label}-c${cell.ix}_${cell.iz}`, instances: transforms, castShadow: shadows, userData } as AuraSceneNode;
      };
      children.push(
        tag(shared.bark0, 0, "lod0", castShadow),
        tag(shared.leaves0, 0, "lod0", castShadow),
        tag(shared.bark1, 1, "lod1", false),
        tag(shared.leaves1, 1, "lod1", false),
        tag(shared.card, 2, "impostor", false)
      );
    });
    if (children.length > 0) nodes.push(group(cellName, children, { position: [cx, cy, cz] }).toJSON());
  }
  return nodes;
}

/**
 * 1-line builder for a deterministic procedural 3D tree with zero GLB download,
 * hemispherical crown normals, inner-crown AO, and ready-to-mount botanical materials.
 */
export function worldTree(options: AuraTreeOptions = {}): AuraTreeBuilder {
  const species: TreeSpecies = options.species ?? "oak";
  const season: TreeSeason = options.season ?? "summer";
  const age = options.age ?? 1.0;
  const seed = options.seed ?? 42;
  if (!Number.isFinite(age) || age <= 0) {
    throw new RangeError("worldTree: age must be a positive finite number");
  }
  const windScale = typeof options.wind === "number"
    ? Math.max(0, options.wind)
    : options.wind === false
      ? 0
      : 1.0;
  const castShadow = options.castShadow ?? true;

  const geometry = generateProceduralTree({ species, season, age, seed });
  const materials = createTreeMaterials(species, season, {
    ...options.materialOptions,
    windStrength: options.materialOptions?.windStrength ?? windScale * 0.35,
    castShadow
  });
  const shaderSources = createProceduralTreeShaderSources();
  const id = options.id ?? `tree-${species}-${++treeSeq}`;

  const node: AuraTreeNode = {
    kind: "procedural-tree",
    id,
    name: options.name ?? id,
    options,
    castShadow,
    ...(options.position ? { position: options.position } : {}),
    ...(options.scale !== undefined ? { scale: options.scale } : {})
  };

  const handle: AuraTreeHandle = {
    id,
    species,
    season,
    age,
    seed,
    windScale,
    castShadow,
    geometry,
    materials,
    shaderSources
  };
  treeRecords.set(id, handle);

  let parts: readonly AuraSceneNode[] | undefined;
  const lower = (descriptor: AuraTreeNode): AuraGroupNode => {
    parts ??= [
      treeSubmeshNode(geometry.trunk, `${id}-bark`, materials.bark, castShadow),
      treeSubmeshNode(geometry.leaves, `${id}-leaves`, materials.leaves, castShadow)
    ];
    return group(descriptor.name ?? id, parts, transformOf(descriptor)).toJSON();
  };
  const builder = new AuraWorldNodeBuilder<AuraTreeNode>({ ...node }, lower) as AuraTreeBuilder;
  Object.defineProperties(builder, {
    handle: { value: handle, enumerable: true },
    geometry: { value: geometry, enumerable: true },
    materials: { value: materials, enumerable: true }
  });
  return builder;
}

/**
 * 1-line builder for a deterministic Poisson/blue-noise procedural forest with
 * LOD & horizon impostor bands supporting 10k–1M tree landscapes.
 */
export function worldForest(options: AuraForestOptions = {}): AuraForestBuilder {
  const speciesList: readonly TreeSpecies[] = options.species
    ? (Array.isArray(options.species) ? options.species : [options.species])
    : (["oak", "pine", "aspen"] as const);
  for (const sp of speciesList) {
    if (!TREE_SPECIES.includes(sp)) {
      throw new RangeError(`worldForest: unsupported species "${String(sp)}"`);
    }
  }
  const season: TreeSeason = options.season ?? "summer";
  if (!TREE_SEASONS.includes(season)) {
    throw new RangeError(`worldForest: unsupported season "${String(season)}"`);
  }
  const count = options.count ?? 1000;
  const seed = options.seed ?? 101;
  const bounds: ForestBoundsInput = options.bounds ?? { minX: -120, maxX: 120, minZ: -120, maxZ: 120 };
  const impostorDistance = options.impostorDistance ?? 160;
  if (!Number.isFinite(impostorDistance) || impostorDistance <= 0) {
    throw new RangeError("worldForest: impostorDistance must be a positive finite number");
  }
  const windScale = typeof options.wind === "number"
    ? Math.max(0, options.wind)
    : options.wind === false
      ? 0
      : 1.0;
  const castShadow = options.castShadow ?? true;

  const placement = generateForestPlacement({
    count,
    bounds,
    seed,
    species: speciesList,
    minSpacing: options.minSpacing,
    maxSlopeDeg: options.maxSlopeDeg,
    heightAt: options.heightAt,
    lodDistances: {
      ...options.lodDistances,
      impostor: options.lodDistances?.impostor ?? impostorDistance
    }
  });

  // Pre-build one procedural geometry template & botanical material pair per unique species (zero GLB).
  const templates: Partial<Record<TreeSpecies, ProceduralTreeGeometry>> = {};
  const speciesMaterials: Partial<Record<TreeSpecies, AuraTreeMaterials>> = {};
  const matOptions: BotanicalTreeMaterialOptions = {
    ...options.materialOptions,
    windStrength: options.materialOptions?.windStrength ?? windScale * 0.35,
    castShadow
  };
  for (let i = 0; i < speciesList.length; i += 1) {
    const sp = speciesList[i]!;
    if (!templates[sp]) {
      templates[sp] = generateProceduralTree({ species: sp, season, seed: seed + i * 31 });
    }
    if (!speciesMaterials[sp]) {
      speciesMaterials[sp] = createTreeMaterials(sp, season, matOptions);
    }
  }
  const primaryMaterials = speciesMaterials[speciesList[0]!]!;

  const shaderSources = createProceduralTreeShaderSources();
  const impostorShaderSources = createForestImpostorShaderSources();
  const id = options.id ?? `forest-${++forestSeq}`;
  const lodCellSize = forestLodCellSize(placement);

  const node: AuraForestNode = {
    kind: "procedural-forest",
    id,
    name: options.name ?? id,
    options,
    castShadow
  };

  const handle: AuraForestHandle = {
    id,
    species: speciesList,
    season,
    instanceCount: placement.count,
    windScale,
    castShadow,
    placement,
    speciesTemplates: templates,
    speciesMaterials,
    materials: primaryMaterials,
    shaderSources,
    impostorShaderSources,
    classifyLod: (cameraXZ) => classifyForestLodBands(placement, cameraXZ),
    lodCellSize
  };
  forestRecords.set(id, handle);

  let lowered: { readonly key: string; readonly parts: readonly AuraSceneNode[] } | undefined;
  const lower = (descriptor: AuraForestNode): AuraGroupNode => {
    const transform = transformOf(descriptor);
    const key = JSON.stringify(transform);
    if (lowered?.key !== key) {
      lowered = { key, parts: forestLodCellNodes(id, placement, templates, speciesMaterials, castShadow, lodCellSize) };
    }
    return group(descriptor.name ?? id, lowered.parts, transform).toJSON();
  };
  const builder = new AuraWorldNodeBuilder<AuraForestNode>({ ...node }, lower) as AuraForestBuilder;
  Object.defineProperties(builder, {
    handle: { value: handle, enumerable: true },
    placement: { value: placement, enumerable: true },
    materials: { value: primaryMaterials, enumerable: true }
  });
  return builder;
}

/** Scene node for the two-curtain waterfall mesh: the curtain layer is packed into `uv.x` (`u + 2 * layer`). */
function waterfallSceneNode(id: string, geometry: WaterfallGeometryData, uniforms: Record<string, AuraCustomUniformSpec>): AuraSceneNode {
  const uvs: [number, number][] = [];
  for (let i = 0; i < geometry.vertexCount; i += 1) {
    uvs.push([geometry.uvs[i * 2]! + 2 * geometry.curtainLayers[i]!, geometry.uvs[i * 2 + 1]!]);
  }
  const custom: AuraCustomMaterialSpec = {
    glsl: { vertex: WATERFALL_VERTEX_GLSL, fragment: WATERFALL_FRAGMENT_GLSL },
    wgsl: { vertex: WATERFALL_VERTEX_WGSL, fragment: WATERFALL_FRAGMENT_WGSL },
    uniforms,
    transparent: true,
    depthWrite: false,
    side: "double",
    sceneDepth: true
  };
  const owner = `world.waterfall(${id})`;
  assertPureCustomMaterialSpec(custom, owner);
  return geometryNodes.custom(geometryNodes.define({
    positions: geometry.positions,
    normals: geometry.normals,
    uvs,
    indices: geometry.indices
  }), {
    name: `${id}-curtains`,
    castShadow: false,
    receiveShadow: false,
    renderOrder: 2,
    material: { kind: "custom", custom, side: "double", userData: { aura3dWorld: owner } }
  }).toJSON();
}

/**
 * Builder for a two-curtain animated cascading waterfall with a boiling plunge-pool foam disc.
 *
 * `scene().add(world.waterfall(...))` mounts a group with one transparent custom-geometry node on WebGL2 and WebGPU:
 * an inner aerated core curtain and an outer spray veil falling along a parabolic arc from `y = height` to the pool at
 * `y = 0` (billowing in the vertex stage, streaks scrolling at `flowSpeed`, crest shimmer, plunge foam), and the
 * foam disc at the base. The material reads the opaque scene depth (`sceneDepth: true`), so the curtains and foam fade
 * softly where they meet the cliff, rocks or pool floor instead of cutting a hard line. Sun direction and colour use
 * the builder defaults (`sunDir [0.4, 0.82, 0.4]`). `.handle` keeps the raw geometry, standalone shader sources and
 * `uniformValues(t)` for custom render paths.
 *
 * @example
 * scene().add(world.waterfall({ width: 4, height: 8 }).position(0, 0, -6));
 */
export function worldWaterfall(options: AuraWaterfallOptions = {}): AuraWaterfallBuilder {
  const width = options.width ?? 4.0;
  const height = options.height ?? 8.0;
  const flowSpeed = options.flowSpeed ?? 1.2;
  const mist = options.mist ?? true;

  if (!Number.isFinite(width) || width <= 0) {
    throw new RangeError("worldWaterfall: width must be a positive finite number");
  }
  if (!Number.isFinite(height) || height <= 0) {
    throw new RangeError("worldWaterfall: height must be a positive finite number");
  }
  if (!Number.isFinite(flowSpeed) || flowSpeed <= 0) {
    throw new RangeError("worldWaterfall: flowSpeed must be a positive finite number");
  }

  const waterColor = options.waterColor ?? [0.12, 0.48, 0.56];
  const foamColor = options.foamColor ?? [0.92, 0.96, 0.98];
  const geometry = createWaterfallGeometry({ width, height });
  const shaderSources = createWaterfallShaderSources();
  const id = options.id ?? `waterfall-${++waterfallSeq}`;

  const node: AuraWaterfallNode = {
    kind: "waterfall",
    id,
    name: options.name ?? id,
    options,
    ...(options.position ? { position: options.position } : {})
  };

  const handle: AuraWaterfallHandle = {
    id,
    width,
    height,
    flowSpeed,
    mist,
    geometry,
    shaderSources,
    uniformValues: (timeSeconds: number) => ({
      u_time: Number.isFinite(timeSeconds) ? timeSeconds : 0,
      u_waterfallParams: Float32Array.from([flowSpeed, width, height, mist ? 1.0 : 0.0]),
      u_waterColor: Float32Array.from(waterColor),
      u_foamColor: Float32Array.from(foamColor)
    })
  };
  waterfallRecords.set(id, handle);

  const v3 = (value: readonly [number, number, number]): AuraCustomUniformSpec => ({ type: "vec3", value: [value[0], value[1], value[2]] });
  let parts: readonly AuraSceneNode[] | undefined;
  const lower = (descriptor: AuraWaterfallNode): AuraGroupNode => {
    parts ??= [waterfallSceneNode(id, geometry, {
      waterfallParams: { type: "vec4", value: [flowSpeed, width, height, mist ? 1 : 0] },
      waterColor: v3(waterColor),
      foamColor: v3(foamColor),
      sunDir: v3([0.4, 0.82, 0.4]),
      sunColor: v3([1.0, 0.96, 0.88]),
      skyColor: v3([0.52, 0.72, 0.94])
    })];
    return group(descriptor.name ?? id, parts, transformOf(descriptor)).toJSON();
  };
  const builder = new AuraWorldNodeBuilder<AuraWaterfallNode>({ ...node }, lower) as AuraWaterfallBuilder;
  Object.defineProperty(builder, "handle", { value: handle, enumerable: true });
  return builder;
}
