/**
 * Side-effect-free exports and explicit registrar for rendering lane prd08
 * (camera fade shader chunks, feature, and TAA offset contributor).
 */
import { registerShaderChunk, registerShaderFeature } from "../contracts/program";
import { certifyEmptyStockContributor, registerFrameContributor } from "../contracts/frameGraph";
import {
  cameraFadeParsChunk,
  cameraFadeDiscardChunk,
  cameraFadeFeature,
  createCameraFadeOffsetContributor
} from "../shaders/camera-fade.glsl.js";

let registered = false;

export function registerPrd08RenderingLane(): void {
  if (registered) return;
  registered = true;

  registerShaderChunk(cameraFadeParsChunk);
  registerShaderChunk(cameraFadeDiscardChunk);
  registerShaderFeature(cameraFadeFeature);
  registerFrameContributor(certifyEmptyStockContributor(createCameraFadeOffsetContributor()));
}
