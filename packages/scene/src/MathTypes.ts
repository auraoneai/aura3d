import { Frustum, Matrix4, Quaternion, Vector3, type ProjectionOptions } from "@aura3d/math";
import { invertMat4Direct, isIndexedNumberList, multiplyMat4Direct, transformPointDirect } from "./mat4Direct.js";

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
export type Mat4 = [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number
];
export type PlaneTuple = [number, number, number, number];

export const EPSILON = 1e-8;

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return [x, y, z];
}

export function quat(x = 0, y = 0, z = 0, w = 1): Quat {
  return fromMathQuat(new Quaternion(x, y, z, w).normalize());
}

export function identityMat4(): Mat4 {
  return fromMathMat4(Matrix4.identity());
}

export function cloneMat4(value: Readonly<Mat4>): Mat4 {
  return [...value] as Mat4;
}

export function addVec3(a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 {
  return toMathVec3(a).add(toMathVec3(b)).toArray();
}

export function subVec3(a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 {
  return toMathVec3(a).subtract(toMathVec3(b)).toArray();
}

export function scaleVec3(a: Readonly<Vec3>, scalar: number): Vec3 {
  return toMathVec3(a).multiplyScalar(scalar).toArray();
}

export function lengthVec3(a: Readonly<Vec3>): number {
  return toMathVec3(a).length();
}

export function normalizeVec3(a: Readonly<Vec3>): Vec3 {
  return toMathVec3(a).normalize().toArray();
}

export function normalizeQuat(value: Readonly<Quat>): Quat {
  return fromMathQuat(toMathQuat(value).normalize());
}

export function quatFromEuler(x: number, y: number, z: number): Quat {
  const sx = Math.sin(x / 2);
  const cx = Math.cos(x / 2);
  const sy = Math.sin(y / 2);
  const cy = Math.cos(y / 2);
  const sz = Math.sin(z / 2);
  const cz = Math.cos(z / 2);
  return quat(
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz
  );
}

/**
 * QR (lane 08): rotates `up` around the unit look direction `forward` by
 * `roll` radians (Rodrigues' formula), giving the camera up vector for
 * rolled/banked views. `forward` must be normalized; `up` is re-orthogonalized
 * against it first so a roll of 0 returns a clean up.
 */
export function rollUpVector(forward: Readonly<Vec3>, up: Readonly<Vec3>, roll: number): Vec3 {
  const k = toMathVec3(forward).normalize();
  const u = toMathVec3(up);
  const orth = u.subtract(k.clone().multiplyScalar(u.dot(k)));
  if (orth.lengthSquared() <= EPSILON || roll === 0) {
    return orth.lengthSquared() <= EPSILON ? [0, 1, 0] : orth.normalize().toArray();
  }
  const v = orth.normalize();
  const cos = Math.cos(roll);
  const sin = Math.sin(roll);
  const crossed = k.clone().cross(v);
  const term = k.clone().multiplyScalar(k.dot(v) * (1 - cos));
  return new Vector3(
    v.x * cos + crossed.x * sin + term.x,
    v.y * cos + crossed.y * sin + term.y,
    v.z * cos + crossed.z * sin + term.z
  ).toArray();
}

/** QR (lane 08): XYZ-intrinsic Euler → Quat tuple. */
export function quatFromEulerXYZ(x: number, y: number, z: number): Quat {
  return fromMathQuat(Quaternion.fromEuler(x, y, z, "XYZ").normalize());
}

/** QR (lane 08): Quat tuple → XYZ-intrinsic Euler (three.js convention). */
export function eulerXYZFromQuat(value: Readonly<Quat>): Vec3 {
  const [x, y, z, w] = normalizeQuat(value);
  const m13 = 2 * (x * z + y * w);
  const pitch = Math.asin(Math.max(-1, Math.min(1, m13)));
  const m11 = 1 - 2 * (y * y + z * z);
  const m12 = 2 * (x * y - z * w);
  const m23 = 2 * (x * z - x * w);
  const m33 = 1 - 2 * (x * x + y * y);
  if (Math.abs(m13) >= 0.9999999) {
    const m32 = 2 * (y * z + x * w);
    const m22 = 2 * (x * x + z * z);
    return [Math.atan2(m32, m22), pitch, 0];
  }
  return [Math.atan2(-m23, m33), pitch, Math.atan2(-m12, m11)];
}

/** QR (lane 08): normalized slerp between Quat tuples. */
export function slerpQuat(a: Readonly<Quat>, b: Readonly<Quat>, t: number): Quat {
  return fromMathQuat(toMathQuat(a).normalize().slerp(toMathQuat(b).normalize(), t));
}

export function multiplyMat4(a: Readonly<Mat4>, b: Readonly<Mat4>): Mat4 {
  if (isIndexedNumberList(a) && isIndexedNumberList(b)) return multiplyMat4Direct(a, b);
  return fromMathMat4(toMathMat4(a).multiply(toMathMat4(b)));
}

export function composeMat4(position: Readonly<Vec3>, rotation: Readonly<Quat>, scale: Readonly<Vec3>): Mat4 {
  return fromMathMat4(Matrix4.compose(toMathVec3(position), toMathQuat(rotation), toMathVec3(scale)));
}

export function transformPoint(matrix: Readonly<Mat4>, point: Readonly<Vec3>): Vec3 {
  if (isIndexedNumberList(matrix) && isIndexedNumberList(point)) return transformPointDirect(matrix, point);
  return toMathMat4(matrix).transformPoint(toMathVec3(point)).toArray();
}

export function invertMat4(matrix: Readonly<Mat4>): Mat4 {
  if (isIndexedNumberList(matrix)) return invertMat4Direct(matrix);
  return fromMathMat4(toMathMat4(matrix).inverse());
}

/** Resolve the projection convention once, so callers can retain it alongside the matrix. */
export function resolveProjectionOptions(options: ProjectionOptions = {}): Required<ProjectionOptions> {
  const mode = options.mode ?? "standard";
  const clipRange = options.clipRange ?? "minus-one-to-one";
  if (mode !== "standard" && mode !== "reversed" && mode !== "logarithmic") {
    throw new RangeError(`Invalid projection depth mode: ${String(mode)}`);
  }
  if (clipRange !== "minus-one-to-one" && clipRange !== "zero-to-one") {
    throw new RangeError(`Invalid projection clip range: ${String(clipRange)}`);
  }
  return { mode, clipRange };
}

export function perspectiveMat4(fovYRadians: number, aspect: number, near: number, far: number, options?: ProjectionOptions): Mat4 {
  return fromMathMat4(Matrix4.perspective(fovYRadians, aspect, near, far, options));
}

/** Perspective frustum with independently specified near-plane edges. */
export function frustumMat4(left: number, right: number, bottom: number, top: number, near: number, far: number, options?: ProjectionOptions): Mat4 {
  return fromMathMat4(Matrix4.frustum(left, right, bottom, top, near, far, options));
}

export function lookAtMat4(eye: Readonly<Vec3>, target: Readonly<Vec3>, up: Readonly<Vec3>): Mat4 {
  return fromMathMat4(Matrix4.lookAt(toMathVec3(eye), toMathVec3(target), toMathVec3(up)));
}

export function orthographicMat4(left: number, right: number, bottom: number, top: number, near: number, far: number, options?: ProjectionOptions): Mat4 {
  return fromMathMat4(Matrix4.orthographic(left, right, bottom, top, near, far, options));
}

export function extractFrustumPlanes(viewProjection: Readonly<Mat4>, options?: ProjectionOptions, infiniteFar = false): PlaneTuple[] {
  const depth = resolveProjectionOptions(options);
  const frustum = Frustum.setFromProjectionMatrix(
    toMathMat4(viewProjection), depth.clipRange === "zero-to-one" ? "webgpu" : "webgl", depth.mode === "reversed", infiniteFar
  );
  return frustum.activePlanes.map((plane) => [
    plane.normal.x,
    plane.normal.y,
    plane.normal.z,
    plane.constant
  ]);
}

export function toMathVec3(value: Readonly<Vec3>): Vector3 {
  return new Vector3(value[0], value[1], value[2]);
}

export function toMathQuat(value: Readonly<Quat>): Quaternion {
  return new Quaternion(value[0], value[1], value[2], value[3]);
}

export function toMathMat4(value: Readonly<Mat4>): Matrix4 {
  return new Matrix4(value);
}

export function fromMathMat4(value: Matrix4): Mat4 {
  return [...value.elements] as Mat4;
}

export function fromMathQuat(value: Quaternion): Quat {
  return [value.x, value.y, value.z, value.w];
}

export function decomposeMat4(matrix: Readonly<Mat4>): { position: Vec3; rotation: Quat; scale: Vec3 } {
  const position: Vec3 = [matrix[12], matrix[13], matrix[14]];
  const sx = Math.hypot(matrix[0], matrix[1], matrix[2]);
  const sy = Math.hypot(matrix[4], matrix[5], matrix[6]);
  const sz = Math.hypot(matrix[8], matrix[9], matrix[10]);
  if (sx <= EPSILON || sy <= EPSILON || sz <= EPSILON) throw new Error("Cannot decompose transform matrix with zero scale.");

  const m00 = matrix[0] / sx;
  const m01 = matrix[4] / sy;
  const m02 = matrix[8] / sz;
  const m10 = matrix[1] / sx;
  const m11 = matrix[5] / sy;
  const m12 = matrix[9] / sz;
  const m20 = matrix[2] / sx;
  const m21 = matrix[6] / sy;
  const m22 = matrix[10] / sz;
  const trace = m00 + m11 + m22;
  let rotation: Quat;

  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    rotation = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s];
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    rotation = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    rotation = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    rotation = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
  }

  return { position, rotation: normalizeQuat(rotation), scale: [sx, sy, sz] };
}
