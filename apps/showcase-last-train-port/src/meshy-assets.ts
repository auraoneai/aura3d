// Meshy-6 PBR models for showcase-last-train-port. Each one is admitted in the repo-root aura.assets.json (hash, size, bounds,
// licence and commit evidence); the typed entries come from ./aura-assets.route.ts, which
// `aura3d assets typegen --route apps/showcase-last-train-port` regenerates from the `assets.<id>` references below.
import { assets } from "./aura-assets.route";

export const MESHY_ASSETS = {
  llHillBoulder: assets.llHillBoulder,
  llStoneViaduct: assets.llStoneViaduct,
  llTownhouseA: assets.llTownhouseA,
  llTownhouseB: assets.llTownhouseB,
} as const;
