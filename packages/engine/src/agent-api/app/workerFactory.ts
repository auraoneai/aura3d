/**
 * Create the bundled default module worker without transferring a canvas.
 * Vite consumers must set `worker: { format: "es" }` for the worker's dynamic imports.
 *
 * @example
 * import { scene } from "@aura3d/engine";
 * import { createWorkerRenderer, createWorkerRendererWorker } from "@aura3d/engine/worker";
 *
 * // The renderer owns the worker from here on and terminates it on dispose.
 * const worker = createWorkerRendererWorker();
 * const renderer = createWorkerRenderer({ canvas: document.querySelector("canvas")!, worker, scene: scene().toJSON() });
 * await renderer.ready;
 * console.log("worker backend:", renderer.backend);
 */
export function createWorkerRendererWorker(): Worker {
  return new Worker(new URL("./render.worker.js", import.meta.url), { type: "module" });
}

export { workerRendererUrl } from "./workerRuntime.js";
