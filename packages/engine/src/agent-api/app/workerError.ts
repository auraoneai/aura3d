import { sanitizeDiagnosticText } from "../sanitizeDiagnostics.js";

/**
 * The worker renderer's error. Its own module so workerPatch.ts (imported by workerRuntime.ts) can throw it
 * without a value-import cycle; workerRuntime.ts re-exports it, so the public import path is unchanged.
 *
 * @example
 * import { AuraWorkerError, createWorkerRenderer, createWorkerRendererWorker } from "@aura3d/engine/worker";
 * import { scene } from "@aura3d/engine";
 *
 * const renderer = createWorkerRenderer({
 *   canvas: document.querySelector("canvas")!,
 *   worker: createWorkerRendererWorker(),
 *   scene: scene().toJSON()
 * });
 * renderer.step(1 / 60).catch((error: unknown) => {
 *   if (error instanceof AuraWorkerError && error.severity === "recoverable") console.warn("retry later:", error.code);
 *   else console.error("the worker renderer is gone:", error);
 * });
 */
export class AuraWorkerError extends Error {
  /**
   * Creates the error. `code` is a short stable identifier such as `"unsupported"`, `"queue-full"` or `"disposed"`.
   * `severity` defaults to `"terminal"`, meaning the worker renderer can no longer be used; `"recoverable"` means the
   * request failed and the renderer is still usable. Query strings and credentials in URLs are removed from the
   * message.
   *
   * @example
   * import { AuraWorkerError } from "@aura3d/engine/worker";
   *
   * const error = new AuraWorkerError("Texture upload budget is full.", "worker-texture-budget", "recoverable");
   * console.log(error.name, error.code, error.severity); // "AuraWorkerError" "worker-texture-budget" "recoverable"
   */
  constructor(message: string, readonly code: string, readonly severity: "recoverable" | "terminal" = "terminal") {
    super(sanitizeDiagnosticText(message));
    this.name = "AuraWorkerError";
  }
}
