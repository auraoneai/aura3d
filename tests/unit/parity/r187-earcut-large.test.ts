/**
 * R187-340 Earcut: the many-hole sweep path. Grids of 4,096 and 4,097 disjoint unit-square holes must triangulate
 * with exact area, no overlapping triangles, no triangle entering a hole, original flat indices, and a time bound.
 */
import { describe, expect, it } from "vitest";
import { earcut, earcutLarge } from "../../../packages/math/src/ShapeUtils";

type Tri = readonly [number, number, number];

function grid(holes: number): { data: number[]; holeIndices: number[]; side: number } {
  const side = Math.ceil(Math.sqrt(holes));
  const data = [0, 0, side * 2, 0, side * 2, side * 2, 0, side * 2];
  const holeIndices: number[] = [];
  for (let n = 0; n < holes; n++) {
    const x = (n % side) * 2 + 0.5;
    const y = Math.floor(n / side) * 2 + 0.5;
    holeIndices.push(data.length / 2);
    data.push(x, y, x, y + 1, x + 1, y + 1, x + 1, y);
  }
  return { data, holeIndices, side };
}

const cross = (data: readonly number[], a: number, b: number, c: number): number =>
  (data[2 * b] - data[2 * a]) * (data[2 * c + 1] - data[2 * a + 1]) - (data[2 * b + 1] - data[2 * a + 1]) * (data[2 * c] - data[2 * a]);

/** Exact for half-integer coordinates: interiors overlap unless some edge of either triangle separates them. */
function interiorsOverlap(p: readonly number[], q: readonly number[]): boolean {
  const separated = (s: readonly number[], t: readonly number[]): boolean => {
    for (let e = 0; e < 3; e++) {
      const ax = s[2 * e], ay = s[2 * e + 1], bx = s[(2 * e + 2) % 6], by = s[(2 * e + 3) % 6];
      let outside = true;
      for (let k = 0; k < 3 && outside; k++) if ((bx - ax) * (t[2 * k + 1] - ay) - (by - ay) * (t[2 * k] - ax) > 0) outside = false;
      if (outside) return true;
    }
    return false;
  };
  return !separated(p, q) && !separated(q, p);
}

function audit(data: readonly number[], holeIndices: readonly number[], indices: readonly number[], side: number) {
  const triangles: Tri[] = [];
  for (let i = 0; i < indices.length; i += 3) triangles.push([indices[i], indices[i + 1], indices[i + 2]]);
  let area = 0;
  let nonPositive = 0;
  const used = new Set<number>();
  for (const [a, b, c] of triangles) {
    const twice = cross(data, a, b, c);
    if (!(twice > 0)) nonPositive++;
    area += twice / 2;
    used.add(a).add(b).add(c);
  }
  const expected = 4 * side * side - holeIndices.length;
  // Hole squares enter the overlap check as two triangles each, so a triangle covering any hole interior is caught.
  const coords = (vertices: readonly number[]): number[] => vertices.flatMap((v) => [data[2 * v], data[2 * v + 1]]);
  const shapes: { pts: number[]; hole: boolean }[] = triangles.map((t) => ({ pts: coords(t), hole: false }));
  for (const start of holeIndices) {
    shapes.push({ pts: coords([start, start + 3, start + 2]), hole: true }, { pts: coords([start, start + 2, start + 1]), hole: true });
  }
  const bins = new Map<number, number[]>();
  shapes.forEach((shape, id) => {
    const xs = [shape.pts[0], shape.pts[2], shape.pts[4]], ys = [shape.pts[1], shape.pts[3], shape.pts[5]];
    for (let bx = Math.floor(Math.min(...xs) / 2); bx <= Math.floor(Math.max(...xs) / 2); bx++) {
      for (let by = Math.floor(Math.min(...ys) / 2); by <= Math.floor(Math.max(...ys) / 2); by++) {
        const key = bx * 4096 + by;
        const list = bins.get(key);
        if (list) list.push(id); else bins.set(key, [id]);
      }
    }
  });
  const seen = new Set<number>();
  let overlaps = 0;
  let holeHits = 0;
  for (const list of bins.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = Math.min(list[i], list[j]), b = Math.max(list[i], list[j]);
        if (shapes[a].hole && shapes[b].hole) continue;
        const key = a * shapes.length + b;
        if (seen.has(key)) continue;
        seen.add(key);
        if (!interiorsOverlap(shapes[a].pts, shapes[b].pts)) continue;
        if (shapes[a].hole || shapes[b].hole) holeHits++; else overlaps++;
      }
    }
  }
  const vertexCount = data.length / 2;
  return { triangles: triangles.length, area, expected, relativeAreaError: Math.abs(area - expected) / expected, nonPositive, overlaps, holeHits, unused: vertexCount - used.size, outOfRange: indices.filter((v) => !Number.isInteger(v) || v < 0 || v >= vertexCount).length };
}

describe("R187-340 large-input Earcut", () => {
  for (const [holes, entry] of [[4096, "earcut"], [4096, "earcutLarge"], [4097, "earcutLarge"]] as const) {
    it(`${entry} triangulates a grid of ${holes} disjoint holes exactly within the time bound`, () => {
      const { data, holeIndices, side } = grid(holes);
      const started = performance.now();
      const indices = (entry === "earcut" ? earcut : earcutLarge)(data, holeIndices);
      const elapsed = performance.now() - started;
      const result = audit(data, holeIndices, indices, side);
      expect(result.relativeAreaError).toBeLessThan(1e-6);
      expect(result.area).toBe(result.expected);
      expect(result).toMatchObject({ nonPositive: 0, overlaps: 0, holeHits: 0, unused: 0, outOfRange: 0 });
      // An n-vertex domain with h holes triangulates into n + 2h - 2 triangles.
      expect(result.triangles).toBe(data.length / 2 + 2 * holes - 2);
      expect(elapsed).toBeLessThan(2_000);
    }, 60_000);
  }

  it("keeps earcut's 4,096-hole limit, caps the large path, and fails invalid input atomically", () => {
    const { data, holeIndices } = grid(4097);
    expect(() => earcut(data, holeIndices)).toThrow(/4096-hole limit/);
    expect(() => earcutLarge([], Array.from({ length: 65_537 }, () => 0))).toThrow(/65536-hole limit/);
    const touching = [0, 0, 10, 0, 10, 10, 0, 10, 2, 2, 2, 4, 4, 4, 4, 2, 4, 4, 4, 6, 6, 6, 6, 4];
    const snapshot = touching.slice();
    expect(() => earcutLarge(touching, [4, 8])).toThrow(/touch/);
    expect(touching).toEqual(snapshot);
    expect(() => earcutLarge([0, 0, 10, 0, 10, 10, 0, 10, 20, 20, 20, 21, 21, 21], [4])).toThrow(/inside/);
  });

  it("matches the exact path's area on concave, horizontal-edge and aligned-hole inputs", () => {
    const cases: { data: number[]; holes: number[] }[] = [
      { data: [0, 0, 6, 0, 6, 4, 4, 4, 4, 2, 2, 2, 2, 4, 0, 4], holes: [] },
      { data: [0, 0, 10, 0, 10, 1, 9, 2, 10, 3, 10, 6, 5, 4, 0, 6, 1, 3, 0, 2], holes: [] },
      { data: [0, 0, 12, 0, 12, 4, 0, 4, 1, 1, 1, 3, 3, 3, 3, 1, 5, 1, 5, 3, 7, 3, 7, 1, 9, 1, 9, 3, 11, 3, 11, 1], holes: [4, 8, 12] },
      { data: [0, 0, 8, 0, 8, 8, 0, 8, 2, 2, 3, 5, 5, 6, 6, 3, 4, 4], holes: [4] }
    ];
    for (const { data, holes } of cases) {
      const reference = earcut(data, holes);
      const large = earcutLarge(data, holes);
      const area = (indices: number[]) => {
        let sum = 0;
        for (let i = 0; i < indices.length; i += 3) {
          const twice = cross(data, indices[i], indices[i + 1], indices[i + 2]);
          expect(twice).toBeGreaterThan(0);
          sum += twice;
        }
        return sum / 2;
      };
      expect(area(large)).toBe(area(reference));
      expect(large.length).toBe(reference.length);
    }
  });
});
