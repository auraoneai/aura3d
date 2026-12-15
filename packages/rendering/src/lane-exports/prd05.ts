/**
 * Side-effect-free exports and explicit registrar for rendering lane prd05
 * (compressed texture formats, LOD dither, look-dev debug views).
 */
import { resolveCompressedTextureFormatSlot } from "../contracts/textureFormats.js";
import { resolveCompressedTextureFormatReal } from "../webgl2/TextureFormats.js";
import { registerShaderChunk, registerShaderFeature } from "../contracts/program.js";
import { registerDepthVariantFeature } from "../contracts/shadows.js";
import {
  lodDitherParsChunk,
  lodDitherDiscardChunk,
  lodDitherFeature,
  lodDitherDepthFeature
} from "../shaders/lod-dither.glsl.js";
import {
  debugViewParsChunk,
  debugViewEndChunk,
  debugViewFeature
} from "../shaders/debug-view.glsl.js";

let registered = false;

export function registerPrd05RenderingLane(): void {
  if (registered) return;
  registered = true;

  const compressedSlot = resolveCompressedTextureFormatSlot();
  if (!compressedSlot.provided) compressedSlot.provide(resolveCompressedTextureFormatReal);

  registerShaderChunk(lodDitherParsChunk);
  registerShaderChunk(lodDitherDiscardChunk);
  registerShaderFeature(lodDitherFeature);
  registerDepthVariantFeature(lodDitherDepthFeature);

  registerShaderChunk(debugViewParsChunk);
  registerShaderChunk(debugViewEndChunk);
  registerShaderFeature(debugViewFeature);
}

export { probeCompressedTextureCapabilities, resolveCompressedTextureFormatReal } from "../webgl2/TextureFormats.js";
export { resolveCompressedTextureFormatSlot } from "../contracts/textureFormats.js";
export type { CompressedTextureCapabilities } from "../contracts/textureFormats.js";
