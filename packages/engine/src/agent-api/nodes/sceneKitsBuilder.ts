// Provider-bound scene-kit namespace builder. Kept separate from `prd02KitLighting`
// in `sceneKitsCore.ts` so `lanes/prd02.ts` does not retain scene kits & prefabs.

import type { AuraAssetRef, AuraEffectNode, AuraInteractionNode, AuraLabelNode, AuraLightNode, AuraSceneKit, AuraSceneKitCustomizeOptions, AuraSceneKitDiagnostics, AuraSceneKitId } from "./types.js";
import { buildSceneKitWithGames, createSceneKitPerformanceDiagnostics, type SceneKitGames } from "../sceneKitDiagnosticsCore.js";
import { scene } from "./scene.js";
import { timeline } from "./timeline.js";
import { lazyNamespace } from "../lazyNamespace.js";
import { prd02KitLighting } from "./sceneKitLighting.js";

/** Bind all kit builds, including customization, to one entry's games factory. */
export function createSceneKitsWithGames(games: SceneKitGames) {
  return lazyNamespace(() => ({
    physicsPlayground: (options: AuraSceneKitCustomizeOptions = {}): AuraSceneKit => makeSceneKitWithGames(games, "physicsPlayground", options),
    particleFountain: (options: AuraSceneKitCustomizeOptions = {}): AuraSceneKit => makeSceneKitWithGames(games, "particleFountain", options),
    solarSystem: (options: AuraSceneKitCustomizeOptions = {}): AuraSceneKit => makeSceneKitWithGames(games, "solarSystem", options),
    neonTunnel: (options: AuraSceneKitCustomizeOptions = {}): AuraSceneKit => makeSceneKitWithGames(games, "neonTunnel", options),
    dataViz: (options: AuraSceneKitCustomizeOptions = {}): AuraSceneKit => makeSceneKitWithGames(games, "dataViz", options),
    miniGolf: (options: AuraSceneKitCustomizeOptions = {}): AuraSceneKit => makeSceneKitWithGames(games, "miniGolf", options),
    materialLab: (options: AuraSceneKitCustomizeOptions = {}): AuraSceneKit => makeSceneKitWithGames(games, "materialLab", options),
    cityBlock: (options: AuraSceneKitCustomizeOptions = {}): AuraSceneKit => makeSceneKitWithGames(games, "cityBlock", options),
    humanoidWalk: (options: AuraSceneKitCustomizeOptions = {}): AuraSceneKit => makeSceneKitWithGames(games, "humanoidWalk", options),
    productViewer: (asset: AuraAssetRef<"model">, options: Omit<AuraSceneKitCustomizeOptions, "asset"> = {}): AuraSceneKit => makeSceneKitWithGames(games, "productViewer", { ...options, asset })
  } as const));
}

/** Build one kit using the games factory belonging to this entry. */
export function makeSceneKitWithGames(games: SceneKitGames, id: AuraSceneKitId, options: AuraSceneKitCustomizeOptions = {}): AuraSceneKit {
  const built = buildSceneKitWithGames(games, id, options);
  const kitNodes = prd02KitLighting(built.nodes);
  const lightNodes = built.nodes.filter((node): node is AuraLightNode => node.kind === "light");
  const effectNodes = built.nodes.filter((node): node is AuraEffectNode => node.kind === "effect");
  const interactionNodes = built.nodes.filter((node): node is AuraInteractionNode => node.kind === "interaction");
  const uiNodes = built.nodes.filter((node): node is AuraLabelNode => node.kind === "label" && node.label === "hud");
  const performanceDiagnostics = createSceneKitPerformanceDiagnostics(id, built.nodes);
  const diagnostics: AuraSceneKitDiagnostics = {
    kind: "aura-scene-kit-diagnostics",
    id,
    nodeCount: built.nodes.length,
    lightCount: lightNodes.length,
    effectCount: effectNodes.length,
    interactionCount: interactionNodes.length,
    uiCount: uiNodes.length,
    cameraMode: built.camera.mode,
    structuralScore: built.structuralScore,
    problems: built.problems ?? [],
    performance: performanceDiagnostics
  };
  const makeScene = () => scene().background(built.background).addMany(kitNodes).camera(built.camera).timeline(timeline.loop({ seconds: id === "solarSystem" ? 18 : 8 }));
  return {
    kind: "aura-scene-kit",
    id,
    nodes: kitNodes,
    camera: built.camera,
    lights: lightNodes,
    effects: effectNodes,
    interactions: interactionNodes,
    ui: uiNodes,
    diagnostics,
    evidence: built.evidence,
    acceptanceEvidence: built.evidence,
    scene: makeScene,
    toAppOptions: () => ({ scene: makeScene(), diagnostics: false }),
    customize: (next) => makeSceneKitWithGames(games, id, { ...options, ...next })
  };
}
