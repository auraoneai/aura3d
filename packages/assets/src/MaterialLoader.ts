import { mergeAssetRequestOptions, redactAssetUrl, type AssetLoadRequest, type AssetLoader } from "./AssetLoader";
import type { LoadContext } from "./LoadContext";
import { fetchBytes } from "./LoaderFetch";
import {
  Material,
  PBRMaterial,
  UnlitMaterial,
  type PBRMaterialOptions,
  type RenderState,
  type UnlitMaterialOptions
} from "@aura3d/rendering";

/**
 * A material description loaded from JSON: an optional `name`, the shading `model`, and a `properties` bag of
 * factors. `createMaterial()` builds a new material from it on every call, and the caller disposes each one.
 */
export interface MaterialDescriptorAsset {
  readonly url: string;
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

  canLoad(request: AssetLoadRequest): boolean {
    return /\.(?:mat|material)\.json(?:[?#].*)?$/i.test(request.url);
  }

  async load(request: AssetLoadRequest, context: LoadContext): Promise<MaterialDescriptorAsset> {
    context.throwIfAborted(request.url);

    const signal = context.signalFor?.(request.signal) ?? request.signal;
    const options = mergeAssetRequestOptions(context.requestOptionsFor?.(request.url), request);
    const bytes = await fetchBytes(request.url, signal, request.onProgress ? (progress) => request.onProgress?.({
      url: request.url, phase: "document", loadedBytes: progress.loaded,
      ...(progress.total === undefined ? {} : { totalBytes: progress.total })
    }) : undefined, options);
    context.throwIfAborted(request.url);
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<MaterialDescriptorAsset>;
    if (parsed.model !== "unlit" && parsed.model !== "pbr") {
      throw new Error(`Unsupported material model for ${redactAssetUrl(request.url)}`);
    }

    const descriptor = {
      url: request.url,
      name: parsed.name,
      model: parsed.model,
      properties: parseProperties(parsed.properties, request.url)
    };
    return {
      ...descriptor,
      createMaterial: () => createMaterialFromDescriptor(descriptor)
    };
  }
}

/**
 * Builds an `UnlitMaterial` or `PBRMaterial` from a descriptor. Unlit reads `color` (or `baseColor`,
 * `baseColorFactor`) as four numbers. PBR reads glTF-style factors such as `baseColor`, `metallic`,
 * `roughness`, `emissiveColor`, `clearcoatFactor`, `transmissionFactor` and `ior`. Both read `renderState`.
 * Property names it does not know are ignored, and a known property of the wrong type throws.
 *
 * @example
 * import { createMaterialFromDescriptor } from "@aura3d/engine/assets";
 *
 * const paint = createMaterialFromDescriptor({
 *   name: "red-paint",
 *   model: "pbr",
 *   properties: { baseColor: [0.8, 0.1, 0.1, 1], metallic: 0.2, roughness: 0.4 }
 * });
 * console.log(paint.name); // "red-paint"
 */
export function createMaterialFromDescriptor(descriptor: Pick<MaterialDescriptorAsset, "name" | "model" | "properties">): Material {
  if (descriptor.model === "unlit") {
    return new UnlitMaterial(toUnlitOptions(descriptor));
  }
  return new PBRMaterial(toPBRMaterialOptions(descriptor));
}

function toUnlitOptions(descriptor: Pick<MaterialDescriptorAsset, "name" | "properties">): UnlitMaterialOptions {
  const color = readVec4(descriptor.properties, ["color", "baseColor", "baseColorFactor"]);
  return {
    name: descriptor.name,
    color: color ?? undefined,
    renderState: readRenderState(descriptor.properties)
  };
}

function toPBRMaterialOptions(descriptor: Pick<MaterialDescriptorAsset, "name" | "properties">): PBRMaterialOptions {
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
  };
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
  if (typeof value !== "number") {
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
  if (value === undefined) return undefined;
  if (!isRecord(value) || Array.isArray(value)) {
    throw new Error("Material property renderState must be an object");
  }
  return value as Partial<RenderState>;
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
