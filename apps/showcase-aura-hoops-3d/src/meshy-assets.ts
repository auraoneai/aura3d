// Meshy-6 PBR models for showcase-aura-hoops-3d. Each one is admitted in the repo-root aura.assets.json (hash, size, bounds,
// licence and commit evidence); the typed entries come from ./aura-assets.route.ts, which
// `aura3d assets typegen --route apps/showcase-aura-hoops-3d` regenerates from the `assets.<id>` references below.
import { assets } from "./aura-assets.route";

export const MESHY_ASSETS = {
  hoopsScorerTable: assets.hoopsScorerTable,
  hoopsSpectatorA: assets.hoopsSpectatorA,
  hoopsSpectatorB: assets.hoopsSpectatorB,
} as const;
