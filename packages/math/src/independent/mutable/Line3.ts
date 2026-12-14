import { Line3 as ImmutableLine3 } from "../../Line3.js";
import { Vector3 as ImmutableVector3 } from "../../Vector3.js";
import { Vector3, type Vector3Like } from "./Vector3.js";

/** The two endpoints every segment query needs. */
export interface SegmentLike {
  readonly start: Vector3Like;
  readonly end: Vector3Like;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/**
 * A mutable 3D line segment from `start` to `end`. Methods mutate and return
 * the receiver; queries that produce a point write it into `target`. It is
 * accepted wherever the mutable `Plane` takes a line.
 *
 * @example
 * import { Line3, Plane, Vector3 } from "@aura3d/math/three";
 *
 * const line = new Line3(new Vector3(0, 0, 0), new Vector3(0, 5, 0));
 * line.start.y = -1;                                   // endpoints are live vectors
 * const ground = new Plane(new Vector3(0, 1, 0), -2);
 * const hit = ground.intersectLine(line, new Vector3()); // (0, 2, 0)
 */
export class Line3 {
  readonly isLine3 = true;
  start: Vector3;
  end: Vector3;

  constructor(start: Vector3 = new Vector3(), end: Vector3 = new Vector3()) {
    this.start = start;
    this.end = end;
  }

  /**
   * Copy the endpoints of an immutable `@aura3d/math` `Line3` (or any segment).
   *
   * @example
   * import { Line3 } from "@aura3d/math/three";
   * import { Line3 as ImmutableLine3, Vector3 as ImmutableVector3 } from "@aura3d/engine/math";
   *
   * const immutableLine = new ImmutableLine3(new ImmutableVector3(0, 0, 0), new ImmutableVector3(1, 0, 0));
   * const mutable = new Line3().fromImmutable(immutableLine);
   */
  fromImmutable(line: SegmentLike): this {
    return this.copy(line);
  }

  /**
   * An immutable `@aura3d/math` `Line3` with the same endpoints.
   *
   * @example
   * import { Line3, Vector3 } from "@aura3d/math/three";
   *
   * const line = new Line3(new Vector3(0, 0, 0), new Vector3(4, 0, 0));
   * const frozen = line.toImmutable();
   */
  toImmutable(): ImmutableLine3 {
    return new ImmutableLine3(
      new ImmutableVector3(this.start.x, this.start.y, this.start.z),
      new ImmutableVector3(this.end.x, this.end.y, this.end.z)
    );
  }

  /**
   * Copy both endpoints.
   *
   * @example
   * import { Line3, Vector3 } from "@aura3d/math/three";
   *
   * const line = new Line3(new Vector3(0, 0, 0), new Vector3(4, 0, 0));
   * line.set(new Vector3(0, 0, 0), new Vector3(1, 0, 0));
   */
  set(start: Vector3Like, end: Vector3Like): this {
    const sx = start.x, sy = start.y, sz = start.z, ex = end.x, ey = end.y, ez = end.z;
    this.start.set(sx, sy, sz);
    this.end.set(ex, ey, ez);
    return this;
  }

  /**
   * Copy another segment.
   *
   * @example
   * import { Line3, Vector3 } from "@aura3d/math/three";
   *
   * const line = new Line3(new Vector3(0, 0, 0), new Vector3(4, 0, 0));
   * const other = new Line3(new Vector3(0, 1, 0), new Vector3(4, 1, 0));
   * line.copy(other);
   */
  copy(line: SegmentLike): this {
    return this.set(line.start, line.end);
  }

  /**
   * A new segment with copies of both endpoints.
   *
   * @example
   * import { Line3, Vector3 } from "@aura3d/math/three";
   *
   * const line = new Line3(new Vector3(0, 0, 0), new Vector3(4, 0, 0));
   * const copy = line.clone();
   */
  clone(): this {
    const Constructor = this.constructor as new (start?: Vector3, end?: Vector3) => this;
    return new Constructor(
      new Vector3(this.start.x, this.start.y, this.start.z),
      new Vector3(this.end.x, this.end.y, this.end.z)
    );
  }

  /**
   * The midpoint.
   *
   * @example
   * import { Line3, Vector3 } from "@aura3d/math/three";
   *
   * const line = new Line3(new Vector3(0, 0, 0), new Vector3(4, 0, 0));
   * line.getCenter(new Vector3());
   */
  getCenter(target: Vector3): Vector3 {
    return target.set(
      (this.start.x + this.end.x) / 2,
      (this.start.y + this.end.y) / 2,
      (this.start.z + this.end.z) / 2
    );
  }

  /**
   * The vector from `start` to `end` (not normalized).
   *
   * @example
   * import { Line3, Vector3 } from "@aura3d/math/three";
   *
   * const line = new Line3(new Vector3(0, 0, 0), new Vector3(4, 0, 0));
   * line.delta(new Vector3());
   */
  delta(target: Vector3): Vector3 {
    return target.set(this.end.x - this.start.x, this.end.y - this.start.y, this.end.z - this.start.z);
  }

  /**
   * Squared length of the segment.
   *
   * @example
   * import { Line3, Vector3 } from "@aura3d/math/three";
   *
   * const line = new Line3(new Vector3(0, 0, 0), new Vector3(4, 0, 0));
   * line.distanceSq();
   */
  distanceSq(): number {
    const dx = this.end.x - this.start.x, dy = this.end.y - this.start.y, dz = this.end.z - this.start.z;
    return dx * dx + dy * dy + dz * dz;
  }

  /**
   * Length of the segment.
   *
   * @example
   * import { Line3, Vector3 } from "@aura3d/math/three";
   *
   * const line = new Line3(new Vector3(0, 0, 0), new Vector3(4, 0, 0));
   * line.distance();
   */
  distance(): number {
    return Math.hypot(this.end.x - this.start.x, this.end.y - this.start.y, this.end.z - this.start.z);
  }

  /**
   * The point at fraction `t`: `start` at 0, `end` at 1, extrapolated outside that range.
   *
   * @example
   * import { Line3, Vector3 } from "@aura3d/math/three";
   *
   * const line = new Line3(new Vector3(0, 0, 0), new Vector3(4, 0, 0));
   * line.at(0.5, new Vector3()); // the midpoint
   */
  at(t: number, target: Vector3): Vector3 {
    return target.set(
      this.start.x + (this.end.x - this.start.x) * t,
      this.start.y + (this.end.y - this.start.y) * t,
      this.start.z + (this.end.z - this.start.z) * t
    );
  }

  /**
   * The fraction `t` at which the infinite line through the segment passes
   * closest to `point`. With `clampToLine` it is limited to [0, 1], the
   * segment itself. A zero-length segment returns 0.
   *
   * @example
   * import { Line3, Vector3 } from "@aura3d/math/three";
   *
   * new Line3(new Vector3(0, 0, 0), new Vector3(4, 0, 0)).closestPointToPointParameter(new Vector3(6, 3, 0)); // 1.5
   */
  closestPointToPointParameter(point: Vector3Like, clampToLine = false): number {
    const dx = this.end.x - this.start.x, dy = this.end.y - this.start.y, dz = this.end.z - this.start.z;
    const lengthSq = dx * dx + dy * dy + dz * dz;
    if (lengthSq === 0) return 0;
    const t = ((point.x - this.start.x) * dx + (point.y - this.start.y) * dy + (point.z - this.start.z) * dz) / lengthSq;
    return clampToLine ? clamp01(t) : t;
  }

  /**
   * The point of the line (or of the segment with `clampToLine`) closest to `point`.
   *
   * @example
   * import { Line3, Vector3 } from "@aura3d/math/three";
   *
   * const line = new Line3(new Vector3(0, 0, 0), new Vector3(4, 0, 0));
   * line.closestPointToPoint(new Vector3(6, 3, 0), true, new Vector3());
   */
  closestPointToPoint(point: Vector3Like, clampToLine: boolean, target: Vector3): Vector3 {
    return this.at(this.closestPointToPointParameter(point, clampToLine), target);
  }

  /**
   * Squared distance between this segment and `line`. When given, `c1` and
   * `c2` receive the closest points on this segment and on `line`. For
   * parallel segments one closest pair is returned. Segments with squared length
   * at most 1e-16 are treated as points at their start.
   *
   * @example
   * import { Line3, Vector3 } from "@aura3d/math/three";
   *
   * const a = new Line3(new Vector3(0, 0, 0), new Vector3(2, 0, 0));
   * const b = new Line3(new Vector3(1, 1, -1), new Vector3(1, 1, 1));
   * const onA = new Vector3(), onB = new Vector3();
   * const distanceSq = a.distanceSqToLine3(b, onA, onB);
   */
  distanceSqToLine3(line: SegmentLike, c1?: Vector3, c2?: Vector3): number {
    // Closest points of two segments P(s) = p1 + s d1, Q(t) = p2 + t d2:
    // minimise |P(s) - Q(t)|^2 over the unit square, clamping each parameter
    // (Ericson, Real-Time Collision Detection, section 5.1.9).
    const p1x = this.start.x, p1y = this.start.y, p1z = this.start.z;
    const p2x = line.start.x, p2y = line.start.y, p2z = line.start.z;
    const d1x = this.end.x - p1x, d1y = this.end.y - p1y, d1z = this.end.z - p1z;
    const d2x = line.end.x - p2x, d2y = line.end.y - p2y, d2z = line.end.z - p2z;
    const rx = p1x - p2x, ry = p1y - p2y, rz = p1z - p2z;
    const a = d1x * d1x + d1y * d1y + d1z * d1z;
    const e = d2x * d2x + d2y * d2y + d2z * d2z;
    const f = d2x * rx + d2y * ry + d2z * rz;
    const c = d1x * rx + d1y * ry + d1z * rz;
    const tiny = 1e-16;
    let s = 0, t = 0;
    if (a > tiny && e > tiny) {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denominator = a * e - b * b;
      // A zero denominator means parallel segments: any s works, so start from 0.
      s = denominator > 0 ? clamp01((b * f - c * e) / denominator) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp01(-c / a); }
      else if (t > 1) { t = 1; s = clamp01((b - c) / a); }
    } else if (a > tiny) {
      s = clamp01(-c / a);
    } else if (e > tiny) {
      t = clamp01(f / e);
    }
    const ax = p1x + d1x * s, ay = p1y + d1y * s, az = p1z + d1z * s;
    const bx = p2x + d2x * t, by = p2y + d2y * t, bz = p2z + d2z * t;
    c1?.set(ax, ay, az);
    c2?.set(bx, by, bz);
    const dx = ax - bx, dy = ay - by, dz = az - bz;
    return dx * dx + dy * dy + dz * dz;
  }

  /**
   * Transform both endpoints by a 4×4 matrix.
   *
   * @example
   * import { Line3, Vector3, Matrix4 } from "@aura3d/math/three";
   *
   * const line = new Line3(new Vector3(0, 0, 0), new Vector3(4, 0, 0));
   * line.applyMatrix4(new Matrix4().makeTranslation(1, 0, 0));
   */
  applyMatrix4(matrix: { readonly elements: ArrayLike<number> }): this {
    this.start.applyMatrix4(matrix);
    this.end.applyMatrix4(matrix);
    return this;
  }

  /**
   * True when both endpoints are identical.
   *
   * @example
   * import { Line3, Vector3 } from "@aura3d/math/three";
   *
   * const line = new Line3(new Vector3(0, 0, 0), new Vector3(4, 0, 0));
   * line.equals(line.clone()); // true
   */
  equals(line: SegmentLike): boolean {
    return this.start.x === line.start.x && this.start.y === line.start.y && this.start.z === line.start.z
      && this.end.x === line.end.x && this.end.y === line.end.y && this.end.z === line.end.z;
  }
}
