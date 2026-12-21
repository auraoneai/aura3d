// ExplainerMotion Part III P3-WP-5 — pure timeline sequencing + named eases.
// No engine imports: this module is plain math so templates, CLIs and tests can use it directly.

export type EaseName =
  | "linear"
  | "power1.in" | "power1.out" | "power1.inOut"
  | "power2.in" | "power2.out" | "power2.inOut"
  | "power3.in" | "power3.out" | "power3.inOut"
  | "power4.in" | "power4.out" | "power4.inOut"
  | "back.out" | "back.inOut"
  | "elastic.out"
  | "expo.out" | "expo.inOut"
  | "sine.inOut"
  | `steps(${number})`
  | `cubic-bezier(${number},${number},${number},${number})`;

/** The fixed (non-parametric) ease names, in documentation order. */
export const NAMED_EASES: readonly EaseName[] = [
  "linear",
  "power1.in", "power1.out", "power1.inOut",
  "power2.in", "power2.out", "power2.inOut",
  "power3.in", "power3.out", "power3.inOut",
  "power4.in", "power4.out", "power4.inOut",
  "back.out", "back.inOut",
  "elastic.out",
  "expo.out", "expo.inOut",
  "sine.inOut"
];

export interface SequenceStagger {
  /** Seconds between consecutive instances. */
  readonly each: number;
  /** Which instance starts first: the first, the middle, the last, or the instance at an index. */
  readonly from?: "start" | "center" | "end" | number;
  /** Number of instances. */
  readonly count: number;
}

export interface SequenceItem {
  readonly id?: string;
  /**
   * Position: a number (seconds from the parent start), `"<"` (start of previous), `">"` (end of
   * previous), `"+=x"` / `"-=x"` (end of previous ± x), `"<+=x"` / `">-=x"`, `"label"` or
   * `"label+=x"` / `"label-=x"`. Omitted → end of previous sibling (sequential).
   */
  readonly at?: string | number;
  readonly duration: number;
  readonly ease?: EaseName;
  readonly stagger?: SequenceStagger;
  readonly children?: readonly SequenceItem[];
  /** Registers a label at this item's resolved start. */
  readonly label?: string;
}

export interface SequenceOptions {
  /** Labels known before any item is placed (absolute seconds). */
  readonly labels?: Readonly<Record<string, number>>;
}

export interface TimelineSequence {
  readonly duration: number;
  readonly labels: Record<string, number>;
  resolve(id: string): { start: number; end: number };
  progress(id: string, t: number, index?: number): number;
}

// ---------------------------------------------------------------------------
// Eases
// ---------------------------------------------------------------------------

type EaseFn = (x: number) => number;

const BACK_C1 = 1.70158;
const BACK_C2 = BACK_C1 * 1.525;
const BACK_C3 = BACK_C1 + 1;
const ELASTIC_C4 = (2 * Math.PI) / 3;

function clamp01(x: number): number {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

function powerIn(p: number): EaseFn {
  return (x) => Math.pow(x, p);
}
function powerOut(p: number): EaseFn {
  return (x) => 1 - Math.pow(1 - x, p);
}
function powerInOut(p: number): EaseFn {
  return (x) => (x < 0.5 ? Math.pow(2, p - 1) * Math.pow(x, p) : 1 - Math.pow(-2 * x + 2, p) / 2);
}

const FIXED_EASES: Readonly<Record<string, EaseFn>> = {
  linear: (x) => x,
  // powerN uses exponent N + 1 (power1 = quadratic … power4 = quintic).
  "power1.in": powerIn(2), "power1.out": powerOut(2), "power1.inOut": powerInOut(2),
  "power2.in": powerIn(3), "power2.out": powerOut(3), "power2.inOut": powerInOut(3),
  "power3.in": powerIn(4), "power3.out": powerOut(4), "power3.inOut": powerInOut(4),
  "power4.in": powerIn(5), "power4.out": powerOut(5), "power4.inOut": powerInOut(5),
  "back.out": (x) => 1 + BACK_C3 * Math.pow(x - 1, 3) + BACK_C1 * Math.pow(x - 1, 2),
  "back.inOut": (x) =>
    x < 0.5
      ? (Math.pow(2 * x, 2) * ((BACK_C2 + 1) * 2 * x - BACK_C2)) / 2
      : (Math.pow(2 * x - 2, 2) * ((BACK_C2 + 1) * (x * 2 - 2) + BACK_C2) + 2) / 2,
  "elastic.out": (x) => (x === 0 ? 0 : x === 1 ? 1 : Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * ELASTIC_C4) + 1),
  "expo.out": (x) => (x === 1 ? 1 : 1 - Math.pow(2, -10 * x)),
  "expo.inOut": (x) =>
    x === 0 ? 0 : x === 1 ? 1 : x < 0.5 ? Math.pow(2, 20 * x - 10) / 2 : (2 - Math.pow(2, -20 * x + 10)) / 2,
  "sine.inOut": (x) => -(Math.cos(Math.PI * x) - 1) / 2
};

const NUM = "\\s*(-?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?)\\s*";
const STEPS_RE = new RegExp(`^steps\\(${NUM}\\)$`, "i");
const BEZIER_RE = new RegExp(`^cubic-bezier\\(${NUM},${NUM},${NUM},${NUM}\\)$`, "i");

function stepsEase(n: number): EaseFn {
  return (x) => (x >= 1 ? 1 : Math.floor(x * n) / n);
}

/** CSS-style cubic Bézier through (0,0), (x1,y1), (x2,y2), (1,1); solves x(t) = x by Newton then bisection. */
function cubicBezierEase(x1: number, y1: number, x2: number, y2: number): EaseFn {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t: number): number => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number): number => ((ay * t + by) * t + cy) * t;
  const slopeX = (t: number): number => (3 * ax * t + 2 * bx) * t + cx;
  const solveT = (x: number): number => {
    let t = x;
    for (let i = 0; i < 8; i += 1) {
      const err = sampleX(t) - x;
      if (Math.abs(err) < 1e-7) return t;
      const d = slopeX(t);
      if (Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    // Bisection fallback (x(t) is monotonic on [0, 1] because x1, x2 ∈ [0, 1]).
    let lo = 0;
    let hi = 1;
    t = x;
    for (let i = 0; i < 64; i += 1) {
      const v = sampleX(t);
      if (Math.abs(v - x) < 1e-7) return t;
      if (v < x) lo = t;
      else hi = t;
      t = (lo + hi) / 2;
    }
    return t;
  };
  return (x) => (x <= 0 ? 0 : x >= 1 ? 1 : sampleY(solveT(x)));
}

const easeCache = new Map<string, EaseFn>();

function compileEase(name: string): EaseFn | undefined {
  const fixed = FIXED_EASES[name];
  if (fixed) return fixed;
  const steps = STEPS_RE.exec(name);
  if (steps) {
    const n = Number(steps[1]);
    return Number.isInteger(n) && n >= 1 ? stepsEase(n) : undefined;
  }
  const bez = BEZIER_RE.exec(name);
  if (bez) {
    const [x1, y1, x2, y2] = [Number(bez[1]), Number(bez[2]), Number(bez[3]), Number(bez[4])];
    if (![x1, y1, x2, y2].every(Number.isFinite) || x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) return undefined;
    return cubicBezierEase(x1, y1, x2, y2);
  }
  return undefined;
}

function easeFn(name: string): EaseFn {
  let fn = easeCache.get(name);
  if (!fn) {
    fn = compileEase(name);
    if (!fn) throw new Error(`timeline.ease: unknown ease "${name}"`);
    easeCache.set(name, fn);
  }
  return fn;
}

/** True when `name` is a supported ease (fixed name, `steps(n)` with integer n ≥ 1, or a valid `cubic-bezier`). */
export function isEaseName(name: unknown): name is EaseName {
  if (typeof name !== "string") return false;
  if (easeCache.has(name)) return true;
  const fn = compileEase(name);
  if (fn) easeCache.set(name, fn);
  return fn !== undefined;
}

/** Evaluate a named ease at `x` (clamped to 0..1). Throws on an unknown name. */
export function ease(name: EaseName, x: number): number {
  return easeFn(name)(clamp01(Number.isFinite(x) ? x : 0));
}

// ---------------------------------------------------------------------------
// Sequencing
// ---------------------------------------------------------------------------

interface Placed {
  readonly start: number;
  readonly end: number;
  readonly duration: number;
  readonly ease: EaseName;
  readonly offsets: readonly number[];
}

function staggerOffsets(stagger: SequenceStagger | undefined, where: string): number[] {
  if (!stagger) return [0];
  const { each, count } = stagger;
  if (!Number.isInteger(count) || count < 1) throw new Error(`${where}: stagger.count must be an integer ≥ 1`);
  if (!Number.isFinite(each) || each < 0) throw new Error(`${where}: stagger.each must be a finite number ≥ 0`);
  const from = stagger.from ?? "start";
  let origin: number;
  if (from === "start") origin = 0;
  else if (from === "end") origin = count - 1;
  else if (from === "center") origin = (count - 1) / 2;
  else if (Number.isFinite(from)) origin = Math.min(count - 1, Math.max(0, from));
  else throw new Error(`${where}: stagger.from must be "start", "center", "end" or an index`);
  const offsets: number[] = [];
  for (let i = 0; i < count; i += 1) offsets.push(Math.abs(i - origin) * each);
  return offsets;
}

const OFFSET_RE = /^([+-])=\s*(\d+\.?\d*|\.\d+)$/;

function parseOffset(text: string, where: string): number {
  const m = OFFSET_RE.exec(text.trim());
  if (!m) throw new Error(`${where}: invalid offset "${text}" (use +=x or -=x)`);
  return (m[1] === "-" ? -1 : 1) * Number(m[2]);
}

/** Build a sequence; positions, labels and stagger are resolved eagerly. Throws on invalid input. */
export function sequence(items: readonly SequenceItem[], options: SequenceOptions = {}): TimelineSequence {
  const labels: Record<string, number> = {};
  for (const [name, value] of Object.entries(options.labels ?? {})) {
    if (!Number.isFinite(value)) throw new Error(`timeline.sequence: label "${name}" must be a finite number`);
    labels[name] = value;
  }
  const placed = new Map<string, Placed>();

  const positionOf = (at: string | number | undefined, parentStart: number, prevStart: number, prevEnd: number, where: string): number => {
    if (at === undefined) return prevEnd;
    if (typeof at === "number") {
      if (!Number.isFinite(at)) throw new Error(`${where}: position must be finite`);
      return parentStart + at;
    }
    const s = at.trim();
    if (s === "") return prevEnd;
    if (s === "<") return prevStart;
    if (s === ">") return prevEnd;
    if (s.startsWith("<")) return prevStart + parseOffset(s.slice(1), where);
    if (s.startsWith(">")) return prevEnd + parseOffset(s.slice(1), where);
    if (s.startsWith("+=") || s.startsWith("-=")) return prevEnd + parseOffset(s, where);
    if (/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return parentStart + Number(s);
    const m = /^(.*?)([+-]=.*)?$/.exec(s)!;
    const name = m[1]!.trim();
    const offset = m[2] ? parseOffset(m[2], where) : 0;
    const base = labels[name] ?? placed.get(name)?.start;
    if (base === undefined) throw new Error(`${where}: unknown label "${name}"`);
    return base + offset;
  };

  const place = (list: readonly SequenceItem[], parentStart: number, path: string): number => {
    let prevStart = parentStart;
    let prevEnd = parentStart;
    let extent = parentStart;
    list.forEach((item, i) => {
      const where = `timeline.sequence ${item.id ? `"${item.id}"` : `${path}[${i}]`}`;
      if (!Number.isFinite(item.duration) || item.duration < 0) throw new Error(`${where}: duration must be a finite number ≥ 0`);
      if (item.ease !== undefined && !isEaseName(item.ease)) throw new Error(`${where}: unknown ease "${String(item.ease)}"`);
      const start = positionOf(item.at, parentStart, prevStart, prevEnd, where);
      if (start < -1e-9) throw new Error(`${where}: resolves to negative time ${start}`);
      if (item.label !== undefined) {
        if (item.label in labels) throw new Error(`${where}: duplicate label "${item.label}"`);
        labels[item.label] = start;
      }
      const offsets = staggerOffsets(item.stagger, where);
      let end = start + item.duration + Math.max(...offsets);
      if (item.children && item.children.length > 0) {
        end = Math.max(end, place(item.children, start, `${path}[${i}].children`));
      }
      if (item.id !== undefined) {
        if (placed.has(item.id)) throw new Error(`${where}: duplicate id`);
        placed.set(item.id, { start, end, duration: item.duration, ease: item.ease ?? "linear", offsets });
      }
      prevStart = start;
      prevEnd = end;
      extent = Math.max(extent, end);
    });
    return extent;
  };

  const duration = place(items, 0, "items");

  const get = (id: string): Placed => {
    const p = placed.get(id);
    if (!p) throw new Error(`timeline.sequence: unknown id "${id}"`);
    return p;
  };

  return {
    duration,
    labels,
    resolve(id) {
      const p = get(id);
      return { start: p.start, end: p.end };
    },
    progress(id, t, index = 0) {
      const p = get(id);
      if (!Number.isInteger(index) || index < 0 || index >= p.offsets.length) {
        throw new Error(`timeline.sequence: index ${index} out of range for "${id}" (count ${p.offsets.length})`);
      }
      const s = p.start + p.offsets[index]!;
      if (p.duration <= 0) return t >= s ? 1 : 0;
      return ease(p.ease, (t - s) / p.duration);
    }
  };
}
