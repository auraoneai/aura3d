/**
 * `createAuraApp({ renderer: { debug } })`: normalisation and the per-backend installation of the GPU debugging aids.
 * WebGL2 validation is chosen at device creation (`errorCheckMode: "strict"`, compiler/renderer.ts); WebGPU labels and
 * validation scopes are installed on the mounted device here. WebGL2 has no debug-label API, so labels are reported as
 * unsupported there rather than silently dropped.
 */
import type { AuraRendererMountDiagnostics } from "../nodes/types.js";

export interface ResolvedRendererDebug { readonly labels: boolean; readonly validation: boolean }

/** `true` = labels and validation; unset / `false` = neither; an object picks each. */
export function resolveRendererDebugOption(option: unknown): ResolvedRendererDebug {
  if (option === true) return { labels: true, validation: true };
  if (!option || typeof option !== "object") return { labels: false, validation: false };
  const { labels, validation } = option as { readonly labels?: unknown; readonly validation?: unknown };
  return { labels: labels === true, validation: validation === true };
}

interface DebugAidsDevice {
  readonly kind?: string;
  setDebugAids?(options: { readonly labels?: boolean; readonly validation?: boolean; readonly onError?: (message: string) => void } | null):
    { readonly labels: "active" | "off"; readonly validation: "active" | "off"; readonly errorCount: number };
}

/**
 * Applies `renderer.debug` to a freshly mounted renderer device and returns the live report for
 * `diagnostics().rendererMount.debug` (a getter keeps `validationErrors` current). `undefined` when debug is off.
 */
export function applyRendererDebug(
  option: unknown,
  backend: "webgl2" | "webgpu" | undefined,
  device: unknown,
  onError: (message: string) => void,
  /** WebGL2: the GL errors strict checking has surfaced so far (they fail the frame and land in `errors`). */
  webgl2ErrorCount: () => number = () => 0
): AuraRendererMountDiagnostics["debug"] | undefined {
  const debug = resolveRendererDebugOption(option);
  if (!debug.labels && !debug.validation) return undefined;
  if (backend === "webgpu") {
    const aids = (device as DebugAidsDevice | undefined)?.setDebugAids?.({ ...debug, onError });
    return {
      backend,
      labels: debug.labels ? aids?.labels === "active" ? "active" : "unsupported" : "off",
      validation: debug.validation && aids?.validation === "active" ? "active" : "off",
      get validationErrors() { return aids?.errorCount ?? 0; }
    };
  }
  return {
    backend: "webgl2",
    labels: debug.labels ? "unsupported" : "off",
    // The WebGL2 device was created with errorCheckMode "strict": a GL error fails the draw, which lands in errors.
    validation: debug.validation ? "active" : "off",
    get validationErrors() { return debug.validation ? webgl2ErrorCount() : 0; }
  };
}
