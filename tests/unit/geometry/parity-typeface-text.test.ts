import { describe, expect, it } from "vitest";
import { AssetManager } from "@aura3d/assets";
import { createAuraTextGeometry, loadTypeface, TypefaceLoader, parseTypeface, type AuraTypefaceData } from "../../../packages/engine/src/public/geometry-tools";

// three.js r187 parity: FontLoader.parse, Font.generateShapes and TextGeometry. The font below is
// authored for this test in the typeface.json format (1000 units per em), so every expected count,
// area and volume is known exactly. No font file is copied from another project.
//   I  one rectangle                         i  two separate contours (stem and dot)
//   O  quadratic curves with a hole          B  a rectangle with two holes
//   c  a cubic curve                         @  a ring with a solid island inside its hole
const FONT: AuraTypefaceData = {
  familyName: "Aura Test",
  resolution: 1000,
  boundingBox: { yMin: -200, yMax: 1000 },
  underlineThickness: 50,
  glyphs: {
    " ": { ha: 300 },
    "?": { ha: 300, o: "m 50 0 l 250 0 l 250 200 l 50 200 l 50 0" },
    I: { ha: 400, o: "m 100 0 l 300 0 l 300 700 l 100 700 l 100 0" },
    i: { ha: 400, o: "m 100 0 l 300 0 l 300 500 l 100 500 l 100 0 m 100 600 l 300 600 l 300 800 l 100 800 l 100 600" },
    // `q x y cx cy`: the end point comes first, the control point second.
    O: { ha: 800, o: "m 350 0 q 700 350 700 0 q 350 700 700 700 q 0 350 0 700 q 350 0 0 0 m 350 150 q 150 350 150 150 q 350 550 150 550 q 550 350 550 550 q 350 150 550 150" },
    B: { ha: 700, o: "m 0 0 l 600 0 l 600 1000 l 0 1000 l 0 0 m 150 150 l 150 400 l 450 400 l 450 150 l 150 150 m 150 600 l 150 850 l 450 850 l 450 600 l 150 600" },
    // `b x y c1x c1y c2x c2y`: a cubic from (400,0) to (400,600) bulging to x = 550.
    c: { ha: 600, o: "m 0 0 l 400 0 b 400 600 600 200 600 400 l 0 600 l 0 0" },
    "@": { ha: 1000, o: "m 0 0 l 900 0 l 900 900 l 0 900 l 0 0 m 100 100 l 100 800 l 800 800 l 800 100 l 100 100 m 300 300 l 600 300 l 600 600 l 300 600 l 300 300" }
  }
};
const font = parseTypeface(FONT);

type Triangle = [number[], number[], number[]];
function triangles(positions: ArrayLike<number>): Triangle[] {
  const out: Triangle[] = [];
  for (let i = 0; i < positions.length; i += 9) out.push([[positions[i]!, positions[i + 1]!, positions[i + 2]!], [positions[i + 3]!, positions[i + 4]!, positions[i + 5]!], [positions[i + 6]!, positions[i + 7]!, positions[i + 8]!]]);
  return out;
}
/** Signed volume by the divergence theorem: positive when every triangle faces outwards. */
function volume(positions: ArrayLike<number>): number {
  let total = 0;
  for (const [a, b, c] of triangles(positions)) {
    total += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) - a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
  }
  return total;
}
/** Every directed edge must be matched by exactly one opposite edge: a closed, consistently wound surface. */
function openEdges(positions: ArrayLike<number>): number {
  const key = (p: number[]) => p.map((v) => Math.round(v * 1e5)).join(",");
  const edges = new Map<string, number>();
  for (const [a, b, c] of triangles(positions)) for (const [from, to] of [[a, b], [b, c], [c, a]] as const) {
    const forward = `${key(from)}>${key(to)}`, backward = `${key(to)}>${key(from)}`;
    if ((edges.get(backward) ?? 0) > 0) edges.set(backward, edges.get(backward)! - 1);
    else edges.set(forward, (edges.get(forward) ?? 0) + 1);
  }
  return [...edges.values()].reduce((sum, count) => sum + count, 0);
}
function bounds(positions: ArrayLike<number>) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) for (let axis = 0; axis < 3; axis += 1) {
    min[axis] = Math.min(min[axis]!, positions[i + axis]!); max[axis] = Math.max(max[axis]!, positions[i + axis]!);
  }
  return { min, max };
}
/** Point lists equal to 12 decimals (layout multiplies font units by size / resolution). */
function expectPoints(actual: readonly (readonly number[] | undefined)[], expected: readonly (readonly number[])[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((point, i) => point.forEach((value, axis) => expect(actual[i]![axis]).toBeCloseTo(value, 12)));
}
const ringArea = (ring: readonly (readonly [number, number])[]) => Math.abs(ring.reduce((sum, a, i) => { const b = ring[(i + 1) % ring.length]!; return sum + a[0] * b[1] - b[0] * a[1]; }, 0) / 2);

describe("managed typeface loading", () => {
  const url = "data:application/json," + encodeURIComponent(JSON.stringify(FONT));

  it("preserves advances, holes and cap groups through the asset manager", async () => {
    const manager = new AssetManager();
    manager.register(new TypefaceLoader());
    const progress: number[] = [];
    const handle = await manager.load<typeof font>(url, { type: "typeface", onProgress: e => progress.push(e.loadedBytes) });
    try {
      expect(progress.at(-1)).toBe(new TextEncoder().encode(JSON.stringify(FONT)).length);
      expect(handle.value.measure("OB", 2)).toEqual(font.measure("OB", 2));
      expect(handle.value.generateShapes("OB", 2)).toEqual(font.generateShapes("OB", 2));
      const options = { size: 1, depth: 0.5 };
      const direct = createAuraTextGeometry("B", font, options).geometry;
      const loaded = createAuraTextGeometry("B", handle.value, options).geometry;
      expect(loaded.groups).toEqual(direct.groups);
      expect(loaded.positions).toEqual(direct.positions);
      // Project both caps onto XY. A ray through either counter must miss every cap triangle.
      const caps = triangles(loaded.positions as Float32Array).filter(([a,b,c]) => a[2] === b[2] && b[2] === c[2]);
      const covered = (y: number) => caps.some(tri => {
        const signs = tri.map((a, i) => {
          const b = tri[(i + 1) % 3]!;
          return (b[0]! - a[0]!) * (y - a[1]!) - (b[1]! - a[1]!) * (0.3 - a[0]!);
        });
        return signs.every(v => v >= 0) || signs.every(v => v <= 0);
      });
      expect([0.25, 0.5, 0.75].map(covered)).toEqual([false, true, false]);
    } finally { await handle.release(); }
    expect(handle.status).toBe("disposed");
  });

  it("honors bounds, cancellation and parse errors for direct URLs", async () => {
    expect((await loadTypeface(url)).measure("OB")).toEqual(font.measure("OB"));
    await expect(loadTypeface(url, { maxBytes: 8 })).rejects.toThrow();
    await expect(loadTypeface(url, { signal: AbortSignal.abort() })).rejects.toThrow();
    await expect(loadTypeface("data:application/json,%7B%7D")).rejects.toThrow(/glyphs/);
  });
});

describe("parseTypeface", () => {
  it("reads metrics and measures text by advance width", () => {
    expect(font.familyName).toBe("Aura Test");
    expect(font.resolution).toBe(1000);
    // three's rule: (yMax - yMin + underlineThickness) / resolution.
    expect(font.lineHeight).toBeCloseTo(1.25, 12);
    expect(font.hasGlyph("I")).toBe(true);
    expect(font.hasGlyph("Z")).toBe(false);
    const two = font.measure("II", 2);
    expect(two.width).toBeCloseTo(1.6, 12);
    expect(two.height).toBeCloseTo(2.5, 12);
    expect(two.lines).toBe(1);
    expect(font.measure("I I", 1, { letterSpacing: 0.1 }).width).toBeCloseTo(0.4 + 0.3 + 0.4 + 0.2, 12);
    const three = font.measure("I\nIII\r\nI", 1, { lineHeight: 2 });
    expect(three.width).toBeCloseTo(1.2, 12);
    expect(three.height).toBeCloseTo(7.5, 12);
    expect(three.lines).toBe(3);
    expect(font.unsupported("IZ I\nQZ")).toEqual(["Z", "Q"]);
  });

  it("decodes line, quadratic and cubic commands into contours with holes", () => {
    const [stem] = font.generateShapes("I", 1);
    expectPoints(stem!.outline, [[0.1, 0], [0.3, 0], [0.3, 0.7], [0.1, 0.7]]);
    expect(stem!.holes).toEqual([]);

    const [ring] = font.generateShapes("O", 1, { curveSegments: 8 });
    expect(font.generateShapes("O", 1)).toHaveLength(1);
    expect(ring!.outline).toHaveLength(32);
    expect(ring!.holes).toHaveLength(1);
    expect(ring!.holes[0]).toHaveLength(32);
    // A quadratic through (350,0) -> (700,350) with control (700,0) passes (612.5, 87.5) at t = 0.5.
    expect(ring!.outline[4]![0]).toBeCloseTo(0.6125, 12);
    expect(ring!.outline[4]![1]).toBeCloseTo(0.0875, 12);
    // Finer sampling approaches the true area and never exceeds the convex control polygon.
    const coarse = ringArea(font.generateShapes("O", 1, { curveSegments: 2 })[0]!.outline);
    const fine = ringArea(font.generateShapes("O", 1, { curveSegments: 64 })[0]!.outline);
    expect(fine).toBeGreaterThan(coarse);
    expect(fine).toBeLessThan(0.49);

    const [bulge] = font.generateShapes("c", 1, { curveSegments: 4 });
    expect(bulge!.outline).toHaveLength(7);
    // Cubic midpoint: (400 + 3*600 + 3*600 + 400) / 8 = 550 at y = 300.
    expect(bulge!.outline[3]![0]).toBeCloseTo(0.55, 12);
    expect(bulge!.outline[3]![1]).toBeCloseTo(0.3, 12);
  });

  it("groups contours by containment, independent of winding direction", () => {
    expect(font.generateShapes("i", 1).map((shape) => shape.holes.length)).toEqual([0, 0]);
    const [letter] = font.generateShapes("B", 1);
    expect(font.generateShapes("B", 1)).toHaveLength(1);
    expect(letter!.holes).toHaveLength(2);
    // A ring, its hole and an island inside the hole: two solids, the first with the hole.
    const nested = font.generateShapes("@", 1);
    expect(nested.map((shape) => shape.holes.length)).toEqual([1, 0]);
    expect(ringArea(nested[1]!.outline)).toBeCloseTo(0.09, 12);

    // The same "O" drawn the other way round (PostScript winding) gives the same solid and hole.
    const reversed = parseTypeface({ ...FONT, glyphs: { O: { ha: 800, o: "m 350 0 q 0 350 0 0 q 350 700 0 700 q 700 350 700 700 q 350 0 700 0 m 350 150 q 550 350 550 150 q 350 550 550 550 q 150 350 150 550 q 350 150 150 150" } } });
    const [other] = reversed.generateShapes("O", 1, { curveSegments: 8 });
    expect(other!.holes).toHaveLength(1);
    expect(ringArea(other!.outline)).toBeCloseTo(ringArea(font.generateShapes("O", 1, { curveSegments: 8 })[0]!.outline), 12);
    expect(ringArea(other!.holes[0]!)).toBeLessThan(ringArea(other!.outline));
  });

  it("lays out lines, alignment and letter spacing", () => {
    const left = font.generateShapes("II\nI", 1);
    expectPoints(left.map((shape) => shape.outline[0]), [[0.1, 0], [0.5, 0], [0.1, -1.25]]);
    const centred = font.generateShapes("II\nI", 1, { align: "center" });
    expectPoints(centred.map((shape) => [shape.outline[0]![0]]), [[-0.3], [0.1], [-0.1]]);
    const right = font.generateShapes("I", 1, { align: "right", letterSpacing: 0.5 });
    expect(right[0]!.outline[1]![0]).toBeCloseTo(-0.1, 12);
    expect(font.generateShapes("I I", 2, { letterSpacing: 0.25 })[1]!.outline[0]![0]).toBeCloseTo(0.8 + 0.25 + 0.6 + 0.25 + 0.2, 12);
    // A character with no glyph is drawn with "?", as three.js does; a space draws nothing.
    expectPoints(font.generateShapes("Z", 1)[0]!.outline, [[0.05, 0], [0.25, 0], [0.25, 0.2], [0.05, 0.2]]);
    expect(font.generateShapes("  ", 1)).toEqual([]);
  });

  it("rejects malformed fonts and arguments", () => {
    expect(() => parseTypeface({} as never)).toThrow(/glyphs/);
    expect(() => parseTypeface({ glyphs: {}, resolution: 0 })).toThrow(/resolution/);
    expect(() => parseTypeface({ resolution: 1000, glyphs: { x: { ha: 100, o: "m 0 0 k 1 1" } } }).generateShapes("x")).toThrow(/unknown command/);
    expect(() => parseTypeface({ resolution: 1000, glyphs: { x: { ha: 100, o: "l 1 1" } } }).generateShapes("x")).toThrow(/before its first move/);
    expect(() => parseTypeface({ resolution: 1000, glyphs: { x: { ha: 100, o: "m 0 0 l 1" } } }).generateShapes("x")).toThrow(/non-numeric/);
    expect(() => font.generateShapes("I", 0)).toThrow(/size/);
    expect(() => font.generateShapes("I", 1, { curveSegments: 0 })).toThrow(/curveSegments/);
    expect(() => font.generateShapes("I", 1, { align: "middle" as never })).toThrow(/align/);
    expect(() => font.measure("I".repeat(5000))).toThrow(/4096/);
  });
});

describe("createAuraTextGeometry", () => {
  it("extrudes a glyph into a closed, outward-facing solid of the right size", () => {
    const { geometry, shapeCount, width, unsupportedCharacters } = createAuraTextGeometry("I", font, { size: 1, depth: 0.5 });
    const positions = geometry.positions as Float32Array;
    expect(shapeCount).toBe(1);
    expect(width).toBeCloseTo(0.4, 12);
    expect(unsupportedCharacters).toEqual([]);
    // 2 caps of 2 triangles + 4 walls of 2 triangles.
    expect(positions.length / 9).toBe(12);
    const box = bounds(positions);
    for (const [axis, lo, hi] of [[0, 0.1, 0.3], [1, 0, 0.7], [2, 0, 0.5]] as const) {
      expect(box.min[axis]).toBeCloseTo(lo, 6);
      expect(box.max[axis]).toBeCloseTo(hi, 6);
    }
    expect(openEdges(positions)).toBe(0);
    expect(volume(positions)).toBeCloseTo(0.2 * 0.7 * 0.5, 6);
    // Flat normals: each vertex normal is its triangle's unit geometric normal.
    const normals = geometry.normals as Float32Array;
    triangles(positions).forEach(([a, b, c], t) => {
      const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], v = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
      const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      const length = Math.hypot(n[0]!, n[1]!, n[2]!);
      for (let corner = 0; corner < 3; corner += 1) for (let axis = 0; axis < 3; axis += 1) {
        expect(normals[(t * 3 + corner) * 3 + axis]).toBeCloseTo(n[axis]! / length, 5);
      }
    });
    // Groups: faces first (material 0), then sides (material 1), covering every vertex.
    expect(geometry.groups).toEqual([{ start: 0, count: 12, materialIndex: 0 }, { start: 12, count: 24, materialIndex: 1 }]);
    // The front cap is at z = depth and faces +Z; the back cap faces -Z.
    const caps = triangles(positions).slice(0, 4).map((tri, t) => ({ z: tri[0]![2]!, nz: normals[t * 9 + 2]! }));
    expect(caps.filter((cap) => Math.abs(cap.z - 0.5) < 1e-6).every((cap) => cap.nz > 0.99)).toBe(true);
    expect(caps.filter((cap) => Math.abs(cap.z) < 1e-6).every((cap) => cap.nz < -0.99)).toBe(true);
    const uvs = geometry.uvs as Float32Array;
    expect(uvs.length).toBe((positions.length / 3) * 2);
    expect(uvs.every(Number.isFinite)).toBe(true);
  });

  it("keeps holes open and separate contours separate", () => {
    const depth = 0.25;
    const ring = createAuraTextGeometry("O", font, { size: 1, depth, curveSegments: 8 });
    const [shape] = font.generateShapes("O", 1, { curveSegments: 8 });
    expect(openEdges(ring.geometry.positions as Float32Array)).toBe(0);
    expect(volume(ring.geometry.positions as Float32Array)).toBeCloseTo((ringArea(shape!.outline) - ringArea(shape!.holes[0]!)) * depth, 5);

    const letter = createAuraTextGeometry("B", font, { size: 1, depth });
    expect(openEdges(letter.geometry.positions as Float32Array)).toBe(0);
    expect(volume(letter.geometry.positions as Float32Array)).toBeCloseTo((0.6 - 2 * 0.3 * 0.25) * depth, 5);

    const nested = createAuraTextGeometry("@", font, { size: 1, depth });
    expect(nested.shapeCount).toBe(2);
    expect(volume(nested.geometry.positions as Float32Array)).toBeCloseTo((0.81 - 0.49 + 0.09) * depth, 5);

    const word = createAuraTextGeometry("iI\nO", font, { size: 2, depth: 0.5, curveSegments: 4, align: "center" });
    expect(word.shapeCount).toBe(4);
    expect(word.unsupportedCharacters).toEqual([]);
    expect(openEdges(word.geometry.positions as Float32Array)).toBe(0);
    const box = bounds(word.geometry.positions as Float32Array);
    expect(box.max[1]).toBeCloseTo(1.6, 6);
    expect(box.min[1]).toBeCloseTo(-2.5, 6);
    expect(box.min[0]).toBeCloseTo(-0.8, 6);
  });

  it("bevels grow the outline and the depth on both sides", () => {
    const plain = createAuraTextGeometry("I", font, { size: 1, depth: 0.5 });
    const bevelled = createAuraTextGeometry("I", font, { size: 1, depth: 0.5, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.03, bevelSegments: 2 });
    const a = bounds(plain.geometry.positions as Float32Array), b = bounds(bevelled.geometry.positions as Float32Array);
    expect(b.min[0]).toBeCloseTo(a.min[0]! - 0.03, 5);
    expect(b.max[0]).toBeCloseTo(a.max[0]! + 0.03, 5);
    expect(b.min[2]).toBeCloseTo(-0.04, 5);
    expect(b.max[2]).toBeCloseTo(0.54, 5);
    expect(openEdges(bevelled.geometry.positions as Float32Array)).toBe(0);
    expect(volume(bevelled.geometry.positions as Float32Array)).toBeGreaterThan(volume(plain.geometry.positions as Float32Array));
    expect((bevelled.geometry.positions as Float32Array).length).toBeGreaterThan((plain.geometry.positions as Float32Array).length);
  });

  it("builds flat text at depth 0", () => {
    const { geometry } = createAuraTextGeometry("B", font, { size: 1, depth: 0 });
    const positions = geometry.positions as Float32Array, normals = geometry.normals as Float32Array;
    let area = 0;
    for (const [a, b, c] of triangles(positions)) {
      expect(a[2]).toBe(0);
      area += ((b[0]! - a[0]!) * (c[1]! - a[1]!) - (c[0]! - a[0]!) * (b[1]! - a[1]!)) / 2;
    }
    // Positive: every triangle is counter-clockwise seen from +Z, and the holes are not filled.
    expect(area).toBeCloseTo(0.6 - 2 * 0.3 * 0.25, 6);
    for (let i = 0; i < normals.length; i += 3) expect([normals[i], normals[i + 1], normals[i + 2]]).toEqual([0, 0, 1]);
    expect(geometry.groups).toBeUndefined();
  });

  it("uses three's TextGeometry defaults and reports unsupported characters", () => {
    const { geometry, unsupportedCharacters } = createAuraTextGeometry("IZ", font);
    const box = bounds(geometry.positions as Float32Array);
    // size 100 and depth 50, no bevel.
    expect(box.max[1]).toBeCloseTo(70, 4);
    expect(box.max[2]).toBeCloseTo(50, 4);
    expect(box.min[2]).toBeCloseTo(0, 4);
    expect(unsupportedCharacters).toEqual(["Z"]);
    expect(() => createAuraTextGeometry("   ", font)).toThrow(/no glyph outlines/);
    // An outline that crosses itself (an uneven bow-tie) is split into simple sub-rings and extruded cleanly.
    const broken = parseTypeface({ resolution: 1000, glyphs: { x: { ha: 500, o: "m 0 0 l 400 400 l 400 0 l 0 200 l 0 0" } } });
    const repaired = createAuraTextGeometry("x", broken, { size: 1, depth: 0.1 });
    expect(repaired.shapeCount).toBe(2);
    expect(openEdges(repaired.geometry.positions as Float32Array)).toBe(0);
    expect(volume(repaired.geometry.positions as Float32Array)).toBeGreaterThan(0);
    expect(font.generateShapes("iO", 1).map((shape) => shape.character)).toEqual(["i", "i", "O"]);
    expect(() => createAuraTextGeometry("I", font, { depth: -1 })).toThrow(/depth/);
    expect(() => createAuraTextGeometry("I", {} as never)).toThrow(/parseTypeface/);
  });
});
