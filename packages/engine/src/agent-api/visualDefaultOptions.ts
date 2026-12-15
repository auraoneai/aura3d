// 6.0: the 5.8/5.9 visual capabilities are on by default (opt-out, not opt-in).
//
// One pure decision per mount (`resolveVisualDefaults`) says which of them this app gets, from its quality mode, the
// mount quality tier, its `effects` opt-outs and the `?aura3d-defaults=` diagnostics switch. The decision is recorded per
// canvas, so the compile stages that run outside the app's option scope (the post bag, the sun shadow config) read the
// same answer. The runtime quality governor steps the defaulted features down on a sustained frame-budget overrun (most
// expensive first, see `RUNTIME_QUALITY_LADDER`) and back up when the frame rate recovers; an authored request is never
// removed by this module.

import { QUALITY_TIERS, type AuraQualityMode } from "@aura3d/rendering";
import type { AuraQualityTier } from "@aura3d/rendering/contracts";
import type { AuraCreateAppOptions } from "./nodes/types.js";
import { mediaMatches } from "./platform.js";

/**
 * Per-app switches for the features 6.0 turns on by default. Every key defaults to `true` (on where the quality tier
 * allows it); `false` turns that one default off. `effects: false` on `createAuraApp` turns all of them off. An effect the
 * scene (or its look) authors itself (`effects.ambientOcclusion()`, `effects.screenSpaceReflections()`, `effects.bloom()`,
 * `effects.colorGrade()`, `shadow.contactHardening`) is never changed by these switches.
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
}

export type AuraVisualDefaultFeature = keyof AuraVisualDefaultsOptions;

export const VISUAL_DEFAULT_FEATURES: readonly AuraVisualDefaultFeature[] = ["ambientOcclusion", "screenSpaceReflections", "contactHardeningShadows", "bloom", "grade"];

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

/** What `?aura3d-defaults=` asks for: every default off, or some, plus the tokens it could not read. */
export interface AuraVisualDefaultsQuery {
  readonly value: string;
  readonly off: readonly AuraVisualDefaultFeature[];
  readonly ignored: readonly string[];
}

/**
 * Reads `?aura3d-defaults=`: `off` (also `0`, `false`, `none`) turns every 6.0 default off; a comma list of `-ao`, `-ssr`,
 * `-ch`, `-bloom`, `-grade` (or the full option keys, `no-` also accepted) turns those off; `on` / absent changes nothing.
 * A diagnostics and capture switch: it can only turn defaults off, never an authored effect.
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
  const ignored: string[] = [];
  for (const token of value.split(/[\s,]+/)) {
    if (!token) continue;
    const negated = /^(-|no-|!)/.test(token);
    const feature = QUERY_ALIASES[token.replace(/^(-|no-|!)/, "").replace(/[-_]/g, "")];
    if (negated && feature) {
      if (!off.includes(feature)) off.push(feature);
    } else {
      ignored.push(token);
    }
  }
  return { value, off, ignored };
}

const TIER_RANK: Readonly<Record<AuraQualityTier, number>> = { low: 0, medium: 1, high: 2, ultra: 3 };

/** What `app.diagnostics().visualDefaults` reports for the last mount. */
export interface AuraVisualDefaultsReport {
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

export interface ResolvedVisualDefaults {
  readonly tier: AuraQualityTier;
  readonly ambientOcclusion: boolean;
  readonly screenSpaceReflections: boolean;
  readonly contactHardeningShadows: boolean;
  readonly bloom: boolean;
  readonly grade: boolean;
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

/** The mount tier the defaults are chosen for: explicit `renderer.quality`, else `medium` on coarse pointers, else `high`. */
export function visualDefaultsTier(options: Pick<AuraCreateAppOptions, "renderer">): AuraQualityTier {
  return explicitTier(options.renderer) ?? (mediaMatches("(pointer: coarse)") ? "medium" : "high");
}

function readOptOuts(value: unknown): Readonly<Partial<Record<AuraVisualDefaultFeature, boolean>>> | false {
  if (value === undefined || value === true) return {};
  if (value === false) return false;
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`EFFECTS_OPTION_INVALID: effects must be false or { ${VISUAL_DEFAULT_FEATURES.map((feature) => `${feature}?`).join(", ")} }, got ${String(value)}`);
  }
  const out: Partial<Record<AuraVisualDefaultFeature, boolean>> = {};
  for (const [key, flag] of Object.entries(value)) {
    if (!(VISUAL_DEFAULT_FEATURES as readonly string[]).includes(key)) {
      throw new TypeError(`EFFECTS_OPTION_INVALID: unknown effects.${key} (expected ${VISUAL_DEFAULT_FEATURES.join(", ")})`);
    }
    if (flag !== undefined && typeof flag !== "boolean") throw new TypeError(`EFFECTS_OPTION_INVALID: effects.${key} must be a boolean`);
    if (flag !== undefined) out[key as AuraVisualDefaultFeature] = flag;
  }
  return out;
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
  const optedOut: AuraVisualDefaultFeature[] = [];
  const queryOff: AuraVisualDefaultFeature[] = [];
  const tierOff: { feature: AuraVisualDefaultFeature; reason: string }[] = [];
  const on: Record<AuraVisualDefaultFeature, boolean> = { ambientOcclusion: false, screenSpaceReflections: false, contactHardeningShadows: false, bloom: false, grade: false };
  for (const feature of VISUAL_DEFAULT_FEATURES) {
    if (optOuts === false || optOuts[feature] === false) {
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
  return { tier, ...on, optedOut, tierOff, queryOff, ...(query ? { query: { value: query.value, ignored: query.ignored } } : {}) };
}

/** True when the defaults add a post stage (and so need the HDR target). */
export function visualDefaultsNeedPost(defaults: ResolvedVisualDefaults): boolean {
  return defaults.ambientOcclusion || defaults.screenSpaceReflections || defaults.bloom || defaults.grade;
}

/** The direct-path blocker these defaults add, or none. */
export function visualDefaultsDirectPathBlockers(defaults: ResolvedVisualDefaults): string[] {
  const names = [
    ...(defaults.ambientOcclusion ? ["ambient occlusion"] : []),
    ...(defaults.screenSpaceReflections ? ["screen-space reflections"] : []),
    ...(defaults.bloom ? ["bloom"] : []),
    ...(defaults.grade ? ["grade"] : [])
  ];
  return names.length > 0 ? [`visual defaults (${names.join(", ")}); effects: false keeps the direct path`] : [];
}
