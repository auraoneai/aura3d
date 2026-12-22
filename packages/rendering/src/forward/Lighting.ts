// PR 0b-2 carve-out (CONTRACTS.md §3.3) — verbatim move from ForwardPass.ts; 0 changed logic lines.

import { PACKED_SUN_MAP_UNIFORM } from "../shadows/PackedSunMap.js";
import { pcssQualityCode } from "../shadows/ContactHardening.js";
import type { ForwardLocalShadowOptions, ForwardPointShadowMapOptions, ForwardShadowMapOptions } from "../ForwardPass.js";
import { applyShadowPcfTapTier, type ShadowPcfTapTier } from "../shadows/ShadowFilterTier.js";
import { MAX_FORWARD_LOCAL_SHADOW_TILES, MAX_FORWARD_SHADOW_PCF_SAMPLES, identityMatrix, isFiniteArrayLike, toMat4Uniform } from "../ForwardPass.js";
import { clusterCapacity, createClusteredForwardLighting, type ClusteredForwardLightingOptions, type ClusteredForwardLightingResources, type ClusteredForwardTexturePool } from "../ClusteredForwardLighting.js";
import { MAX_DIRECT_LIGHTS, recordAuraLightsCounters } from "../LightUniforms.js";
import type { CollectedLight } from "../LightCollector.js";
import { RenderDeviceError, type RenderShaderProgram, type UniformValue } from "../RenderDevice.js";
import { createShadowFilterKernel, type ShadowFilterKernel } from "../ShadowMap.js";
import { TextureBinding } from "../TextureBinding.js";
import type { RenderItem } from "../contracts/renderItem.js";
import type { ForwardSpotShadowMapOptions } from "../shadows/SpotShadowMaps.js";
import { rendererQrFlags } from "../renderer/FrameGraph.js";
import { applyContactShadowMaskUniforms, type ContactShadowMaskScope } from "./contactShadowMaskStore.js";
import { computeBounds } from "../Geometry.js";
import { computeMorphTargetWeightedBounds } from "../MorphTarget.js";

/** PRD-02 §6.3: flag-on default is full-strength shadowing (1.0), not 0.65. */
export function prd02ShadowStrengthDefault(): number {
  return rendererQrFlags().on("A3D_QR_LIGHTING") ? 1 : 0.65;
}

/** C-11 `receiveShadow`: flag-on honours `item.receiveShadow === false`. */
function receiveShadowDisabled(item: RenderItem): boolean {
  return rendererQrFlags().on("A3D_QR_LIGHTING") && item.receiveShadow === false;
}

/**
 * The depth `selectForwardShadowMap` compares against each cascade's far split: view-space depth when the draw has a view matrix, distance to
 * the eye otherwise, and the first cascade's near when it has neither. Exported so the cascade-skip logic (`shadows/CascadeUse.ts`) evaluates
 * the exact same expression the forward draw does.
 */
export function forwardCascadeSelectionDepth(
  center: readonly [number, number, number],
  cameraViewMatrix: Float32Array | readonly number[] | undefined,
  cameraPosition: readonly [number, number, number] | undefined,
  fallbackNear: number
): number {
  return cameraViewMatrix && cameraViewMatrix.length >= 16
    ? Math.max(0, -(
        cameraViewMatrix[2]! * center[0]
        + cameraViewMatrix[6]! * center[1]
        + cameraViewMatrix[10]! * center[2]
        + cameraViewMatrix[14]!
      ))
    : cameraPosition
      ? Math.hypot(center[0] - cameraPosition[0], center[1] - cameraPosition[1], center[2] - cameraPosition[2])
      : fallbackNear;
}

/** The position in `cascades` the item's world-centre depth picks: the first whose far split is >= the depth, else the last. */
export function forwardCenterCascadePosition(
  cascades: readonly { readonly near: number; readonly far: number }[],
  item: RenderItem,
  cameraViewMatrix?: Float32Array | readonly number[],
  cameraPosition?: readonly [number, number, number]
): number {
  const depth = forwardCascadeSelectionDepth(renderItemWorldCenter(item), cameraViewMatrix, cameraPosition, cascades[0]!.near);
  for (let i = 0; i < cascades.length; i += 1) if (depth <= cascades[i]!.far) return i;
  return cascades.length - 1;
}

/** Instanced items carry their world placement in `instanceTransforms`, so one centre does not describe where they are. */
export function forwardInstancedCascadeReceiver(item: RenderItem): boolean {
  const transforms = item.instanceTransforms;
  return transforms !== undefined && transforms.length >= 16;
}

/**
 * SI-1: per-cascade count of the item's instances whose world centre lies inside that cascade's light volume (the unbiased draw
 * view-projection, clip space -1..1 on every axis). `lightMatrices[i]` undefined, or a non-finite instance, yields `undefined` (the caller
 * then keeps the centre selection). When `stopAtFullCoverage` is set the scan returns as soon as a cascade covers every instance,
 * leaving the later counts at 0: that cascade is the answer for the forward selection, and nothing later can beat it.
 */
export function forwardInstanceCascadeCoverage(
  item: RenderItem,
  lightMatrices: readonly (ArrayLike<number> | undefined)[],
  stopAtFullCoverage: boolean
): { readonly counts: readonly number[]; readonly total: number } | undefined {
  const transforms = item.instanceTransforms;
  if (!transforms || transforms.length < 16) return undefined;
  if (lightMatrices.some((matrix) => !matrix || matrix.length < 16)) return undefined;
  const total = Math.floor(transforms.length / 16);
  const local = renderItemLocalCenter(item);
  const lx = local[0]!, ly = local[1]!, lz = local[2]!;
  const model = item.modelMatrix && item.modelMatrix.length >= 16 ? item.modelMatrix : undefined;
  const counts = new Array<number>(lightMatrices.length).fill(0);
  const centers = scratchCenters(total);
  for (let i = 0; i < total; i += 1) {
    const o = i * 16;
    const t = transforms;
    let x = t[o]! * lx + t[o + 4]! * ly + t[o + 8]! * lz + t[o + 12]!;
    let y = t[o + 1]! * lx + t[o + 5]! * ly + t[o + 9]! * lz + t[o + 13]!;
    let z = t[o + 2]! * lx + t[o + 6]! * ly + t[o + 10]! * lz + t[o + 14]!;
    if (model) {
      const px = x, py = y, pz = z;
      x = model[0]! * px + model[4]! * py + model[8]! * pz + model[12]!;
      y = model[1]! * px + model[5]! * py + model[9]! * pz + model[13]!;
      z = model[2]! * px + model[6]! * py + model[10]! * pz + model[14]!;
    }
    if (!Number.isFinite(x + y + z)) return undefined;
    centers[i * 3] = x; centers[i * 3 + 1] = y; centers[i * 3 + 2] = z;
  }
  for (let c = 0; c < lightMatrices.length; c += 1) {
    const m = lightMatrices[c]!;
    let covered = 0;
    for (let i = 0; i < total; i += 1) {
      const x = centers[i * 3]!, y = centers[i * 3 + 1]!, z = centers[i * 3 + 2]!;
      const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
      if (!(w > 0)) continue;
      const cx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
      const cy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
      const cz = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
      if (cx >= -w && cx <= w && cy >= -w && cy <= w && cz >= -w && cz <= w) covered += 1;
    }
    counts[c] = covered;
    if (stopAtFullCoverage && covered === total) break;
  }
  return { counts, total };
}

let centerScratch = new Float64Array(0);
function scratchCenters(instances: number): Float64Array {
  if (centerScratch.length < instances * 3) centerScratch = new Float64Array(Math.max(instances * 3, centerScratch.length * 2));
  return centerScratch;
}

/**
 * The position in `cascades` an item samples. Non-instanced items keep the world-centre depth pick. Instanced items (SI-1) pick the
 * cascade whose light volume holds the most of their instance centres, the nearer (sharper) cascade on a tie; when no cascade holds any
 * instance, or a cascade has no light matrix, they fall back to the centre pick. Before this, a pool spread along the view axis (conifers at
 * 20-277 m around a node at the origin) took cascade 0 from the node centre and every instance outside cascade 0 rendered unshadowed.
 */
export function forwardCascadePosition(
  cascades: readonly ForwardShadowCascadeLike[],
  item: RenderItem,
  cameraViewMatrix?: Float32Array | readonly number[],
  cameraPosition?: readonly [number, number, number]
): number {
  if (cascades.length > 1 && forwardInstancedCascadeReceiver(item)) {
    const coverage = forwardInstanceCascadeCoverage(item, cascades.map((cascade) => cascade.shadowMap?.lightMatrix), true);
    if (coverage) {
      let best = -1;
      let bestCount = 0;
      coverage.counts.forEach((count, index) => { if (count > bestCount) { best = index; bestCount = count; } });
      if (best >= 0) return best;
    }
  }
  return forwardCenterCascadePosition(cascades, item, cameraViewMatrix, cameraPosition);
}

interface ForwardShadowCascadeLike {
  readonly near: number;
  readonly far: number;
  readonly shadowMap?: { readonly lightMatrix?: ArrayLike<number> };
}

export function selectForwardShadowMap(
  shadowMap: ForwardShadowMapOptions | undefined,
  item: RenderItem,
  cameraViewMatrix?: Float32Array | readonly number[],
  cameraPosition?: readonly [number, number, number]
): ForwardShadowMapOptions | undefined {
  const cascades = shadowMap?.cascades;
  if (!shadowMap || !cascades || cascades.length === 0) return shadowMap;
  return cascades[forwardCascadePosition(cascades, item, cameraViewMatrix, cameraPosition)]!.shadowMap;
}

const DIRECTIONAL_SHADOW_REQUIRED_UNIFORMS = [
  "u_shadowMapTexture",
  "u_shadowMapEnabled",
  "u_shadowMapMatrix",
  "u_shadowMapStrength",
  "u_shadowMapBias",
  "u_shadowMapSlopeBias",
  "u_shadowMapTexelSize",
  "u_shadowPcfSampleCount",
  "u_shadowPcfSamples"
] as const;

const POINT_SHADOW_REQUIRED_UNIFORMS = [
  "u_pointShadowMapTexture",
  "u_pointShadowMapEnabled",
  "u_pointShadowLightPosition",
  "u_pointShadowRange",
  "u_pointShadowFaceMatrices",
  "u_pointShadowFaceRects",
  "u_pointShadowStrength",
  "u_pointShadowBias",
  "u_pointShadowSlopeBias",
  "u_pointShadowTexelSize",
  "u_pointShadowPcfSampleCount",
  "u_pointShadowPcfSamples"
] as const;

const SPOT_SHADOW_REQUIRED_UNIFORMS = [
  "u_spotShadowMapTexture",
  "u_spotShadowMapEnabled",
  "u_spotShadowLightPosition",
  "u_spotShadowLightDirection",
  "u_spotShadowMatrix",
  "u_spotShadowCone",
  "u_spotShadowRange",
  "u_spotShadowStrength",
  "u_spotShadowBias",
  "u_spotShadowSlopeBias",
  "u_spotShadowTexelSize",
  "u_spotShadowPcfSampleCount",
  "u_spotShadowPcfSamples"
] as const;

const CLUSTERED_REQUIRED_UNIFORMS = [
  "u_clusterGridSize",
  "u_clusterViewportSize",
  "u_clusterLightData",
  "u_clusterLightIndices"
] as const;

function hasAllUniforms(uniforms: ReadonlySet<string>, required: readonly string[]): boolean {
  for (let i = 0; i < required.length; i += 1) {
    if (!uniforms.has(required[i]!)) return false;
  }
  return true;
}

const EMPTY_SHADOW_MAP_TEXTURE = new TextureBinding({ name: "u_shadowMapTexture", required: false });
const EMPTY_LOCAL_SHADOW_ATLAS = new TextureBinding({ name: "u_localShadowAtlas", required: false });
const EMPTY_POINT_SHADOW_MAP_TEXTURE = new TextureBinding({ name: "u_pointShadowMapTexture", required: false });
const EMPTY_SPOT_SHADOW_MAP_TEXTURE = new TextureBinding({ name: "u_spotShadowMapTexture", required: false });
const EMPTY_CLUSTER_LIGHT_DATA = new TextureBinding({ name: "u_clusterLightData", required: false });
const EMPTY_CLUSTER_LIGHT_INDICES = new TextureBinding({ name: "u_clusterLightIndices", required: false });
const IDENTITY_MAT4_F32 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
let zeroPcfSamplesF32: Float32Array | undefined;
let zeroLocalShadowMatricesF32: Float32Array | undefined;
let zeroLocalShadowRectsF32: Float32Array | undefined;
const getZeroPcfSamplesF32 = (): Float32Array => zeroPcfSamplesF32 ??= new Float32Array(MAX_FORWARD_SHADOW_PCF_SAMPLES * 4);
const getZeroLocalShadowMatricesF32 = (): Float32Array => zeroLocalShadowMatricesF32 ??= new Float32Array(MAX_FORWARD_LOCAL_SHADOW_TILES * 16);
let zeroAreaShadowPcssF32: Float32Array | undefined;
const getZeroAreaShadowPcssF32 = (): Float32Array => zeroAreaShadowPcssF32 ??= new Float32Array(48);
const getZeroLocalShadowRectsF32 = (): Float32Array => zeroLocalShadowRectsF32 ??= new Float32Array(MAX_FORWARD_LOCAL_SHADOW_TILES * 4);
const ZERO_LOCAL_SHADOW_TEXEL_SCALE_F32 = new Float32Array(8);
const ZERO_POINT_FACE_MATRICES_F32 = new Float32Array(6 * 16);
const ZERO_POINT_FACE_RECTS_F32 = new Float32Array(6 * 4);
const ONE_VEC2: readonly [number, number] = [1, 1];
const ZERO_VEC3: readonly [number, number, number] = [0, 0, 0];
const DOWN_VEC3: readonly [number, number, number] = [0, -1, 0];
const ZERO_VEC4: readonly [number, number, number, number] = [0, 0, 0, 0];
const DEFAULT_SPOT_CONE: readonly [number, number] = [Math.PI / 4, 0];
const packedPcfSamplesCache = new WeakMap<ShadowFilterKernel, Float32Array>();

export function applyForwardShadowMapUniforms(
  shadowMap: ForwardShadowMapOptions | undefined,
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>,
  contactMaskScope?: ContactShadowMaskScope
): void {
  applyContactShadowMaskUniforms(item, shader, uniforms, contactMaskScope);
  // Point and spot receivers can be selected independently of the single
  // directional receiver, so their packets must not depend on its uniforms.
  applyForwardPointShadowMapUniforms(shadowMap?.pointLight, item, shader, uniforms, shadowMap?.pcfTapTier);
  applyForwardSpotShadowMapUniforms(shadowMap?.spotLight, item, shader, uniforms, shadowMap?.pcfTapTier);
  if (!hasAllUniforms(shader.reflection.uniforms, DIRECTIONAL_SHADOW_REQUIRED_UNIFORMS)) {
    return;
  }
  if (!shadowMap) {
    uniforms.set("u_shadowMapTexture", EMPTY_SHADOW_MAP_TEXTURE);
    uniforms.set("u_shadowMapEnabled", 0);
    uniforms.set("u_shadowMapMatrix", IDENTITY_MAT4_F32);
    uniforms.set("u_shadowMapStrength", 0);
    uniforms.set("u_shadowMapBias", 0);
    uniforms.set("u_shadowMapSlopeBias", 0);
    uniforms.set("u_shadowMapTexelSize", ONE_VEC2);
    uniforms.set("u_shadowPcfSampleCount", 1);
    uniforms.set("u_shadowPcfSamples", getZeroPcfSamplesF32());
    if (shader.reflection.uniforms.has("u_shadowMapNormalBias")) uniforms.set("u_shadowMapNormalBias", 0);
    if (shader.reflection.uniforms.has("u_shadowPcss")) uniforms.set("u_shadowPcss", ZERO_VEC4);
    if (shader.reflection.uniforms.has(PACKED_SUN_MAP_UNIFORM)) uniforms.set(PACKED_SUN_MAP_UNIFORM, 0);
    return;
  }
  const validation = shadowMap.texture.validate();
  if (!validation.ok) {
    throw new RenderDeviceError("Forward shadow-map texture binding validation failed", "FORWARD_SHADOW_MAP_CONTRACT", {
      label: item.label,
      diagnostics: validation.diagnostics
    });
  }
  const strength = shadowMap.strength ?? prd02ShadowStrengthDefault();
  const bias = shadowMap.bias ?? 0.001;
  const slopeBias = shadowMap.slopeBias ?? 1;
  const texelSize = shadowMap.texelSize ?? [
    1 / Math.max(1, shadowMap.texture.texture?.width ?? 1),
    1 / Math.max(1, shadowMap.texture.texture?.height ?? 1)
  ];
  if (!Number.isFinite(strength) || strength < 0 || strength > 1) {
    throw new RenderDeviceError("Forward shadow-map strength must be finite in [0, 1]", "FORWARD_SHADOW_MAP_CONTRACT", {
      label: item.label,
      strength
    });
  }
  if (!Number.isFinite(bias)) {
    throw new RenderDeviceError("Forward shadow-map bias must be finite", "FORWARD_SHADOW_MAP_CONTRACT", {
      label: item.label,
      bias
    });
  }
  if (!Number.isFinite(slopeBias) || slopeBias < 0) {
    throw new RenderDeviceError("Forward shadow-map slopeBias must be finite and non-negative", "FORWARD_SHADOW_MAP_CONTRACT", {
      label: item.label,
      slopeBias
    });
  }
  const normalBias = shadowMap.normalBias ?? 0;
  if (!Number.isFinite(normalBias) || normalBias < 0) {
    throw new RenderDeviceError("Forward shadow-map normalBias must be finite and non-negative", "FORWARD_SHADOW_MAP_CONTRACT", {
      label: item.label,
      normalBias
    });
  }
  if (texelSize.length !== 2 || !Number.isFinite(texelSize[0]!) || texelSize[0]! <= 0 || !Number.isFinite(texelSize[1]!) || texelSize[1]! <= 0) {
    throw new RenderDeviceError("Forward shadow-map texelSize must contain two finite positive values", "FORWARD_SHADOW_MAP_CONTRACT", {
      label: item.label,
      texelSize: Array.from(texelSize)
    });
  }
  const filterKernel = applyShadowPcfTapTier(shadowMap.filterKernel ?? DEFAULT_FORWARD_SHADOW_FILTER_KERNEL, shadowMap.pcfTapTier);
  const pcfSamples = packForwardShadowPcfSamples(filterKernel, item.label);
  const shadowed = !receiveShadowDisabled(item) && (!item.shadowLightIds || item.shadowLightIds.includes(shadowMap.lightId ?? "directional"));
  // One level of a packed `shadows.vsm` clipmap (5..8 levels, two per texture). Cascade receivers (`u_csmFar`, graph
  // cascades) map each tap into the half themselves (shadows/CascadeReceiver.ts). Every stock single-map receiver
  // declares `u_shadowMapPacked` and clamps each tap to the level's half (shadows/PackedSunMap.ts) with the level-local
  // matrix and texel size. A third-party shader without it gets the matrix and texel size remapped into the half (its
  // taps are then not clamped at the level's edge), reported once as SHADOW_PACKED_RECEIVER_UNCLAMPED.
  const cascadeReceiver = shader.reflection.uniforms.has("u_csmFar") || shader.reflection.uniforms.has("u_graphCascadeCount");
  const clampsPacked = shader.reflection.uniforms.has(PACKED_SUN_MAP_UNIFORM) && shader.clampsPackedSunMap !== false;
  if (clampsPacked) uniforms.set(PACKED_SUN_MAP_UNIFORM, shadowMap.packedHalf === undefined || cascadeReceiver ? 0 : shadowMap.packedHalf + 1);
  const packedHalf = shadowMap.packedHalf !== undefined && !cascadeReceiver && !clampsPacked ? shadowMap.packedHalf : undefined;
  if (packedHalf !== undefined) warnUnclampedPackedReceiver(shader);
  const lightMatrix = toMat4Uniform(shadowMap.lightMatrix, "shadowMap.lightMatrix", item.label);
  uniforms.set("u_shadowMapTexture", shadowMap.texture);
  uniforms.set("u_shadowMapEnabled", shadowed ? 1 : 0);
  uniforms.set("u_shadowMapMatrix", packedHalf === undefined ? lightMatrix : packedHalfMatrix(lightMatrix, packedHalf));
  uniforms.set("u_shadowMapStrength", shadowed ? strength : 0);
  uniforms.set("u_shadowMapBias", bias);
  uniforms.set("u_shadowMapSlopeBias", slopeBias);
  if (shader.reflection.uniforms.has("u_shadowMapNormalBias")) uniforms.set("u_shadowMapNormalBias", normalBias);
  uniforms.set("u_shadowMapTexelSize", packedHalf === undefined ? texelSize : [texelSize[0]! / 2, texelSize[1]!]);
  uniforms.set("u_shadowPcfSampleCount", filterKernel.samples.length);
  uniforms.set("u_shadowPcfSamples", pcfSamples);
  // Contact hardening (PCSS): x = 0 keeps the fixed kernel above.
  if (shader.reflection.uniforms.has("u_shadowPcss")) {
    const pcss = shadowMap.pcss;
    uniforms.set("u_shadowPcss", pcss && shadowed && filterKernel.mode !== "none" ? [pcss.radiusPerDepth, pcss.minRadius, pcss.maxRadius, pcssQualityCode(pcss)] : ZERO_VEC4);
  }
}

const warnedUnclampedPackedReceivers = new WeakSet<object>();
function warnUnclampedPackedReceiver(shader: RenderShaderProgram): void {
  if (warnedUnclampedPackedReceivers.has(shader)) return;
  warnedUnclampedPackedReceivers.add(shader);
  console.warn("[SHADOW_PACKED_RECEIVER_UNCLAMPED] A sun shadow receiver without u_shadowMapPacked samples one level of a packed shadows.vsm clipmap through a remapped matrix; declare `uniform float u_shadowMapPacked;` (or include a3d_shadow) to clamp its taps to the level.");
}

/** Clip-space x of `matrix` remapped from [-1, 1] into the left (half 0) or right (half 1) half of a packed map. */
function packedHalfMatrix(matrix: Float32Array, half: 0 | 1): Float32Array {
  const out = new Float32Array(matrix);
  const offset = half === 0 ? -0.5 : 0.5;
  for (let c = 0; c < 4; c += 1) out[c * 4] = 0.5 * matrix[c * 4]! + offset * matrix[c * 4 + 3]!;
  return out;
}

/**
 * GU47 eint (E-B handoff EB-3): binds the PRD-02 local-light atlas for the generated program's `shadow_local`
 * chunk. Only programs that declare `u_localShadowAtlas` (generated, `localShadows > 0`) are touched. A draw with
 * `receiveShadow: false` binds strength 0.
 */
export function applyForwardLocalShadowUniforms(
  localShadows: ForwardLocalShadowOptions | undefined,
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>
): void {
  if (!shader.reflection.uniforms.has("u_localShadowAtlas")) return;
  const bound = localShadows?.texture !== undefined && localShadows.slots.size > 0;
  uniforms.set("u_localShadowAtlas", bound ? localShadows!.texture! : EMPTY_LOCAL_SHADOW_ATLAS);
  uniforms.set("u_localShadowMatrices", bound ? localShadows!.matrices : getZeroLocalShadowMatricesF32());
  uniforms.set("u_localShadowRects", bound ? localShadows!.rects : getZeroLocalShadowRectsF32());
  if (shader.reflection.uniforms.has("u_localShadowReceivers")) {
    if (bound) {
      let receivers = localShadows!.receivers;
      if (!receivers) {
        receivers = new Float32Array(MAX_FORWARD_LOCAL_SHADOW_TILES * 4);
        const nb = localShadows!.normalBiasTexels;
        for (let i = 0; i < receivers.length; i += 4) {
          receivers[i] = 1;
          receivers[i + 2] = nb;
        }
      }
      uniforms.set("u_localShadowReceivers", receivers);
    } else {
      uniforms.set("u_localShadowReceivers", getZeroLocalShadowRectsF32());
    }
  }
  uniforms.set("u_localShadowTexelScale", bound ? localShadows!.texelScale : ZERO_LOCAL_SHADOW_TEXEL_SCALE_F32);
  if (shader.reflection.uniforms.has("u_localShadowPcss")) uniforms.set("u_localShadowPcss", bound && localShadows!.pcss ? localShadows!.pcss : getZeroAreaShadowPcssF32());
  const strength = bound && !receiveShadowDisabled(item) ? Math.min(1, Math.max(0, localShadows!.strength)) : 0;
  uniforms.set("u_localShadowParams", [
    strength,
    bound ? localShadows!.biasTexels : 0,
    bound ? localShadows!.slopeBiasTexels : 0,
    bound ? localShadows!.normalBiasTexels : 0
  ]);
  const texel = 1 / Math.max(1, bound ? localShadows!.atlasSize : 1);
  uniforms.set("u_localShadowAtlasTexel", [texel, texel]);
}

export function applyForwardPointShadowMapUniforms(
  pointShadowMap: ForwardPointShadowMapOptions | undefined,
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>,
  pcfTapTier?: ShadowPcfTapTier
): void {
  if (!hasAllUniforms(shader.reflection.uniforms, POINT_SHADOW_REQUIRED_UNIFORMS)) {
    return;
  }
  if (!pointShadowMap) {
    uniforms.set("u_pointShadowMapTexture", EMPTY_POINT_SHADOW_MAP_TEXTURE);
    uniforms.set("u_pointShadowMapEnabled", 0);
    uniforms.set("u_pointShadowLightPosition", ZERO_VEC3);
    uniforms.set("u_pointShadowRange", 1);
    uniforms.set("u_pointShadowFaceMatrices", ZERO_POINT_FACE_MATRICES_F32);
    uniforms.set("u_pointShadowFaceRects", ZERO_POINT_FACE_RECTS_F32);
    uniforms.set("u_pointShadowStrength", 0);
    uniforms.set("u_pointShadowBias", 0);
    uniforms.set("u_pointShadowSlopeBias", 0);
    uniforms.set("u_pointShadowTexelSize", ONE_VEC2);
    uniforms.set("u_pointShadowPcfSampleCount", 1);
    uniforms.set("u_pointShadowPcfSamples", getZeroPcfSamplesF32());
    return;
  }
  const validation = pointShadowMap.texture.validate();
  if (!validation.ok) {
    throw new RenderDeviceError("Forward point-shadow atlas texture binding validation failed", "FORWARD_POINT_SHADOW_MAP_CONTRACT", {
      label: item.label,
      diagnostics: validation.diagnostics
    });
  }
  if (pointShadowMap.lightPosition.length !== 3 || !isFiniteArrayLike(pointShadowMap.lightPosition)) {
    throw new RenderDeviceError("Forward point-shadow lightPosition must contain three finite values", "FORWARD_POINT_SHADOW_MAP_CONTRACT", {
      label: item.label,
      lightPosition: pointShadowMap.lightPosition
    });
  }
  if (!Number.isFinite(pointShadowMap.range) || pointShadowMap.range <= 0) {
    throw new RenderDeviceError("Forward point-shadow range must be finite and positive", "FORWARD_POINT_SHADOW_MAP_CONTRACT", {
      label: item.label,
      range: pointShadowMap.range
    });
  }
  const faceMatrices = toFloat32Array(pointShadowMap.faceMatrices, 6 * 16, "pointShadowMap.faceMatrices", item.label);
  const faceRects = toFloat32Array(pointShadowMap.faceRects, 6 * 4, "pointShadowMap.faceRects", item.label);
  validatePointShadowFaceRects(faceRects, item.label);
  const strength = pointShadowMap.strength ?? prd02ShadowStrengthDefault();
  const bias = pointShadowMap.bias ?? 0.001;
  const slopeBias = pointShadowMap.slopeBias ?? 1;
  const texelSize = pointShadowMap.texelSize ?? [
    1 / Math.max(1, pointShadowMap.texture.texture?.width ?? 1),
    1 / Math.max(1, pointShadowMap.texture.texture?.height ?? 1)
  ];
  if (!Number.isFinite(strength) || strength < 0 || strength > 1) {
    throw new RenderDeviceError("Forward point-shadow strength must be finite in [0, 1]", "FORWARD_POINT_SHADOW_MAP_CONTRACT", {
      label: item.label,
      strength
    });
  }
  if (!Number.isFinite(bias) || bias < 0) {
    throw new RenderDeviceError("Forward point-shadow bias must be finite and non-negative", "FORWARD_POINT_SHADOW_MAP_CONTRACT", {
      label: item.label,
      bias
    });
  }
  if (!Number.isFinite(slopeBias) || slopeBias < 0) {
    throw new RenderDeviceError("Forward point-shadow slopeBias must be finite and non-negative", "FORWARD_POINT_SHADOW_MAP_CONTRACT", {
      label: item.label,
      slopeBias
    });
  }
  if (texelSize.length !== 2 || !Number.isFinite(texelSize[0]!) || texelSize[0]! <= 0 || !Number.isFinite(texelSize[1]!) || texelSize[1]! <= 0) {
    throw new RenderDeviceError("Forward point-shadow texelSize must contain two finite positive values", "FORWARD_POINT_SHADOW_MAP_CONTRACT", {
      label: item.label,
      texelSize: Array.from(texelSize)
    });
  }
  const filterKernel = applyShadowPcfTapTier(pointShadowMap.filterKernel ?? DEFAULT_FORWARD_SHADOW_FILTER_KERNEL, pcfTapTier);
  const pointShadowed = !receiveShadowDisabled(item) && (!item.shadowLightIds || item.shadowLightIds.includes(pointShadowMap.lightId ?? "point"));
  uniforms.set("u_pointShadowMapTexture", pointShadowMap.texture);
  uniforms.set("u_pointShadowMapEnabled", pointShadowed ? 1 : 0);
  uniforms.set("u_pointShadowLightPosition", pointShadowMap.lightPosition);
  uniforms.set("u_pointShadowRange", pointShadowMap.range);
  uniforms.set("u_pointShadowFaceMatrices", faceMatrices);
  uniforms.set("u_pointShadowFaceRects", faceRects);
  uniforms.set("u_pointShadowStrength", pointShadowed ? strength : 0);
  uniforms.set("u_pointShadowBias", bias);
  uniforms.set("u_pointShadowSlopeBias", slopeBias);
  uniforms.set("u_pointShadowTexelSize", texelSize);
  uniforms.set("u_pointShadowPcfSampleCount", filterKernel.samples.length);
  uniforms.set("u_pointShadowPcfSamples", packForwardShadowPcfSamples(filterKernel, item.label));
}

export function applyForwardSpotShadowMapUniforms(
  spotShadowMap: ForwardSpotShadowMapOptions | undefined,
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>,
  pcfTapTier?: ShadowPcfTapTier
): void {
  if (!hasAllUniforms(shader.reflection.uniforms, SPOT_SHADOW_REQUIRED_UNIFORMS)) {
    return;
  }
  if (!spotShadowMap) {
    uniforms.set("u_spotShadowMapTexture", EMPTY_SPOT_SHADOW_MAP_TEXTURE);
    uniforms.set("u_spotShadowMapEnabled", 0);
    uniforms.set("u_spotShadowLightPosition", ZERO_VEC3);
    uniforms.set("u_spotShadowLightDirection", DOWN_VEC3);
    uniforms.set("u_spotShadowMatrix", IDENTITY_MAT4_F32);
    uniforms.set("u_spotShadowCone", DEFAULT_SPOT_CONE);
    uniforms.set("u_spotShadowRange", 1);
    uniforms.set("u_spotShadowStrength", 0);
    uniforms.set("u_spotShadowBias", 0);
    uniforms.set("u_spotShadowSlopeBias", 0);
    uniforms.set("u_spotShadowTexelSize", ONE_VEC2);
    uniforms.set("u_spotShadowPcfSampleCount", 1);
    uniforms.set("u_spotShadowPcfSamples", getZeroPcfSamplesF32());
    return;
  }
  const validation = spotShadowMap.texture.validate();
  if (!validation.ok) {
    throw new RenderDeviceError("Forward spot-shadow texture binding validation failed", "FORWARD_SPOT_SHADOW_MAP_CONTRACT", {
      label: item.label,
      diagnostics: validation.diagnostics
    });
  }
  if (spotShadowMap.lightPosition.length !== 3 || !isFiniteArrayLike(spotShadowMap.lightPosition)) {
    throw new RenderDeviceError("Forward spot-shadow lightPosition must contain three finite values", "FORWARD_SPOT_SHADOW_MAP_CONTRACT", {
      label: item.label,
      lightPosition: spotShadowMap.lightPosition
    });
  }
  if (spotShadowMap.lightDirection.length !== 3 || !isFiniteArrayLike(spotShadowMap.lightDirection)) {
    throw new RenderDeviceError("Forward spot-shadow lightDirection must contain three finite values", "FORWARD_SPOT_SHADOW_MAP_CONTRACT", {
      label: item.label,
      lightDirection: spotShadowMap.lightDirection
    });
  }
  if (!Number.isFinite(spotShadowMap.angle) || spotShadowMap.angle <= 0 || spotShadowMap.angle >= Math.PI / 2) {
    throw new RenderDeviceError("Forward spot-shadow angle must be within (0, PI / 2)", "FORWARD_SPOT_SHADOW_MAP_CONTRACT", {
      label: item.label,
      angle: spotShadowMap.angle
    });
  }
  if (spotShadowMap.penumbra !== undefined && (!Number.isFinite(spotShadowMap.penumbra) || spotShadowMap.penumbra < 0 || spotShadowMap.penumbra > 1)) {
    throw new RenderDeviceError("Forward spot-shadow penumbra must be in [0, 1]", "FORWARD_SPOT_SHADOW_MAP_CONTRACT", {
      label: item.label,
      penumbra: spotShadowMap.penumbra
    });
  }
  if (!Number.isFinite(spotShadowMap.range) || spotShadowMap.range <= 0) {
    throw new RenderDeviceError("Forward spot-shadow range must be finite and positive", "FORWARD_SPOT_SHADOW_MAP_CONTRACT", {
      label: item.label,
      range: spotShadowMap.range
    });
  }
  const shadowMatrix = toFloat32Array(spotShadowMap.shadowMatrix, 16, "spotShadowMap.shadowMatrix", item.label);
  const strength = spotShadowMap.strength ?? prd02ShadowStrengthDefault();
  const bias = spotShadowMap.bias ?? 0.001;
  const slopeBias = spotShadowMap.slopeBias ?? 1;
  const texelSize = spotShadowMap.texelSize ?? [
    1 / Math.max(1, spotShadowMap.texture.texture?.width ?? 1),
    1 / Math.max(1, spotShadowMap.texture.texture?.height ?? 1)
  ];
  if (!Number.isFinite(strength) || strength < 0 || strength > 1) {
    throw new RenderDeviceError("Forward spot-shadow strength must be finite in [0, 1]", "FORWARD_SPOT_SHADOW_MAP_CONTRACT", {
      label: item.label,
      strength
    });
  }
  if (!Number.isFinite(bias) || bias < 0) {
    throw new RenderDeviceError("Forward spot-shadow bias must be finite and non-negative", "FORWARD_SPOT_SHADOW_MAP_CONTRACT", {
      label: item.label,
      bias
    });
  }
  if (!Number.isFinite(slopeBias) || slopeBias < 0) {
    throw new RenderDeviceError("Forward spot-shadow slopeBias must be finite and non-negative", "FORWARD_SPOT_SHADOW_MAP_CONTRACT", {
      label: item.label,
      slopeBias
    });
  }
  if (texelSize.length !== 2 || !Number.isFinite(texelSize[0]!) || texelSize[0]! <= 0 || !Number.isFinite(texelSize[1]!) || texelSize[1]! <= 0) {
    throw new RenderDeviceError("Forward spot-shadow texelSize must contain two finite positive values", "FORWARD_SPOT_SHADOW_MAP_CONTRACT", {
      label: item.label,
      texelSize: Array.from(texelSize)
    });
  }
  const filterKernel = applyShadowPcfTapTier(spotShadowMap.filterKernel ?? DEFAULT_FORWARD_SHADOW_FILTER_KERNEL, pcfTapTier);
  const spotShadowed = !receiveShadowDisabled(item) && (!item.shadowLightIds || item.shadowLightIds.includes(spotShadowMap.lightId ?? "spot"));
  uniforms.set("u_spotShadowMapTexture", spotShadowMap.texture);
  uniforms.set("u_spotShadowMapEnabled", spotShadowed ? 1 : 0);
  uniforms.set("u_spotShadowLightPosition", spotShadowMap.lightPosition);
  uniforms.set("u_spotShadowLightDirection", spotShadowMap.lightDirection);
  uniforms.set("u_spotShadowMatrix", shadowMatrix);
  uniforms.set("u_spotShadowCone", [spotShadowMap.angle, spotShadowMap.penumbra ?? 0]);
  uniforms.set("u_spotShadowRange", spotShadowMap.range);
  uniforms.set("u_spotShadowStrength", spotShadowed ? strength : 0);
  uniforms.set("u_spotShadowBias", bias);
  uniforms.set("u_spotShadowSlopeBias", slopeBias);
  uniforms.set("u_spotShadowTexelSize", texelSize);
  uniforms.set("u_spotShadowPcfSampleCount", filterKernel.samples.length);
  uniforms.set("u_spotShadowPcfSamples", packForwardShadowPcfSamples(filterKernel, item.label));
}

export function applyClusteredLightingUniforms(
  clustered: ClusteredForwardLightingResources | null,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>
): void {
  // #1140: generated programs declare the cluster inputs without the legacy
  // `u_clusteredLightEnabled` switch (LIGHTS_CLUSTERED is compile-time there).
  const legacySwitch = shader.reflection.uniforms.has("u_clusteredLightEnabled");
  if (!hasAllUniforms(shader.reflection.uniforms, CLUSTERED_REQUIRED_UNIFORMS)) return;
  if (!clustered) {
    if (legacySwitch) uniforms.set("u_clusteredLightEnabled", 0);
    uniforms.set("u_clusterGridSize", ONE_VEC2);
    uniforms.set("u_clusterViewportSize", ONE_VEC2);
    uniforms.set("u_clusterLightData", EMPTY_CLUSTER_LIGHT_DATA);
    uniforms.set("u_clusterLightIndices", EMPTY_CLUSTER_LIGHT_INDICES);
    return;
  }
  if (legacySwitch) uniforms.set("u_clusteredLightEnabled", 1);
  uniforms.set("u_clusterGridSize", [clustered.diagnostics.gridWidth, clustered.diagnostics.gridHeight]);
  uniforms.set("u_clusterViewportSize", [
    clustered.diagnostics.viewportWidth,
    clustered.diagnostics.viewportHeight
  ]);
  uniforms.set("u_clusterLightData", clustered.lightData);
  uniforms.set("u_clusterLightIndices", clustered.lightIndices);
}

export function toFloat32Array(values: Float32Array | readonly number[], expectedLength: number, name: string, label: string | undefined): Float32Array {
  const source = values instanceof Float32Array ? values : new Float32Array(values);
  if (source.length !== expectedLength || !isFiniteArrayLike(source)) {
    throw new RenderDeviceError(`${name} must contain ${expectedLength} finite values`, "FORWARD_POINT_SHADOW_MAP_CONTRACT", {
      label,
      length: source.length,
      expectedLength
    });
  }
  return source;
}

export function packForwardShadowPcfSamples(filterKernel: ShadowFilterKernel, label: string | undefined): Float32Array {
  const cached = packedPcfSamplesCache.get(filterKernel);
  if (cached !== undefined) return cached;
  const samples = filterKernel.samples;
  if (samples.length < 1 || samples.length > MAX_FORWARD_SHADOW_PCF_SAMPLES) {
    throw new RenderDeviceError("Forward shadow-map PCF kernel must contain 1 to 32 samples", "FORWARD_SHADOW_MAP_CONTRACT", {
      label,
      samples: samples.length
    });
  }
  const packed = new Float32Array(MAX_FORWARD_SHADOW_PCF_SAMPLES * 4);
  let weightSum = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index]!;
    if (!Number.isFinite(sample.x) || !Number.isFinite(sample.y) || !Number.isFinite(sample.weight) || sample.weight < 0) {
      throw new RenderDeviceError("Forward shadow-map PCF samples must contain finite offsets and non-negative weights", "FORWARD_SHADOW_MAP_CONTRACT", {
        label,
        sample
      });
    }
    const offset = index * 4;
    packed[offset] = sample.x;
    packed[offset + 1] = sample.y;
    packed[offset + 2] = sample.weight;
    weightSum += sample.weight;
  }
  if (weightSum <= 0) {
    throw new RenderDeviceError("Forward shadow-map PCF sample weights must sum to a positive value", "FORWARD_SHADOW_MAP_CONTRACT", {
      label,
      weightSum
    });
  }
  packedPcfSamplesCache.set(filterKernel, packed);
  return packed;
}

export function validatePointShadowFaceRects(faceRects: Float32Array, label: string | undefined): void {
  for (let offset = 0; offset < faceRects.length; offset += 4) {
    const x = faceRects[offset]!;
    const y = faceRects[offset + 1]!;
    const w = faceRects[offset + 2]!;
    const h = faceRects[offset + 3]!;
    if (
      !Number.isFinite(x) || x < 0 || x > 1 ||
      !Number.isFinite(y) || y < 0 || y > 1 ||
      !Number.isFinite(w) || w <= 0 || w > 1 ||
      !Number.isFinite(h) || h <= 0 || h > 1
    ) {
      throw new RenderDeviceError("Forward point-shadow face rects must be normalized atlas rectangles", "FORWARD_POINT_SHADOW_MAP_CONTRACT", {
        label,
        face: offset / 4,
        rect: [x, y, w, h]
      });
    }
  }
}

export const DEFAULT_FORWARD_SHADOW_FILTER_KERNEL = createShadowFilterKernel({ filter: "pcf", pcfRadius: 1, pcfSamples: 9 });

function renderItemLocalCenter(item: RenderItem): readonly [number, number, number] {
  if (item.boundingBoxCenter) return item.boundingBoxCenter;
  const { geometry, morphTargets, morphWeights } = item;
  let bounds = geometry.bounds;
  // The geometry envelope includes shapes the current draw may never occupy.
  if (geometry.morphTargets?.length && geometry.vertexBuffer.format.hasAttribute("position")) {
    bounds = morphTargets?.length && morphWeights?.some((weight) => weight !== 0)
      ? computeMorphTargetWeightedBounds(geometry, morphTargets, morphWeights)
      : computeBounds(geometry.getAttributeBuffer("position"));
  }
  return [(bounds.min[0] + bounds.max[0]) / 2, (bounds.min[1] + bounds.max[1]) / 2, (bounds.min[2] + bounds.max[2]) / 2];
}

export function renderItemWorldCenter(item: RenderItem): readonly [number, number, number] {
  const local = renderItemLocalCenter(item);
  const matrix = item.modelMatrix;
  if (!matrix || matrix.length < 16) return local;
  return [
    matrix[0]! * local[0] + matrix[4]! * local[1] + matrix[8]! * local[2] + matrix[12]!,
    matrix[1]! * local[0] + matrix[5]! * local[1] + matrix[9]! * local[2] + matrix[13]!,
    matrix[2]! * local[0] + matrix[6]! * local[1] + matrix[10]! * local[2] + matrix[14]!
  ];
}

const forwardFallbackWarnings = new Set<string>();

/** §3.3 — clustered-light setup extracted from ForwardPass.execute(). */
export function resolveForwardClusteredLighting(
  lights: readonly CollectedLight[] | undefined,
  width: number,
  height: number,
  cameraViewProjectionMatrix: Float32Array | readonly number[] | undefined,
  pool?: ClusteredForwardTexturePool,
  options: ClusteredForwardLightingOptions = {}
): ClusteredForwardLightingResources | null {
  // T0-27: the forward pass uploads direct lights through `LightUniforms.pack`
  // (MAX_DIRECT_LIGHTS = 16) into `u_lightData[96]` (16 × 6 vec4). The 32-light
  // AuraLights std140 block has no program consuming it yet, so clustering must
  // engage above 16 with the flag on as well; a 32 threshold silently dropped
  // lights 17-32. Raise this only together with the pack cap and the shader
  // array once the AuraLights block program exists. Flag-off is unchanged (16).
  const count = lights?.length ?? 0;
  const requested = count > FORWARD_DIRECT_LIGHT_CAPACITY || (count > 0 && options.enabled === true);
  let admitted = requested;
  const finiteLights = requested && cameraViewProjectionMatrix && lights?.some(light => light.kind !== "directional" && light.range > 0);
  const policy = { ...options, depthSlices: options.depthSlices ?? (finiteLights ? 8 : 1), pool };
  if (requested) {
    try {
      if (options.enabled === false) throw new RangeError("Clustered lighting disabled");
      if (count > 64 && lights?.some(light => light.photometricProfile)) {
        throw new RangeError("Clustered photometric table supports 64 light occurrences");
      }
      clusterCapacity(count, width, height, policy, !!cameraViewProjectionMatrix);
    } catch (error) {
      if (options.fallback === "error") throw error;
      admitted = false;
      const message = `${String(error)}. Using forward lighting, dropping ${Math.max(0, count - FORWARD_DIRECT_LIGHT_CAPACITY)} occurrences.`;
      if (options.onWarning) options.onWarning(message);
      else if (!forwardFallbackWarnings.has(message)) {
        forwardFallbackWarnings.add(message);
        console.warn(message);
      }
    }
  }
  const clustered = admitted
    ? createClusteredForwardLighting(
        lights ?? [],
        width,
        height,
        cameraViewProjectionMatrix,
        policy
      )
    : null;
  // The caller cannot own the cluster until this function returns. In
  // particular, ForwardPass's finally cannot see it if flag or counter
  // evaluation throws before the assignment completes.
  try {
    if (rendererQrFlags().on("A3D_QR_LIGHTING")) {
      recordAuraLightsCounters(forwardLightCounters(count, clustered !== null));
    }
    return clustered;
  } catch (error) {
    if (clustered) {
      try {
        clustered.dispose();
      } catch {
        // The owner currently disposes its textures in sequence, so a failed
        // first disposal can leave the other untouched. Best-effort fallback
        // only for its still-live textures, once per distinct shared texture.
        let dataTexture: ClusteredForwardLightingResources["lightData"]["texture"] = null;
        try {
          dataTexture = clustered.lightData.texture;
          if (dataTexture && !dataTexture.disposed) dataTexture.dispose();
        } catch { /* Continue with the other texture. */ }
        try {
          const indexTexture = clustered.lightIndices.texture;
          if (indexTexture && indexTexture !== dataTexture && !indexTexture.disposed) indexTexture.dispose();
        } catch { /* Preserve the original error. */ }
      }
    }
    throw error;
  }
}

/** T0-27: direct-light capacity of the forward uniform path (pack cap = shader array). */
export const FORWARD_DIRECT_LIGHT_CAPACITY = MAX_DIRECT_LIGHTS;

/**
 * T0-27 / C-28: lights the forward pass loses to a capacity cap. Clustered
 * shading reads every light from the cluster texture; the uniform path keeps
 * at most `FORWARD_DIRECT_LIGHT_CAPACITY`.
 */
export function forwardLightCounters(
  lightCount: number,
  clustered: boolean
): { lightsEvaluated: number; lightsDroppedByCap: number } {
  return {
    lightsEvaluated: lightCount,
    lightsDroppedByCap: clustered ? 0 : Math.max(0, lightCount - FORWARD_DIRECT_LIGHT_CAPACITY)
  };
}
