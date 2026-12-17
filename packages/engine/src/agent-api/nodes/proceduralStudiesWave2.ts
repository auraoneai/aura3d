/**
 * Aura3D 6.4.0 (WP-07) — Public pure builders for Shader Studies Wave 2,
 * Stochastic Hex-Tiling (`tslHexTileSample`, `materialHexTile`), Silhouette
 * Parallax Occlusion Mapping (`materialSilhouetteRelief`), 15 Composable Wear
 * Layers (`materialWearLayer`), 48 Procedural Studies (`materialStudy`), and
 * Refractive Optics (`materialGemstone`, `materialSoapBubble`,
 * `materialIceCrystal`, `materialLavaCrust`, `materialBioluminescent`,
 * `materialSlimeGel`).
 *
 * Pure, zero top-level side-effect builders returning standard `AuraMaterialSpec`
 * and portable `TslNode` graphs lowering identically to WebGL2 GLSL ES 3.00 and
 * WebGPU WGSL.
 */

import type {
  AuraColor,
  AuraCustomMaterialSpec,
  AuraCustomUniformSpec,
  AuraMaterialSpec,
  AuraTextureRef
} from "./types.js";
import {
  assertPureCustomMaterialSpec,
  isAuraTextureRefPure,
  parsePureAuraColorLinear
} from "../sceneMathCore.js";
import { tsl, TslNode, type TslInput } from "./tsl/index.js";
import { toNode } from "./tsl/ir.js";
import {
  ANISOTROPIC_NOISE_GLSL_CHUNK,
  ANISOTROPIC_NOISE_WGSL_CHUNK,
  anisotropicNoise,
  blendHexTileSamples,
  createBioluminescentShaderSpec,
  createGemstoneShaderSpec,
  createGlslStudyShaderSpec,
  createHexTilingShaderSpec,
  createIceCrystalShaderSpec,
  createLavaCrustShaderSpec,
  createSilhouetteReliefShaderSpec,
  createSlimeGelShaderSpec,
  createSoapBubbleShaderSpec,
  createWearLayerShaderSpec,
  evaluateBelcourBarlaThinFilm,
  evaluateBioluminescentPulse,
  evaluateBlackbodyKelvin,
  evaluateGemstoneDispersion,
  evaluateHexTileWeights,
  evaluateSilhouettePomRay,
  evaluateWearLayerMask,
  GEMSTONE_PRESET_NAMES,
  GEMSTONE_PRESETS,
  GLSL_STUDY_CATALOG,
  GLSL_STUDY_FAMILIES,
  GLSL_STUDY_IDS,
  HEX_TILING_GLSL_CHUNK,
  HEX_TILING_WGSL_CHUNK,
  normalizeBioluminescentOptions,
  normalizeGemstoneOptions,
  normalizeGlslStudyOptions,
  normalizeIceCrystalOptions,
  normalizeLavaCrustOptions,
  normalizeSilhouetteReliefOptions,
  normalizeSlimeGelOptions,
  normalizeSoapBubbleOptions,
  normalizeWearLayerOptions,
  SILHOUETTE_POM_GLSL_CHUNK,
  SILHOUETTE_POM_WGSL_CHUNK,
  SPOM_MAX_DEPTH,
  SPOM_MAX_REFINEMENT_STEPS,
  SPOM_MAX_STEPS,
  SPOM_MIN_DEPTH,
  SPOM_MIN_STEPS,
  WAVELET_NOISE_3D_GLSL_CHUNK,
  WAVELET_NOISE_3D_WGSL_CHUNK,
  waveletNoise3D,
  WEAR_LAYER_KINDS,
  WEAR_LAYER_PROFILES,
  type AnisotropicNoiseOptions,
  type BelcourBarlaResult,
  type BioluminescentOptions,
  type BlackbodyKelvinResult,
  type GemstoneDispersionResult,
  type GemstoneOptions,
  type GemstonePreset,
  type GemstonePresetProfile,
  type GlslStudyFamily,
  type GlslStudyId,
  type GlslStudyOptions,
  type GlslStudyProfile,
  type HexSpomShaderSpec,
  type HexTileBlendOptions,
  type HexTileEvalOptions,
  type HexTileEvaluation,
  type HexTileTapSample,
  type HexTilingShaderOptions,
  type IceCrystalOptions,
  type LavaCrustOptions,
  type NormalizedBioluminescentOptions,
  type NormalizedGemstoneOptions,
  type NormalizedGlslStudyOptions,
  type NormalizedIceCrystalOptions,
  type NormalizedLavaCrustOptions,
  type NormalizedSilhouetteReliefOptions,
  type NormalizedSlimeGelOptions,
  type NormalizedSoapBubbleOptions,
  type NormalizedWearLayerOptions,
  type OpticsShaderSpec,
  type RefractiveOpticsShaderId,
  type SilhouettePomRayResult,
  type SilhouetteReliefOptions,
  type SlimeGelOptions,
  type SoapBubbleOptions,
  type Wave2ShaderSpec,
  type WaveletNoise3DOptions,
  type WearLayerEvalResult,
  type WearLayerKind,
  type WearLayerOptions,
  type WearLayerProfile
} from "@aura3d/rendering";

export {
  ANISOTROPIC_NOISE_GLSL_CHUNK,
  ANISOTROPIC_NOISE_WGSL_CHUNK,
  anisotropicNoise,
  blendHexTileSamples,
  createBioluminescentShaderSpec,
  createGemstoneShaderSpec,
  createGlslStudyShaderSpec,
  createHexTilingShaderSpec,
  createIceCrystalShaderSpec,
  createLavaCrustShaderSpec,
  createSilhouetteReliefShaderSpec,
  createSlimeGelShaderSpec,
  createSoapBubbleShaderSpec,
  createWearLayerShaderSpec,
  evaluateBelcourBarlaThinFilm,
  evaluateBioluminescentPulse,
  evaluateBlackbodyKelvin,
  evaluateGemstoneDispersion,
  evaluateHexTileWeights,
  evaluateSilhouettePomRay,
  evaluateWearLayerMask,
  GEMSTONE_PRESET_NAMES,
  GEMSTONE_PRESETS,
  GLSL_STUDY_CATALOG,
  GLSL_STUDY_FAMILIES,
  GLSL_STUDY_IDS,
  HEX_TILING_GLSL_CHUNK,
  HEX_TILING_WGSL_CHUNK,
  normalizeBioluminescentOptions,
  normalizeGemstoneOptions,
  normalizeGlslStudyOptions,
  normalizeIceCrystalOptions,
  normalizeLavaCrustOptions,
  normalizeSilhouetteReliefOptions,
  normalizeSlimeGelOptions,
  normalizeSoapBubbleOptions,
  normalizeWearLayerOptions,
  SILHOUETTE_POM_GLSL_CHUNK,
  SILHOUETTE_POM_WGSL_CHUNK,
  SPOM_MAX_DEPTH,
  SPOM_MAX_REFINEMENT_STEPS,
  SPOM_MAX_STEPS,
  SPOM_MIN_DEPTH,
  SPOM_MIN_STEPS,
  WAVELET_NOISE_3D_GLSL_CHUNK,
  WAVELET_NOISE_3D_WGSL_CHUNK,
  waveletNoise3D,
  WEAR_LAYER_KINDS,
  WEAR_LAYER_PROFILES
};

export type {
  AnisotropicNoiseOptions,
  BelcourBarlaResult,
  BioluminescentOptions,
  BlackbodyKelvinResult,
  GemstoneDispersionResult,
  GemstoneOptions,
  GemstonePreset,
  GemstonePresetProfile,
  GlslStudyFamily,
  GlslStudyId,
  GlslStudyOptions,
  GlslStudyProfile,
  HexSpomShaderSpec,
  HexTileBlendOptions,
  HexTileEvalOptions,
  HexTileEvaluation,
  HexTileTapSample,
  HexTilingShaderOptions,
  IceCrystalOptions,
  LavaCrustOptions,
  NormalizedBioluminescentOptions,
  NormalizedGemstoneOptions,
  NormalizedGlslStudyOptions,
  NormalizedIceCrystalOptions,
  NormalizedLavaCrustOptions,
  NormalizedSilhouetteReliefOptions,
  NormalizedSlimeGelOptions,
  NormalizedSoapBubbleOptions,
  NormalizedWearLayerOptions,
  OpticsShaderSpec,
  RefractiveOpticsShaderId,
  SilhouettePomRayResult,
  SilhouetteReliefOptions,
  SlimeGelOptions,
  SoapBubbleOptions,
  Wave2ShaderSpec,
  WaveletNoise3DOptions,
  WearLayerEvalResult,
  WearLayerKind,
  WearLayerOptions,
  WearLayerProfile
};

export type AuraGlslStudyId = GlslStudyId;

export interface AuraHexTileSampleOptions {
  /** Blend softness in (0, 1] (default 0.35). */
  readonly blend?: number;
  /** Apply deterministic per-cell random rotation to UVs and mip gradients (default true). */
  readonly rotation?: boolean;
  /** Preserve texture contrast via variance-preserving Heitz-Neyret gain (default true). */
  readonly histogramPreserve?: boolean;
  /** Deterministic lattice seed (default 0). */
  readonly seed?: number;
  /** Optional explicit sampler uniform name. */
  readonly name?: string;
}

export interface AuraHexTileOptions {
  readonly scale?: number;
  readonly blend?: number;
  readonly rotation?: boolean;
  readonly histogramPreserve?: boolean;
  readonly seed?: number;
  readonly texture?: AuraTextureRef;
  readonly baseColor?: AuraColor | readonly [number, number, number];
  readonly roughness?: number;
  readonly metallic?: number;
}

export interface AuraSilhouetteReliefOptions {
  readonly heightMap?: AuraTextureRef;
  readonly albedoMap?: AuraTextureRef;
  readonly baseColor?: AuraColor | readonly [number, number, number];
  readonly depth?: number;
  readonly steps?: number;
  readonly refinementSteps?: number;
  readonly clipSilhouette?: boolean;
  readonly uvBounds?: readonly [number, number, number, number];
  readonly tileScale?: number;
  readonly selfShadow?: boolean;
  readonly roughness?: number;
}

export interface AuraWearLayerOptions {
  readonly kind: WearLayerKind;
  readonly amount?: number;
  readonly seed?: number;
  readonly scale?: number;
  readonly color?: AuraColor | readonly [number, number, number];
  readonly baseColor?: AuraColor | readonly [number, number, number];
  readonly baseRoughness?: number;
  readonly baseMetallic?: number;
  readonly baseTexture?: AuraTextureRef;
}

export interface AuraGlslStudyOptions {
  readonly scale?: number;
  readonly seed?: number;
  readonly color?: AuraColor | readonly [number, number, number];
  readonly accentColor?: AuraColor | readonly [number, number, number];
  readonly speed?: number;
  readonly roughness?: number;
  readonly metallic?: number;
}

export interface AuraGemstoneOptions {
  readonly preset?: GemstonePreset;
  readonly bounces?: number;
  readonly ior?: number;
  readonly dispersion?: number;
  readonly spectralBands?: 3 | 6;
  readonly color?: AuraColor | readonly [number, number, number];
}

export interface AuraSoapBubbleOptions {
  readonly filmThicknessNm?: readonly [number, number];
  readonly swirlSpeed?: number;
  readonly filmIor?: number;
  readonly baseOpacity?: number;
}

export interface AuraIceCrystalOptions {
  readonly crackDepth?: number;
  readonly frostAmount?: number;
  readonly subsurfaceColor?: AuraColor | readonly [number, number, number];
  readonly bubbles?: number;
  readonly ior?: number;
}

export interface AuraLavaCrustOptions {
  readonly flowSpeed?: number;
  readonly crustRatio?: number;
  readonly temperatureK?: number;
  readonly scale?: number;
}

export interface AuraBioluminescentOptions {
  readonly pulseHz?: number;
  readonly veinColor?: AuraColor | readonly [number, number, number];
  readonly baseColor?: AuraColor | readonly [number, number, number];
  readonly translucency?: number;
  readonly scale?: number;
}

export interface AuraSlimeGelOptions {
  readonly wobble?: number;
  readonly color?: AuraColor | readonly [number, number, number];
  readonly transmission?: number;
  readonly ior?: number;
}

/* -------------------------------------------------------------------------- */
/* Internal Pure Lowering Helpers                                             */
/* -------------------------------------------------------------------------- */

function resolveColorInput(
  color: AuraColor | readonly [number, number, number] | undefined
): readonly [number, number, number] | undefined {
  if (color === undefined) return undefined;
  if (Array.isArray(color)) {
    return color as readonly [number, number, number];
  }
  const [r, g, b] = parsePureAuraColorLinear(color as AuraColor);
  return [r, g, b] as const;
}

function lowerPortableSpec(
  spec: HexSpomShaderSpec | Wave2ShaderSpec | OpticsShaderSpec,
  owner: string,
  textureValues?: Readonly<Record<string, AuraTextureRef>>,
  userData?: Readonly<Record<string, unknown>>
): AuraMaterialSpec {
  const uniforms: Record<string, AuraCustomUniformSpec> = {};
  for (const [name, u] of Object.entries(spec.uniforms)) {
    if (u.type === "texture2d") {
      const bound = textureValues?.[name];
      uniforms[name] = (
        bound !== undefined ? { type: "texture2d", value: bound } : { type: "texture2d" }
      ) as AuraCustomUniformSpec;
    } else {
      uniforms[name] = {
        type: u.type,
        value: Array.isArray(u.value) ? [...u.value] : u.value
      } as AuraCustomUniformSpec;
    }
  }

  const custom: AuraCustomMaterialSpec = {
    glsl: { vertex: spec.glsl.vertex, fragment: spec.glsl.fragment },
    wgsl: { vertex: spec.wgsl.vertex, fragment: spec.wgsl.fragment },
    uniforms,
    ...(spec.transparent !== undefined ? { transparent: spec.transparent } : {}),
    ...(spec.depthWrite !== undefined ? { depthWrite: spec.depthWrite } : {}),
    ...(spec.doubleSided ? { side: "double" as const } : {})
  };

  assertPureCustomMaterialSpec(custom, owner);
  return {
    kind: "custom",
    custom,
    ...(spec.doubleSided ? { doubleSided: true } : {}),
    ...(userData !== undefined ? { userData: { ...userData } } : {})
  };
}

function extractBaseMaterialHints(baseSpec?: AuraMaterialSpec): {
  readonly texture?: AuraTextureRef;
  readonly baseColor?: AuraColor;
  readonly roughness?: number;
  readonly metallic?: number;
} {
  if (!baseSpec || typeof baseSpec !== "object") return {};
  const rec = baseSpec as unknown as Record<string, unknown>;
  return {
    ...(isAuraTextureRefPure(rec.texture) ? { texture: rec.texture as AuraTextureRef } : {}),
    ...(typeof rec.color === "string" ? { baseColor: rec.color as AuraColor } : {}),
    ...(typeof rec.roughness === "number" && Number.isFinite(rec.roughness) ? { roughness: rec.roughness } : {}),
    ...(typeof rec.metalness === "number" && Number.isFinite(rec.metalness) ? { metallic: rec.metalness } : {})
  };
}

/* -------------------------------------------------------------------------- */
/* 1. TSL Stochastic Hex-Tile Sampler (`tsl.hexTileSample`)                   */
/* -------------------------------------------------------------------------- */

/**
 * Portable 3-tap Neyret/MaterialX Stochastic Hex-Tiling TSL node (`vec4`)
 * using explicit screen-space mip gradients (`dFdx`/`dFdy`) and a single shared
 * sampler binding so it lowers identically to WebGL2 GLSL ES 3.00 and WebGPU WGSL.
 */
export function tslHexTileSample(
  tex: unknown,
  uvInput?: TslInput,
  options: AuraHexTileSampleOptions = {}
): TslNode {
  const blend = options.blend ?? 0.35;
  if (typeof blend !== "number" || !Number.isFinite(blend) || blend <= 0 || blend > 1) {
    throw new RangeError(`tsl.hexTileSample: "blend" must be in (0, 1] (got ${String(blend)}).`);
  }
  const seed = options.seed ?? 0;
  if (typeof seed !== "number" || !Number.isFinite(seed)) {
    throw new RangeError(`tsl.hexTileSample: "seed" must be a finite number (got ${String(seed)}).`);
  }
  const enableRot = options.rotation ?? true;
  const histogramPreserve = options.histogramPreserve ?? true;
  if (options.name !== undefined && !/^[A-Za-z_]\w*$/.test(options.name)) {
    throw new RangeError(`tsl.hexTileSample: invalid sampler name "${options.name}".`);
  }

  const uv = uvInput === undefined ? tsl.uv() : toNode(uvInput);
  if (uv.type !== "vec2") {
    throw new RangeError(`tsl.hexTileSample: uv must be a vec2 node (got ${uv.type}).`);
  }

  const ddx = tsl.dFdx(uv);
  const ddy = tsl.dFdy(uv);
  const beta = uv.y.mul(1.1547005383792515);
  const alpha = uv.x.sub(uv.y.mul(0.5773502691896257));
  const ab = tsl.vec2(alpha, beta);
  const base = ab.floor();
  const f = ab.sub(base);
  const lower = f.x.add(f.y).lessThanEqual(1.0);

  const c1 = tsl.select(lower, base, base.add(tsl.vec2(1, 1)));
  const c2 = base.add(tsl.vec2(1, 0));
  const c3 = base.add(tsl.vec2(0, 1));
  const b1 = tsl.select(lower, tsl.float(1).sub(f.x).sub(f.y), f.x.add(f.y).sub(1));
  const b2 = tsl.select(lower, f.x, tsl.float(1).sub(f.y));
  const b3 = tsl.select(lower, f.y, tsl.float(1).sub(f.x));

  const exponent = 1.5 + (1.0 - Math.min(1, Math.max(0.01, blend))) * 14.5;
  const w1Raw = b1.max(1e-6).pow(exponent);
  const w2Raw = b2.max(1e-6).pow(exponent);
  const w3Raw = b3.max(1e-6).pow(exponent);
  const wSum = w1Raw.add(w2Raw).add(w3Raw).max(1e-6);
  const w1 = w1Raw.div(wSum);
  const w2 = w2Raw.div(wSum);
  const w3 = w3Raw.div(wSum);

  const sampler = new TslNode("sampler2D", {
    k: "uniform",
    ...(options.name !== undefined ? { name: options.name } : {}),
    value: tex,
    specType: "texture2d"
  });

  const hash23 = (cell: TslNode): TslNode => {
    const q = cell.add(tsl.vec2(seed * 17.13, seed * 31.71));
    return tsl.vec3(
      q.dot(tsl.vec2(127.1, 311.7)).sin().mul(43758.5453123).fract(),
      q.dot(tsl.vec2(269.5, 183.3)).sin().mul(43758.5453123).fract(),
      q.dot(tsl.vec2(419.2, 371.9)).sin().mul(43758.5453123).fract()
    );
  };

  const rot2 = (v: TslNode, angle: TslNode): TslNode => {
    const c = angle.cos();
    const s = angle.sin();
    return tsl.vec2(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)));
  };

  const tapCell = (cell: TslNode): TslNode => {
    const r = hash23(cell);
    const uvTap = enableRot ? rot2(uv, r.z.mul(Math.PI * 2)).add(r.xy) : uv.add(r.xy);
    const gx = enableRot ? rot2(ddx, r.z.mul(Math.PI * 2)) : ddx;
    const gy = enableRot ? rot2(ddy, r.z.mul(Math.PI * 2)) : ddy;
    return new TslNode("vec4", { k: "texture", sampler, uv: uvTap, gradients: [gx, gy] });
  };

  const blended = tapCell(c1).mul(w1).add(tapCell(c2).mul(w2)).add(tapCell(c3).mul(w3));
  if (!histogramPreserve) return blended;

  const wVec = tsl.vec3(w1, w2, w3);
  const varScale = tsl.inverseSqrt(wVec.dot(wVec).max(1e-5));
  const preservedRgb = blended.rgb.sub(0.5).mul(varScale).add(0.5).clamp(0, 1);
  return tsl.vec4(preservedRgb, blended.a);
}

/* -------------------------------------------------------------------------- */
/* 2. Material Pure Builders (WP-07 Public API)                               */
/* -------------------------------------------------------------------------- */

export function materialHexTile(
  baseSpec?: AuraMaterialSpec,
  options: AuraHexTileOptions = {}
): AuraMaterialSpec {
  const hints = extractBaseMaterialHints(baseSpec);
  const tex = options.texture ?? hints.texture;
  if (tex !== undefined && !isAuraTextureRefPure(tex)) {
    throw new RangeError("materialHexTile: texture must be a valid AuraTextureRef.");
  }
  const resolvedColor = resolveColorInput(options.baseColor ?? hints.baseColor);
  const spec = createHexTilingShaderSpec({
    ...(tex !== undefined ? { texture: tex } : {}),
    ...(options.scale !== undefined ? { scale: options.scale } : {}),
    ...(options.blend !== undefined ? { blend: options.blend } : {}),
    ...(options.rotation !== undefined ? { rotation: options.rotation } : {}),
    ...(options.histogramPreserve !== undefined ? { histogramPreserve: options.histogramPreserve } : {}),
    ...(options.seed !== undefined ? { seed: options.seed } : {}),
    ...(resolvedColor !== undefined ? { baseColor: resolvedColor } : {}),
    ...(options.roughness !== undefined
      ? { roughness: options.roughness }
      : hints.roughness !== undefined
        ? { roughness: hints.roughness }
        : {}),
    ...(options.metallic !== undefined
      ? { metallic: options.metallic }
      : hints.metallic !== undefined
        ? { metallic: hints.metallic }
        : {})
  });
  return lowerPortableSpec(
    spec,
    "materialHexTile",
    tex !== undefined ? { u_albedoMap: tex } : undefined,
    { hexTile: spec.metadata }
  );
}

export function materialSilhouetteRelief(
  options: AuraSilhouetteReliefOptions = {}
): AuraMaterialSpec {
  if (options.heightMap !== undefined && !isAuraTextureRefPure(options.heightMap)) {
    throw new RangeError("materialSilhouetteRelief: heightMap must be a valid AuraTextureRef.");
  }
  if (options.albedoMap !== undefined && !isAuraTextureRefPure(options.albedoMap)) {
    throw new RangeError("materialSilhouetteRelief: albedoMap must be a valid AuraTextureRef.");
  }
  const resolvedColor = resolveColorInput(options.baseColor);
  const spec = createSilhouetteReliefShaderSpec({
    ...(options.heightMap !== undefined ? { heightMap: options.heightMap } : {}),
    ...(options.albedoMap !== undefined ? { albedoMap: options.albedoMap } : {}),
    ...(resolvedColor !== undefined ? { baseColor: resolvedColor } : {}),
    ...(options.depth !== undefined ? { depth: options.depth } : {}),
    ...(options.steps !== undefined ? { steps: options.steps } : {}),
    ...(options.refinementSteps !== undefined ? { refinementSteps: options.refinementSteps } : {}),
    ...(options.clipSilhouette !== undefined ? { clipSilhouette: options.clipSilhouette } : {}),
    ...(options.uvBounds !== undefined ? { uvBounds: options.uvBounds } : {}),
    ...(options.tileScale !== undefined ? { tileScale: options.tileScale } : {}),
    ...(options.selfShadow !== undefined ? { selfShadow: options.selfShadow } : {}),
    ...(options.roughness !== undefined ? { roughness: options.roughness } : {})
  });
  const texBindings: Record<string, AuraTextureRef> = {};
  if (options.heightMap !== undefined) texBindings.u_heightMap = options.heightMap;
  if (options.albedoMap !== undefined) texBindings.u_albedoMap = options.albedoMap;
  return lowerPortableSpec(spec, "materialSilhouetteRelief", texBindings, {
    silhouetteRelief: spec.metadata
  });
}

export function materialWearLayer(
  baseSpec: AuraMaterialSpec | undefined,
  options: AuraWearLayerOptions
): AuraMaterialSpec {
  const hints = extractBaseMaterialHints(baseSpec);
  const baseTex = options.baseTexture ?? hints.texture;
  if (baseTex !== undefined && !isAuraTextureRefPure(baseTex)) {
    throw new RangeError("materialWearLayer: baseTexture must be a valid AuraTextureRef.");
  }
  const wearColor = resolveColorInput(options.color);
  const baseColor = resolveColorInput(options.baseColor ?? hints.baseColor);
  const spec = createWearLayerShaderSpec({
    kind: options.kind,
    ...(options.amount !== undefined ? { amount: options.amount } : {}),
    ...(options.seed !== undefined ? { seed: options.seed } : {}),
    ...(options.scale !== undefined ? { scale: options.scale } : {}),
    ...(wearColor !== undefined ? { color: wearColor } : {}),
    ...(baseColor !== undefined ? { baseColor } : {}),
    ...(options.baseRoughness !== undefined
      ? { baseRoughness: options.baseRoughness }
      : hints.roughness !== undefined
        ? { baseRoughness: hints.roughness }
        : {}),
    ...(options.baseMetallic !== undefined
      ? { baseMetallic: options.baseMetallic }
      : hints.metallic !== undefined
        ? { baseMetallic: hints.metallic }
        : {}),
    ...(baseTex !== undefined ? { baseTexture: baseTex } : {})
  });
  return lowerPortableSpec(
    spec,
    "materialWearLayer",
    baseTex !== undefined ? { u_baseMap: baseTex } : undefined,
    { wearLayer: spec.metadata }
  );
}

export function materialStudy(
  id: AuraGlslStudyId,
  options: AuraGlslStudyOptions = {}
): AuraMaterialSpec {
  const color = resolveColorInput(options.color);
  const accentColor = resolveColorInput(options.accentColor);
  const spec = createGlslStudyShaderSpec(id, {
    ...(options.scale !== undefined ? { scale: options.scale } : {}),
    ...(options.seed !== undefined ? { seed: options.seed } : {}),
    ...(color !== undefined ? { color } : {}),
    ...(accentColor !== undefined ? { accentColor } : {}),
    ...(options.speed !== undefined ? { speed: options.speed } : {}),
    ...(options.roughness !== undefined ? { roughness: options.roughness } : {}),
    ...(options.metallic !== undefined ? { metallic: options.metallic } : {})
  });
  return lowerPortableSpec(spec, "materialStudy", undefined, { study: spec.metadata });
}

export function materialGemstone(options: AuraGemstoneOptions = {}): AuraMaterialSpec {
  const color = resolveColorInput(options.color);
  const spec = createGemstoneShaderSpec({
    ...(options.preset !== undefined ? { preset: options.preset } : {}),
    ...(options.bounces !== undefined ? { bounces: options.bounces } : {}),
    ...(options.ior !== undefined ? { ior: options.ior } : {}),
    ...(options.dispersion !== undefined ? { dispersion: options.dispersion } : {}),
    ...(options.spectralBands !== undefined ? { spectralBands: options.spectralBands } : {}),
    ...(color !== undefined ? { color } : {})
  });
  return lowerPortableSpec(spec, "materialGemstone", undefined, { gemstone: spec.metadata });
}

export function materialSoapBubble(options: AuraSoapBubbleOptions = {}): AuraMaterialSpec {
  const spec = createSoapBubbleShaderSpec(options);
  return lowerPortableSpec(spec, "materialSoapBubble", undefined, { soapBubble: spec.metadata });
}

export function materialIceCrystal(options: AuraIceCrystalOptions = {}): AuraMaterialSpec {
  const subsurfaceColor = resolveColorInput(options.subsurfaceColor);
  const spec = createIceCrystalShaderSpec({
    ...(options.crackDepth !== undefined ? { crackDepth: options.crackDepth } : {}),
    ...(options.frostAmount !== undefined ? { frostAmount: options.frostAmount } : {}),
    ...(subsurfaceColor !== undefined ? { subsurfaceColor } : {}),
    ...(options.bubbles !== undefined ? { bubbles: options.bubbles } : {}),
    ...(options.ior !== undefined ? { ior: options.ior } : {})
  });
  return lowerPortableSpec(spec, "materialIceCrystal", undefined, { iceCrystal: spec.metadata });
}

export function materialLavaCrust(options: AuraLavaCrustOptions = {}): AuraMaterialSpec {
  const spec = createLavaCrustShaderSpec(options);
  return lowerPortableSpec(spec, "materialLavaCrust", undefined, { lavaCrust: spec.metadata });
}

export function materialBioluminescent(options: AuraBioluminescentOptions = {}): AuraMaterialSpec {
  const veinColor = resolveColorInput(options.veinColor);
  const baseColor = resolveColorInput(options.baseColor);
  const spec = createBioluminescentShaderSpec({
    ...(options.pulseHz !== undefined ? { pulseHz: options.pulseHz } : {}),
    ...(veinColor !== undefined ? { veinColor } : {}),
    ...(baseColor !== undefined ? { baseColor } : {}),
    ...(options.translucency !== undefined ? { translucency: options.translucency } : {}),
    ...(options.scale !== undefined ? { scale: options.scale } : {})
  });
  return lowerPortableSpec(spec, "materialBioluminescent", undefined, { bioluminescent: spec.metadata });
}

export function materialSlimeGel(options: AuraSlimeGelOptions = {}): AuraMaterialSpec {
  const color = resolveColorInput(options.color);
  const spec = createSlimeGelShaderSpec({
    ...(options.wobble !== undefined ? { wobble: options.wobble } : {}),
    ...(color !== undefined ? { color } : {}),
    ...(options.transmission !== undefined ? { transmission: options.transmission } : {}),
    ...(options.ior !== undefined ? { ior: options.ior } : {})
  });
  return lowerPortableSpec(spec, "materialSlimeGel", undefined, { slimeGel: spec.metadata });
}
