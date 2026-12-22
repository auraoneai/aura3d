// Which of a scene's biome and time-of-day nodes owns the sun: split from sceneMath.lookLowering.ts, which every app loads at startup.
import type { AuraSceneNode } from "./nodes/types.js";

const biomesUnderClock = new WeakSet<object>();

/** A time of day owns the sun of a scene that also names a biome. Call with a scene's root nodes before flattening them (nodes flatten one at a time). */
export function noteSceneSunOwner(nodes: readonly AuraSceneNode[]): void {
  const kindOf = (node: AuraSceneNode): string => (node as { readonly kind: string }).kind;
  const clock = nodes.some((node) => kindOf(node) === "time-of-day");
  for (const node of nodes) if (kindOf(node) === "biome") { if (clock) biomesUnderClock.add(node); else biomesUnderClock.delete(node); }
}

export function biomeSunIsClockOwned(node: AuraSceneNode): boolean { return biomesUnderClock.has(node); }
