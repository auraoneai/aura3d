/**
 * GLSL sources for engine-side builders (`@aura3d/rendering/engine-shaders`). arch-gates glsl-location keeps
 * every `#version` template in a rendering `shaders/` directory; these engine builders import them here.
 */
export { SHADOW_VIEWER_WEBGL2_VS, shadowViewerWebGL2Fragment } from "./ShadowViewer.glsl";
export { SHADOW_ATLAS_FAIL_OPEN_GLSL } from "./ShadowAtlasFailOpen.glsl";
export { wrapCutawayStandaloneGlsl, type CutawayGlslUniformType } from "./IsometricCutaway.glsl";
