/**
 * The model formats Aura3D parses itself and loads without registration.
 * This module is data only: it imports no parser, so naming a format here
 * costs a glTF-only application nothing.
 */
export interface BuiltinModelFormat {
  /** Adapter id, also accepted as `formatMetadata.adapter`. */
  readonly id: string;
  /** File extensions, lower case and without the dot. */
  readonly extensions: readonly string[];
  /** Media types that select the format for a `data:` URL. */
  readonly mediaTypes: readonly string[];
  /** Declared versions the adapter verifies. Omitted when the parser detects the version itself. */
  readonly supportedVersions?: readonly string[];
}

const format = (id: string, extensions: readonly string[], mediaTypes: readonly string[] = [], supportedVersions?: readonly string[]): BuiltinModelFormat =>
  Object.freeze({ id, extensions: Object.freeze([...extensions]), mediaTypes: Object.freeze([...mediaTypes]), ...(supportedVersions ? { supportedVersions: Object.freeze([...supportedVersions]) } : {}) });

/**
 * Every non-glTF model format with a parser shipped in `@aura3d/assets`.
 * Rhino 3DM uses the built-in openNURBS reader for meshes and Brep render meshes.
 *
 * @example
 * ```ts
 * import { BUILTIN_MODEL_FORMATS } from "@aura3d/assets";
 *
 * const accept = BUILTIN_MODEL_FORMATS.flatMap((entry) => entry.extensions.map((extension) => `.${extension}`)).join(",");
 * ```
 */
export const BUILTIN_MODEL_FORMATS: readonly BuiltinModelFormat[] = Object.freeze([
  format("obj", ["obj"], ["model/obj"]),
  format("lwo", ["lwo"], ["model/vnd.lwo", "application/x-lwo"], ["LWO2", "LWO3"]),
  format("fbx", ["fbx"]),
  format("usd", ["usd", "usda", "usdc", "usdz"], ["model/vnd.usda", "model/vnd.usdc", "model/vnd.usdz+zip"]),
  format("collada", ["dae"], ["model/vnd.collada+xml"]),
  format("rhino", ["3dm"], ["model/vnd.3dm"]),
  format("model3mf", ["3mf"], ["model/3mf"]),
  format("amf", ["amf"], ["application/x-amf"]),
  format("legacy3ds", ["3ds"], ["application/x-3ds"]),
  format("vrml", ["wrl", "vrml"], ["model/vrml"]),
  format("ldraw", ["ldr", "mpd", "dat"], ["application/x-ldraw"]),
  format("kmz", ["kmz"], ["application/vnd.google-earth.kmz"]),
  format("ply", ["ply"], ["application/ply"]),
  format("stl", ["stl"], ["model/stl"]),
  format("vox", ["vox"], [], ["150", "200"]),
  format("pcd", ["pcd"], ["application/x-pcd"]),
  format("pdb", ["pdb"], ["chemical/x-pdb"]),
  format("vtk", ["vtk", "vtp"], ["application/x-vtk"]),
  format("xyz", ["xyz", "xyzrgb"], ["chemical/x-xyz"]),
  format("gcode", ["gcode", "gco", "nc"], ["text/x-gcode"]),
  format("md2", ["md2"], ["application/x-md2"]),
  format("svg", ["svg"], ["image/svg+xml"])
]);

/**
 * Find a built-in model format by adapter id, file extension or file name.
 *
 * @example
 * ```ts
 * import { findBuiltinModelFormat } from "@aura3d/assets";
 *
 * findBuiltinModelFormat("chair.STL")?.id; // "stl"
 * findBuiltinModelFormat("dae")?.id; // "collada"
 * ```
 */
export function findBuiltinModelFormat(formatOrExtension: string): BuiltinModelFormat | undefined {
  const key = formatOrExtension.split(/[?#]/, 1)[0]!.replace(/^.*\./, "").toLowerCase();
  return BUILTIN_MODEL_FORMATS.find((entry) => entry.id === key) ?? BUILTIN_MODEL_FORMATS.find((entry) => entry.extensions.includes(key));
}

/**
 * True when `model(assets.x)` can load this format without a format registry:
 * glTF, GLB, or one of {@link BUILTIN_MODEL_FORMATS}.
 *
 * @example
 * ```ts
 * import { isBuiltinModelFormat } from "@aura3d/assets";
 *
 * isBuiltinModelFormat("fbx"); // true
 * isBuiltinModelFormat("3dm"); // true: read by the built-in openNURBS decoder
 * ```
 */
export function isBuiltinModelFormat(formatOrExtension: string): boolean {
  const key = formatOrExtension.replace(/^\./, "").toLowerCase();
  return key === "glb" || key === "gltf" || findBuiltinModelFormat(key) !== undefined;
}

/**
 * Resolve the built-in non-glTF format a model request names: the explicit
 * `format` first, then the adapter id, then the extension of the URL path.
 * Returns `undefined` for glTF, GLB and formats Aura3D has no parser for.
 *
 * @example
 * ```ts
 * import { resolveBuiltinModelFormat } from "@aura3d/assets";
 *
 * resolveBuiltinModelFormat({ url: "/models/part.stl?v=2" })?.id; // "stl"
 * resolveBuiltinModelFormat({ url: "/signed/9f3a", format: "fbx" })?.id; // "fbx"
 * resolveBuiltinModelFormat({ url: "/models/robot.glb" }); // undefined
 * ```
 */
export function resolveBuiltinModelFormat(request: { readonly url?: string; readonly format?: string; readonly adapter?: string }): BuiltinModelFormat | undefined {
  if (request.format) return findBuiltinModelFormat(request.format.replace(/^\./, ""));
  if (request.adapter) return BUILTIN_MODEL_FORMATS.find((entry) => entry.id === request.adapter);
  if (!request.url || /^(?:data|blob):/i.test(request.url)) return undefined;
  const extension = /\.([a-z0-9]+)$/i.exec(request.url.split(/[?#]/, 1)[0]!)?.[1];
  return extension ? findBuiltinModelFormat(extension) : undefined;
}

/**
 * Check the format metadata an asset declares against a built-in format, with
 * the same rules a format registry applies when it selects an adapter. Throws
 * when the declared adapter, media type or version does not match.
 *
 * @example
 * ```ts
 * import { assertBuiltinModelFormatMetadata, findBuiltinModelFormat } from "@aura3d/assets";
 *
 * const vox = findBuiltinModelFormat("vox")!;
 * assertBuiltinModelFormatMetadata(vox, { version: "200" }); // passes
 * assertBuiltinModelFormatMetadata(vox, { version: "201" }); // throws: Format version 201 is not supported by adapter vox
 * ```
 */
export function assertBuiltinModelFormatMetadata(
  entry: BuiltinModelFormat,
  metadata: { readonly adapter?: string; readonly mediaType?: string; readonly version?: string; readonly source?: { readonly conversion: string } } | undefined
): void {
  if (!metadata) return;
  if (metadata.adapter && metadata.adapter !== entry.id) throw new Error(`No native format adapter registered for ${metadata.adapter}`);
  if (metadata.mediaType && !entry.mediaTypes.includes(metadata.mediaType.toLowerCase())) {
    throw new Error(`Media type ${metadata.mediaType} is not supported by adapter ${entry.id}`);
  }
  if (metadata.version !== undefined && !entry.supportedVersions?.includes(metadata.version)) {
    throw new Error(`Format version ${metadata.version} is not supported by adapter ${entry.id}`);
  }
  if (metadata.source && metadata.source.conversion !== "offline") throw new Error("Unknown asset conversion provenance");
}
