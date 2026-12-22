/**
 * readcheck/core.ts — pure Text-Safety Readcheck logic (ExplainerMotion WP-2, PRD §3.4).
 *
 * No I/O, no browser, no randomness: every function is a pure function of its inputs so the
 * same rules run in preflight (font-table estimates), exact mode (Remotion DOM probe boxes ∪
 * plate `label-boxes.json`), unit tests, and QC gate 9 (`textSafety`).
 *
 * Thresholds (edge pad 14 px, alpha floors 0.45 / 0.55, collision > 0.32 of the smaller box)
 * are ported from the MIT `explainer-video` readcheck; the per-aspect safe zones are Aura3D's
 * own broadcast safe areas (Decision 6).
 */

import type { FontToken } from "../episode-document";

// ---------------------------------------------------------------------------
// Contracts (PRD §3.4)
// ---------------------------------------------------------------------------
export type ReadcheckAspect = "16:9" | "9:16";

export type ReadcheckBoxSource = "overlay" | "caption" | "label3d";

/** One rendered text line of a box (composition px), from `Range.getClientRects()` in exact mode. */
export interface ReadcheckLineRect {
  readonly y0: number;
  readonly y1: number;
}

export interface ReadcheckBox {
  readonly text: string;
  readonly role: string;
  readonly source: ReadcheckBoxSource;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly alpha: number;
  /** Exact mode: stable id of the measured `[data-rc]` element within its frame. */
  readonly rcId?: string;
  /** Exact mode: ids of every `[data-rc]` DOM ancestor of this element (nearest first). */
  readonly rcPath?: readonly string[];
  /** Exact mode: per-line rects; the 28 px minimum is checked per line when present. */
  readonly lines?: readonly ReadcheckLineRect[];
}

export type ReadcheckIssueCode =
  | "RC_OUT_OF_FRAME"
  | "RC_OUTSIDE_SAFE_ZONE"
  | "RC_COLLISION"
  | "RC_SHORTS_RAIL"
  | "RC_TOO_SMALL"
  | "RC_PAGE_ERROR";

export interface ReadcheckIssue {
  readonly code: ReadcheckIssueCode;
  readonly t: number;
  readonly aspect: ReadcheckAspect;
  readonly message: string;
  readonly boxes: readonly ReadcheckBox[];
}

export interface ReadcheckAspectResult {
  readonly passed: boolean;
  readonly issues: readonly ReadcheckIssue[];
  readonly boxCount: number;
  /** Episode-clock sample times evaluated for this aspect. */
  readonly sampleTimes?: readonly number[];
  /** Plate label-box export merged into exact mode (null when none was found). */
  readonly labelBoxesPath?: string | null;
  /** Remotion composition probed in exact mode. */
  readonly composition?: string;
}

export interface ReadcheckReport {
  readonly schema: "aura3d.readcheck/1.0";
  readonly mode: "preflight" | "exact";
  readonly passed: boolean;
  readonly samplesPerAspect: number;
  readonly aspects: Partial<Record<ReadcheckAspect, ReadcheckAspectResult>>;
  /** Episode the report was measured on (QC gate 9 rejects a report for another episode). */
  readonly episodeId?: string;
  /** `textFingerprint(doc)` at measure time (QC gate 9 rejects stale reports). */
  readonly textFingerprint?: string;
}

/** Subset of an EpisodeDocument whose text/timing determines readcheck results. */
export interface ReadcheckFingerprintInput {
  readonly id?: string;
  readonly duration?: number;
  readonly locale?: string;
  readonly editorial?: unknown;
  readonly dialogue?: unknown;
  readonly shots?: readonly { readonly startTime?: number; readonly endTime?: number; readonly chapterTitle?: string }[];
  readonly explainer3d?: unknown;
  /** Composition title sources (`compose-editorial` renders `youtube.title ?? title ?? prompt` as the intro slate). */
  readonly youtube?: { readonly title?: string };
  readonly title?: string;
  readonly prompt?: string;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(",")}}`;
}

/** FNV-1a 64-bit (as two 32-bit lanes) hex digest of the text-bearing parts of a document. */
export function textFingerprint(doc: ReadcheckFingerprintInput): string {
  const payload = stableStringify({
    duration: doc.duration,
    locale: doc.locale ?? "en",
    editorial: doc.editorial ?? null,
    dialogue: doc.dialogue ?? null,
    shots: (doc.shots ?? []).map((s) => [s.startTime, s.endTime, s.chapterTitle ?? null]),
    explainer3d: doc.explainer3d ?? null,
    title: doc.youtube?.title ?? doc.title ?? doc.prompt ?? null
  });
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < payload.length; i += 1) {
    const c = payload.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x01000193 ^ 0x5bd1e995) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

/** `label-boxes.json` written next to `plate-manifest.json` by `scripts/render-live.ts` (WP-6). */
export interface LabelBoxesFile {
  readonly schema: "aura3d.label-boxes/1.0";
  readonly aspect: ReadcheckAspect;
  readonly width: number;
  readonly height: number;
  readonly samples: readonly { readonly t: number; readonly boxes: readonly ReadcheckBox[] }[];
}

// ---------------------------------------------------------------------------
// Thresholds & safe zones (Decision 6)
// ---------------------------------------------------------------------------
export const READCHECK_EDGE_PAD_PX = 14;
export const READCHECK_VISIBLE_ALPHA = 0.45;
export const READCHECK_COLLISION_ALPHA = 0.55;
export const READCHECK_COLLISION_RATIO = 0.32;
/** Minimum text box height at a 1080 px short side (scaled for other frame sizes). */
export const READCHECK_MIN_TEXT_HEIGHT_PX = 28;
/** Max distance (s) between a readcheck sample and a `label-boxes.json` sample. */
export const LABEL_SAMPLE_TOLERANCE_SEC = 0.25;
/** Probe DOM filter: nodes below this effective opacity are not reported. */
export const PROBE_MIN_OPACITY = 0.25;
/** Roles exempt from the safe-zone rule (full-bleed decorative type). */
export const SAFE_ZONE_EXEMPT_ROLES: readonly string[] = ["background"];
/** Roles exempt from the collision rule (stamps intentionally overprint). */
export const COLLISION_EXEMPT_ROLES: readonly string[] = ["stamp", "background"];

export interface FrameRect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface AspectSafeZone {
  readonly width: number;
  readonly height: number;
  readonly safe: FrameRect;
  /** YouTube Shorts right-rail UI exclusion (only when `shortsSafeArea`). */
  readonly shortsRail?: FrameRect;
}

export const SAFE_ZONES: Readonly<Record<ReadcheckAspect, AspectSafeZone>> = {
  "16:9": {
    width: 1920,
    height: 1080,
    safe: { x0: 96, y0: 72, x1: 1824, y1: 988 }
  },
  "9:16": {
    width: 1080,
    height: 1920,
    safe: { x0: 72, y0: 140, x1: 1008, y1: 1700 },
    shortsRail: { x0: 948, y0: 1100, x1: 1080, y1: 1700 }
  }
};

export function frameSizeForAspect(aspect: ReadcheckAspect): { readonly width: number; readonly height: number } {
  return { width: SAFE_ZONES[aspect].width, height: SAFE_ZONES[aspect].height };
}

function scaleRect(r: FrameRect, sx: number, sy: number): FrameRect {
  return { x0: r.x0 * sx, y0: r.y0 * sy, x1: r.x1 * sx, y1: r.y1 * sy };
}

/** Safe zone (and optional rail) scaled to an arbitrary frame size of the same aspect. */
export function safeZoneForFrame(aspect: ReadcheckAspect, width?: number, height?: number): AspectSafeZone {
  const base = SAFE_ZONES[aspect];
  const w = width && width > 0 ? width : base.width;
  const h = height && height > 0 ? height : base.height;
  if (w === base.width && h === base.height) return base;
  const sx = w / base.width;
  const sy = h / base.height;
  return {
    width: w,
    height: h,
    safe: scaleRect(base.safe, sx, sy),
    ...(base.shortsRail ? { shortsRail: scaleRect(base.shortsRail, sx, sy) } : {})
  };
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------
export function boxArea(b: FrameRect): number {
  return Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
}

export function intersectionArea(a: FrameRect, b: FrameRect): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Intersection area divided by the smaller box's area (0 when either box is empty). */
export function overlapRatio(a: FrameRect, b: FrameRect): number {
  const minArea = Math.min(boxArea(a), boxArea(b));
  if (minArea <= 0) return 0;
  return intersectionArea(a, b) / minArea;
}

function rectContains(outer: FrameRect, inner: FrameRect, tolerance = 0.5): boolean {
  return (
    inner.x0 >= outer.x0 - tolerance &&
    inner.y0 >= outer.y0 - tolerance &&
    inner.x1 <= outer.x1 + tolerance &&
    inner.y1 <= outer.y1 + tolerance
  );
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function describeBox(b: ReadcheckBox): string {
  const text = b.text.length > 40 ? `${b.text.slice(0, 37)}...` : b.text;
  return `${b.role} "${text}" [${round2(b.x0)},${round2(b.y0)}–${round2(b.x1)},${round2(b.y1)}]`;
}

/**
 * True when one box is the DOM ancestor of the other (a `[data-rc]` container and a `[data-rc]`
 * child measuring the same text twice). Decided by element identity from the probe (`rcId` /
 * `rcPath`), never by text: a short label that merely repeats words of a caption it overlaps is
 * a real collision.
 */
export function isDomNested(a: ReadcheckBox, b: ReadcheckBox): boolean {
  if (a.rcId !== undefined && b.rcPath?.includes(a.rcId)) return true;
  if (b.rcId !== undefined && a.rcPath?.includes(b.rcId)) return true;
  return false;
}

/** Heights (px) the 28 px minimum applies to: each rendered line when known, else the box. */
export function textLineHeights(b: ReadcheckBox): number[] {
  const lines = (b.lines ?? []).map((l) => l.y1 - l.y0).filter((h) => Number.isFinite(h) && h > 0);
  return lines.length > 0 ? lines : [b.y1 - b.y0];
}

// ---------------------------------------------------------------------------
// Snapshot evaluation
// ---------------------------------------------------------------------------
export interface EvaluateReadcheckOptions {
  /** Episode time (s) of the snapshot. */
  readonly t: number;
  /** Frame size; defaults to the canonical size of `aspect`. */
  readonly width?: number;
  readonly height?: number;
  /** Apply the 9:16 Shorts right-rail exclusion. */
  readonly shortsSafeArea?: boolean;
}

/**
 * Evaluates one sampled frame's text boxes against the readcheck rules:
 * `RC_OUT_OF_FRAME`, `RC_OUTSIDE_SAFE_ZONE`, `RC_COLLISION`, `RC_SHORTS_RAIL`, `RC_TOO_SMALL`.
 */
export function evaluateReadcheckSnapshot(
  boxes: readonly ReadcheckBox[],
  aspect: ReadcheckAspect,
  opts: EvaluateReadcheckOptions
): ReadcheckIssue[] {
  const zone = safeZoneForFrame(aspect, opts.width, opts.height);
  const { width, height } = zone;
  const t = opts.t;
  const issues: ReadcheckIssue[] = [];
  const minHeight = READCHECK_MIN_TEXT_HEIGHT_PX * (Math.min(width, height) / 1080);
  const pad = READCHECK_EDGE_PAD_PX;
  const frameInner: FrameRect = { x0: pad, y0: pad, x1: width - pad, y1: height - pad };

  const visible = boxes.filter(
    (b) => b.alpha >= READCHECK_VISIBLE_ALPHA && b.x1 > b.x0 && b.y1 > b.y0 && b.text.trim().length > 0
  );

  for (const b of visible) {
    if (!rectContains(frameInner, b, 0)) {
      issues.push({
        code: "RC_OUT_OF_FRAME",
        t,
        aspect,
        message: `${describeBox(b)} crosses the ${pad}px frame edge pad (${width}x${height})`,
        boxes: [b]
      });
    } else if (!SAFE_ZONE_EXEMPT_ROLES.includes(b.role) && !rectContains(zone.safe, b)) {
      issues.push({
        code: "RC_OUTSIDE_SAFE_ZONE",
        t,
        aspect,
        message: `${describeBox(b)} leaves the ${aspect} safe zone [${zone.safe.x0},${zone.safe.y0}–${zone.safe.x1},${zone.safe.y1}]`,
        boxes: [b]
      });
    }

    if (aspect === "9:16" && opts.shortsSafeArea && zone.shortsRail && intersectionArea(zone.shortsRail, b) > 0) {
      issues.push({
        code: "RC_SHORTS_RAIL",
        t,
        aspect,
        message: `${describeBox(b)} intersects the Shorts right-rail UI (x>${zone.shortsRail.x0}, y ${zone.shortsRail.y0}–${zone.shortsRail.y1})`,
        boxes: [b]
      });
    }

    const lineHeights = b.role !== "background" ? textLineHeights(b) : [];
    const smallest = lineHeights.length > 0 ? Math.min(...lineHeights) : Infinity;
    if (smallest < minHeight) {
      const perLine = (b.lines?.length ?? 0) > 0;
      issues.push({
        code: "RC_TOO_SMALL",
        t,
        aspect,
        message: `${describeBox(b)} ${perLine ? `has a ${round2(smallest)}px text line` : `is ${round2(smallest)}px tall`} (< ${round2(minHeight)}px; unreadable on mobile)`,
        boxes: [b]
      });
    }
  }

  const collidable = visible.filter(
    (b) => b.alpha >= READCHECK_COLLISION_ALPHA && !COLLISION_EXEMPT_ROLES.includes(b.role)
  );
  for (let i = 0; i < collidable.length; i += 1) {
    for (let j = i + 1; j < collidable.length; j += 1) {
      const a = collidable[i]!;
      const b = collidable[j]!;
      if (isDomNested(a, b)) continue;
      const ratio = overlapRatio(a, b);
      if (ratio > READCHECK_COLLISION_RATIO) {
        issues.push({
          code: "RC_COLLISION",
          t,
          aspect,
          message: `${describeBox(a)} overlaps ${describeBox(b)} (${Math.round(ratio * 100)}% of the smaller box > ${Math.round(READCHECK_COLLISION_RATIO * 100)}%)`,
          boxes: [a, b]
        });
      }
    }
  }

  return issues;
}

// ---------------------------------------------------------------------------
// Sample-time picker
// ---------------------------------------------------------------------------
/** Structural subset of `EpisodeDocument` used by readcheck (compatible with the full type). */
export interface ReadcheckDocumentLike {
  readonly duration?: number;
  readonly shots?: readonly { readonly shotId?: string; readonly startTime: number; readonly endTime: number }[];
  readonly dialogue?: {
    readonly lines?: readonly {
      readonly lineId?: string;
      readonly speakerId?: string;
      readonly text: string;
      readonly startTime: number;
      readonly endTime: number;
      readonly words?: readonly { readonly word: string; readonly startTime: number; readonly endTime: number }[];
    }[];
  };
  readonly editorial?: {
    readonly composition?: string;
    readonly aspectRatios?: readonly string[];
    readonly burnCaptions?: boolean;
    readonly captionPreset?: string;
    readonly wordHighlightCaptions?: boolean;
    readonly shortsSafeArea?: boolean;
    readonly typography?: { readonly display: FontToken; readonly body: FontToken; readonly label?: FontToken };
    readonly overlays?: readonly ReadcheckOverlayLike[];
  };
}

export interface ReadcheckOverlayLike {
  readonly id: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly kind: string;
  readonly headline: string;
  readonly subtext?: string;
  readonly metricValue?: string;
  readonly position?: "top-left" | "top-right" | "bottom-left" | "bottom-center" | "center";
  readonly box?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly portraitBox?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

export function documentDurationSec(doc: ReadcheckDocumentLike): number {
  let d = typeof doc.duration === "number" && doc.duration > 0 ? doc.duration : 0;
  for (const s of doc.shots ?? []) d = Math.max(d, s.endTime);
  for (const o of doc.editorial?.overlays ?? []) d = Math.max(d, o.endSec);
  for (const l of doc.dialogue?.lines ?? []) d = Math.max(d, l.endTime);
  return d;
}

export function defaultSampleCount(doc: ReadcheckDocumentLike): number {
  return Math.max(12, (doc.shots?.length ?? 0) * 2);
}

const SAMPLE_DEDUPE_SEC = 0.05;

/**
 * Deterministic readcheck sample times (seconds, ascending, ms-rounded).
 * Always includes each overlay's mid-time and each shot's first frame + 0.3 s, then fills with
 * evenly spaced times until `max(12, shots × 2)` (or `opts.samples`) samples exist.
 * `aspect` is accepted for API symmetry; timing is aspect-independent today.
 */
export function pickSampleTimes(
  doc: ReadcheckDocumentLike,
  _aspect: ReadcheckAspect = "16:9",
  opts: { readonly samples?: number } = {}
): number[] {
  const duration = documentDurationSec(doc);
  if (duration <= 0) return [0];
  const maxT = Math.max(0, duration - 1 / 60);
  const clampT = (t: number): number => Math.round(Math.min(maxT, Math.max(0, t)) * 1000) / 1000;
  const target = Math.max(1, Math.floor(opts.samples ?? defaultSampleCount(doc)));

  const picked: number[] = [];
  const add = (t: number): void => {
    const c = clampT(t);
    if (!picked.some((p) => Math.abs(p - c) < SAMPLE_DEDUPE_SEC)) picked.push(c);
  };

  for (const o of doc.editorial?.overlays ?? []) {
    if (o.endSec > o.startSec) add((o.startSec + o.endSec) / 2);
  }
  for (const s of doc.shots ?? []) {
    add(Math.min(s.startTime + 0.3, Math.max(s.startTime, s.endTime - 1 / 60)));
  }

  // Fill with evenly spaced samples; refine the grid until the target is met or exhausted.
  for (let grid = target; picked.length < target && grid <= target * 8; grid *= 2) {
    for (let i = 0; i < grid && picked.length < target; i += 1) {
      add(((i + 0.5) * duration) / grid);
    }
  }

  return picked.sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// Preflight text-box estimation (per-font average advance tables)
// ---------------------------------------------------------------------------
/** Average glyph advance in em for Latin text per font token (PRD WP-2 step 1). */
export const FONT_ADVANCE_EM: Readonly<Record<FontToken, number>> = {
  "display-grotesk": 0.56,
  "editorial-serif": 0.52,
  "serif-italic": 0.5,
  mono: 0.6,
  rounded: 0.58,
  "condensed-impact": 0.46,
  handwritten: 0.55
};

/** CJK / fullwidth glyph advance (em). */
export const WIDE_GLYPH_ADVANCE_EM = 1.0;

const WIDE_GLYPH_RE =
  /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/u;
const NARROW_GLYPH_RE = /[.,:;'!|ilIj()[\]{}"`]/;

function glyphAdvanceEm(ch: string, baseEm: number, mono: boolean): number {
  if (WIDE_GLYPH_RE.test(ch)) return WIDE_GLYPH_ADVANCE_EM;
  if (mono) return baseEm;
  if (ch === " ") return baseEm * 0.5;
  if (NARROW_GLYPH_RE.test(ch)) return baseEm * 0.55;
  if (/[A-Z0-9MW%@#&]/.test(ch)) return baseEm * 1.12;
  return baseEm;
}

/** Estimated advance width (px) of a single line of text. */
export function estimateLineWidth(text: string, fontToken: FontToken, sizePx: number): number {
  const baseEm = FONT_ADVANCE_EM[fontToken] ?? FONT_ADVANCE_EM["display-grotesk"];
  const mono = fontToken === "mono";
  let em = 0;
  for (const ch of Array.from(text)) em += glyphAdvanceEm(ch, baseEm, mono);
  return em * sizePx;
}

export interface TextBoxEstimate {
  readonly width: number;
  readonly height: number;
  readonly lines: number;
}

export interface EstimateTextBoxOptions {
  /** Wrap width (px). Words longer than the wrap width overflow (and are flagged downstream). */
  readonly maxWidth?: number;
  /** Line height multiple (default 1.25). */
  readonly lineHeight?: number;
}

/**
 * Preflight text box estimate from per-token average advance tables. Monotonic: longer text or a
 * larger size never yields a smaller box (for unwrapped text; wrapped text grows in height).
 */
export function estimateTextBox(
  text: string,
  fontToken: FontToken,
  sizePx: number,
  opts: EstimateTextBoxOptions = {}
): TextBoxEstimate {
  const lineHeightPx = sizePx * (opts.lineHeight ?? 1.25);
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length === 0 || sizePx <= 0) return { width: 0, height: 0, lines: 0 };

  const maxWidth = opts.maxWidth && opts.maxWidth > 0 ? opts.maxWidth : Number.POSITIVE_INFINITY;
  // CJK text without spaces wraps per glyph; Latin wraps per word (an unbreakable word overflows).
  const glyphWrap = !clean.includes(" ") && WIDE_GLYPH_RE.test(clean);
  const tokens = glyphWrap ? Array.from(clean) : clean.split(" ");
  const joiner = glyphWrap ? "" : " ";

  let lines = 0;
  let widest = 0;
  let current = "";
  for (const tok of tokens) {
    const candidate = current.length === 0 ? tok : `${current}${joiner}${tok}`;
    if (current.length > 0 && estimateLineWidth(candidate, fontToken, sizePx) > maxWidth) {
      widest = Math.max(widest, estimateLineWidth(current, fontToken, sizePx));
      lines += 1;
      current = tok;
    } else {
      current = candidate;
    }
  }
  if (current.length > 0) {
    widest = Math.max(widest, estimateLineWidth(current, fontToken, sizePx));
    lines += 1;
  }
  return { width: widest, height: lines * lineHeightPx, lines };
}

// ---------------------------------------------------------------------------
// Preflight layout model — overlay & caption specs → estimated boxes
// ---------------------------------------------------------------------------
interface KindTypeSpec {
  /** Headline px size [landscape, portrait]. */
  readonly headline: readonly [number, number];
  /** Subtext px size [landscape, portrait]. */
  readonly sub: readonly [number, number];
  /** Max text width as a fraction of the safe-zone width [landscape, portrait]. */
  readonly maxWidthFrac: readonly [number, number];
  readonly defaultPosition: NonNullable<ReadcheckOverlayLike["position"]>;
  readonly font: "display" | "body" | "label";
}

const BASE_KIND_TYPE: Readonly<Record<string, KindTypeSpec>> = {
  title: { headline: [82, 64], sub: [32, 28], maxWidthFrac: [0.8, 0.95], defaultPosition: "center", font: "display" },
  chapter: { headline: [42, 38], sub: [24, 24], maxWidthFrac: [0.6, 0.9], defaultPosition: "top-left", font: "display" },
  "lower-third": { headline: [34, 32], sub: [24, 24], maxWidthFrac: [0.5, 0.85], defaultPosition: "bottom-left", font: "display" },
  "date-stamp": { headline: [26, 26], sub: [24, 24], maxWidthFrac: [0.35, 0.7], defaultPosition: "top-left", font: "label" },
  callout: { headline: [44, 42], sub: [24, 24], maxWidthFrac: [0.45, 0.85], defaultPosition: "top-right", font: "display" },
  metric: { headline: [64, 56], sub: [24, 24], maxWidthFrac: [0.35, 0.7], defaultPosition: "top-right", font: "display" },
  "end-card": { headline: [64, 56], sub: [26, 26], maxWidthFrac: [0.9, 0.95], defaultPosition: "top-left", font: "display" },
  stamp: { headline: [56, 48], sub: [24, 24], maxWidthFrac: [0.4, 0.7], defaultPosition: "center", font: "display" },
  quote: { headline: [44, 38], sub: [24, 24], maxWidthFrac: [0.7, 0.9], defaultPosition: "center", font: "body" },
  "window-terminal": { headline: [30, 28], sub: [24, 24], maxWidthFrac: [0.6, 0.9], defaultPosition: "center", font: "label" }
};

const EXPLAINER_DEFAULT_TYPE: KindTypeSpec = {
  headline: [40, 36],
  sub: [24, 24],
  maxWidthFrac: [0.6, 0.9],
  defaultPosition: "center",
  font: "display"
};

const PREFLIGHT_INSET_PX = 24;
const PREFLIGHT_STACK_GAP_PX = 10;
const PREFLIGHT_ENVELOPE_SEC = 0.35;

/** Caption typography & reserved bottom band per aspect (mirrors WordHighlightCaptions). */
function captionSpec(aspect: ReadcheckAspect, shortsSafeArea: boolean): { size: number; wordsPerPage: number; band: number } {
  if (aspect === "9:16") return { size: shortsSafeArea ? 50 : 44, wordsPerPage: 6, band: 190 };
  return { size: 38, wordsPerPage: 12, band: 150 };
}

function overlayAlphaAt(card: ReadcheckOverlayLike, t: number): number {
  if (t < card.startSec || t > card.endSec) return 0;
  const span = Math.max(1e-6, card.endSec - card.startSec);
  const env = Math.min(PREFLIGHT_ENVELOPE_SEC, span / 2);
  return Math.max(0, Math.min(1, (t - card.startSec) / env, (card.endSec - t) / env));
}

export interface PreflightLayoutOptions {
  readonly aspect: ReadcheckAspect;
  readonly shortsSafeArea?: boolean;
  readonly burnCaptions?: boolean;
  readonly wordHighlightCaptions?: boolean;
  readonly typography?: { readonly display: FontToken; readonly body: FontToken; readonly label?: FontToken };
}

/** Estimated overlay boxes (headline + subtext) for one card at time `t`. */
export function estimateOverlayBoxes(
  card: ReadcheckOverlayLike,
  t: number,
  opts: PreflightLayoutOptions
): ReadcheckBox[] {
  const alpha = overlayAlphaAt(card, t);
  if (alpha <= 0) return [];
  const aspect = opts.aspect;
  const portrait = aspect === "9:16";
  const idx = portrait ? 1 : 0;
  const zone = SAFE_ZONES[aspect];
  const { width: W, height: H } = zone;
  const spec = BASE_KIND_TYPE[card.kind] ?? EXPLAINER_DEFAULT_TYPE;
  const typo = opts.typography;
  const fontFor = (slot: KindTypeSpec["font"]): FontToken =>
    slot === "display"
      ? (typo?.display ?? "display-grotesk")
      : slot === "body"
        ? (typo?.body ?? "display-grotesk")
        : (typo?.label ?? "mono");
  const headFont = fontFor(spec.font);
  const subFont = typo?.body ?? "display-grotesk";
  const role = card.kind;

  const nbox = (portrait ? (card.portraitBox ?? card.box) : card.box) ?? null;
  const safeW = zone.safe.x1 - zone.safe.x0 - PREFLIGHT_INSET_PX * 2;
  const maxWidth = nbox ? nbox.w * W : safeW * spec.maxWidthFrac[idx];

  const headText = card.kind === "metric" && card.metricValue ? card.metricValue : card.headline;
  const subText =
    card.kind === "metric" && card.metricValue ? [card.headline, card.subtext].filter(Boolean).join(" · ") : card.subtext;

  const parts: { text: string; role: string; est: TextBoxEstimate }[] = [];
  if (headText && headText.trim()) {
    parts.push({ text: headText, role, est: estimateTextBox(headText, headFont, spec.headline[idx], { maxWidth }) });
  }
  if (subText && subText.trim()) {
    parts.push({ text: subText, role: `${role}-sub`, est: estimateTextBox(subText, subFont, spec.sub[idx], { maxWidth }) });
  }
  if (parts.length === 0) return [];

  const blockW = Math.max(...parts.map((p) => p.est.width));
  const blockH = parts.reduce((h, p) => h + p.est.height, 0) + PREFLIGHT_STACK_GAP_PX * (parts.length - 1);

  let x0: number;
  let y0: number;
  let centered = false;
  if (nbox) {
    x0 = nbox.x * W;
    y0 = nbox.y * H;
  } else {
    const capBand = opts.burnCaptions === false ? 0 : captionSpec(aspect, Boolean(opts.shortsSafeArea)).band;
    const left = zone.safe.x0 + PREFLIGHT_INSET_PX;
    const right = zone.safe.x1 - PREFLIGHT_INSET_PX;
    const top = zone.safe.y0 + PREFLIGHT_INSET_PX;
    const bottom = zone.safe.y1 - PREFLIGHT_INSET_PX - capBand;
    const railRight =
      portrait && opts.shortsSafeArea && zone.shortsRail ? Math.min(right, zone.shortsRail.x0 - PREFLIGHT_INSET_PX) : right;
    const pos = card.position ?? spec.defaultPosition;
    switch (pos) {
      case "top-left":
        x0 = left;
        y0 = top;
        break;
      case "top-right":
        x0 = right - blockW;
        y0 = top;
        break;
      case "bottom-left":
        x0 = left;
        y0 = bottom - blockH;
        break;
      case "bottom-center":
        x0 = (left + railRight) / 2 - blockW / 2;
        y0 = bottom - blockH;
        centered = true;
        break;
      case "center":
      default:
        x0 = W / 2 - blockW / 2;
        y0 = H / 2 - blockH / 2;
        centered = true;
        break;
    }
  }

  const out: ReadcheckBox[] = [];
  let cursorY = y0;
  for (const p of parts) {
    const px0 = centered ? x0 + (blockW - p.est.width) / 2 : x0;
    out.push({
      text: p.text,
      role: p.role,
      source: "overlay",
      x0: px0,
      y0: cursorY,
      x1: px0 + p.est.width,
      y1: cursorY + p.est.height,
      alpha
    });
    cursorY += p.est.height + PREFLIGHT_STACK_GAP_PX;
  }
  return out;
}

/** Estimated burned-caption box for the dialogue line active at `t` (null when none). */
export function estimateCaptionBox(
  doc: ReadcheckDocumentLike,
  t: number,
  opts: PreflightLayoutOptions
): ReadcheckBox | null {
  if (opts.burnCaptions === false) return null;
  const line = (doc.dialogue?.lines ?? []).find((l) => t >= l.startTime && t <= l.endTime);
  if (!line) return null;
  const aspect = opts.aspect;
  const zone = SAFE_ZONES[aspect];
  const cap = captionSpec(aspect, Boolean(opts.shortsSafeArea));

  let text = line.text;
  // Highlighted captions and every caption preset show one page of words at a time.
  if ((opts.wordHighlightCaptions || doc.editorial?.captionPreset) && line.words && line.words.length > 0) {
    let active = line.words.findIndex((w) => t >= w.startTime && t <= w.endTime);
    if (active < 0) {
      active = 0;
      for (let i = line.words.length - 1; i >= 0; i -= 1) {
        if (t >= line.words[i]!.startTime) {
          active = i;
          break;
        }
      }
    }
    const start = Math.floor(active / cap.wordsPerPage) * cap.wordsPerPage;
    text = line.words.slice(start, start + cap.wordsPerPage).map((w) => w.word).join(" ");
  }

  const left = zone.safe.x0 + PREFLIGHT_INSET_PX;
  const right =
    aspect === "9:16" && opts.shortsSafeArea && zone.shortsRail
      ? zone.shortsRail.x0 - PREFLIGHT_INSET_PX
      : zone.safe.x1 - PREFLIGHT_INSET_PX;
  const est = estimateTextBox(text, opts.typography?.display ?? "display-grotesk", cap.size, {
    maxWidth: right - left,
    lineHeight: 1.18
  });
  if (est.lines === 0) return null;
  const cx = (left + right) / 2;
  const y1 = zone.safe.y1 - PREFLIGHT_INSET_PX;
  return {
    text,
    role: "caption",
    source: "caption",
    x0: aspect === "9:16" && opts.shortsSafeArea ? left : cx - est.width / 2,
    y0: y1 - est.height,
    x1: aspect === "9:16" && opts.shortsSafeArea ? left + est.width : cx + est.width / 2,
    y1,
    alpha: 1
  };
}

/** All preflight boxes (overlays + caption) visible at time `t`. */
export function estimatePreflightBoxes(
  doc: ReadcheckDocumentLike,
  t: number,
  opts: PreflightLayoutOptions
): ReadcheckBox[] {
  const boxes: ReadcheckBox[] = [];
  for (const card of doc.editorial?.overlays ?? []) boxes.push(...estimateOverlayBoxes(card, t, opts));
  const cap = estimateCaptionBox(doc, t, opts);
  if (cap) boxes.push(cap);
  return boxes;
}

// ---------------------------------------------------------------------------
// Label-box (3D plate) helpers
// ---------------------------------------------------------------------------
/** Nearest `label-boxes.json` sample within `tolerance` seconds of `t` (null when none). */
export function nearestLabelSample(
  file: LabelBoxesFile,
  t: number,
  tolerance = LABEL_SAMPLE_TOLERANCE_SEC
): { readonly t: number; readonly boxes: readonly ReadcheckBox[] } | null {
  let best: { readonly t: number; readonly boxes: readonly ReadcheckBox[] } | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const s of file.samples ?? []) {
    const d = Math.abs(s.t - t);
    if (d <= tolerance && d < bestDist) {
      best = s;
      bestDist = d;
    }
  }
  return best;
}

/** Rescales label boxes from the plate's pixel space into a target frame (e.g. 1280x720 → 1920x1080). */
export function rescaleLabelBoxes(
  boxes: readonly ReadcheckBox[],
  from: { readonly width: number; readonly height: number },
  to: { readonly width: number; readonly height: number }
): ReadcheckBox[] {
  const sx = from.width > 0 ? to.width / from.width : 1;
  const sy = from.height > 0 ? to.height / from.height : 1;
  return boxes.map((b) => ({
    ...b,
    source: "label3d" as const,
    x0: b.x0 * sx,
    y0: b.y0 * sy,
    x1: b.x1 * sx,
    y1: b.y1 * sy,
    ...(b.lines ? { lines: b.lines.map((l) => ({ y0: l.y0 * sy, y1: l.y1 * sy })) } : {})
  }));
}

/** Runtime shape guard for parsed `label-boxes.json`. */
export function isLabelBoxesFile(value: unknown): value is LabelBoxesFile {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<LabelBoxesFile>;
  return (
    v.schema === "aura3d.label-boxes/1.0" &&
    (v.aspect === "16:9" || v.aspect === "9:16") &&
    typeof v.width === "number" &&
    typeof v.height === "number" &&
    Array.isArray(v.samples)
  );
}

// ---------------------------------------------------------------------------
// Report assembly
// ---------------------------------------------------------------------------
export function buildAspectResult(
  issues: readonly ReadcheckIssue[],
  boxCount: number,
  extra: Omit<ReadcheckAspectResult, "passed" | "issues" | "boxCount"> = {}
): ReadcheckAspectResult {
  return { passed: issues.length === 0, issues, boxCount, ...extra };
}

export function buildReadcheckReport(
  mode: ReadcheckReport["mode"],
  samplesPerAspect: number,
  aspects: Partial<Record<ReadcheckAspect, ReadcheckAspectResult>>,
  doc?: ReadcheckFingerprintInput | null
): ReadcheckReport {
  const entries = Object.values(aspects).filter((a): a is ReadcheckAspectResult => Boolean(a));
  return {
    schema: "aura3d.readcheck/1.0",
    mode,
    passed: entries.length > 0 && entries.every((a) => a.passed),
    samplesPerAspect,
    aspects,
    ...(doc?.id ? { episodeId: doc.id } : {}),
    ...(doc ? { textFingerprint: textFingerprint(doc) } : {})
  };
}
