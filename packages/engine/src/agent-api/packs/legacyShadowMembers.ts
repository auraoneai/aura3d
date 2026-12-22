/**
 * The deprecated 6.4.2 members of the `shadows.vsm` / `shadows.atlas` / `shadows.rayTraced` builders (`uniformPack`,
 * `shaders`, `postPass`). The shadow is resolved in forward lighting now, so `postPass` copies the frame unchanged and
 * is registered disabled: a scene that still lists it neither darkens twice nor pays for a pass.
 */
import type { AuraCustomPostPass, AuraPostPassOrder } from "../../contracts/post.js";
import type { NormalizedRayTracedShadowOptions, NormalizedShadowAtlasBuddyOptions, NormalizedVirtualShadowMapOptions } from "@aura3d/rendering";
import { SHADOW_ATLAS_FAIL_OPEN_GLSL } from "@aura3d/rendering";
import { postEffectBuilders } from "../nodes/effects.post.js";

export interface AuraVsmUniformPack {
  readonly buffer: Float32Array;
  readonly uniforms: Readonly<Record<string, number | readonly number[]>>;
}

export interface AuraShadowAtlasUniformPack {
  readonly buffer: Float32Array;
  readonly uniforms: Readonly<Record<string, number | readonly number[]>>;
}

export interface AuraRayTracedShadowUniformPack {
  readonly buffer: Float32Array;
  readonly uniforms: Readonly<Record<string, number | readonly number[]>>;
}

export const SHADOW_COPY_PASS_GLSL = /* glsl */ `
void main() {
  outColor = texture(u_color, v_uv);
}
`;

export const SHADOW_COPY_PASS_WGSL = /* wgsl */ `
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  return textureSampleLevel(u_color, u_sampler, uv, 0.0);
}
`;

/** A disabled frame copy under the 6.4.2 pass name. */
export function shadowCopyPass(name: string, order: AuraPostPassOrder | undefined): AuraCustomPostPass {
  return postEffectBuilders.shaderPass({
    name,
    order: order ?? "before-tonemap",
    glsl: SHADOW_COPY_PASS_GLSL,
    wgsl: SHADOW_COPY_PASS_WGSL,
    inputs: ["color"],
    enabled: false
  });
}

export { SHADOW_ATLAS_FAIL_OPEN_GLSL };

export const SHADOW_ATLAS_FAIL_OPEN_WGSL = /* wgsl */ `
struct AtlasSlotUniforms { slotUv: vec4<f32>, atlasParams: vec4<f32>, };
@group(0) @binding(0) var<uniform> u_atlas: AtlasSlotUniforms;
@group(0) @binding(1) var u_shadowAtlas: texture_depth_2d;
@group(0) @binding(2) var u_shadowSampler: sampler_comparison;

fn sampleAtlasSlotFailOpen(uvd: vec3<f32>, slotUv: vec4<f32>) -> f32 {
  if (slotUv.z <= 0.0 || slotUv.w <= 0.0) { return 1.0; } // fail-open evicted light -> lit
  if (any(uvd.xy < vec2<f32>(0.0)) || any(uvd.xy > vec2<f32>(1.0)) || uvd.z > 1.0) { return 1.0; }
  let baseUv = slotUv.xy + clamp(uvd.xy, vec2<f32>(0.01), vec2<f32>(0.99)) * slotUv.zw;
  let r = u_atlas.atlasParams.x * u_atlas.atlasParams.y;
  let z = clamp(uvd.z, 0.0, 1.0);
  return 0.25 * (
    textureSampleCompareLevel(u_shadowAtlas, u_shadowSampler, baseUv + vec2<f32>(-r, -r), z) +
    textureSampleCompareLevel(u_shadowAtlas, u_shadowSampler, baseUv + vec2<f32>( r, -r), z) +
    textureSampleCompareLevel(u_shadowAtlas, u_shadowSampler, baseUv + vec2<f32>(-r,  r), z) +
    textureSampleCompareLevel(u_shadowAtlas, u_shadowSampler, baseUv + vec2<f32>( r,  r), z)
  );
}
@fragment fn fs_atlas_shadow(@location(0) uvd: vec3<f32>) -> @location(0) vec4<f32> {
  let v = sampleAtlasSlotFailOpen(uvd, u_atlas.slotUv);
  return vec4<f32>(v, v, v, 1.0);
}
`;

export function buildVsmShadowUniforms(
  config: NormalizedVirtualShadowMapOptions,
  sunDirection: readonly [number, number, number],
  intensity: number
): AuraVsmUniformPack {
  const clipParams = [config.levels, config.pagesPerAxis, config.level0ExtentMeters, config.levelScaleFactor] as const;
  const biasParams = [config.bias, config.normalBias, config.pcfRadius, intensity] as const;
  const sunParams = [sunDirection[0], sunDirection[1], sunDirection[2], config.poolPagesPerAxis] as const;
  const buffer = new Float32Array([...clipParams, ...biasParams, ...sunParams, config.poolResolution, config.maxPhysicalPages, config.pageTexels, config.sunAngleEpsilon]);
  return {
    buffer,
    uniforms: {
      u_vsmClipParams: [...clipParams],
      u_vsmBiasParams: [...biasParams],
      u_vsmSunDir: [...sunParams]
    }
  };
}

export function buildShadowAtlasUniforms(
  config: NormalizedShadowAtlasBuddyOptions,
  softPcfRadius: number,
  maxLocalLights: number
): AuraShadowAtlasUniformPack {
  const atlasParams = [config.atlasSize, config.minTileSize, config.maxTileSize, 1 / config.atlasSize] as const;
  const policyParams = [config.holdFrames, config.hysteresisMargin, softPcfRadius, maxLocalLights] as const;
  const buffer = new Float32Array([...atlasParams, ...policyParams]);
  return {
    buffer,
    uniforms: {
      u_atlasParams: [1 / config.atlasSize, softPcfRadius],
      u_atlasConfig: [...atlasParams],
      u_atlasPolicy: [...policyParams]
    }
  };
}

export function buildRayTracedShadowUniforms(
  config: NormalizedRayTracedShadowOptions,
  sunDirection: readonly [number, number, number],
  intensity: number
): AuraRayTracedShadowUniformPack {
  const edgeParams = [config.edgeThreshold, config.edgeLow, config.edgeHigh, config.svgfAlpha] as const;
  const rayParams = [config.normalBias, config.maxRayDistance, config.sunAngularRadius, intensity] as const;
  const sunParams = [sunDirection[0], sunDirection[1], sunDirection[2], config.depthRejectThreshold] as const;
  const buffer = new Float32Array([...edgeParams, ...rayParams, ...sunParams, config.normalRejectDot, 0, 0, 0]);
  return {
    buffer,
    uniforms: {
      u_rtEdgeParams: [...edgeParams],
      u_rtRayParams: [...rayParams],
      u_rtSunDir: [...sunParams]
    }
  };
}
