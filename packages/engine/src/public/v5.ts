/**
 * Staged versioned entry with entry-scoped, opt-in physics. Call
 * `await preloadPhysics()` before synchronous physics-backed construction.
 *
 * The source entry exposes the 4.x root's named runtime values and explicit
 * type exports, but packed compatibility has not been established. Use
 * `@aura3d/engine/v5/game` for the full game runtime.
 */
import "../lanes/index.js";
import { createAuraApp } from "./v5-context.js";
import { defineStageWithApp } from "./defineStageCore.js";
import { defineModelViewerWithApp } from "./defineModelViewerCore.js";
import type { StageOptions } from "./defineStage.js";
import type { ModelViewerOptions } from "./defineModelViewer.js";

export * from "../agent-api/isolated-index.js";
export { createAuraApp, createGameApp, game, games, physics, preloadPhysics, sceneKits } from "./v5-context.js";
export { createGame } from "./v5-internal.js";
export { rippleMaterial, skyDomeMaterial } from "../agent-api/materials/reflectionSky.js";
// The root's namespace modules: the lazy namespaces of the barrel above lose their loaders and world builders in a bundle.
export * as environments from "./shims/environmentsPublic.js";
export * as geometry from "./shims/geometryPublic.js";
// 6.4.2 top-level leaf namespaces: the same leaf modules the root re-exports, so both entries share identity.
export { splats } from "../agent-api/packs/splats.js";
export { lod } from "../agent-api/nodes/lod.js";
export { text } from "../agent-api/nodes/textGpu.js";
export { time } from "../agent-api/nodes/timeNamespace.js";
export { audio } from "../agent-api/nodes/audioNamespace.js";
export { ai } from "../agent-api/nodes/gameAiPack.js";
export { net } from "../agent-api/nodes/multiplayerPack.js";
export { studio } from "../agent-api/studio/ViewportStudio.js";
// Label burn-in for captures (includeLabels): the same leaf module the root re-exports.
export { drawLabelBurnIn, labelBurnInInstructions } from "../agent-api/LabelBurnIn.js";
export type { AuraFrameCaptureLabels, LabelBurnInInstruction } from "../agent-api/LabelBurnIn.js";
export type { AuraFrameCaptureDisplay, AuraFrameCaptureOptions, AuraScreenshotOptions } from "../agent-api/nodes/types.js";

// Bind both mounts to this entry's app factory. Importing the legacy mounts at
// runtime would eagerly initialize the physics backend before preloadPhysics().
export function defineStage(options: StageOptions) {
  return defineStageWithApp(createAuraApp, options);
}

export function defineModelViewer(options: ModelViewerOptions) {
  return defineModelViewerWithApp(createAuraApp, options);
}

/** Explicit scope of this staged entry relative to the current 4.x root. */
export const V5_ISOLATED_ENTRY_SCOPE = Object.freeze({
  status: "staged" as const,
  omittedRootExports: Object.freeze([] as const),
  omittedRootTypeExports: Object.freeze([] as const),
  compatibility: "Named legacy runtime values and explicit type exports are present in source; installed declarations and complete 4.x behavior remain unverified. Preload v5 physics and migrate full games to @aura3d/engine/v5/game." as const,
  migration: Object.freeze({
    physics: "Call await preloadPhysics() before constructing a physics-backed world or game; v5 owns a separate provider.",
    game: "Import createGame from @aura3d/engine/v5/game for the full game runtime; the v5 root reports a migration error.",
    types: "Legacy root type names are present in source; verify the staged or installed declarations before migrating type imports."
  } as const)
});
/** @deprecated Import ShadowView from @aura3d/engine/renderer. */
export type { ShadowView } from "./renderer.js";
/** @deprecated Import ShadowViewMap from @aura3d/engine/renderer. */
export type { ShadowViewMap } from "./renderer.js";
/** @deprecated Import MaterialBindings from @aura3d/engine/renderer. */
export type { MaterialBindings } from "./renderer.js";
/** @deprecated Import NativeImageParser from @aura3d/engine/renderer. */
export type { NativeImageParser } from "./renderer.js";
