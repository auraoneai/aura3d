// Meshy-6 PBR models for showcase-dot-dash-3d. Each one is admitted in the repo-root aura.assets.json (hash, size, bounds,
// licence and commit evidence); the typed entries come from ./aura-assets.route.ts, which
// `aura3d assets typegen --route apps/showcase-dot-dash-3d` regenerates from the `assets.<id>` references below.
import { assets } from "./aura-assets.route";

export const MESHY_ASSETS = {
  gcGemCache: assets.gcGemCache,
  gcHeroDrone: assets.gcHeroDrone,
  gcMicrochipTower: assets.gcMicrochipTower,
  gcSentryAmbusher: assets.gcSentryAmbusher,
  gcSentryDrifter: assets.gcSentryDrifter,
  gcSentryHunter: assets.gcSentryHunter,
  gcSentrySkittish: assets.gcSentrySkittish,
  gcServerRack: assets.gcServerRack,
  gcSurgeCore: assets.gcSurgeCore,
} as const;
