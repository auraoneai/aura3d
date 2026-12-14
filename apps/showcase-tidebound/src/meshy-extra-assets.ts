// Meshy-6 PBR models for showcase-tidebound. Each one is admitted in the repo-root aura.assets.json (hash, size, bounds,
// licence and commit evidence); the typed entries come from ./aura-assets.route.ts, which
// `aura3d assets typegen --route apps/showcase-tidebound` regenerates from the `assets.<id>` references below.
import { assets } from "./aura-assets.route.js";

export const MESHY_ASSETS = {
  tbMeshyBuoy: assets.tbMeshyBuoy,
  tbMeshyFishGlow: assets.tbMeshyFishGlow,
  tbMeshyFishSnapper: assets.tbMeshyFishSnapper,
  tbMeshyLagoonRock: assets.tbMeshyLagoonRock,
} as const;
