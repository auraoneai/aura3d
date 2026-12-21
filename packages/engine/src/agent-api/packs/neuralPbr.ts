/**
 * Aura3D 6.4.2 — Public pure builder for Neural PBR Texture Compression (`AF-NTC`).
 *
 * Pure, zero top-level side-effect builder returning a standard `AuraMaterialSpec`
 * backed by the dual WebGPU `shader-f16` 6-tap WGSL decoder + WebGL2 GLSL ES 3.00
 * decoder and automatic KTX2/WebP fallback contract.
 */

import type {
  AuraAssetRef,
  AuraCustomMaterialSpec,
  AuraCustomUniformSpec,
  AuraMaterialSpec,
  AuraTextureRef
} from "../nodes/types.js";
import { assertPureCustomMaterialSpec } from "../sceneMathCore.js";
import {
  AFNTC_DECODER_GLSL,
  AFNTC_DECODER_GLSL_BODY,
  AFNTC_DECODER_WGSL,
  AFNTC_FOOTER_BYTES,
  AFNTC_HEADER_BYTES,
  AFNTC_MAGIC,
  AFNTC_MAX_ANISO,
  AFNTC_PBR_CHANNELS,
  AFNTC_SCALAR_CHANNELS,
  AFNTC_VERSION,
  AFNTC_VERTEX_GLSL,
  AFNTC_VERTEX_GLSL_BODY,
  AFNTC_VERTEX_WGSL,
  computeAfntcPsnr,
  computeBc7BaselineBytes,
  computeRawPbrBaselineBytes,
  createNeuralPbrShaderSpec,
  decodeAfntcBuffer,
  decodeAfntcHeader,
  detectWebGpuShaderF16,
  encodeAfntcBuffer,
  evaluateAfntcTexel,
  packAfntcGpuTextures,
  resolveAfntcRuntimePath,
  validateNeuralPbrOptions,
  verifyAfntcIntegrity,
  type AfntcAnisoGradient,
  type AfntcAssetRefLike,
  type AfntcChannelPsnr,
  type AfntcDecoderMode,
  type AfntcDeviceCapabilities,
  type AfntcEncodeInput,
  type AfntcEncodeOptions,
  type AfntcEncodeResult,
  type AfntcFallbackMaps,
  type AfntcGpuTexturePack,
  type AfntcHeader,
  type AfntcIntegrityResult,
  type AfntcPbrSample,
  type AfntcResolvedRuntimePlan,
  type AfntcShaderSpec,
  type AfntcUniformSpec,
  type AfntcUniformType,
  type AfntcWrapMode,
  type DecodedAfntcTexture,
  type NeuralPbrOptionsInput,
  type NormalizedNeuralPbrOptions
} from "@aura3d/rendering";

export {
  AFNTC_DECODER_GLSL,
  AFNTC_DECODER_GLSL_BODY,
  AFNTC_DECODER_WGSL,
  AFNTC_FOOTER_BYTES,
  AFNTC_HEADER_BYTES,
  AFNTC_MAGIC,
  AFNTC_MAX_ANISO,
  AFNTC_PBR_CHANNELS,
  AFNTC_SCALAR_CHANNELS,
  AFNTC_VERSION,
  AFNTC_VERTEX_GLSL,
  AFNTC_VERTEX_GLSL_BODY,
  AFNTC_VERTEX_WGSL,
  computeAfntcPsnr,
  computeBc7BaselineBytes,
  computeRawPbrBaselineBytes,
  createNeuralPbrShaderSpec,
  decodeAfntcBuffer,
  decodeAfntcHeader,
  detectWebGpuShaderF16,
  encodeAfntcBuffer,
  evaluateAfntcTexel,
  packAfntcGpuTextures,
  resolveAfntcRuntimePath,
  validateNeuralPbrOptions,
  verifyAfntcIntegrity
};

export type {
  AfntcAnisoGradient,
  AfntcAssetRefLike,
  AfntcChannelPsnr,
  AfntcDecoderMode,
  AfntcDeviceCapabilities,
  AfntcEncodeInput,
  AfntcEncodeOptions,
  AfntcEncodeResult,
  AfntcFallbackMaps,
  AfntcGpuTexturePack,
  AfntcHeader,
  AfntcIntegrityResult,
  AfntcPbrSample,
  AfntcResolvedRuntimePlan,
  AfntcShaderSpec,
  AfntcUniformSpec,
  AfntcUniformType,
  AfntcWrapMode,
  DecodedAfntcTexture,
  NeuralPbrOptionsInput,
  NormalizedNeuralPbrOptions
};

export interface AuraNeuralPbrFallbackOptions {
  readonly texture?: AuraTextureRef;
  readonly normal?: AuraTextureRef;
  readonly roughnessMap?: AuraTextureRef;
}

export interface AuraNeuralPbrOptions {
  /** `.afntc` compressed 5-channel PBR payload reference or URL. */
  readonly asset: AuraAssetRef | string;
  /** Automatic KTX2/WebP fallback PBR textures used when `shader-f16` is unavailable. */
  readonly fallback?: AuraNeuralPbrFallbackOptions;
  /** Anisotropic footprint conditioning ratio in [1, 16] (default 8). */
  readonly aniso?: number;
  /** UV tiling scale `[uScale, vScale]` of positive finite numbers (default `[1, 1]`). */
  readonly scale?: readonly [number, number];
}

function lowerAfntcShaderSpec(spec: AfntcShaderSpec, options: AuraNeuralPbrOptions): AuraMaterialSpec {
  const uniforms: Record<string, AuraCustomUniformSpec> = {};
  for (const [name, u] of Object.entries(spec.uniforms)) {
    uniforms[name] = {
      type: u.type,
      ...(u.value !== undefined ? { value: Array.isArray(u.value) ? [...u.value] : u.value } : {}),
      ...(u.colorSpace !== undefined ? { colorSpace: u.colorSpace } : {})
    } as AuraCustomUniformSpec;
  }

  const custom: AuraCustomMaterialSpec = {
    glsl: {
      vertex: spec.glsl.vertex,
      fragment: spec.glsl.fragment
    },
    wgsl: {
      vertex: spec.wgsl.vertex,
      fragment: spec.wgsl.fragment
    },
    uniforms
  };

  assertPureCustomMaterialSpec(custom, "material.neuralPBR");

  const fallback = options.fallback;
  return {
    kind: "custom",
    custom,
    textureAnisotropy: spec.metadata.aniso,
    ...(fallback?.texture !== undefined ? { texture: fallback.texture } : {}),
    ...(fallback?.normal !== undefined ? { normal: fallback.normal } : {}),
    ...(fallback?.roughnessMap !== undefined ? { roughnessMap: fallback.roughnessMap } : {}),
    userData: {
      neuralPbr: {
        format: spec.metadata.format,
        channels: spec.metadata.channels,
        scalarChannels: spec.metadata.scalarChannels,
        assetUrl: spec.metadata.assetUrl,
        ...(spec.metadata.assetId !== undefined ? { assetId: spec.metadata.assetId } : {}),
        ...(spec.metadata.assetSha256 !== undefined ? { assetSha256: spec.metadata.assetSha256 } : {}),
        aniso: spec.metadata.aniso,
        scale: spec.metadata.scale,
        hasFallback: spec.metadata.hasFallback,
        webgpuF16Plan: spec.metadata.webgpuF16Plan,
        fallbackPlan: spec.metadata.fallbackPlan
      }
    }
  };
}

/**
 * Pure builder for `material.neuralPBR(options)` (AF-NTC 5-channel PBR neural texture compression).
 * Validates `asset`, `aniso` (`[1, 16]`), and `scale` (`> 0`), throwing `RangeError` on invalid inputs.
 */
export function materialNeuralPbr(options: AuraNeuralPbrOptions): AuraMaterialSpec {
  const shaderSpec = createNeuralPbrShaderSpec(options);
  return lowerAfntcShaderSpec(shaderSpec, options);
}

/** Pure helper resolving the active runtime mode (`webgpu-shader-f16`, `ktx2-fallback`, `webp-fallback`, `webgl2-fp32-decoder`, or `cpu-reference`). */
export function resolveNeuralPbrRuntimePlan(
  options: AuraNeuralPbrOptions,
  capabilities: AfntcDeviceCapabilities
): AfntcResolvedRuntimePlan {
  return resolveAfntcRuntimePath(capabilities, options);
}
