import { describe, expect, it } from "vitest";
import { shadows } from "../../../packages/engine/src/agent-api/nodes/shadows";
import { lowerMaterialRenderOptions } from "../../../packages/engine/src/contracts/materialRenderState";

const caster = {
  positions: [[-2, 4, -2], [2, 4, -2], [2, 4, 2], [-2, 4, 2],
    [-1, 4, -1], [1, 4, -1], [1, 4, 1], [-1, 4, 1]],
  indices: [0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7, 0, 1, 5],
  plane: { point: [0, 1, 0], normal: [0, 2, -2] },
  light: { kind: "directional", direction: [0, -3, 0] }
} as const;

describe("shadows.planar", () => {
  it("tracks a moving perforated caster on y = z + 1 and shades overlapping samples once", () => {
    const node = shadows.planar({ ...caster, opacity: 0.4, stencilBit: 8 }).toJSON();
    expect(node.castShadow).toBe(false);
    const spec = node.material!.custom!;
    expect(spec).toMatchObject({ transparent: true, depthWrite: false, side: "double" });
    const stencil = lowerMaterialRenderOptions(spec).stencil!;
    expect(stencil).toMatchObject({ compare: "not-equal", readMask: 8, writeMask: 8, reference: 8,
      depthPass: "replace", depthFail: "keep", fail: "keep" });
    for (const dx of [0, 0.5, 1]) {
      const geometry = dx === 0 ? node.geometry! : shadows.planarGeometry({
        ...caster, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, dx, 0, 0, 1]
      });
      const p = geometry.positions as Float32Array;
      const ids = geometry.indices!;
      caster.positions.forEach(([x, , z], i) => expect(Array.from(p.slice(i * 3, i * 3 + 3))).toEqual([x + dx, z + 1, z]));
      const sample = (x: number, z: number) => {
        let stored = 5, hits = 0, draws = 0;
        for (let i = 0; i < ids.length; i += 3) {
          const inside = [0, 1, 2].every(j => {
            const a = ids[i + j]! * 3, b = ids[i + (j + 1) % 3]! * 3;
            return (p[b]! - p[a]!) * (z - p[a + 2]!) > (p[b + 2]! - p[a + 2]!) * (x - p[a]!);
          });
          if (!inside) continue;
          hits++;
          if ((stored & stencil.readMask!) !== (stencil.reference! & stencil.readMask!)) {
            stored = (stored & ~stencil.writeMask!) | (stencil.reference! & stencil.writeMask!);
            draws++;
          }
        }
        return { hits, draws, stored };
      };
      expect(sample(dx, 0)).toEqual({ hits: 0, draws: 0, stored: 5 });
      expect(sample(dx, -1.75)).toEqual({ hits: 2, draws: 1, stored: 13 });
      expect(sample(dx, 1.75)).toEqual({ hits: 1, draws: 1, stored: 13 });
    }
  });

  // Loaded late on purpose: importing the full surface installs the material extensions globally, which would hide a
  // planar shadow that (like before) only works when that side effect ran. The case above runs without it.
  it("builds its material exactly like the full material.basic", async () => {
    const { material: fullMaterial } = await import("../../../packages/engine/src/agent-api/nodes/material");
    const spec = shadows.planar({ ...caster, opacity: 0.4, stencilBit: 8 }).toJSON().material!;
    const expected = fullMaterial.basic({
      color: "#000000", opacity: 0.4, transparent: true, side: "double", forceSinglePass: true, depthTest: true, depthWrite: false,
      polygonOffset: { factor: -1, units: -1 }, stencil: { func: "not-equal", ref: 8, funcMask: 8, writeMask: 8, zPass: "replace" }
    } as never);
    expect(JSON.parse(JSON.stringify(spec))).toEqual(JSON.parse(JSON.stringify(expected)));
  });

  it("projects from a point onto a vertical plane without mutating source data", () => {
    const positions = new Float32Array([2, 0, 0, 2, 1, 0, 2, 0, 1]);
    const geometry = shadows.planarGeometry({ positions, plane: { point: [0, 0, 0], normal: [1, 0, 0] },
      light: { kind: "point", position: [4, 0, 0] } });
    expect(Array.from(geometry.positions as Float32Array)).toEqual([0, 0, 0, 0, 2, 0, 0, 0, 2]);
    expect(positions[0]).toBe(2);
  });

  it("rejects invalid stencil ownership, topology and singular projections", () => {
    expect(() => shadows.planar({ ...caster, stencilBit: 3 })).toThrow(/stencilBit/);
    expect(() => shadows.planarGeometry({ ...caster, indices: [0, 1] })).toThrow(/triangles/);
    expect(() => shadows.planarGeometry({ ...caster, light: { kind: "directional", direction: [1, 0, 0] } })).toThrow(/between/);
    expect(() => shadows.planarGeometry({ ...caster, light: { kind: "point", position: [0, 0, 0] } })).toThrow(/between/);
    expect(() => shadows.planarGeometry({ ...caster, maxProjectionDistance: 0.1 })).toThrow(/maxProjectionDistance/);
  });
});
