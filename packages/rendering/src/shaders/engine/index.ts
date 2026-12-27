/**
 * GLSL sources for engine-side builders (`@aura3d/rendering/engine-shaders`). arch-gates glsl-location keeps
 * every `#version` template in a rendering `shaders/` directory; these engine builders import them here.
 */
export { SHADOW_VIEWER_WEBGL2_VS, shadowViewerWebGL2Fragment } from "./ShadowViewer.glsl";
export { wrapCutawayStandaloneGlsl, type CutawayGlslUniformType } from "./IsometricCutaway.glsl";
export {
  PT_COPY_FRAGMENT_GLSL_TEMPLATE,
  PT_FULLSCREEN_VERTEX_GLSL_TEMPLATE,
  PT_TRACE_FRAGMENT_GLSL_TEMPLATE,
  ptDenoiseMarkerGlsl
} from "./PathTrace.glsl";
/** WGSL Sobol sampler of the engine's WebGPU trace kernel (the GLSL one is already inside the WebGL2 template). */
export { PT_SOBOL_WGSL } from "../../pathtracing/sobolSampler";
