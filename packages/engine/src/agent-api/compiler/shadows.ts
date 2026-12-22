// PR 0b-1 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import { resolveVarianceShadow } from "./varianceShadow.js";
import { cachedSearchParams } from "../../contracts/urlCache.js";
import type { AuraRendererRuntimeObservation, AuraSceneSnapshot, AuraVec3 } from "../nodes/types.js";
import { resolveProductionRuntimeShadowTuning } from "../compiler/observations.js";
import { liveInstanceCount } from "./primitives.js";
import { setCompileEvidence } from "./compileEvidence.js";
import { groups } from "../nodes/groups.js";
import { mediaMatches } from "../platform.js";
import { resolveRendererSceneCategory } from "../rendererDiagnostics.js";
import { createSpotShadowProjection, resolveShadowPcfTapTier, selectSpotShadowAtlasTier, type CollectedLight, type RendererShadowOptions, type ShadowPcfTapTier, type ShadowPcfTapTierDecision } from "@aura3d/rendering";
import { collectPrd02Lights, prd02LightingOn, readLightingKillSwitches, resolveLightingTier, selectShadowedLights, type Prd02LightingKillSwitches } from "./lights.js";
import type { LocalShadowAtlasConfig, RayTracedSunShadowConfig, VirtualShadowClipmapConfig } from "@aura3d/rendering/contracts";
import type { AuraRayTracedShadowsSpec, AuraShadowAtlasSpec, AuraVirtualShadowMapsSpec } from "../packs/virtualShadows.js";

/** PRD-02 flag path returns a RendererShadowOptions-shaped view of the
 *  resolved `ShadowSystemConfig` plus the config itself on `prd02Shadows`
 *  (additive member; legacy consumers ignore it). */
export interface Prd02ShadowOptions extends RendererShadowOptions {
  readonly prd02Shadows?: ShadowSystemConfig;
  /** `effects.contactShadows()` opt-in consumed by the prd02.contactShadows
   *  contributor (PRD-02 §6.5; additive member, legacy consumers ignore it). */
  readonly prd02Contact?: {
    readonly length?: number;
    readonly thickness?: number;
    readonly steps?: number;
    readonly intensity?: number;
    readonly lights?: "sun" | "shadowed";
  };
  /** `?a3dLighting=` kill switches resolved at compile (PRD-02 §6.5). */
  readonly prd02KillSwitches?: Prd02LightingKillSwitches;
  /**
   * `shadows.rayTraced()`: the sun's visibility is traced against a BVH of the casters by the contact-shadow contributor
   * (`passes/Prd02ContactShadowsContributor.ts`), at every tier.
   */
  readonly prd02RayTraced?: RayTracedSunShadowConfig;
}

/**
 * The scene's `shadows.vsm` / `shadows.atlas` / `shadows.rayTraced` nodes (the first enabled one of each kind), read by
 * `createPrd02ShadowOptions` and by the local-shadow budget (`observations.ts`).
 */
export function advancedShadowNodes(snapshot: AuraSceneSnapshot): {
  readonly vsm?: AuraVirtualShadowMapsSpec;
  readonly atlas?: AuraShadowAtlasSpec;
  readonly rayTraced?: AuraRayTracedShadowsSpec;
} {
  let vsm: AuraVirtualShadowMapsSpec | undefined;
  let atlas: AuraShadowAtlasSpec | undefined;
  let rayTraced: AuraRayTracedShadowsSpec | undefined;
  for (const node of groups.flatten(snapshot.nodes)) {
    if (node.kind !== "effect" || (node as { enabled?: boolean }).enabled === false) continue;
    const effect = node.effect as string;
    if (effect === "virtual-shadow-maps") vsm ??= (node as { virtualShadowMaps?: AuraVirtualShadowMapsSpec }).virtualShadowMaps;
    else if (effect === "shadow-atlas") atlas ??= (node as { shadowAtlas?: AuraShadowAtlasSpec }).shadowAtlas;
    else if (effect === "ray-traced-shadows") rayTraced ??= (node as { rayTracedShadows?: AuraRayTracedShadowsSpec }).rayTracedShadows;
  }
  return { ...(vsm ? { vsm } : {}), ...(atlas ? { atlas } : {}), ...(rayTraced ? { rayTraced } : {}) };
}

const advancedShadowWarnings = new Set<string>();
function warnAdvancedShadowOnce(message: string): void {
  if (advancedShadowWarnings.has(message)) return;
  advancedShadowWarnings.add(message);
  console.warn(message);
}

function isNodeExcludedFromShadowBounds(node: AuraSceneSnapshot["nodes"][number]): boolean {
  if (
    node.kind === "light" ||
    node.kind === "effect" ||
    node.kind === "environment" ||
    node.kind === "interaction"
  ) {
    return true;
  }
  const castShadow = "castShadow" in node ? node.castShadow : undefined;
  const receiveShadow = "receiveShadow" in node ? node.receiveShadow : undefined;
  if (castShadow === false && receiveShadow === false) return true;
  if (castShadow === false && node.kind === "primitive") {
    if (node.material?.unlit === true) return true;
    const position: AuraVec3 = Array.isArray(node.position) ? node.position : [0, 0, 0];
    const nodeScale = node.scale;
    const scale = typeof nodeScale === "number"
      ? Math.abs(nodeScale)
      : Array.isArray(nodeScale) ? Math.max(...nodeScale.map(Math.abs)) : 1;
    const nodeSize = node.size;
    const sizeExtent = typeof nodeSize === "number"
      ? Math.abs(nodeSize)
      : Array.isArray(nodeSize) ? Math.max(...nodeSize.map(Math.abs)) : 1;
    const effectiveExtent = scale * sizeExtent;
    // Exclude non-casting sky domes / celestial spheres / distant backdrop props
    // so a 500 m sky shell or distant planet never inflates cascade fitting.
    if (node.primitive !== "plane" && (effectiveExtent >= 80 || Math.hypot(...position) >= 150)) {
      return true;
    }
  }
  return false;
}

function nodeShadowBoundsRadius(node: AuraSceneSnapshot["nodes"][number]): number {
  if (isNodeExcludedFromShadowBounds(node)) return 0;
  const position: AuraVec3 = "position" in node && Array.isArray(node.position) ? node.position : [0, 0, 0];
  if (position[1] <= -50) return 0;
  const nodeScale = "scale" in node ? node.scale : undefined;
  const scale = typeof nodeScale === "number"
    ? Math.abs(nodeScale)
    : Array.isArray(nodeScale) ? Math.max(...nodeScale.map(Math.abs)) : 1;
  const nodeSize = "size" in node ? (node as { readonly size?: number | readonly number[] }).size : undefined;
  const halfSize = typeof nodeSize === "number"
    ? Math.max(1, 0.5 * Math.abs(nodeSize))
    : Array.isArray(nodeSize)
      ? Math.max(1, 0.5 * Math.max(...nodeSize.map(Math.abs)))
      : 1;
  let best = 0;
  const instancesList = "instances" in node && Array.isArray(node.instances) ? node.instances : undefined;
  if (instancesList && instancesList.length > 0) {
    for (let i = 0; i < instancesList.length; i += 1) {
      const inst = instancesList[i]!;
      const instScaleRaw = inst.scale;
      if (instScaleRaw === 0 || (Array.isArray(instScaleRaw) && instScaleRaw.every((v) => v === 0))) continue;
      const ip = inst.position;
      const wx = position[0] + (ip ? ip[0] : 0);
      const wy = position[1] + (ip ? ip[1] : 0);
      const wz = position[2] + (ip ? ip[2] : 0);
      if (wy <= -50 || !Number.isFinite(wx + wy + wz)) continue;
      const instScale = typeof instScaleRaw === "number"
        ? Math.abs(instScaleRaw)
        : Array.isArray(instScaleRaw) ? Math.max(...instScaleRaw.map(Math.abs)) : 1;
      const r = Math.hypot(wx, wy, wz) + scale * instScale * halfSize;
      if (r > best) best = r;
    }
    return best;
  }
  const denseMatrices = "instanceMatrices" in node && node.instanceMatrices instanceof Float32Array
    ? node.instanceMatrices
    : undefined;
  if (denseMatrices && denseMatrices.length >= 16) {
    for (let o = 0; o + 15 < denseMatrices.length; o += 16) {
      const wx = position[0] + denseMatrices[o + 12]!;
      const wy = position[1] + denseMatrices[o + 13]!;
      const wz = position[2] + denseMatrices[o + 14]!;
      if (wy <= -50 || !Number.isFinite(wx + wy + wz)) continue;
      const s0 = Math.hypot(denseMatrices[o]!, denseMatrices[o + 1]!, denseMatrices[o + 2]!);
      const s1 = Math.hypot(denseMatrices[o + 4]!, denseMatrices[o + 5]!, denseMatrices[o + 6]!);
      const s2 = Math.hypot(denseMatrices[o + 8]!, denseMatrices[o + 9]!, denseMatrices[o + 10]!);
      const maxS = Math.max(s0, s1, s2);
      if (!(maxS > 0) || !Number.isFinite(maxS)) continue;
      const r = Math.hypot(wx, wy, wz) + scale * maxS * halfSize;
      if (r > best) best = r;
    }
    return best;
  }
  const r = Math.hypot(...position) + scale * halfSize;
  return Number.isFinite(r) ? r : 0;
}

export function createProductionRuntimeShadowOptions(
  snapshot: AuraSceneSnapshot,
  collectedLights: readonly CollectedLight[],
  flags?: { on(name: string): boolean },
  /** 6.0 visual defaults for this canvas (`visualDefaultsFor(canvas)`): contact-hardening sun shadow by default. */
  defaults?: { readonly contactHardeningShadows?: boolean }
): RendererShadowOptions {
  // T0-28: callers with an app-resolved QrFlags pass it (see qr-request);
  // the ambient URL/env resolution inside prd02LightingOn is the fallback.
  if (prd02LightingOn(flags)) return createPrd02ShadowOptions(snapshot, defaults?.contactHardeningShadows === true ? { contactHardeningDefault: true } : {});
  const nodes = groups.flatten(snapshot.nodes);
  const names = nodes.map((node) => "name" in node ? node.name?.toLowerCase() ?? "" : "");
  const category = resolveRendererSceneCategory(snapshot, names);
  const sceneRadius = nodes.reduce((radius, node) => Math.max(radius, nodeShadowBoundsRadius(node)), 1);
  const shadowCaster = collectedLights.find((light) => light.castsShadow);
  const size = sceneRadius > 30 ? 4096 : sceneRadius > 10 ? 2048 : 1024;
  const tuning = resolveProductionRuntimeShadowTuning(shadowCaster?.kind, size, sceneRadius);
  return {
    enabled: Boolean(shadowCaster),
    size,
    ...tuning,
    strength: category === "city-day" ? 0.38
      : category === "material" || category === "product" ? 0.24
        : 0.32,
    pcfRadius: size >= 2048 ? 1.5 : 1.2,
    pcfSamples: size >= 2048 ? 16 : 9,
    filter: "pcf",
    label: `aura3d-root-production-${category}-${size}px-shadow-map`
  };
}

export function describeProductionSpotShadow(input: {
  readonly requested: boolean;
  readonly casterIsSpot: boolean;
  readonly casterName?: string;
  readonly angle?: number;
  readonly penumbra?: number;
  readonly range?: number;
  readonly mapRendered: boolean;
  readonly mapSampled: boolean;
}): NonNullable<AuraRendererRuntimeObservation["shadow"]>["spot"] {
  if (!input.requested || !input.casterIsSpot || input.angle === undefined) {
    return {
      requested: input.requested,
      casterIsSpot: input.casterIsSpot,
      ...(input.casterName === undefined ? {} : { casterName: input.casterName }),
      spotPixelBacked: false,
      reason: !input.requested
        ? "no authored spot requested a shadow map"
        : !input.casterIsSpot
          ? "shadow requested but the caster slot went to a non-spot light"
          : "spot caster has no cone description"
    };
  }
  // Tier selection validates the cone fail-closed (RangeError on bad angle);
  // the full projection matrix composes in-device from this cone + range.
  const tier = selectSpotShadowAtlasTier(input.angle);
  createSpotShadowProjection(input.angle, Math.max(1, input.range ?? 12));
  const backed = input.mapRendered && input.mapSampled;
  return {
    requested: true,
    casterIsSpot: true,
    ...(input.casterName === undefined ? {} : { casterName: input.casterName }),
    angle: input.angle,
    ...(input.penumbra === undefined ? {} : { penumbra: input.penumbra }),
    range: Math.max(1, input.range ?? 12),
    atlasResolution: tier.resolution,
    atlasReason: tier.reason,
    spotPixelBacked: backed,
    reason: backed
      ? `spot shadow map rendered and sampled (${tier.resolution}px ${tier.reason})`
      : "spot caster selected but the device shows no rendered+sampled shadow map yet"
  };
}

// ---------- PRD-02 §6.4 — flag-path shadow system config ----------

import type { AuraQualityTier } from "@aura3d/rendering/contracts";
import { MAX_LOCAL_SHADOW_LIGHTS, QUALITY_TIERS } from "@aura3d/rendering/contracts";

/** Renderer-facing shadow config produced under A3D_QR_LIGHTING (PRD-02 §6.4). */
export interface ShadowSystemConfig {
  readonly enabled: boolean;
  /** Per-cascade/local map size — the C-27 tier value (default) or a per-light override. */
  readonly mapSize: 1024 | 2048 | 4096;
  /** Cascade count: "auto" resolves to 1 when scene radius ≤ 15 m, else the tier value. */
  readonly requestedCascadeCount?: number;
  readonly cascadeReductionReason?: string;
  /** Sun maps: 1..4 split cascades, or with `vsm` 1..8 clipmap levels (the renderer packs 5..8 two per texture). */
  readonly cascades: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  readonly maxDistance: number;              // min(camera.far, 150)
  readonly splitLambda: number;              // 0.75 practical split
  readonly blend: number;                    // 0.1 cascade blend band
  readonly variance?: ReturnType<typeof resolveVarianceShadow>;
  readonly filter: "hard" | "pcf" | "pcss" | "vsm" | "castano" | "vogel";
  /** Occlusion gain in full shadow, clamped to [0, 1]. */
  readonly strength: number;
  /** Signed normalized depth offset. Explicit zero disables the offset. */
  readonly bias: number;
  /** Normal offset in the selected units, default 1.5 texels. */
  readonly normalBias: number;
  readonly normalBiasUnits?: "texel" | "world";
  readonly autoBias?: boolean;
  readonly sceneRadius: number;
  /** PCF tap-count cap (PRD-2 WP-3): 32 keeps the authored kernel, 16 / 8 reduce it. Undefined = `resolveShadowPcfTapTier` default. */
  readonly pcfTapTier?: ShadowPcfTapTier;
  /** Why `pcfTapTier` was chosen (diagnostics). */
  readonly pcfTapReason?: ShadowPcfTapTierDecision["reason"];
  /**
   * The sun's `shadow.softness` (receiver PCF kernel reach in shadow-map texels). Absent when the author left it unset,
   * which keeps the default kernel (the same as 1).
   */
  readonly softness?: number;
  readonly filterQuality?: "economy" | "balanced" | "quality";
  /**
   * The sun's `shadow.fit` box (5.7.0): one cascade over a fixed light-space box, so the light matrix and the world size of
   * a shadow-map texel do not follow the camera. Absent for `fit: "camera"` or unset (the camera-fit cascades).
   */
  readonly fit?: ResolvedShadowFit;
  /**
   * The sun's `shadow.contactHardening` request with its resolved `lightSize` (angular diameter in radians). Absent
   * when disabled. Either filter "pcss" or contactHardening enables the search.
   */
  readonly contactHardening?: { readonly lightSize: number; readonly defaulted?: boolean; readonly maxRadiusTexels?: number };
  /** `shadows.vsm`: the sun renders as a virtual-shadow-map clipmap of `cascades` levels instead of split cascades. */
  readonly vsm?: VirtualShadowClipmapConfig;
  /** `shadows.atlas`: local-light atlas edge, tile sizes, receiver PCF radius and budget. */
  readonly atlas?: LocalShadowAtlasConfig;
}

/** Default `shadow.lightSize` of a contact-hardening sun shadow: an angular diameter of 0.05 rad (about 2.9 degrees). */
export const DEFAULT_CONTACT_HARDENING_LIGHT_SIZE = 0.05;

/**
 * `shadow.contactHardening` validated: anything but `true` is off (undefined). With it, `lightSize` must be unset or a
 * finite number > 0 (`SHADOW_LIGHT_SIZE_INVALID`).
 */
export function resolveContactHardening(options: { readonly contactHardening?: unknown; readonly lightSize?: unknown } | undefined): { readonly lightSize: number } | undefined {
  if (options?.contactHardening === undefined || options.contactHardening === false) return undefined;
  if (options.contactHardening !== true) throw new TypeError(`SHADOW_CONTACT_HARDENING_INVALID: shadow.contactHardening must be a boolean, got ${String(options.contactHardening)}`);
  const lightSize = options.lightSize;
  if (lightSize === undefined) return { lightSize: DEFAULT_CONTACT_HARDENING_LIGHT_SIZE };
  if (typeof lightSize !== "number" || !Number.isFinite(lightSize) || lightSize <= 0) {
    throw new RangeError(`SHADOW_LIGHT_SIZE_INVALID: shadow.lightSize must be a finite number > 0 (radians) with contactHardening, got ${String(lightSize)}`);
  }
  return { lightSize };
}

/** `shadow.fit` normalised: `halfExtents` across the light (x, y) in world units, `depth` the full length along it. */
export interface ResolvedShadowFit {
  readonly center: readonly [number, number, number];
  readonly halfExtents: readonly [number, number];
  readonly depth?: number;
}

const AUTHORED_FILTERS: ReadonlySet<string> = new Set(["hard", "pcf", "pcss", "vsm"]);

const FILTER_BY_TIER: Readonly<Record<"pcf2" | "pcf3" | "pcf5", ShadowSystemConfig["filter"]>> = {
  pcf2: "hard",
  pcf3: "castano",
  pcf5: "vogel"
};

/**
 * Shadow-casting instances at or above which an "auto" cascade count is capped at two. Every cascade redraws every caster, so a scene
 * that stamps this many shadow-casting instances (the 18,000-instance forest benchmark) pays for the third pass in every frame while
 * the far cascade's texel density is already coarse; two cascades keep the near range sharp. An explicit `shadow.cascades` is never capped,
 * and `globalThis.__A3D_DENSE_SHADOWS__ = "off"` (or `?denseshadows=off`, see `denseShadowBudgetEnabled`) restores the tier value.
 */
export const DENSE_INSTANCED_CASTER_CASCADE_CAP_INSTANCES = 8192;

export function denseShadowBudgetEnabled(): boolean {
  const g = globalThis as { __A3D_DENSE_SHADOWS__?: string; location?: { search?: string } };
  let value = g.__A3D_DENSE_SHADOWS__;
  try {
    const q = typeof g.location?.search === "string" ? cachedSearchParams(g.location.search).get("denseshadows") : null;
    if (q === "on" || q === "off") value = q;
  } catch {
    // no location (node, workers): fall through to the global
  }
  return value !== "off";
}

/**
 * Explicit PCF tap tier from `globalThis.__A3D_SHADOW_TAPS__` or `?shadowtaps=32|16|8` (URL wins); anything else is ignored.
 * Overrides the quality-tier and dense-scene defaults, for A/B runs and authors who want a fixed tier.
 */
export function shadowTapTierOverride(): ShadowPcfTapTier | undefined {
  const g = globalThis as { __A3D_SHADOW_TAPS__?: unknown; location?: { search?: string } };
  let value: unknown = g.__A3D_SHADOW_TAPS__;
  try {
    const q = typeof g.location?.search === "string" ? cachedSearchParams(g.location.search).get("shadowtaps") : null;
    if (q !== null) value = q;
  } catch {
    // no location (node, workers): fall through to the global
  }
  const n = typeof value === "string" ? Number(value) : value;
  return n === 32 || n === 16 || n === 8 ? n : undefined;
}

function readOptIn(globalKey: "__A3D_DENSE_SHADOW_TAPS__" | "__A3D_QUALITY_SHADOW_TAPS__", param: string): boolean {
  const g = globalThis as { location?: { search?: string } } & Partial<Record<typeof globalKey, string>>;
  let value = g[globalKey];
  try {
    const q = typeof g.location?.search === "string" ? cachedSearchParams(g.location.search).get(param) : null;
    if (q === "on" || q === "off") value = q;
  } catch {
    // no location (node, workers): fall through to the global
  }
  return value === "on";
}

/**
 * Opt-in for the dense-scene PCF cap (8 taps from DENSE_SHADOW_CASTER_INSTANCES casters): `globalThis.__A3D_DENSE_SHADOW_TAPS__ = "on"`
 * or `?densetaps=on` (URL wins). Off by default: the 8-tap kernel moved the 18,000-instance forest by 2% (inside run-to-run noise) and
 * changed pixels by up to 9/255 in the interior (evidence/forest-10k/shadow-tier/README.md), so it stays opt-in until a scene needs it.
 */
export function denseShadowTapTierEnabled(): boolean {
  return readOptIn("__A3D_DENSE_SHADOW_TAPS__", "densetaps");
}

/**
 * Opt-in for the quality-tier PCF cap (low 8, medium 16, high / ultra 32): `__A3D_QUALITY_SHADOW_TAPS__ = "on"` or `?qualitytaps=on`.
 * Off by default: the flag-path kernel is 9 taps, so `low` would swap the 9-tap grid for an 8-tap Poisson kernel on every default render,
 * and that swap exceeds the 6/255 visual limit (same evidence). Tiers 16 and 32 never change a 9-tap kernel.
 */
export function shadowQualityTapTierEnabled(): boolean {
  return readOptIn("__A3D_QUALITY_SHADOW_TAPS__", "qualitytaps");
}

/**
 * Live instances across shadow-casting instanced primitive nodes (nodes parked at y <= -50 excluded, like the scene radius).
 * Pool slots parked at world y <= -50 or at scale 0 are not casters and do not count (SI-7, `liveInstanceCount`).
 */
export function shadowCastingInstanceCount(snapshot: AuraSceneSnapshot): number {
  let total = 0;
  for (const node of groups.flatten(snapshot.nodes)) {
    if (node.kind !== "primitive" || !node.castShadow || !Array.isArray(node.instances)) continue;
    const position: AuraVec3 = Array.isArray(node.position) ? node.position : [0, 0, 0];
    if (position[1] <= -50) continue;
    total += liveInstanceCount(node);
  }
  return total;
}

/**
 * Scene-bounds radius for shadow sizing. Nodes parked at y ≤ -50 (the
 * offstage convention) do not count — the map size must not grow because
 * an agent parked something far below the stage (PRD-02 §6.4 test).
 */
export function sceneShadowRadius(snapshot: AuraSceneSnapshot): number {
  const nodes = groups.flatten(snapshot.nodes);
  return nodes.reduce((radius, node) => Math.max(radius, nodeShadowBoundsRadius(node)), 1);
}

/**
 * Flag-path shadow defaults (PRD-02 §6.4): strength 1.0,
 * size from the C-27 tier (`QUALITY_TIERS[tier].shadow`), "auto" cascades
 * (1 when scene radius ≤ 15 m), maxDistance = min(camera.far, 150),
 * lambda 0.75, automatic depth offset, normalBias = 1.5 texels.
 */
export function resolveShadowSystemConfig(
  snapshot: AuraSceneSnapshot,
  descriptors: readonly { readonly kind?: string; readonly shadowRequested: boolean; readonly shadowDisabled?: boolean; readonly shadowOptions?: { readonly cascades?: number | "auto"; readonly maxDistance?: number; readonly splitLambda?: number; readonly blend?: number; readonly mapSize?: number | readonly [number, number]; readonly intensity?: number; readonly normalBiasUnits?: "texel" | "world"; readonly filter?: "hard" | "pcf" | "pcss" | "vsm"; readonly blurSamples?: number; readonly varianceFloor?: number; readonly lightBleedReduction?: number; readonly bias?: number; readonly normalBias?: number; readonly softness?: number; readonly filterQuality?: "economy" | "balanced" | "quality"; readonly maxRadiusTexels?: number; readonly fit?: unknown; readonly contactHardening?: unknown; readonly lightSize?: unknown } }[],
  tier: AuraQualityTier,
  options: {
    readonly cameraFar?: number;
    /**
     * 6.0 visual defaults: turn contact hardening on for a soft-filtered sun shadow whose author left
     * `shadow.contactHardening` unset (an explicit `false` or `filter: "hard"` keeps it off). Marked `defaulted`.
     */
    readonly contactHardeningDefault?: boolean;
  } = {}
): ShadowSystemConfig {
  const settings = QUALITY_TIERS[tier];
  const radius = sceneShadowRadius(snapshot);
  // Legacy callers may provide directional settings without a light kind.
  const sunOptions = descriptors.find((d) =>
    (d.kind === "directional" || d.kind === undefined) && d.shadowRequested && !d.shadowDisabled
  )?.shadowOptions;
  for (const d of descriptors) resolveVarianceShadow(d.kind, d.shadowOptions);
  const variance = resolveVarianceShadow("directional", sunOptions);
  const cascadesOpt = sunOptions?.cascades;
  const denseBudget = denseShadowBudgetEnabled();
  // The cascade-cap kill switch (__A3D_DENSE_SHADOWS__) controls only the cascade cap; the tap tier always sees the real caster count.
  const allCasterInstances = shadowCastingInstanceCount(snapshot);
  const casterInstances = (cascadesOpt === undefined || cascadesOpt === "auto") && denseBudget ? allCasterInstances : 0;
  const dense = casterInstances >= DENSE_INSTANCED_CASTER_CASCADE_CAP_INSTANCES && settings.shadow.cascades > 2 && radius > 15;
  // Evidence for audits (tests/browser/shadow-proxy-ab.spec.ts): this page's cascade count was capped by the dense-instance budget.
  // Recorded per app; mirrored to the page global only for apps that publish route state (compileEvidence.ts).
  if (dense) setCompileEvidence("__A3D_DENSE_SHADOW_CAP__", { instances: casterInstances, tierCascades: settings.shadow.cascades, cascades: 2 });
  const fit = resolveShadowFit(sunOptions?.fit);
  // A fixed `shadow.fit` box is one cascade (an authored `cascades` is ignored with it).
  const cascades = fit ? 1 : (cascadesOpt === undefined || cascadesOpt === "auto")
    ? (radius <= 15 ? 1 : (dense ? (Math.min(settings.shadow.cascades, 2) as 1 | 2 | 3 | 4) : settings.shadow.cascades))
    : (cascadesOpt as 1 | 2 | 3 | 4);
  const requestedCascadeCount = typeof cascadesOpt === "number" ? cascadesOpt : settings.shadow.cascades;
  const requestedSize = sunOptions?.mapSize ?? settings.shadow.mapSize;
  if (typeof requestedSize !== "number" || !Number.isSafeInteger(requestedSize) || requestedSize < 1) {
    throw new RangeError("SHADOW_MAP_SIZE_INVALID: directional shadows require a positive square map size");
  }
  const mapSize = requestedSize as ShadowSystemConfig["mapSize"];
  if ([sunOptions?.bias, sunOptions?.normalBias, sunOptions?.intensity].some(value => value !== undefined && !Number.isFinite(value))) {
    throw new RangeError("SHADOW_RECEIVER_INVALID: expected finite receiver settings");
  }
  const tapTier = resolveShadowPcfTapTier({ quality: tier, casterInstances: allCasterInstances, requested: shadowTapTierOverride(), qualityDefault: shadowQualityTapTierEnabled(), denseDefault: denseShadowTapTierEnabled() });
  // Evidence for audits and the remote A/B (tests/browser/shadow-filter-tier-ab.spec.ts): the tap tier this page resolved.
  setCompileEvidence("__A3D_SHADOW_TAP_TIER__", { tier: tapTier.tier, reason: tapTier.reason, casterInstances: allCasterInstances, quality: tier });
  const softness = resolveShadowSoftness(sunOptions?.softness);
  const { filterQuality, maxRadiusTexels } = sunOptions ?? {};
  if (filterQuality !== undefined && filterQuality !== "quality" && filterQuality !== "economy" && filterQuality !== "balanced") throw new RangeError("SHADOW_FILTER_QUALITY_INVALID");
  if (maxRadiusTexels !== undefined && (!Number.isFinite(maxRadiusTexels) || maxRadiusTexels < 0.5 || maxRadiusTexels > 32)) {
    throw new RangeError("SHADOW_RADIUS_CAP_INVALID: expected 0.5 to 32 texels");
  }
  // 6.1: explicit PCF remains fixed even on canvases with contact hardening on by default.
  const useDefault = options.contactHardeningDefault === true && sunOptions?.contactHardening === undefined
    && sunOptions?.filter === undefined && settings.shadow.filter !== "pcf2"
    && descriptors.some((d) => (d.kind === "directional" || d.kind === undefined) && !d.shadowDisabled);
  const requested = resolveContactHardening({
    contactHardening: sunOptions?.contactHardening ?? (sunOptions?.filter === "pcss" || useDefault),
    lightSize: sunOptions?.lightSize
  });
  const contactHardening = !variance && softness !== 0 && sunOptions?.filter !== "hard" && requested
    ? { ...requested, ...(useDefault ? { defaulted: true } : {}), ...(maxRadiusTexels !== undefined ? { maxRadiusTexels } : {}) }
    : undefined;
  const authored = AUTHORED_FILTERS.has(sunOptions?.filter as string) ? sunOptions!.filter! : FILTER_BY_TIER[settings.shadow.filter];
  const filter = variance ? "vsm" : softness === 0 ? "hard" : authored === "pcss" && !contactHardening ? "pcf"
    : authored === "hard" && contactHardening ? "pcss" : authored;
  const enabled = descriptors.some((d) => d.shadowRequested && !d.shadowDisabled);
  return {
    enabled,
    mapSize,
    cascades,
    requestedCascadeCount,
    ...(requestedCascadeCount > cascades ? { cascadeReductionReason: fit ? "fixed-fit" : dense ? "dense-instances" : "small-scene" } : {}),
    maxDistance: Math.min(options.cameraFar ?? 150, sunOptions?.maxDistance ?? 150),
    splitLambda: sunOptions?.splitLambda ?? 0.75,
    blend: sunOptions?.blend ?? 0.1,
    // An authored filter wins over the tier's (5.7.0); unset keeps the tier filter.
    filter,
    ...(variance ? { variance } : {}),
    strength: Math.max(0, Math.min(1, sunOptions?.intensity ?? 1)),
    autoBias: sunOptions?.bias === undefined,
    normalBiasUnits: sunOptions?.normalBiasUnits ?? "texel",
    bias: sunOptions?.bias ?? 0,
    normalBias: Math.max(0, sunOptions?.normalBias ?? 1.5),
    sceneRadius: radius,
    ...(filterQuality ? { filterQuality } : {}),
    pcfTapTier: tapTier.tier,
    pcfTapReason: tapTier.reason,
    ...(softness === undefined ? {} : { softness }),
    ...(fit === undefined ? {} : { fit }),
    ...(contactHardening === undefined ? {} : { contactHardening })
  };
}

/**
 * `shadow.fit` validated: unset or `"camera"` is the camera fit (undefined). A box needs a finite `center`, an `extent` that
 * is a finite number > 0 (half the side of a square box) or a pair `[halfWidth, halfHeight]` across the light, and an
 * optional finite `depth` > 0 (the box's full length along the light, centred on `center`). Anything else throws
 * `SHADOW_FIT_INVALID`.
 */
export function resolveShadowFit(value: unknown): ResolvedShadowFit | undefined {
  if (value === undefined || value === "camera") return undefined;
  const fail = (why: string): never => {
    throw new RangeError(`SHADOW_FIT_INVALID: shadow.fit ${why}`);
  };
  if (!value || typeof value !== "object") return fail(`must be "camera" or { center, extent, depth? }, got ${String(value)}`);
  const { center, extent, depth } = value as { center?: unknown; extent?: unknown; depth?: unknown };
  if (!Array.isArray(center) || center.length !== 3 || !center.every((v) => typeof v === "number" && Number.isFinite(v))) {
    return fail("center must be a finite [x, y, z]");
  }
  const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
  const halfExtents: readonly [number, number] = positive(extent)
    ? [extent, extent]
    : Array.isArray(extent) && extent.length === 2 && positive(extent[0]) && positive(extent[1])
      ? [extent[0], extent[1]]
      : fail(`extent must be a finite number > 0 or [halfWidth, halfHeight], got ${JSON.stringify(extent)}`);
  if (depth !== undefined && !positive(depth)) return fail(`depth must be a finite number > 0, got ${String(depth)}`);
  return {
    center: [center[0] as number, center[1] as number, center[2] as number],
    halfExtents,
    ...(depth === undefined ? {} : { depth })
  };
}

/**
 * `shadow.softness` validated: unset stays unset (default kernel), a finite value >= 0 passes through (the renderer clamps
 * the kernel at 8 texels), anything else throws `SHADOW_SOFTNESS_INVALID`.
 */
export function resolveShadowSoftness(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`SHADOW_SOFTNESS_INVALID: shadow.softness must be a finite number >= 0 (shadow-map texels), got ${String(value)}`);
  }
  return value;
}

/**
 * `lighting.quality: "auto"` resolves through the C-27 stub (PRD-02 §6.8):
 * "high" on desktop, "medium" on coarse pointers. The real compile-context
 * quality arrives via `resolveLightingTier` once C-36 ctx wiring lands.
 */
export function prd02ResolveTier(requested: AuraQualityTier | "auto" | undefined): AuraQualityTier {
  if (requested && requested !== "auto") return requested;
  const coarse = mediaMatches("(pointer: coarse)");
  return resolveLightingTier(undefined, { quality: { tier: coarse ? "medium" : "high" } });
}

/**
 * Flag-path shadow options (PRD-02 §6.4): `collectPrd02Lights` →
 * `selectShadowedLights` (explicit shadow first, autoSun promotes one
 * directional, max = 1 sun + tier localShadowLights) →
 * `resolveShadowSystemConfig` (strength 1.0, C-27 map size, bias 0, normalBias
 * auto). Legacy `resolveProductionShadowCasterIndex` /
 * `resolveProductionRuntimeShadowTuning` are not consulted on this path.
 */
export function createPrd02ShadowOptions(
  snapshot: AuraSceneSnapshot,
  options: { readonly tier?: AuraQualityTier | "auto"; readonly cameraFar?: number; readonly contactHardeningDefault?: boolean } = {}
): Prd02ShadowOptions {
  const tier = prd02ResolveTier(options.tier);
  const collected = collectPrd02Lights(snapshot);
  const advanced = advancedShadowNodes(snapshot);
  const selection = selectShadowedLights(collected.descriptors, {
    autoSunShadow: true,
    max: 1 + (advanced.atlas ? Math.min(MAX_LOCAL_SHADOW_LIGHTS, advanced.atlas.maxLocalLights) : QUALITY_TIERS[tier].shadow.localShadowLights)
  });
  const baseConfig = resolveShadowSystemConfig(snapshot, collected.descriptors, tier, {
    cameraFar: options.cameraFar,
    ...(options.contactHardeningDefault === true ? { contactHardeningDefault: true } : {})
  });
  const config = applyAdvancedShadowConfig(baseConfig, advanced, collected.descriptors.some((d) => d.kind === "directional" && !d.shadowDisabled));
  const rayTraced = advanced.rayTraced;
  if (rayTraced && !collected.descriptors.some((d) => d.kind === "directional" && !d.shadowDisabled)) {
    warnAdvancedShadowOnce("RAY_TRACED_SHADOWS_NO_SUN: shadows.rayTraced() traces the shadow-casting directional light; the scene has none, so nothing is traced. Add lights.directional({ shadow: true }).");
  }
  const contactNode = groups.flatten(snapshot.nodes).find(
    (node) => node.kind === "effect" && (node.effect as string) === "contact-shadows"
  );
  const contactRequest = contactNode && "contactShadows" in contactNode
    ? (contactNode as { readonly contactShadows?: Prd02ShadowOptions["prd02Contact"] }).contactShadows
    : undefined;
  return {
    enabled: config.enabled && selection.casters.length > 0,
    size: config.mapSize,
    strength: config.strength,
    bias: config.bias,
    filter: "pcf",
    cascadeCount: config.cascades,
    cascadeLambda: config.splitLambda,
    label: `aura3d-prd02-${tier}-${config.mapSize}px-${config.cascades}casc-shadow-map`,
    prd02Shadows: config,
    ...(contactRequest ? { prd02Contact: contactRequest } : {}),
    ...(rayTraced ? { prd02RayTraced: {
      sunAngularRadius: rayTraced.sunAngularRadius,
      normalBias: rayTraced.normalBias,
      maxRayDistance: rayTraced.maxRayDistance,
      intensity: rayTraced.intensity,
      ...(rayTraced.samples !== undefined ? { samples: rayTraced.samples } : {}),
      maxTriangles: rayTraced.maxTriangles,
      replaceShadowMap: rayTraced.replaceShadowMap,
      temporalAlpha: rayTraced.temporalAlpha
    } } : {}),
    prd02KillSwitches: readLightingKillSwitches()
  };
}

/**
 * Folds `shadows.vsm` and `shadows.atlas` into the resolved sun config:
 * - vsm: `cascades` = `vsm.levels` (1..8, the builder's validated range): the renderer draws and samples every level on
 *   WebGL2 and WebGPU, one texture per level up to four and two levels per texture (side by side) for five to eight, so
 *   no requested level is dropped or merged. `intensity` adds to the sun's own strength (1 - (1 - sun)(1 - intensity)), an authored `pcfRadius` → receiver `softness` (otherwise the sun's own), `normalBias` in world metres, `poolProfile: "mobile"`
 *   halves the map size (min 1024). A fixed `shadow.fit` sun keeps its one box map and gets VSM page caching over it
 *   (only pages a changed caster touched are redrawn). A variance-filtered sun (`filter: "vsm"`) keeps its variance
 *   filter: each level's redrawn pages are re-filtered into its moment map. No shadow-casting sun:
 *   `SHADOW_VSM_NO_SUN` warning, nothing changes.
 * - atlas: carried as `atlas` (edge, tile range, PCF radius, budget) for the renderer's local atlas.
 */
/** `shadows.vsm` levels the renderer draws and samples (`VSM_MAX_SAMPLED_LEVELS` in `@aura3d/rendering`). */
const VSM_MAX_LEVELS = 8;

export function applyAdvancedShadowConfig(
  config: ShadowSystemConfig,
  advanced: ReturnType<typeof advancedShadowNodes>,
  hasSun: boolean
): ShadowSystemConfig {
  let out = config;
  const vsm = advanced.vsm;
  if (vsm) {
    if (!hasSun) {
      warnAdvancedShadowOnce("SHADOW_VSM_NO_SUN: shadows.vsm() renders the shadow-casting directional light as a virtual shadow map; the scene has none, so it has no effect. Add lights.directional({ shadow: true }).");
    } else {
      // A fixed box is one map: VSM pages cache it instead of adding levels.
      const levels = config.fit ? 1 : Math.max(1, Math.min(VSM_MAX_LEVELS, Math.floor(vsm.levels)));
      const mapSize = (vsm.poolProfile === "mobile" ? Math.max(1024, config.mapSize / 2) : config.mapSize) as ShadowSystemConfig["mapSize"];
      out = {
        ...out,
        mapSize,
        cascades: levels as ShadowSystemConfig["cascades"],
        requestedCascadeCount: vsm.levels,
        ...(vsm.levels > levels ? { cascadeReductionReason: config.fit ? "fixed-fit" : "vsm-level-limit" } : {}),
        // `intensity` darkens on top of the sun's own `shadow.intensity`; it never fades that shadow (6.4.2 look).
        strength: vsm.intensity === undefined ? config.strength : 1 - (1 - config.strength) * (1 - Math.max(0, Math.min(1, vsm.intensity))),
        normalBiasUnits: "world",
        normalBias: Math.max(0, vsm.normalBias),
        softness: vsm.pcfRadiusAuthored === true ? Math.max(0, vsm.pcfRadius) : config.softness ?? Math.max(0, vsm.pcfRadius),
        vsm: { levels: vsm.levels, level0ExtentMeters: vsm.level0ExtentMeters, levelScaleFactor: vsm.levelScaleFactor, pageTexels: vsm.pageTexels }
      };
      const { cascadeReductionReason: _reason, ...rest } = out;
      if (vsm.levels <= levels) out = rest as ShadowSystemConfig;
    }
  }
  const atlas = advanced.atlas;
  if (atlas) {
    out = { ...out, atlas: { atlasSize: atlas.atlasSize, minTileSize: atlas.minTileSize, maxTileSize: atlas.maxTileSize, softPcfRadius: atlas.softPcfRadius, maxLocalLights: atlas.maxLocalLights } };
  }
  return out;
}
