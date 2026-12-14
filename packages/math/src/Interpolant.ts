/**
 * Interpolants over keyed samples: a sorted list of parameter positions
 * (usually times) and, for each position, `sampleSize` numbers. `evaluate(t)`
 * finds the pair of keys around `t` and blends their samples into a reused
 * result buffer.
 *
 * Shared rules for every class here:
 * - Before the first key the first sample is returned, after the last key the
 *   last sample (no extrapolation).
 * - A key's own value applies from its position onward: at a position shared
 *   by two keys the later key wins.
 * - `evaluate` returns the same `resultBuffer` object on every call. Copy it
 *   when a value has to outlive the next call.
 */

/** A readable list of numbers: a typed array or a plain array. */
export type InterpolantSamples = ArrayLike<number>;

/** A writable list of numbers that `evaluate` fills. */
export interface InterpolantBuffer {
  readonly length: number;
  [index: number]: number;
}

function createResultBuffer(sampleValues: InterpolantSamples, sampleSize: number): InterpolantBuffer {
  // Match the sample storage when it is a typed array, so a Float32Array track yields Float32Array results.
  const constructor = (sampleValues as { constructor?: unknown }).constructor;
  if (ArrayBuffer.isView(sampleValues) && typeof constructor === "function") {
    return new (constructor as new (length: number) => InterpolantBuffer)(sampleSize);
  }
  return new Float64Array(sampleSize);
}

/**
 * Base class of the interpolants. It owns the key lookup and leaves the blend
 * of one interval to `interpolate`. Sequential evaluation (playback) reuses
 * the previous interval and costs O(1); a jump costs O(log n).
 *
 * @example
 * import { Interpolant } from "@aura3d/engine/math";
 *
 * // A custom interpolant: ease in and out between keys.
 * class SmoothInterpolant extends Interpolant {
 *   protected interpolate(i1: number, t0: number, t: number, t1: number) {
 *     const s = (t - t0) / (t1 - t0);
 *     const weight = s * s * (3 - 2 * s);
 *     const size = this.valueSize, a = (i1 - 1) * size, b = i1 * size;
 *     for (let i = 0; i < size; i += 1) {
 *       this.resultBuffer[i] = this.sampleValues[a + i]! + (this.sampleValues[b + i]! - this.sampleValues[a + i]!) * weight;
 *     }
 *     return this.resultBuffer;
 *   }
 * }
 * const height = new SmoothInterpolant([0, 1], [0, 10], 1).evaluate(0.5)[0]; // 5
 */
export abstract class Interpolant<TSettings extends object = Record<string, never>> {
  /** Sorted key positions, one per key. */
  parameterPositions: InterpolantSamples;
  /** `valueSize` numbers per key, in key order. */
  sampleValues: InterpolantSamples;
  /** How many numbers one sample holds. */
  valueSize: number;
  /** Filled and returned by `evaluate`. */
  resultBuffer: InterpolantBuffer;
  /** Per-instance settings; `null` uses `defaultSettings`. */
  settings: Partial<TSettings> | null = null;
  /** Settings used for every field `settings` leaves out. */
  defaultSettings: TSettings = {} as TSettings;

  /** Optional evaluation keys and their indices into the original samples. */
  protected evaluationKeys?: { readonly positions: readonly number[]; readonly indices: readonly number[] };
  private cachedIndex = 0;
  private preparedIndex = -1;

  constructor(
    parameterPositions: InterpolantSamples,
    sampleValues: InterpolantSamples,
    sampleSize: number,
    resultBuffer?: InterpolantBuffer
  ) {
    if (!Number.isInteger(sampleSize) || sampleSize < 1) throw new RangeError("Interpolant sample size must be a positive integer");
    if (resultBuffer && resultBuffer.length < sampleSize) throw new RangeError("Interpolant result buffer is smaller than the sample size");
    this.parameterPositions = parameterPositions;
    this.sampleValues = sampleValues;
    this.valueSize = sampleSize;
    this.resultBuffer = resultBuffer ?? createResultBuffer(sampleValues, sampleSize);
  }

  /**
   * The value at position `t`, written into `resultBuffer` and returned.
   *
   * @example
   * import { LinearInterpolant } from "@aura3d/engine/math";
   *
   * const track = new LinearInterpolant([0, 2], [0, 0, 0, 4, 8, 12], 3);
   * const value = track.evaluate(1);
   * const position = [value[0], value[1], value[2]]; // [2, 4, 6]
   */
  evaluate(t: number): InterpolantBuffer {
    const keys = this.evaluationKeys;
    const positions = keys?.positions ?? this.parameterPositions;
    const count = positions.length;
    if (count === 0) throw new RangeError("Interpolant has no keys");
    // i1 is the first key strictly after t, so key i1 - 1 is the last key at or before t.
    const i1 = this.upperBound(t, positions);
    this.cachedIndex = i1;
    if (i1 === 0) return this.copySampleValue(keys?.indices[0] ?? 0);
    if (i1 === count) return this.copySampleValue(keys?.indices[count - 1] ?? count - 1);
    const t0 = positions[i1 - 1]!, t1 = positions[i1]!;
    if (i1 !== this.preparedIndex) {
      this.preparedIndex = i1;
      this.intervalChanged(i1, t0, t1);
    }
    return this.interpolate(i1, t0, t, t1);
  }

  /**
   * The effective settings: `settings` on top of `defaultSettings`.
   *
   * @example
   * import { CubicInterpolant } from "@aura3d/engine/math";
   *
   * const spline = new CubicInterpolant([0, 1, 2], [0, 1, 0], 1);
   * spline.getSettings().endingStart; // "zero-curvature"
   */
  getSettings(): TSettings {
    return this.settings ? { ...this.defaultSettings, ...this.settings } : this.defaultSettings;
  }

  /**
   * Forget cached per-interval work. Call it after editing `sampleValues`,
   * `parameterPositions` or `settings` in place.
   *
   * @example
   * import { CubicInterpolant } from "@aura3d/engine/math";
   *
   * const spline = new CubicInterpolant([0, 1, 2], [0, 1, 0], 1);
   * spline.settings = { endingStart: "zero-slope" };
   * spline.invalidate();
   */
  invalidate(): void {
    this.preparedIndex = -1;
    this.cachedIndex = 0;
  }

  /**
   * Copy the sample of key `index` into `resultBuffer` and return it.
   *
   * @example
   * import { LinearInterpolant } from "@aura3d/engine/math";
   *
   * const track = new LinearInterpolant([0, 1], [1, 2, 3, 4, 5, 6], 3);
   * track.copySampleValue(0); // the first key's value
   */
  copySampleValue(index: number): InterpolantBuffer {
    const size = this.valueSize, offset = index * size;
    for (let i = 0; i < size; i += 1) this.resultBuffer[i] = this.sampleValues[offset + i]!;
    return this.resultBuffer;
  }

  /**
   * Blend the samples of evaluation keys `i1 - 1` and `i1` for `t0 <= t < t1`
   * into `resultBuffer`. Unless overridden via `evaluationKeys`, these are the original keys.
   */
  protected abstract interpolate(i1: number, t0: number, t: number, t1: number): InterpolantBuffer;

  /** Called before `interpolate` whenever evaluation moves to another interval; override to precompute per-interval data. */
  protected intervalChanged(_i1: number, _t0: number, _t1: number): void {
    // Nothing to prepare by default.
  }

  private upperBound(t: number, positions: InterpolantSamples): number {
    const count = positions.length;
    // Playback usually stays in the interval of the previous call or moves to the next one.
    const cached = this.cachedIndex;
    if (cached > 0 && cached < count && positions[cached - 1]! <= t) {
      if (t < positions[cached]!) return cached;
      if (cached + 1 < count && t < positions[cached + 1]!) return cached + 1;
    }
    let low = 0, high = count;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (positions[middle]! <= t) low = middle + 1;
      else high = middle;
    }
    return low;
  }
}

/**
 * Straight-line interpolation between neighbouring keys, component by component.
 *
 * @example
 * import { LinearInterpolant } from "@aura3d/engine/math";
 *
 * const fade = new LinearInterpolant([0, 1, 3], [0, 10, 4], 1);
 * fade.evaluate(0.5)[0]; // 5
 * fade.evaluate(2)[0];   // 7
 */
export class LinearInterpolant extends Interpolant {
  protected interpolate(i1: number, t0: number, t: number, t1: number): InterpolantBuffer {
    const size = this.valueSize, values = this.sampleValues, result = this.resultBuffer;
    const offset1 = i1 * size, offset0 = offset1 - size;
    const weight1 = (t - t0) / (t1 - t0), weight0 = 1 - weight1;
    for (let i = 0; i < size; i += 1) result[i] = values[offset0 + i]! * weight0 + values[offset1 + i]! * weight1;
    return result;
  }
}

/**
 * Step interpolation: each key's value holds until the next key.
 *
 * @example
 * import { DiscreteInterpolant } from "@aura3d/engine/math";
 *
 * const visible = new DiscreteInterpolant([0, 1, 3], [1, 0, 1], 1);
 * visible.evaluate(0.99)[0]; // 1
 * visible.evaluate(1)[0];    // 0
 */
export class DiscreteInterpolant extends Interpolant {
  protected interpolate(i1: number): InterpolantBuffer {
    return this.copySampleValue(i1 - 1);
  }
}

/** How a cubic spline behaves at an end of the key list. */
export type CubicInterpolantEnding =
  /** The end tangent equals the slope of the end segment, as if the segment continued in a straight line past the key (the default). */
  | "zero-curvature"
  /** The curve is flat at the end key: its first derivative there is zero. */
  | "zero-slope"
  /** The keys loop: the end tangent also uses the segment at the other end. The first and last samples should be equal. */
  | "wrap-around";

/** Settings of `CubicInterpolant`. */
export interface CubicInterpolantSettings {
  endingStart: CubicInterpolantEnding;
  endingEnd: CubicInterpolantEnding;
}

/** One end tangent of an interval: `0.5 * intervalSlope + weight * (sample[key] - sample[origin]) / span`. */
interface TangentTerm {
  key: number;
  origin: number;
  span: number;
  weight: number;
}

/**
 * Smooth cubic spline through every distinct key position. Each run of equal
 * positions contributes its last sample. Between two keys it is the cubic
 * Hermite curve whose tangent at each key is the average of the slopes of the
 * two segments meeting there, so the first derivative is continuous across
 * keys. The tangent at the first and last key follows `settings.endingStart`
 * and `settings.endingEnd`; call `invalidate()` after changing them.
 * "zero-slope" gives a first derivative of exactly zero at that end key, at
 * the start and at the end alike.
 *
 * @example
 * import { CubicInterpolant } from "@aura3d/engine/math";
 *
 * const path = new CubicInterpolant([0, 1, 3, 4], [0, 10, 4, 8], 1);
 * path.evaluate(1.5)[0]; // 10 (the straight line gives 8.5)
 * path.settings = { endingStart: "zero-slope", endingEnd: "zero-slope" }; // ease out of and into the ends
 * path.invalidate();
 */
export class CubicInterpolant extends Interpolant<CubicInterpolantSettings> {
  private readonly startTerm: TangentTerm = { key: 0, origin: 0, span: 1, weight: 0 };
  private readonly endTerm: TangentTerm = { key: 0, origin: 0, span: 1, weight: 0 };
  private indexedPositions: InterpolantSamples;

  constructor(
    parameterPositions: InterpolantSamples,
    sampleValues: InterpolantSamples,
    sampleSize: number,
    resultBuffer?: InterpolantBuffer
  ) {
    super(parameterPositions, sampleValues, sampleSize, resultBuffer);
    this.defaultSettings = { endingStart: "zero-curvature", endingEnd: "zero-curvature" };
    this.indexedPositions = parameterPositions;
    this.indexDistinctKeys();
  }

  override evaluate(t: number): InterpolantBuffer {
    if (this.indexedPositions !== this.parameterPositions) this.invalidate();
    return super.evaluate(t);
  }

  override invalidate(): void {
    super.invalidate();
    this.indexDistinctKeys();
  }

  private indexDistinctKeys(): void {
    const positions = this.indexedPositions = this.parameterPositions;
    this.evaluationKeys = undefined;
    for (let i = 1; i < positions.length; i += 1) {
      if (positions[i] !== positions[i - 1]) continue;

      // Keep the original sample storage and allocate an index only for duplicate keys.
      const distinct: number[] = [], indices: number[] = [];
      for (let key = 0; key < positions.length; key += 1) {
        const position = positions[key]!;
        if (key + 1 < positions.length && position === positions[key + 1]) continue;
        distinct.push(position);
        indices.push(key);
      }
      this.evaluationKeys = { positions: distinct, indices };
      return;
    }
  }

  protected intervalChanged(i1: number, t0: number, t1: number): void {
    const positions = this.evaluationKeys?.positions ?? this.parameterPositions;
    const last = positions.length - 1;
    const settings = this.getSettings();
    const i0 = i1 - 1;
    const span = t1 - t0;
    const start = this.startTerm, end = this.endTerm;

    if (i0 > 0) {
      // Interior key: the other half of the tangent is the slope of the previous segment.
      start.key = i0 - 1; start.origin = i0; start.span = positions[i0 - 1]! - t0; start.weight = 0.5;
    } else if (settings.endingStart === "wrap-around") {
      // The segment before the first key is the last segment of the loop.
      start.key = last - 1; start.origin = last; start.span = positions[last - 1]! - positions[last]!; start.weight = 0.5;
    } else {
      // Adding the interval slope again gives it in full; subtracting it gives zero.
      start.key = i1; start.origin = i0; start.span = span;
      start.weight = settings.endingStart === "zero-slope" ? -0.5 : 0.5;
    }

    if (i1 < last) {
      end.key = i1 + 1; end.origin = i1; end.span = positions[i1 + 1]! - t1; end.weight = 0.5;
    } else if (settings.endingEnd === "wrap-around") {
      // The segment after the last key is the first segment of the loop.
      end.key = 1; end.origin = 0; end.span = positions[1]! - positions[0]!; end.weight = 0.5;
    } else {
      end.key = i1; end.origin = i0; end.span = span;
      end.weight = settings.endingEnd === "zero-slope" ? -0.5 : 0.5;
    }
  }

  protected interpolate(i1: number, t0: number, t: number, t1: number): InterpolantBuffer {
    const size = this.valueSize, values = this.sampleValues, result = this.resultBuffer;
    const indices = this.evaluationKeys?.indices;
    const i0 = i1 - 1;
    const offset1 = (indices?.[i1] ?? i1) * size, offset0 = (indices?.[i0] ?? i0) * size;
    const span = t1 - t0;
    const s = (t - t0) / span, s2 = s * s, s3 = s2 * s;
    // Cubic Hermite basis on the unit interval.
    const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
    const start = this.startTerm, end = this.endTerm;
    const startKey = (indices?.[start.key] ?? start.key) * size, startOrigin = (indices?.[start.origin] ?? start.origin) * size;
    const endKey = (indices?.[end.key] ?? end.key) * size, endOrigin = (indices?.[end.origin] ?? end.origin) * size;
    for (let i = 0; i < size; i += 1) {
      const v0 = values[offset0 + i]!, v1 = values[offset1 + i]!;
      const halfSlope = 0.5 * (v1 - v0) / span;
      const m0 = halfSlope + start.weight * (values[startKey + i]! - values[startOrigin + i]!) / start.span;
      const m1 = halfSlope + end.weight * (values[endKey + i]! - values[endOrigin + i]!) / end.span;
      result[i] = h00 * v0 + h10 * span * m0 + h01 * v1 + h11 * span * m1;
    }
    return result;
  }
}

/**
 * Spherical linear interpolation of unit quaternions stored as `x, y, z, w`.
 * It takes the shorter arc and keeps unit length. `sampleSize` is 4, or a
 * multiple of 4 to interpolate several quaternions per key.
 *
 * @example
 * import { QuaternionLinearInterpolant } from "@aura3d/engine/math";
 *
 * const half = Math.SQRT1_2;
 * const turn = new QuaternionLinearInterpolant([0, 2], [0, 0, 0, 1, 0, half, 0, half], 4);
 * turn.evaluate(1); // [0, 0.3827, 0, 0.9239]: 45 degrees about +Y
 */
export class QuaternionLinearInterpolant extends Interpolant {
  /** Normalize each source group before interpolation and at endpoints.
   * A zero quaternion denotes identity. Source keys are never rewritten. */
  private readUnit(offset: number, target: Float64Array): void {
    const values = this.sampleValues;
    const x = values[offset]!, y = values[offset + 1]!, z = values[offset + 2]!, w = values[offset + 3]!;
    const scale = Math.max(Math.abs(x), Math.abs(y), Math.abs(z), Math.abs(w));
    if (!Number.isFinite(scale)) throw new RangeError("Quaternion keys must be finite");
    if (!scale) {
      target.fill(0);
      target[3] = 1;
      return;
    }
    const length = Math.hypot(x / scale, y / scale, z / scale, w / scale);
    target[0] = x / scale / length;
    target[1] = y / scale / length;
    target[2] = z / scale / length;
    target[3] = w / scale / length;
  }

  private readonly left = new Float64Array(4);
  private readonly right = new Float64Array(4);

  override copySampleValue(index: number): InterpolantBuffer {
    for (let group = 0; group < this.valueSize; group += 4) {
      this.readUnit(index * this.valueSize + group, this.left);
      for (let i = 0; i < 4; i++) this.resultBuffer[group + i] = this.left[i]!;
    }
    return this.resultBuffer;
  }

  constructor(
    parameterPositions: InterpolantSamples,
    sampleValues: InterpolantSamples,
    sampleSize = 4,
    resultBuffer?: InterpolantBuffer
  ) {
    if (sampleSize % 4 !== 0) throw new RangeError("Quaternion interpolant sample size must be a multiple of 4");
    super(parameterPositions, sampleValues, sampleSize, resultBuffer);
  }

  protected interpolate(i1: number, t0: number, t: number, t1: number): InterpolantBuffer {
    const size = this.valueSize, result = this.resultBuffer;
    const alpha = (t - t0) / (t1 - t0);
    for (let group = 0; group < size; group += 4) {
      const a = (i1 - 1) * size + group, b = i1 * size + group;
      this.readUnit(a, this.left);
      this.readUnit(b, this.right);
      const ax = this.left[0]!, ay = this.left[1]!, az = this.left[2]!, aw = this.left[3]!;
      let bx = this.right[0]!, by = this.right[1]!, bz = this.right[2]!, bw = this.right[3]!;
      let cosine = ax * bx + ay * by + az * bz + aw * bw;
      // q and -q are the same rotation: flip one end to travel the shorter arc.
      if (cosine < 0) { cosine = -cosine; bx = -bx; by = -by; bz = -bz; bw = -bw; }
      let weightA: number, weightB: number;
      if (cosine < 0.9995) {
        const angle = Math.acos(cosine), sine = Math.sin(angle);
        weightA = Math.sin((1 - alpha) * angle) / sine;
        weightB = Math.sin(alpha * angle) / sine;
      } else {
        // Nearly parallel: the sine ratio is ill-conditioned, so blend linearly and renormalise.
        weightA = 1 - alpha;
        weightB = alpha;
      }
      const x = weightA * ax + weightB * bx, y = weightA * ay + weightB * by;
      const z = weightA * az + weightB * bz, w = weightA * aw + weightB * bw;
      const length = Math.hypot(x, y, z, w);
      if (length === 0) {
        result[group] = 0; result[group + 1] = 0; result[group + 2] = 0; result[group + 3] = 1;
      } else {
        result[group] = x / length; result[group + 1] = y / length;
        result[group + 2] = z / length; result[group + 3] = w / length;
      }
    }
    return result;
  }
}

export interface BezierHandleAdjustment {
  readonly key: number;
  readonly component: number;
  readonly handle: "in" | "out";
  readonly time: number;
  readonly adjustedTime: number;
}

/** The two control-point arrays of `BezierInterpolant`. */
export interface BezierInterpolantTangents {
  /** Out-of-segment handle times are clamped by default. */
  readonly handlePolicy?: "clamp" | "reject";
  /** Incoming handle of every key and component as `(time, value)` pairs: `keys * sampleSize * 2` numbers. */
  readonly inTangents?: InterpolantSamples;
  /** Outgoing handle of every key and component as `(time, value)` pairs: `keys * sampleSize * 2` numbers. */
  readonly outTangents?: InterpolantSamples;
}

/**
 * Cubic Bezier interpolation with two-dimensional handles, the animation
 * curve used by Maya, Blender and COLLADA. Between keys A and B each
 * component follows the Bezier curve with control points
 * `(timeA, valueA)`, A's outgoing handle, B's incoming handle and
 * `(timeB, valueB)`; the value at `t` is the curve's value where its time
 * coordinate equals `t`.
 *
 * Handles are absolute `(time, value)` positions, laid out per key and then
 * per component: `[k0c0 time, k0c0 value, k0c1 time, k0c1 value, ..., k1c0 time, ...]`.
 * A handle whose time lies outside its segment would fold the curve back in
 * time and give several values for one `t`. Handle times are therefore
 * clamped into their segment, so every `t` has exactly one value. Without
 * handle arrays the interpolation is linear.
 *
 * @example
 * import { BezierInterpolant } from "@aura3d/engine/math";
 *
 * // One component, keys at t = 0 and t = 1, ease in and ease out.
 * const ease = new BezierInterpolant([0, 1], [0, 10], 1, undefined, {
 *   outTangents: [0.4, 0, 1.4, 10],
 *   inTangents: [-0.4, 0, 0.6, 10]
 * });
 * ease.evaluate(0.5)[0]; // 5
 * ease.evaluate(0.25)[0]; // about 1.35: slower than the linear 2.5
 */
export class BezierInterpolant extends Interpolant {
  readonly handlePolicy: "clamp" | "reject";
  /** Adjustments detected at import or most recent invalidate(). */
  readonly adjustments: BezierHandleAdjustment[] = [];
  /** Incoming handles; see the class description for the layout. */
  inTangents?: InterpolantSamples;
  /** Outgoing handles; see the class description for the layout. */
  outTangents?: InterpolantSamples;

  constructor(
    parameterPositions: InterpolantSamples,
    sampleValues: InterpolantSamples,
    sampleSize: number,
    resultBuffer?: InterpolantBuffer,
    tangents: BezierInterpolantTangents = {}
  ) {
    super(parameterPositions, sampleValues, sampleSize, resultBuffer);
    this.inTangents = tangents.inTangents;
    this.outTangents = tangents.outTangents;
    this.handlePolicy = tangents.handlePolicy ?? "clamp";
    this.checkHandles();
  }

  override invalidate(): void {
    super.invalidate();
    this.checkHandles();
  }

  private checkHandles(): void {
    this.adjustments.length = 0;
    if (!this.inTangents || !this.outTangents) return;
    const keys = this.parameterPositions;
    for (let i = 1; i < keys.length; i++) {
      for (const handle of ["in", "out"] as const) {
        const key = handle === "in" ? i : i - 1;
        const data = handle === "in" ? this.inTangents : this.outTangents;
        for (let component = 0; component < this.valueSize; component++) {
          const offset = 2 * (key * this.valueSize + component);
          const time = data[offset]!;
          if (!Number.isFinite(time) || !Number.isFinite(data[offset + 1])) throw new RangeError("Bezier handles must be finite pairs");
          const adjustedTime = Math.min(keys[i]!, Math.max(keys[i - 1]!, time));
          if (time === adjustedTime) continue;
          if (this.handlePolicy === "reject") throw new RangeError(`Bezier ${handle} handle outside segment at key ${key}, component ${component}`);
          this.adjustments.push({ key, component, handle, time, adjustedTime });
        }
      }
    }
  }

  protected interpolate(i1: number, t0: number, t: number, t1: number): InterpolantBuffer {
    const size = this.valueSize, values = this.sampleValues, result = this.resultBuffer;
    const offset1 = i1 * size, offset0 = offset1 - size;
    const inTangents = this.inTangents, outTangents = this.outTangents;
    const span = t1 - t0;
    const linear = (t - t0) / span;
    for (let i = 0; i < size; i += 1) {
      const v0 = values[offset0 + i]!, v1 = values[offset1 + i]!;
      if (!inTangents || !outTangents) {
        result[i] = v0 + (v1 - v0) * linear;
        continue;
      }
      const out = (offset0 + i) * 2, into = (offset1 + i) * 2;
      // Clamping the handle times makes the time coordinate monotonic, so exactly one curve point has time t.
      const c1t = Math.min(t1, Math.max(t0, outTangents[out]!));
      const c2t = Math.min(t1, Math.max(t0, inTangents[into]!));
      const u = solveBezierParameter(0, (c1t - t0) / span, (c2t - t0) / span, 1, linear, linear);
      const w = 1 - u;
      result[i] = w * w * w * v0 + 3 * w * w * u * outTangents[out + 1]! + 3 * w * u * u * inTangents[into + 1]! + u * u * u * v1;
    }
    return result;
  }
}

/**
 * Solve `B(u) = target` on [0, 1] for the cubic Bezier with control values
 * p0 <= p1, p2 <= p3 (a non-decreasing polynomial). Newton steps are kept
 * inside a shrinking bracket, so the result is always the bracketed root.
 */
function solveBezierParameter(p0: number, p1: number, p2: number, p3: number, target: number, guess: number): number {
  let low = 0, high = 1;
  let u = Math.min(1, Math.max(0, guess));
  for (let iteration = 0; iteration < 32; iteration += 1) {
    const w = 1 - u;
    const value = w * w * w * p0 + 3 * w * w * u * p1 + 3 * w * u * u * p2 + u * u * u * p3;
    const error = value - target;
    if (Math.abs(error) <= 1e-12 * Math.max(1, Math.abs(target))) return u;
    if (error > 0) high = u;
    else low = u;
    const derivative = 3 * w * w * (p1 - p0) + 6 * w * u * (p2 - p1) + 3 * u * u * (p3 - p2);
    const next = derivative > 0 ? u - error / derivative : NaN;
    // Fall back to bisection when Newton leaves the bracket or the slope is flat.
    u = next > low && next < high ? next : (low + high) / 2;
    if (high - low <= 1e-15) break;
  }
  return u;
}
