/**
 * Compact transform math of the startup bundle: local and world matrices of node handles before the full runtime loads
 * (the lazily booting `createAuraApp` facade) and in the direct WebGL2 kernel. Results match the mounted registry's
 * `sceneGraphCore.ts` (tests/unit/agent-api/node-transform-math.test.ts compares the two).
 *
 * Conventions: column-major matrices, local = T(position) · T(pivot) · R · S · T(-pivot), Euler order "ABC" composing
 * R = Ra · Rb · Rc (default "ZYX"). A rotation is passed as its three columns.
 */
import type { AuraVec3 } from "./nodes/types.js";
import type { AuraEulerOrder, AuraQuat } from "../contracts/sceneGraph.js";

type Vec = readonly number[];
export type Columns = readonly [AuraVec3, AuraVec3, AuraVec3];
export interface Mat4 { [index: number]: number }

const BASIS: Columns = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const mapColumns = (columns: Columns, map: (column: Vec, index: number) => Vec): Columns => columns.map(map) as unknown as Columns;
export const cross = (a: Vec, b: Vec): AuraVec3 => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
export const dot = (a: Vec, b: Vec): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const scaled = (v: Vec, s: number): AuraVec3 => v.map((c) => c * s) as unknown as AuraVec3;
export const unit = (v: Vec, fallback: AuraVec3): AuraVec3 => {
  const length = Math.hypot(...v);
  return length > 1e-6 ? scaled(v, 1 / length) : fallback;
};
export const columnOf = (m: Mat4, index: number): AuraVec3 => [m[index * 4]!, m[index * 4 + 1]!, m[index * 4 + 2]!];
export const identityMat4 = (): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** out = a · b. `out` must not be `a` or `b`. */
export function multiplyMat4<T extends Mat4>(out: T, a: Mat4, b: Mat4): T {
  for (let i = 0; i < 16; i += 1) {
    const row = i & 3, column = i - row;
    out[i] = a[row]! * b[column]! + a[row + 4]! * b[column + 1]! + a[row + 8]! * b[column + 2]! + a[row + 12]! * b[column + 3]!;
  }
  return out;
}

/** Rotation columns of a quaternion, or of Euler angles when there is none. */
export function rotationColumns(euler: AuraVec3, order: AuraEulerOrder = "ZYX", quaternion?: AuraQuat): Columns {
  return mapColumns(BASIS, (axis) => {
    if (quaternion) {
      const t = scaled(cross(quaternion, axis), 2), u = cross(quaternion, t);
      return axis.map((c, i) => c + quaternion[3] * t[i]! + u[i]!);
    }
    let v = axis;
    for (let n = 2; n >= 0; n -= 1) {
      const i = "XYZ".indexOf(order[n]!), j = (i + 1) % 3, k = (i + 2) % 3, c = Math.cos(euler[i]!), s = Math.sin(euler[i]!);
      const next = [...v];
      next[j] = v[j]! * c - v[k]! * s;
      next[k] = v[j]! * s + v[k]! * c;
      v = next;
    }
    return v;
  });
}

/** Columns that turn -Z from `eye` toward `target`. */
export function lookAtColumns(eye: Vec, target: Vec, up: Vec = BASIS[1]): Columns {
  const z = unit(target.map((c, i) => eye[i]! - c), BASIS[2]), x = unit(cross(up, z), BASIS[0]);
  return [x, cross(z, x), z];
}

export function composeMat4<T extends Mat4>(out: T, position: Vec, rotation: Columns, scale: Vec, pivot: Vec): T {
  for (let row = 0; row < 3; row += 1) {
    let at = position[row]! + pivot[row]!;
    for (let c = 0; c < 3; c += 1) {
      const value = rotation[c]![row]! * scale[c]!;
      out[c * 4 + row] = value;
      at -= value * pivot[c]!;
    }
    out[12 + row] = at;
    out[row * 4 + 3] = 0;
  }
  out[15] = 1;
  return out;
}

/** Position, rotation columns and scale of an affine matrix (a negative determinant folds into scale x). */
export function decomposeMat4(m: Mat4): { readonly position: AuraVec3; readonly rotation: Columns; readonly scale: AuraVec3 } {
  const columns: Columns = [columnOf(m, 0), columnOf(m, 1), columnOf(m, 2)];
  const scale = columns.map((c) => Math.hypot(...c)) as [number, number, number];
  if (dot(columns[0], cross(columns[1], columns[2])) < 0) scale[0] = -scale[0];
  return { position: columnOf(m, 3), rotation: mapColumns(columns, (c, i) => scaled(c, 1 / scale[i]!)), scale };
}

export function quaternionOfColumns(m: Columns): AuraQuat {
  const trace = m[0][0]! + m[1][1]! + m[2][2]!;
  if (trace > 0) {
    const t = Math.sqrt(trace + 1) * 2;
    return [(m[1][2]! - m[2][1]!) / t, (m[2][0]! - m[0][2]!) / t, (m[0][1]! - m[1][0]!) / t, t / 4];
  }
  const i = m[0][0]! > m[1][1]! && m[0][0]! > m[2][2]! ? 0 : m[1][1]! > m[2][2]! ? 1 : 2, j = (i + 1) % 3, k = (i + 2) % 3;
  const t = Math.sqrt(1 + m[i]![i]! - m[j]![j]! - m[k]![k]!) * 2;
  const q = [0, 0, 0, (m[j]![k]! - m[k]![j]!) / t];
  q[i] = t / 4;
  q[j] = (m[j]![i]! + m[i]![j]!) / t;
  q[k] = (m[k]![i]! + m[i]![k]!) / t;
  return q as unknown as AuraQuat;
}

/** Euler angles in `order` of rotation columns. */
export function eulerOfColumns(m: Columns, order: AuraEulerOrder = "ZYX"): AuraVec3 {
  const [first, middle, last] = [...order].map((axis) => "XYZ".indexOf(axis)) as [number, number, number];
  const sign = (middle - first + 3) % 3 === 1 ? 1 : -1;
  const at = (row: number, column: number): number => m[column]![row]!;
  const sine = Math.max(-1, Math.min(1, sign * at(first, last))), cosine = Math.hypot(at(first, first), at(first, middle));
  const result: [number, number, number] = [0, 0, 0];
  result[middle] = Math.atan2(sine, cosine);
  if (cosine > 1e-14) {
    const z = result[last] = Math.atan2(-sign * at(first, middle), at(first, first));
    // Close to gimbal lock the last column is mostly noise: recover the first angle from the middle one instead.
    result[first] = cosine < 0.25
      ? Math.atan2(sign * at(last, middle), at(middle, middle)) - Math.atan2(sign * sine * Math.sin(z), Math.cos(z))
      : Math.atan2(-sign * at(middle, last), at(last, last));
  } else {
    result[first] = Math.atan2(sign * at(last, middle), at(middle, middle));
  }
  return result;
}

/** Inverse of an affine matrix, or `undefined` when its determinant is not above `minimum`. */
export function invertAffine(m: Mat4, minimum = 0): Mat4 | undefined {
  const a = columnOf(m, 0), b = columnOf(m, 1), c = columnOf(m, 2), t = columnOf(m, 3), rows = [cross(b, c), cross(c, a), cross(a, b)];
  const determinant = dot(a, rows[0]!);
  if (!(Math.abs(determinant) > minimum && determinant - determinant === 0)) return undefined;
  const out = identityMat4();
  rows.forEach((row, i) => {
    for (let column = 0; column < 3; column += 1) out[column * 4 + i] = row[column]! / determinant;
    out[12 + i] = -dot(row, t) / determinant;
  });
  return out;
}

export function transformPoint(m: Mat4, p: Vec): AuraVec3 {
  return [0, 1, 2].map((row) => m[row]! * p[0]! + m[row + 4]! * p[1]! + m[row + 8]! * p[2]! + m[row + 12]!) as unknown as AuraVec3;
}
