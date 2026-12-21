import type { AuraSceneNode } from "./nodes/types.js";

/**
 * Lane-13 look-lowering slot (consumer: `lowerLookNode` in `sceneMath.ts`).
 *
 * Kept in a leaf module — no agent-api imports — because `lanes/prd13.ts`
 * installs the lowering at module scope and a cyclic import order can run
 * that lane body while `sceneMath.ts` is still mid-initialisation. Holding
 * the slot here keeps `setLookLowering` safe to call in any evaluation
 * order, as long as the caller imports this leaf directly (prd13 does).
 */
export type AuraLookLowering = (node: AuraSceneNode) => readonly AuraSceneNode[] | undefined;

let lookLowering: AuraLookLowering | undefined;

export function setLookLowering(lowering: AuraLookLowering | undefined): void {
  lookLowering = lowering;
}

export function getLookLowering(): AuraLookLowering | undefined {
  return lookLowering;
}

/**
 * Lane-10 scatter-lowering slot (same leaf rationale as the look slot): a `scatter` node (`world.scatter(...).node`,
 * world kits and `world.place*`) keeps its slot for the C-36 handler and is followed by the `instances.model` nodes
 * that draw its placements. Installed by `lanes/prd10.ts`; unset, scatter nodes lower to nothing.
 */
let scatterLowering: AuraLookLowering | undefined;

/**
 * Lane-10 sun lowering: a `biome` (scope "all") or `time-of-day` node keeps its slot and is followed by its sun as an
 * ordinary light node, so shadows, runtime handles and light diagnostics treat it like an authored one. `siblings` are
 * the nodes of the same list: a time of day owns the sun of a scene that also names a biome.
 */
export type AuraSunLowering = (node: AuraSceneNode, siblings: readonly AuraSceneNode[]) => readonly AuraSceneNode[] | undefined;
let sunLowering: AuraSunLowering | undefined;
export function setSunLowering(lowering: AuraSunLowering | undefined): void { sunLowering = lowering; }
export function getSunLowering(): AuraSunLowering | undefined { return sunLowering; }

export function setScatterLowering(lowering: AuraLookLowering | undefined): void {
  scatterLowering = lowering;
}

export function getScatterLowering(): AuraLookLowering | undefined {
  return scatterLowering;
}
