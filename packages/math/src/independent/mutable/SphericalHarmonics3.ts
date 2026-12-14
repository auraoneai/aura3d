import { SphericalHarmonics3 as ImmutableSphericalHarmonics3 } from "../../SphericalHarmonics3.js";
import { Vector3 as ImmutableVector3 } from "../../Vector3.js";
import { Vector3, type Vector3Like } from "./Vector3.js";

/** Anything carrying nine RGB coefficients. */
export interface SphericalHarmonics3Like {
  readonly coefficients: readonly Vector3Like[];
}

// Real spherical harmonic normalisation constants, bands 0 to 2:
// sqrt(1/4π), sqrt(3/4π), sqrt(15/4π), sqrt(5/16π), sqrt(15/16π).
const Y00 = 0.282095;
const Y1 = 0.488603;
const Y2A = 1.092548;
const Y20 = 0.315392;
const Y22 = 0.546274;

// Irradiance is radiance convolved with the clamped cosine lobe, which scales
// band l by A_l = π, 2π/3, π/4 (Ramamoorthi and Hanrahan, "An Efficient
// Representation for Irradiance Environment Maps", 2001). The products with
// the constants above:
const E0 = 0.886227;        // π · Y00
const E1 = 2.0 * 0.511664;  // (2π/3) · Y1
const E2A = 2.0 * 0.429043; // (π/4) · Y2A
const E20_ZZ = 0.743125;    // (π/4) · Y20 · 3
const E20 = 0.247708;       // (π/4) · Y20
const E22 = 0.429043;       // (π/4) · Y22

/**
 * Mutable third-order spherical harmonics: nine RGB coefficients for bands
 * 0, 1 and 2, in the order 1, y, z, x, xy, yz, 3z²-1, xz, x²-y². Used for
 * diffuse light probes. Methods mutate and return the receiver; evaluations
 * write into `target`.
 *
 * @example
 * import { SphericalHarmonics3, Vector3 } from "@aura3d/math/three";
 *
 * const probe = new SphericalHarmonics3();
 * probe.coefficients[0].set(1, 1, 1);                       // constant white light
 * const irradiance = probe.getIrradianceAt(new Vector3(0, 1, 0), new Vector3()); // about (0.886, 0.886, 0.886)
 */
export class SphericalHarmonics3 {
  readonly isSphericalHarmonics3 = true;
  coefficients: Vector3[];
  readonly #scratch = new Array<number>(9);

  constructor() {
    this.coefficients = [];
    for (let i = 0; i < 9; i += 1) this.coefficients.push(new Vector3());
  }

  /**
   * Copy an immutable `@aura3d/math` `SphericalHarmonics3`.
   *
   * @example
   * import { SphericalHarmonics3 } from "@aura3d/math/three";
   * import { SphericalHarmonics3 as ImmutableSphericalHarmonics3 } from "@aura3d/engine/math";
   *
   * const frozen = new ImmutableSphericalHarmonics3();
   * const mutable = new SphericalHarmonics3().fromImmutable(frozen);
   */
  fromImmutable(sh: SphericalHarmonics3Like): this {
    return this.copy(sh);
  }

  /**
   * An immutable `@aura3d/math` `SphericalHarmonics3` with the same coefficients.
   *
   * @example
   * import { SphericalHarmonics3 } from "@aura3d/math/three";
   *
   * const probe = new SphericalHarmonics3();
   * const frozen = probe.toImmutable();
   */
  toImmutable(): ImmutableSphericalHarmonics3 {
    return new ImmutableSphericalHarmonics3(this.coefficients.map((c) => new ImmutableVector3(c.x, c.y, c.z)));
  }

  /**
   * Copy nine coefficients.
   *
   * @example
   * import { SphericalHarmonics3 } from "@aura3d/math/three";
   *
   * const probe = new SphericalHarmonics3();
   * const otherProbe = new SphericalHarmonics3();
   * probe.set(otherProbe.coefficients);
   */
  set(coefficients: readonly Vector3Like[]): this {
    for (let i = 0; i < 9; i += 1) this.coefficients[i]!.copy(coefficients[i]!);
    return this;
  }

  /**
   * Set every coefficient to zero.
   *
   * @example
   * import { SphericalHarmonics3 } from "@aura3d/math/three";
   *
   * const probe = new SphericalHarmonics3();
   * probe.zero();
   */
  zero(): this {
    for (let i = 0; i < 9; i += 1) this.coefficients[i]!.set(0, 0, 0);
    return this;
  }

  /**
   * Radiance in the direction of the unit vector `normal`.
   *
   * @example
   * import { SphericalHarmonics3, Vector3 } from "@aura3d/math/three";
   *
   * const probe = new SphericalHarmonics3();
   * probe.getAt(new Vector3(0, 0, 1), new Vector3());
   */
  getAt(normal: Vector3Like, target: Vector3): Vector3 {
    const basis = SphericalHarmonics3.getBasisAt(normal, this.#scratch);
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < 9; i += 1) {
      const c = this.coefficients[i]!;
      r += c.x * basis[i]!; g += c.y * basis[i]!; b += c.z * basis[i]!;
    }
    return target.set(r, g, b);
  }

  /**
   * Diffuse irradiance arriving at a surface with unit normal `normal`: the
   * radiance convolved with the clamped cosine lobe.
   *
   * @example
   * import { SphericalHarmonics3, Vector3 } from "@aura3d/math/three";
   *
   * const probe = new SphericalHarmonics3();
   * const surfaceNormal = new Vector3(0, 1, 0);
   * probe.getIrradianceAt(surfaceNormal, new Vector3());
   */
  getIrradianceAt(normal: Vector3Like, target: Vector3): Vector3 {
    const x = normal.x, y = normal.y, z = normal.z;
    const weights = this.#scratch;
    weights[0] = E0;
    weights[1] = E1 * y;
    weights[2] = E1 * z;
    weights[3] = E1 * x;
    weights[4] = E2A * x * y;
    weights[5] = E2A * y * z;
    weights[6] = E20_ZZ * z * z - E20;
    weights[7] = E2A * x * z;
    weights[8] = E22 * (x * x - y * y);
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < 9; i += 1) {
      const c = this.coefficients[i]!;
      r += c.x * weights[i]!; g += c.y * weights[i]!; b += c.z * weights[i]!;
    }
    return target.set(r, g, b);
  }

  /**
   * Add another set of coefficients.
   *
   * @example
   * import { SphericalHarmonics3 } from "@aura3d/math/three";
   *
   * const probe = new SphericalHarmonics3();
   * const skyProbe = new SphericalHarmonics3();
   * probe.add(skyProbe);
   */
  add(sh: SphericalHarmonics3Like): this {
    for (let i = 0; i < 9; i += 1) this.coefficients[i]!.add(sh.coefficients[i]!);
    return this;
  }

  /**
   * Add another set of coefficients multiplied by `scale`.
   *
   * @example
   * import { SphericalHarmonics3 } from "@aura3d/math/three";
   *
   * const probe = new SphericalHarmonics3();
   * const sunProbe = new SphericalHarmonics3();
   * probe.addScaledSH(sunProbe, 0.5);
   */
  addScaledSH(sh: SphericalHarmonics3Like, scale: number): this {
    for (let i = 0; i < 9; i += 1) this.coefficients[i]!.addScaledVector(sh.coefficients[i]!, scale);
    return this;
  }

  /**
   * Multiply every coefficient by `scale`.
   *
   * @example
   * import { SphericalHarmonics3 } from "@aura3d/math/three";
   *
   * const probe = new SphericalHarmonics3();
   * probe.scale(2); // twice as bright
   */
  scale(scale: number): this {
    for (let i = 0; i < 9; i += 1) this.coefficients[i]!.multiplyScalar(scale);
    return this;
  }

  /**
   * Blend towards another set of coefficients: 0 keeps this one, 1 gives `sh`.
   *
   * @example
   * import { SphericalHarmonics3 } from "@aura3d/math/three";
   *
   * const probe = new SphericalHarmonics3();
   * const nightProbe = new SphericalHarmonics3();
   * probe.lerp(nightProbe, 0.25);
   */
  lerp(sh: SphericalHarmonics3Like, alpha: number): this {
    for (let i = 0; i < 9; i += 1) this.coefficients[i]!.lerp(sh.coefficients[i]!, alpha);
    return this;
  }

  /**
   * True when all nine coefficients are identical.
   *
   * @example
   * import { SphericalHarmonics3 } from "@aura3d/math/three";
   *
   * const probe = new SphericalHarmonics3();
   * probe.equals(probe.clone()); // true
   */
  equals(sh: SphericalHarmonics3Like): boolean {
    for (let i = 0; i < 9; i += 1) if (!this.coefficients[i]!.equals(sh.coefficients[i]!)) return false;
    return true;
  }

  /**
   * Copy another set of coefficients.
   *
   * @example
   * import { SphericalHarmonics3 } from "@aura3d/math/three";
   *
   * const probe = new SphericalHarmonics3();
   * const other = new SphericalHarmonics3();
   * probe.copy(other);
   */
  copy(sh: SphericalHarmonics3Like): this {
    return this.set(sh.coefficients);
  }

  /**
   * A new instance with copies of the coefficients.
   *
   * @example
   * import { SphericalHarmonics3 } from "@aura3d/math/three";
   *
   * const probe = new SphericalHarmonics3();
   * const copy = probe.clone();
   */
  clone(): this {
    return new (this.constructor as new () => this)().copy(this);
  }

  /**
   * Read 27 numbers (`r, g, b` for each of the nine coefficients) starting at `offset`.
   *
   * @example
   * import { SphericalHarmonics3 } from "@aura3d/math/three";
   *
   * const probe = new SphericalHarmonics3();
   * const bakedProbeData = new Float32Array(27); // r, g, b for each of the nine coefficients
   * probe.fromArray(bakedProbeData);
   */
  fromArray(array: ArrayLike<number>, offset = 0): this {
    for (let i = 0; i < 9; i += 1) this.coefficients[i]!.fromArray(array, offset + i * 3);
    return this;
  }

  /**
   * Write 27 numbers into `array` starting at `offset`.
   *
   * @example
   * import { SphericalHarmonics3 } from "@aura3d/math/three";
   *
   * const probe = new SphericalHarmonics3();
   * const flat = probe.toArray();
   */
  toArray(array: number[] = [], offset = 0): number[] {
    for (let i = 0; i < 9; i += 1) this.coefficients[i]!.toArray(array, offset + i * 3);
    return array;
  }

  /**
   * Fill `shBasis` with the nine basis function values at the unit vector `normal` and return it.
   *
   * @example
   * import { SphericalHarmonics3, Vector3 } from "@aura3d/math/three";
   *
   * const basis = SphericalHarmonics3.getBasisAt(new Vector3(0, 1, 0), []);
   */
  static getBasisAt(normal: Vector3Like, shBasis: number[]): number[] {
    const x = normal.x, y = normal.y, z = normal.z;
    shBasis[0] = Y00;
    shBasis[1] = Y1 * y;
    shBasis[2] = Y1 * z;
    shBasis[3] = Y1 * x;
    shBasis[4] = Y2A * x * y;
    shBasis[5] = Y2A * y * z;
    shBasis[6] = Y20 * (3 * z * z - 1);
    shBasis[7] = Y2A * x * z;
    shBasis[8] = Y22 * (x * x - y * y);
    return shBasis;
  }
}
