import { describe, expect, it } from "vitest";
import {
  AnimationAction,
  AnimationClip,
  AnimationMixer,
  AnimationTrack,
  AnimationUtils,
  BezierKeyframeTrack,
  InterpolateBezier,
  InterpolateDiscrete,
  InterpolateLinear,
  InterpolateSmooth,
  InterpolationModes,
  NumberKeyframeTrack,
  VectorKeyframeTrack,
  averagedSlopeInterpolant,
  interpolationModeFromCode,
  interpolationModeToCode,
  makeClipAdditive,
  solveBezierParameter,
  type TrackInterpolant
} from "@aura3d/animation";
import { compileTrack, createTrackCursors, compileClip, sampleTrackInto } from "@aura3d/animation/lanes";

describe("interpolation mode constants", () => {
  it("names every mode a track accepts", () => {
    expect(InterpolateDiscrete).toBe("step");
    expect(InterpolateLinear).toBe("linear");
    expect(InterpolateSmooth).toBe("smooth");
    expect(InterpolateBezier).toBe("bezier");
    expect(InterpolationModes).toEqual({ Discrete: "step", Linear: "linear", Smooth: "smooth", Bezier: "bezier", CubicSpline: "cubicspline" });
  });

  it("is accepted wherever a mode string is", () => {
    const held = NumberKeyframeTrack("a.v", [0, 1], [3, 7], InterpolateDiscrete);
    expect(held.sample(0.99)).toBe(3);
    expect(held.sample(1)).toBe(7);
    const line = NumberKeyframeTrack("a.v", [0, 1], [3, 7], InterpolateLinear);
    expect(line.sample(0.25)).toBe(4);
    expect(line.setInterpolation(InterpolateSmooth).getInterpolation()).toBe(InterpolationModes.Smooth);
  });

  it("converts the numeric constants other tools store", () => {
    expect(interpolationModeFromCode(2300)).toBe("step");
    expect(interpolationModeFromCode(2301)).toBe("linear");
    expect(interpolationModeFromCode(2302)).toBe("smooth");
    expect(interpolationModeFromCode(2303)).toBe("bezier");
    expect(interpolationModeFromCode("cubicspline")).toBe("cubicspline");
    expect(() => interpolationModeFromCode(2304)).toThrow(/Unknown interpolation code/);
    expect(() => interpolationModeFromCode("wavy" as never)).toThrow(/Unknown interpolation mode/);
    expect(interpolationModeToCode("step")).toBe(2300);
    expect(interpolationModeToCode("bezier")).toBe(2303);
    expect(interpolationModeToCode("cubicspline")).toBeUndefined();
  });
});

describe("custom interpolant on a track", () => {
  // Quadratic ease-in: value = from + (to - from) * t^2.
  const easeIn: TrackInterpolant<number> = ({ from, to, t }) => from.value + (to.value - from.value) * t * t;

  it("replaces the keyframes' own interpolation between keyframes", () => {
    const linear = NumberKeyframeTrack("door.angle", [0, 2, 4], [0, 8, 0]);
    const eased = linear.withInterpolant(easeIn);
    expect(eased).not.toBe(linear);
    expect(linear.interpolant).toBeUndefined();
    expect(eased.interpolant).toBe(easeIn);
    // t = 0.5 / 2 = 0.25 -> 8 * 0.0625 = 0.5; the linear track gives 2.
    expect(linear.sample(0.5)).toBe(2);
    expect(eased.sample(0.5)).toBe(0.5);
    // Second segment: t = 0.5 -> 8 + (0 - 8) * 0.25 = 6.
    expect(eased.sample(3)).toBe(6);
    // Keyframes and the ends are exact.
    expect(eased.sample(0)).toBe(0);
    expect(eased.sample(2)).toBe(8);
    expect(eased.sample(4)).toBe(0);
    expect(eased.sample(99)).toBe(0);
    // Removing the interpolant restores the modes.
    expect(eased.withInterpolant(undefined).sample(0.5)).toBe(2);
  });

  it("passes the segment, the track and the endings", () => {
    const seen: { index: number; time: number; t: number; from: number; to: number; endings: unknown }[] = [];
    const track = NumberKeyframeTrack("a.v", [1, 3, 4], [10, 20, 40]).withInterpolant(segment => {
      expect(segment.track).toBe(track);
      seen.push({ index: segment.index, time: segment.time, t: segment.t, from: segment.from.value, to: segment.to.value, endings: segment.endings });
      return -1;
    });
    expect(track.sample(1.5)).toBe(-1);
    expect(track.sample(3.5, { start: "zero-slope" })).toBe(-1);
    expect(seen).toEqual([
      { index: 0, time: 1.5, t: 0.25, from: 10, to: 20, endings: undefined },
      { index: 1, time: 3.5, t: 0.5, from: 20, to: 40, endings: { start: "zero-slope" } }
    ]);
  });

  it("works on vector tracks and normalises quaternion results", () => {
    const vector = VectorKeyframeTrack("a.p", [0, 1], [0, 0, 0, 4, 8, 12]).withInterpolant(({ from, to, t }) => {
      const k = t * t;
      return [from.value[0] + (to.value[0] - from.value[0]) * k, from.value[1] + (to.value[1] - from.value[1]) * k, from.value[2] + (to.value[2] - from.value[2]) * k];
    });
    expect(vector.sample(0.5)).toEqual([1, 2, 3]);
    const rotation = new AnimationTrack<readonly [number, number, number, number]>({
      target: "a.rotation", valueType: "quaternion",
      keyframes: [{ time: 0, value: [0, 0, 0, 1] }, { time: 1, value: [0, 0, 1, 0] }],
      interpolant: () => [0, 0, 3, 4]
    });
    expect(rotation.sample(0.5)).toEqual([0, 0, 0.6, 0.8]);
  });

  it("survives editing, cloning and clip utilities", () => {
    const eased = NumberKeyframeTrack("a.v", [0, 2, 4], [0, 8, 0]).withInterpolant(easeIn);
    expect(eased.shift(1).sample(1.5)).toBe(0.5);
    expect(eased.scale(2).sample(1)).toBe(0.5);
    expect(eased.trim(0, 2).sample(0.5)).toBe(0.5);
    expect(eased.clone().sample(0.5)).toBe(0.5);
    expect(eased.optimize().interpolant).toBe(easeIn);
    // Choosing a mode replaces the custom interpolant.
    expect(eased.setInterpolation("linear").interpolant).toBeUndefined();
    expect(eased.setInterpolation("linear").sample(0.5)).toBe(2);
    const clip = new AnimationClip({ name: "open", tracks: [eased] });
    expect(AnimationUtils.subclip(clip, "part", 0, 90, 30).tracks[0]!.sample(0.5)).toBe(0.5);
    // Additive form subtracts the reference value 0 from every key: the curve is unchanged.
    expect(makeClipAdditive(clip).tracks[0]!.sample(0.5)).toBe(0.5);
    // The function is not part of the JSON form.
    expect(JSON.stringify(eased.toJSON())).not.toContain("interpolant");
    expect(AnimationTrack.fromJSON(eased.toJSON()).sample(0.5)).toBe(2);
  });

  it("keeps custom interpolant segments even when their key values are identical", () => {
    const track = NumberKeyframeTrack("a.v", [0, 1, 2], [0, 0, 0])
      .withInterpolant(({ index, t }) => (index + 1) * 4 * t * (1 - t));
    const clip = new AnimationClip({ name: "pulses", tracks: [track] });
    for (const optimized of [track.optimize(), clip.optimize().tracks[0]!, AnimationUtils.optimize(clip).tracks[0]!]) {
      expect(optimized.times).toEqual([0, 1, 2]);
      expect([optimized.sample(0.5), optimized.sample(1.5)]).toEqual([1, 2]);
    }
  });

  it("leaves plain tracks serializable and refuses to serialize a custom interpolant", () => {
    const plain = new AnimationClip({ name: "open", tracks: [NumberKeyframeTrack(".angle", [0, 2], [0, 8])] });
    const custom = new AnimationClip({ name: "open", tracks: [NumberKeyframeTrack(".angle", [0, 2], [0, 8]).withInterpolant(easeIn)] });
    // A track without an interpolant has exactly the data fields it had before.
    expect(Object.keys(plain.tracks[0]!).sort()).toEqual(["duration", "keyframes", "target", "valueSize", "valueType"]);
    expect(Object.keys(custom.tracks[0]!).sort()).toEqual(["duration", "keyframes", "target", "valueSize", "valueType"]);
    const saved = new AnimationAction(plain).play().serialize();
    expect(saved.state?.clipIdentity).toContain('"keyframes"');
    // Bezier control times are keyframe data, so they are part of the identity.
    const timed = new AnimationClip({ name: "open", tracks: [BezierKeyframeTrack(".angle", [0, 1], [0, 8], { inTangents: [0, 0, 0.5, 0], outTangents: [0.5, 0, 1, 8] })] });
    expect(new AnimationAction(timed).play().serialize().state?.clipIdentity).toContain('"outTangentTime":0.5');
    // The same keyframes with a custom curve are a different animation and have no JSON form.
    expect(() => new AnimationAction(custom).play().serialize()).toThrow(/custom interpolant, which cannot be serialized/);
    const door = { name: "door", angle: 0 };
    const mixer = new AnimationMixer(undefined, { root: door });
    mixer.clipAction(custom).play();
    expect(() => mixer.serialize()).toThrow(/custom interpolant/);
  });

  it("drives a mixer and the compiled pose path with the same values", () => {
    const eased = NumberKeyframeTrack(".angle", [0, 2], [0, 8]).withInterpolant(easeIn);
    const door = { name: "door", angle: 0 };
    const mixer = new AnimationMixer(undefined, { root: door });
    mixer.clipAction(new AnimationClip({ name: "open", tracks: [eased.withInterpolant(easeIn)] })).play();
    mixer.update(0.5);
    expect(door.angle).toBe(0.5);
    mixer.update(0.5);
    expect(door.angle).toBe(2);

    const compiled = compileTrack(eased);
    const cursor = createTrackCursors(compileClip(new AnimationClip({ name: "open", tracks: [eased] })));
    const out = new Float32Array(1);
    sampleTrackInto(compiled, 0.5, cursor, 0, out, 0);
    expect(out[0]).toBe(0.5);
    sampleTrackInto(compiled, 1, cursor, 0, out, 0);
    expect(out[0]).toBe(2);
    sampleTrackInto(compiled, 2, cursor, 0, out, 0);
    expect(out[0]).toBe(8);
    // A compiled clip stays plain data that can be copied to a worker.
    expect(() => structuredClone(compiled)).not.toThrow();
    expect(Object.keys(compiled)).not.toContain("sampleSource");
  });
});

describe("averagedSlopeInterpolant", () => {
  // Hand computation for keys (0, 0), (1, 2), (3, 3), slope at a key = mean of the two chord slopes.
  //   chord slopes: 2 on [0, 1], 0.5 on [1, 3]  ->  slope at t = 1 is 1.25.
  //   zero-curvature end: slope at t = 0 is the chord slope 2, at t = 3 it is 0.5.
  // Hermite on [0, 1] at p = 0.5: h00 = 0.5, h10 = 0.125, h01 = 0.5, h11 = -0.125
  //   0.5 * 0 + 0.125 * 1 * 2 + 0.5 * 2 - 0.125 * 1 * 1.25 = 1.09375
  // Hermite on [1, 3] at p = 0.5 (dt = 2): 0.5 * 2 + 0.125 * 2 * 1.25 + 0.5 * 3 - 0.125 * 2 * 0.5 = 2.6875
  const keys = () => NumberKeyframeTrack("lift.height", [0, 1, 3], [0, 2, 3]);

  it("matches the hand-computed Hermite values", () => {
    const track = keys().withInterpolant(averagedSlopeInterpolant());
    expect(track.sample(0.5)).toBeCloseTo(1.09375, 12);
    expect(track.sample(2)).toBeCloseTo(2.6875, 12);
    expect(track.sample(1)).toBe(2);
  });

  it("matches three.js r187 InterpolateSmooth on uneven keyframes", () => {
    // Reference values printed by three.js 0.187.0 (NumberKeyframeTrack + createInterpolant, with
    // interpolant.settings = { endingStart, endingEnd }). three.js names its default ending
    // ZeroCurvatureEnding; it gives the end key the slope of the chord, which here is the
    // behaviour with no ending given.
    const reference: readonly (readonly [string, "zero-slope" | "wrap-around" | undefined, readonly (readonly [number, number])[]])[] = [
      ["default", undefined, [[0.25, 0.53515625], [0.5, 1.09375], [0.75, 1.60546875], [1.5, 2.4609375], [2, 2.6875], [2.5, 2.8203125]]],
      ["wrap-around", "wrap-around", [[0.25, 0.32421875], [0.5, 0.90625], [0.75, 1.53515625], [1.5, 2.53125], [2, 2.875], [2.5, 3.03125]]],
      // First segment only: the next test covers the last segment.
      ["zero-slope", "zero-slope", [[0.25, 0.25390625], [0.5, 0.84375], [0.75, 1.51171875]]]
    ];
    for (const [name, shape, samples] of reference) {
      const track = keys().withInterpolant(averagedSlopeInterpolant(shape ? { start: shape, end: shape } : {}));
      for (const [time, value] of samples) expect(track.sample(time), `${name} at ${time}`).toBeCloseTo(value, 10);
    }
    const vector = VectorKeyframeTrack("a.p", [0, 1, 3, 4], [0, 0, 0, 2, 1, -1, 3, 5, 2, 0, 0, 0]).withInterpolant(averagedSlopeInterpolant<readonly [number, number, number]>());
    const expected: readonly (readonly [number, readonly number[]])[] = [
      [0.5, [1.09375, 0.4375, -0.65625]], [2, [3.125, 3.75, 0.625]], [3.25, [2.49609375, 4.2421875, 1.74609375]]
    ];
    for (const [time, value] of expected) value.forEach((component, index) => expect((vector.sample(time) as readonly number[])[index]).toBeCloseTo(component, 10));
  });

  it("is flat at a zero-slope end, where three.js r187 is not", () => {
    // Last segment [1, 3], dt = 2, slope 1.25 at t = 1 and 0 at t = 3 (flat end).
    //   t = 1.5 (p = 0.25): 0.84375 * 2 + 0.140625 * 2 * 1.25 + 0.15625 * 3 = 2.5078125
    //   t = 2   (p = 0.5):  0.5 * 2 + 0.125 * 2 * 1.25 + 0.5 * 3            = 2.8125
    //   t = 2.5 (p = 0.75): 0.15625 * 2 + 0.046875 * 2 * 1.25 + 0.84375 * 3 = 2.9609375
    // three.js 0.187.0 prints 2.484375, 2.75 and 2.890625 for ZeroSlopeEnding at the end. Its slope
    // measured there by finite difference is 0.25, half the slope of the last straight line, and
    // 0 at the start. The flat end is the documented meaning, so the two differ on the last segment.
    const track = keys().withInterpolant(averagedSlopeInterpolant({ start: "zero-slope", end: "zero-slope" }));
    expect(track.sample(1.5)).toBeCloseTo(2.5078125, 12);
    expect(track.sample(2)).toBeCloseTo(2.8125, 12);
    expect(track.sample(2.5)).toBeCloseTo(2.9609375, 12);
    // The curve arrives flat: one millisecond before the end it is within 2e-6 of the end value.
    expect(3 - (track.sample(2.999) as number)).toBeLessThan(2e-6);
    expect(3 - (track.sample(2.999) as number)).toBeGreaterThan(0);
  });

  it("makes the second derivative vanish at a zero-curvature end", () => {
    // Start slope = (3 * chord - inner slope) / 2 = (3 * 2 - 1.25) / 2 = 2.375.
    // Hermite on [0, 1]: second derivative at 0 = 6 (v1 - v0) - 4 m0 - 2 m1 = 12 - 9.5 - 2.5 = 0.
    const track = keys().withInterpolant(averagedSlopeInterpolant({ start: "zero-curvature" }));
    const h = 1e-3;
    const second = ((track.sample(2 * h) as number) - 2 * (track.sample(h) as number) + (track.sample(0) as number)) / (h * h);
    // For a cubic the central difference at h is the second derivative at h: the third derivative times h.
    expect(Math.abs(second)).toBeLessThan(0.01);
    // 0.5 * 0 + 0.125 * 2.375 + 0.5 * 2 - 0.125 * 1.25 = 1.140625
    expect(track.sample(0.5)).toBeCloseTo(1.140625, 12);
    // With two keyframes a zero-curvature end on both sides is the straight line.
    const pair = NumberKeyframeTrack("a.v", [0, 2], [1, 5]).withInterpolant(averagedSlopeInterpolant({ start: "zero-curvature", end: "zero-curvature" }));
    expect(pair.sample(0.5)).toBeCloseTo(2, 12);
  });

  it("differs from the built-in smooth mode only where keyframes are uneven", () => {
    const even = NumberKeyframeTrack("a.v", [0, 1, 2, 3], [0, 2, 3, 1], "smooth");
    const custom = even.withInterpolant(averagedSlopeInterpolant());
    // Interior segment of evenly spaced keys: both use the centred slope.
    for (const t of [1.1, 1.5, 1.9]) expect(custom.sample(t)).toBeCloseTo(even.sample(t), 12);
    const uneven = NumberKeyframeTrack("a.v", [0, 1, 3, 4], [0, 2, 3, 1], "smooth");
    expect(Math.abs(uneven.withInterpolant(averagedSlopeInterpolant()).sample(2) - uneven.sample(2))).toBeGreaterThan(0.01);
    // Endings given to sample() take precedence over the ones the interpolant was built with.
    const flat = keys().withInterpolant(averagedSlopeInterpolant());
    expect(flat.sample(0.5, { start: "zero-slope" })).toBeCloseTo(0.84375, 10);
  });
});

describe("Bezier keyframes with control points in time and value", () => {
  it("solves the curve parameter for a time", () => {
    // Controls at x = 0 and x = 1: X(s) = 3 s^2 - 2 s^3, so X(0.25) = 0.1875 - 0.03125 = 0.15625.
    expect(solveBezierParameter(0.15625, 0, 1)).toBeCloseTo(0.25, 9);
    expect(solveBezierParameter(0.5, 0, 1)).toBeCloseTo(0.5, 9);
    // Controls at thirds make X(s) = s.
    expect(solveBezierParameter(0.37, 1 / 3, 2 / 3)).toBeCloseTo(0.37, 9);
    expect(solveBezierParameter(0, 0.2, 0.9)).toBe(0);
    expect(solveBezierParameter(1, 0.2, 0.9)).toBe(1);
    // Controls at x = 1 and x = 0 give X(s) = 3 s (1 - s)^2 + s^3, which is flat at s = 0.5
    // (X = 0.5). Newton's method alone stalls there; the bracket keeps the answer on the curve.
    const abscissa = (s: number, x1: number, x2: number) => 3 * (1 - s) * (1 - s) * s * x1 + 3 * (1 - s) * s * s * x2 + s * s * s;
    for (const [x1, x2] of [[1, 0], [0, 0], [1, 1], [0.9, 0.1], [0.05, 0.95]] as const) {
      for (let x = 0.01; x < 1; x += 0.0495) {
        const s = solveBezierParameter(x, x1, x2);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(1);
        expect(abscissa(s, x1, x2), `x ${x} controls ${x1}, ${x2}`).toBeCloseTo(x, 9);
      }
    }
  });

  it("reads the value at the solved parameter", () => {
    // Keys (0, 0) and (1, 8); out control (0.5, 0), in control (0.5, 0)... time controls at 0.5 and 0.5:
    //   X(s) = 1.5 s (1 - s)^2 + 1.5 s^2 (1 - s) + s^3 = 1.5 s - 1.5 s^2 + s^3
    //   Y(s) = 8 s^3 (both value controls are 0)
    // At s = 0.25: X = 0.375 - 0.09375 + 0.015625 = 0.296875, Y = 8 / 64 = 0.125.
    // At s = 0.5:  X = 0.75 - 0.375 + 0.125 = 0.5, Y = 1.
    const track = BezierKeyframeTrack("a.v", [0, 1], [0, 8], { inTangents: [0, 0, 0.5, 0], outTangents: [0.5, 0, 1, 8] });
    expect(track.getInterpolation()).toBe("bezier");
    expect(track.keyframes[0]!.outTangentTime).toBe(0.5);
    expect(track.keyframes[1]!.inTangentTime).toBe(0.5);
    expect(track.sample(0.296875)).toBeCloseTo(0.125, 9);
    expect(track.sample(0.5)).toBeCloseTo(1, 9);
    expect(track.sample(0)).toBe(0);
    expect(track.sample(1)).toBe(8);
  });

  it("matches three.js r187 BezierInterpolant", () => {
    // Same data given to three.js 0.187.0 as track.settings = { inTangents, outTangents }.
    const track = BezierKeyframeTrack("a.v", [0, 1, 3], [0, 8, 2], {
      inTangents: [0, 0, 0.5, 0, 2.5, 9],
      outTangents: [0.5, 0, 1.2, 12, 3, 2]
    });
    const reference: readonly (readonly [number, number])[] = [
      [0.1, 0.0029291948303580284], [0.296875, 0.125], [0.5, 1], [0.9, 6.402929306030273],
      [1.3, 9.701220512390137], [2, 8.78684139251709], [2.9, 3.2356765270233154]
    ];
    // three.js stores the result in a Float32Array, so its printed values carry float rounding.
    for (const [time, value] of reference) expect(track.sample(time), `at ${time}`).toBeCloseTo(value, 5);
  });

  it("keeps the existing value-only Bezier unchanged and edits time controls with the keys", () => {
    const plain = new AnimationTrack<number>({ target: "a.v", valueType: "scalar", keyframes: [
      { time: 0, value: 0, interpolation: "bezier", outTangent: 0 },
      { time: 2, value: 8, inTangent: 0 }
    ] });
    // Value-only Bezier is evaluated at s = t: 8 * 0.5^3 = 1.
    expect(plain.sample(1)).toBe(1);
    // Controls at thirds in time give the same curve.
    const thirds = new AnimationTrack<number>({ target: "a.v", valueType: "scalar", keyframes: [
      { time: 0, value: 0, interpolation: "bezier", outTangent: 0, outTangentTime: 1 / 3 },
      { time: 2, value: 8, inTangent: 0, inTangentTime: 2 / 3 }
    ] });
    for (const t of [0.2, 1, 1.7]) expect(thirds.sample(t)).toBeCloseTo(plain.sample(t), 9);
    // Control times are fractions of the segment, so shifting and stretching keep the curve.
    const timed = BezierKeyframeTrack("a.v", [0, 1], [0, 8], { inTangents: [0, 0, 0.5, 0], outTangents: [0.5, 0, 1, 8] });
    expect(timed.shift(2).sample(2.5)).toBeCloseTo(1, 9);
    expect(timed.scale(4).sample(2)).toBeCloseTo(1, 9);
    expect(AnimationTrack.fromJSON(timed.toJSON()).sample(0.5)).toBeCloseTo(1, 9);
    const compiled = compileTrack(timed);
    const out = new Float32Array(1);
    sampleTrackInto(compiled, 0.5, new Uint32Array(1), 0, out, 0);
    expect(out[0]).toBeCloseTo(1, 6);
  });

  it("is cut by trimClip without changing the curve", () => {
    const track = BezierKeyframeTrack("a.v", [0, 1, 3], [0, 8, 2], {
      inTangents: [0, 0, 0.5, 0, 2.5, 9],
      outTangents: [0.5, 0, 1.2, 12, 3, 2]
    });
    const clip = new AnimationClip({ name: "c", tracks: [track] });
    // Both cuts fall inside a segment: 0.25 in the first, 2.5 in the second.
    const cut = AnimationUtils.trimClip(clip, 0.25, 2.5).tracks[0]!;
    expect(cut.times).toEqual([0, 0.75, 2.25]);
    for (const time of [0.25, 0.4, 0.7, 1, 1.3, 2, 2.4, 2.5]) expect(cut.sample(time - 0.25), `at ${time}`).toBeCloseTo(track.sample(time) as number, 8);
  });

  it("keeps a custom interpolant through trimClip and merge", () => {
    const easeIn: TrackInterpolant<number> = ({ from, to, t }) => from.value + (to.value - from.value) * t * t;
    const eased = NumberKeyframeTrack("a.v", [0, 2, 4], [0, 8, 0]).withInterpolant(easeIn);
    const clip = new AnimationClip({ name: "c", tracks: [eased] });
    const cut = AnimationUtils.trimClip(clip, 0.5, 3).tracks[0]!;
    // 0.5 -> 0.5, 1 -> 8 * 0.25 = 2, 3 -> 6 (hand values from the ease-in formula).
    expect(cut.sample(0)).toBe(0.5);
    expect(cut.sample(0.5)).toBe(2);
    expect(cut.sample(1.5)).toBe(8);
    expect(cut.sample(2.5)).toBe(6);
    const plain = new AnimationClip({ name: "p", tracks: [NumberKeyframeTrack("a.v", [0, 2], [0, 4])] });
    const merged = AnimationUtils.merge([clip, plain], "both").tracks[0]!;
    expect(merged.sample(0.5)).toBe(0.5); // eased part
    expect(merged.sample(3)).toBe(6);
    expect(merged.sample(5)).toBe(2); // linear part, one second in
  });

  it("supports several components and rejects bad input", () => {
    // Component 0 as in the scalar test; component 1 is a straight line (controls on the chord at thirds).
    const track = BezierKeyframeTrack("a.p", [0, 1], [0, 0, 8, 3], {
      inTangents: [0, 0, 0, 0, 0.5, 0, 2 / 3, 2],
      outTangents: [0.5, 0, 1 / 3, 1, 1, 8, 1, 3]
    }, 2);
    expect(track.valueType).toBe("number-array");
    const sample = track.sample(0.5) as readonly number[];
    expect(sample[0]).toBeCloseTo(1, 9);
    expect(sample[1]).toBeCloseTo(1.5, 9);
    expect(() => BezierKeyframeTrack("a.v", [0, 1], [0, 8], { inTangents: [0, 0], outTangents: [0.5, 0, 1, 8] })).toThrow(/inTangents must hold 4 numbers/);
    expect(() => BezierKeyframeTrack("a.v", [0, 1], [0], { inTangents: [0, 0, 0, 0], outTangents: [0, 0, 0, 0] })).toThrow(/expected 2 values/);
    expect(() => new AnimationTrack<number>({ target: "a.v", valueType: "scalar", keyframes: [
      { time: 0, value: 0, interpolation: "bezier", outTangent: 0, outTangentTime: 1.5 }, { time: 1, value: 1, inTangent: 1 }
    ] })).toThrow(/between 0 and 1/);
  });
});
