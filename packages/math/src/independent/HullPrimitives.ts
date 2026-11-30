// Hull-specific value objects derived from the candidate's coordinate needs.
// They do not implement the existing math package's vector or ray API.

/**
 * A readable three-dimensional coordinate accepted by hull operations.
 * Any object with numeric `x`, `y` and `z` qualifies, so plain literals and other vector classes can be
 * passed without conversion.
 */
export interface HullPoint3 {
  /** X coordinate. */
  readonly x: number;
  /** Y coordinate. */
  readonly y: number;
  /** Z coordinate. */
  readonly z: number;
}

/**
 * A ray described by an origin and a nonzero direction, without normalization.
 * Any object of this shape can be passed to `ConvexHull.intersectRay`; a `HullRay` is one that has already
 * been validated.
 */
export interface HullRayLike {
  /** Where the ray starts. */
  readonly origin: HullPoint3;
  /** The way the ray points. It need not be unit length; an all-zero direction never hits anything. */
  readonly direction: HullPoint3;
}

/**
 * A frozen coordinate value; hull inputs are checked when they are used.
 * `ConvexHull.intersectRay` returns one, and face normals and midpoints are stored as one. The constructor
 * does not validate, so it accepts non-finite numbers.
 *
 * @example
 * import { HullVector3 } from "@aura3d/engine/v5/math/hull";
 *
 * const offset = new HullVector3(3, 4, 0);
 * console.log(offset.length()); // 5
 * const origin = new HullVector3(); // x, y and z default to 0
 */
export class HullVector3 implements HullPoint3 {
  /**
   * Creates the value and freezes it.
   *
   * @param x X coordinate, stored as the read-only `x`. Default `0`.
   * @param y Y coordinate, stored as the read-only `y`. Default `0`.
   * @param z Z coordinate, stored as the read-only `z`. Default `0`.
   */
  constructor(readonly x = 0, readonly y = 0, readonly z = 0) {
    Object.freeze(this);
  }

  /**
   * Distance from the origin to this point: the Euclidean length of `(x, y, z)`.
   *
   * @example
   * import { ConvexHull, HullVector3 } from "@aura3d/engine/v5/math/hull";
   *
   * const hull = ConvexHull.fromPoints([{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }]);
   * const hit = hull.intersectRay({ origin: { x: 3, y: 4, z: 0 }, direction: { x: -3, y: -4, z: 0 } });
   * // Distance from the world origin to where the ray enters the hull.
   * const range = hit ? new HullVector3(hit.x, hit.y, hit.z).length() : Infinity;
   */
  length(): number { return Math.hypot(this.x, this.y, this.z); }
}

/**
 * A frozen ray that copies its inputs. Components must be finite and direction
 * must be nonzero; the direction's magnitude is retained rather than changed.
 *
 * @example
 * import { ConvexHull, HullRay } from "@aura3d/engine/v5/math/hull";
 *
 * const hull = ConvexHull.fromPoints([{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }]);
 * // Validated once here; a zero direction or a non-finite number throws a RangeError.
 * const ray = new HullRay({ x: 0.1, y: 0.1, z: -2 }, { x: 0, y: 0, z: 1 });
 * const hit = hull.intersectRay(ray); // about (0.1, 0.1, 0), on the face in the z = 0 plane
 */
export class HullRay implements HullRayLike {
  /** Where the ray starts: a frozen copy of the origin given to the constructor. */
  readonly origin: HullVector3;
  /** The way the ray points: a frozen copy of the direction given to the constructor, at its original length. */
  readonly direction: HullVector3;

  /**
   * Copies and freezes the two inputs. Throws a `RangeError` when any component is not finite or the direction
   * is `(0, 0, 0)`.
   */
  constructor(origin: HullPoint3, direction: HullPoint3) {
    const p = new HullVector3(origin.x, origin.y, origin.z);
    const d = new HullVector3(direction.x, direction.y, direction.z);
    if (![p.x, p.y, p.z, d.x, d.y, d.z].every(Number.isFinite)) {
      throw new RangeError("HullRay: coordinates must be finite");
    }
    if (d.x === 0 && d.y === 0 && d.z === 0) throw new RangeError("HullRay: direction must be nonzero");
    this.origin = p;
    this.direction = d;
    Object.freeze(this);
  }
}
