/**
 * Pure leaf state tracking canvases whose control was transferred to a render worker
 * and their latest CSS dimensions. Extracted from `workerRuntime.ts` so non-worker
 * apps (`createAuraAppCore`, `camera/extension`) never pull the worker runtime graph.
 */
const canvasTransferAttempts = new WeakSet<object>();
const workerCanvasCssSizes = new WeakMap<object, { readonly width: number; readonly height: number }>();

export function markWorkerCanvasTransferAttempted(canvas: object): void {
  canvasTransferAttempts.add(canvas);
}

export function workerCanvasTransferAttempted(canvas: HTMLCanvasElement | OffscreenCanvas): boolean {
  return canvasTransferAttempts.has(canvas);
}

export function recordWorkerCanvasCssSize(canvas: object, size: { readonly width: number; readonly height: number }): void {
  workerCanvasCssSizes.set(canvas, size);
}

export function readWorkerCanvasCssSize(canvas: object): { readonly width: number; readonly height: number } | undefined {
  return workerCanvasCssSizes.get(canvas);
}
