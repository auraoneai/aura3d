import { clippedCustom } from "./shaders/clippedCustom.js";
import { combinedShadow, punctualShadowFragmentGlsl, punctualShadowFragmentWgsl } from "./shaders/receiver.js";
import { pbrHooks } from "./material.pbrHooks.js";
import { velocityMaterial } from "./material.velocity.js";
import { depthSurfaceKeys } from "./depthPreviewTarget.js";
import { SHADOW_FRAGMENT_GLSL, SHADOW_FRAGMENT_WGSL, SPECIAL_SURFACE_VERTEX_GLSL, SPECIAL_SURFACE_VERTEX_WGSL } from "../materials/shadowSurface.js";
// PR 0b-1 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.
// PRD-04 P2-10 (R15): presets record their defaulted fields via AURA_PRESET_DEFAULTS.

import type { AuraAssetRef, AuraColor, AuraCustomMaterialSpec, AuraCustomUniformSpec, AuraEditableMaterialParameters, AuraMaterialCapabilityDiagnostics, AuraMaterialCapabilityInput, AuraMaterialInspectorPanel, AuraMaterialSpec, AuraMaterialVisualQAResult, AuraProceduralTextureSpec, AuraSceneNode, AuraTextureRef, AuraToonMaterialOptions, AuraVec3 } from "../nodes/types.js";
import { assertAuraCustomMaterialSpec } from "../compiler/customMaterial.js";
import { certifyCompiledGraphMaterialSpec, isCertifiedGraphSpec } from "../materials/customSpec.js";
import { CUSTOM_SPEC_ASSERT_KEY, FULL_COLOR_PARSER_KEY, PURE_COLOR_ERROR_CLASS_KEY, assertPureAuraColorOption } from "../sceneMathCore.js";
import { parsePureAuraColorLinear } from "../linearColorPure.js";
import { AuraColorParseError, assertAuraColorOption, parseAuraColorLinear, parseAuraColorSrgb } from "../color.js";
import type { RawMaterialOptions } from "../compiler/rawShader.js";
import { matcapNodeMaterial, normalNodeMaterial } from "./material.viewNodes.js";
import { woodNode, type AuraWoodOptions } from "./wood.js";
import {
  causticsNode,
  damascusNode,
  energyShieldNode,
  hologramNode,
  opalNode,
  patinaNode,
  rainRipplesNode,
  slopeCoverNode,
  type AuraCausticsOptions,
  type AuraDamascusOptions,
  type AuraEnergyShieldOptions,
  type AuraHologramOptions,
  type AuraOpalOptions,
  type AuraPatinaOptions,
  type AuraRainRipplesOptions,
  type AuraSlopeCoverOptions
} from "./proceduralStudies.js";
import type { CharacterSurface, HairOptics, Renderer, SkinOptics } from "@aura3d/rendering";
import { applyNodesHandler } from "./tsl/nodesCompiler.js";
import { materialNode } from "./tsl/index.js";
import type { TslMaterialNodeOptions } from "./tsl/emit.js";
import { graphRegistry } from "./graphRegistry.js";
import { importNodeObjects } from "./importNodeObjects.js";
import { nodeInstance, validateNodeSlots, shaderGraphMaterial, type ShaderGraphMaterialOptions } from "./shaderGraph.js";
import { PHYSICAL_SPEC_KEYS, createMaterialCapabilityDiagnostics, createMaterialInspector, proceduralTexture } from "../nodes/materialTools.js";
import { createPhysicalMaterialSpec, resolveIridescenceThickness } from "../../material-physical/PhysicalMaterialSpec.js";
import { validateMaterialVisualQA } from "../looks/materialVisualQA.js";
import { texture as textureFactory } from "./texture.js";
import type { FlakeOptions } from "./flakeNormals.js";
import { MATERIAL_COPY_CERTIFY_KEY, copyMaterialSpec } from "./materialCopy.js";
import { lazyNamespace } from "../lazyNamespace.js";
import { causticsMaterial, lightBeamMaterial, strataMaterial } from "./material.visual.js";
import { noteMaterialGuesses, noteUnrenderedOptions, normalizeThreeMaterialAliases } from "./materialOptionNotes.js";
import { markStudioMaterial } from "./studioMaterial.js";
import type { AuraSolarPlanetMaterialPreset } from "../nodes/types.js";
import { installMaterialExtensions } from "./materialTslBridge.js";
import {
  generateRunoffWeatheringAtlas,
  interiorWindow,
  prismLens,
  weatheredFacade,
  wetCarPaint,
  wetPavement,
  wiperGlass
} from "../packs/wetUrbanMaterials.js";
import type { materialNeuralPbr } from "../packs/neuralPbr.js";
import type {
  materialFurShells,
  materialHairKajiyaKay,
  materialRealisticEye,
  materialSubsurface,
  materialVelvet
} from "../packs/characterRealism.js";
import type {
  materialBioluminescent,
  materialGemstone,
  materialHexTile,
  materialIceCrystal,
  materialLavaCrust,
  materialSilhouetteRelief,
  materialSlimeGel,
  materialSoapBubble,
  materialStudy,
  materialWearLayer
} from "../packs/proceduralStudiesWave2.js";
import type {
  materialBlueprintWireframe,
  materialDissolve,
  materialForceField
} from "../packs/vfxNprTextPack.js";
import type { materialLedBillboard, materialParallaxRoom } from "../world/urbanSystems.js";
import type { materialChippedPaint } from "../packs/frontierSystems.js";

export interface AuraMaterialV64Extensions {
  /** Aura3D 6.4.2 — AF-NTC neural PBR compressed material with hardware-anisotropic latent decode. */
  readonly neuralPBR: typeof materialNeuralPbr;
  /** Aura3D 6.4.2 — Multi-layer instanced shell fur with wind sway & clump attenuation. */
  readonly furShells: typeof materialFurShells;
  /** Aura3D 6.4.2 — Dual-lobe Kajiya-Kay anisotropic hair shader with tangent shift. */
  readonly hairKajiyaKay: typeof materialHairKajiyaKay;
  /** Aura3D 6.4.2 — Corneal refraction, parallax iris & limbal ring realistic eye shader. */
  readonly realisticEye: typeof materialRealisticEye;
  /** Aura3D 6.4.2 — Thin-walled subsurface scattering (skin, jade, wax, foliage) material. */
  readonly subsurface: typeof materialSubsurface;
  /** Aura3D 6.4.2 — Charlie-sheen grazing velvet & microfiber fabric shader. */
  readonly velvet: typeof materialVelvet;
  /** Aura3D 6.4.2 — Stochastic Neyret/MaterialX hex-tiling anti-repetition material. */
  readonly hexTile: typeof materialHexTile;
  /** Aura3D 6.4.2 — Silhouette-clipping parallax occlusion relief mapping material. */
  readonly silhouetteRelief: typeof materialSilhouetteRelief;
  /** Aura3D 6.4.2 — Procedural weathering wear-layer overlay (rust, moss, dust, mud, grime). */
  readonly wearLayer: typeof materialWearLayer;
  /** Aura3D 6.4.2 — Curated procedural GLSL/WGSL material study library. */
  readonly study: typeof materialStudy;
  /** Aura3D 6.4.2 — Multi-bounce internal-reflection dispersive gemstone shader. */
  readonly gemstone: typeof materialGemstone;
  /** Aura3D 6.4.2 — Thin-film interference iridescent soap bubble material. */
  readonly soapBubble: typeof materialSoapBubble;
  /** Aura3D 6.4.2 — Internal fracture & trapped-bubble subsurface ice crystal shader. */
  readonly iceCrystal: typeof materialIceCrystal;
  /** Aura3D 6.4.2 — Blackbody cooling crust over incandescent molten magma shader. */
  readonly lavaCrust: typeof materialLavaCrust;
  /** Aura3D 6.4.2 — Pulsing bioluminescent translucent organic vein shader. */
  readonly bioluminescent: typeof materialBioluminescent;
  /** Aura3D 6.4.2 — Wobbling refractive gelatinous slime shader. */
  readonly slimeGel: typeof materialSlimeGel;
  /** Aura3D 6.4.2 — Animated hex-grid Fresnel energy force-field shader with hit ripples. */
  readonly forceField: typeof materialForceField;
  /** Aura3D 6.4.2 — Noise-driven glowing edge-burn dissolve shader. */
  readonly dissolve: typeof materialDissolve;
  /** Aura3D 6.4.2 — Technical CAD blueprint wireframe overlay shader. */
  readonly blueprintWireframe: typeof materialBlueprintWireframe;
  /** Aura3D 6.4.2 — Single-quad raycasted interior-mapping parallax room facade material. */
  readonly parallaxRoom: typeof materialParallaxRoom;
  /** Aura3D 6.4.2 — Sub-pixel RGB diode LED billboard display material. */
  readonly ledBillboard: typeof materialLedBillboard;
  /** Aura3D 6.4.2 — Convex-edge curvature chipped paint over primer & bare metal material. */
  readonly chippedPaint: typeof materialChippedPaint;
}

const MATERIAL_V64_EXTENSIONS_KEY = Symbol.for("aura3d.material.v64Extensions");

export function installMaterialV64Extensions(extensions: AuraMaterialV64Extensions): void {
  (globalThis as Record<symbol, AuraMaterialV64Extensions | undefined>)[MATERIAL_V64_EXTENSIONS_KEY] = extensions;
}

function getMaterialV64Extensions(): AuraMaterialV64Extensions | undefined {
  return (globalThis as Record<symbol, AuraMaterialV64Extensions | undefined>)[MATERIAL_V64_EXTENSIONS_KEY];
}

function requireMaterialV64<K extends keyof AuraMaterialV64Extensions>(key: K): AuraMaterialV64Extensions[K] {
  const ext = getMaterialV64Extensions();
  const fn = ext?.[key];
  if (!fn) throw new Error(`material.${String(key)} requires the full @aura3d/engine material surface.`);
  return fn;
}

const MIN_NORMAL_FLOAT32 = 1.1754943508222875e-38;

function resolveDepthPreviewOptionsPure(
  options: { readonly near?: number; readonly far?: number; readonly side?: "front" | "back" | "double" } = {}
): { readonly near: number; readonly far: number; readonly side: "front" | "back" | "double" } {
  if (options === null || typeof options !== "object" || Array.isArray(options)) throw new TypeError("material.depth: options must be an object");
  for (const key of Object.keys(options)) {
    if (key !== "near" && key !== "far" && key !== "side") throw new TypeError(`material.depth: unsupported option '${key}'`);
  }
  const near = options.near === undefined ? 0.1 : options.near;
  const far = options.far === undefined ? 100 : options.far;
  const near32 = Math.fround(near), far32 = Math.fround(far), span = Math.fround(far32 - near32);
  if (
    !Number.isFinite(near) || near < 0 || !Number.isFinite(far) ||
    !Number.isFinite(near32) || !Number.isFinite(far32) || !Number.isFinite(span) ||
    (near > 0 && near32 < MIN_NORMAL_FLOAT32) || far32 <= near32 || span < MIN_NORMAL_FLOAT32
  ) {
    throw new RangeError("material.depth: near and far must be finite and non-negative, with far greater than near and normal float32 near/span values");
  }
  const side = options.side === undefined ? "front" : options.side;
  if (side !== "front" && side !== "back" && side !== "double") throw new RangeError("material.depth: side must be front, back, or double");
  return { near, far, side };
}

function boundedOptic(name: string, value: number, low: number, high: number): number {
  if (!Number.isFinite(value) || value < low || value > high) throw new RangeError(`material character optics: ${name} must be within [${low}, ${high}]`);
  return value;
}

function opticRgb(name: string, value: readonly [number, number, number], low: number, high: number): readonly [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3) throw new RangeError(`${name} requires three channels`);
  return [boundedOptic(name, value[0], low, high), boundedOptic(name, value[1], low, high), boundedOptic(name, value[2], low, high)];
}

function resolveSkinOpticsPure(input: SkinOptics = {}): Extract<CharacterSurface, { kind: "skin" }> {
  return {
    kind: "skin",
    thicknessMm: boundedOptic("thicknessMm", input.thicknessMm ?? 1, 0, 1e6),
    diffusionRadiusMm: opticRgb("diffusionRadiusMm", input.diffusionRadiusMm ?? [2.8, 1.1, 0.55], 1e-6, 1e6),
    distortion: boundedOptic("distortion", input.distortion ?? 0.15, 0, 0.99),
    power: boundedOptic("power", input.power ?? 4, 0.01, 512),
    scale: boundedOptic("scale", input.scale ?? 0.35, 0, 1),
    attenuation: boundedOptic("attenuation", input.attenuation ?? 1, 0, 1000),
    scatteringColor: opticRgb("scatteringColor", input.scatteringColor ?? [1, 1, 1], 0, 1)
  };
}

function resolveHairOpticsPure(input: HairOptics = {}): Extract<CharacterSurface, { kind: "hair" }> {
  return {
    kind: "hair",
    primaryShift: boundedOptic("primaryShift", input.primaryShift ?? -0.12, -Math.PI / 2, Math.PI / 2),
    secondaryShift: boundedOptic("secondaryShift", input.secondaryShift ?? 0.22, -Math.PI / 2, Math.PI / 2),
    secondaryWeight: boundedOptic("secondaryWeight", input.secondaryWeight ?? 0.35, 0, 1),
    strandPower: boundedOptic("strandPower", input.strandPower ?? 80, 1, 512)
  };
}

function skinTransmittancePure(profile: Required<SkinOptics>, mapGreen = 1): readonly [number, number, number] {
  const depth = profile.thicknessMm * profile.attenuation * boundedOptic("thickness sample", mapGreen, 0, 1);
  const channel = (i: 0 | 1 | 2): number => profile.scatteringColor[i] * Math.exp(-depth / profile.diffusionRadiusMm[i]);
  return [channel(0), channel(1), channel(2)];
}
import { basicMaterial, bandedClassicMaterial, classicViewMaterial, type AuraLambertMaterialOptions, classicToonMaterial, lambertMaterial, phongMaterial, usesClassicToonOptions, type AuraClassicToonOptions } from "./material.classic.js";
import { assertMaterialStandardSlots } from "../materials/standardSlots.js";
import { carryMaterialRenderOptions, type AuraCarriedMaterialOptions } from "./materialOptionCarrier.js";
import type { AuraMaterialRenderOptions } from "./materialRenderOptions.js";


/**
 * PRD-04 P2-10 (R15): enumerable symbol on preset-produced material specs. Its value is the set of
 * spec field names that came from the preset's own defaults rather than the caller's options, so the
 * flag-on override lowering (C-15, §7.2) can ignore preset-defaulted values — most importantly
 * `spec.color`, which the legacy tint bridge treated as authored intent even when it was a stock
 * preset colour.
 */
export function solarPlanetMaterial(preset: AuraSolarPlanetMaterialPreset): AuraMaterialSpec {
  if (preset === "gas-giant") return material.clearcoat({ color: "#f5d0a9", roughness: 0.2, clearcoat: 0.8, envMapIntensity: 0.88 });
  if (preset === "ice") return material.clearcoat({ color: "#93c5fd", roughness: 0.24, clearcoat: 1, envMapIntensity: 1.05 });
  if (preset === "moon") return material.pbr({ color: "#cbd5e1", roughness: 0.84, metallic: 0.01 });
  if (preset === "ringed") return material.emissive({ color: "#fde68a", emissive: "#fde68a", opacity: 0.82 });
  if (preset === "lava-venus") return material.emissive({ color: "#f59e0b", emissive: "#f97316", emissiveIntensity: 1.35 });
  return material.pbr({ color: "#a8a29e", roughness: 0.76, metallic: 0.04 });
}

const MATERIAL_COLOR_KEYS = ["color", "emissive", "sheenColor", "specularColor", "attenuationColor"] as const;

export const AURA_PRESET_DEFAULTS: unique symbol = Symbol.for("aura3d.presetDefaults");

/** Merge `defaults` with `options` and mark which resulting fields the user did not supply. */
export function resolveMaterialSpecDefaults(defaults: AuraMaterialSpec, options: AuraMaterialSpec): AuraMaterialSpec {
  // Every material preset validates its authored colours at the API entry (any CSS form; invalid throws COLOR_INVALID).
  for (const key of MATERIAL_COLOR_KEYS) {
    assertPureAuraColorOption((options as Record<string, unknown>)[key], `material preset ({ ${key} })`);
  }
  const defaultedKeys = new Set<string>();
  for (const key of Object.keys(defaults)) {
    // An own `undefined` option still wins the spread below (legacy merge shape), so the key's value
    // did not come from the preset and must not be marked as preset-defaulted.
    if (!Object.prototype.hasOwnProperty.call(options, key)) defaultedKeys.add(key);
  }
  const spec = { ...defaults, ...options } as AuraMaterialSpec & { [AURA_PRESET_DEFAULTS]?: ReadonlySet<string> };
  spec[AURA_PRESET_DEFAULTS] = defaultedKeys;
  return spec;
}

/**
 * Derived presets (chrome, frostedGlass, ...) compose their own defaults with caller options and
 * delegate to a base preset. The base factory would mark fields the derived preset itself supplied,
 * so the derived preset's own marker is restored onto the base's result.
 */
function presetFrom(defaults: AuraMaterialSpec, options: AuraMaterialSpec, base: (merged: AuraMaterialSpec) => AuraMaterialSpec): AuraMaterialSpec {
  const merged = resolveMaterialSpecDefaults(defaults, options);
  const spec = base(merged);
  (spec as { [AURA_PRESET_DEFAULTS]?: ReadonlySet<string> })[AURA_PRESET_DEFAULTS] =
    (merged as { [AURA_PRESET_DEFAULTS]?: ReadonlySet<string> })[AURA_PRESET_DEFAULTS];
  return spec;
}

const linearRgb = (color: string): readonly [number, number, number] => {
  const [r, g, b] = parsePureAuraColorLinear(color);
  return [r, g, b];
};

const clampFinite = (value: number | undefined, fallback: number, min: number, max: number): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

/** GU47 E-D (PRD §3.1): `material.toon(opts)` lowers to a `material.custom` spec over the `a3d_lights` / `a3d_toon` / `a3d_rim` chunks. */
export function toonMaterial(options: AuraToonMaterialOptions | AuraClassicToonOptions = {}): AuraMaterialSpec {
  if (usesClassicToonOptions(options)) return classicToonFrom(options);
  return bandedToonMaterial(options as AuraToonMaterialOptions);
}

/** The textured form (gradient map, colour map and the other slots): see `material.classic.ts`. */
function classicToonFrom(options: AuraToonMaterialOptions | AuraClassicToonOptions): AuraMaterialSpec {
  const banded = options as AuraToonMaterialOptions;
  if (banded.ramp !== undefined || banded.shadowColor !== undefined) {
    throw new TypeError("material.toon: ramp and shadowColor belong to the banded form; with a gradientMap, a map or another texture slot, put the dark tones in the gradientMap");
  }
  return classicToonMaterial(options as AuraClassicToonOptions);
}

function bandedToonMaterial(options: AuraToonMaterialOptions): AuraMaterialSpec {
  const color = linearRgb(options.color ?? "#d7dee8");
  const shadow = options.shadowColor !== undefined ? linearRgb(options.shadowColor) : [color[0] * 0.35, color[1] * 0.35, color[2] * 0.35] as const;
  const uniforms: Record<string, AuraCustomUniformSpec> = {
    toonColor: { type: "vec3", value: [...color] },
    toonShadowColor: { type: "vec3", value: [...shadow] },
    toonSteps: { type: "f32", value: Math.round(clampFinite(options.steps, 3, 1, 8)) }
  };
  const defines: Record<string, boolean> = {};
  if (options.ramp) {
    uniforms.toonRamp = { type: "texture2d", value: options.ramp };
    defines.A3D_TOON_RAMP = true;
  }
  if (options.rim) {
    uniforms.toonRimColor = { type: "vec3", value: [...linearRgb(options.rim.color)] };
    uniforms.toonRimPower = { type: "f32", value: clampFinite(options.rim.power, 3, 0.1, 16) };
    uniforms.toonRimIntensity = { type: "f32", value: clampFinite(options.rim.intensity, 1, 0, 16) };
    defines.A3D_TOON_RIM = true;
  }
  if (options.ramp) delete uniforms.toonShadowColor;
  return bandedClassicMaterial({
    ...(options.ramp ? { gradientMap: options.ramp } : {}),
    ...(options.rim ? { rim: options.rim } : {}),
    ...(options.flatShading === undefined ? {} : { flatShading: options.flatShading })
  }, { uniforms, ...(Object.keys(defines).length ? { defines } : {}) });
}

export interface AuraMatcapMaterialOptions extends AuraNormalMaterialOptions {
  /** Green-channel opacity mask. Uses the handle's UV set, scale, rotation and offset. */
  readonly alphaMap?: AuraTextureRef | AuraAssetRef<"texture">;
  readonly alphaTest?: number;
  readonly map: AuraTextureRef | AuraAssetRef<"texture">;
  readonly color?: AuraColor;
  readonly opacity?: number;
  readonly transparent?: boolean;
  readonly side?: "front" | "back" | "double";
}

/**
 * Opaque grayscale of positive camera-space distance (`-view.z`). Near maps
 * to white and far maps to black; values outside this range are clamped.
 * This range does not alter or automatically follow the camera clip planes.
 * Select explicit packing for generated surface programs. Packed RGB requires
 * a linear target without postprocessing. Decode as (R*65536+G*256+B)/16777215
 * using unsigned bytes. Normalized output repeats the same value in RGB.
 */
export interface AuraDepthPreviewMaterialOptions extends Pick<AuraMaterialSpec, typeof depthSurfaceKeys[number]> {
  readonly packing?: "normalized" | "packed";
  /** Preview near distance in world/view units (default 0.1; 0 is allowed). */
  readonly near?: number;
  /** Preview far distance in world/view units (default 100). */
  readonly far?: number;
  /** Which triangle faces to draw (default "front"). */
  readonly side?: "front" | "back" | "double";
}

/**
 * Opaque view-space vertex-normal preview: normalized XYZ is mapped from
 * [-1, 1] to RGB [0, 1]. Back-facing fragments use the opposite normal.
 *
 * This uses the portable custom-surface path, with triangle primitives that
 * have normals and a standard minus-one-to-one camera projection. Separate
 * view/projection frame matrices must be bound and match the raster camera;
 * the custom adapter otherwise falls back to identity. This builder does not
 * generally reject unsupported targets and does not establish imported model,
 * instance, skinning, morph, geometry-transform, clipping, shadow or other
 * depth-convention support. Model and view transforms must be affine; face
 * semantics require an orientation-preserving view. Reflected object transforms
 * also require determinant < -1e-8 for the renderer's winding correction.
 * Degenerate normals or transform determinants at or below 1e-12 produce
 * neutral gray if a fragment is rasterized. Postprocessing/output conversion
 * can change the displayed RGB values.
 */
export interface AuraNormalMaterialOptions extends Pick<AuraLambertMaterialOptions, "flatShading" | "normalMap" | "normalMapType" | "normalScale" | "bumpMap" | "bumpScale" | "displacementMap" | "displacementScale" | "displacementBias" | "texCoords"> {
  /** Which triangle faces to draw (default "front"). */
  readonly side?: "front" | "back" | "double";
}

export interface AuraDistanceMaterialOptions extends Pick<AuraLambertMaterialOptions, "alphaMap" | "alphaTest" | "displacementMap" | "displacementScale" | "displacementBias" | "texCoords"> {
  readonly referencePosition?: AuraVec3;
  readonly near?: number;
  readonly far?: number;
  readonly side?: "front" | "back" | "double";
}

export interface AuraShadowMaterialOptions {
  readonly color?: AuraColor;
  readonly opacity?: number;
  readonly side?: "front" | "back" | "double";
  readonly light?: "directional" | "point" | "spot" | "combined";
  /** Match receiver map lightId values. Defaults to all bound maps in combined mode. */
  readonly lightIds?: readonly string[];
}

// u_normalMatrix is the renderer's inverse-transpose model matrix, including
// its mirrored-winding compensation. The view cofactor matrix, multiplied by
// sign(det(view)), is a positive scalar multiple of inverse-transpose(view).
// That common scalar cancels when the interpolated result is normalized.
const NORMAL_VERTEX_GLSL = `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vNormalPreview;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 eye = viewMatrix * world;
  mat3 viewBasis = mat3(viewMatrix);
  vec3 c0 = cross(viewBasis[1], viewBasis[2]);
  vec3 c1 = cross(viewBasis[2], viewBasis[0]);
  vec3 c2 = cross(viewBasis[0], viewBasis[1]);
  float viewDet = dot(viewBasis[0], c0);
  float modelDet = determinant(mat3(modelMatrix));
  vNormalPreview = vec3(0.0);
  if (abs(viewDet) > 1.0e-12 && abs(viewDet) < 3.0e38 &&
      abs(modelDet) > 1.0e-12 && abs(modelDet) < 3.0e38) {
    vNormalPreview = mat3(c0, c1, c2) * (normalMatrix * normal) * (viewDet < 0.0 ? -1.0 : 1.0);
  }
  gl_Position = projectionMatrix * eye;
}`;

const NORMAL_FRAGMENT_GLSL = `
in vec3 vNormalPreview;
out vec4 outColor;
void main() {
  vec3 direction = vec3(0.0);
  float largest = max(max(abs(vNormalPreview.x), abs(vNormalPreview.y)), abs(vNormalPreview.z));
  if (largest > 0.0 && all(lessThanEqual(abs(vNormalPreview), vec3(3.0e38)))) {
    vec3 scaled = vNormalPreview / largest;
    direction = scaled * inversesqrt(dot(scaled, scaled));
  }
  direction *= gl_FrontFacing ? 1.0 : -1.0;
  outColor = vec4(clamp(direction * 0.5 + 0.5, 0.0, 1.0), 1.0);
}`;

const NORMAL_VERTEX_WGSL = `
// Reversed-depth WebGPU frames pass a native zero-to-one projection and set
// this pipeline override; other frames pass a minus-one-to-one projection.
override a3dZeroToOneProjection: bool = false;
struct NormalPreviewVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) normal: vec3<f32>,
};
@vertex fn vs_main(@location(0) position: vec3<f32>, @location(1) normal: vec3<f32>) -> NormalPreviewVertexOutput {
  let world = aura.u_modelMatrix * vec4<f32>(position, 1.0);
  let eye = aura.u_viewMatrix * world;
  let view0 = aura.u_viewMatrix[0].xyz;
  let view1 = aura.u_viewMatrix[1].xyz;
  let view2 = aura.u_viewMatrix[2].xyz;
  let c0 = cross(view1, view2);
  let c1 = cross(view2, view0);
  let c2 = cross(view0, view1);
  let viewDet = dot(view0, c0);
  let modelBasis = mat3x3<f32>(aura.u_modelMatrix[0].xyz, aura.u_modelMatrix[1].xyz, aura.u_modelMatrix[2].xyz);
  let modelDet = determinant(modelBasis);
  var output: NormalPreviewVertexOutput;
  output.normal = vec3<f32>(0.0);
  if (abs(viewDet) > 1.0e-12 && abs(viewDet) < 3.0e38 &&
      abs(modelDet) > 1.0e-12 && abs(modelDet) < 3.0e38) {
    let worldNormal = (aura.u_normalMatrix * vec4<f32>(normal, 0.0)).xyz;
    output.normal = mat3x3<f32>(c0, c1, c2) * worldNormal * select(-1.0, 1.0, viewDet > 0.0);
  }
  let clip = aura.u_projectionMatrix * eye;
  output.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return output;
}`;

const NORMAL_FRAGMENT_WGSL = `
@fragment fn fs_main(@location(0) normal: vec3<f32>, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
  var direction = vec3<f32>(0.0);
  let largest = max(max(abs(normal.x), abs(normal.y)), abs(normal.z));
  if (largest > 0.0 && all(abs(normal) <= vec3<f32>(3.0e38))) {
    let scaled = normal / largest;
    direction = scaled * inverseSqrt(dot(scaled, scaled));
  }
  direction *= select(-1.0, 1.0, front);
  return vec4<f32>(clamp(direction * 0.5 + vec3<f32>(0.5), vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
}`;

const PREVIEW_VERTEX_GLSL = `
out vec3 vPreviewWorld;
out float vPreviewDepth;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 eye = viewMatrix * world;
  vPreviewWorld = world.xyz;
  vPreviewDepth = -eye.z;
  gl_Position = projectionMatrix * eye;
}`;

const PREVIEW_VERTEX_WGSL = `
override a3dZeroToOneProjection: bool = false;
struct PreviewVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) depth: f32,
};
@vertex fn vs_main(@location(0) position: vec3<f32>) -> PreviewVertexOutput {
  let world = aura.u_modelMatrix * vec4<f32>(position, 1.0);
  let eye = aura.u_viewMatrix * world;
  var output: PreviewVertexOutput;
  output.world = world.xyz;
  output.depth = -eye.z;
  let clip = aura.u_projectionMatrix * eye;
  output.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return output;
}`;

const DISTANCE_FRAGMENT_GLSL = `
in vec3 vPreviewWorld;
out vec4 outColor;
void main() {
  float value = clamp((length(vPreviewWorld - distanceOrigin) - distanceNear) / (distanceFar - distanceNear), 0.0, 1.0);
  outColor = vec4(vec3(value), 1.0);
}`;

const DISTANCE_FRAGMENT_WGSL = `
@fragment fn fs_main(@location(0) world: vec3<f32>) -> @location(0) vec4<f32> {
  let value = clamp((length(world - aura.u_distanceOrigin) - aura.u_distanceNear) / (aura.u_distanceFar - aura.u_distanceNear), 0.0, 1.0);
  return vec4<f32>(vec3<f32>(value), 1.0);
}`;

function specialRange(near: number | undefined, far: number | undefined, defaultNear: number, owner: string): readonly [number, number] {
  const low = near === undefined ? defaultNear : near;
  const high = far === undefined ? 100 : far;
  if (!Number.isFinite(low) || low < 0 || !Number.isFinite(high) || !Number.isFinite(Math.fround(high)) || Math.fround(high) <= Math.fround(low)) {
    throw new RangeError(`${owner}: near and far must be finite, non-negative and distinct in float32, with far greater than near`);
  }
  return [low, high];
}

function specialOpacity(value: number | undefined, owner: string): number {
  const opacity = value === undefined ? 1 : value;
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) throw new RangeError(`${owner}: opacity must be finite and in [0, 1]`);
  return opacity;
}

function specialMaterial(spec: AuraCustomMaterialSpec, owner: string): AuraMaterialSpec {
  assertAuraCustomMaterialSpec(spec, owner);
  return { kind: "custom", custom: spec };
}

/** `material.matcap`: also takes the per-material render-state options (see `AuraCarriedMaterialOptions`). */
export function matcapMaterial(options: AuraMatcapMaterialOptions & AuraCarriedMaterialOptions): AuraMaterialSpec {
  return carryMaterialRenderOptions("material.matcap", options, matcapMaterialBase as (options?: AuraMatcapMaterialOptions) => AuraMaterialSpec, CARRY_DEPTH_WRITE);
}

function matcapMaterialBase(options: AuraMatcapMaterialOptions): AuraMaterialSpec {
  if (!options || !options.map) throw new TypeError("material.matcap: map must be a texture handle or typed texture asset");
  if (options.transparent !== undefined && typeof options.transparent !== "boolean") throw new TypeError("material.matcap: transparent must be a boolean");
  const opacity = specialOpacity(options.opacity, "material.matcap");
  const mask = options.alphaMap;
  if ((options.alphaTest ?? 0) > 0 && !mask) throw new RangeError("material.matcap: alphaTest requires alphaMap");
  if (mask?.kind === "aura-texture-ref" && mask.colorSpace !== "linear") throw new TypeError("material.matcap requires a linear alphaMap handle");
  return classicViewMaterial("matcap", { ...options, opacity });
}

/** Create an immutable native preview spec, not a custom-shader alias. */
export function depthPreviewMaterial(options: AuraDepthPreviewMaterialOptions & Pick<AuraCarriedMaterialOptions, "depthTest" | "depthFunc" | "depthWrite" | "polygonOffset" | "colorWrite" | "stencil" | "wireframe"> = {}): AuraMaterialSpec {
  return carryMaterialRenderOptions("material.depth", options, depthPreviewMaterialBase, DEPTH_PREVIEW_CARRY);
}

function depthPreviewMaterialBase(options: AuraDepthPreviewMaterialOptions = {}): AuraMaterialSpec {
  const { packing, near, far, side, ...surface } = options;
  if (packing !== undefined && packing !== "packed" && packing !== "normalized") throw new TypeError("material.depth: invalid packing");
  for (const key of Object.keys(surface)) {
    if (!depthSurfaceKeys.some(name => name === key)) throw new TypeError(`material.depth: unsupported option '${key}'`);
  }
  if (surface.alphaCutoff !== undefined && !(Number.isFinite(surface.alphaCutoff) && surface.alphaCutoff >= 0 && surface.alphaCutoff <= 1))
    throw new RangeError("material.depth: alphaCutoff must be in [0, 1]");
  const range = resolveDepthPreviewOptionsPure({ near, far, side });
  const output = packing ?? (Object.keys(surface).some(key => key !== "allowOverride") ? "normalized" : undefined);
  return Object.freeze({ kind: "depth-preview", ...surface,
    depthPreview: Object.freeze(output ? { ...range, packing: output } : range) });
}

export function normalMaterial(options: AuraNormalMaterialOptions & AuraCarriedMaterialOptions = {}): AuraMaterialSpec {
  return carryMaterialRenderOptions("material.normal", options, normalMaterialBase, CARRY_DEPTH_WRITE);
}

function normalMaterialBase(options: AuraNormalMaterialOptions = {}): AuraMaterialSpec {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("material.normal: options must be an object");
  }
  for (const key of Object.keys(options)) {
    if (!["side", "flatShading", "normalMap", "normalMapType", "normalScale", "bumpMap", "bumpScale", "displacementMap", "displacementScale", "displacementBias", "texCoords"].includes(key)) throw new TypeError(`material.normal: unsupported option '${key}'`);
  }
  const side = options.side === undefined ? "front" : options.side;
  if (side !== "front" && side !== "back" && side !== "double") {
    throw new RangeError("material.normal: side must be front, back, or double");
  }
  return classicViewMaterial("normal", { ...options, side });
}

export function distanceMaterial(options: AuraDistanceMaterialOptions & AuraCarriedMaterialOptions = {}): AuraMaterialSpec {
  return carryMaterialRenderOptions("material.distance", options, distanceMaterialBase, CARRY_DEPTH_WRITE);
}

function distanceMaterialBase(options: AuraDistanceMaterialOptions = {}): AuraMaterialSpec {
  const [near, far] = specialRange(options.near, options.far, 0, "material.distance");
  const origin = options.referencePosition === undefined ? [0, 0, 0] : options.referencePosition;
  if (!Array.isArray(origin) || origin.length !== 3 || !origin.every((value) => Number.isFinite(value) && Number.isFinite(Math.fround(value)))) {
    throw new RangeError("material.distance: referencePosition must contain three finite float32 values");
  }
  const { referencePosition: _ref, near: _near, far: _far, ...rest } = options;
  return classicViewMaterial("distance", {
    ...rest,
    distanceOrigin: [origin[0]!, origin[1]!, origin[2]!],
    distanceNear: near,
    distanceFar: far,
    ...(options.side === undefined ? {} : { side: options.side })
  });
}

export function shadowMaterial(options: AuraShadowMaterialOptions & AuraMaterialRenderOptions & Pick<AuraCarriedMaterialOptions, "wireframe"> = {}): AuraMaterialSpec {
  return carryMaterialRenderOptions("material.shadow", options, shadowMaterialBase);
}

function shadowMaterialBase(options: AuraShadowMaterialOptions = {}): AuraMaterialSpec {
  const opacity = specialOpacity(options.opacity, "material.shadow");
  const light = options.light === undefined ? (options.lightIds ? "combined" : "directional") : options.light;
  if (light !== "directional" && light !== "point" && light !== "spot" && light !== "combined") {
    throw new RangeError("material.shadow: light must be directional, point, spot or combined");
  }
  if (options.lightIds !== undefined && (!Array.isArray(options.lightIds) || !options.lightIds.length ||
      options.lightIds.some(id => typeof id !== "string" || !id.trim()))) throw new RangeError("material.shadow: invalid lightIds");
  const spec = specialMaterial({
    glsl: { vertex: SPECIAL_SURFACE_VERTEX_GLSL, fragment: light === "combined" ? combinedShadow("glsl") : light === "directional" ? SHADOW_FRAGMENT_GLSL : punctualShadowFragmentGlsl(light) },
    wgsl: { vertex: SPECIAL_SURFACE_VERTEX_WGSL, fragment: light === "combined" ? combinedShadow("wgsl") : light === "directional" ? SHADOW_FRAGMENT_WGSL : punctualShadowFragmentWgsl(light) },
    uniforms: {
      shadowColor: { type: "vec3", value: [...linearRgb(options.color ?? "#000000")] },
      shadowOpacity: { type: "f32", value: opacity }
    },
    transparent: true,
    depthWrite: false,
    ...(options.side === undefined ? {} : { side: options.side })
  }, "material.shadow");
  return options.lightIds ? { ...spec, shadowLightIds: Object.freeze([...new Set(options.lightIds)]) } : spec;
}

/** `material.node`: a persistent graph or the TSL expression API (see the `material` namespace). */
function nodeMaterial(options: TslMaterialNodeOptions | ShaderGraphMaterialOptions, renderer?: Renderer): AuraMaterialSpec {
  if ("graph" in options) return shaderGraphMaterial(applyNodesHandler(options, renderer) ?? options);
  return materialNode(options, renderer);
}

/** Builders that did not read `depthWrite` themselves. */
const CARRY_DEPTH_WRITE = { extra: ["depthWrite"] } as const;
/** `material.toon`: its banded form has neither `depthWrite` nor `side`. */
const CARRY_DEPTH_WRITE_AND_SIDE = { extra: ["depthWrite", "side"] } as const;
/** Preview range and depth testing are independent. */
const DEPTH_PREVIEW_CARRY = {
  extra: ["depthWrite"],
  rejected: {
    blendEquation: "a depth preview is opaque",
    shadowSide: "a depth preview has no shadow pass of its own"
  }
} as const;

export const material = /* @__PURE__ */ lazyNamespace(() => {
  const base = {
  /** Copy a material specification, retaining live texture and asset handles. */
  copy: (source: AuraMaterialSpec): AuraMaterialSpec => copyMaterialSpec(source),
  /** Replace selected options without changing the source or its preset provenance. */
  with: (source: AuraMaterialSpec, options: Partial<AuraMaterialSpec>): AuraMaterialSpec => copyMaterialSpec(source, options),
  /** Typed, revision-keyed PBR surface and displacement hooks. */
  pbrHooks,
  /** Paired expressions with compiler-owned clipping and shadow coverage. */
  clippedCustom,
  /** Complete explicit GLSL and WGSL stages. Numeric uniforms use group 0 binding 0 in declaration order. */
  raw: ({ attributes, ...stages }: RawMaterialOptions): AuraMaterialSpec => {
    const { transforms, ...rest } = stages;
    const custom = { ...rest, ...(transforms ? { rawTransforms: [...transforms] } : {}), rawAttributes: { ...attributes } };
    assertAuraCustomMaterialSpec(custom, "material.raw");
    return { kind: "custom", custom };
  },

  /** Solid timber in local space. Use woodNode directly to compose other node materials. */
  woodNode,
  wood: (options: AuraWoodOptions = {}): AuraMaterialSpec => nodeMaterial({ colorNode: woodNode(options), backend: "wgsl" }),
  /** Solid 3D forged Damascus steel fold node in local space (WebGPU WGSL + WebGL2 GLSL). */
  damascusNode,
  /** View-reactive precious opal play-of-color TSL node (WebGPU WGSL + WebGL2 GLSL). */
  opalNode,
  /** 3D slope/runoff verdigris copper patina TSL node (WebGPU WGSL + WebGL2 GLSL). */
  patinaNode,
  /** Animated concentric raindrop wave rings TSL scalar node in world XZ space. */
  rainRipplesNode,
  /** Animated dual-wave refracted underwater caustics TSL color node in world space (WebGPU WGSL + WebGL2 GLSL). */
  causticsNode,
  /** World-up slope-driven snow, moss, or dust cover TSL color node (WebGPU WGSL + WebGL2 GLSL). */
  slopeCoverNode,
  /** Fresnel + 60-degree hex interference grid + vertical pulse energy shield TSL color node (WebGPU WGSL + WebGL2 GLSL). */
  energyShieldNode,
  /** Animated world-Y scanline + shimmer + Fresnel silhouette hologram TSL color node (WebGPU WGSL + WebGL2 GLSL). */
  hologramNode,
  /** Ready-to-use iridescent precious opal material built over `opalNode` (WebGPU + WebGL2). */
  opal: (options: AuraOpalOptions = {}): AuraMaterialSpec =>
    nodeMaterial({
      colorNode: opalNode(options),
      roughnessNode: 0.08,
      metalnessNode: 0.05,
      clearcoatNode: 1,
      clearcoatRoughnessNode: 0.04,
      iridescenceNode: 0.9,
      iridescenceIORNode: 1.45,
      iridescenceThicknessNode: 340,
      backend: "wgsl"
    }),

  /**
   * threejs-parity SH-02 (L1): three-style custom shader material. `spec.glsl`
   * is required (GLSL is authoritative — `createAuraApp` mounts WebGL2);
   * `spec.wgsl` is optional and runs only on the WebGPU backend. Validation is
   * synchronous: a malformed or WGSL-only spec throws `invalid-material-spec`
   * here rather than at mount.
   */
  custom: (spec: AuraCustomMaterialSpec): AuraMaterialSpec => {
    assertAuraCustomMaterialSpec(spec);
    return { kind: "custom", custom: spec };
  },
  /**
   * GU47 E-D: cel-shaded material (`AuraToonMaterialOptions`): every scene light banded into `steps` between
   * `shadowColor` and `color` (or through a `ramp` texture), hemisphere fill, optional `rim`, scene fog, shadows.
   */
  toon: (options: (AuraToonMaterialOptions | AuraClassicToonOptions) & AuraCarriedMaterialOptions = {}): AuraMaterialSpec =>
    carryMaterialRenderOptions("material.toon", options, toonMaterial, CARRY_DEPTH_WRITE_AND_SIDE),
  /** Lane 514: height-banded rock layers with slope-based cliff colouring (`AuraStrataMaterialOptions`). */
  strata: (options: Parameters<typeof strataMaterial>[0] & AuraCarriedMaterialOptions = {}): AuraMaterialSpec =>
    carryMaterialRenderOptions("material.strata", options, strataMaterial, CARRY_DEPTH_WRITE),
  /** Lane 514: lit floor with an animated water-caustic pattern (`AuraCausticsMaterialOptions`). */
  caustics: (options: Parameters<typeof causticsMaterial>[0] & AuraCarriedMaterialOptions = {}): AuraMaterialSpec =>
    carryMaterialRenderOptions("material.caustics", options, causticsMaterial, CARRY_DEPTH_WRITE),
  /** Lane 514: soft additive beam shader for a cone or cylinder (`AuraLightBeamMaterialOptions`). */
  lightBeam: (options: Parameters<typeof lightBeamMaterial>[0] & AuraMaterialRenderOptions & Pick<AuraCarriedMaterialOptions, "wireframe"> = {}): AuraMaterialSpec =>
    carryMaterialRenderOptions("material.lightBeam", options, lightBeamMaterial),
  /**
   * An unlit material that takes its whole look from one "material capture" image: each pixel is coloured by
   * looking up the surface normal, as seen from the camera, in `map`. Scene lights do not affect it. `map` is
   * required (a texture handle or a typed texture asset; otherwise `TypeError`). `color` tints the result and
   * `opacity` (0 to 1, else `RangeError`) fades it.
   *
   * @example
   * ```ts
   * import { material, primitives, scene, texture } from "@aura3d/engine";
   *
   * // A 2 x 2 stand-in for a real matcap image: four RGBA pixels.
   * const pixels = new Uint8Array([255, 200, 160, 255, 200, 120, 90, 255, 120, 70, 60, 255, 40, 20, 20, 255]);
   * const clayMatcap = texture.data({ width: 2, height: 2, data: pixels });
   * const bust = primitives.sphere({ material: material.matcap({ map: clayMatcap, color: "#ffe9d6" }) });
   * const world = scene().add(bust);
   * ```
   */
  matcap: matcapMaterial,
  matcapNode: matcapNodeMaterial,
  normalNode: normalNodeMaterial,
  /** Linear view-depth grayscale; see AuraDepthPreviewMaterialOptions for supported paths and limits. */
  depth: depthPreviewMaterial,
  /** View-space normal RGB preview; see AuraNormalMaterialOptions for supported paths and limits. */
  normal: normalMaterial,
  /**
   * A debug material that paints each pixel by its world-space distance from `referencePosition` (default the
   * world origin): black at `near` (default 0), white at `far` (default 100), clamped outside that range. It is
   * unlit and opaque. `near` and `far` must be finite and non-negative with `far` greater, else `RangeError`.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * // Shade the floor by distance from a lamp at [0, 2, 0], fading to white 8 units away.
   * const heat = material.distance({ referencePosition: [0, 2, 0], near: 0, far: 8 });
   * const world = scene().add(primitives.plane({ size: [20, 20], material: heat }));
   * ```
   */
  distance: distanceMaterial,
  /**
   * A shadow catcher: the surface itself is invisible and only the shadow that falls on it is drawn, in `color`
   * (default black) at `opacity` (default 1; 0 to 1, else `RangeError`). `light` picks whose shadow map it reads:
   * `"directional"` (default), `"point"`, `"spot"` or `"combined"`. Combined visibility multiplies the selected maps.
   *
   * @example
   * ```ts
   * import { lights, material, primitives, scene } from "@aura3d/engine";
   *
   * // A model appears to stand on the page: only its shadow is drawn on the ground plane.
   * const catcher = primitives.plane({ size: [10, 10], material: material.shadow({ opacity: 0.4 }) });
   * const world = scene()
   *   .add(lights.key())
   *   .add(catcher)
   *   .add(primitives.box({ position: [0, 0.5, 0] }));
   * ```
   */
  shadow: shadowMaterial,
  velocity: velocityMaterial,
  graphRegistry,
  nodeInstance,
  importNodeObjects,
  /** Node material from a persistent graph or the existing TSL expression API. */
  node: (options: (TslMaterialNodeOptions | ShaderGraphMaterialOptions) & Pick<AuraCarriedMaterialOptions, "wireframe">, renderer?: Renderer): AuraMaterialSpec =>
    carryMaterialRenderOptions("material.node", options, (input = options) => {
      validateNodeSlots(input);
      return nodeMaterial(input, renderer);
    }),

  /**
   * The general lit material: `color`, `roughness` (0 mirror-like to 1 matte, default 0.55) and `metalness` (0 or
   * 1 for most real surfaces, default 0; `metallic` is the same value). Defaults to a light grey (`#d7dee8`).
   * Returns a plain spec for a node's `material` option. The three.js spelling `side: "double"` becomes
   * `doubleSided: true`. An invalid colour throws `AuraColorParseError`.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const gold = material.pbr({ color: "#ffc857", metalness: 1, roughness: 0.25 });
   * const plastic = material.pbr({ color: "#2f6fed", roughness: 0.4 });
   * const world = scene()
   *   .add(primitives.sphere({ position: [-0.7, 0.5, 0], material: gold }))
   *   .add(primitives.sphere({ position: [0.7, 0.5, 0], material: plastic }));
   * ```
   */
  pbr: (rawOptions: AuraMaterialSpec = {}): AuraMaterialSpec => {
    // E3-06: three.js spellings (`transparent`, `side`) normalise to the canonical options; unsupported guesses are noted.
    const { options, notes: guessNotes } = normalizeThreeMaterialAliases("material.pbr", rawOptions);
    for (const key of ["color", "emissive", "sheenColor", "specularColor", "attenuationColor"] as const) {
      assertPureAuraColorOption((options as Record<string, unknown>)[key], `material.pbr({ ${key} })`);
    }
    if (options.iridescenceThicknessRange !== undefined || options.iridescenceThicknessMinimum !== undefined ||
        options.iridescenceThicknessMaximum !== undefined) {
      resolveIridescenceThickness(options);
    }
    assertMaterialStandardSlots("material.pbr", options); // r187 parity (s08): displacementMap, alphaMap, lightMap
    return noteMaterialGuesses(noteUnrenderedOptions("material.pbr", options, resolveMaterialSpecDefaults({
      color: "#d7dee8",
      roughness: 0.55,
      metallic: options.metallic ?? options.metalness ?? 0,
      metalness: options.metalness ?? options.metallic ?? 0
    }, options)), guessNotes);
  },
  /**
   * 5.4 N7: three.js `MeshStandardMaterial` spelling (`color`, `roughness`, `metalness`, `emissive`, `map` ...).
   * Identical to `material.pbr(options)`, including the three.js option normalisation and its OPTION_IGNORED notes.
   */
  standard: (options: AuraMaterialSpec = {}): AuraMaterialSpec => material.pbr(options),
  /**
   * Film thickness endpoints are in nanometres. Explicit minimum/maximum
   * override the corresponding legacy range entries; omitted endpoints use
   * the range or the renderer defaults (100/400), respectively.
   */
  physical: (options: AuraMaterialSpec = {}): AuraMaterialSpec => {
    // P3 (muse3jsparity-PRD): the sync factory stays scalar (C1 decision —
    // no renderer change); extension params validate through the physical
    // matrix and every non-supported request rides the spec as a warning.
    const defined = PHYSICAL_SPEC_KEYS.reduce<Record<string, unknown>>((picked, key) => {
      const value = (options as Record<string, unknown>)[key];
      if (value !== undefined) picked[key] = value;
      return picked;
    }, {});
    const result = createPhysicalMaterialSpec(defined);
    const normalized = PHYSICAL_SPEC_KEYS.reduce<Record<string, unknown>>((picked, key) => {
      const value = (result.spec as Record<string, unknown>)[key];
      if (value !== undefined && (options as Record<string, unknown>)[key] !== undefined) picked[key] = value;
      return picked;
    }, {});
    return {
      ...material.pbr(options),
      ...normalized,
      ...(result.boundedWarnings.length > 0 ? { physicalWarnings: [...result.boundedWarnings] } : {})
    };
  },
  /**
   * A surface that glows in its own colour whatever the lighting. `emissive` defaults to `color`, and to cyan
   * (`#38d6ff`) when neither is given; the base colour defaults to near-black so the glow dominates. Raise
   * `emissiveIntensity` to make it brighter. It lights nothing else: add a light for that.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const screen = primitives.plane({
   *   name: "screen",
   *   size: [1.6, 0.9],
   *   material: material.emissive({ color: "#22d3ee", emissiveIntensity: 1.5 })
   * });
   * const world = scene().add(screen);
   * ```
   */
  emissive: (options: AuraMaterialSpec = {}): AuraMaterialSpec => resolveMaterialSpecDefaults({
    color: options.color ?? "#111827",
    emissive: options.emissive ?? options.color ?? "#38d6ff",
    roughness: options.roughness ?? 0.35,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    practical: options.practical ?? true
  }, options),
  /**
   * A polished metal: `metalness` 1, `roughness` 0.12, pale steel colour (`#dce6ee`), a thin clearcoat and
   * stronger environment reflections (`envMapIntensity` 1.45). Metals show their surroundings, so give the scene
   * an environment or lights to reflect. Every option overrides its default.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const copper = material.metal({ color: "#c87533", roughness: 0.3 });
   * const world = scene().add(primitives.torus({ size: 2, material: copper }));
   * ```
   */
  metal: (rawOptions: AuraMaterialSpec = {}): AuraMaterialSpec => {
    const { options, notes } = normalizeThreeMaterialAliases("material.metal", rawOptions);
    return noteMaterialGuesses(noteUnrenderedOptions("material.metal", options, resolveMaterialSpecDefaults({
      color: options.color ?? "#dce6ee",
      roughness: options.roughness ?? 0.12,
      metallic: options.metallic ?? options.metalness ?? 1,
      metalness: options.metalness ?? options.metallic ?? 1,
      clearcoat: options.clearcoat ?? 0.12,
      clearcoatRoughness: options.clearcoatRoughness ?? 0.16,
      envMapIntensity: options.envMapIntensity ?? 1.45
    }, options)), notes);
  },
  /**
   * A matte, non-metallic dark surface: `roughness` 0.86, `metalness` 0, colour `#111317`. Every option overrides
   * its default.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const tyre = primitives.torus({ name: "tyre", size: 1.2, params: { tube: 0.12 }, material: material.rubber() });
   * const mat = primitives.plane({ size: [3, 3], material: material.rubber({ color: "#3b1d1d" }) });
   * const world = scene().addMany([tyre, mat]);
   * ```
   */
  rubber: (options: AuraMaterialSpec = {}): AuraMaterialSpec => resolveMaterialSpecDefaults({
    color: options.color ?? "#111317",
    roughness: options.roughness ?? 0.86,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0
  }, options),
  /**
   * A see-through glass: `opacity` 0.24, `transmission` 1, `ior` 1.48, `thickness` 0.74, `roughness` 0.04, a full
   * clearcoat and strong reflections. It is drawn blended (because `opacity` is below 1), so what is behind it shows
   * through. `attenuationColor` defaults to `color` and tints light passing through.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const pane = primitives.box({ size: [2, 1.5, 0.05], position: [0, 0.75, 0], material: material.glass() });
   * const green = primitives.sphere({
   *   position: [1.5, 0.5, 0],
   *   material: material.glass({ color: "#b6f0c8", opacity: 0.4 })
   * });
   * const world = scene().addMany([pane, green, primitives.box({ position: [0, 0.5, -1.5] })]);
   * ```
   */
  glass: (options: AuraMaterialSpec = {}): AuraMaterialSpec => resolveMaterialSpecDefaults({
    color: options.color ?? "#d8f2ff",
    roughness: options.roughness ?? 0.04,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    opacity: options.opacity ?? 0.24,
    transmission: options.transmission ?? 1,
    clearcoat: options.clearcoat ?? 1,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.04,
    thickness: options.thickness ?? 0.74,
    ior: options.ior ?? 1.48,
    attenuationColor: options.attenuationColor ?? options.color ?? "#d8f2ff",
    attenuationDistance: options.attenuationDistance ?? 0.85,
    envMapIntensity: options.envMapIntensity ?? 1.85
  }, options),
  /**
   * A non-metallic surface under a glossy clear layer, like varnish or lacquer: `clearcoat` 1,
   * `clearcoatRoughness` 0.04, base `roughness` 0.16, colour `#e8edf5`. Every option overrides its default.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const helmet = primitives.sphere({ position: [0, 0.5, 0], material: material.clearcoat({ color: "#1d4ed8" }) });
   * const world = scene().add(helmet);
   * ```
   */
  clearcoat: (options: AuraMaterialSpec = {}): AuraMaterialSpec => resolveMaterialSpecDefaults({
    color: options.color ?? "#e8edf5",
    roughness: options.roughness ?? 0.16,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    clearcoat: options.clearcoat ?? 1,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.04,
    envMapIntensity: options.envMapIntensity ?? 1.35
  }, options),
  /**
   * A strongly glowing surface for signs and tubes: `emissiveIntensity` 2.8 over a near-black base. `emissive`
   * defaults to `color`, and to cyan (`#38d6ff`) when neither is given. Pair it with `effects.bloom` for a halo.
   *
   * @example
   * ```ts
   * import { effects, material, primitives, scene } from "@aura3d/engine";
   *
   * const tube = primitives.torus({ size: 1.5, position: [0, 1.5, 0], material: material.neon({ color: "#ff2bd6" }) });
   * const world = scene().add(tube).add(effects.bloom());
   * ```
   */
  neon: (options: AuraMaterialSpec = {}): AuraMaterialSpec => resolveMaterialSpecDefaults({
    color: options.color ?? "#0a1020",
    emissive: options.emissive ?? options.color ?? "#38d6ff",
    emissiveIntensity: options.emissiveIntensity ?? 2.8,
    roughness: options.roughness ?? 0.18,
    metallic: options.metallic ?? options.metalness ?? 0.04,
    metalness: options.metalness ?? options.metallic ?? 0.04,
    practical: options.practical ?? true
  }, options),
  /**
   * A dark, glossy floor that mirrors the environment: `roughness` 0.12, `metalness` 0.35, `clearcoat` 0.7, colour
   * `#05070d`. It reflects the environment map, not the objects standing on it.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const floor = primitives.plane({ name: "floor", size: [30, 30], material: material.reflectiveFloor() });
   * const world = scene().add(floor).add(primitives.box({ position: [0, 0.5, 0] }));
   * ```
   */
  reflectiveFloor: (options: AuraMaterialSpec = {}): AuraMaterialSpec => resolveMaterialSpecDefaults({
    color: options.color ?? "#05070d",
    roughness: options.roughness ?? 0.12,
    metallic: options.metallic ?? options.metalness ?? 0.35,
    metalness: options.metalness ?? options.metallic ?? 0.35,
    clearcoat: options.clearcoat ?? 0.7,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.08,
    envMapIntensity: options.envMapIntensity ?? 1.25
  }, options),
  /**
   * A glowing sun sphere drawn with the `solar-sun` shader on both WebGL2 and WebGPU: `coreColor` (`#fff7ad`) at the
   * disc centre blends to `rimColor` (`#f97316`) at the limb with limb-darkening exponent `falloff` (default 1.4),
   * mottled by animated granulation of amplitude `noiseStrength` (0.18); `emissiveIntensity` (2.45) sets the
   * brightness and `color` (`#ffd166`) tints the limb. Texture maps are not sampled (the shader is procedural).
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const sun = primitives.sphere({ name: "sun", size: 1.2, material: material.solarSun({ emissiveIntensity: 3 }) });
   * const world = scene().add(sun);
   * ```
   */
  solarSun: (options: AuraMaterialSpec = {}): AuraMaterialSpec => resolveMaterialSpecDefaults({
    name: options.name ?? "solar sun shader material",
    shader: "solar-sun",
    color: options.color ?? "#ffd166",
    coreColor: options.coreColor ?? "#fff7ad",
    rimColor: options.rimColor ?? "#f97316",
    emissive: options.emissive ?? options.color ?? "#ffd166",
    emissiveIntensity: options.emissiveIntensity ?? 2.45,
    noiseStrength: options.noiseStrength ?? 0.18,
    roughness: options.roughness ?? 0.18
  }, options),
  /**
   * A translucent additive halo for a slightly larger sphere around a sun, drawn with the `solar-corona` shader on both
   * WebGL2 and WebGPU: `coreColor` (`#ffd166`) near the sun blends to `rimColor` (`#f97316`) at the shell edge and the
   * glow fades to nothing at the silhouette with exponent `falloff` (2.7; higher is a tighter halo), streaked by
   * animated noise of amplitude `noiseStrength` (0.14). `opacity` (0.36) and `emissiveIntensity` (1.55) scale it.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const sun = primitives.sphere({ name: "sun", size: 1, material: material.solarSun() });
   * const corona = primitives.sphere({ name: "corona", size: 1.6, material: material.solarCorona({ opacity: 0.25 }) });
   * const world = scene().addMany([sun, corona]);
   * ```
   */
  solarCorona: (options: AuraMaterialSpec = {}): AuraMaterialSpec => resolveMaterialSpecDefaults({
    name: options.name ?? "solar corona shader material",
    shader: "solar-corona",
    color: options.color ?? "#ff9f1c",
    coreColor: options.coreColor ?? "#ffd166",
    rimColor: options.rimColor ?? "#f97316",
    emissive: options.emissive ?? options.color ?? "#ff9f1c",
    emissiveIntensity: options.emissiveIntensity ?? 1.55,
    opacity: options.opacity ?? 0.36,
    falloff: options.falloff ?? 2.7,
    noiseStrength: options.noiseStrength ?? 0.14,
    roughness: options.roughness ?? 0.35
  }, options),
  /**
   * A cloth surface: very rough (0.92), non-metallic, with a soft `sheen` (0.45) at grazing angles, a weak
   * environment response and a built-in woven normal pattern (replace it through `normal`). Colour `#d8dde6`.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const cushion = primitives.roundedBox({
   *   size: [1, 0.3, 1],
   *   position: [0, 0.15, 0],
   *   params: { radius: 0.3 },
   *   material: material.fabric({ color: "#7c3aed" })
   * });
   * const world = scene().add(cushion);
   * ```
   */
  fabric: (options: AuraMaterialSpec = {}): AuraMaterialSpec => resolveMaterialSpecDefaults({
    color: options.color ?? "#d8dde6",
    roughness: options.roughness ?? 0.92,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    envMapIntensity: options.envMapIntensity ?? 0.42,
    normal: options.normal ?? proceduralTexture("fabric-normal", { scale: 18, strength: 0.42, contrast: 0.62 }),
    sheen: options.sheen ?? 0.45,
    sheenRoughness: options.sheenRoughness ?? 0.78
  }, options),
  /**
   * Wrapped skin tier. The green channel of a linear thicknessMap modulates
   * thicknessMm. The lit direct lobe stays separate from the oily highlight.
   */
  skin: (options: AuraMaterialSpec & SkinOptics = {}): AuraMaterialSpec => {
    const { thicknessMm, diffusionRadiusMm, distortion, scale, power, attenuation, scatteringColor, ...surface } = options;
    const profile = resolveSkinOpticsPure({ thicknessMm, diffusionRadiusMm, distortion, scale, power, attenuation,
      scatteringColor: scatteringColor ?? surface.diffuseTransmissionColor });
    if (surface.thickness !== undefined || surface.transmission) {
      throw new RangeError("material.skin uses thicknessMm and diffuseTransmission. Use material.physical for volume refraction.");
    }
    return resolveMaterialSpecDefaults({
      color: "#bd8068", roughness: 0.42, diffuseTransmission: 0.38,
      diffuseTransmissionColor: skinTransmittancePure(profile), specularIntensity: 0.46
    }, { ...surface, characterSurface: profile });
  },
  /** Strand tangent with two independently shifted highlights and masked depth writes. */
  hairCards: (options: AuraMaterialSpec & HairOptics = {}): AuraMaterialSpec => {
    const { primaryShift, secondaryShift, secondaryWeight, strandPower, ...surface } = options;
    return resolveMaterialSpecDefaults({
      color: "#36241b", roughness: 0.32, anisotropy: 0.78, anisotropyRotation: -0.15,
      sheen: 0.28, sheenRoughness: 0.48, alphaMode: "mask", alphaCutoff: 0.5,
      doubleSided: true, alphaToCoverage: true
    }, { ...surface, characterSurface: resolveHairOpticsPure({ primaryShift, secondaryShift, secondaryWeight, strandPower }) });
  },
  /** Weave rotation in radians. Negative interiorNormalScale reverses relief on the lining. */
  textile: (options: AuraMaterialSpec & { readonly interiorNormalScale?: number } = {}): AuraMaterialSpec => {
    const { interiorNormalScale = -0.55, ...surface } = options;
    if (!Number.isFinite(interiorNormalScale) || Math.abs(interiorNormalScale) > 2) throw new RangeError("interiorNormalScale must be in [-2, 2]");
    return material.fabric({
      anisotropy: 0.28, anisotropyRotation: 0, doubleSided: true, sheen: 0.62, sheenRoughness: 0.64, ...surface,
      characterSurface: { kind: "textile", interiorNormalScale }
    });
  },
  /** Centered iris texture behind the glossy cornea. Clearcoat supplies the independent wet tear film. */
  eye: (options: AuraMaterialSpec & { readonly irisDepthMm?: number; readonly irisRadiusUv?: number } = {}): AuraMaterialSpec => {
    const { irisDepthMm = 2.2, irisRadiusUv = 0.24, ...surface } = options;
    if (!Number.isFinite(irisDepthMm) || irisDepthMm < 0 || irisDepthMm > 20 ||
      !Number.isFinite(irisRadiusUv) || irisRadiusUv < 0.001 || irisRadiusUv > 0.5) {
      throw new RangeError("eye requires irisDepthMm within [0, 20] and irisRadiusUv within [0.001, 0.5]");
    }
    if (irisDepthMm > 0 && !surface.texture) throw new TypeError("iris parallax requires a centered eye texture");
    return resolveMaterialSpecDefaults({
      color: "#ffffff", roughness: 0.18, ior: 1.376, clearcoat: 0.8, clearcoatRoughness: 0.06
    }, { ...surface, characterSurface: { kind: "eye", irisDepthMm, irisRadiusUv } });
  },
  /**
   * A mirror-bright metal: `material.metal` with `roughness` 0.018, a near-white colour and `envMapIntensity` 2.
   * It shows almost nothing but reflections, so it needs an environment to reflect.
   *
   * @example
   * ```ts
   * import { environments, material, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(environments.studio())
   *   .add(primitives.sphere({ position: [0, 0.5, 0], material: material.chrome() }));
   * ```
   */
  chrome: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "chrome",
    color: options.color ?? "#f8fbff",
    roughness: options.roughness ?? 0.018,
    metallic: options.metallic ?? options.metalness ?? 1,
    metalness: options.metalness ?? options.metallic ?? 1,
    clearcoat: options.clearcoat ?? 0.22,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.018,
    envMapIntensity: options.envMapIntensity ?? 2
  }, options, material.metal),
  /**
   * A metal with fine parallel scratches: `material.metal` with `roughness` 0.28, `anisotropy` 0.86 (highlights
   * stretch across the grain) and a built-in brushed pattern in the `normal` and `roughnessMap` slots.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const panel = primitives.box({ size: [2, 1, 0.05], position: [0, 0.5, 0], material: material.brushedMetal() });
   * const world = scene().add(panel);
   * ```
   */
  brushedMetal: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "brushed metal",
    color: options.color ?? "#d9e2ea",
    roughness: options.roughness ?? 0.28,
    anisotropy: options.anisotropy ?? 0.86,
    anisotropyRotation: options.anisotropyRotation ?? 1.5708,
    normal: options.normal ?? proceduralTexture("brushed-metal-anisotropy", { scale: 36, strength: 0.38, contrast: 0.7, direction: [1, 0, 0] }),
    roughnessMap: options.roughnessMap ?? proceduralTexture("brushed-metal-anisotropy", { scale: 42, strength: 0.44, contrast: 0.64, direction: [1, 0, 0] }),
    envMapIntensity: options.envMapIntensity ?? 1.55
  }, options, material.metal),
  /**
   * A translucent, blurry glass: `material.glass` with `roughness` 0.42, `opacity` 0.46, `transmission` 0.72 and a
   * fine scratch pattern in the `normal` slot.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const screen = primitives.box({ size: [2, 1.8, 0.04], position: [0, 0.9, 0], material: material.frostedGlass() });
   * const world = scene().add(screen).add(primitives.sphere({ position: [0, 0.5, -1] }));
   * ```
   */
  frostedGlass: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "frosted glass",
    color: options.color ?? "#d8f7ff",
    roughness: options.roughness ?? 0.42,
    opacity: options.opacity ?? 0.46,
    transmission: options.transmission ?? 0.72,
    thickness: options.thickness ?? 0.88,
    normal: options.normal ?? proceduralTexture("plastic-micro-scratch", { scale: 24, strength: 0.24, contrast: 0.5 }),
    envMapIntensity: options.envMapIntensity ?? 1.28
  }, options, material.glass),
  /**
   * The clearest glass preset: `material.glass` with `roughness` 0.015, `opacity` 0.2, `ior` 1.5 and
   * `envMapIntensity` 2.05.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const dome = primitives.sphere({ size: 2, position: [0, 1, 0], material: material.clearGlass() });
   * const world = scene().add(dome).add(primitives.box({ size: 0.6, position: [0, 0.3, 0] }));
   * ```
   */
  clearGlass: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "clear glass",
    color: options.color ?? "#c8f4ff",
    roughness: options.roughness ?? 0.015,
    opacity: options.opacity ?? 0.2,
    transmission: options.transmission ?? 1,
    thickness: options.thickness ?? 0.9,
    ior: options.ior ?? 1.5,
    envMapIntensity: options.envMapIntensity ?? 2.05
  }, options, material.glass),
  /**
   * Polished metal that reads as metal without tuning: full metalness, clearcoat-free reflection, and a hint so a scene
   * with no `environments.*` node binds the structured softbox probe (a near-uniform probe leaves a mirror nothing to
   * reflect). Pair with `environments.studio({ preset: "softbox" })` to say it explicitly. Wraps `material.metal`;
   * every option still overrides.
   */
  studioMetal: (options: AuraMaterialSpec = {}): AuraMaterialSpec => markStudioMaterial(presetFrom({
    name: options.name ?? "studio metal",
    color: options.color ?? "#d9dee5",
    roughness: options.roughness ?? 0.16,
    metallic: options.metallic ?? options.metalness ?? 1,
    metalness: options.metalness ?? options.metallic ?? 1,
    clearcoat: options.clearcoat ?? 0,
    envMapIntensity: options.envMapIntensity ?? 1
  }, options, material.metal)),
  /**
   * Clear glass that stays visible: physical transmission with `ior` and `thickness`, a faint `tint` carried by the
   * absorption colour, and the same softbox hint. `createAuraApp` also turns physical transmission on for a scene that
   * uses it (a source that sets `A3D_QR_MATERIALS_TRANSMISSION` explicitly wins). Glass shows the opaque scene behind it
   * plus reflections, so it needs something behind it and something to reflect; against a plain white backdrop and a
   * uniform probe it is invisible. Wraps `material.glass`; every option still overrides.
   */
  studioGlass: (options: AuraMaterialSpec & { readonly tint?: AuraColor } = {}): AuraMaterialSpec => {
    const { tint, ...rest } = options;
    return markStudioMaterial(presetFrom({
      name: rest.name ?? "studio glass",
      color: rest.color ?? tint ?? "#eaf6ff",
      roughness: rest.roughness ?? 0.01,
      opacity: rest.opacity ?? 1,
      transmission: rest.transmission ?? 1,
      thickness: rest.thickness ?? 0.8,
      ior: rest.ior ?? 1.5,
      clearcoat: rest.clearcoat ?? 0,
      attenuationColor: rest.attenuationColor ?? tint ?? "#a8d8ec",
      attenuationDistance: rest.attenuationDistance ?? 1.4,
      envMapIntensity: rest.envMapIntensity ?? 1.25
    }, rest, material.glass));
  },
  /**
   * A near-black, fully matte rubber: `material.rubber` with `roughness` 0.98, a grainy pattern in the `normal` and
   * `roughnessMap` slots and almost no environment reflection (`envMapIntensity` 0.22).
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const grip = primitives.cylinder({
   *   size: [0.3, 1.2, 0.3],
   *   position: [0, 0.6, 0],
   *   material: material.blackRubber()
   * });
   * const world = scene().add(grip);
   * ```
   */
  blackRubber: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "black rubber",
    color: options.color ?? "#0b0d11",
    roughness: options.roughness ?? 0.98,
    normal: options.normal ?? proceduralTexture("rubber-roughness", { scale: 28, strength: 0.34, contrast: 0.76 }),
    roughnessMap: options.roughnessMap ?? proceduralTexture("rubber-roughness", { scale: 32, strength: 0.8, contrast: 0.86 }),
    envMapIntensity: options.envMapIntensity ?? 0.22
  }, options, material.rubber),
  /**
   * An unglazed clay look: `material.pbr` with `roughness` 0.94, no metal, a warm brown (`#b98f73`) and a weak
   * environment response. Good for neutral "clay render" previews of a shape.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const clay = material.matteClay();
   * const world = scene()
   *   .add(primitives.torusKnot({ size: 0.4, position: [0, 1, 0], material: clay }))
   *   .add(primitives.plane({ size: [8, 8], material: material.matteClay({ color: "#d9d2c5" }) }));
   * ```
   */
  matteClay: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "matte clay",
    color: options.color ?? "#b98f73",
    roughness: options.roughness ?? 0.94,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    envMapIntensity: options.envMapIntensity ?? 0.28
  }, options, material.pbr),
  /**
   * Glazed ceramic: `material.clearcoat` with an off-white base (`#f3f7fb`), `roughness` 0.22 and `clearcoat` 0.78.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const mug = primitives.cylinder({
   *   size: [0.8, 1, 0.8],
   *   position: [0, 0.5, 0],
   *   material: material.ceramic({ color: "#fdf6e3" })
   * });
   * const world = scene().add(mug);
   * ```
   */
  ceramic: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "glazed ceramic",
    color: options.color ?? "#f3f7fb",
    roughness: options.roughness ?? 0.22,
    clearcoat: options.clearcoat ?? 0.78,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.08,
    envMapIntensity: options.envMapIntensity ?? 1.18
  }, options, material.clearcoat),
  /**
   * The brightest glow preset: `material.emissive` with `emissiveIntensity` 3.4 and a magenta default
   * (`#ff42c8`). `emissive` follows `color` unless you set it.
   *
   * @example
   * ```ts
   * import { effects, material, primitives, scene } from "@aura3d/engine";
   *
   * const orb = primitives.sphere({
   *   size: 0.6,
   *   position: [0, 1, 0],
   *   material: material.glowingEmissive({ color: "#facc15" })
   * });
   * const world = scene().add(orb).add(effects.bloom());
   * ```
   */
  glowingEmissive: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "glowing emissive",
    color: options.color ?? "#ff42c8",
    emissive: options.emissive ?? options.color ?? "#ff42c8",
    emissiveIntensity: options.emissiveIntensity ?? 3.4,
    roughness: options.roughness ?? 0.16,
    envMapIntensity: options.envMapIntensity ?? 0.3
  }, options, material.emissive),
  /**
   * Glossy painted bodywork: `material.clearcoat` with a red base (`#ef233c`), `roughness` 0.055, a hint of metal
   * (0.04) and a very smooth clear layer (`clearcoatRoughness` 0.018).
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const body = primitives.roundedBox({
   *   size: [2, 0.6, 1],
   *   position: [0, 0.5, 0],
   *   material: material.clearcoatPaint({ color: "#0ea5e9" })
   * });
   * const world = scene().add(body);
   * ```
   */
  clearcoatPaint: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "clearcoat paint",
    color: options.color ?? "#ef233c",
    roughness: options.roughness ?? 0.055,
    metallic: options.metallic ?? options.metalness ?? 0.04,
    metalness: options.metalness ?? options.metallic ?? 0.04,
    clearcoat: options.clearcoat ?? 1,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.018,
    envMapIntensity: options.envMapIntensity ?? 1.62
  }, options, material.clearcoat),
  /**
   * A knitted shoe-upper fabric: `material.fabric` with a pale blue default (`#dbeafe`), `roughness` 0.88, `sheen`
   * 0.34 and a tighter weave pattern.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const upper = primitives.capsule({ size: [0.5, 1.2, 0.5], material: material.sneakerMesh({ color: "#fca5a5" }) })
   *   .rotate(0, 0, Math.PI / 2)
   *   .position(0, 0.4, 0);
   * const world = scene().add(upper);
   * ```
   */
  sneakerMesh: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "sneaker mesh",
    color: options.color ?? "#dbeafe",
    roughness: options.roughness ?? 0.88,
    sheen: options.sheen ?? 0.34,
    normal: options.normal ?? proceduralTexture("fabric-normal", { scale: 34, strength: 0.48, contrast: 0.72 }),
    envMapIntensity: options.envMapIntensity ?? 0.36
  }, options, material.fabric),
  /**
   * A shoe-sole rubber: `material.blackRubber` with a dark slate default (`#111827`) and `roughness` 0.93.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const sole = primitives.roundedBox({
   *   size: [1.2, 0.15, 0.5],
   *   position: [0, 0.075, 0],
   *   material: material.sneakerRubber()
   * });
   * const world = scene().add(sole);
   * ```
   */
  sneakerRubber: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "sneaker rubber",
    color: options.color ?? "#111827",
    roughness: options.roughness ?? 0.93,
    normal: options.normal ?? proceduralTexture("rubber-roughness", { scale: 24, strength: 0.42, contrast: 0.7 }),
    envMapIntensity: options.envMapIntensity ?? 0.26
  }, options, material.blackRubber),
  /**
   * #84 (R-14-14 §8.6, Bank Shot): billiard felt. A pure C-03 sheen lobe over a rough diffuse base,
   * with the fabric procedural normal for the nap. No clearcoat, no metal.
   */
  felt: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "felt",
    color: options.color ?? "#0f5132",
    roughness: options.roughness ?? 0.94,
    sheen: options.sheen ?? 0.82,
    sheenRoughness: options.sheenRoughness ?? 0.62,
    sheenColor: options.sheenColor ?? options.color ?? "#3f8f6a",
    normal: options.normal ?? proceduralTexture("fabric-normal", { scale: 48, strength: 0.28, contrast: 0.55 }),
    envMapIntensity: options.envMapIntensity ?? 0.32
  }, options, material.fabric),
  /**
   * #84 (R-14-14 §8.6, Bank Shot rails): high-gloss lacquered wood/plastic. A dielectric base under a
   * C-03 clearcoat lobe; colour and roughness stay authored-overridable.
   */
  lacquer: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "lacquer",
    color: options.color ?? "#5b1a12",
    roughness: options.roughness ?? 0.38,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    clearcoat: options.clearcoat ?? 1,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.03,
    envMapIntensity: options.envMapIntensity ?? 1.2
  }, options, material.clearcoat),
  /**
   * #84 (R-14-14 §8.6, Turbo Drift): metallic car paint. A semi-metal base coat under a C-03
   * clearcoat lobe. Supply `flakes: true` for Voronoi platelet metallic flakes or pass `FlakeOptions`
   * for a seeded normal map. An explicit normal wins.
   */
  carPaint: ({ flakes, ...options }: AuraMaterialSpec & { flakes?: boolean | FlakeOptions } = {}): AuraMaterialSpec => presetFrom({
    ...(flakes === true && !options.normal
      ? { normal: proceduralTexture("car-paint-flakes-normal", { scale: 28, strength: 0.55, contrast: 0.78 }) }
      : flakes && typeof flakes === "object" && !options.normal
        ? { normal: textureFactory.flakes(flakes) }
        : {}),
    name: options.name ?? "car paint",
    color: options.color ?? "#b91c1c",
    roughness: options.roughness ?? 0.32,
    metallic: options.metallic ?? options.metalness ?? 0.65,
    metalness: options.metalness ?? options.metallic ?? 0.65,
    clearcoat: options.clearcoat ?? 1,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.02,
    envMapIntensity: options.envMapIntensity ?? 1.5
  }, options, material.clearcoat),
  /** Forged folded 1095/15N20 Damascus steel with acid-etched roughness & micro-step relief. */
  damascusSteel: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "damascus steel",
    color: options.color ?? "#8c96a4",
    roughness: options.roughness ?? 0.44,
    metallic: options.metallic ?? options.metalness ?? 0.94,
    metalness: options.metalness ?? options.metallic ?? 0.94,
    clearcoat: options.clearcoat ?? 0.24,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.14,
    normal: options.normal ?? proceduralTexture("damascus-steel-roughness", { scale: 8, strength: 0.78, contrast: 0.82 }),
    roughnessMap: options.roughnessMap ?? proceduralTexture("damascus-steel-roughness", { scale: 8, strength: 0.88, contrast: 0.84 }),
    envMapIntensity: options.envMapIntensity ?? 1.45
  }, options, material.metal),
  /** Hot-dip galvanized zinc sheet metal with polygonal crystalline spangle grains. */
  galvanizedZinc: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "galvanized zinc",
    color: options.color ?? "#b8c0c8",
    roughness: options.roughness ?? 0.48,
    metallic: options.metallic ?? options.metalness ?? 0.9,
    metalness: options.metalness ?? options.metallic ?? 0.9,
    normal: options.normal ?? proceduralTexture("galvanized-zinc-roughness", { scale: 10, strength: 0.55, contrast: 0.75 }),
    roughnessMap: options.roughnessMap ?? proceduralTexture("galvanized-zinc-roughness", { scale: 10, strength: 0.85, contrast: 0.82 }),
    envMapIntensity: options.envMapIntensity ?? 1.3
  }, options, material.metal),
  /** Concentric CNC lathe-turned brushed aluminum with radial anisotropic highlights. */
  turnedMetal: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "turned metal",
    color: options.color ?? "#d0d7de",
    roughness: options.roughness ?? 0.24,
    metallic: options.metallic ?? options.metalness ?? 0.96,
    metalness: options.metalness ?? options.metallic ?? 0.96,
    anisotropy: options.anisotropy ?? 0.82,
    normal: options.normal ?? proceduralTexture("radial-brushed-anisotropy", { scale: 18, strength: 0.45, contrast: 0.72 }),
    roughnessMap: options.roughnessMap ?? proceduralTexture("radial-brushed-anisotropy", { scale: 18, strength: 0.52, contrast: 0.68 }),
    envMapIntensity: options.envMapIntensity ?? 1.5
  }, options, material.metal),
  /** Thin-film oxide anodized titanium with physical iridescence shift & fine beadblast sheen. */
  anodizedTitanium: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "anodized titanium",
    color: options.color ?? "#7c8ea8",
    roughness: options.roughness ?? 0.22,
    metallic: options.metallic ?? options.metalness ?? 0.94,
    metalness: options.metalness ?? options.metallic ?? 0.94,
    iridescence: options.iridescence ?? 1,
    iridescenceIOR: options.iridescenceIOR ?? 2.35,
    iridescenceThicknessRange: options.iridescenceThicknessRange ?? [210, 440],
    clearcoat: options.clearcoat ?? 0.35,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.12,
    normal: options.normal ?? proceduralTexture("powder-coat-normal", { scale: 28, strength: 0.22, contrast: 0.55 }),
    envMapIntensity: options.envMapIntensity ?? 1.55
  }, options, material.metal),
  /** Electrostatically baked satin industrial powder-coat with fine orange-peel stipple. */
  powderCoat: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "powder coat",
    color: options.color ?? "#2e3944",
    roughness: options.roughness ?? 0.38,
    metallic: options.metallic ?? options.metalness ?? 0.22,
    metalness: options.metalness ?? options.metallic ?? 0.22,
    clearcoat: options.clearcoat ?? 0.55,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.18,
    normal: options.normal ?? proceduralTexture("powder-coat-normal", { scale: 18, strength: 0.52, contrast: 0.68 }),
    envMapIntensity: options.envMapIntensity ?? 1.05
  }, options, material.pbr),
  /** Dark sand-cast foundry iron with pitted grain stipple. */
  castIron: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "cast iron",
    color: options.color ?? "#2b2f35",
    roughness: options.roughness ?? 0.62,
    metallic: options.metallic ?? options.metalness ?? 0.86,
    metalness: options.metalness ?? options.metallic ?? 0.86,
    normal: options.normal ?? proceduralTexture("cast-iron-normal", { scale: 16, strength: 0.72, contrast: 0.78 }),
    envMapIntensity: options.envMapIntensity ?? 0.95
  }, options, material.metal),
  /** Pebbled saddle/club leather with organic Voronoi hide creases & subtle grazing sheen. */
  tooledLeather: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "tooled leather",
    color: options.color ?? "#5c3420",
    roughness: options.roughness ?? 0.52,
    metallic: options.metallic ?? options.metalness ?? 0.02,
    metalness: options.metalness ?? options.metallic ?? 0.02,
    sheen: options.sheen ?? 0.32,
    sheenRoughness: options.sheenRoughness ?? 0.62,
    normal: options.normal ?? proceduralTexture("tooled-leather-normal", { scale: 16, strength: 0.62, contrast: 0.76 }),
    envMapIntensity: options.envMapIntensity ?? 0.75
  }, options, material.pbr),
  /** Crushed mineral aggregate asphalt tarmac; lower `roughness` (<0.32) for damp SSR roads. */
  asphalt: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "asphalt",
    color: options.color ?? "#2b3038",
    roughness: options.roughness ?? 0.68,
    metallic: options.metallic ?? options.metalness ?? 0.02,
    metalness: options.metalness ?? options.metallic ?? 0.02,
    normal: options.normal ?? proceduralTexture("asphalt-aggregate-normal", { scale: 14, strength: 0.64, contrast: 0.74 }),
    envMapIntensity: options.envMapIntensity ?? 0.82
  }, options, material.pbr),
  /** Weathered bronze/copper with layered oxidized verdigris runoff roughness contrast. */
  patina: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "patina",
    color: options.color ?? "#5d8776",
    roughness: options.roughness ?? 0.62,
    metallic: options.metallic ?? options.metalness ?? 0.58,
    metalness: options.metalness ?? options.metallic ?? 0.58,
    normal: options.normal ?? proceduralTexture("verdigris-patina-roughness", { scale: 8, strength: 0.58, contrast: 0.78 }),
    roughnessMap: options.roughnessMap ?? proceduralTexture("verdigris-patina-roughness", { scale: 8, strength: 0.9, contrast: 0.82 }),
    envMapIntensity: options.envMapIntensity ?? 1.05
  }, options, material.metal),
  /** Glossy clearcoated 2x2 diagonal twill carbon fiber composite weave. */
  carbonFiber: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "carbon fiber",
    color: options.color ?? "#1a1f26",
    roughness: options.roughness ?? 0.24,
    metallic: options.metallic ?? options.metalness ?? 0.35,
    metalness: options.metalness ?? options.metallic ?? 0.35,
    clearcoat: options.clearcoat ?? 1,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.06,
    envMapIntensity: options.envMapIntensity ?? 1.35,
    normal: options.normal ?? proceduralTexture("carbon-fiber-twill-normal", { scale: 18, strength: 0.72, contrast: 0.85 })
  }, options, material.clearcoat),
  /** Industrial stamped diamond-plate steel deck with alternating 45-degree lozenge treads. */
  diamondPlate: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "diamond plate",
    color: options.color ?? "#8e98a4",
    roughness: options.roughness ?? 0.32,
    metallic: options.metallic ?? options.metalness ?? 0.92,
    metalness: options.metalness ?? options.metallic ?? 0.92,
    envMapIntensity: options.envMapIntensity ?? 1.25,
    normal: options.normal ?? proceduralTexture("diamond-plate-normal", { scale: 12, strength: 0.88, contrast: 0.9 })
  }, options, material.metal),
  /** Running-bond kiln-fired masonry brick with recessed mortar joints. */
  brick: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "brick",
    color: options.color ?? "#8c4230",
    roughness: options.roughness ?? 0.84,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    envMapIntensity: options.envMapIntensity ?? 0.52,
    normal: options.normal ?? proceduralTexture("brick-masonry-normal", { scale: 6, strength: 0.82, contrast: 0.85 })
  }, options, material.pbr),
  /** Architectural glazed ceramic tile with chamfered grout joints and kiln-glaze sheen. */
  ceramicTile: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "ceramic tile",
    color: options.color ?? "#ece9e1",
    roughness: options.roughness ?? 0.18,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    clearcoat: options.clearcoat ?? 0.72,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.08,
    envMapIntensity: options.envMapIntensity ?? 1.05,
    normal: options.normal ?? proceduralTexture("ceramic-tile-normal", { scale: 8, strength: 0.65, contrast: 0.8 })
  }, options, material.clearcoat),
  /** Polished architectural calcite marble with micro-rough mineral veining. */
  marble: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "marble",
    color: options.color ?? "#e9e6df",
    roughness: options.roughness ?? 0.14,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    clearcoat: options.clearcoat ?? 0.65,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.06,
    envMapIntensity: options.envMapIntensity ?? 1.15,
    roughnessMap: options.roughnessMap ?? proceduralTexture("marble-vein-roughness", { scale: 3, strength: 0.72, contrast: 0.88 })
  }, options, material.clearcoat),
  /** Honed architectural terrazzo with multi-scale speckled stone chips in cement matrix. */
  terrazzo: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "terrazzo",
    color: options.color ?? "#d9d3c7",
    roughness: options.roughness ?? 0.28,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    clearcoat: options.clearcoat ?? 0.32,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.14,
    envMapIntensity: options.envMapIntensity ?? 0.88,
    roughnessMap: options.roughnessMap ?? proceduralTexture("terrazzo-aggregate-roughness", { scale: 8, strength: 0.68, contrast: 0.85 })
  }, options, material.clearcoat),
  /** Matte over/under warp-and-weft woven upholstery textile with soft grazing sheen. */
  wovenFabric: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "woven fabric",
    color: options.color ?? "#435368",
    roughness: options.roughness ?? 0.88,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    sheen: options.sheen ?? 0.55,
    sheenRoughness: options.sheenRoughness ?? 0.72,
    envMapIntensity: options.envMapIntensity ?? 0.45,
    normal: options.normal ?? proceduralTexture("woven-fabric-normal", { scale: 22, strength: 0.58, contrast: 0.75 })
  }, options, material.fabric),
  /** Deep vertical furrowed organic tree bark surface. */
  bark: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "bark",
    color: options.color ?? "#4b392b",
    roughness: options.roughness ?? 0.92,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    envMapIntensity: options.envMapIntensity ?? 0.38,
    normal: options.normal ?? proceduralTexture("tree-bark-normal", { scale: 5, strength: 0.9, contrast: 0.85 })
  }, options, material.pbr),
  /** Asymmetric wind-sculpted aeolian desert sand ripples with fine grain speckle. */
  sandRipples: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "sand ripples",
    color: options.color ?? "#d9c298",
    roughness: options.roughness ?? 0.86,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    envMapIntensity: options.envMapIntensity ?? 0.52,
    normal: options.normal ?? proceduralTexture("sand-ripples-normal", { scale: 6, strength: 0.68, contrast: 0.78 })
  }, options, material.pbr),
  /**
   * #80 (R-14-14 §8.1) / #258: planet surface presets, delegating to the solar-system preset table
   * (`nodes/solar.ts`) so both entry points share one definition. Caller options override the preset.
   */
  planet: (preset: AuraSolarPlanetMaterialPreset = "rocky", options: AuraMaterialSpec = {}): AuraMaterialSpec =>
    // Every preset field (not just `name`) is marked preset-defaulted unless the caller supplies it.
    resolveMaterialSpecDefaults({ ...solarPlanetMaterial(preset), name: `planet ${preset}` }, options),
  /**
   * #80 (R-14-14 §8.1): atmosphere / shield shell for a slightly larger sphere around a planet.
   * Translucent, emissive, unlit-looking (roughness 1, no env): the §8.1 fallback without a rim
   * term. The rim falloff lobe is #88.
   */
  atmosphere: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "atmosphere",
    color: options.color ?? "#60a5fa",
    emissive: options.emissive ?? options.color ?? "#60a5fa",
    emissiveIntensity: options.emissiveIntensity ?? 0.6,
    opacity: options.opacity ?? 0.28,
    roughness: options.roughness ?? 1,
    envMapIntensity: options.envMapIntensity ?? 0
  }, options, material.emissive),
  /**
   * Describes a built-in generated pattern for a texture slot, with no image file: `"fabric-normal"`,
   * `"rubber-roughness"`, `"brushed-metal-anisotropy"`, `"plastic-micro-scratch"`, or (6.0) the terrain detail normals
   * `"grass-normal"`, `"rock-normal"`, `"sand-ripple-normal"` and `"soil-normal"` for the `normal` slot. `scale`
   * (default 1) is how many times the pattern repeats and `strength` (default 1) how pronounced it is. Returns a plain spec for the `normal`,
   * `roughnessMap`, `metalnessMap`, `occlusionMap` and `emissiveMap` options; the pixels are generated when the scene
   * compiles.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const weave = material.proceduralTexture("fabric-normal", { scale: 24, strength: 0.5 });
   * const sofa = primitives.roundedBox({
   *   size: [2, 0.8, 1],
   *   position: [0, 0.4, 0],
   *   material: material.pbr({ color: "#475569", roughness: 0.9, normal: weave })
   * });
   * const world = scene().add(sofa);
   * ```
   */
  proceduralTexture,
  proceduralTextures: {
    fabric: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("fabric-normal", { scale: 18, strength: 0.42, contrast: 0.62, ...options }),
    rubber: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("rubber-roughness", { scale: 28, strength: 0.7, contrast: 0.82, ...options }),
    brushedMetal: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("brushed-metal-anisotropy", { scale: 42, strength: 0.44, contrast: 0.68, direction: [1, 0, 0], ...options }),
    plastic: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("plastic-micro-scratch", { scale: 22, strength: 0.26, contrast: 0.5, ...options }),
    /** 6.0: grass-blade detail normal (blades stretched along v, in clumps) for turf, fairways and lawns. */
    grass: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("grass-normal", { scale: 4, strength: 0.55, contrast: 0.55, ...options }),
    /** 6.0: ridged, cracked rock detail normal for cliffs, boulders and rubble. */
    rock: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("rock-normal", { scale: 3, strength: 0.7, contrast: 0.6, ...options }),
    /** 6.0: wind-ripple sand detail normal (ripples run along v); bunkers, dunes and beaches. */
    sand: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("sand-ripple-normal", { scale: 10, strength: 0.45, contrast: 0.5, ...options }),
    /** 6.0: clumpy soil with scattered pebbles; paths, infields, clay and dirt. */
    soil: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("soil-normal", { scale: 4, strength: 0.6, contrast: 0.55, ...options }),
    /** 6.1.5: Voronoi metallic car-paint platelet flakes + clearcoat orange-peel normal map. */
    carPaintFlakes: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("car-paint-flakes-normal", { scale: 28, strength: 0.55, contrast: 0.78, ...options }),
    /** 6.1.5: Forged folded bilayer Damascus steel etch/roughness map. */
    damascusSteel: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("damascus-steel-roughness", { scale: 8, strength: 0.85, contrast: 0.82, ...options }),
    /** 6.1.5: Hot-dip galvanized zinc crystalline spangle roughness map. */
    galvanizedZinc: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("galvanized-zinc-roughness", { scale: 10, strength: 0.82, contrast: 0.78, ...options }),
    /** 6.1.5: Concentric CNC lathe-turned radial brushed metal anisotropy/groove map. */
    radialBrushed: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("radial-brushed-anisotropy", { scale: 18, strength: 0.48, contrast: 0.72, ...options }),
    /** 6.1.5: Baked industrial powder-coat orange-peel stipple normal map. */
    powderCoat: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("powder-coat-normal", { scale: 18, strength: 0.52, contrast: 0.68, ...options }),
    /** 6.1.5: Sand-cast foundry iron pitted stipple normal map. */
    castIron: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("cast-iron-normal", { scale: 16, strength: 0.72, contrast: 0.78, ...options }),
    /** 6.1.5: Pebbled organic Voronoi hide leather normal map. */
    tooledLeather: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("tooled-leather-normal", { scale: 16, strength: 0.62, contrast: 0.76, ...options }),
    /** 6.1.5: Crushed mineral aggregate asphalt tarmac normal map. */
    asphaltAggregate: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("asphalt-aggregate-normal", { scale: 14, strength: 0.64, contrast: 0.74, ...options }),
    /** 6.1.5: Oxidized copper/bronze verdigris runoff roughness map. */
    verdigrisPatina: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("verdigris-patina-roughness", { scale: 8, strength: 0.88, contrast: 0.8, ...options }),
    /** 6.2.1: 2x2 diagonal twill carbon fiber weave normal map. */
    carbonFiberTwill: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("carbon-fiber-twill-normal", { scale: 18, strength: 0.72, contrast: 0.85, ...options }),
    /** 6.2.1: Alternating orthogonal 45-degree raised steel diamond-plate normal map. */
    diamondPlate: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("diamond-plate-normal", { scale: 12, strength: 0.88, contrast: 0.9, ...options }),
    /** 6.2.1: Running-bond half-offset brick masonry normal map. */
    brickMasonry: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("brick-masonry-normal", { scale: 6, strength: 0.82, contrast: 0.85, ...options }),
    /** 6.2.1: Clean grid ceramic tile with chamfered grout joints normal map. */
    ceramicTile: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("ceramic-tile-normal", { scale: 8, strength: 0.65, contrast: 0.8, ...options }),
    /** 6.2.1: Multi-octave domain-warped calcite marble vein roughness map. */
    marbleVein: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("marble-vein-roughness", { scale: 3, strength: 0.72, contrast: 0.88, ...options }),
    /** 6.2.1: Multi-scale Voronoi speckled terrazzo aggregate stone chips roughness map. */
    terrazzoAggregate: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("terrazzo-aggregate-roughness", { scale: 8, strength: 0.68, contrast: 0.85, ...options }),
    /** 6.2.1: Crisp over/under warp-and-weft woven textile normal relief. */
    wovenFabric: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("woven-fabric-normal", { scale: 22, strength: 0.58, contrast: 0.75, ...options }),
    /** 6.2.1: Deep vertical domain-warped tree bark furrows and ridges normal map. */
    treeBark: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("tree-bark-normal", { scale: 5, strength: 0.9, contrast: 0.85, ...options }),
    /** 6.2.1: Asymmetric wind-sculpted aeolian sand ripples normal map. */
    sandRipples: (options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}) => proceduralTexture("sand-ripples-normal", { scale: 6, strength: 0.68, contrast: 0.78, ...options })
  },
  /**
   * Flattens a material into a named record of its thirteen editable numbers (`roughness`, `metalness`,
   * `transmission`, `clearcoat`, `ior` and so on), each filled with the value the renderer would use when the spec
   * leaves it out. Use it to drive sliders; turn the edited record back into a material with
   * `material.fromParameters`. The original spec is kept on `material`.
   *
   * @example
   * ```ts
   * import { material } from "@aura3d/engine";
   *
   * const editable = material.parameters("paint", material.clearcoatPaint());
   * console.log(editable.roughness, editable.clearcoat, editable.ior); // 0.055 1 1.5
   * const rougher = material.fromParameters({ ...editable, roughness: 0.5 });
   * console.log(rougher.roughness, rougher.color); // 0.5 "#ef233c"
   * ```
   */
  parameters: (name: string, spec: AuraMaterialSpec): AuraEditableMaterialParameters => ({
    kind: "aura-material-parameters",
    name,
    material: spec,
    roughness: spec.roughness ?? 0.55,
    metallic: spec.metallic ?? spec.metalness ?? 0,
    metalness: spec.metalness ?? spec.metallic ?? 0,
    transmission: spec.transmission ?? 0,
    clearcoat: spec.clearcoat ?? 0,
    clearcoatRoughness: spec.clearcoatRoughness ?? 0,
    thickness: spec.thickness ?? 0,
    ior: spec.ior ?? 1.5,
    sheen: spec.sheen ?? 0,
    iridescence: spec.iridescence ?? 0,
    anisotropy: spec.anisotropy ?? 0,
    envMapIntensity: spec.envMapIntensity ?? 1,
    emissiveIntensity: spec.emissiveIntensity ?? 0
  }),
  /**
   * Turns a record from `material.parameters` back into a material spec: the original spec with the thirteen
   * numeric fields replaced by the record's values. Colours, maps and every other field are carried over unchanged.
   *
   * @example
   * ```ts
   * import { material, primitives } from "@aura3d/engine";
   *
   * const editable = material.parameters("floor", material.reflectiveFloor());
   * // A slider moved: apply the new value and build the node again.
   * const edited = material.fromParameters({ ...editable, roughness: 0.6, clearcoat: 0 });
   * const floor = primitives.plane({ size: [10, 10], material: edited });
   * ```
   */
  fromParameters: (parameters: AuraEditableMaterialParameters): AuraMaterialSpec => ({
    ...parameters.material,
    roughness: parameters.roughness,
    metallic: parameters.metallic,
    metalness: parameters.metalness,
    transmission: parameters.transmission,
    clearcoat: parameters.clearcoat,
    clearcoatRoughness: parameters.clearcoatRoughness,
    thickness: parameters.thickness,
    ior: parameters.ior,
    sheen: parameters.sheen,
    iridescence: parameters.iridescence,
    anisotropy: parameters.anisotropy,
    envMapIntensity: parameters.envMapIntensity,
    emissiveIntensity: parameters.emissiveIntensity
  }),
  /**
   * Five ready-made editable records for a material test scene, named `chrome`, `glass`, `rubber`, `emissive` and
   * `clearcoat`, each built with `material.parameters` from the matching preset.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const swatches = material.labParameters().map((entry, index) =>
   *   primitives.sphere({
   *     name: entry.name,
   *     position: [index * 1.2 - 2.4, 0.5, 0],
   *     material: material.fromParameters(entry)
   *   })
   * );
   * const world = scene().addMany(swatches);
   * ```
   */
  labParameters: (): readonly AuraEditableMaterialParameters[] => [
    material.parameters("chrome", material.chrome()),
    material.parameters("glass", material.clearGlass()),
    material.parameters("rubber", material.blackRubber()),
    material.parameters("emissive", material.glowingEmissive({ color: "#ff4bd8", emissive: "#ff4bd8", emissiveIntensity: 3.2 })),
    material.parameters("clearcoat", material.clearcoatPaint({ color: "#ef4444" }))
  ],
  /**
   * Every named material preset with its default options, keyed by builder name: `chrome`, `brushedMetal`,
   * `frostedGlass`, `clearGlass`, `blackRubber`, `matteClay`, `ceramic`, `glowingEmissive`, `clearcoatPaint`,
   * `sneakerMesh`, `sneakerRubber`, `fabric`, `felt`, `lacquer` and `carPaint`. A new object is built on each call.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const entries = Object.entries(material.presets());
   * const swatches = entries.map(([name, spec], index) =>
   *   primitives.sphere({ name, size: 0.8, position: [(index % 5) - 2, 0.4, -Math.floor(index / 5)], material: spec })
   * );
   * const world = scene().addMany(swatches);
   * ```
   */
  presets: (): Readonly<Record<string, AuraMaterialSpec>> => ({
    chrome: material.chrome(),
    brushedMetal: material.brushedMetal(),
    frostedGlass: material.frostedGlass(),
    clearGlass: material.clearGlass(),
    blackRubber: material.blackRubber(),
    matteClay: material.matteClay(),
    ceramic: material.ceramic(),
    glowingEmissive: material.glowingEmissive(),
    clearcoatPaint: material.clearcoatPaint(),
    sneakerMesh: material.sneakerMesh(),
    sneakerRubber: material.sneakerRubber(),
    fabric: material.fabric(),
    felt: material.felt(),
    lacquer: material.lacquer(),
    carPaint: material.carPaint(),
    carbonFiber: material.carbonFiber(),
    diamondPlate: material.diamondPlate(),
    brick: material.brick(),
    ceramicTile: material.ceramicTile(),
    marble: material.marble(),
    terrazzo: material.terrazzo(),
    wovenFabric: material.wovenFabric(),
    bark: material.bark(),
    sandRipples: material.sandRipples()
  }),
  /**
   * Builds the data for a material editing panel: one entry per editable parameter with its current `value`, its
   * `min`, `max` and `step`, and whether it applies to this material (`visible`). `liveValues` holds the visible
   * ones by name and `summary` is a one-line description. It draws nothing; you render the controls.
   *
   * @example
   * ```ts
   * import { material } from "@aura3d/engine";
   *
   * const panel = material.inspector("glass", material.clearGlass());
   * for (const parameter of panel.parameters) {
   *   if (parameter.visible) console.log(parameter.name, parameter.value, parameter.min, parameter.max);
   * }
   * console.log(panel.summary); // "glass: roughness 0.015, metalness 0, transmission 1, clearcoat 1"
   * ```
   */
  inspector: (name: string, spec: AuraMaterialSpec): AuraMaterialInspectorPanel => createMaterialInspector(name, spec),
  /**
   * @deprecated Name-heuristic check (#192, PRD-13 T1.11): every result carries
   * `deprecated: true, kind: "structural-name-heuristic"`. Use `structuralQA.material` instead.
   */
  visualQA: (nodes: readonly AuraSceneNode[]): AuraMaterialVisualQAResult => validateMaterialVisualQA(nodes),
  /**
   * Reports which material features a spec, a list of specs or a whole scene asks for, and how far each is
   * supported. `requestedFeatures` lists what is used, `partialRequestedFeatures` and `unsupportedRequestedFeatures`
   * what needs care, and `warnings` says so in words. It only reads the specs: nothing is rendered or measured.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene().add(primitives.sphere({ material: material.clearGlass() }));
   * const report = material.capabilityDiagnostics(world);
   * console.log(report.requestedFeatures); // includes "transmission" and "clearcoat"
   * for (const warning of report.warnings) console.warn(warning);
   * ```
   */
  capabilityDiagnostics: (input?: AuraMaterialCapabilityInput): AuraMaterialCapabilityDiagnostics =>
    createMaterialCapabilityDiagnostics(input),
  /**
   * three.js r187 parity: unlit surface with maps (`MeshBasicMaterial`): colour map, alpha map, AO map, light map on
   * the second UV set, environment map with `combine`, displacement, and the shader hook. See `AuraClassicMaterialOptions`.
   *
   * @example
   * const sign = material.basic({ map: assets.sign, alphaMap: assets.signMask, alphaTest: 0.5 });
   */
  basic: (options: Parameters<typeof basicMaterial>[0] & AuraCarriedMaterialOptions = {}): AuraMaterialSpec =>
    carryMaterialRenderOptions("material.basic", options, basicMaterial, CARRY_DEPTH_WRITE),
  /**
   * three.js r187 parity: diffuse-only lit surface (`MeshLambertMaterial`). See `AuraLambertMaterialOptions`.
   *
   * @example
   * const clay = material.lambert({ color: "#c96f4a" });
   */
  lambert: (options: Parameters<typeof lambertMaterial>[0] & AuraCarriedMaterialOptions = {}): AuraMaterialSpec =>
    carryMaterialRenderOptions("material.lambert", options, lambertMaterial, CARRY_DEPTH_WRITE),
  /**
   * three.js r187 parity: Blinn-Phong lit surface (`MeshPhongMaterial`) with `specular` and `shininess`. See
   * `AuraPhongMaterialOptions`.
   *
   * @example
   * const plastic = material.phong({ color: "#2255cc", specular: "#ffffff", shininess: 80 });
   */
  phong: (options: Parameters<typeof phongMaterial>[0] & AuraCarriedMaterialOptions = {}): AuraMaterialSpec =>
    carryMaterialRenderOptions("material.phong", options, phongMaterial, CARRY_DEPTH_WRITE),
  /** Wet urban asphalt/cobblestone/flagstone with meniscus puddles & rain ripples (MIT `Edinburgh-Through-the-Lens`). */
  wetPavement,
  /** Wet automotive lacquer with 3D Voronoi F1 coat-normal rain beads & road spray (MIT `Edinburgh-Through-the-Lens`). */
  wetCarPaint,
  /** Dual-arc UV wiper-cleared rainy windscreen glass (MIT `Edinburgh-Through-the-Lens`). */
  wiperGlass,
  /** Optical pingpong prism automotive tail/brake-light lens facets (MIT `Edinburgh-Through-the-Lens`). */
  prismLens,
  /** Gravity-damped architectural runoff weathering (`rust/moss/soot/edgeWear`, MIT `Edinburgh-Through-the-Lens`). */
  weatheredFacade,
  /** Parallax 1.3–2.2 m full-depth backlit sash window with curtains & rain rivulets (MIT `Edinburgh-Through-the-Lens`). */
  interiorWindow,
  /** Deterministic seamless RGBA8 gravity-damped runoff weathering mask generator. */
  generateRunoffWeatheringAtlas
} as const;
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (Reflect.has(target, prop)) return Reflect.get(target, prop, receiver);
      if (typeof prop !== "string" || prop === "then" || prop === "toJSON") return undefined;
      const ext = getMaterialV64Extensions();
      if (ext && Reflect.has(ext, prop)) return Reflect.get(ext, prop);
      return (...a: unknown[]) => (requireMaterialV64(prop as keyof AuraMaterialV64Extensions) as (...x: unknown[]) => unknown)(...a);
    },
    has(target, prop) {
      const ext = getMaterialV64Extensions();
      return Reflect.has(target, prop) || (ext ? Reflect.has(ext, prop) : false);
    },
    ownKeys(target) {
      const ext = getMaterialV64Extensions();
      return ext ? [...new Set([...Reflect.ownKeys(target), ...Reflect.ownKeys(ext)])] : Reflect.ownKeys(target);
    },
    getOwnPropertyDescriptor(target, prop) {
      const own = Reflect.getOwnPropertyDescriptor(target, prop);
      if (own) return own;
      const ext = getMaterialV64Extensions();
      const desc = ext ? Reflect.getOwnPropertyDescriptor(ext, prop) : undefined;
      return desc ? { ...desc, configurable: true } : undefined;
    }
  }) as typeof base & AuraMaterialV64Extensions;
});

export function installFullMaterialBridge(): void {
  (globalThis as Record<symbol, unknown>)[PURE_COLOR_ERROR_CLASS_KEY] = AuraColorParseError;
  (globalThis as Record<symbol, unknown>)[FULL_COLOR_PARSER_KEY] = {
    parseSrgb: parseAuraColorSrgb,
    parseLinear: parseAuraColorLinear,
    assertOption: assertAuraColorOption
  };
  (globalThis as Record<symbol, unknown>)[CUSTOM_SPEC_ASSERT_KEY] = assertAuraCustomMaterialSpec;
  (globalThis as Record<symbol, unknown>)[MATERIAL_COPY_CERTIFY_KEY] = (source: AuraCustomMaterialSpec, copy: AuraCustomMaterialSpec): void => {
    if (isCertifiedGraphSpec(source)) certifyCompiledGraphMaterialSpec(copy);
  };
  (globalThis as Record<symbol, unknown>)[Symbol.for("aura3d.material.fullInstalled")] = true;
  installMaterialExtensions(material);
}

installFullMaterialBridge();
