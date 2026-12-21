// Aura3D 6.4.2 full public `effects` namespace.
// Keeps `effects.composite.ts` lean for internal engine callers (`looks.ts`, `prefabs/`, `game/runtime.ts`)
// so starter templates like `mini-game` do not pay for unused 6.4.2 shader packs.

import { effects as baseEffects } from "./effects.composite.js";
import type { AuraFogVolumeOptions } from "./effects.js";
import { lazyNamespace } from "../lazyNamespace.js";
import type { AuraNodeBuilder } from "./builder.js";
import type { AuraEffectNode } from "./types.js";
import { effectsFfxDenoise } from "../packs/upscalerAndDenoiser.js";
import { effectsVoxelReflections } from "../packs/nextGenLighting.js";
import { effectsDecal, effectsMeshPaint } from "../packs/gpuDecalsAndPaint.js";
import { effectsSeparableSSS } from "../packs/characterRealism.js";
import { effectsHeatHaze, effectsLensRain, effectsLightning, effectsTornado } from "../world/weatherSystems.js";
import { effectsUnderwater } from "../world/underwaterAndOcean.js";
import {
  effectsAudioReactive,
  effectsBokehDof,
  effectsCrtMonitor,
  effectsGpuParticles,
  effectsHalation,
  effectsLaser,
  effectsPixelVfx,
  effectsShockwave
} from "../packs/vfxNprTextPack.js";
import { effectsShatterReform } from "../world/destructionAndSdf.js";
import {
  effectsFogVolume,
  effectsVdbVolume,
  type AuraFroxelFogVolumeNodeBuilder,
  type AuraFroxelFogVolumeOptions
} from "../packs/volumetricMedia.js";
import { effectsWarpLines } from "../packs/frontierSystems.js";
import { effectsMetalDent, effectsSplinterBurst } from "../packs/directingPack.js";

function unifiedFogVolume(options: AuraFroxelFogVolumeOptions): AuraFroxelFogVolumeNodeBuilder;
function unifiedFogVolume(options?: AuraFogVolumeOptions): AuraNodeBuilder<AuraEffectNode>;
function unifiedFogVolume(
  options: AuraFogVolumeOptions | AuraFroxelFogVolumeOptions = {}
): AuraNodeBuilder<AuraEffectNode> | AuraFroxelFogVolumeNodeBuilder {
  if ("shape" in options && options.shape !== undefined) {
    return effectsFogVolume(options as AuraFroxelFogVolumeOptions);
  }
  return baseEffects.fogVolume(options as AuraFogVolumeOptions);
}

export const effects = /* @__PURE__ */ lazyNamespace(() => ({
  ...baseEffects,
  ffxDenoise: effectsFfxDenoise,
  voxelReflections: effectsVoxelReflections,
  decal: effectsDecal,
  meshPaint: effectsMeshPaint,
  separableSSS: effectsSeparableSSS,
  lensRain: effectsLensRain,
  lightning: effectsLightning,
  tornado: effectsTornado,
  heatHaze: effectsHeatHaze,
  underwater: effectsUnderwater,
  gpuParticles: effectsGpuParticles,
  audioReactive: effectsAudioReactive,
  laser: effectsLaser,
  shockwave: effectsShockwave,
  pixelVfx: effectsPixelVfx,
  crtMonitor: effectsCrtMonitor,
  bokehDof: effectsBokehDof,
  halation: effectsHalation,
  shatterReform: effectsShatterReform,
  vdbVolume: effectsVdbVolume,
  fogVolume: unifiedFogVolume,
  warpLines: effectsWarpLines,
  metalDent: effectsMetalDent,
  splinterBurst: effectsSplinterBurst
} as const));
