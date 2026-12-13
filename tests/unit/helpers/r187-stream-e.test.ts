import { describe, expect, it } from "vitest";
import { helpers, material, primitives } from "@aura3d/engine";
import { Color } from "@aura3d/math/three";
import { evaluateSH9Irradiance, evaluateSH9Radiance } from "@aura3d/rendering";
import { createProductionPrimitiveMaterial } from "../../../packages/engine/src/agent-api/compiler/primitives";

describe("R187 stream E helper geometry", () => {
  it("R187-775/776 retain the nine RGB terms per probe in instance order", () => {
    const coefficients = Array.from({ length: 8 }, (_, row) => Float32Array.from({ length: 27 }, (_, i) => (1 + row * 27 + i) / 100));
    const config = { min: [-1, -2, -3], max: [1, 2, 3], divisions: [2, 2, 2], coefficients } as const;
    const grid = helpers.probeGridShaded(config).toJSON();
    expect(grid.instances?.map(({ position }) => position)).toEqual([
      [-1, -2, -3], [-1, -2, 3], [-1, 2, -3], [-1, 2, 3], [1, -2, -3], [1, -2, 3], [1, 2, -3], [1, 2, 3]
    ]);
    const compiled = createProductionPrimitiveMaterial(grid);
    try {
      const binding = compiled.getParameter("u_shAtlas") as import("@aura3d/rendering").TextureBinding;
      expect([binding.texture!.width, binding.texture!.height]).toEqual([9, 8]);
      const atlas = binding.texture!.data as Float32Array;
      const direction = [1, 2, 2].map((v) => v / 3) as [number, number, number];
      for (const [row, source] of coefficients.entries()) {
        const decoded = Float32Array.from({ length: 27 }, (_, i) => atlas[row * 36 + Math.floor(i / 3) * 4 + i % 3]!);
        const expected = evaluateSH9Irradiance(source, direction);
        evaluateSH9Radiance(decoded, ...direction).forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 5));
      }
    } finally { compiled.dispose(); }
    expect(helpers.probeShaded({ coefficientSpace: "irradiance", coefficients: coefficients[0]! }).toJSON().instances).toHaveLength(1);
    expect(() => helpers.probeGridShaded({ ...config, coefficients: coefficients.slice(1) })).toThrow(/one SH9/);
    expect(() => helpers.probeShaded({ coefficients: [1, 2, 3] })).toThrow(/nine RGB/);
  });
  it("R187-726 migrates CSS RGB to a compiled material with separate opacity", () => {
    const variants = ["#40bf40", "hsl(120, 50%, 50%)", "rgb(25% 75% 25%)"];
    const reference = new Color("#40bf40").toArray();
    for (const css of variants) {
      const color = `#${new Color(css).getHexString()}`;
      const compiled = createProductionPrimitiveMaterial(primitives.box({ material: material.pbr({ color, opacity: 0.4 }) }).toJSON());
      try {
        const rgba = compiled.getParameter("u_baseColor") as readonly number[];
        expect(rgba[3]).toBeCloseTo(0.4, 6);
        rgba.slice(0, 3).forEach((channel, i) => expect(Math.abs(channel - reference[i]!)).toBeLessThanOrEqual(1 / 255));
      } finally {
        compiled.dispose();
      }
    }
  });
  it("R187-777 snapshots eight child bounds, respects depth zero, and rejects a cycle", () => {
    type Node = { min: [number, number, number]; max: [number, number, number]; children?: Node[] };
    const root: Node = { min: [0, 0, 0], max: [2, 2, 2], children: [] };
    for (let i = 0; i < 8; i += 1) {
      const min: Node["min"] = [i & 1, (i >> 1) & 1, (i >> 2) & 1];
      root.children!.push({ min, max: [min[0] + 1, min[1] + 1, min[2] + 1] });
    }
    const first = helpers.octree({ root }).toJSON();
    expect(first.positions).toHaveLength(216);
    expect(helpers.octree({ root, maxDepth: 0 }).toJSON().positions).toHaveLength(24);
    root.children!.pop();
    expect(helpers.octree({ root }).toJSON().positions).toHaveLength(192);
    expect(first.positions).toHaveLength(216);
    root.children!.push(root);
    expect(() => helpers.octree({ root })).toThrow(/acyclic/);
  });

  it("R187-786 keeps size-2 endpoints and allows replacing just the Y color", () => {
    const defaults = helpers.axes({ size: 2 }).toJSON();
    const changed = helpers.axes({ size: 2, colors: ["#ff0000", "#ffffff", "#0000ff"] }).toJSON();
    expect(defaults.positions).toEqual([[0, 0, 0], [2, 0, 0], [0, 0, 0], [0, 2, 0], [0, 0, 0], [0, 0, 2]]);
    expect(changed.positions).toEqual(defaults.positions);
    expect(changed.colors).toEqual(["#ff0000", "#ff0000", "#ffffff", "#ffffff", "#0000ff", "#0000ff"]);
  });

  it("R187-787 emits eight distinct corners and twelve unique edges and rejects reversed bounds", () => {
    const { positions } = helpers.box3({ min: [-1, -2, -3], max: [2, 3, 4] }).toJSON();
    const points = (positions as readonly (readonly number[])[]).map(point => point.join(","));
    expect(new Set(points).size).toBe(8);
    expect(points).toHaveLength(24);
    const edges = points.filter((_, i) => i % 2 === 0).map((point, i) => [point, points[2 * i + 1]].sort().join(";"));
    expect(new Set(edges).size).toBe(12);
    expect(() => helpers.box3({ min: [1, 0, 0], max: [0, 1, 1] })).toThrow(RangeError);
  });

  it("R187-791 emits center lines only for even grids and guards the division count", () => {
    for (const [divisions, lines, centered] of [[10, 22, 2], [9, 20, 0]] as const) {
      const { positions } = helpers.grid({ divisions }).toJSON();
      const points = positions as readonly (readonly number[])[];
      expect(points).toHaveLength(lines * 2);
      const centerLines = points.filter((point, i) => {
        const end = points[i + 1];
        return i % 2 === 0 && end && ((point[0] === 0 && end[0] === 0) || (point[2] === 0 && end[2] === 0));
      });
      expect(centerLines).toHaveLength(centered);
    }
    expect(() => helpers.grid({ divisions: 65_536 })).toThrow(RangeError);
  });

  it("R187-796 alternates rings without spokes for zero or one sector and guards the budget", () => {
    for (const sectors of [0, 1]) {
      const node = helpers.polarGrid({ rings: 2, division: 32, sectors, colors: ["#ffffff", "#000000"] }).toJSON();
      expect(node.positions).toHaveLength(128);
      expect(node.colors).toEqual([...Array<string>(64).fill("#ffffff"), ...Array<string>(64).fill("#000000")]);
    }
    expect(helpers.polarGrid({ sectors: 1, rings: 3, division: 2 }).toJSON().positions).toHaveLength(12);
    expect(() => helpers.polarGrid({ rings: 8193, division: 32, sectors: 0 })).toThrow(RangeError);
  });
});
