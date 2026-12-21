/**
 * `app.compute` before the compute module is loaded: a surface that reports `available: false` and throws
 * `compute-requires-webgpu` until a WebGPU device is bound, and forwards to the real surface (nodes/compute.ts)
 * once that module has registered its factory or `ensureLoaded()` imported it. A leaf module shared by the core
 * app and the lazily mounted `createAuraApp` facade (so an unmounted or headless app has a working `app.compute`).
 */
import type { AuraBackend } from "../nodes/types.js";
import type { AuraComputeDeviceSource, AuraComputeSurface } from "../nodes/compute.js";
import { AuraRuntimeError } from "./errors.js";

/** Global registry slot nodes/compute.ts fills with `createComputeSurface` when it is evaluated. */
export const COMPUTE_SURFACE_FACTORY = Symbol.for("aura3d.compute.surfaceFactory");

export type ComputeSurfaceFactory = (
  backend: () => AuraBackend | "unmounted",
  selectedDevice?: () => AuraComputeDeviceSource | undefined
) => AuraComputeSurface;

export function createLazyComputeSurface(
  backend: () => AuraBackend | "unmounted",
  selectedDevice: () => AuraComputeDeviceSource | undefined
): { readonly surface: AuraComputeSurface; ensureLoaded(): Promise<void> } {
  const registered = (globalThis as Record<symbol, ComputeSurfaceFactory | undefined>)[COMPUTE_SURFACE_FACTORY];
  if (registered) {
    return { surface: registered(backend, selectedDevice), ensureLoaded: async () => {} };
  }
  let inner: AuraComputeSurface | null = null;
  let loading: Promise<void> | null = null;
  const ensureReal = (): AuraComputeSurface | null => {
    if (inner) return inner;
    const factory = (globalThis as Record<symbol, ComputeSurfaceFactory | undefined>)[COMPUTE_SURFACE_FACTORY];
    if (factory) {
      inner = factory(backend, selectedDevice);
      return inner;
    }
    return null;
  };
  const requireWebGpuError = (operation: string): never => {
    throw new AuraRuntimeError(
      "compute-requires-webgpu",
      `compute.${operation} needs a WebGPU device, but none is bound (backend: "${backend()}"). Select WebGPU for the app, or create a renderer with Renderer.create({ backend: "webgpu" }) and call compute.bind(renderer.device).`
    );
  };
  const surface: AuraComputeSurface = {
    get available() { return ensureReal()?.available ?? false; },
    get cleanupPending() { return ensureReal()?.cleanupPending ?? false; },
    bind(device) {
      const real = ensureReal();
      if (real) { real.bind(device); return; }
      throw new AuraRuntimeError(
        "compute-requires-webgpu",
        `compute.bind needs a WebGPU device (a GPUDevice or a WebGPU render device); got a device without compute support (backend: "${backend()}").`
      );
    },
    pipeline(spec) { return (ensureReal() ?? requireWebGpuError("pipeline")).pipeline(spec); },
    async pipelineAsync(spec, opts) {
      if (!ensureReal()) await ensureLoaded();
      return (ensureReal() ?? requireWebGpuError("pipelineAsync")).pipelineAsync(spec, opts);
    },
    buffer(spec) { return (ensureReal() ?? requireWebGpuError("buffer")).buffer(spec); },
    borrowBuffer(buffer) { return (ensureReal() ?? requireWebGpuError("borrowBuffer")).borrowBuffer(buffer); },
    sampler(spec) { return (ensureReal() ?? requireWebGpuError("sampler")).sampler(spec); },
    dispatch(input) { return (ensureReal() ?? requireWebGpuError("dispatch")).dispatch(input); },
    dispatchIndirect(input) { return (ensureReal() ?? requireWebGpuError("dispatchIndirect")).dispatchIndirect!(input); },
    async idle() { await ensureReal()?.idle(); },
    dispose() { inner?.dispose(); }
  };
  const ensureLoaded = (): Promise<void> => {
    if (ensureReal()) return Promise.resolve();
    if (!loading) {
      loading = import("../nodes/compute.js").then((mod) => {
        (globalThis as Record<symbol, unknown>)[COMPUTE_SURFACE_FACTORY] = mod.createComputeSurface;
        ensureReal();
      }).finally(() => { loading = null; });
    }
    return loading;
  };
  return { surface, ensureLoaded };
}
