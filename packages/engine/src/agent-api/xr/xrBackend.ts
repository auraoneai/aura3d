/** Resolve before acquiring the canvas. Undefined preserves the app's flat renderer. */
export function resolveXRBackend(preference: "auto" | "webgl2" | "webgpu" | undefined): "webgl2" | "webgpu" | undefined {
  if (!preference) return undefined;
  const browser = globalThis.navigator as { xr?: { requestSession?: unknown }; gpu?: { requestAdapter?: unknown } } | undefined;
  if (typeof browser?.xr?.requestSession !== "function") return undefined;
  const binding = (globalThis as { XRGPUBinding?: unknown }).XRGPUBinding;
  return preference !== "webgl2" && typeof binding === "function" && typeof browser.gpu?.requestAdapter === "function"
    ? "webgpu" : "webgl2";
}
