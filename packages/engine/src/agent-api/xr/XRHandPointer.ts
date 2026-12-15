import type { AuraVec3 } from "../nodes/types.js";

export interface XRHandTarget {
  readonly id: string;
  /** World-space bounds in metres. */
  readonly min: AuraVec3;
  readonly max: AuraVec3;
}

export interface XRHandHit {
  readonly id: string;
  readonly distance: number;
  readonly point: AuraVec3;
}

/** Intersect the finite ray with all three slabs of each target. Inside hits begin at zero. */
export function nearestHandHit(origin: AuraVec3, direction: AuraVec3, length: number, targets: readonly XRHandTarget[]): XRHandHit | undefined {
  if (!Number.isFinite(length) || length <= 0 || !origin.every(Number.isFinite) || !direction.every(Number.isFinite)) return undefined;
  const dirLen = Math.hypot(direction[0], direction[1], direction[2]);
  if (!(dirLen > 1e-10) || !Number.isFinite(dirLen)) return undefined;
  const dir: AuraVec3 = [direction[0] / dirLen, direction[1] / dirLen, direction[2] / dirLen];
  let hit: XRHandHit | undefined;
  for (const { id, min, max } of targets) {
    let near = 0, far = length;
    for (const axis of [0, 1, 2] as const) {
      const d = dir[axis], p = origin[axis];
      if (min[axis] > max[axis] || !Number.isFinite(min[axis]) || !Number.isFinite(max[axis])) { far = -1; break; }
      if (Math.abs(d) < 1e-10) {
        if (p < min[axis] || p > max[axis]) { far = -1; break; }
        continue;
      }
      const a = (min[axis] - p) / d, b = (max[axis] - p) / d;
      near = Math.max(near, Math.min(a, b));
      far = Math.min(far, Math.max(a, b));
      if (!(near <= far)) break;
    }
    if (!(near <= far) || (hit && near >= hit.distance)) continue;
    hit = { id, distance: near, point: [
      origin[0] + dir[0] * near, origin[1] + dir[1] * near, origin[2] + dir[2] * near
    ] };
  }
  return hit;
}
