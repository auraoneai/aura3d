import type { AuraVec3 } from "../nodes/types.js";

export interface XRHandAABBTarget {
  readonly id: string;
  readonly kind?: "aabb";
  /** World-space bounds in metres. */
  readonly min: AuraVec3;
  readonly max: AuraVec3;
}

export interface XRHandSphereTarget {
  readonly id: string;
  readonly kind: "sphere";
  readonly center: AuraVec3;
  readonly radius: number;
}

export interface XRHandOBBTarget {
  readonly id: string;
  readonly kind: "obb";
  readonly center: AuraVec3;
  readonly halfExtents: AuraVec3;
  /** Orthonormal local basis axes [xAxis, yAxis, zAxis] or column-major 4x4 world matrix. */
  readonly axes?: readonly [AuraVec3, AuraVec3, AuraVec3];
  readonly matrix?: readonly number[];
}

export interface XRHandMeshTarget {
  readonly id: string;
  readonly kind: "mesh";
  /** Flat XYZ vertex positions. */
  readonly positions: ArrayLike<number>;
  /** Optional triangle index buffer; when omitted, vertices are consumed sequentially in triples. */
  readonly indices?: ArrayLike<number>;
  /** Optional column-major 4x4 world transform matrix. */
  readonly matrix?: readonly number[];
  /** Test both front and back faces (default true). */
  readonly doubleSided?: boolean;
  /** Optional world-space AABB broadphase reject bounds. */
  readonly bounds?: { readonly min: AuraVec3; readonly max: AuraVec3 };
}

export type XRHandTarget = XRHandAABBTarget | XRHandSphereTarget | XRHandOBBTarget | XRHandMeshTarget;

export interface XRHandHit {
  readonly id: string;
  readonly distance: number;
  readonly point: AuraVec3;
  readonly normal?: AuraVec3;
  readonly faceIndex?: number;
}

function intersectAABB(origin: AuraVec3, dir: AuraVec3, maxDist: number, min: AuraVec3, max: AuraVec3): number | undefined {
  let near = 0, far = maxDist;
  for (const axis of [0, 1, 2] as const) {
    const d = dir[axis], p = origin[axis];
    if (min[axis] > max[axis] || !Number.isFinite(min[axis]) || !Number.isFinite(max[axis])) return undefined;
    if (Math.abs(d) < 1e-10) {
      if (p < min[axis] || p > max[axis]) return undefined;
      continue;
    }
    const a = (min[axis] - p) / d, b = (max[axis] - p) / d;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
    if (!(near <= far)) return undefined;
  }
  return near <= far ? near : undefined;
}

function intersectSphere(
  origin: AuraVec3,
  dir: AuraVec3,
  maxDist: number,
  center: AuraVec3,
  radius: number,
): { distance: number; normal: AuraVec3 } | undefined {
  if (!Number.isFinite(radius) || radius <= 0 || !center.every(Number.isFinite)) return undefined;
  const ocx = origin[0] - center[0], ocy = origin[1] - center[1], ocz = origin[2] - center[2];
  const c = ocx * ocx + ocy * ocy + ocz * ocz - radius * radius;
  if (c <= 0) {
    const len = Math.hypot(ocx, ocy, ocz);
    const normal: AuraVec3 = len > 1e-9 ? [ocx / len, ocy / len, ocz / len] : [-dir[0], -dir[1], -dir[2]];
    return { distance: 0, normal };
  }
  const b = ocx * dir[0] + ocy * dir[1] + ocz * dir[2];
  const disc = b * b - c;
  if (disc < 0) return undefined;
  const t = -b - Math.sqrt(disc);
  if (t < 0 || t > maxDist) return undefined;
  const hx = origin[0] + dir[0] * t - center[0];
  const hy = origin[1] + dir[1] * t - center[1];
  const hz = origin[2] + dir[2] * t - center[2];
  const invR = 1 / radius;
  return { distance: t, normal: [hx * invR, hy * invR, hz * invR] };
}

function intersectOBB(
  origin: AuraVec3,
  dir: AuraVec3,
  maxDist: number,
  target: XRHandOBBTarget,
): { distance: number; normal: AuraVec3 } | undefined {
  const { center, halfExtents, axes, matrix } = target;
  if (!center.every(Number.isFinite) || !halfExtents.every((v) => Number.isFinite(v) && v >= 0)) return undefined;
  let ax0: AuraVec3, ax1: AuraVec3, ax2: AuraVec3;
  let c: AuraVec3 = center;
  if (matrix && matrix.length === 16) {
    const norm = (x: number, y: number, z: number): AuraVec3 => {
      const l = Math.hypot(x, y, z) || 1;
      return [x / l, y / l, z / l];
    };
    ax0 = norm(matrix[0]!, matrix[1]!, matrix[2]!);
    ax1 = norm(matrix[4]!, matrix[5]!, matrix[6]!);
    ax2 = norm(matrix[8]!, matrix[9]!, matrix[10]!);
    c = [
      matrix[0]! * center[0] + matrix[4]! * center[1] + matrix[8]! * center[2] + matrix[12]!,
      matrix[1]! * center[0] + matrix[5]! * center[1] + matrix[9]! * center[2] + matrix[13]!,
      matrix[2]! * center[0] + matrix[6]! * center[1] + matrix[10]! * center[2] + matrix[14]!,
    ];
  } else if (axes) {
    ax0 = axes[0]; ax1 = axes[1]; ax2 = axes[2];
  } else {
    ax0 = [1, 0, 0]; ax1 = [0, 1, 0]; ax2 = [0, 0, 1];
  }
  const basis = [ax0, ax1, ax2] as const;
  const px = c[0] - origin[0], py = c[1] - origin[1], pz = c[2] - origin[2];
  let near = 0, far = maxDist;
  let hitAxis = 0, hitSign = -1;
  for (let i = 0; i < 3; i++) {
    const axis = basis[i]!;
    const e = axis[0] * px + axis[1] * py + axis[2] * pz;
    const f = axis[0] * dir[0] + axis[1] * dir[1] + axis[2] * dir[2];
    const h = halfExtents[i]!;
    if (Math.abs(f) < 1e-10) {
      if (-e - h > 0 || -e + h < 0) return undefined;
      continue;
    }
    let t1 = (e - h) / f;
    let t2 = (e + h) / f;
    let sign = -1;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; sign = 1; }
    if (t1 > near) { near = t1; hitAxis = i; hitSign = sign; }
    if (t2 < far) far = t2;
    if (near > far) return undefined;
  }
  const n = basis[hitAxis]!;
  return { distance: near, normal: [n[0] * hitSign, n[1] * hitSign, n[2] * hitSign] };
}

function transformPoint(positions: ArrayLike<number>, vi: number, m: readonly number[] | undefined): [number, number, number] {
  const x = positions[vi * 3]!, y = positions[vi * 3 + 1]!, z = positions[vi * 3 + 2]!;
  if (!m || m.length !== 16) return [x, y, z];
  return [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
  ];
}

function intersectMesh(
  origin: AuraVec3,
  dir: AuraVec3,
  maxDist: number,
  target: XRHandMeshTarget,
): { distance: number; normal: AuraVec3; faceIndex: number } | undefined {
  if (target.bounds && intersectAABB(origin, dir, maxDist, target.bounds.min, target.bounds.max) === undefined) {
    return undefined;
  }
  const { positions, indices, matrix } = target;
  const doubleSided = target.doubleSided ?? true;
  const triCount = indices ? Math.floor(indices.length / 3) : Math.floor(positions.length / 9);
  let bestT = maxDist;
  let bestFace = -1;
  let bestNormal: AuraVec3 = [0, 0, 1];

  for (let f = 0; f < triCount; f++) {
    const i0 = indices ? indices[f * 3]! : f * 3;
    const i1 = indices ? indices[f * 3 + 1]! : f * 3 + 1;
    const i2 = indices ? indices[f * 3 + 2]! : f * 3 + 2;
    const v0 = transformPoint(positions, i0, matrix);
    const v1 = transformPoint(positions, i1, matrix);
    const v2 = transformPoint(positions, i2, matrix);

    // Möller-Trumbore ray-triangle intersection
    const e1x = v1[0] - v0[0], e1y = v1[1] - v0[1], e1z = v1[2] - v0[2];
    const e2x = v2[0] - v0[0], e2y = v2[1] - v0[1], e2z = v2[2] - v0[2];
    const hx = dir[1] * e2z - dir[2] * e2y;
    const hy = dir[2] * e2x - dir[0] * e2z;
    const hz = dir[0] * e2y - dir[1] * e2x;
    const a = e1x * hx + e1y * hy + e1z * hz;
    if (doubleSided ? Math.abs(a) < 1e-10 : a < 1e-10) continue;
    const invA = 1 / a;
    const sx = origin[0] - v0[0], sy = origin[1] - v0[1], sz = origin[2] - v0[2];
    const u = invA * (sx * hx + sy * hy + sz * hz);
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y;
    const qy = sz * e1x - sx * e1z;
    const qz = sx * e1y - sy * e1x;
    const v = invA * (dir[0] * qx + dir[1] * qy + dir[2] * qz);
    if (v < 0 || u + v > 1) continue;
    const t = invA * (e2x * qx + e2y * qy + e2z * qz);
    if (t >= 0 && t <= bestT) {
      bestT = t;
      bestFace = f;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const nlen = Math.hypot(nx, ny, nz) || 1;
      const flip = a < 0 ? -1 : 1;
      bestNormal = [(nx / nlen) * flip, (ny / nlen) * flip, (nz / nlen) * flip];
    }
  }
  return bestFace >= 0 ? { distance: bestT, normal: bestNormal, faceIndex: bestFace } : undefined;
}

/**
 * Intersect a finite ray against AABB, sphere, OBB, or triangle-mesh XR hand pointer targets.
 * Returns the nearest hit along `[0, length]`.
 */
export function nearestHandHit(origin: AuraVec3, direction: AuraVec3, length: number, targets: readonly XRHandTarget[]): XRHandHit | undefined {
  if (!Number.isFinite(length) || length <= 0 || !origin.every(Number.isFinite) || !direction.every(Number.isFinite)) return undefined;
  const dirLen = Math.hypot(direction[0], direction[1], direction[2]);
  if (!(dirLen > 1e-10) || !Number.isFinite(dirLen)) return undefined;
  const dir: AuraVec3 = [direction[0] / dirLen, direction[1] / dirLen, direction[2] / dirLen];
  let hit: XRHandHit | undefined;

  for (const target of targets) {
    const cap = hit ? hit.distance : length;
    if (target.kind === "sphere") {
      const res = intersectSphere(origin, dir, cap, target.center, target.radius);
      if (!res || (hit && res.distance >= hit.distance)) continue;
      hit = {
        id: target.id,
        distance: res.distance,
        point: [origin[0] + dir[0] * res.distance, origin[1] + dir[1] * res.distance, origin[2] + dir[2] * res.distance],
        normal: res.normal,
      };
    } else if (target.kind === "obb") {
      const res = intersectOBB(origin, dir, cap, target);
      if (!res || (hit && res.distance >= hit.distance)) continue;
      hit = {
        id: target.id,
        distance: res.distance,
        point: [origin[0] + dir[0] * res.distance, origin[1] + dir[1] * res.distance, origin[2] + dir[2] * res.distance],
        normal: res.normal,
      };
    } else if (target.kind === "mesh") {
      const res = intersectMesh(origin, dir, cap, target);
      if (!res || (hit && res.distance >= hit.distance)) continue;
      hit = {
        id: target.id,
        distance: res.distance,
        point: [origin[0] + dir[0] * res.distance, origin[1] + dir[1] * res.distance, origin[2] + dir[2] * res.distance],
        normal: res.normal,
        faceIndex: res.faceIndex,
      };
    } else {
      const near = intersectAABB(origin, dir, cap, target.min, target.max);
      if (near === undefined || (hit && near >= hit.distance)) continue;
      hit = {
        id: target.id,
        distance: near,
        point: [origin[0] + dir[0] * near, origin[1] + dir[1] * near, origin[2] + dir[2] * near],
      };
    }
  }
  return hit;
}
