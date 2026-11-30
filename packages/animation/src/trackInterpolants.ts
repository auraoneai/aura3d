import { AnimationTrack, type TrackValueType } from "./AnimationTrack.js";
import { AnimationValidationError, type AnimationCurveEndings, type AnimationValue, type InterpolationMode, type Keyframe, type NumberArray } from "./Keyframe.js";

/**
 * The interpolation modes of a keyframe track by name. Each value is the string the track API
 * takes, so `InterpolationModes.Smooth` and `"smooth"` are interchangeable.
 *
 * - `Discrete`: hold the value of the earlier keyframe.
 * - `Linear`: straight line (shortest arc for rotations).
 * - `Smooth`: cubic curve through the keyframes with estimated slopes.
 * - `Bezier`: cubic Bezier curve with authored control points.
 * - `CubicSpline`: cubic Hermite curve with authored slopes (the glTF spline).
 *
 * @example
 * import { InterpolationModes, NumberKeyframeTrack } from "@aura3d/engine/animation";
 *
 * const track = NumberKeyframeTrack("door.angle", [0, 1], [0, 90], InterpolationModes.Smooth);
 */
export const InterpolationModes = {
  Discrete: "step",
  Linear: "linear",
  Smooth: "smooth",
  Bezier: "bezier",
  CubicSpline: "cubicspline"
} as const satisfies Record<string, InterpolationMode>;

/**
 * Hold the earlier keyframe's value until the next keyframe.
 *
 * @example
 * import { InterpolateDiscrete, NumberKeyframeTrack } from "@aura3d/engine/animation";
 *
 * const track = NumberKeyframeTrack("lamp.on", [0, 1], [0, 1], InterpolateDiscrete);
 */
export const InterpolateDiscrete = InterpolationModes.Discrete;
/**
 * Blend in a straight line between keyframes.
 *
 * @example
 * import { InterpolateLinear, NumberKeyframeTrack } from "@aura3d/engine/animation";
 *
 * const track = NumberKeyframeTrack("door.angle", [0, 1], [0, 90], InterpolateLinear);
 */
export const InterpolateLinear = InterpolationModes.Linear;
/**
 * Blend along a cubic curve that passes through every keyframe.
 *
 * @example
 * import { InterpolateSmooth, NumberKeyframeTrack } from "@aura3d/engine/animation";
 *
 * const track = NumberKeyframeTrack("door.angle", [0, 1, 2], [0, 90, 0], InterpolateSmooth);
 */
export const InterpolateSmooth = InterpolationModes.Smooth;
/**
 * Blend along a cubic Bezier curve with authored control points.
 *
 * @example
 * import { AnimationTrack, InterpolateBezier } from "@aura3d/engine/animation";
 *
 * declare const track: AnimationTrack<number>;
 * const eased = track.setInterpolation(InterpolateBezier);
 */
export const InterpolateBezier = InterpolationModes.Bezier;

const NUMERIC_CODES: ReadonlyMap<number, InterpolationMode> = new Map([
  [2300, "step"],
  [2301, "linear"],
  [2302, "smooth"],
  [2303, "bezier"]
]);

/**
 * Converts a numeric interpolation constant, as stored by three.js clip JSON and by code written
 * against its constants (2300 discrete, 2301 linear, 2302 smooth, 2303 Bezier), to the mode name.
 * A mode name is returned unchanged. Throws for any other value.
 *
 * @example
 * import { interpolationModeFromCode } from "@aura3d/engine/animation";
 *
 * interpolationModeFromCode(2301); // "linear"
 */
export function interpolationModeFromCode(code: number | InterpolationMode): InterpolationMode {
  if (typeof code === "string") {
    if (Object.values(InterpolationModes).includes(code)) return code;
    throw new AnimationValidationError("ANIMATION_INTERPOLATION_INVALID", "interpolation", `Unknown interpolation mode: ${code}.`);
  }
  const mode = NUMERIC_CODES.get(code);
  if (mode === undefined) throw new AnimationValidationError("ANIMATION_INTERPOLATION_INVALID", "interpolation", `Unknown interpolation code: ${String(code)}.`);
  return mode;
}

/**
 * The numeric constant of an interpolation mode (2300 discrete, 2301 linear, 2302 smooth,
 * 2303 Bezier), for writing clip JSON another tool reads. `cubicspline` has no numeric constant
 * and returns `undefined`.
 *
 * @example
 * import { interpolationModeToCode } from "@aura3d/engine/animation";
 *
 * interpolationModeToCode("smooth"); // 2302
 */
export function interpolationModeToCode(mode: InterpolationMode): number | undefined {
  for (const [code, name] of NUMERIC_CODES) if (name === mode) return code;
  return undefined;
}

/**
 * What a custom interpolant receives for one sample: the two keyframes around the sample time,
 * where the time falls between them, and the whole track for interpolants that look further.
 *
 * @example
 * import { type TrackInterpolantSegment } from "@aura3d/engine/animation";
 *
 * const halfway = (segment: TrackInterpolantSegment<number>) => (segment.from.value + segment.to.value) / 2;
 */
export interface TrackInterpolantSegment<T extends AnimationValue = AnimationValue> {
  /** The track being sampled. */
  readonly track: AnimationTrack<T>;
  /** Index of `from` in `track.keyframes`; `to` is at `index + 1`. */
  readonly index: number;
  /** The keyframe at or before the sample time. */
  readonly from: Keyframe<T>;
  /** The keyframe after the sample time. */
  readonly to: Keyframe<T>;
  /** The sample time in seconds. */
  readonly time: number;
  /** Position between `from` (0) and `to` (1). */
  readonly t: number;
  /** Endpoint shapes passed to `sample`, when the caller gave any. */
  readonly endings: AnimationCurveEndings | undefined;
}

/**
 * A custom interpolant: computes the value of a track between two keyframes. Set one with
 * `track.withInterpolant(fn)`. It is called for times strictly between the first and the last
 * keyframe; at and beyond the ends the track returns the end keyframe's value.
 *
 * @example
 * import { NumberKeyframeTrack, type TrackInterpolant } from "@aura3d/engine/animation";
 *
 * // Ease in and out between every pair of keyframes.
 * const easeInOut: TrackInterpolant<number> = ({ from, to, t }) => {
 *   const k = t * t * (3 - 2 * t);
 *   return from.value + (to.value - from.value) * k;
 * };
 * const track = NumberKeyframeTrack("door.angle", [0, 1], [0, 90]).withInterpolant(easeInOut);
 */
export type TrackInterpolant<T extends AnimationValue = AnimationValue> = {
  // Declared as a method so a track of a narrower value type stays assignable to `AnimationTrack`.
  interpolate(segment: TrackInterpolantSegment<T>): T;
}["interpolate"];

/** Value of a cubic Bezier with control values `p0..p3` at parameter `s` (de Casteljau). */
function bezierValue(s: number, p0: number, p1: number, p2: number, p3: number): number {
  const a = p0 + (p1 - p0) * s, b = p1 + (p2 - p1) * s, c = p2 + (p3 - p2) * s;
  const d = a + (b - a) * s, e = b + (c - b) * s;
  return d + (e - d) * s;
}

/**
 * Finds the curve parameter `s` in 0..1 at which a cubic Bezier with control abscissas
 * `0, x1, x2, 1` reaches `x`. This is how a Bezier animation curve with control points in time
 * and value is read at a given time: solve for the parameter in time, then evaluate the value.
 * With `x1` and `x2` inside 0..1 the abscissa never decreases, so the root is bracketed: each step
 * tries Newton's method and falls back to halving the bracket when the step leaves it.
 *
 * @example
 * import { solveBezierParameter } from "@aura3d/engine/animation";
 *
 * solveBezierParameter(0.5, 0, 1); // 0.5 by symmetry
 * solveBezierParameter(0.15625, 0, 1); // 0.25
 */
export function solveBezierParameter(x: number, x1: number, x2: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let low = 0, high = 1, s = x;
  for (let step = 0; step < 32; step += 1) {
    const error = bezierValue(s, 0, x1, x2, 1) - x;
    if (Math.abs(error) < 1e-13) break;
    if (error > 0) high = s; else low = s;
    // Derivative of the abscissa: 3 (1 - s)^2 x1 + 6 (1 - s) s (x2 - x1) + 3 s^2 (1 - x2).
    const k = 1 - s;
    const slope = 3 * k * k * x1 + 6 * k * s * (x2 - x1) + 3 * s * s * (1 - x2);
    const newton = slope > 1e-12 ? s - error / slope : Number.NaN;
    s = newton > low && newton < high ? newton : (low + high) / 2;
    if (high - low < 1e-15) break;
  }
  return s;
}

const controlTime = (time: number | readonly number[] | undefined, component: number, fallback: number): number =>
  time === undefined ? fallback : typeof time === "number" ? time : time[component] ?? fallback;

/**
 * Evaluates one `bezier` segment whose control points carry their own time (`outTangentTime` on
 * the first keyframe, `inTangentTime` on the second), component by component.
 * `AnimationTrack.sample` calls this when either keyframe has a control time.
 *
 * @example
 * import { sampleTimedBezier } from "@aura3d/engine/animation";
 *
 * const from = { time: 0, value: 0, interpolation: "bezier", outTangent: 0, outTangentTime: 0 } as const;
 * const to = { time: 1, value: 8, inTangent: 8, inTangentTime: 1 } as const;
 * sampleTimedBezier(from, to, 0.15625); // 8 * 0.15625 = 1.25: both controls sit on their keyframes
 */
export function sampleTimedBezier(from: Keyframe, to: Keyframe, t: number): AnimationValue {
  const scalar = typeof from.value === "number";
  const size = scalar ? 1 : (from.value as readonly number[]).length;
  const at = (value: AnimationValue | undefined, component: number): number => scalar ? value as number : (value as readonly number[])[component]!;
  const out = new Array<number>(size);
  for (let component = 0; component < size; component += 1) {
    const s = solveBezierParameter(t, controlTime(from.outTangentTime, component, 1 / 3), controlTime(to.inTangentTime, component, 2 / 3));
    out[component] = bezierValue(s, at(from.value, component), at(from.outTangent, component), at(to.inTangent, component), at(to.value, component));
  }
  return scalar ? out[0]! : out;
}

/**
 * Cuts the part between the fractions `u` and `v` (0..1, `u < v`) out of one `bezier` segment
 * whose control points carry their own time, and returns the two keyframes of the shorter
 * segment. The cut curve is the same curve: sampling it at any time gives the value the whole
 * segment gives. `trimClip` uses this when a cut falls inside such a segment.
 *
 * @example
 * import { splitTimedBezier } from "@aura3d/engine/animation";
 *
 * const from = { time: 0, value: 0, interpolation: "bezier", outTangent: 0, outTangentTime: 0.5 } as const;
 * const to = { time: 1, value: 8, inTangent: 0, inTangentTime: 0.5 } as const;
 * const part = splitTimedBezier(from, to, 0.25, 0.75);
 * part.from.value; // the value of the whole segment at a quarter of its length
 */
export function splitTimedBezier(from: Keyframe, to: Keyframe, u: number, v: number): { readonly from: Keyframe; readonly to: Keyframe } {
  const scalar = typeof from.value === "number";
  const size = scalar ? 1 : (from.value as readonly number[]).length;
  const at = (value: AnimationValue | undefined, component: number): number => scalar ? value as number : (value as readonly number[])[component]!;
  const span = v - u;
  const start: number[] = [], end: number[] = [], out: number[] = [], incoming: number[] = [], outTime: number[] = [], inTime: number[] = [];
  // De Casteljau: the control polygon of the part of a cubic between the parameters a and b.
  const part = (p: readonly [number, number, number, number], a: number, b: number): [number, number, number, number] => {
    const blossom = (r: number, s: number, t: number): number => {
      const p01 = p[0] + (p[1] - p[0]) * r, p12 = p[1] + (p[2] - p[1]) * r, p23 = p[2] + (p[3] - p[2]) * r;
      const q0 = p01 + (p12 - p01) * s, q1 = p12 + (p23 - p12) * s;
      return q0 + (q1 - q0) * t;
    };
    return [blossom(a, a, a), blossom(a, a, b), blossom(a, b, b), blossom(b, b, b)];
  };
  for (let component = 0; component < size; component += 1) {
    const x1 = controlTime(from.outTangentTime, component, 1 / 3), x2 = controlTime(to.inTangentTime, component, 2 / 3);
    const a = solveBezierParameter(u, x1, x2), b = solveBezierParameter(v, x1, x2);
    const values = part([at(from.value, component), at(from.outTangent, component), at(to.inTangent, component), at(to.value, component)], a, b);
    const times = part([0, x1, x2, 1], a, b);
    start.push(values[0]); out.push(values[1]); incoming.push(values[2]); end.push(values[3]);
    outTime.push(span > 0 ? Math.max(0, Math.min(1, (times[1] - u) / span)) : 1 / 3);
    inTime.push(span > 0 ? Math.max(0, Math.min(1, (times[2] - u) / span)) : 2 / 3);
  }
  const pack = (numbers: number[]): AnimationValue => scalar ? numbers[0]! : numbers;
  const duration = to.time - from.time;
  return {
    from: { time: from.time + duration * u, value: pack(start), interpolation: "bezier", outTangent: pack(out), outTangentTime: scalar ? outTime[0]! : outTime },
    to: { time: from.time + duration * v, value: pack(end), inTangent: pack(incoming), inTangentTime: scalar ? inTime[0]! : inTime }
  };
}

/**
 * Checks a keyframe's Bezier control times: finite, within 0..1, and one number or one per
 * component. Throws an `AnimationValidationError` naming the field.
 *
 * @example
 * import { validateTangentTime } from "@aura3d/engine/animation";
 *
 * validateTangentTime(0.4, 3, "keyframes[0].outTangentTime");
 */
export function validateTangentTime(time: number | readonly number[] | undefined, valueSize: number, field: string): void {
  if (time === undefined) return;
  const entries = typeof time === "number" ? [time] : time;
  if (typeof time !== "number" && entries.length !== Math.max(1, valueSize)) {
    throw new AnimationValidationError("ANIMATION_TANGENT_TIME_INVALID", field, `AnimationTrack ${field} must hold one number or ${Math.max(1, valueSize)} numbers.`);
  }
  for (const entry of entries) {
    if (typeof entry !== "number" || !Number.isFinite(entry) || entry < 0 || entry > 1) {
      throw new AnimationValidationError("ANIMATION_TANGENT_TIME_INVALID", field, `AnimationTrack ${field} must be a fraction of the segment between 0 and 1.`);
    }
  }
}

/**
 * Control points of a Bezier track in the layout animation tools export (COLLADA, Maya, FBX and
 * three.js `track.settings`): for every keyframe and every component a pair `time, value`, with
 * `time` in seconds on the track's own clock. Each array holds `keyframes * valueSize * 2` numbers.
 *
 * @example
 * import { type BezierTrackTangents } from "@aura3d/engine/animation";
 *
 * const tangents: BezierTrackTangents = { inTangents: [0, 0, 0.8, 10], outTangents: [0.2, 0, 1, 10] };
 */
export interface BezierTrackTangents {
  /** Control point arriving at each keyframe. The first keyframe's entry is not used. */
  readonly inTangents: ArrayLike<number>;
  /** Control point leaving each keyframe. The last keyframe's entry is not used. */
  readonly outTangents: ArrayLike<number>;
}

/**
 * Builds a Bezier track from flat keyframe data and control points given as `time, value` pairs.
 * The curve between two keyframes is the cubic Bezier through the first keyframe, its outgoing
 * control point, the second keyframe's incoming control point and the second keyframe; the value
 * at a time is read by solving the curve for that time. `valueSize` is the number of components
 * per keyframe (1 gives a scalar track, 3 a vector track, anything else a number array).
 *
 * @example
 * import { BezierKeyframeTrack } from "@aura3d/engine/animation";
 *
 * // Slow start, fast finish: both control points sit late in the segment.
 * const track = BezierKeyframeTrack("door.angle", [0, 1], [0, 90], {
 *   inTangents: [0, 0, 0.9, 20],
 *   outTangents: [0.6, 0, 1, 90]
 * });
 * track.sample(0.5); // well below 45
 */
export function BezierKeyframeTrack(target: string, times: readonly number[], values: readonly number[], tangents: BezierTrackTangents, valueSize = 1): AnimationTrack<number | NumberArray> {
  if (!Number.isInteger(valueSize) || valueSize < 1) throw new AnimationValidationError("ANIMATION_VALUE_SIZE_INVALID", "valueSize", "BezierKeyframeTrack valueSize must be a positive integer.");
  const count = times.length;
  if (values.length !== count * valueSize) {
    throw new Error(`BezierKeyframeTrack: expected ${count * valueSize} values for target "${target}", got ${values.length}.`);
  }
  for (const [name, array] of [["inTangents", tangents.inTangents], ["outTangents", tangents.outTangents]] as const) {
    if (array.length !== count * valueSize * 2) {
      throw new Error(`BezierKeyframeTrack: ${name} must hold ${count * valueSize * 2} numbers (time and value per component per keyframe), got ${array.length}.`);
    }
  }
  const scalar = valueSize === 1;
  const pack = (numbers: number[]): number | NumberArray => scalar ? numbers[0]! : numbers;
  const clampFraction = (value: number): number => Math.max(0, Math.min(1, value));
  const keyframes: Keyframe<number | NumberArray>[] = [];
  for (let index = 0; index < count; index += 1) {
    const time = times[index]!;
    const value: number[] = [], outValue: number[] = [], outTime: number[] = [], inValue: number[] = [], inTime: number[] = [];
    const next = index + 1 < count ? times[index + 1]! - time : 0;
    const previous = index > 0 ? time - times[index - 1]! : 0;
    for (let component = 0; component < valueSize; component += 1) {
      const pair = (index * valueSize + component) * 2;
      value.push(values[index * valueSize + component]!);
      outValue.push(tangents.outTangents[pair + 1]!);
      outTime.push(next > 0 ? clampFraction((tangents.outTangents[pair]! - time) / next) : 1 / 3);
      inValue.push(tangents.inTangents[pair + 1]!);
      inTime.push(previous > 0 ? clampFraction((tangents.inTangents[pair]! - times[index - 1]!) / previous) : 2 / 3);
    }
    keyframes.push({
      time,
      value: pack(value),
      interpolation: "bezier",
      outTangent: pack(outValue),
      inTangent: pack(inValue),
      ...(index + 1 < count ? { outTangentTime: scalar ? outTime[0]! : outTime } : {}),
      ...(index > 0 ? { inTangentTime: scalar ? inTime[0]! : inTime } : {})
    });
  }
  const valueType: TrackValueType = scalar ? "scalar" : valueSize === 3 ? "vector3" : "number-array";
  return new AnimationTrack<number | NumberArray>({ target, valueType, ...(valueType === "number-array" ? { valueSize } : {}), keyframes });
}

/**
 * A ready-made custom interpolant: a cubic curve through the keyframes whose slope at each
 * keyframe is the average of the slopes of the two straight lines meeting there. Between interior
 * keyframes that are evenly spaced it equals the built-in `smooth` mode; on unevenly spaced
 * keyframes `smooth` weights the two sides by their duration and this one weights them equally,
 * which is the curve three.js draws for `InterpolateSmooth`.
 *
 * `endings` shapes the first and last segment with the same meaning as `track.sample(time,
 * endings)`: an omitted side gives the end keyframe the slope of the straight line to its
 * neighbour, `zero-slope` makes the end flat, `zero-curvature` makes the second derivative zero
 * there and `wrap-around` continues the slope across the loop seam. Endings passed to `sample`
 * take precedence over the ones given here.
 *
 * @example
 * import { averagedSlopeInterpolant, NumberKeyframeTrack } from "@aura3d/engine/animation";
 *
 * const track = NumberKeyframeTrack("lift.height", [0, 1, 3], [0, 2, 3]).withInterpolant(averagedSlopeInterpolant());
 */
export function averagedSlopeInterpolant<T extends number | NumberArray = number>(endings: AnimationCurveEndings = {}): TrackInterpolant<T> {
  return (segment) => {
    const keys = segment.track.keyframes;
    const last = keys.length - 1;
    const i0 = segment.index, i1 = i0 + 1;
    const dt = keys[i1]!.time - keys[i0]!.time;
    const startShape = segment.endings?.start ?? endings.start;
    const endShape = segment.endings?.end ?? endings.end;
    const first = keys[i0]!.value;
    const scalar = typeof first === "number";
    const size = scalar ? 1 : (first as readonly number[]).length;
    const at = (index: number, component: number): number => scalar ? keys[index]!.value as number : (keys[index]!.value as readonly number[])[component]!;
    const chord = (from: number, component: number): number => (at(from + 1, component) - at(from, component)) / (keys[from + 1]!.time - keys[from]!.time);
    const slope = (index: number, component: number, nested = false): number => {
      if (index > 0 && index < last) return (chord(index - 1, component) + chord(index, component)) / 2;
      const atStart = index === 0;
      const shape = atStart ? startShape : endShape;
      const own = chord(atStart ? 0 : last - 1, component);
      if (shape === "zero-slope") return 0;
      if (shape === "wrap-around") {
        // The key next to the other end of the clip stands in for the missing neighbour, at the
        // distance it has from its own end. The clip is taken to loop, so its value is used as it
        // is: the first and last keyframe are expected to hold the same value.
        const other = atStart
          ? (at(0, component) - at(last - 1, component)) / (keys[last]!.time - keys[last - 1]!.time)
          : (at(1, component) - at(last, component)) / (keys[1]!.time - keys[0]!.time);
        return (own + other) / 2;
      }
      if (shape === "zero-curvature" && !nested) {
        // The end slope for which the Hermite segment's second derivative vanishes at the end.
        const inner = atStart ? 1 : last - 1;
        const innerSlope = inner === 0 || inner === last ? own : slope(inner, component, true);
        return (3 * own - innerSlope) / 2;
      }
      return own;
    };
    const p = segment.t, pp = p * p, ppp = pp * p;
    const h00 = 2 * ppp - 3 * pp + 1, h10 = ppp - 2 * pp + p, h01 = -2 * ppp + 3 * pp, h11 = ppp - pp;
    const out = new Array<number>(size);
    for (let component = 0; component < size; component += 1) {
      out[component] = h00 * at(i0, component) + h10 * dt * slope(i0, component) + h01 * at(i1, component) + h11 * dt * slope(i1, component);
    }
    return (scalar ? out[0]! : out) as unknown as T;
  };
}
