import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Outcome recorded by a three.js-compatibility file report: `"loaded"` when the file exists, `"missing"`
 * when it does not, and `"blocked"` or `"diagnostic-only"` when the caller sets them.
 */
export type ThreeCompatLoaderStatus = "loaded" | "blocked" | "missing" | "diagnostic-only";

/**
 * A file-level report from one of the `*ThreeCompat` loaders: which loader, the path, whether the file
 * exists, its size in bytes, and what decoders it would need. `memoryEstimateBytes` is twice the file size, a rough guess.
 */
export interface ThreeCompatLoaderDiagnostic {
  readonly loader: string;
  readonly uri: string;
  readonly status: ThreeCompatLoaderStatus;
  readonly bytes: number;
  readonly warnings: readonly string[];
  readonly unsupportedExtensions: readonly string[];
  readonly decoderNeeds: readonly string[];
  readonly memoryEstimateBytes: number;
}

/**
 * Checks whether a file exists on disk and reports its size. It reads no file contents and decodes nothing.
 * Node only: it uses `node:fs`, and `uri` is resolved as a file path against the working directory.
 *
 * @example
 * import { createThreeCompatFileLoaderDiagnostic } from "@aura3d/engine/assets";
 *
 * const report = createThreeCompatFileLoaderDiagnostic("KTX2Loader", "public/textures/rock.ktx2", {
 *   decoderNeeds: ["basis-universal-transcoder"]
 * });
 * if (report.status === "missing") console.warn(`${report.uri} is not on disk`);
 */
export function createThreeCompatFileLoaderDiagnostic(loader: string, uri: string, options: {
  readonly status?: Exclude<ThreeCompatLoaderStatus, "missing">;
  readonly unsupportedExtensions?: readonly string[];
  readonly decoderNeeds?: readonly string[];
  readonly warnings?: readonly string[];
} = {}): ThreeCompatLoaderDiagnostic {
  const path = resolve(uri);
  const exists = existsSync(path);
  const bytes = exists ? statSync(path).size : 0;
  return {
    loader,
    uri,
    status: exists ? options.status ?? "loaded" : "missing",
    bytes,
    warnings: options.warnings ?? [],
    unsupportedExtensions: options.unsupportedExtensions ?? [],
    decoderNeeds: options.decoderNeeds ?? [],
    memoryEstimateBytes: bytes * 2
  };
}
