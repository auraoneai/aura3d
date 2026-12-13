import { expect, it } from "vitest";
import { mergeStatic } from "@aura3d/engine";

it("R187-413 preserves front-face coverage, tangent handedness and source group identity when merging a mirrored pair", () => {
  const triangle = {
    kind: "aura-custom-geometry" as const,
    positions: [0, 0, 0, 2, 0, 0, 0, 2, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
    tangents: [1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1],
    indices: [0, 1, 2]
  };
  const merged = mergeStatic([
    { geometry: { ...triangle, groups: [{ materialIndex: 3, start: 0, count: 3 }] } },
    { geometry: { ...triangle, groups: [{ materialIndex: 7, start: 0, count: 3 }] }, position: [6, 0, 0], scale: [-1, 1, 1] }
  ])!;
  expect(merged.groups).toEqual([{ materialIndex: 3, start: 0, count: 3 }, { materialIndex: 7, start: 3, count: 3 }]);
  const positions = Array.from(merged.positions as Float32Array);
  const normals = Array.from(merged.normals as Float32Array);
  const tangents = Array.from(merged.tangents as Float32Array);
  const indices = Array.from(merged.indices);
  expect(indices).toHaveLength(6);
  const edge = (a: number[], b: number[], x: number, y: number) => (b[0]! - a[0]!) * (y - a[1]!) - (b[1]! - a[1]!) * (x - a[0]!);
  for (const [part, group] of merged.groups!.entries()) {
    const corners = indices.slice(group.start, group.start + group.count);
    const [a, b, c] = corners.map(i => positions.slice(i * 3, i * 3 + 3));
    const signedArea = edge(a!, b!, c![0]!, c![1]!);
    for (const i of corners) {
      expect(signedArea * normals[i * 3 + 2]!).toBe(4);
      expect(tangents.slice(i * 4, i * 4 + 4)).toEqual(part === 0 ? [1, 0, 0, 1] : [-1, 0, 0, -1]);
    }
    for (let row = 0; row < 8; row++) for (let column = 0; column < 24; column++) {
      const x = (column + 0.5) / 4, y = (row + 0.5) / 4;
      const inOriginal = part === 0 ? x + y <= 2 : x <= 6 && 6 - x + y <= 2;
      const inMerged = edge(a!, b!, x, y) >= 0 && edge(b!, c!, x, y) >= 0 && edge(c!, a!, x, y) >= 0;
      expect(inMerged).toBe(inOriginal);
    }
  }
});
