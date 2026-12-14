import type { AuraLineNode } from "./nodes/types.js";

/** Pairs of entries in the vertex or index stream, in draw order. */
export function lineSegmentPairs(mode: AuraLineNode["line"], count: number): readonly (readonly [number, number])[] {
  const pairs: [number, number][] = [];
  const step = mode === "segments" ? 2 : 1;
  for (let i = 0; i + 1 < count; i += step) pairs.push([i, i + 1]);
  if (mode === "loop" && count > 2) pairs.push([count - 1, 0]);
  return pairs;
}
