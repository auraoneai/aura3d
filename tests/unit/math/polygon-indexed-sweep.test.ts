import { describe, expect, it } from "vitest";
import { earcut, earcutAsync, triangulatePolygonBatch } from "../../../packages/math/src/ShapeUtils";

function grid(count: number) {
  const data: number[] = [], holes: number[] = [];
  function box(x: number, y: number, size: number) {
    data.push(x, y, 42, x + size, y, 42, x + size, y + size, 42, x, y + size, 42);
  }
  box(0, 0, 200);
  for (let i = 0; i < count; i++) {
    holes.push(data.length / 3);
    box(i % 64 * 3 + 1, Math.floor(i / 64) * 3 + 1, 1);
  }
  return { data, holes };
}

describe("indexed polygon sweep", () => {
  it("covers a 4097-hole grid exactly once and preserves strided vertex indices", () => {
    const { data, holes } = grid(4097);
    const original = [...data];
    const indices = earcut(data, holes, 3);
    expect(data).toEqual(original);
    expect(indices.length).toBe(3 * (data.length / 3 + 2 * holes.length - 2));
    const boundary = new Set<string>();
    const add = (a: number, b: number) => {
      if (!boundary.delete(b + ":" + a)) {
        if (boundary.has(a + ":" + b)) throw new Error("Duplicate directed edge");
        boundary.add(a + ":" + b);
      }
    };
    // Opposite internal edges cancel. With positive triangle orientations,
    // matching the polygon boundary proves unit winding (no overlaps).
    for (const offset of [0, ...holes]) for (let j = 0; j < 4; j++) {
      add(offset + j, offset + (j + (offset ? 1 : 3)) % 4);
    }
    let area = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i]!, b = indices[i + 1]!, c = indices[i + 2]!;
      add(a,b); add(b,c); add(c,a);
      const x = (p: number) => data[3 * p]!, y = (p: number) => data[3 * p + 1]!;
      const det = (x(b) - x(a)) * (y(c) - y(a)) - (x(c) - x(a)) * (y(b) - y(a));
      if (!(det > 0)) throw new Error("Invalid or non-positive triangle");
      area += det / 2;
    }
    expect(boundary.size).toBe(0);
    expect(area).toBe(200 ** 2 - holes.length);
  });
  it("subdivides for independent workers and rejects partial or corrupt replies", async () => {
    const { data, holes } = grid(137);
    let jobs = 0;
    const result = await earcutAsync(data, holes, async batch => {
      jobs++;
      return triangulatePolygonBatch(structuredClone(batch));
    }, 3);
    expect(jobs).toBe(4);
    expect(result).toEqual(earcut(data, holes, 3));
    await expect(earcutAsync(data, holes, async () => [], 3)).rejects.toThrow(/batch/);
    await expect(earcutAsync(data, holes, async batch => {
      const reply = triangulatePolygonBatch(batch);
      reply[0]![0] = -1;
      return reply;
    }, 3)).rejects.toThrow(/triangle/);
    data[12] = -1;
    await expect(earcutAsync(data, holes, async () => { throw new Error("unexpected dispatch"); }, 3)).rejects.toThrow(/cross|touch/);
  });
});
