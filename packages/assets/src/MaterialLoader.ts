import { mergeAssetRequestOptions, redactAssetMessage, redactAssetUrl, type AssetLoadRequest, type AssetLoader } from "./AssetLoader";
import { LoadContext } from "./LoadContext";
import { fetchBytes } from "./LoaderFetch";
import {
  Material,
  Sampler,
  TexturedPBRMaterial,
  TexturedUnlitMaterial,
  PBRMaterial,
  UnlitMaterial
} from "@aura3d/rendering/asset-runtime";
import type { Texture, PBRMaterialOptions, RenderState, UnlitMaterialOptions } from "@aura3d/rendering";

/**
 * A material description loaded from JSON: an optional `name`, the shading `model`, and a `properties` bag of
 * factors. `createMaterial()` builds a new material from it on every call, and the caller disposes each one.
 */
export interface MaterialDescriptorAsset {
  readonly url: string;
  readonly version: 1;
  readonly uuid?: string;
  readonly diagnostics: readonly string[];
  readonly name?: string;
  readonly model: "unlit" | "pbr";
  readonly properties: Readonly<Record<string, unknown>>;
  createMaterial(): Material;
}

/**
 * Asset loader of type `"material"` for URLs ending in `.mat.json` or `.material.json`. The file is a JSON
 * object `{ name?, model: "unlit" | "pbr", properties? }`. Any other `model`, or `properties` that is not an
 * object, rejects the load. Property values are checked later, when `createMaterial()` runs.
 *
 * @example
 * import { AssetManager, MaterialLoader, type MaterialDescriptorAsset } from "@aura3d/engine/assets";
 *
 * const manager = new AssetManager();
 * manager.register(new MaterialLoader());
 * const steel = await manager.load<MaterialDescriptorAsset>("/materials/steel.material.json");
 * const material = steel.value.createMaterial();
 * console.log(steel.value.model, material.name);
 */
export class MaterialLoader implements AssetLoader<MaterialDescriptorAsset> {
  readonly type = "material";
  constructor(private readonly bindings: MaterialBindings = {}) {}

  canLoad(request: AssetLoadRequest): boolean {
    return /\.(?:mat|material)\.json(?:[?#].*)?$/i.test(request.url);
  }

  async load(request: AssetLoadRequest, context: LoadContext): Promise<MaterialDescriptorAsset> {
    context.throwIfAborted(request.url);
    const url = context.resolve(request.url);
    const signal = context.signalFor?.(request.signal) ?? request.signal;
    if (signal?.aborted) throw signal.reason ?? new DOMException("Material load aborted", "AbortError");
    const options = mergeAssetRequestOptions(context.requestOptionsFor?.(url), request);
    const maxBytes = options.maxBytes ?? 16 * 1024 * 1024;
    const bytes = await fetchBytes(url, signal, request.onProgress ? (progress) => {
      if (!signal?.aborted) request.onProgress?.({
        url, phase: "document", loadedBytes: progress.loaded,
        ...(progress.total === undefined ? {} : { totalBytes: progress.total })
      });
    } : undefined, { ...options, maxBytes });
    context.throwIfAborted(url);
    if (signal?.aborted) throw signal.reason ?? new DOMException("Material load aborted", "AbortError");
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch (error) {
      const detail = error instanceof Error ? error.name : "Error";
      throw new Error(`Invalid material JSON for ${redactAssetUrl(url)}`, { cause: new Error(redactAssetMessage(detail, url)) });
    }
    return parseMaterial(parsed, this.bindings, url);
  }
}

/** Resources are shared by ID and remain owned by the caller. */
export interface MaterialBindings {
  readonly textures?: ReadonlyMap<string, Texture>;
  readonly samplers?: ReadonlyMap<string, Sampler>;
}

const commonProperties = ["renderState", "baseColor", "baseColorFactor", "baseColorTexture", "sampler", "alphaMode", "alphaCutoff", "side"];
const unlitProperties = new Set([...commonProperties, "color"]);
const pbrProperties = new Set([...commonProperties, "metallic", "metallicFactor", "roughness", "roughnessFactor",
  "emissiveColor", "emissiveFactor", "emissiveStrength", "emissiveTexture", "emissiveSampler",
  "normalTexture", "normalSampler", "normalScale",
  "metallicRoughnessTexture", "metallicRoughnessSampler",
  "occlusionTexture", "occlusionSampler", "occlusionStrength",
  "shadingModel", "shininess",
  "clearcoatFactor", "clearcoatRoughnessFactor",
  "transmissionFactor", "diffuseTransmissionFactor", "diffuseTransmissionColorFactor", "volumeThicknessFactor",
  "volumeAttenuationDistance", "volumeAttenuationColor", "ior", "specularFactor", "specularColorFactor", "sheenColorFactor",
  "sheenRoughnessFactor", "anisotropyStrength", "anisotropyRotation", "iridescenceFactor", "iridescenceIor",
  "iridescenceThicknessMinimum", "iridescenceThicknessMaximum", "dispersion"]);

function rgb(hex: unknown) {
  if (typeof hex !== "number" || !Number.isInteger(hex) || hex < 0 || hex > 0xffffff) throw new TypeError("Expected RGB color integer");
  return [16, 8, 0].map(shift => {
    const channel = ((hex >>> shift) & 255) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
}

function normalScaleFrom(value: unknown): number | readonly [number, number] | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Expected finite normalScale");
    return value;
  }
  if (Array.isArray(value) && value.length === 2 && value.every(v => typeof v === "number" && Number.isFinite(v))) {
    return [value[0], value[1]] as const;
  }
  if (isRecord(value) && typeof value.x === "number" && typeof value.y === "number" && Number.isFinite(value.x) && Number.isFinite(value.y)) {
    return [value.x, value.y] as const;
  }
  throw new TypeError("Invalid normalScale");
}

function sideToCullMode(side: unknown): RenderState["cullMode"] | undefined {
  if (side === undefined) return undefined;
  if (side === 0 || side === "front") return "back";
  if (side === 1 || side === "back") return "front";
  if (side === 2 || side === "double") return "none";
  throw new RangeError("Invalid material side");
}

function parseMaterial(input: unknown, bindings: MaterialBindings = {}, url = "inline"): MaterialDescriptorAsset {
  if (!isRecord(input) || Array.isArray(input)) throw new TypeError("Expected material object");
  if (input.version !== undefined && input.version !== 1) throw new Error("Unsupported material version");
  const foreignTypes = new Set(["MeshBasicMaterial", "MeshLambertMaterial", "MeshPhongMaterial", "MeshStandardMaterial", "MeshPhysicalMaterial"]);
  const foreign = typeof input.type === "string" && foreignTypes.has(input.type);
  const model = foreign ? (input.type === "MeshBasicMaterial" ? "unlit" : "pbr") : input.model;
  if (model !== "unlit" && model !== "pbr") throw new Error(`Unsupported material model for ${redactAssetUrl(url)}`);
  const isLambert = input.type === "MeshLambertMaterial";
  const isPhong = input.type === "MeshPhongMaterial";
  const isPhysical = input.type === "MeshPhysicalMaterial";
  const shininess = typeof input.shininess === "number" && Number.isFinite(input.shininess) ? Math.max(0, input.shininess) : 30;
  const phongRoughness = Math.sqrt(2 / (shininess + 2));
  const mrTex = input.roughnessMap ?? input.metalnessMap ?? undefined;
  const properties: Record<string, unknown> = foreign ? {
    baseColor: [...rgb(input.color ?? 0xffffff), input.opacity ?? 1],
    alphaMode: input.transparent ? "BLEND" : input.alphaTest ? "MASK" : "OPAQUE",
    alphaCutoff: input.alphaTest,
    baseColorTexture: input.map ?? undefined,
    ...(input.side !== undefined ? { side: input.side } : {}),
    ...(model === "pbr" ? {
      metallic: isLambert || isPhong ? 0 : (input.metalness ?? 0),
      roughness: isLambert ? 1 : isPhong ? phongRoughness : (input.roughness ?? 1),
      ...(isLambert ? { shadingModel: "lambert" } : isPhong ? { shadingModel: "phong", shininess } : {}),
      ...(isPhong && input.specular !== undefined ? { specularColorFactor: rgb(input.specular) } : {}),
      emissiveColor: rgb(input.emissive ?? 0),
      emissiveStrength: input.emissiveIntensity,
      ...(input.normalMap !== undefined ? { normalTexture: input.normalMap } : {}),
      ...(input.normalScale !== undefined ? { normalScale: normalScaleFrom(input.normalScale) } : {}),
      ...(mrTex !== undefined ? { metallicRoughnessTexture: mrTex } : {}),
      ...(input.aoMap !== undefined ? { occlusionTexture: input.aoMap } : {}),
      ...(input.aoMapIntensity !== undefined ? { occlusionStrength: input.aoMapIntensity } : {}),
      ...(input.emissiveMap !== undefined ? { emissiveTexture: input.emissiveMap } : {}),
      ...(isPhysical ? {
        ...(input.clearcoat !== undefined ? { clearcoatFactor: input.clearcoat } : {}),
        ...(input.clearcoatRoughness !== undefined ? { clearcoatRoughnessFactor: input.clearcoatRoughness } : {}),
        ...(input.transmission !== undefined ? { transmissionFactor: input.transmission } : {}),
        ...(input.ior !== undefined ? { ior: input.ior } : {}),
        ...(input.sheenColor !== undefined ? { sheenColorFactor: rgb(input.sheenColor) } : {}),
        ...(input.sheenRoughness !== undefined ? { sheenRoughnessFactor: input.sheenRoughness } : {}),
        ...(input.iridescence !== undefined ? { iridescenceFactor: input.iridescence } : {}),
        ...(input.iridescenceIOR !== undefined ? { iridescenceIor: input.iridescenceIOR } : {}),
        ...(input.dispersion !== undefined ? { dispersion: input.dispersion } : {})
      } : {})
    } : {})
  } : { ...parseProperties(input.properties, url) };
  const known = model === "pbr" ? pbrProperties : unlitProperties;
  const foreignPbrKeys = [
    "metalness", "roughness", "emissive", "emissiveIntensity", "normalMap", "normalScale",
    "roughnessMap", "metalnessMap", "aoMap", "aoMapIntensity", "emissiveMap",
    ...(isPhong ? ["specular", "shininess"] : []),
    ...(isPhysical ? ["clearcoat", "clearcoatRoughness", "transmission", "ior", "sheen", "sheenColor", "sheenRoughness", "iridescence", "iridescenceIOR", "dispersion"] : [])
  ];
  const top = new Set(["name", "uuid", "metadata", ...(foreign
    ? ["type", "color", "opacity", "transparent", "alphaTest", "map", "side", ...(model === "pbr" ? foreignPbrKeys : [])]
    : ["version", "model", "properties", "url", "diagnostics"])]);
  const diagnostics = [...Object.keys(input).filter(key => !top.has(key)),
    ...Object.keys(properties).filter(key => !known.has(key))].map(key => `Unknown material property: ${key}`);
  const descriptor = {
    version: 1 as const, url, model, properties, diagnostics,
    name: typeof input.name === "string" ? input.name : undefined,
    uuid: typeof input.uuid === "string" ? input.uuid : undefined
  } satisfies Omit<MaterialDescriptorAsset, "createMaterial">;
  return { ...descriptor, createMaterial: () => createMaterialFromDescriptor(descriptor, bindings) };
}

export const materials = {
  parse: parseMaterial,
  load(url: string, options: MaterialBindings & AssetLoadRequestOptions = {}): Promise<MaterialDescriptorAsset> {
    const { textures, samplers, ...request } = options;
    return new MaterialLoader({ textures, samplers }).load({ url, ...request }, new LoadContext());
  }
};
type AssetLoadRequestOptions = Omit<AssetLoadRequest, "url">;

function resolveBoundTexture(rawId: unknown, bindings: MaterialBindings): Texture | undefined {
  const id = rawId === null ? undefined : rawId;
  if (id === undefined) return undefined;
  const texture = typeof id === "string" ? bindings.textures?.get(id) : undefined;
  if (!texture) throw new Error(`Unresolved material texture ID: ${String(id)}`);
  return texture;
}

function resolveBoundSampler(rawSampling: unknown, bindings: MaterialBindings, hasTexture: boolean): Sampler | undefined {
  const sampling = rawSampling === null ? undefined : rawSampling;
  if (sampling === undefined) return undefined;
  const sampler = typeof sampling === "string" ? bindings.samplers?.get(sampling)
    : isRecord(sampling) && !Array.isArray(sampling) ? new Sampler(sampling) : undefined;
  if (!sampler || !hasTexture) throw new Error("Unresolved material sampler or missing texture");
  return sampler;
}

/**
 * Builds an `UnlitMaterial` or `PBRMaterial` from a descriptor. Unlit reads `color` (or `baseColor`,
 * `baseColorFactor`) as four numbers. PBR reads glTF-style factors such as `baseColor`, `metallic`,
 * `roughness`, `emissiveColor`, `clearcoatFactor`, `transmissionFactor`, `ior`, and texture slots
 * (`baseColorTexture`, `normalTexture`, `metallicRoughnessTexture`, `occlusionTexture`, `emissiveTexture`).
 */
export function createMaterialFromDescriptor(
  descriptor: Pick<MaterialDescriptorAsset, "name" | "model" | "properties">,
  bindings: MaterialBindings = {}
): Material {
  const {
    baseColorTexture: rawBase, sampler: rawBaseSampler,
    normalTexture: rawNormal, normalSampler: rawNormalSampler,
    metallicRoughnessTexture: rawMr, metallicRoughnessSampler: rawMrSampler,
    occlusionTexture: rawAo, occlusionSampler: rawAoSampler,
    emissiveTexture: rawEmissive, emissiveSampler: rawEmissiveSampler,
    alphaMode
  } = descriptor.properties;
  const baseTexture = resolveBoundTexture(rawBase, bindings);
  const baseSampler = resolveBoundSampler(rawBaseSampler, bindings, Boolean(baseTexture));
  if (alphaMode !== undefined && !["OPAQUE", "MASK", "BLEND"].includes(String(alphaMode))) throw new Error("Invalid material alphaMode");
  const cutoff = readNumber(descriptor.properties, ["alphaCutoff"]) ?? 0.5;
  if (cutoff < 0 || cutoff > 1) throw new RangeError("Invalid material alphaCutoff");
  let material: Material;
  if (descriptor.model === "unlit") {
    const options = toUnlitOptions(descriptor);
    material = baseTexture ? new TexturedUnlitMaterial({ ...options, texture: baseTexture, sampler: baseSampler }) : new UnlitMaterial(options);
  } else {
    const options = toPBRMaterialOptions(descriptor);
    const normalTexture = resolveBoundTexture(rawNormal, bindings);
    const normalSampler = resolveBoundSampler(rawNormalSampler, bindings, Boolean(normalTexture));
    const metallicRoughnessTexture = resolveBoundTexture(rawMr, bindings);
    const metallicRoughnessSampler = resolveBoundSampler(rawMrSampler, bindings, Boolean(metallicRoughnessTexture));
    const occlusionTexture = resolveBoundTexture(rawAo, bindings);
    const occlusionSampler = resolveBoundSampler(rawAoSampler, bindings, Boolean(occlusionTexture));
    const emissiveTexture = resolveBoundTexture(rawEmissive, bindings);
    const emissiveSampler = resolveBoundSampler(rawEmissiveSampler, bindings, Boolean(emissiveTexture));
    const anyTexture = baseTexture || normalTexture || metallicRoughnessTexture || occlusionTexture || emissiveTexture;
    const normalScale = normalScaleFrom(descriptor.properties.normalScale);
    const occlusionStrength = readNumber(descriptor.properties, ["occlusionStrength"]);
    material = anyTexture ? new TexturedPBRMaterial({
      ...options,
      ...(baseTexture ? { baseColorTexture: baseTexture, baseColorSampler: baseSampler } : {}),
      ...(normalTexture ? { normalTexture, normalSampler, ...(normalScale !== undefined ? { normalScale } : {}) } : {}),
      ...(metallicRoughnessTexture ? { metallicRoughnessTexture, metallicRoughnessSampler } : {}),
      ...(occlusionTexture ? { occlusionTexture, occlusionSampler, ...(occlusionStrength !== undefined ? { occlusionStrength } : {}) } : {}),
      ...(emissiveTexture ? { emissiveTexture, emissiveSampler } : {})
    }) : new PBRMaterial(options);
  }
  if (alphaMode !== undefined) material.setParameter("u_alphaCutoff", alphaMode === "MASK" ? cutoff : 0);
  return material;
}

function toUnlitOptions(descriptor: Pick<MaterialDescriptorAsset, "name" | "properties">): UnlitMaterialOptions {
  const color = readVec4(descriptor.properties, ["color", "baseColor", "baseColorFactor"]);
  return {
    name: descriptor.name,
    color: color ?? undefined,
    renderState: readRenderState(descriptor.properties)
  };
}

function toPBRMaterialOptions(descriptor: Pick<MaterialDescriptorAsset, "name" | "properties">) {
  const properties = descriptor.properties;
  return {
    name: descriptor.name,
    baseColor: readVec4(properties, ["baseColor", "baseColorFactor"]) ?? undefined,
    metallic: readNumber(properties, ["metallic", "metallicFactor"]),
    roughness: readNumber(properties, ["roughness", "roughnessFactor"]),
    emissiveColor: readVec3(properties, ["emissiveColor", "emissiveFactor"]) ?? undefined,
    emissiveStrength: readNumber(properties, ["emissiveStrength"]),
    clearcoatFactor: readNumber(properties, ["clearcoatFactor"]),
    clearcoatRoughnessFactor: readNumber(properties, ["clearcoatRoughnessFactor"]),
    transmissionFactor: readNumber(properties, ["transmissionFactor"]),
    diffuseTransmissionFactor: readNumber(properties, ["diffuseTransmissionFactor"]),
    diffuseTransmissionColorFactor: readVec3(properties, ["diffuseTransmissionColorFactor"]) ?? undefined,
    volumeThicknessFactor: readNumber(properties, ["volumeThicknessFactor"]),
    volumeAttenuationDistance: readNumber(properties, ["volumeAttenuationDistance"]),
    volumeAttenuationColor: readVec3(properties, ["volumeAttenuationColor"]) ?? undefined,
    ior: readNumber(properties, ["ior"]),
    specularFactor: readNumber(properties, ["specularFactor"]),
    specularColorFactor: readVec3(properties, ["specularColorFactor"]) ?? undefined,
    sheenColorFactor: readVec3(properties, ["sheenColorFactor"]) ?? undefined,
    sheenRoughnessFactor: readNumber(properties, ["sheenRoughnessFactor"]),
    anisotropyStrength: readNumber(properties, ["anisotropyStrength"]),
    anisotropyRotation: readNumber(properties, ["anisotropyRotation"]),
    iridescenceFactor: readNumber(properties, ["iridescenceFactor"]),
    iridescenceIor: readNumber(properties, ["iridescenceIor"]),
    iridescenceThicknessMinimum: readNumber(properties, ["iridescenceThicknessMinimum"]),
    iridescenceThicknessMaximum: readNumber(properties, ["iridescenceThicknessMaximum"]),
    dispersion: readNumber(properties, ["dispersion"]),
    renderState: readRenderState(properties)
  } satisfies PBRMaterialOptions;
}

function parseProperties(value: unknown, url: string): Readonly<Record<string, unknown>> {
  if (value === undefined) return {};
  if (!isRecord(value) || Array.isArray(value)) {
    throw new Error(`Material properties for ${redactAssetUrl(url)} must be an object`);
  }
  return value;
}

function readNumber(properties: Readonly<Record<string, unknown>>, keys: readonly string[]): number | undefined {
  const value = readFirst(properties, keys);
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Material property ${keys[0]} must be a number`);
  }
  return value;
}

function readVec3(properties: Readonly<Record<string, unknown>>, keys: readonly string[]): readonly [number, number, number] | undefined {
  const value = readFirst(properties, keys);
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length !== 3) {
    throw new Error(`Material property ${keys[0]} must be a vec3`);
  }
  return [readFinite(value[0], keys[0]), readFinite(value[1], keys[0]), readFinite(value[2], keys[0])];
}

function readVec4(properties: Readonly<Record<string, unknown>>, keys: readonly string[]): readonly [number, number, number, number] | undefined {
  const value = readFirst(properties, keys);
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length !== 4) {
    throw new Error(`Material property ${keys[0]} must be a vec4`);
  }
  return [readFinite(value[0], keys[0]), readFinite(value[1], keys[0]), readFinite(value[2], keys[0]), readFinite(value[3], keys[0])];
}

function readRenderState(properties: Readonly<Record<string, unknown>>): Partial<RenderState> | undefined {
  const value = properties.renderState;
  if (value !== undefined && (!isRecord(value) || Array.isArray(value))) throw new Error("Material property renderState must be an object");
  const cullMode = sideToCullMode(properties.side);
  const blendPatch = properties.alphaMode !== undefined
    ? { blend: properties.alphaMode === "BLEND", blendMode: (properties.alphaMode === "BLEND" ? "alpha" : "opaque") as RenderState["blendMode"] }
    : undefined;
  if (!blendPatch && cullMode === undefined) return value as Partial<RenderState>;
  return { ...(value as Partial<RenderState> | undefined), ...(cullMode !== undefined ? { cullMode } : {}), ...blendPatch };
}

function readFirst(properties: Readonly<Record<string, unknown>>, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (Object.hasOwn(properties, key)) return properties[key];
  }
  return undefined;
}

function readFinite(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Material property ${label} must contain finite numbers`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
