// Meshy-6 PBR models for showcase-beat-hopper. Each one is admitted in the repo-root aura.assets.json (hash, size, bounds,
// licence and commit evidence); the typed entries come from ./aura-assets.route.ts, which
// `aura3d assets typegen --route apps/showcase-beat-hopper` regenerates from the `assets.<id>` references below.
import { assets } from "./aura-assets.route";

export const MESHY_ASSETS = {
  bhFloatingPrism: assets.bhFloatingPrism,
  bhLightTrussArch: assets.bhLightTrussArch,
  bhNeonTowerA: assets.bhNeonTowerA,
  bhNeonTowerB: assets.bhNeonTowerB,
  bhSpeakerHurdle: assets.bhSpeakerHurdle,
} as const;
