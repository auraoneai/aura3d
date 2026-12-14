/**
 * ShapePath (sub-paths sorted into shapes and holes) and the public scalar interpolation helpers.
 */
import { describe, expect, it } from "vitest";
import { ArcCurve, CatmullRom, CubicBezier, Path, QuadraticBezier, Shape, ShapePath, Vector2, isClockWise, triangulateShape } from "@aura3d/math";
import { extrudeParityMesh } from "../../../packages/rendering/src/geometry/Extrude";
import { shapeParityMesh } from "../../../packages/rendering/src/geometry/Shape";

/** Closed square from (x, y) with the given side, drawn clockwise (y up) or counter-clockwise. */
const square = (path: ShapePath, x: number, y: number, side: number, clockwise: boolean): void => {
  const corners: [number, number][] = clockwise
    ? [[x, y], [x, y + side], [x + side, y + side], [x + side, y]]
    : [[x, y], [x + side, y], [x + side, y + side], [x, y + side]];
  path.moveTo(...corners[0]!);
  for (const corner of [...corners.slice(1), corners[0]!]) path.lineTo(...corner);
};
/** Area of a triangulated shape: the outline minus its holes. */
const filledArea = (shape: ReturnType<ShapePath["toShapes"]>[number]): number => {
  const { shape: outline, holes } = shape.extractPoints(12);
  const open = (points: Vector2[]) => (points.length > 1 && points[0]!.equals(points[points.length - 1]!) ? points.slice(0, -1) : points);
  const rings = [open(outline), ...holes.map(open)];
  const all = rings.flat();
  let area = 0;
  for (const [a, b, c] of triangulateShape(rings[0]!, rings.slice(1))) {
    const p = all[a]!, q = all[b]!, r = all[c]!;
    area += Math.abs((q.x - p.x) * (r.y - p.y) - (r.x - p.x) * (q.y - p.y)) / 2;
  }
  return area;
};

describe("ShapePath.toShapes", () => {
  it("makes one shape of a single sub-path, whichever way it is drawn", () => {
    for (const clockwise of [true, false]) {
      const path = new ShapePath();
      square(path, 0, 0, 4, clockwise);
      for (const isCCW of [false, true]) {
        const shapes = path.toShapes(isCCW);
        expect(shapes).toHaveLength(1);
        expect(shapes[0]!.holes).toEqual([]);
        expect(filledArea(shapes[0]!)).toBeCloseTo(16, 6);
      }
    }
  });

  it("turns a sub-path drawn the other way round into a hole of the outline that contains it", () => {
    const path = new ShapePath();
    square(path, 0, 0, 4, true);   // outline
    square(path, 1, 1, 2, false);  // hole
    const shapes = path.toShapes();
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.holes).toHaveLength(1);
    expect(filledArea(shapes[0]!)).toBeCloseTo(16 - 4, 6);
    // The hole is the sub-path itself, with its points.
    expect(shapes[0]!.holes[0]).toBe(path.subPaths[1]);
    // With the opposite convention the roles swap: the inner square is the outline, and the outer one,
    // which lies inside nothing, is kept as a shape of its own.
    const swapped = path.toShapes(true);
    expect(swapped.map((shape) => shape.holes.length)).toEqual([0, 0]);
    expect(swapped.map(filledArea).map((area) => Math.round(area))).toEqual([4, 16]);
  });

  it("keeps separate outlines separate and gives each hole to its own outline", () => {
    const path = new ShapePath();
    square(path, 0, 0, 4, true);
    square(path, 10, 0, 4, true);
    square(path, 11, 1, 2, false); // inside the second outline only
    const shapes = path.toShapes();
    expect(shapes.map((shape) => shape.holes.length)).toEqual([0, 1]);
    expect(shapes.map(filledArea).map((area) => Math.round(area))).toEqual([16, 12]);
  });

  it("gives a hole to the smallest outline around it (an island inside a hole inside an outline)", () => {
    const path = new ShapePath();
    square(path, 0, 0, 10, true);  // outer outline, area 100
    square(path, 2, 2, 6, false);  // hole in it, area 36
    square(path, 3, 3, 4, true);   // island inside the hole, area 16
    square(path, 4, 4, 2, false);  // hole in the island, area 4
    const shapes = path.toShapes();
    expect(shapes.map((shape) => shape.holes.length)).toEqual([1, 1]);
    expect(shapes.map(filledArea).map((area) => Math.round(area))).toEqual([100 - 36, 16 - 4]);
    expect(shapes[0]!.holes[0]).toBe(path.subPaths[1]);
    expect(shapes[1]!.holes[0]).toBe(path.subPaths[3]);
  });

  it("returns every sub-path as a shape when they all run the same way", () => {
    const path = new ShapePath();
    square(path, 0, 0, 4, false);
    square(path, 10, 0, 2, false);
    // Default convention: both are "holes" with no outline to sit in, so both are kept as shapes.
    expect(path.toShapes().map(filledArea).map((area) => Math.round(area))).toEqual([16, 4]);
    expect(path.toShapes(true).map(filledArea).map((area) => Math.round(area))).toEqual([16, 4]);
  });

  it("applies each fill rule to nested outlines with identical winding", () => {
    const path = new ShapePath();
    square(path, 3, 3, 4, true);
    square(path, 0, 0, 10, true);
    square(path, 2, 2, 6, true);
    expect(path.toShapes({ fillRule: "nonzero" }).map(filledArea)).toEqual([100]);
    expect(path.toShapes({ fillRule: "evenodd" }).map(filledArea)).toEqual([64, 16]);
    expect(path.toShapes().map(filledArea)).toEqual([16, 100, 36]);
  });

  it("accumulates winding through outlines that do not change the fill", () => {
    const path = new ShapePath();
    square(path, 0, 0, 10, false);
    square(path, 1, 1, 8, false);
    square(path, 2, 2, 6, true);
    square(path, 3, 3, 4, true);
    square(path, 4, 4, 2, false);
    const shapes = path.toShapes({ fillRule: "nonzero" });
    expect(shapes.map(filledArea)).toEqual([84, 4]);
    expect(shapes[0]?.holes).toEqual([path.subPaths[3]]);
  });

  it("finds the interior of a concave outline with a bounding-box center in its cutout", () => {
    const path = new ShapePath();
    path.moveTo(0, 0).lineTo(10, 0).lineTo(10, 2).lineTo(2, 2)
      .lineTo(2, 8).lineTo(10, 8).lineTo(10, 10).lineTo(0, 10).lineTo(0, 0);
    path.moveTo(0.5, 0.5).lineTo(9.5, 0.5).lineTo(9.5, 1.5).lineTo(1.5, 1.5)
      .lineTo(1.5, 8.5).lineTo(9.5, 8.5).lineTo(9.5, 9.5).lineTo(0.5, 9.5).lineTo(0.5, 0.5);
    square(path, 4, 4, 2, false);
    expect(path.toShapes({ fillRule: "nonzero" }).map(filledArea)).toEqual([52, 4]);
    expect(path.toShapes({ fillRule: "evenodd" }).map(filledArea)).toEqual([27, 4]);
  });

  it("keeps a thin circular hole when the outer samples miss its extrema", () => {
    const path = new ShapePath();
    const angle = Math.PI / 24;
    path.moveTo(Math.cos(angle), Math.sin(angle));
    path.currentPath!.absarc(0, 0, 1, angle, angle + 2 * Math.PI);
    path.moveTo(0.999, 0);
    path.currentPath!.absarc(0, 0, 0.999, 0, 2 * Math.PI);
    const shapes = path.toShapes({ fillRule: "evenodd" });
    expect(shapes).toHaveLength(1);
    expect(shapes[0]?.holes).toEqual([path.subPaths[1]]);
    expect(path.toShapes({ fillRule: "nonzero" })[0]?.holes).toEqual([]);
  });

  it("preserves curve sampling in the outline and holes of a clone", () => {
    const shape = new Shape().absellipse(0, 0, 3, 2, 0, 2 * Math.PI);
    const hole = new Path().absellipse(0, 0, 1, 0.5, 0, 2 * Math.PI);
    shape.holes.push(hole);
    const curve = shape.curves[0]!;
    const holeCurve = hole.curves[0]!;
    curve.arcLengthDivisions = 8;
    holeCurve.arcLengthDivisions = 11;
    const copy = shape.clone();
    const copiedCurve = copy.curves[0]!;
    const copiedHole = copy.holes[0]!.curves[0]!;
    expect(copiedCurve.arcLengthDivisions).toBe(8);
    expect(copiedHole.arcLengthDivisions).toBe(11);
    expect(copiedCurve.getLength()).toBe(curve.getLength());
    expect(copiedHole.getLength()).toBe(holeCurve.getLength());
  });

  it("clones shapes, holes, and circular arcs without changing the cap or wall", () => {
    const shape = new Shape();
    shape.add(new ArcCurve(0, 0, 3, 0, Math.PI * 2, true));
    shape.autoClose = true;
    const hole = new Path();
    hole.add(new ArcCurve(0, 0, 1));
    hole.autoClose = true;
    shape.holes.push(hole);
    const copy = shape.clone();
    expect(copy).toBeInstanceOf(Shape);
    expect(copy.uuid).not.toBe(shape.uuid);
    expect(copy.holes[0]).not.toBe(hole);
    expect(copy.curves[0]).toBeInstanceOf(ArcCurve);
    expect(copy.holes[0]?.curves[0]).toBeInstanceOf(ArcCurve);
    expect(copy.holes[0]?.curves[0]).not.toBe(hole.curves[0]);
    expect(copy.extractPoints(12)).toEqual(shape.extractPoints(12));
    const params = { bevelEnabled: false, depth: 2, curveSegments: 12 };
    expect(extrudeParityMesh({ ...params, shape: copy })).toEqual(extrudeParityMesh({ ...params, shape }));
    copy.holes.length = 0;
    expect(shape.holes).toHaveLength(1);
  });

  it("samples curved sub-paths and ignores degenerate ones", () => {
    const path = new ShapePath();
    // A lens: two quadratic arcs between (0, 0) and (4, 0), drawn clockwise (up and over, then back under).
    path.moveTo(0, 0).quadraticCurveTo(2, 4, 4, 0).quadraticCurveTo(2, -4, 0, 0);
    // A cubic blob apart from it, a two-point line, and a zero-area sliver: the last two are ignored.
    path.moveTo(10, 0).bezierCurveTo(10, 3, 14, 3, 14, 0).lineTo(10, 0);
    path.moveTo(20, 0).lineTo(21, 0);
    path.moveTo(30, 0).lineTo(31, 0).lineTo(32, 0).lineTo(30, 0);
    const shapes = path.toShapes();
    expect(shapes).toHaveLength(2);
    // Area between a quadratic Bezier arc and its chord is 2/3 of chord times the curve's height (half the
    // control height): 2/3 * 4 * 2 = 5.33 per arc, 10.67 for the lens. Sampled, so a little less.
    expect(filledArea(shapes[0]!)).toBeGreaterThan(10.2);
    expect(filledArea(shapes[0]!)).toBeLessThanOrEqual(32 / 3 + 1e-6);
    // The cubic from (10, 0) with controls (10, 3) and (14, 3) to (14, 0): y(t) = 9t(1-t) and dx/dt = 24t(1-t),
    // so the area above the chord is 216 * integral of t^2 (1-t)^2 = 216 / 30 = 7.2. With 12 divisions the
    // inscribed polygon is 7.1169.
    expect(filledArea(shapes[1]!)).toBeCloseTo(7.116898, 5);
    expect(filledArea(shapes[1]!)).toBeLessThan(7.2);
    expect(isClockWise(shapes[0]!.getPoints(12))).toBe(true);
  });

  it("builds a mesh through the engine's shape generator, holes cut out", () => {
    const path = new ShapePath();
    square(path, 0, 0, 4, true);
    square(path, 1, 1, 2, false);
    const [shape] = path.toShapes();
    const mesh = shapeParityMesh({ shape });
    const positions = mesh.positions;
    const indices = mesh.indices;
    if (!indices) throw new Error("the shape mesh has no index");
    let area = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [indices[i]!, indices[i + 1]!, indices[i + 2]!].map((index) => [positions[index * 3]!, positions[index * 3 + 1]!]);
      area += Math.abs((b![0]! - a![0]!) * (c![1]! - a![1]!) - (c![0]! - a![0]!) * (b![1]! - a![1]!)) / 2;
    }
    expect(area).toBeCloseTo(12, 5);
    expect(mesh.positions.length / 3).toBe(8); // 4 outline corners + 4 hole corners
  });

  it("starts a sub-path on every moveTo, chains, and refuses to draw before one", () => {
    const path = new ShapePath();
    expect(() => path.lineTo(1, 1)).toThrow(/moveTo first/);
    expect(() => path.quadraticCurveTo(0, 0, 1, 1)).toThrow(/moveTo first/);
    expect(path.toShapes()).toEqual([]);
    expect(path.moveTo(0, 0).lineTo(1, 0).splineThru([new Vector2(1, 1), new Vector2(0, 1)])).toBe(path);
    path.moveTo(5, 5);
    expect(path.subPaths).toHaveLength(2);
    expect(path.currentPath).toBe(path.subPaths[1]);
    expect(path.type).toBe("ShapePath");
    expect([path.color.r, path.color.g, path.color.b, path.color.a]).toEqual([1, 1, 1, 1]);
  });
});

describe("scalar interpolation helpers", () => {
  it("CatmullRom passes through the two middle points and is linear on evenly spaced collinear input", () => {
    expect(CatmullRom(0, 0, 1, 2, 3)).toBe(1);
    expect(CatmullRom(1, 0, 1, 2, 3)).toBe(2);
    for (const t of [0.1, 0.25, 0.5, 0.9]) expect(CatmullRom(t, 0, 1, 2, 3)).toBeCloseTo(1 + t, 12);
    // Tangent at p1 is (p2 - p0) / 2: a small step from t = 0 moves by that slope.
    const h = 1e-6;
    expect((CatmullRom(h, 0, 5, 7, 2) - 5) / h).toBeCloseTo((7 - 0) / 2, 4);
    expect((7 - CatmullRom(1 - h, 0, 5, 7, 2)) / h).toBeCloseTo((2 - 5) / 2, 4);
  });

  it("QuadraticBezier and CubicBezier match their Bernstein forms and end at their end points", () => {
    expect([QuadraticBezier(0, 3, 9, 5), QuadraticBezier(1, 3, 9, 5)]).toEqual([3, 5]);
    expect(QuadraticBezier(0.5, 0, 10, 0)).toBe(5);
    expect([CubicBezier(0, 3, 9, -4, 5), CubicBezier(1, 3, 9, -4, 5)]).toEqual([3, 5]);
    expect(CubicBezier(0.5, 0, 0, 8, 8)).toBe(4);
    for (const t of [0.2, 0.37, 0.8]) {
      const k = 1 - t;
      expect(QuadraticBezier(t, 1, -2, 6)).toBeCloseTo(k * k * 1 + 2 * k * t * -2 + t * t * 6, 12);
      expect(CubicBezier(t, 1, -2, 6, 4)).toBeCloseTo(k ** 3 * 1 + 3 * k * k * t * -2 + 3 * k * t * t * 6 + t ** 3 * 4, 12);
    }
    // A cubic with control values at thirds is a straight line.
    for (const t of [0.25, 0.5, 0.75]) expect(CubicBezier(t, 0, 1, 2, 3)).toBeCloseTo(3 * t, 12);
  });
});
