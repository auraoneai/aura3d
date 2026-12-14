// Meshy-6 PBR models for showcase-heatsink-port. Each one is admitted in the repo-root aura.assets.json (hash, size, bounds,
// licence and commit evidence); the typed entries come from ./aura-assets.route.ts, which
// `aura3d assets typegen --route apps/showcase-heatsink-port` regenerates from the `assets.<id>` references below.
import { assets } from "./aura-assets.route";

export const MESHY_ASSETS = {
  ioncCanyonArch: assets.ioncCanyonArch,
  ioncCrystalSpire: assets.ioncCrystalSpire,
  ioncHoloBeacon: assets.ioncHoloBeacon,
  ioncMesaRock: assets.ioncMesaRock,
  ioncReactorTower: assets.ioncReactorTower,
  ioncShieldGate: assets.ioncShieldGate,
} as const;
