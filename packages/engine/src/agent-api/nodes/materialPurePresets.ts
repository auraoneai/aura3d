/**
 * Pure leaf PBR/visual material presets bridge for non-minimal scenes.
 *
 * Installs the pure preset methods (`brushedMetal`, `carPaint`, `clearcoatPaint`,
 * `physical`, `strata`, `caustics`, `lightBeam`, `reflectiveFloor`, `felt`, `lacquer`,
 * `frostedGlass`, `clearGlass`, `blackRubber`, `matteClay`, `ceramic`, `glowingEmissive`,
 * `sneakerMesh`, `sneakerRubber`, `solarSun`, `solarCorona`, `planet`, `atmosphere`,
 * `proceduralTextures`, `copy`, `with`, `parameters`, `fromParameters`) onto
 * `Symbol.for("aura3d.material.extensions")` without pulling `@aura3d/rendering`
 * (`lanes/prd01.js`) or `@aura3d/assets`. Full `nodes/material.ts` upgrades this
 * slot automatically when loaded (`installFullMaterialBridge()`).
 */

import type { AuraMaterialSpec, AuraProceduralTextureKind, AuraProceduralTextureSpec, AuraSolarPlanetMaterialPreset } from "./types.js";
import type { FlakeOptions } from "./flakeNormals.js";
import { material as baseMaterial, type MaterialFullExtensions } from "./materialTslBridge.js";
import { causticsMaterial, lightBeamMaterial, strataMaterial } from "./material.visual.js";
import { createPhysicalMaterialSpec } from "../../material-physical/PhysicalMaterialSpec.js";
import { assertPureAuraColorOption, assertPureCustomMaterialSpec } from "../sceneMathCore.js";
import { copyMaterialSpec } from "./materialCopy.js";
import { lowerMaterialRenderOptions } from "../../contracts/materialRenderState.js";
import type { AuraMaterialRenderOptions } from "./materialRenderOptions.js";
import { AuraColorParseError, assertAuraColorOption, parseAuraColorLinear, parseAuraColorSrgb } from "../color.js";
import { FULL_COLOR_PARSER_KEY, PURE_COLOR_ERROR_CLASS_KEY } from "../sceneMathCore.js";

const MATERIAL_EXTENSIONS_KEY = Symbol.for("aura3d.material.extensions");
const MATERIAL_FULL_INSTALLED_KEY = Symbol.for("aura3d.material.fullInstalled");
const AURA_PRESET_DEFAULTS: unique symbol = Symbol.for("aura3d.presetDefaults");
const MATERIAL_COLOR_KEYS = ["color", "emissive", "sheenColor", "specularColor", "attenuationColor"] as const;
const PHYSICAL_SPEC_KEYS = [
  "clearcoat", "clearcoatRoughness", "clearcoatNormalScale", "clearcoatMap", "clearcoatRoughnessMap", "clearcoatNormalMap",
  "transmission", "thickness", "ior", "attenuationColor", "attenuationDistance", "dispersion", "transmissionMap", "thicknessMap",
  "sheen", "sheenColor", "sheenRoughness", "sheenColorMap", "sheenRoughnessMap",
  "iridescence", "iridescenceIOR", "iridescenceThickness", "iridescenceThicknessMinimum", "iridescenceThicknessMaximum", "iridescenceThicknessRange", "iridescenceMap", "iridescenceThicknessMap",
  "anisotropy", "anisotropyRotation", "anisotropyMap",
  "specularIntensity", "specularColor", "specularIntensityMap", "specularColorMap"
] as const;

const RENDER_OPTION_KEYS = ["forceSinglePass", "dithering", "toneMapped", "depthTest", "depthFunc", "polygonOffset", "colorWrite", "stencil", "blendEquation", "shadowSide", "wireframe"] as const;

function resolveDefaults(defaults: AuraMaterialSpec, options: AuraMaterialSpec): AuraMaterialSpec {
  for (const key of MATERIAL_COLOR_KEYS) {
    assertPureAuraColorOption((options as Record<string, unknown>)[key], `material preset ({ ${key} })`);
  }
  const defaultedKeys = new Set<string>();
  for (const key of Object.keys(defaults)) {
    if (!Object.prototype.hasOwnProperty.call(options, key)) defaultedKeys.add(key);
  }
  const spec = { ...defaults, ...options } as AuraMaterialSpec & { [AURA_PRESET_DEFAULTS]?: ReadonlySet<string> };
  spec[AURA_PRESET_DEFAULTS] = defaultedKeys;
  return spec;
}

function presetFrom(defaults: AuraMaterialSpec, options: AuraMaterialSpec, base: (merged: AuraMaterialSpec) => AuraMaterialSpec): AuraMaterialSpec {
  const merged = resolveDefaults(defaults, options);
  const spec = base(merged);
  (spec as { [AURA_PRESET_DEFAULTS]?: ReadonlySet<string> })[AURA_PRESET_DEFAULTS] =
    (merged as { [AURA_PRESET_DEFAULTS]?: ReadonlySet<string> })[AURA_PRESET_DEFAULTS];
  return spec;
}

function proceduralTexture(
  texture: AuraProceduralTextureKind,
  options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}
): AuraProceduralTextureSpec {
  return {
    kind: "aura-procedural-texture",
    texture,
    scale: options.scale ?? 1,
    strength: options.strength ?? 1,
    contrast: options.contrast,
    direction: options.direction,
    colorA: options.colorA,
    colorB: options.colorB
  };
}

function carryPureRenderOptions<TOptions extends Record<string, unknown>>(
  owner: string,
  options: TOptions,
  build: (rest: TOptions) => AuraMaterialSpec,
  carryDepthWrite = false
): AuraMaterialSpec {
  if (options === null || typeof options !== "object" || Array.isArray(options)) return build(options);
  const carried: Record<string, unknown> = {};
  const rest: Record<string, unknown> = {};
  const keys = carryDepthWrite ? [...RENDER_OPTION_KEYS, "depthWrite"] : [...RENDER_OPTION_KEYS];
  for (const [k, v] of Object.entries(options)) {
    if (v !== undefined && (keys as readonly string[]).includes(k)) carried[k] = v;
    else rest[k] = v;
  }
  const spec = build(rest as TOptions);
  if (Object.keys(carried).length === 0) return spec;
  lowerMaterialRenderOptions(carried as AuraMaterialRenderOptions, owner);
  if (spec.kind === "custom" && spec.custom) {
    const custom = { ...spec.custom, ...carried };
    assertPureCustomMaterialSpec(custom, owner);
    return { ...spec, ...carried, custom };
  }
  return { ...spec, ...carried };
}

function solarPlanetPreset(preset: AuraSolarPlanetMaterialPreset): AuraMaterialSpec {
  if (preset === "gas-giant") return baseMaterial.clearcoat({ color: "#f5d0a9", roughness: 0.2, clearcoat: 0.8, envMapIntensity: 0.88 });
  if (preset === "ice") return baseMaterial.clearcoat({ color: "#93c5fd", roughness: 0.24, clearcoat: 1, envMapIntensity: 1.05 });
  if (preset === "moon") return baseMaterial.pbr({ color: "#cbd5e1", roughness: 0.84, metallic: 0.01 });
  if (preset === "ringed") return baseMaterial.emissive({ color: "#fde68a", emissive: "#fde68a", opacity: 0.82 });
  if (preset === "lava-venus") return baseMaterial.emissive({ color: "#f59e0b", emissive: "#f97316", emissiveIntensity: 1.35 });
  return baseMaterial.pbr({ color: "#a8a29e", roughness: 0.76, metallic: 0.04 });
}

const blackRubberPreset = (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
  name: options.name ?? "black rubber",
  color: options.color ?? "#0b0d11",
  roughness: options.roughness ?? 0.98,
  normal: options.normal ?? proceduralTexture("rubber-roughness", { scale: 28, strength: 0.34, contrast: 0.76 }),
  roughnessMap: options.roughnessMap ?? proceduralTexture("rubber-roughness", { scale: 32, strength: 0.8, contrast: 0.86 }),
  envMapIntensity: options.envMapIntensity ?? 0.22
}, options, baseMaterial.rubber);

export const proceduralTextures: MaterialFullExtensions["proceduralTextures"] = {
  fabric: (options = {}) => proceduralTexture("fabric-normal", { scale: 18, strength: 0.42, contrast: 0.62, ...options }),
  rubber: (options = {}) => proceduralTexture("rubber-roughness", { scale: 28, strength: 0.7, contrast: 0.82, ...options }),
  brushedMetal: (options = {}) => proceduralTexture("brushed-metal-anisotropy", { scale: 42, strength: 0.44, contrast: 0.68, direction: [1, 0, 0], ...options }),
  plastic: (options = {}) => proceduralTexture("plastic-micro-scratch", { scale: 22, strength: 0.26, contrast: 0.5, ...options }),
  grass: (options = {}) => proceduralTexture("grass-normal", { scale: 4, strength: 0.55, contrast: 0.55, ...options }),
  rock: (options = {}) => proceduralTexture("rock-normal", { scale: 3, strength: 0.7, contrast: 0.6, ...options }),
  sand: (options = {}) => proceduralTexture("sand-ripple-normal", { scale: 10, strength: 0.45, contrast: 0.5, ...options }),
  soil: (options = {}) => proceduralTexture("soil-normal", { scale: 4, strength: 0.6, contrast: 0.55, ...options }),
  carPaintFlakes: (options = {}) => proceduralTexture("car-paint-flakes-normal", { scale: 28, strength: 0.55, contrast: 0.78, ...options }),
  damascusSteel: (options = {}) => proceduralTexture("damascus-steel-roughness", { scale: 8, strength: 0.85, contrast: 0.82, ...options }),
  galvanizedZinc: (options = {}) => proceduralTexture("galvanized-zinc-roughness", { scale: 10, strength: 0.82, contrast: 0.78, ...options }),
  radialBrushed: (options = {}) => proceduralTexture("radial-brushed-anisotropy", { scale: 18, strength: 0.48, contrast: 0.72, ...options }),
  powderCoat: (options = {}) => proceduralTexture("powder-coat-normal", { scale: 18, strength: 0.52, contrast: 0.68, ...options }),
  castIron: (options = {}) => proceduralTexture("cast-iron-normal", { scale: 16, strength: 0.72, contrast: 0.78, ...options }),
  tooledLeather: (options = {}) => proceduralTexture("tooled-leather-normal", { scale: 16, strength: 0.62, contrast: 0.76, ...options }),
  asphaltAggregate: (options = {}) => proceduralTexture("asphalt-aggregate-normal", { scale: 14, strength: 0.64, contrast: 0.74, ...options }),
  verdigrisPatina: (options = {}) => proceduralTexture("verdigris-patina-roughness", { scale: 8, strength: 0.88, contrast: 0.8, ...options }),
  carbonFiberTwill: (options = {}) => proceduralTexture("carbon-fiber-twill-normal", { scale: 18, strength: 0.72, contrast: 0.85, ...options }),
  diamondPlate: (options = {}) => proceduralTexture("diamond-plate-normal", { scale: 12, strength: 0.88, contrast: 0.9, ...options }),
  brickMasonry: (options = {}) => proceduralTexture("brick-masonry-normal", { scale: 6, strength: 0.82, contrast: 0.85, ...options }),
  ceramicTile: (options = {}) => proceduralTexture("ceramic-tile-normal", { scale: 8, strength: 0.65, contrast: 0.8, ...options }),
  marbleVein: (options = {}) => proceduralTexture("marble-vein-roughness", { scale: 3, strength: 0.72, contrast: 0.88, ...options }),
  terrazzoAggregate: (options = {}) => proceduralTexture("terrazzo-aggregate-roughness", { scale: 8, strength: 0.68, contrast: 0.85, ...options }),
  wovenFabric: (options = {}) => proceduralTexture("woven-fabric-normal", { scale: 22, strength: 0.58, contrast: 0.75, ...options }),
  treeBark: (options = {}) => proceduralTexture("tree-bark-normal", { scale: 5, strength: 0.9, contrast: 0.85, ...options }),
  sandRipples: (options = {}) => proceduralTexture("sand-ripples-normal", { scale: 6, strength: 0.68, contrast: 0.78, ...options })
};

export const pureMaterialPresets: Partial<MaterialFullExtensions> = {
  copy: (source: AuraMaterialSpec) => copyMaterialSpec(source),
  with: (source: AuraMaterialSpec, options: Partial<AuraMaterialSpec>) => ({ ...copyMaterialSpec(source), ...options }),
  strata: (options = {}) => carryPureRenderOptions("material.strata", options as Record<string, unknown>, (r) => strataMaterial(r as never), true),
  caustics: (options = {}) => carryPureRenderOptions("material.caustics", options as Record<string, unknown>, (r) => causticsMaterial(r as never), true),
  lightBeam: (options = {}) => carryPureRenderOptions("material.lightBeam", options as Record<string, unknown>, (r) => lightBeamMaterial(r as never), false),
  physical: (options: AuraMaterialSpec = {}): AuraMaterialSpec => {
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
      ...baseMaterial.pbr(options),
      ...normalized,
      ...(result.boundedWarnings.length > 0 ? { physicalWarnings: [...result.boundedWarnings] } : {})
    };
  },
  reflectiveFloor: (options: AuraMaterialSpec = {}): AuraMaterialSpec => resolveDefaults({
    color: options.color ?? "#05070d",
    roughness: options.roughness ?? 0.12,
    metallic: options.metallic ?? options.metalness ?? 0.35,
    metalness: options.metalness ?? options.metallic ?? 0.35,
    clearcoat: options.clearcoat ?? 0.7,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.08,
    envMapIntensity: options.envMapIntensity ?? 1.25
  }, options),
  solarSun: (options: AuraMaterialSpec = {}): AuraMaterialSpec => resolveDefaults({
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
  solarCorona: (options: AuraMaterialSpec = {}): AuraMaterialSpec => resolveDefaults({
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
  brushedMetal: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "brushed metal",
    color: options.color ?? "#d9e2ea",
    roughness: options.roughness ?? 0.28,
    anisotropy: options.anisotropy ?? 0.86,
    anisotropyRotation: options.anisotropyRotation ?? 1.5708,
    normal: options.normal ?? proceduralTexture("brushed-metal-anisotropy", { scale: 36, strength: 0.38, contrast: 0.7, direction: [1, 0, 0] }),
    roughnessMap: options.roughnessMap ?? proceduralTexture("brushed-metal-anisotropy", { scale: 42, strength: 0.44, contrast: 0.64, direction: [1, 0, 0] }),
    envMapIntensity: options.envMapIntensity ?? 1.55
  }, options, baseMaterial.metal),
  frostedGlass: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "frosted glass",
    color: options.color ?? "#d8f7ff",
    roughness: options.roughness ?? 0.42,
    opacity: options.opacity ?? 0.46,
    transmission: options.transmission ?? 0.72,
    thickness: options.thickness ?? 0.88,
    normal: options.normal ?? proceduralTexture("plastic-micro-scratch", { scale: 24, strength: 0.24, contrast: 0.5 }),
    envMapIntensity: options.envMapIntensity ?? 1.28
  }, options, baseMaterial.glass),
  clearGlass: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "clear glass",
    color: options.color ?? "#c8f4ff",
    roughness: options.roughness ?? 0.015,
    opacity: options.opacity ?? 0.2,
    transmission: options.transmission ?? 1,
    thickness: options.thickness ?? 0.9,
    ior: options.ior ?? 1.5,
    envMapIntensity: options.envMapIntensity ?? 2.05
  }, options, baseMaterial.glass),
  blackRubber: blackRubberPreset,
  matteClay: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "matte clay",
    color: options.color ?? "#b98f73",
    roughness: options.roughness ?? 0.94,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    envMapIntensity: options.envMapIntensity ?? 0.28
  }, options, baseMaterial.pbr),
  ceramic: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "glazed ceramic",
    color: options.color ?? "#f3f7fb",
    roughness: options.roughness ?? 0.22,
    clearcoat: options.clearcoat ?? 0.78,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.08,
    envMapIntensity: options.envMapIntensity ?? 1.18
  }, options, baseMaterial.clearcoat),
  glowingEmissive: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "glowing emissive",
    color: options.color ?? "#ff42c8",
    emissive: options.emissive ?? options.color ?? "#ff42c8",
    emissiveIntensity: options.emissiveIntensity ?? 3.4,
    roughness: options.roughness ?? 0.16,
    envMapIntensity: options.envMapIntensity ?? 0.3
  }, options, baseMaterial.emissive),
  clearcoatPaint: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "clearcoat paint",
    color: options.color ?? "#ef233c",
    roughness: options.roughness ?? 0.055,
    metallic: options.metallic ?? options.metalness ?? 0.04,
    metalness: options.metalness ?? options.metallic ?? 0.04,
    clearcoat: options.clearcoat ?? 1,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.018,
    envMapIntensity: options.envMapIntensity ?? 1.62
  }, options, baseMaterial.clearcoat),
  sneakerMesh: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "sneaker mesh",
    color: options.color ?? "#dbeafe",
    roughness: options.roughness ?? 0.88,
    sheen: options.sheen ?? 0.34,
    normal: options.normal ?? proceduralTexture("fabric-normal", { scale: 34, strength: 0.48, contrast: 0.72 }),
    envMapIntensity: options.envMapIntensity ?? 0.36
  }, options, baseMaterial.fabric),
  sneakerRubber: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "sneaker rubber",
    color: options.color ?? "#111827",
    roughness: options.roughness ?? 0.93,
    normal: options.normal ?? proceduralTexture("rubber-roughness", { scale: 24, strength: 0.42, contrast: 0.7 }),
    envMapIntensity: options.envMapIntensity ?? 0.26
  }, options, blackRubberPreset),
  felt: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "felt",
    color: options.color ?? "#0f5132",
    roughness: options.roughness ?? 0.94,
    sheen: options.sheen ?? 0.82,
    sheenRoughness: options.sheenRoughness ?? 0.62,
    sheenColor: options.sheenColor ?? options.color ?? "#3f8f6a",
    normal: options.normal ?? proceduralTexture("fabric-normal", { scale: 48, strength: 0.28, contrast: 0.55 }),
    envMapIntensity: options.envMapIntensity ?? 0.32
  }, options, baseMaterial.fabric),
  lacquer: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "lacquer",
    color: options.color ?? "#5b1a12",
    roughness: options.roughness ?? 0.38,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    clearcoat: options.clearcoat ?? 1,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.03,
    envMapIntensity: options.envMapIntensity ?? 1.2
  }, options, baseMaterial.clearcoat),
  carPaint: ({ flakes, ...options }: AuraMaterialSpec & { flakes?: boolean | FlakeOptions } = {}): AuraMaterialSpec => {
    const flakesFn = (globalThis as Record<symbol, ((opts: FlakeOptions) => unknown) | undefined>)[Symbol.for("aura3d.texture.flakes")];
    return presetFrom({
      ...(flakes === true && !options.normal
        ? { normal: proceduralTexture("car-paint-flakes-normal", { scale: 28, strength: 0.55, contrast: 0.78 }) }
        : flakes && typeof flakes === "object" && !options.normal && flakesFn
          ? { normal: flakesFn(flakes) as never }
          : {}),
      name: options.name ?? "car paint",
      color: options.color ?? "#b91c1c",
      roughness: options.roughness ?? 0.32,
      metallic: options.metallic ?? options.metalness ?? 0.65,
      metalness: options.metalness ?? options.metallic ?? 0.65,
      clearcoat: options.clearcoat ?? 1,
      clearcoatRoughness: options.clearcoatRoughness ?? 0.02,
      envMapIntensity: options.envMapIntensity ?? 1.5
    }, options, baseMaterial.clearcoat);
  },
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
  }, options, baseMaterial.metal),
  galvanizedZinc: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "galvanized zinc",
    color: options.color ?? "#b8c0c8",
    roughness: options.roughness ?? 0.48,
    metallic: options.metallic ?? options.metalness ?? 0.9,
    metalness: options.metalness ?? options.metallic ?? 0.9,
    normal: options.normal ?? proceduralTexture("galvanized-zinc-roughness", { scale: 10, strength: 0.55, contrast: 0.75 }),
    roughnessMap: options.roughnessMap ?? proceduralTexture("galvanized-zinc-roughness", { scale: 10, strength: 0.85, contrast: 0.82 }),
    envMapIntensity: options.envMapIntensity ?? 1.3
  }, options, baseMaterial.metal),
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
  }, options, baseMaterial.metal),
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
  }, options, baseMaterial.metal),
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
  }, options, baseMaterial.pbr),
  castIron: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "cast iron",
    color: options.color ?? "#2b2f35",
    roughness: options.roughness ?? 0.62,
    metallic: options.metallic ?? options.metalness ?? 0.86,
    metalness: options.metalness ?? options.metallic ?? 0.86,
    normal: options.normal ?? proceduralTexture("cast-iron-normal", { scale: 16, strength: 0.72, contrast: 0.78 }),
    envMapIntensity: options.envMapIntensity ?? 0.95
  }, options, baseMaterial.metal),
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
  }, options, baseMaterial.pbr),
  asphalt: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "asphalt",
    color: options.color ?? "#2b3038",
    roughness: options.roughness ?? 0.68,
    metallic: options.metallic ?? options.metalness ?? 0.02,
    metalness: options.metalness ?? options.metallic ?? 0.02,
    normal: options.normal ?? proceduralTexture("asphalt-aggregate-normal", { scale: 14, strength: 0.64, contrast: 0.74 }),
    envMapIntensity: options.envMapIntensity ?? 0.82
  }, options, baseMaterial.pbr),
  patina: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "patina",
    color: options.color ?? "#5d8776",
    roughness: options.roughness ?? 0.62,
    metallic: options.metallic ?? options.metalness ?? 0.58,
    metalness: options.metalness ?? options.metallic ?? 0.58,
    normal: options.normal ?? proceduralTexture("verdigris-patina-roughness", { scale: 8, strength: 0.58, contrast: 0.78 }),
    roughnessMap: options.roughnessMap ?? proceduralTexture("verdigris-patina-roughness", { scale: 8, strength: 0.9, contrast: 0.82 }),
    envMapIntensity: options.envMapIntensity ?? 1.05
  }, options, baseMaterial.metal),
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
  }, options, baseMaterial.clearcoat),
  diamondPlate: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "diamond plate",
    color: options.color ?? "#8e98a4",
    roughness: options.roughness ?? 0.32,
    metallic: options.metallic ?? options.metalness ?? 0.92,
    metalness: options.metalness ?? options.metallic ?? 0.92,
    envMapIntensity: options.envMapIntensity ?? 1.25,
    normal: options.normal ?? proceduralTexture("diamond-plate-normal", { scale: 12, strength: 0.88, contrast: 0.9 })
  }, options, baseMaterial.metal),
  brick: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "brick",
    color: options.color ?? "#8c4230",
    roughness: options.roughness ?? 0.84,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    envMapIntensity: options.envMapIntensity ?? 0.52,
    normal: options.normal ?? proceduralTexture("brick-masonry-normal", { scale: 6, strength: 0.82, contrast: 0.85 })
  }, options, baseMaterial.pbr),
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
  }, options, baseMaterial.clearcoat),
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
  }, options, baseMaterial.clearcoat),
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
  }, options, baseMaterial.clearcoat),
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
  }, options, baseMaterial.fabric),
  bark: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "bark",
    color: options.color ?? "#4b392b",
    roughness: options.roughness ?? 0.92,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    envMapIntensity: options.envMapIntensity ?? 0.38,
    normal: options.normal ?? proceduralTexture("tree-bark-normal", { scale: 5, strength: 0.9, contrast: 0.85 })
  }, options, baseMaterial.pbr),
  sandRipples: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "sand ripples",
    color: options.color ?? "#d9c298",
    roughness: options.roughness ?? 0.86,
    metallic: options.metallic ?? options.metalness ?? 0,
    metalness: options.metalness ?? options.metallic ?? 0,
    envMapIntensity: options.envMapIntensity ?? 0.52,
    normal: options.normal ?? proceduralTexture("sand-ripples-normal", { scale: 6, strength: 0.68, contrast: 0.78 })
  }, options, baseMaterial.pbr),
  opal: (options: AuraMaterialSpec & { readonly body?: string; readonly scale?: number; readonly flash?: number; readonly seed?: number } = {}): AuraMaterialSpec => {
    const { body, scale: _scale, flash: _flash, seed: _seed, ...rest } = options;
    return presetFrom({
      name: rest.name ?? "precious opal",
      color: rest.color ?? body ?? "#d8e9f5",
      roughness: rest.roughness ?? 0.12,
      metallic: rest.metallic ?? rest.metalness ?? 0.08,
      metalness: rest.metalness ?? rest.metallic ?? 0.08,
      clearcoat: rest.clearcoat ?? 1,
      clearcoatRoughness: rest.clearcoatRoughness ?? 0.04,
      iridescence: rest.iridescence ?? 1,
      iridescenceIOR: rest.iridescenceIOR ?? 1.5,
      iridescenceThicknessRange: rest.iridescenceThicknessRange ?? [180, 620],
      envMapIntensity: rest.envMapIntensity ?? 1.45
    }, rest, baseMaterial.clearcoat);
  },
  planet: (preset: AuraSolarPlanetMaterialPreset = "rocky", options: AuraMaterialSpec = {}): AuraMaterialSpec =>
    resolveDefaults({ ...solarPlanetPreset(preset), name: `planet ${preset}` }, options),
  atmosphere: (options: AuraMaterialSpec = {}): AuraMaterialSpec => presetFrom({
    name: options.name ?? "atmosphere",
    color: options.color ?? "#60a5fa",
    emissive: options.emissive ?? options.color ?? "#60a5fa",
    emissiveIntensity: options.emissiveIntensity ?? 0.6,
    opacity: options.opacity ?? 0.28,
    roughness: options.roughness ?? 1,
    envMapIntensity: options.envMapIntensity ?? 0
  }, options, baseMaterial.emissive),
  proceduralTexture,
  proceduralTextures
};

/** Install pure material presets + full CSS color parser if the full material bridge is not yet active. */
export function installPureMaterialPresetsBridge(): void {
  const g = globalThis as Record<symbol, unknown>;
  if (!g[PURE_COLOR_ERROR_CLASS_KEY]) g[PURE_COLOR_ERROR_CLASS_KEY] = AuraColorParseError;
  if (!g[FULL_COLOR_PARSER_KEY]) {
    g[FULL_COLOR_PARSER_KEY] = {
      parseSrgb: parseAuraColorSrgb,
      parseLinear: parseAuraColorLinear,
      assertOption: assertAuraColorOption
    };
  }
  if (g[MATERIAL_FULL_INSTALLED_KEY]) return;
  const existing = (g[MATERIAL_EXTENSIONS_KEY] as Partial<MaterialFullExtensions> | undefined) ?? {};
  // Preserve `pbr`/`custom`/`basic` delegation only when full material is loaded; pure presets fill the rest.
  g[MATERIAL_EXTENSIONS_KEY] = { ...pureMaterialPresets, ...existing };
}
