/**
 * Pure (React-free) logic for the Explainer Overlay Kit: kind/data contract,
 * seeded RNG, safe-zone box layout, chart math, graph layout and sketch paths.
 * Everything here is a deterministic function of its inputs.
 */
import type {
  EditorialOverlayCard,
  ExplainerOverlayKind,
  NormalizedBox,
  OverlayCardPosition,
  OverlayDataPayload,
} from "../../types";
import { EXPLAINER_OVERLAY_KINDS } from "../../types";

export type OverlayDataType = OverlayDataPayload["type"];

/**
 * Kind → accepted `data.type` values. Mirrors `EXPLAINER_KIND_DATA_TYPES` in
 * `src/episode-document.ts` (editorial typechecks standalone, so it cannot import it;
 * `tests/explainer-overlays.test.ts` asserts the two tables stay identical).
 * An empty list means the kind renders from `headline`/`subtext` only.
 */
export const EXPLAINER_KIND_DATA_TYPES: Readonly<Record<ExplainerOverlayKind, readonly OverlayDataType[]>> = {
  "line-chart": ["series", "multi-series"],
  "bar-chart": ["series", "multi-series"],
  "bar-race": ["multi-series"],
  donut: ["segments"],
  counter: ["counter"],
  "compare-split": ["compare"],
  "map-route": ["geo"],
  "map-pin": ["geo"],
  flow: ["graph"],
  "iso-stack": ["layers"],
  timeline: ["events"],
  highlighter: [],
  stamp: [],
  strike: ["compare"],
  quote: ["lines"],
  receipt: ["lines", "segments"],
  "window-terminal": ["lines"],
  "sketch-circle": [],
  "red-yarn": ["graph"],
  polaroid: ["image"],
  "halftone-panel": ["image"],
};

const EXPLAINER_KIND_SET: ReadonlySet<string> = new Set<string>(EXPLAINER_OVERLAY_KINDS);

export function isExplainerOverlayKind(kind: string): kind is ExplainerOverlayKind {
  return EXPLAINER_KIND_SET.has(kind);
}

/** True when `kind` accepts a payload of `dataType` (`undefined` = no payload, always accepted). */
export function explainerKindAcceptsData(kind: ExplainerOverlayKind, dataType: OverlayDataType | undefined): boolean {
  if (dataType === undefined) return true;
  const allowed = EXPLAINER_KIND_DATA_TYPES[kind];
  return Boolean(allowed) && allowed.includes(dataType);
}

// ---------------------------------------------------------------------------
// Seeded RNG
// ---------------------------------------------------------------------------

/** 32-bit FNV-1a hash of a string. */
export function hashString(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rngForCard(cardId: string, salt = ""): () => number {
  return mulberry32(hashString(`${cardId}${salt}`));
}

// ---------------------------------------------------------------------------
// Safe zones & box layout
// ---------------------------------------------------------------------------

export interface PixelBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface SafeZone {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** Readcheck safe zones (PRD Decision 6) at reference sizes 1920×1080 and 1080×1920. */
export const SAFE_ZONE_16X9: SafeZone = { x0: 96, y0: 72, x1: 1824, y1: 988 };
export const SAFE_ZONE_9X16: SafeZone = { x0: 72, y0: 140, x1: 1008, y1: 1700 };
/** Shorts right-rail exclusion: x > 948 for y in 1100–1700 (9:16 reference px). */
export const SHORTS_RAIL = { x: 948, y0: 1100, y1: 1700 } as const;

export function safeZoneFor(width: number, height: number): SafeZone {
  const portrait = height > width;
  const ref = portrait ? SAFE_ZONE_9X16 : SAFE_ZONE_16X9;
  const sx = width / (portrait ? 1080 : 1920);
  const sy = height / (portrait ? 1920 : 1080);
  return { x0: ref.x0 * sx, y0: ref.y0 * sy, x1: ref.x1 * sx, y1: ref.y1 * sy };
}

interface DefaultBoxes {
  readonly landscape: NormalizedBox;
  readonly portrait: NormalizedBox;
  readonly position: OverlayCardPosition;
}

const B = (x: number, y: number, w: number, h: number): NormalizedBox => ({ x, y, w, h });

/** Default per-kind layouts. Portrait stacks into the upper-middle band, clear of captions. */
export const EXPLAINER_DEFAULT_BOXES: Readonly<Record<ExplainerOverlayKind, DefaultBoxes>> = {
  "line-chart": { landscape: B(0.06, 0.12, 0.5, 0.62), portrait: B(0.07, 0.16, 0.8, 0.36), position: "top-left" },
  "bar-chart": { landscape: B(0.06, 0.12, 0.5, 0.62), portrait: B(0.07, 0.16, 0.8, 0.4), position: "top-left" },
  "bar-race": { landscape: B(0.06, 0.12, 0.52, 0.66), portrait: B(0.07, 0.16, 0.8, 0.42), position: "top-left" },
  donut: { landscape: B(0.06, 0.14, 0.4, 0.62), portrait: B(0.07, 0.16, 0.8, 0.4), position: "top-left" },
  counter: { landscape: B(0.06, 0.12, 0.36, 0.26), portrait: B(0.07, 0.16, 0.8, 0.16), position: "top-left" },
  "compare-split": { landscape: B(0.06, 0.16, 0.88, 0.5), portrait: B(0.07, 0.16, 0.8, 0.44), position: "center" },
  "map-route": { landscape: B(0.05, 0.08, 0.6, 0.74), portrait: B(0.07, 0.14, 0.8, 0.4), position: "top-left" },
  "map-pin": { landscape: B(0.05, 0.08, 0.6, 0.74), portrait: B(0.07, 0.14, 0.8, 0.4), position: "top-left" },
  flow: { landscape: B(0.06, 0.12, 0.62, 0.62), portrait: B(0.07, 0.16, 0.8, 0.46), position: "top-left" },
  "iso-stack": { landscape: B(0.06, 0.1, 0.38, 0.72), portrait: B(0.1, 0.16, 0.74, 0.44), position: "top-left" },
  timeline: { landscape: B(0.06, 0.6, 0.88, 0.28), portrait: B(0.07, 0.16, 0.8, 0.46), position: "bottom-left" },
  highlighter: { landscape: B(0.06, 0.12, 0.6, 0.2), portrait: B(0.07, 0.18, 0.8, 0.16), position: "top-left" },
  stamp: { landscape: B(0.62, 0.14, 0.3, 0.24), portrait: B(0.18, 0.3, 0.64, 0.14), position: "top-right" },
  strike: { landscape: B(0.06, 0.12, 0.6, 0.26), portrait: B(0.07, 0.18, 0.8, 0.2), position: "top-left" },
  quote: { landscape: B(0.1, 0.16, 0.64, 0.46), portrait: B(0.07, 0.18, 0.8, 0.34), position: "top-left" },
  receipt: { landscape: B(0.68, 0.08, 0.26, 0.78), portrait: B(0.16, 0.14, 0.66, 0.5), position: "top-right" },
  "window-terminal": { landscape: B(0.06, 0.12, 0.56, 0.56), portrait: B(0.06, 0.16, 0.82, 0.36), position: "top-left" },
  "sketch-circle": { landscape: B(0.36, 0.28, 0.28, 0.4), portrait: B(0.2, 0.3, 0.6, 0.24), position: "center" },
  "red-yarn": { landscape: B(0.06, 0.12, 0.86, 0.62), portrait: B(0.07, 0.16, 0.8, 0.48), position: "top-left" },
  polaroid: { landscape: B(0.64, 0.12, 0.28, 0.58), portrait: B(0.18, 0.16, 0.62, 0.42), position: "top-right" },
  "halftone-panel": { landscape: B(0.56, 0.1, 0.38, 0.64), portrait: B(0.07, 0.16, 0.8, 0.42), position: "top-right" },
};

function anchorBox(size: { w: number; h: number }, position: OverlayCardPosition, zone: SafeZone): PixelBox {
  const { w, h } = size;
  switch (position) {
    case "top-right":
      return { x: zone.x1 - w, y: zone.y0, w, h };
    case "bottom-left":
      return { x: zone.x0, y: zone.y1 - h, w, h };
    case "bottom-center":
      return { x: (zone.x0 + zone.x1 - w) / 2, y: zone.y1 - h, w, h };
    case "center":
      return { x: (zone.x0 + zone.x1 - w) / 2, y: (zone.y0 + zone.y1 - h) / 2, w, h };
    case "top-left":
    default:
      return { x: zone.x0, y: zone.y0, w, h };
  }
}

/**
 * Explainer cards lay out inside the readcheck safe zone minus an inset: `BRAND_BAND` at the top
 * keeps them clear of the channel brand bug (top-left in 9:16, top-right in 16:9; it measured
 * y 140–180 / 66–96), and `EDGE_INSET` absorbs glyph overhang and entrance transforms that put
 * text 1 px past the box edge on real renders.
 */
export const BRAND_BAND_PX = { portrait: 64, landscape: 40 } as const;
export const EDGE_INSET_PX = 8;

export function cardZoneFor(width: number, height: number): SafeZone {
  const zone = safeZoneFor(width, height);
  const portrait = height > width;
  const k = Math.min(width, height) / 1080;
  const inset = EDGE_INSET_PX * k;
  const band = (portrait ? BRAND_BAND_PX.portrait : BRAND_BAND_PX.landscape) * k;
  return { x0: zone.x0 + inset, y0: zone.y0 + band, x1: zone.x1 - inset, y1: zone.y1 - inset };
}

/** Clamps a pixel box into the card zone (and the Shorts right rail when requested). */
export function clampBoxToSafeZone(box: PixelBox, width: number, height: number, shortsSafeArea: boolean): PixelBox {
  const zone = cardZoneFor(width, height);
  const portrait = height > width;
  const w = Math.min(box.w, zone.x1 - zone.x0);
  const h = Math.min(box.h, zone.y1 - zone.y0);
  const y = Math.max(zone.y0, Math.min(zone.y1 - h, box.y));
  let x1 = zone.x1;
  if (portrait && shortsSafeArea) {
    const sy = height / 1920;
    if (y + h > SHORTS_RAIL.y0 * sy) x1 = Math.min(x1, SHORTS_RAIL.x * (width / 1080));
  }
  const wClamped = Math.min(w, x1 - zone.x0);
  const x = Math.max(zone.x0, Math.min(x1 - wClamped, box.x));
  return { x, y, w: wClamped, h };
}

/**
 * Resolves the on-frame pixel box for an explainer card:
 * `portraitBox` (9:16) / `box` (normalized) override → else per-kind default,
 * re-anchored by `card.position` when set → always clamped into the safe zone.
 */
export function resolveOverlayBox(
  card: Pick<EditorialOverlayCard, "box" | "portraitBox" | "position">,
  kind: ExplainerOverlayKind,
  width: number,
  height: number,
  shortsSafeArea: boolean
): PixelBox {
  const portrait = height > width;
  const override = portrait ? (card.portraitBox ?? card.box) : card.box;
  if (override) {
    return clampBoxToSafeZone(
      { x: override.x * width, y: override.y * height, w: override.w * width, h: override.h * height },
      width,
      height,
      shortsSafeArea
    );
  }
  const defaults = EXPLAINER_DEFAULT_BOXES[kind];
  const norm = portrait ? defaults.portrait : defaults.landscape;
  const px: PixelBox = { x: norm.x * width, y: norm.y * height, w: norm.w * width, h: norm.h * height };
  const placed = card.position ? anchorBox(px, card.position, cardZoneFor(width, height)) : px;
  return clampBoxToSafeZone(placed, width, height, shortsSafeArea);
}

// ---------------------------------------------------------------------------
// Number formatting & axis ticks
// ---------------------------------------------------------------------------

/** Deterministic, locale-independent number formatting with thousands separators. */
export function formatNumber(value: number, decimals = 0): string {
  if (!Number.isFinite(value)) return "0";
  const d = Math.max(0, Math.min(6, Math.floor(decimals)));
  const fixed = Math.abs(value).toFixed(d);
  const [intPart, frac] = fixed.split(".");
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const negative = value < 0 && Number(fixed) !== 0;
  return `${negative ? "-" : ""}${grouped}${frac ? `.${frac}` : ""}`;
}

export function formatCounterValue(
  value: number,
  opts: { readonly prefix?: string; readonly suffix?: string; readonly decimals?: number } = {}
): string {
  return `${opts.prefix ?? ""}${formatNumber(value, opts.decimals ?? 0)}${opts.suffix ?? ""}`;
}

/** Counter value at eased progress p ∈ [0,1]; snaps exactly to `to` at p = 1. */
export function counterValueAt(from: number, to: number, p: number): number {
  const c = Math.max(0, Math.min(1, p));
  return c >= 1 ? to : from + (to - from) * c;
}

function niceNum(range: number, round: boolean): number {
  if (range <= 0 || !Number.isFinite(range)) return 1;
  const exp = Math.floor(Math.log10(range));
  const f = range / 10 ** exp;
  let nf: number;
  if (round) nf = f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10;
  else nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nf * 10 ** exp;
}

export interface NiceTicks {
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly ticks: readonly number[];
}

/** Heckbert "nice numbers" axis ticks covering [min, max]. */
export function niceTicks(min: number, max: number, targetCount = 5): NiceTicks {
  let lo = Number.isFinite(min) ? min : 0;
  let hi = Number.isFinite(max) ? max : 1;
  if (hi < lo) [lo, hi] = [hi, lo];
  if (hi === lo) {
    hi = lo === 0 ? 1 : lo + Math.abs(lo) * 0.5;
    lo = lo === 0 ? 0 : lo - Math.abs(lo) * 0.5;
  }
  const range = niceNum(hi - lo, false);
  const step = niceNum(range / Math.max(1, targetCount - 1), true);
  const niceMin = Math.floor(lo / step) * step;
  const niceMax = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  for (let v = niceMin; v <= niceMax + step * 0.5; v += step) {
    ticks.push(Number(v.toFixed(decimals)));
  }
  return { min: niceMin, max: niceMax, step, ticks };
}

/** Compact axis label (1.2k, 3.4M) for tick values. */
export function formatTick(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${formatNumber(value / 1e9, abs % 1e9 === 0 ? 0 : 1)}B`;
  if (abs >= 1e6) return `${formatNumber(value / 1e6, abs % 1e6 === 0 ? 0 : 1)}M`;
  if (abs >= 1e4) return `${formatNumber(value / 1e3, abs % 1e3 === 0 ? 0 : 1)}k`;
  const decimals = Number.isInteger(value) ? 0 : Math.min(2, String(value).split(".")[1]?.length ?? 0);
  return formatNumber(value, decimals);
}

// ---------------------------------------------------------------------------
// Series helpers
// ---------------------------------------------------------------------------

export interface LabeledValue {
  readonly label: string;
  readonly value: number;
  readonly highlight: boolean;
}

/** Keeps the top `max - 1` values (original order) and folds the rest into "Others" when over `max`. */
export function capSeries(
  labels: readonly string[],
  values: readonly number[],
  max = 12,
  highlightIndex?: number
): LabeledValue[] {
  const n = Math.min(labels.length, values.length);
  const items = Array.from({ length: n }, (_, i) => ({
    label: labels[i],
    value: Number.isFinite(values[i]) ? values[i] : 0,
    highlight: i === highlightIndex,
    index: i,
  }));
  if (items.length <= max) return items.map(({ label, value, highlight }) => ({ label, value, highlight }));
  const keep = new Set(
    [...items]
      .sort((a, b) => b.value - a.value || a.index - b.index)
      .slice(0, max - 1)
      .map((it) => it.index)
  );
  const kept = items.filter((it) => keep.has(it.index));
  const rest = items.filter((it) => !keep.has(it.index));
  return [
    ...kept.map(({ label, value, highlight }) => ({ label, value, highlight })),
    { label: "Others", value: rest.reduce((s, it) => s + it.value, 0), highlight: false },
  ];
}

export interface BarRaceEntry {
  readonly name: string;
  readonly value: number;
  /** Continuous rank (0 = leader); integer at keyframes, smoothly interpolated between them. */
  readonly rank: number;
  readonly seriesIndex: number;
  readonly color?: string;
}

function ranksAtStep(series: readonly { readonly values: readonly number[] }[], step: number): number[] {
  const order = series
    .map((s, i) => ({ i, v: Number.isFinite(s.values[step]) ? s.values[step] : 0 }))
    .sort((a, b) => b.v - a.v || a.i - b.i);
  const ranks = new Array<number>(series.length);
  order.forEach((o, rank) => {
    ranks[o.i] = rank;
  });
  return ranks;
}

/**
 * Bar race state at continuous step position `u` ∈ [0, steps-1].
 * Values lerp linearly; ranks lerp with smoothstep between the two neighbouring
 * keyframe orderings (ties broken by series index), so bars never jump.
 * Result is sorted by rank ascending.
 */
export function barRaceFrame(
  series: readonly { readonly name: string; readonly values: readonly number[]; readonly color?: string }[],
  steps: number,
  u: number
): BarRaceEntry[] {
  if (series.length === 0 || steps <= 0) return [];
  const maxU = Math.max(0, steps - 1);
  const cu = Math.max(0, Math.min(maxU, Number.isFinite(u) ? u : 0));
  const i0 = Math.floor(cu);
  const i1 = Math.min(maxU, i0 + 1);
  const f = cu - i0;
  const sf = f * f * (3 - 2 * f);
  const r0 = ranksAtStep(series, i0);
  const r1 = ranksAtStep(series, i1);
  return series
    .map((s, i) => {
      const a = Number.isFinite(s.values[i0]) ? s.values[i0] : 0;
      const b = Number.isFinite(s.values[i1]) ? s.values[i1] : a;
      return {
        name: s.name,
        value: a + (b - a) * f,
        rank: r0[i] + (r1[i] - r0[i]) * sf,
        seriesIndex: i,
        ...(s.color ? { color: s.color } : {}),
      };
    })
    .sort((x, y) => x.rank - y.rank || x.seriesIndex - y.seriesIndex);
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

export interface Pt {
  readonly x: number;
  readonly y: number;
}

export function polylineLength(points: readonly Pt[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return total;
}

/** Point at arc-length fraction `p` along a polyline. */
export function pointAlong(points: readonly Pt[], p: number): Pt {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return points[0];
  const target = polylineLength(points) * Math.max(0, Math.min(1, p));
  let acc = 0;
  for (let i = 1; i < points.length; i += 1) {
    const seg = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    if (acc + seg >= target) {
      const f = seg > 0 ? (target - acc) / seg : 0;
      return {
        x: points[i - 1].x + (points[i].x - points[i - 1].x) * f,
        y: points[i - 1].y + (points[i].y - points[i - 1].y) * f,
      };
    }
    acc += seg;
  }
  return points[points.length - 1];
}

export function pointsToPath(points: readonly Pt[], close = false): string {
  if (points.length === 0) return "";
  const body = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("");
  return close ? `${body}Z` : body;
}

/** SVG arc path for a donut segment (angles in radians, 0 = 12 o'clock, clockwise). */
export function donutArcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const span = Math.max(0, Math.min(Math.PI * 2 - 1e-4, a1 - a0));
  const s = { x: cx + Math.sin(a0) * r, y: cy - Math.cos(a0) * r };
  const e = { x: cx + Math.sin(a0 + span) * r, y: cy - Math.cos(a0 + span) * r };
  const large = span > Math.PI ? 1 : 0;
  return `M${s.x.toFixed(2)} ${s.y.toFixed(2)}A${r} ${r} 0 ${large} 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
}

/** Cumulative segment angles for a donut at reveal progress p. */
export function donutSegments(
  segments: readonly { readonly value: number }[],
  p: number
): { readonly a0: number; readonly a1: number; readonly share: number }[] {
  const total = segments.reduce((s, seg) => s + Math.max(0, seg.value), 0);
  if (total <= 0) return segments.map(() => ({ a0: 0, a1: 0, share: 0 }));
  const sweep = Math.PI * 2 * Math.max(0, Math.min(1, p));
  let acc = 0;
  return segments.map((seg) => {
    const share = Math.max(0, seg.value) / total;
    const a0 = acc * Math.PI * 2;
    acc += share;
    const a1 = Math.min(acc * Math.PI * 2, sweep);
    return { a0, a1: Math.max(a0, a1), share };
  });
}

export interface FlowNodeLayout {
  readonly id: string;
  readonly label: string;
  readonly layer: number;
  readonly order: number;
  /** Normalized center in [0,1]². */
  readonly x: number;
  readonly y: number;
}

/**
 * Longest-path layering for a (possibly cyclic) graph, capped at `maxNodes`.
 * Layer of a node = longest edge path from any source; cycles are bounded by
 * relaxing at most `n` rounds. Nodes keep input order within a layer.
 */
export function layoutFlowGraph(
  nodes: readonly { readonly id: string; readonly label: string }[],
  edges: readonly { readonly from: string; readonly to: string }[],
  vertical = false,
  maxNodes = 12
): FlowNodeLayout[] {
  const kept = nodes.slice(0, maxNodes);
  const ids = new Set(kept.map((n) => n.id));
  const valid = edges.filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to);
  const layer = new Map<string, number>(kept.map((n) => [n.id, 0]));
  for (let round = 0; round < kept.length; round += 1) {
    let changed = false;
    for (const e of valid) {
      const next = (layer.get(e.from) ?? 0) + 1;
      if (next > (layer.get(e.to) ?? 0) && next < kept.length) {
        layer.set(e.to, next);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const layerCount = Math.max(1, ...Array.from(layer.values()).map((l) => l + 1));
  const perLayer = new Map<number, string[]>();
  for (const n of kept) {
    const l = layer.get(n.id) ?? 0;
    perLayer.set(l, [...(perLayer.get(l) ?? []), n.id]);
  }
  return kept.map((n) => {
    const l = layer.get(n.id) ?? 0;
    const siblings = perLayer.get(l) ?? [n.id];
    const order = siblings.indexOf(n.id);
    const along = (l + 0.5) / layerCount;
    const across = (order + 0.5) / siblings.length;
    return { id: n.id, label: n.label, layer: l, order, x: vertical ? across : along, y: vertical ? along : across };
  });
}

/**
 * Seeded hand-drawn ellipse points: smooth radial wobble from a few seeded
 * harmonics plus a slight 6% overshoot past the start like a real pen stroke.
 */
export function sketchEllipsePoints(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  seed: number,
  steps = 56,
  wobble = 0.04
): Pt[] {
  const rng = mulberry32(seed);
  const harmonics = [2, 3, 5].map((k) => ({ k, amp: (0.4 + rng() * 0.6) * wobble, phase: rng() * Math.PI * 2 }));
  const startAngle = rng() * Math.PI * 2;
  const out: Pt[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const a = startAngle + (i / steps) * Math.PI * 2 * 1.06;
    const r = 1 + harmonics.reduce((s, h) => s + h.amp * Math.sin(h.k * a + h.phase), 0) + (i / steps) * wobble * 0.8;
    out.push({ x: cx + Math.cos(a) * rx * r, y: cy + Math.sin(a) * ry * r });
  }
  return out;
}

/** Sagging string (quadratic approximation of a catenary) drawn to progress p. */
export function yarnPath(a: Pt, b: Pt, sag: number, p: number): { readonly d: string; readonly head: Pt } {
  const c = Math.max(0, Math.min(1, p));
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + sag };
  const at = (u: number): Pt => {
    const inv = 1 - u;
    return {
      x: inv * inv * a.x + 2 * inv * u * mid.x + u * u * b.x,
      y: inv * inv * a.y + 2 * inv * u * mid.y + u * u * b.y,
    };
  };
  const steps = 32;
  const pts: Pt[] = [];
  for (let i = 0; i <= steps; i += 1) pts.push(at((i / steps) * c));
  return { d: pointsToPath(pts), head: at(c) };
}

/** Characters visible for a typewriter at `cps` chars/second after `elapsedSec`. */
export function typewriterVisibleChars(elapsedSec: number, cps = 28): number {
  if (!Number.isFinite(elapsedSec) || elapsedSec <= 0) return 0;
  return Math.floor(elapsedSec * cps + 1e-9);
}

/** Parses a trailing amount in a receipt line ("Coffee ...... $4.50" → 4.5). */
export function parseReceiptAmount(line: string): number | null {
  const m = /(-?)[$€£¥]?\s*(\d[\d,]*(?:\.\d+)?)\s*$/.exec(line.trim());
  if (!m) return null;
  const v = Number(m[2].replace(/,/g, ""));
  return Number.isFinite(v) ? (m[1] ? -v : v) : null;
}
