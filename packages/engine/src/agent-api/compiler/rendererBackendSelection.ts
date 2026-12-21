/**
 * Production renderer backend selection: initialize the requested backend (WebGL2, WebGPU or auto), check the WebGPU
 * capability gap before any WebGPU context exists, and fall back to WebGL2 when allowed. `compiler/renderer.ts` mounts
 * through it and re-exports the public pieces.
 */
import { Renderer, RenderDeviceError, type RendererOptions } from "@aura3d/rendering";
import type { ResolvedBackendOptions } from "../app/rendererOptions.js";

export interface ProductionBackendSelection {
  readonly requested: "webgl2" | "webgpu" | "auto";
  readonly active: "webgl2" | "webgpu";
  readonly fallbackReason?: string;
  readonly missingFeatures: readonly string[];
  readonly deviceLost: boolean;
}

/** One console line per app when a requested WebGPU backend runs on WebGL2 instead. */
function warnBackendFallback(requested: string, code: string, missing: readonly string[]): void {
  console.warn(`[aura3d] BACKEND_FALLBACK: requested ${requested}, using webgl2 (${code}${missing.length ? `: ${missing.join(", ")}` : ""})`);
}

/**
 * Initialized-renderer selection. `webgpuGap` is the capability the scene needs that
 * WebGPU cannot provide, checked before any WebGPU device or canvas context exists (a canvas that handed out a `webgpu`
 * context can never hand out `webgl2`). With `allowFallback` the mount goes straight to WebGL2; strict throws.
 * Not part of the public surface: `createSelectedProductionRenderer` keeps its declaration and carries this through the
 * `SELECT_WITH_WEBGPU_GAP` hook; `compiler/renderer.ts` calls it directly.
 */
export async function selectProductionRenderer(
  options: RendererOptions,
  selection: ResolvedBackendOptions,
  create: (options: RendererOptions) => Promise<Renderer> = Renderer.create,
  webgpuGap?: () => { readonly code: string; readonly missing: readonly string[] } | undefined
): Promise<{ readonly renderer: Renderer; readonly selection: ProductionBackendSelection }> {
  if (options.context !== undefined && selection.requested !== "webgl2") {
    throw new RenderDeviceError("A borrowed context requires WebGL2", "CONTEXT_BACKEND_CONFLICT");
  }
  const rejectRenderer = async (renderer: Renderer, error: unknown, backend: "webgl2" | "webgpu"): Promise<never> => {
    const failures: unknown[] = [];
    try { renderer.dispose(); } catch (cleanupError) { failures.push(cleanupError); }
    if (!failures.length) {
      try { await renderer.whenOwnedDeviceDisposed?.(); } catch (cleanupError) { failures.push(cleanupError); }
    }
    if (failures.length) {
      if (backend === "webgpu") throw webGPUOwnershipCleanupFailure(error, failures);
      throw new AggregateError([error, ...failures], "Renderer initialization and cleanup failed", { cause: error });
    }
    throw error;
  };
  const make = async (backend: "webgl2" | "webgpu"): Promise<Renderer> => {
    const renderer = await create({
      ...options,
      backend,
      ...(backend === "webgpu" ? {
        webgpuRequiredFeatures: selection.requiredFeatures,
        requireNativeRendering: true,
        webgpuCanvasOwnership: "exclusive" as const
      } : {})
    } as RendererOptions);
    try {
      if (renderer.device.kind !== backend) {
        throw new Error(`BACKEND_SELECTION_MISMATCH: requested ${backend}`);
      }
      if (backend === "webgpu") {
        const capabilities = new Set<string>(renderer.device.info.capabilities ?? []);
        const missing = ["native-render-pipeline", "canvas-surface"].filter((feature) => !capabilities.has(feature));
        if (missing.length) {
          const error = new Error(`WEBGPU_RENDERING_UNAVAILABLE: ${missing.join(", ")}`) as Error & { code: string; details: { missing: string[] } };
          error.code = "WEBGPU_RENDERING_UNAVAILABLE";
          error.details = { missing };
          throw error;
        }
      }
      return renderer;
    } catch (error) {
      return rejectRenderer(renderer, error, backend);
    }
  };
  if (selection.requested === "webgl2") {
    const renderer = await make("webgl2");
    return { renderer, selection: { requested: "webgl2", active: "webgl2", missingFeatures: [], deviceLost: false } };
  }
  // Yield once first: the mount starts synchronously inside createAuraApp, before the app's C-38 extensions record the
  // authored post/output context this check compiles against (without it the bag is the legacy one, not the v2 chain).
  if (webgpuGap) await Promise.resolve();
  const gap = webgpuGap?.();
  if (gap) {
    if (!selection.allowFallback) {
      throw new RenderDeviceError(`${gap.code}: the scene needs ${gap.missing.join(", ")}, which the WebGPU backend does not provide`, gap.code, { backend: "webgpu" });
    }
    const renderer = await make("webgl2");
    warnBackendFallback(selection.requested, gap.code, gap.missing);
    return { renderer, selection: { requested: selection.requested, active: "webgl2", fallbackReason: gap.code, missingFeatures: [...gap.missing], deviceLost: false } };
  }
  try {
    const renderer = await make("webgpu");
    return { renderer, selection: { requested: selection.requested, active: "webgpu", missingFeatures: [], deviceLost: false } };
  } catch (error) {
    // A canvas/device ownership conflict is not a capability failure. Falling
    // back would try to acquire a different context on a surface a peer owns.
    const ownershipCode = (error as { code?: unknown } | null)?.code;
    if (ownershipCode === "WEBGPU_CANVAS_IN_USE" || ownershipCode === "WEBGPU_DEVICE_IN_USE" ||
        ownershipCode === "WEBGPU_OWNERSHIP_CLEANUP_FAILED") throw error;
    if (!selection.allowFallback) throw error;
    const candidate = error as { code?: unknown; details?: { missing?: unknown; missingFeatures?: unknown } } | null;
    // Codes and feature identifiers are bounded identifiers, never driver messages or URLs.
    const code = typeof candidate?.code === "string" && /^[A-Z0-9_]{1,96}$/.test(candidate.code)
      ? candidate.code : "WEBGPU_INITIALIZATION_FAILED";
    const missingDetails = candidate?.details?.missingFeatures ?? candidate?.details?.missing;
    const missing = Array.isArray(missingDetails)
      ? missingDetails.filter((value): value is string => typeof value === "string" && /^[a-zA-Z0-9_-]{1,96}$/.test(value))
      : [];
    let renderer: Renderer;
    try {
      renderer = await make("webgl2");
    } catch (fallbackError) {
      const failure = new Error(`WEBGPU_FALLBACK_UNAVAILABLE: WebGPU initialization failed (${code}) and WebGL2 could not initialize on this canvas`, { cause: fallbackError }) as Error & { code: string };
      failure.code = "WEBGPU_FALLBACK_UNAVAILABLE";
      throw failure;
    }
    warnBackendFallback(selection.requested, code, missing);
    return { renderer, selection: { requested: selection.requested, active: "webgl2", fallbackReason: code, missingFeatures: missing, deviceLost: false } };
  }
}

/** Select an initialized renderer, not merely an advertised adapter. */
export async function createSelectedProductionRenderer(
  options: RendererOptions,
  selection: ResolvedBackendOptions,
  create: (options: RendererOptions) => Promise<Renderer> = Renderer.create
): Promise<{ readonly renderer: Renderer; readonly selection: ProductionBackendSelection }> {
  return selectProductionRenderer(options, selection, create);
}
/** Registered hook carrying the WebGPU capability-gap parameter without widening the public signature. */
const SELECT_WITH_WEBGPU_GAP = Symbol.for("@aura3d/root-renderer/select-with-webgpu-gap/v1");
Object.defineProperty(createSelectedProductionRenderer, SELECT_WITH_WEBGPU_GAP, { value: selectProductionRenderer, configurable: true });

export function webGPUOwnershipCleanupFailure(error: unknown, cleanupFailures: readonly unknown[]): RenderDeviceError {
  const failure = new RenderDeviceError(
    "WEBGPU_OWNERSHIP_CLEANUP_FAILED: Renderer initialization failed and WebGPU cleanup could not be confirmed",
    "WEBGPU_OWNERSHIP_CLEANUP_FAILED"
  );
  failure.cause = new AggregateError([error, ...cleanupFailures], "Renderer initialization and cleanup failed", { cause: error });
  return failure;
}
