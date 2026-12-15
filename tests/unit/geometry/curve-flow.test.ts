import { describe, expect, it } from "vitest";
import { CatmullRomCurve3, EllipseCurve, LineCurve3, SplineCurve, Vector2, Vector3 } from "@aura3d/math";
import { curveFlow } from "../../../packages/engine/src/agent-api/geometry/CurveFlow.js";

const tau = Math.PI * 2;
const rail = new CatmullRomCurve3([
  new Vector3(0, 0, 0), new Vector3(3, 1, 2), new Vector3(1, 4, 3),
  new Vector3(-2, 2, 0), new Vector3(-1, 1, -2)
], true);

describe("R187 curve travel and frames", () => {
  it("R187-337 inverts distances against independently integrated lengths and closes the frame", () => {
    const frames = rail.computeFrenetFrames(64, true)!;
    for (const axes of Object.values(frames)) expect(axes).toHaveLength(65);
    expect(frames.normals[0]!.dot(frames.normals[64]!)).toBeGreaterThan(0.999);
    let previous = rail.getPoint(0);
    let total = 0;
    for (let i = 0; i <= 64; ++i) {
      const t = frames.tangents[i]!, n = frames.normals[i]!, b = frames.binormals[i]!;
      for (const axis of [t, n, b]) expect(axis.length()).toBeCloseTo(1, 6);
      expect(t.dot(n)).toBeCloseTo(0, 6);
      expect(t.cross(n).distanceTo(b)).toBeLessThan(1e-6);
      const distance = rail.getLength() * i / 64;
      expect(rail.distanceToU(distance)).toBeCloseTo(i / 64, 10);
      const end = rail.getUtoTmapping(0, distance);
      const start = i ? rail.getUtoTmapping((i - 1) / 64) : 0;
      for (let k = 1; k <= 64; k++) {
        const current = rail.getPoint(start + (end - start) * k / 64);
        total += previous.distanceTo(current);
        previous = current;
      }
      expect(Math.abs(total - distance)).toBeLessThan(rail.getLength() * 0.001);
    }
    expect(new LineCurve3().distanceToU(5)).toBe(0);
    expect(new LineCurve3().getUtoTmapping(1, 5)).toBe(0);
    expect(rail.distanceToU(-1)).toBe(0);
    expect(rail.distanceToU(1e6)).toBe(1);
  });

  it("R187-341 preserves winding, rotation, full turns and extreme endpoints", () => {
    const arc = new EllipseCurve(1, 2, 4, 2, tau, -tau * 0.75, false, tau / 4);
    expect(arc.getPoint(1).distanceTo(new Vector2(-1, 2))).toBeLessThan(1e-6);
    const full = new EllipseCurve(0, 0, 1, 1, 0, tau * 3, true);
    expect(full.getPoint(0.25).y).toBeCloseTo(-1, 6);
    expect(full.getPoint(1).distanceTo(full.getPoint(0))).toBeLessThan(1e-6);
    const m = Number.MAX_VALUE;
    const extreme = new EllipseCurve(0, 0, 1, 1, -m, m);
    for (const t of [0, 1]) {
      const a = t ? m : -m;
      expect(extreme.getPoint(t).distanceTo(new Vector2(Math.cos(a), Math.sin(a)))).toBeLessThan(1e-6);
    }
    const fixed = new EllipseCurve(0, 0, 1, 1, m, m, true);
    expect(fixed.getPoint(0.63)).toEqual(fixed.getPoint(0));
  });

  it("R187-352 handles zero and one control and matches scalar Hermite interpolation", () => {
    expect(() => new SplineCurve().getPoint(0)).toThrow(/at least one control point/);
    const points = [new Vector2(1, 4), new Vector2(5, -2), new Vector2(-3, 1), new Vector2(2, 3)];
    expect(new SplineCurve([points[0]!]).getPoint(0.8)).toEqual(points[0]);
    const spline = new SplineCurve(points);
    points.forEach((p, i) => expect(spline.getPoint(i / 3)).toEqual(p));
    for (let sample = 1; sample <= 32; sample++) {
      const t = sample / 33, i = Math.floor(3 * t), u = 3 * t - i;
      for (const key of ["x", "y"] as const) {
        const a = points[i]![key], b = points[i + 1]![key];
        const m = (b - points[Math.max(0, i - 1)]![key]) / 2;
        const n = (points[Math.min(3, i + 2)]![key] - a) / 2;
        const expected = (1 - u) ** 2 * ((1 + 2 * u) * a + u * m) + u ** 2 * ((3 - 2 * u) * b + (u - 1) * n);
        expect(spline.getPoint(t)[key]).toBeCloseTo(expected, 6);
      }
    }
  });

  it("R187-385 moves independent instances for 120 steps and transports a section through the seam", () => {
    const source = { kind: "aura-custom-geometry", positions: [0, 0, 0, 0.3, 0, 0, 0, 0.2, 1], indices: [0, 1, 2] } as const;
    const flow = curveFlow(source, { curves: [rail, {
      getPoint: t => [10 + Math.cos(tau * t), Math.sin(tau * t), 0]
    }] });
    const positions = (curve: number, phase: number) => flow.update([{ curve, phase, span: 0.1 }])[0]!.geometry.positions as Float32Array;
    for (let step = 0; step < 120; step++) {
      const phase = step / 120;
      const meshes = flow.update([{ curve: 0, phase }, { curve: 1, phase: -phase }]);
      const a = meshes[0]!.geometry.positions as Float32Array;
      const b = meshes[1]!.geometry.positions as Float32Array;
      expect(new Vector3(a[0], a[1], a[2]).distanceTo(rail.getPointAt(phase))).toBeLessThan(0.001);
      expect(b[0]).toBeCloseTo(10 + Math.cos(tau * phase), 5);
      expect(b[1]).toBeCloseTo(-Math.sin(tau * phase), 5);
      // The lateral direction stays radial through vertical tangents.
      expect(b[3]! - b[0]!).toBeCloseTo(0.3 * Math.cos(tau * phase), 5);
      expect(b[4]! - b[1]!).toBeCloseTo(-0.3 * Math.sin(tau * phase), 5);
    }
    for (const curve of [0, 1]) {
      const left = positions(curve, 1 - 1e-7), right = positions(curve, 1e-7);
      expect(Math.hypot(...left.map((v, i) => v - right[i]!))).toBeLessThan(1e-4);
    }
    expect(() => positions(2, 0)).toThrow(/index/);
    expect(() => positions(0, NaN)).toThrow(/phase/);
  });
});
