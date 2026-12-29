import { describe, expect, it } from "vitest";
import { material, primitives, type AuraCustomGeometrySpec, type AuraPrimitiveNode, type AuraVec3 } from "@aura3d/engine";
import { bakeBevelledBoxes, bevelWidth, mergeBevelledBoxes, triangleCount } from "../../../apps/showcase-port-shared/bevelledBoxes";

const extent = (spec: AuraCustomGeometrySpec): number[] => [0, 1, 2].map((axis) => {
  const values = Array.from(spec.positions as Float32Array).filter((_, i) => i % 3 === axis);
  return +(Math.max(...values) - Math.min(...values)).toFixed(5);
});

/** Smallest agreement between a triangle's winding and its stored normals: negative means a face turned inside out. */
function worstFacing(spec: AuraCustomGeometrySpec): number {
  const p = spec.positions as Float32Array, n = spec.normals as Float32Array, index = spec.indices as ArrayLike<number>;
  let worst = 1;
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i]! * 3, index[i + 1]! * 3, index[i + 2]! * 3];
    const e = [0, 1, 2].map((k) => p[b + k]! - p[a + k]!), f = [0, 1, 2].map((k) => p[c + k]! - p[a + k]!);
    const face = [e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!];
    const length = Math.hypot(...face);
    expect(length).toBeGreaterThan(0);
    for (const v of [a, b, c]) worst = Math.min(worst, (face[0]! * n[v]! + face[1]! * n[v + 1]! + face[2]! * n[v + 2]!) / length);
  }
  return worst;
}

describe("bevelled boxes", () => {
  it("keeps the outer size and the face UVs, and clamps the bevel on a thin box", () => {
    for (const size of [[2, 1, 3], [6, 0.03, 0.4], [0.05, 2.7, 0.08]] as AuraVec3[]) {
      const spec = bakeBevelledBoxes([{ size }], { width: 0.05, segments: 2 });
      expect(extent(spec)).toEqual(size);
      expect(worstFacing(spec)).toBeGreaterThan(0);
      const p = spec.positions as Float32Array, n = spec.normals as Float32Array, uv = spec.uvs as Float32Array;
      for (let i = 0; i < p.length / 3; i++) if (n[i * 3 + 2]! > 0.9999) {
        expect(uv[i * 2]).toBeCloseTo(p[i * 3]! / size[0] + 0.5, 5);
        expect(uv[i * 2 + 1]).toBeCloseTo(p[i * 3 + 1]! / size[1] + 0.5, 5);
      }
    }
    expect(bevelWidth([2, 1, 3], { width: 0.05 })).toBe(0.05);
    expect(bevelWidth([6, 0.03, 0.4], { width: 0.05 })).toBeCloseTo(0.009);
    expect(bevelWidth([6, 0.003, 0.4], { width: 0.05 })).toBe(0);
    expect(triangleCount(bakeBevelledBoxes([{ size: [1, 1, 1] }, { size: [1, 0.003, 1] }], { width: 0.05 }))).toBe(44 + 12);
  });

  it("turns boxes in the scene's Euler order and keeps their colours", () => {
    // X first sends the long Y side to Z, then Y sends it to X.
    const spec = bakeBevelledBoxes([{ size: [1, 4, 2], rotation: [Math.PI / 2, Math.PI / 2, 0], position: [10, 0, 0], color: [0.2, 0.4, 0.6, 1] }], { width: 0.05 });
    expect(extent(spec)).toEqual([4, 2, 1]);
    expect(Array.from((spec.colors as Float32Array).slice(0, 4)).map((v) => +v.toFixed(3))).toEqual([0.2, 0.4, 0.6, 1]);
  });

  it("makes one draw per material and shadow setting and leaves addressed or excluded nodes alone", () => {
    const [steel, paint] = [material.pbr({ color: "#888888" }), material.pbr({ color: "#aa3311" })];
    const box = (name: string, mat: typeof steel, castShadow = true) => primitives.box({ name, material: mat, castShadow, receiveShadow: true }).scale([1, 2, 3]);
    const moving = box("moving", steel).runtime({ id: "moving" }), floor = box("floor", steel), ball = primitives.sphere({ name: "ball", material: steel });
    const out = mergeBevelledBoxes([box("a", steel), moving, box("b", paint), box("c", steel), ball, box("d", steel, false), floor], { width: 0.05, select: (node) => node.name !== "floor" });
    expect(out).toHaveLength(6);
    expect(out).toEqual(expect.arrayContaining([moving, ball, floor]));
    const merged = out.filter((node) => node !== moving && node !== ball && node !== floor).map((node) => (node as unknown as { toJSON(): AuraPrimitiveNode }).toJSON());
    expect(merged.map(({ name, material: mat, castShadow, geometry }) => [name, mat === steel, castShadow, triangleCount(geometry!)])).toEqual([
      ["a", true, true, 88], ["b", false, true, 44], ["d", true, false, 44]
    ]);
    expect(extent(merged[0]!.geometry!)).toEqual([1, 2, 3]);
  });
});
