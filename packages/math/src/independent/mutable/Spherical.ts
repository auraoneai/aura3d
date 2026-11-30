import { Spherical as ImmutableSpherical } from "../../Spherical.js";

interface PointLike {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** The three fields a spherical coordinate carries. */
export interface SphericalLike {
  readonly radius: number;
  readonly phi: number;
  readonly theta: number;
}

/**
 * Mutable spherical coordinates. `phi` is the polar angle measured down from
 * the +Y axis (0 at the north pole, π at the south pole); `theta` is the
 * azimuth around +Y measured from the +Z axis towards +X. Angles are in
 * radians. Convert back with `Vector3.setFromSpherical`.
 *
 * @example
 * import { Spherical, Vector3 } from "@aura3d/math/three";
 *
 * const orbit = new Spherical().setFromVector3(new Vector3(0, 0, 5));
 * orbit.theta += 0.1;            // orbit sideways
 * orbit.makeSafe();              // keep away from the poles
 * const eye = new Vector3().setFromSpherical(orbit);
 */
export class Spherical {
  radius: number;
  phi: number;
  theta: number;

  constructor(radius = 1, phi = 0, theta = 0) {
    this.radius = radius;
    this.phi = phi;
    this.theta = theta;
  }

  /**
   * Copy an immutable `@aura3d/math` `Spherical`.
   *
   * @example
   * import { Spherical } from "@aura3d/math/three";
   * import { Spherical as ImmutableSpherical } from "@aura3d/engine/math";
   *
   * const frozen = new ImmutableSpherical(2, 1, 0.5);
   * const mutable = new Spherical().fromImmutable(frozen);
   */
  fromImmutable(other: SphericalLike): this {
    return this.copy(other);
  }

  /**
   * An immutable `@aura3d/math` `Spherical` with the same values.
   *
   * @example
   * import { Spherical } from "@aura3d/math/three";
   *
   * const spherical = new Spherical(5, Math.PI / 3, 0);
   * const frozen = spherical.toImmutable();
   */
  toImmutable(): ImmutableSpherical {
    return new ImmutableSpherical(this.radius, this.phi, this.theta);
  }

  /**
   * Set all three components.
   *
   * @example
   * import { Spherical } from "@aura3d/math/three";
   *
   * const spherical = new Spherical(5, Math.PI / 3, 0);
   * spherical.set(5, Math.PI / 2, 0);
   */
  set(radius: number, phi: number, theta: number): this {
    this.radius = radius;
    this.phi = phi;
    this.theta = theta;
    return this;
  }

  /**
   * Copy another spherical coordinate.
   *
   * @example
   * import { Spherical } from "@aura3d/math/three";
   *
   * const spherical = new Spherical(5, Math.PI / 3, 0);
   * const other = new Spherical(2, 1, 0.5);
   * spherical.copy(other);
   */
  copy(other: SphericalLike): this {
    return this.set(other.radius, other.phi, other.theta);
  }

  /**
   * Keep `phi` at least 0.000001 away from both poles so a look-at built
   * from the coordinate stays well defined. `radius` and `theta` are unchanged.
   *
   * @example
   * import { Spherical } from "@aura3d/math/three";
   *
   * new Spherical(2, 0, 0).makeSafe().phi; // 0.000001
   */
  makeSafe(): this {
    const margin = 0.000001;
    this.phi = Math.max(margin, Math.min(Math.PI - margin, this.phi));
    return this;
  }

  /**
   * Set from a Cartesian point.
   *
   * @example
   * import { Spherical, Vector3 } from "@aura3d/math/three";
   *
   * const spherical = new Spherical(5, Math.PI / 3, 0);
   * const camera = { position: new Vector3(0, 2, 5) };
   * spherical.setFromVector3(camera.position);
   */
  setFromVector3(vector: PointLike): this {
    return this.setFromCartesianCoords(vector.x, vector.y, vector.z);
  }

  /**
   * Set from Cartesian coordinates. The origin gives radius 0 with both angles 0.
   *
   * @example
   * import { Spherical } from "@aura3d/math/three";
   *
   * new Spherical().setFromCartesianCoords(2, 0, 0); // radius 2, phi π/2, theta π/2
   */
  setFromCartesianCoords(x: number, y: number, z: number): this {
    this.radius = Math.hypot(x, y, z);
    if (this.radius === 0) {
      this.theta = 0;
      this.phi = 0;
    } else {
      this.theta = Math.atan2(x, z);
      this.phi = Math.acos(Math.max(-1, Math.min(1, y / this.radius)));
    }
    return this;
  }

  /**
   * A new coordinate with the same values.
   *
   * @example
   * import { Spherical } from "@aura3d/math/three";
   *
   * const spherical = new Spherical(5, Math.PI / 3, 0);
   * const copy = spherical.clone();
   */
  clone(): this {
    return new (this.constructor as new () => this)().copy(this);
  }
}
