/**
 * Aura3D 6.4.2 — Character Realism Quartet (WP-05) one-line pure builders:
 * - `materialFurShells`: multi-layer instanced GPU shell fur
 * - `materialHairKajiyaKay`: Kajiya-Kay / Scheuermann dual-lobe anisotropic hair
 * - `materialRealisticEye`: zero-texture procedural Voronoi parallax eyeball
 * - `materialSubsurface`: Filament single-pass subsurface scattering (5 presets)
 * - `effectsSeparableSSS`: Jimenez 2-pass depth-aware screen-space SSS diffusion
 * - `materialVelvet`: Estevez-Kulla Charlie microfiber velvet sheen + Neubelt visibility
 *
 * Pure, zero top-level side-effect builders returning standard `AuraMaterialSpec`
 * and `AuraCustomPostPass` specs compatible with `primitives.*`, `scene(...)`,
 * and `app.post.addPostPass(...)`.
 */

import type { AuraCustomPostPass, AuraPostPassOrder } from "../../contracts/post.js";
import type {
  AuraColor,
  AuraCustomMaterialSpec,
  AuraCustomUniformSpec,
  AuraMaterialSpec,
  AuraTextureRef
} from "../nodes/types.js";
import { assertPureCustomMaterialSpec } from "../sceneMathCore.js";
import { parsePureAuraColorLinear } from "../linearColorPure.js";
import { isAuraTextureRefPure } from "../textureRefPure.js";
import { postEffectBuilders } from "../nodes/effects.post.js";
import {
  buildSeparableSSSUniforms,
  computeCorneaF0,
  computeFurRootToTipAo,
  computeFurShellHeight,
  computeFurStrandRadius,
  computeIrisParallaxOffset,
  computeSeparableSSSKernel,
  createFurShellsShaderSpec,
  createHairKajiyaKayFringePassSpec,
  createHairKajiyaKayShaderSpec,
  createRealisticEyeShaderSpec,
  createSeparableSSSPass,
  createSubsurfaceShaderSpec,
  createVelvetShaderSpec,
  evaluateCharlieNdf,
  evaluateCharlieSheenBrdf,
  evaluateKajiyaKayLobe,
  evaluateNeubeltVisibility,
  evaluateSinglePassSubsurface,
  normalizeFurShellsOptions,
  normalizeHairKajiyaKayOptions,
  normalizeRealisticEyeOptions,
  normalizeSeparableSSSOptions,
  normalizeSubsurfaceOptions,
  normalizeVelvetOptions,
  SEPARABLE_SSS_GLSL,
  SEPARABLE_SSS_GLSL_BODY,
  SEPARABLE_SSS_WGSL,
  shiftHairTangent,
  SUBSURFACE_PRESETS,
  type CharacterColorInput,
  type CharacterRealismShaderId,
  type CharacterRealismShaderSpec,
  type CharacterUniformSpec,
  type CharacterUniformType,
  type FurShellsOptions,
  type HairFringeMode,
  type HairKajiyaKayOptions,
  type NormalizedFurShellsOptions,
  type NormalizedHairKajiyaKayOptions,
  type NormalizedRealisticEyeOptions,
  type NormalizedSeparableSSSOptions,
  type NormalizedSubsurfaceOptions,
  type NormalizedVelvetOptions,
  type RealisticEyeOptions,
  type SeparableSSSDirectionPassDescriptor,
  type SeparableSSSKernelTap,
  type SeparableSSSOptions,
  type SeparableSSSPassDescriptor,
  type SubsurfaceOptions,
  type SubsurfacePreset,
  type SubsurfacePresetProfile,
  type VelvetOptions
} from "@aura3d/rendering";

export {
  buildSeparableSSSUniforms,
  computeCorneaF0,
  computeFurRootToTipAo,
  computeFurShellHeight,
  computeFurStrandRadius,
  computeIrisParallaxOffset,
  computeSeparableSSSKernel,
  createFurShellsShaderSpec,
  createHairKajiyaKayFringePassSpec,
  createHairKajiyaKayShaderSpec,
  createRealisticEyeShaderSpec,
  createSeparableSSSPass,
  createSubsurfaceShaderSpec,
  createVelvetShaderSpec,
  evaluateCharlieNdf,
  evaluateCharlieSheenBrdf,
  evaluateKajiyaKayLobe,
  evaluateNeubeltVisibility,
  evaluateSinglePassSubsurface,
  normalizeFurShellsOptions,
  normalizeHairKajiyaKayOptions,
  normalizeRealisticEyeOptions,
  normalizeSeparableSSSOptions,
  normalizeSubsurfaceOptions,
  normalizeVelvetOptions,
  SEPARABLE_SSS_GLSL,
  SEPARABLE_SSS_GLSL_BODY,
  SEPARABLE_SSS_WGSL,
  shiftHairTangent,
  SUBSURFACE_PRESETS
};

export type {
  CharacterColorInput,
  CharacterRealismShaderId,
  CharacterRealismShaderSpec,
  CharacterUniformSpec,
  CharacterUniformType,
  FurShellsOptions,
  HairFringeMode,
  HairKajiyaKayOptions,
  NormalizedFurShellsOptions,
  NormalizedHairKajiyaKayOptions,
  NormalizedRealisticEyeOptions,
  NormalizedSeparableSSSOptions,
  NormalizedSubsurfaceOptions,
  NormalizedVelvetOptions,
  RealisticEyeOptions,
  SeparableSSSDirectionPassDescriptor,
  SeparableSSSKernelTap,
  SeparableSSSOptions,
  SeparableSSSPassDescriptor,
  SubsurfaceOptions,
  SubsurfacePreset,
  SubsurfacePresetProfile,
  VelvetOptions
};

export type AuraCharacterColorInput = AuraColor | readonly [number, number, number];

export interface AuraFurShellsOptions
  extends Omit<FurShellsOptions, "rootColor" | "tipColor" | "hasCombFlow"> {
  readonly rootColor?: AuraCharacterColorInput;
  readonly tipColor?: AuraCharacterColorInput;
  /** Optional tangent-plane RG comb flow map (`AuraTextureRef`) biasing shell extrusion and strand lean. */
  readonly combFlow?: AuraTextureRef;
}

export interface AuraHairKajiyaKayOptions
  extends Omit<HairKajiyaKayOptions, "rootColor" | "tipColor" | "secondaryTint"> {
  readonly rootColor?: AuraCharacterColorInput;
  readonly tipColor?: AuraCharacterColorInput;
  readonly secondaryTint?: AuraCharacterColorInput;
}

export interface AuraRealisticEyeOptions
  extends Omit<RealisticEyeOptions, "irisColor" | "limbusColor" | "scleraColor"> {
  readonly irisColor?: AuraCharacterColorInput;
  readonly limbusColor?: AuraCharacterColorInput;
  readonly scleraColor?: AuraCharacterColorInput;
}

export interface AuraSubsurfaceOptions extends Omit<SubsurfaceOptions, "color" | "scatterColor"> {
  readonly color?: AuraCharacterColorInput;
  readonly scatterColor?: AuraCharacterColorInput;
}

export interface AuraSeparableSSSOptions extends Omit<SeparableSSSOptions, "falloff" | "strength"> {
  readonly falloff?: AuraCharacterColorInput;
  readonly strength?: AuraCharacterColorInput;
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
}

export interface AuraSeparableSSSPass extends AuraCustomPostPass {
  /** Pass 1: depth-aware horizontal Jimenez Gaussian skin diffusion pass (`[1, 0]`). */
  readonly horizontal: AuraCustomPostPass;
  /** Pass 2: depth-aware vertical Jimenez Gaussian skin diffusion pass (`[0, 1]`). */
  readonly vertical: AuraCustomPostPass;
  /** Ordered 2-pass tuple `[horizontal, vertical]` for `effects.chain` or sequential `addPostPass`. */
  readonly passes: readonly [AuraCustomPostPass, AuraCustomPostPass];
  /** Normalized 11-tap symmetric Jimenez diffusion kernel (per-channel weights sum to 1.0). */
  readonly kernel: readonly SeparableSSSKernelTap[];
  readonly options: NormalizedSeparableSSSOptions;
}

export interface AuraVelvetOptions extends Omit<VelvetOptions, "color" | "sheenColor"> {
  readonly color?: AuraCharacterColorInput;
  readonly sheenColor?: AuraCharacterColorInput;
}

function resolveColor(color: AuraCharacterColorInput | undefined): CharacterColorInput | undefined {
  if (color === undefined) return undefined;
  if (Array.isArray(color)) {
    return color as readonly [number, number, number];
  }
  const [r, g, b] = parsePureAuraColorLinear(color as AuraColor);
  return [r, g, b] as const;
}

function lowerCharacterMaterialSpec(
  spec: CharacterRealismShaderSpec,
  owner: string,
  textureValues?: Readonly<Record<string, AuraTextureRef>>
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
    ...(spec.alphaToCoverage ? { alphaToCoverage: true } : {})
  };
}

/**
 * Multi-layer instanced GPU Shell Fur (`layers` 4–32, quadratic tapered cylinder cutout,
 * deterministic per-cell hash strand heights, root-to-tip AO, wind/gravity droop, optional `combFlow`).
 */
export function materialFurShells(options: AuraFurShellsOptions = {}): AuraMaterialSpec {
  const { rootColor, tipColor, combFlow, ...rest } = options;
  if (combFlow !== undefined && !isAuraTextureRefPure(combFlow)) {
    throw new RangeError("materialFurShells: combFlow must be a valid AuraTextureRef.");
  }
  const spec = createFurShellsShaderSpec({
    ...rest,
    hasCombFlow: combFlow !== undefined,
    ...(rootColor !== undefined ? { rootColor: resolveColor(rootColor) } : {}),
    ...(tipColor !== undefined ? { tipColor: resolveColor(tipColor) } : {})
  });
  return lowerCharacterMaterialSpec(
    spec,
    "materialFurShells",
    combFlow !== undefined ? { u_combFlow: combFlow } : undefined
  );
}

/**
 * Dual-lobe Kajiya-Kay / Scheuermann anisotropic hair shader with shifted primary cuticle and
 * colored secondary reflection lobes, per-strand hash jitter, root-to-tip gradient, and
 * `"dual-pass"` or `"alpha-to-coverage"` fringe modes.
 */
export function materialHairKajiyaKay(options: AuraHairKajiyaKayOptions = {}): AuraMaterialSpec {
  const { rootColor, tipColor, secondaryTint, ...rest } = options;
  const spec = createHairKajiyaKayShaderSpec({
    ...rest,
    ...(rootColor !== undefined ? { rootColor: resolveColor(rootColor) } : {}),
    ...(tipColor !== undefined ? { tipColor: resolveColor(tipColor) } : {}),
    ...(secondaryTint !== undefined ? { secondaryTint: resolveColor(secondaryTint) } : {})
  });
  return lowerCharacterMaterialSpec(spec, "materialHairKajiyaKay");
}

/** Companion alpha-blended outer fringe pass paired with `materialHairKajiyaKay({ fringeMode: "dual-pass" })`. */
export function materialHairKajiyaKayFringe(options: AuraHairKajiyaKayOptions = {}): AuraMaterialSpec {
  const { rootColor, tipColor, secondaryTint, ...rest } = options;
  const spec = createHairKajiyaKayFringePassSpec({
    ...rest,
    ...(rootColor !== undefined ? { rootColor: resolveColor(rootColor) } : {}),
    ...(tipColor !== undefined ? { tipColor: resolveColor(tipColor) } : {}),
    ...(secondaryTint !== undefined ? { secondaryTint: resolveColor(secondaryTint) } : {})
  });
  return lowerCharacterMaterialSpec(spec, "materialHairKajiyaKayFringe");
}

/**
 * Zero-texture procedural parallax eyeball: cellular Voronoi iris stroma + collarette ring,
 * limbal ring darkening, dynamic `pupilDilation`, tangent-space concave Snell refraction (`irisDepthMm`),
 * convex glossy cornea (`corneaIor` default 1.376), and wet lower-lid tear meniscus.
 */
export function materialRealisticEye(options: AuraRealisticEyeOptions = {}): AuraMaterialSpec {
  const { irisColor, limbusColor, scleraColor, ...rest } = options;
  const spec = createRealisticEyeShaderSpec({
    ...rest,
    ...(irisColor !== undefined ? { irisColor: resolveColor(irisColor) } : {}),
    ...(limbusColor !== undefined ? { limbusColor: resolveColor(limbusColor) } : {}),
    ...(scleraColor !== undefined ? { scleraColor: resolveColor(scleraColor) } : {})
  });
  return lowerCharacterMaterialSpec(spec, "materialRealisticEye");
}

/**
 * Filament-grade single-pass subsurface scattering (wrapped diffuse + view-dependent backlighting
 * transmittance) for `"skin" | "jade" | "wax" | "marble" | "foliage"` presets.
 */
export function materialSubsurface(options: AuraSubsurfaceOptions = {}): AuraMaterialSpec {
  const { color, scatterColor, ...rest } = options;
  const spec = createSubsurfaceShaderSpec({
    ...rest,
    ...(color !== undefined ? { color: resolveColor(color) } : {}),
    ...(scatterColor !== undefined ? { scatterColor: resolveColor(scatterColor) } : {})
  });
  return lowerCharacterMaterialSpec(spec, "materialSubsurface");
}

/**
 * Jimenez (2015) 2-pass depth-aware separable screen-space subsurface scattering post-process
 * (horizontal + vertical normalized Gaussian skin diffusion passes).
 */
export function effectsSeparableSSS(options: AuraSeparableSSSOptions = {}): AuraSeparableSSSPass {
  const { falloff, strength, name, order, enabled, ...rest } = options;
  const descriptor = createSeparableSSSPass({
    ...rest,
    ...(falloff !== undefined ? { falloff: resolveColor(falloff) } : {}),
    ...(strength !== undefined ? { strength: resolveColor(strength) } : {})
  });
  const baseName = name ?? "separable-sss";

  const horizontal = postEffectBuilders.shaderPass({
    name: `${baseName}:horizontal`,
    order: order ?? descriptor.horizontal.order,
    glsl: descriptor.horizontal.fragmentBodyGlsl,
    wgsl: descriptor.horizontal.wgsl,
    uniforms: descriptor.horizontal.uniforms,
    inputs: descriptor.horizontal.inputs,
    ...(enabled !== undefined ? { enabled } : {})
  });

  const vertical = postEffectBuilders.shaderPass({
    name: `${baseName}:vertical`,
    order: order ?? descriptor.vertical.order,
    glsl: descriptor.vertical.fragmentBodyGlsl,
    wgsl: descriptor.vertical.wgsl,
    uniforms: descriptor.vertical.uniforms,
    inputs: descriptor.vertical.inputs,
    ...(enabled !== undefined ? { enabled } : {})
  });

  return Object.freeze({
    ...horizontal,
    name: baseName,
    horizontal,
    vertical,
    passes: Object.freeze([horizontal, vertical] as const),
    kernel: descriptor.kernel,
    options: descriptor.options
  });
}

/**
 * Estevez-Kulla Charlie microfiber velvet sheen NDF + Neubelt visibility term for velvet,
 * felt, billiard baize, and moss.
 */
export function materialVelvet(options: AuraVelvetOptions = {}): AuraMaterialSpec {
  const { color, sheenColor, ...rest } = options;
  const spec = createVelvetShaderSpec({
    ...rest,
    ...(color !== undefined ? { color: resolveColor(color) } : {}),
    ...(sheenColor !== undefined ? { sheenColor: resolveColor(sheenColor) } : {})
  });
  return lowerCharacterMaterialSpec(spec, "materialVelvet");
}
