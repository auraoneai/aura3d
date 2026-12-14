// Meshy-6 PBR models for showcase-polarity-orbs. Each one is admitted in the repo-root aura.assets.json (hash, size, bounds,
// licence and commit evidence); the typed entries come from ./aura-assets.route.ts, which
// `aura3d assets typegen --route apps/showcase-polarity-orbs` regenerates from the `assets.<id>` references below.
import { assets } from "./aura-assets.route";

export const MESHY_ASSETS = {
  poFluxArch: assets.poFluxArch,
  poHeroCore: assets.poHeroCore,
  poIslandCrystalA: assets.poIslandCrystalA,
  poIslandCrystalB: assets.poIslandCrystalB,
  poOrbBlue: assets.poOrbBlue,
  poOrbRed: assets.poOrbRed,
  poTeslaPylon: assets.poTeslaPylon,
} as const;
