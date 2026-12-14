// Meshy-6 PBR models for showcase-drift-and-deliver-port. Each one is admitted in the repo-root aura.assets.json (hash, size, bounds,
// licence and commit evidence); the typed entries come from ./aura-assets.route.ts, which
// `aura3d assets typegen --route apps/showcase-drift-and-deliver-port` regenerates from the `assets.<id>` references below.
import { assets } from "./aura-assets.route";

export const MESHY_ASSETS = {
  gcCityTowerA: assets.gcCityTowerA,
  gcCityTowerB: assets.gcCityTowerB,
} as const;
