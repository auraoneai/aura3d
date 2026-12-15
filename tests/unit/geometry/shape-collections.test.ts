import { describe, expect, it } from "vitest";
import { createPrimitiveGeometry } from "../../../packages/rendering/src/geometry/Primitives";
import { shapeParityMesh } from "../../../packages/rendering/src/geometry/Shape";
import { extrudeParityMesh } from "../../../packages/rendering/src/geometry/Extrude";
import { geometry } from "../../../packages/engine/src/agent-api/nodes/geometry";

const tier = { primitiveSegments: "full" } as const;
const glyph = (x: number) => ({
  extractPoints(n: number) {
    const circle = (r: number) => Array.from({ length: n }, (_, i) => {
      const a = 2 * Math.PI * i / n;
      return [x + r * Math.cos(a), r * Math.sin(a)];
    });
    return { shape: circle(2), holes: [circle(1)] };
  }
});
describe("shape collections", () => {
  it.each([8,32])("forwards %i segments to both glyphs and preserves holes", curveSegments => {
    const params = { shape: [glyph(0), glyph(5)], curveSegments };
    const geometry = createPrimitiveGeometry("shape", params, tier);
    const count = curveSegments * 6;
    expect(geometry.groups).toMatchObject([{ start: 0, count, materialIndex: 0 }, { start: count, count, materialIndex: 1 }]);
    expect(geometry.indexBuffer!.data.length).toBe(count * 2);
    geometry.dispose();
    const { positions, indices } = shapeParityMesh(params);
    let area = 0;
    for (let i = 0; i < indices!.length; i += 3) {
      const [a,b,c] = indices!.slice(i, i + 3).map(index => index * 3) as [number,number,number];
      const x = (p: number) => positions[p]!, y = (p: number) => positions[p + 1]!;
      const det = (x(b) - x(a)) * (y(c) - y(a)) - (x(c) - x(a)) * (y(b) - y(a));
      expect(det).toBeGreaterThan(0);
      area += det / 2;
    }
    expect(area).toBeCloseTo(3 * curveSegments * Math.sin(2 * Math.PI / curveSegments), 8);
  });
  it("bounds all outlines together", () => {
    expect(() => shapeParityMesh({ shape: [glyph(0), { getPoints: () => Array(8192) }], curveSegments: 8 })).toThrow(/8192/);
  });
  it("sweeps two closed rectangles with both path aliases and custom cap and wall UVs", () => {
    const rect = (x: number) => [[x,0],[x+2,0],[x+2,1],[x,1]];
    const params = { shape: [rect(0),rect(4)], steps: 2, bevelEnabled: false };
    const path = [[0,0,0],[0,0,4]];
    const base = extrudeParityMesh({ ...params, extrudePath: path });
    const mapped = extrudeParityMesh({ ...params, path, uvGenerator: ({ surface, shapeIndex }) => [shapeIndex + 10, surface === "cap" ? 7 : 8] });
    expect(mapped.positions).toEqual(base.positions);
    expect(mapped.groups!.map(group => group.materialIndex)).toEqual([0,1,2,3]);
    expect(mapped.uvs).not.toEqual(base.uvs);
    const edges = new Map<string, number>();
    const p = mapped.positions;
    expect(Math.max(...p.filter((_,i) => i % 3 === 2))).toBe(4);
    for (let i = 0; i < p.length; i += 9) {
      const points = [0,3,6].map(k => p.slice(i+k, i+k+3).join(","));
      for (let j = 0; j < 3; j++) {
        const key = [points[j],points[(j+1)%3]].sort().join("|");
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
    expect(new Set(edges.values())).toEqual(new Set([2]));
    for (const alias of [{ path }, { extrudePath: path }]) {
      const geometry = createPrimitiveGeometry("extrude", { ...params, ...alias, uvGenerator: () => [11,12] }, tier);
      expect(geometry.bounds.max[2]).toBe(4);
      expect(geometry.getAttribute("uv")!.getX(0)).toBe(11);
      geometry.dispose();
    }
    expect(() => extrudeParityMesh({ ...params, path, extrudePath: path })).toThrow(/either/);
    expect(() => extrudeParityMesh({ ...params, path, extrusionMode: "linear" })).toThrow(/Linear/);
    expect(() => extrudeParityMesh({ ...params, uvGenerator: () => [NaN,1] })).toThrow(/finite/);
  });
  it("extracts grouped cube edges in element space, welding across material seams", () => {
    const positions = [0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1];
    const indices = [0,3,2,0,2,1, 4,5,6,4,6,7, 0,1,5,0,5,4, 1,2,6,1,6,5, 2,3,7,2,7,6, 3,0,4,3,4,7];
    const groups = Array.from({ length: 6 }, (_, i) => ({ start: 6*i, count: 6, materialIndex: i }));
    const mesh = geometry.define({ positions, indices, groups, drawRange: { start: 6, count: 6 } });
    expect(geometry.edges(mesh, 1, "full").positions!.length).toBe(12 * 6);
    const face = Array.from(geometry.edges(mesh, 1, "visible").positions! as number[]);
    expect(face.length).toBe(4 * 6);
    expect(face.filter((_,i) => i % 3 === 2).every(z => z === 1)).toBe(true);
    expect(geometry.edges({ ...mesh, groups: groups.slice(2) }, 1, "visible").positions).toEqual([]);
  });
});
