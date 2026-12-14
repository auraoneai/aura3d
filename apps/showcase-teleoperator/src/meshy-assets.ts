// Meshy-6 PBR models for showcase-teleoperator. Each one is admitted in the repo-root aura.assets.json (hash, size, bounds,
// licence and commit evidence); the typed entries come from ./aura-assets.route.ts, which
// `aura3d assets typegen --route apps/showcase-teleoperator` regenerates from the `assets.<id>` references below.
import { assets } from "./aura-assets.route";

export const MESHY_ASSETS = {
  gdSfBrownstone: assets.gdSfBrownstone,
  gdSfOfficeTower: assets.gdSfOfficeTower,
  gdSfPyramid: assets.gdSfPyramid,
  gdSfVictorian: assets.gdSfVictorian,
} as const;
