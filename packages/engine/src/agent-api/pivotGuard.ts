import type { AuraVec3 } from "./nodes/types.js";
export { assertValidPivotTree, assertLegacyPivotHierarchySupported } from "./pivotTreeGuard.js";

/** Validate untyped scene input before it reaches a matrix or runtime state. */
export function assertValidPivot(value: unknown): asserts value is AuraVec3 | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length !== 3 ||
      !(0 in value && 1 in value && 2 in value) ||
      typeof value[0] !== "number" || !Number.isFinite(value[0]) ||
      typeof value[1] !== "number" || !Number.isFinite(value[1]) ||
      typeof value[2] !== "number" || !Number.isFinite(value[2])) {
    throw new RangeError("PIVOT_INVALID: pivot must be a finite vec3.");
  }
}

/** Call after validating an externally supplied pivot. */
export function hasNonzeroPivot(pivot: AuraVec3 | undefined): boolean {
  return pivot !== undefined && (pivot[0] !== 0 || pivot[1] !== 0 || pivot[2] !== 0);
}

