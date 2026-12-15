/**
 * @aura3d/rendering/contracts — frozen rebuild contract surface (PR 0a).
 * Registry-backed contracts are real (store + validate); generators are stubs.
 */

export * from "./core";
export * from "./frameGraph";
export * from "./program";
export * from "./materialLobes";
export * from "./blend";
export * from "./output";
export * from "./geometry";
export * from "./frameUniforms";
export * from "./environment";
export * from "./shadows";
export * from "./sampling";
export * from "./post";
export * from "./velocity";
export * from "./textureFormats";
export * from "./deform";
export * from "./particles";
export * from "./atmosphere";
export * from "./quality";
export * from "./device";
export * from "./rendererFactory";
export * from "./renderItem";
export * from "./renderSource";
export { beginRendererPrecompileRequest } from "../renderer/PrecompileRequest";
export { assertWarmupActive, waitForWarmup } from "../webgpu/NativePipelineWarmup";
export { outlineCutoutShaders } from "./shaders/OutlineCutout";
export { pixelSceneShaders } from "./shaders/PixelSceneOutput";
export { curveModifierShaders, type AuraCurvePass } from "./shaders/CurveModifier";
export { xrDepthVertex, xrDepthFragment } from "./shaders/XRDepth";
