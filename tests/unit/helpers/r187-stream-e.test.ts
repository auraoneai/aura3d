import { describe, expect, it } from "vitest";
import { helpers } from "@aura3d/engine";

describe("R187 stream E helper geometry", () => {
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
