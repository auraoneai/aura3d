import { Shape, validateFiniteVec3, type PhysicsShape, type Vec3 } from "./Shape.js";
import { sweptBoundsTimeOfImpact } from "./TimeOfImpactBounds.js";

export type TimeOfImpactHit = {
  /** Seconds from the start of the sweep. */
  readonly time: number;
  /** Contact normal pointing from shape A toward shape B. */
  readonly normal: Vec3;
};

/**
 * Computes the first overlap time for two linearly swept shape bounds.
 *
 * The query is conservative for non-box shapes because it sweeps their world
 * AABBs. Rotation and angular velocity are intentionally outside this query.
 */
export function timeOfImpact(
  shapeA: PhysicsShape,
  positionA: Vec3,
  velocityA: Vec3,
  shapeB: PhysicsShape,
  positionB: Vec3,
  velocityB: Vec3,
  maxTime: number
): TimeOfImpactHit | undefined {
  if (!Number.isFinite(maxTime) || maxTime < 0) {
    throw new Error("timeOfImpact maxTime must be finite and non-negative.");
  }
  validateFiniteVec3(velocityA, "timeOfImpact velocityA");
  validateFiniteVec3(velocityB, "timeOfImpact velocityB");
  return sweptBoundsTimeOfImpact(Shape.bounds(shapeA, positionA), velocityA, Shape.bounds(shapeB, positionB), velocityB, maxTime);
}

