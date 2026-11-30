import { Cylindrical as ImmutableCylindrical } from "../../Cylindrical.js";

interface PointLike {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** The three fields a cylindrical coordinate carries. */
export interface CylindricalLike {
  readonly radius: number;
  readonly theta: number;
  readonly y: number;
}

/**
 * Mutable cylindrical coordinates. `radius` is the distance from the Y axis,
 * `theta` the azimuth around +Y measured from the +Z axis towards +X in
 * radians, and `y` the height. Convert back with `Vector3.setFromCylindrical`.
 *
 * @example
 * import { Cylindrical, Vector3 } from "@aura3d/math/three";
 *
 * const c = new Cylindrical().setFromCartesianCoords(3, 5, 4); // radius 5, theta atan2(3, 4), y 5
 * c.theta += Math.PI / 2;                                      // a quarter turn around the axis
 * const point = new Vector3().setFromCylindrical(c);
 */
export class Cylindrical {
  radius: number;
  theta: number;
  y: number;

  constructor(radius = 1, theta = 0, y = 0) {
    this.radius = radius;
    this.theta = theta;
    this.y = y;
  }

  /**
   * Copy an immutable `@aura3d/math` `Cylindrical`.
   *
   * @example
   * import { Cylindrical } from "@aura3d/math/three";
   * import { Cylindrical as ImmutableCylindrical } from "@aura3d/engine/math";
   *
   * const frozen = new ImmutableCylindrical(2, 1, 3);
   * const mutable = new Cylindrical().fromImmutable(frozen);
   */
  fromImmutable(other: CylindricalLike): this {
    return this.copy(other);
  }

  /**
   * An immutable `@aura3d/math` `Cylindrical` with the same values.
   *
   * @example
   * import { Cylindrical } from "@aura3d/math/three";
   *
   * const cylindrical = new Cylindrical(2, 0, 1);
   * const frozen = cylindrical.toImmutable();
   */
  toImmutable(): ImmutableCylindrical {
    return new ImmutableCylindrical(this.radius, this.theta, this.y);
  }

  /**
   * Set all three components.
   *
   * @example
   * import { Cylindrical } from "@aura3d/math/three";
   *
   * const cylindrical = new Cylindrical(2, 0, 1);
   * cylindrical.set(2, Math.PI, 1);
   */
  set(radius: number, theta: number, y: number): this {
    this.radius = radius;
    this.theta = theta;
    this.y = y;
    return this;
  }

  /**
   * Copy another cylindrical coordinate.
   *
   * @example
   * import { Cylindrical } from "@aura3d/math/three";
   *
   * const cylindrical = new Cylindrical(2, 0, 1);
   * const other = new Cylindrical(3, 1, 0);
   * cylindrical.copy(other);
   */
  copy(other: CylindricalLike): this {
    return this.set(other.radius, other.theta, other.y);
  }

  /**
   * Set from a Cartesian point.
   *
   * @example
   * import { Cylindrical, Vector3 } from "@aura3d/math/three";
   *
   * const cylindrical = new Cylindrical(2, 0, 1);
   * cylindrical.setFromVector3(new Vector3(3, 5, 4));
   */
  setFromVector3(vector: PointLike): this {
    return this.setFromCartesianCoords(vector.x, vector.y, vector.z);
  }

  /**
   * Set from Cartesian coordinates. A point on the axis gives radius 0 and theta 0.
   *
   * @example
   * import { Cylindrical } from "@aura3d/math/three";
   *
   * new Cylindrical().setFromCartesianCoords(3, 5, 4); // radius 5, theta 0.6435, y 5
   */
  setFromCartesianCoords(x: number, y: number, z: number): this {
    this.radius = Math.hypot(x, z);
    this.theta = Math.atan2(x, z);
    this.y = y;
    return this;
  }

  /**
   * A new coordinate with the same values.
   *
   * @example
   * import { Cylindrical } from "@aura3d/math/three";
   *
   * const cylindrical = new Cylindrical(2, 0, 1);
   * const copy = cylindrical.clone();
   */
  clone(): this {
    return new (this.constructor as new () => this)().copy(this);
  }
}
