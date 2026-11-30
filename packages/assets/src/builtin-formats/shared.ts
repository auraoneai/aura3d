import type { AssetLoader } from "../AssetLoader.js";
import type { BuiltinModelFormat } from "../BuiltinModelFormats.js";
import { createGLTFFormatAdapter, type FormatAdapter } from "../FormatRegistry.js";
import type { GLTFAsset } from "../GLTFLoader.js";

/**
 * Size limits applied to every built-in model format. The fields and default
 * values match `DEFAULT_NATIVE_FORMAT_LIMITS` in `@aura3d/assets/importers`.
 */
export interface BuiltinFormatLimits {
  /** Largest source file, in bytes. */
  readonly maxFileBytes: number;
  /** Largest expanded archive (3MF, USDZ, AMF and KMZ ZIP containers), in bytes. */
  readonly maxExpandedBytes: number;
  /** Largest embedded texture, in pixels. */
  readonly maxPixels: number;
  /** Largest decoded geometry, in bytes of typed arrays. */
  readonly maxDecodedBytes: number;
  /** Largest count of vertices, points or voxels. */
  readonly maxElements: number;
}

/** Builds the real adapter of one built-in format once its parser module is loaded. */
export type BuiltinFormatAdapterFactory = (limits: BuiltinFormatLimits, entry: BuiltinModelFormat) => FormatAdapter<GLTFAsset>;

/** Wrap a parser that produces the native glTF scene representation. */
export function adaptBuiltinFormat(entry: BuiltinModelFormat, loader: AssetLoader<GLTFAsset>): FormatAdapter<GLTFAsset> {
  return createGLTFFormatAdapter(entry.id, entry.extensions, loader, entry.mediaTypes.length ? entry.mediaTypes : undefined, entry.supportedVersions);
}

// Several parsers have hard upper bounds below the shared defaults; the shared
// limit still applies, clamped to what each parser supports.
export const legacySceneLimits = (limits: BuiltinFormatLimits) => ({
  maxFileBytes: Math.min(limits.maxFileBytes, 32 * 1024 * 1024), maxArchiveBytes: limits.maxFileBytes, maxExpandedBytes: limits.maxExpandedBytes,
  maxVertices: Math.min(limits.maxElements, 250_000), maxTriangles: Math.min(limits.maxElements, 250_000)
});
export const meshFormatLimits = (limits: BuiltinFormatLimits) => ({ maxFileBytes: limits.maxFileBytes, maxElements: limits.maxElements, maxOutputBytes: limits.maxDecodedBytes });
