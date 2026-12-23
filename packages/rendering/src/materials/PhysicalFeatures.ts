/**
 * materials/PhysicalFeatures.ts — descriptor → `ProgramFeatures` partial
 * (PRD-04 P3-1, C-03 real). Pure mapping; consumed by `PhysicalMaterial` and
 * the legacy material classes' `programFeatures()`.
 *
 * The returned object deliberately omits `lights`, `shadows`, `environment`,
 * `fog`, `pass`, `target` and `backgroundCoverage` (C-03 `ProgramFeatureSource`
 * contract): materials never express frame-level program fields — §8.10's
 * invariant that no material can cap or disable lights.
 */
import type { MaterialExtensionFeature, ProgramFeatures } from "../contracts/program";
import { isUvSetIndex, type UvSetIndex } from "../contracts/uvSets";
import { PHYSICAL_LOBE_MAP_BITS, PROGRAM_LAMBERT_FEATURE, plainDiffuse } from "../program/MaterialFeatures";
import { QUALITY_TIERS } from "../contracts/quality";
import { materialLobes, type MaterialFeatureContext, type MaterialLobeInput } from "../contracts/materialLobes";
import type { MaterialLobe } from "../contracts/materialLobes";
import type { Texture } from "../Texture";
import { isTextureInstance } from "../textures/TextureIdentity";
import type { UniformValue } from "../RenderDevice";
import type { PhysicalMapBinding, PhysicalMapSlot, PhysicalMaterialDescriptor, PhysicalFeatureSet } from "./PhysicalMaterial";

export type { PhysicalFeatureSet };

/** The ProgramFeatures `maps` slots (C-02 names). */
const CORE_MAP_SLOTS = ["baseColor", "normal", "metallicRoughness", "occlusion", "emissive", "diffuseRoughness", "bump"] as const;

type CoreMapSlot = (typeof CORE_MAP_SLOTS)[number];

/** Internal observation of the normal lobe loop, never an extra selection. */
const selectiveLobeObservers = new WeakMap<MaterialFeatureContext, (entry: MaterialLobe) => void>();
export function observeSelectiveLobes(ctx: MaterialFeatureContext, observe: (entry: MaterialLobe) => void): void {
  selectiveLobeObservers.set(ctx, observe);
}

/**
 * Projects a descriptor into the `MaterialLobeInput` lobes read. Parameter
 * keys are the glTF factor names (`clearcoatFactor`, `iridescenceIor`, …);
 * texture keys are `PhysicalMapSlot` names.
 */
export function physicalMaterialLobeInput(descriptor: PhysicalMaterialDescriptor): MaterialLobeInput {
  const parameters: Record<string, unknown> = {
    baseColorFactor: descriptor.baseColorFactor,
    metallicFactor: descriptor.metallicFactor,
    roughnessFactor: descriptor.roughnessFactor,
    emissiveFactor: descriptor.emissiveFactor,
    emissiveStrength: descriptor.emissiveStrength,
    normalScale: descriptor.normalScale,
    occlusionStrength: descriptor.occlusionStrength,
    ior: descriptor.ior,
    alphaMode: descriptor.alphaMode,
    alphaCutoff: descriptor.alphaCutoff,
    alphaToCoverage: descriptor.alphaToCoverage,
    doubleSided: descriptor.doubleSided,
    unlit: descriptor.unlit
  };
  if (descriptor.specular) {
    parameters.specularFactor = descriptor.specular.factor;
    parameters.specularColorFactor = descriptor.specular.colorFactor;
  }
  if (descriptor.clearcoat) {
    parameters.clearcoatFactor = descriptor.clearcoat.factor;
    parameters.clearcoatRoughnessFactor = descriptor.clearcoat.roughnessFactor;
    parameters.clearcoatNormalScale = descriptor.clearcoat.normalScaleXY ?? descriptor.clearcoat.normalScale;
  }
  if (descriptor.sheen) {
    parameters.sheenColorFactor = descriptor.sheen.colorFactor;
    parameters.sheenRoughnessFactor = descriptor.sheen.roughnessFactor;
  }
  if (descriptor.iridescence) {
    parameters.iridescenceFactor = descriptor.iridescence.factor;
    parameters.iridescenceIor = descriptor.iridescence.ior;
    parameters.iridescenceThicknessMinimum = descriptor.iridescence.thicknessMin;
    parameters.iridescenceThicknessMaximum = descriptor.iridescence.thicknessMax;
  }
  if (descriptor.anisotropy) {
    parameters.anisotropyStrength = descriptor.anisotropy.strength;
    parameters.anisotropyRotation = descriptor.anisotropy.rotation;
  }
  if (descriptor.transmission) parameters.transmissionFactor = descriptor.transmission.factor;
  if (descriptor.volume) {
    parameters.volumeThicknessFactor = descriptor.volume.thicknessFactor;
    parameters.volumeAttenuationDistance = descriptor.volume.attenuationDistance;
    parameters.volumeAttenuationColor = descriptor.volume.attenuationColor;
  }
  if (descriptor.dispersion !== undefined) parameters.dispersion = descriptor.dispersion;
  if (descriptor.diffuseTransmission) {
    parameters.diffuseTransmissionFactor = descriptor.diffuseTransmission.factor;
    parameters.diffuseTransmissionColorFactor = descriptor.diffuseTransmission.colorFactor;
  }
  const textures: Record<string, Texture | undefined> = {};
  for (const [slot, binding] of Object.entries(descriptor.textures) as [PhysicalMapSlot, PhysicalMapBinding | undefined][]) {
    textures[slot] = binding?.texture;
  }
  return { parameters, textures };
}

/**
 * `ProgramFeatures` for one physical material. `extensions` comes from the
 * C-03 lobe registry filtered by `ctx.flags`; the Low tier folds the
 * iridescence film bit to `false` (Schlick fallback, P3-2).
 */
export function physicalFeatureSet(
  descriptor: PhysicalMaterialDescriptor,
  ctx: MaterialFeatureContext,
  overrides?: {
    readonly vertexColors?: boolean;
    readonly skinning?: ProgramFeatures["skinning"];
    readonly instancing?: ProgramFeatures["instancing"];
  }
): PhysicalFeatureSet {
  // The record is a pure function of the descriptor, the flags, the tier, overrides and the active lobe list (whose
  // identity changes with the registry version or the flags). An observed selection must run the loop, so it is never served.
  if (selectiveLobeObservers.has(ctx)) return computePhysicalFeatureSet(descriptor, ctx, overrides);
  const lobes = materialLobes(ctx.flags);
  const vertexColors = overrides?.vertexColors ?? false;
  const skinningInfluences = overrides?.skinning?.influences;
  const skinningPalette = overrides?.skinning?.palette;
  const instancingColor = overrides?.instancing?.color;
  let bucket = physicalFeatureSets.get(descriptor);
  if (bucket) {
    for (let i = 0; i < bucket.length; i += 1) {
      const entry = bucket[i]!;
      if (entry.flags === ctx.flags && entry.tier === ctx.tier && entry.lobes === lobes
        && entry.vertexColors === vertexColors && entry.skinningInfluences === skinningInfluences
        && entry.skinningPalette === skinningPalette && entry.instancingColor === instancingColor) {
        return entry.result;
      }
    }
  }
  const result = computePhysicalFeatureSet(descriptor, ctx, overrides);
  const nextEntry: CachedPhysicalFeatureSet = {
    flags: ctx.flags,
    tier: ctx.tier,
    lobes,
    vertexColors,
    skinningInfluences,
    skinningPalette,
    instancingColor,
    result
  };
  if (!bucket) {
    physicalFeatureSets.set(descriptor, [nextEntry]);
  } else if (bucket.length < 6) {
    bucket.push(nextEntry);
  } else {
    bucket[0] = nextEntry;
  }
  return result;
}

interface CachedPhysicalFeatureSet {
  readonly flags: MaterialFeatureContext["flags"];
  readonly tier: MaterialFeatureContext["tier"];
  readonly lobes: readonly MaterialLobe[];
  readonly vertexColors: boolean;
  readonly skinningInfluences: number | undefined;
  readonly skinningPalette: string | undefined;
  readonly instancingColor: boolean | undefined;
  readonly result: PhysicalFeatureSet;
}

const physicalFeatureSets = new WeakMap<PhysicalMaterialDescriptor, CachedPhysicalFeatureSet[]>();

function bindingTexCoord(binding: PhysicalMapBinding | undefined): UvSetIndex {
  return binding?.extendedTexCoord ?? binding?.texCoord ?? 0;
}

function computePhysicalFeatureSet(
  descriptor: PhysicalMaterialDescriptor,
  ctx: MaterialFeatureContext,
  overrides: Parameters<typeof physicalFeatureSet>[2]
): PhysicalFeatureSet {
  const input = physicalMaterialLobeInput(descriptor);
  const lowTier = ctx.tier.maxLightsPerPixel <= QUALITY_TIERS.low.maxLightsPerPixel;
  const extensions: MaterialExtensionFeature[] = [];
  const observe = selectiveLobeObservers.get(ctx);

  for (const lobe of materialLobes(ctx.flags)) {
    observe?.(lobe);
    const feature = lobe.feature(input);
    if (!feature) continue;
    const mapUvSets: Record<string, UvSetIndex> = {};
    for (const slot of feature.maps) mapUvSets[slot] = bindingTexCoord(descriptor.textures[slot as PhysicalMapSlot]);
    extensions.push({
      ...feature,
      ...(feature.maps.length ? { mapUvSets } : {}),
      ...(lobe.id === "iridescence" ? { bits: { ...feature.bits, film: !lowTier } } : {})
    });
  }
  if (ctx.flags.on("A3D_QR_MATERIALS") && !extensions.some((ext) => ext.lobe === "diffuse-transmission" || ext.lobe === "KHR_materials_diffuse_transmission")
    && (descriptor.diffuseTransmission?.factor || descriptor.textures.diffuseTransmission || descriptor.textures.diffuseTransmissionColor)) {
    const slots = (["diffuseTransmission", "diffuseTransmissionColor"] as const).filter((slot) => descriptor.textures[slot]);
    extensions.push({ lobe: "KHR_materials_diffuse_transmission", maps: slots,
      mapUvSets: Object.fromEntries(slots.map((slot) => [slot, bindingTexCoord(descriptor.textures[slot])])) as Record<string, UvSetIndex>, bits: {} });
  }
  const maps: { -readonly [K in CoreMapSlot]?: ProgramFeatures["maps"][K] } = {};
  for (const slot of CORE_MAP_SLOTS) {
    const binding = descriptor.textures[slot];
    if (binding) {
      maps[slot] = { uvSet: bindingTexCoord(binding), transform: binding.transform !== undefined };
    }
  }
  return {
    lighting: descriptor.unlit ? "unlit" : "lit",
    maps,
    extensions,
    alphaMode: descriptor.alphaMode,
    doubleSided: descriptor.doubleSided,
    vertexColors: overrides?.vertexColors ?? false,
    ...(overrides?.skinning ? { skinning: overrides.skinning } : {}),
    ...(overrides?.instancing ? { instancing: overrides.instancing } : {}),
    flatShading: false,
    diffuseModel: "lambert",
    specularAntialiasing: true,
    features: {}
  };
}

// ---------------------------------------------------------------------------
// Legacy option projection (P3-1): the five shipped material classes implement
// `programFeatures()` from a descriptor built out of their constructor
// options. Only fields the glTF descriptor knows are carried; renderState
// drives alphaMode/doubleSided. Descriptor-only — no legacy uniform changes.
// ---------------------------------------------------------------------------

import { Sampler } from "../Sampler";
import { isTextureBinding, TextureBinding } from "../TextureBinding";
import { lobeTexturePackPlan } from "./LobeTexturePack";
import { uvTransformMatrix } from "./uvTransformMatrix";
import { Material, type RenderState } from "../Material";
import { MaterialInstance } from "../MaterialInstance";

/** Structural view over the five legacy material option bags. */
export interface LegacyPhysicalMaterialOptions {
  readonly baseColor?: readonly [number, number, number, number];
  readonly color?: readonly [number, number, number, number];
  readonly metallic?: number;
  readonly roughness?: number;
  readonly emissiveColor?: readonly [number, number, number];
  readonly emissiveStrength?: number;
  readonly normalScale?: number | readonly [number, number];
  readonly occlusionStrength?: number;
  readonly ior?: number;
  readonly specularFactor?: number;
  readonly specularColorFactor?: readonly [number, number, number];
  readonly clearcoatFactor?: number;
  readonly clearcoatRoughnessFactor?: number;
  readonly clearcoatNormalScale?: number | readonly [number, number];
  readonly sheenColorFactor?: readonly [number, number, number];
  readonly sheenRoughnessFactor?: number;
  readonly iridescenceFactor?: number;
  readonly iridescenceIor?: number;
  readonly iridescenceThicknessMinimum?: number;
  readonly iridescenceThicknessMaximum?: number;
  readonly anisotropyStrength?: number;
  readonly anisotropyRotation?: number;
  readonly transmissionFactor?: number;
  readonly volumeThicknessFactor?: number;
  readonly volumeAttenuationDistance?: number;
  readonly volumeAttenuationColor?: readonly [number, number, number];
  readonly dispersion?: number;
  readonly diffuseTransmissionFactor?: number;
  readonly diffuseTransmissionColorFactor?: readonly [number, number, number];
  readonly renderState?: Partial<RenderState>;
  readonly textureTexCoords?: Readonly<Partial<Record<string, number>>>;
}

/** Texture bindings can change after construction. Re-select their presence
 * and UV set from the live material (or instance) before keying a draw.
 * Transform components remain uniforms, so editing them does not recompile. */
export function withLivePhysicalMapFeatures<T extends PhysicalFeatureSet>(
  record: T,
  source: { getParameter(name: string): UniformValue | undefined },
  ctx?: MaterialFeatureContext
): T {
  // Fast path for Material / MaterialInstance using featureRevision + textureBindingsSnapshot so per-frame
  // u_lightData / u_prd02* pass uniform updates do not invalidate material feature records.
  if (source instanceof Material && source.getParameter === Material.prototype.getParameter) {
    const revA = source.getFeatureRevision();
    const disposed = countDisposedBindings(source.textureBindingsSnapshot());
    let bySource = liveFeatureRecords.get(record);
    const cached = bySource?.get(source);
    if (cached && cached.snapshot === null && cached.revA === revA && cached.revB === 0
      && cached.disposed === disposed && cached.flags === ctx?.flags && cached.tier === ctx?.tier) {
      return cached.result as T;
    }
    const result = computeLivePhysicalMapFeatures(record, source, ctx);
    if (!bySource) liveFeatureRecords.set(record, bySource = new WeakMap());
    bySource.set(source, { snapshot: null, revA, revB: 0, disposed, flags: ctx?.flags, tier: ctx?.tier, result });
    return result;
  }
  if (source instanceof MaterialInstance
    && source.getParameter === MaterialInstance.prototype.getParameter
    && source.baseMaterial.getParameter === Material.prototype.getParameter) {
    const revA = source.baseMaterial.getFeatureRevision();
    const revB = source.getFeatureOverrideRevision();
    const disposed = countDisposedBindings(source.textureBindingsSnapshot());
    let bySource = liveFeatureRecords.get(record);
    const cached = bySource?.get(source);
    if (cached && cached.snapshot === null && cached.revA === revA && cached.revB === revB
      && cached.disposed === disposed && cached.flags === ctx?.flags && cached.tier === ctx?.tier) {
      return cached.result as T;
    }
    const result = computeLivePhysicalMapFeatures(record, source, ctx);
    if (!bySource) liveFeatureRecords.set(record, bySource = new WeakMap());
    bySource.set(source, { snapshot: null, revA, revB, disposed, flags: ctx?.flags, tier: ctx?.tier, result });
    return result;
  }
  // Fallback for custom/mocked parameter sources.
  const snapshotSource = source as { parameterSnapshot?: () => ReadonlyMap<string, unknown> };
  if (typeof snapshotSource.parameterSnapshot !== "function") return computeLivePhysicalMapFeatures(record, source, ctx);
  const snapshot = snapshotSource.parameterSnapshot();
  const disposed = disposedTextureCount(snapshot);
  let bySource = liveFeatureRecords.get(record);
  const cached = bySource?.get(source);
  if (cached && cached.snapshot === snapshot && cached.disposed === disposed && cached.flags === ctx?.flags && cached.tier === ctx?.tier) return cached.result as T;
  const result = computeLivePhysicalMapFeatures(record, source, ctx);
  if (!bySource) liveFeatureRecords.set(record, bySource = new WeakMap());
  bySource.set(source, { snapshot, revA: -1, revB: -1, disposed, flags: ctx?.flags, tier: ctx?.tier, result });
  return result;
}

const liveFeatureRecords = new WeakMap<object, WeakMap<object, {
  readonly snapshot: ReadonlyMap<string, unknown> | null;
  readonly revA: number;
  readonly revB: number;
  readonly disposed: number;
  readonly flags: MaterialFeatureContext["flags"] | undefined;
  readonly tier: MaterialFeatureContext["tier"] | undefined;
  readonly result: PhysicalFeatureSet;
}>>();

const snapshotTextureBindings = new WeakMap<ReadonlyMap<string, unknown>, readonly TextureBinding[]>();

function countDisposedBindings(bindings: readonly TextureBinding[]): number {
  let count = 0;
  for (let i = 0; i < bindings.length; i += 1) {
    if (bindings[i]!.texture?.disposed) count += 1;
  }
  return count;
}

function disposedTextureCount(parameters: ReadonlyMap<string, unknown>): number {
  let bindings = snapshotTextureBindings.get(parameters);
  if (!bindings) {
    const collected: TextureBinding[] = [];
    for (const value of parameters.values()) {
      if (isTextureBinding(value)) collected.push(value);
    }
    bindings = collected;
    snapshotTextureBindings.set(parameters, bindings);
  }
  return countDisposedBindings(bindings);
}

type TextureParamNames = { readonly texture: string; readonly enabled: string; readonly texCoord: string };
const textureParamNameCache = new Map<string, TextureParamNames>();
/** `u_<slot>Texture` and its switches, built once per slot: live feature selection runs per draw. */
function textureParamNames(slot: string): TextureParamNames {
  let names = textureParamNameCache.get(slot);
  if (!names) {
    const texture = `u_${slot}Texture`;
    names = { texture, enabled: `${texture}Enabled`, texCoord: `${texture}TexCoord` };
    textureParamNameCache.set(slot, names);
  }
  return names;
}

const textureShareIds = new WeakMap<object, number>();
let nextTextureShareId = 1;
/** Texture identity plus every sampler field that changes a sample: equal keys can read through one sampler binding. */
function textureShareKey(binding: TextureBinding): string {
  const texture = binding.texture!;
  let id = textureShareIds.get(texture);
  if (id === undefined) { id = nextTextureShareId++; textureShareIds.set(texture, id); }
  const sampler = binding.sampler;
  return `${id}|${sampler.minFilter}|${sampler.magFilter}|${sampler.addressU}|${sampler.addressV}|${sampler.addressW ?? ""}|${sampler.maxAnisotropy}|${sampler.mirror}|${sampler.compare ?? ""}|${sampler.compareFunction ?? ""}`;
}

function computeLivePhysicalMapFeatures<T extends PhysicalFeatureSet>(
  record: T,
  source: { getParameter(name: string): UniformValue | undefined },
  ctx?: MaterialFeatureContext
): T {
  const maps = { ...record.maps };
  for (const slot of ["baseColor", "normal", "metallicRoughness", "occlusion", "emissive", "diffuseRoughness", "bump"] as const) {
    const names = textureParamNames(slot);
    const texture = source.getParameter(names.texture);
    if (texture === undefined) continue; // descriptor-only material: C-03 binds it later
    if (!isTextureBinding(texture) || !texture.texture || source.getParameter(names.enabled) === 0) {
      delete maps[slot];
      continue;
    }
    const coord = source.getParameter(names.texCoord);
    if (coord !== undefined && !isUvSetIndex(coord)) throw new RangeError(`${slot} texture texCoord must be 0 through 7`);
    maps[slot] = { uvSet: isUvSetIndex(coord) ? coord : 0, transform: false };
  }
  const selectedExtensions = [...record.extensions];
  if (ctx?.flags.on("A3D_QR_MATERIALS")) {
    const number = (name: string, fallback = 0) => {
      const value = source.getParameter(name);
      return typeof value === "number" ? value : fallback;
    };
    const vectorDiffers = (name: string, fallback: number) => {
      const value = source.getParameter(name);
      return (Array.isArray(value) || value instanceof Float32Array) && Array.from(value).some((part) => part !== fallback);
    };
    const scalarActive: Readonly<Record<string, boolean>> = {
      clearcoat: number("u_clearcoatFactor") > 0,
      sheen: vectorDiffers("u_sheenColorFactor", 0) || number("u_sheenRoughnessFactor") > 0,
      iridescence: number("u_iridescenceFactor") > 0,
      anisotropy: number("u_anisotropyStrength") > 0,
      transmission: number("u_transmissionFactor") > 0,
      "diffuse-transmission": number("u_diffuseTransmissionFactor") > 0,
      volume: number("u_volumeThicknessFactor") > 0,
      specular: number("u_specularFactor", 1) !== 1 || vectorDiffers("u_specularColorFactor", 1)
    };
    for (const [lobe, slots] of Object.entries(PHYSICAL_LOBE_MAP_BITS)) {
      if (lobe === "KHR_materials_diffuse_transmission") continue; // alias for externally authored feature records
      if (selectedExtensions.some((ext) => ext.lobe === lobe || (lobe === "diffuse-transmission" && ext.lobe === "KHR_materials_diffuse_transmission"))) continue;
      const hasLiveMap = Object.keys(slots).some((slot) => {
        const names = textureParamNames(slot);
        const texture = source.getParameter(names.texture);
        return isTextureBinding(texture) && !!texture.texture && !texture.texture.disposed && source.getParameter(names.enabled) !== 0;
      });
      if (scalarActive[lobe] || hasLiveMap) {
        selectedExtensions.push({ lobe, maps: [], bits: lobe === "iridescence" ? { film: ctx.tier.maxLightsPerPixel > QUALITY_TIERS.low.maxLightsPerPixel } : {} });
      }
    }
    if (number("u_dispersion") > 0 && !selectedExtensions.some((ext) => ext.lobe === "dispersion" || ext.lobe === "KHR_materials_dispersion")) {
      selectedExtensions.push({ lobe: "dispersion", maps: [], bits: {} });
    }
  }
  const resolvedExtensions = selectedExtensions.map((ext) => {
    const switches = PHYSICAL_LOBE_MAP_BITS[ext.lobe];
    if (!switches) return ext;
    const slots = new Set(ext.maps);
    const mapUvSets = { ...ext.mapUvSets };
    const bits = { ...ext.bits };
    for (const [slot, bit] of Object.entries(switches)) {
      const names = textureParamNames(slot);
      const texture = source.getParameter(names.texture);
      // Descriptor-only materials bind their textures later through C-03.
      if (texture !== undefined) {
        if (isTextureBinding(texture) && texture.texture && !texture.texture.disposed && source.getParameter(names.enabled) !== 0) slots.add(slot);
        else slots.delete(slot);
      }
      bits[bit] = slots.has(slot);
      if (!slots.has(slot)) { delete mapUvSets[slot]; continue; }
      const coord = source.getParameter(names.texCoord);
      if (coord !== undefined && !isUvSetIndex(coord)) throw new RangeError(`${slot} texture texCoord must be 0 through 7`);
      mapUvSets[slot] = isUvSetIndex(coord) ? coord : (mapUvSets[slot] ?? 0);
    }
    return { ...ext, maps: [...slots], mapUvSets, bits };
  });
  // Lobe slots that bind the same texture with the same sampler state share one sampler in the program (glTF packs
  // clearcoat R / roughness G, sheen colour RGB / roughness A, iridescence R / thickness G and similar pairs into one
  // image). The first slot in lobe order owns it; each slot keeps its UV set, transform and channel.
  const owners = new Map<string, string>();
  const sharedExtensions = resolvedExtensions.map((ext) => {
    if (!PHYSICAL_LOBE_MAP_BITS[ext.lobe] || ext.maps.length === 0) return ext;
    const shares: Record<string, string> = {};
    for (const slot of ext.maps) {
      const binding = source.getParameter(textureParamNames(slot).texture);
      if (!isTextureBinding(binding) || !binding.texture) continue;
      const key = textureShareKey(binding);
      const owner = owners.get(key);
      if (owner === undefined) owners.set(key, slot);
      else shares[slot] = owner;
    }
    return Object.keys(shares).length ? { ...ext, mapShares: shares } : ext;
  });
  // Over the 16-unit budget: every extension slot moves into a per-colour-space texture array (LobeTexturePack.ts).
  const pack = lobeTexturePackPlan(source);
  if (pack) {
    for (let index = 0; index < sharedExtensions.length; index += 1) {
      const ext = sharedExtensions[index]!;
      const packed = ext.maps.filter((slot) => pack.slots[slot] !== undefined);
      if (!packed.length) continue;
      const { mapShares: _shares, ...rest } = ext;
      sharedExtensions[index] = { ...rest, mapPacks: Object.fromEntries(packed.map((slot) => [slot, pack.slots[slot]!])) };
    }
  }
  // Keep authored factors and maps for animation. Only the live render key drops inactive lobes.
  const factorAllowsLobe = (name: string) => {
    const value = source.getParameter(name);
    // Descriptor-only sources can omit the runtime uniform.
    return value === undefined || (typeof value === "number" && Number.isFinite(value) && value > 0);
  };
  const transmissionFactorActive = factorAllowsLobe("u_transmissionFactor");
  const hasTransmission = resolvedExtensions.some((ext) =>
    (ext.lobe === "transmission" || ext.lobe === "KHR_materials_transmission") &&
    transmissionFactorActive);
  // KHR_materials_volume needs a transmission lobe: specular transmission, or diffuse transmission (whose light the
  // volume then attenuates by Beer-Lambert).
  const hasDiffuseTransmission = resolvedExtensions.some((ext) =>
    (ext.lobe === "diffuse-transmission" || ext.lobe === "KHR_materials_diffuse_transmission"));
  const extensions = sharedExtensions.filter((ext) => {
    switch (ext.lobe) {
      case "transmission": case "KHR_materials_transmission": return hasTransmission;
      case "volume": case "KHR_materials_volume":
        return (hasTransmission || hasDiffuseTransmission) && factorAllowsLobe("u_volumeThicknessFactor");
      case "dispersion": case "KHR_materials_dispersion":
        return hasTransmission && factorAllowsLobe("u_dispersion");
      default: return true;
    }
  });
  const tint = source.getParameter("u_vertexColorMode");
  if (tint === 1 || tint === -1) record = { ...record, vertexColors: tint === 1, vertexColorMode: tint === 1 ? "on" : "off" };
  if (record.lighting === "lit" && plainDiffuse(source)) record = { ...record, features: { ...record.features, [PROGRAM_LAMBERT_FEATURE]: true } };
  // r187 parity (s04): `u_flatShading = 1` selects the flat-normal variant, as it does for default-feature materials.
  if (source.getParameter("u_flatShading") === 1) return { ...record, maps, extensions, flatShading: true };
  return { ...record, maps, extensions };
}

const IDENTITY_TRANSFORM = { offset: [0, 0] as const, rotation: 0, scale: [1, 1] as const };

type LegacyTransform = { readonly offset?: readonly [number, number]; readonly scale?: readonly [number, number]; readonly rotation?: number };

function resolveLegacyTexture(value: unknown): Texture | undefined {
  if (isTextureInstance(value)) return value;
  if (value instanceof TextureBinding) return value.texture ?? undefined;
  return undefined;
}

function resolveLegacySampler(value: unknown): Sampler {
  if (value instanceof Sampler) return value;
  if (value instanceof TextureBinding) return value.sampler;
  return Sampler.trilinear();
}

function resolveLegacyTransform(value: unknown): Float32Array | undefined {
  if (value instanceof TextureBinding) {
    value = { offset: value.offset, scale: value.scale, rotation: value.rotation };
  }
  const t = value as LegacyTransform | undefined;
  if (!t) return undefined;
  const offset = t.offset ?? IDENTITY_TRANSFORM.offset;
  const scale = t.scale ?? IDENTITY_TRANSFORM.scale;
  const rotation = t.rotation ?? 0;
  if (offset[0] === 0 && offset[1] === 0 && scale[0] === 1 && scale[1] === 1 && rotation === 0) return undefined;
  return uvTransformMatrix(offset, rotation, scale);
}

const LEGACY_TEXTURE_SLOTS: readonly PhysicalMapSlot[] = [
  "baseColor", "normal", "metallicRoughness", "occlusion", "emissive", "diffuseRoughness", "bump",
  "clearcoat", "clearcoatRoughness", "clearcoatNormal",
  "transmission", "diffuseTransmission", "diffuseTransmissionColor",
  "volumeThickness", "specular", "specularColor",
  "sheenColor", "sheenRoughness", "anisotropy",
  "iridescence", "iridescenceThickness"
];

/** Builds the C-03 descriptor from a legacy material option bag. Pure. */
/**
 * A legacy material's options are its construction-time snapshot (read-only by type), so the descriptor
 * projected from them is computed once per options object instead of on every feature query and draw.
 */
const legacyDescriptors = new WeakMap<LegacyPhysicalMaterialOptions, PhysicalMaterialDescriptor>();

export function legacyPhysicalDescriptor(options: LegacyPhysicalMaterialOptions): PhysicalMaterialDescriptor {
  let descriptor = legacyDescriptors.get(options);
  if (!descriptor) {
    descriptor = computeLegacyPhysicalDescriptor(options);
    legacyDescriptors.set(options, descriptor);
  }
  return descriptor;
}

function computeLegacyPhysicalDescriptor(options: LegacyPhysicalMaterialOptions): PhysicalMaterialDescriptor {
  const dynamic = options as unknown as Readonly<Record<string, unknown>>;
  const textures: Partial<Record<PhysicalMapSlot, PhysicalMapBinding>> = {};
  for (const slot of LEGACY_TEXTURE_SLOTS) {
    const bound = dynamic[`${slot}Texture`];
    const texture = resolveLegacyTexture(bound);
    if (!texture) continue;
    const transform = resolveLegacyTransform(
      dynamic[`${slot}TextureTransform`] ??
      (dynamic[`${slot}TextureOffset`] !== undefined || dynamic[`${slot}TextureScale`] !== undefined || dynamic[`${slot}TextureRotation`] !== undefined
        ? {
            offset: dynamic[`${slot}TextureOffset`] as readonly [number, number] | undefined,
            scale: dynamic[`${slot}TextureScale`] as readonly [number, number] | undefined,
            rotation: dynamic[`${slot}TextureRotation`] as number | undefined
          }
        : bound)
    );
    const coord = options.textureTexCoords?.[slot] ?? dynamic[`${slot}TextureTexCoord`];
    textures[slot] = {
      texture,
      sampler: resolveLegacySampler(dynamic[`${slot}Sampler`] ?? bound),
      texCoord: coord === 1 ? 1 : 0,
      ...(isUvSetIndex(coord) && coord >= 2 ? { extendedTexCoord: coord as 2 | 3 | 4 | 5 | 6 | 7 } : {}),
      ...(transform ? { transform } : {})
    };
  }
  return {
    baseColorFactor: options.baseColor ?? options.color ?? [1, 1, 1, 1],
    metallicFactor: options.metallic ?? 0,
    roughnessFactor: options.roughness ?? 0.5,
    emissiveFactor: options.emissiveColor ?? [0, 0, 0],
    emissiveStrength: options.emissiveStrength ?? 1,
    normalScale: typeof options.normalScale === "number" ? options.normalScale : options.normalScale?.[0] ?? 1,
    occlusionStrength: options.occlusionStrength ?? 1,
    ior: options.ior ?? 1.5,
    ...(options.specularFactor !== undefined || options.specularColorFactor !== undefined
      ? { specular: { factor: options.specularFactor ?? 1, colorFactor: options.specularColorFactor ?? [1, 1, 1] as const } }
      : {}),
    ...(options.clearcoatFactor !== undefined || options.clearcoatRoughnessFactor !== undefined || textures.clearcoat
      ? {
          clearcoat: {
            factor: options.clearcoatFactor ?? 0,
            roughnessFactor: options.clearcoatRoughnessFactor ?? 0,
            normalScale: typeof options.clearcoatNormalScale === "number" ? options.clearcoatNormalScale : options.clearcoatNormalScale?.[0] ?? 1,
            ...(options.clearcoatNormalScale !== undefined && typeof options.clearcoatNormalScale !== "number"
              ? { normalScaleXY: options.clearcoatNormalScale }
              : {})
          }
        }
      : {}),
    ...(options.sheenColorFactor !== undefined || options.sheenRoughnessFactor !== undefined || textures.sheenColor
      ? { sheen: { colorFactor: options.sheenColorFactor ?? [0, 0, 0] as const, roughnessFactor: options.sheenRoughnessFactor ?? 0 } }
      : {}),
    ...(options.iridescenceFactor !== undefined || textures.iridescence
      ? { iridescence: { factor: options.iridescenceFactor ?? 0, ior: options.iridescenceIor ?? 1.3, thicknessMin: options.iridescenceThicknessMinimum ?? 100, thicknessMax: options.iridescenceThicknessMaximum ?? 400 } }
      : {}),
    ...(options.anisotropyStrength !== undefined || textures.anisotropy
      ? { anisotropy: { strength: options.anisotropyStrength ?? 0, rotation: options.anisotropyRotation ?? 0 } }
      : {}),
    ...(options.transmissionFactor !== undefined || textures.transmission
      ? { transmission: { factor: options.transmissionFactor ?? 0 } }
      : {}),
    ...(options.volumeThicknessFactor !== undefined || textures.volumeThickness
      ? { volume: { thicknessFactor: options.volumeThicknessFactor ?? 0, attenuationDistance: options.volumeAttenuationDistance ?? 1_000_000, attenuationColor: options.volumeAttenuationColor ?? [1, 1, 1] as const } }
      : {}),
    ...(options.dispersion !== undefined ? { dispersion: options.dispersion } : {}),
    ...(options.diffuseTransmissionFactor !== undefined || options.diffuseTransmissionColorFactor !== undefined
      ? { diffuseTransmission: { factor: options.diffuseTransmissionFactor ?? 0, colorFactor: options.diffuseTransmissionColorFactor ?? [1, 1, 1] as const } }
      : {}),
    alphaMode: options.renderState?.blend ? "blend" : "opaque",
    alphaCutoff: 0.5,
    alphaToCoverage: false,
    doubleSided: options.renderState?.cullMode === "none",
    unlit: false,
    textures
  };
}

/**
 * 04-LOBES: the C-03 `lobe.bind` caller on the generated path. Resolves the
 * draw's material to a `MaterialLobeInput` (`PhysicalMaterial.physicalDescriptor`
 * or a legacy class's `prd04Options`, cached per material) and runs `bind` for
 * every lobe the program record carries. `set` is the caller's sink; ForwardPass
 * keeps material parameters authoritative (a lobe default never overwrites a
 * parameter the material already carries).
 */
const lobeInputCache = new WeakMap<object, MaterialLobeInput | null>();

export function materialLobeInputOf(material: object): MaterialLobeInput | undefined {
  const cached = lobeInputCache.get(material);
  if (cached !== undefined) return cached ?? undefined;
  const source = material as { readonly physicalDescriptor?: PhysicalMaterialDescriptor; readonly prd04Options?: LegacyPhysicalMaterialOptions };
  const input = source.physicalDescriptor
    ? physicalMaterialLobeInput(source.physicalDescriptor)
    : source.prd04Options
      ? physicalMaterialLobeInput(legacyPhysicalDescriptor(source.prd04Options))
      : undefined;
  lobeInputCache.set(material, input ?? null);
  return input;
}

export function bindMaterialLobeUniforms(
  extensions: readonly MaterialExtensionFeature[],
  material: object,
  flags: MaterialFeatureContext["flags"],
  set: (uniform: string, value: UniformValue) => void,
  observe?: (entry: MaterialLobe) => void
): void {
  if (extensions.length === 0) return;
  const input = materialLobeInputOf(material);
  if (!input) return;
  const source = material as { readonly physicalDescriptor?: PhysicalMaterialDescriptor; readonly prd04Options?: LegacyPhysicalMaterialOptions };
  const descriptor = source.physicalDescriptor ?? (source.prd04Options ? legacyPhysicalDescriptor(source.prd04Options) : undefined);
  for (const extension of extensions) {
    const knownSlots = PHYSICAL_LOBE_MAP_BITS[extension.lobe];
    if (!knownSlots || !descriptor) continue;
    for (const slot of extension.maps) {
      if (!(slot in knownSlots)) continue;
      const map = descriptor.textures[slot as PhysicalMapSlot];
      const name = `u_${slot}Texture`;
      if (map) set(name, new TextureBinding({ name, texture: map.texture, sampler: map.sampler, required: false }));
      // Generated GLSL and WGSL consume a single mat3 for lobe maps. The
      // descriptor is cached at creation, while animation updates the live TRS.
      const parameters = source.prd04Options && material instanceof Material ? material.parameterSnapshot() : undefined;
      const offset = parameters?.get(`${name}Offset`);
      const scale = parameters?.get(`${name}Scale`);
      const rotation = parameters?.get(`${name}Rotation`);
      const transform = (Array.isArray(offset) || offset instanceof Float32Array) &&
        (Array.isArray(scale) || scale instanceof Float32Array) && typeof rotation === "number"
        ? uvTransformMatrix([offset[0]!, offset[1]!], rotation, [scale[0]!, scale[1]!])
        : map?.transform ?? uvTransformMatrix([0, 0], 0, [1, 1]);
      set(`${name}UvTransform`, transform);
    }
  }
  for (const lobe of materialLobes(flags)) {
    observe?.(lobe);
    const active = extensions.some((ext) => ext.lobe === lobe.id || (lobe.glTFExtension !== undefined && ext.lobe === lobe.glTFExtension));
    if (active) lobe.bind(input, set);
  }
}
