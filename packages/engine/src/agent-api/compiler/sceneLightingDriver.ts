/**
 * Per-frame driver for the ray-traced scene-lighting nodes: `effects.globalIllumination({ model: "ddgi" | "auto" })`,
 * `lighting.bakeLightMap(...)` and `lighting.radianceCache(...)`. Lightmapped draws get an `add-indirect` baked
 * lightmap (geometry rebuilt with a generated UV1 atlas); other eligible draws sample the DDGI probes, or else the
 * radiance cache (voxel source).
 *
 * Loaded lazily by the production renderer only when the scene authors one of these nodes. It wraps the frame's
 * render source with the renderer's advanced-lighting carrier: before batching it flattens every opaque triangle and
 * instance into `SceneTraceGeometry` (materials, base-colour texture atlas; no triangle cap) and its SAH BVH
 * (rebuilt only when geometry or transforms change: refit in place when the topology is unchanged, built in a Web
 * Worker for scenes above `SYNC_BVH_TRIANGLES`, while the previous BVH keeps tracing), then updates the lighting:
 *
 * - WebGPU: the BVH and scene live in storage buffers and WGSL compute kernels (`GpuSceneTracer`) trace every DDGI
 *   probe each frame (within a ray budget derived from `maxUpdateMs`), relight the radiance cache and voxel
 *   reflection volumes with one full pass per frame, and gather lightmap passes. The DDGI atlas and voxel pyramids
 *   stay on the GPU and are bound directly by the forward programs.
 * - WebGL2, or WebGPU after device loss / without compute (`GI_GPU_TRACER_*` diagnostics): the CPU tracer
 *   (`SceneRayTracer`) runs the same algorithms within each node's per-frame time budget.
 *
 * Base-colour textures without CPU texels (compressed GPU uploads, render-target textures) are filled from the
 * device: on WebGPU a render-pass blit samples the native texture straight into its texture-array tile (then a
 * readback hands the texels to the CPU tracer); on WebGL2 the device draws the texture into an RGBA8 framebuffer and
 * reads it back asynchronously (`WebGL2Device.readTextureTexels`). The geometry is rebuilt when texels land, so the
 * lighting re-converges. Only a texture the device cannot sample at all reports `GI_TEXTURE_UNREADABLE`.
 *
 * Every eligible lit draw is stamped with its source so the generated forward programs (GLSL and WGSL) add the
 * indirect light. Items the generated program cannot shade are left unstamped and counted in `report().unlitDraws`.
 */
import { prd02ItemIrradianceBindings, type CollectedLight, type RenderItem, type RenderSource } from "@aura3d/rendering";
import {
  DDGIProbeField, SceneRadianceCache, SceneRayTracer, stampAdvancedLightingBinding, traceLightsFromCollected, traceMeshesFromRenderItems,
  ADVANCED_LIGHTING_BINDING, stampVoxelReflection, buildSceneTraceGeometry, buildSceneBvh, buildSceneBvhAsync, refitSceneBvh,
  GpuSceneTracer, GpuDdgiField, GpuRadianceVolume, GpuLightmapGather, createProgressiveLightmapRenderData, NativeLightmapBake,
  type AdvancedLightingFrame, type VoxelReflectionSource, type AdvancedLightingSource, type DDGIProbeFieldOptions, type SceneTraceLight,
  registerSceneTraceTexels, markSceneTraceTextureUnsampleable, type SceneTracePendingTexture,
  type SceneTraceGeometry, type SceneBvh, type GpuTraceDevice, type GpuTraceOwner, type VoxelIndirectRenderData, type DDGIProbeFieldRenderData
} from "@aura3d/rendering/lighting";
import type { AuraSceneLightingLightmapReport, AuraSceneLightingReport, AuraSceneNode } from "../nodes/types.js";
import { ADVANCED_LIGHTING_PREPARE_FRAME, advancedLightingOrigin, type AdvancedLightingPrepareFrame } from "./advancedLightingBridge.js";
import { denoiseLightmap, itemWorldMatrix, lightmapIneligibility, prepareLightmapTarget, startLightmapBake } from "./sceneLightmaps.js";
import type { Geometry, Texture } from "@aura3d/rendering";
import type { NativeBakedLightmapRenderData } from "@aura3d/rendering/lighting";
import { sceneLightingNodes, voxelReflectionNodes } from "./sceneLighting.js";

/** Quality tier names as the renderer resolves them. */
export type SceneLightingTier = "low" | "medium" | "high" | "ultra" | string;

export interface SceneLightingDriverOptions {
  readonly nodes: readonly AuraSceneNode[];
  readonly tier: SceneLightingTier;
  /** True when the item's material routes to the generated forward program (the only program sampling probes). */
  readonly eligible: (item: RenderItem) => boolean;
  readonly warn: (message: string) => void;
  /** Use WebGPU compute when the frame's device is WebGPU (default true). False forces the CPU tracer. */
  readonly gpu?: boolean;
}

export type SceneLightingLightmapReport = AuraSceneLightingLightmapReport;
export type SceneLightingReport = AuraSceneLightingReport;

export interface SceneLightingDriver {
  /** Wrap one frame's source; returns the source unchanged when nothing is active. */
  wrapSource<T extends RenderSource>(source: T): T;
  report(): SceneLightingReport;
  /** True while a build or bake is pending or the traced light has not converged: a still scene must keep drawing. */
  settling(): boolean;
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

interface LightmapGpuState {
  /** CPU raster of the atlas (no tracing): records each surface texel's position and normal, encodes its index. */
  raster: NativeLightmapBake | null;
  texels: number[];
  indexMap: Float32Array | null;
  coverage: Uint8Array | null;
  gather: GpuLightmapGather | null;
  /** A finished pass waiting to be applied at the next frame (readbacks resolve between frames). */
  pending: { readonly map: NativeBakedLightmapRenderData; readonly samples: number } | null;
}

interface LightmapState {
  readonly name: string;
  readonly signature: string;
  readonly resolution: number;
  readonly prepared: ReturnType<typeof prepareLightmapTarget>;
  map: NativeBakedLightmapRenderData | null;
  mapSamples: number;
  job: NativeLightmapBake | null;
  jobSamples: number;
  gpu: LightmapGpuState | null;
  error?: string;
}

/** Scenes up to this many triangles build their BVH synchronously; larger ones build in a worker. */
export const SYNC_BVH_TRIANGLES = 131072;
/** WebGPU ray budget per millisecond of a node's update budget (primary rays; shadow rays come on top). */
const GPU_RAYS_PER_MS = 400_000;
/** Updates after a scene, light or texture change before a still scene's probes and voxel caches count as converged. */
const CONVERGE_UPDATES = 240;
/** Radiance-cache passes a cache that never updates (`dynamicUpdate: false`) runs, and a still scene waits for. */
const STATIC_CACHE_PASSES = 24;
/** Samples per texel per GPU lightmap pass. */
const GPU_LIGHTMAP_PASS_SAMPLES = 8;

interface TraceState {
  readonly geometry: SceneTraceGeometry;
  readonly bvh: SceneBvh | null;
  readonly tracer: SceneRayTracer;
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
  // CPU path: probe updates spend this wall time per frame. Low tier halves it (slower convergence).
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
    gatherRays: cacheConfig.gatherRays ?? (low ? 4 : 8),
    receivers: true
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

  // --- Scene tracing state --------------------------------------------------------------------------------------
  let trace: TraceState | null = null;
  let buildPending = false;
  let readyBuild: { geometry: SceneTraceGeometry; bvh: SceneBvh; site: "worker" | "main-thread"; ms: number } | null = null;
  let lastBuildMs = 0;
  let lastBuildSite: "main-thread" | "worker" | "refit" = "main-thread";
  let refits = 0;
  let signature = "";
  let lightKey = "";
  let lastUpdateMs = 0;
  let stamped = 0;
  let unlit = 0;
  let disposed = false;
  // A scene or light change invalidates radiance: run full probe updates for a few frames to re-converge quickly.
  let warmFrames = 0;
  let lastFrameIndex = -1;
  let convergeLeft = 0;
  let lastTracerBuild = -Infinity;
  // Lightmap bakes restart only after the scene and lights have been still for this many frames.
  const RELIGHT_SETTLE_FRAMES = 10;
  let lastChangeFrame = -1;
  let relightPending = false;
  const ownPackets = new WeakSet<object>();

  // --- WebGPU compute ---------------------------------------------------------------------------------------------
  let gpuDecided = false;
  let gpu: GpuSceneTracer | null = null;
  let gpuSceneFits = true;
  let gpuDdgi: GpuDdgiField | null = null;
  let gpuCache: GpuRadianceVolume | null = null;
  let gpuRefl: GpuRadianceVolume | null = null;
  let gpuLightKey = "";
  let warnedCapacity = "";
  let ddgiProbesPerFrame = 0;

  const gpuActive = (): boolean => gpu !== null && gpuSceneFits && gpu.failure === null;

  const decideGpu = (frame: AdvancedLightingFrame): void => {
    if (gpuDecided) return;
    gpuDecided = true;
    if (options.gpu === false || frame.device.kind !== "webgpu") return;
    try {
      const owner = frame.device as unknown as GpuTraceOwner & { readonly nativeGpuDevice?: GpuTraceDevice };
      const native = owner.nativeGpuDevice;
      if (!native || typeof native.createComputePipeline !== "function" || typeof owner.borrowSampledTexture !== "function") {
        options.warn("GI_GPU_TRACER_UNAVAILABLE: this WebGPU device exposes no compute pipelines to the scene lighting; scene rays are traced on the CPU tracer.");
        return;
      }
      gpu = new GpuSceneTracer(native, owner);
    } catch (error) {
      gpu = null;
      options.warn(`GI_GPU_TRACER_UNAVAILABLE: ${String((error as Error)?.message ?? error)}; scene rays are traced on the CPU tracer.`);
    }
  };

  const releaseGpuSystems = (): void => {
    for (const release of [() => gpuDdgi?.dispose(), () => gpuCache?.dispose(), () => gpuRefl?.dispose(),
      ...[...lightmaps.values()].map((state) => () => state.gpu?.gather?.dispose())]) {
      try { release(); } catch { /* the device may already be gone */ }
    }
    gpuDdgi = null; gpuCache = null; gpuRefl = null;
    for (const state of lightmaps.values()) state.gpu = null;
  };

  /** Switch to the CPU tracer for the rest of this mount (device loss, a failed GPU call). */
  const fallBackToCpu = (reason: string): void => {
    if (!gpu) return;
    options.warn(`GI_GPU_TRACER_LOST: ${reason}; scene lighting continues on the CPU tracer and re-converges.`);
    releaseGpuSystems();
    try { gpu.dispose(); } catch { /* lost */ }
    gpu = null;
    // Queued GPU tile fills move to the device readback (or report the texture) on the next build.
    for (const tile of gpuTileQueue) texelRequests.delete(tile.texture);
    gpuTileQueue = [];
    // CPU state restarts from its own copies; force full rebuilds of the voxel volumes.
    cacheBuilt = false; reflBuilt = false; warmFrames = 4;
    signature = ""; lastTracerBuild = -Infinity;
  };

  const ensureGpuSystems = (): void => {
    if (!gpu || !trace) return;
    if (field && !gpuDdgi) {
      gpuDdgi = new GpuDdgiField(gpu, field, Math.max(65536, Math.round((config?.maxUpdateMs ?? 0.4) * (low ? 0.5 : 1) * GPU_RAYS_PER_MS)));
      ddgiProbesPerFrame = gpuDdgi.maxProbesPerUpdate;
    }
    if (cache && !gpuCache) { gpuCache = new GpuRadianceVolume(gpu, cache); cacheBuilt = false; }
    if (reflOwnsCache && reflCache && !gpuRefl) { gpuRefl = new GpuRadianceVolume(gpu, reflCache); reflBuilt = false; }
  };

  // --- Albedo textures without CPU texels: filled from the device (GPU blit on WebGPU, async readback on WebGL2) ---
  const texelRequests = new Set<Texture>();
  let gpuTileQueue: SceneTracePendingTexture[] = [];
  let texturesLanded = false;
  let texelDevice: AdvancedLightingFrame["device"] | null = null;
  const texelsLanded = (texture: Texture, size: number, rgba: Uint8Array): void => {
    texelRequests.delete(texture);
    if (disposed) return;
    registerSceneTraceTexels(texture, size, rgba);
    texturesLanded = true;
  };
  const texelsFailed = (texture: Texture, reason: string): void => {
    texelRequests.delete(texture);
    if (disposed) return;
    markSceneTraceTextureUnsampleable(texture);
    options.warn(`GI_TEXTURE_UNREADABLE: "${texture.label || "texture"}" cannot be sampled by this device (${reason}); rays hitting it use the material's constant base colour.`);
    texturesLanded = true;
  };
  const requestTexels = (geometry: SceneTraceGeometry): void => {
    const fresh = geometry.pendingTextures.filter((tile) => !texelRequests.has(tile.texture));
    if (fresh.length === 0) return;
    for (const tile of fresh) texelRequests.add(tile.texture);
    if (gpu && gpuSceneFits && gpu.failure === null) { gpuTileQueue.push(...fresh); return; }
    const device = texelDevice as (AdvancedLightingFrame["device"] & { readTextureTexels?: (texture: Texture, size: number) => Promise<Uint8Array> }) | null;
    // Outside the frame: the WebGL2 readback draws into its own framebuffer between frames.
    setTimeout(() => {
      for (const tile of fresh) {
        if (disposed) return;
        if (!device || typeof device.readTextureTexels !== "function" || device.disposed) {
          texelsFailed(tile.texture, `the ${device?.kind ?? "current"} device has no texture readback`);
          continue;
        }
        void device.readTextureTexels(tile.texture, tile.size).then((rgba) => texelsLanded(tile.texture, tile.size, rgba),
          (error) => texelsFailed(tile.texture, String((error as Error)?.message ?? error)));
      }
    }, 0);
  };

  const install = (geometry: SceneTraceGeometry, bvh: SceneBvh | null, site: "main-thread" | "worker" | "refit", ms: number): void => {
    if (!trace) warmFrames = 4;
    if (site !== "refit") gpuTileQueue = gpuTileQueue.filter((tile) => geometry.pendingTextures.some((next) => next.texture === tile.texture));
    trace = { geometry, bvh, tracer: new SceneRayTracer(geometry, bvh ?? undefined) };
    lastBuildMs = ms; lastBuildSite = site;
    requestTexels(geometry);
    if (site === "refit") refits += 1;
    if (gpu && gpu.failure === null) {
      const failure = bvh ? gpu.capacity(bvh.triangleCount, bvh.nodeCount) : null;
      gpuSceneFits = failure === null;
      if (failure) {
        const key = `${failure.resource}:${failure.requiredBytes}`;
        if (warnedCapacity !== key) {
          warnedCapacity = key;
          options.warn(`GI_GPU_SCENE_LIMIT: the scene's ${failure.resource === "triangles" ? `${bvh!.triangleCount} triangles need` : `${bvh!.nodeCount} BVH nodes need`} ${failure.requiredBytes} bytes of GPU storage; this device's storage binding limit is ${failure.limitBytes} bytes (${failure.maxElements} ${failure.resource === "triangles" ? "triangles" : "nodes"}). All triangles are traced on the CPU tracer instead.`);
        }
        return;
      }
      try {
        if (bvh) {
          if (site === "refit") gpu.refitScene(geometry, bvh);
          else gpu.uploadScene(geometry, bvh);
        }
        gpuLightKey = "";
        ensureGpuSystems();
      } catch (error) { fallBackToCpu(String((error as Error)?.message ?? error)); }
    }
  };

  const rebuildScene = (traceable: readonly RenderItem[]): boolean => {
    const started = performance.now();
    const geometry = buildSceneTraceGeometry(traceMeshesFromRenderItems(traceable), { maxLayers: gpu?.limits.maxTextureArrayLayers ?? 256 });
    if (trace?.bvh && geometry.topologyKey === trace.geometry.topologyKey) {
      refitSceneBvh(trace.bvh, geometry.positions);
      install(geometry, trace.bvh, "refit", performance.now() - started);
      return true;
    }
    if (geometry.triangleCount === 0) { install(geometry, null, "main-thread", performance.now() - started); return true; }
    if (geometry.triangleCount <= SYNC_BVH_TRIANGLES) {
      install(geometry, buildSceneBvh(geometry.positions, geometry.materialIds), "main-thread", performance.now() - started);
      return true;
    }
    // Large scenes build off the main thread; the previous BVH (if any) keeps tracing until this one is installed.
    buildPending = true;
    void buildSceneBvhAsync(geometry.positions, geometry.materialIds).then(({ bvh, site }) => {
      buildPending = false;
      if (!disposed) readyBuild = { geometry, bvh, site, ms: performance.now() - started };
    }, (error) => { buildPending = false; options.warn(`GI_BVH_BUILD_FAILED: ${String((error as Error)?.message ?? error)}`); });
    return false;
  };

  const bakeSignature = (item: RenderItem): string => {
    const m = itemWorldMatrix(item);
    return `${identity(item.geometry)}:${item.geometry.vertexBuffer.revision}:${Array.from({ length: 16 }, (_, i) => (m[i] ?? 0).toFixed(4)).join(",")}`;
  };

  const publishGpuLightmap = (state: LightmapState, gather: GpuLightmapGather, pass: number, accum: Float32Array): void => {
    const g = state.gpu;
    if (!g || g.gather !== gather || !g.indexMap || !g.coverage) return;
    const atlas = state.prepared.atlas;
    const pixels = new Float32Array(atlas.width * atlas.height * 3);
    for (let i = 0; i < g.coverage.length; i += 1) {
      if (!g.coverage[i]) continue;
      const k = g.indexMap[i]!;
      const count = accum[k * 4 + 3]!;
      if (!(count > 0)) continue;
      const scale = Math.PI / count;
      pixels[i * 3] = accum[k * 4]! * scale; pixels[i * 3 + 1] = accum[k * 4 + 1]! * scale; pixels[i * 3 + 2] = accum[k * 4 + 2]! * scale;
    }
    const map = createProgressiveLightmapRenderData({ width: atlas.width, height: atlas.height, pixels: denoiseLightmap(atlas, pixels, g.coverage), coverage: g.coverage, uvChannel: 1, gutter: atlas.gutter, texelDensity: atlas.texelDensity });
    // Applied at the next prepare: the current frame may still be drawing with the previous map.
    g.pending?.map.texture.dispose();
    g.pending = { map, samples: Math.min(bakeSamples, (pass + 1) * gather.samplesPerPass) };
  };

  /** Maps replaced at the previous frame; disposed once that frame has been drawn. */
  let retiredMaps: NativeBakedLightmapRenderData[] = [];
  const applyPendingLightmaps = (): void => {
    for (const map of retiredMaps) map.texture.dispose();
    retiredMaps = [];
    for (const state of lightmaps.values()) {
      const pending = state.gpu?.pending;
      if (!pending) continue;
      state.gpu!.pending = null;
      if (state.map) retiredMaps.push(state.map);
      state.map = pending.map;
      state.mapSamples = pending.samples;
    }
  };

  const updateLightmaps = (items: readonly RenderItem[], traced: readonly SceneTraceLight[], relight: boolean) => {
    if (!bake || !trace) return;
    const tracer = trace.tracer;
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
        if (relight && !current.error) {
          current.job = null; current.jobSamples = 0; current.mapSamples = 0;
          if (current.gpu) { current.gpu.gather?.dispose(); current.gpu.gather = null; }
        }
        continue;
      }
      current?.map?.texture.dispose(); current?.gpu?.pending?.map.texture.dispose();
      current?.gpu?.gather?.dispose();
      try {
        const prepared = prepareLightmapTarget(item, bakeResolution);
        lightmaps.set(name, { name, signature: sig, resolution: bakeResolution, prepared, map: null, mapSamples: 0, job: null, jobSamples: 0, gpu: null });
      } catch (error) {
        lightmaps.set(name, { name, signature: sig, resolution: bakeResolution, prepared: undefined as never, map: null, mapSamples: 0, job: null, jobSamples: 0, gpu: null, error: String((error as Error).message ?? error) });
        options.warn(`LIGHTMAP_ATLAS_FAILED: "${name}": ${String((error as Error).message ?? error)}`);
      }
    }
    const deadline = performance.now() + bakeBudgetMs;
    const maxDistance = bake.maxDistance ?? (tracer.bounds ? Math.hypot(...[0, 1, 2].map((a) => tracer.bounds!.max[a]! - tracer.bounds!.min[a]!)) : 100);
    if (gpuActive() && gpu) {
      // GPU: rasterize each atlas once on the CPU (texel positions and normals, no tracing), then gather passes.
      let rayBudget = Math.round(bakeBudgetMs * GPU_RAYS_PER_MS);
      for (const state of lightmaps.values()) {
        if (state.error) continue;
        if (!state.gpu) {
          const texels: number[] = [];
          const raster = new NativeLightmapBake({
            atlas: { ...state.prepared.atlas, uvChannel: 1 },
            mesh: { positions: state.prepared.positions, normals: state.prepared.normals, uvs: state.prepared.uvs, indices: state.prepared.indices },
            lights: [],
            indirect: (position, normal) => { const k = texels.length / 8; texels.push(position[0], position[1], position[2], 0, normal[0], normal[1], normal[2], 0); return [k, 0, 0]; }
          });
          state.gpu = { raster, texels, indexMap: null, coverage: null, gather: null, pending: null };
        }
        const g = state.gpu;
        if (g.raster) {
          while (g.raster.status !== "complete" && performance.now() < deadline) {
            const step = g.raster.step(4096);
            if (step.status === "failed" || step.status === "cancelled") { state.error = `bake ${step.status}`; break; }
          }
          if (g.raster.status !== "complete") continue;
          const result = g.raster.result();
          g.indexMap = Float32Array.from({ length: result.coverage.length }, (_, i) => result.irradiance[i * 3]!);
          g.coverage = result.coverage;
          g.raster = null;
        }
        if (!g.gather && !(state.map && state.mapSamples >= bakeSamples)) {
          const gather = new GpuLightmapGather(gpu, Float32Array.from(g.texels), bakeSamples, GPU_LIGHTMAP_PASS_SAMPLES, sky, maxDistance);
          gather.onPass = (pass, accum) => publishGpuLightmap(state, gather, pass, accum);
          g.gather = gather;
        }
        if (g.gather && rayBudget > 0) rayBudget -= g.gather.step(rayBudget);
        if (g.gather?.done) { g.gather.dispose(); g.gather = null; }
      }
      return;
    }
    // CPU: progressive bake, quick low-sample pass first, then the full pass; one budget across all targets per frame.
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
        const baked = state.job.result();
        state.map = createProgressiveLightmapRenderData({ ...baked, pixels: denoiseLightmap(state.prepared.atlas, baked.irradiance, baked.coverage) });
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

  /** One frame of GPU lighting work; returns false when the GPU path failed (the caller then runs the CPU path). */
  const updateGpu = (traced: readonly SceneTraceLight[], nextLights: string, sceneChanged: boolean, frameIndex: number, items: readonly RenderItem[], relight: boolean): boolean => {
    const t = gpu!;
    try {
      if (gpuLightKey !== nextLights) { t.setLights(traced); gpuLightKey = nextLights; }
      if (gpuTileQueue.length && t.hasScene) {
        const tiles = gpuTileQueue;
        gpuTileQueue = [];
        t.fillAlbedoTiles(tiles, texelsLanded, texelsFailed);
      }
      if (!t.hasScene) return true;
      const started = performance.now();
      if (gpuDdgi) gpuDdgi.update();
      if (cache && gpuCache && (cacheDynamic || !cacheBuilt || gpuCache.receiverPasses < STATIC_CACHE_PASSES)) {
        if (!cacheBuilt || (cacheDynamic && sceneChanged)) { cache.rebuild(trace!.geometry); gpuCache.rebuild(); cacheBuilt = true; }
        gpuCache.update();
      }
      if (reflOwnsCache && reflCache && gpuRefl && (frameIndex % reflInterval === 0 || !reflBuilt)) {
        if (!reflBuilt || sceneChanged) { reflCache.rebuild(trace!.geometry); gpuRefl.rebuild(); reflBuilt = true; }
        gpuRefl.update();
      }
      cacheUpdateMs = performance.now() - started;
      updateLightmaps(items, traced, relight);
      t.submit();
    } catch (error) {
      fallBackToCpu(String((error as Error)?.message ?? error));
      return false;
    }
    if (t.failure) { fallBackToCpu(t.failure); return false; }
    return true;
  };

  const prepare = (items: readonly RenderItem[], frame: AdvancedLightingFrame, lights: readonly CollectedLight[]): readonly RenderItem[] => {
    decideGpu(frame);
    texelDevice = frame.device;
    if (texturesLanded) {
      // Device texels arrived: rebuild the trace geometry (CPU atlas, radiance-cache voxels) so lighting re-converges.
      texturesLanded = false;
      signature = "";
      lastTracerBuild = -Infinity;
      if (!gpuActive()) warmFrames = 4;
    }
    if (frame.frameIndex !== lastFrameIndex) applyPendingLightmaps();
    if (gpu && (frame.device.contextLost || frame.device.disposed)) fallBackToCpu("the WebGPU device was lost");
    if (gpu && gpu.failure) fallBackToCpu(gpu.failure);
    const traceable = items.filter(isTraceable);
    const nextSignature = sceneSignature(traceable);
    let sceneChanged = false;
    // Moving geometry rebuilds (or refits) the BVH at most every 200 ms; the first build warms every system at full rate.
    const now = performance.now();
    if (readyBuild) {
      const ready = readyBuild;
      readyBuild = null;
      install(ready.geometry, ready.bvh, ready.site, ready.ms);
      sceneChanged = true;
    }
    if (!buildPending && nextSignature !== signature && (!trace || now - lastTracerBuild >= 200)) {
      signature = nextSignature;
      lastTracerBuild = now;
      if (rebuildScene(traceable)) sceneChanged = true;
    }
    const traced = traceLightsFromCollected(lights);
    const nextLights = lightSignature(traced);
    const lightsChanged = nextLights !== lightKey;
    // A light change is absorbed by the budgeted updates (hysteresis); only the first frame warms at full rate.
    if (lightsChanged) { lightKey = nextLights; cache?.lightsChanged(); gpuCache?.lightsChanged(); }
    // One update per frame: reflection-probe faces and extra views of the same frame reuse it.
    if (trace && frame.frameIndex !== lastFrameIndex) {
      lastFrameIndex = frame.frameIndex;
      convergeLeft = sceneChanged || lightsChanged ? CONVERGE_UPDATES : Math.max(0, convergeLeft - 1);
      const started = performance.now();
      // A moved occluder or light restarts every bake once the scene has settled (a mesh's own move re-atlases
      // just that mesh); the previous maps stay applied meanwhile.
      if ((sceneChanged || lightsChanged) && lightmaps.size > 0) { relightPending = true; lastChangeFrame = frame.frameIndex; }
      const relight = relightPending && frame.frameIndex - lastChangeFrame >= RELIGHT_SETTLE_FRAMES;
      if (relight) relightPending = false;
      if (!(gpuActive() && updateGpu(traced, nextLights, sceneChanged, frame.frameIndex, items, relight))) {
        const tracer = trace.tracer;
        if (field) {
          // While warming, update every probe so the first frames already carry indirect light.
          const summary = field.update(tracer, traced, warmFrames > 0 ? 1e9 : budgetMs, warmFrames > 0 ? field.volume.totalProbes : undefined, true);
          ddgiProbesPerFrame = summary.probesUpdated;
        }
        if (reflOwnsCache && reflCache && (frame.frameIndex % reflInterval === 0 || !reflBuilt)) {
          if (!reflBuilt || sceneChanged) { reflCache.rebuild(trace.geometry); reflBuilt = true; }
          reflCache.update(tracer, traced, reflBudgetMs);
        }
        if (cache && (cacheDynamic || !cacheBuilt || cache.receiverPasses < STATIC_CACHE_PASSES)) {
          if (!cacheBuilt || (cacheDynamic && sceneChanged)) { cache.rebuild(trace.geometry); cacheBuilt = true; }
          const cacheStarted = performance.now();
          cache.update(tracer, traced, cacheBudgetMs);
          cacheUpdateMs = performance.now() - cacheStarted;
        }
        if (warmFrames > 0) warmFrames -= 1;
        updateLightmaps(items, traced, relight);
      }
      lastUpdateMs = performance.now() - started;
    }
    let ddgiSource: AdvancedLightingSource | undefined;
    if (field) {
      const gd = gpuActive() ? gpuDdgi : null;
      const data: DDGIProbeFieldRenderData = gd ? gd.renderData() : field.renderData();
      const revision = data.revision;
      ddgiSource = {
        kind: "ddgi", data, intensity: field.volume.intensity,
        assertCurrent: () => { if (disposed || (gd ? gd.revision : field.revision) !== revision) throw new Error("ADVANCED_LIGHTING_FRAME_STALE: DDGI probes changed while rendering"); },
        current: () => (gd ? gd.renderData() : field.renderData())
      };
    }
    const volumeData = (volume: GpuRadianceVolume | null, owner: SceneRadianceCache): { data: VoxelIndirectRenderData; current: () => VoxelIndirectRenderData; revision: () => number } => {
      const gv = gpuActive() ? volume : null;
      return gv
        ? { data: gv.renderData(), current: () => gv.renderData(), revision: () => gv.revision }
        : { data: owner.volume.renderData(), current: () => owner.volume.renderData(), revision: () => owner.volume.revision };
    };
    let cacheSource: AdvancedLightingSource | undefined;
    if (cache) {
      const source = volumeData(gpuCache, cache);
      const data = source.data;
      const revision = data.revision;
      const diagonal = Math.hypot(...[0, 1, 2].map((a) => data.bounds.max[a]! - data.bounds.min[a]!));
      cacheSource = {
        kind: "voxel", data, intensity: 1, maxDistance: diagonal,
        assertCurrent: () => { if (disposed || source.revision() !== revision) throw new Error("ADVANCED_LIGHTING_FRAME_STALE: radiance cache changed while rendering"); },
        current: source.current
      };
    }
    let reflSource: VoxelReflectionSource | undefined;
    if (reflCache && reflConfig) {
      const source = volumeData(reflOwnsCache ? gpuRefl : gpuCache, reflCache);
      const data = source.data;
      const revision = data.revision;
      reflSource = {
        data,
        intensity: reflConfig.intensity ?? 1,
        mirrorRoughness: reflConfig.roughnessCones === false ? 1.01 : (reflConfig.mirrorRoughnessThreshold ?? 0.12),
        maxDistance: Math.hypot(...[0, 1, 2].map((a) => data.bounds.max[a]! - data.bounds.min[a]!)),
        assertCurrent: () => { if (disposed || source.revision() !== revision) throw new Error("ADVANCED_LIGHTING_FRAME_STALE: voxel reflections changed while rendering"); }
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
    settling(): boolean {
      if (disposed) return false;
      if (buildPending || readyBuild !== null || texturesLanded || texelRequests.size > 0) return true;
      if (!trace) return false;
      return relightPending || ((field !== null || cache !== null || reflCache !== null) && convergeLeft > 0)
        || (cache !== null && cacheBuilt && (gpuActive() && gpuCache ? gpuCache.receiverPasses : cache.receiverPasses) < STATIC_CACHE_PASSES)
        || [...lightmaps.values()].some((state) => !state.error && (state.job !== null || state.mapSamples < bakeSamples || Boolean(state.gpu?.pending)));
    },
    report(): SceneLightingReport {
      const onGpu = gpuActive();
      const current = trace as TraceState | null;
      return {
        backend: onGpu ? "webgpu-compute" : "cpu",
        bvh: current ? { triangles: current.geometry.triangleCount, nodes: current.bvh?.nodeCount ?? 0, state: buildPending ? "building" : "ready",
          lastBuildMs, site: lastBuildSite, refits } : (buildPending ? { triangles: 0, nodes: 0, state: "building", lastBuildMs, site: lastBuildSite, refits } : null),
        gpu: onGpu && gpu ? { lastGpuMs: (gpu as GpuSceneTracer).lastGpuMs, gpuTiming: (gpu as GpuSceneTracer).gpuTiming, dispatches: (gpu as GpuSceneTracer).lastDispatches } : null,
        lightmaps: [...lightmaps.values()].map((state) => ({
          name: state.name,
          state: state.error ? "failed" : !state.map ? (state.job || state.gpu ? "baking" : "pending") : state.job || state.gpu?.gather || state.mapSamples < bakeSamples ? "refining" : "complete",
          samples: state.mapSamples,
          resolution: state.resolution,
          ...(state.error ? { error: state.error } : {})
        })),
        voxelReflections: reflCache ? { resolution: reflCache.resolution, sharedWithRadianceCache: !reflOwnsCache, stampedDraws: reflStamped } : null,
        radianceCache: cache ? {
          resolution: cache.resolution,
          surfaceCells: onGpu && gpuCache ? (gpuCache as GpuRadianceVolume).surfaceCells : cache.surfaceCells,
          completedPasses: onGpu && gpuCache ? (gpuCache as GpuRadianceVolume).completedPasses : cache.completedPasses,
          lastUpdateMs: cacheUpdateMs,
          stampedDraws: cacheStamped
        } : null,
        ddgi: field ? {
          probes: field.volume.totalProbes,
          convergedProbes: onGpu && gpuDdgi ? (gpuDdgi as GpuDdgiField).convergedProbes : field.convergedProbes,
          inactiveProbes: onGpu && gpuDdgi ? (gpuDdgi as GpuDdgiField).inactiveProbes
            : Array.from({ length: field.volume.totalProbes }, (_, i) => field.isProbeActive(i) ? 0 : 1).reduce<number>((a, b) => a + b, 0),
          lastUpdateMs,
          raysPerFrame: rays,
          probesPerFrame: ddgiProbesPerFrame,
          relativeChange: onGpu && gpuDdgi ? (gpuDdgi as GpuDdgiField).lastRelativeChange : field.lastRelativeChange,
          triangles: current?.geometry.triangleCount ?? 0,
          stampedDraws: stamped,
          unlitDraws: unlit
        } : null
      };
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      releaseGpuSystems();
      try { gpu?.dispose(); } catch { /* lost */ }
      gpu = null;
      field?.dispose();
      cache?.dispose();
      if (reflOwnsCache) reflCache?.dispose();
      for (const state of lightmaps.values()) { state.map?.texture.dispose(); state.gpu?.pending?.map.texture.dispose(); }
      for (const map of retiredMaps) map.texture.dispose();
      retiredMaps = [];
      lightmaps.clear();
    }
  };
}
