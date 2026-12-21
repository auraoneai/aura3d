/**
 * Per-frame driver for the ray-traced scene-lighting nodes: `effects.globalIllumination({ model: "ddgi" | "auto" })`,
 * `lighting.bakeLightMap(...)` and `lighting.radianceCache(...)`. Lightmapped draws get an `add-indirect` baked
 * lightmap (geometry rebuilt with a generated UV1 atlas); other eligible draws sample the DDGI probes, or else the
 * radiance cache (voxel source).
 *
 * Loaded lazily by the production renderer only when the scene authors one of these nodes. It wraps the frame's
 * render source with the renderer's advanced-lighting carrier: before batching it flattens the opaque items into a
 * BVH (`SceneRayTracer`, rebuilt only when geometry or transforms change), spends the node's per-frame budget
 * tracing DDGI probes, and stamps every eligible lit draw with the probe atlas so the generated forward programs
 * (GLSL and WGSL) add the probe irradiance as local diffuse light. Items the generated program cannot shade are
 * left unstamped and counted in `report().unlitDraws`.
 */
import { prd02ItemIrradianceBindings, type CollectedLight, type RenderItem, type RenderSource } from "@aura3d/rendering";
import {
  DDGIProbeField, SceneRadianceCache, SceneRayTracer, stampAdvancedLightingBinding, traceLightsFromCollected, traceMeshesFromRenderItems,
  ADVANCED_LIGHTING_BINDING, stampVoxelReflection, type AdvancedLightingFrame, type VoxelReflectionSource, type AdvancedLightingSource, type DDGIProbeFieldOptions, type SceneTraceLight
} from "@aura3d/rendering/lighting";
import type { AuraSceneNode } from "../nodes/types.js";
import { ADVANCED_LIGHTING_PREPARE_FRAME, advancedLightingOrigin, type AdvancedLightingPrepareFrame } from "./advancedLightingBridge.js";
import { itemWorldMatrix, lightmapIneligibility, prepareLightmapTarget, startLightmapBake } from "./sceneLightmaps.js";
import type { Geometry } from "@aura3d/rendering";
import type { NativeBakedLightmapRenderData, NativeLightmapBake } from "@aura3d/rendering/lighting";
import { sceneLightingNodes, voxelReflectionNodes } from "./sceneLighting.js";

/** Quality tier names as the renderer resolves them. */
export type SceneLightingTier = "low" | "medium" | "high" | "ultra" | string;

export interface SceneLightingDriverOptions {
  readonly nodes: readonly AuraSceneNode[];
  readonly tier: SceneLightingTier;
  /** True when the item's material routes to the generated forward program (the only program sampling probes). */
  readonly eligible: (item: RenderItem) => boolean;
  readonly warn: (message: string) => void;
}

export interface SceneLightingLightmapReport {
  readonly name: string;
  /** "baking" until the first pass is applied; "refining" while the full-sample pass runs; then "complete". */
  readonly state: "pending" | "baking" | "refining" | "complete" | "failed";
  readonly samples: number;
  readonly resolution: number;
  readonly error?: string;
}

export interface SceneLightingReport {
  readonly lightmaps: readonly SceneLightingLightmapReport[];
  readonly voxelReflections: null | {
    readonly resolution: number;
    readonly sharedWithRadianceCache: boolean;
    readonly stampedDraws: number;
  };
  readonly radianceCache: null | {
    readonly resolution: number;
    readonly surfaceCells: number;
    readonly completedPasses: number;
    readonly lastUpdateMs: number;
    readonly stampedDraws: number;
  };
  readonly ddgi: null | {
    readonly probes: number;
    readonly convergedProbes: number;
    readonly inactiveProbes: number;
    readonly lastUpdateMs: number;
    readonly raysPerFrame: number;
    readonly triangles: number;
    readonly stampedDraws: number;
    readonly unlitDraws: number;
  };
}

export interface SceneLightingDriver {
  /** Wrap one frame's source; returns the source unchanged when nothing is active. */
  wrapSource<T extends RenderSource>(source: T): T;
  report(): SceneLightingReport;
  dispose(): void;
}

interface LightmapNodeConfig {
  readonly samples?: number;
  readonly resolution?: number;
  readonly maxDistance?: number;
  readonly targets?: readonly string[];
  readonly budgetMs?: number;
  readonly intensity?: number;
}

interface RadianceCacheNodeConfig {
  readonly bounces?: 1 | 2 | 3;
  readonly resolution?: 32 | 64;
  readonly bounds?: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] };
  readonly dynamicUpdate?: boolean;
  readonly energyConservation?: number;
  readonly budgetMs?: number;
  readonly gatherRays?: number;
}

interface VoxelReflectionsNodeConfig {
  readonly resolution?: 32 | 64 | 128;
  readonly bounds?: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] };
  readonly roughnessCones?: boolean;
  readonly updateIntervalFrames?: number;
  readonly mirrorRoughnessThreshold?: number;
  readonly intensity?: number;
  readonly budgetMs?: number;
}

interface GiNodeConfig {
  readonly model?: string;
  readonly bounces?: number;
  readonly maxUpdateMs?: number;
  readonly probeGrid?: DDGIProbeFieldOptions;
  readonly intensity?: number;
  readonly raysPerProbe?: number;
}

const identities = new WeakMap<object, number>();
let nextIdentity = 1;
function identity(value: object | undefined): number {
  if (!value) return 0;
  let id = identities.get(value);
  if (id === undefined) { id = nextIdentity++; identities.set(value, id); }
  return id;
}

/** Cheap change signature over geometry identity, revision and transforms of the traced items. */
function sceneSignature(items: readonly RenderItem[]): string {
  let hash = 2166136261;
  const mix = (value: number) => { hash = Math.imul(hash ^ (Math.fround(value) * 1000 | 0), 16777619) >>> 0; };
  for (const item of items) {
    mix(identity(item.geometry)); mix(item.geometry?.vertexBuffer.revision ?? 0);
    const m = item.modelMatrix;
    if (m) for (let i = 0; i < 16; i += 1) mix(m[i] ?? 0);
    const g = item.geometryMatrix;
    if (g) for (let i = 0; i < 16; i += 1) mix(g[i] ?? 0);
    const t = item.instanceTransforms;
    if (t) { mix(t.length); for (let i = 0; i < Math.min(t.length, 64); i += 1) mix(t[i] ?? 0); }
  }
  return `${items.length}:${hash}`;
}

function lightSignature(lights: readonly SceneTraceLight[]): string {
  return lights.map((l) => [l.kind, ...l.color, l.intensity, ...l.position, ...l.direction, l.range].map((v) => typeof v === "number" ? v.toFixed(3) : v).join(",")).join("|");
}

function isTraceable(item: RenderItem): boolean {
  const material = item.material && "baseMaterial" in item.material ? (item.material as { baseMaterial: RenderItem["material"] }).baseMaterial : item.material;
  const key = (material as { shaderKey?: string } | undefined)?.shaderKey ?? "";
  return item.geometry?.topology === "triangles" && !/unlit|line|sprite|particle|sky|background/i.test(key);
}

/** Most lightmap targets one scene bakes when the node names none. */
const MAX_DEFAULT_LIGHTMAP_TARGETS = 16;
const QUICK_PASS_SAMPLES = 8;

interface LightmapState {
  readonly name: string;
  readonly signature: string;
  readonly resolution: number;
  readonly prepared: ReturnType<typeof prepareLightmapTarget>;
  map: NativeBakedLightmapRenderData | null;
  mapSamples: number;
  job: NativeLightmapBake | null;
  jobSamples: number;
  error?: string;
}

export function createSceneLightingDriver(options: SceneLightingDriverOptions): SceneLightingDriver | null {
  const giNodes = sceneLightingNodes(options.nodes, "global-illumination");
  const bakeNodes = sceneLightingNodes(options.nodes, "lightmap-bake");
  const cacheNodes = sceneLightingNodes(options.nodes, "radiance-cache");
  const reflectionNodes = voxelReflectionNodes(options.nodes);
  if (giNodes.length === 0 && bakeNodes.length === 0 && cacheNodes.length === 0 && reflectionNodes.length === 0) return null;
  if (reflectionNodes.length > 1) options.warn(`VOXEL_REFLECTIONS_DUPLICATE: ${reflectionNodes.length} effects.voxelReflections nodes; the first one drives the volume.`);
  if (cacheNodes.length > 1) options.warn(`RADIANCE_CACHE_DUPLICATE: ${cacheNodes.length} lighting.radianceCache nodes; the first one drives the cache.`);
  if (giNodes.length > 1) options.warn(`GI_DUPLICATE: ${giNodes.length} effects.globalIllumination nodes; the first one drives the probe field.`);
  if (bakeNodes.length > 1) options.warn(`LIGHTMAP_DUPLICATE: ${bakeNodes.length} lighting.bakeLightMap nodes; the first one configures baking.`);
  const low = options.tier === "low";

  // --- DDGI -------------------------------------------------------------------------------------------------
  const config = giNodes.length
    ? ((giNodes[0] as { readonly userData?: { readonly auraGlobalIllumination?: GiNodeConfig } }).userData?.auraGlobalIllumination ?? {}) as GiNodeConfig
    : undefined;
  const rays = config?.raysPerProbe ?? (low ? 32 : options.tier === "ultra" ? 128 : 64);
  const field = config ? new DDGIProbeField({ ...config.probeGrid, raysPerProbe: rays, ...(config.intensity !== undefined ? { intensity: config.intensity } : {}) }) : null;
  // Probe updates are CPU ray tracing; the budget is per-frame wall time. Low tier halves it (slower convergence).
  const budgetMs = Math.max(0.05, (config?.maxUpdateMs ?? 0.4) * (low ? 0.5 : 1));

  // --- Radiance cache -----------------------------------------------------------------------------------------
  const cacheConfig = cacheNodes.length
    ? ((cacheNodes[0] as { readonly userData?: { readonly auraRadianceCache?: RadianceCacheNodeConfig } }).userData?.auraRadianceCache ?? {}) as RadianceCacheNodeConfig
    : undefined;
  const cache = cacheConfig ? new SceneRadianceCache({
    bounds: cacheConfig.bounds ?? { min: [-16, -4, -16], max: [16, 28, 16] },
    resolution: low ? 16 : (cacheConfig.resolution ?? 32),
    bounces: cacheConfig.bounces ?? 2,
    energyConservation: cacheConfig.energyConservation ?? 0.85,
    gatherRays: cacheConfig.gatherRays ?? (low ? 4 : 8)
  }) : null;
  const cacheBudgetMs = Math.max(0.05, (cacheConfig?.budgetMs ?? 2) * (low ? 0.5 : 1));
  // --- Voxel reflections: share the radiance cache when one exists, else own a reflection volume -------------
  const reflConfig = reflectionNodes.length
    ? ((reflectionNodes[0] as { readonly userData?: { readonly auraVoxelReflections?: VoxelReflectionsNodeConfig } }).userData?.auraVoxelReflections ?? {}) as VoxelReflectionsNodeConfig
    : undefined;
  const reflResolution = (low ? 32 : Math.min(64, reflConfig?.resolution ?? 64)) as 32 | 64;
  if (reflConfig?.resolution === 128 && !low) options.warn("VOXEL_REFLECTIONS_RESOLUTION: effects.voxelReflections resolution 128 is served with a 64³ volume.");
  const reflCache = reflConfig ? (cache ?? new SceneRadianceCache({
    bounds: reflConfig.bounds ?? { min: [-16, -4, -16], max: [16, 28, 16] },
    resolution: reflResolution,
    bounces: 1,
    gatherRays: low ? 4 : 6
  })) : null;
  const reflOwnsCache = reflCache !== null && reflCache !== cache;
  const reflBudgetMs = Math.max(0.05, (reflConfig?.budgetMs ?? 2) * (low ? 0.5 : 1));
  const reflInterval = Math.max(1, reflConfig?.updateIntervalFrames ?? 1);
  let reflBuilt = false;
  let reflStamped = 0;
  const cacheDynamic = cacheConfig?.dynamicUpdate !== false;
  let cacheBuilt = false;
  let cacheUpdateMs = 0;
  let cacheStamped = 0;

  // --- Lightmaps ----------------------------------------------------------------------------------------------
  const bake = bakeNodes.length
    ? ((bakeNodes[0] as { readonly userData?: { readonly auraLightMapBake?: LightmapNodeConfig } }).userData?.auraLightMapBake ?? {}) as LightmapNodeConfig
    : undefined;
  const bakeSamples = Math.max(1, Math.round((bake?.samples ?? 64) * (low ? 0.5 : 1)));
  const bakeResolution = Math.max(4, Math.round((bake?.resolution ?? 64) * (low ? 0.5 : 1)));
  const bakeBudgetMs = Math.max(0.1, (bake?.budgetMs ?? 4) * (low ? 0.5 : 1));
  const bakeIntensity = bake?.intensity ?? 1;
  const bakeTargets = bake?.targets ? new Set(bake.targets) : undefined;
  const lightmaps = new Map<string, LightmapState>();
  const lightmapGeometries = new WeakMap<object, Geometry>();
  const sky = field?.skyRadiance ?? ([0.25, 0.3, 0.38] as const);
  let warnedTargets = false;

  let tracer: SceneRayTracer | null = null;
  let signature = "";
  let lightKey = "";
  let lastUpdateMs = 0;
  let stamped = 0;
  let unlit = 0;
  let disposed = false;
  let warnedTruncated = false;
  // A scene or light change invalidates radiance: run full probe updates for a few frames to re-converge quickly.
  let warmFrames = 0;
  let lastFrameIndex = -1;
  let lastTracerBuild = -Infinity;
  // Lightmap bakes restart only after the scene and lights have been still for this many frames.
  const RELIGHT_SETTLE_FRAMES = 10;
  let lastChangeFrame = -1;
  let relightPending = false;
  const ownPackets = new WeakSet<object>();

  const bakeSignature = (item: RenderItem): string => {
    const m = itemWorldMatrix(item);
    return `${identity(item.geometry)}:${item.geometry.vertexBuffer.revision}:${Array.from({ length: 16 }, (_, i) => (m[i] ?? 0).toFixed(4)).join(",")}`;
  };

  const updateLightmaps = (items: readonly RenderItem[], traced: readonly SceneTraceLight[], relight: boolean) => {
    if (!bake || !tracer) return;
    const seen = new Set<string>();
    let candidates = 0;
    for (const item of items) {
      const name = advancedLightingOrigin(item)?.name;
      if (!name || (bakeTargets && !bakeTargets.has(name)) || seen.has(name)) continue;
      if (!isTraceable(item) || !options.eligible(item)) continue;
      const reason = lightmapIneligibility(item);
      if (reason) {
        if (bakeTargets && !lightmaps.has(name)) options.warn(`LIGHTMAP_TARGET_UNSUPPORTED: "${name}" cannot be baked (${reason}).`);
        continue;
      }
      candidates += 1;
      if (!bakeTargets && candidates > MAX_DEFAULT_LIGHTMAP_TARGETS) {
        if (!warnedTargets) { warnedTargets = true; options.warn(`LIGHTMAP_TARGET_LIMIT: baking the first ${MAX_DEFAULT_LIGHTMAP_TARGETS} static meshes; name the rest in lighting.bakeLightMap({ targets }).`); }
        break;
      }
      seen.add(name);
      const sig = bakeSignature(item);
      const current = lightmaps.get(name);
      if (current && current.signature === sig) {
        // Keep the applied map until the new quick pass replaces it.
        if (relight && !current.error) { current.job = null; current.jobSamples = 0; current.mapSamples = 0; }
        continue;
      }
      current?.map?.texture.dispose();
      try {
        const prepared = prepareLightmapTarget(item, bakeResolution);
        lightmaps.set(name, { name, signature: sig, resolution: bakeResolution, prepared, map: null, mapSamples: 0, job: null, jobSamples: 0 });
      } catch (error) {
        lightmaps.set(name, { name, signature: sig, resolution: bakeResolution, prepared: undefined as never, map: null, mapSamples: 0, job: null, jobSamples: 0, error: String((error as Error).message ?? error) });
        options.warn(`LIGHTMAP_ATLAS_FAILED: "${name}": ${String((error as Error).message ?? error)}`);
      }
    }
    // Progressive bake: quick low-sample pass first, then the full pass; one budget across all targets per frame.
    const deadline = performance.now() + bakeBudgetMs;
    const maxDistance = bake.maxDistance ?? (tracer.bounds ? Math.hypot(...[0, 1, 2].map((a) => tracer!.bounds!.max[a]! - tracer!.bounds!.min[a]!)) : 100);
    for (const state of lightmaps.values()) {
      if (state.error || (state.map && state.mapSamples >= bakeSamples && !state.job)) continue;
      if (!state.job) {
        const samples = state.mapSamples === 0 ? Math.min(QUICK_PASS_SAMPLES, bakeSamples) : bakeSamples;
        state.job = startLightmapBake(state.prepared, tracer, traced, samples, sky, maxDistance);
        state.jobSamples = samples;
      }
      while (state.job.status !== "complete" && performance.now() < deadline) {
        const step = state.job.step(64);
        if (step.status === "failed" || step.status === "cancelled") { state.error = `bake ${step.status}`; break; }
      }
      if (state.job.status === "complete") {
        state.map?.texture.dispose();
        state.map = state.job.createRenderData();
        state.mapSamples = state.jobSamples;
        state.job = null;
      }
      if (performance.now() >= deadline) break;
    }
  };

  const geometryFor = (state: LightmapState): Geometry => {
    let geometry = lightmapGeometries.get(state.prepared);
    if (!geometry) { geometry = state.prepared.geometry; lightmapGeometries.set(state.prepared, geometry); }
    return geometry;
  };

  const prepare = (items: readonly RenderItem[], frame: AdvancedLightingFrame, lights: readonly CollectedLight[]): readonly RenderItem[] => {
    const traceable = items.filter(isTraceable);
    const nextSignature = sceneSignature(traceable);
    let sceneChanged = false;
    // Moving geometry rebuilds the BVH at most every 200 ms; the first build warms every system at full rate.
    const now = performance.now();
    if (!tracer || (nextSignature !== signature && now - lastTracerBuild >= 200)) {
      if (!tracer) warmFrames = 4;
      tracer = new SceneRayTracer(traceMeshesFromRenderItems(traceable));
      signature = nextSignature;
      lastTracerBuild = now;
      sceneChanged = true;
      if (tracer.truncated && !warnedTruncated) {
        warnedTruncated = true;
        options.warn(`GI_SCENE_TRUNCATED: the scene tracer keeps the first ${tracer.triangleCount} triangles of the scene.`);
      }
    }
    const traced = traceLightsFromCollected(lights);
    const nextLights = lightSignature(traced);
    const lightsChanged = nextLights !== lightKey;
    // A light change is absorbed by the budgeted updates (hysteresis); only the first frame warms at full rate.
    if (lightsChanged) lightKey = nextLights;
    // One update per frame: reflection-probe faces and extra views of the same frame reuse it.
    if (frame.frameIndex !== lastFrameIndex) {
      lastFrameIndex = frame.frameIndex;
      const started = performance.now();
      if (field) {
        // While warming, update every probe so the first frames already carry indirect light.
        field.update(tracer, traced, warmFrames > 0 ? 1e9 : budgetMs, warmFrames > 0 ? field.volume.totalProbes : undefined);
      }
      if (reflOwnsCache && reflCache && (frame.frameIndex % reflInterval === 0 || !reflBuilt)) {
        if (!reflBuilt || sceneChanged) { reflCache.rebuild(traceMeshesFromRenderItems(traceable)); reflBuilt = true; }
        reflCache.update(tracer, traced, reflBudgetMs);
      }
      if (cache && (cacheDynamic || !cacheBuilt || cache.completedPasses < cache.bounces + 1)) {
        if (!cacheBuilt || (cacheDynamic && sceneChanged)) { cache.rebuild(traceMeshesFromRenderItems(traceable)); cacheBuilt = true; }
        const cacheStarted = performance.now();
        cache.update(tracer, traced, cacheBudgetMs);
        cacheUpdateMs = performance.now() - cacheStarted;
      }
      if (warmFrames > 0) warmFrames -= 1;
      // A moved occluder or light restarts every bake once the scene has settled (a mesh's own move re-atlases
      // just that mesh); the previous maps stay applied meanwhile.
      if ((sceneChanged || lightsChanged) && lightmaps.size > 0) { relightPending = true; lastChangeFrame = frame.frameIndex; }
      const relight = relightPending && frame.frameIndex - lastChangeFrame >= RELIGHT_SETTLE_FRAMES;
      if (relight) relightPending = false;
      updateLightmaps(items, traced, relight);
      lastUpdateMs = performance.now() - started;
    }
    let ddgiSource: AdvancedLightingSource | undefined;
    if (field) {
      const data = field.renderData();
      const revision = data.revision;
      ddgiSource = {
        kind: "ddgi", data, intensity: field.volume.intensity,
        assertCurrent: () => { if (disposed || field.revision !== revision) throw new Error("ADVANCED_LIGHTING_FRAME_STALE: DDGI probes changed while rendering"); },
        current: () => field.renderData()
      };
    }
    let cacheSource: AdvancedLightingSource | undefined;
    if (cache) {
      const data = cache.volume.renderData();
      const revision = cache.volume.revision;
      const diagonal = Math.hypot(...[0, 1, 2].map((a) => data.bounds.max[a]! - data.bounds.min[a]!));
      cacheSource = {
        kind: "voxel", data, intensity: 1, maxDistance: diagonal,
        assertCurrent: () => { if (disposed || cache.volume.revision !== revision) throw new Error("ADVANCED_LIGHTING_FRAME_STALE: radiance cache changed while rendering"); },
        current: () => cache.volume.renderData()
      };
    }
    let reflSource: VoxelReflectionSource | undefined;
    if (reflCache && reflConfig) {
      const data = reflCache.volume.renderData();
      const revision = reflCache.volume.revision;
      reflSource = {
        data,
        intensity: reflConfig.intensity ?? 1,
        mirrorRoughness: reflConfig.roughnessCones === false ? 1.01 : (reflConfig.mirrorRoughnessThreshold ?? 0.12),
        maxDistance: Math.hypot(...[0, 1, 2].map((a) => data.bounds.max[a]! - data.bounds.min[a]!)),
        assertCurrent: () => { if (disposed || reflCache.volume.revision !== revision) throw new Error("ADVANCED_LIGHTING_FRAME_STALE: voxel reflections changed while rendering"); }
      };
    }
    const reflect = (item: RenderItem): RenderItem => {
      if (!reflSource) return item;
      reflStamped += 1;
      return stampVoxelReflection(item, frame, reflSource);
    };
    stamped = 0; unlit = 0; cacheStamped = 0; reflStamped = 0;
    const own = (item: RenderItem): RenderItem => {
      const packet = (item as RenderItem & { readonly [ADVANCED_LIGHTING_BINDING]?: unknown })[ADVANCED_LIGHTING_BINDING];
      if (packet) ownPackets.add(packet as object);
      return item;
    };
    return items.map((item) => {
      if ((item as RenderItem & { readonly [ADVANCED_LIGHTING_BINDING]?: unknown })[ADVANCED_LIGHTING_BINDING]) return item;
      if (!isTraceable(item)) return item;
      if (!item.geometry.vertexBuffer.format.hasAttribute("normal") || !options.eligible(item)) {
        if (field || cache || reflCache) unlit += 1;
        return item;
      }
      const name = advancedLightingOrigin(item)?.name;
      const map = name !== undefined ? lightmaps.get(name) : undefined;
      if (map?.map && map.signature === bakeSignature(item)) {
        const data = map.map;
        const lightmapped = reflect({ ...item, geometry: geometryFor(map) });
        return own(stampAdvancedLightingBinding(lightmapped, frame, {
          kind: "lightmap", data, intensity: bakeIntensity, composition: "add-indirect",
          assertCurrent: () => { if (disposed || data.texture.disposed) throw new Error("ADVANCED_LIGHTING_FRAME_STALE: lightmap replaced while rendering"); }
        }));
      }
      const reflected = reflect(item);
      if (ddgiSource) {
        stamped += 1;
        return own(stampAdvancedLightingBinding(reflected, frame, ddgiSource));
      }
      if (!cacheSource) return reflected;
      cacheStamped += 1;
      return own(stampAdvancedLightingBinding(reflected, frame, cacheSource));
    });
  };

  return {
    wrapSource<T extends RenderSource>(source: T): T {
      if (disposed) return source;
      const previous = (source as T & { readonly [ADVANCED_LIGHTING_PREPARE_FRAME]?: AdvancedLightingPrepareFrame })[ADVANCED_LIGHTING_PREPARE_FRAME];
      const lights = [...(source.collectedLights ?? [])];
      const chained: AdvancedLightingPrepareFrame = (items, frame, stage, beforeCollect) => {
        if (stage === "before-batching") return prepare(previous ? previous(items, frame, stage) : items, frame, lights);
        // An authored PRD02 irradiance volume, bound by a frame contributor after batching, owns its draws' diffuse
        // light: drop this driver's packet from those draws (and from the pre-contributor list the bridge compares).
        const dropped = new Set<unknown>();
        const strip = (item: RenderItem): RenderItem => {
          const packet = (item as RenderItem & { readonly [ADVANCED_LIGHTING_BINDING]?: unknown })[ADVANCED_LIGHTING_BINDING];
          if (!packet || !ownPackets.has(packet as object)) return item;
          if (!dropped.has(packet) && !prd02ItemIrradianceBindings(item, frame.device)) return item;
          dropped.add(packet);
          const { [ADVANCED_LIGHTING_BINDING]: _removed, ...rest } = item as RenderItem & { readonly [ADVANCED_LIGHTING_BINDING]?: unknown };
          return rest as RenderItem;
        };
        const kept = items.map(strip);
        const keptBefore = beforeCollect?.map((item) => {
          const packet = (item as RenderItem & { readonly [ADVANCED_LIGHTING_BINDING]?: unknown })[ADVANCED_LIGHTING_BINDING];
          if (!packet || !dropped.has(packet)) return item;
          const { [ADVANCED_LIGHTING_BINDING]: _removed, ...rest } = item as RenderItem & { readonly [ADVANCED_LIGHTING_BINDING]?: unknown };
          return rest as RenderItem;
        });
        return previous ? previous(kept, frame, stage, keptBefore) : kept;
      };
      return { ...source, [ADVANCED_LIGHTING_PREPARE_FRAME]: chained };
    },
    report(): SceneLightingReport {
      return {
        lightmaps: [...lightmaps.values()].map((state) => ({
          name: state.name,
          state: state.error ? "failed" : !state.map ? (state.job ? "baking" : "pending") : state.job || state.mapSamples < bakeSamples ? "refining" : "complete",
          samples: state.mapSamples,
          resolution: state.resolution,
          ...(state.error ? { error: state.error } : {})
        })),
        voxelReflections: reflCache ? { resolution: reflCache.resolution, sharedWithRadianceCache: !reflOwnsCache, stampedDraws: reflStamped } : null,
        radianceCache: cache ? {
          resolution: cache.resolution,
          surfaceCells: cache.surfaceCells,
          completedPasses: cache.completedPasses,
          lastUpdateMs: cacheUpdateMs,
          stampedDraws: cacheStamped
        } : null,
        ddgi: field ? {
          probes: field.volume.totalProbes,
          convergedProbes: field.convergedProbes,
          inactiveProbes: Array.from({ length: field.volume.totalProbes }, (_, i) => field.isProbeActive(i) ? 0 : 1).reduce<number>((a, b) => a + b, 0),
          lastUpdateMs,
          raysPerFrame: rays,
          triangles: (tracer as SceneRayTracer | null)?.triangleCount ?? 0,
          stampedDraws: stamped,
          unlitDraws: unlit
        } : null
      };
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      field?.dispose();
      cache?.dispose();
      if (reflOwnsCache) reflCache?.dispose();
      for (const state of lightmaps.values()) state.map?.texture.dispose();
      lightmaps.clear();
    }
  };
}
