/**
 * three.js r187 parity for the keyed-sample interpolants in `@aura3d/math`:
 * Interpolant (base), LinearInterpolant, DiscreteInterpolant, CubicInterpolant,
 * QuaternionLinearInterpolant and BezierInterpolant.
 *
 * Every expected value is computed by hand in a comment, comes from an
 * independent reference written in this file, or is a mathematical identity,
 * so each can be checked without any other engine.
 *
 * Disclosure: while writing the implementation its output was also compared
 * with three 0.187.0 run as a black box in a scratch directory outside the
 * repository. Two deliberate differences from that engine are tested here:
 * a "zero-slope" ending gives a zero derivative at the last key as well as
 * the first, and Bezier handle times are clamped into their segment. None of
 * that engine's output or source is stored in this repository.
 */
import { describe, expect, it } from "vitest";
import {
  BezierInterpolant,
  CubicInterpolant,
  DiscreteInterpolant,
  Interpolant,
  LinearInterpolant,
  QuaternionLinearInterpolant,
  type InterpolantBuffer
} from "../../../packages/math/src/index";

/** Deterministic generator so failures reproduce. */
function mulberry(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TIMES = [0, 1, 3, 4];
const VALUES = [0, 10, 4, 8];

/** Central-difference derivative of a scalar interpolant. */
function slope(interpolant: Interpolant<object>, t: number, h = 1e-6): number {
  const after = interpolant.evaluate(t + h)[0]!;
  const before = interpolant.evaluate(t - h)[0]!;
  return (after - before) / (2 * h);
}

/** One-sided derivative, for the ends of the key list where the value is held outside. */
function oneSidedSlope(interpolant: Interpolant<object>, t: number, direction: 1 | -1, h = 1e-6): number {
  const near = interpolant.evaluate(t)[0]!;
  const far = interpolant.evaluate(t + direction * h)[0]!;
  return (far - near) / (direction * h);
}

describe("Interpolant base class", () => {
  class CountingLinear extends Interpolant {
    intervals: number[] = [];
    protected intervalChanged(i1: number): void {
      this.intervals.push(i1);
    }
    protected interpolate(i1: number, t0: number, t: number, t1: number): InterpolantBuffer {
      const weight = (t - t0) / (t1 - t0);
      this.resultBuffer[0] = this.sampleValues[i1 - 1]! * (1 - weight) + this.sampleValues[i1]! * weight;
      return this.resultBuffer;
    }
  }

  it("holds the first sample before the first key and the last sample after the last key", () => {
    const track = new CountingLinear(TIMES, VALUES, 1);
    expect(track.evaluate(-5)[0]).toBe(0);
    expect(track.evaluate(4)[0]).toBe(8);
    expect(track.evaluate(99)[0]).toBe(8);
    // Outside the keys, and exactly on the last key, no interval is blended.
    expect(track.intervals).toEqual([]);
    // The first key itself starts the first interval.
    expect(track.evaluate(0)[0]).toBe(0);
    expect(track.intervals).toEqual([1]);
  });

  it("calls intervalChanged once per interval visited, not once per evaluation", () => {
    const track = new CountingLinear(TIMES, VALUES, 1);
    for (const t of [0.1, 0.2, 0.9, 1.0, 1.5, 2.9, 3.0, 3.5, 3.9]) track.evaluate(t);
    expect(track.intervals).toEqual([1, 2, 3]);
    track.evaluate(0.5);
    expect(track.intervals).toEqual([1, 2, 3, 1]);
  });

  it("finds the same interval for sequential, backward and random access as a linear scan", () => {
    const random = mulberry(7);
    const times: number[] = [];
    let time = 0;
    for (let i = 0; i < 200; i += 1) { time += 0.01 + random(); times.push(time); }
    const values = times.map((_, index) => index);
    const track = new CountingLinear(times, values, 1);
    const reference = (t: number): number => {
      if (t < times[0]!) return values[0]!;
      for (let i = times.length - 1; i >= 0; i -= 1) {
        if (times[i]! <= t) {
          if (i === times.length - 1) return values[i]!;
          const weight = (t - times[i]!) / (times[i + 1]! - times[i]!);
          return values[i]! * (1 - weight) + values[i + 1]! * weight;
        }
      }
      return values[0]!;
    };
    const queries: number[] = [];
    for (let t = -1; t < time + 1; t += 0.37) queries.push(t);            // forward playback
    for (let t = time + 1; t > -1; t -= 0.53) queries.push(t);            // reverse playback
    for (let i = 0; i < 500; i += 1) queries.push(random() * (time + 2) - 1); // scrubbing
    for (const key of times) queries.push(key);                            // exactly on keys
    for (const t of queries) expect(track.evaluate(t)[0]).toBeCloseTo(reference(t), 9);
  });

  it("returns the same result buffer every call and uses the one supplied", () => {
    const buffer = new Float64Array(1);
    const track = new LinearInterpolant(TIMES, VALUES, 1, buffer);
    expect(track.resultBuffer).toBe(buffer);
    expect(track.evaluate(0.5)).toBe(buffer);
    expect(track.evaluate(2)).toBe(buffer);
    expect(buffer[0]).toBe(7);
  });

  it("allocates a result buffer of the sample array's type, or Float64Array for plain arrays", () => {
    expect(new LinearInterpolant(new Float32Array([0, 1]), new Float32Array([0, 1]), 1).resultBuffer).toBeInstanceOf(Float32Array);
    expect(new LinearInterpolant([0, 1], [0, 1], 1).resultBuffer).toBeInstanceOf(Float64Array);
    expect(new LinearInterpolant([0, 1], [0, 0, 0, 1, 1, 1], 3).resultBuffer.length).toBe(3);
  });

  it("lets the later of two keys at the same position win", () => {
    const track = new LinearInterpolant([0, 1, 1, 2], [0, 1, 5, 6], 1);
    expect(track.evaluate(0.5)[0]).toBe(0.5);
    expect(track.evaluate(1)[0]).toBe(5);
    expect(track.evaluate(1.5)[0]).toBe(5.5);
  });

  it("handles a single key and rejects an empty key list or a bad sample size", () => {
    const single = new LinearInterpolant([2], [7], 1);
    expect([single.evaluate(0)[0], single.evaluate(2)[0], single.evaluate(9)[0]]).toEqual([7, 7, 7]);
    expect(() => new LinearInterpolant([], [], 1).evaluate(0)).toThrow(/no keys/);
    expect(() => new LinearInterpolant([0], [0], 0)).toThrow(/sample size/);
    expect(() => new LinearInterpolant([0], [0], 1.5)).toThrow(/sample size/);
  });

  it("copySampleValue copies one key's sample", () => {
    const track = new LinearInterpolant([0, 1], [1, 2, 3, 4, 5, 6], 3);
    expect(Array.from(track.copySampleValue(1))).toEqual([4, 5, 6]);
    expect(Array.from(track.copySampleValue(0))).toEqual([1, 2, 3]);
  });
});

describe("LinearInterpolant", () => {
  it("matches hand-computed values", () => {
    const track = new LinearInterpolant(TIMES, VALUES, 1);
    expect(track.evaluate(0.25)[0]).toBe(2.5);   // 0 + (10 - 0) * 0.25
    expect(track.evaluate(1)[0]).toBe(10);
    expect(track.evaluate(1.5)[0]).toBe(8.5);    // 10 + (4 - 10) * 0.25
    expect(track.evaluate(2)[0]).toBe(7);        // 10 + (4 - 10) * 0.5
    expect(track.evaluate(3.5)[0]).toBe(6);      // 4 + (8 - 4) * 0.5
  });

  it("interpolates every component of a sample", () => {
    const track = new LinearInterpolant([0, 2], [1, 2, 5, 10], 2);
    expect(Array.from(track.evaluate(0.5))).toEqual([2, 4]); // 1 + 4 * 0.25, 2 + 8 * 0.25
  });

  it("reproduces a straight line exactly at any position", () => {
    const times = [0, 0.5, 2, 2.25, 7];
    const track = new LinearInterpolant(times, times.map((t) => 3 * t - 4), 1);
    for (const t of [0.1, 0.5, 1.3, 2.1, 5.5, 6.999]) expect(track.evaluate(t)[0]).toBeCloseTo(3 * t - 4, 12);
  });
});

describe("DiscreteInterpolant", () => {
  it("holds each key's value until the next key", () => {
    const track = new DiscreteInterpolant(TIMES, VALUES, 1);
    expect(track.evaluate(0.999)[0]).toBe(0);
    expect(track.evaluate(1)[0]).toBe(10);
    expect(track.evaluate(2.999)[0]).toBe(10);
    expect(track.evaluate(3)[0]).toBe(4);
    expect(track.evaluate(3.999)[0]).toBe(4);
    expect(track.evaluate(4)[0]).toBe(8);
  });

  it("copies whole samples", () => {
    const track = new DiscreteInterpolant([0, 1], [1, 2, 3, 4, 5, 6], 3);
    expect(Array.from(track.evaluate(0.7))).toEqual([1, 2, 3]);
    expect(Array.from(track.evaluate(1))).toEqual([4, 5, 6]);
  });
});

describe("CubicInterpolant", () => {
  /**
   * Independent reference: cubic Hermite with the tangent at each interior key
   * equal to the average of the two neighbouring segment slopes, and the given
   * tangents at the two end keys.
   */
  function hermiteReference(times: readonly number[], values: readonly number[], t: number, startTangent: number, endTangent: number): number {
    const last = times.length - 1;
    const segmentSlope = (i: number) => (values[i + 1]! - values[i]!) / (times[i + 1]! - times[i]!);
    const tangent = (i: number) => i === 0 ? startTangent : i === last ? endTangent : (segmentSlope(i - 1) + segmentSlope(i)) / 2;
    let i = 0;
    while (i < last - 1 && t >= times[i + 1]!) i += 1;
    const h = times[i + 1]! - times[i]!;
    const s = (t - times[i]!) / h;
    return (2 * s ** 3 - 3 * s ** 2 + 1) * values[i]! + (s ** 3 - 2 * s ** 2 + s) * h * tangent(i)
      + (-2 * s ** 3 + 3 * s ** 2) * values[i + 1]! + (s ** 3 - s ** 2) * h * tangent(i + 1);
  }

  it("matches a hand-computed value in an interior interval", () => {
    // Interval [1, 3], t = 1.5, s = 0.25, h = 2.
    // Tangent at key 1: ((10 - 0) / 1 + (4 - 10) / 2) / 2 = 3.5; at key 2: ((4 - 10) / 2 + (8 - 4) / 1) / 2 = 0.5.
    // Basis: h00 = 0.84375, h10 = 0.140625, h01 = 0.15625, h11 = -0.046875.
    // 0.84375 * 10 + 0.140625 * 2 * 3.5 + 0.15625 * 4 - 0.046875 * 2 * 0.5 = 8.4375 + 0.984375 + 0.625 - 0.046875 = 10.
    const spline = new CubicInterpolant(TIMES, VALUES, 1);
    expect(spline.evaluate(1.5)[0]).toBeCloseTo(10, 12);
  });

  it("uses the last sample at each repeated time on forward and reverse seeks", () => {
    const times = new Float32Array([0, 0, 1, 1, 2, 2, 2]);
    const values = new Float32Array([-1, 0, 3, 4, 6, 7, 8]);
    const buffer = new Float64Array(1);
    const spline = new CubicInterpolant(times, values, 1, buffer);
    const reference = new CubicInterpolant([0, 1, 2], [0, 4, 8], 1);
    const seeks = [-1, 0, 0.5, 1, 1.5, 2, 3, 1.5, 1, 0.5, 0];
    for (const time of seeks) {
      expect(spline.evaluate(time)).toBe(buffer);
      expect(buffer[0]).toBeCloseTo(reference.evaluate(time)[0]!, 12);
    }
    expect(spline.parameterPositions).toBe(times);
    expect(spline.sampleValues).toBe(values);
    expect(spline.copySampleValue(2)[0]).toBe(3);
  });

  it("reindexes edits across wrap boundaries, including a track with one distinct key", () => {
    const times = [0, 1, 2, 3, 4, 5, 6];
    const values = [99, 0, 99, 4, 5, 99, 0];
    const spline = new CubicInterpolant(times, values, 1);
    const reference = new CubicInterpolant([0, 1, 2, 3], [0, 4, 5, 0], 1);
    spline.evaluate(0.5);
    times.splice(0, times.length, 0, 0, 1, 1, 2, 3, 3);
    spline.settings = reference.settings = { endingStart: "wrap-around", endingEnd: "wrap-around" };
    spline.invalidate();
    for (const time of [0.5, 2.5, 0.25]) {
      expect(spline.evaluate(time)[0]).toBeCloseTo(reference.evaluate(time)[0]!, 12);
    }
    spline.parameterPositions = times.map(() => 1);
    values[6] = 12;
    expect([-1, 1, 2].map(time => spline.evaluate(time)[0])).toEqual([12, 12, 12]);
  });

  it("passes through every key", () => {
    const spline = new CubicInterpolant(TIMES, VALUES, 1);
    TIMES.forEach((time, index) => expect(spline.evaluate(time)[0]).toBeCloseTo(VALUES[index]!, 12));
  });

  it("has a continuous first derivative across interior keys, unlike the linear interpolant", () => {
    const spline = new CubicInterpolant(TIMES, VALUES, 1);
    const linear = new LinearInterpolant(TIMES, VALUES, 1);
    for (const key of [1, 3]) {
      const before = (spline.evaluate(key)[0]! - spline.evaluate(key - 1e-6)[0]!) / 1e-6;
      const after = (spline.evaluate(key + 1e-6)[0]! - spline.evaluate(key)[0]!) / 1e-6;
      expect(before).toBeCloseTo(after, 3);
      const linearBefore = (linear.evaluate(key)[0]! - linear.evaluate(key - 1e-6)[0]!) / 1e-6;
      const linearAfter = (linear.evaluate(key + 1e-6)[0]! - linear.evaluate(key)[0]!) / 1e-6;
      expect(Math.abs(linearBefore - linearAfter)).toBeGreaterThan(1);
    }
    // The interior tangents are the averages computed above.
    expect(slope(spline, 1)).toBeCloseTo(3.5, 4);
    expect(slope(spline, 3)).toBeCloseTo(0.5, 4);
  });

  it("defaults both endings to zero-curvature: the end tangent is the end segment's slope", () => {
    const spline = new CubicInterpolant(TIMES, VALUES, 1);
    expect(spline.getSettings()).toEqual({ endingStart: "zero-curvature", endingEnd: "zero-curvature" });
    expect(spline.settings).toBeNull();
    expect(oneSidedSlope(spline, 0, 1)).toBeCloseTo(10, 3);  // (10 - 0) / 1
    expect(oneSidedSlope(spline, 4, -1)).toBeCloseTo(4, 3);  // (8 - 4) / 1
    for (const t of [0.1, 0.5, 0.9, 1.2, 2.2, 3.1, 3.6, 3.95]) {
      expect(spline.evaluate(t)[0]).toBeCloseTo(hermiteReference(TIMES, VALUES, t, 10, 4), 10);
    }
  });

  it("zero-slope makes the derivative zero at that end key, at the start and at the end", () => {
    const spline = new CubicInterpolant(TIMES, VALUES, 1);
    spline.settings = { endingStart: "zero-slope", endingEnd: "zero-slope" };
    expect(oneSidedSlope(spline, 0, 1)).toBeCloseTo(0, 3);
    expect(oneSidedSlope(spline, 4, -1)).toBeCloseTo(0, 3);
    for (const t of [0.1, 0.5, 0.9, 2.2, 3.1, 3.6, 3.95]) {
      expect(spline.evaluate(t)[0]).toBeCloseTo(hermiteReference(TIMES, VALUES, t, 0, 0), 10);
    }
    // Interior intervals do not depend on the endings.
    expect(spline.evaluate(1.5)[0]).toBeCloseTo(10, 12);
  });

  it("applies the two endings independently", () => {
    const spline = new CubicInterpolant(TIMES, VALUES, 1);
    spline.settings = { endingEnd: "zero-slope" };
    expect(spline.getSettings()).toEqual({ endingStart: "zero-curvature", endingEnd: "zero-slope" });
    expect(oneSidedSlope(spline, 0, 1)).toBeCloseTo(10, 3);
    expect(oneSidedSlope(spline, 4, -1)).toBeCloseTo(0, 3);
  });

  it("wrap-around joins the two ends with one shared tangent", () => {
    const values = [2, 10, 4, 2]; // first and last samples equal, as a loop requires
    const spline = new CubicInterpolant(TIMES, values, 1);
    spline.settings = { endingStart: "wrap-around", endingEnd: "wrap-around" };
    // Shared tangent: average of the last segment (2 - 4) / 1 = -2 and the first segment (10 - 2) / 1 = 8, which is 3.
    expect(oneSidedSlope(spline, 0, 1)).toBeCloseTo(3, 3);
    expect(oneSidedSlope(spline, 4, -1)).toBeCloseTo(3, 3);
    for (const t of [0.25, 0.5, 0.75, 3.25, 3.5, 3.75]) {
      expect(spline.evaluate(t)[0]).toBeCloseTo(hermiteReference(TIMES, values, t, 3, 3), 10);
    }
  });

  it("reproduces a straight line exactly", () => {
    const times = [0, 0.5, 2, 2.25, 7];
    const spline = new CubicInterpolant(times, times.map((t) => 3 * t - 4), 1);
    for (const t of [0.1, 0.5, 1.3, 2.1, 5.5, 6.999]) expect(spline.evaluate(t)[0]).toBeCloseTo(3 * t - 4, 10);
  });

  it("interpolates each component of a sample on its own", () => {
    const xs = [0, 10, 4, 8], ys = [1, -2, 5, 0];
    const both = new CubicInterpolant(TIMES, xs.flatMap((x, i) => [x, ys[i]!]), 2);
    const onlyX = new CubicInterpolant(TIMES, xs, 1), onlyY = new CubicInterpolant(TIMES, ys, 1);
    for (const t of [0.3, 1.7, 3.4]) {
      const [x, y] = Array.from(both.evaluate(t));
      expect(x).toBeCloseTo(onlyX.evaluate(t)[0]!, 12);
      expect(y).toBeCloseTo(onlyY.evaluate(t)[0]!, 12);
    }
  });

  it("works with two keys, where it is the straight line", () => {
    const spline = new CubicInterpolant([0, 2], [1, 5], 1);
    expect(spline.evaluate(0.5)[0]).toBeCloseTo(2, 12);
    expect(spline.evaluate(1.5)[0]).toBeCloseTo(4, 12);
  });

  it("invalidate applies settings changed after an interval was prepared", () => {
    const spline = new CubicInterpolant(TIMES, VALUES, 1);
    const before = spline.evaluate(0.5)[0]!;
    spline.settings = { endingStart: "zero-slope" };
    spline.invalidate();
    const after = spline.evaluate(0.5)[0]!;
    expect(before).toBeCloseTo(hermiteReference(TIMES, VALUES, 0.5, 10, 4), 10);
    expect(after).toBeCloseTo(hermiteReference(TIMES, VALUES, 0.5, 0, 4), 10);
    expect(Math.abs(after - before)).toBeGreaterThan(0.5);
  });
});

describe("QuaternionLinearInterpolant", () => {
  const aboutY = (radians: number): number[] => [0, Math.sin(radians / 2), 0, Math.cos(radians / 2)];
  const length = (q: ArrayLike<number>, offset = 0): number => Math.hypot(q[offset]!, q[offset + 1]!, q[offset + 2]!, q[offset + 3]!);

  it("returns the end quaternions at the ends and the halfway rotation in the middle", () => {
    const track = new QuaternionLinearInterpolant([0, 2], [...aboutY(0), ...aboutY(Math.PI / 2)]);
    expect(Array.from(track.evaluate(0))).toEqual(aboutY(0));
    expect(Array.from(track.evaluate(2))).toEqual(aboutY(Math.PI / 2));
    // Halfway between 0 and 90 degrees about +Y is 45 degrees about +Y.
    const middle = Array.from(track.evaluate(1));
    aboutY(Math.PI / 4).forEach((value, index) => expect(middle[index]).toBeCloseTo(value, 12));
  });

  it("keeps unit length and turns at a constant rate", () => {
    const track = new QuaternionLinearInterpolant([0, 2], [...aboutY(0.2), ...aboutY(2.6)]);
    for (let t = 0; t <= 2; t += 0.125) {
      const q = track.evaluate(t);
      expect(length(q)).toBeCloseTo(1, 12);
      // The rotation angle about +Y grows linearly from 0.2 to 2.6 radians.
      expect(2 * Math.atan2(q[1]!, q[3]!)).toBeCloseTo(0.2 + (2.6 - 0.2) * (t / 2), 10);
    }
  });

  it("takes the shorter arc when the end quaternion is stored with the opposite sign", () => {
    const end = aboutY(Math.PI / 2).map((value) => -value); // the same rotation as +q
    const track = new QuaternionLinearInterpolant([0, 2], [...aboutY(0), ...end]);
    const middle = Array.from(track.evaluate(1));
    aboutY(Math.PI / 4).forEach((value, index) => expect(middle[index]).toBeCloseTo(value, 12));
  });

  it("stays unit length for nearly parallel and identical quaternions", () => {
    const near = new QuaternionLinearInterpolant([0, 1], [...aboutY(1), ...aboutY(1.0001)]);
    for (const t of [0.1, 0.5, 0.9]) {
      const q = near.evaluate(t);
      expect(length(q)).toBeCloseTo(1, 12);
      expect(2 * Math.atan2(q[1]!, q[3]!)).toBeCloseTo(1 + 0.0001 * t, 8);
    }
    const same = new QuaternionLinearInterpolant([0, 1], [...aboutY(1), ...aboutY(1)]);
    aboutY(1).forEach((value, index) => expect(same.evaluate(0.3)[index]).toBeCloseTo(value, 12));
  });

  it("composing an interpolated rotation with its inverse gives the identity", () => {
    const track = new QuaternionLinearInterpolant([0, 1], [0.5, 0.5, 0.5, 0.5, 0, 0, Math.SQRT1_2, Math.SQRT1_2]);
    const [x, y, z, w] = Array.from(track.evaluate(0.37)) as [number, number, number, number];
    // q * conjugate(q) for a unit quaternion is (0, 0, 0, 1).
    const product = [
      w * -x + x * w + y * -z - z * -y,
      w * -y - x * -z + y * w + z * -x,
      w * -z + x * -y - y * -x + z * w,
      w * w - x * -x - y * -y - z * -z
    ];
    [0, 0, 0, 1].forEach((value, index) => expect(product[index]).toBeCloseTo(value, 12));
  });

  it("interpolates several quaternions per key and rejects a size that is not a multiple of 4", () => {
    const track = new QuaternionLinearInterpolant([0, 2], [...aboutY(0), ...aboutY(1), ...aboutY(Math.PI / 2), ...aboutY(2)], 8);
    const result = Array.from(track.evaluate(1));
    aboutY(Math.PI / 4).forEach((value, index) => expect(result[index]).toBeCloseTo(value, 12));
    aboutY(1.5).forEach((value, index) => expect(result[4 + index]).toBeCloseTo(value, 12));
    expect(() => new QuaternionLinearInterpolant([0, 1], [0, 0, 0, 0, 0, 0], 3)).toThrow(/multiple of 4/);
  });
});

describe("BezierInterpolant", () => {
  const bezier = (p0: number, p1: number, p2: number, p3: number, u: number): number =>
    (1 - u) ** 3 * p0 + 3 * (1 - u) ** 2 * u * p1 + 3 * (1 - u) * u ** 2 * p2 + u ** 3 * p3;

  it("is linear without handle arrays", () => {
    const track = new BezierInterpolant([0, 1, 3], [0, 10, 4], 1);
    expect(track.evaluate(0.25)[0]).toBe(2.5);
    expect(track.evaluate(2)[0]).toBe(7);
  });

  it("is the straight line when the handles lie on it at one and two thirds", () => {
    // Keys (0, 0) and (3, 9); handles (1, 3) and (2, 6): time(u) = 3u and value(u) = 9u, so value = 3t.
    const track = new BezierInterpolant([0, 3], [0, 9], 1, undefined, {
      outTangents: [1, 3, 4, 12],
      inTangents: [-1, -3, 2, 6]
    });
    for (const t of [0.5, 1, 1.5, 2.5]) expect(track.evaluate(t)[0]).toBeCloseTo(3 * t, 10);
  });

  it("matches hand-computed points of an ease-in-out curve", () => {
    // Keys (0, 0) and (1, 10); control points (0.4, 0) and (0.6, 10).
    const ease = new BezierInterpolant([0, 1], [0, 10], 1, undefined, {
      outTangents: [0.4, 0, 1.4, 10],
      inTangents: [-0.4, 0, 0.6, 10]
    });
    // u = 0.5: time = 0.375 * 0.4 + 0.375 * 0.6 + 0.125 = 0.5, value = 0.375 * 10 + 0.125 * 10 = 5.
    expect(ease.evaluate(0.5)[0]).toBeCloseTo(5, 10);
    // u = 0.25: time = 3 * 0.5625 * 0.25 * 0.4 + 3 * 0.75 * 0.0625 * 0.6 + 0.015625 = 0.26875,
    //           value = 3 * 0.75 * 0.0625 * 10 + 0.015625 * 10 = 1.5625.
    expect(ease.evaluate(0.26875)[0]).toBeCloseTo(1.5625, 10);
    // Slower than linear early, faster late, and symmetric about the middle.
    expect(ease.evaluate(0.25)[0]!).toBeLessThan(2.5);
    expect(ease.evaluate(0.75)[0]!).toBeGreaterThan(7.5);
    expect(ease.evaluate(0.25)[0]! + ease.evaluate(0.75)[0]!).toBeCloseTo(10, 9);
  });

  it("returns value(u) at time(u) for every point of the parametric curve", () => {
    const t0 = 2, t1 = 5, v0 = -1, v1 = 7;
    const out = [3.2, 6], into = [3.9, -4];
    const track = new BezierInterpolant([t0, t1], [v0, v1], 1, undefined, {
      outTangents: [...out, 0, 0],
      inTangents: [0, 0, ...into]
    });
    for (let u = 0.02; u < 1; u += 0.02) {
      const time = bezier(t0, out[0]!, into[0]!, t1, u);
      const value = bezier(v0, out[1]!, into[1]!, v1, u);
      expect(track.evaluate(time)[0]).toBeCloseTo(value, 8);
    }
  });

  it("returns the key values at the keys", () => {
    const track = new BezierInterpolant([0, 1, 3], [0, 10, 4], 1, undefined, {
      outTangents: [0.25, 0, 1.5, 10, 3.5, 4],
      inTangents: [-0.5, 0, 0.5, 10, 2, 4]
    });
    expect(track.evaluate(0)[0]).toBeCloseTo(0, 10);
    expect(track.evaluate(1)[0]).toBeCloseTo(10, 10);
    expect(track.evaluate(3)[0]).toBe(4);
    expect(track.evaluate(-1)[0]).toBe(0);
    expect(track.evaluate(9)[0]).toBe(4);
  });

  it("uses each component's own handles", () => {
    // Component 0 eases, component 1 has collinear handles and is linear (1 to 3 over [0, 2]).
    const track = new BezierInterpolant([0, 2], [0, 1, 8, 3], 2, undefined, {
      outTangents: [1, 0, 2 / 3, 1 + 2 / 3, 0, 0, 0, 0],
      inTangents: [0, 0, 0, 0, 1, 8, 4 / 3, 1 + 4 / 3]
    });
    for (const t of [0.4, 1, 1.6]) expect(track.evaluate(t)[1]).toBeCloseTo(1 + t, 10);
    // Component 0, control points (0,0) (1,0) (1,8) (2,8): at u = 0.5 time = 1 and value = 4.
    expect(track.evaluate(1)[0]).toBeCloseTo(4, 10);
    expect(track.evaluate(0.4)[0]!).toBeLessThan(1.6); // below the linear 0.4 * 4
  });

  it("clamps handle times into the segment, so every time has one value and the curve never reverses", () => {
    // Handles reach past both keys in time: unclamped, the curve would fold back on itself.
    const folded = new BezierInterpolant([0, 2], [0, 8], 1, undefined, { outTangents: [3, 0, 0, 0], inTangents: [0, 0, -1, 8] });
    const clamped = new BezierInterpolant([0, 2], [0, 8], 1, undefined, { outTangents: [2, 0, 0, 0], inTangents: [0, 0, 0, 8] });
    let previous = -Infinity;
    for (let t = 0; t <= 2; t += 0.05) {
      const value = folded.evaluate(t)[0]!;
      expect(value).toBeCloseTo(clamped.evaluate(t)[0]!, 12);
      expect(value).toBeGreaterThanOrEqual(previous - 1e-9); // values rise with time for this rising curve
      previous = value;
    }
    expect(folded.evaluate(1)[0]).toBeCloseTo(4, 9);
  });

  it("reads handles assigned after construction", () => {
    const track = new BezierInterpolant([0, 1], [0, 10], 1);
    expect(track.evaluate(0.26875)[0]).toBeCloseTo(2.6875, 12);
    track.outTangents = [0.4, 0, 1.4, 10];
    track.inTangents = [-0.4, 0, 0.6, 10];
    expect(track.evaluate(0.26875)[0]).toBeCloseTo(1.5625, 10);
  });
});
