/**
 * storyboard.ts — script → beats → shots / overlays / explainer3d / dialogue / soundEvents
 * (ExplainerMotion WP-9 "Director brain").
 *
 *   tsx scripts/storyboard.ts --script narration.txt [--style <pack-id>] [--format short|long-form]
 *                             [--llm] [--dry-run] [--no-foley] [--json]
 *
 * Pipeline: abbreviation-safe sentence split → beats merged/split into the pack's cadence band
 * (timed with `estimateSpeechDuration`) → rule-based concept classification (or Kiro Prism with
 * `--llm`, falling back to rules on any failure) → visual mapping (pack preferences, then
 * `CONCEPT_TO_VISUAL`) with data payloads → contiguous shots from t=0, one overlay per shot,
 * optional 3D explainer beats, a caption-sized dialogue skeleton and Foley events. The edit is
 * one undo step. Real timing comes later from `audio-sync` + `repace`.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  estimateSpeechDuration,
  EXPLAINER_3D_KINDS,
  EXPLAINER_KIND_DATA_TYPES,
  sampleBlocking,
  validateEpisodeDocumentShape,
  type CharacterBlocking,
  type DialogueLine,
  type EditorialOverlayCard,
  type EditorialSpec,
  type EpisodeDocument,
  type Explainer3DBeat,
  type Explainer3DKind,
  type Explainer3DParams,
  type ExplainerOverlayKind,
  type FoleySfxId,
  type FoleyTrigger,
  type OverlayDataPayload,
  type ShotCameraRailSpec,
  type ShotSpec,
  type SoundEvent,
  type Vec3
} from "../src/episode-document.js";
import {
  CONCEPT_KINDS,
  CONCEPT_TO_VISUAL,
  DATA_REQUIRED_KINDS,
  classifyBeat,
  extractNumbers,
  extractOverlayData,
  findPlaces,
  formatNumber,
  headlineFor,
  PHRASE_STARTERS,
  type ConceptKind,
  type DirectorOverlayKind
} from "../src/director/concepts.js";
import { chooseHookFormula, HOOK_FORMULAS, HOOK_FORMULA_IDS, type HookFormula, type HookFormulaId } from "../src/director/hooks.js";
import { orderByFreshness, readEpisodeLog, storyboardHints, varyHookFormula, type StoryboardVariationHints } from "../src/anti-repeat.js";
import { extractNormalizedNumbers, numberSupported } from "../src/qc/slop-lint.js";
import { sanitizeLlmData } from "../src/director/llm-data.js";
import { markProofBeat } from "../src/proof-beat.js";
import {
  loadStylePacks,
  shotLengthBand,
  STYLE_PACK_OVERLAY_KINDS,
  suggestStylePackId,
  type CameraGrammar,
  type ShotGrammarBeat,
  type StylePack
} from "../src/style-pack.js";
import { argFlag, argOpt, loadWorkingDoc, saveWorkingDoc } from "./lib/doc-store.js";
import { createCostRecorder, estimateChatUsd, prismChatActual, type CostRecorder } from "../src/cost-ledger.js";

// ---------------------------------------------------------------------------
// Sentence segmentation + beat merging
// ---------------------------------------------------------------------------
const ABBREVIATIONS = [
  "Mr", "Mrs", "Ms", "Dr", "Prof", "Sr", "Jr", "St", "Mt", "vs", "etc", "e.g", "i.e", "approx", "No", "Inc", "Ltd", "Co", "Corp",
  "Jan", "Feb", "Mar", "Apr", "Jun", "Jul", "Aug", "Sep", "Sept", "Oct", "Nov", "Dec", "U.S", "U.K", "U.N", "E.U", "a.m", "p.m", "Fig", "approx"
];
const ABBREV_RE = new RegExp(`(?:^|\\s|\\()(?:${ABBREVIATIONS.map((a) => a.replace(/\./g, "\\.")).join("|")})$`, "i");

/** Split narration into sentences without breaking on abbreviations, initials or decimals. */

/** Fit lon/lat places into normalized [u, v] tile coordinates (north up, 12% margin). */

/**
 * Map free text onto the engine's extruded `text3D` glyph set (A–Z, 0–9, space, '.', '-'):
 * uppercase, "×" → "X", "%" → " PCT", "$" → "USD ", thousands separators dropped, anything
 * else removed. Returns "" when nothing printable remains (the beat is then skipped).
 */
export function toMonumentText(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[×x✕]/gi, "X")
    .replace(/%/g, " PCT")
    .replace(/\$/g, "USD ")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/[–—]/g, "-")
    .replace(/[^A-Z0-9 .\-]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeRouteToTile(
  places: readonly { readonly lon: number; readonly lat: number }[]
): (readonly [number, number])[] {
  const lons = places.map((p) => p.lon);
  const lats = places.map((p) => p.lat);
  const [minLon, maxLon, minLat, maxLat] = [Math.min(...lons), Math.max(...lons), Math.min(...lats), Math.max(...lats)];
  const span = Math.max(maxLon - minLon, maxLat - minLat, 1e-6);
  const margin = 0.12;
  const scale = (1 - 2 * margin) / span;
  // Keep aspect: centre the shorter axis inside the tile.
  const offU = (1 - (maxLon - minLon) * scale) / 2;
  const offV = (1 - (maxLat - minLat) * scale) / 2;
  const round = (n: number): number => Math.round(Math.min(1, Math.max(0, n)) * 1e4) / 1e4;
  return places.map((p) => [round(offU + (p.lon - minLon) * scale), round(offV + (maxLat - p.lat) * scale)] as const);
}

export function splitSentences(text: string): string[] {
  const clean = text.replace(/\r\n?/g, "\n").replace(/^\s*#.*$/gm, "").replace(/\s*\n\s*\n\s*/g, "\n\n");
  const out: string[] = [];
  for (const para of clean.split(/\n\n+/)) {
    const flat = para.replace(/\s+/g, " ").trim();
    if (!flat) continue;
    let start = 0;
    for (let i = 0; i < flat.length; i += 1) {
      const ch = flat[i]!;
      if (ch !== "." && ch !== "!" && ch !== "?") continue;
      // Consume trailing punctuation / closing quotes.
      let end = i + 1;
      while (end < flat.length && /[.!?"”')\]]/.test(flat[end]!)) end += 1;
      const next = flat[end];
      if (next !== undefined && next !== " ") continue; // 3.5, U.S.A., example.com
      const head = flat.slice(start, i);
      if (ch === "." && ABBREV_RE.test(head)) continue;
      if (ch === "." && /(?:^|\s)[A-Z]$/.test(head)) continue; // initials: "J. R. Smith"
      const after = flat.slice(end + 1);
      if (ch === "." && /^[a-z]/.test(after)) continue; // lowercase continuation → not a boundary
      const sentence = flat.slice(start, end).trim();
      if (sentence) out.push(sentence);
      start = end + 1;
      i = end;
    }
    const tail = flat.slice(start).trim();
    if (tail) out.push(tail);
  }
  return out;
}

function splitLong(sentence: string, maxSec: number): string[] {
  const est = estimateSpeechDuration(sentence);
  if (est <= maxSec) return [sentence];
  const words = sentence.split(/\s+/).filter(Boolean);
  if (words.length < 2) return [sentence];
  // Use the fewest pieces that fit: halving again and again left shots under a second long.
  const parts = Math.ceil(est / maxSec);
  const target = words.length / parts;
  const speech = (from: number, to?: number): number => estimateSpeechDuration(words.slice(from, to).join(" "));
  const fits = (i: number): boolean => speech(0, i) <= maxSec && speech(i) <= (parts - 1) * maxSec;
  const splitsFigure = (i: number): boolean => /\d$/.test(words[i - 1]!); // "2.5 | million years"
  const lower = (i: number): string => words[i]!.toLowerCase();
  // Prefer a clause end (`,;:—–`), then the start of a phrase ("before", "to", "and"), then any word.
  const rules: ((i: number) => boolean)[] = [
    (i) => /[,;:—–]$/.test(words[i - 1]!),
    (i) => PHRASE_STARTERS.has(lower(i)) && !PHRASE_STARTERS.has(lower(i - 1)),
    () => true
  ];
  let cut = 0;
  for (const [r, rule] of rules.entries()) {
    const reach = r === 2 ? Number.POSITIVE_INFINITY : Math.max(2, target / 2);
    let best = Number.POSITIVE_INFINITY;
    for (let i = r === 2 ? 1 : 2; i < words.length; i += 1) {
      const off = Math.abs(i - target);
      if (off < best && off <= reach && rule(i) && fits(i) && !splitsFigure(i) && (r === 2 || i < words.length - 1)) {
        best = off;
        cut = i;
      }
    }
    if (cut > 0) break;
  }
  if (cut === 0) cut = Math.min(words.length - 1, Math.max(1, Math.round(target)));
  return [...splitLong(words.slice(0, cut).join(" "), maxSec), ...splitLong(words.slice(cut).join(" "), maxSec)];
}

const SENTENCE_END_RE = /[.!?…]["”’')\]]*$/;

/**
 * Two pieces share a beat when they are one sentence, or both are whole sentences. The tail of one
 * sentence never shares a shot (and a card) with the head of the next.
 */
function joins(a: string, b: string): boolean {
  const ends = (t: string): boolean => SENTENCE_END_RE.test(t);
  const starts = (t: string): boolean => /^["“‘'(]?[A-Z0-9$€£]/.test(t);
  return !ends(a) || (starts(a) && ends(b));
}

/** Merge/split sentences into beat texts whose speech estimate sits inside `[min, max]` seconds. */
export function segmentBeats(sentences: readonly string[], band: readonly [number, number]): string[] {
  const [min, max] = band;
  const units = sentences.flatMap((s) => splitLong(s, max));
  const beats: string[] = [];
  let cur = "";
  for (const unit of units) {
    if (!cur) {
      cur = unit;
    } else if (joins(cur, unit) && estimateSpeechDuration(cur) < min && estimateSpeechDuration(`${cur} ${unit}`) <= max) {
      cur = `${cur} ${unit}`;
    } else {
      beats.push(cur);
      cur = unit;
    }
  }
  if (cur) {
    const prev = beats[beats.length - 1];
    if (prev !== undefined && joins(prev, cur) && estimateSpeechDuration(cur) < min && estimateSpeechDuration(`${prev} ${cur}`) <= max) {
      beats[beats.length - 1] = `${prev} ${cur}`;
    } else beats.push(cur);
  }
  return beats;
}

// ---------------------------------------------------------------------------
// Roles, visuals and payloads
// ---------------------------------------------------------------------------
/** Assign shot-grammar roles: hook first, cta last, payoff before it, one reveal in between. */
export function assignRoles(beatTexts: readonly string[]): ShotGrammarBeat[] {
  const n = beatTexts.length;
  if (n === 0) return [];
  if (n === 1) return ["hook"];
  if (n === 2) return ["hook", "payoff"];
  const roles: ShotGrammarBeat[] = beatTexts.map((_, i) => (i === 0 ? "hook" : i === n - 1 ? "cta" : i === 1 ? "setup" : "build"));
  if (n >= 4) roles[n - 2] = "payoff";
  if (n >= 5) {
    const candidates = Array.from({ length: n - 4 }, (_, k) => k + 2);
    const weighted = candidates.find((i) => extractNumbers(beatTexts[i]!).some((x) => !x.isYear));
    roles[weighted ?? candidates[Math.floor(candidates.length * 0.6)]!] = "reveal";
  } else if (n === 3) {
    roles[1] = "payoff";
  }
  return roles;
}

export interface LlmBeatAnnotation {
  readonly concept: ConceptKind;
  readonly visual?: string;
  /** On-screen copy written for the card (never a clipping of the narration). */
  readonly headline?: string;
  readonly data?: OverlayDataPayload;
}

export interface StoryboardBeat {
  readonly index: number;
  readonly text: string;
  readonly role: ShotGrammarBeat;
  readonly concept: ConceptKind;
  readonly overlayKind: DirectorOverlayKind;
  readonly explainer3dKind?: Explainer3DKind;
  readonly hookFormula?: HookFormulaId;
  readonly startSec: number;
  readonly endSec: number;
  readonly classifiedBy: "rules" | "llm";
}

function orderByPack<T extends string>(candidates: readonly T[], preferred: readonly string[] | undefined): T[] {
  if (!preferred || preferred.length === 0) return [...candidates];
  const inPack = preferred.filter((k): k is T => (candidates as readonly string[]).includes(k));
  return [...inPack, ...candidates.filter((k) => !inPack.includes(k))];
}

function overlayBuildable(kind: DirectorOverlayKind, text: string): boolean {
  if (kind === "polaroid" || kind === "halftone-panel") return false; // need a licensed image path
  if (kind === "metric") return extractNumbers(text).length > 0;
  if (kind === "date-stamp") return extractNumbers(text).some((n) => n.isYear); // a stamp needs a date
  if (!DATA_REQUIRED_KINDS.has(kind)) return true;
  return extractOverlayData(kind, text) !== undefined;
}

function chooseOverlay(
  candidates: readonly DirectorOverlayKind[],
  text: string,
  avoid: readonly (DirectorOverlayKind | undefined)[],
  pack: StylePack | undefined
): DirectorOverlayKind {
  const ordered = orderByPack(candidates, pack?.editorial.preferredOverlays);
  const usable = ordered.filter((k) => overlayBuildable(k, text));
  const fresh = usable.find((k) => !(avoid.length >= 2 && avoid.every((a) => a === k)));
  if (fresh) return fresh;
  const fallbacks: DirectorOverlayKind[] = ["highlighter", "callout", "sketch-circle"];
  return fallbacks.find((k) => !(avoid.length >= 2 && avoid.every((a) => a === k))) ?? "callout";
}

function lift(v: Vec3, d: Vec3): Vec3 {
  return [+(v[0] + d[0]).toFixed(3), +(v[1] + d[1]).toFixed(3), +(v[2] + d[2]).toFixed(3)];
}

const UNCOUNTABLE_RE = /\b(?:light[- ]?)?(?:years?|months?|weeks?|days?|hours?|minutes?|seconds?|centur(?:y|ies)|decades?|kilomet(?:er|re)s?|met(?:er|re)s?|miles?|km|percent|degrees?|dollars?|euros?|pounds?)\b/i;

/** Build 3D explainer params from a beat, or undefined when the text cannot support the kind. */
export function buildExplainer3DParams(kind: Explainer3DKind, text: string, subject: Vec3): Explainer3DParams | undefined {
  const places = findPlaces(text);
  const numbers = extractNumbers(text);
  const values = numbers.filter((n) => !n.isYear);
  switch (kind) {
    case "globe-arcs":
      if (places.length < 2) return undefined; // an arc needs two ends
      return {
        kind,
        planet: "earth",
        arcs: places.slice(1, 6).map((p, i) => ({ fromLonLat: [places[i]!.lon, places[i]!.lat] as const, toLonLat: [p.lon, p.lat] as const, altitude: 0.18 })),
        pins: places.slice(0, 6).map((p) => ({ lonLat: [p.lon, p.lat] as const, label: p.name })),
        cameraOrbitDeg: 30
      };
    case "terrain-route":
      if (places.length < 2) return undefined;
      // The terrain rig takes normalized [u, v] tile coordinates (0..1, north up), not lon/lat:
      // fit the places' bounding box into the tile with a 12% margin.
      return { kind, route: normalizeRouteToTile(places.slice(0, 8)), flyover: true };
    case "data-columns":
      if (values.length === 0) return undefined;
      return {
        kind,
        dataset: [values.slice(0, 8).map((n) => n.value)],
        colLabels: values.slice(0, 8).map((n) => formatNumber(n)),
        theme: "light-analytics",
        growSec: 1.2
      };
    case "scale-stack": {
      const n = values[0];
      if (!n || n.value < 2) return undefined;
      // Stacked blocks picture a count of things. Time, distance, money and shares are not blocks.
      const unit = text.slice(n.index, n.index + n.raw.length + 28);
      if (n.prefix || n.suffix?.includes("%") || UNCOUNTABLE_RE.test(unit)) return undefined;
      const count = Math.min(400, Math.max(2, Math.round(n.value > 1000 ? 100 : n.value)));
      return { kind, unitSize: [0.4, 0.4, 0.4], count, layout: count <= 40 ? "tower" : "grid" };
    }
    case "monument-type": {
      // A monument needs a figure worth carving; sentence fragments read as noise.
      const n = values[0];
      if (!n) return undefined;
      const word = toMonumentText(formatNumber(n));
      if (!word || word.length > 18) return undefined;
      return { kind, text: word, depth: 0.4, material: "concrete", riseSec: 0.8 };
    }
    case "label-leaders": {
      // Callouts must name something: places and figures from the line, never word fragments.
      const labels = [...new Set([...places.map((p) => p.name), ...values.map((n) => formatNumber(n))])]
        .filter((t) => t.trim().length > 0 && t.length <= 24)
        .slice(0, 3);
      if (labels.length < 2) return undefined;
      const offsets: Vec3[] = [[-0.9, 1.2, 0], [0.9, 0.8, 0], [0, 1.8, 0]];
      return { kind, anchors: labels.map((t, i) => ({ worldPos: lift(subject, offsets[i]!), text: t, side: "auto" as const })) };
    }
    case "chain-reaction":
      return { kind, pieces: 24, path: "spiral", spacing: 0.32, pieceSize: [0.08, 0.5, 0.24], triggerAtSec: 0.3 };
    case "cutaway":
    case "exploded-view":
      // Both need an admitted asset key (`aura3d assets resolve`); the storyboard never invents one.
      return undefined;
    default:
      return undefined;
  }
}

/**
 * 3D beat kinds that clash with a set's own geometry: a `history-diorama` already models its
 * relief and route on the tabletop, so a second free-standing `terrain-route` heightfield at the
 * same anchor cuts straight through the table (seen on real-GPU plates).
 */
/**
 * 2D cards that stay inside the top card band (≤ ~38% of frame height in both aspects), so they can
 * share a beat with `label-leaders` callouts, which keep below that band. Larger cards (charts,
 * maps, flows, diagrams) fill the middle of the frame and would collide with the callouts.
 */
export const LABEL_LEADER_COMPATIBLE_OVERLAYS: ReadonlySet<string> = new Set([
  "title", "callout", "metric", "lower-third", "date-stamp", "chapter", "end-card",
  "highlighter", "counter", "stamp", "strike", "quote"
]);

export const SET_INCOMPATIBLE_3D: Readonly<Partial<Record<string, readonly Explainer3DKind[]>>> = {
  // Only callouts sit on the tabletop; rigs with their own large geometry would intersect it.
  "history-diorama": ["terrain-route", "globe-arcs", "data-columns", "scale-stack", "chain-reaction", "cutaway", "exploded-view"]
};

function choose3D(
  candidates: readonly Explainer3DKind[],
  text: string,
  subject: Vec3,
  pack: StylePack | undefined,
  setTemplateId?: string
): { kind: Explainer3DKind; params: Explainer3DParams } | undefined {
  const blocked = new Set<Explainer3DKind>((setTemplateId && SET_INCOMPATIBLE_3D[setTemplateId]) || []);
  const allowed = (pack ? candidates.filter((k) => (pack.explainer3d ?? []).includes(k)) : candidates).filter((k) => !blocked.has(k));
  for (const kind of orderByPack(allowed, pack?.explainer3d)) {
    const params = buildExplainer3DParams(kind, text, subject);
    if (params) return { kind, params };
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------
function railFor(grammar: CameraGrammar, role: ShotGrammarBeat, index: number, s: Vec3, hook?: HookFormula): ShotCameraRailSpec {
  const side = index % 2 === 0 ? 1 : -1;
  const orbit = (deg: number, r: number, y: number): Vec3 => lift(s, [Math.sin((deg * Math.PI) / 180) * r, y, Math.cos((deg * Math.PI) / 180) * r]);
  // power2.inOut (engine timeline.ease) is the rail ease named in Part III P3-WP-5.
  const base = { lookAtFrom: s, lookAtTo: s, ease: "power2.inOut" as const };
  if (hook) {
    switch (hook.camera) {
      case "snap-push":
        return { ...base, from: lift(s, [0, 0.5, 7.5]), to: lift(s, [0, 0.3, 4.2]), fovFrom: 42, fovTo: 38 };
      case "crane-drop":
        return { ...base, from: lift(s, [0, 6, 7]), to: lift(s, [0, 1.4, 5]) };
      case "orbit-sweep":
        return { ...base, from: orbit(-40, 7, 2.5), to: orbit(10, 5, 1.2) };
      case "rack-push":
        return { ...base, from: lift(s, [0.8, 0.6, 6.5]), to: lift(s, [0.2, 0.4, 4.8]), fovFrom: 45, fovTo: 36 };
    }
  }
  switch (grammar) {
    case "motivated-push":
      return { ...base, from: lift(s, [0.4 * side, 0.5, 6]), to: lift(s, [0.2 * side, 0.35, 4.5]) };
    case "orbit-reveal":
      return role === "reveal"
        ? { ...base, from: orbit(-20 * side, 4.5, 0.8), to: orbit(25 * side, 7, 2.2) }
        : { ...base, from: orbit(-18 * side, 5.5, 1), to: orbit(18 * side, 5.5, 1) };
    case "locked-ortho":
      return { ...base, from: lift(s, [5, 5, 5]), to: lift(s, [4.8, 4.8, 4.8]), fovFrom: 30, fovTo: 29 };
    case "rail-dolly":
      return { ...base, from: lift(s, [-2 * side, 1.1, 5]), to: lift(s, [2 * side, 1.1, 5]) };
    case "handheld-doc":
      return { ...base, from: lift(s, [0.3 * side, 1.5, 5]), to: lift(s, [-0.2 * side, 1.42, 4.6]) };
    case "crane-scale":
      return role === "reveal" || role === "cta"
        ? { ...base, from: lift(s, [0, 1.4, 5]), to: lift(s, [0, 5.5, 7.5]) }
        : { ...base, from: lift(s, [0, 4, 6.5]), to: lift(s, [0, 1.5, 5]) };
  }
}

interface Framing {
  readonly turnDeg: number;
  readonly distance: number;
  readonly lift: number;
}
/** A tabletop is framed from above; low or close cameras see only the side of the table. */
const TABLETOP_FRAMINGS: readonly Framing[] = [
  { turnDeg: 0, distance: 1, lift: 1.4 },
  { turnDeg: 30, distance: 0.82, lift: 2.2 },
  { turnDeg: -26, distance: 1.12, lift: 2.6 },
  { turnDeg: 14, distance: 0.76, lift: 2.9 },
  { turnDeg: -35, distance: 0.9, lift: 1.9 }
];

/**
 * Consecutive shots of one subject need different framings, or a cut looks like a glitch and a
 * whole episode looks like one shot. Each shot turns, scales and lifts the pack's rail around the
 * subject. The turn stays within 35° so sets built toward one side never show their back.
 */
const FRAMINGS: readonly Framing[] = [
  { turnDeg: 0, distance: 1, lift: 0 },
  { turnDeg: 32, distance: 0.66, lift: 0.15 },
  { turnDeg: -26, distance: 1.3, lift: 1.5 },
  { turnDeg: 14, distance: 0.8, lift: 0.9 },
  { turnDeg: -35, distance: 0.72, lift: 0.05 }
];
export function varyFraming(rail: ShotCameraRailSpec, grammar: CameraGrammar, index: number, s: Vec3, tabletop = false): ShotCameraRailSpec {
  if (grammar === "locked-ortho") return rail; // the fixed angle is the look
  const set = tabletop ? TABLETOP_FRAMINGS : FRAMINGS;
  const f = set[index % set.length]!;
  const a = (f.turnDeg * Math.PI) / 180;
  const move = (p: Vec3): Vec3 => {
    const [x, y, z] = [p[0] - s[0], p[1] - s[1], p[2] - s[2]];
    return lift(s, [(x * Math.cos(a) + z * Math.sin(a)) * f.distance, y * f.distance + f.lift, (z * Math.cos(a) - x * Math.sin(a)) * f.distance]);
  };
  return { ...rail, from: move(rail.from), to: move(rail.to) };
}

const PRESET_BY_ROLE: Record<ShotGrammarBeat, string> = {
  hook: "tracking",
  setup: "establishing",
  build: "medium",
  reveal: "crane",
  payoff: "close-up",
  cta: "establishing"
};

function portraitFor(rail: ShotCameraRailSpec, preset: string, subject: Vec3): NonNullable<ShotSpec["cameraPortrait"]> {
  // Independent 9:16 framing: pull back ~35 % and raise slightly so tall subjects fit (no center-crop).
  const pull = (v: Vec3): Vec3 => lift(subject, [(v[0] - subject[0]) * 1.35, (v[1] - subject[1]) * 1.2 + 0.3, (v[2] - subject[2]) * 1.35]);
  return { presetId: preset, cameraSubject: subject, fov: 58, rail: { ...rail, from: pull(rail.from), to: pull(rail.to), fovFrom: undefined, fovTo: undefined } };
}

// ---------------------------------------------------------------------------
// Dialogue + Foley
// ---------------------------------------------------------------------------

export const DEFAULT_FOLEY_MAP: Partial<Record<FoleyTrigger, { readonly sfx: FoleySfxId; readonly gain: number }>> = {
  "shot-cut": { sfx: "whoosh", gain: 0.3 },
  chapter: { sfx: "swell_reverse", gain: 0.35 },
  "overlay:title": { sfx: "pop", gain: 0.4 },
  "overlay:metric": { sfx: "data_tick", gain: 0.4 },
  "overlay:counter": { sfx: "data_tick", gain: 0.45 },
  "overlay:stamp": { sfx: "stamp", gain: 0.55 },
  "overlay:highlighter": { sfx: "marker", gain: 0.4 },
  "overlay:map-route": { sfx: "whoosh", gain: 0.35 },
  "overlay:map-pin": { sfx: "pop", gain: 0.45 },
  "overlay:window-terminal": { sfx: "keystroke", gain: 0.4 },
  "overlay:bar-chart": { sfx: "data_tick", gain: 0.4 },
  "overlay:line-chart": { sfx: "data_tick", gain: 0.4 },
  "overlay:strike": { sfx: "marker", gain: 0.45 },
  "explainer3d:enter": { sfx: "swell_reverse", gain: 0.35 },
  punch: { sfx: "impact_thud", gain: 0.5 }
};

const SFX_PRIORITY: Partial<Record<FoleySfxId, number>> = { stamp: 5, impact_thud: 5, sub_drop: 5, pop: 4, chime: 3, marker: 3, whoosh: 2, swell_reverse: 2, data_tick: 1 };
/** Minimum spacing between storyboard SFX (satisfies lint RL009 spacing and density). */
export const STORYBOARD_SFX_SPACING_SEC = 0.6;

/** Deterministic built-in placement used when `src/audio/foley-auto` is not available. */
export function placeStoryboardFoley(
  doc: EpisodeDocument,
  foleyMap: Partial<Record<FoleyTrigger, { readonly sfx: FoleySfxId; readonly gain: number }>>,
  punchTimes: readonly number[] = []
): SoundEvent[] {
  type Cand = { t: number; sfx: FoleySfxId; gain: number; punch: boolean; prio: number };
  const cands: Cand[] = [];
  const add = (trigger: FoleyTrigger, t: number, punch = false, bonus = 0): void => {
    const e = foleyMap[trigger];
    if (!e || !(t >= 0 && t <= doc.duration)) return;
    cands.push({ t: Math.round(t * 1000) / 1000, sfx: e.sfx, gain: e.gain, punch, prio: (SFX_PRIORITY[e.sfx] ?? 2) + bonus });
  };
  for (const s of doc.shots) {
    if (s.startTime > 0) add("shot-cut", s.startTime);
    if (s.chapterTitle) add("chapter", s.startTime, false, 0.5);
  }
  for (const o of doc.editorial?.overlays ?? []) add(`overlay:${o.kind}` as FoleyTrigger, o.startSec);
  for (const b of doc.explainer3d ?? []) add("explainer3d:enter", b.startSec);
  for (const t of punchTimes) add("punch", t, true, 10);
  cands.sort((a, b) => b.prio - a.prio || a.t - b.t);
  const accepted: Cand[] = [];
  for (const c of cands) {
    if (accepted.every((a) => Math.abs(a.t - c.t) >= STORYBOARD_SFX_SPACING_SEC)) accepted.push(c);
  }
  return accepted
    .sort((a, b) => a.t - b.t)
    .map((c, i) => ({ id: `sb-sfx-${String(i + 1).padStart(3, "0")}`, t: c.t, sfx: c.sfx, gain: c.gain, ...(c.punch ? { punch: true } : {}), source: "storyboard" as const }));
}

type AutoPlaceFoley = (doc: EpisodeDocument, foleyMap: StylePack["audio"]["foleyMap"]) => SoundEvent[];

async function loadAutoPlaceFoley(): Promise<AutoPlaceFoley | undefined> {
  const specifier = "../src/audio/foley-auto.js";
  try {
    const mod = (await import(/* @vite-ignore */ specifier)) as { autoPlaceFoley?: AutoPlaceFoley };
    return typeof mod.autoPlaceFoley === "function" ? mod.autoPlaceFoley : undefined;
  } catch {
    return undefined;
  }
}

function sanitizeEvents(events: readonly SoundEvent[], duration: number): SoundEvent[] {
  const sorted = events.filter((e) => e.t >= 0 && e.t <= duration).sort((a, b) => a.t - b.t);
  const out: SoundEvent[] = [];
  // Preserve each event's origin ("auto" from foley-auto stays "auto" so `foley auto --replace`
  // can later swap that layer); only fill in a source when one is missing.
  for (const e of sorted) if (out.every((a) => Math.abs(a.t - e.t) >= 0.25)) out.push({ ...e, source: e.source ?? "storyboard" });
  return out;
}

// ---------------------------------------------------------------------------
// Core build (pure)
// ---------------------------------------------------------------------------
export interface BuildStoryboardOptions {
  readonly pack?: StylePack;
  readonly format?: "short" | "long-form";
  /** Per-beat annotations from `--llm` (same length as the segmented beats). */
  readonly annotations?: readonly LlmBeatAnnotation[];
  /** Anti-repeat hints (P3-WP-7): vary the hook formula and overlay order against recent episodes. */
  readonly variation?: StoryboardVariationHints;
}

export interface StoryboardResult {
  readonly doc: EpisodeDocument;
  readonly beats: readonly StoryboardBeat[];
  readonly format: "short" | "long-form";
  readonly band: readonly [number, number];
  readonly warnings: readonly string[];
  /** Punch landing times (seconds) used for Foley `punch` events. */
  readonly punchTimes: readonly number[];
}

/** First `# Title` line of a script, if any. */
export function scriptTitle(script: string): string | undefined {
  const m = /^\s*#\s+(.+?)\s*$/m.exec(script);
  return m ? m[1] : undefined;
}

function aspectsFor(doc: EpisodeDocument, pack: StylePack | undefined, format: "short" | "long-form" | undefined): ("16:9" | "9:16")[] {
  if (format) {
    // An explicit format decides the primary aspect: Shorts are vertical-first, long-form 16:9-first.
    const primary = format === "short" ? "9:16" : "16:9";
    const existing = doc.editorial?.aspectRatios ?? [];
    return [primary, ...existing.filter((a) => a !== primary)];
  }
  if (doc.editorial?.aspectRatios?.length) return [...doc.editorial.aspectRatios];
  if (pack) return [...pack.supports];
  return doc.youtube?.format === "short" ? ["9:16"] : ["16:9"];
}

function withPrimaryAspect(editorial: EditorialSpec, aspects: readonly ("16:9" | "9:16")[], pack: StylePack | undefined): EditorialSpec {
  const primary = aspects[0]!;
  if (editorial.aspectRatios[0] === primary) return editorial;
  const composition =
    primary === "9:16" ? (pack?.editorial.composition9x16 ?? "ShortsVertical") : (pack?.editorial.composition16x9 ?? "DocMaster16x9");
  return { ...editorial, aspectRatios: [...aspects], composition, ...(primary === "9:16" ? { shortsSafeArea: true } : {}) };
}

/** Segment the script into beat texts for `format` (exposed so `--llm` can annotate the same beats). */
export function storyboardBeatTexts(script: string, format: "short" | "long-form", pack?: StylePack): string[] {
  return segmentBeats(splitSentences(script), shotLengthBand(format, pack));
}

export function resolveStoryboardFormat(doc: EpisodeDocument, pack?: StylePack, format?: "short" | "long-form"): "short" | "long-form" {
  if (format) return format;
  if (doc.youtube?.format) return doc.youtube.format;
  return aspectsFor(doc, pack, undefined)[0] === "9:16" ? "short" : "long-form";
}

const MIN_DIAGRAM_SEC = 2.4;
const DIAGRAM_KINDS: ReadonlySet<string> = new Set(["timeline", "flow", "red-yarn", "compare-split", "iso-stack", "line-chart", "bar-chart", "bar-race", "donut", "receipt", "map-route", "map-pin"]);

/** Build the storyboarded document (no I/O, no Foley). Throws when the script has no text. */
export function buildStoryboard(doc: EpisodeDocument, script: string, opts: BuildStoryboardOptions = {}): StoryboardResult {
  const { pack } = opts;
  const format = resolveStoryboardFormat(doc, pack, opts.format);
  const band = shotLengthBand(format, pack);
  const texts = storyboardBeatTexts(script, format, pack);
  if (texts.length === 0) throw new Error("script has no narration text");
  const aspects = aspectsFor(doc, pack, opts.format);
  const portrait = aspects.includes("9:16");
  const roles = assignRoles(texts);
  const grammar: CameraGrammar = pack?.camera.grammar ?? "motivated-push";
  const subject: Vec3 = doc.shots[0]?.cameraSubject ?? [0, 1, 0];
  const warnings: string[] = [];
  const annotations = opts.annotations && opts.annotations.length === texts.length ? opts.annotations : undefined;
  if (opts.annotations && !annotations) warnings.push(`LLM returned ${opts.annotations.length} beats for ${texts.length}; using rules`);

  const shots: ShotSpec[] = [];
  const overlays: EditorialOverlayCard[] = [];
  const beats3d: Explainer3DBeat[] = [];
  const beats: StoryboardBeat[] = [];
  const lines: DialogueLine[] = [];
  const punchTimes: number[] = [];
  const speakerId = doc.dialogue?.lines[0]?.speakerId ?? doc.assets.characters[0]?.id ?? "narrator";
  const transitionIn: ShotSpec["transitionIn"] =
    pack?.editorial.transition === "onetake-carry" ? "onetake-carry" : pack?.editorial.transition === "cross-dissolve" ? "fade" : "cut";

  // The end card shows the film's own title; it only reads "UP NEXT" when it names another video.
  const endTitle = doc.youtube?.title ?? doc.editorial?.brandTitle ?? doc.editorial?.thumbnail?.title ?? scriptTitle(script) ?? annotations?.[0]?.headline ?? headlineFor(texts[0]!, 5);
  let t = 0;
  const tabletop = doc.set.enhancement641?.templateId === "history-diorama";
  let homeCity: ReturnType<typeof findPlaces>[number] | undefined;
  let prev3d = false;
  for (let i = 0; i < texts.length; i += 1) {
    const text = texts[i]!;
    const role = roles[i]!;
    const ann = annotations?.[i];
    const spoken = ann?.concept ?? classifyBeat(text);
    // One map per place: a later line that names no new city gets a different card.
    const concept = spoken === "geo" && homeCity && !ann && !findPlaces(text).some((p) => p.kind === "city" && p.id !== homeCity!.id) ? "statement" : spoken;
    const est = estimateSpeechDuration(text);
    const len = Math.round(Math.min(band[1], Math.max(band[0], est + 0.1)) * 100) / 100;
    const start = t;
    const end = Math.round((t + len) * 100) / 100;
    t = end;

    const primaryHook = role === "hook" ? chooseHookFormula(text, concept) : undefined;
    const hook =
      primaryHook && opts.variation
        ? HOOK_FORMULAS[varyHookFormula(primaryHook.id, HOOK_FORMULA_IDS, opts.variation, (id) => HOOK_FORMULAS[id].overlays.some((k) => overlayBuildable(k, text)))]
        : primaryHook;
    const recent = overlays.slice(-2).map((o) => o.kind as DirectorOverlayKind);
    let overlayKind: DirectorOverlayKind;
    let data: OverlayDataPayload | undefined;
    const annVisual = ann?.visual;
    if (role === "cta" || (roles.length === 2 && i === 1)) {
      overlayKind = "end-card";
    } else if (annVisual && (STYLE_PACK_OVERLAY_KINDS as readonly string[]).includes(annVisual) && annVisual !== "polaroid" && annVisual !== "halftone-panel") {
      overlayKind = annVisual as DirectorOverlayKind;
      const allowed = (EXPLAINER_KIND_DATA_TYPES as Record<string, readonly string[]>)[overlayKind];
      data = ann?.data && allowed?.includes(ann.data.type) ? ann.data : undefined;
      if (!data && DATA_REQUIRED_KINDS.has(overlayKind) && !overlayBuildable(overlayKind, text)) {
        overlayKind = chooseOverlay(CONCEPT_TO_VISUAL[concept].overlays, text, recent, pack);
      }
    } else {
      const pool = hook ? hook.overlays : CONCEPT_TO_VISUAL[concept].overlays;
      overlayKind = chooseOverlay(opts.variation ? orderByFreshness(pool, opts.variation) : pool, text, recent, pack);
    }
    // A diagram needs time to draw and be read; a short shot gets its headline alone.
    if (est < MIN_DIAGRAM_SEC && DIAGRAM_KINDS.has(overlayKind)) {
      overlayKind = "highlighter";
      data = undefined;
    }
    // A stamp is a two or three word verdict; a sentence in one runs off a vertical frame.
    const stampText = ann?.headline ?? headlineFor(text, 5);
    if (overlayKind === "stamp" && (stampText.length > 20 || stampText.split(/\s+/).length > 3)) overlayKind = "highlighter";
    // Never three of a kind in a row, whoever chose them.
    if (recent.length === 2 && recent.every((k) => k === overlayKind)) {
      overlayKind = overlayKind === "highlighter" ? "callout" : "highlighter";
      data = undefined;
    }
    data ??= extractOverlayData(overlayKind, text);
    // A map stays on the city the story is about: "the border with the United States" in a film
    // about Vancouver still shows Vancouver, not a continent with one country pin.
    const city = findPlaces(text).find((p) => p.kind === "city");
    homeCity ??= city;
    if (data?.type === "geo" && city) {
      // A country pin beside a city lands thousands of kilometres from the story.
      const cities = new Set(findPlaces(text).filter((p) => p.kind === "city").map((p) => p.id));
      data = { ...data, points: data.points.filter((p) => cities.has(p.id)) };
    }
    if (data?.type === "geo" && !city && homeCity) {
      const home = homeCity;
      data = {
        ...data,
        points: [{ id: home.id, label: home.name, lon: home.lon, lat: home.lat }],
        focus: { lon: home.lon, lat: home.lat, zoom: 4 }
      };
    }

    const nums = extractNumbers(text);
    const years = nums.filter((n) => n.isYear);
    const keyNumber = nums.find((n) => !n.isYear) ?? nums[0];
    const isNumberKind = overlayKind === "counter" || overlayKind === "metric";
    // A counter animates to `data.to`; its headline/metricValue must show the same figure
    // (a dated series counts up to the LATEST value, not the first one in the sentence).
    const counterLabel =
      overlayKind === "counter" && data?.type === "counter"
        ? `${data.prefix ?? ""}${data.to.toLocaleString("en-US", { maximumFractionDigits: data.decimals ?? 0 })}${data.suffix ?? ""}`
        : undefined;
    const keyLabel = counterLabel ?? (keyNumber ? formatNumber(keyNumber) : undefined);
    const headline =
      overlayKind === "end-card" ? endTitle : isNumberKind && keyLabel ? keyLabel : ann?.headline ? ann.headline : hook ? hook.headline(text) : isNumberKind && keyLabel ? keyLabel : headlineFor(text, 5);
    const ovStart = Math.round((start + (i === 0 ? 0.2 : 0.3)) * 100) / 100;
    const ovEnd = overlayKind === "end-card" ? end : Math.round(Math.max(ovStart + 0.8, end - 0.1) * 100) / 100;
    const shotId = `sb-${String(i + 1).padStart(2, "0")}`;
    const ovEndClamped = Math.min(ovEnd, end);
    const card: EditorialOverlayCard = {
      id: `sb-ov-${String(i + 1).padStart(2, "0")}`,
      startSec: ovStart,
      endSec: ovEndClamped,
      // Relative ref (P3-WP-4) so retiming the shot carries the overlay; absolute fields kept.
      start: { with: shotId, offset: Math.round((ovStart - start) * 100) / 100 },
      durationSec: Math.round((ovEndClamped - ovStart) * 100) / 100,
      kind: overlayKind,
      headline,
      ...(isNumberKind && ann?.headline
        ? { subtext: ann.headline }
        : data?.type === "counter" && data.from > 0 && years.length >= 2
        ? { subtext: `${years[0]!.value} to ${years.at(-1)!.value}` }
        : isNumberKind || (hook && !ann?.headline) ? { subtext: headlineFor(text, 6) } : {}),
      // A two or three step flow is one row; a tall panel would be mostly empty.
      ...(data?.type === "graph" && data.nodes.length <= 3 ? { box: { x: 0.06, y: 0.12, w: 0.62, h: 0.32 }, portraitBox: { x: 0.07, y: 0.16, w: 0.8, h: 0.36 } } : {}),
      ...(isNumberKind && keyLabel ? { metricValue: keyLabel } : {}),
      ...(data ? { data } : {})
    };
    overlays.push(card);
    if ((hook?.punch && (overlayKind === "counter" || overlayKind === "stamp" || overlayKind === "strike" || overlayKind === "metric")) || overlayKind === "stamp") {
      punchTimes.push(Math.round((ovStart + 0.35) * 1000) / 1000);
    }

    // 3D beat: hook and reveal always try; other beats try when the pack lists a matching kind.
    let kind3d: Explainer3DKind | undefined;
    const annIs3d = annVisual && (EXPLAINER_3D_KINDS as readonly string[]).includes(annVisual) ? (annVisual as Explainer3DKind) : undefined;
    const want3d = role === "hook" || role === "reveal" || Boolean(annIs3d) || (pack !== undefined && !prev3d && role !== "cta");
    if (want3d && role !== "cta") {
      const candidates = annIs3d ? [annIs3d] : hook ? hook.explainer3d : CONCEPT_TO_VISUAL[concept].explainer3d;
      const pickable = LABEL_LEADER_COMPATIBLE_OVERLAYS.has(overlayKind) ? candidates : candidates.filter((k) => k !== "label-leaders");
      const picked = choose3D(pickable, text, subject, annIs3d ? undefined : pack, doc.set.enhancement641?.templateId);
      if (picked) {
        kind3d = picked.kind;
        beats3d.push({ id: `sb-3d-${String(i + 1).padStart(2, "0")}`, kind: picked.kind, startSec: start, endSec: end, start: { with: shotId, offset: 0 }, anchor: subject, seed: 1000 + i, params: picked.params });
      }
    }
    prev3d = kind3d !== undefined;

    const rail = hook && !tabletop ? railFor(grammar, role, i, subject, hook) : hook ? varyFraming(railFor(grammar, role, i, subject, hook), grammar, 1, subject, true) : varyFraming(railFor(grammar, role, i, subject), grammar, i, subject, tabletop);
    const preset = PRESET_BY_ROLE[role];
    shots.push({
      shotId,
      presetId: preset,
      startTime: start,
      endTime: end,
      cameraSubject: subject,
      cameraRail: rail,
      ...(portrait ? { cameraPortrait: portraitFor(rail, preset, subject) } : {}),
      ...(i > 0 ? { transitionIn } : {}),
      ...(format === "long-form" && (role === "setup" || role === "reveal" || role === "payoff") ? { chapterTitle: headlineFor(text, 4) } : {})
    });

    // Dialogue: one line per sentence, so the voice never pauses mid-sentence. A sentence that
    // spans several shots stays one line; `beats` records which words each shot covers, and
    // captions page through the line by word timing.
    const beatMap = { shotId, words: text.split(/\s+/).filter(Boolean).length };
    const open = lines[lines.length - 1];
    const lineEnd = Math.round((end - 0.05) * 1000) / 1000;
    if (open && !SENTENCE_END_RE.test(open.text)) {
      lines[lines.length - 1] = { ...open, text: `${open.text} ${text}`, endTime: lineEnd, beats: [...(open.beats ?? []), beatMap] };
    } else {
      lines.push({ lineId: `sb-l${String(i + 1).padStart(2, "0")}`, speakerId, text, startTime: Math.round((start + 0.05) * 1000) / 1000, endTime: lineEnd, beats: [beatMap] });
    }

    beats.push({
      index: i,
      text,
      role,
      concept,
      overlayKind,
      ...(kind3d ? { explainer3dKind: kind3d } : {}),
      ...(hook ? { hookFormula: hook.id } : {}),
      startSec: start,
      endSec: end,
      classifiedBy: ann ? "llm" : "rules"
    });
  }

  const duration = t;
  const blocking: CharacterBlocking[] = doc.blocking.map((cb) => {
    const fallback = { position: [0, 0, 0] as Vec3, yaw: 0, clip: cb.shots[0]?.clip ?? "idle" };
    return {
      characterId: cb.characterId,
      shots: shots.map((s) => {
        const tOld = Math.min(s.startTime, Math.max(0, doc.duration - 1e-3));
        const sampled = sampleBlocking(doc, cb.characterId, tOld, fallback);
        return { shotId: s.shotId, clip: sampled.clip, waypoints: [{ time: s.startTime, position: sampled.position, yaw: sampled.yaw }] };
      })
    };
  });

  const editorialSeed: EditorialSpec | undefined = doc.editorial && opts.format ? withPrimaryAspect(doc.editorial, aspects, pack) : doc.editorial;
  const editorialBase: EditorialSpec = editorialSeed ?? {
    composition: aspects[0] === "9:16" ? (pack?.editorial.composition9x16 ?? "ShortsVertical") : (pack?.editorial.composition16x9 ?? "DocMaster16x9"),
    fps: 30,
    aspectRatios: aspects,
    overlays: [],
    ...(portrait ? { shortsSafeArea: true } : {})
  };
  const cutaways = editorialBase.cutaways
    ?.filter((c) => c.startSec < duration)
    .map((c) => (c.endSec > duration ? { ...c, endSec: duration } : c));
  const editorial: EditorialSpec = { ...editorialBase, overlays, ...(cutaways ? { cutaways } : {}) };

  // A story about a city puts that city on the tabletop, unless the author already chose one.
  const enh = doc.set.enhancement641;
  const set =
    tabletop && enh && homeCity && !enh.dynamicInputs?.osmCity
      ? { ...doc.set, enhancement641: { ...enh, dynamicInputs: { ...enh.dynamicInputs, osmCity: { source: `procedural:${homeCity.id}`, locationName: homeCity.name } } } }
      : doc.set;

  const next: EpisodeDocument = {
    ...doc,
    set,
    duration,
    shots,
    blocking,
    dialogue: { language: doc.dialogue?.language ?? doc.locale ?? "en", lines },
    editorial,
    explainer3d: beats3d,
    soundEvents: [],
    ...(doc.youtube && opts.format ? { youtube: { ...doc.youtube, format } } : {})
  };
  return { doc: next, beats, format, band, warnings, punchTimes };
}

// ---------------------------------------------------------------------------
// Kiro Prism (--llm)
// ---------------------------------------------------------------------------
const DEFAULT_PRISM_BASE_URL = "https://prism.auraone.ai";
const DEFAULT_STORYBOARD_MODEL = "claude-sonnet-5.5";
const LLM_TIMEOUT_MS = 90_000;

export interface PrismClientOptions {
  readonly apiKey?: string;
  readonly baseUrl?: string;
  readonly model?: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  /** Cost ledger recorder (estimate → `episodeBudgetUsd` check → actual), P3-WP-9. */
  readonly recorder?: CostRecorder;
}

/** Structural cards (chapter slates, name straps) and cards that need a licensed image are not beat visuals. */
const NOT_BEAT_VISUALS: ReadonlySet<string> = new Set(["title", "chapter", "lower-third", "date-stamp", "end-card", "metric", "polaroid", "halftone-panel"]);
const VISUAL_IDS = [...STYLE_PACK_OVERLAY_KINDS.filter((k) => !NOT_BEAT_VISUALS.has(k)), ...EXPLAINER_3D_KINDS];

export function storyboardLlmSchema(): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: ["beats"],
    properties: {
      beats: {
        type: "array",
        items: {
          type: "object",
          required: ["text", "concept", "visual", "headline"],
          properties: {
            text: { type: "string" },
            concept: { type: "string", enum: [...CONCEPT_KINDS] },
            visual: { type: "string", enum: VISUAL_IDS },
            headline: { type: "string" },
            data: { type: "object" }
          }
        }
      }
    }
  };
}

function buildLlmMessages(beatTexts: readonly string[], pack?: StylePack): { role: "system" | "user"; content: string }[] {
  return [
    {
      role: "system",
      content:
        "You are a motion-graphics explainer director. For each narration beat choose the concept and ONE visual. " +
        `Concepts: ${CONCEPT_KINDS.join(", ")}. Visuals (overlay or 3D kinds): ${VISUAL_IDS.join(", ")}. ` +
        "Optionally add `data` matching the visual (series {type,labels,values}, counter {type,from,to,prefix?,suffix?}, " +
        "compare {type,left:{label,value?},right:{label,value?}}, geo {type,points:[{id,label,lon,lat}],routes?}, graph {type,nodes,edges}, " +
        "layers {type,layers:[{label}]}, events {type,events:[{at,label}]}, lines {type,lines}). Only use numbers present in the beat text. " +
        "Write `headline`: 2 to 6 words of finished on-screen copy that states the beat's point, like a magazine caption. It must read as a complete thought by itself; " +
        "never clip words out of the narration, never end on a preposition or article, and do not repeat an earlier headline. For a number card it names what the number measures. " +
        "Labels inside `data` follow the same rule (at most 4 words each); compare labels name the two things compared, not who says it, and a compare value is a figure or omitted; graph edges run from cause to effect and include every cause or benefit the beat lists. " +
        "Write the headline about the subject, never about the viewer reading. Pick the visual that explains the beat, and use a map at most once. A beat may continue the previous beat's sentence. " +
        "Return JSON {\"beats\":[{\"text\",\"concept\",\"visual\",\"headline\",\"data\"?}]} with exactly one entry per input beat, same order, text copied verbatim."
    },
    {
      role: "user",
      content: JSON.stringify({ style: pack ? { id: pack.id, preferredOverlays: pack.editorial.preferredOverlays, explainer3d: pack.explainer3d ?? [] } : null, beats: beatTexts })
    }
  ];
}

/** Rough token/cost estimate for `--llm --dry-run` (chars/4 tokens; Sonnet-class list prices). */
export function estimateLlmCost(beatTexts: readonly string[], pack?: StylePack): { inputTokens: number; outputTokens: number; usd: number } {
  const chars = buildLlmMessages(beatTexts, pack).reduce((a, m) => a + m.content.length, 0) + JSON.stringify(storyboardLlmSchema()).length;
  const inputTokens = Math.ceil(chars / 4);
  const outputTokens = beatTexts.length * 90;
  const usd = Math.round(((inputTokens * 3 + outputTokens * 15) / 1e6) * 10000) / 10000;
  return { inputTokens, outputTokens, usd };
}

/** Keep card copy only when it is short and every figure in it is spoken somewhere in the script. */
export function acceptHeadline(raw: unknown, beatTexts: readonly string[]): string | undefined {
  if (typeof raw !== "string") return undefined;
  const text = raw.trim().replace(/[.!,;:]+$/, "");
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 8 || text.length > 48) return undefined;
  const spoken = extractNormalizedNumbers(beatTexts.join(" "), { words: true });
  return extractNormalizedNumbers(text).every((n) => numberSupported(n, spoken)) ? text : undefined;
}

/** Validate an LLM response body against the beat list; throws with the reason on mismatch. */
export function parseLlmAnnotations(content: string, beatTexts: readonly string[]): LlmBeatAnnotation[] {
  const stripped = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const parsed = JSON.parse(stripped) as { beats?: unknown };
  if (!Array.isArray(parsed.beats)) throw new Error("response has no beats array");
  if (parsed.beats.length !== beatTexts.length) throw new Error(`response has ${parsed.beats.length} beats, expected ${beatTexts.length}`);
  return parsed.beats.map((raw, i) => {
    const b = raw as { concept?: unknown; visual?: unknown; headline?: unknown; data?: unknown };
    if (typeof b.concept !== "string" || !(CONCEPT_KINDS as readonly string[]).includes(b.concept)) throw new Error(`beat ${i + 1}: invalid concept ${String(b.concept)}`);
    const visual = typeof b.visual === "string" && (VISUAL_IDS as readonly string[]).includes(b.visual) ? b.visual : undefined;
    let data: OverlayDataPayload | undefined;
    if (visual && b.data && typeof b.data === "object" && typeof (b.data as { type?: unknown }).type === "string") {
      const allowed = (EXPLAINER_KIND_DATA_TYPES as Record<string, readonly string[]>)[visual];
      if (allowed?.includes((b.data as { type: string }).type)) data = sanitizeLlmData(b.data, beatTexts.join(" "));
    }
    const headline = acceptHeadline(b.headline, beatTexts);
    return { concept: b.concept as ConceptKind, ...(visual ? { visual } : {}), ...(headline ? { headline } : {}), ...(data ? { data } : {}) };
  });
}

/** Classify beats through Kiro Prism chat completions. Throws on any transport/shape failure. */
export async function classifyBeatsWithPrism(beatTexts: readonly string[], pack: StylePack | undefined, opts: PrismClientOptions = {}): Promise<LlmBeatAnnotation[]> {
  const apiKey = opts.apiKey ?? process.env.PRISM_API_KEY;
  if (!apiKey) throw new Error("PRISM_API_KEY is not set");
  const baseUrl = (opts.baseUrl ?? process.env.PRISM_BASE_URL ?? DEFAULT_PRISM_BASE_URL).replace(/\/+$/, "");
  const model = opts.model ?? process.env.PRISM_STORYBOARD_MODEL ?? DEFAULT_STORYBOARD_MODEL;
  const doFetch = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? LLM_TIMEOUT_MS);
  const messages = buildLlmMessages(beatTexts, pack);
  try {
    const send = async (): Promise<{ content: string; body: { usage?: Record<string, unknown> }; headers: Headers }> => {
      const res = await doFetch(`${baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          temperature: 0,
          messages,
          response_format: { type: "json_schema", json_schema: { name: "storyboard_beats", schema: storyboardLlmSchema() } }
        }),
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`Prism HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const body = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: Record<string, unknown> };
      const content = body.choices?.[0]?.message?.content;
      if (typeof content !== "string" || content.length === 0) throw new Error("Prism response has no message content");
      return { content, body, headers: res.headers };
    };
    const reply = opts.recorder
      ? await opts.recorder.run(
          { route: "prism/chat", purpose: `storyboard llm (${beatTexts.length} beats)`, estimateUsd: estimateChatUsd({ model, inputChars: messages.reduce((a, m) => a + m.content.length, 0), outputTokens: beatTexts.length * 90 }) },
          send,
          (r) => prismChatActual(r.body, model, r.headers)
        )
      : await send();
    return parseLlmAnnotations(reply.content, beatTexts);
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw new Error(`Prism request timed out after ${opts.timeoutMs ?? LLM_TIMEOUT_MS} ms`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------
export interface RunStoryboardOptions {
  /** Path to the narration script (plain text). */
  readonly script?: string;
  /** Narration text (takes precedence over `script`). */
  readonly scriptText?: string;
  /** Style pack id (default: the document's `stylePackId`). */
  readonly style?: string;
  readonly format?: "short" | "long-form";
  readonly llm?: boolean;
  readonly dryRun?: boolean;
  /** Place Foley sound events (default true). */
  readonly foley?: boolean;
  /** Operate on this document instead of the working document (never persisted). */
  readonly doc?: EpisodeDocument;
  readonly prism?: PrismClientOptions;
  /** Packs to resolve `style` against (default: `loadStylePacks()`). */
  readonly packs?: readonly StylePack[];
  /** Anti-repeat hints; default: read from the project episode log for working-document runs, none for `doc` runs; `false` disables. */
  readonly variation?: StoryboardVariationHints | false;
}

export interface RunStoryboardResult extends StoryboardResult {
  readonly saved: boolean;
  readonly llm: { readonly requested: boolean; readonly used: boolean; readonly fallbackReason?: string; readonly estimate?: ReturnType<typeof estimateLlmCost> };
  readonly foleySource: "foley-auto" | "storyboard-builtin" | "none";
  readonly packId?: string;
}

export async function runStoryboard(opts: RunStoryboardOptions): Promise<RunStoryboardResult> {
  const text = opts.scriptText ?? (opts.script ? readFileSync(resolve(opts.script), "utf8") : undefined);
  if (text === undefined) throw new Error("missing --script <file>");
  const current = opts.doc ?? loadWorkingDoc();
  const packId = opts.style ?? current.stylePackId;
  let pack: StylePack | undefined;
  if (packId) {
    const packs = opts.packs ?? loadStylePacks();
    pack = packs.find((p) => p.id === packId);
    if (!pack) {
      const hint = suggestStylePackId(packId, packs.map((p) => p.id));
      throw new Error(`unknown style pack "${packId}"${hint ? ` (did you mean "${hint}"?)` : ""}`);
    }
  }
  const format = resolveStoryboardFormat(current, pack, opts.format);
  const beatTexts = storyboardBeatTexts(text, format, pack);

  let annotations: LlmBeatAnnotation[] | undefined;
  const llm: { requested: boolean; used: boolean; fallbackReason?: string; estimate?: ReturnType<typeof estimateLlmCost> } = { requested: Boolean(opts.llm), used: false };
  if (opts.llm) {
    llm.estimate = estimateLlmCost(beatTexts, pack);
    if (opts.dryRun) {
      llm.fallbackReason = "dry run: Prism not called (rule-based preview)";
    } else {
      try {
        // Ledger every live call; injected fetch (tests) stays off the on-disk ledger unless a recorder is passed.
        const recorder = opts.prism?.recorder ?? (opts.prism?.fetchImpl ? undefined : createCostRecorder({ budgetUsd: current.episodeBudgetUsd }));
        annotations = await classifyBeatsWithPrism(beatTexts, pack, { ...opts.prism, ...(recorder ? { recorder } : {}) });
        llm.used = true;
      } catch (err) {
        llm.fallbackReason = err instanceof Error ? err.message : String(err);
      }
    }
  }

  let variation: StoryboardVariationHints | undefined = opts.variation === false ? undefined : opts.variation;
  if (opts.variation === undefined && !opts.doc) {
    try {
      variation = storyboardHints(readEpisodeLog().entries);
    } catch {
      variation = undefined; // an unreadable log never blocks storyboarding
    }
  }
  const built = buildStoryboard(current, text, { pack, format, annotations, ...(variation ? { variation } : {}) });
  let doc = built.doc;
  let foleySource: RunStoryboardResult["foleySource"] = "none";
  if (opts.foley !== false) {
    const foleyMap = pack?.audio.foleyMap ?? DEFAULT_FOLEY_MAP;
    const auto = await loadAutoPlaceFoley();
    let events: SoundEvent[] | undefined;
    if (auto) {
      try {
        const placed = auto(doc, foleyMap);
        if (Array.isArray(placed)) {
          events = sanitizeEvents(placed, doc.duration);
          foleySource = "foley-auto";
        }
      } catch {
        events = undefined;
      }
    }
    if (!events) {
      events = placeStoryboardFoley(doc, foleyMap, built.punchTimes);
      foleySource = "storyboard-builtin";
    } else {
      // Keep the storyboard's punch landings even when foley-auto placed the rest.
      const punch = placeStoryboardFoley({ ...doc, shots: [], editorial: { ...doc.editorial!, overlays: [] }, explainer3d: [] }, { punch: foleyMap.punch ?? DEFAULT_FOLEY_MAP.punch }, built.punchTimes);
      events = sanitizeEvents([...punch, ...events.filter((e) => punch.every((p) => Math.abs(p.t - e.t) >= 0.25))], doc.duration);
    }
    doc = { ...doc, soundEvents: events };
  }

  // LR-WP-4: mark the hardest beat (deterministic score) as the `scene proof` window.
  doc = markProofBeat(doc);

  const v = validateEpisodeDocumentShape(doc);
  if (!v.ok) throw new Error(`REJECTED — storyboard would break the scene:\n - ${v.errors.join("\n - ")}`);
  let saved = false;
  if (!opts.dryRun && !opts.doc) {
    saveWorkingDoc(doc, current);
    saved = true;
  }
  return { ...built, doc, saved, llm, foleySource, ...(pack ? { packId: pack.id } : {}) };
}

/** Entry point for `animation-scene storyboard …`. */
export async function runStoryboardVerb(argv: readonly string[]): Promise<number> {
  const json = argFlag(argv, "json");
  const script = argOpt(argv, "script");
  const formatRaw = argOpt(argv, "format");
  if (!script || (formatRaw && formatRaw !== "short" && formatRaw !== "long-form")) {
    const msg = "usage: storyboard --script <file> [--style <id>] [--format short|long-form] [--llm] [--dry-run] [--no-foley] [--json]";
    if (json) console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    else console.error(msg);
    return 2;
  }
  try {
    const result = await runStoryboard({
      script,
      style: argOpt(argv, "style"),
      format: formatRaw as "short" | "long-form" | undefined,
      llm: argFlag(argv, "llm"),
      dryRun: argFlag(argv, "dry-run"),
      foley: !argFlag(argv, "no-foley")
    });
    if (json) {
      console.log(
        JSON.stringify(
          {
            ok: true,
            saved: result.saved,
            packId: result.packId ?? null,
            format: result.format,
            band: result.band,
            duration: result.doc.duration,
            llm: result.llm,
            foleySource: result.foleySource,
            warnings: result.warnings,
            beats: result.beats,
            counts: {
              shots: result.doc.shots.length,
              overlays: result.doc.editorial?.overlays.length ?? 0,
              explainer3d: result.doc.explainer3d?.length ?? 0,
              soundEvents: result.doc.soundEvents?.length ?? 0,
              dialogueLines: result.doc.dialogue?.lines.length ?? 0
            }
          },
          null,
          2
        )
      );
      return 0;
    }
    if (result.llm.requested && !result.llm.used) console.warn(`storyboard: --llm fell back to rules (${result.llm.fallbackReason})`);
    if (result.llm.estimate) {
      const e = result.llm.estimate;
      console.log(`llm estimate: ~${e.inputTokens} input + ~${e.outputTokens} output tokens (≈ $${e.usd.toFixed(4)})`);
    }
    for (const w of result.warnings) console.warn(`warn: ${w}`);
    console.log(`${"#".padEnd(3)} ${"WINDOW".padEnd(13)} ${"ROLE".padEnd(7)} ${"CONCEPT".padEnd(13)} ${"OVERLAY".padEnd(16)} ${"3D".padEnd(14)} TEXT`);
    for (const b of result.beats) {
      const win = `${b.startSec.toFixed(2)}–${b.endSec.toFixed(2)}`;
      console.log(`${String(b.index + 1).padEnd(3)} ${win.padEnd(13)} ${b.role.padEnd(7)} ${b.concept.padEnd(13)} ${b.overlayKind.padEnd(16)} ${(b.explainer3dKind ?? "-").padEnd(14)} ${b.text.length > 60 ? `${b.text.slice(0, 59)}…` : b.text}`);
    }
    const d = result.doc;
    console.log(
      `${result.saved ? "storyboarded" : "dry run"}: ${d.shots.length} shots, ${d.editorial?.overlays.length ?? 0} overlays, ${d.explainer3d?.length ?? 0} 3D beats, ` +
        `${d.soundEvents?.length ?? 0} sound events (${result.foleySource}), ${d.duration.toFixed(2)} s ${result.format}${result.packId ? ` · pack ${result.packId}` : ""}`
    );
    if (result.saved) console.log("next: pnpm scene audio-sync → pnpm scene lint (undo with: pnpm scene undo)");
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (json) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    else console.error(`storyboard: ${message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runStoryboardVerb(process.argv.slice(2)).then((code) => process.exit(code));
}
