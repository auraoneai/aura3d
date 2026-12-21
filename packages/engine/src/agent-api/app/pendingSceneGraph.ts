/**
 * Scene-graph math for runtime node handles of an app that has not mounted yet (the lazily mounted `createAuraApp`
 * facade). It gives those handles the same `attach`, `traverse` and world-getter results the mounted registry
 * gives, so code that builds a hierarchy before the first frame (or in a headless app that never mounts) sees
 * three.js `Object3D` semantics. A dependency-free leaf: the facade stays off the scene-graph / compiler import graph.
 *
 * Conventions match `sceneGraph.ts`: column-major matrices, local = T · R · S with the pivot applied as
 * T(p) · M · T(-p), Euler order "ABC" composing R = Ra · Rb · Rc (default "ZYX").
 */
import type { AuraVec3 } from "../nodes/types.js";
import type { AuraEulerOrder, AuraQuat } from "../../contracts/sceneGraph.js";
import { eulerToQuaternion } from "../eulerQuaternion.js";

export interface PendingLocalTransform {
  readonly position: readonly [number, number, number];
  readonly rotation: readonly [number, number, number];
  readonly rotationOrder?: AuraEulerOrder;
  readonly scale: number | readonly [number, number, number];
  readonly pivot: readonly [number, number, number];
}

export type PendingMat4 = Float64Array;

function composeTrs(position: readonly number[], q: AuraQuat, scale: readonly number[]): PendingMat4 {
  const [x, y, z, w] = q;
  const [sx, sy, sz] = scale as [number, number, number];
  const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
  const m = new Float64Array(16);
  m[0] = (1 - 2 * (yy + zz)) * sx; m[1] = 2 * (xy + wz) * sx; m[2] = 2 * (xz - wy) * sx;
  m[4] = 2 * (xy - wz) * sy; m[5] = (1 - 2 * (xx + zz)) * sy; m[6] = 2 * (yz + wx) * sy;
  m[8] = 2 * (xz + wy) * sz; m[9] = 2 * (yz - wx) * sz; m[10] = (1 - 2 * (xx + yy)) * sz;
  m[12] = position[0]!; m[13] = position[1]!; m[14] = position[2]!; m[15] = 1;
  return m;
}

/** Local matrix of a pending transform, pivot included. */
export function pendingLocalMatrix(local: PendingLocalTransform): PendingMat4 {
  const scale = typeof local.scale === "number" ? [local.scale, local.scale, local.scale] : local.scale;
  const m = composeTrs(local.position, eulerToQuaternion(local.rotation as AuraVec3, local.rotationOrder ?? "ZYX"), scale);
  const [px, py, pz] = local.pivot;
  if (px !== 0 || py !== 0 || pz !== 0) {
    m[12] += px - (m[0]! * px + m[4]! * py + m[8]! * pz);
    m[13] += py - (m[1]! * px + m[5]! * py + m[9]! * pz);
    m[14] += pz - (m[2]! * px + m[6]! * py + m[10]! * pz);
  }
  return m;
}

export function multiplyPending(a: PendingMat4, b: PendingMat4): PendingMat4 {
  const out = new Float64Array(16);
  for (let column = 0; column < 4; column++) for (let row = 0; row < 4; row++) {
    let sum = 0;
    for (let k = 0; k < 4; k++) sum += a[k * 4 + row]! * b[column * 4 + k]!;
    out[column * 4 + row] = sum;
  }
  return out;
}

/** Inverse of an affine matrix (throws for a singular one, as the mounted attach does). */
export function invertPending(m: PendingMat4): PendingMat4 {
  const a = m;
  const det3 = a[0]! * (a[5]! * a[10]! - a[6]! * a[9]!) - a[4]! * (a[1]! * a[10]! - a[2]! * a[9]!) + a[8]! * (a[1]! * a[6]! - a[2]! * a[5]!);
  if (!Number.isFinite(det3) || Math.abs(det3) < 1e-12) throw new RangeError("PARENTED_TRANSFORM_UNSUPPORTED: parent world matrix is singular.");
  const inv = new Float64Array(16);
  inv[0] = (a[5]! * a[10]! - a[6]! * a[9]!) / det3; inv[1] = (a[2]! * a[9]! - a[1]! * a[10]!) / det3; inv[2] = (a[1]! * a[6]! - a[2]! * a[5]!) / det3;
  inv[4] = (a[6]! * a[8]! - a[4]! * a[10]!) / det3; inv[5] = (a[0]! * a[10]! - a[2]! * a[8]!) / det3; inv[6] = (a[2]! * a[4]! - a[0]! * a[6]!) / det3;
  inv[8] = (a[4]! * a[9]! - a[5]! * a[8]!) / det3; inv[9] = (a[1]! * a[8]! - a[0]! * a[9]!) / det3; inv[10] = (a[0]! * a[5]! - a[1]! * a[4]!) / det3;
  inv[12] = -(inv[0]! * a[12]! + inv[4]! * a[13]! + inv[8]! * a[14]!);
  inv[13] = -(inv[1]! * a[12]! + inv[5]! * a[13]! + inv[9]! * a[14]!);
  inv[14] = -(inv[2]! * a[12]! + inv[6]! * a[13]! + inv[10]! * a[14]!);
  inv[15] = 1;
  return inv;
}

/** Position, unit quaternion and scale of an affine matrix (negative determinant folded into scale x). */
export function decomposePending(m: PendingMat4): { position: AuraVec3; quaternion: AuraQuat; scale: AuraVec3 } {
  const sx0 = Math.hypot(m[0]!, m[1]!, m[2]!), sy = Math.hypot(m[4]!, m[5]!, m[6]!), sz = Math.hypot(m[8]!, m[9]!, m[10]!);
  const det = m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) + m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!);
  const sx = det < 0 ? -sx0 : sx0;
  const r00 = m[0]! / sx, r10 = m[1]! / sx, r20 = m[2]! / sx;
  const r01 = m[4]! / sy, r11 = m[5]! / sy, r21 = m[6]! / sy;
  const r02 = m[8]! / sz, r12 = m[9]! / sz, r22 = m[10]! / sz;
  const trace = r00 + r11 + r22;
  let q: AuraQuat;
  if (trace > 0) { const t = Math.sqrt(trace + 1) * 2; q = [(r21 - r12) / t, (r02 - r20) / t, (r10 - r01) / t, t / 4]; }
  else if (r00 > r11 && r00 > r22) { const t = Math.sqrt(1 + r00 - r11 - r22) * 2; q = [t / 4, (r01 + r10) / t, (r02 + r20) / t, (r21 - r12) / t]; }
  else if (r11 > r22) { const t = Math.sqrt(1 + r11 - r00 - r22) * 2; q = [(r01 + r10) / t, t / 4, (r12 + r21) / t, (r02 - r20) / t]; }
  else { const t = Math.sqrt(1 + r22 - r00 - r11) * 2; q = [(r02 + r20) / t, (r12 + r21) / t, t / 4, (r10 - r01) / t]; }
  return { position: [m[12]!, m[13]!, m[14]!], quaternion: q, scale: [sx, sy, sz] };
}

/** Euler angles in `order` for a unit quaternion (the inverse of `eulerToQuaternion`). */
export function quaternionToEuler(q: AuraQuat, order: AuraEulerOrder = "ZYX"): AuraVec3 {
  const axes: Record<AuraEulerOrder, readonly [number, number, number, number]> = {
    XYZ: [0, 1, 2, 1], YZX: [1, 2, 0, 1], ZXY: [2, 0, 1, 1],
    XZY: [0, 2, 1, -1], ZYX: [2, 1, 0, -1], YXZ: [1, 0, 2, -1]
  };
  const [first, middle, last, sign] = axes[order];
  const matrix = composeTrs([0, 0, 0], q, [1, 1, 1]);
  const at = (row: number, column: number): number => matrix[column * 4 + row]!;
  const sine = Math.max(-1, Math.min(1, sign * at(first, last)));
  const cosine = Math.hypot(at(first, first), at(first, middle));
  const result = [0, 0, 0];
  result[middle] = Math.atan2(sine, cosine);
  if (cosine > 1e-14) {
    result[last] = Math.atan2(-sign * at(first, middle), at(first, first));
    result[first] = cosine < 0.25
      ? Math.atan2(sign * at(last, middle), at(middle, middle)) - Math.atan2(sign * sine * Math.sin(result[last]!), Math.cos(result[last]!))
      : Math.atan2(-sign * at(middle, last), at(last, last));
  } else {
    result[first] = Math.atan2(sign * at(last, middle), at(middle, middle));
  }
  return result as unknown as AuraVec3;
}

/** Local TRS (in the transform's Euler order, pivot kept) that puts `childWorld` under `parentWorld`. */
export function pendingAttachLocal(parentWorld: PendingMat4, childWorld: PendingMat4, child: PendingLocalTransform): {
  position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number];
} {
  const local = multiplyPending(invertPending(parentWorld), childWorld);
  const t = decomposePending(local);
  const [px, py, pz] = child.pivot;
  // Undo the pivot term so composing the new TRS with the same pivot reproduces `local`.
  const position: [number, number, number] = [
    t.position[0] - px + local[0]! * px + local[4]! * py + local[8]! * pz,
    t.position[1] - py + local[1]! * px + local[5]! * py + local[9]! * pz,
    t.position[2] - pz + local[2]! * px + local[6]! * py + local[10]! * pz
  ];
  const rotation = quaternionToEuler(t.quaternion, child.rotationOrder ?? "ZYX");
  return { position, rotation: [rotation[0], rotation[1], rotation[2]], scale: [t.scale[0], t.scale[1], t.scale[2]] };
}
