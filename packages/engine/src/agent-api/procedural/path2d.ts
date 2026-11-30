import type { ProceduralVec2 } from "./types.js";

/**
 * Sampling density for `Path2D.points`.
 *
 * @example
 * import { path2d, type Path2DPointsOptions } from "@aura3d/engine/procedural";
 *
 * const fine: Path2DPointsOptions = { curveSegments: 24 };
 * const outline = path2d().moveTo(0, 0).quadTo(1, 0, 1, 1).points(fine); // 25 points
 */
export interface Path2DPointsOptions {
  /** Samples per curved segment (quad, cubic or arc). Default 12. */
  readonly curveSegments?: number;
}

type Command =
  | { readonly kind: "line"; readonly to: ProceduralVec2 }
  | { readonly kind: "quad"; readonly c: ProceduralVec2; readonly to: ProceduralVec2 }
  | { readonly kind: "cubic"; readonly c1: ProceduralVec2; readonly c2: ProceduralVec2; readonly to: ProceduralVec2 }
  | { readonly kind: "arc"; readonly center: ProceduralVec2; readonly radius: number; readonly from: number; readonly to: number };

/**
 * A 2D outline built by chaining straight lines, quadratic and cubic Bezier curves and circular arcs, then
 * turned into a list of points with `points()`. The points feed `latheGeometry({ profile })` and
 * `sweepGeometry({ profile })`. A path is a single run of segments that starts at `(0, 0)` unless `moveTo` is
 * called first. Importing this class hides the browser's own `Path2D` in that module; `path2d()` avoids the
 * clash.
 *
 * @example
 * import { latheGeometry, Path2D } from "@aura3d/engine/procedural";
 *
 * // A solid post cap as [radius, y] points: wide foot, thin stem, rounded knob, ending on the axis.
 * const profile = new Path2D().moveTo(0, 0).lineTo(0.3, 0).quadTo(0.05, 0.1, 0.05, 0.5).cubicTo(0.05, 0.7, 0.3, 0.7, 0.3, 0.9).quadTo(0.3, 1.1, 0, 1.1).points();
 * const postCap = latheGeometry({ profile });
 */
export class Path2D {
  private start: ProceduralVec2 = [0, 0];
  private cursor: ProceduralVec2 = [0, 0];
  private readonly commands: Command[] = [];
  private isClosed = false;

  /**
   * Sets the starting point of the path. Call it before any segment: calling it after one throws an `Error`,
   * because a path holds a single run of segments.
   *
   * @example
   * import { path2d } from "@aura3d/engine/procedural";
   *
   * const points = path2d().moveTo(0.5, 0).lineTo(0.5, 2).points(); // [[0.5, 0], [0.5, 2]]
   */
  moveTo(x: number, y: number): this {
    if (this.commands.length > 0) throw new Error("procedural: path2d supports a single sub-path; call moveTo first");
    this.start = [x, y];
    this.cursor = [x, y];
    return this;
  }
  /**
   * Adds a straight segment from the current point to `(x, y)`.
   *
   * @example
   * import { path2d } from "@aura3d/engine/procedural";
   *
   * const corner = path2d().moveTo(0, 0).lineTo(1, 0).lineTo(1, 1).points(); // [[0, 0], [1, 0], [1, 1]]
   */
  lineTo(x: number, y: number): this {
    this.commands.push({ kind: "line", to: [x, y] });
    this.cursor = [x, y];
    return this;
  }
  /**
   * Adds a quadratic Bezier curve from the current point to `(x, y)`, pulled toward the control point
   * `(cx, cy)`. It is sampled into `curveSegments` points.
   *
   * @example
   * import { path2d } from "@aura3d/engine/procedural";
   *
   * // A rounded shoulder from (1, 0) up to (0.4, 1).
   * const shoulder = path2d().moveTo(1, 0).quadTo(1, 1, 0.4, 1).points({ curveSegments: 8 }); // 9 points
   */
  quadTo(cx: number, cy: number, x: number, y: number): this {
    this.commands.push({ kind: "quad", c: [cx, cy], to: [x, y] });
    this.cursor = [x, y];
    return this;
  }
  /**
   * Adds a cubic Bezier curve from the current point to `(x, y)`. The curve leaves toward `(c1x, c1y)` and
   * arrives from `(c2x, c2y)`, and is sampled into `curveSegments` points.
   *
   * @example
   * import { path2d } from "@aura3d/engine/procedural";
   *
   * // An S-shaped vase wall from the base to the neck.
   * const wall = path2d().moveTo(0.4, 0).cubicTo(1, 0.1, 1, 0.95, 0.55, 1.35).points(); // 13 points
   */
  cubicTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): this {
    this.commands.push({ kind: "cubic", c1: [c1x, c1y], c2: [c2x, c2y], to: [x, y] });
    this.cursor = [x, y];
    return this;
  }
  /**
   * Adds a circular arc around `(cx, cy)` from angle `from` to angle `to`, in radians measured from +X toward
   * +Y; the arc runs counter-clockwise when `to` is greater than `from`. A straight line joins the current point
   * to the start of the arc, except on a path that has no segments yet and still sits at `(0, 0)`, which simply
   * starts at the arc. Each quarter turn is sampled into `curveSegments` points.
   *
   * @example
   * import { path2d } from "@aura3d/engine/procedural";
   *
   * // A cove: a line from (0, 0) up to (0, 1), then a quarter circle around (1, 1) that ends at (1, 0).
   * const cove = path2d().moveTo(0, 0).lineTo(0, 1).arc(1, 1, 1, Math.PI, Math.PI * 1.5).points(); // 14 points
   */
  arc(cx: number, cy: number, radius: number, from: number, to: number): this {
    const sx = cx + Math.cos(from) * radius, sy = cy + Math.sin(from) * radius;
    if (this.commands.length === 0 && this.cursor[0] === 0 && this.cursor[1] === 0 && this.start[0] === 0 && this.start[1] === 0) {
      this.start = [sx, sy];
    } else if (Math.hypot(this.cursor[0] - sx, this.cursor[1] - sy) > 1e-9) {
      this.commands.push({ kind: "line", to: [sx, sy] });
    }
    this.commands.push({ kind: "arc", center: [cx, cy], radius, from, to });
    this.cursor = [cx + Math.cos(to) * radius, cy + Math.sin(to) * radius];
    return this;
  }
  /**
   * Marks the path as a closed polygon whose last point connects back to the first. It adds no segment: it only
   * makes `points()` drop a final point that repeats the first, and sets `closed`.
   *
   * @example
   * import { path2d, sweepGeometry } from "@aura3d/engine/procedural";
   *
   * // A triangular cross-section, swept along a 4-unit straight path.
   * const triangle = path2d().moveTo(1, 0).lineTo(-0.5, 0.87).lineTo(-0.5, -0.87).close().points();
   * const prism = sweepGeometry({ path: [[0, 0, 0], [4, 0, 0]], steps: 1, radius: 0.5, profile: triangle });
   */
  close(): this {
    this.isClosed = true;
    return this;
  }
  /** `true` once `close()` has been called. */
  get closed(): boolean {
    return this.isClosed;
  }

  /**
   * Returns the path as a new list of `[x, y]` points, starting with the start point. Each line adds one point
   * and each curve adds `curveSegments` points (default `12`; an arc adds that many per quarter turn). A closed
   * path does not repeat its first point at the end. Throws a `RangeError` when `curveSegments` is not an
   * integer of at least 1.
   *
   * @example
   * import { path2d } from "@aura3d/engine/procedural";
   *
   * const path = path2d().moveTo(0, 0).lineTo(1, 0).quadTo(1, 1, 0, 1);
   * const coarse = path.points({ curveSegments: 4 }); // 6 points
   * const smooth = path.points(); // 14 points
   */
  points(options: Path2DPointsOptions = {}): ProceduralVec2[] {
    const n = options.curveSegments ?? 12;
    if (!Number.isInteger(n) || n < 1) throw new RangeError("procedural: curveSegments must be an integer >= 1");
    const out: Array<[number, number]> = [[this.start[0], this.start[1]]];
    let at: ProceduralVec2 = this.start;
    for (const c of this.commands) {
      if (c.kind === "line") out.push([c.to[0], c.to[1]]);
      else if (c.kind === "quad") {
        for (let i = 1; i <= n; i += 1) {
          const t = i / n, u = 1 - t;
          out.push([u * u * at[0] + 2 * u * t * c.c[0] + t * t * c.to[0], u * u * at[1] + 2 * u * t * c.c[1] + t * t * c.to[1]]);
        }
      } else if (c.kind === "cubic") {
        for (let i = 1; i <= n; i += 1) {
          const t = i / n, u = 1 - t;
          const a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
          out.push([a * at[0] + b * c.c1[0] + d * c.c2[0] + e * c.to[0], a * at[1] + b * c.c1[1] + d * c.c2[1] + e * c.to[1]]);
        }
      } else {
        const steps = Math.max(1, Math.ceil(n * Math.abs(c.to - c.from) / (Math.PI / 2)));
        for (let i = 1; i <= steps; i += 1) {
          const a = c.from + (c.to - c.from) * (i / steps);
          out.push([c.center[0] + Math.cos(a) * c.radius, c.center[1] + Math.sin(a) * c.radius]);
        }
      }
      const last = out[out.length - 1]!;
      at = [last[0], last[1]];
    }
    if (this.isClosed) {
      const f = out[0]!, l = out[out.length - 1]!;
      if (out.length > 1 && Math.hypot(f[0] - l[0], f[1] - l[1]) < 1e-9) out.pop();
    }
    return out;
  }
}

/**
 * Starts a new empty `Path2D` at `(0, 0)`; chain `.moveTo(x, y)` first to start somewhere else. It is the
 * usual way to write a lathe or sweep profile.
 *
 * @example
 * import { latheGeometry, path2d } from "@aura3d/engine/procedural";
 *
 * // A vase: flat base, bulging wall, narrow neck, closed back to the axis.
 * const profile = path2d().moveTo(0, 0).lineTo(0.4, 0).cubicTo(1, 0.1, 1, 0.95, 0.55, 1.35).lineTo(0, 1.35).points({ curveSegments: 20 });
 * const vase = latheGeometry({ profile, segments: 48 });
 */
export function path2d(): Path2D {
  return new Path2D();
}
