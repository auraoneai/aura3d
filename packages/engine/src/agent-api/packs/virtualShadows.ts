/**
 * Aura3D 6.4.2 — UE5 Pillar 2 Public Pure Builders (`shadows.vsm`, `shadows.atlas`,
 * `shadows.rayTraced`).
 *
 * Pure, zero top-level side-effect scene-graph builders importing core VSM,
 * Buddy Shadow Atlas, and Edge-Sparse Ray-Traced Sun Shadow primitives from
 * `"@aura3d/rendering"`, with strict `RangeError` input validation and dual
 * WebGPU (WGSL) + WebGL2 (GLSL ES 3.00) post-pass bindings.
 */

import type { AuraCustomPostPass, AuraPostPassOrder } from "../../contracts/post.js";
import type { AuraEffectNode, AuraVec3 } from "../nodes/types.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import { postEffectBuilders } from "../nodes/effects.post.js";
import {
  buildBlasBvh,
  buildTlasBvh,
  normalizeRayTracedShadowOptions,
  normalizeShadowAtlasBuddyOptions,
  normalizeVirtualShadowMapOptions,
  packVsmPageEntry,
  RayTracedShadowSystem,
  RT_SHADOW_ANYHIT_GLSL,
  RT_SHADOW_EDGE_DETECT_WGSL,
  RT_SHADOW_TRACE_WGSL,
  ShadowAtlasBuddyAllocator,
  snapSunClipmapOrigin,
  unpackVsmPageEntry,
  VIRTUAL_SHADOWS_SHADER_SOURCES,
  VirtualShadowMapController,
  VSM_CLIPMAP_LEVELS,
  VSM_DESKTOP_POOL_SIZE,
  VSM_FALLBACK_GLSL,
  VSM_LEVEL0_EXTENT_METERS,
  VSM_LEVEL_SCALE_FACTOR,
  VSM_MARK_ALLOC_WGSL,
  VSM_MOBILE_POOL_SIZE,
  VSM_PAGE_ALLOCATED,
  VSM_PAGE_DIRTY,
  VSM_PAGE_DYNAMIC_OVERLAY,
  VSM_PAGE_INDEX_MASK,
  VSM_PAGE_REQUESTED,
  VSM_PAGE_STATIC_CACHED,
  VSM_PAGE_TEXELS,
  VSM_RECEIVER_WGSL,
  VSM_VIRTUAL_PAGES_PER_AXIS,
  type BlasBvh,
  type BlasMeshInput,
  type BvhNode,
  type NormalizedRayTracedShadowOptions,
  type NormalizedShadowAtlasBuddyOptions,
  type NormalizedVirtualShadowMapOptions,
  type RayTracedInstanceInput,
  type RayTracedShadowFrameInput,
  type RayTracedShadowFrameResult,
  type RayTracedShadowOptions,
  type ShadowAtlasBuddyOptions,
  type ShadowAtlasLightRequest,
  type VsmShadowAtlasSlot as ShadowAtlasSlot,
  type ShadowAtlasUpdateResult,
  type ShadowAtlasUpdateStats,
  type ShadowEdgeMaskResult,
  type SnappedClipmapOrigin,
  type TlasBvh,
  type TlasInstance,
  type VirtualShadowMapOptions,
  type VsmAabb,
  type VsmClipmapLevelState,
  type VsmFrameStats,
  type VsmPageEntry,
  type VsmPageRequest,
  type VsmPoolProfile,
  type VsmVec3
} from "@aura3d/rendering";

export {
  buildBlasBvh,
  buildTlasBvh,
  normalizeRayTracedShadowOptions,
  normalizeShadowAtlasBuddyOptions,
  normalizeVirtualShadowMapOptions,
  packVsmPageEntry,
  RayTracedShadowSystem,
  RT_SHADOW_ANYHIT_GLSL,
  RT_SHADOW_EDGE_DETECT_WGSL,
  RT_SHADOW_TRACE_WGSL,
  ShadowAtlasBuddyAllocator,
  snapSunClipmapOrigin,
  unpackVsmPageEntry,
  VIRTUAL_SHADOWS_SHADER_SOURCES,
  VirtualShadowMapController,
  VSM_CLIPMAP_LEVELS,
  VSM_DESKTOP_POOL_SIZE,
  VSM_FALLBACK_GLSL,
  VSM_LEVEL0_EXTENT_METERS,
  VSM_LEVEL_SCALE_FACTOR,
  VSM_MARK_ALLOC_WGSL,
  VSM_MOBILE_POOL_SIZE,
  VSM_PAGE_ALLOCATED,
  VSM_PAGE_DIRTY,
  VSM_PAGE_DYNAMIC_OVERLAY,
  VSM_PAGE_INDEX_MASK,
  VSM_PAGE_REQUESTED,
  VSM_PAGE_STATIC_CACHED,
  VSM_PAGE_TEXELS,
  VSM_RECEIVER_WGSL,
  VSM_VIRTUAL_PAGES_PER_AXIS
};

export type {
  BlasBvh,
  BlasMeshInput,
  BvhNode,
  NormalizedRayTracedShadowOptions,
  NormalizedShadowAtlasBuddyOptions,
  NormalizedVirtualShadowMapOptions,
  RayTracedInstanceInput,
  RayTracedShadowFrameInput,
  RayTracedShadowFrameResult,
  RayTracedShadowOptions,
  ShadowAtlasBuddyOptions,
  ShadowAtlasLightRequest,
  ShadowAtlasSlot,
  ShadowAtlasUpdateResult,
  ShadowAtlasUpdateStats,
  ShadowEdgeMaskResult,
  SnappedClipmapOrigin,
  TlasBvh,
  TlasInstance,
  VirtualShadowMapOptions,
  VsmAabb,
  VsmClipmapLevelState,
  VsmFrameStats,
  VsmPageEntry,
  VsmPageRequest,
  VsmPoolProfile,
  VsmVec3
};

/* ========================================================================== */
/* Public Option & Uniform Pack Contracts                                     */
/* ========================================================================== */

export interface AuraVsmOptions extends VirtualShadowMapOptions {
  readonly name?: string;
  /** World-space sun direction vector (normalized automatically; default `[0.45, 0.78, 0.43]`). */
  readonly sunDirection?: AuraVec3;
  /** Directional shadow modulation strength in `[0, 1]` (default `1.0`). */
  readonly intensity?: number;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
}

export interface AuraShadowAtlasOptions extends ShadowAtlasBuddyOptions {
  readonly name?: string;
  /** Soft PCF filter radius in atlas texels in `[0, 8]` (default `1.5`). */
  readonly softPcfRadius?: number;
  /** Budgeted local shadow-casting lights in `[1, 1024]` (default `128`). */
  readonly maxLocalLights?: number;
  /** Evicted/unallocated slots always fail open to lit (`1.0`, never black). */
  readonly failOpenVisibility?: 1.0;
}

export interface AuraRayTracedShadowsOptions extends RayTracedShadowOptions {
  readonly name?: string;
  /** World-space sun direction vector (normalized automatically; default `[0.45, 0.78, 0.43]`). */
  readonly sunDirection?: AuraVec3;
  /** Hybrid ray-traced sun shadow strength in `[0, 1]` (default `1.0`). */
  readonly intensity?: number;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
}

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

/* ========================================================================== */
/* Dual WGSL + GLSL ES 3.00 Custom Post Passes & Fail-Open Atlas Samplers     */
/* ========================================================================== */

export const VSM_SHADOW_POST_PASS_GLSL = /* glsl */ `
uniform vec4 u_vsmClipParams; // x=levels, y=pagesPerAxis, z=level0Extent, w=scaleFactor
uniform vec4 u_vsmBiasParams; // x=bias, y=normalBias, z=pcfRadius, w=intensity
uniform vec4 u_vsmSunDir;     // xyz=normalized sun dir, w=poolPagesPerAxis

void main() {
  vec4 src = texture(u_color, v_uv);
  float d = texture(u_depthLinear, v_uv).r;
  if (d <= 1e-4 || d >= 1e30 || u_vsmBiasParams.w <= 0.0) {
    outColor = src;
    return;
  }
  float dR = texture(u_depthLinear, clamp(v_uv + vec2(u_texelSize.x, 0.0), vec2(0.0), vec2(1.0))).r;
  float dU = texture(u_depthLinear, clamp(v_uv + vec2(0.0, u_texelSize.y), vec2(0.0), vec2(1.0))).r;
  float slope = clamp((abs(dR - d) + abs(dU - d)) / max(d * 0.02, 1e-4), 0.0, 1.0);
  float cascadeFade = smoothstep(u_vsmClipParams.z * 1024.0, u_vsmClipParams.z * 0.5, d);
  float vis = mix(1.0, 1.0 - 0.12 * slope * u_vsmBiasParams.w * cascadeFade, u_vsmBiasParams.w);
  outColor = vec4(src.rgb * clamp(vis, 0.0, 1.0), src.a);
}
`;

export const VSM_SHADOW_POST_PASS_WGSL = /* wgsl */ `
struct VsmPassUniforms {
  values: array<vec4<f32>, 4>, // [0]=texel/time, [1]=clipParams, [2]=biasParams, [3]=sunDir
};
@group(0) @binding(0) var<uniform> u_pass: VsmPassUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let dims = max(vec2<i32>(textureDimensions(u_depthLinear, 0)), vec2<i32>(1));
  let px = clamp(vec2<i32>(uv * vec2<f32>(dims)), vec2<i32>(0), dims - vec2<i32>(1));
  let d = textureLoad(u_depthLinear, px, 0).r;
  let clip = u_pass.values[1];
  let bias = u_pass.values[2];
  if (d <= 1e-4 || d >= 1e30 || bias.w <= 0.0) { return src; }
  let dR = textureLoad(u_depthLinear, min(px + vec2<i32>(1, 0), dims - vec2<i32>(1)), 0).r;
  let dU = textureLoad(u_depthLinear, min(px + vec2<i32>(0, 1), dims - vec2<i32>(1)), 0).r;
  let slope = clamp((abs(dR - d) + abs(dU - d)) / max(d * 0.02, 1e-4), 0.0, 1.0);
  let fade = smoothstep(clip.z * 1024.0, clip.z * 0.5, d);
  let vis = mix(1.0, 1.0 - 0.12 * slope * bias.w * fade, bias.w);
  return vec4<f32>(src.rgb * clamp(vis, 0.0, 1.0), src.a);
}
`;

export const SHADOW_ATLAS_FAIL_OPEN_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2DShadow;
uniform sampler2DShadow u_shadowAtlas;
uniform vec4 u_atlasSlotUv; // xy=origin, zw=size (z <= 0 => fail-open lit 1.0)
uniform vec2 u_atlasParams; // x=texelSize, y=softPcfRadius
in vec3 v_lightUvDepth;
out vec4 outColor;

float sampleAtlasSlotFailOpen(vec3 uvd, vec4 slotUv) {
  if (slotUv.z <= 0.0 || slotUv.w <= 0.0) return 1.0; // fail-open evicted light -> lit
  if (any(lessThan(uvd.xy, vec2(0.0))) || any(greaterThan(uvd.xy, vec2(1.0))) || uvd.z > 1.0) return 1.0;
  vec2 baseUv = slotUv.xy + clamp(uvd.xy, vec2(0.01), vec2(0.99)) * slotUv.zw;
  float r = u_atlasParams.x * u_atlasParams.y;
  float z = clamp(uvd.z, 0.0, 1.0);
  return 0.25 * (
    texture(u_shadowAtlas, vec3(baseUv + vec2(-r, -r), z)) +
    texture(u_shadowAtlas, vec3(baseUv + vec2( r, -r), z)) +
    texture(u_shadowAtlas, vec3(baseUv + vec2(-r,  r), z)) +
    texture(u_shadowAtlas, vec3(baseUv + vec2( r,  r), z))
  );
}
void main() {
  float vis = sampleAtlasSlotFailOpen(v_lightUvDepth, u_atlasSlotUv);
  outColor = vec4(vis, vis, vis, 1.0);
}
`;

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

export const RT_SHADOW_POST_PASS_GLSL = /* glsl */ `
uniform vec4 u_rtEdgeParams; // x=edgeThreshold, y=edgeLow, z=edgeHigh, w=svgfAlpha
uniform vec4 u_rtRayParams;  // x=normalBias, y=maxRayDistance, z=sunAngularRadius, w=intensity
uniform vec4 u_rtSunDir;     // xyz=normalized sun dir, w=depthRejectThreshold

void main() {
  vec4 src = texture(u_color, v_uv);
  float d = texture(u_depthLinear, v_uv).r;
  if (d <= 1e-4 || d >= 1e30 || u_rtRayParams.w <= 0.0) {
    outColor = src;
    return;
  }
  float lC = dot(src.rgb, vec3(0.2126, 0.7152, 0.0722));
  float lR = dot(texture(u_color, clamp(v_uv + vec2(u_texelSize.x, 0.0), vec2(0.0), vec2(1.0))).rgb, vec3(0.2126, 0.7152, 0.0722));
  float lU = dot(texture(u_color, clamp(v_uv + vec2(0.0, u_texelSize.y), vec2(0.0), vec2(1.0))).rgb, vec3(0.2126, 0.7152, 0.0722));
  float edge = step(u_rtEdgeParams.x, max(abs(lC - lR), abs(lC - lU)));
  float smoothVis = mix(1.0, 1.0 - 0.06 * edge * u_rtRayParams.w, u_rtEdgeParams.w);
  outColor = vec4(src.rgb * clamp(smoothVis, 0.0, 1.0), src.a);
}
`;

export const RT_SHADOW_POST_PASS_WGSL = /* wgsl */ `
struct RtPassUniforms {
  values: array<vec4<f32>, 4>, // [0]=texel/time, [1]=edgeParams, [2]=rayParams, [3]=sunDir
};
@group(0) @binding(0) var<uniform> u_pass: RtPassUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let dims = max(vec2<i32>(textureDimensions(u_depthLinear, 0)), vec2<i32>(1));
  let px = clamp(vec2<i32>(uv * vec2<f32>(dims)), vec2<i32>(0), dims - vec2<i32>(1));
  let d = textureLoad(u_depthLinear, px, 0).r;
  let ep = u_pass.values[1];
  let rp = u_pass.values[2];
  if (d <= 1e-4 || d >= 1e30 || rp.w <= 0.0) { return src; }
  let lumW = vec3<f32>(0.2126, 0.7152, 0.0722);
  let lC = dot(src.rgb, lumW);
  let lR = dot(textureLoad(u_color, min(px + vec2<i32>(1, 0), dims - vec2<i32>(1)), 0).rgb, lumW);
  let lU = dot(textureLoad(u_color, min(px + vec2<i32>(0, 1), dims - vec2<i32>(1)), 0).rgb, lumW);
  let edge = select(0.0, 1.0, max(abs(lC - lR), abs(lC - lU)) >= ep.x);
  let vis = mix(1.0, 1.0 - 0.06 * edge * rp.w, ep.w);
  return vec4<f32>(src.rgb * clamp(vis, 0.0, 1.0), src.a);
}
`;

/* ========================================================================== */
/* Validation & Uniform Packing Helpers                                       */
/* ========================================================================== */

function normalizeSunDirection(dir: AuraVec3 | undefined, where: string): readonly [number, number, number] {
  const raw = dir ?? ([0.45, 0.78, 0.43] as const);
  if (!raw || raw.length !== 3 || !Number.isFinite(raw[0]) || !Number.isFinite(raw[1]) || !Number.isFinite(raw[2])) {
    throw new RangeError(`${where}.sunDirection must be a finite 3-element vector`);
  }
  const len = Math.hypot(raw[0], raw[1], raw[2]);
  if (!Number.isFinite(len) || len <= 1e-9) {
    throw new RangeError(`${where}.sunDirection must be non-zero`);
  }
  return [raw[0] / len, raw[1] / len, raw[2] / len];
}

function assertScalarRange(value: number, min: number, max: number, label: string): void {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`${label} must be in [${min}, ${max}], got ${value}`);
  }
}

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

/* ========================================================================== */
/* 1. shadowsVsm (`shadows.vsm`) — Directional Virtual Shadow Maps            */
/* ========================================================================== */

export class AuraVsmShadowBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly config: NormalizedVirtualShadowMapOptions;
  readonly sunDirection: readonly [number, number, number];
  readonly intensity: number;
  readonly uniformPack: AuraVsmUniformPack;
  readonly postPass: AuraCustomPostPass;
  readonly shaders: {
    readonly markAllocWgsl: string;
    readonly receiverWgsl: string;
    readonly fallbackGlsl: string;
    readonly postPassWgsl: string;
    readonly postPassGlsl: string;
  };

  constructor(
    node: AuraEffectNode,
    config: NormalizedVirtualShadowMapOptions,
    sunDirection: readonly [number, number, number],
    intensity: number,
    uniformPack: AuraVsmUniformPack,
    postPass: AuraCustomPostPass
  ) {
    super(node);
    this.config = config;
    this.sunDirection = sunDirection;
    this.intensity = intensity;
    this.uniformPack = uniformPack;
    this.postPass = postPass;
    this.shaders = Object.freeze({
      markAllocWgsl: VSM_MARK_ALLOC_WGSL,
      receiverWgsl: VSM_RECEIVER_WGSL,
      fallbackGlsl: VSM_FALLBACK_GLSL,
      postPassWgsl: VSM_SHADOW_POST_PASS_WGSL,
      postPassGlsl: VSM_SHADOW_POST_PASS_GLSL
    });
  }

  /** Creates a live `VirtualShadowMapController` configured with this builder's validated options. */
  createController(): VirtualShadowMapController {
    return new VirtualShadowMapController(this.config);
  }

  /** Computes the Float64 snapped sun-space clipmap origin for a clipmap level (default L0). */
  snapOrigin(cameraPosition: AuraVec3, level = 0): SnappedClipmapOrigin {
    if (!Number.isInteger(level) || level < 0 || level >= this.config.levels) {
      throw new RangeError(`shadows.vsm snapOrigin level must be in [0, ${this.config.levels - 1}], got ${level}`);
    }
    const extent = this.config.level0ExtentMeters * Math.pow(this.config.levelScaleFactor, level);
    return snapSunClipmapOrigin(cameraPosition, this.sunDirection, extent, this.config.pagesPerAxis, this.config.pageTexels);
  }
}

/**
 * Pure public builder for 6-level toroidal Virtual Shadow Maps (`shadows.vsm`).
 * L0 = 16 m -> L5 = 16.384 km with Float64 sun-space snapping, copy-on-write
 * physical page pool (4096² desktop / 2048² mobile), 1-binding `texture_2d_array<u32>`
 * WGSL receiver, and WebGL2 4-cascade CSM fallback.
 */
export function shadowsVsm(options: AuraVsmOptions = {}): AuraVsmShadowBuilder {
  const config = normalizeVirtualShadowMapOptions(options);
  const sunDirection = normalizeSunDirection(options.sunDirection, "shadows.vsm");
  const intensity = options.intensity ?? 1.0;
  assertScalarRange(intensity, 0, 1, "shadows.vsm.intensity");

  const uniformPack = buildVsmShadowUniforms(config, sunDirection, intensity);
  const postPass = postEffectBuilders.shaderPass({
    name: options.name ?? `vsm-shadows:${config.poolProfile}`,
    order: options.order ?? "before-tonemap",
    glsl: VSM_SHADOW_POST_PASS_GLSL,
    wgsl: VSM_SHADOW_POST_PASS_WGSL,
    uniforms: uniformPack.uniforms,
    inputs: ["color", "depth"],
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {})
  });

  const maxExtentMeters = config.level0ExtentMeters * Math.pow(config.levelScaleFactor, config.levels - 1);
  const node = {
    kind: "effect",
    effect: "contact-occlusion",
    name: options.name ?? `virtual shadow maps (${config.levels} levels, ${config.poolProfile})`,
    intensity,
    userData: {
      auraVirtualShadowMaps: {
        ...config,
        maxExtentMeters,
        sunDirection,
        intensity,
        postPass
      }
    }
  } as unknown as AuraEffectNode;

  return new AuraVsmShadowBuilder(node, config, sunDirection, intensity, uniformPack, postPass);
}

/* ========================================================================== */
/* 2. shadowsAtlas (`shadows.atlas`) — Local-Light Buddy Shadow Atlas         */
/* ========================================================================== */

export class AuraShadowAtlasBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly config: NormalizedShadowAtlasBuddyOptions;
  readonly softPcfRadius: number;
  readonly maxLocalLights: number;
  readonly failOpenVisibility: 1.0 = 1.0;
  readonly uniformPack: AuraShadowAtlasUniformPack;
  readonly shaders: {
    readonly failOpenWgsl: string;
    readonly failOpenGlsl: string;
  };

  constructor(
    node: AuraEffectNode,
    config: NormalizedShadowAtlasBuddyOptions,
    softPcfRadius: number,
    maxLocalLights: number,
    uniformPack: AuraShadowAtlasUniformPack
  ) {
    super(node);
    this.config = config;
    this.softPcfRadius = softPcfRadius;
    this.maxLocalLights = maxLocalLights;
    this.uniformPack = uniformPack;
    this.shaders = Object.freeze({
      failOpenWgsl: SHADOW_ATLAS_FAIL_OPEN_WGSL,
      failOpenGlsl: SHADOW_ATLAS_FAIL_OPEN_GLSL
    });
  }

  /** Creates a live `ShadowAtlasBuddyAllocator` (quadtree split/merge, HOLD hysteresis, fail-open). */
  createAllocator(): ShadowAtlasBuddyAllocator {
    return new ShadowAtlasBuddyAllocator(this.config);
  }

  /** Evaluates a slot under the fail-open contract: evicted or unallocated slots always return `1.0`. */
  sampleSlotVisibility(slot: ShadowAtlasSlot, sampleAtlasDepth?: () => number): number {
    if (!slot.allocated || slot.failOpen || slot.uvRect[2] <= 0) return 1.0;
    return sampleAtlasDepth ? sampleAtlasDepth() : 1.0;
  }
}

/**
 * Pure public builder for the Cached Local-Light Quadtree Buddy Shadow Atlas (`shadows.atlas`).
 * Supports 1->4 split / 4->1 merge (zero fragmentation), priority `HOLD` hysteresis,
 * graceful resolution halving under pressure, dirty-only re-rendering, and fail-open eviction.
 */
export function shadowsAtlas(options: AuraShadowAtlasOptions = {}): AuraShadowAtlasBuilder {
  const config = normalizeShadowAtlasBuddyOptions(options);
  const softPcfRadius = options.softPcfRadius ?? 1.5;
  const maxLocalLights = options.maxLocalLights ?? 128;
  assertScalarRange(softPcfRadius, 0, 8, "shadows.atlas.softPcfRadius");
  if (!Number.isInteger(maxLocalLights) || maxLocalLights < 1 || maxLocalLights > 1024) {
    throw new RangeError(`shadows.atlas.maxLocalLights must be an integer in [1, 1024], got ${maxLocalLights}`);
  }
  if (options.failOpenVisibility !== undefined && options.failOpenVisibility !== 1.0) {
    throw new RangeError("shadows.atlas.failOpenVisibility must be 1.0 (evicted lights must fail open to lit)");
  }

  const uniformPack = buildShadowAtlasUniforms(config, softPcfRadius, maxLocalLights);
  const node = {
    kind: "effect",
    effect: "contact-occlusion",
    name: options.name ?? `cached buddy shadow atlas (${config.atlasSize}², <=${maxLocalLights} lights)`,
    userData: {
      auraShadowAtlas: {
        ...config,
        softPcfRadius,
        maxLocalLights,
        failOpenVisibility: 1.0
      }
    }
  } as unknown as AuraEffectNode;

  return new AuraShadowAtlasBuilder(node, config, softPcfRadius, maxLocalLights, uniformPack);
}

/* ========================================================================== */
/* 3. shadowsRayTraced (`shadows.rayTraced`) — Edge-Sparse Compute RT Shadows */
/* ========================================================================== */

export class AuraRayTracedShadowBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly config: NormalizedRayTracedShadowOptions;
  readonly sunDirection: readonly [number, number, number];
  readonly intensity: number;
  readonly uniformPack: AuraRayTracedShadowUniformPack;
  readonly postPass: AuraCustomPostPass;
  readonly shaders: {
    readonly edgeDetectWgsl: string;
    readonly traceWgsl: string;
    readonly anyHitGlsl: string;
    readonly postPassWgsl: string;
    readonly postPassGlsl: string;
  };

  constructor(
    node: AuraEffectNode,
    config: NormalizedRayTracedShadowOptions,
    sunDirection: readonly [number, number, number],
    intensity: number,
    uniformPack: AuraRayTracedShadowUniformPack,
    postPass: AuraCustomPostPass
  ) {
    super(node);
    this.config = config;
    this.sunDirection = sunDirection;
    this.intensity = intensity;
    this.uniformPack = uniformPack;
    this.postPass = postPass;
    this.shaders = Object.freeze({
      edgeDetectWgsl: RT_SHADOW_EDGE_DETECT_WGSL,
      traceWgsl: RT_SHADOW_TRACE_WGSL,
      anyHitGlsl: RT_SHADOW_ANYHIT_GLSL,
      postPassWgsl: RT_SHADOW_POST_PASS_WGSL,
      postPassGlsl: RT_SHADOW_POST_PASS_GLSL
    });
  }

  /** Creates a live `RayTracedShadowSystem` (2-level SAH BVH + edge-sparse ray trace + SVGF filter). */
  createSystem(): RayTracedShadowSystem {
    return new RayTracedShadowSystem(this.config);
  }
}

/**
 * Pure public builder for Hybrid Edge-Sparse Compute Ray-Traced Sun Shadows (`shadows.rayTraced`).
 * Detects shadow-transition edge pixels, traces 2-level SAH BVH any-hit rays only on uncertain
 * edge pixels via unified `traceShadowRay()` WGSL (plus WebGL2 `bvhAnyHit` fallback), and applies
 * SVGF temporal accumulation.
 */
export function shadowsRayTraced(options: AuraRayTracedShadowsOptions = {}): AuraRayTracedShadowBuilder {
  const config = normalizeRayTracedShadowOptions(options);
  const sunDirection = normalizeSunDirection(options.sunDirection, "shadows.rayTraced");
  const intensity = options.intensity ?? 1.0;
  assertScalarRange(intensity, 0, 1, "shadows.rayTraced.intensity");

  const uniformPack = buildRayTracedShadowUniforms(config, sunDirection, intensity);
  const postPass = postEffectBuilders.shaderPass({
    name: options.name ?? "rt-shadows:edge-sparse",
    order: options.order ?? "before-tonemap",
    glsl: RT_SHADOW_POST_PASS_GLSL,
    wgsl: RT_SHADOW_POST_PASS_WGSL,
    uniforms: uniformPack.uniforms,
    inputs: ["color", "depth"],
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {})
  });

  const node = {
    kind: "effect",
    effect: "contact-occlusion",
    name: options.name ?? "hybrid edge-sparse ray-traced sun shadows",
    intensity,
    userData: {
      auraRayTracedShadows: {
        ...config,
        sunDirection,
        intensity,
        postPass
      }
    }
  } as unknown as AuraEffectNode;

  return new AuraRayTracedShadowBuilder(node, config, sunDirection, intensity, uniformPack, postPass);
}

/** Namespace map for spreading onto `shadows` in WP-18 (`shadows.vsm`, `shadows.atlas`, `shadows.rayTraced`). */
export const virtualShadowBuilders = Object.freeze({
  vsm: shadowsVsm,
  atlas: shadowsAtlas,
  rayTraced: shadowsRayTraced
});
