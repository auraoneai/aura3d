// 6.0: the 5.8/5.9 visual capabilities are on by default (opt-out, not opt-in).
//
// One pure decision per mount (`resolveVisualDefaults`) says which of them this app gets, from its quality mode, the
// mount quality tier and its `effects` opt-outs. The decision is recorded per canvas, so the compile stages that run
// outside the app's option scope (the post bag, the sun shadow config) read the same answer. The runtime quality
// governor steps the defaulted features down on a measured frame-budget overrun (most expensive first, see
// `RUNTIME_QUALITY_LADDER`); an authored request is never removed by this module.

import { QUALITY_TIERS, runtimeQualityStateFor, type AuraQualityMode } from "@aura3d/rendering";
import type { AuraQualityTier } from "@aura3d/rendering/contracts";
import type { AuraCreateAppOptions, AuraEffectNode, AuraSceneNode, AuraSceneSnapshot } from "../nodes/types.js";
import { groups } from "../nodes/groups.js";
import { mediaMatches } from "../platform.js";

/**
 * Per-app switches for the features 6.0 turns on by default. Every key defaults to `true` (on where the quality tier
 * allows it); `false` turns that one default off. `effects: false` on `createAuraApp` turns all of them off. An effect the
 * scene authors itself (`effects.ambientOcclusion()`, `effects.screenSpaceReflections()`, `shadow.contactHardening`) is
 * never changed by these switches.
 */
export interface AuraVisualDefaultsOptions {
  /** Screen-space ambient occlusion (GTAO, post stage S2). On from the `medium` tier; half resolution below `ultra`. */
  readonly ambientOcclusion?: boolean;
  /** Screen-space reflections (post stage S3), subtle (intensity 0.35, roughness 0.3). On from the `high` tier. */
  readonly screenSpaceReflections?: boolean;
  /** Contact-hardening (PCSS) sun shadows on `material.pbr` receivers. On from the `high` tier. */
  readonly contactHardeningShadows?: boolean;
}

export type AuraVisualDefaultFeature = keyof AuraVisualDefaultsOptions;

const FEATURES: readonly AuraVisualDefaultFeature[] = ["ambientOcclusion", "screenSpaceReflections", "contactHardeningShadows"];

/** Lowest quality tier on which each default runs. */
export const VISUAL_DEFAULT_MIN_TIER: Readonly<Record<AuraVisualDefaultFeature, AuraQualityTier>> = Object.freeze({
  ambientOcclusion: "medium",
  screenSpaceReflections: "high",
  contactHardeningShadows: "high"
});

const TIER_RANK: Readonly<Record<AuraQualityTier, number>> = { low: 0, medium: 1, high: 2, ultra: 3 };

/** What `app.diagnostics().visualDefaults` reports for the last mount. */
export interface AuraVisualDefaultsReport {
  /** Quality tier the defaults were chosen for (the app's `renderer.quality` tier, else the device class). */
  readonly tier: AuraQualityTier;
  /** Defaults this mount turned on. */
  readonly enabled: readonly AuraVisualDefaultFeature[];
  /** Defaults the app turned off (`effects: false` or `effects.<feature>: false`). */
  readonly optedOut: readonly AuraVisualDefaultFeature[];
  /** Defaults the tier or quality mode leaves off, with the reason. */
  readonly tierOff: readonly { readonly feature: AuraVisualDefaultFeature; readonly reason: string }[];
  /** Defaults the runtime quality governor has stepped down after a measured frame-budget overrun (live). */
  readonly steppedDown: readonly AuraVisualDefaultFeature[];
}

export interface ResolvedVisualDefaults {
  readonly tier: AuraQualityTier;
  readonly ambientOcclusion: boolean;
  readonly screenSpaceReflections: boolean;
  readonly contactHardeningShadows: boolean;
  readonly optedOut: readonly AuraVisualDefaultFeature[];
  readonly tierOff: readonly { readonly feature: AuraVisualDefaultFeature; readonly reason: string }[];
}

/** `renderer.quality` tier when the app names one (string or `{ tier }`), else undefined (`"auto"` / unset). */
function explicitTier(renderer: AuraCreateAppOptions["renderer"]): AuraQualityTier | undefined {
  const option = renderer?.quality as unknown;
  const named = typeof option === "string" ? option : (option as { readonly tier?: unknown } | undefined)?.tier;
  return typeof named === "string" && named !== "auto" && named in QUALITY_TIERS ? (named as AuraQualityTier) : undefined;
}

/** The mount tier the defaults are chosen for: explicit `renderer.quality`, else `medium` on coarse pointers, else `high`. */
export function visualDefaultsTier(options: Pick<AuraCreateAppOptions, "renderer">): AuraQualityTier {
  return explicitTier(options.renderer) ?? (mediaMatches("(pointer: coarse)") ? "medium" : "high");
}

function readOptOuts(value: unknown): Readonly<Partial<Record<AuraVisualDefaultFeature, boolean>>> | false {
  if (value === undefined || value === true) return {};
  if (value === false) return false;
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`EFFECTS_OPTION_INVALID: effects must be false or { ambientOcclusion?, screenSpaceReflections?, contactHardeningShadows? }, got ${String(value)}`);
  }
  const out: Partial<Record<AuraVisualDefaultFeature, boolean>> = {};
  for (const [key, flag] of Object.entries(value)) {
    if (!(FEATURES as readonly string[]).includes(key)) {
      throw new TypeError(`EFFECTS_OPTION_INVALID: unknown effects.${key} (expected ${FEATURES.join(", ")})`);
    }
    if (flag !== undefined && typeof flag !== "boolean") throw new TypeError(`EFFECTS_OPTION_INVALID: effects.${key} must be a boolean`);
    if (flag !== undefined) out[key as AuraVisualDefaultFeature] = flag;
  }
  return out;
}

/**
 * Which defaults an app gets. `safe-basic` gets none (it is the direct path, with no post chain); `compat.post: "3.0"` gets
 * none (the legacy chain has no tier gating). Otherwise each feature is on when its tier minimum is met and the app did
 * not opt out. Invalid `effects` values throw `EFFECTS_OPTION_INVALID`.
 */
export function resolveVisualDefaults(input: {
  readonly quality: AuraQualityMode | undefined;
  readonly options: Pick<AuraCreateAppOptions, "renderer" | "compat"> & { readonly effects?: unknown };
  readonly tier?: AuraQualityTier;
}): ResolvedVisualDefaults {
  const tier = input.tier ?? visualDefaultsTier(input.options);
  const optOuts = readOptOuts(input.options.effects);
  const quality = input.quality ?? "auto";
  const optedOut: AuraVisualDefaultFeature[] = [];
  const tierOff: { feature: AuraVisualDefaultFeature; reason: string }[] = [];
  const on: Record<AuraVisualDefaultFeature, boolean> = { ambientOcclusion: false, screenSpaceReflections: false, contactHardeningShadows: false };
  for (const feature of FEATURES) {
    if (optOuts === false || optOuts[feature] === false) {
      optedOut.push(feature);
      continue;
    }
    if (quality === "safe-basic") {
      tierOff.push({ feature, reason: 'quality "safe-basic" renders on the direct path' });
      continue;
    }
    if (input.options.compat?.post === "3.0") {
      tierOff.push({ feature, reason: 'compat.post "3.0" keeps the legacy post chain' });
      continue;
    }
    const min = VISUAL_DEFAULT_MIN_TIER[feature];
    if (TIER_RANK[tier] < TIER_RANK[min]) {
      tierOff.push({ feature, reason: `off below the ${min} tier (mount tier ${tier})` });
      continue;
    }
    on[feature] = true;
  }
  return { tier, ...on, optedOut, tierOff };
}

/** True when the defaults add a post stage (and so need the HDR target). */
export function visualDefaultsNeedPost(defaults: ResolvedVisualDefaults): boolean {
  return defaults.ambientOcclusion || defaults.screenSpaceReflections;
}

/** The direct-path blocker these defaults add, or none. */
export function visualDefaultsDirectPathBlockers(defaults: ResolvedVisualDefaults): string[] {
  const names = [
    ...(defaults.ambientOcclusion ? ["ambient occlusion"] : []),
    ...(defaults.screenSpaceReflections ? ["screen-space reflections"] : [])
  ];
  return names.length > 0 ? [`visual defaults (${names.join(", ")}); effects: false keeps the direct path`] : [];
}

const canvasDefaults = new WeakMap<object, ResolvedVisualDefaults>();

/** Record this mount's defaults on its canvas (read by the post and shadow compile stages). */
export function setVisualDefaults(canvas: object, defaults: ResolvedVisualDefaults | undefined): void {
  if (defaults) canvasDefaults.set(canvas, defaults);
  else canvasDefaults.delete(canvas);
}

export function visualDefaultsFor(canvas: object | null | undefined): ResolvedVisualDefaults | undefined {
  return canvas ? canvasDefaults.get(canvas) : undefined;
}

/** Live report: the mount decision plus what the runtime governor has stepped down since. */
export function visualDefaultsReport(defaults: ResolvedVisualDefaults, canvas?: object | null): AuraVisualDefaultsReport {
  const runtime = runtimeQualityStateFor(canvas ?? undefined);
  const postTier = runtime?.postTier;
  const steppedDown: AuraVisualDefaultFeature[] = [];
  if (defaults.contactHardeningShadows && runtime?.defaultContactHardening === false) steppedDown.push("contactHardeningShadows");
  if (defaults.screenSpaceReflections && postTier !== undefined && QUALITY_TIERS[postTier].ssr === "off") steppedDown.push("screenSpaceReflections");
  if (defaults.ambientOcclusion && (runtime?.defaultAmbientOcclusion === false || (postTier !== undefined && QUALITY_TIERS[postTier].ambientOcclusion === "off"))) {
    steppedDown.push("ambientOcclusion");
  }
  return {
    tier: defaults.tier,
    enabled: FEATURES.filter((feature) => defaults[feature]),
    optedOut: defaults.optedOut,
    tierOff: defaults.tierOff,
    steppedDown
  };
}

/** Default node values: subtle, so a scene tuned without them is not restyled. */
export const DEFAULT_AMBIENT_OCCLUSION_NODE: AuraEffectNode = Object.freeze({
  kind: "effect",
  effect: "ambient-occlusion",
  name: "aura default ambient occlusion",
  intensity: 0.6,
  radius: 0.5,
  postAuthored: Object.freeze(["intensity", "radius"]) as readonly string[]
} as AuraEffectNode);

export const DEFAULT_SCREEN_SPACE_REFLECTIONS_NODE: AuraEffectNode = Object.freeze({
  kind: "effect",
  effect: "screen-space-reflections",
  name: "aura default screen space reflections",
  intensity: 0.35,
  roughness: 0.3,
  postAuthored: Object.freeze(["intensity", "roughness"]) as readonly string[]
} as AuraEffectNode);

const injected = new WeakMap<AuraSceneSnapshot, { readonly key: string; readonly snapshot: AuraSceneSnapshot }>();

/**
 * The snapshot the post compile reads: the authored one plus the default effect nodes this canvas gets and the scene does
 * not already author (an authored or preset AO / contact-occlusion node, or SSR node, wins). Returns the same snapshot
 * when nothing is added. Memoised per snapshot so the per-frame compile does not allocate.
 */
export function withVisualDefaultEffects(
  snapshot: AuraSceneSnapshot,
  canvas: object | null | undefined,
  presetEffects: readonly string[] = []
): AuraSceneSnapshot {
  const defaults = visualDefaultsFor(canvas);
  if (!defaults || !visualDefaultsNeedPost(defaults)) return snapshot;
  const runtime = runtimeQualityStateFor(canvas ?? undefined);
  const wantAo = defaults.ambientOcclusion && runtime?.defaultAmbientOcclusion !== false;
  const wantSsr = defaults.screenSpaceReflections;
  if (!wantAo && !wantSsr) return snapshot;
  const key = `${wantAo ? "ao" : ""}|${wantSsr ? "ssr" : ""}|${presetEffects.join(",")}`;
  const cached = injected.get(snapshot);
  if (cached && cached.key === key) return cached.snapshot;
  const authored = new Set<string>(presetEffects);
  for (const node of groups.flatten(snapshot.nodes)) if (node.kind === "effect") authored.add(node.effect);
  const add: AuraSceneNode[] = [];
  if (wantAo && !authored.has("ambient-occlusion") && !authored.has("contact-occlusion")) add.push(DEFAULT_AMBIENT_OCCLUSION_NODE);
  if (wantSsr && !authored.has("screen-space-reflections")) add.push(DEFAULT_SCREEN_SPACE_REFLECTIONS_NODE);
  const result = add.length === 0 ? snapshot : { ...snapshot, nodes: [...snapshot.nodes, ...add] };
  injected.set(snapshot, { key, snapshot: result });
  return result;
}

/** True for a default node or a copy of one (diagnostics tell them from authored ones). */
export function isVisualDefaultNode(node: unknown): boolean {
  const name = (node as { readonly name?: unknown } | null)?.name;
  return name === DEFAULT_AMBIENT_OCCLUSION_NODE.name || name === DEFAULT_SCREEN_SPACE_REFLECTIONS_NODE.name;
}
