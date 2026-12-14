import { Vector2 } from "../Vector2.js";
import { Color } from "../Color.js";
import { isClockWise } from "../independent/PolygonTriangulation.js";
import { Box2 } from "../independent/mutable/Box2.js";
import { LineCurve } from "./LineCurve.js";
import { Path } from "./Path.js";
import { Shape } from "./Shape.js";

/** True when `point` is inside the closed polygon (even-odd rule). A point on the boundary may report either. */
function insidePolygon(point: Vector2, polygon: readonly Vector2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i]!, b = polygon[j]!;
    if ((a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Signed area of a closed polygon, positive for counter-clockwise winding. */
function polygonArea(points: readonly Vector2[]): number {
  let twice = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) twice += points[j]!.x * points[i]!.y - points[i]!.x * points[j]!.y;
  return twice / 2;
}

/** A sampled outline without a repeated closing point. */
function outlineOf(path: Path): Vector2[] {
  const points = path.getPoints();
  if (points.length > 1 && points[0]!.x === points[points.length - 1]!.x && points[0]!.y === points[points.length - 1]!.y) points.pop();
  return points;
}

function shapeFromPath(path: Path): Shape {
  const shape = new Shape();
  shape.curves.push(...path.curves);
  shape.currentPoint = path.currentPoint.clone();
  shape.autoClose = path.autoClose;
  return shape;
}

function interiorPoint(points: readonly Vector2[], bounds: Box2): Vector2 {
  const center = new Vector2((bounds.min.x + bounds.max.x) / 2, (bounds.min.y + bounds.max.y) / 2);
  if (insidePolygon(center, points)) return center;
  // The center of a concave outline's bounds can miss the polygon. Pick the
  // midpoint of the first filled span of its horizontal scanline.
  const crossings: number[] = [];
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[j]!, b = points[i]!;
    if ((a.y > center.y) !== (b.y > center.y)) {
      crossings.push(a.x + (center.y - a.y) * (b.x - a.x) / (b.y - a.y));
    }
  }
  crossings.sort((a, b) => a - b);
  return crossings.length >= 2 ? new Vector2((crossings[0]! + crossings[1]!) / 2, center.y) : center;
}

interface SampledPath {
  path: Path;
  points: Vector2[];
  area: number;
}

function shapesByFillRule(sampled: SampledPath[], fillRule: "nonzero" | "evenodd"): Shape[] {
  type Boundary = { shape: Shape; isHole: boolean };
  type FillEntry = SampledPath & { bounds: Box2; winding: number; boundary?: Boundary };
  const entries = sampled.sort((a, b) => Math.abs(b.area) - Math.abs(a.area)).map((entry): FillEntry => ({
    ...entry,
    bounds: new Box2().setFromPoints(entry.points),
    winding: Math.sign(entry.area),
  }));
  const filled = fillRule === "evenodd" ? (winding: number) => winding % 2 !== 0 : (winding: number) => winding !== 0;
  const shapes: Shape[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const point = interiorPoint(entry.points, entry.bounds);
    let outsideWinding = 0;
    // Area ordering lets us visit the innermost enclosing path first.
    for (let j = i - 1; j >= 0; j -= 1) {
      const candidate = entries[j]!;
      if (!candidate.bounds.containsPoint(point)) continue;
      // Polygon bounds are exact for straight outlines. Samples of curved outlines
      // can miss their extrema, so classify them by the interior probe.
      if (!candidate.bounds.containsBox(entry.bounds) && candidate.path.curves.every((curve) => curve instanceof LineCurve)) continue;
      if (!insidePolygon(point, candidate.points)) continue;
      outsideWinding = candidate.winding;
      entry.boundary = candidate.boundary;
      break;
    }
    entry.winding += outsideWinding;
    const insideFilled = filled(entry.winding);
    if (insideFilled === filled(outsideWinding)) continue;
    if (insideFilled) {
      const shape = shapeFromPath(entry.path);
      entry.boundary = { shape, isHole: false };
      shapes.push(shape);
    } else if (entry.boundary && !entry.boundary.isHole) {
      entry.boundary.shape.holes.push(entry.path);
      entry.boundary = { shape: entry.boundary.shape, isHole: true };
    }
  }
  return shapes;
}

/**
 * A drawing made of several sub-paths, as in an SVG path or a font glyph: each `moveTo` starts a new
 * sub-path, and `toShapes()` sorts the sub-paths into filled shapes and the holes inside them.
 *
 * Which sub-paths are outlines and which are holes is decided by the direction they are drawn in.
 * By default a clockwise sub-path is an outline and a counter-clockwise one is a hole (the y-down
 * convention of SVG and of most fonts); pass `true` to `toShapes` for the opposite.
 *
 * @example
 * ```ts
 * import { ShapePath } from "@aura3d/engine/math";
 *
 * // A 4 x 4 square with a 2 x 2 square hole, the hole drawn the other way round.
 * const path = new ShapePath();
 * path.moveTo(0, 0).lineTo(0, 4).lineTo(4, 4).lineTo(4, 0).lineTo(0, 0);
 * path.moveTo(1, 1).lineTo(3, 1).lineTo(3, 3).lineTo(1, 3).lineTo(1, 1);
 * const shapes = path.toShapes();
 * console.log(shapes.length, shapes[0]!.holes.length); // 1 1
 * ```
 */
export class ShapePath {
  readonly type = "ShapePath";
  /** Fill colour carried with the path, for a caller that draws it. Not used by `toShapes`. */
  color = new Color();
  /** The sub-paths, in the order they were started. */
  subPaths: Path[] = [];
  /** The sub-path the next drawing command adds to, or `null` before the first `moveTo`. */
  currentPath: Path | null = null;

  /** Start a new sub-path at a point. */
  moveTo(x: number, y: number): this {
    this.currentPath = new Path();
    this.subPaths.push(this.currentPath);
    this.currentPath.moveTo(x, y);
    return this;
  }

  private drawing(command: string): Path {
    if (!this.currentPath) throw new Error(`ShapePath.${command} needs a moveTo first.`);
    return this.currentPath;
  }

  /** Straight line from the current point. */
  lineTo(x: number, y: number): this {
    this.drawing("lineTo").lineTo(x, y);
    return this;
  }

  /** Quadratic curve from the current point with one control point. */
  quadraticCurveTo(controlX: number, controlY: number, x: number, y: number): this {
    this.drawing("quadraticCurveTo").quadraticCurveTo(controlX, controlY, x, y);
    return this;
  }

  /** Cubic curve from the current point with two control points. */
  bezierCurveTo(control1X: number, control1Y: number, control2X: number, control2Y: number, x: number, y: number): this {
    this.drawing("bezierCurveTo").bezierCurveTo(control1X, control1Y, control2X, control2Y, x, y);
    return this;
  }

  /** Smooth curve from the current point through the given points. */
  splineThru(points: readonly Vector2[]): this {
    this.drawing("splineThru").splineThru(points);
    return this;
  }

  /**
   * Sort the sub-paths into shapes. A sub-path drawn clockwise is an outline and one drawn
   * counter-clockwise is a hole; with `isCCW` true it is the other way round. Each hole is given to the
   * smallest outline that contains it. A path with a single sub-path is always one shape, whichever way
   * it is drawn. A hole that lies inside no outline becomes a shape of its own, so nothing drawn is lost.
   * Sub-paths with fewer than three distinct points are ignored.
   * Pass `{ fillRule: "nonzero" }` or `{ fillRule: "evenodd" }` to classify nested simple outlines
   * by their accumulated winding, as in three.js r187.
   *
   * @example
   * ```ts
   * import { ShapePath } from "@aura3d/engine/math";
   *
   * const path = new ShapePath();
   * path.moveTo(0, 0).lineTo(0, 2).lineTo(2, 2).lineTo(2, 0).lineTo(0, 0);    // one square
   * path.moveTo(5, 0).lineTo(5, 2).lineTo(7, 2).lineTo(7, 0).lineTo(5, 0);    // another, apart from it
   * console.log(path.toShapes().length); // 2
   * ```
   */
  toShapes(isCCW: boolean | { readonly fillRule: "nonzero" | "evenodd" } = false): Shape[] {
    const sampled = this.subPaths
      .map((path) => {
        const points = outlineOf(path);
        return { path, points, area: polygonArea(points) };
      })
      .filter((entry) => entry.points.length >= 3 && Math.abs(entry.area) > 0);
    if (typeof isCCW !== "boolean") return shapesByFillRule(sampled, isCCW.fillRule);
    if (sampled.length === 0) return [];
    if (sampled.length === 1) return [shapeFromPath(sampled[0]!.path)];

    const outlines: { shape: Shape; points: Vector2[]; area: number }[] = [];
    const holes: { path: Path; points: Vector2[] }[] = [];
    for (const entry of sampled) {
      // isClockWise reads the signed area with y up; an outline is clockwise unless `isCCW`.
      const clockwise = isClockWise(entry.points);
      if (clockwise !== isCCW) outlines.push({ shape: shapeFromPath(entry.path), points: entry.points, area: Math.abs(entry.area) });
      else holes.push({ path: entry.path, points: entry.points });
    }
    // Every sub-path runs the same way: there are no holes to place.
    if (outlines.length === 0) return holes.map((hole) => shapeFromPath(hole.path));

    const strays: Shape[] = [];
    for (const hole of holes) {
      // A hole belongs to the smallest outline that contains it. Several points are tried, so one point
      // lying exactly on an outline's edge does not decide it.
      let owner: (typeof outlines)[number] | undefined;
      for (const outline of outlines) {
        let insideCount = 0;
        for (const point of hole.points) if (insidePolygon(point, outline.points)) insideCount += 1;
        if (insideCount * 2 > hole.points.length && (!owner || outline.area < owner.area)) owner = outline;
      }
      if (owner) owner.shape.holes.push(hole.path);
      else strays.push(shapeFromPath(hole.path));
    }
    return [...outlines.map((outline) => outline.shape), ...strays];
  }
}
