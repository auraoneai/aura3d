import { mergeAssetRequestOptions, type AssetLoadRequest } from "../AssetLoader";
import { LoadContext } from "../LoadContext";
import { fetchBytes } from "../LoaderFetch";
import type { LegacySceneImport } from "./LegacySceneLoaders";

export interface LegacyMap {
  uri: string;
  scale?: number[];
  offset?: number[];
  center?: number[];
  rotation?: number;
  wrapS?: number;
  wrapT?: number;
}

export interface LegacyMaterial {
  name?: string;
  color: number[];
  doubleSided?: boolean;
  roughness?: number;
  emissive?: number[];
  specular?: number[];
  extras?: Record<string, unknown>;
  maps?: Partial<Record<"diffuse" | "specular" | "opacity" | "bump" | "reflection" | "secondary" | "emissive", LegacyMap>>;
}

export function legacyMaterials(materials: LegacyMaterial[], dependencies: Set<string>, maxDependencies: number) {
  const images: {uri: string}[] = [], textures: {source: number; sampler: number}[] = [];
  const samplers: {wrapS: number; wrapT: number}[] = [];
  const extensions = new Set<string>();
  function texture(map: LegacyMap) {
    const uri = map.uri.trim().replace(/\\/g, "/");
    const isEmbeddedData = /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=\s]+$/i.test(uri);
    if (!uri || /[\u0000-\u001f]/.test(uri) || (!isEmbeddedData && /^(?!https?:)[a-z][\w+.\-]*:/i.test(uri))) {
      throw new Error("LEGACY_TEXTURE_PATH: invalid texture URL");
    }
    if (!isEmbeddedData) {
      dependencies.add(uri);
      if (dependencies.size > maxDependencies) throw new RangeError("LEGACY_DEPENDENCY_LIMIT: too many images");
    }
    let source = images.findIndex(image => image.uri === uri);
    if (source < 0) source = images.push({uri}) - 1;
    const {wrapS = 10497, wrapT = 10497} = map;
    let sampler = samplers.findIndex(s => s.wrapS === wrapS && s.wrapT === wrapT);
    if (sampler < 0) sampler = samplers.push({wrapS, wrapT}) - 1;
    let index = textures.findIndex(t => t.source === source && t.sampler === sampler);
    if (index < 0) index = textures.push({source, sampler}) - 1;

    // Retain source UVs and compose the bottom-left to top-left conversion
    // after translation and rotation around the source texture's pivot.
    const [cx, cy] = map.center ?? [0, 0], [tx, ty] = map.offset ?? [0, 0];
    const [sx, sy] = map.scale ?? [1, 1], angle = map.rotation ?? 0;
    const c = Math.cos(angle), s = Math.sin(angle);
    const offset = [tx + cx - c*sx*cx + s*sy*cy, 1 - (ty + cy - s*sx*cx - c*sy*cy)];
    if (!offset.every(v => Number.isFinite(Math.fround(v)))) throw new Error("LEGACY_TEXTURE_TRANSFORM: overflow");
    extensions.add("KHR_texture_transform");
    return {index, extensions: {KHR_texture_transform: {offset, rotation: -angle, scale: [sx, -sy]}}};
  }
  const converted = materials.map(m => {
    const maps = m.maps ?? {};
    const specular = m.specular || maps.specular
      ? {specularColorFactor: m.specular ?? [1,1,1], ...(maps.specular && {specularColorTexture: texture(maps.specular)})}
      : undefined;
    if (specular) extensions.add("KHR_materials_specular");
    const bump = maps.bump ? {bumpTexture: texture(maps.bump)} : undefined;
    if (bump) extensions.add("EXT_materials_bump");
    const extras = {...m.extras};
    for (const role of ["opacity", "reflection", "secondary"] as const) {
      if (maps[role]) extras[role + "Texture"] = texture(maps[role]);
    }
    return {
      name: m.name, doubleSided: m.doubleSided ?? false,
      pbrMetallicRoughness: {
        baseColorFactor: m.color, metallicFactor: 0, roughnessFactor: m.roughness ?? 1,
        ...(maps.diffuse && {baseColorTexture: texture(maps.diffuse)})
      },
      ...(m.color[3] < 1 && {alphaMode: "BLEND"}),
      ...(m.emissive && {emissiveFactor: m.emissive}),
      ...(maps.emissive && {emissiveTexture: texture(maps.emissive), emissiveFactor: m.emissive ?? [1,1,1]}),
      ...((specular || bump) && {extensions: {KHR_materials_specular: specular, EXT_materials_bump: bump}}),
      ...(Object.keys(extras).length && {extras})
    };
  });
  return {materials: converted, ...(images.length && {images, textures, samplers}),
    ...(extensions.size && {extensionsUsed: [...extensions]})};
}

// The intermediary glTF document has a data: URL. Resolve relative dependencies
// against the original document, with its scoped integrity and transport policy.
export async function embedLegacyTextures(parsed: LegacySceneImport, request: AssetLoadRequest, context: LoadContext,
  signal: AbortSignal | undefined, budget: number, encode: (bytes: Uint8Array) => string): Promise<LegacySceneImport> {
  const images = parsed.gltf.images as {uri: string}[] | undefined;
  if (!images) return parsed;
  const root = request.url;
  const baseUrl = root.split(/[?#]/)[0].replace(/[^/]*$/, "");
  const scoped = new LoadContext({...mergeAssetRequestOptions(context.requestOptionsFor(root), request), baseUrl, documentUrl: root, signal});
  const dependencies: string[] = [];
  for (const image of images) {
    const url = scoped.resolve(image.uri);
    const policy = scoped.requestOptionsFor(url);
    if (budget <= 0) throw new RangeError("LEGACY_DEPENDENCY_LIMIT: total bytes exceeded");
    const data = new Uint8Array(await fetchBytes(url, signal, undefined, {...policy, maxBytes: Math.min(budget, policy.maxBytes ?? budget)}));
    scoped.throwIfAborted(url);
    budget -= data.length;
    const mime = data[0] === 0x89 ? "image/png" : data[0] === 0xff ? "image/jpeg" :
      data[0] === 0x52 ? "image/webp" : "application/octet-stream";
    image.uri = "data:" + mime + ";base64," + encode(data);
    dependencies.push(url);
  }
  return {...parsed, dependencies};
}
