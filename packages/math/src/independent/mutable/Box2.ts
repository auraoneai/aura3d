import { Vector2, type Vector2Like } from "./Vector2.js";

/** The two corners every 2D box query needs. */
export interface Box2Like {
  readonly min: Vector2Like;
  readonly max: Vector2Like;
}

function isEmptyBox(box: Box2Like): boolean {
  return box.max.x < box.min.x || box.max.y < box.min.y;
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

/**
 * An axis-aligned 2D box. A reversed interval on either axis is an empty
 * box; a new box is empty. Methods mutate and return the receiver, and
 * queries that produce a point write it into `target`.
 *
 * @example
 * import { Box2, Vector2 } from "@aura3d/math/three";
 *
 * const box = new Box2().setFromPoints([new Vector2(0, 0), new Vector2(4, 2)]);
 * box.containsPoint(new Vector2(1, 1));          // true
 * box.getCenter(new Vector2());                  // (2, 1)
 */
export class Box2 {
  readonly isBox2 = true;
  min: Vector2;
  max: Vector2;

  constructor(min: Vector2 = new Vector2(Infinity, Infinity), max: Vector2 = new Vector2(-Infinity, -Infinity)) {
    this.min = min;
    this.max = max;
  }

  /**
   * Copy the two corners.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * const box = new Box2(new Vector2(0, 0), new Vector2(2, 4));
   * box.set(new Vector2(0, 0), new Vector2(1, 1));
   */
  set(min: Vector2Like, max: Vector2Like): this {
    const minX = min.x, minY = min.y, maxX = max.x, maxY = max.y;
    this.min.set(minX, minY);
    this.max.set(maxX, maxY);
    return this;
  }

  /**
   * The smallest box containing every point; no points gives an empty box.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * new Box2().setFromPoints([new Vector2(3, 1), new Vector2(-1, 5)]); // min (-1, 1), max (3, 5)
   */
  setFromPoints(points: readonly Vector2Like[]): this {
    this.makeEmpty();
    for (const point of points) this.expandByPoint(point);
    return this;
  }

  /**
   * The box centred on `center` with full extents `size`.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * new Box2().setFromCenterAndSize(new Vector2(1, 1), new Vector2(4, 2)); // min (-1, 0), max (3, 2)
   */
  setFromCenterAndSize(center: Vector2Like, size: Vector2Like): this {
    const halfX = size.x / 2, halfY = size.y / 2, cx = center.x, cy = center.y;
    this.min.set(cx - halfX, cy - halfY);
    this.max.set(cx + halfX, cy + halfY);
    return this;
  }

  /**
   * A new box with copies of both corners.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * const box = new Box2(new Vector2(0, 0), new Vector2(2, 4));
   * const copy = box.clone();
   */
  clone(): this {
    const Constructor = this.constructor as new (min?: Vector2, max?: Vector2) => this;
    return new Constructor(new Vector2(this.min.x, this.min.y), new Vector2(this.max.x, this.max.y));
  }

  /**
   * Copy another box.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * const box = new Box2(new Vector2(0, 0), new Vector2(2, 4));
   * const other = new Box2(new Vector2(1, 1), new Vector2(3, 3));
   * box.copy(other);
   */
  copy(box: Box2Like): this {
    return this.set(box.min, box.max);
  }

  /**
   * Make the box empty.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * const box = new Box2(new Vector2(0, 0), new Vector2(2, 4));
   * box.makeEmpty().isEmpty(); // true
   */
  makeEmpty(): this {
    this.min.set(Infinity, Infinity);
    this.max.set(-Infinity, -Infinity);
    return this;
  }

  /**
   * True when the box contains no point. A box whose corners coincide holds one point and is not empty.
   *
   * @example
   * import { Box2 } from "@aura3d/math/three";
   *
   * new Box2().isEmpty(); // true
   */
  isEmpty(): boolean {
    return isEmptyBox(this);
  }

  /**
   * The centre, or (0, 0) for an empty box.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * const box = new Box2(new Vector2(0, 0), new Vector2(2, 4));
   * box.getCenter(new Vector2());
   */
  getCenter(target: Vector2): Vector2 {
    if (this.isEmpty()) return target.set(0, 0);
    return target.set(this.min.x / 2 + this.max.x / 2, this.min.y / 2 + this.max.y / 2);
  }

  /**
   * The full extents, or (0, 0) for an empty box.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * const box = new Box2(new Vector2(0, 0), new Vector2(2, 4));
   * box.getSize(new Vector2());
   */
  getSize(target: Vector2): Vector2 {
    if (this.isEmpty()) return target.set(0, 0);
    return target.set(this.max.x - this.min.x, this.max.y - this.min.y);
  }

  /**
   * Grow the box to include a point.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * new Box2().expandByPoint(new Vector2(2, 3)); // a single-point box
   */
  expandByPoint(point: Vector2Like): this {
    const x = point.x, y = point.y;
    this.min.set(Math.min(this.min.x, x), Math.min(this.min.y, y));
    this.max.set(Math.max(this.max.x, x), Math.max(this.max.y, y));
    return this;
  }

  /**
   * Move each side outwards by the vector's components (inwards when negative).
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * const box = new Box2(new Vector2(0, 0), new Vector2(2, 4));
   * box.expandByVector(new Vector2(1, 2));
   */
  expandByVector(vector: Vector2Like): this {
    const x = vector.x, y = vector.y;
    this.min.set(this.min.x - x, this.min.y - y);
    this.max.set(this.max.x + x, this.max.y + y);
    return this;
  }

  /**
   * Move every side outwards by `scalar` (inwards when negative).
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * const box = new Box2(new Vector2(0, 0), new Vector2(2, 4));
   * box.expandByScalar(0.5);
   */
  expandByScalar(scalar: number): this {
    return this.expandByVector({ x: scalar, y: scalar });
  }

  /**
   * True when the point lies inside or on the boundary.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * const box = new Box2(new Vector2(0, 0), new Vector2(2, 4));
   * box.containsPoint(new Vector2(1, 1));
   */
  containsPoint(point: Vector2Like): boolean {
    return point.x >= this.min.x && point.x <= this.max.x && point.y >= this.min.y && point.y <= this.max.y;
  }

  /**
   * True when `box` lies entirely inside this box. The empty box is inside every box.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * const outer = new Box2(new Vector2(0, 0), new Vector2(4, 4));
   * const inner = new Box2(new Vector2(1, 1), new Vector2(2, 2));
   * outer.containsBox(inner);
   */
  containsBox(box: Box2Like): boolean {
    if (isEmptyBox(box)) return true;
    if (this.isEmpty()) return false;
    return box.min.x >= this.min.x && box.max.x <= this.max.x && box.min.y >= this.min.y && box.max.y <= this.max.y;
  }

  /**
   * The point as fractions of the box extents: (0, 0) at `min`, (1, 1) at `max`.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * new Box2(new Vector2(0, 0), new Vector2(2, 4)).getParameter(new Vector2(1, 1), new Vector2()); // (0.5, 0.25)
   */
  getParameter(point: Vector2Like, target: Vector2): Vector2 {
    return target.set(
      (point.x - this.min.x) / (this.max.x - this.min.x),
      (point.y - this.min.y) / (this.max.y - this.min.y)
    );
  }

  /**
   * True when the boxes overlap or touch. An empty box intersects nothing.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * const a = new Box2(new Vector2(0, 0), new Vector2(2, 2));
   * const b = new Box2(new Vector2(1, 1), new Vector2(3, 3));
   * a.intersectsBox(b);
   */
  intersectsBox(box: Box2Like): boolean {
    if (this.isEmpty() || isEmptyBox(box)) return false;
    return box.max.x >= this.min.x && box.min.x <= this.max.x && box.max.y >= this.min.y && box.min.y <= this.max.y;
  }

  /**
   * The point of the box closest to `point`.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * const box = new Box2(new Vector2(0, 0), new Vector2(2, 4));
   * box.clampPoint(new Vector2(5, -3), new Vector2());
   */
  clampPoint(point: Vector2Like, target: Vector2): Vector2 {
    return target.set(clamp(point.x, this.min.x, this.max.x), clamp(point.y, this.min.y, this.max.y));
  }

  /**
   * Distance from the point to the box: 0 inside, Infinity for an empty box.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * new Box2(new Vector2(0, 0), new Vector2(2, 4)).distanceToPoint(new Vector2(5, 8)); // 5
   */
  distanceToPoint(point: Vector2Like): number {
    if (this.isEmpty()) return Infinity;
    return Math.hypot(point.x - clamp(point.x, this.min.x, this.max.x), point.y - clamp(point.y, this.min.y, this.max.y));
  }

  /**
   * Shrink to the overlap with `box`; disjoint boxes give an empty box.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * const a = new Box2(new Vector2(0, 0), new Vector2(2, 2));
   * const b = new Box2(new Vector2(1, 1), new Vector2(3, 3));
   * a.intersect(b);
   */
  intersect(box: Box2Like): this {
    const minX = Math.max(this.min.x, box.min.x), minY = Math.max(this.min.y, box.min.y);
    const maxX = Math.min(this.max.x, box.max.x), maxY = Math.min(this.max.y, box.max.y);
    if (minX > maxX || minY > maxY) return this.makeEmpty();
    this.min.set(minX, minY);
    this.max.set(maxX, maxY);
    return this;
  }

  /**
   * Grow to contain `box`. The union with an empty box is unchanged.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * const a = new Box2(new Vector2(0, 0), new Vector2(2, 2));
   * const b = new Box2(new Vector2(1, 1), new Vector2(3, 3));
   * a.union(b);
   */
  union(box: Box2Like): this {
    if (isEmptyBox(box)) return this;
    if (this.isEmpty()) return this.copy(box);
    const minX = Math.min(this.min.x, box.min.x), minY = Math.min(this.min.y, box.min.y);
    const maxX = Math.max(this.max.x, box.max.x), maxY = Math.max(this.max.y, box.max.y);
    this.min.set(minX, minY);
    this.max.set(maxX, maxY);
    return this;
  }

  /**
   * Move the box by `offset`.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * const box = new Box2(new Vector2(0, 0), new Vector2(2, 4));
   * box.translate(new Vector2(10, 0));
   */
  translate(offset: Vector2Like): this {
    const x = offset.x, y = offset.y;
    this.min.set(this.min.x + x, this.min.y + y);
    this.max.set(this.max.x + x, this.max.y + y);
    return this;
  }

  /**
   * True when both corners are identical.
   *
   * @example
   * import { Box2, Vector2 } from "@aura3d/math/three";
   *
   * const box = new Box2(new Vector2(0, 0), new Vector2(2, 4));
   * box.equals(box.clone()); // true
   */
  equals(box: Box2Like): boolean {
    return this.min.x === box.min.x && this.min.y === box.min.y && this.max.x === box.max.x && this.max.y === box.max.y;
  }
}
