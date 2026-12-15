import { subVec3, type Bounds, type Vec3 } from "./Shape.js";
import type { TimeOfImpactHit } from "./TimeOfImpact.js";

// Internal (not re-exported from the package index): the swept-bounds half of `timeOfImpact`, shared with
// `PhysicsWorld`'s continuous-collision sweep so it can reuse each collider's bounds across pairs.

/**
 * `timeOfImpact` for bounds the caller already holds (unrotated shape bounds at the start pose, as `timeOfImpact`
 * builds them). `maxTime` and the velocities must already be validated. A world sweep over every collider pair reuses
 * each collider's bounds instead of rebuilding them per pair.
 */
export function sweptBoundsTimeOfImpact(
  boundsA: Bounds,
  velocityA: Vec3,
  boundsB: Bounds,
  velocityB: Vec3,
  maxTime: number
): TimeOfImpactHit | undefined {
  if (!hasFiniteBounds(boundsA) || !hasFiniteBounds(boundsB)) {
    return undefined;
  }
  const relativeVelocity = subVec3(velocityA, velocityB);
  let entryTime = 0;
  let exitTime = maxTime;
  let entryNormal: Vec3 = initialOverlapNormal(boundsA, boundsB);

  for (let axis = 0; axis < 3; axis += 1) {
    const velocity = relativeVelocity[axis]!;
    if (Math.abs(velocity) <= 1e-12) {
      if (boundsA.max[axis]! < boundsB.min[axis]! || boundsA.min[axis]! > boundsB.max[axis]!) {
        return undefined;
      }
      continue;
    }
    const movingPositive = velocity > 0;
    const axisEntry = movingPositive
      ? (boundsB.min[axis]! - boundsA.max[axis]!) / velocity
      : (boundsB.max[axis]! - boundsA.min[axis]!) / velocity;
    const axisExit = movingPositive
      ? (boundsB.max[axis]! - boundsA.min[axis]!) / velocity
      : (boundsB.min[axis]! - boundsA.max[axis]!) / velocity;
    if (axisEntry > entryTime) {
      entryTime = axisEntry;
      entryNormal = axisVector(axis, movingPositive ? 1 : -1);
    }
    exitTime = Math.min(exitTime, axisExit);
    if (entryTime > exitTime) {
      return undefined;
    }
  }

  if (entryTime < 0 || entryTime > maxTime) {
    return undefined;
  }
  return { time: entryTime, normal: entryNormal };
}

function hasFiniteBounds(bounds: Bounds): boolean {
  for (let axis = 0; axis < 3; axis += 1) {
    const low = bounds.min[axis]!, high = bounds.max[axis]!;
    if (!Number.isFinite(low) || Math.abs(low) >= Number.MAX_SAFE_INTEGER) return false;
    if (!Number.isFinite(high) || Math.abs(high) >= Number.MAX_SAFE_INTEGER) return false;
  }
  return true;
}

function initialOverlapNormal(
  a: Bounds,
  b: Bounds
): Vec3 {
  const centerA: Vec3 = [
    (a.min[0] + a.max[0]) * 0.5,
    (a.min[1] + a.max[1]) * 0.5,
    (a.min[2] + a.max[2]) * 0.5
  ];
  const centerB: Vec3 = [
    (b.min[0] + b.max[0]) * 0.5,
    (b.min[1] + b.max[1]) * 0.5,
    (b.min[2] + b.max[2]) * 0.5
  ];
  const delta = subVec3(centerB, centerA);
  let axis = 0;
  if (Math.abs(delta[1]) > Math.abs(delta[axis]!)) axis = 1;
  if (Math.abs(delta[2]) > Math.abs(delta[axis]!)) axis = 2;
  return axisVector(axis, delta[axis]! < 0 ? -1 : 1);
}

function axisVector(axis: number, direction: number): Vec3 {
  if (axis === 0) return [direction, 0, 0];
  if (axis === 1) return [0, direction, 0];
  return [0, 0, direction];
}
