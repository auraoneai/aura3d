import { describe, expect, it } from "vitest";
import { BezierInterpolant, DiscreteInterpolant, Interpolant, LinearInterpolant, MathUtils, QuaternionLinearInterpolant } from "@aura3d/math";
import {
  Cylindrical, LinearToSRGB, Matrix2, Plane, SRGBToLinear, Spherical, Vector2, Vector3,
  WebGLCoordinateSystem, WebGPUCoordinateSystem
} from "@aura3d/math/three";

describe("R187 stream E numerical acceptance", () => {
  it("R187-718 inverts authored handle times and reports every adjusted component at import", () => {
    const valid = new BezierInterpolant([2, 7], [1, 9], 1, undefined, { outTangents: [3, -4], inTangents: [0, 0, 4, 12] });
    const cubic = (a: number, b: number, c: number, d: number, t: number) =>
      a * (1 - t) ** 3 + 3 * b * (1 - t) ** 2 * t + 3 * c * (1 - t) * t ** 2 + d * t ** 3;
    for (const u of [0.01, 0.2, 0.5, 0.8, 0.99]) {
      expect(Math.abs(valid.evaluate(cubic(2, 3, 4, 7, u))[0]! - cubic(1, -4, 12, 9, u))).toBeLessThan(1e-6);
    }
    const tangents = { outTangents: [-1, 2, 3, 4], inTangents: [0, 0, 0, 0, 9, 2, 4, 8] };
    const adjustments: unknown[] = [];
    new BezierInterpolant([2, 7], [1, 2, 3, 4], 2, undefined, {
      ...tangents, handleTimes: "clamp", onHandleTimeAdjustment: (event) => adjustments.push(event)
    });
    expect(adjustments).toEqual([
      { key: 0, component: 0, side: "out", time: -1, adjustedTime: 2 },
      { key: 1, component: 0, side: "in", time: 9, adjustedTime: 7 }
    ]);
    expect(() => new BezierInterpolant([2, 7], [1, 2, 3, 4], 2, undefined, { ...tangents, handleTimes: "reject" })).toThrow(RangeError);
  });

  it("R187-716 round-trips byte codes and both sRGB knees", () => {
    expect([WebGLCoordinateSystem, WebGPUCoordinateSystem]).toEqual([2000, 2001]);
    for (let i = 0; i < 256; i++) {
      expect(Math.abs(255 * LinearToSRGB(SRGBToLinear(i / 255)) - i)).toBeLessThanOrEqual(1);
    }
    for (const side of [-1e-8, 0, 1e-8]) {
      const encoded = 0.04045 + side, linear = 0.0031308 + side;
      expect(Math.abs(LinearToSRGB(SRGBToLinear(encoded)) - encoded)).toBeLessThanOrEqual(1 / 255);
      expect(Math.abs(SRGBToLinear(LinearToSRGB(linear)) - linear)).toBeLessThanOrEqual(1 / 255);
    }
  });

  it("R187-720 holds every channel and selects the last duplicate on forward and reverse seeks", () => {
    const track = new DiscreteInterpolant([0, 1, 1, 3], [0, 2, 3, 4, 5, 6, 7, 8], 2);
    for (const [time, value] of [[-1, [0, 2]], [0.9, [0, 2]], [1, [5, 6]], [2, [5, 6]], [4, [7, 8]], [1, [5, 6]], [-1, [0, 2]]] as const) {
      expect(Array.from(track.evaluate(time))).toEqual(value);
    }
  });

  it("R187-721 retains output identity, validates capacity, and invalidates interval work", () => {
    class SlopeTrack extends Interpolant {
      private slope = 0;
      protected intervalChanged(i1: number, t0: number, t1: number) {
        this.slope = (this.sampleValues[i1]! - this.sampleValues[i1 - 1]!) / (t1 - t0);
      }
      protected interpolate(i1: number, t0: number, time: number) {
        this.resultBuffer[0] = this.sampleValues[i1 - 1]! + this.slope * (time - t0);
        return this.resultBuffer;
      }
    }
    const times = [0, 1, 3, 5], values = [0, 2, 8, 10];
    const output = new Float64Array(1);
    const track = new SlopeTrack(times, values, 1, output);
    MathUtils.seededRandom(213);
    for (let i = 0; i < 1000; i++) {
      const time = 7 * MathUtils.seededRandom() - 1;
      const right = times.findIndex(key => key > time);
      const want = right < 0 ? values.at(-1)! : right === 0 ? values[0]!
        : values[right - 1]! + (values[right]! - values[right - 1]!) * (time - times[right - 1]!) / (times[right]! - times[right - 1]!);
      expect(track.evaluate(time)).toBe(output);
      expect(output[0]).toBeCloseTo(want, 10);
    }
    expect(track.evaluate(0.5)[0]).toBe(1);
    values[1] = 6;
    track.invalidate();
    expect(track.evaluate(0.5)[0]).toBe(3);
    expect(() => new SlopeTrack(times, values, 1, [])).toThrow(RangeError);
    track.resultBuffer = [];
    expect(() => track.evaluate(0.5)).toThrow(RangeError);
    expect(() => track.copySampleValue(0)).toThrow(RangeError);
  });

  it("R187-722 interpolates scalars and vector channels going backwards", () => {
    const scalar = new LinearInterpolant([0, 1, 3], [0, 10, 4], 1);
    const vector = new LinearInterpolant([0, 1, 3], [0, 0, 10, 20, 4, 8], 2);
    for (const [time, value] of [[0, 0], [2, 7], [3, 4], [2, 7], [1, 10], [0, 0]] as const) {
      expect(scalar.evaluate(time)[0]).toBeCloseTo(value, 10);
      expect(Array.from(vector.evaluate(time))).toEqual([value, 2 * value]);
    }
  });

  it("R187-723 interpolates antipodal and parallel unit quaternions in one sample", () => {
    const track = new QuaternionLinearInterpolant([0, 1], [0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, -1, 0, 1, 0, 0], 8);
    for (const time of [0, 0.25, 0.5, 0.75, 1]) {
      const values = Array.from(track.evaluate(time));
      expect(Math.abs(Math.hypot(...values.slice(0, 4)) - 1)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(Math.hypot(...values.slice(4)) - 1)).toBeLessThanOrEqual(1e-6);
    }
    expect(() => new QuaternionLinearInterpolant([0], [0, 0, 0, 1, 0], 5)).toThrow(RangeError);
  });

  it("R187-728 sets cylindrical coordinates on the same receiver", () => {
    const result = new Cylindrical();
    expect(result.setFromVector3(new Vector3(3, 5, 4))).toBe(result);
    expect(result.radius).toBeCloseTo(5, 12);
    expect(result.theta).toBeCloseTo(Math.atan2(3, 4), 12);
    expect(result.y).toBe(5);
  });

  it("R187-733 preserves column-major order and neighbors on an offset round trip", () => {
    const entries = [17, 0, 0, 0, 0, 23];
    new Matrix2().set(1, 2, 3, 4).toArray(entries, 1);
    expect(entries).toEqual([17, 1, 3, 2, 4, 23]);
    expect(new Matrix2().fromArray(entries, 1).elements).toEqual([1, 3, 2, 4]);
  });

  it("R187-736 retains non-unit plane coefficients and isolates decoded storage", () => {
    const json = new Plane(new Vector3(0, 2, 0), -6).toJSON();
    expect(json).toEqual({ normal: [0, 2, 0], constant: -6 });
    const plane = new Plane().fromJSON(json);
    json.normal[1] = 1;
    expect(plane.toJSON()).toEqual({ normal: [0, 2, 0], constant: -6 });
    expect(plane.distanceToPoint(new Vector3(0, 3, 0))).toBe(0);
  });

  it("R187-740 preserves spherical origin and clamps both orbit poles", () => {
    const origin = new Spherical().setFromVector3(new Vector3(0, 0, 0));
    expect([origin.radius, origin.phi, origin.theta]).toEqual([0, 0, 0]);
    expect(new Spherical(1, 0, 0).makeSafe().phi).toBeCloseTo(1e-6, 12);
    expect(Math.PI - new Spherical(1, Math.PI, 0).makeSafe().phi).toBeCloseTo(1e-6, 12);
  });

  it("R187-743 rotates around a translated pivot without replacing the receiver", () => {
    const point = new Vector2(2, 1);
    expect(point.rotateAround(new Vector2(1, 1), Math.PI / 2)).toBe(point);
    expect(point.x).toBeCloseTo(1, 12);
    expect(point.y).toBeCloseTo(2, 12);
  });

  it("R187-746 repeats the same seeded sequence", () => {
    const sequence = () => [MathUtils.seededRandom(23), MathUtils.seededRandom(), MathUtils.seededRandom()];
    const first = sequence();
    expect(new Set(first).size).toBe(3);
    expect(sequence()).toEqual(first);
  });
});
