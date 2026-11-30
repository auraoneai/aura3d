interface Elements2Like {
  readonly elements: ArrayLike<number>;
}

interface Vector2Target {
  x: number;
  y: number;
  set(x: number, y: number): unknown;
}

/**
 * A column-major 2×2 matrix acting on column vectors. `elements` is
 * `[n11, n21, n12, n22]`; `set` and the constructor take the entries in
 * reading (row-major) order. Angles are in radians, counterclockwise positive.
 *
 * @example
 * import { Matrix2, Vector2 } from "@aura3d/math/three";
 *
 * const quarterTurn = new Matrix2().makeRotation(Math.PI / 2);
 * const v = quarterTurn.applyToVector2(new Vector2(1, 0)); // (0, 1)
 */
export class Matrix2 {
  readonly isMatrix2 = true;
  elements: number[];

  constructor(n11?: number, n12?: number, n21?: number, n22?: number) {
    this.elements = [1, 0, 0, 1];
    if (n11 !== undefined) this.set(n11, n12 as number, n21 as number, n22 as number);
  }

  /**
   * Set the entries in reading order: first row, then second row.
   *
   * @example
   * import { Matrix2 } from "@aura3d/math/three";
   *
   * new Matrix2().set(1, 2, 3, 4).elements; // [1, 3, 2, 4]
   */
  set(n11: number, n12: number, n21: number, n22: number): this {
    const e = this.elements;
    e[0] = n11; e[2] = n12;
    e[1] = n21; e[3] = n22;
    return this;
  }

  /**
   * Reset to the identity matrix.
   *
   * @example
   * import { Matrix2 } from "@aura3d/math/three";
   *
   * new Matrix2(5, 6, 7, 8).identity().elements; // [1, 0, 0, 1]
   */
  identity(): this {
    return this.set(1, 0, 0, 1);
  }

  /**
   * Copy another 2×2 matrix.
   *
   * @example
   * import { Matrix2 } from "@aura3d/math/three";
   *
   * const copy = new Matrix2().copy(new Matrix2(1, 2, 3, 4));
   */
  copy(matrix: Elements2Like): this {
    const e = matrix.elements;
    return this.set(e[0]!, e[2]!, e[1]!, e[3]!);
  }

  /**
   * A new matrix with the same entries.
   *
   * @example
   * import { Matrix2 } from "@aura3d/math/three";
   *
   * const b = new Matrix2(1, 2, 3, 4).clone();
   */
  clone(): this {
    return new (this.constructor as new () => this)().copy(this);
  }

  /**
   * Read four column-major values starting at `offset`.
   *
   * @example
   * import { Matrix2 } from "@aura3d/math/three";
   *
   * new Matrix2().fromArray([1, 3, 2, 4]); // same as set(1, 2, 3, 4)
   */
  fromArray(array: ArrayLike<number>, offset = 0): this {
    for (let i = 0; i < 4; i += 1) this.elements[i] = array[offset + i]!;
    return this;
  }

  /**
   * Write the four column-major values into `array` starting at `offset`.
   *
   * @example
   * import { Matrix2 } from "@aura3d/math/three";
   *
   * new Matrix2(1, 2, 3, 4).toArray(); // [1, 3, 2, 4]
   */
  toArray(array: number[] = [], offset = 0): number[] {
    for (let i = 0; i < 4; i += 1) array[offset + i] = this.elements[i]!;
    return array;
  }

  /**
   * The determinant `n11 * n22 - n12 * n21`.
   *
   * @example
   * import { Matrix2 } from "@aura3d/math/three";
   *
   * new Matrix2(1, 2, 3, 4).determinant(); // -2
   */
  determinant(): number {
    const e = this.elements;
    return e[0]! * e[3]! - e[2]! * e[1]!;
  }

  /**
   * Replace this matrix by its inverse. A singular matrix becomes the zero
   * matrix, the convention the 3×3 and 4×4 classes use.
   *
   * @example
   * import { Matrix2 } from "@aura3d/math/three";
   *
   * new Matrix2(2, 0, 0, 4).invert().elements; // [0.5, 0, 0, 0.25]
   */
  invert(): this {
    const e = this.elements;
    const n11 = e[0]!, n21 = e[1]!, n12 = e[2]!, n22 = e[3]!;
    const determinant = n11 * n22 - n12 * n21;
    if (determinant === 0 || !Number.isFinite(determinant)) return this.set(0, 0, 0, 0);
    return this.set(n22 / determinant, -n12 / determinant, -n21 / determinant, n11 / determinant);
  }

  /**
   * Swap rows and columns.
   *
   * @example
   * import { Matrix2 } from "@aura3d/math/three";
   *
   * new Matrix2(1, 2, 3, 4).transpose().elements; // [1, 2, 3, 4]
   */
  transpose(): this {
    const e = this.elements;
    return this.set(e[0]!, e[1]!, e[2]!, e[3]!);
  }

  /**
   * Set this matrix to `a * b` (apply `b` first, then `a`).
   *
   * @example
   * import { Matrix2 } from "@aura3d/math/three";
   *
   * const rotation = new Matrix2().makeRotation(Math.PI / 2);
   * const scale = new Matrix2().makeScale(2, 3);
   * const product = new Matrix2().multiplyMatrices(rotation, scale);
   */
  multiplyMatrices(a: Elements2Like, b: Elements2Like): this {
    const ae = a.elements, be = b.elements;
    const a11 = ae[0]!, a21 = ae[1]!, a12 = ae[2]!, a22 = ae[3]!;
    const b11 = be[0]!, b21 = be[1]!, b12 = be[2]!, b22 = be[3]!;
    return this.set(
      a11 * b11 + a12 * b21, a11 * b12 + a12 * b22,
      a21 * b11 + a22 * b21, a21 * b12 + a22 * b22
    );
  }

  /**
   * Post-multiply: `this = this * matrix`.
   *
   * @example
   * import { Matrix2 } from "@aura3d/math/three";
   *
   * const rotation = new Matrix2().makeRotation(Math.PI / 2);
   * const scale = new Matrix2().makeScale(2, 3);
   * rotation.multiply(scale); // scale first, then rotate
   */
  multiply(matrix: Elements2Like): this {
    return this.multiplyMatrices(this, matrix);
  }

  /**
   * Pre-multiply: `this = matrix * this`.
   *
   * @example
   * import { Matrix2 } from "@aura3d/math/three";
   *
   * const rotation = new Matrix2().makeRotation(Math.PI / 2);
   * const scale = new Matrix2().makeScale(2, 3);
   * scale.premultiply(rotation); // scale first, then rotate
   */
  premultiply(matrix: Elements2Like): this {
    return this.multiplyMatrices(matrix, this);
  }

  /**
   * A counterclockwise rotation by `theta` radians.
   *
   * @example
   * import { Matrix2 } from "@aura3d/math/three";
   *
   * new Matrix2().makeRotation(Math.PI).elements; // about [-1, 0, 0, -1]
   */
  makeRotation(theta: number): this {
    const c = Math.cos(theta), s = Math.sin(theta);
    return this.set(c, -s, s, c);
  }

  /**
   * A scale along the two axes.
   *
   * @example
   * import { Matrix2 } from "@aura3d/math/three";
   *
   * new Matrix2().makeScale(2, 3).elements; // [2, 0, 0, 3]
   */
  makeScale(x: number, y: number): this {
    return this.set(x, 0, 0, y);
  }

  /**
   * Transform a 2D vector in place and return it.
   *
   * @example
   * import { Matrix2, Vector2 } from "@aura3d/math/three";
   *
   * new Matrix2(1, 2, 3, 4).applyToVector2(new Vector2(1, 1)); // (3, 7)
   */
  applyToVector2<T extends Vector2Target>(vector: T): T {
    const e = this.elements, x = vector.x, y = vector.y;
    vector.set(e[0]! * x + e[2]! * y, e[1]! * x + e[3]! * y);
    return vector;
  }

  /**
   * True when all four entries are identical.
   *
   * @example
   * import { Matrix2 } from "@aura3d/math/three";
   *
   * new Matrix2().equals(new Matrix2().identity()); // true
   */
  equals(matrix: Elements2Like): boolean {
    for (let i = 0; i < 4; i += 1) if (this.elements[i] !== matrix.elements[i]) return false;
    return true;
  }
}
