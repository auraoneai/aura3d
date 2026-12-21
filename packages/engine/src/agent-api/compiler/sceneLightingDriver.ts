/**
 * Per-frame driver for the ray-traced scene-lighting nodes: `effects.globalIllumination({ model: "ddgi" | "auto" })`.
 *
 * Loaded lazily by the production renderer only when the scene authors one of these nodes. It wraps the frame's
 * render source with the renderer's advanced-lighting carrier: before batching it flattens the opaque items into a
 * BVH (`SceneRayTracer`, rebuilt only when geometry or transforms change), spends the node's per-frame budget
 * tracing DDGI probes, and stamps every eligible lit draw with the probe atlas so the generated forward programs
 * (GLSL and WGSL) add the probe irradiance as local diffuse light. Items the generated program cannot shade are
 * left unstamped and counted in `report().unlitDraws`.
 */
import type { CollectedLight, RenderItem, RenderSource } from "@aura3d/rendering";
import {
  DDGIProbeField, SceneRayTracer, stampAdvancedLightingBinding, traceLightsFromCollected, traceMeshesFromRenderItems,
  ADVANCED_LIGHTING_BINDING, type AdvancedLightingFrame, type AdvancedLightingSource, type DDGIProbeFieldOptions, type SceneTraceLight
} from "@aura3d/rendering/lighting";
import type { AuraSceneNode } from "../nodes/types.js";
import { ADVANCED_LIGHTING_PREPARE_FRAME, type AdvancedLightingPrepareFrame } from "./advancedLightingBridge.js";
import { sceneLightingNodes } from "./sceneLighting.js";

/** Quality tier names as the renderer resolves them. */
export type SceneLightingTier = "low" | "medium" | "high" | "ultra" | string;

export interface SceneLightingDriverOptions {
  readonly nodes: readonly AuraSceneNode[];
  readonly tier: SceneLightingTier;
  /** True when the item's material routes to the generated forward program (the only program sampling probes). */
  readonly eligible: (item: RenderItem) => boolean;
  readonly warn: (message: string) => void;
}

export interface SceneLightingReport {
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

export function createSceneLightingDriver(options: SceneLightingDriverOptions): SceneLightingDriver | null {
  const giNodes = sceneLightingNodes(options.nodes, "global-illumination");
  if (giNodes.length === 0) return null;
  if (giNodes.length > 1) options.warn(`GI_DUPLICATE: ${giNodes.length} effects.globalIllumination nodes; the first one drives the probe field.`);
  const config = ((giNodes[0] as { readonly userData?: { readonly auraGlobalIllumination?: GiNodeConfig } }).userData?.auraGlobalIllumination ?? {}) as GiNodeConfig;
  const low = options.tier === "low";
  const rays = config.raysPerProbe ?? (low ? 32 : options.tier === "ultra" ? 128 : 64);
  const field = new DDGIProbeField({ ...config.probeGrid, raysPerProbe: rays, ...(config.intensity !== undefined ? { intensity: config.intensity } : {}) });
  // The probe update is CPU ray tracing; the budget is per frame wall time. Low tier halves it (visible, slower convergence).
  const budgetMs = Math.max(0.05, (config.maxUpdateMs ?? 0.4) * (low ? 0.5 : 1));
  const intensity = field.volume.intensity;
  let tracer: SceneRayTracer | null = null;
  let signature = "";
  let lightKey = "";
  let lastUpdateMs = 0;
  let stamped = 0;
  let unlit = 0;
  let disposed = false;
  let warnedTruncated = false;
  // A scene change invalidates radiance: drop hysteresis so the field re-converges quickly.
  let warmFrames = 0;
  let lastFrameIndex = -1;

  const prepare = (items: readonly RenderItem[], frame: AdvancedLightingFrame, lights: readonly CollectedLight[]): readonly RenderItem[] => {
    const traceable = items.filter(isTraceable);
    const nextSignature = sceneSignature(traceable);
    if (!tracer || nextSignature !== signature) {
      tracer = new SceneRayTracer(traceMeshesFromRenderItems(traceable));
      signature = nextSignature;
      warmFrames = 4;
      if (tracer.truncated && !warnedTruncated) {
        warnedTruncated = true;
        options.warn(`GI_SCENE_TRUNCATED: the DDGI tracer keeps the first ${tracer.triangleCount} triangles of the scene.`);
      }
    }
    const traced = traceLightsFromCollected(lights);
    const nextLights = lightSignature(traced);
    if (nextLights !== lightKey) { lightKey = nextLights; warmFrames = Math.max(warmFrames, 4); }
    // One probe update per frame: reflection-probe faces and extra views of the same frame reuse it.
    if (frame.frameIndex !== lastFrameIndex) {
      lastFrameIndex = frame.frameIndex;
      const started = performance.now();
      // While warming, update every probe once per frame so the first frames already carry indirect light.
      field.update(tracer, traced, warmFrames > 0 ? 1e9 : budgetMs, warmFrames > 0 ? field.volume.totalProbes : undefined);
      if (warmFrames > 0) warmFrames -= 1;
      lastUpdateMs = performance.now() - started;
    }
    const data = field.renderData();
    const revision = data.revision;
    const source: AdvancedLightingSource = {
      kind: "ddgi", data, intensity,
      assertCurrent: () => { if (disposed || field.revision !== revision) throw new Error("ADVANCED_LIGHTING_FRAME_STALE: DDGI probes changed while rendering"); },
      current: () => field.renderData()
    };
    stamped = 0; unlit = 0;
    return items.map((item) => {
      if ((item as RenderItem & { readonly [ADVANCED_LIGHTING_BINDING]?: unknown })[ADVANCED_LIGHTING_BINDING]) return item;
      if (!isTraceable(item)) return item;
      if (!item.geometry.vertexBuffer.format.hasAttribute("normal") || !options.eligible(item)) { unlit += 1; return item; }
      stamped += 1;
      return stampAdvancedLightingBinding(item, frame, source);
    });
  };

  return {
    wrapSource<T extends RenderSource>(source: T): T {
      if (disposed) return source;
      const previous = (source as T & { readonly [ADVANCED_LIGHTING_PREPARE_FRAME]?: AdvancedLightingPrepareFrame })[ADVANCED_LIGHTING_PREPARE_FRAME];
      const lights = [...(source.collectedLights ?? [])];
      const chained: AdvancedLightingPrepareFrame = (items, frame, stage, beforeCollect) => {
        if (stage === "before-batching") return prepare(previous ? previous(items, frame, stage) : items, frame, lights);
        return previous ? previous(items, frame, stage, beforeCollect) : items;
      };
      return { ...source, [ADVANCED_LIGHTING_PREPARE_FRAME]: chained };
    },
    report(): SceneLightingReport {
      return { ddgi: {
        probes: field.volume.totalProbes,
        convergedProbes: field.convergedProbes,
        inactiveProbes: Array.from({ length: field.volume.totalProbes }, (_, i) => field.isProbeActive(i) ? 0 : 1).reduce<number>((a, b) => a + b, 0),
        lastUpdateMs,
        raysPerFrame: rays,
        triangles: (tracer as SceneRayTracer | null)?.triangleCount ?? 0,
        stampedDraws: stamped,
        unlitDraws: unlit
      } };
    },
    dispose(): void { if (!disposed) { disposed = true; field.dispose(); } }
  };
}
