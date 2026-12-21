// Provider-bound scene-kit lighting helper and facade.
// `prd02KitLighting` stays dependency-free from `sceneKitDiagnosticsCore` so `lanes/prd02.ts`
// does not pull prefabs, cities, effects, and scene kits into minimal apps.

export { createSceneKitsWithGames, makeSceneKitWithGames } from "./sceneKitsBuilder.js";
export { prd02KitLighting } from "./sceneKitLighting.js";
