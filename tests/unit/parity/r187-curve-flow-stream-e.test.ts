import { expect, it } from "vitest";
import { deformAuraMeshAlongCurve, type AuraMeshCurve } from "../../../packages/engine/src/public/geometry-tools";

const source = {
  kind: "aura-custom-geometry" as const,
  positions: [0, 0, 0, 0.5, 0.2, 0, 0.5, 0.2, 1],
  indices: [0, 1, 2]
};

const loop = (center: number, radius: number, rise: number): AuraMeshCurve => ({
  getPoint(t) {
    const a = t * Math.PI * 2;
    return [center + radius * Math.cos(a), rise * Math.sin(a * 2), radius * Math.sin(a)];
  },
  getTangent(t) {
    const a = t * Math.PI * 2;
    return [-radius * Math.sin(a), 2 * rise * Math.cos(a * 2), radius * Math.cos(a)];
  }
});

it("R187-385 flows two meshes on independent closed curves for 120 steps", () => {
  const paths = [loop(-4, 1, 0.2), loop(4, 2, 0.35)];
  const sample = (curve: AuraMeshCurve, phase: number) =>
    Array.from(deformAuraMeshAlongCurve(source, { curve, flow: { phase, closed: true } }).geometry.positions as Float32Array);
  for (let i = 0; i < 120; i++) {
    const t = i / 120;
    for (const [instance, phase] of [t, t * 2 + 0.375].entries()) {
      const curve = paths[instance]!;
      const actual = sample(curve, phase);
      const center = curve.getPoint(phase % 1) as readonly number[];
      expect(Math.hypot(...actual.slice(0, 3).map((x, axis) => x - center[axis]!))).toBeLessThan(1e-5);
      expect(Math.hypot(...actual.slice(3, 6).map((x, axis) => x - actual[axis + 6]!))).toBeLessThan(1e-4);
      expect(Math.hypot(...actual.slice(3, 6).map((x, axis) => x - actual[axis]!))).toBeCloseTo(Math.hypot(0.5, 0.2), 5);
    }
  }
  for (const curve of paths) {
    const before = sample(curve, 1 - 1e-7), after = sample(curve, 1 + 1e-7);
    for (let offset = 0; offset < before.length; offset += 3) {
      expect(Math.hypot(...before.slice(offset, offset + 3).map((x, axis) => x - after[offset + axis]!))).toBeLessThan(1e-4);
    }
  }
  expect(() => sample({ getPoint: t => [0, 0, t] }, 0)).toThrow(/matching endpoint/);
});
