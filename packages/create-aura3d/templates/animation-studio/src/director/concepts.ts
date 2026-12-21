/**
 * concepts.ts — rule-based concept classifier for the ExplainerMotion Director (WP-9).
 *
 * `classifyBeat(text)` maps one narration beat to a `ConceptKind` with a deterministic lexicon.
 * `CONCEPT_TO_VISUAL` lists the default overlay and 3D explainer kinds for each concept, in
 * preference order; the storyboard intersects them with the active style pack's preferences.
 * `extractOverlayData` builds `OverlayDataPayload`s that satisfy `EXPLAINER_KIND_DATA_TYPES`.
 */
import {
  EXPLAINER_KIND_DATA_TYPES,
  type BaseOverlayKind,
  type Explainer3DKind,
  type ExplainerOverlayKind,
  type OverlayDataPayload
} from "../episode-document";

/**
 * Concept classes. The 11 PRD concepts plus `statement`, the fallback for beats with no
 * measurable signal (narration that is best served by a camera move and a highlight).
 */
export type ConceptKind =
  | "trend"
  | "market"
  | "compare"
  | "geo"
  | "layers"
  | "software"
  | "probability"
  | "scale"
  | "cause-effect"
  | "timeline"
  | "quote"
  | "statement";

export const CONCEPT_KINDS: readonly ConceptKind[] = [
  "trend", "market", "compare", "geo", "layers", "software", "probability", "scale", "cause-effect", "timeline", "quote", "statement"
];

export type DirectorOverlayKind = ExplainerOverlayKind | BaseOverlayKind;

export interface ConceptVisuals {
  readonly overlays: readonly DirectorOverlayKind[];
  readonly explainer3d: readonly Explainer3DKind[];
}

/** Default visual vocabulary per concept (preference order). */
export const CONCEPT_TO_VISUAL: Readonly<Record<ConceptKind, ConceptVisuals>> = {
  trend: { overlays: ["line-chart", "bar-chart", "counter", "metric"], explainer3d: ["data-columns"] },
  market: { overlays: ["counter", "receipt", "bar-chart", "metric", "stamp"], explainer3d: ["data-columns", "monument-type"] },
  compare: { overlays: ["compare-split", "bar-chart", "strike"], explainer3d: ["scale-stack"] },
  geo: { overlays: ["map-pin", "map-route"], explainer3d: ["globe-arcs", "terrain-route"] },
  layers: { overlays: ["iso-stack", "callout"], explainer3d: ["exploded-view", "cutaway", "label-leaders"] },
  software: { overlays: ["window-terminal", "flow"], explainer3d: ["label-leaders"] },
  probability: { overlays: ["donut", "counter"], explainer3d: [] },
  scale: { overlays: ["counter", "compare-split", "bar-chart"], explainer3d: ["scale-stack", "monument-type"] },
  "cause-effect": { overlays: ["flow", "red-yarn"], explainer3d: ["chain-reaction"] },
  timeline: { overlays: ["timeline", "date-stamp"], explainer3d: [] },
  quote: { overlays: ["quote", "highlighter"], explainer3d: ["monument-type"] },
  statement: { overlays: ["highlighter", "callout", "sketch-circle"], explainer3d: ["label-leaders"] }
};

// ---------------------------------------------------------------------------
// Places (country centroids + a few major cities), lon/lat degrees.
// ---------------------------------------------------------------------------
export interface Place {
  readonly id: string;
  readonly name: string;
  readonly lon: number;
  readonly lat: number;
  readonly kind: "country" | "city";
  readonly aliases?: readonly string[];
}

const C = (name: string, lon: number, lat: number, aliases?: string[]): Place => ({
  id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  name,
  lon,
  lat,
  kind: "country",
  ...(aliases ? { aliases } : {})
});
const CITY = (name: string, lon: number, lat: number, aliases?: string[]): Place => ({ ...C(name, lon, lat, aliases), kind: "city" });

/** ~60 major countries (approximate centroids) and ~30 major cities. */
export const PLACES: readonly Place[] = [
  C("United States", -98.6, 39.8, ["US", "USA", "U.S.", "America", "United States of America"]),
  C("Canada", -106.3, 56.1), C("Mexico", -102.6, 23.6), C("Brazil", -51.9, -14.2), C("Argentina", -63.6, -38.4),
  C("Chile", -71.5, -35.7), C("Colombia", -74.3, 4.6), C("Peru", -75.0, -9.2), C("Venezuela", -66.6, 6.4), C("Cuba", -77.8, 21.5),
  C("United Kingdom", -3.4, 55.4, ["UK", "U.K.", "Britain", "Great Britain", "England"]), C("Ireland", -8.2, 53.4),
  C("France", 2.2, 46.2), C("Germany", 10.5, 51.2), C("Spain", -3.7, 40.5), C("Portugal", -8.2, 39.4), C("Italy", 12.6, 41.9),
  C("Netherlands", 5.3, 52.1, ["Holland"]), C("Belgium", 4.5, 50.5), C("Switzerland", 8.2, 46.8), C("Austria", 14.6, 47.5),
  C("Poland", 19.1, 51.9), C("Sweden", 18.6, 60.1), C("Norway", 8.5, 60.5), C("Finland", 25.7, 61.9), C("Denmark", 9.5, 56.3),
  C("Greece", 21.8, 39.1), C("Ukraine", 31.2, 48.4), C("Russia", 105.3, 61.5, ["Russian Federation"]), C("Turkey", 35.2, 39.0, ["Türkiye"]),
  C("Egypt", 30.8, 26.8), C("Nigeria", 8.7, 9.1), C("South Africa", 22.9, -30.6), C("Kenya", 37.9, -0.02), C("Ethiopia", 40.5, 9.1),
  C("Morocco", -7.1, 31.8), C("Algeria", 1.7, 28.0), C("Saudi Arabia", 45.1, 23.9), C("Iran", 53.7, 32.4), C("Iraq", 43.7, 33.2),
  C("Israel", 34.9, 31.0), C("United Arab Emirates", 53.8, 23.4, ["UAE"]), C("Qatar", 51.2, 25.4), C("Pakistan", 69.3, 30.4),
  C("India", 78.96, 20.6), C("Bangladesh", 90.4, 23.7), C("China", 104.2, 35.9), C("Japan", 138.3, 36.2), C("South Korea", 127.8, 35.9, ["Korea"]),
  C("North Korea", 127.5, 40.3), C("Taiwan", 121.0, 23.7), C("Vietnam", 108.3, 14.1), C("Thailand", 101.0, 15.9), C("Malaysia", 101.98, 4.2),
  C("Singapore", 103.8, 1.35), C("Indonesia", 113.9, -0.8), C("Philippines", 121.8, 12.9), C("Australia", 133.8, -25.3),
  C("New Zealand", 174.9, -40.9), C("Kazakhstan", 66.9, 48.0), C("Mongolia", 103.8, 46.9), C("Afghanistan", 67.7, 33.9),
  CITY("Vancouver", -123.12, 49.28), CITY("Toronto", -79.38, 43.65), CITY("Montreal", -73.57, 45.5), CITY("New York", -74.0, 40.71, ["New York City", "NYC"]),
  CITY("Los Angeles", -118.24, 34.05), CITY("San Francisco", -122.42, 37.77), CITY("Seattle", -122.33, 47.61), CITY("Chicago", -87.63, 41.88),
  CITY("Miami", -80.19, 25.76), CITY("Mexico City", -99.13, 19.43), CITY("London", -0.13, 51.51), CITY("Paris", 2.35, 48.86),
  CITY("Berlin", 13.4, 52.52), CITY("Madrid", -3.7, 40.42), CITY("Rome", 12.5, 41.9), CITY("Amsterdam", 4.9, 52.37), CITY("Moscow", 37.62, 55.76),
  CITY("Istanbul", 28.98, 41.01), CITY("Dubai", 55.27, 25.2), CITY("Mumbai", 72.88, 19.08), CITY("Delhi", 77.21, 28.61, ["New Delhi"]),
  CITY("Beijing", 116.4, 39.9), CITY("Shanghai", 121.47, 31.23), CITY("Hong Kong", 114.17, 22.32), CITY("Tokyo", 139.69, 35.69),
  CITY("Seoul", 126.98, 37.57), CITY("Sydney", 151.21, -33.87), CITY("Melbourne", 144.96, -37.81), CITY("Cairo", 31.24, 30.04),
  CITY("Lagos", 3.38, 6.52), CITY("Sao Paulo", -46.63, -23.55, ["São Paulo"]), CITY("Buenos Aires", -58.38, -34.6)
];

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const PLACE_PATTERNS: readonly { place: Place; re: RegExp }[] = PLACES.flatMap((place) =>
  [place.name, ...(place.aliases ?? [])].map((name) => ({
    place,
    // Word-bounded, case-sensitive for short all-caps aliases (US, UK) to avoid "us" matches.
    re: new RegExp(`(^|[^A-Za-z])${escapeRe(name)}(?![A-Za-z])`, /^[A-Z.]+$/.test(name) ? "" : "i")
  }))
).sort((a, b) => b.place.name.length - a.place.name.length);

/** Places named in `text`, in order of first appearance, de-duplicated. */
export function findPlaces(source: string): Place[] {
  // "North America" is a continent, not the United States. Blank it, keeping indices.
  const text = source.replace(/\b(?:North|South|Latin|Central)\s+America\b/gi, (m) => "_".repeat(m.length));
  const hits: { place: Place; index: number }[] = [];
  const consumed: [number, number][] = [];
  for (const { place, re } of PLACE_PATTERNS) {
    const m = re.exec(text);
    if (!m) continue;
    const start = m.index + m[1]!.length;
    const end = start + m[0].length - m[1]!.length;
    // Skip "Mexico" inside an already-matched "Mexico City", etc.
    if (consumed.some(([s, e]) => start >= s && end <= e)) continue;
    if (hits.some((h) => h.place.id === place.id)) continue;
    consumed.push([start, end]);
    hits.push({ place, index: start });
  }
  return hits.sort((a, b) => a.index - b.index).map((h) => h.place);
}

// ---------------------------------------------------------------------------
// Number extraction
// ---------------------------------------------------------------------------
export interface ExtractedNumber {
  readonly raw: string;
  readonly value: number;
  readonly prefix?: string;
  readonly suffix?: string;
  readonly decimals: number;
  readonly isYear: boolean;
  readonly index: number;
}

const MULTIPLIERS: Record<string, number> = { thousand: 1e3, k: 1e3, million: 1e6, m: 1e6, billion: 1e9, bn: 1e9, b: 1e9, trillion: 1e12, t: 1e12 };
const NUMBER_RE = /(?:([$€£¥])\s?)?(\d{1,3}(?:,\d{3})+(?!\d)|\d+(?:\.\d+)?)(?:\s?(%|percent\b|thousand\b|million\b|billion\b|trillion\b|bn\b|k\b|m\b|b\b|x\b|times\b))?/gi;
const WORD_NUMBERS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20, fifty: 50, hundred: 100
};

/** All numeric quantities in `text` (currency, percents, multipliers, years). */
export function extractNumbers(text: string): ExtractedNumber[] {
  const out: ExtractedNumber[] = [];
  for (const m of text.matchAll(NUMBER_RE)) {
    const [raw, currency, digits, unitRaw] = m;
    // Skip digits glued to letters (e.g. "H2O", "4K" handled by unit k, "3D").
    const before = text[m.index! - 1];
    if (before && /[A-Za-z]/.test(before) && !currency) continue;
    const after = text[m.index! + raw.length];
    if (!unitRaw && after && /[A-Za-z]/.test(after)) continue;
    let value = Number.parseFloat(digits!.replace(/,/g, ""));
    const unit = unitRaw?.toLowerCase();
    const decimals = digits!.includes(".") ? digits!.split(".")[1]!.length : 0;
    let suffix: string | undefined;
    if (unit === "%" || unit === "percent") suffix = "%";
    else if (unit === "x" || unit === "times") suffix = "×";
    else if (unit && MULTIPLIERS[unit]) {
      value *= MULTIPLIERS[unit]!;
      suffix = undefined;
    }
    const isYear = !currency && !unit && decimals === 0 && /^\d{4}$/.test(digits!) && value >= 1000 && value <= 2100;
    out.push({ raw: raw.trim(), value, ...(currency ? { prefix: currency } : {}), ...(suffix ? { suffix } : {}), decimals, isYear, index: m.index! });
  }
  for (const m of text.matchAll(/\b(two|three|four|five|six|seven|eight|nine|ten|twenty|fifty|hundred)\s+times\b/gi)) {
    out.push({ raw: m[0], value: WORD_NUMBERS[m[1]!.toLowerCase()]!, suffix: "×", decimals: 0, isYear: false, index: m.index! });
  }
  return out.sort((a, b) => a.index - b.index);
}

// ---------------------------------------------------------------------------
// Classifier
// ---------------------------------------------------------------------------
const QUOTE_RE = /["“”]([^"“”]{3,})["“”]|(^|\s)'([^']{6,})'(\s|$|[.,!?])/;
const SOFTWARE_RE = /\b(install|npm|pnpm|npx|pip|cargo|git|code|run|deploy|api|sdk|cli|terminal|command|script|compile|repo(?:sitory)?|open[- ]source|software|app|function|library)\b/i;
const SCALE_STRONG_RE = /\b(\d+(?:\.\d+)?\s?(?:x|times)|(?:two|three|four|five|six|seven|eight|nine|ten|twenty|fifty|hundred)\s+times)\b/i;
const COMPARE_RE = /\b(vs\.?|versus|compared (?:to|with)|instead of|rather than|than|whereas|unlike)\b/i;
const CURRENCY_RE = /[$€£¥]\s?\d|\b\d[\d,.]*\s?(?:dollars|euros|pounds|yen)\b|\b(price|prices|cost|costs|costly|expensive|cheap|afford|affordable|rent|mortgage|salary|wage|revenue|profit|market|stock|valuation|budget)\b/i;
const PROBABILITY_RE = /\b(chance|chances|odds|probability|likely|likelihood|unlikely|risk|one in \d+|\d+ in \d+)\b/i;
const TREND_RE = /\d\s?(%|percent)|\b(grew|grow|grows|growth|rose|rise|rising|fell|fall|falling|declin\w*|doubl\w*|tripl\w*|increas\w*|decreas\w*|surg\w*|soar\w*|plummet\w*|trend\w*|since)\b/i;
const SCALE_RE = /\b(bigger|biggest|smaller|smallest|size|larger|largest|huge|tiny|massive|tall|taller|tallest|height|wide|width|scale|enormous|gigantic|microscopic)\b/i;
const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
const TIMELINE_RE = new RegExp(`\\b(1[0-9]{3}|20[0-9]{2})\\b|\\b(${MONTHS})\\b|\\b(century|centuries|decade|decades|era|ago|years? later|in the \\d{2}s|\\d{4}s)\\b`, "i");
const LAYERS_RE = /\b(layer|layers|layered|inside|made of|made up of|composed of|consists? of|beneath|underneath|core|shell|stack|stacked|level|levels|floors?)\b/i;
const CAUSE_RE = /\b(because|leads? to|led to|results? in|resulted in|causes?|caused|therefore|so that|which means|triggers?|due to|as a result|drives?|forces?|forced)\b/i;

/** Classify one beat of narration. Deterministic; first matching rule wins. */
export function classifyBeat(text: string): ConceptKind {
  const t = text.trim();
  if (t.length === 0) return "statement";
  if (QUOTE_RE.test(t)) return "quote";
  if (SOFTWARE_RE.test(t) && /\b(install|npm|pnpm|npx|pip|cargo|git|code|cli|terminal|command|script|repo|api|sdk)\b/i.test(t)) return "software";
  if (SCALE_STRONG_RE.test(t)) return "scale";
  const nums = extractNumbers(t);
  if (nums.filter((n) => n.isYear).length >= 2 && nums.some((n) => !n.isYear)) return "trend";
  const places = findPlaces(t);
  if (COMPARE_RE.test(t) && places.length < 2) return "compare";
  if (places.length > 0) return "geo";
  // An explicit causal connective outranks loose market/trend vocabulary when no figure is quoted.
  if (CAUSE_RE.test(t) && nums.length === 0) return "cause-effect";
  if (CURRENCY_RE.test(t)) return "market";
  if (PROBABILITY_RE.test(t)) return "probability";
  if (TREND_RE.test(t)) return "trend";
  if (SCALE_RE.test(t)) return "scale";
  if (TIMELINE_RE.test(t)) return "timeline";
  if (LAYERS_RE.test(t)) return "layers";
  if (CAUSE_RE.test(t)) return "cause-effect";
  if (SOFTWARE_RE.test(t)) return "software";
  return "statement";
}

// ---------------------------------------------------------------------------
// Headline + data extraction
// ---------------------------------------------------------------------------
const LEAD_FILLER = new Set(["there", "is", "are", "was", "were", "in", "by", "so", "that", "then", "and", "but", "or", "the", "a", "an", "it", "its", "this", "of", "to", "on", "at", "for", "with", "as", "from", "which", "while", "also", "just"]);
const TRAIL_FILLER = new Set(["the", "a", "an", "of", "to", "in", "on", "for", "with", "and", "or", "but", "is", "are", "was", "were", "has", "had", "have", "some", "more", "than", "can", "could", "will", "would", "that", "this", "by", "at", "as", "from", "it", "its", "be", "most", "very", "so", "into", "between", "how", "which"]);

/** Words that open a new phrase: a safe place to end a headline or cut a sentence before. */
export const PHRASE_STARTERS: ReadonlySet<string> = new Set(["and", "but", "or", "so", "because", "before", "after", "while", "when", "where", "which", "that", "who", "if", "than", "to", "for", "with", "from", "into", "across", "between", "over", "under", "at", "in", "on", "by", "as", "is", "are", "was", "were", "can", "cannot", "could", "will", "would", "has", "have", "had"]);

/**
 * Short on-screen headline from the beat's key clause. A clause up to two words over `maxWords`
 * is kept whole; a longer one ends before a new phrase, so it never stops mid-thought.
 */
export function headlineFor(text: string, maxWords = 5): string {
  const clause = (text.split(/(?<!\d),(?!\d)|[;:—–]|\s-\s/)[0] ?? text).replace(/["“”]/g, "").trim();
  const words = clause.split(/\s+/).filter(Boolean);
  // Drop leading filler so the headline starts on a content word, and trailing filler so it
  // does not end mid-phrase ("… some of the").
  while (words.length > 1 && LEAD_FILLER.has(words[0]!.toLowerCase())) words.shift();
  const limit = maxWords >= 5 ? maxWords + 2 : maxWords;
  let end = words.length;
  if (words.length > limit) {
    end = maxWords;
    for (let k = limit; k >= 2; k -= 1) {
      if (PHRASE_STARTERS.has(words[k]!.toLowerCase())) {
        end = k;
        break;
      }
    }
  }
  const kept = words.slice(0, end);
  while (end < words.length && kept.length > 1 && TRAIL_FILLER.has(kept[kept.length - 1]!.toLowerCase().replace(/[.!?,]+$/, ""))) kept.pop();
  const picked = kept.join(" ").replace(/[.!?,]+$/, "");
  return picked.length > 0 ? picked.charAt(0).toUpperCase() + picked.slice(1) : "Key point";
}

/** Format a number for overlay text (thousands separators, prefix/suffix). */
export function formatNumber(n: ExtractedNumber): string {
  const abs = Math.abs(n.value);
  let body: string;
  if (abs >= 1e9 && !n.suffix) body = `${+(n.value / 1e9).toFixed(1)}B`;
  else if (abs >= 1e6 && !n.suffix) body = `${+(n.value / 1e6).toFixed(1)}M`;
  else body = n.isYear ? String(n.value) : n.value.toLocaleString("en-US", { maximumFractionDigits: n.decimals });
  return `${n.prefix ?? ""}${body}${n.suffix ?? ""}`;
}

function counterPayload(n: ExtractedNumber): OverlayDataPayload {
  const scaled = !n.suffix && Math.abs(n.value) >= 1e6;
  const div = Math.abs(n.value) >= 1e9 ? 1e9 : 1e6;
  const to = scaled ? +(n.value / div).toFixed(1) : n.value;
  const suffix = scaled ? (div === 1e9 ? "B" : "M") : n.suffix;
  return {
    type: "counter",
    from: 0,
    to,
    ...(n.prefix ? { prefix: n.prefix } : {}),
    ...(suffix ? { suffix } : {}),
    decimals: scaled ? 1 : n.decimals
  };
}

function splitCompare(text: string): { left: string; right: string; leftText: string; rightText: string } | undefined {
  const m = /^(.*?)\b(?:vs\.?|versus|compared (?:to|with)|instead of|rather than|than|whereas|unlike)\b(.*)$/i.exec(text.replace(/[.!?]+$/, ""));
  if (!m || !m[1]!.trim() || !m[2]!.trim()) return undefined;
  return { left: headlineFor(m[1]!, 4), right: headlineFor(m[2]!, 4), leftText: m[1]!, rightText: m[2]! };
}

function listItems(text: string): string[] {
  const m = /\b(?:made of|made up of|composed of|consists? of|layers? of|includes?|including)\b(.*)$/i.exec(text);
  const source = (m ? m[1]! : text).replace(/[.!?]+$/, "");
  return source
    .split(/,|\band\b|\bthen\b|;/i)
    .map((s) => headlineFor(s, 3))
    .filter((s) => s.length > 0 && s !== "Key point")
    .slice(0, 6);
}

function causeChain(text: string): string[] {
  // "Y because X" / "Y due to X" state the effect first; the arrow must run cause to effect.
  const effectFirst = /\b(?:because|due to)\b/i.test(text) && !/^\s*(?:because|due to)\b/i.test(text);
  const steps = text
    .replace(/[.!?]+$/, "")
    .split(/\b(?:because|leads? to|led to|results? in|resulted in|causes?|caused|therefore|so that|which means|triggers?|due to|as a result|so|which|then)\b/i)
    .map((s) => headlineFor(s, 4))
    .filter((s) => s !== "Key point")
    .slice(0, 5);
  return effectFirst ? steps.reverse() : steps;
}

/** The data `kind` accepts, or undefined if the beat has nothing that satisfies it. */
export function extractOverlayData(kind: DirectorOverlayKind, text: string): OverlayDataPayload | undefined {
  const nums = extractNumbers(text);
  const values = nums.filter((n) => !n.isYear);
  const years = nums.filter((n) => n.isYear);
  const places = findPlaces(text);
  let payload: OverlayDataPayload | undefined;
  switch (kind) {
    case "line-chart":
    case "bar-chart": {
      if (values.length >= 2) {
        const labels = values.map((n, i) => years[i] ? String(years[i]!.value) : headlineFor(text.slice(Math.max(0, n.index - 24), n.index), 2) || `#${i + 1}`);
        payload = { type: "series", labels: labels.map((l, i) => l === "Key point" ? `#${i + 1}` : l), values: values.map((n) => n.value), ...(values[0]!.suffix ? { unit: values[0]!.suffix } : values[0]!.prefix ? { unit: values[0]!.prefix } : {}), highlightIndex: values.length - 1 };
      } else if (values.length === 1 && years.length >= 2) {
        payload = { type: "series", labels: years.map((y) => String(y.value)), values: years.map((_, i) => (i === years.length - 1 ? values[0]!.value : 0)), highlightIndex: years.length - 1 };
      }
      break;
    }
    case "bar-race": {
      if (values.length >= 2) {
        payload = { type: "multi-series", labels: ["start", "end"], series: values.slice(0, 6).map((n, i) => ({ name: `#${i + 1}`, values: [0, n.value] })) };
      }
      break;
    }
    case "donut": {
      const pct = values.find((n) => n.suffix === "%");
      if (pct && pct.value > 0 && pct.value < 100) {
        payload = { type: "segments", segments: [{ label: headlineFor(text, 3), value: pct.value }, { label: "Rest", value: +(100 - pct.value).toFixed(2) }] };
      }
      break;
    }
    case "counter": {
      // With a dated series ("in 1990 … 40,000; by 2020 … 100,000") the latest value is the headline.
      const n = (years.length >= 2 ? values.at(-1) : values[0]) ?? years[0];
      if (n) payload = counterPayload(n);
      // A dated series counts from its first figure (40,000 to 100,000), not from zero.
      const first = values[0];
      if (payload?.type === "counter" && first && n && years.length >= 2 && values.length >= 2 && n.value !== 0) {
        payload = { ...payload, from: +((first.value / n.value) * payload.to).toFixed(2) };
      }
      break;
    }
    case "compare-split":
    case "strike": {
      const parts = splitCompare(text);
      if (parts) {
        const sideValue = (side: string): ExtractedNumber | undefined => extractNumbers(side).filter((n) => !n.isYear).at(-1);
        const lv = sideValue(parts.leftText);
        const rv = sideValue(parts.rightText);
        payload = { type: "compare", left: { label: parts.left, ...(lv ? { value: formatNumber(lv) } : {}) }, right: { label: parts.right, ...(rv ? { value: formatNumber(rv) } : {}) } };
      } else if (places.length >= 2) {
        payload = { type: "compare", left: { label: places[0]!.name }, right: { label: places[1]!.name } };
      }
      break;
    }
    case "map-pin":
    case "map-route": {
      if (places.length > 0 && (kind === "map-pin" || places.length >= 2)) {
        const points = places.slice(0, 6).map((p) => ({ id: p.id, label: p.name, lon: p.lon, lat: p.lat }));
        const focus = { lon: points[0]!.lon, lat: points[0]!.lat, zoom: places.every((p) => p.kind === "city") ? 4 : 2 };
        payload = kind === "map-route"
          ? { type: "geo", points, routes: points.slice(1).map((p, i) => ({ from: points[i]!.id, to: p.id })), focus }
          : { type: "geo", points, focus };
      }
      break;
    }
    case "flow":
    case "red-yarn": {
      const steps = causeChain(text);
      if (steps.length >= 2) {
        const nodes = steps.map((label, i) => ({ id: `n${i + 1}`, label }));
        payload = { type: "graph", nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i]!.id, to: n.id })) };
      }
      break;
    }
    case "iso-stack": {
      const items = listItems(text);
      if (items.length >= 2) payload = { type: "layers", layers: items.map((label) => ({ label })) };
      break;
    }
    case "timeline": {
      const dated = years.length > 0 ? years : [];
      if (dated.length > 0) {
        payload = { type: "events", events: dated.slice(0, 6).map((y) => ({ at: String(y.value), label: headlineFor(text.slice(y.index + 4), 3) })) };
      }
      break;
    }
    case "quote": {
      const m = QUOTE_RE.exec(text);
      const q = m ? (m[1] ?? m[3])! : text.replace(/[.!?]+$/, "");
      payload = { type: "lines", lines: [q.trim()] };
      break;
    }
    case "receipt": {
      if (values.length >= 1) payload = { type: "lines", lines: values.slice(0, 6).map((n, i) => `Item ${i + 1}  ${formatNumber(n)}`) };
      break;
    }
    case "window-terminal": {
      const cmd = /\b((?:npx|npm|pnpm|pip|cargo|git|brew|curl|go|yarn)\s+[^.,;!?]+)/i.exec(text);
      payload = { type: "lines", lines: [cmd ? cmd[1]!.trim() : headlineFor(text, 6).toLowerCase()], prompt: "$" };
      break;
    }
    default:
      payload = undefined;
  }
  if (payload && (kind as string) in EXPLAINER_KIND_DATA_TYPES) {
    const allowed = EXPLAINER_KIND_DATA_TYPES[kind as ExplainerOverlayKind];
    if (!allowed.includes(payload.type)) return undefined;
  }
  return payload;
}

/** Kinds that need a data payload to render meaningfully (else the director picks another kind). */
export const DATA_REQUIRED_KINDS: ReadonlySet<DirectorOverlayKind> = new Set<DirectorOverlayKind>([
  "line-chart", "bar-chart", "bar-race", "donut", "counter", "compare-split", "map-route", "map-pin",
  "flow", "iso-stack", "timeline", "strike", "receipt", "red-yarn", "polaroid", "halftone-panel"
]);
