import { mergeAssetRequestOptions, type AssetLoadRequest, type AssetLoader } from "../AssetLoader.js";
import { LoadContext } from "../LoadContext.js";
import { fetchBytes } from "../LoaderFetch.js";
import { GLTFLoader } from "../GLTFLoader.js";
import type { GLTFRenderResourceOptions, GLTFRenderResources } from "../GLTFRenderResources.js";
import { bindOpacityMaps, buildMTLMaterials, embedOBJTextures, parseMTL as parseMTLDefinitions } from "../OBJLoader.js";

/** A texture statement of an MTL material (`map_Kd`, `map_Ke` or `norm`). */
export interface MTLTexture {
  /** The reference resolved against the library's URL. */
  readonly uri: string;
  /** The path exactly as the MTL file wrote it. */
  readonly reference: string;
  /** `-o u v` offset. */
  readonly offset: readonly [number, number];
  /** `-s u v` scale. */
  readonly scale: readonly [number, number];
  /** `-clamp on` */
  readonly clamp: boolean;
  readonly bumpScale?: number;
}

/** One `newmtl` block, mapped onto the core PBR factors Aura3D renders. */
export interface MTLMaterial {
  readonly name: string;
  /** `Kd` diffuse colour with `d` (or `1 - Tr`) as alpha, kept as authored (MTL colours are not converted). */
  readonly baseColor: readonly [number, number, number, number];
  /** MTL has no metalness: always 0. */
  readonly metallic: number;
  /** Derived from the `Ns` specular exponent: `sqrt(2 / (Ns + 2))`, clamped to [0, 1]. */
  readonly roughness: number;
  /** `BLEND` when alpha is below 1 or map_d is present. */
  readonly alphaMode: "OPAQUE" | "BLEND";
  /** `Ke` emissive colour. */
  readonly emissive?: readonly [number, number, number];
  /** `map_Kd` */
  readonly baseColorTexture?: MTLTexture;
  /** `map_Ke` */
  readonly emissiveTexture?: MTLTexture;
  /** `norm` */
  readonly normalTexture?: MTLTexture;
  readonly bumpTexture?: MTLTexture;
  readonly alphaTexture?: MTLTexture;
  /** Statements that were read but have no faithful mapping (for example `Ks`, `illum`). */
  readonly unsupported: readonly string[];
}

/** A parsed MTL material library. */
export interface MTLLibrary {
  /** Materials in file order. */
  readonly materials: readonly MTLMaterial[];
  /** Every texture URI the library references, without duplicates. */
  readonly textures: readonly string[];
  /** Look a material up by its `newmtl` name. */
  get(name: string): MTLMaterial | undefined;
  /** Acquire the materialLibrary and its texture leases. Dispose the returned resources when finished. */
  acquire(options?: GLTFRenderResourceOptions, context?: LoadContext): Promise<GLTFRenderResources>;
}

/**
 * Parse a Wavefront MTL material library from text. It runs in the browser and
 * in Node and performs no I/O. Supported statements: `newmtl`, `Kd`, `d`, `Tr`,
 * `Ns`, `Ke`, `map_Kd`, `map_Ke`, `map_d`, `bump`, `map_Bump` and `norm`, with the `-o`, `-s` and `-clamp`
 * texture options. Other statements are listed in each material's `unsupported`.
 *
 * `baseUrl` is the library's own URL; relative texture paths resolve against
 * it. A library that references textures by relative path needs one.
 *
 * @example
 * ```ts
 * import { parseMTL } from "@aura3d/assets/importers";
 *
 * const library = parseMTL("newmtl paint\nKd 0.8 0.1 0.1\nNs 96\nd 0.5\n");
 * library.get("paint")?.baseColor; // [0.8, 0.1, 0.1, 0.5]
 * library.get("paint")?.alphaMode; // "BLEND"
 * ```
 */
export function parseMTL(source: string, baseUrl = "data:text/plain,"): MTLLibrary {
  return createLibrary(source, baseUrl, new LoadContext().child(baseUrl));
}

function createLibrary(source: string, baseUrl: string, dependencies: LoadContext): MTLLibrary {
  const definitions = parseMTLDefinitions(source, baseUrl);
  const materials: MTLMaterial[] = [...definitions.values()].map((definition) => Object.freeze({
    name: definition.name,
    baseColor: definition.baseColorFactor,
    metallic: definition.metallicFactor,
    roughness: definition.roughnessFactor,
    alphaMode: definition.alphaMode,
    ...(definition.emissiveFactor ? { emissive: definition.emissiveFactor } : {}),
    ...(definition.diffuseTexture ? { baseColorTexture: definition.diffuseTexture } : {}),
    ...(definition.emissiveTexture ? { emissiveTexture: definition.emissiveTexture } : {}),
    ...(definition.alphaTexture ? { alphaTexture: definition.alphaTexture } : {}),
    ...(definition.bumpTexture ? { bumpTexture: definition.bumpTexture } : {}),
    ...(definition.normalTexture ? { normalTexture: definition.normalTexture } : {}),
    unsupported: Object.freeze([...(definition.unsupportedFeatures ?? [])])
  }));
  const byName = new Map(materials.map((material) => [material.name, material]));
  const textures = [...new Set(materials.flatMap((material) => [material.baseColorTexture, material.emissiveTexture, material.normalTexture, material.alphaTexture, material.bumpTexture])
    .filter((texture): texture is MTLTexture => texture !== undefined).map((texture) => texture.uri))];
  const acquire = async (options: GLTFRenderResourceOptions = {}, context = dependencies): Promise<GLTFRenderResources> => {
    const signal = context.signalFor(options.signal);
    signal?.throwIfAborted();
    const embedded = await embedOBJTextures(definitions, undefined, { url: baseUrl, signal }, context);
    const maps = buildMTLMaterials([...embedded.keys()], embedded);
    const document = { asset: { version: "2.0" }, ...maps.document, scenes: [{ nodes: [] }], scene: 0 };
    const loader = new GLTFLoader();
    const url = `data:model/gltf+json,${encodeURIComponent(JSON.stringify(document))}`;
    const inner = await loader.load({ url, signal }, new LoadContext({ signal }));
    try {
      const { createGLTFRenderResources } = await import("../GLTFRenderResources.js");
      return await createGLTFRenderResources({ ...inner, materials: bindOpacityMaps(inner, maps.alpha) },
        { failOnMissingTexture: true, ...options, signal });
    } finally {
      loader.dispose(inner);
    }
  };
  return Object.freeze({ acquire, materials: Object.freeze(materials), textures: Object.freeze(textures), get: (name: string) => byName.get(name) });
}

/** The size limit of an MTL library, in bytes. */
const MTL_MAX_BYTES = 64 * 1024 * 1024;

/**
 * Load a Wavefront MTL material library by URL, in the browser or in Node.
 * Texture paths in the library resolve against the library's URL; the loader
 * reports them in `textures` and does not fetch them.
 *
 * `OBJLoader` already reads the libraries an OBJ file names with `mtllib`, so
 * this loader is for a library used on its own: to list its materials, or to
 * build materials for geometry that came from somewhere else.
 *
 * @example
 * ```ts
 * import { LoadContext } from "@aura3d/assets";
 * import { MTLLoader } from "@aura3d/assets/importers";
 * import { material } from "@aura3d/engine";
 *
 * const library = await new MTLLoader().load({ url: "/models/car.mtl" }, new LoadContext());
 * const paint = library.get("paint")!;
 * const hex = (value: number): string => Math.round(value * 255).toString(16).padStart(2, "0");
 * const color = `#${paint.baseColor.slice(0, 3).map(hex).join("")}`;
 * const spec = material.pbr({ color, roughness: paint.roughness, metalness: paint.metallic, opacity: paint.baseColor[3] });
 * ```
 */
export class MTLLoader implements AssetLoader<MTLLibrary> {
  readonly type = "mtl";
  canLoad(request: AssetLoadRequest): boolean {
    if (request.format !== undefined) return request.format.replace(/^\./, "").toLowerCase() === "mtl";
    return request.type === "mtl" || /\.mtl(?:[?#]|$)/i.test(request.url);
  }
  /** Parse library text that is already in memory. */
  parse(source: string, baseUrl?: string): MTLLibrary { return parseMTL(source, baseUrl); }
  async load(request: AssetLoadRequest, context: LoadContext): Promise<MTLLibrary> {
    context.throwIfAborted(request.url);
    const url = context.resolve(request.url);
    const policy = mergeAssetRequestOptions(context.requestOptionsFor(request.url), request);
    const bytes = await fetchBytes(url, context.signalFor(request.signal), ({ loaded, total }) => {
      request.onProgress?.({ url: request.url, phase: "document", loadedBytes: loaded, ...(total === undefined ? {} : { totalBytes: total }) });
    }, { ...policy, maxBytes: Math.min(MTL_MAX_BYTES, policy.maxBytes ?? MTL_MAX_BYTES) });
    context.throwIfAborted(request.url);
    const library = createLibrary(new TextDecoder("utf-8", { fatal: true }).decode(bytes), url, context.child(request.url, undefined, policy));
    request.onProgress?.({ url: request.url, phase: "complete", loadedBytes: bytes.byteLength, totalBytes: bytes.byteLength });
    return library;
  }
}
