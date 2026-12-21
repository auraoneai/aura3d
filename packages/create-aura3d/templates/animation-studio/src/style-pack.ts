/**
 * style-pack.ts — ExplainerMotion Style Pack system (WP-1).
 *
 * A Style Pack is a validated JSON bundle (`style-packs/<id>.json`) of look, camera grammar,
 * editorial, audio and pacing defaults. `applyStylePack` projects a pack onto an
 * `EpisodeDocument` purely: it only writes `set.enhancement641`, `set.clearColor`, `editorial`
 * style fields, `audioMaster` procedural bed/Foley and `stylePackId`. Cast, shots, dialogue,
 * blocking and set dressing are never touched.
 *
 * Packs are original and descriptive. The validator rejects channel handles, "inspired by"
 * attributions and subscriber counts anywhere in a pack (`FORBIDDEN_ATTRIBUTION_RE`).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BASE_OVERLAY_KINDS,
  EXPLAINER_3D_KINDS,
  EXPLAINER_OVERLAY_KINDS,
  type BaseOverlayKind,
  type BroadcastAudioSpec,
  type CaptionPresetId,
  type CosmicStagePreset,
  type DioramaArchetype,
  type EditorialCompositionId,
  type EditorialSpec,
  type EpisodeDocument,
  type Explainer3DKind,
  type ExplainerOverlayKind,
  type FoleySfxId,
  type FoleyTrigger,
  type FontToken,
  type ScoreBedId,
  type Set641EnhancementSpec,
  type SetLookPostPassId,
  type SetTemplate641Id,
  type StylePackCategory,
  type StylePalette,
  type StyleTypography,
  type ThumbnailLayoutId,
  type TransitionStyleId,
  type Vec4
} from "./episode-document";

// ---------------------------------------------------------------------------
// Schema (§3.2)
// ---------------------------------------------------------------------------
export const STYLE_PACK_SCHEMA = "aura3d.style-pack/1.0" as const;

export type StyleAspect = "16:9" | "9:16";
export type CameraGrammar = "motivated-push" | "orbit-reveal" | "locked-ortho" | "rail-dolly" | "handheld-doc" | "crane-scale";
export type ShotGrammarBeat = "hook" | "setup" | "build" | "reveal" | "payoff" | "cta";
/** Overlay kinds a pack may prefer: every explainer kind plus the base editorial cards. */
export type StylePackOverlayKind = ExplainerOverlayKind | BaseOverlayKind;

export interface StylePack {
  readonly schema: typeof STYLE_PACK_SCHEMA;
  readonly id: string;
  readonly title: string;
  readonly tagline: string;
  readonly category: StylePackCategory;
  readonly supports: readonly StyleAspect[];
  readonly palette: StylePalette;
  readonly typography: StyleTypography;
  readonly set: {
    readonly templateId: SetTemplate641Id;
    readonly lookPostPass: SetLookPostPassId;
    readonly cosmicPreset?: CosmicStagePreset;
    readonly dioramaArchetype?: DioramaArchetype;
    readonly vsmShadows?: boolean;
    readonly atmosphericVfx?: boolean;
    readonly clearColor?: string;
  };
  readonly camera: {
    readonly grammar: CameraGrammar;
    readonly shotLengthSec: { readonly short: readonly [number, number]; readonly longForm: readonly [number, number] };
  };
  readonly editorial: {
    readonly composition16x9: EditorialCompositionId;
    readonly composition9x16: EditorialCompositionId;
    readonly captionPreset: CaptionPresetId;
    readonly transition: TransitionStyleId;
    readonly preferredOverlays: readonly StylePackOverlayKind[];
    readonly beatPunch: boolean;
  };
  readonly explainer3d?: readonly Explainer3DKind[];
  readonly audio: {
    readonly proceduralBed: ScoreBedId;
    readonly foleyMap: Partial<Record<FoleyTrigger, { readonly sfx: FoleySfxId; readonly gain: number }>>;
  };
  readonly shotGrammar: readonly { readonly beat: ShotGrammarBeat; readonly camera: string; readonly graphic: string }[];
  readonly rules: { readonly darkUiAllowed: boolean; readonly holdAfterPunchSec: number; readonly maxOnscreenTextItems: number };
  readonly thumbnail: { readonly layouts: readonly ThumbnailLayoutId[]; readonly accent: string };
}

// ---------------------------------------------------------------------------
// Enumerations (runtime mirrors of the schema unions, used by the validator)
// ---------------------------------------------------------------------------
export const STYLE_PACK_CATEGORIES: readonly StylePackCategory[] = [
  "product", "shorts", "science", "documentary", "history", "data", "engineering", "storybook"
];
export const SET_TEMPLATE_IDS: readonly SetTemplate641Id[] = [
  "studio", "garage", "office", "kitchen", "moon-garden", "space-station", "meadow", "cosmic-stage", "history-diorama", "broadcast-desk"
];
export const LOOK_POST_PASS_IDS: readonly SetLookPostPassId[] = [
  "none", "kodak-2383", "tungsten-500t", "edinburgh-35mm", "engraving-hatch", "painted-valley", "oil-paint", "watercolour", "moebius-ink"
];
export const COSMIC_PRESETS: readonly CosmicStagePreset[] = ["earth-saturn-rings", "kerr-black-hole", "mars-orbit", "nebula-deep"];
export const DIORAMA_ARCHETYPES: readonly DioramaArchetype[] = [
  "tactical-map", "artifact-pedestal", "architectural-relief", "naval-coast", "timeline-zoom"
];
export const CAMERA_GRAMMARS: readonly CameraGrammar[] = [
  "motivated-push", "orbit-reveal", "locked-ortho", "rail-dolly", "handheld-doc", "crane-scale"
];
export const COMPOSITIONS_16X9: readonly EditorialCompositionId[] = [
  "EpisodeCut", "DocMaster16x9", "Demo30", "Trailer15", "Hero3D12", "Data15", "Voice20"
];
export const COMPOSITIONS_9X16: readonly EditorialCompositionId[] = ["ShortsVertical", "Portrait12"];
export const CAPTION_PRESET_IDS: readonly CaptionPresetId[] = [
  "word-highlight", "cinema-yellow", "bold-box", "karaoke-pop", "editorial-serif", "typewriter", "outline-impact", "lower-ticker"
];
export const TRANSITION_STYLE_IDS: readonly TransitionStyleId[] = [
  "onetake-carry", "cut", "cross-dissolve", "flash", "whip-pan", "paper-tear", "ink-wipe", "glitch", "iris", "push-slide"
];
export const SCORE_BED_IDS: readonly ScoreBedId[] = [
  "editorial_pulse", "minimal_pad", "cyber_grid", "docu_drone", "bento_warm", "finance_drive", "cosmic_drift", "archive_strings"
];
export const FOLEY_SFX_IDS: readonly FoleySfxId[] = [
  "whoosh", "pop", "click", "keystroke", "marker", "riser", "sub_drop", "chime",
  "radar_ping", "paper_flip", "data_tick", "glitch", "shutter", "stamp", "impact_thud", "swell_reverse"
];
export const FOLEY_TRIGGERS: readonly FoleyTrigger[] = [
  "shot-cut", "chapter", "overlay:title", "overlay:metric", "overlay:counter", "overlay:stamp",
  "overlay:highlighter", "overlay:map-route", "overlay:map-pin", "overlay:window-terminal",
  "overlay:bar-chart", "overlay:line-chart", "overlay:strike", "explainer3d:enter", "punch"
];
export const FONT_TOKENS: readonly FontToken[] = [
  "display-grotesk", "editorial-serif", "serif-italic", "mono", "rounded", "condensed-impact", "handwritten"
];
export const THUMBNAIL_LAYOUT_IDS: readonly ThumbnailLayoutId[] = [
  "big-number-left", "subject-right-text-left", "split-contrast", "center-hook", "corner-stamp", "arrow-reveal", "no-text"
];
export const SHOT_GRAMMAR_BEATS: readonly ShotGrammarBeat[] = ["hook", "setup", "build", "reveal", "payoff", "cta"];
export const STYLE_PACK_OVERLAY_KINDS: readonly StylePackOverlayKind[] = [...EXPLAINER_OVERLAY_KINDS, ...BASE_OVERLAY_KINDS];

/** Channel handles, "inspired by" attributions and subscriber counts are banned in packs. */
export const FORBIDDEN_ATTRIBUTION_RE = /@[A-Za-z0-9_]{3,}|inspired by|subscribers/i;

const HEX_RE = /^#[0-9A-Fa-f]{6}$/;
const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// ---------------------------------------------------------------------------
// Colour helpers (WCAG 2.x relative luminance / contrast)
// ---------------------------------------------------------------------------
export function hexToRgb01(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [((n >> 16) & 0xff) / 255, ((n >> 8) & 0xff) / 255, (n & 0xff) / 255];
}

export function relativeLuminance(hex: string): number {
  const lin = (c: number): number => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = hexToRgb01(hex);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** `#RRGGBB` → linear-ish sRGB Vec4 clear colour (alpha 1), matching SetSpec.clearColor. */
export function hexToVec4(hex: string): Vec4 {
  const [r, g, b] = hexToRgb01(hex);
  const round = (v: number): number => Math.round(v * 1000) / 1000;
  return [round(r), round(g), round(b), 1];
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------
function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Deep-walk every string (keys included) and report forbidden attribution text. */
export function findForbiddenAttribution(value: unknown, path = "$"): string[] {
  const hits: string[] = [];
  const visit = (v: unknown, p: string): void => {
    if (typeof v === "string") {
      if (FORBIDDEN_ATTRIBUTION_RE.test(v)) hits.push(`${p}: forbidden attribution text "${v}"`);
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((item, i) => visit(item, `${p}[${i}]`));
      return;
    }
    if (isObject(v)) {
      for (const [k, item] of Object.entries(v)) {
        if (FORBIDDEN_ATTRIBUTION_RE.test(k)) hits.push(`${p}: forbidden attribution text in key "${k}"`);
        visit(item, `${p}.${k}`);
      }
    }
  };
  visit(value, path);
  return hits;
}

function checkEnum<T extends string>(errors: string[], label: string, value: unknown, allowed: readonly T[]): void {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    errors.push(`${label}: "${String(value)}" is not one of ${allowed.join(", ")}`);
  }
}

function checkHex(errors: string[], label: string, value: unknown): void {
  if (typeof value !== "string" || !HEX_RE.test(value)) errors.push(`${label}: "${String(value)}" must be a #RRGGBB hex colour`);
}

function checkRange(errors: string[], label: string, value: unknown): void {
  if (!Array.isArray(value) || value.length !== 2 || value.some((n) => typeof n !== "number" || !Number.isFinite(n) || n <= 0) || value[0] > value[1]) {
    errors.push(`${label}: must be [min, max] seconds with 0 < min <= max`);
  }
}

function checkNonEmptyString(errors: string[], label: string, value: unknown): void {
  if (typeof value !== "string" || value.trim().length === 0) errors.push(`${label}: must be a non-empty string`);
}

/**
 * Validate a parsed pack. `fileId` (the JSON basename without extension) must equal `pack.id`
 * when given. Returns every error (empty array = valid); never throws.
 */
export function validateStylePack(input: unknown, fileId?: string): string[] {
  const errors: string[] = [];
  if (!isObject(input)) return ["pack must be a JSON object"];
  const pack = input as Record<string, any>;

  if (pack.schema !== STYLE_PACK_SCHEMA) errors.push(`schema: must be "${STYLE_PACK_SCHEMA}"`);
  if (typeof pack.id !== "string" || !KEBAB_RE.test(pack.id)) errors.push(`id: "${String(pack.id)}" must be kebab-case`);
  if (fileId !== undefined && pack.id !== fileId) errors.push(`id: "${String(pack.id)}" must equal filename "${fileId}"`);
  checkNonEmptyString(errors, "title", pack.title);
  checkNonEmptyString(errors, "tagline", pack.tagline);
  checkEnum(errors, "category", pack.category, STYLE_PACK_CATEGORIES);

  if (!Array.isArray(pack.supports) || pack.supports.length === 0) {
    errors.push("supports: must list at least one of 16:9, 9:16");
  } else {
    pack.supports.forEach((a: unknown, i: number) => checkEnum(errors, `supports[${i}]`, a, ["16:9", "9:16"] as const));
    if (new Set(pack.supports).size !== pack.supports.length) errors.push("supports: duplicate aspect");
  }

  // Palette
  if (!isObject(pack.palette)) {
    errors.push("palette: required");
  } else {
    const pal = pack.palette;
    checkHex(errors, "palette.ink", pal.ink);
    checkHex(errors, "palette.paper", pal.paper);
    checkHex(errors, "palette.accent", pal.accent);
    if (pal.accent2 !== undefined) checkHex(errors, "palette.accent2", pal.accent2);
    if (pal.shadow !== undefined) checkHex(errors, "palette.shadow", pal.shadow);
    if (pal.extra !== undefined) {
      if (!Array.isArray(pal.extra)) errors.push("palette.extra: must be an array");
      else pal.extra.forEach((c: unknown, i: number) => checkHex(errors, `palette.extra[${i}]`, c));
    }
    if (typeof pal.ink === "string" && HEX_RE.test(pal.ink) && typeof pal.paper === "string" && HEX_RE.test(pal.paper)) {
      const ratio = contrastRatio(pal.ink, pal.paper);
      if (ratio < 4.5) errors.push(`palette: ink ${pal.ink} on paper ${pal.paper} contrast ${ratio.toFixed(2)} < 4.5 (WCAG AA)`);
    }
  }

  // Typography
  if (!isObject(pack.typography)) {
    errors.push("typography: required");
  } else {
    checkEnum(errors, "typography.display", pack.typography.display, FONT_TOKENS);
    checkEnum(errors, "typography.body", pack.typography.body, FONT_TOKENS);
    if (pack.typography.label !== undefined) checkEnum(errors, "typography.label", pack.typography.label, FONT_TOKENS);
    if (![1, 2, 3].includes(pack.typography.typeBudgetPerBeat as number)) errors.push("typography.typeBudgetPerBeat: must be 1, 2 or 3");
  }

  // Set
  if (!isObject(pack.set)) {
    errors.push("set: required");
  } else {
    checkEnum(errors, "set.templateId", pack.set.templateId, SET_TEMPLATE_IDS);
    checkEnum(errors, "set.lookPostPass", pack.set.lookPostPass, LOOK_POST_PASS_IDS);
    if (pack.set.cosmicPreset !== undefined) {
      checkEnum(errors, "set.cosmicPreset", pack.set.cosmicPreset, COSMIC_PRESETS);
      if (pack.set.templateId !== "cosmic-stage") errors.push("set.cosmicPreset: only valid with templateId cosmic-stage");
    }
    if (pack.set.dioramaArchetype !== undefined) {
      checkEnum(errors, "set.dioramaArchetype", pack.set.dioramaArchetype, DIORAMA_ARCHETYPES);
      if (pack.set.templateId !== "history-diorama") errors.push("set.dioramaArchetype: only valid with templateId history-diorama");
    }
    for (const flag of ["vsmShadows", "atmosphericVfx"] as const) {
      if (pack.set[flag] !== undefined && typeof pack.set[flag] !== "boolean") errors.push(`set.${flag}: must be boolean`);
    }
    if (pack.set.clearColor !== undefined) checkHex(errors, "set.clearColor", pack.set.clearColor);
  }

  // Camera
  if (!isObject(pack.camera)) {
    errors.push("camera: required");
  } else {
    checkEnum(errors, "camera.grammar", pack.camera.grammar, CAMERA_GRAMMARS);
    if (!isObject(pack.camera.shotLengthSec)) {
      errors.push("camera.shotLengthSec: required");
    } else {
      checkRange(errors, "camera.shotLengthSec.short", pack.camera.shotLengthSec.short);
      checkRange(errors, "camera.shotLengthSec.longForm", pack.camera.shotLengthSec.longForm);
    }
  }

  // Editorial
  if (!isObject(pack.editorial)) {
    errors.push("editorial: required");
  } else {
    const ed = pack.editorial;
    checkEnum(errors, "editorial.composition16x9", ed.composition16x9, COMPOSITIONS_16X9);
    checkEnum(errors, "editorial.composition9x16", ed.composition9x16, COMPOSITIONS_9X16);
    checkEnum(errors, "editorial.captionPreset", ed.captionPreset, CAPTION_PRESET_IDS);
    checkEnum(errors, "editorial.transition", ed.transition, TRANSITION_STYLE_IDS);
    if (!Array.isArray(ed.preferredOverlays) || ed.preferredOverlays.length === 0) {
      errors.push("editorial.preferredOverlays: must list at least one overlay kind");
    } else {
      ed.preferredOverlays.forEach((k: unknown, i: number) => checkEnum(errors, `editorial.preferredOverlays[${i}]`, k, STYLE_PACK_OVERLAY_KINDS));
    }
    if (typeof ed.beatPunch !== "boolean") errors.push("editorial.beatPunch: must be boolean");
  }

  if (pack.explainer3d !== undefined) {
    if (!Array.isArray(pack.explainer3d)) errors.push("explainer3d: must be an array");
    else pack.explainer3d.forEach((k: unknown, i: number) => checkEnum(errors, `explainer3d[${i}]`, k, EXPLAINER_3D_KINDS));
  }

  // Audio
  if (!isObject(pack.audio)) {
    errors.push("audio: required");
  } else {
    checkEnum(errors, "audio.proceduralBed", pack.audio.proceduralBed, SCORE_BED_IDS);
    if (!isObject(pack.audio.foleyMap)) {
      errors.push("audio.foleyMap: required object");
    } else {
      for (const [trigger, entry] of Object.entries(pack.audio.foleyMap)) {
        checkEnum(errors, `audio.foleyMap key`, trigger, FOLEY_TRIGGERS);
        if (!isObject(entry)) {
          errors.push(`audio.foleyMap.${trigger}: must be { sfx, gain }`);
          continue;
        }
        checkEnum(errors, `audio.foleyMap.${trigger}.sfx`, entry.sfx, FOLEY_SFX_IDS);
        if (typeof entry.gain !== "number" || !(entry.gain >= 0 && entry.gain <= 1)) errors.push(`audio.foleyMap.${trigger}.gain: must be 0..1`);
      }
    }
  }

  // Shot grammar
  if (!Array.isArray(pack.shotGrammar) || pack.shotGrammar.length === 0) {
    errors.push("shotGrammar: required");
  } else {
    const beats = new Set<string>();
    pack.shotGrammar.forEach((row: unknown, i: number) => {
      if (!isObject(row)) {
        errors.push(`shotGrammar[${i}]: must be an object`);
        return;
      }
      checkEnum(errors, `shotGrammar[${i}].beat`, row.beat, SHOT_GRAMMAR_BEATS);
      checkNonEmptyString(errors, `shotGrammar[${i}].camera`, row.camera);
      checkNonEmptyString(errors, `shotGrammar[${i}].graphic`, row.graphic);
      if (typeof row.beat === "string") beats.add(row.beat);
    });
    for (const required of ["hook", "payoff"]) if (!beats.has(required)) errors.push(`shotGrammar: must cover the "${required}" beat`);
  }

  // Rules
  if (!isObject(pack.rules)) {
    errors.push("rules: required");
  } else {
    if (typeof pack.rules.darkUiAllowed !== "boolean") errors.push("rules.darkUiAllowed: must be boolean");
    if (typeof pack.rules.holdAfterPunchSec !== "number" || !(pack.rules.holdAfterPunchSec >= 0 && pack.rules.holdAfterPunchSec <= 5)) {
      errors.push("rules.holdAfterPunchSec: must be 0..5 seconds");
    }
    const maxText = pack.rules.maxOnscreenTextItems as number;
    if (!Number.isInteger(maxText) || maxText < 1 || maxText > 6) {
      errors.push("rules.maxOnscreenTextItems: must be an integer 1..6");
    }
  }

  // Thumbnail
  if (!isObject(pack.thumbnail)) {
    errors.push("thumbnail: required");
  } else {
    if (!Array.isArray(pack.thumbnail.layouts) || pack.thumbnail.layouts.length === 0 || pack.thumbnail.layouts.length > 3) {
      errors.push("thumbnail.layouts: must list 1..3 layout ids");
    } else {
      pack.thumbnail.layouts.forEach((l: unknown, i: number) => checkEnum(errors, `thumbnail.layouts[${i}]`, l, THUMBNAIL_LAYOUT_IDS));
    }
    checkHex(errors, "thumbnail.accent", pack.thumbnail.accent);
  }

  errors.push(...findForbiddenAttribution(input));
  return errors;
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------
const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
/** Default pack directory: `<template>/style-packs`. */
export const STYLE_PACKS_DIR = resolve(MODULE_DIR, "..", "style-packs");

export interface LoadedStylePackFile {
  readonly file: string;
  readonly fileId: string;
  readonly raw: unknown;
  readonly errors: readonly string[];
}

/** Read every `*.json` in `dir` with its validation errors (invalid packs included). */
export function readStylePackFiles(dir: string = STYLE_PACKS_DIR): LoadedStylePackFile[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => {
      const file = resolve(dir, f);
      const fileId = basename(f, ".json");
      try {
        const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
        return { file, fileId, raw, errors: validateStylePack(raw, fileId) };
      } catch (err) {
        return { file, fileId, raw: null, errors: [`invalid JSON: ${err instanceof Error ? err.message : String(err)}`] };
      }
    });
}

/**
 * Load all valid packs, sorted by category then id. Throws with every error when any pack in
 * `dir` is invalid (a broken pack must never silently disappear from the catalog).
 */
export function loadStylePacks(dir: string = STYLE_PACKS_DIR): StylePack[] {
  const files = readStylePackFiles(dir);
  const bad = files.filter((f) => f.errors.length > 0);
  if (bad.length > 0) {
    throw new Error(`invalid style pack(s):\n${bad.map((f) => ` - ${f.fileId}: ${f.errors.join("; ")}`).join("\n")}`);
  }
  return files
    .map((f) => f.raw as StylePack)
    .sort((a, b) => (a.category === b.category ? a.id.localeCompare(b.id) : a.category.localeCompare(b.category)));
}

export function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = prev[j]!;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length]!;
}

/** Closest pack id within Levenshtein distance 3 (or a prefix/substring match), else undefined. */
export function suggestStylePackId(query: string, ids: readonly string[]): string | undefined {
  let best: { id: string; d: number } | undefined;
  for (const id of ids) {
    const d = id.includes(query) || query.includes(id) ? 1 : levenshtein(query, id);
    if (d <= 3 && (!best || d < best.d)) best = { id, d };
  }
  return best?.id;
}

export function findStylePack(packs: readonly StylePack[], id: string): StylePack | undefined {
  return packs.find((p) => p.id === id);
}

// ---------------------------------------------------------------------------
// Apply (pure)
// ---------------------------------------------------------------------------
export interface ApplyStylePackOptions {
  readonly keepSet?: boolean;
  readonly keepEditorial?: boolean;
  readonly keepAudio?: boolean;
}

/** Default narration voice when a pack creates `audioMaster` (matches audio-prism defaults). */
const DEFAULT_VOICE_PROVIDER = "elevenlabs" as const;
const DEFAULT_VOICE_ID = "21m00Tcm4TlvDq8ikWAM";

/** Primary aspect of a document: editorial aspect list, else YouTube format, else 16:9. */
export function documentPrimaryAspect(doc: EpisodeDocument): StyleAspect {
  const first = doc.editorial?.aspectRatios?.[0];
  if (first) return first;
  return doc.youtube?.format === "short" ? "9:16" : "16:9";
}

/** Non-blocking warnings for applying `pack` to `doc` (e.g. aspect mismatch). */
export function stylePackCompatibilityWarnings(doc: EpisodeDocument, pack: StylePack): string[] {
  const warnings: string[] = [];
  const aspects = doc.editorial?.aspectRatios ?? [documentPrimaryAspect(doc)];
  for (const aspect of aspects) {
    if (!pack.supports.includes(aspect)) {
      warnings.push(`pack ${pack.id} supports ${pack.supports.join(", ")} but the document renders ${aspect}; applying anyway`);
    }
  }
  return warnings;
}

function withoutUndefined<T extends object>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;
}

/**
 * Project `pack` onto `doc` and return a NEW document. Pure and idempotent: applying the same
 * pack twice yields a deep-equal document. Never touches cast, shots, dialogue, blocking or set
 * dressing.
 */
export function applyStylePack(doc: EpisodeDocument, pack: StylePack, opts: ApplyStylePackOptions = {}): EpisodeDocument {
  let next: EpisodeDocument = { ...doc, stylePackId: pack.id };

  if (!opts.keepSet) {
    const prev: Partial<Set641EnhancementSpec> = doc.set.enhancement641 ?? {};
    const enhancement641: Set641EnhancementSpec = withoutUndefined({
      ...prev,
      templateId: pack.set.templateId,
      lookPostPass: pack.set.lookPostPass,
      cosmicPreset: pack.set.cosmicPreset,
      dioramaArchetype: pack.set.dioramaArchetype,
      vsmShadows: pack.set.vsmShadows ?? prev.vsmShadows,
      atmosphericVfx: pack.set.atmosphericVfx ?? prev.atmosphericVfx
    }) as Set641EnhancementSpec;
    next = {
      ...next,
      set: {
        ...doc.set,
        ...(pack.set.clearColor ? { clearColor: hexToVec4(pack.set.clearColor) } : {}),
        enhancement641
      }
    };
  }

  if (!opts.keepEditorial) {
    const base: EditorialSpec = doc.editorial ?? {
      composition: pack.supports[0] === "9:16" ? pack.editorial.composition9x16 : pack.editorial.composition16x9,
      fps: 30,
      aspectRatios: [...pack.supports],
      overlays: []
    };
    const aspect = doc.editorial ? documentPrimaryAspect(doc) : base.aspectRatios[0]!;
    // Keep a user-chosen composition (EpisodeCut, Demo30, Data15, …) when it already matches the
    // document's primary aspect; only replace it when missing or wrong for the aspect.
    const portraitIds: readonly EditorialCompositionId[] = ["ShortsVertical", "Portrait12"];
    const current = doc.editorial?.composition;
    const currentFitsAspect = current !== undefined && portraitIds.includes(current) === (aspect === "9:16");
    const editorial: EditorialSpec = {
      ...base,
      composition: currentFitsAspect
        ? current!
        : aspect === "9:16"
          ? pack.editorial.composition9x16
          : pack.editorial.composition16x9,
      captionPreset: pack.editorial.captionPreset,
      transitionStyle: pack.editorial.transition,
      palette: pack.palette,
      typography: pack.typography,
      beatPunch: { ...(base.beatPunch ?? {}), enabled: pack.editorial.beatPunch },
      accentColor: pack.palette.accent
    };
    next = { ...next, editorial };
  }

  if (!opts.keepAudio) {
    const base: BroadcastAudioSpec = doc.audioMaster ?? { voiceProvider: DEFAULT_VOICE_PROVIDER, voiceId: DEFAULT_VOICE_ID };
    next = {
      ...next,
      audioMaster: { ...base, proceduralBed: pack.audio.proceduralBed, foley: { ...(base.foley ?? {}), auto: true } }
    };
  }

  return next;
}

/** Human-readable list of style-relevant paths that differ between two documents. */
export function diffStylePackApply(before: EpisodeDocument, after: EpisodeDocument): string[] {
  const out: string[] = [];
  const cmp = (path: string, a: unknown, b: unknown): void => {
    const sa = JSON.stringify(a);
    const sb = JSON.stringify(b);
    if (sa !== sb) out.push(`${path}: ${sa ?? "(unset)"} -> ${sb ?? "(unset)"}`);
  };
  cmp("stylePackId", before.stylePackId, after.stylePackId);
  cmp("set.clearColor", before.set.clearColor, after.set.clearColor);
  const e1 = before.set.enhancement641 as Record<string, unknown> | undefined;
  const e2 = after.set.enhancement641 as Record<string, unknown> | undefined;
  for (const k of new Set([...Object.keys(e1 ?? {}), ...Object.keys(e2 ?? {})])) cmp(`set.enhancement641.${k}`, e1?.[k], e2?.[k]);
  if (!before.editorial && after.editorial) out.push("editorial: created");
  for (const k of ["composition", "captionPreset", "transitionStyle", "accentColor", "beatPunch", "palette", "typography"] as const) {
    if (before.editorial || after.editorial) cmp(`editorial.${k}`, before.editorial?.[k], after.editorial?.[k]);
  }
  if (!before.audioMaster && after.audioMaster) out.push("audioMaster: created");
  cmp("audioMaster.proceduralBed", before.audioMaster?.proceduralBed, after.audioMaster?.proceduralBed);
  cmp("audioMaster.foley", before.audioMaster?.foley, after.audioMaster?.foley);
  return out;
}

/** Shot length band (seconds) for a format, from the pack or the platform defaults. */
export function shotLengthBand(format: "short" | "long-form", pack?: StylePack): readonly [number, number] {
  if (pack) return format === "short" ? pack.camera.shotLengthSec.short : pack.camera.shotLengthSec.longForm;
  return format === "short" ? [1.8, 3.5] : [4, 8];
}
