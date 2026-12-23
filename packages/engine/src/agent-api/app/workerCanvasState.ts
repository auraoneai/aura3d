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

/** Worker side: the worker owns this canvas, so its app may mount on it. */
export function adoptWorkerCanvas(canvas: object): void {
  canvasTransferAttempts.delete(canvas);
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

/**
 * Worker side: the CSS size and device pixel ratio the page last reported for a canvas a worker owns. An OffscreenCanvas
 * has no layout, so the frame loop measures this instead of the DOM and sizes the backing store from it.
 */
export interface WorkerHostSize { readonly width: number; readonly height: number; readonly pixelRatio: number }
const workerHostSizes = new WeakMap<object, WorkerHostSize>();
const workerHostSizeListeners = new WeakMap<object, Set<() => void>>();

export function readWorkerHostSize(canvas: object): WorkerHostSize | undefined {
  return workerHostSizes.get(canvas);
}

/** Record a size reported by the page and re-run the frame loop's sizing for that canvas. */
export function publishWorkerHostSize(canvas: object, size: WorkerHostSize): void {
  workerHostSizes.set(canvas, size);
  for (const listener of [...(workerHostSizeListeners.get(canvas) ?? [])]) listener();
}

export function onWorkerHostSize(canvas: object, listener: () => void): () => void {
  let listeners = workerHostSizeListeners.get(canvas);
  if (!listeners) workerHostSizeListeners.set(canvas, listeners = new Set());
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
