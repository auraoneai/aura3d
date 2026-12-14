// Meshy-6 PBR models for showcase-roadster-hours-port. Each one is admitted in the repo-root aura.assets.json (hash, size, bounds,
// licence and commit evidence); the typed entries come from ./aura-assets.route.ts, which
// `aura3d assets typegen --route apps/showcase-roadster-hours-port` regenerates from the `assets.<id>` references below.
import { assets } from "./aura-assets.route";

export const MESHY_ASSETS = {
  swLighthouse: assets.swLighthouse,
  swRelayArch: assets.swRelayArch,
  swSeaStack: assets.swSeaStack,
  swWindTurbine: assets.swWindTurbine,
} as const;
