import { RenderDeviceError } from "../RenderDevice";

/** Share one abort signal and timeout across all stages of a precompile request. */
export function beginRendererPrecompileRequest(signal?: AbortSignal, timeoutMs?: number) {
  if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647)) {
    throw new RenderDeviceError("The precompile timeout must be a positive timer interval in milliseconds", "PRECOMPILE_TIMEOUT_INVALID");
  }
  const controller = new AbortController();
  const abort = (): void => controller.abort(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const timeout = timeoutMs === undefined ? undefined : setTimeout(() => {
    controller.abort(new RenderDeviceError(`Renderer precompile exceeded ${timeoutMs} ms`, "PRECOMPILE_TIMEOUT", { timeoutMs }));
  }, timeoutMs);
  return {
    controller,
    release() {
      if (timeout !== undefined) clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
    }
  };
}
