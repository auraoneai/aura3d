/**
 * World builders and `cloneSkinned`, as the packaged render worker loads them. Only render.worker.ts imports this module:
 * a dynamic import of these files from code the page also bundles makes esbuild put them, and the renderer behind them, in
 * the page's startup chunks.
 */
import { provideWorkerSceneModules } from "./workerSceneRegistry.js";

const vegetation = () => import("../world/vegetation.js");
const trails = () => import("../world/trails.js");
const weather = () => import("../world/weatherSystems.js");

export function installWorkerSceneModules(): void {
  provideWorkerSceneModules({
    records: {
      "interactive-grass": async () => { const m = await vegetation(); return { get: m.interactiveGrassRecordFor, build: m.worldInteractiveGrass }; },
      groundTrail: async () => { const m = await trails(); return { get: m.groundTrailRecordFor, build: m.worldGroundTrail }; },
      paintSurface: async () => { const m = await trails(); return { get: m.paintSurfaceRecordFor, build: m.worldPaintSurface }; },
      tireTrails: async () => { const m = await trails(); return { get: m.tireTrailsRecordFor, build: m.effectsTireTrails }; },
      volumetricTornado: async () => { const m = await weather(); return { get: m.tornadoRecordFor, build: m.effectsTornado }; },
      occludedRain: async () => { const m = await weather(); return { get: m.occludedRainRecordFor, build: m.weatherRainOccluded }; },
      "living-tree": async () => { const m = await import("../world/livingWorlds.js"); return { get: m.livingTreeRecordFor, build: m.worldLivingTree }; }
    },
    cloneSkinned: async () => (await import("../characters/clone.js")).cloneSkinned
  });
}
