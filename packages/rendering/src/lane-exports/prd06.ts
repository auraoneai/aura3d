/**
 * Side-effect-free exports and explicit registrar for rendering lane prd06
 * (C-18 skinning palette cache, GPU morph target texture, deform chunks & WGSL twins).
 */

import { defineContractSlot, type ContractSlot, type QrFlagName, type QrFlagValue, type QrFlags } from "../contracts/core.js";
import { registerShaderChunk } from "../contracts/program.js";
import { Texture } from "../Texture.js";
import type { SkinningPaletteTextureCacheLike } from "../SkinningPaletteTextureCache.js";
import { prd06FlagsOn, skinningPaletteCache } from "./prd06Palette.js";
import { buildMorphTargetTexture, type MorphTargetTextureResult } from "../resources/MorphTargetTexture.js";
import type { Geometry } from "../Geometry.js";
import type { MorphTargetDelta } from "../MorphTarget.js";
import type { MorphTextureLimits } from "../resources/MorphTargetTexture.js";
import type { RenderDevice } from "../RenderDevice.js";
import { A3D_PRD06_SKINNING_COMMON_GLSL } from "../shaders/deform/skinning.glsl.js";
import { A3D_PRD06_MORPH_TEXTURE_GLSL } from "../shaders/deform/morph.glsl.js";
import { A3D_PRD06_DEFORM_GLSL } from "../shaders/deform/deform.glsl.js";
import { registerPrd06WgslTwins } from "../shaders/deform/twins.js";
import { registerPrd06DeformDepthFeature } from "../shaders/deform/depthFeature.js";
import { registerPrd06DeformFeature } from "../shaders/deform/forwardFeature.js";
import { registerSkinnedBoundsProvider, withStockDepthRegistration } from "../contracts/shadows.js";
import { prd06SkinnedBounds } from "../renderer/SkinnedBounds.js";
import { registerPrd06DeformPaletteHooks } from "../program/StockRegistries.js";

export { prd06FlagsOn, prd06QrFlags, skinningPaletteCache } from "./prd06Palette.js";

/* ------------------------------------------- C-18 deformation resources */

class UncachedSkinningPalettes implements SkinningPaletteTextureCacheLike {
  acquire(_device: RenderDevice, _key: object, _jointCount: number): { readonly current: Texture; readonly previous: Texture } {
    throw new Error("PRD06_PENDING: skinning palette cache requires A3D_QR_ANIMATION");
  }
  upload(_key: object, _matrices: Float32Array): void {}
  swap(_key: object): void {}
  release(_key: object): void {}
  diagnostics(): { readonly textures: number; readonly bytes: number; readonly createdThisFrame: number } {
    return { textures: 0, bytes: 0, createdThisFrame: 0 };
  }
}

export interface DeformResources {
  readonly skinningPalettes: SkinningPaletteTextureCacheLike;
  buildMorphTargetTexture(
    geometry: Geometry,
    targets: readonly MorphTargetDelta[],
    limits: MorphTextureLimits,
    format?: "rgba16f" | "rgba32f"
  ): MorphTargetTextureResult;
}

export const deformResources: ContractSlot<DeformResources> = defineContractSlot<DeformResources>(
  "C-18",
  "prd06",
  "A3D_QR_ANIMATION",
  {
    skinningPalettes: new UncachedSkinningPalettes(),
    buildMorphTargetTexture: () => ({ fallback: "cpu", reason: "PRD06_PENDING" })
  }
);

const buildMorphTargetTextureProvided: DeformResources["buildMorphTargetTexture"] = (geometry, targets, limits, format) =>
  prd06FlagsOn("A3D_QR_ANIMATION_GPU_MORPH")
    ? buildMorphTargetTexture(geometry, targets, limits, format)
    : { fallback: "cpu", reason: "A3D_QR_ANIMATION_GPU_MORPH off" };

let registered = false;
let skinnedShadowsRegistered = false;

export function registerPrd06RenderingLane(): void {
  registerPrd06DeformPaletteHooks(skinningPaletteCache, prd06FlagsOn);
  if (!registered) {
    registered = true;
    if (!deformResources.provided) {
      deformResources.provide({
        skinningPalettes: skinningPaletteCache,
        buildMorphTargetTexture: buildMorphTargetTextureProvided
      });
    }

    registerPrd06DeformFeature(skinningPaletteCache, buildMorphTargetTextureProvided);

    registerShaderChunk({
      name: "a3d_prd06_skinning_common",
      owner: "prd06",
      glsl: A3D_PRD06_SKINNING_COMMON_GLSL,
      stage: "vertex",
      requires: ["a3d_prd06_morph_texture"]
    });
    registerShaderChunk({
      name: "a3d_prd06_morph_texture",
      owner: "prd06",
      glsl: A3D_PRD06_MORPH_TEXTURE_GLSL,
      stage: "vertex"
    });
    registerShaderChunk({
      name: "a3d_prd06_deform",
      owner: "prd06",
      glsl: A3D_PRD06_DEFORM_GLSL,
      stage: "vertex"
    });

    registerPrd06WgslTwins();
  }

  if (!skinnedShadowsRegistered && prd06FlagsOn("A3D_QR_ANIMATION_SKINNED_SHADOWS")) {
    skinnedShadowsRegistered = true;
    withStockDepthRegistration(() => registerPrd06DeformDepthFeature(skinningPaletteCache));
    registerSkinnedBoundsProvider(prd06SkinnedBounds);
  }
}

export {
  morphTargetBucket,
  MORPH_TARGET_COUNT_BUCKETS,
  type MorphTargetTextureResult,
  type MorphTextureLimits
} from "../resources/MorphTargetTexture.js";
export { applySkinningUniformsCached, bindBoneTexture, bindBoneTextureForSkinning, paletteKeyOf } from "../SkinningUniforms.js";
