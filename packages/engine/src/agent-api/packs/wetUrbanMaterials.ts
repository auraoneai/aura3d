/**
 * Aura3D 6.3.0 — One-line builders for Wet Urban Streets, Wet Automotive,
 * Optical Prism Lenses, Architectural Runoff Weathering, Parallax Interior
 * Windows, and Anamorphic Lens Flares.
 *
 * Pure, zero top-level side-effect builders returning standard `AuraMaterialSpec`
 * and `AuraCustomPostPass` specs compatible with `primitives.*`, `scene(...)`,
 * and `app.post.addPostPass(...)`.
 */

import type { AuraCustomPostPass, AuraPostPassOrder } from "../../contracts/post.js";
import type { AuraColor, AuraCustomMaterialSpec, AuraCustomUniformSpec, AuraMaterialSpec } from "../nodes/types.js";
import { assertPureCustomMaterialSpec } from "../sceneMathCore.js";
import { parsePureAuraColorLinear } from "../linearColorPure.js";
import { postEffectBuilders } from "../nodes/effects.post.js";
import {
  createInteriorWindowShaderSpec,
  createPrismLensShaderSpec,
  createWeatheredFacadeShaderSpec,
  createWetCarPaintShaderSpec,
  createWetPavementShaderSpec,
  createWiperGlassShaderSpec,
  generateRunoffWeatheringAtlas,
  type InteriorWindowOptions,
  type PrismLensOptions,
  type RunoffWeatheringAtlas,
  type WeatheredFacadeOptions,
  type WetCarPaintOptions,
  type WetPavementOptions,
  type WetPavementSubstrate,
  type WetUrbanColorInput,
  type WetUrbanShaderId,
  type WetUrbanShaderSpec,
  type WetUrbanUniformSpec,
  type WetUrbanUniformType,
  type WiperGlassOptions
} from "@aura3d/rendering";
import {
  ANAMORPHIC_FLARE_GLSL,
  ANAMORPHIC_FLARE_GLSL_BODY,
  ANAMORPHIC_FLARE_WGSL,
  buildAnamorphicFlareUniforms,
  createAnamorphicFlarePass,
  KARIS_DOWNSAMPLE_GLSL,
  KARIS_DOWNSAMPLE_GLSL_BODY,
  KARIS_DOWNSAMPLE_WGSL,
  normalizeAnamorphicFlareOptions,
  type AnamorphicFlareOptions,
  type AnamorphicFlarePassDescriptor,
  type NormalizedAnamorphicFlareOptions
} from "@aura3d/rendering";

export {
  ANAMORPHIC_FLARE_GLSL,
  ANAMORPHIC_FLARE_GLSL_BODY,
  ANAMORPHIC_FLARE_WGSL,
  buildAnamorphicFlareUniforms,
  createAnamorphicFlarePass,
  createInteriorWindowShaderSpec,
  createPrismLensShaderSpec,
  createWeatheredFacadeShaderSpec,
  createWetCarPaintShaderSpec,
  createWetPavementShaderSpec,
  createWiperGlassShaderSpec,
  generateRunoffWeatheringAtlas,
  KARIS_DOWNSAMPLE_GLSL,
  KARIS_DOWNSAMPLE_GLSL_BODY,
  KARIS_DOWNSAMPLE_WGSL,
  normalizeAnamorphicFlareOptions
};

export type {
  AnamorphicFlareOptions,
  AnamorphicFlarePassDescriptor,
  InteriorWindowOptions,
  NormalizedAnamorphicFlareOptions,
  PrismLensOptions,
  RunoffWeatheringAtlas,
  WeatheredFacadeOptions,
  WetCarPaintOptions,
  WetPavementOptions,
  WetPavementSubstrate,
  WetUrbanColorInput,
  WetUrbanShaderId,
  WetUrbanShaderSpec,
  WetUrbanUniformSpec,
  WetUrbanUniformType,
  WiperGlassOptions
};

export interface AuraWetPavementOptions extends WetPavementOptions {}

export interface AuraWetCarPaintOptions extends Omit<WetCarPaintOptions, "color"> {
  readonly color?: AuraColor | readonly [number, number, number];
}

export interface AuraWiperGlassOptions extends Omit<WiperGlassOptions, "tint"> {
  readonly tint?: AuraColor | readonly [number, number, number];
}

export interface AuraPrismLensOptions extends Omit<PrismLensOptions, "color"> {
  readonly color?: AuraColor | readonly [number, number, number];
}

export interface AuraWeatheredFacadeOptions extends Omit<WeatheredFacadeOptions, "baseColor"> {
  readonly baseColor?: AuraColor | readonly [number, number, number];
}

export interface AuraInteriorWindowOptions extends Omit<InteriorWindowOptions, "curtainColor"> {
  readonly curtainColor?: AuraColor | readonly [number, number, number];
}

export interface AuraAnamorphicFlareOptions extends AnamorphicFlareOptions {
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
}

function resolveColor(color: AuraColor | readonly [number, number, number] | undefined): WetUrbanColorInput | undefined {
  if (color === undefined) return undefined;
  if (Array.isArray(color) && color.length === 3) {
    return color as readonly [number, number, number];
  }
  const [r, g, b] = parsePureAuraColorLinear(color as AuraColor);
  return [r, g, b] as const;
}

function lowerWetUrbanSpec(spec: WetUrbanShaderSpec, owner: string): AuraMaterialSpec {
  const uniforms: Record<string, AuraCustomUniformSpec> = {};
  for (const [name, u] of Object.entries(spec.uniforms)) {
    uniforms[name] = {
      type: u.type,
      value: Array.isArray(u.value) ? [...u.value] : u.value
    } as AuraCustomUniformSpec;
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
  return { kind: "custom", custom };
}

/** Wet urban street pavement (asphalt, cobble, or flagstone) with porosity darkening, IOR 1.333 clearcoat puddles, capillary feathering, rain ripples, and dry zones. */
export function wetPavement(options: AuraWetPavementOptions = {}): AuraMaterialSpec {
  return lowerWetUrbanSpec(createWetPavementShaderSpec(options), "wetPavement");
}

/** Wet automotive clearcoat paint with 3D Voronoi F1 rain droplets on the clearcoat normal only and lower-body axle-distance wheel spray/grime. */
export function wetCarPaint(options: AuraWetCarPaintOptions = {}): AuraMaterialSpec {
  const { color, ...rest } = options;
  return lowerWetUrbanSpec(
    createWetCarPaintShaderSpec({ ...rest, ...(color !== undefined ? { color: resolveColor(color) } : {}) }),
    "wetCarPaint"
  );
}

/** Dual-arc or single-arc UV wiper-cleared rainy windscreen with bead accumulation outside the sweep arc. */
export function wiperGlass(options: AuraWiperGlassOptions = {}): AuraMaterialSpec {
  const { tint, ...rest } = options;
  return lowerWetUrbanSpec(
    createWiperGlassShaderSpec({ ...rest, ...(tint !== undefined ? { tint: resolveColor(tint) } : {}) }),
    "wiperGlass"
  );
}

/** `pingpong` optical prism automotive brake/tail-light lens facets over refracted internal reflector housing. */
export function prismLens(options: AuraPrismLensOptions = {}): AuraMaterialSpec {
  const { color, ...rest } = options;
  return lowerWetUrbanSpec(
    createPrismLensShaderSpec({ ...rest, ...(color !== undefined ? { color: resolveColor(color) } : {}) }),
    "prismLens"
  );
}

/** Weathered masonry/industrial facade with gravity-damped rust, moss/splash, soot, and chipped corner edge wear. */
export function weatheredFacade(options: AuraWeatheredFacadeOptions = {}): AuraMaterialSpec {
  const { baseColor, ...rest } = options;
  return lowerWetUrbanSpec(
    createWeatheredFacadeShaderSpec({ ...rest, ...(baseColor !== undefined ? { baseColor: resolveColor(baseColor) } : {}) }),
    "weatheredFacade"
  );
}

/** Parallax 1.3–2.2 m virtual interior room, pleated curtains, warm tungsten lamp, Georgian sash muntins, and optional outer rain rivulets. */
export function interiorWindow(options: AuraInteriorWindowOptions = {}): AuraMaterialSpec {
  const { curtainColor, ...rest } = options;
  return lowerWetUrbanSpec(
    createInteriorWindowShaderSpec({
      ...rest,
      ...(curtainColor !== undefined ? { curtainColor: resolveColor(curtainColor) } : {})
    }),
    "interiorWindow"
  );
}

/** Anamorphic horizontal lens streaks, hexagonal ghost halos, chromatic fringe, and Karis anti-firefly bright extraction pass. */
export function anamorphicFlare(options: AuraAnamorphicFlareOptions = {}): AuraCustomPostPass {
  const pass = createAnamorphicFlarePass(options);
  return postEffectBuilders.shaderPass({
    name: options.name ?? "anamorphic lens flare",
    order: options.order ?? pass.order,
    glsl: pass.fragmentBodyGlsl,
    wgsl: pass.wgsl,
    uniforms: pass.uniforms,
    inputs: pass.inputs,
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {})
  });
}
