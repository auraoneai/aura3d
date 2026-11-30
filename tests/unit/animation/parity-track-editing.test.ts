import { describe, expect, it } from "vitest";
import {
  AnimationTrack,
  BooleanKeyframeTrack,
  NumberKeyframeTrack,
  QuaternionKeyframeTrack,
  VectorKeyframeTrack
} from "@aura3d/animation";

const ramp = () => NumberKeyframeTrack("door.angle", [0, 1, 2, 3], [0, 10, 20, 30]);

describe("AnimationTrack editing compared with three.js r187", () => {
  // Reference output printed by three.js 0.187.0: new NumberKeyframeTrack(".x", times, values, mode).optimize()
  // and .trim(start, end), read back from track.times and track.values.
  it("optimize keeps the same keyframes", () => {
    const cases: readonly (readonly [readonly number[], readonly number[], "linear" | "step" | "smooth", readonly number[], readonly number[]])[] = [
      [[0, 1, 2, 3, 4], [5, 5, 5, 5, 9], "linear", [0, 3, 4], [5, 5, 9]],
      [[0, 1, 2, 3], [0, 10, 20, 30], "linear", [0, 1, 2, 3], [0, 10, 20, 30]],
      [[0, 1, 2, 3, 4, 5], [0, 4, 4, 4, 4, 0], "linear", [0, 1, 4, 5], [0, 4, 4, 0]],
      [[0, 1, 2, 3], [1, 1, 1, 2], "step", [0, 2, 3], [1, 1, 2]],
      [[0, 1, 2, 3], [5, 5, 5, 9], "smooth", [0, 1, 2, 3], [5, 5, 5, 9]],
      [[0, 1, 2], [7, 7, 7], "linear", [0, 2], [7, 7]]
    ];
    for (const [times, values, mode, keptTimes, keptValues] of cases) {
      const lean = NumberKeyframeTrack("a.v", times, values, mode).optimize();
      expect(lean.times, `${mode} ${values.join(",")}`).toEqual(keptTimes);
      expect(lean.values).toEqual(keptValues);
    }
    const vector = VectorKeyframeTrack("a.p", [0, 1, 2], [1, 2, 3, 1, 2, 3, 1, 2, 3]).optimize();
    expect(vector.times).toEqual([0, 2]);
    expect(vector.values).toEqual([1, 2, 3, 1, 2, 3]);
  });

  it("trim keeps the same keyframes, including for a range that holds none", () => {
    const track = NumberKeyframeTrack("a.v", [0, 1, 2, 3], [0, 10, 20, 30]);
    const cases: readonly (readonly [number, number, readonly number[]])[] = [
      [1, 2, [1, 2]], [0.5, 2.5, [1, 2]], [1.2, 1.8, [1]], [10, 20, [3]]
    ];
    for (const [start, end, kept] of cases) expect(track.trim(start, end).times, `${start}..${end}`).toEqual(kept);
  });
});

describe("AnimationTrack editing", () => {
  it("exposes times and flat values", () => {
    expect(ramp().times).toEqual([0, 1, 2, 3]);
    expect(ramp().values).toEqual([0, 10, 20, 30]);
    expect(VectorKeyframeTrack("a.p", [0, 1], [0, 0, 0, 1, 2, 3]).values).toEqual([0, 0, 0, 1, 2, 3]);
    expect(BooleanKeyframeTrack("a.on", [0, 1], [true, false]).values).toEqual([true, false]);
    // The arrays are copies: editing them does not change the track.
    const track = ramp();
    track.times[0] = 99;
    expect(track.times[0]).toBe(0);
  });

  it("shift moves every keyframe and keeps the curve", () => {
    const track = ramp();
    const later = track.shift(0.5);
    expect(later).not.toBe(track);
    expect(later.times).toEqual([0.5, 1.5, 2.5, 3.5]);
    expect(later.duration).toBe(3.5);
    expect(later.sample(2)).toBeCloseTo(track.sample(1.5), 12);
    expect(track.times).toEqual([0, 1, 2, 3]); // the original is untouched
    expect(track.shift(0)).toBe(track);
    expect(later.shift(-0.5).times).toEqual([0, 1, 2, 3]);
    expect(() => track.shift(-1)).toThrow(/before time 0/);
    expect(() => track.shift(Number.NaN)).toThrow();
  });

  it("scale stretches time and keeps the shape of a spline", () => {
    const track = ramp();
    const slower = track.scale(2);
    expect(slower.times).toEqual([0, 2, 4, 6]);
    expect(slower.sample(3)).toBeCloseTo(track.sample(1.5), 12);
    expect(track.scale(1)).toBe(track);
    expect(() => track.scale(0)).toThrow();
    expect(() => track.scale(-2)).toThrow();

    // Cubic-spline tangents are slopes per second: stretched time means shallower slopes.
    const spline = new AnimationTrack<number>({ target: "a.v", valueType: "scalar", keyframes: [
      { time: 0, value: 0, interpolation: "cubicspline", inTangent: 0, outTangent: 4 },
      { time: 1, value: 1, interpolation: "cubicspline", inTangent: -2, outTangent: 0 }
    ] });
    const stretched = spline.scale(4);
    expect(stretched.keyframes[0]!.outTangent).toBe(1);
    expect(stretched.keyframes[1]!.inTangent).toBe(-0.5);
    for (const t of [0.1, 0.35, 0.5, 0.8]) expect(stretched.sample(t * 4)).toBeCloseTo(spline.sample(t), 12);
  });

  it("trim keeps the keyframes inside a time range", () => {
    const track = ramp();
    expect(track.trim(1, 2).times).toEqual([1, 2]);
    expect(track.trim(0.5, 2.5).values).toEqual([10, 20]);
    expect(track.trim(0, 3)).toBe(track);
    expect(track.trim(-5, 99)).toBe(track);
    // A range that holds no keyframe keeps the last one before it, so the track is never empty.
    expect(track.trim(1.2, 1.8).times).toEqual([1]);
    expect(track.trim(10, 20).times).toEqual([3]);
    expect(track.trim(0.2, 0.4).times).toEqual([0]);
    expect(() => track.trim(2, 1)).toThrow();
  });

  it("optimize drops keyframes that do not change a linear or step curve", () => {
    const flat = NumberKeyframeTrack("a.v", [0, 1, 2, 3, 4], [5, 5, 5, 5, 9]);
    const lean = flat.optimize();
    expect(lean.times).toEqual([0, 3, 4]);
    for (const t of [0, 0.5, 2, 3, 3.5, 4]) expect(lean.sample(t)).toBeCloseTo(flat.sample(t), 12);
    expect(ramp().optimize().times).toEqual([0, 1, 2, 3]); // every key matters here
    const vector = VectorKeyframeTrack("a.p", [0, 1, 2], [1, 2, 3, 1, 2, 3, 1, 2, 3]);
    expect(vector.optimize().times).toEqual([0, 2]);
    // Curved tracks are left alone: removing a key would change the neighbouring segments.
    const smooth = NumberKeyframeTrack("a.v", [0, 1, 2, 3], [5, 5, 5, 9], "smooth");
    expect(smooth.optimize()).toBe(smooth);
  });

  it("setInterpolation and getInterpolation change and report the mode", () => {
    const track = ramp();
    expect(track.getInterpolation()).toBe("linear");
    const stepped = track.setInterpolation("step");
    expect(stepped.getInterpolation()).toBe("step");
    expect(stepped.sample(0.9)).toBe(0);
    expect(stepped.sample(1)).toBe(10);
    expect(track.sample(0.9)).toBeCloseTo(9, 12);
    expect(track.setInterpolation("smooth").getInterpolation()).toBe("smooth");
    // Cubic spline needs tangents on the keyframes.
    expect(() => track.setInterpolation("cubicspline")).toThrow(/tangent/i);
    const mixed = new AnimationTrack<number>({ target: "a.v", valueType: "scalar", keyframes: [
      { time: 0, value: 0, interpolation: "step" }, { time: 1, value: 1, interpolation: "linear" }, { time: 2, value: 2 }
    ] });
    expect(mixed.getInterpolation()).toBe("mixed");
  });

  it("validate reports whether the keyframe data can be sampled", () => {
    expect(ramp().validate()).toBe(true);
    const broken = ramp();
    (broken.keyframes as unknown as { time: number }[])[2]!.time = 0.5; // out of order
    expect(broken.validate()).toBe(false);
    const nan = ramp();
    (nan.keyframes as unknown as { value: number }[])[1]!.value = Number.NaN;
    expect(nan.validate()).toBe(false);
  });

  it("clone copies the keyframe data", () => {
    const track = QuaternionKeyframeTrack("a.rotation", [0, 1], [0, 0, 0, 1, 0, 1, 0, 0]);
    const copy = track.clone();
    expect(copy).not.toBe(track);
    expect(copy.toJSON()).toEqual(track.toJSON());
    expect(copy.keyframes[0]!.value).not.toBe(track.keyframes[0]!.value);
    (copy.keyframes[1]!.value as unknown as number[])[1] = 0.5;
    expect(track.keyframes[1]!.value).toEqual([0, 1, 0, 0]);
  });
});
