/** Shared kind table and owner id for the 6.4.2 declarative world handlers (split from compiler/v64WorldHandlers.ts). */


export const V64_OWNER = "prd10" as const;

export const V64_WORLD_NODE_KINDS = [
  "living-flock",
  "living-fireflies",
  "living-leaves",
  "living-understory",
  "living-crowd",
  "flowerMeadow",
  "neon-sign",
  "branchingLightning",
  "snowCover",
  "aeolianSurface",
  "pcg-biome-graph",
  "pcg"
] as const;

export type V64WorldNodeKind = (typeof V64_WORLD_NODE_KINDS)[number];
