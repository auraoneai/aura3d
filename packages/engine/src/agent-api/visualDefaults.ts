import { QUALITY_TIERS, runtimeQualityStateFor } from "@aura3d/rendering";
import type { AuraEffectNode, AuraSceneNode, AuraSceneSnapshot } from "./nodes/types.js";
import { groups } from "./nodes/groups.js";
import { VISUAL_DEFAULT_FEATURES, visualDefaultsNeedPost, type AuraResolvedDefaultAntiAlias, type AuraVisualDefaultFeature, type AuraVisualDefaultsReport, type ResolvedVisualDefaults } from "./visualDefaultOptions.js";

const canvasDefaults = new WeakMap<object, ResolvedVisualDefaults>();
const resolvedAntiAliasByCanvas = new WeakMap<object, AuraResolvedDefaultAntiAlias>();

/** Record this mount's defaults on its canvas (read by the post and shadow compile stages). */
export function setVisualDefaults(canvas: object, defaults: ResolvedVisualDefaults | undefined): void {
  contentOffByCanvas.delete(canvas);
  glossinessByCanvas.delete(canvas);
  resolvedAntiAliasByCanvas.delete(canvas);
  if (defaults) canvasDefaults.set(canvas, defaults);
  else canvasDefaults.delete(canvas);
}

/** Record the live resolved default anti-aliasing mode for a canvas (e.g. TAA or its MSAA/FXAA fallback). */
export function recordResolvedDefaultAntiAlias(canvas: object | null | undefined, mode: AuraResolvedDefaultAntiAlias | undefined): void {
  if (!canvas) return;
  if (mode === undefined) resolvedAntiAliasByCanvas.delete(canvas);
  else resolvedAntiAliasByCanvas.set(canvas, mode);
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
  const enabled = VISUAL_DEFAULT_FEATURES.filter((feature) => defaults[feature]);
  const effective = enabled.filter((feature) => !steppedDown.includes(feature) && !contentOff.some((item) => item.feature === feature));
  const activeSsr = effective.includes("screenSpaceReflections");
  const liveAntiAlias = canvas ? (resolvedAntiAliasByCanvas.get(canvas) ?? defaults.antiAlias) : defaults.antiAlias;
  return {
    tier: defaults.tier,
    ambientOcclusion: effective.includes("ambientOcclusion"),
    screenSpaceReflections: activeSsr,
    ssrMaterialGuides: defaults.ssrMaterialGuides && activeSsr,
    contactHardeningShadows: effective.includes("contactHardeningShadows"),
    bloom: effective.includes("bloom"),
    grade: effective.includes("grade"),
    antiAlias: liveAntiAlias,
    runtimeQualityPolicy: defaults.runtimeQualityPolicy,
    enabled,
    effective,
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
