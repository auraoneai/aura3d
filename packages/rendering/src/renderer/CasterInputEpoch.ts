/**
 * Caster input epoch: advanced whenever caller code may have run during a frame (caster shadow callbacks, forward draws
 * with their per-draw callbacks and shader-feature selects, a custom feature select in the contact proof). Per-frame
 * answers derived from caster inputs (DepthPass masked-depth contracts) are reused only within one epoch.
 * @internal
 */
let epoch = 0;

/** @internal */
export function casterInputEpoch(): number {
  return epoch;
}

/** @internal */
export function advanceCasterInputEpoch(): void {
  epoch += 1;
}
