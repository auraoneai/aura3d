/**
 * Aura3D 6.4.2 (WP-20) — Public Pure Builders for Package 18:
 * Persistent World Directing, Math Impact Crumple & Bullet-Time, USGS DEM Terrain,
 * Articulated Hard-Surface Prefabs, Procedural Soundscape & Post-Upload Buffer Residency.
 *
 * Pure, zero top-level side effects, zero Three.js. WP-18 wires these symbols into
 * `@aura3d/engine` namespaces (`geometry`, `effects`, `time`, `world`, `camera`, `prefabs`, `audio`, `renderer`).
 */

import {
  BulletTimeController,
  ImpactCrumpleController,
  createImpactCrumpleShaderSpec,
  generateSplinterBurst,
  type AuraBulletTimeOptions,
  type AuraImpactCrumpleHandle,
  type AuraImpactCrumpleOptions,
  type AuraSplinterBurstOptions,
  type ImpactCrumpleMeshData,
  type SplinterBurstResult
} from "@aura3d/rendering";
import {
  bakeDemNormalAndSlopeMaps,
  bootstrapDemTerrainParallel,
  buildDemAutoBiomeWiring,
  parseDemElevationTile,
  resampleDemGrid,
  type DemAutoBiome,
  type DemBootstrapOptions,
  type DemBootstrapResult,
  type DemElevationTile,
  type DemResampleMode
} from "@aura3d/rendering/world";
import {
  ProceduralSoundscape,
  type ProceduralSoundscapeOptions
} from "@aura3d/rendering";
import { AudioContextManager } from "@aura3d/audio";
import {
  PersistentWorldController,
  StaticBufferResidencyTracker,
  type AuraCameraTakeSpec,
  type AuraWorldLayerSpec,
  type DeformationResetCategory,
  type DeformationResetReport,
  type StaticBufferResidencyOptions,
  type WorldSnapshotRecord
} from "../world/PersistentWorldTakes.js";
import {
  BeveledGeometryForge,
  buildArticulatedPrefab,
  type ArticulatedPrefabRig,
  type AuraArticulatedPrefabOptions
} from "../nodes/prefabs/ArticulatedPrefabs.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import { group } from "../nodes/groups.js";
import { primitive } from "../nodes/primitives.js";
import { markGeneratorOnly } from "../world/generatorOnlyKinds.js";
import type {
  AuraAssetRef,
  AuraGroupNode,
  AuraMaterialSpec,
  AuraPrimitiveNode,
  AuraVec3
} from "../nodes/types.js";

export interface AuraDemTerrainOptions {
  /** DEM tile, DEM bytes (GeoTIFF / `.dem.bin`), or a URL / asset ref fetched once when mounted. */
  readonly dem: AuraAssetRef | string | DemElevationTile | Uint8Array | ArrayBuffer;
  readonly boundsMeters?: readonly [number, number];
  readonly verticalExaggeration?: number;
  readonly resample?: DemResampleMode;
  readonly targetResolution?: readonly [number, number];
  readonly autoBiome?: DemAutoBiome;
}

export interface AuraDemTerrainSpec {
  readonly kind: "aura-world-terrain-dem";
  readonly dem: AuraAssetRef | string | DemElevationTile | Uint8Array | ArrayBuffer;
  readonly boundsMeters: readonly [number, number] | undefined;
  readonly verticalExaggeration: number;
  readonly resample: DemResampleMode;
  readonly targetResolution: readonly [number, number] | undefined;
  readonly autoBiome: DemAutoBiome;
  loadFromBytes(
    bytes: Uint8Array | ArrayBuffer,
    bootstrapOptions?: Omit<DemBootstrapOptions, "verticalExaggeration" | "autoBiome">
  ): Promise<DemBootstrapResult>;
}

export interface AuraWorldSnapshotSpec {
  readonly kind: "aura-world-snapshot";
  readonly name: string;
  readonly record?: WorldSnapshotRecord;
}

export interface AuraWorldRestoreSpec {
  readonly kind: "aura-world-restore";
  readonly name: string;
  readonly record?: WorldSnapshotRecord;
}

export interface AuraWorldResetDeformationsSpec {
  readonly kind: "aura-world-reset-deformations";
  readonly categories?: readonly DeformationResetCategory[];
  readonly report?: DeformationResetReport;
}

export interface AuraWorldLayersCommandSpec {
  readonly kind: "aura-world-layers";
  readonly spec: AuraWorldLayerSpec;
  readonly enabledLayers?: readonly string[];
}

export interface AuraCameraTakesRegistrySpec {
  readonly kind: "aura-camera-takes";
  readonly takes: readonly AuraCameraTakeSpec[];
  readonly names: readonly string[];
  getTake(name: string): AuraCameraTakeSpec | undefined;
}

export interface AuraSplinterBurstNodeResult extends SplinterBurstResult {
  readonly node: AuraGroupNode;
}

/**
 * `prefabs.articulated(...)` result. It is a scene node builder: `scene().add(prefab)` mounts the rig as a group of
 * beveled part meshes posed by the joint angles at the time it is added (set them with `setJointAngle` first, or
 * re-add / `setTransform` the part handles to animate). `.node` is the group at build time; `.rig` the full rig.
 */
export interface AuraArticulatedPrefabResult extends AuraNodeBuilder<AuraGroupNode> {
  readonly kind: "aura-articulated-prefab";
  readonly rig: ArticulatedPrefabRig;
  readonly node: AuraGroupNode;
  readonly joints: ArticulatedPrefabRig["joints"];
  readonly parts: ArticulatedPrefabRig["parts"];
  setJointAngle(jointName: string, angleRad: number): number;
}

type ImpactMeshTarget =
  | ImpactCrumpleMeshData
  | AuraPrimitiveNode
  | AuraNodeBuilder<AuraPrimitiveNode>;

function extractImpactMeshData(target: ImpactMeshTarget): ImpactCrumpleMeshData {
  if ("positions" in target && target.positions instanceof Float32Array) {
    return target;
  }
  const node = target instanceof AuraNodeBuilder ? target.toJSON() : (target as AuraPrimitiveNode);
  const rawPos = node?.geometry?.positions;
  if (!rawPos) {
    throw new RangeError(
      "geometryImpactCrumple requires ImpactCrumpleMeshData ({ positions: Float32Array }) or a custom-geometry AuraPrimitiveNode."
    );
  }
  let positions: Float32Array;
  if (rawPos instanceof Float32Array) {
    positions = rawPos;
  } else if (Array.isArray(rawPos) && rawPos.length > 0 && Array.isArray(rawPos[0])) {
    const tuples = rawPos as readonly AuraVec3[];
    positions = new Float32Array(tuples.length * 3);
    for (let i = 0; i < tuples.length; i++) {
      positions[i * 3] = tuples[i]![0];
      positions[i * 3 + 1] = tuples[i]![1];
      positions[i * 3 + 2] = tuples[i]![2];
    }
  } else {
    positions = new Float32Array(rawPos as readonly number[]);
  }
  const rawNormals = node?.geometry?.normals;
  const normals = rawNormals instanceof Float32Array ? rawNormals : undefined;
  const rawIdx = node?.geometry?.indices;
  const indices =
    rawIdx instanceof Uint16Array || rawIdx instanceof Uint32Array
      ? rawIdx
      : Array.isArray(rawIdx)
        ? new Uint32Array(rawIdx)
        : undefined;
  return { positions, normals, indices };
}

function isImpactCrumpleHandle(value: unknown): value is AuraImpactCrumpleHandle {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof (value as AuraImpactCrumpleHandle).impact === "function" &&
    typeof (value as AuraImpactCrumpleHandle).reset === "function"
  );
}

/** `geometry.impactCrumple(meshNode, options?)` — attach radial-crease math denting to a mesh. */
export function geometryImpactCrumple(
  meshTarget: ImpactMeshTarget,
  options?: AuraImpactCrumpleOptions
): AuraImpactCrumpleHandle {
  const data = extractImpactMeshData(meshTarget);
  return new ImpactCrumpleController(data, options);
}

/** `effects.metalDent(meshNodeOrHandle, worldPoint, impulseVec, options?)` — apply an immediate sheet-metal dent. */
export function effectsMetalDent(
  targetOrHandle: ImpactMeshTarget | AuraImpactCrumpleHandle,
  worldPoint: AuraVec3,
  impulseVec: AuraVec3,
  options?: AuraImpactCrumpleOptions & { readonly radius?: number }
): AuraImpactCrumpleHandle {
  const handle = isImpactCrumpleHandle(targetOrHandle)
    ? targetOrHandle
    : geometryImpactCrumple(targetOrHandle, options);
  handle.impact(worldPoint, impulseVec, options?.radius);
  return handle;
}

/** `effects.splinterBurst(options)` — emit directional anisotropic wood-grain splinters with scene group node. */
export function effectsSplinterBurst(options: AuraSplinterBurstOptions): AuraSplinterBurstNodeResult {
  const burst = generateSplinterBurst(options);
  const shardMat: AuraMaterialSpec =
    options.material && options.material !== "inherit-wood"
      ? (options.material as AuraMaterialSpec)
      : { color: "#9c6b3b", roughness: 0.76, metallic: 0.02 };

  const children = burst.shards.map((shard) =>
    primitive("box", {
      name: `splinter-${shard.index}`,
      position: shard.position,
      scale: shard.dimensions,
      material: shardMat
    }).toJSON()
  );

  const node = group("splinter-burst", children).toJSON();
  return {
    ...burst,
    node
  };
}

/** `time.bulletTime(options)` — create a sub-stepped bullet-time physics time-scale controller. */
export function timeBulletTime(options: AuraBulletTimeOptions): BulletTimeController {
  return new BulletTimeController(options);
}

const VALID_BIOMES = new Set<DemAutoBiome>(["temperate", "alpine", "coastal", "desert", "none"]);

/**
 * `world.terrainDem({ dem })`: USGS 3DEP / GeoTIFF / `.dem.bin` terrain. `scene().add(spec)` draws it as a lit
 * heightfield mesh centred on the origin (resampled to `targetResolution`, at most 257 samples a side) with
 * auto-biome colours by elevation and slope, on WebGL2 and WebGPU. `dem` may be a `DemElevationTile`, DEM bytes
 * (`Uint8Array` / `ArrayBuffer`, decoded at mount with no network access), or a URL / asset ref fetched once at
 * mount. `loadFromBytes` still returns the decoded tile and baked normal/slope maps for custom use.
 */
export function worldTerrainDem(options: AuraDemTerrainOptions): AuraDemTerrainSpec {
  if (!options || !options.dem) {
    throw new RangeError("worldTerrainDem requires a `dem` asset ref, path, or DemElevationTile.");
  }
  const verticalExaggeration = options.verticalExaggeration ?? 1.0;
  if (!Number.isFinite(verticalExaggeration) || verticalExaggeration <= 0) {
    throw new RangeError(`verticalExaggeration must be > 0 (got ${String(verticalExaggeration)}).`);
  }
  const resample: DemResampleMode = options.resample ?? "bicubic";
  if (resample !== "bilinear" && resample !== "bicubic") {
    throw new RangeError(`Unsupported resample mode "${String(resample)}".`);
  }
  const autoBiome: DemAutoBiome = options.autoBiome ?? "temperate";
  if (!VALID_BIOMES.has(autoBiome)) {
    throw new RangeError(`Unsupported autoBiome "${String(autoBiome)}".`);
  }
  if (options.boundsMeters) {
    const [bw, bd] = options.boundsMeters;
    if (!Number.isFinite(bw) || !Number.isFinite(bd) || bw <= 0 || bd <= 0) {
      throw new RangeError("boundsMeters must contain two finite positive numbers [widthMeters, depthMeters].");
    }
  }

  return {
    kind: "aura-world-terrain-dem",
    dem: options.dem,
    boundsMeters: options.boundsMeters,
    verticalExaggeration,
    resample,
    targetResolution: options.targetResolution,
    autoBiome,
    async loadFromBytes(bytes, bootstrapOptions = {}) {
      let tile = parseDemElevationTile(bytes, { boundsMeters: options.boundsMeters });
      if (options.targetResolution) {
        tile = resampleDemGrid(tile, options.targetResolution[0], options.targetResolution[1], resample);
      }
      return bootstrapDemTerrainParallel(tile, {
        ...bootstrapOptions,
        verticalExaggeration,
        autoBiome
      });
    }
  };
}

let defaultWorldController: PersistentWorldController | undefined;

/**
 * `world.director()`: the page's shared persistent-world controller. `world.snapshot`, `world.restore`,
 * `world.resetDeformations`, `world.layers` and `camera.takes` run against it when no controller is passed, and
 * `world.director().attach(app)` makes layers show and hide `layer:<name>`-tagged runtime nodes, takes move the
 * camera, and snapshots capture node transforms.
 */
export function worldDirector(): PersistentWorldController {
  return (defaultWorldController ??= new PersistentWorldController());
}

/**
 * `world.snapshot(name, controller?)`: capture a named checkpoint now (enabled layers, active take, time scale and
 * every registered state provider; with `attach(app)`, every runtime node's transform). Runs on `controller` or the
 * shared `world.director()`. A command, not scene content: the returned record is not a scene node.
 */
export function worldSnapshot(
  name: string,
  controller?: PersistentWorldController
): AuraWorldSnapshotSpec {
  if (typeof name !== "string" || name.trim().length === 0) {
    throw new RangeError("worldSnapshot requires a non-empty snapshot name.");
  }
  const trimmed = name.trim();
  const record = (controller ?? worldDirector()).snapshot(trimmed);
  return markGeneratorOnly({ kind: "aura-world-snapshot", name: trimmed, record });
}

/**
 * `world.restore(name, controller?)`: restore a checkpoint taken with `world.snapshot` on `controller` or the shared
 * `world.director()`; throws a RangeError for an unknown name. A command; the record is not a scene node.
 */
export function worldRestore(
  name: string,
  controller?: PersistentWorldController
): AuraWorldRestoreSpec {
  if (typeof name !== "string" || name.trim().length === 0) {
    throw new RangeError("worldRestore requires a non-empty snapshot name.");
  }
  const trimmed = name.trim();
  const record = (controller ?? worldDirector()).restore(trimmed);
  return markGeneratorOnly({ kind: "aura-world-restore", name: trimmed, record });
}

/**
 * `world.resetDeformations({ categories }?, controller?)`: run every reset callback registered with
 * `registerDeformationReset` (dents, shatters, voxel craters, paint splats) on `controller` or `world.director()`
 * and return the report. A command; the result is not a scene node.
 */
export function worldResetDeformations(
  options: { readonly categories?: readonly DeformationResetCategory[] } = {},
  controller?: PersistentWorldController
): AuraWorldResetDeformationsSpec {
  const report = (controller ?? worldDirector()).resetDeformations(options.categories);
  return markGeneratorOnly({
    kind: "aura-world-reset-deformations",
    categories: options.categories,
    report
  });
}

/**
 * `world.layers({ enable, disable, toggle }, controller?)`: change the enabled layer set on `controller` or
 * `world.director()`. With `attach(app)`, runtime nodes tagged `layer:<name>` show or hide immediately. A command;
 * the result is not a scene node.
 */
export function worldLayers(
  spec: AuraWorldLayerSpec,
  controller?: PersistentWorldController
): AuraWorldLayersCommandSpec {
  const enabledLayers = (controller ?? worldDirector()).layers(spec);
  return markGeneratorOnly({
    kind: "aura-world-layers",
    spec,
    enabledLayers
  });
}

/**
 * `camera.takes(specs, controller?)`: register named director takes on `controller` or `world.director()`;
 * `controller.activateTake(name)` then applies the take's layers and, with `attach(app)`, cuts the camera to its
 * shot. Returns the registry (`names`, `getTake`); it is not a scene node.
 */
export function cameraTakes(
  specs: readonly AuraCameraTakeSpec[],
  controller?: PersistentWorldController
): AuraCameraTakesRegistrySpec {
  if (!Array.isArray(specs) || specs.length === 0) {
    throw new RangeError("cameraTakes requires a non-empty array of AuraCameraTakeSpec items.");
  }
  const normalized = (controller ?? worldDirector()).registerTakes(specs);

  const byName = new Map(normalized.map((t) => [t.name, t] as const));
  return markGeneratorOnly({
    kind: "aura-camera-takes",
    takes: normalized,
    names: normalized.map((t) => t.name),
    getTake: (name: string) => byName.get(name)
  });
}

class ArticulatedPrefabBuilder extends AuraNodeBuilder<AuraGroupNode> implements AuraArticulatedPrefabResult {
  readonly kind = "aura-articulated-prefab" as const;
  readonly node: AuraGroupNode;
  constructor(readonly rig: ArticulatedPrefabRig) {
    const node = rig.toSceneGroup();
    super(node);
    this.node = node;
  }
  get joints(): ArticulatedPrefabRig["joints"] { return this.rig.joints; }
  get parts(): ArticulatedPrefabRig["parts"] { return this.rig.parts; }
  setJointAngle(jointName: string, angleRad: number): number { return this.rig.setJointAngle(jointName, angleRad); }
  /** The rig posed with the current joint angles. */
  override toJSON(): AuraGroupNode { return this.rig.toSceneGroup(); }
}

/**
 * `prefabs.articulated(options)`: a beveled, joint-editable procedural rig (sedan, truck, ship, bridge, building,
 * aircraft, mecha). `scene().add(prefab)` mounts it posed with the current joint angles.
 */
export function prefabsArticulated(
  options: AuraArticulatedPrefabOptions,
  forge?: BeveledGeometryForge
): AuraArticulatedPrefabResult {
  return new ArticulatedPrefabBuilder(buildArticulatedPrefab(options, forge));
}

/** Lazily resolves the page-wide shared context; `undefined` where Web Audio does not exist (SSR, Node). */
function sharedSoundscapeContext(): AudioContext | undefined {
  if (typeof AudioContext !== "function") return undefined;
  return AudioContextManager.getContext() as unknown as AudioContext;
}

/**
 * `audio.soundscape(options)` — zero-asset spatial Web Audio engine with deterministic offline clock mode.
 * Live playback runs on the engine's shared `AudioContextManager` context unless `options.audioContext` is given.
 */
export function audioSoundscape(options?: ProceduralSoundscapeOptions): ProceduralSoundscape {
  return new ProceduralSoundscape({ audioContext: sharedSoundscapeContext, ...options });
}

/** `renderer.residency(options)` — post-upload static GPU buffer heap release tracker. */
export function rendererResidency(options?: StaticBufferResidencyOptions): StaticBufferResidencyTracker {
  return new StaticBufferResidencyTracker(options);
}

export function createPersistentWorldController(
  options?: { readonly initialLayers?: readonly string[]; readonly bulletTime?: Partial<AuraBulletTimeOptions> }
): PersistentWorldController {
  return new PersistentWorldController(options);
}

export {
  BeveledGeometryForge,
  BulletTimeController,
  ImpactCrumpleController,
  PersistentWorldController,
  ProceduralSoundscape,
  StaticBufferResidencyTracker,
  bakeDemNormalAndSlopeMaps,
  bootstrapDemTerrainParallel,
  buildDemAutoBiomeWiring,
  createImpactCrumpleShaderSpec,
  generateSplinterBurst,
  parseDemElevationTile,
  resampleDemGrid
};

export type {
  ArticulatedPrefabRig,
  AuraArticulatedPrefabOptions,
  AuraBulletTimeOptions,
  AuraCameraTakeSpec,
  AuraImpactCrumpleHandle,
  AuraImpactCrumpleOptions,
  AuraSplinterBurstOptions,
  AuraWorldLayerSpec,
  DeformationResetCategory,
  DemAutoBiome,
  DemBootstrapOptions,
  DemBootstrapResult,
  DemElevationTile,
  DemResampleMode,
  ImpactCrumpleMeshData,
  ProceduralSoundscapeOptions,
  SplinterBurstResult,
  StaticBufferResidencyOptions
};
