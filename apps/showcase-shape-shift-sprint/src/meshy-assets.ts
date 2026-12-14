// Meshy-6 PBR models for showcase-shape-shift-sprint. Each one is admitted in the repo-root aura.assets.json (hash, size, bounds,
// licence and commit evidence); the typed entries come from ./aura-assets.route.ts, which
// `aura3d assets typegen --route apps/showcase-shape-shift-sprint` regenerates from the `assets.<id>` references below.
import { assets } from "./aura-assets.route";

export const MESHY_ASSETS = {
  sssConeBot: assets.sssConeBot,
  sssCubeBot: assets.sssCubeBot,
  sssGatePillar: assets.sssGatePillar,
  sssIslandCandyB: assets.sssIslandCandyB,
  sssMorphToken: assets.sssMorphToken,
  sssSphereBot: assets.sssSphereBot,
} as const;
