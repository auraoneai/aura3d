/**
 * slop-lint.ts — document-level "slop" lint for explainer episodes (Part III, P3-WP-2).
 *
 * Pure: no I/O, no randomness, no clock. Inputs are the EpisodeDocument plus optional evidence
 * (an exact `readcheck.json`, the QC flash-safety result, and the anti-repeat episode log).
 *
 * Three tiers:
 *   - floor  — always fails QC (made-up figures, unreadable density, pure black/white full cards,
 *              tiny text and flash problems delegated to readcheck / the WCAG gate).
 *   - reflex — habits that make an episode look machine-made. Fails QC unless the editorial spec
 *              carries a waiver `{ rule, reason, evidence }` for that rule.
 *   - finish — polish notes (repetition across episodes, flat caption colour). Reported only.
 *
 * More than 3 valid waivers on one episode sets `houseStyle: true`: the "exceptions" have become
 * the look, and the report says so.
 */
import type { EpisodeDocument, SlopWaiver } from "../episode-document";
import {
  estimatePreflightBoxes,
  type ReadcheckAspect,
  type ReadcheckBox,
  type ReadcheckReport
} from "../readcheck/core";

export type { SlopWaiver } from "../episode-document";

export const SLOP_LINT_SCHEMA = "aura3d.slop-lint/1.0" as const;

export type SlopTier = "floor" | "reflex" | "finish";

export interface SlopFinding {
  readonly rule: string;
  readonly tier: SlopTier;
  readonly t?: number;
  readonly overlayId?: string;
  readonly message: string;
  readonly evidence?: Record<string, number | string>;
  /** True when a valid waiver covers this (reflex) finding. */
  readonly waived?: boolean;
}

export interface SlopReport {
  readonly schema: typeof SLOP_LINT_SCHEMA;
  readonly passed: boolean;
  readonly findings: readonly SlopFinding[];
  /** Rule ids covered by a valid waiver. */
  readonly waived: readonly string[];
  /** More than `HOUSE_STYLE_WAIVER_LIMIT` valid waivers on this episode. */
  readonly houseStyle: boolean;
  /** Waivers that were ignored (missing reason/evidence, unknown rule, or a non-waivable tier). */
  readonly invalidWaivers: readonly string[];
  readonly counts: { readonly floor: number; readonly reflex: number; readonly reflexUnwaived: number; readonly finish: number };
}

/** Rule ids with their tier. Only reflex rules can be waived. */
export const SLOP_RULES = {
  "invented-statistic": "floor",
  "pure-black-white-card": "floor",
  "words-per-frame": "floor",
  "text-too-small": "floor",
  "flash-safety": "floor",
  "purple-blue-gradient": "reflex",
  "accent-coverage": "reflex",
  "single-accent-word": "reflex",
  "tracked-caps-eyebrow": "reflex",
  buzzword: "reflex",
  "weak-cta": "reflex",
  "repeated-overlay-kind": "reflex",
  "card-in-card": "reflex",
  "counting-marks": "reflex",
  "hero-three-cards-end-card": "reflex",
  "caption-preset-repeat": "finish",
  "single-caption-colour": "finish",
  "thumbnail-layout-repeat": "finish"
} as const satisfies Record<string, SlopTier>;

export type SlopRuleId = keyof typeof SLOP_RULES;

export const HOUSE_STYLE_WAIVER_LIMIT = 3;
/** Max words on screen held for a full second, per aspect. */
export const WORDS_PER_FRAME_LIMIT: Readonly<Record<ReadcheckAspect, number>> = { "9:16": 28, "16:9": 40 };
/** Max share of the frame covered by accent fills, averaged over a shot. */
export const ACCENT_COVERAGE_LIMIT = 0.08;
export const EYEBROW_MAX_PX = 15;
export const COUNTING_MARKS_MIN = 24;
export const CARD_IN_CARD_MIN_SEC = 1;
export const REPEATED_KIND_RUN = 3;

/**
 * Overused marketing words. Matching is whole-word and case-insensitive; multi-word entries
 * match with any whitespace or hyphen between words.
 */
export const BUZZWORDS: readonly string[] = [
  "seamless", "seamlessly", "robust", "unlock", "unlocks", "unleash", "leverage", "leverages",
  "revolutionize", "revolutionizes", "revolutionary", "game changer", "game changing", "cutting edge",
  "bleeding edge", "state of the art", "supercharge", "supercharged", "turbocharge", "next level",
  "elevate", "elevates", "empower", "empowers", "delve", "synergy", "paradigm shift", "best in class",
  "world class", "groundbreaking", "transformative", "effortless", "effortlessly", "frictionless",
  "unparalleled", "mind blowing", "harness the power", "streamline", "holistic", "disruptive"
];

/** Calls to action that say nothing about what the viewer gets. */
export const WEAK_CTAS: readonly string[] = [
  "learn more", "click here", "find out more", "read more", "tap here", "see more", "check it out",
  "don't miss out", "dont miss out", "link in bio", "sign up today", "click the link"
];

/** Share of an overlay's box that is filled with the accent colour, by kind (rough house numbers). */
export const ACCENT_FILL_BY_KIND: Readonly<Record<string, number>> = {
  stamp: 0.55, highlighter: 0.6, "sketch-circle": 0.1, counter: 0.15, metric: 0.15, "bar-chart": 0.45,
  "bar-race": 0.45, donut: 0.5, "iso-stack": 0.4, "compare-split": 0.25, "end-card": 0.2, "lower-third": 0.2,
  callout: 0.1, title: 0.05, chapter: 0.1, "line-chart": 0.1, "map-route": 0.1, "map-pin": 0.1, flow: 0.2,
  timeline: 0.15, strike: 0.3, quote: 0.05, receipt: 0.1, "window-terminal": 0.05, "red-yarn": 0.2,
  polaroid: 0, "halftone-panel": 0.3, "date-stamp": 0.2
};

const FULL_FRAME_KINDS: ReadonlySet<string> = new Set(["title", "end-card", "quote"]);
/** Caption presets that render every word in one colour (no accent on the active word). */
const SINGLE_COLOUR_PRESETS: ReadonlySet<string> = new Set(["cinema-yellow", "bold-box", "editorial-serif"]);

/** Minimal structural mirror of an anti-repeat log entry (see `src/anti-repeat.ts`). */
export interface SlopLogEntryLike {
  readonly episodeId: string;
  readonly captionPreset?: string | null;
  readonly thumbnailLayout?: string | null;
}

/** Optional measured frames in a readcheck aspect result (boxes per sampled time). */
interface ReadcheckFramesLike {
  readonly frames?: readonly { readonly t: number; readonly boxes: readonly ReadcheckBox[] }[];
}

export interface SlopLintInput {
  readonly doc: EpisodeDocument;
  /** Parsed `readcheck.json` (exact preferred). */
  readonly readcheck?: ReadcheckReport | null;
  /** QC gate 6 result (or any `{ passed }` flash verdict). */
  readonly flashSafety?: { readonly passed: boolean; readonly maxGeneralFlashesPerSec?: number; readonly maxRedFlashesPerSec?: number } | null;
  /** Anti-repeat log entries, oldest first. Entries for this episode id are ignored. */
  readonly log?: readonly SlopLogEntryLike[];
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const round3 = (x: number): number => Math.round(x * 1000) / 1000;

function aspectsOf(doc: EpisodeDocument): ReadcheckAspect[] {
  const list = (doc.editorial?.aspectRatios ?? []).filter((a): a is ReadcheckAspect => a === "16:9" || a === "9:16");
  return list.length > 0 ? [...new Set(list)] : ["16:9"];
}

function overlays(doc: EpisodeDocument): NonNullable<EpisodeDocument["editorial"]>["overlays"] {
  return doc.editorial?.overlays ?? [];
}

function docDuration(doc: EpisodeDocument): number {
  let d = typeof doc.duration === "number" && doc.duration > 0 ? doc.duration : 0;
  for (const s of doc.shots ?? []) d = Math.max(d, s.endTime);
  for (const o of overlays(doc)) d = Math.max(d, o.endSec);
  return d;
}

function overlapSec(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function phraseRe(phrase: string): RegExp {
  const body = phrase.split(/[\s-]+/).map(escapeRe).join("[\\s-]+");
  return new RegExp(`(^|[^A-Za-z0-9])(${body})(?=$|[^A-Za-z0-9])`, "i");
}

const BUZZWORD_RES = BUZZWORDS.map((w) => ({ w, re: phraseRe(w) }));
const CTA_RES = WEAK_CTAS.map((w) => ({ w, re: phraseRe(w.replace(/'/g, "'?")) }));

// ---------------------------------------------------------------------------
// Colour
// ---------------------------------------------------------------------------
/** Parse `#rgb` / `#rrggbb` into 0..1 channels (null when not a hex colour). */
export function parseHexColor(hex: string | undefined): [number, number, number] | null {
  if (!hex) return null;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1]!.length === 3 ? m[1]!.split("").map((c) => c + c).join("") : m[1]!;
  return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}

/** HSL of an rgb 0..1 triple: hue degrees 0..360, saturation and lightness 0..1. */
export function rgbToHsl([r, g, b]: readonly [number, number, number]): { h: number; s: number; l: number } {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

function isPureBlackOrWhite(hex: string | undefined): "black" | "white" | null {
  const rgb = parseHexColor(hex);
  if (!rgb) return null;
  if (rgb.every((c) => c === 0)) return "black";
  if (rgb.every((c) => c === 1)) return "white";
  return null;
}

// ---------------------------------------------------------------------------
// Numbers (invented-statistics rule)
// ---------------------------------------------------------------------------
export interface NormalizedNumber {
  readonly raw: string;
  readonly value: number;
  /** Half of this is the rounding tolerance implied by how the number was written. */
  readonly step: number;
}

const SCALE_WORDS: Readonly<Record<string, number>> = {
  k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, t: 1e12, tn: 1e12, trillion: 1e12
};
const NUMBER_TOKEN_RE =
  /([$€£¥]\s?)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(\s?(?:%|percent\b|thousand\b|million\b|billion\b|trillion\b|bn\b|mn\b|mm\b|tn\b|k\b|m\b|b\b|t\b|x\b|×))?/gi;
const WORD_VALUES: Readonly<Record<string, number>> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  hundred: 100, dozen: 12, half: 0.5
};
/** Leading enumerations ("01 —", "Step 3:", "#2", "Part 4") are ordinals, not statistics. */
const ORDINAL_PREFIX_RE = /^\s*(?:(?:step|part|chapter|no\.?|#)\s*)?\d{1,2}(?![\d.,]\d)\s*(?:[—–\-:.)|/](?!\d)|$)/i;

/**
 * Every quantity written in `text`, normalized: thousands separators removed, currency and `%`
 * dropped, k/m/b/t (and the spelled-out words) applied as multipliers. Digits glued to letters
 * ("3D", "H2O", "M3", "0.94c") are identifiers and skipped.
 */
export function extractNormalizedNumbers(text: string, opts: { readonly words?: boolean; readonly skipOrdinalPrefix?: boolean } = {}): NormalizedNumber[] {
  const out: NormalizedNumber[] = [];
  let skipUntil = -1;
  if (opts.skipOrdinalPrefix) {
    const m = ORDINAL_PREFIX_RE.exec(text);
    if (m) skipUntil = m.index + m[0].length;
  }
  for (const m of text.matchAll(NUMBER_TOKEN_RE)) {
    const idx = m.index!;
    const [raw, currency, digits, unitRaw] = m;
    if (idx < skipUntil) continue;
    const before = text[idx - 1];
    if (!currency && before && /[A-Za-z_]/.test(before)) continue;
    const after = text[idx + raw.length];
    const ordinalSuffix = !unitRaw && /^(?:st|nd|rd|th)\b/i.test(text.slice(idx + raw.length));
    if (after && /[A-Za-z_]/.test(after) && !unitRaw && !ordinalSuffix) continue;
    if (after && /\d/.test(after)) continue;
    // Clock times ("06:30") are not quantities.
    if (!currency && (/^:\d/.test(text.slice(idx + raw.length)) || (before === ":" && /\d/.test(text[idx - 2] ?? "")))) continue;
    const unit = unitRaw?.trim().toLowerCase();
    const mult = unit && SCALE_WORDS[unit] ? SCALE_WORDS[unit]! : 1;
    const plain = digits!.replace(/,/g, "");
    const decimals = plain.includes(".") ? plain.split(".")[1]!.length : 0;
    out.push({ raw: raw.trim(), value: Number.parseFloat(plain) * mult, step: Math.pow(10, -decimals) * mult });
  }
  if (opts.words) out.push(...spelledNumbers(text));
  if (opts.words) {
    // "a million", "a billion"
    for (const m of text.matchAll(/\ba\s+(thousand|million|billion|trillion)\b/gi)) {
      const mult = SCALE_WORDS[m[1]!.toLowerCase()]!;
      out.push({ raw: m[0], value: mult, step: mult });
    }
  }
  return out;
}

/**
 * Spelled-out quantities ("two hundred eighty-two thousand", "twenty-three point four",
 * "nine thousand five hundred"). A run of number words is folded the usual way: units and tens
 * add, "hundred" multiplies the current group, thousand/million/billion/trillion close a group.
 */
function spelledNumbers(text: string): NormalizedNumber[] {
  const out: NormalizedNumber[] = [];
  const tokens = [...text.matchAll(/[A-Za-z]+|[^A-Za-z]+/g)].map((m) => ({ word: m[0], index: m.index! }));
  let i = 0;
  while (i < tokens.length) {
    const w = tokens[i]!.word.toLowerCase();
    if (!(w in WORD_VALUES) || w === "half" || w === "dozen") {
      i++;
      continue;
    }
    let total = 0;
    let group = 0;
    let lastScale = 1;
    let decimals = "";
    let inDecimal = false;
    let j = i;
    let endTok = i;
    while (j < tokens.length) {
      const tok = tokens[j]!.word;
      const lw = tok.toLowerCase();
      if (/^[\s-]+$/.test(tok)) {
        j++;
        continue;
      }
      if (inDecimal) {
        const v = WORD_VALUES[lw];
        if (v === undefined || v > 9) break;
        decimals += String(v);
      } else if (lw === "and" && group > 0) {
        // "one hundred and five"
      } else if (lw === "point" && (group > 0 || total > 0)) {
        const next = tokens[j + 2]?.word.toLowerCase();
        if (!next || WORD_VALUES[next] === undefined || WORD_VALUES[next]! > 9) break;
        inDecimal = true;
      } else if (lw === "hundred") {
        group = (group || 1) * 100;
      } else if (lw in SCALE_WORDS && ["thousand", "million", "billion", "trillion"].includes(lw)) {
        lastScale = SCALE_WORDS[lw]!;
        total += (group || 1) * lastScale;
        group = 0;
      } else if (WORD_VALUES[lw] !== undefined && lw !== "half" && lw !== "dozen") {
        group += WORD_VALUES[lw]!;
        lastScale = 1;
      } else {
        break;
      }
      endTok = j;
      j++;
    }
    let value = total + group;
    let step = group > 0 ? 1 : lastScale;
    if (decimals) {
      value += Number.parseFloat(`0.${decimals}`);
      step = Math.pow(10, -decimals.length);
    }
    const raw = text.slice(tokens[i]!.index, tokens[endTok]!.index + tokens[endTok]!.word.length);
    out.push({ raw, value, step });
    i = endTok + 1;
  }
  return out;
}

/** True when `claim` matches some corpus value within the rounding its own notation implies. */
export function numberSupported(claim: NormalizedNumber, corpus: readonly NormalizedNumber[]): boolean {
  const tol = claim.step / 2 + Math.abs(claim.value) * 1e-9;
  return corpus.some((c) => Math.abs(c.value - claim.value) <= tol || Math.abs(c.value - claim.value) <= c.step / 2 + Math.abs(c.value) * 1e-9);
}

function sourceCorpus(doc: EpisodeDocument): NormalizedNumber[] {
  const texts: string[] = [];
  for (const l of doc.dialogue?.lines ?? []) texts.push(l.text);
  const sp = doc.sourcePayload;
  if (sp) {
    texts.push(sp.name, sp.tagline, ...(sp.features ?? []));
    for (const v of [sp.language, sp.license, sp.installCommand, sp.url]) if (v) texts.push(v);
  }
  const corpus = texts.flatMap((t) => extractNormalizedNumbers(t, { words: true }));
  if (sp && typeof sp.stars === "number") corpus.push({ raw: String(sp.stars), value: sp.stars, step: 1 });
  return corpus;
}

function overlayDataNumbers(data: NonNullable<NonNullable<EpisodeDocument["editorial"]>["overlays"][number]["data"]>): NormalizedNumber[] {
  const num = (v: number): NormalizedNumber => {
    const s = String(v);
    const decimals = s.includes(".") ? s.split(".")[1]!.length : 0;
    return { raw: s, value: v, step: Math.pow(10, -decimals) };
  };
  switch (data.type) {
    case "series":
      return data.values.map(num);
    case "multi-series":
      return data.series.flatMap((s) => s.values.map(num));
    case "segments":
      return data.segments.map((s) => num(s.value));
    case "counter": {
      // Counters scale to a B/M suffix when the source figure is large.
      // The scale is the suffix's first word: " million years" is still millions.
      const suffix = (data.suffix ?? "").trim().toLowerCase().split(/\s+/)[0]!;
      const mult = SCALE_WORDS[suffix] ?? 1;
      const n = num(data.to);
      return [{ raw: `${data.prefix ?? ""}${data.to}${data.suffix ?? ""}`, value: n.value * mult, step: n.step * mult }];
    }
    case "compare":
      return [data.left.value, data.right.value].flatMap((v) => (v ? extractNormalizedNumbers(v) : []));
    case "lines":
      return data.lines.flatMap((l) => extractNormalizedNumbers(l));
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------
/** Overlay kinds whose numbers are calendar dates / clock times. */
const DATE_KINDS: ReadonlySet<string> = new Set(["date-stamp", "timeline"]);
type Push = (f: Omit<SlopFinding, "tier"> & { readonly rule: SlopRuleId }) => void;

function ruleInventedStatistics(doc: EpisodeDocument, push: Push): void {
  const corpus = sourceCorpus(doc);
  const check = (claims: readonly NormalizedNumber[], where: string, overlayId?: string, t?: number): void => {
    for (const c of claims) {
      if (c.value === 0) continue;
      if (numberSupported(c, corpus)) continue;
      push({
        rule: "invented-statistic",
        ...(overlayId ? { overlayId } : {}),
        ...(t !== undefined ? { t } : {}),
        message: `${where} shows "${c.raw}", which no dialogue line or source metadata states. Say it in the narration (with its source) or remove it.`,
        evidence: { value: c.value, raw: c.raw }
      });
    }
  };
  for (const o of overlays(doc)) {
    // Dates and clock times on a date stamp / timeline are labels, not statistics.
    if (DATE_KINDS.has(o.kind)) continue;
    const ordinal = { skipOrdinalPrefix: true };
    const claims = [
      ...extractNormalizedNumbers(o.headline ?? "", ordinal),
      ...(o.subtext ? extractNormalizedNumbers(o.subtext, ordinal) : []),
      ...(o.metricValue ? extractNormalizedNumbers(o.metricValue) : []),
      ...(o.data ? overlayDataNumbers(o.data) : [])
    ];
    const seen = new Set<string>();
    check(
      claims.filter((c) => (seen.has(String(c.value)) ? false : (seen.add(String(c.value)), true))),
      `overlay "${o.id}" (${o.kind})`,
      o.id,
      o.startSec
    );
  }
  const th = doc.editorial?.thumbnail;
  if (th) {
    const texts = [th.title, th.subtitle, ...(th.hooks ?? [])].filter((s): s is string => typeof s === "string");
    texts.forEach((text, i) => check(extractNormalizedNumbers(text), i === 0 ? "thumbnail title" : `thumbnail text "${text}"`));
  }
}

function rulePureBlackWhiteCards(doc: EpisodeDocument, push: Push): void {
  const palette = doc.editorial?.palette;
  if (!palette) return;
  const pure = isPureBlackOrWhite(palette.paper);
  if (!pure) return;
  for (const o of overlays(doc)) {
    const box = o.box ?? o.portraitBox;
    const fullFrame = FULL_FRAME_KINDS.has(o.kind) || (box !== undefined && box.w * box.h >= 0.85);
    if (!fullFrame) continue;
    push({
      rule: "pure-black-white-card",
      overlayId: o.id,
      t: o.startSec,
      message: `full-frame ${o.kind} card sits on pure ${pure} (${palette.paper}). Use a tinted paper colour; pure ${pure} reads as an unstyled default.`,
      evidence: { paper: palette.paper }
    });
  }
}

function measuredFrames(rc: ReadcheckReport | null | undefined, aspect: ReadcheckAspect): { t: number; boxes: readonly ReadcheckBox[] }[] | null {
  const res = rc?.aspects?.[aspect] as (ReadcheckFramesLike & object) | undefined;
  const frames = res?.frames;
  return Array.isArray(frames) && frames.length > 0 ? frames.map((f) => ({ t: f.t, boxes: f.boxes })) : null;
}

function wordCount(boxes: readonly ReadcheckBox[]): number {
  const seen = new Set<string>();
  let n = 0;
  for (const b of boxes) {
    if (b.alpha < 0.45) continue;
    const key = `${b.role}|${b.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    n += b.text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  }
  return n;
}

function ruleWordsPerFrame(doc: EpisodeDocument, rc: ReadcheckReport | null | undefined, push: Push): void {
  const ed = doc.editorial;
  const duration = docDuration(doc);
  if (duration <= 0) return;
  for (const aspect of aspectsOf(doc)) {
    const limit = WORDS_PER_FRAME_LIMIT[aspect];
    const measured = measuredFrames(rc, aspect);
    let samples: { t: number; words: number }[];
    if (measured) {
      samples = measured.map((f) => ({ t: f.t, words: wordCount(f.boxes) })).sort((a, b) => a.t - b.t);
    } else {
      samples = [];
      const opts = {
        aspect,
        shortsSafeArea: Boolean(ed?.shortsSafeArea),
        ...(ed?.burnCaptions !== undefined ? { burnCaptions: ed.burnCaptions } : {}),
        ...(ed?.wordHighlightCaptions !== undefined ? { wordHighlightCaptions: ed.wordHighlightCaptions } : {}),
        ...(ed?.typography ? { typography: ed.typography } : {})
      };
      for (let t = 0; t <= duration + 1e-9; t += 0.25) samples.push({ t: round3(t), words: wordCount(estimatePreflightBoxes(doc, t, opts)) });
    }
    // Flag when every sample across some ≥ 1 s span is over the limit.
    let runStart = -1;
    let peak = 0;
    for (let i = 0; i < samples.length; i += 1) {
      const s = samples[i]!;
      if (s.words > limit) {
        if (runStart < 0) runStart = i;
        peak = Math.max(peak, s.words);
        const span = s.t - samples[runStart]!.t;
        if (span >= 1 - 1e-9) {
          push({
            rule: "words-per-frame",
            t: samples[runStart]!.t,
            message: `${aspect}: ${peak} words on screen for over 1 s from t=${samples[runStart]!.t}s (limit ${limit}). Split the card or shorten the caption.`,
            evidence: { aspect, words: peak, limit, source: measured ? "readcheck" : "preflight" }
          });
          // Skip to the end of this run so one dense stretch gives one finding.
          while (i + 1 < samples.length && samples[i + 1]!.words > limit) i += 1;
          runStart = -1;
          peak = 0;
        }
      } else {
        runStart = -1;
        peak = 0;
      }
    }
  }
}

function ruleDelegated(input: SlopLintInput, push: Push): void {
  const rc = input.readcheck;
  if (rc?.aspects) {
    const seen = new Set<string>();
    for (const [aspect, res] of Object.entries(rc.aspects)) {
      for (const issue of res?.issues ?? []) {
        if (issue.code !== "RC_TOO_SMALL") continue;
        const text = issue.boxes[0]?.text ?? "";
        const key = `${aspect}|${text}`;
        if (seen.has(key)) continue;
        seen.add(key);
        push({ rule: "text-too-small", t: issue.t, message: `${aspect}: ${issue.message}`, evidence: { aspect, text } });
      }
    }
  }
  const flash = input.flashSafety;
  if (flash && flash.passed === false) {
    push({
      rule: "flash-safety",
      message: "flash-safety check failed (WCAG 2.3.1: more than 3 general or red flashes in a second). Soften flash/glitch transitions.",
      evidence: {
        ...(typeof flash.maxGeneralFlashesPerSec === "number" ? { maxGeneralFlashesPerSec: flash.maxGeneralFlashesPerSec } : {}),
        ...(typeof flash.maxRedFlashesPerSec === "number" ? { maxRedFlashesPerSec: flash.maxRedFlashesPerSec } : {})
      }
    });
  }
}

function rulePurpleBlueGradient(doc: EpisodeDocument, push: Push): void {
  const ed = doc.editorial;
  const p = ed?.palette;
  const tokens = [p?.accent, p?.accent2, ...(p?.extra ?? []), ed?.accentColor, ed?.thumbnail?.accentColor].filter((c): c is string => Boolean(c));
  const hues = tokens
    .map((c) => ({ c, rgb: parseHexColor(c) }))
    .filter((x): x is { c: string; rgb: [number, number, number] } => x.rgb !== null)
    .map((x) => ({ c: x.c, ...rgbToHsl(x.rgb) }))
    .filter((x) => x.s >= 0.25 && x.l >= 0.15 && x.l <= 0.9);
  const purple = hues.find((x) => x.h >= 250 && x.h <= 290);
  const blue = hues.find((x) => x.h >= 190 && x.h <= 230);
  if (!purple || !blue) return;
  let bgL: number | null = null;
  const paper = parseHexColor(p?.paper);
  if (paper) bgL = rgbToHsl(paper).l;
  else if (Array.isArray(doc.set?.clearColor)) {
    const [r, g, b] = doc.set.clearColor;
    bgL = rgbToHsl([r, g, b]).l;
  }
  if (bgL === null || bgL > 0.22) return;
  push({
    rule: "purple-blue-gradient",
    message: `palette pairs violet ${purple.c} with blue/cyan ${blue.c} on a dark background: the default "tech gradient". Pick an accent from the subject instead.`,
    evidence: { purple: purple.c, blue: blue.c, backgroundLightness: round3(bgL) }
  });
}

function overlayAreaForAspect(
  o: NonNullable<EpisodeDocument["editorial"]>["overlays"][number],
  aspect: ReadcheckAspect,
  doc: EpisodeDocument,
  rc: ReadcheckReport | null | undefined
): number {
  const box = aspect === "9:16" ? (o.portraitBox ?? o.box) : o.box;
  if (box) return Math.max(0, Math.min(1, box.w * box.h));
  const W = aspect === "9:16" ? 1080 : 1920;
  const H = aspect === "9:16" ? 1920 : 1080;
  const mid = (o.startSec + o.endSec) / 2;
  const measured = measuredFrames(rc, aspect);
  if (measured) {
    const near = measured.reduce<{ t: number; boxes: readonly ReadcheckBox[] } | null>((best, f) => (!best || Math.abs(f.t - mid) < Math.abs(best.t - mid) ? f : best), null);
    if (near && Math.abs(near.t - mid) <= Math.max(0.5, (o.endSec - o.startSec) / 2)) {
      const area = near.boxes
        .filter((b) => b.role === o.kind || b.role.startsWith(`${o.kind}-`) || b.rcId?.startsWith(o.id) === true)
        .reduce((a, b) => a + Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0), 0);
      if (area > 0) return Math.min(1, area / (W * H));
    }
  }
  const est = estimatePreflightBoxes({ duration: doc.duration, editorial: { ...doc.editorial!, overlays: [o] } }, mid, {
    aspect,
    burnCaptions: false,
    ...(doc.editorial?.typography ? { typography: doc.editorial.typography } : {})
  });
  return Math.min(1, est.reduce((a, b) => a + (b.x1 - b.x0) * (b.y1 - b.y0), 0) / (W * H));
}

function ruleAccentCoverage(doc: EpisodeDocument, rc: ReadcheckReport | null | undefined, push: Push): void {
  const ovs = overlays(doc);
  if (ovs.length === 0) return;
  for (const aspect of aspectsOf(doc)) {
    for (const s of doc.shots ?? []) {
      const dur = s.endTime - s.startTime;
      if (dur <= 0) continue;
      let cov = 0;
      for (const o of ovs) {
        const ov = overlapSec(s.startTime, s.endTime, o.startSec, o.endSec);
        if (ov <= 0) continue;
        cov += overlayAreaForAspect(o, aspect, doc, rc) * (ACCENT_FILL_BY_KIND[o.kind] ?? 0.1) * (ov / dur);
      }
      if (cov > ACCENT_COVERAGE_LIMIT) {
        push({
          rule: "accent-coverage",
          t: s.startTime,
          message: `${aspect} shot "${s.shotId}": accent fills cover ${(cov * 100).toFixed(1)}% of the frame on average (limit ${ACCENT_COVERAGE_LIMIT * 100}%). Accent should mark one thing, not paint the shot.`,
          evidence: { aspect, shotId: s.shotId, coverage: round3(cov) }
        });
      }
    }
  }
}

const EMPHASIS_RE = /\*\*([^*]+)\*\*|\*([^*]+)\*|__([^_]+)__|_([^_]+)_|<(?:em|i|b|strong|mark)>([^<]+)<\/(?:em|i|b|strong|mark)>/gi;

function ruleSingleAccentWord(doc: EpisodeDocument, push: Push): void {
  for (const o of overlays(doc)) {
    const h = o.headline ?? "";
    const plainWords = h.replace(EMPHASIS_RE, (_m, ...g: unknown[]) => String(g.slice(0, 5).find((x) => typeof x === "string") ?? "")).split(/\s+/).filter(Boolean);
    if (plainWords.length < 3) continue;
    const spans = [...h.matchAll(EMPHASIS_RE)].map((m) => (m.slice(1, 6).find((x) => typeof x === "string") ?? "").trim());
    let hit: string | undefined;
    if (spans.length === 1 && spans[0]!.split(/\s+/).length === 1) hit = spans[0];
    else if (spans.length === 0) {
      const letters = plainWords.filter((w) => /\p{L}/u.test(w));
      const caps = letters.filter((w) => w.replace(/[^\p{L}]/gu, "").length >= 3 && w === w.toUpperCase() && w !== w.toLowerCase());
      const mixed = letters.filter((w) => w !== w.toUpperCase());
      if (caps.length === 1 && mixed.length >= 2 && mixed.length === letters.length - 1) hit = caps[0];
    }
    if (hit) {
      push({
        rule: "single-accent-word",
        overlayId: o.id,
        t: o.startSec,
        message: `headline "${h}" accents exactly one word ("${hit}"). Let the layout carry emphasis, or emphasise a whole phrase.`,
        evidence: { word: hit }
      });
    }
  }
}

function ruleTrackedCapsEyebrow(rc: ReadcheckReport | null | undefined, push: Push): void {
  if (!rc?.aspects) return;
  const seen = new Set<string>();
  for (const aspect of Object.keys(rc.aspects) as ReadcheckAspect[]) {
    const res = rc.aspects[aspect];
    const boxes: { t: number; b: ReadcheckBox }[] = [
      ...(measuredFrames(rc, aspect) ?? []).flatMap((f) => f.boxes.map((b) => ({ t: f.t, b }))),
      ...(res?.issues ?? []).flatMap((i) => i.boxes.map((b) => ({ t: i.t, b })))
    ];
    for (const { t, b } of boxes) {
      if (!/eyebrow|kicker/i.test(b.role)) continue;
      const letters = b.text.replace(/[^\p{L}]/gu, "");
      if (letters.length < 2 || letters !== letters.toUpperCase()) continue;
      const h = b.lines && b.lines.length > 0 ? Math.min(...b.lines.map((l) => l.y1 - l.y0)) : b.y1 - b.y0;
      if (h > EYEBROW_MAX_PX) continue;
      const key = `${aspect}|${b.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      push({
        rule: "tracked-caps-eyebrow",
        t,
        message: `${aspect}: tracked-caps eyebrow "${b.text}" is ${Math.round(h)} px tall (≤ ${EYEBROW_MAX_PX} px). Tiny spaced capitals above a headline are decoration; drop it or make it a readable label.`,
        evidence: { aspect, heightPx: Math.round(h), text: b.text }
      });
    }
  }
}

function overlayTexts(doc: EpisodeDocument): { text: string; overlayId?: string; t?: number; where: string }[] {
  const out: { text: string; overlayId?: string; t?: number; where: string }[] = [];
  for (const o of overlays(doc)) {
    for (const text of [o.headline, o.subtext, o.metricValue]) if (text) out.push({ text, overlayId: o.id, t: o.startSec, where: `overlay "${o.id}"` });
  }
  const th = doc.editorial?.thumbnail;
  if (th) for (const text of [th.title, th.subtitle, ...(th.hooks ?? [])]) if (text) out.push({ text, where: "thumbnail" });
  return out;
}

function ruleLexicon(doc: EpisodeDocument, push: Push): void {
  for (const item of overlayTexts(doc)) {
    for (const { w, re } of BUZZWORD_RES) {
      if (!re.test(item.text)) continue;
      push({
        rule: "buzzword",
        ...(item.overlayId ? { overlayId: item.overlayId } : {}),
        ...(item.t !== undefined ? { t: item.t } : {}),
        message: `${item.where} uses "${w}" ("${item.text}"). Replace it with the concrete thing it claims.`,
        evidence: { word: w }
      });
    }
    for (const { w, re } of CTA_RES) {
      if (!re.test(item.text)) continue;
      push({
        rule: "weak-cta",
        ...(item.overlayId ? { overlayId: item.overlayId } : {}),
        ...(item.t !== undefined ? { t: item.t } : {}),
        message: `${item.where} ends on "${w}". Name what the viewer gets next (the next episode, the repo, the number).`,
        evidence: { cta: w }
      });
    }
  }
}

function ruleRepeatedOverlayKind(doc: EpisodeDocument, push: Push): void {
  const shots = [...(doc.shots ?? [])].sort((a, b) => a.startTime - b.startTime);
  const ovs = overlays(doc);
  // The card that dominates each shot (≥ 40 % of it), or null when the shot is clean.
  const carried = shots.map((s) => {
    const dur = s.endTime - s.startTime;
    let best: { kind: string; id: string; ov: number } | null = null;
    for (const o of ovs) {
      const ov = overlapSec(s.startTime, s.endTime, o.startSec, o.endSec);
      if (ov > 0 && (!best || ov > best.ov)) best = { kind: o.kind, id: o.id, ov };
    }
    return best && dur > 0 && best.ov >= 0.4 * dur ? best : null;
  });
  // A run is consecutive shots whose dominant cards share a kind; one card held across two
  // shots counts once, so the run length is the number of distinct cards.
  let i = 0;
  while (i < carried.length) {
    const first = carried[i];
    if (!first) {
      i += 1;
      continue;
    }
    let j = i;
    while (j + 1 < carried.length && carried[j + 1]?.kind === first.kind) j += 1;
    const cards = new Set(carried.slice(i, j + 1).map((c) => c!.id)).size;
    if (cards >= REPEATED_KIND_RUN) {
      push({
        rule: "repeated-overlay-kind",
        t: shots[i]!.startTime,
        message: `${cards} consecutive "${first.kind}" cards across shots ${shots[i]!.shotId}…${shots[j]!.shotId}. Vary the graphic so each beat looks different.`,
        evidence: { kind: first.kind, run: cards, firstShot: shots[i]!.shotId }
      });
    }
    i = j + 1;
  }
}

function inside(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean {
  const e = 0.002;
  return a.x >= b.x - e && a.y >= b.y - e && a.x + a.w <= b.x + b.w + e && a.y + a.h <= b.y + b.h + e && a.w * a.h < b.w * b.h;
}

function ruleCardInCard(doc: EpisodeDocument, push: Push): void {
  const ovs = overlays(doc);
  const seen = new Set<string>();
  for (const aspect of aspectsOf(doc)) {
    const boxed = ovs
      .map((o) => ({ o, box: aspect === "9:16" ? (o.portraitBox ?? o.box) : o.box }))
      .filter((x): x is { o: (typeof ovs)[number]; box: NonNullable<(typeof ovs)[number]["box"]> } => x.box !== undefined);
    for (const a of boxed) {
      for (const b of boxed) {
        if (a.o.id === b.o.id || !inside(a.box, b.box)) continue;
        const ov = overlapSec(a.o.startSec, a.o.endSec, b.o.startSec, b.o.endSec);
        if (ov <= CARD_IN_CARD_MIN_SEC) continue;
        const key = `${a.o.id}<${b.o.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        push({
          rule: "card-in-card",
          overlayId: a.o.id,
          t: Math.max(a.o.startSec, b.o.startSec),
          message: `${aspect}: card "${a.o.id}" sits fully inside card "${b.o.id}" for ${ov.toFixed(1)} s. Merge them or give each its own space.`,
          evidence: { aspect, inner: a.o.id, outer: b.o.id, seconds: round3(ov) }
        });
      }
    }
  }
}

function maxIdentical(items: readonly string[]): number {
  const m = new Map<string, number>();
  for (const it of items) m.set(it, (m.get(it) ?? 0) + 1);
  return Math.max(0, ...m.values());
}

function ruleCountingMarks(doc: EpisodeDocument, rc: ReadcheckReport | null | undefined, push: Push): void {
  for (const o of overlays(doc)) {
    const d = o.data;
    if (!d) continue;
    let items: string[] = [];
    if (d.type === "series") items = d.values.map(String);
    else if (d.type === "segments") items = d.segments.map((s) => `${s.label}|${s.value}`);
    else if (d.type === "layers") items = d.layers.map((l) => l.label);
    else if (d.type === "lines") items = [...d.lines];
    else if (d.type === "events") items = d.events.map((e) => e.label);
    else if (d.type === "graph") items = d.nodes.map((n) => n.label);
    const n = maxIdentical(items);
    if (n >= COUNTING_MARKS_MIN) {
      push({
        rule: "counting-marks",
        overlayId: o.id,
        t: o.startSec,
        message: `overlay "${o.id}" repeats one element ${n} times. Rows of identical marks read as filler; show the total, or a scale comparison.`,
        evidence: { repeats: n }
      });
    }
  }
  if (!rc?.aspects) return;
  for (const aspect of Object.keys(rc.aspects) as ReadcheckAspect[]) {
    const W = aspect === "9:16" ? 1080 : 1920;
    const H = aspect === "9:16" ? 1920 : 1080;
    for (const f of measuredFrames(rc, aspect) ?? []) {
      const small = f.boxes.filter((b) => (b.x1 - b.x0) * (b.y1 - b.y0) < 0.005 * W * H).map((b) => b.text);
      const n = maxIdentical(small);
      if (n >= COUNTING_MARKS_MIN) {
        push({ rule: "counting-marks", t: f.t, message: `${aspect} t=${f.t}s: ${n} identical small elements in one frame.`, evidence: { aspect, repeats: n } });
        break;
      }
    }
  }
}

function ruleHeroThreeCards(doc: EpisodeDocument, push: Push): void {
  const ovs = overlays(doc);
  for (const e of ovs.filter((o) => o.kind === "end-card")) {
    const mid = (e.startSec + e.endSec) / 2;
    const others = ovs.filter((o) => o.id !== e.id && o.startSec <= mid && o.endSec >= mid);
    let hit = false;
    if (others.length === 3) {
      const sameKind = new Set(others.map((o) => o.kind)).size === 1;
      const boxes = others.map((o) => o.box).filter((b): b is NonNullable<typeof b> => b !== undefined);
      const sameSize = boxes.length === 3 && boxes.every((b) => Math.abs(b.w - boxes[0]!.w) < 0.02 && Math.abs(b.h - boxes[0]!.h) < 0.02);
      hit = sameKind || sameSize;
    }
    const d = e.data;
    if (d && ((d.type === "lines" && d.lines.length === 3) || (d.type === "layers" && d.layers.length === 3) || (d.type === "segments" && d.segments.length === 3))) hit = true;
    if (hit) {
      push({
        rule: "hero-three-cards-end-card",
        overlayId: e.id,
        t: e.startSec,
        message: `end card "${e.id}" uses the stock hero-plus-three-cards layout. End on one clear next step instead.`,
        evidence: { companions: others.length }
      });
    }
  }
}

function ruleFinish(doc: EpisodeDocument, log: readonly SlopLogEntryLike[], push: Push): void {
  const ed = doc.editorial;
  const recent = log.filter((e) => e.episodeId !== doc.id).slice(-5);
  const preset = ed?.captionPreset;
  if (preset) {
    const same = recent.filter((e) => e.captionPreset === preset).length;
    if (same >= 3) {
      push({
        rule: "caption-preset-repeat",
        message: `caption preset "${preset}" was used in ${same} of the last ${recent.length} episodes. Try another preset (\`scene style deal\`).`,
        evidence: { preset, uses: same, window: recent.length }
      });
    }
  }
  const longForm = doc.youtube?.format === "long-form" || (doc.youtube?.format === undefined && docDuration(doc) > 180);
  const hasCaptions = ed !== undefined && ed.burnCaptions !== false && (doc.dialogue?.lines.length ?? 0) > 0;
  if (longForm && hasCaptions) {
    const effective = preset ?? "word-highlight";
    const single = SINGLE_COLOUR_PRESETS.has(effective) || (effective === "word-highlight" && ed?.wordHighlightCaptions === false);
    if (single) {
      push({
        rule: "single-caption-colour",
        message: `long-form episode captions use one colour throughout ("${effective}"${effective === "word-highlight" ? " without word highlight" : ""}). Highlight the spoken word or speaker so long captions stay easy to follow.`,
        evidence: { preset: effective }
      });
    }
  }
  const layout = ed?.thumbnail?.layouts?.[0];
  const prev = recent[recent.length - 1];
  if (layout && prev?.thumbnailLayout === layout) {
    push({
      rule: "thumbnail-layout-repeat",
      message: `thumbnail layout "${layout}" repeats the previous episode (${prev.episodeId}). Alternate layouts so the channel grid does not blur together.`,
      evidence: { layout, previous: prev.episodeId }
    });
  }
}

// ---------------------------------------------------------------------------
// Waivers + report
// ---------------------------------------------------------------------------
export function validateSlopWaivers(waivers: readonly SlopWaiver[] | undefined): { valid: SlopWaiver[]; invalid: string[] } {
  const valid: SlopWaiver[] = [];
  const invalid: string[] = [];
  for (const w of waivers ?? []) {
    const rule = typeof w?.rule === "string" ? w.rule : "";
    const tier = (SLOP_RULES as Record<string, SlopTier | undefined>)[rule];
    if (!tier) invalid.push(`unknown rule "${rule}"`);
    else if (tier !== "reflex") invalid.push(`"${rule}" is a ${tier} rule and cannot be waived`);
    else if (typeof w.reason !== "string" || w.reason.trim().length < 3) invalid.push(`"${rule}" waiver needs a reason`);
    else if (typeof w.evidence !== "string" || w.evidence.trim().length < 3) invalid.push(`"${rule}" waiver needs evidence`);
    else if (valid.some((v) => v.rule === rule)) invalid.push(`duplicate waiver for "${rule}"`);
    else valid.push(w);
  }
  return { valid, invalid };
}

/** Run every slop rule on a document. Deterministic. */
export function runSlopLint(input: SlopLintInput): SlopReport {
  const { doc } = input;
  const raw: SlopFinding[] = [];
  const push: Push = (f) => raw.push({ ...f, tier: SLOP_RULES[f.rule] });

  ruleInventedStatistics(doc, push);
  rulePureBlackWhiteCards(doc, push);
  ruleWordsPerFrame(doc, input.readcheck, push);
  ruleDelegated(input, push);
  rulePurpleBlueGradient(doc, push);
  ruleAccentCoverage(doc, input.readcheck, push);
  ruleSingleAccentWord(doc, push);
  ruleTrackedCapsEyebrow(input.readcheck, push);
  ruleLexicon(doc, push);
  ruleRepeatedOverlayKind(doc, push);
  ruleCardInCard(doc, push);
  ruleCountingMarks(doc, input.readcheck, push);
  ruleHeroThreeCards(doc, push);
  ruleFinish(doc, input.log ?? [], push);

  const { valid, invalid } = validateSlopWaivers(doc.editorial?.slopWaivers);
  const waivedRules = new Set(valid.map((w) => w.rule));
  const findings = raw.map((f) => (f.tier === "reflex" && waivedRules.has(f.rule) ? { ...f, waived: true } : f));
  const floor = findings.filter((f) => f.tier === "floor").length;
  const reflex = findings.filter((f) => f.tier === "reflex").length;
  const reflexUnwaived = findings.filter((f) => f.tier === "reflex" && !f.waived).length;
  const finish = findings.filter((f) => f.tier === "finish").length;
  return {
    schema: SLOP_LINT_SCHEMA,
    passed: floor === 0 && reflexUnwaived === 0,
    findings,
    waived: [...waivedRules].sort(),
    houseStyle: valid.length > HOUSE_STYLE_WAIVER_LIMIT,
    invalidWaivers: invalid,
    counts: { floor, reflex, reflexUnwaived, finish }
  };
}

/** One line per finding, for terminals. */
export function formatSlopReport(report: SlopReport): string {
  const lines = [
    `slop lint — ${report.passed ? "PASS" : "FAIL"} (floor ${report.counts.floor}, reflex ${report.counts.reflexUnwaived}/${report.counts.reflex} unwaived, finish ${report.counts.finish})`
  ];
  for (const f of report.findings) {
    const at = f.t !== undefined ? ` t=${f.t}s` : "";
    lines.push(`  [${f.tier}${f.waived ? ", waived" : ""}] ${f.rule}${at}: ${f.message}`);
  }
  for (const w of report.invalidWaivers) lines.push(`  [waiver ignored] ${w}`);
  if (report.houseStyle) lines.push(`  house style: more than ${HOUSE_STYLE_WAIVER_LIMIT} waivers on this episode`);
  return lines.join("\n");
}
