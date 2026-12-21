/**
 * C-06 pure transform math (PRD-01): the dependency-free half of `sceneGraph.ts` (Euler/quaternion composition,
 * pivots, lookAt, decomposition). Split out so the boot-path app facade (`app/createAuraApp.ts`, pre-mount node
 * handles) composes world transforms exactly like the registry without pulling `sceneMath.ts` and its camera and
 * runtime-support graph into the minimal startup bundle. `sceneGraph.ts` re-exports everything here.
 */

import type { AuraVec3, AuraTransformSpec } from "./nodes/types.js";
import type { AuraEulerOrder, AuraQuat, AuraWorldTransform } from "../contracts/sceneGraph";
import { assertValidPivot, hasNonzeroPivot } from "./pivotGuard.js";
import { eulerToQuaternion } from "./eulerQuaternion.js";

export type { AuraEulerOrder, AuraQuat, AuraWorldTransform };
export { eulerToQuaternion };

/** Degradation flag consumers raise when `decomposeMatrix` reports `sheared`. */
export const SCENE_GRAPH_SHEAR = "SCENE_GRAPH_SHEAR";

export function quaternionMultiply(a: AuraQuat, b: AuraQuat): AuraQuat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz
  ];
}

export function quaternionConjugate(q: AuraQuat): AuraQuat {
  return [-q[0], -q[1], -q[2], q[3]];
}

/** T·R·S column-major into `out` (16 floats). */
export function composeTRSInto(out: Float32Array, position: AuraVec3, q: AuraQuat, scale: AuraVec3): Float32Array {
  const [qx, qy, qz, qw] = q;
  const x2 = qx + qx;
  const y2 = qy + qy;
  const z2 = qz + qz;
  const xx = qx * x2;
  const xy = qx * y2;
  const xz = qx * z2;
  const yy = qy * y2;
  const yz = qy * z2;
  const zz = qz * z2;
  const wx = qw * x2;
  const wy = qw * y2;
  const wz = qw * z2;
  const [sx, sy, sz] = scale;
  out[0] = (1 - (yy + zz)) * sx;
  out[1] = (xy + wz) * sx;
  out[2] = (xz - wy) * sx;
  out[3] = 0;
  out[4] = (xy - wz) * sy;
  out[5] = (1 - (xx + zz)) * sy;
  out[6] = (yz + wx) * sy;
  out[7] = 0;
  out[8] = (xz + wy) * sz;
  out[9] = (yz - wx) * sz;
  out[10] = (1 - (xx + yy)) * sz;
  out[11] = 0;
  out[12] = position[0];
  out[13] = position[1];
  out[14] = position[2];
  out[15] = 1;
  return out;
}

/** out = a · b (column-major). Safe for out === a or out === b. */
export function multiplyMat4Into(out: Float32Array, a: Float32Array, b: Float32Array): void {
  const a0 = a[0];
  const a1 = a[1];
  const a2 = a[2];
  const a3 = a[3];
  const a4 = a[4];
  const a5 = a[5];
  const a6 = a[6];
  const a7 = a[7];
  const a8 = a[8];
  const a9 = a[9];
  const a10 = a[10];
  const a11 = a[11];
  const a12 = a[12];
  const a13 = a[13];
  const a14 = a[14];
  const a15 = a[15];
  const b0 = b[0];
  const b1 = b[1];
  const b2 = b[2];
  const b3 = b[3];
  const b4 = b[4];
  const b5 = b[5];
  const b6 = b[6];
  const b7 = b[7];
  const b8 = b[8];
  const b9 = b[9];
  const b10 = b[10];
  const b11 = b[11];
  const b12 = b[12];
  const b13 = b[13];
  const b14 = b[14];
  const b15 = b[15];
  out[0] = a0 * b0 + a4 * b1 + a8 * b2 + a12 * b3;
  out[1] = a1 * b0 + a5 * b1 + a9 * b2 + a13 * b3;
  out[2] = a2 * b0 + a6 * b1 + a10 * b2 + a14 * b3;
  out[3] = a3 * b0 + a7 * b1 + a11 * b2 + a15 * b3;
  out[4] = a0 * b4 + a4 * b5 + a8 * b6 + a12 * b7;
  out[5] = a1 * b4 + a5 * b5 + a9 * b6 + a13 * b7;
  out[6] = a2 * b4 + a6 * b5 + a10 * b6 + a14 * b7;
  out[7] = a3 * b4 + a7 * b5 + a11 * b6 + a15 * b7;
  out[8] = a0 * b8 + a4 * b9 + a8 * b10 + a12 * b11;
  out[9] = a1 * b8 + a5 * b9 + a9 * b10 + a13 * b11;
  out[10] = a2 * b8 + a6 * b9 + a10 * b10 + a14 * b11;
  out[11] = a3 * b8 + a7 * b9 + a11 * b10 + a15 * b11;
  out[12] = a0 * b12 + a4 * b13 + a8 * b14 + a12 * b15;
  out[13] = a1 * b12 + a5 * b13 + a9 * b14 + a13 * b15;
  out[14] = a2 * b12 + a6 * b13 + a10 * b14 + a14 * b15;
  out[15] = a3 * b12 + a7 * b13 + a11 * b14 + a15 * b15;
}

export function identityMat4Into(out: Float32Array): Float32Array {
  out.fill(0);
  out[0] = out[5] = out[10] = out[15] = 1;
  return out;
}

export function localMatrixOf(local: AuraTransformSpec, out: Float32Array): Float32Array {
  assertValidPivot(local.pivot);
  const pivoted = hasNonzeroPivot(local.pivot);
  const position = local.position ?? [0, 0, 0];
  const scale = local.scale === undefined
    ? ([1, 1, 1] as const)
    : typeof local.scale === "number"
      ? ([local.scale, local.scale, local.scale] as const)
      : local.scale;
  const quaternion = local.quaternion ?? eulerToQuaternion(local.rotation ?? [0, 0, 0], local.rotationOrder ?? "ZYX");
  // Stage pivoted output so non-finite float32 results do not alter the target.
  const target = pivoted ? new Float32Array(16) : out;
  composeTRSInto(target, position, quaternion, scale);
  applyPivot(target, local.pivot);
  if (pivoted) {
    if (!target.every(Number.isFinite)) throw new RangeError("PIVOT_UNSUPPORTED_NONFINITE: pivoted local matrix must be finite.");
    out.set(target);
  }
  return out;
}

/** Translate the composed T·R·S by pivot - R·S·pivot, in local space. */
function applyPivot(out: Float32Array, pivot: AuraVec3 | undefined): Float32Array {
  if (!pivot) return out;
  const [x, y, z] = pivot;
  out[12] += x - (out[0] * x + out[4] * y + out[8] * z);
  out[13] += y - (out[1] * x + out[5] * y + out[9] * z);
  out[14] += z - (out[2] * x + out[6] * y + out[10] * z);
  return out;
}

/**
 * C-06 `composeWorldMatrix`: out = parent · local(TRS). `parent` is the world
 * matrix (identity for a root node). Column-major, caller-supplied output.
 */
export function composeWorldMatrix(parent: Float32Array | null, local: AuraTransformSpec, out: Float32Array): Float32Array {
  const localM = localMatrixOf(local, SCRATCH_A);
  if (parent === null) {
    out.set(localM);
    return out;
  }
  if (hasNonzeroPivot(local.pivot)) {
    const staged = new Float32Array(16);
    multiplyMat4Into(staged, parent, localM);
    if (!staged.every(Number.isFinite)) throw new RangeError("PIVOT_UNSUPPORTED_NONFINITE: pivoted world matrix must be finite.");
    out.set(staged);
  } else {
    multiplyMat4Into(out, parent, localM);
  }
  return out;
}

/**
 * C-06 `decomposeMatrix`: extracts position/quaternion/scale and flags shear.
 * Rotation basis orthogonality error > 1e-4 -> `sheared: true`; consumers raise
 * `SCENE_GRAPH_SHEAR` when they cannot carry shear.
 */
export function decomposeMatrix(m: Float32Array): AuraWorldTransform {
  const sx = Math.hypot(m[0], m[1], m[2]);
  const sy = Math.hypot(m[4], m[5], m[6]);
  const sz = Math.hypot(m[8], m[9], m[10]);
  const det =
    m[0] * (m[5] * m[10] - m[6] * m[9]) -
    m[4] * (m[1] * m[10] - m[2] * m[9]) +
    m[8] * (m[1] * m[6] - m[2] * m[5]);
  const sign = det < 0 ? -1 : 1;
  const r00 = m[0] / (sign * sx);
  const r01 = m[4] / sy;
  const r02 = m[8] / sz;
  const r10 = m[1] / (sign * sx);
  const r11 = m[5] / sy;
  const r12 = m[9] / sz;
  const r20 = m[2] / (sign * sx);
  const r21 = m[6] / sy;
  const r22 = m[10] / sz;
  const trace = r00 + r11 + r22;
  let q: [number, number, number, number];
  if (trace > 0) {
    const t = Math.sqrt(trace + 1) * 2;
    q = [(r21 - r12) / t, (r02 - r20) / t, (r10 - r01) / t, t / 4];
  } else if (r00 > r11 && r00 > r22) {
    const t = Math.sqrt(1 + r00 - r11 - r22) * 2;
    q = [t / 4, (r01 + r10) / t, (r02 + r20) / t, (r21 - r12) / t];
  } else if (r11 > r22) {
    const t = Math.sqrt(1 + r11 - r00 - r22) * 2;
    q = [(r01 + r10) / t, t / 4, (r12 + r21) / t, (r02 - r20) / t];
  } else {
    const t = Math.sqrt(1 + r22 - r00 - r11) * 2;
    q = [(r02 + r20) / t, (r12 + r21) / t, t / 4, (r10 - r01) / t];
  }
  const orth =
    Math.abs(r00 * r01 + r10 * r11 + r20 * r21) +
    Math.abs(r00 * r02 + r10 * r12 + r20 * r22) +
    Math.abs(r01 * r02 + r11 * r12 + r21 * r22);
  return {
    matrix: m,
    position: [m[12], m[13], m[14]],
    quaternion: q,
    scale: [sx * sign, sy, sz],
    sheared: orth > 1e-4
  };
}

/**
 * Look-at orientation: world-space quaternion looking from `eye` to `target`
 * with forward -Z (camera/three.js convention) and `up` [0,1,0].
 */
export function lookAtWorldQuaternion(eye: AuraVec3, target: AuraVec3, up: AuraVec3 = [0, 1, 0]): AuraQuat {
  const zx = eye[0] - target[0];
  const zy = eye[1] - target[1];
  const zz = eye[2] - target[2];
  const zl = Math.hypot(zx, zy, zz) || 1;
  const znx = zx / zl;
  const zny = zy / zl;
  const znz = zz / zl;
  let xx = up[1] * znz - up[2] * zny;
  let xy = up[2] * znx - up[0] * znz;
  let xz = up[0] * zny - up[1] * znx;
  const xl = Math.hypot(xx, xy, xz) || 1;
  xx /= xl;
  xy /= xl;
  xz /= xl;
  const yx = zny * xz - znz * xy;
  const yy = znz * xx - znx * xz;
  const yz = znx * xy - zny * xx;
  // Column-major rotation: column 0 = x basis, column 1 = y, column 2 = z.
  const m = SCRATCH_A;
  m[0] = xx; m[1] = xy; m[2] = xz; m[3] = 0;
  m[4] = yx; m[5] = yy; m[6] = yz; m[7] = 0;
  m[8] = znx; m[9] = zny; m[10] = znz; m[11] = 0;
  m[12] = 0; m[13] = 0; m[14] = 0; m[15] = 1;
  return decomposeMatrix(m).quaternion;
}

/**
 * Compose a world matrix honoring `local.lookAt`: the node is placed at its
 * world pivot (parent · (position + pivot)) and oriented to face `lookAt` in
 * world space. Parent rotation is factored out of the orientation so the
 * resulting matrix is still parent · local.
 */
export function composeWorldMatrixWithLookAt(
  parent: Float32Array | null,
  local: AuraTransformSpec,
  out: Float32Array
): Float32Array {
  assertValidPivot(local.pivot);
  if (!local.lookAt) return composeWorldMatrix(parent, local, out);
  const position = local.position ?? [0, 0, 0];
  const pivot = local.pivot ?? [0, 0, 0];
  const anchor: AuraVec3 = [position[0] + pivot[0], position[1] + pivot[1], position[2] + pivot[2]];
  const eye = SCRATCH_B;
  if (parent === null) {
    eye[0] = anchor[0];
    eye[1] = anchor[1];
    eye[2] = anchor[2];
  } else {
    eye[0] = parent[0] * anchor[0] + parent[4] * anchor[1] + parent[8] * anchor[2] + parent[12];
    eye[1] = parent[1] * anchor[0] + parent[5] * anchor[1] + parent[9] * anchor[2] + parent[13];
    eye[2] = parent[2] * anchor[0] + parent[6] * anchor[1] + parent[10] * anchor[2] + parent[14];
  }
  const worldRot = lookAtWorldQuaternion([eye[0], eye[1], eye[2]], local.lookAt);
  let localRot = worldRot;
  if (parent !== null) {
    const parentRot = decomposeMatrix(parent).quaternion;
    localRot = quaternionMultiply(quaternionConjugate(parentRot), worldRot);
  }
  const localM = composeTRSInto(
    SCRATCH_A,
    position,
    localRot,
    local.scale === undefined ? [1, 1, 1] : typeof local.scale === "number" ? [local.scale, local.scale, local.scale] : local.scale
  );
  applyPivot(localM, local.pivot);
  if (hasNonzeroPivot(local.pivot) && !localM.every(Number.isFinite)) {
    throw new RangeError("PIVOT_UNSUPPORTED_NONFINITE: pivoted local matrix must be finite.");
  }
  if (parent === null) {
    out.set(localM);
    return out;
  }
  if (hasNonzeroPivot(local.pivot)) {
    const staged = new Float32Array(16);
    multiplyMat4Into(staged, parent, localM);
    if (!staged.every(Number.isFinite)) throw new RangeError("PIVOT_UNSUPPORTED_NONFINITE: pivoted world matrix must be finite.");
    out.set(staged);
  } else {
    multiplyMat4Into(out, parent, localM);
  }
  return out;
}

const SCRATCH_A = new Float32Array(16);
const SCRATCH_B = new Float32Array(16);
