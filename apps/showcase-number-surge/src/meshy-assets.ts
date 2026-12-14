// Meshy-6 PBR models for showcase-number-surge. Each one is admitted in the repo-root aura.assets.json (hash, size, bounds,
// licence and commit evidence); the typed entries come from ./aura-assets.route.ts, which
// `aura3d assets typegen --route apps/showcase-number-surge` regenerates from the `assets.<id>` references below.
import { assets } from "./aura-assets.route";

export const MESHY_ASSETS = {
  nsBossGolem: assets.nsBossGolem,
  nsGatePillar: assets.nsGatePillar,
  nsHeroDroid: assets.nsHeroDroid,
  nsRoadArch: assets.nsRoadArch,
  nsTowerCyan: assets.nsTowerCyan,
  nsTowerMagenta: assets.nsTowerMagenta,
  nsTowerStepped: assets.nsTowerStepped,
} as const;
