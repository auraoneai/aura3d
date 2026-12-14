// Meshy-6 PBR models for showcase-where-the-wind-wanders-port. Each one is admitted in the repo-root aura.assets.json (hash, size, bounds,
// licence and commit evidence); the typed entries come from ./aura-assets.route.ts, which
// `aura3d assets typegen --route apps/showcase-where-the-wind-wanders-port` regenerates from the `assets.<id>` references below.
import { assets } from "./aura-assets.route";

export const MESHY_ASSETS = {
  bkKite: assets.bkKite,
  bkPineTree: assets.bkPineTree,
} as const;
