// 6.0 / 6.1.3: all advanced visual and runtime capabilities are ON by default (opt-out, not opt-in).
//
// One pure decision per mount (`resolveVisualDefaults`) says which of them this app gets, from its quality mode, the
// mount quality tier, its `effects` opt-outs, `renderer.runtimeQualityPolicy` and the `?aura3d-defaults=` diagnostics
// switch. The decision is recorded per canvas, so the compile stages that run outside the app's option scope (the post
// bag, the sun shadow config) read the same answer. Explicit `effects: false` or `quality: "safe-basic"` bypasses all
// post stages, SSR, GTAO, bloom, grade, TAA and default embedded IBL cleanly.

import { QUALITY_TIERS, type AuraQualityMode } from "@aura3d/rendering";
import type { AuraQualityTier } from "@aura3d/rendering/contracts";
import type { AuraCreateAppOptions } from "./nodes/types.js";
import { mediaMatches } from "./platform.js";

export type AuraDefaultAntiAliasOption = boolean | "taa" | "fxaa" | "msaa" | "smaa" | "off" | "auto";
export type AuraResolvedDefaultAntiAlias = "taa" | "fxaa" | "msaa" | false;
export type AuraVisualDefaultsRuntimePolicy = "p95-120" | "legacy" | "off";

/**
 * 6.1.3 Universal Opt-Out Visual & Runtime Feature Policy contract (PRD §3.1).
 */
export interface AuraVisualDefaultsPolicy613 {
  readonly ambientOcclusion: boolean;
  readonly screenSpaceReflections: boolean;
  readonly contactHardeningShadows: boolean;
  readonly bloom: boolean;
  readonly grade: boolean;
  readonly antiAlias: AuraResolvedDefaultAntiAlias;
  readonly ssrMaterialGuides: boolean;
  readonly runtimeQualityPolicy: AuraVisualDefaultsRuntimePolicy;
}

/**
 * Per-app switches for the features 6.0 + 6.1.3 turn on by default. Every key defaults to `true` (on where the quality
 * tier allows it); `false` turns that one default off. `effects: false` on `createAuraApp` turns all of them off. An
 * effect the scene (or its look) authors itself (`effects.ambientOcclusion()`, `effects.screenSpaceReflections()`,
 * `effects.bloom()`, `effects.colorGrade()`, `effects.antiAlias()`, `shadow.contactHardening`) is never changed by
 * these switches.
 */
export interface AuraVisualDefaultsOptions {
  /** Screen-space ambient occlusion (GTAO, post stage S2): intensity 1, radius from the camera distance. On from `medium`. */
  readonly ambientOcclusion?: boolean;
  /**
   * Screen-space reflections (post stage S3), intensity 0.6, on from the `high` tier. Only in scenes that have a glossy
   * surface (a material with roughness <= 0.35, or metallic >= 0.5 with roughness <= 0.5): S3 reads each pixel's
   * roughness from the forward pass and shows nothing above 0.5, so a matte-only scene would pay for the stage and get
   * nothing. The roughness hint (that surface's roughness) applies only on frames without material guides.
   */
  readonly screenSpaceReflections?: boolean;
  /** Contact-hardening (PCSS) sun shadows on `material.pbr` receivers. On from the `high` tier. */
  readonly contactHardeningShadows?: boolean;
  /** Subtle HDR bloom (threshold 1, intensity 0.3) when the scene and its look author none. On from `medium`. */
  readonly bloom?: boolean;
  /** Filmic grade (contrast 1.1, saturation 1.05, vibrance 0.15, vignette 0.2) when the scene and its look author none. */
  readonly grade?: boolean;
  /**
   * 6.1.3 opt-out anti-aliasing default: native WebGPU TAA (`"taa"`) ON by default on eligible single-sample frames at
   * `high`/`ultra` (`quality: "auto"` on desktop); automatically skipped when MSAA > 1 or `cpu-deterministic`. Pass
   * `false` (or `"off"`) to opt out, or an explicit mode (`"fxaa" | "msaa" | "smaa" | "taa"`).
   */
  readonly antiAlias?: AuraDefaultAntiAliasOption;
  /**
   * 6.1.3 opt-out per-pixel SSR material guides (`a3d.ssrMaterialGuides`): ON by default whenever SSR is active. Pass
   * `false` (or `screenSpaceReflections: false`) to opt out.
   */
  readonly ssrMaterialGuides?: boolean;
}

export type AuraVisualDefaultFeature = "ambientOcclusion" | "screenSpaceReflections" | "contactHardeningShadows" | "bloom" | "grade";

export const VISUAL_DEFAULT_FEATURES: readonly AuraVisualDefaultFeature[] = ["ambientOcclusion", "screenSpaceReflections", "contactHardeningShadows", "bloom", "grade"];

/** All 6.0 + 6.1.3 per-effect opt-out keys accepted on `options.effects`. */
export const VISUAL_DEFAULT_OPTION_KEYS: readonly (keyof AuraVisualDefaultsOptions)[] = [
  ...VISUAL_DEFAULT_FEATURES,
  "antiAlias",
  "ssrMaterialGuides"
];

/** Lowest quality tier on which each default runs. */
export const VISUAL_DEFAULT_MIN_TIER: Readonly<Record<AuraVisualDefaultFeature, AuraQualityTier>> = Object.freeze({
  ambientOcclusion: "medium",
  screenSpaceReflections: "high",
  contactHardeningShadows: "high",
  bloom: "medium",
  grade: "medium"
});

/** URL switch for same-build A/B captures: `?aura3d-defaults=off`, or a list such as `?aura3d-defaults=-ao,-ssr`. */
export const VISUAL_DEFAULTS_QUERY_PARAM = "aura3d-defaults";

const QUERY_ALIASES: Readonly<Record<string, AuraVisualDefaultFeature>> = {
  ao: "ambientOcclusion", ambientocclusion: "ambientOcclusion", gtao: "ambientOcclusion",
  ssr: "screenSpaceReflections", screenspacereflections: "screenSpaceReflections",
  ch: "contactHardeningShadows", pcss: "contactHardeningShadows", contacthardening: "contactHardeningShadows", contacthardeningshadows: "contactHardeningShadows",
  bloom: "bloom",
  grade: "grade", colorgrade: "grade"
};

type Extra613QueryFeature = "antiAlias" | "ssrMaterialGuides";
const QUERY_ALIASES_613: Readonly<Record<string, Extra613QueryFeature>> = {
  aa: "antiAlias", taa: "antiAlias", antialias: "antiAlias",
  guides: "ssrMaterialGuides", ssrguides: "ssrMaterialGuides", ssrmaterialguides: "ssrMaterialGuides"
};

/** What `?aura3d-defaults=` asks for: every default off, or some, plus the tokens it could not read. */
export interface AuraVisualDefaultsQuery {
  readonly value: string;
  readonly off: readonly AuraVisualDefaultFeature[];
  readonly ignored: readonly string[];
  /** Optional 6.1.3-only opt-out tokens (e.g. `-taa`, `-ssrguides`), omitted when empty for 6.0 shape parity. */
  readonly offExtra?: readonly Extra613QueryFeature[];
}

/**
 * Reads `?aura3d-defaults=`: `off` (also `0`, `false`, `none`) turns every default off; a comma list of `-ao`, `-ssr`,
 * `-ch`, `-bloom`, `-grade`, `-taa`, `-ssrguides` (or the full option keys, `no-` also accepted) turns those off;
 * `on` / absent changes nothing. A diagnostics and capture switch: it can only turn defaults off, never an authored effect.
 */
export function parseVisualDefaultsQuery(search: string | null | undefined): AuraVisualDefaultsQuery | undefined {
  if (!search) return undefined;
  let raw: string | null;
  try {
    raw = new URLSearchParams(search).get(VISUAL_DEFAULTS_QUERY_PARAM);
  } catch {
    return undefined;
  }
  if (raw === null) return undefined;
  const value = raw.trim().toLowerCase();
  if (value === "" || value === "on" || value === "1" || value === "true") return { value, off: [], ignored: [] };
  if (value === "off" || value === "0" || value === "false" || value === "none") return { value, off: [...VISUAL_DEFAULT_FEATURES], ignored: [] };
  const off: AuraVisualDefaultFeature[] = [];
  const offExtra: Extra613QueryFeature[] = [];
  const ignored: string[] = [];
  for (const token of value.split(/[\s,]+/)) {
    if (!token) continue;
    const negated = /^(-|no-|!)/.test(token);
    const cleaned = token.replace(/^(-|no-|!)/, "").replace(/[-_]/g, "");
    const feature = QUERY_ALIASES[cleaned];
    const extra = QUERY_ALIASES_613[cleaned];
    if (negated && feature) {
      if (!off.includes(feature)) off.push(feature);
    } else if (negated && extra) {
      if (!offExtra.includes(extra)) offExtra.push(extra);
    } else {
      ignored.push(token);
    }
  }
  return { value, off, ignored, ...(offExtra.length > 0 ? { offExtra } : {}) };
}

const TIER_RANK: Readonly<Record<AuraQualityTier, number>> = { low: 0, medium: 1, high: 2, ultra: 3 };

/** What `app.diagnostics().visualDefaults` reports for the last mount. */
export interface AuraVisualDefaultsReport extends AuraVisualDefaultsPolicy613 {
  /** Quality tier the defaults were chosen for (the app's `renderer.quality` tier, else the device class). */
  readonly tier: AuraQualityTier;
  /** Defaults this mount turned on. */
  readonly enabled: readonly AuraVisualDefaultFeature[];
  /** Default contributions after live content and governor exclusions. Authored effects are independent. */
  readonly effective: readonly AuraVisualDefaultFeature[];
  /** Defaults the app turned off (`effects: false` or `effects.<feature>: false`). */
  readonly optedOut: readonly AuraVisualDefaultFeature[];
  /** Defaults the tier or quality mode leaves off, with the reason. */
  readonly tierOff: readonly { readonly feature: AuraVisualDefaultFeature; readonly reason: string }[];
  /** Defaults the `?aura3d-defaults=` switch turned off for this page load (diagnostics / same-build A/B). */
  readonly queryOff: readonly AuraVisualDefaultFeature[];
  /** The `?aura3d-defaults=` value when present, and tokens it did not recognise. */
  readonly query?: { readonly value: string; readonly ignored: readonly string[] };
  /** Enabled defaults the scene content does not take (live), e.g. SSR without a glossy surface, or an authored stage. */
  readonly contentOff: readonly { readonly feature: AuraVisualDefaultFeature; readonly reason: string }[];
  /** Defaults the runtime quality governor has stepped down after a sustained frame-budget overrun (live). */
  readonly steppedDown: readonly AuraVisualDefaultFeature[];
  /** Runtime quality governor state when it runs on this mount (live): current rung and its last decisions. */
  readonly governor?: {
    readonly rung: number;
    readonly decisions: readonly unknown[];
    /**
     * Step downs the governor reverted because the frame time did not improve by 5% (a CPU-bound app loses quality for
     * nothing); after the first one it stops descending. `{ rung, steppedAtMs, revertedAtMs, beforeMs, afterMs }`.
     */
    readonly ineffective?: readonly { readonly rung: number; readonly beforeMs: number; readonly afterMs: number; readonly steppedAtMs: number; readonly revertedAtMs: number }[];
    readonly stats?: { readonly [key: string]: number };
  };
}

export interface ResolvedVisualDefaults extends AuraVisualDefaultsPolicy613 {
  readonly tier: AuraQualityTier;
  /** Present when the caller explicitly configured `effects: false` or `effects.antiAlias`. */
  readonly antiAliasExplicit?: "taa" | "fxaa" | "msaa" | "smaa" | false;
  readonly optedOut: readonly AuraVisualDefaultFeature[];
  readonly tierOff: readonly { readonly feature: AuraVisualDefaultFeature; readonly reason: string }[];
  readonly queryOff: readonly AuraVisualDefaultFeature[];
  readonly query?: { readonly value: string; readonly ignored: readonly string[] };
}

/** `renderer.quality` tier when the app names one (string or `{ tier }`), else undefined (`"auto"` / unset). */
function explicitTier(renderer: AuraCreateAppOptions["renderer"]): AuraQualityTier | undefined {
  const option = renderer?.quality as unknown;
  const named = typeof option === "string" ? option : (option as { readonly tier?: unknown } | undefined)?.tier;
  return typeof named === "string" && named !== "auto" && named in QUALITY_TIERS ? (named as AuraQualityTier) : undefined;
}

/** True when `renderer.msaa` explicitly requests MSAA > 1 (making single-sample WebGPU TAA ineligible). */
function explicitMsaaSamples(renderer: AuraCreateAppOptions["renderer"]): number {
  const raw = (renderer as { readonly msaa?: unknown } | undefined)?.msaa;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (raw && typeof raw === "object") {
    const samples = (raw as { readonly samples?: unknown; readonly sampleCount?: unknown }).samples
      ?? (raw as { readonly sampleCount?: unknown }).sampleCount;
    if (typeof samples === "number" && Number.isFinite(samples)) return samples;
  }
  return 0;
}

function nonForwardDrawingPath(renderer: AuraCreateAppOptions["renderer"]): boolean {
  const mode = (renderer as { readonly drawingPath?: { readonly mode?: unknown } } | undefined)?.drawingPath?.mode;
  return mode === "deferred" || mode === "visibility" || mode === "meshlet";
}

/** The mount tier the defaults are chosen for: explicit `renderer.quality`, else `medium` on coarse pointers, else `high`. */
export function visualDefaultsTier(options: Pick<AuraCreateAppOptions, "renderer">): AuraQualityTier {
  return explicitTier(options.renderer) ?? (mediaMatches("(pointer: coarse)") ? "medium" : "high");
}

const VALID_AA_MODES = new Set(["taa", "fxaa", "msaa", "smaa", "off", "auto"]);

interface ParsedOptOuts {
  readonly features: Partial<Record<AuraVisualDefaultFeature, boolean>>;
  readonly antiAlias?: AuraDefaultAntiAliasOption;
  readonly ssrMaterialGuides?: boolean;
}

function readOptOuts(value: unknown): ParsedOptOuts | false {
  if (value === undefined || value === true) return { features: {} };
  if (value === false) return false;
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`EFFECTS_OPTION_INVALID: effects must be false or { ${VISUAL_DEFAULT_OPTION_KEYS.map((feature) => `${feature}?`).join(", ")} }, got ${String(value)}`);
  }
  const features: Partial<Record<AuraVisualDefaultFeature, boolean>> = {};
  let antiAlias: AuraDefaultAntiAliasOption | undefined;
  let ssrMaterialGuides: boolean | undefined;
  for (const [key, flag] of Object.entries(value)) {
    if (!(VISUAL_DEFAULT_OPTION_KEYS as readonly string[]).includes(key)) {
      throw new TypeError(`EFFECTS_OPTION_INVALID: unknown effects.${key} (expected ${VISUAL_DEFAULT_OPTION_KEYS.join(", ")})`);
    }
    if (flag === undefined) continue;
    if (key === "antiAlias") {
      if (typeof flag !== "boolean" && (typeof flag !== "string" || !VALID_AA_MODES.has(flag))) {
        throw new TypeError(`EFFECTS_OPTION_INVALID: effects.antiAlias must be a boolean or "taa"|"fxaa"|"msaa"|"smaa"|"off"|"auto"`);
      }
      antiAlias = flag as AuraDefaultAntiAliasOption;
    } else if (key === "ssrMaterialGuides") {
      if (typeof flag !== "boolean") throw new TypeError(`EFFECTS_OPTION_INVALID: effects.ssrMaterialGuides must be a boolean`);
      ssrMaterialGuides = flag;
    } else {
      if (typeof flag !== "boolean") throw new TypeError(`EFFECTS_OPTION_INVALID: effects.${key} must be a boolean`);
      features[key as AuraVisualDefaultFeature] = flag;
    }
  }
  return { features, antiAlias, ssrMaterialGuides };
}

function resolveDefaultRuntimePolicy(
  quality: AuraQualityMode,
  renderer: AuraCreateAppOptions["renderer"]
): AuraVisualDefaultsRuntimePolicy {
  const explicitPolicy = (renderer as { readonly runtimeQualityPolicy?: unknown } | undefined)?.runtimeQualityPolicy;
  if (explicitPolicy === "p95-120") return "p95-120";
  if (explicitPolicy === "legacy" || explicitPolicy === "p95") return "legacy";
  if (explicitPolicy === "off") return "off";
  const adaptiveOff = (renderer as { readonly adaptive?: unknown } | undefined)?.adaptive === false;
  if (quality === "safe-basic" || adaptiveOff || explicitTier(renderer) !== undefined) return "off";
  return quality === "auto" ? "p95-120" : "legacy";
}

/**
 * Which defaults an app gets. `safe-basic` gets none (it is the direct path, with no post chain); `compat.post: "3.0"` gets
 * none (the legacy chain has no tier gating). Otherwise each feature is on when its tier minimum is met, the app did not
 * opt out and the `?aura3d-defaults=` switch (read from `search`) did not turn it off. Invalid `effects` values throw
 * `EFFECTS_OPTION_INVALID`.
 */
export function resolveVisualDefaults(input: {
  readonly quality: AuraQualityMode | undefined;
  readonly options: Pick<AuraCreateAppOptions, "renderer" | "compat"> & { readonly effects?: unknown };
  readonly tier?: AuraQualityTier;
  /** URL query carrying `?aura3d-defaults=`; omitted = not read. */
  readonly search?: string | null;
}): ResolvedVisualDefaults {
  const tier = input.tier ?? visualDefaultsTier(input.options);
  const optOuts = readOptOuts(input.options.effects);
  const quality = input.quality ?? "auto";
  const query = parseVisualDefaultsQuery(input.search);
  const queryAllOff = query !== undefined && (query.value === "off" || query.value === "0" || query.value === "false" || query.value === "none");
  const optedOut: AuraVisualDefaultFeature[] = [];
  const queryOff: AuraVisualDefaultFeature[] = [];
  const tierOff: { feature: AuraVisualDefaultFeature; reason: string }[] = [];
  const on: Record<AuraVisualDefaultFeature, boolean> = { ambientOcclusion: false, screenSpaceReflections: false, contactHardeningShadows: false, bloom: false, grade: false };
  for (const feature of VISUAL_DEFAULT_FEATURES) {
    if (optOuts === false || optOuts.features[feature] === false) {
      optedOut.push(feature);
      continue;
    }
    if (query?.off.includes(feature)) {
      queryOff.push(feature);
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

  // 6.1.3 opt-out anti-aliasing default: TAA ON by default on single-sample frames of every tier whose C-27 row is `postAntiAlias: "taa"`.
  const directOrLegacy = quality === "safe-basic" || input.options.compat?.post === "3.0";
  const queryAaOff = queryAllOff || query?.offExtra?.includes("antiAlias") === true;
  let antiAlias: AuraResolvedDefaultAntiAlias = false;
  let antiAliasExplicit: ResolvedVisualDefaults["antiAliasExplicit"];
  if (optOuts === false) {
    antiAlias = false;
    antiAliasExplicit = false;
  } else if (optOuts.antiAlias === false || optOuts.antiAlias === "off") {
    antiAlias = false;
    antiAliasExplicit = false;
  } else if (!directOrLegacy) {
    if (optOuts.antiAlias === "fxaa") {
      antiAlias = "fxaa";
      antiAliasExplicit = "fxaa";
    } else if (optOuts.antiAlias === "msaa") {
      antiAlias = "msaa";
      antiAliasExplicit = "msaa";
    } else if (optOuts.antiAlias === "smaa") {
      antiAlias = "fxaa";
      antiAliasExplicit = "smaa";
    } else if (optOuts.antiAlias === "taa") {
      antiAlias = "taa";
      antiAliasExplicit = "taa";
    } else if (!queryAaOff && QUALITY_TIERS[tier].postAntiAlias === "taa") {
      // The C-27 tier row decides: Medium, High and Ultra default to TAA on both backends; explicit MSAA > 1 stays MSAA.
      // The native deferred, visibility and meshlet drawing paths have no temporal post input, so an app that selects
      // one keeps the tier's MSAA fallback instead of being forced back onto the forward path every frame.
      antiAlias = explicitMsaaSamples(input.options.renderer) > 1 || nonForwardDrawingPath(input.options.renderer) ? "msaa" : "taa";
    }
  }

  // 6.1.3 opt-out per-pixel SSR material guides: ON by default whenever SSR is active.
  const queryGuidesOff = queryAllOff || query?.offExtra?.includes("ssrMaterialGuides") === true;
  const ssrMaterialGuides = on.screenSpaceReflections
    && optOuts !== false
    && optOuts.ssrMaterialGuides !== false
    && !queryGuidesOff;

  // 6.1.3 opt-out runtime quality governor policy: "p95-120" by default when quality === "auto".
  const runtimeQualityPolicy = resolveDefaultRuntimePolicy(quality, input.options.renderer);

  return {
    tier,
    ...on,
    antiAlias,
    ...(antiAliasExplicit !== undefined ? { antiAliasExplicit } : {}),
    ssrMaterialGuides,
    runtimeQualityPolicy,
    optedOut,
    tierOff,
    queryOff,
    ...(query ? { query: { value: query.value, ignored: query.ignored } } : {})
  };
}

/** True when the defaults add a post stage (and so need the HDR target). */
export function visualDefaultsNeedPost(defaults: ResolvedVisualDefaults): boolean {
  return defaults.ambientOcclusion || defaults.screenSpaceReflections || defaults.bloom || defaults.grade || defaults.antiAlias !== false;
}

/** The direct-path blocker these defaults add, or none. */
export function visualDefaultsDirectPathBlockers(defaults: ResolvedVisualDefaults): string[] {
  const names = [
    ...(defaults.ambientOcclusion ? ["ambient occlusion"] : []),
    ...(defaults.screenSpaceReflections ? ["screen-space reflections"] : []),
    ...(defaults.bloom ? ["bloom"] : []),
    ...(defaults.grade ? ["grade"] : [])
  ];
  if (names.length > 0) return [`visual defaults (${names.join(", ")}); effects: false keeps the direct path`];
  return defaults.antiAlias !== false ? ["visual defaults (anti-alias); effects: false keeps the direct path"] : [];
}
