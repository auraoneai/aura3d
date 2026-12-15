import { sharedBuiltinFormatRegistry } from "./BuiltinFormatRegistry.js";
import { resolveBuiltinModelFormat } from "./BuiltinModelFormats.js";
import type { FormatMetadata, FormatRegistry } from "./FormatRegistry.js";
import { evaluateGLTFExtensionSupport, type GLTFExtensionSupportEntry } from "./GLTFExtensionSupport.js";

export type AssetImportPreflightProfile = "high-quality" | "balanced" | "web" | "mobile";

export type AssetImportPreflightFormat =
  | "gltf"
  | "glb"
  | "fbx"
  | "usd"
  | "usdz"
  | "obj"
  | "ply"
  | "stl"
  | "3mf"
  | "vox"
  | "dae"
  | "unknown";

export type AssetImportPreflightStatus = "supported" | "convert-required" | "blocked";

export interface AssetImportPreflightOptions {
  readonly profile?: AssetImportPreflightProfile;
  readonly fileBytes?: number;
  /** Defaults to the same built-in registry used by loadRenderableAsset. */
  readonly formatRegistry?: FormatRegistry;
  readonly format?: string;
  readonly formatMetadata?: FormatMetadata;
  /** Optional prefix supplied by the caller. At most 64 KiB are inspected. */
  readonly headerBytes?: Uint8Array;
}

export interface AssetImportPreflightSettings {
  readonly texture: {
    readonly maxSize: number;
    readonly compression: "prefer-source" | "bc3" | "etc2" | "basis";
    readonly generateMipmaps: boolean;
    readonly colorSpace: "srgb";
  };
  readonly mesh: {
    readonly optimize: boolean;
    readonly generateNormals: boolean;
    readonly generateTangents: boolean;
    readonly weldVertices: boolean;
    readonly targetTriangleCount?: number;
  };
}

export interface AssetImportPreflightReport {
  readonly source: "origin-master-asset-importer-adapted";
  readonly url: string;
  /** Legacy suffix classification. Use selectedAdapter or parserId for all built-in formats. */
  readonly format: AssetImportPreflightFormat;
  readonly profile: AssetImportPreflightProfile;
  readonly status: AssetImportPreflightStatus;
  readonly supportedByCurrentLoader: boolean;
  /** Whether the selected adapter provides a render-resource builder. */
  readonly adapterRegistered: boolean;
  /** The adapter selected by the active registry, including parser-only adapters. */
  readonly selectedAdapter?: string;
  /** The selected loader's type, or the catalog id when a built-in adapter wasn't selected. */
  readonly parserId?: string;
  /** Declared decoder requirements when the glTF JSON header was available. */
  readonly decoderRequirements?: readonly NonNullable<GLTFExtensionSupportEntry["decoder"]>[];
  readonly projectedLosses?: readonly string[];
  readonly suggestedAction?: string;
  readonly headerCheck?: { readonly status: "recognized" | "incompatible" | "incomplete" | "unavailable"; readonly detail: string };
  readonly fileBytes?: number;
  readonly settings: AssetImportPreflightSettings;
  /** Planned stages for a later import; preflight has not executed them. */
  readonly stages: readonly string[];
  readonly diagnostics: readonly {
    readonly code: string;
    readonly severity: "info" | "warning" | "error";
    readonly message: string;
    readonly nextAction: string;
  }[];
  readonly claimBoundary: string;
}

const EXTENSION_FORMATS: Readonly<Record<string, AssetImportPreflightFormat>> = {
  ".gltf": "gltf",
  ".glb": "glb",
  ".fbx": "fbx",
  ".usd": "usd",
  ".usda": "usd",
  ".usdc": "usd",
  ".usdz": "usdz",
  ".obj": "obj",
  ".ply": "ply",
  ".stl": "stl",
  ".3mf": "3mf",
  ".vox": "vox",
  ".dae": "dae"
};

const NATIVE_PROJECTIONS = new Map<string, readonly string[]>([
  ["obj", ["MTL scalar fields are bounded. Scene hierarchy, skinning and animation do not carry into the result."]],
  ["stl", ["Triangle surface geometry only."]],
  ["vox", ["A single static voxel frame."]],
  ["usd", ["Composition arcs and unsupported USD schemas are not resolved."]],
  ["pcd", ["Point records are projected into renderable points. Check extra fields separately."]],
  ["pdb", ["Check molecular attributes beyond the rendered atoms and bonds."]],
  ["vtk", ["Use legacy surface cells or single-piece ASCII XML PolyData."]],
  ["xyz", ["Numeric XYZRGB projects vertex colors. Other extra columns remain on the source."]],
  ["gcode", ["Toolpaths render as lines."]],
  ["svg", ["Supported shapes and paths render in the XY plane."]]
]);

export function createAssetImportPreflightReport(
  url: string,
  options: AssetImportPreflightOptions = {}
): AssetImportPreflightReport {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new Error("Asset import preflight URL is required.");
  }
  if (options.fileBytes !== undefined && (!Number.isFinite(options.fileBytes) || options.fileBytes < 0)) {
    throw new Error("Asset import preflight fileBytes must be a non-negative finite number.");
  }
  const profile = options.profile ?? "balanced";
  const format = detectAssetImportFormat(options.format ? `.${options.format.replace(/^\./, "")}` : trimmed);
  const builtin = resolveBuiltinModelFormat({ url: trimmed, format: options.format, adapter: options.formatMetadata?.adapter });
  const adapter = selectAdapter(trimmed, options);
  const adapterRegistered = Boolean(adapter?.buildGLTFResources || adapter?.buildRenderableScene);
  const supportedByCurrentLoader = Boolean(adapter || builtin || format === "gltf" || format === "glb");
  const status = adapterRegistered ? "supported" : supportedByCurrentLoader || format === "unknown" ? "blocked" : "convert-required";
  const route = adapter?.loader.type ?? builtin?.id ?? (format === "glb" ? "gltf" : format);
  const header = inspectPreflightHeader(route, options.format, options.headerBytes);
  const diagnostics = [...preflightDiagnostics(format, supportedByCurrentLoader ? "supported" : status, route)];
  if (supportedByCurrentLoader && !adapterRegistered) diagnostics.push({
    code: "ASSET_IMPORT_ADAPTER_REGISTRATION_REQUIRED",
    severity: "warning",
    message: `A parser for ${route} is available, but this request selected no renderer-capable adapter.`,
    nextAction: "Check the format metadata and the app's FormatRegistry, then validate the actual file and render it."
  });
  return {
    source: "origin-master-asset-importer-adapted",
    url: trimmed,
    format,
    profile,
    status,
    supportedByCurrentLoader,
    adapterRegistered,
    ...(adapter && { selectedAdapter: adapter.id }),
    ...(supportedByCurrentLoader && { parserId: route }),
    ...header,
    projectedLosses: [...(NATIVE_PROJECTIONS.get(route) ?? []), ...(header.projectedLosses ?? [])],
    suggestedAction: header.headerCheck?.status === "incompatible" ? header.headerCheck.detail
      : adapterRegistered && header.decoderRequirements?.length ? `Make the declared decoders available: ${header.decoderRequirements.join(", ")}. Then validate the file and rendering.`
      : diagnostics.at(-1)?.nextAction,
    ...(options.fileBytes !== undefined ? { fileBytes: Math.round(options.fileBytes) } : {}),
    settings: settingsForProfile(profile),
    stages: supportedByCurrentLoader && !adapterRegistered ? ["identify-format", "adapter-selection-blocked"] : stagesFor(format, status, route),
    diagnostics,
    claimBoundary: "This report identifies the configured route and optionally inspects a bounded header supplied by the caller. File validation, decoder availability, rendered results and format parity require separate evidence."
  };
}

function selectAdapter(url: string, { formatRegistry, format, formatMetadata }: AssetImportPreflightOptions) {
  const registry = formatRegistry ?? sharedBuiltinFormatRegistry();
  try {
    return registry.select({ url }, { format, formatMetadata });
  } catch {
    return undefined;
  }
}

export function detectAssetImportFormat(url: string): AssetImportPreflightFormat {
  const path = url.split(/[?#]/, 1)[0] ?? url;
  const lower = path.toLowerCase();
  const extension = Object.keys(EXTENSION_FORMATS)
    .sort((left, right) => right.length - left.length)
    .find((candidate) => lower.endsWith(candidate));
  return extension ? EXTENSION_FORMATS[extension] ?? "unknown" : "unknown";
}

type HeaderResult = Pick<AssetImportPreflightReport, "headerCheck" | "decoderRequirements" | "projectedLosses">;
const MAX_HEADER_BYTES = 64 * 1024;

function inspectPreflightHeader(route: string, declaredFormat?: string, prefix?: Uint8Array): HeaderResult {
  if (!prefix) return {};
  const bytes = prefix.subarray(0, MAX_HEADER_BYTES);
  const result = (status: NonNullable<HeaderResult["headerCheck"]>["status"], detail: string): HeaderResult =>
    ({ headerCheck: { status, detail } });
  if (route === "usd") {
    const text = new TextDecoder().decode(bytes);
    if (text.startsWith("PXR-USDC")) {
      if (bytes.length < 11) return result("incomplete", "Supply the USDC crate version.");
      return bytes[8] === 0 && bytes[9]! >= 4 && bytes[9]! <= 15
        ? result("recognized", "Read the USDC crate header.")
        : result("incompatible", "Expected USDC 0.4 through 0.15.");
    }
    if (/^\s*#usda\s+1\.0(?:\s|$)/.test(text)) return result("recognized", "Read the USDA 1.0 text layer header.");
    if (/^\s*#usda(?:\s|$)/.test(text)) {
      return /^\s*#usda(?:\s+(?:1\.?)?)?$/.test(text)
        ? result("incomplete", "Supply the complete USDA 1.0 text layer header.")
        : result("incompatible", "Expected a USDA 1.0 text layer header.");
    }
  }
  if (route !== "gltf" && route !== "glb") return result("unavailable", "This parser route has no header inspection.");

  let jsonBytes = bytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const binary = bytes.byteLength >= 4 && view.getUint32(0, true) === 0x46546c67;
  // The registry may choose the glTF parser by suffix or media type. Only an
  // explicit request format constrains the document container in GLTFLoader.
  if (declaredFormat === "glb" && bytes.byteLength < 4) {
    return result("incomplete", "Supply the GLB header and JSON chunk.");
  }
  if ((declaredFormat === "gltf" && binary) || (declaredFormat === "glb" && !binary)) {
    return result("incompatible", `glTF content does not match the declared ${declaredFormat} format.`);
  }
  if (binary) {
    if (bytes.byteLength < 20) return result("incomplete", "Supply the GLB header and JSON chunk.");
    const end = 20 + view.getUint32(12, true);
    if (view.getUint32(4, true) !== 2 || view.getUint32(16, true) !== 0x4e4f534a || end % 4 !== 0 || end > view.getUint32(8, true)) {
      return result("incompatible", "Expected a GLB 2.0 header and first JSON chunk within the declared file size.");
    }
    if (end > bytes.byteLength) return result("incomplete", "The GLB JSON chunk extends beyond the supplied inspection prefix.");
    jsonBytes = bytes.subarray(20, end);
  }
  let document: unknown;
  try { document = JSON.parse(new TextDecoder().decode(jsonBytes)); }
  catch {
    return binary
      ? result("incompatible", "The supplied GLB JSON chunk is complete but contains invalid JSON.")
      : result("incomplete", "Supply a complete glTF JSON header within the 64 KiB inspection limit.");
  }
  if (!document || typeof document !== "object" || !("asset" in document) || !document.asset
    || typeof document.asset !== "object" || !("version" in document.asset) || typeof document.asset.version !== "string"
    || !document.asset.version.startsWith("2.")) {
    return result("incompatible", "Expected a glTF asset declaring version 2.x.");
  }
  const readNames = (value: unknown): string[] => Array.isArray(value) ? value.filter((name): name is string => typeof name === "string") : [];
  const { extensionsUsed, extensionsRequired } = document as { extensionsUsed?: unknown; extensionsRequired?: unknown };
  const support = evaluateGLTFExtensionSupport(readNames(extensionsUsed), readNames(extensionsRequired));
  return {
    ...(support.unsupportedRequired.length
      ? result("incompatible", `Resolve unsupported required glTF extensions before loading: ${support.unsupportedRequired.join(", ")}.`)
      : result("recognized", "Read the glTF 2.x header and declared extensions.")),
    decoderRequirements: [...new Set(support.decoderRequired.flatMap((entry) => entry.decoder ? [entry.decoder] : []))],
    projectedLosses: support.unsupportedUsed.map((name) => `The loader does not implement ${name}.`)
  };
}

function settingsForProfile(profile: AssetImportPreflightProfile): AssetImportPreflightSettings {
  switch (profile) {
    case "high-quality":
      return {
        texture: { maxSize: 4096, compression: "prefer-source", generateMipmaps: true, colorSpace: "srgb" },
        mesh: { optimize: true, generateNormals: true, generateTangents: true, weldVertices: true }
      };
    case "web":
      return {
        texture: { maxSize: 2048, compression: "basis", generateMipmaps: true, colorSpace: "srgb" },
        mesh: { optimize: true, generateNormals: true, generateTangents: true, weldVertices: true, targetTriangleCount: 60_000 }
      };
    case "mobile":
      return {
        texture: { maxSize: 1024, compression: "etc2", generateMipmaps: true, colorSpace: "srgb" },
        mesh: { optimize: true, generateNormals: true, generateTangents: false, weldVertices: true, targetTriangleCount: 25_000 }
      };
    case "balanced":
      return {
        texture: { maxSize: 2048, compression: "bc3", generateMipmaps: true, colorSpace: "srgb" },
        mesh: { optimize: true, generateNormals: true, generateTangents: true, weldVertices: true, targetTriangleCount: 100_000 }
      };
  }
}

function stagesFor(format: AssetImportPreflightFormat, status: AssetImportPreflightStatus, route: string): readonly string[] {
  const common = ["identify-format", "normalize-import-settings", "dependency-scan"];
  if (status === "supported") {
    if (route === "obj") {
      return [...common, "obj-geometry-parse", "obj-to-gltf-render-resource-path", "mesh-optimization", "render-resource-validation"];
    }
    if (route === "gltf" || route === "glb") return [...common, "gltf-load", "texture-decode", "mesh-optimization", "render-resource-validation"];
    const name = route === "model3mf" ? "3mf" : route;
    return [...common, `${name}-bounded-parse`, `${name}-to-gltf-render-resource-path`, "render-resource-validation"];
  }
  if (status === "convert-required") {
    return [...common, `${format}-external-conversion-required`, "gltf-reimport-required", "render-resource-validation-blocked"];
  }
  return [...common, "unsupported-format-blocked"];
}

function preflightDiagnostics(format: AssetImportPreflightFormat, status: AssetImportPreflightStatus, route: string): AssetImportPreflightReport["diagnostics"] {
  if (status === "supported") {
    if (route === "obj") {
      return [{
        code: "ASSET_IMPORT_OBJ_NATIVE_BOUNDED",
        severity: "info",
        message: "Current asset pipeline can parse OBJ geometry natively through the bounded OBJLoader and then reuse the glTF render-resource path.",
        nextAction: "Verify the parsed geometry, material groups and rendered output. Use glTF/GLB for authored animation or skinning."
      }];
    }
    if (route !== "gltf" && route !== "glb") {
      return [{
        code: "ASSET_IMPORT_NATIVE_PARSER_AVAILABLE",
        severity: "info",
        message: `Preflight identified the ${route} parser route.`,
        nextAction: "Validate the file with the selected parser and review its diagnostics and rendered output."
      }];
    }
    return [{
      code: "ASSET_IMPORT_GLTF_SUPPORTED",
      severity: "info",
      message: "Current asset pipeline can load this format through the glTF loader.",
      nextAction: "Run the normal GLTFLoader/import pipeline and browser visual evidence."
    }];
  }
  if (status === "convert-required") {
    return [{
      code: "ASSET_IMPORT_EXTERNAL_CONVERSION_REQUIRED",
      severity: "warning",
      message: `${format.toUpperCase()} is recognized, but this request has no built-in parser or selected adapter.`,
      nextAction: "Convert through a real DCC/export tool with provenance, or explicitly register and independently validate a matching optional loader and its supported subset."
    }];
  }
  return [{
    code: "ASSET_IMPORT_FORMAT_BLOCKED",
    severity: "error",
    message: "The asset extension is not recognized by the current import preflight.",
    nextAction: "Add a narrow preflight mapping and conversion workflow before claiming support."
  }];
}
