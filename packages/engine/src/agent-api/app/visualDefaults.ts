// 6.0: the 5.8/5.9 visual capabilities are on by default (opt-out, not opt-in).
//
// One pure decision per mount (`resolveVisualDefaults`) says which of them this app gets, from its quality mode, the
// mount quality tier, its `effects` opt-outs and the `?aura3d-defaults=` diagnostics switch. The decision is recorded per
// canvas, so the compile stages that run outside the app's option scope (the post bag, the sun shadow config) read the
// same answer. The runtime quality governor steps the defaulted features down on a sustained frame-budget overrun (most
// expensive first, see `RUNTIME_QUALITY_LADDER`) and back up when the frame rate recovers; an authored request is never
// removed by this module.

import { QUALITY_TIERS, runtimeQualityStateFor, type AuraQualityMode } from "@aura3d/rendering";
import type { AuraQualityTier } from "@aura3d/rendering/contracts";
import type { AuraCreateAppOptions, AuraEffectNode, AuraSceneNode, AuraSceneSnapshot } from "../nodes/types.js";
import { groups } from "../nodes/groups.js";
import { mediaMatches } from "../platform.js";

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

const FEATURES: readonly AuraVisualDefaultFeature[] = ["ambientOcclusion", "screenSpaceReflections", "contactHardeningShadows", "bloom", "grade"];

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
  if (value === "off" || value === "0" || value === "false" || value === "none") return { value, off: [...FEATURES], ignored: [] };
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
    throw new TypeError(`EFFECTS_OPTION_INVALID: effects must be false or { ${FEATURES.map((feature) => `${feature}?`).join(", ")} }, got ${String(value)}`);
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
  for (const feature of FEATURES) {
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

const canvasDefaults = new WeakMap<object, ResolvedVisualDefaults>();

/** Record this mount's defaults on its canvas (read by the post and shadow compile stages). */
export function setVisualDefaults(canvas: object, defaults: ResolvedVisualDefaults | undefined): void {
  contentOffByCanvas.delete(canvas);
  glossinessByCanvas.delete(canvas);
  if (defaults) canvasDefaults.set(canvas, defaults);
  else canvasDefaults.delete(canvas);
}

export function visualDefaultsFor(canvas: object | null | undefined): ResolvedVisualDefaults | undefined {
  return canvas ? canvasDefaults.get(canvas) : undefined;
}

/** Live report: the mount decision, what the scene content does not take, and what the runtime governor stepped down. */
export function visualDefaultsReport(defaults: ResolvedVisualDefaults, canvas?: object | null): AuraVisualDefaultsReport {
  const runtime = runtimeQualityStateFor(canvas ?? undefined);
  const postTier = runtime?.postTier;
  const steppedDown: AuraVisualDefaultFeature[] = [];
  if (defaults.contactHardeningShadows && runtime?.defaultContactHardening === false) steppedDown.push("contactHardeningShadows");
  if (defaults.screenSpaceReflections && postTier !== undefined && QUALITY_TIERS[postTier].ssr === "off") steppedDown.push("screenSpaceReflections");
  if (defaults.ambientOcclusion && (runtime?.defaultAmbientOcclusion === false || (postTier !== undefined && QUALITY_TIERS[postTier].ambientOcclusion === "off"))) {
    steppedDown.push("ambientOcclusion");
  }
  const contentOff = (canvas ? contentOffByCanvas.get(canvas) : undefined) ?? [];
  const enabled = FEATURES.filter((feature) => defaults[feature]);
  return {
    tier: defaults.tier,
    enabled,
    effective: enabled.filter((feature) => !steppedDown.includes(feature) && !contentOff.some((item) => item.feature === feature)),
    optedOut: defaults.optedOut,
    tierOff: defaults.tierOff,
    queryOff: defaults.queryOff,
    ...(defaults.query ? { query: defaults.query } : {}),
    contentOff,
    steppedDown,
    ...(runtime ? { governor: { rung: runtime.rung, decisions: runtime.decisions ?? [], ...(runtime.ineffective?.length ? { ineffective: runtime.ineffective } : {}), ...(runtime.stats ? { stats: { ...runtime.stats() } as { readonly [key: string]: number } } : {}) } } : {})
  };
}

/** Default AO: full-strength GTAO (the S2 apply only darkens the ambient share of each pixel, so 1 is not heavy). */
export const DEFAULT_AMBIENT_OCCLUSION_INTENSITY = 1;
/** Default AO radius = camera distance x this, clamped to [0.4, 3] m (a 10 m camera gets 0.8 m). */
export const DEFAULT_AMBIENT_OCCLUSION_RADIUS_PER_METRE = 0.08;

/** Default AO node for a framing distance (camera to target, metres). */
export function defaultAmbientOcclusionNode(cameraDistance = 10): AuraEffectNode {
  const distance = Number.isFinite(cameraDistance) && cameraDistance > 0 ? cameraDistance : 10;
  const radius = Math.round(Math.min(3, Math.max(0.4, distance * DEFAULT_AMBIENT_OCCLUSION_RADIUS_PER_METRE)) * 100) / 100;
  return Object.freeze({
    kind: "effect",
    effect: "ambient-occlusion",
    name: "aura default ambient occlusion",
    intensity: DEFAULT_AMBIENT_OCCLUSION_INTENSITY,
    radius,
    falloff: 0.7,
    postAuthored: Object.freeze(["intensity", "radius", "falloff"]) as readonly string[]
  } as AuraEffectNode);
}

/** The default AO node for the default 10 m framing. */
export const DEFAULT_AMBIENT_OCCLUSION_NODE: AuraEffectNode = defaultAmbientOcclusionNode(10);

/** Default SSR node for the scene's glossiest-surface roughness hint (S3 cuts off above 0.5). */
export function defaultScreenSpaceReflectionsNode(roughness = 0.25): AuraEffectNode {
  return Object.freeze({
    kind: "effect",
    effect: "screen-space-reflections",
    name: "aura default screen space reflections",
    intensity: 0.6,
    roughness: Math.round(Math.min(0.3, Math.max(0.05, roughness)) * 100) / 100,
    postAuthored: Object.freeze(["intensity", "roughness"]) as readonly string[]
  } as AuraEffectNode);
}

export const DEFAULT_SCREEN_SPACE_REFLECTIONS_NODE: AuraEffectNode = defaultScreenSpaceReflectionsNode(0.25);

/** Default bloom: HDR threshold 1 (only highlights, emissives and the sun's glints bloom), wide and soft. */
export const DEFAULT_BLOOM_NODE: AuraEffectNode = Object.freeze({
  kind: "effect",
  effect: "bloom",
  name: "aura default bloom",
  intensity: 0.3,
  threshold: 1,
  knee: 0.35,
  scatter: 0.65,
  postAuthored: Object.freeze(["intensity", "threshold", "knee", "scatter"]) as readonly string[]
} as AuraEffectNode);

/** Default filmic grade: a little contrast and colour, on top of the output tone curve. */
export const DEFAULT_GRADE_NODE: AuraEffectNode = Object.freeze({
  kind: "effect",
  effect: "color-grade",
  name: "aura default grade",
  intensity: 1,
  exposure: 1,
  contrast: 1.1,
  saturation: 1.05,
  vibrance: 0.15,
  postAuthored: Object.freeze(["contrast", "saturation", "vibrance"]) as readonly string[]
} as unknown as AuraEffectNode);

/**
 * Default vignette that rides with the grade default (`grade: false` drops both). The stage darkens by
 * `(|p| x intensity) ^ (1.5 + smoothness / 4)` (p = aspect-corrected offset, 0 at the centre, 1 at the vertical edge;
 * the exponent stays above 1, so the centre is untouched for any smoothness). Smoothness 2 darkens only towards the
 * corners: ~3% half way to the side edge, ~13% at the side edge, ~17% in the corners at 16:9. The first 6.0 default
 * (smoothness 0.6 on the old `^ smoothness` curve) darkened ~35% half way to the edge.
 */
export const DEFAULT_VIGNETTE_NODE: AuraEffectNode = Object.freeze({
  kind: "effect",
  effect: "vignette",
  name: "aura default vignette",
  intensity: 0.2,
  smoothness: 2,
  postAuthored: Object.freeze(["intensity", "smoothness"]) as readonly string[]
} as unknown as AuraEffectNode);

const DEFAULT_NODE_NAMES = new Set<string>([
  DEFAULT_AMBIENT_OCCLUSION_NODE.name!,
  DEFAULT_SCREEN_SPACE_REFLECTIONS_NODE.name!,
  DEFAULT_BLOOM_NODE.name!,
  DEFAULT_GRADE_NODE.name!,
  DEFAULT_VIGNETTE_NODE.name!
]);

/** Glossy-surface facts of a mounted scene: whether SSR has anything to show, and its roughness hint. */
export interface SceneGlossiness {
  readonly glossy: boolean;
  /** Median roughness of the glossy surfaces (hint for S3), when any. */
  readonly roughness?: number;
  /** Glossy surfaces / surfaces inspected. */
  readonly glossySurfaces: number;
  readonly surfaces: number;
}

/** Roughness at or under this, or metallic >= 0.5 with roughness <= 0.5, makes a surface glossy for the SSR default. */
export const SSR_DEFAULT_GLOSSY_ROUGHNESS = 0.35;

function materialNumber(material: unknown, field: "roughness" | "metallic"): number | undefined {
  if (!material || typeof material !== "object") return undefined;
  const record = material as Record<string, unknown> & { getParameter?: (name: string) => unknown; baseMaterial?: unknown };
  let value: unknown;
  try {
    value = record[field] ?? (field === "metallic" ? record.metalness : undefined);
    if (value === undefined && typeof record.getParameter === "function") value = record.getParameter(field === "roughness" ? "u_roughness" : "u_metallic");
  } catch {
    value = undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return record.baseMaterial && record.baseMaterial !== material ? materialNumber(record.baseMaterial, field) : undefined;
}

/** Classifies materials (authored specs or decoded renderer materials) for the SSR default. */
export function sceneGlossinessOf(materials: Iterable<unknown>): SceneGlossiness {
  let surfaces = 0;
  const glossy: number[] = [];
  for (const material of materials) {
    const roughness = materialNumber(material, "roughness");
    if (roughness === undefined) continue;
    surfaces += 1;
    const metallic = materialNumber(material, "metallic") ?? 0;
    if (roughness <= SSR_DEFAULT_GLOSSY_ROUGHNESS || (metallic >= 0.5 && roughness <= 0.5)) glossy.push(roughness);
  }
  glossy.sort((a, b) => a - b);
  return {
    glossy: glossy.length > 0,
    ...(glossy.length > 0 ? { roughness: glossy[Math.floor((glossy.length - 1) / 2)]! } : {}),
    glossySurfaces: glossy.length,
    surfaces
  };
}

const glossinessByCanvas = new WeakMap<object, SceneGlossiness>();
const contentOffByCanvas = new WeakMap<object, readonly { readonly feature: AuraVisualDefaultFeature; readonly reason: string }[]>();

/** The mount records its decoded materials (GLB and primitive) once they exist; the SSR default reads it. */
export function recordSceneGlossiness(canvas: object | null | undefined, glossiness: SceneGlossiness | undefined): void {
  if (!canvas) return;
  if (glossiness) glossinessByCanvas.set(canvas, glossiness);
  else glossinessByCanvas.delete(canvas);
}

function snapshotGlossiness(nodes: readonly AuraSceneNode[]): SceneGlossiness {
  return sceneGlossinessOf(nodes.flatMap((node) => {
    const material = (node as { readonly material?: unknown }).material;
    return material ? [material] : [];
  }));
}

function cameraDistance(snapshot: AuraSceneSnapshot): number {
  const camera = snapshot.camera as { readonly position?: readonly number[]; readonly target?: readonly number[]; readonly offset?: readonly number[] } | undefined;
  if (camera?.position && camera.target) {
    return Math.hypot(camera.position[0]! - camera.target[0]!, camera.position[1]! - camera.target[1]!, camera.position[2]! - camera.target[2]!);
  }
  if (camera?.offset) return Math.hypot(camera.offset[0] ?? 0, camera.offset[1] ?? 0, camera.offset[2] ?? 0);
  if (camera?.position) return Math.hypot(camera.position[0] ?? 0, camera.position[1] ?? 0, camera.position[2] ?? 0);
  return 10;
}

const injected = new WeakMap<AuraSceneSnapshot, { readonly key: string; readonly snapshot: AuraSceneSnapshot; readonly contentOff: AuraVisualDefaultsReport["contentOff"] }>();

/**
 * The snapshot the post compile reads: the authored one plus the default effect nodes this canvas gets and the scene does
 * not already author (an authored or look/preset AO or contact-occlusion, SSR, bloom, color-grade or vignette node wins).
 * The SSR default joins only when the scene has a glossy surface; bloom and grade stay off under `toneMapping: "none"`
 * or an output LUT. Returns the same snapshot when nothing is added. Memoised per snapshot so the per-frame compile does
 * not allocate.
 */
export function withVisualDefaultEffects(
  snapshot: AuraSceneSnapshot,
  canvas: object | null | undefined,
  presetEffects: readonly string[] = [],
  output?: { readonly toneMapping?: unknown; readonly lut?: unknown }
): AuraSceneSnapshot {
  const defaults = visualDefaultsFor(canvas);
  if (!defaults || !visualDefaultsNeedPost(defaults)) return snapshot;
  const runtime = runtimeQualityStateFor(canvas ?? undefined);
  const wantAo = defaults.ambientOcclusion && runtime?.defaultAmbientOcclusion !== false;
  // The decoded materials (GLBs included) the mount recorded, or the snapshot's own material specs (nodes added later).
  const decoded = canvas ? glossinessByCanvas.get(canvas) : undefined;
  const authoredGloss = snapshotGlossiness(groups.flatten(snapshot.nodes));
  const glossiness = decoded?.glossy ? decoded : authoredGloss.glossy || !decoded ? authoredGloss : decoded;
  const wantSsr = defaults.screenSpaceReflections && glossiness.glossy;
  const displayOnly = output?.toneMapping === "none" || output?.toneMapping === "linear" || (output?.lut !== undefined && output.lut !== null && output.lut !== false);
  const wantBloom = defaults.bloom && !displayOnly;
  const wantGrade = defaults.grade && !displayOnly;
  const key = `${wantAo ? "ao" : ""}|${wantSsr ? `ssr${glossiness.roughness ?? ""}` : ""}|${wantBloom ? "b" : ""}|${wantGrade ? "g" : ""}|${presetEffects.join(",")}`;
  // Equal injected nodes can still have different reasons for skipping a default.
  const reportKey = `${key}|${+defaults.screenSpaceReflections}:${glossiness.surfaces}|${+defaults.grade}|${+defaults.bloom}`;
  const cached = injected.get(snapshot);
  if (cached && cached.key === reportKey) {
    if (canvas) contentOffByCanvas.set(canvas, cached.contentOff);
    return cached.snapshot;
  }
  const authored = new Set<string>(presetEffects);
  for (const node of groups.flatten(snapshot.nodes)) if (node.kind === "effect") authored.add(node.effect);
  const add: AuraSceneNode[] = [];
  const contentOff: { feature: AuraVisualDefaultFeature; reason: string }[] = [];
  if (wantAo) {
    if (!authored.has("ambient-occlusion") && !authored.has("contact-occlusion")) add.push(defaultAmbientOcclusionNode(cameraDistance(snapshot)));
    else contentOff.push({ feature: "ambientOcclusion", reason: "the scene authors its own ambient occlusion" });
  }
  if (defaults.screenSpaceReflections) {
    if (!glossiness.glossy) contentOff.push({ feature: "screenSpaceReflections", reason: `no glossy surface (roughness <= ${SSR_DEFAULT_GLOSSY_ROUGHNESS}, or metallic with roughness <= 0.5) among ${glossiness.surfaces} surfaces` });
    else if (authored.has("screen-space-reflections")) contentOff.push({ feature: "screenSpaceReflections", reason: "the scene authors its own screen-space reflections" });
    else add.push(defaultScreenSpaceReflectionsNode(glossiness.roughness));
  }
  if (defaults.bloom) {
    if (!wantBloom) contentOff.push({ feature: "bloom", reason: "output toneMapping none/linear or an output LUT: display-referred output" });
    else if (authored.has("bloom")) contentOff.push({ feature: "bloom", reason: "the scene or its look authors bloom" });
    else add.push(DEFAULT_BLOOM_NODE);
  }
  if (defaults.grade) {
    if (!wantGrade) contentOff.push({ feature: "grade", reason: "output toneMapping none/linear or an output LUT: display-referred output" });
    else if (authored.has("color-grade")) contentOff.push({ feature: "grade", reason: "the scene or its look authors a color grade" });
    else {
      add.push(DEFAULT_GRADE_NODE);
      if (!authored.has("vignette")) add.push(DEFAULT_VIGNETTE_NODE);
    }
  }
  if (canvas) contentOffByCanvas.set(canvas, contentOff);
  const result = add.length === 0 ? snapshot : { ...snapshot, nodes: [...snapshot.nodes, ...add] };
  injected.set(snapshot, { key: reportKey, snapshot: result, contentOff });
  return result;
}

/** True for a default node or a copy of one (diagnostics tell them from authored ones). */
export function isVisualDefaultNode(node: unknown): boolean {
  const name = (node as { readonly name?: unknown } | null)?.name;
  return typeof name === "string" && DEFAULT_NODE_NAMES.has(name);
}
