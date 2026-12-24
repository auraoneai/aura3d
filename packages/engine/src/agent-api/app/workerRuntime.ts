import type { AuraRendererDiagnosticReport, AuraApp, AuraBackend, AuraCreateAppRendererOptions, AuraSceneSnapshot, AuraScreenshot, WebGLSceneRenderer } from "../nodes/types.js";
import { formatDiagnosticError } from "../sanitizeDiagnostics.js";
import { resizeOffscreenCanvas, workerCanvasBackingSize, type OffscreenCanvasSize } from "./canvas.js";
import { createWorkerFrameScheduler, type WorkerScheduledFrame } from "./workerFrameLoop.js";
import { createWorkerKeyEventBuffer, createWorkerPointerEventBuffer } from "./workerProtocol.js";
import type { AuraWorkerEndpoint, AuraWorkerFrameResult, AuraWorkerHostEndpoint, AuraWorkerInput, AuraWorkerNodePatchOp, AuraWorkerPointer, AuraWorkerPointerEvent, AuraWorkerRenderFlags, AuraWorkerRequest, AuraWorkerResponse, AuraWorkerScreenshotPayload } from "./workerProtocol.js";
import { applyWorkerNodePatch, collectWorkerPatchTransferables } from "./workerPatch.js";
import type { WorkerAppCall, WorkerAppOptions, WorkerAppRendererOptions, WorkerFrameResult, WorkerNodePatchOp, WorkerPageStep, WorkerRequest, WorkerResponse } from "./workerInternalProtocol.js";
import { isCoarsePointerDevice, setWorkerCoarsePointer } from "../platform.js";
import type { AuraAppAtmosphere } from "../../contracts/atmosphere.js";
import type { AuraAppEffects } from "../../contracts/effects.js";
import { createWorkerChainReceiver, createWorkerPostState } from "./workerPostChains.js";
import { createWorkerEffectsReplayer } from "./workerEffects.js";
import type { AuraRuntimeNodeRegistry } from "../nodes/types.js";
import type { AuraAssetsOption } from "../../contracts/assets.js";
import { snapshotAuraAssetsOption } from "./assetsOptionSnapshot.js";
import { Texture, type TexturePixelData } from "@aura3d/rendering";
import { TextureHandle, auraTextureRefTexture } from "../nodes/texture.js";
import type { AuraTextureRef } from "../nodes/types.js";
import type { AuraAssetErrorEvent, AuraAssetProgressEvent } from "../nodes/types/runtime.js";
import { BatchedMeshState, batchedStateFor, registerBatchedState, type BatchedMeshStateSnapshot } from "../nodes/batchedState.js";

import { batchSceneChanges } from "./runtimeNodes.js";
import { applyWorkerUniforms, exportWorldNodes, importWorldNodes, indexWorkerUniforms, loadWorldRecordHandles, workerUniformTag, WORKER_UNIFORMS_KEY } from "./workerSceneData.js";
import { createWorkerModelReplayer } from "./workerModelHandles.js";
import { createWorkerRenderSource } from "./workerRenderSource.js";
import { hostLoading, workerLoading } from "../loading/workerLoading.js";
import { AuraWorkerError } from "./workerError.js";
import { publishWorkerHostSize, markWorkerCanvasTransferAttempted, readWorkerCanvasCssSize, recordWorkerCanvasCssSize, workerCanvasTransferAttempted } from "./workerCanvasState.js";

export { AuraWorkerError } from "./workerError.js";
export { readWorkerCanvasCssSize, workerCanvasTransferAttempted } from "./workerCanvasState.js";

/**
 * Options of `createWorkerRenderer`. `canvas`, `worker` and `scene` are required. The canvas is transferred to the
 * worker and the worker belongs to the returned handle, which terminates it on dispose.
 */
export interface AuraWorkerRendererOptions {
  /**
   * The canvas to render into. Control passes to the worker, so the page can no longer get a context from it or pass
   * it to another renderer.
   */
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  /** A dedicated module worker whose entry calls installWorkerRenderer. Ownership passes to this handle. */
  readonly worker: AuraWorkerHostEndpoint;
  /** DOM world-label, accessible-text and diagnostics overlays are unavailable in a worker. */
  readonly scene: AuraSceneSnapshot;
  /** Transfer scene-owned buffers to the worker with init; these become detached on success.
   * CPU-backed 2D color texture handles are copied as bounded snapshots, not transferred:
   * later host changes require `setScene` to send a fresh snapshot. Recreated
   * handles receive worker-local IDs; repeated references share one handle.
   * At most 32 MiB of texture snapshots may be in flight per worker handle. */
  readonly sceneTransfer?: Transferable[];
  /** Renderer options, as in `createAuraApp({ renderer })`. */
  readonly renderer?: AuraCreateAppRendererOptions;
  /** Quality-rebuild flags and animation mixer the worker renderer resolves (the host app's options). */
  readonly flags?: AuraWorkerRenderFlags;
  /** Asset/decoder options, including an explicit same-origin codec base when supplied. */
  readonly assets?: AuraAssetsOption;
  /** Initial size. Default: `measureSize()` when given, otherwise measured from the canvas. */
  readonly size?: OffscreenCanvasSize;
  /** Whether the worker starts its own frame loop. Default true. Pass `false` to drive frames with `step`. */
  readonly autoStart?: boolean;
  readonly resize?: boolean;
  /** Called to measure the canvas when `size` is not given. */
  readonly measureSize?: () => OffscreenCanvasSize;
  /** Install resize, pointer, keyboard and page-visibility forwarding for an HTML canvas. Default true. */
  readonly bridgeEvents?: boolean;
  /** Called when the worker's graphics device is lost or restored. */
  readonly onDevice?: (state: "lost" | "restored") => void;
  /** Called when the worker reports the backend it is using. */
  readonly onBackend?: (backend: AuraBackend) => void;
  /** @internal Prepare a host-owned mirror before a worker-local replacement commits. */
  readonly prepareLocalScene?: (scene: AuraSceneSnapshot, revision: number, backend: AuraBackend, textures: ReadonlySet<TextureHandle>) => () => void;
  /** Called on the page after each frame the worker's own loop presents. */
  readonly onFrame?: (frame: AuraWorkerFrameResult) => void;
  readonly onCaptureFrame?: (frame: AuraWorkerFrameResult) => void;
  /**
   * Called for a worker failure that no pending request receives, for example an error in the worker's own frame
   * loop.
   */
  readonly onError?: (error: AuraWorkerError) => void;
  /** Called on the page with a copy of each input passed to `setInput`, before it is sent. */
  readonly onInput?: (input: AuraWorkerInput) => void;
  /** 5.4: asset progress of the worker renderer (the `createAuraApp` `onAssetProgress` event, sanitized in the worker). */
  readonly onAssetProgress?: (event: AuraAssetProgressEvent) => void;
  /** @internal Host-side app loader, never structured-cloned. */
  readonly appLoading?: import("../loading/appLoading.js").AppLoading;
  /** 5.4: asset load failures of the worker renderer; `error` is rebuilt on the host from the sanitized message. */
  readonly onAssetError?: (event: AuraAssetErrorEvent) => void;
  /** 5.5.6: override host coarse-pointer detection forwarded to the worker's `init` request. */
  readonly coarsePointer?: boolean;
  /** Maximum wait for worker teardown before terminating it. Default 5000 ms. */
  readonly disposeTimeoutMs?: number;
}

/**
 * The page-side handle of a renderer running in a worker, returned by `createWorkerRenderer`. Every method posts a
 * request and resolves when the worker answers; a rejection is an `AuraWorkerError` whose `severity` says whether the
 * handle is still usable. At most 128 requests may be waiting at once. Call `dispose()` when done.
 */
export interface AuraWorkerRenderer {
  /**
   * Resolves when the worker has mounted the initial scene. Rejects when that fails, and the handle is then closed.
   */
  readonly ready: Promise<void>;
  /** The backend the worker reported last, or `undefined` before it has reported one and after disposal. */
  readonly backend: AuraBackend | undefined;
  /**
   * Replaces the scene in the worker. Resolves once the worker has answered the request. A value that is not a scene
   * snapshot, or one that cannot be cloned, rejects with a recoverable error before anything is sent, so the previous
   * scene stays in place. `signal` cancels the request; `transfer` lists buffers to move to the worker.
   */
  setScene(scene: AuraSceneSnapshot, options?: {
    readonly signal?: AbortSignal;
    readonly transfer?: Transferable[];
    /** @internal Root scene revision synchronization. */
    readonly onCommit?: (revision: number | undefined) => void;
  }): Promise<void>;
  /** Sends an input state to the worker for its next frame. */
  setInput(input: AuraWorkerInput): Promise<void>;
  /**
   * Sends pointer and key events the page-side bridge has collected and not yet delivered. Resolves at once when the
   * bridge is not installed.
   */
  flushInput(): Promise<void>;
  /**
   * K1: send batched node/camera changes; they apply between worker frames. Optional in the type (added in 5.3.0, a
   * minor release: existing implementations of this interface stay valid); every renderer the engine creates has it.
   */
  patch?(ops: readonly AuraWorkerNodePatchOp[]): Promise<void>;
  /**
   * Tells the worker the canvas size changed. Rejects with a `RangeError` for a size that is not positive and finite
   * or that exceeds the backing-store limits.
   */
  resize(size: OffscreenCanvasSize): Promise<void>;
  /** Tells the worker whether the page is visible. */
  setVisible(visible: boolean): Promise<void>;
  /** Pauses the worker's own frame loop. */
  pause(): Promise<void>;
  /** Resumes the worker's own frame loop. */
  resume(): Promise<void>;
  /** Recreate the renderer and its scene resources after device loss. */
  recover(): Promise<void>;
  /**
   * Renders one frame now. `deltaSeconds` is the time step in seconds and must be finite and not negative; `time`
   * optionally sets the frame time in milliseconds, which otherwise advances by the step. Resolves with the frame
   * result.
   */
  step(deltaSeconds: number, time?: number): Promise<AuraWorkerFrameResult>;
  /** Captures the worker's canvas and resolves with a PNG data URL and its pixel size. */
  screenshotAsync(): Promise<AuraScreenshot>;
  /**
   * Request teardown and terminate the worker. Resolves only after the worker
   * acknowledges cleanup. Cleanup or transport failures reject; if the
   * acknowledgement times out the worker is force-terminated (listeners and
   * pending requests are still released) and the promise rejects with code
   * `dispose-timeout`. Repeated calls share the same pending or settled result.
   */
  dispose(): Promise<void>;
  /**
   * Like `dispose()`, and also rejects when a cleanup step on the page failed, such as removing a listener or
   * terminating the worker.
   */
  disposeStrict(): Promise<void>;
}

/** A pre-transfer capability check; an unsupported canvas can still be used by a fallback. */
/**
 * Returns true when the canvas can be handed to a render worker: an HTML canvas that has
 * `transferControlToOffscreen`, or an `OffscreenCanvas`. It only inspects the canvas and transfers nothing, so after
 * a `false` result the canvas is still free for a main-thread renderer. It does not check whether the canvas was
 * already transferred.
 *
 * @example
 * import { supportsWorkerRendering } from "@aura3d/engine/worker";
 *
 * const canvas = document.querySelector("canvas")!;
 * if (supportsWorkerRendering(canvas)) console.log("this canvas can be handed to a render worker");
 * else console.log("render on the main thread with createAuraApp");
 */
export function supportsWorkerRendering(canvas: HTMLCanvasElement | OffscreenCanvas): boolean {
  if (!canvas || typeof canvas !== "object") return false;
  if (typeof (canvas as HTMLCanvasElement).transferControlToOffscreen === "function") return true;
  return typeof OffscreenCanvas !== "undefined" && canvas instanceof OffscreenCanvas;
}

const transferredCanvases = new WeakSet<object>();
const MAX_PENDING_REQUESTS = 128;

/** Raw direct-module URL; bundled applications should use createWorkerRendererWorker instead. */
/**
 * Returns the URL of the render worker module that ships with the package, for starting it yourself with `new
 * Worker(url, { type: "module" })`. Apps built with a bundler should call `createWorkerRendererWorker()` instead.
 * Calling this function creates no worker.
 *
 * @example
 * import { workerRendererUrl } from "@aura3d/engine/worker";
 *
 * // Without a bundler: start the packaged worker straight from its module URL.
 * const worker = new Worker(workerRendererUrl(), { type: "module" });
 * worker.addEventListener("error", (event) => console.error("render worker failed to start", event.message));
 */
export function workerRendererUrl(): URL {
  return new URL("./render.worker.js", import.meta.url);
}

/** Choose the explicit fallback before transferring ownership. */
/**
 * Creates a worker renderer when the canvas supports it, and otherwise calls `fallback` and returns its result;
 * `kind` says which happened. The capability check runs before anything is transferred, so on the fallback path the
 * canvas is still usable and the worker you passed is terminated. Other errors of `createWorkerRenderer`, such as an
 * invalid scene, are thrown and not turned into a fallback.
 *
 * @example
 * import { createAuraApp, scene } from "@aura3d/engine";
 * import { createWorkerRendererOrFallback, createWorkerRendererWorker } from "@aura3d/engine/worker";
 *
 * const canvas = document.querySelector("canvas")!;
 * const content = scene();
 * const result = createWorkerRendererOrFallback(
 *   { canvas, worker: createWorkerRendererWorker(), scene: content.toJSON() },
 *   () => createAuraApp(canvas, { scene: content })
 * );
 * // On the fallback path the worker passed in has already been terminated.
 * if (result.kind === "worker") await result.renderer.ready;
 * console.log("rendering with", result.kind);
 */
export function createWorkerRendererOrFallback<T>(options: AuraWorkerRendererOptions, fallback: () => T): { readonly kind: "worker"; readonly renderer: AuraWorkerRenderer } | { readonly kind: "fallback"; readonly renderer: T } {
  if (!supportsWorkerRendering(options.canvas)) {
    options.worker.terminate();
    return { kind: "fallback", renderer: fallback() };
  }
  return { kind: "worker", renderer: createWorkerRenderer(options) };
}

/**
 * Hands a canvas to a render worker and returns the page-side handle. Before transferring anything it validates the
 * worker, the scene and the size, and throws an `AuraWorkerError` (`"unsupported"`, `"already-transferred"`,
 * `"invalid-worker"`, `"invalid-transfer"`) or a `RangeError` for a bad size or `disposeTimeoutMs`. It then transfers
 * the canvas, which cannot be undone, sends the initial scene and, for an HTML canvas, forwards resize, pointer,
 * keyboard, focus-loss and page-visibility events unless `bridgeEvents` is `false`. Await `renderer.ready` before
 * relying on a frame.
 *
 * @example
 * import { scene } from "@aura3d/engine";
 * import { createWorkerRenderer, createWorkerRendererWorker } from "@aura3d/engine/worker";
 *
 * const renderer = createWorkerRenderer({
 *   canvas: document.querySelector("canvas")!,
 *   worker: createWorkerRendererWorker(),
 *   scene: scene().toJSON(),
 *   autoStart: false,
 *   onError: (error) => console.error(error.code, error.message)
 * });
 * await renderer.ready;
 * const frame = await renderer.step(1 / 60);
 * console.log(frame.backend, frame.drawCalls, `${frame.width}x${frame.height}`);
 * await renderer.dispose();
 */
export function createWorkerRenderer(options: AuraWorkerRendererOptions): AuraWorkerRenderer {
  const appHost: WorkerAppRendererOptions = options;
  const { canvas, worker } = options;
  if (!supportsWorkerRendering(canvas)) throw new AuraWorkerError("OffscreenCanvas transfer is unavailable; use a main-thread renderer.", "unsupported");
  if (transferredCanvases.has(canvas)) throw new AuraWorkerError("Canvas ownership has already been transferred.", "already-transferred");
  if (!worker || typeof worker.postMessage !== "function" || typeof worker.terminate !== "function" || typeof worker.addEventListener !== "function" || typeof worker.removeEventListener !== "function") {
    throw new AuraWorkerError("A dedicated worker endpoint is required.", "invalid-worker");
  }
  const timeoutMs = options.disposeTimeoutMs ?? 5000;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > 2_147_483_647) throw new RangeError("disposeTimeoutMs must be within the timer range.");
  // Validate and capture before transferring canvas ownership to the worker.
  const assetOptions = snapshotAuraAssetsOption(options.assets);
  validateScene(options.scene);
  const size = options.size ?? options.measureSize?.() ?? measureWorkerCanvas(canvas);
  workerCanvasBackingSize(size);
  if (size.width > 0 && size.height > 0) recordWorkerCanvasCssSize(canvas, { width: size.width, height: size.height });
  if (options.sceneTransfer?.includes(canvas as Transferable)) throw new AuraWorkerError("The canvas is transferred automatically; do not include it in sceneTransfer.", "invalid-transfer");
  if (options.sceneTransfer && new Set(options.sceneTransfer).size !== options.sceneTransfer.length) {
    throw new AuraWorkerError("Each scene transferable may only appear once.", "invalid-transfer");
  }
  // Count snapshots until their original worker operation settles, not merely
  // until a caller aborts: queued worker messages can still retain the bytes.
  let inFlightTextureBytes = 0;
  // Raised to two copies of the initial scene once it is measured, so a texture-heavy app can replace its scene.
  let inFlightLimit = Number.POSITIVE_INFINITY;
  const makeTextureReservation = () => {
    let held = 0;
    return {
      reserve(size: number): void {
        if (inFlightTextureBytes + size > inFlightLimit) {
          throw new AuraWorkerError("Worker texture snapshot budget is full; wait for an in-flight scene request to finish.", "worker-texture-budget", "recoverable");
        }
        held += size;
        inFlightTextureBytes += size;
      },
      release(): void { inFlightTextureBytes -= held; held = 0; }
    };
  };
  const initialReservation = makeTextureReservation();
  let initialScene: AuraSceneSnapshot;
  let initialRenderer: AuraCreateAppRendererOptions | undefined;
  let initialApp: WorkerAppOptions | undefined;
  // Fail before transferring the canvas for non-cloneable scene/options.
  // Transfer-only resources (such as MessagePort) must be masked for this
  // non-destructive dry run; the original objects are sent in the real post.
  try {
    // One pass, so a texture the scene and the options share stays one texture (an output LUT, for example).
    ({ scene: initialScene, renderer: initialRenderer, app: initialApp } = snapshotTransferableValue(
      { scene: portableScene(options.scene), renderer: options.renderer, app: appHost.app },
      options.sceneTransfer ?? [], initialReservation.reserve, true, portableMaterial));
    inFlightLimit = Math.max(MAX_IN_FLIGHT_WORKER_TEXTURE_BYTES, 2 * inFlightTextureBytes);
    if (typeof structuredClone === "function") structuredClone(maskTransferables({ scene: initialScene, renderer: initialRenderer, app: initialApp, assets: assetOptions }, options.sceneTransfer ?? []));
  } catch (error) { initialReservation.release(); throw error; }

  let sequence = 0;
  let closed = false;
  let activeBackend: AuraBackend | undefined;
  let activeSceneRevision = 0;
  let disposing: Promise<void> | undefined;
  let strictDisposing: Promise<void> | undefined;
  let disposalFailure: Error | undefined;
  let strictDisposalFailure: Error | undefined;
  let flushHostInput = (): Promise<void> => Promise.resolve();
  const cleanups: (() => void)[] = [];
  let localProposal: { revision: number; backend: AuraBackend; commit: () => void; textures: Set<TextureHandle> } | undefined;
  const releaseLocalProposal = (): void => {
    const proposal = localProposal;
    localProposal = undefined;
    if (!proposal) return;
    for (const handle of proposal.textures) {
      try { handle.dispose(); } catch { strictDisposalFailure ??= new AuraWorkerError("Worker scene mirror cleanup failed.", "worker-cleanup-failed"); }
    }
  };
  cleanups.push(releaseLocalProposal);
  const pending = new Map<number, { resolve: (value: Extract<AuraWorkerResponse, { type: "result" }>) => void; reject: (error: Error) => void; cleanup: () => void }>();
  // Aborted callers are removed from `pending`, but their original messages
  // can still be queued or mounting in the worker until the worker responds.
  const outstanding = new Set<number>();
  const textureReservations = new Map<number, () => void>();
  const releaseTextureReservation = (id: number): void => {
    const release = textureReservations.get(id);
    textureReservations.delete(id);
    release?.();
  };
  const failAll = (error: Error): void => {
    for (const request of pending.values()) { request.cleanup(); request.reject(error); }
    pending.clear();
  };
  const loadingHost = options.appLoading && hostLoading(options.appLoading);
  if (loadingHost) cleanups.push(() => loadingHost.dispose());
  const finish = (): void => {
    if (closed) return;
    closed = true;
    activeBackend = undefined;
    for (const cleanup of cleanups.splice(0)) { try { cleanup(); } catch { strictDisposalFailure ??= new AuraWorkerError("Worker host cleanup failed.", "worker-cleanup-failed"); /* release every owned resource */ } }
    try { worker.removeEventListener("message", onMessage); } catch { strictDisposalFailure ??= new AuraWorkerError("Worker listener cleanup failed.", "worker-cleanup-failed"); /* endpoint may already be gone */ }
    try { worker.removeEventListener("error", onWorkerError); } catch { strictDisposalFailure ??= new AuraWorkerError("Worker listener cleanup failed.", "worker-cleanup-failed"); /* endpoint may already be gone */ }
    try { worker.removeEventListener("messageerror", onWorkerError); } catch { strictDisposalFailure ??= new AuraWorkerError("Worker listener cleanup failed.", "worker-cleanup-failed"); /* endpoint may already be gone */ }
    failAll(new AuraWorkerError("Worker renderer was disposed.", "disposed"));
    try { worker.terminate(); } catch { strictDisposalFailure ??= new AuraWorkerError("Worker termination failed.", "worker-termination-failed"); /* endpoint may already be gone */ }
    outstanding.clear();
    initialReservation.release();
    for (const id of textureReservations.keys()) releaseTextureReservation(id);
  };
  const onMessage = (event: MessageEvent<WorkerResponse>): void => {
    if (closed) return;
    const message = event.data;
    if (!message || typeof message !== "object") return;
    if (message.type === "loading-resolve" || message.type === "loading-start" || message.type === "loading-end") {
      loadingHost?.receive(message, (reply) => worker.postMessage({ ...reply, id: ++sequence }));
      return;
    }
    if (message.type === "device") {
      if (!disposing) {
        if (message.backend !== undefined) activeBackend = message.backend;
        options.onDevice?.(message.state);
      }
      return;
    }
    if (message.type === "backend") {
      if (!disposing) { activeBackend = message.backend; options.onBackend?.(message.backend); }
      return;
    }
    if (message.type === "scene-proposal") {
      if (disposing) return;
      let error: { code: string; message: string } | undefined;
      let created: Set<TextureHandle> | undefined;
      try {
        if (!options.prepareLocalScene || localProposal || !Number.isSafeInteger(message.revision) || message.revision < 1) {
          throw new AuraWorkerError("Unexpected worker-local scene proposal.", "invalid-scene-sync");
        }
        validateScene(message.scene);
        const hydrated = rehydrateWorkerScene(message.scene, new Set());
        created = hydrated.created;
        const commit = options.prepareLocalScene(hydrated.scene, message.revision, message.backend, created);
        if (disposing || closed) {
          for (const handle of created) {
            try { handle.dispose(); } catch { strictDisposalFailure ??= new AuraWorkerError("Worker scene mirror cleanup failed.", "worker-cleanup-failed"); }
          }
          return;
        }
        localProposal = { revision: message.revision, backend: message.backend, commit, textures: created };
        created = undefined;
      } catch (cause) {
        if (created) for (const handle of created) {
          try { handle.dispose(); } catch { strictDisposalFailure ??= new AuraWorkerError("Worker scene mirror cleanup failed.", "worker-cleanup-failed"); }
        }
        if (disposing || closed) return;
        const actual = asWorkerError(cause, "recoverable");
        error = { code: actual.code, message: actual.message };
      }
      try { worker.postMessage({ type: "scene-ack", id: ++sequence, revision: message.revision, ...(error ? { error } : {}) }); }
      catch {
        const failure = new AuraWorkerError("Could not acknowledge a worker-local scene.", "scene-sync-failed");
        try { if (!disposing) options.onError?.(failure); } finally { failAll(failure); finish(); }
      }
      return;
    }
    if (message.type === "model-state") { if (!disposing) appHost.onModelState?.(message.reports); return; }
    if (message.type === "model-result") { if (!disposing) appHost.onModelResult?.(message.result); return; }
    if (message.type === "shader-failure") {
      if (!disposing) appHost.onShaderFailure?.(message.failure);
      return;
    }
    if (message.type === "degradation") {
      if (!disposing) appHost.onDegradation?.(message.degradation);
      return;
    }
    if (message.type === "scene-abort") {
      if (localProposal?.revision === message.revision) releaseLocalProposal();
      return;
    }
    if (message.type === "scene-commit") {
      if (disposing) return;
      const proposal = localProposal;
      if (!proposal || proposal.revision !== message.revision) {
        const failure = new AuraWorkerError("Worker committed an unknown scene proposal.", "invalid-scene-sync");
        try { options.onError?.(failure); } finally { failAll(failure); finish(); }
        return;
      }
      localProposal = undefined;
      try {
        activeBackend = proposal.backend;
        proposal.commit();
        activeSceneRevision = Math.max(activeSceneRevision, proposal.revision);
      } catch {
        for (const handle of proposal.textures) {
          try { handle.dispose(); } catch { strictDisposalFailure ??= new AuraWorkerError("Worker scene mirror cleanup failed.", "worker-cleanup-failed"); }
        }
        const failure = new AuraWorkerError("Could not publish a worker-local scene.", "scene-sync-failed");
        try { if (!disposing) options.onError?.(failure); } finally { failAll(failure); finish(); }
      }
      return;
    }
    if (message.type === "presented") { if (!disposing) options.onFrame?.(message.result); return; }
    if (message.type === "capture-presented") { if (!disposing) options.onCaptureFrame?.(message.result); return; }
    if (message.type === "asset-progress") { if (!disposing) { try { options.onAssetProgress?.(message.event); } catch { /* listener failure never fails the renderer */ } } return; }
    if (message.type === "asset-error") {
      if (!disposing) {
        const { url, assetId, message: text } = message.event;
        try { options.onAssetError?.({ ...(url !== undefined ? { url } : {}), ...(assetId !== undefined ? { assetId } : {}), error: new Error(text), message: text }); } catch { /* listener failure never fails the renderer */ }
      }
      return;
    }
    if (message.type !== "result" && message.type !== "error") return;
    if (message.backend !== undefined && (message.type === "result" || message.severity === "recoverable")) activeBackend = message.backend;
    outstanding.delete(message.id);
    releaseTextureReservation(message.id);
    const entry = pending.get(message.id);
    if (message.type === "error") {
      const error = new AuraWorkerError(message.message, message.code, message.severity);
      try {
        if (entry) { pending.delete(message.id); entry.cleanup(); entry.reject(error); }
        else if (message.id === 0 && !disposing) options.onError?.(error);
      } finally {
        if (message.severity === "terminal") {
          if (disposing) disposalFailure ??= error;
          // An automatic frame failure can precede the response to a manual
          // request. Preserve the actual error for all pending callers.
          failAll(error);
          finish();
        }
      }
      return;
    }
    if (entry) { pending.delete(message.id); entry.cleanup(); entry.resolve(message); }
  };
  const onWorkerError = (): void => {
    const error = new AuraWorkerError("Worker renderer terminated or could not deserialize a message.", "worker-failure");
    if (disposing) disposalFailure ??= error;
    failAll(error);
    try { if (!disposing) options.onError?.(error); } finally { finish(); }
  };
  let offscreen: OffscreenCanvas;
  try {
    // Listener setup may fail on an invalid endpoint. Do it before canvas
    // ownership is transferred, and release partial setup if anything fails.
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onWorkerError);
    worker.addEventListener("messageerror", onWorkerError);
    markWorkerCanvasTransferAttempted(canvas);
    offscreen = typeof (canvas as HTMLCanvasElement).transferControlToOffscreen === "function"
      ? (canvas as HTMLCanvasElement).transferControlToOffscreen()
      : canvas as OffscreenCanvas;
    transferredCanvases.add(canvas);
    transferredCanvases.add(offscreen);
  } catch (error) {
    finish();
    throw error;
  }

  const send = (message: WorkerRequestWithoutId, transfer: Transferable[] = [], signal?: AbortSignal, releaseReservation?: () => void): Promise<Extract<AuraWorkerResponse, { type: "result" }>> => {
    if (closed || (disposing && message.type !== "dispose")) { releaseReservation?.(); return Promise.reject(new AuraWorkerError("Worker renderer is disposed.", "disposed")); }
    if (signal?.aborted) { releaseReservation?.(); return Promise.reject(new AuraWorkerError("Worker request cancelled.", "cancelled", "recoverable")); }
    if (message.type !== "dispose" && outstanding.size >= MAX_PENDING_REQUESTS) { releaseReservation?.(); return Promise.reject(new AuraWorkerError("Worker request queue is full.", "queue-full", "recoverable")); }
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const abort = (): void => {
        const entry = pending.get(id);
        if (!entry) return;
        pending.delete(id); entry.cleanup();
        reject(new AuraWorkerError("Worker request cancelled.", "cancelled", "recoverable"));
        try { worker.postMessage({ type: "cancel", id: ++sequence, targetId: id }); } catch { /* worker already gone */ }
      };
      const cleanup = (): void => signal?.removeEventListener("abort", abort);
      pending.set(id, { resolve, reject, cleanup });
      if (message.type !== "dispose") outstanding.add(id);
      if (releaseReservation) textureReservations.set(id, releaseReservation);
      try {
        signal?.addEventListener("abort", abort, { once: true });
        if (!pending.has(id)) { outstanding.delete(id); releaseTextureReservation(id); return; }
        worker.postMessage({ ...message, id } as AuraWorkerRequest, transfer);
      }
      catch (error) {
        pending.delete(id); outstanding.delete(id); cleanup(); releaseTextureReservation(id);
        const actual = error instanceof Error ? error : new Error(formatDiagnosticError(error));
        // A structured-clone/transfer failure does not post the replacement,
        // so the worker still owns its previous scene. Other transport errors
        // do not establish that the worker is usable and remain terminal.
        if (message.type === "scene" && actual.name === "DataCloneError" && !closed && !disposing) {
          reject(new AuraWorkerError(actual.message, "invalid-transfer", "recoverable"));
        } else reject(actual);
      }
    });
  };
  const rendererGlobals = collectWorkerRendererGlobals();
  const coarsePointer = options.coarsePointer ?? isCoarsePointerDevice();
  const ready = send({ type: "init", canvas: offscreen, scene: initialScene, renderer: initialRenderer, assets: assetOptions, size, autoStart: options.autoStart !== false,
    ...(options.flags ? { flags: options.flags } : {}),
    ...(initialApp ? { app: initialApp } : {}),
    ...(typeof location !== "undefined" && typeof location.href === "string" ? { pageUrl: location.href } : {}),
    ...(options.prepareLocalScene ? { syncLocalScenes: true } : {}),
    ...(loadingHost ? { loading: true } : {}),
    ...(loadingHost || options.onAssetProgress || options.onAssetError ? { assetEvents: true } : {}),
    ...(rendererGlobals ? { globals: rendererGlobals } : {}),
    ...(coarsePointer ? { coarsePointer: true } : options.coarsePointer === false ? { coarsePointer: false } : {}) }, [offscreen, ...(options.sceneTransfer ?? [])], undefined, initialReservation.release).then((response) => {
    if (options.prepareLocalScene && (response.syncLocalScenes !== true || response.sceneRevision !== 1)) {
      throw new AuraWorkerError("Worker does not support synchronized local scene replacement.", "scene-sync-unsupported");
    }
    if (options.prepareLocalScene) activeSceneRevision = Math.max(activeSceneRevision, 1);
  });
  void ready.catch(() => finish());
  const api: AuraWorkerRenderer = {
    ready,
    get backend() { return activeBackend; },
    setScene(scene, requestOptions) {
      if (closed || disposing) return Promise.reject(new AuraWorkerError("Worker renderer is disposed.", "disposed"));
      if (requestOptions?.signal?.aborted) return Promise.reject(cancelled());
      if (outstanding.size >= MAX_PENDING_REQUESTS) return Promise.reject(new AuraWorkerError("Worker request queue is full.", "queue-full", "recoverable"));
      const reservation = makeTextureReservation();
      try {
        validateScene(scene);
        const transfer = requestOptions?.transfer ?? [];
        if (new Set(transfer).size !== transfer.length) throw new AuraWorkerError("Each scene transferable may only appear once.", "invalid-transfer");
        const snapshot = snapshotTransferableValue(portableScene(scene), transfer, reservation.reserve, true, portableMaterial);
        if (typeof structuredClone === "function") structuredClone(maskTransferables(snapshot, transfer));
        const previousRevision = activeSceneRevision;
        return send({ type: "scene", scene: snapshot }, requestOptions?.transfer, requestOptions?.signal, reservation.release).then((response) => {
          if (options.prepareLocalScene && (!Number.isSafeInteger(response.sceneRevision) || response.sceneRevision! <= previousRevision)) {
            const failure = new AuraWorkerError("Worker did not report a newer mounted scene revision.", "invalid-scene-sync");
            failAll(failure);
            finish();
            throw failure;
          }
          if (response.sceneRevision !== undefined) activeSceneRevision = Math.max(activeSceneRevision, response.sceneRevision);
          if (!closed && !disposing) requestOptions?.onCommit?.(response.sceneRevision);
        });
      } catch (error) {
        reservation.release();
        // Preflight happens before any scene message is posted. Even a
        // non-AuraWorkerError from structuredClone leaves the old owner intact.
        const actual = asWorkerError(error);
        return Promise.reject(new AuraWorkerError(actual.message, actual.code, "recoverable"));
      }
    },
    setInput(input) {
      if (!closed && !disposing && options.onInput) {
        try { options.onInput(structuredClone(input)); }
        catch (error) {
          // The observer may synchronously dispose the handle before throwing.
          // Its failure never changes ownership of the worker renderer.
          if (!closed && !disposing) {
            const actual = asWorkerError(error);
            try { options.onError?.(new AuraWorkerError(actual.message, actual.code, "recoverable")); } catch {}
          }
        }
      }
      return send({ type: "input", input }).then(() => undefined);
    },
    flushInput: () => flushHostInput(),
    patch: (ops: readonly AuraWorkerNodePatchOp[], step?: WorkerPageStep) => ops.length === 0 && !step ? Promise.resolve()
      : send({ type: "patch", ops, ...(step ? { step } : {}) }, collectWorkerPatchTransferables(ops)).then(() => undefined),
    resize(next) {
      try { workerCanvasBackingSize(next); } catch (error) { return Promise.reject(error); }
      if (next.width > 0 && next.height > 0) recordWorkerCanvasCssSize(canvas, { width: next.width, height: next.height });
      return send({ type: "resize", size: next }).then(() => undefined);
    },
    setVisible: (visible) => send({ type: "visibility", visible }).then(() => undefined),
    pause: () => send({ type: "pause" }).then(() => undefined),
    resume: () => send({ type: "resume" }).then(() => undefined),
    recover: () => send({ type: "recover" }).then(() => undefined),
    step: (deltaSeconds, time) => send({ type: "frame", deltaSeconds, time }).then(({ result }) => {
      if (!result) throw new AuraWorkerError("Worker returned no frame result.", "invalid-response");
      return result;
    }),
    screenshotAsync: () => send({ type: "screenshot" }).then(async ({ screenshot }) => {
      if (!screenshot || !screenshot.blob || screenshot.blob.type !== "image/png" || typeof screenshot.blob.arrayBuffer !== "function"
        || !Number.isSafeInteger(screenshot.width) || screenshot.width < 1 || !Number.isSafeInteger(screenshot.height) || screenshot.height < 1) {
        throw new AuraWorkerError("Worker returned an invalid screenshot.", "invalid-response");
      }
      const bytes = new Uint8Array(await screenshot.blob.arrayBuffer());
      if (closed || disposing) throw new AuraWorkerError("Worker renderer is disposed.", "disposed");
      const chunks: string[] = [];
      for (let i = 0; i < bytes.length; i += 0x8000) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
      return { mimeType: "image/png" as const, dataUrl: `data:image/png;base64,${btoa(chunks.join(""))}`, width: screenshot.width, height: screenshot.height };
    }),
    dispose() {
      if (disposing) return disposing;
      if (closed) return Promise.resolve();
      // Publish the shared result before cleanup: releasing a host event can
      // synchronously reenter disposal or deliver a worker failure.
      let resolveDisposal!: () => void;
      let rejectDisposal!: (error: unknown) => void;
      disposing = new Promise<void>((resolve, reject) => { resolveDisposal = resolve; rejectDisposal = reject; });
      // Stop forwarding events immediately; in-flight requests are rejected on final teardown.
      for (const cleanup of cleanups.splice(0)) { try { cleanup(); } catch { strictDisposalFailure ??= new AuraWorkerError("Worker host cleanup failed.", "worker-cleanup-failed"); /* release remaining listeners */ } }
      let settled = false;
      const settle = (error?: unknown): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        finish();
        if (error === undefined) resolveDisposal(); else rejectDisposal(error);
      };
      // 5.0: forced termination after a timeout is not a clean teardown. The
      // worker is still terminated and its listeners released, but dispose()
      // rejects with the same dispose-timeout error disposeStrict() reports.
      const timer = setTimeout(() => {
        const timeout = new AuraWorkerError("Worker teardown was not acknowledged before termination.", "dispose-timeout");
        strictDisposalFailure ??= timeout;
        settle(timeout);
      }, timeoutMs);
      void send({ type: "dispose" }).then(
        () => settle(disposalFailure),
        (error: unknown) => settle(disposalFailure ?? error)
      );
      return disposing;
    },
    disposeStrict() {
      if (!strictDisposing) strictDisposing = api.dispose().then(() => { if (strictDisposalFailure) throw strictDisposalFailure; });
      return strictDisposing;
    }
  };
  if (options.bridgeEvents !== false && typeof (canvas as HTMLCanvasElement).getBoundingClientRect === "function") {
    try { flushHostInput = installHostEvents(canvas as HTMLCanvasElement, api, cleanups, options); }
    catch (error) { finish(); throw error; }
  }
  return api;
}

/**
 * What a custom renderer factory receives when the worker mounts a scene: the asset options of the worker's owner,
 * and the request's abort signal and security context to apply to any asset it loads.
 */
export interface AuraWorkerRendererMountContext {
  /** A snapshot of the worker owner's asset configuration. */
  readonly assets?: AuraAssetsOption;
  /** Current mount cancellation and its fixed authentication generation. */
  readonly request: { readonly signal: AbortSignal; readonly securityContext?: string };
}

type WorkerRendererFactory = (canvas: OffscreenCanvas, scene: AuraSceneSnapshot, options: AuraCreateAppRendererOptions | undefined, signal: AbortSignal, context?: AuraWorkerRendererMountContext) => Promise<WebGLSceneRenderer>;

/**
 * Options of `installWorkerRenderer`, used inside the worker: a custom renderer factory and a per-frame callback.
 * Both are optional; the default compiles Aura3D scenes. Returning the scene it was given, or nothing, from `onFrame`
 * keeps the current scene.
 */
export interface AuraWorkerRuntimeOptions {
  /** Resolve device-bound scenes, history, targets and texture IDs inside the worker. */
  readonly postResources?: () => import("../post/postDag.js").PostGraphResources;
  /**
   * Override for custom devices or browser-shaped source tests. The default
   * compiles Aura3D scenes. Custom renderers own their asset acquisitions and
   * must apply the supplied mount request generation and cancellation to them.
   */
  readonly createRenderer?: WorkerRendererFactory;
  /** Runs inside the worker before each frame. Return a distinct snapshot to replace the read-only current scene. */
  readonly onFrame?: (frame: WorkerScheduledFrame<AuraWorkerInput>, scene: AuraSceneSnapshot) => AuraSceneSnapshot | void | Promise<AuraSceneSnapshot | void>;
}

type WorkerRequestWithoutId = WorkerRequest extends infer Request
  ? Request extends { id: number } ? Omit<Request, "id"> : never
  : never;

/** Install a single renderer owner in a dedicated worker. Call the returned function to dispose the endpoint. */
/**
 * Sets up the worker side of the renderer: call it in the entry file of a dedicated worker. It listens on the
 * endpoint for the requests `createWorkerRenderer` sends from the page, mounts the scene on the transferred canvas,
 * runs the frame loop and answers each request. The returned function stops listening and disposes the renderer and
 * its resources; repeated calls return the same promise.
 *
 * @example
 * import { installWorkerRenderer } from "@aura3d/engine/worker";
 * import type { AuraWorkerEndpoint, AuraWorkerRequest, AuraWorkerResponse } from "@aura3d/engine/worker";
 *
 * // The entry file of your own render worker. The page passes this worker to createWorkerRenderer.
 * const endpoint = globalThis as unknown as AuraWorkerEndpoint<AuraWorkerRequest, AuraWorkerResponse>;
 * const stop = installWorkerRenderer(endpoint, {
 *   onFrame: (frame, current) => {
 *     if (frame.input?.keys.includes("Space")) console.log("space is down at", frame.time);
 *     return current;
 *   }
 * });
 * export { stop };
 */
export function installWorkerRenderer(endpoint: AuraWorkerEndpoint<AuraWorkerRequest, AuraWorkerResponse>, options: AuraWorkerRuntimeOptions = {}): () => Promise<void> {
  let canvas: OffscreenCanvas | undefined;
  let scene: AuraSceneSnapshot | undefined;
  let rendererOptions: AuraCreateAppRendererOptions | undefined;
  let assetOptions: AuraAssetsOption | undefined;
  let renderFlags: AuraWorkerRenderFlags | undefined;
  let appOptions: WorkerAppOptions | undefined;
  let renderer: WebGLSceneRenderer | undefined;
  let sceneTextures = new Set<TextureHandle>();
  let optionTextures = new Set<TextureHandle>();
  /** Uniform sets of the mounted custom materials by page tag (workerSceneData.ts). */
  let uniformSets = new Map<number, Record<string, { readonly value?: unknown }>>();
  let replayRecordCall: ((id: string, method: string, args: readonly unknown[]) => void) | undefined;
  let subscriptions: (() => void)[] = [];
  let closing = false;
  let lastId = 0;
  let tail: Promise<void> = Promise.resolve();
  let lastFrame: WorkerFrameResult | undefined;
  let runRequested = false;
  let reportedDeviceLost = false;
  let syncLocalScenes = false;
  let assetEvents = false;
  let loadingBridge: ReturnType<typeof workerLoading> | undefined;
  // 5.4: textured-material status, read every TEXTURED_SAMPLE_FRAMES presented frames (the diagnostics report is not
  // cheap) and forwarded only when it changed. A new renderer starts over.
  let texturedRenderer: object | undefined;
  let texturedSignature: string | undefined;
  let texturedFrames = 0;
  const sampleTexturedMaterials = (current: object): WorkerFrameResult["texturedMaterials"] => {
    if (current !== texturedRenderer) { texturedRenderer = current; texturedSignature = undefined; texturedFrames = 0; }
    if (texturedFrames++ % TEXTURED_SAMPLE_FRAMES !== 0) return undefined;
    let rows: WorkerFrameResult["texturedMaterials"];
    try { rows = (current as { diagnostics?: { runtime?: { texturedMaterials?: WorkerFrameResult["texturedMaterials"] } } }).diagnostics?.runtime?.texturedMaterials; }
    catch { return undefined; }
    if (!Array.isArray(rows)) return undefined;
    const signature = rows.map((row) => `${row.nodeName}\u0000${row.levelName}\u0000${row.status}\u0000${row.pixelBacked}`).join("\u0001");
    if (signature === texturedSignature) return undefined;
    texturedSignature = signature;
    return rows.map(({ pendingMs: _pending, ...row }) => ({ ...row, slots: [...row.slots], warnings: [...row.warnings] }));
  };
  // 5.4 app calls (setOutput, post.setEffect/setEffectEnabled): merged state, re-applied after a remount.
  let appOutput: Record<string, unknown> | undefined;
  let postBridge: typeof import("../postBridge.js") | undefined;
  let outputBridge: typeof import("../../lanes/prd01/outputSurface.js") | undefined;
  let flagsModule: typeof import("../../contracts/flags.js") | undefined;
  let postSurface: import("../postBridge.js").Prd03PostSurface | undefined;
  const postState = createWorkerPostState();
  const chainReceiver = createWorkerChainReceiver(options.postResources);
  const postFrames = new Set<() => void>();
  const postPassReleases = new Map<number, () => void>();
  // 5.4 `app.atmosphere` calls: the live worker atmospheres (one per mounted renderer) and the merged state that a
  // new mount replays without a transition (a remount rebuilds the atmosphere).
  const liveAtmospheres = new Set<AuraAppAtmosphere>();
  const effectsReplayer = createWorkerEffectsReplayer();
  const modelReplayer = createWorkerModelReplayer((result) => send({ type: "model-result", id: 0, result }));
  /** App members the page awaits. A precompile holds the renderer, so no frame runs meanwhile (as on the page). */
  const appCalls = {
    precompile: (options?: object) => scheduler.runExclusive(() => {
      const app = renderApp();
      if (!app?.precompile) throw new AuraWorkerError("app.precompile() is not available in this worker renderer.", "patch-unsupported", "recoverable");
      return app.precompile(undefined, options);
    })
  };
  let renderSource: ReturnType<typeof createWorkerRenderSource> | undefined;
  const reportSourceError = (error: unknown): void => {
    const actual = asWorkerError(error, "recoverable");
    send({ type: "error", id: 0, message: actual.message, code: actual.code, severity: "recoverable" });
  };
  // 5.4 `app.lighting`: one PRD-02 lighting runtime per mounted renderer (keyed by its runtime node registry, as the
  // main-thread extension is keyed by app.nodes); the environment state is replayed on a new mount.
  type WorkerLighting = { setShadowAutoUpdate(enabled: boolean): void; requestShadowUpdate(name?: string): void; setEnvironmentIntensity(v: number): void; setEnvironmentRotation(r: import("@aura3d/scene").EnvironmentRotation): void; setEnvironment(t: unknown, o?: unknown): void; updateProbe(n: string): Promise<void>; rebakeIrradiance(n?: string): Promise<void>; dispose(): void };
  const liveLightings = new Set<WorkerLighting>();
  const lightingState: { shadowAutoUpdate?: boolean; intensity?: number; rotation?: import("@aura3d/scene").EnvironmentRotation; environment?: readonly unknown[] } = {};
  const replayLighting = (lighting: WorkerLighting): void => {
    if (lightingState.shadowAutoUpdate !== undefined) lighting.setShadowAutoUpdate(lightingState.shadowAutoUpdate);
    if (lightingState.environment) lighting.setEnvironment(lightingState.environment[0], { ...(lightingState.environment[1] as object | undefined), crossfadeSeconds: 0 });
    if (lightingState.intensity !== undefined) lighting.setEnvironmentIntensity(lightingState.intensity);
    if (lightingState.rotation !== undefined) lighting.setEnvironmentRotation(lightingState.rotation);
  };
  const applyLightingCall = (call: WorkerAppCall, args: readonly unknown[]): void => {
    if (call === "lighting.setShadowAutoUpdate") lightingState.shadowAutoUpdate = args[0] as boolean;
    else if (call === "lighting.setEnvironmentIntensity") lightingState.intensity = args[0] as number;
    else if (call === "lighting.setEnvironmentRotation") lightingState.rotation = args[0] as import("@aura3d/scene").EnvironmentRotation;
    else if (call === "lighting.setEnvironment") {
      lightingState.environment = [...args];
      // A swap with its own intensity / yaw supersedes the earlier separate calls.
      const opts = args[1] as { intensity?: number; rotationDeg?: number } | undefined;
      if (opts?.intensity !== undefined) lightingState.intensity = opts.intensity;
      if (opts?.rotationDeg !== undefined) lightingState.rotation = (opts.rotationDeg * Math.PI) / 180;
    }
    const method = call.slice("lighting.".length) as "setShadowAutoUpdate" | "requestShadowUpdate" | "setEnvironmentIntensity" | "setEnvironmentRotation" | "setEnvironment" | "updateProbe" | "rebakeIrradiance";
    let failure: unknown;
    for (const lighting of liveLightings) {
      try { void (lighting[method] as (...values: unknown[]) => unknown)(...args); } catch (error) { failure ??= error; }
    }
    if (failure !== undefined) throw failure;
  };
  const atmosphereState: { fog?: readonly unknown[]; sky?: Record<string, unknown> | null; wetness?: number } = {};
  const replayAtmosphere = (controls: AuraAppAtmosphere): void => {
    if (atmosphereState.fog) controls.setFog(atmosphereState.fog[0] as Parameters<typeof controls.setFog>[0], { ...(atmosphereState.fog[1] as object | undefined), transitionSeconds: 0 } as Parameters<typeof controls.setFog>[1]);
    if (atmosphereState.sky !== undefined) controls.setSky(atmosphereState.sky as Parameters<typeof controls.setSky>[0], { transitionSeconds: 0 });
    if (atmosphereState.wetness !== undefined) controls.setWetness(atmosphereState.wetness, { transitionSeconds: 0 });
  };
  let sceneRevision = 0;
  // Failed proposals must not reuse an ID: a late acknowledgement may still
  // be in flight when the next frame proposes another scene.
  let sceneSequence = 0;
  let localAck: { revision: number; resolve: () => void; reject: (error: Error) => void } | undefined;
  const pointerEvents = createWorkerPointerEventBuffer();
  const keyEvents = createWorkerKeyEventBuffer();
  const lifetime = new AbortController();
  const controllers = new Map<number, AbortController>();
  const send = (message: WorkerResponse): void => {
    if (closing) return;
    if (message.type === "device") {
      reportedDeviceLost = message.state === "lost";
      const backend = message.state === "restored" ? renderer?.backend : undefined;
      endpoint.postMessage(backend ? { ...message, backend } : message);
    } else {
      endpoint.postMessage(message as AuraWorkerResponse);
    }
  };
  const proposeLocalScene = async (value: AuraSceneSnapshot, revision: number, backend: AuraBackend): Promise<{ verify: () => void; commit: () => void }> => {
    const snapshot = snapshotLocalScene(value);
    await new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let settled = false;
      const abort = () => settle(cancelled());
      const settle = (error?: Error) => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        lifetime.signal.removeEventListener("abort", abort);
        localAck = undefined;
        if (error) reject(error); else resolve();
      };
      if (closing || lifetime.signal.aborted) { reject(cancelled()); return; }
      lifetime.signal.addEventListener("abort", abort, { once: true });
      localAck = { revision, resolve: () => settle(), reject: (error) => settle(error) };
      try {
        timer = setTimeout(() => settle(new AuraWorkerError("Worker-local scene synchronization timed out.", "scene-sync-timeout", "recoverable")), 5000);
        send({ type: "scene-proposal", id: 0, revision, scene: snapshot, backend });
      }
      catch { settle(new AuraWorkerError("Could not send a worker-local scene snapshot.", "scene-sync-failed", "recoverable")); }
    });
    return {
      verify() {
        if (!equalLocalSnapshots(snapshot, snapshotLocalScene(value))) {
          throw new AuraWorkerError("Worker-local scene changed while its snapshot was being synchronized.", "scene-sync-conflict", "recoverable");
        }
      },
      commit() {
        try { send({ type: "scene-commit", id: 0, revision }); }
        catch { throw new AuraWorkerError("Could not publish a worker-local scene.", "scene-sync-failed"); }
        sceneRevision = revision;
      }
    };
  };
  const helpers = new Map<string, { token: string; report: boolean; helper: import("../nodes/liveHelpers.js").AuraLiveHelper }>();
  const releaseHelpers = () => {
    for (const entry of helpers.values()) entry.helper.dispose();
    helpers.clear();
  };
  const disposeRenderer = async (): Promise<void> => {
    const failures: unknown[] = [];
    for (const unsubscribe of subscriptions.splice(0)) { try { unsubscribe(); } catch (error) { failures.push(error); } }
    try { releaseHelpers(); } catch (error) { failures.push(error); }
    const old = renderer; renderer = undefined;
    try { old?.dispose(); } catch (error) { failures.push(error); }
    try { await old?.whenDisposed?.(); } catch (error) { failures.push(error); }
    if (failures.length) throw new AggregateError(failures, "Worker renderer cleanup failed.");
  };
  // The default renderer is the page's own core app on the OffscreenCanvas (workerRenderApp.ts).
  const createRenderer: WorkerRendererFactory = options.createRenderer ?? (async (target, next, configuration, signal, context) => {
    const [{ createWorkerAppRenderer }, assetEventModule, { createAppLoading, PREMOUNT_ASSET_CHANNEL }] = await Promise.all([
      import("./workerRenderApp.js"), import("../assetEvents.js"), import("../loading/appLoading.js")
    ]);
    if (signal.aborted) throw cancelled();
    // The page owns the loading manager and the asset listeners: requests ask it for their URL, events go to it.
    const scope = assetEventModule.createAppAssetEventScope(assetEvents ? {
      onAssetProgress: (event) => send({ type: "asset-progress", id: 0, event: { ...event } }),
      onAssetError: (event) => send({ type: "asset-error", id: 0, event: {
        ...(event.url !== undefined ? { url: event.url } : {}), ...(event.assetId !== undefined ? { assetId: event.assetId } : {}),
        message: event.message ?? "Asset load failed."
      } })
    } : {});
    loadingBridge?.bind(scope);
    const mounted = await createWorkerAppRenderer(target, next, {
      ...appOptions,
      // Direct protocol users send only the renderer options.
      ...(appOptions ? {} : { renderer: configuration }),
      ...(context?.assets ? { assets: context.assets } : {}),
      qualityRebuild: { ...(renderFlags?.qualityRebuild === undefined ? {} : { flags: renderFlags.qualityRebuild }), allowUrlFlags: renderFlags?.url !== undefined },
      ...(renderFlags?.animationMixer ? { animation: { mixer: renderFlags.animationMixer } } : {}),
      onDegradation: (degradation) => send({ type: "degradation", id: 0, degradation: { ...degradation } }),
      [PREMOUNT_ASSET_CHANNEL]: { scope, loading: createAppLoading(undefined, scope.signal) }
    } as Parameters<typeof createWorkerAppRenderer>[2], signal, (failure) => send({ type: "shader-failure", id: 0, failure }));
    const app = mounted.app as AuraApp & { readonly atmosphere: AuraAppAtmosphere; readonly effects: AuraAppEffects; readonly lighting: unknown };
    // State the page set before this mount (or on the renderer it replaces) applies to the new app.
    liveAtmospheres.add(app.atmosphere);
    replayAtmosphere(app.atmosphere);
    const detachEffects = effectsReplayer.attach(app.effects);
    const lighting = app.lighting as unknown as WorkerLighting;
    liveLightings.add(lighting);
    replayLighting(lighting);
    const dispose = mounted.dispose.bind(mounted);
    let released = false;
    mounted.dispose = () => {
      if (released) return;
      released = true;
      liveAtmospheres.delete(app.atmosphere);
      liveLightings.delete(lighting);
      detachEffects();
      dispose();
    };
    const appPost = (app as { readonly post?: WorkerPostSurface }).post;
    if (appPost && postState.recorded) {
      chainReceiver.dispose();
      postPassReleases.clear();
      for (const [call, args] of postState.calls()) applyPostCall(appPost, call, args);
    }
    workerRendererNodes.set(mounted, app.nodes as AuraRuntimeNodeRegistry);
    return mounted;
  });
  const renderApp = (): AuraApp | undefined => (renderer as { readonly app?: AuraApp } | undefined)?.app;
  // Loaded on the first app call only, so plain node patches and mounts never wait for them.
  const loadAppBridges = async (): Promise<void> => {
    if (!postBridge || !outputBridge || !flagsModule) [postBridge, outputBridge, flagsModule] = await Promise.all([import("../postBridge.js"), import("../../lanes/prd01/outputSurface.js"), import("../../contracts/flags.js")]);
  };
  let sentMessages = "";
  const appMessages = (): WorkerFrameResult["messages"] => {
    const current = (renderer as Partial<import("./workerRenderApp.js").WorkerAppRenderer> | undefined)?.messages?.();
    const signature = current ? `${current.warnings.length}/${current.errors.length}` : "";
    if (!current || signature === sentMessages) return undefined;
    sentMessages = signature;
    return { warnings: [...current.warnings], errors: [...current.errors] };
  };
  let reportFrames = 0;
  let infoFrames = 0;
  let sentReport = "";
  const appReport = (): WorkerFrameResult["report"] => {
    if (reportFrames++ % REPORT_SAMPLE_FRAMES !== 0) return undefined;
    try {
      // The app adds these two sections to its renderer's own report.
      const { postprocess, environment } = (renderApp()?.diagnostics().renderer ?? (renderer as { readonly diagnostics: Partial<AuraRendererDiagnosticReport> }).diagnostics);
      if (!postprocess || !environment) return undefined;
      const text = JSON.stringify({ postprocess, environment });
      if (text === sentReport) return undefined;
      sentReport = text;
      return JSON.parse(text) as WorkerFrameResult["report"];
    } catch { return undefined; }
  };
  const appFrameState = (): Pick<WorkerFrameResult, "info" | "tier" | "messages" | "report"> => {
    const app = renderApp();
    // Reading the counters walks every live buffer and texture.
    const info = infoFrames++ % INFO_SAMPLE_FRAMES === 0 ? app?.info : undefined;
    const tier = app?.quality?.tier;
    // Plain copies: the renderer may expose live getters.
    const messages = appMessages();
    const report = appReport();
    return { ...(report ? { report } : {}), ...(messages ? { messages } : {}), ...(info ? { info: { ...info, render: { ...info.render }, memory: { ...info.memory } } } : {}), ...(tier ? { tier } : {}) };
  };
  const applyOutput = (): void => {
    const app = renderApp();
    if (app) { if (appOutput) (app as { setOutput?: (output: unknown) => void }).setOutput?.(appOutput); return; }
    const live = (renderer as { auraRenderer?: { setOutput?: (output: unknown) => void; outputPathActive?: boolean } } | undefined)?.auraRenderer;
    if (!appOutput || !outputBridge || !live?.setOutput || live.outputPathActive === false) return;
    live.setOutput(outputBridge.toRendererOutput(appOutput));
  };
  const applyAtmosphereCall = (call: WorkerAppCall, args: readonly unknown[]): void => {
    if (call === "atmosphere.setFog") {
      const spec = args[0];
      if (spec !== null && (typeof spec !== "object" || Array.isArray(spec))) throw new Error("app.atmosphere.setFog() expects a fog spec or null.");
      atmosphereState.fog = [...args];
    } else if (call === "atmosphere.setSky") {
      const spec = args[0];
      // `null` drops the live sky, as LiveAtmosphere.setSky does on the page; a spec replaces the previous one there too.
      if (typeof spec !== "object" || Array.isArray(spec)) throw new Error("app.atmosphere.setSky() expects a sky spec object or null.");
      atmosphereState.sky = spec as Record<string, unknown> | null;
    } else {
      if (typeof args[0] !== "number" || !Number.isFinite(args[0])) throw new Error("app.atmosphere.setWetness() expects a finite number.");
      atmosphereState.wetness = args[0];
    }
    for (const controls of liveAtmospheres) {
      (controls as unknown as Record<string, (...values: unknown[]) => void>)[call.slice("atmosphere.".length)]!(...args);
    }
  };
  const applyPostCall = (surface: WorkerPostSurface, call: WorkerAppCall, args: readonly unknown[]): void => {
    switch (call) {
      case "post.setEffect": surface.setEffect(args[0] as string, args[1] as Record<string, number | string | boolean | number[]>); break;
      case "post.setEffectEnabled": surface.setEffectEnabled(args[0] as string, args[1] as boolean); break;
      case "post.setQualityTier": surface.setQualityTier(args[0] as Parameters<WorkerPostSurface["setQualityTier"]>[0]); break;
      case "post.setPassUniform": surface.setPassUniform?.(args[0] as string, args[1] as string, args[2] as number | readonly number[]); break;
      case "post.setChain":
      case "post.addChain":
      case "post.editChain":
        chainReceiver.apply(surface, call, args);
        break;
      case "post.addPostPass": {
        const token = args[0] as number;
        postPassReleases.get(token)?.();
        postPassReleases.set(token, surface.addPostPass(args[1] as Parameters<WorkerPostSurface["addPostPass"]>[0]));
        break;
      }
      case "post.removePostPass": {
        const token = args[0] as number;
        const release = postPassReleases.get(token);
        postPassReleases.delete(token);
        release?.();
        break;
      }
    }
  };
  const applyAppCall = (call: WorkerAppCall, args: readonly unknown[]): void => {
    if (!canvas) throw new AuraWorkerError("Initialize the worker before calling app members.", "not-initialized", "recoverable");
    if (call.startsWith("atmosphere.")) { applyAtmosphereCall(call, args); return; }
    if (call.startsWith("effects.")) { effectsReplayer.apply(call, args); return; }
    if (call.startsWith("lighting.")) { applyLightingCall(call, args); return; }
    if (APP_MEMBER_CALLS.has(call)) {
      const app = renderApp() as unknown as Record<string, unknown> | undefined;
      const [owner, member] = call.startsWith("quality.") ? [app?.quality, call.slice("quality.".length)] : [app, call];
      const run = (owner as Record<string, unknown> | undefined)?.[member];
      if (typeof run !== "function") throw new AuraWorkerError(`app.${call}() is not available in this worker renderer.`, "patch-unsupported", "recoverable");
      void (run as (...values: unknown[]) => unknown).apply(owner, [...args]);
      return;
    }
    if (!postBridge || !outputBridge || !flagsModule) throw new AuraWorkerError(`app.${call}() needs the worker's post and output modules.`, "not-initialized", "recoverable");
    if (call === "setOutput") {
      const patch = args[0];
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error("app.setOutput() expects an output options object.");
      appOutput = { ...appOutput, ...(patch as Record<string, unknown>) };
      postBridge.updateAuthoredPostOutput({ canvas } as unknown as AuraApp, patch as Record<string, unknown>);
      applyOutput();
      return;
    }
    const appPost = (renderApp() as { readonly post?: WorkerPostSurface } | undefined)?.post;
    if (appPost) { postState.record(call, args); applyPostCall(appPost, call, args); return; }
    // A custom renderer has no app: one post surface per worker canvas holds its runtime overrides.
    if (!postSurface) {
      const flags = flagsModule!.qrFlagsWithAnimationMixer(flagsModule!.resolveQrFlags({ ...(renderFlags?.qualityRebuild === undefined ? {} : { options: renderFlags.qualityRebuild }), ...(renderFlags?.url === undefined ? {} : { url: renderFlags.url }) }), renderFlags?.animationMixer);
      postSurface = new postBridge.Prd03PostSurface(flags, canvas as unknown as ConstructorParameters<typeof postBridge.Prd03PostSurface>[1],
        undefined, render => {
          postFrames.add(render);
          return () => { postFrames.delete(render); };
        });
    }
    applyPostCall(postSurface, call, args);
  };
  /** The app's frame loop sizes its canvas from this, as it does from the DOM on a page. */
  const publishHostSize = (size: OffscreenCanvasSize): void => {
    if (!canvas) return;
    if (appOptions?.resize === false) { resizeOffscreenCanvas(canvas, size); return; }
    (globalThis as { devicePixelRatio?: number }).devicePixelRatio = size.pixelRatio;
    publishWorkerHostSize(canvas, size);
  };
  type SceneCommit = { verify: () => void; commit: () => void };
  /**
   * Replace the scene of a mounted app as the page does (`app.setScene`): its extensions, output, post state, quality
   * governor and device stay. A scene that fails to mount is replaced by the previous one again.
   */
  const swapAppScene = async (app: AuraApp, hydrated: ReturnType<typeof rehydrateWorkerScene>, signal: AbortSignal,
    beforeCommit?: (value: AuraSceneSnapshot, backend: AuraBackend) => Promise<SceneCommit>): Promise<void> => {
    const previous = scene!;
    let committed = false;
    const mountScene = async (value: AuraSceneSnapshot, abort: AbortSignal): Promise<void> => {
      app.setScene(value);
      const outcome = await app.readiness({ signal: abort });
      if (closing || abort.aborted || outcome.state === "cancelled") throw cancelled();
      if (outcome.state !== "ready") throw new AuraWorkerError(outcome.state === "failed" ? outcome.message : `Worker scene ${outcome.state}.`, outcome.state === "failed" ? outcome.code : "worker-renderer-failed");
    };
    try {
      await mountScene(hydrated.scene, signal);
      scene = hydrated.scene;
      const transaction = beforeCommit ? await beforeCommit(hydrated.scene, app.backend) : undefined;
      if (closing || signal.aborted) throw cancelled();
      transaction?.verify();
      transaction?.commit();
      committed = true;
      const retired = [...sceneTextures].filter((handle) => !hydrated.retained.has(handle));
      sceneTextures = new Set([...hydrated.retained, ...hydrated.created]);
      for (const handle of retired) handle.dispose();
    } catch (error) {
      if (committed) throw error;
      scene = previous;
      if (!closing) {
        try { await mountScene(previous, lifetime.signal); }
        catch (restoreError) {
          if (closing) throw cancelled();
          throw new AuraWorkerError(`Scene replacement failed and the previous scene could not be restored: ${asWorkerError(restoreError).message}`, "scene-restore-failed");
        }
      }
      throw error;
    } finally {
      if (!committed) for (const handle of hydrated.created) handle.dispose();
    }
  };
  const mount = async (next: AuraSceneSnapshot, signal: AbortSignal, beforeCommit?: (value: AuraSceneSnapshot, backend: AuraBackend) => Promise<SceneCommit>): Promise<void> => {
    if (!canvas) throw new AuraWorkerError("Initialize the worker before setting a scene.", "not-initialized");
    validateScene(next);
    if (hasWorkerBatchedStates(next)) {
      // The batched handler, geometry resolver and node seeder register on import (the page loads them with the engine entry).
      await import("../nodes/batched.js");
      next = registerWorkerBatchedStates(next);
    }
    // Rebuilt after the textures: the copy that places them would drop the identity live text and records are keyed by.
    const rebuilt = rehydrateWorkerScene(next, sceneTextures);
    let hydrated: ReturnType<typeof rehydrateWorkerScene>;
    try { hydrated = { ...rebuilt, scene: await importWorldNodes(rebuilt.scene, mapSceneNodes) }; }
    catch (error) { for (const handle of rebuilt.created) handle.dispose(); throw error; }
    // Changes arrive in message order, so the new scene's sets take over before any later patch.
    const nextUniforms = new Map(uniformSets);
    indexWorkerUniforms(hydrated.scene, nextUniforms);
    uniformSets = nextUniforms;
    modelReplayer.reset();
    sentMessages = "";
    if (closing || signal.aborted) { for (const handle of hydrated.created) handle.dispose(); throw cancelled(); }
    const target = canvas;
    const previousScene = renderer ? scene : undefined;
    const attach = async (mounted: WebGLSceneRenderer, value: AuraSceneSnapshot): Promise<void> => {
      renderer = mounted;
      scene = value;
      try {
        // A remounted renderer starts from the scene's output; replay the host's setOutput calls.
        applyOutput();
        if (mounted.onDeviceLost) subscriptions.push(mounted.onDeviceLost(() => {
          if (closing || renderer !== mounted) return;
          scheduler.pause();
          send({ type: "device", id: 0, state: "lost" });
        }));
        if (mounted.onDeviceRestored) subscriptions.push(mounted.onDeviceRestored(() => {
          if (closing || renderer !== mounted) return;
          if (mounted.deviceLost?.()) return;
          mounted.resetTemporalHistory?.("device-restored");
          send({ type: "device", id: 0, state: "restored" });
          if (runRequested && !scheduler.status().terminal) scheduler.resume();
        }));
      } catch (error) {
        // A listener subscription can fail after mounting. Retire that owner
        // before the outer replacement path attempts to restore the old scene.
        try { await disposeRenderer(); } catch { /* retain the subscription failure */ }
        throw error;
      }
    };
    const app = renderApp();
    if (app && !app.deviceLost()) {
      await swapAppScene(app, hydrated, signal, beforeCommit);
      return;
    }
    // Retain previous texture snapshots while the old renderer is retired:
    // a failed replacement may need them to rebuild its former scene. Keep
    // the existing cleanup-failure behavior without attempting a remount.
    try { await disposeRenderer(); }
    catch (error) { for (const handle of hydrated.created) handle.dispose(); throw error; }
    let committed = false;
    let attached = false;
    try {
      const mounted = await createRenderer(target, hydrated.scene, rendererOptions, signal, {
        assets: snapshotAuraAssetsOption(assetOptions),
        request: {
          signal,
          ...(assetOptions?.securityContext === undefined ? {} : { securityContext: assetOptions.securityContext })
        }
      });
      if (closing || signal.aborted) { mounted.dispose(); await mounted.whenDisposed?.(); throw cancelled(); }
      await attach(mounted, hydrated.scene);
      attached = true;
      const transaction = beforeCommit ? await beforeCommit(hydrated.scene, mounted.backend) : undefined;
      if (closing || signal.aborted) throw cancelled();
      transaction?.verify();
      // Publish in the same turn as the final verification, before any
      // promise continuation can mutate the candidate behind the snapshot.
      if (transaction) { transaction.commit(); committed = true; }
      try {
        for (const handle of sceneTextures) if (!hydrated.retained.has(handle)) handle.dispose();
      } catch (error) {
        // Some previous resources may already be retired; rollback would no
        // longer be truthful. Keep every remaining owner for strict teardown.
        sceneTextures = new Set([...sceneTextures, ...hydrated.created, ...hydrated.retained]);
        committed = true;
        throw error;
      }
      sceneTextures = new Set([...hydrated.retained, ...hydrated.created]);
      committed = true;
    } catch (error) {
      if (committed) {
        try { await disposeRenderer(); }
        catch (cleanupError) { throw new AggregateError([error, cleanupError], "Worker committed scene cleanup failed."); }
        throw error;
      }
      if (attached) {
        try { await disposeRenderer(); }
        catch (cleanupError) { throw new AggregateError([error, cleanupError], "Worker scene replacement cleanup failed."); }
      }
      if (previousScene && !closing) {
        try {
          const restored = await createRenderer(target, previousScene, rendererOptions, lifetime.signal, {
            assets: snapshotAuraAssetsOption(assetOptions),
            request: {
              signal: lifetime.signal,
              ...(assetOptions?.securityContext === undefined ? {} : { securityContext: assetOptions.securityContext })
            }
          });
          if (closing || lifetime.signal.aborted) { restored.dispose(); await restored.whenDisposed?.(); throw cancelled(); }
          await attach(restored, previousScene);
        } catch (restoreError) {
          if (closing) throw cancelled();
          throw new AuraWorkerError(`Scene replacement failed and the previous scene could not be restored: ${asWorkerError(restoreError).message}`, "scene-restore-failed");
        }
      }
      throw error;
    } finally {
      if (!committed) for (const handle of hydrated.created) handle.dispose();
    }
  };
  const remount = async (next: AuraSceneSnapshot, signal: AbortSignal, beforeCommit?: (value: AuraSceneSnapshot, backend: AuraBackend) => Promise<SceneCommit>): Promise<void> => {
    const previous = scene;
    try {
      await mount(next, signal, beforeCommit);
    } catch (error) {
      // Only downgrade a replacement failure when the old scene really still
      // owns a renderer (either preflight failed or rollback succeeded).
      if (!closing && previous && renderer && scene === previous) {
        if (signal.aborted || knownWorkerError(error)?.code === "cancelled") throw cancelled();
        const actual = asWorkerError(error);
        throw new AuraWorkerError(actual.message, actual.code, "recoverable");
      }
      throw error;
    }
  };
  const reportCurrentDeviceState = (): void => {
    const lost = renderer?.deviceLost?.();
    if (lost !== undefined && lost !== reportedDeviceLost) {
      send({ type: "device", id: 0, state: lost ? "lost" : "restored" });
    }
  };
  const classifyFrameError = (error: unknown): "recoverable" | "terminal" =>
    knownWorkerError(error)?.severity ?? (renderer?.deviceLost?.() ? "recoverable" : "terminal");
  // A page's loop is held back by the compositor when the GPU falls behind. A worker's display callback is not: its frames
  // would queue on the GPU in front of the page's own, so fewer reach the screen and input waits longer. Two unfinished
  // frames are no sign of that (finished ones go unreported while script runs); one that has waited for two refreshes is.
  // Kept per device: work of a lost or replaced one may never report back.
  let gpu: { readonly device: object; readonly submitted: Set<{ readonly at: number }> } | undefined;
  const gpuDevice = () => (renderer as { auraRenderer?: { device?: { waitForSubmittedWork?(): Promise<void> } } } | undefined)?.auraRenderer?.device;
  const trackGpuFrame = (): void => {
    const device = gpuDevice();
    const done = device?.waitForSubmittedWork?.();
    if (!device || !done) return;
    if (gpu?.device !== device) gpu = { device, submitted: new Set() };
    const { submitted } = gpu;
    const frame = { at: workerNow() };
    submitted.add(frame);
    const finished = (): void => { submitted.delete(frame); };
    done.then(finished, finished);
  };
  const gpuBehind = (): boolean => {
    if (!gpu || gpu.submitted.size < 2 || gpu.device !== gpuDevice()) return false;
    const [oldest] = gpu.submitted; // a Set keeps submission order
    const waited = workerNow() - oldest!.at;
    return waited > MAX_GPU_WAIT_MS && waited < LOST_GPU_FRAME_MS;
  };
  let displayFrame = 0;
  const pacedFrames = typeof requestAnimationFrame === "function" && typeof cancelAnimationFrame === "function" ? {
    requestFrame: (callback: (time: number) => void): number => {
      const onDisplayFrame = (time: number): void => {
        if (gpuBehind()) displayFrame = requestAnimationFrame(onDisplayFrame);
        else callback(time);
      };
      return displayFrame = requestAnimationFrame(onDisplayFrame);
    },
    cancelFrame: (): void => cancelAnimationFrame(displayFrame)
  } : {};
  const scheduler = createWorkerFrameScheduler<AuraWorkerInput>({
    ...pacedFrames,
    applyResize(size) {
      if (!canvas) throw new AuraWorkerError("Worker renderer is not initialized.", "not-initialized");
      if (renderApp()) { publishHostSize(size); return; }
      const backing = resizeOffscreenCanvas(canvas, size);
      renderer?.resize?.(backing.width, backing.height);
    },
    resetHistory: (reason) => renderer?.resetTemporalHistory?.(reason),
    classifyError: classifyFrameError,
    onError(error, severity) {
      const actual = asWorkerError(error, severity);
      // A restored scene can come back on a different backend. The host must
      // learn the active owner before accepting its next frame.
      const backend = severity === "recoverable" ? renderer?.backend : undefined;
      send({ type: "error", id: 0, message: actual.message, code: actual.code, severity, ...(backend ? { backend } : {}) });
    },
    async onFrame(frame) {
      if (!canvas || !scene || !renderer) throw new AuraWorkerError("Worker renderer is not initialized.", "not-initialized");
      if (renderer.deviceLost?.()) throw new AuraWorkerError("Renderer device is lost; wait for restoration.", "device-lost", "recoverable");
      const suspended = (): boolean => closing || (frame.source === "automatic" && (!scheduler.status().visible || !scheduler.status().running));
      // The scheduler keeps the newest snapshot. Pointer transitions instead
      // accumulate until a frame actually starts and are delivered only once.
      const batch = pointerEvents.drain();
      const keyBatch = keyEvents.drain();
      const input = frame.input && (batch.pointerEvents.length > 0 || batch.pointerEventsOverflow || keyBatch.keyEvents.length > 0 || keyBatch.keyEventsOverflow)
        ? { ...frame.input,
            ...(batch.pointerEvents.length > 0 || batch.pointerEventsOverflow ? batch : {}),
            ...(keyBatch.keyEvents.length > 0 || keyBatch.keyEventsOverflow ? keyBatch : {}) }
        : frame.input;
      const next = await options.onFrame?.({ ...frame, input }, scene);
      if (suspended()) return;
      if (next && next !== scene) {
        const previousBackend = renderer.backend;
        let proposedRevision: number | undefined;
        let replacement = next;
        if (syncLocalScenes) {
          // Reject unsupported values before retiring the current renderer.
          validateLocalSceneValues(next);
          // The worker and host must mount the same value snapshot, while
          // retained texture handles remain local to the worker.
          replacement = cloneLocalScene(next);
          preflightLocalScene(replacement);
          if (!Number.isSafeInteger(sceneSequence + 1)) throw new AuraWorkerError("Worker scene revision is exhausted.", "invalid-scene-sync");
          proposedRevision = ++sceneSequence;
        }
        try {
          await remount(replacement, lifetime.signal, proposedRevision === undefined ? undefined
            : (value, backend) => proposeLocalScene(value, proposedRevision!, backend));
        }
        catch (error) {
          if (proposedRevision !== undefined && !closing) {
            try { send({ type: "scene-abort", id: 0, revision: proposedRevision }); }
            catch (transportError) {
              try { await disposeRenderer(); }
              catch (cleanupError) { throw new AggregateError([error, transportError, cleanupError], "Worker scene synchronization and cleanup failed."); }
              throw new AggregateError([error, transportError], "Worker scene synchronization failed.");
            }
          }
          if (!closing && knownWorkerError(error)?.severity === "recoverable") reportCurrentDeviceState();
          throw error;
        }
        if (proposedRevision === undefined && renderer && renderer.backend !== previousBackend) send({ type: "backend", id: 0, backend: renderer.backend });
      }
      if (suspended()) return;
      if (!renderer) throw new AuraWorkerError("Worker renderer is not initialized.", "not-initialized");
      if (renderer.deviceLost?.()) throw new AuraWorkerError("Renderer device is lost; wait for restoration.", "device-lost", "recoverable");
      for (const render of postFrames) render();
      const drawCalls = renderer.renderAsync ? await renderer.renderAsync(frame.time) : renderer.render(frame.time);
      if (suspended()) return;
      if (renderer.deviceLost?.()) throw new AuraWorkerError("Renderer device is lost; wait for restoration.", "device-lost", "recoverable");
      const texturedMaterials = sampleTexturedMaterials(renderer);
      const modelNodes = workerRendererNodes.get(renderer);
      const reports = modelNodes && modelReplayer.report(modelNodes);
      if (reports) send({ type: "model-state", id: 0, reports });
      const viewProjection = sceneHasLabels(scene) && typeof (renderer as { viewProjection?: (t?: number) => Float32Array }).viewProjection === "function"
        ? (renderer as { viewProjection(t?: number): Float32Array }).viewProjection(frame.time)
        : undefined;
      const helperSamples = helpers.size ? Array.from(helpers.values()).filter((entry) => entry.report)
        .map(({ token, helper }) => ({ token, positions: helper.positions })) : undefined;
      lastFrame = { ...(helperSamples?.length ? { helperSamples } : {}), backend: renderer.backend, drawCalls, width: canvas.width, height: canvas.height, time: frame.time, deltaSeconds: frame.deltaSeconds, source: frame.source, presentedAt: workerNow(), ...(texturedMaterials ? { texturedMaterials } : {}), ...appFrameState(), ...(viewProjection ? { viewProjection } : {}) };
      if (frame.source === "automatic" || stepping) {
        trackGpuFrame();
        send({ type: "presented", id: 0, result: lastFrame });
      }
    }
  });
  // Steps of a page that drives its own loop. Drawn in the display callback, like automatic frames: a canvas frame made in a
  // message is shown late, and of two in one refresh only the last is seen.
  let stepDue: WorkerPageStep | undefined;
  let stepping = false;
  /** A request other than a patch or input is being handled. */
  let replacing = false;
  let stepFrame = 0;
  let stepTimer: ReturnType<typeof setTimeout> | undefined;
  const dropStepRequest = (): void => {
    clearTimeout(stepTimer);
    stepTimer = undefined;
    if (stepFrame) cancelAnimationFrame(stepFrame);
    stepFrame = 0;
  };
  /** Draws the steps that are due; a failure reaches the page through the scheduler's `onError`. */
  const drawSteps = async (): Promise<void> => {
    dropStepRequest();
    const step = stepDue;
    if (!step || stepping) return;
    stepDue = undefined;
    if (closing || !renderer || renderer.deviceLost?.()) return;
    stepping = true;
    try { await scheduler.step(step.deltaSeconds, step.time); } catch { /* reported by the scheduler */ }
    stepping = false;
    requestSteps();
  };
  const requestSteps = (): void => {
    if (!stepDue || stepping || stepFrame || stepTimer !== undefined || closing) return;
    if (typeof requestAnimationFrame !== "function" || typeof cancelAnimationFrame !== "function") { void drawSteps(); return; }
    const onDisplayFrame = (): void => {
      stepFrame = 0;
      // Not while a scene is being replaced: its renderer may be gone. The request that does it asks again.
      if (replacing) { dropStepRequest(); return; }
      if (gpuBehind()) stepFrame = requestAnimationFrame(onDisplayFrame);
      else void drawSteps();
    };
    stepFrame = requestAnimationFrame(onDisplayFrame);
    // A hidden page gets no display callbacks, and its explicit steps are still drawn.
    stepTimer = setTimeout(() => { if (replacing) dropStepRequest(); else void drawSteps(); }, HIDDEN_STEP_MS);
  };
  let stopPromise: Promise<void> | undefined;
  const stop = (): Promise<void> => {
    if (stopPromise) return stopPromise;
    let resolveStop!: () => void;
    let rejectStop!: (error: unknown) => void;
    // Install the shared promise before abort listeners can reenter stop().
    stopPromise = new Promise<void>((resolve, reject) => { resolveStop = resolve; rejectStop = reject; });
    void (async () => {
      const failures: unknown[] = [];
      if (!closing) {
        closing = true;
        dropStepRequest();
        try { endpoint.removeEventListener("message", onMessage); } catch (error) { failures.push(error); }
        try { lifetime.abort(); } catch (error) { failures.push(error); }
        for (const controller of controllers.values()) {
          try { controller.abort(); } catch (error) { failures.push(error); }
        }
      }
      try { await scheduler.dispose(); } catch (error) { failures.push(error); }
      try { await tail; } catch (error) { failures.push(error); }
      try { chainReceiver.dispose(); } catch (error) { failures.push(error); }
      try { postSurface?.dispose(); } catch (error) { failures.push(error); }
      postFrames.clear();
      postPassReleases.clear();
      try { renderSource?.dispose(); } catch (error) { failures.push(error); }
      try { await disposeRenderer(); } catch (error) { failures.push(error); }
      for (const handle of sceneTextures) { try { handle.dispose(); } catch (error) { failures.push(error); } }
      sceneTextures.clear();
      for (const handle of optionTextures) { try { handle.dispose(); } catch (error) { failures.push(error); } }
      optionTextures.clear();
      setWorkerCoarsePointer(undefined);
      if (failures.length === 1) throw failures[0];
      if (failures.length > 1) throw new AggregateError(failures, "Worker renderer shutdown failed.");
    })().then(resolveStop, rejectStop);
    return stopPromise;
  };
  const onMessage = (event: MessageEvent<WorkerRequest>): void => {
    const message = event.data;
    if (!message || typeof message !== "object" || !Number.isSafeInteger(message.id) || message.id <= lastId) {
      if (!closing) send({ type: "error", id: Number.isSafeInteger(message?.id) ? message.id : 0, message: "Worker request IDs must increase monotonically.", code: "invalid-request-id", severity: "terminal" });
      return;
    }
    lastId = message.id;
    // A mount may already be awaiting this URL. Never enqueue the reply behind it.
    if (message.type === "loading-reply") {
      loadingBridge?.receive(message);
      return;
    }
    if (message.type === "scene-ack") {
      const pending = localAck;
      if (pending?.revision === message.revision) {
        if (message.error) pending.reject(new AuraWorkerError(message.error.message, message.error.code, "recoverable"));
        else pending.resolve();
      }
      return;
    }
    if (message.type === "cancel") {
      controllers.get(message.targetId)?.abort();
      send({ type: "result", id: message.id });
      return;
    }
    if (message.type === "dispose") {
      void stop().then(() => endpoint.postMessage({ type: "result", id: message.id }), (error: unknown) => {
        const actual = asWorkerError(error);
        endpoint.postMessage({ type: "error", id: message.id, message: actual.message, code: actual.code, severity: actual.severity });
      });
      return;
    }
    if (closing) return;
    if (controllers.size >= MAX_PENDING_REQUESTS) {
      send({ type: "error", id: message.id, message: "Worker request queue is full.", code: "queue-full", severity: "recoverable" });
      return;
    }
    const controller = new AbortController();
    controllers.set(message.id, controller);
    const operation = tail.then(async () => {
      if (closing || controller.signal.aborted) throw cancelled();
      let result: WorkerFrameResult | undefined;
      let screenshot: AuraWorkerScreenshotPayload | undefined;
      replacing = message.type !== "patch" && message.type !== "input";
      switch (message.type) {
        case "init":
          if (canvas) throw new AuraWorkerError("Canvas ownership was already initialized.", "already-initialized");
          // Direct protocol users do not pass through the host-side preflight.
          assetOptions = snapshotAuraAssetsOption(message.assets);
          renderFlags = message.flags;
          canvas = message.canvas; rendererOptions = message.renderer; runRequested = message.autoStart;
          syncLocalScenes = message.syncLocalScenes === true;
          assetEvents = message.assetEvents === true || message.loading === true;
          if (message.loading) loadingBridge = workerLoading(send, lifetime.signal);
          setWorkerCoarsePointer(message.coarsePointer === true);
          installWorkerRendererGlobals(message.globals);
          if (message.pageUrl !== undefined) installWorkerPageLocation(message.pageUrl);
          {
            // Textures of the options (an output LUT) live as long as the worker.
            const hydrated = rehydrateWorkerScene({ renderer: message.renderer, app: message.app } as unknown as AuraSceneSnapshot, new Set());
            optionTextures = hydrated.created;
            ({ renderer: rendererOptions, app: appOptions } = hydrated.scene as unknown as { renderer?: AuraCreateAppRendererOptions; app?: WorkerAppOptions });
          }
          resizeOffscreenCanvas(canvas, message.size);
          publishHostSize(message.size);
          await mount(message.scene, controller.signal);
          sceneRevision = sceneSequence = 1;
          if (runRequested) scheduler.start();
          break;
        case "scene": {
          const wasRunning = scheduler.status().running;
          let canResume = true;
          scheduler.pause();
          try {
            await scheduler.whenIdle();
            // Cancellation can arrive while an already-submitted frame drains.
            // Do not retire the current renderer if replacement never began.
            if (closing || controller.signal.aborted) throw cancelled();
            if (syncLocalScenes && !Number.isSafeInteger(sceneSequence + 1)) throw new AuraWorkerError("Worker scene revision is exhausted.", "invalid-scene-sync");
            await remount(message.scene, controller.signal);
            if (syncLocalScenes) sceneRevision = ++sceneSequence;
          }
          catch (error) {
            const actual = knownWorkerError(error);
            canResume = actual?.severity === "recoverable" && !!renderer;
            if (canResume && actual?.code !== "cancelled") {
              // The replacement error may itself say "device-lost" even if
              // the restored owner is healthy. Report its actual state as a
              // device event rather than inferring it from that error code.
              reportCurrentDeviceState();
            }
            throw error;
          }
          finally { if (canResume && wasRunning && runRequested && !closing && renderer && !renderer.deviceLost?.() && !scheduler.status().terminal) scheduler.resume(); }
          break;
        }
        case "patch":
          // Serialize with automatic frames so a batch never lands inside an
          // asynchronous submission; the next frame sees all of it.
          if (Array.isArray(message.ops) && message.ops.some((op) => op && typeof op === "object" && "app" in op)) await loadAppBridges();
          const live = Array.isArray(message.ops) && message.ops.some(op => op?.structural === "add" && op.node?.userData?.auraLiveHelper)
            ? await import("../nodes/liveHelpers.js") : undefined;
          if (!replayRecordCall && Array.isArray(message.ops) && message.ops.some((op) => op && typeof op === "object" && "record" in op)) replayRecordCall = await loadWorldRecordHandles();
          await scheduler.runExclusive(async () => {
            const current = renderer;
            const nodes = current ? workerRendererNodes.get(current) ?? (current as { runtimeNodes?: AuraRuntimeNodeRegistry }).runtimeNodes : undefined;
            // 5.4: textures in call arguments (setMaterial) arrive as snapshots or ids of textures the worker holds.
            const list = Array.isArray(message.ops) ? message.ops : [];
            const isAppOp = (op: WorkerNodePatchOp): boolean => Boolean(op) && typeof op === "object" && "app" in op;
            const own = list.filter((op) => !isAppOp(op) && !isFlatOp(op));
            const holds = workerPatchHolds(own);
            const scoped = holds.textures ? hydrateWorkerPatchArgs(own, sceneTextures) : { args: own, created: NO_TEXTURES };
            if (scoped.created.size) sceneTextures = new Set([...sceneTextures, ...scoped.created]);
            // Textures of app calls (an output LUT) stay when the scene is replaced.
            const global = hydrateWorkerPatchArgs(list.filter(isAppOp), optionTextures);
            if (global.created.size) optionTextures = new Set([...optionTextures, ...global.created]);
            let scopedAt = 0;
            let globalAt = 0;
            const ops = Array.isArray(message.ops) ? await importAddedNodes(list.map((op) => isFlatOp(op) ? op : isAppOp(op) ? global.args[globalAt++]! : scoped.args[scopedAt++]!)) : message.ops;
            if (holds.uniforms) indexWorkerUniforms(ops.filter((op) => !isFlatOp(op)), uniformSets);
            batchSceneChanges(nodes, () => applyWorkerNodePatch(nodes, scene, ops, (id) => findWorkerCanvasTexture(sceneTextures, id), applyAppCall, (registry, op) => {
              if (op.structural === "clear") releaseHelpers();
              if (op.structural === "remove") {
                const entry = helpers.get(op.id);
                if (!entry) return false;
                entry.helper.dispose();
                helpers.delete(op.id);
                return true;
              }
              if (!live || op.structural !== "add" || op.node.kind !== "line") return false;
              const spec = op.node.userData?.auraLiveHelper as { token: string; target?: string } | undefined;
              if (!spec) return false;
              const helper = live.mountWorkerHelper(registry, op.node);
              helpers.set(helper.id, { token: spec.token, report: !!spec.target, helper });
              return true;
            }, (op) => {
              if ("model" in op) modelReplayer.apply(nodes!, op, appCalls);
              else if ("renderSource" in op) (renderSource ??= createWorkerRenderSource(canvas!, reportSourceError)).apply(op.renderSource);
              else if ("uniforms" in op) applyWorkerUniforms(uniformSets, op.uniforms, op.values);
              else if ("record" in op) replayRecordCall!(op.record, op.call, op.args);
              else {
                const live = renderApp()?.scene as { camera?: AuraSceneSnapshot["camera"] } | undefined;
                if (!live?.camera) return false;
                // The compiled scene holds this camera object, so the page's spec is written into it.
                const target = live.camera as unknown as Record<string, unknown>;
                const next = op.camera as unknown as Record<string, unknown>;
                for (const key of Object.keys(target)) if (!(key in next)) delete target[key];
                Object.assign(target, next);
              }
              return true;
            }));
          });
          break;
        case "input": {
          const { pointerEvents: events, pointerEventsOverflow, keyEvents: keySamples, keyEventsOverflow, ...snapshot } = message.input;
          scheduler.setInput(snapshot);
          pointerEvents.append(events ?? [], pointerEventsOverflow);
          keyEvents.append(keySamples ?? [], keyEventsOverflow);
          break;
        }
        case "resize":
          // Validate before storing a hidden resize; otherwise an invalid
          // request is acknowledged and only fails terminally at the next
          // manual frame or visibility resume, replacing a valid pending size.
          try { workerCanvasBackingSize(message.size); }
          catch (error) { throw new AuraWorkerError(asWorkerError(error).message, "invalid-resize", "recoverable"); }
          await scheduler.resize(message.size);
          break;
        case "visibility": scheduler.setVisible(message.visible); break;
        case "pause":
          runRequested = false;
          scheduler.pause();
          await scheduler.whenIdle();
          break;
        case "resume":
          if (!renderer) throw new AuraWorkerError("Worker renderer is not initialized.", "not-initialized");
          runRequested = true;
          if (!renderer.deviceLost?.()) scheduler.resume();
          break;
        case "screenshot":
          screenshot = await scheduler.runExclusive(async () => {
            if (!canvas || !renderer) throw new AuraWorkerError("Worker renderer is not initialized.", "not-initialized");
            if (renderer.deviceLost?.()) throw new AuraWorkerError("Renderer device is lost; wait for restoration.", "device-lost", "recoverable");
            if (typeof canvas.convertToBlob !== "function") throw new AuraWorkerError("OffscreenCanvas PNG capture is unavailable.", "screenshot-unavailable", "recoverable");
            const time = lastFrame?.time ?? 0;
            for (const render of postFrames) render();
            const drawCalls = renderer.renderAsync ? await renderer.renderAsync(time) : renderer.render(time);
            if (closing || controller.signal.aborted) throw cancelled();
            if (renderer.deviceLost?.()) throw new AuraWorkerError("Renderer device was lost while capturing.", "device-lost", "recoverable");
            const width = canvas.width;
            const height = canvas.height;
            send({ type: "capture-presented", id: 0, result: { backend: renderer.backend, drawCalls, width, height, time } });
            let blob: Blob;
            try { blob = await canvas.convertToBlob({ type: "image/png" }); }
            catch { throw new AuraWorkerError("OffscreenCanvas PNG capture failed.", "screenshot-failed", "recoverable"); }
            if (closing || controller.signal.aborted) throw cancelled();
            if (renderer.deviceLost?.()) throw new AuraWorkerError("Renderer device was lost while capturing.", "device-lost", "recoverable");
            if (!blob || blob.type !== "image/png") throw new AuraWorkerError("OffscreenCanvas did not return PNG data.", "screenshot-failed", "recoverable");
            return { blob, width, height };
          });
          break;
        case "recover": {
          if (!scene) throw new AuraWorkerError("Worker renderer is not initialized.", "not-initialized");
          const wasRunning = scheduler.status().running;
          scheduler.pause();
          await scheduler.whenIdle();
          if (closing || controller.signal.aborted) {
            // Recovery has not started; keep the old device and restore only
            // the scheduler state that this request actually paused.
            if (wasRunning && !closing && renderer && !scheduler.status().terminal) scheduler.resume();
            throw cancelled();
          }
          try {
            await remount(scene, controller.signal);
          } catch (error) {
            // mount restores the previous scene after a failed replacement. A
            // usable restored owner can keep running and retry recovery later.
            const restored = renderer as WebGLSceneRenderer | undefined;
            if (restored && !closing && knownWorkerError(error)?.severity === "recoverable") {
              if (!restored.deviceLost?.()) {
                restored.resetTemporalHistory?.("device-restored");
                send({ type: "device", id: 0, state: "restored" });
                if (runRequested && !scheduler.status().terminal) scheduler.resume();
              }
            }
            throw error;
          }
          if ((renderer as WebGLSceneRenderer | undefined)?.deviceLost?.()) throw new AuraWorkerError("Renderer device is still lost after recovery.", "device-lost", "recoverable");
          (renderer as WebGLSceneRenderer | undefined)?.resetTemporalHistory?.("device-restored");
          if (runRequested && !closing && !scheduler.status().terminal) scheduler.resume();
          send({ type: "device", id: 0, state: "restored" });
          break;
        }
        case "frame":
          if (!Number.isFinite(message.deltaSeconds) || message.deltaSeconds < 0 || (message.time !== undefined && !Number.isFinite(message.time))) {
            throw new AuraWorkerError("Manual frame delta and time must be finite, with a nonnegative delta.", "invalid-frame", "recoverable");
          }
          // Steps posted before this one are drawn first, in order.
          while (stepping) await scheduler.whenIdle();
          await drawSteps();
          await scheduler.step(message.deltaSeconds, message.time); result = lastFrame; break;
        default: throw new AuraWorkerError("Unknown worker renderer message.", "unknown-message");
      }
      if (controller.signal.aborted || closing) throw cancelled();
      const backend = message.type === "init" || message.type === "scene" || message.type === "recover"
        ? (renderer as WebGLSceneRenderer | undefined)?.backend : undefined;
      send({ type: "result", id: message.id, result, ...(screenshot ? { screenshot } : {}), ...(backend ? { backend } : {}),
        ...(syncLocalScenes && message.type === "init" ? { syncLocalScenes: true as const } : {}),
        ...(syncLocalScenes && (message.type === "init" || message.type === "scene") ? { sceneRevision } : {}) });
    }).catch((error: unknown) => {
      const actual = asWorkerError(error, classifyFrameError(error));
      const backend = actual.severity === "recoverable" && (message.type === "scene" || message.type === "recover")
        ? (renderer as WebGLSceneRenderer | undefined)?.backend : undefined;
      send({ type: "error", id: message.id, message: actual.message, code: actual.code, severity: actual.severity, ...(backend ? { backend } : {}) });
    }).finally(() => {
      controllers.delete(message.id);
      replacing = false;
      if (message.type === "patch" && message.step) stepDue = { deltaSeconds: (stepDue?.deltaSeconds ?? 0) + message.step.deltaSeconds, time: message.step.time };
      requestSteps();
    });
    tail = operation;
  };
  endpoint.addEventListener("message", onMessage);
  return stop;
}

/** Runtime node registry of each default-mounted worker renderer (K1 patch target). */
const workerRendererNodes = new WeakMap<object, AuraRuntimeNodeRegistry>();

function cancelled(): AuraWorkerError { return new AuraWorkerError("Worker request cancelled.", "cancelled", "recoverable"); }
function knownWorkerError(error: unknown): AuraWorkerError | undefined {
  try {
    if (!(error instanceof AuraWorkerError)) return undefined;
    const { message, code, severity } = error;
    if (typeof message !== "string" || typeof code !== "string" || (severity !== "recoverable" && severity !== "terminal")) return undefined;
    return new AuraWorkerError(message, code, severity);
  } catch {
    return undefined;
  }
}
function asWorkerError(error: unknown, severity: "recoverable" | "terminal" = "terminal"): AuraWorkerError {
  const known = knownWorkerError(error);
  if (known) return known;
  try {
    if (error instanceof Error && typeof error.message === "string") return new AuraWorkerError(error.message, "worker-render", severity);
  } catch { /* Fall back to bounded formatting for hostile thrown values. */ }
  return new AuraWorkerError(formatDiagnosticError(error), "worker-render", severity);
}
function validateScene(scene: AuraSceneSnapshot): void {
  if (!scene || scene.schema !== "aura3d-scene-snapshot/1.0" || !Array.isArray(scene.nodes)) throw new AuraWorkerError("Worker scene must be an Aura3D scene snapshot.", "invalid-scene");
}

function sceneHasLabels(scene: AuraSceneSnapshot | undefined): boolean {
  if (!scene || !Array.isArray(scene.nodes)) return false;
  const stack = [...scene.nodes];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (node.kind === "label") return true;
    if (node.kind === "group" && Array.isArray(node.children)) stack.push(...node.children);
  }
  return false;
}

/** Root diagnostics flatten group nodes and cannot safely traverse cyclic groups. */
export function validateWorkerSceneGroups(scene: AuraSceneSnapshot): void {
  const active = new Set<object>();
  const complete = new Set<object>();
  const pending: { node: unknown; leave: boolean }[] = Array.from(scene.nodes, (node) => ({ node, leave: false }));
  while (pending.length) {
    const { node, leave } = pending.pop()!;
    if (!node || typeof node !== "object") throw new AuraWorkerError("Worker scene contains an invalid node.", "invalid-scene", "recoverable");
    if (leave) { active.delete(node); complete.add(node); continue; }
    if ((node as { kind?: unknown }).kind !== "group" || complete.has(node)) continue;
    if (active.has(node)) throw new AuraWorkerError("Worker scene groups cannot contain cycles.", "invalid-scene", "recoverable");
    const children = (node as { children?: unknown }).children;
    if (!Array.isArray(children)) throw new AuraWorkerError("Worker scene group children must be an array.", "invalid-scene", "recoverable");
    active.add(node);
    pending.push({ node, leave: true });
    for (const child of children) pending.push({ node: child, leave: false });
  }
}

function maskTransferables(value: unknown, transfer: readonly Transferable[]): unknown {
  const transferSet = new Set<unknown>(transfer);
  const seen = new Map<object, unknown>();
  const copy = (current: unknown): unknown => {
    if (!current || typeof current !== "object") return current;
    if (seen.has(current)) return seen.get(current);
    if (transferSet.has(current)) { const placeholder = {}; seen.set(current, placeholder); return placeholder; }
    if (Array.isArray(current)) {
      const result: unknown[] = new Array(current.length);
      seen.set(current, result);
      for (const key of Object.keys(current)) (result as unknown as Record<string, unknown>)[key] = copy((current as unknown as Record<string, unknown>)[key]);
      return result;
    }
    if (current instanceof Map) {
      const result = new Map<unknown, unknown>(); seen.set(current, result);
      for (const [key, item] of current) result.set(copy(key), copy(item));
      return result;
    }
    if (current instanceof Set) {
      const result = new Set<unknown>(); seen.set(current, result);
      for (const item of current) result.add(copy(item));
      return result;
    }
    // Keep built-ins intact so structuredClone applies its own checks to them.
    if (Object.prototype.toString.call(current) !== "[object Object]") return current;
    const result: Record<string, unknown> = Object.create(null);
    seen.set(current, result);
    for (const key of Object.keys(current)) result[key] = copy((current as Record<string, unknown>)[key]);
    return result;
  };
  return copy(value);
}
const WORKER_TEXTURE_KIND = "aura-worker-cpu-texture/2";
const LEGACY_WORKER_TEXTURE_KIND = "aura-worker-rgba8-texture/1";
/**
 * 5.4: renderer switches a page sets on `globalThis` before creating its app (`__A3D_SHADOW_FIT__ = "current"`, read by the
 * shadow fit; `__A3D_DENSE_SHADOWS__`, `__A3D_SHADOW_TAPS__`, ...). The worker realm has its own global object, so the host
 * copies every `__A3D_*__` own property holding a string, finite number or boolean.
 */
const WORKER_RENDERER_GLOBAL = /^__A3D_[A-Z0-9_]+__$/;
export function collectWorkerRendererGlobals(source: object = globalThis): Record<string, string | number | boolean> | undefined {
  let globals: Record<string, string | number | boolean> | undefined;
  for (const key of Object.getOwnPropertyNames(source)) {
    if (!WORKER_RENDERER_GLOBAL.test(key)) continue;
    let value: unknown;
    try { value = (source as Record<string, unknown>)[key]; } catch { continue; }
    if (typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) (globals ??= {})[key] = value;
  }
  return globals;
}

/** Worker side of {@link collectWorkerRendererGlobals}; a switch the worker already defines is left alone. */
export function installWorkerRendererGlobals(globals: unknown, target: object = globalThis): void {
  if (!globals || typeof globals !== "object") return;
  for (const [key, value] of Object.entries(globals as Record<string, unknown>)) {
    if (!WORKER_RENDERER_GLOBAL.test(key) || Object.hasOwn(target, key)) continue;
    if (typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) (target as Record<string, unknown>)[key] = value;
  }
}

/**
 * The renderer reads page switches from `location.search` (`?diag=1`, quality and render-path flags) and resolves relative
 * asset URLs against `location.href`. In a worker those name the worker script, so the page's URL replaces them.
 */
export function installWorkerPageLocation(pageUrl: unknown, target: object = globalThis): void {
  if (typeof pageUrl !== "string") return;
  let url: URL;
  try { url = new URL(pageUrl); } catch { return; }
  const { href, origin, protocol, host, hostname, port, pathname, search, hash } = url;
  try {
    Object.defineProperty(target, "location", { configurable: true, value: Object.freeze({ href, origin, protocol, host, hostname, port, pathname, search, hash, toString: () => href }) });
  } catch { /* a realm with a fixed location keeps it */ }
}

/** 5.5.1: the presentation clock reported with each frame (`WorkerFrameResult.presentedAt`). */
const workerNow = (): number => (typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now());

/** App calls that go straight to the member of the worker's app. */
const APP_MEMBER_CALLS: ReadonlySet<string> = new Set(["setPerformanceQuality", "setOutputOverlay", "setPixelRatio", "setClearColor", "cutCamera", "quality.set", "quality.lock", "quality.unlock", "quality.forceRenderScale"]);
/** Presented frames between reads of the worker renderer's textured-material status. */
const TEXTURED_SAMPLE_FRAMES = 15;
const REPORT_SAMPLE_FRAMES = 60;
const INFO_SAMPLE_FRAMES = 15;
/** A page's step is drawn after this long even when the browser runs no display callback. */
const HIDDEN_STEP_MS = 100;
/** How long the GPU may take to finish a frame before the next is held back while a newer one also waits. */
const MAX_GPU_WAIT_MS = 34;
/** A frame unfinished for this long is taken as never reported, so that it cannot stop the drawing. */
const LOST_GPU_FRAME_MS = 1000;
type WorkerPostSurface = import("../postBridge.js").Prd03PostSurface;
/** Per texture (every mip level counted). */
const MAX_WORKER_TEXTURE_BYTES = 16 * 1024 * 1024;
/**
 * 5.4: per scene, all textures together. Games that paint their surfaces into canvases send every one of them
 * (Gridlock Courier: 34 canvas textures, about 104 MiB).
 */
const MAX_WORKER_SCENE_TEXTURE_BYTES = 256 * 1024 * 1024;
const MAX_WORKER_TEXTURE_COUNT = 128;
/** Snapshot bytes held by unsettled scene requests: at least this, and at least two copies of the initial scene. */
const MAX_IN_FLIGHT_WORKER_TEXTURE_BYTES = 32 * 1024 * 1024;
type WorkerTextureFormat = "rgba8" | "rgba16f" | "rgba32f" | "r32f";
type WorkerTextureMip = { readonly width: number; readonly height: number; readonly data: TexturePixelData };
type WorkerTextureSnapshot = {
  readonly kind: typeof WORKER_TEXTURE_KIND;
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly format: WorkerTextureFormat;
  /** Preserve both the allocated level count and flat versus supplied-mip upload path. */
  readonly levels: readonly (WorkerTextureMip | null)[];
  readonly suppliedMipCount: number;
  readonly colorSpace: "linear" | "srgb";
  /** Raw pixels retain their source encoding even when GPU storage is linear. */
  readonly transfer?: "linear" | "srgb";
  readonly primaries?: "srgb" | "display-p3";
  readonly colorRole?: "color" | "data";
  readonly flipY: boolean;
  readonly generateMipmaps: boolean;
  readonly dynamic: boolean;
  readonly usage: readonly ("sampled" | "copy-src" | "copy-dst")[];
  readonly wrapS: AuraTextureRef["wrapS"];
  readonly wrapT: AuraTextureRef["wrapT"];
  readonly repeat: readonly [number, number];
  readonly offset: readonly [number, number];
  readonly center: readonly [number, number];
  readonly rotation: number;
  readonly anisotropy: number;
  readonly minFilter: AuraTextureRef["minFilter"];
  readonly magFilter: AuraTextureRef["magFilter"];
  /**
   * The host texture is a live 2D image source (`texture.canvas`, an image or
   * a bitmap). Level 0 carries its pixels read back on the host; the worker
   * rebuilds a source texture on an OffscreenCanvas, so upload flipY, mips and
   * colour handling match the host, and later host repaints arrive as
   * `texture` patch ops.
   */
  readonly canvasSource?: true;
};

function unsupportedWorkerTexture(detail?: string): AuraWorkerError {
  return new AuraWorkerError(`Live texture handles cannot cross worker realms unless they have bounded CPU-backed 2D color pixels. Use a typed texture asset or create the handle in the worker.${detail ? ` (${detail})` : ""}`, "unsupported-worker-resource", "recoverable");
}

/** A live 2D image source whose pixels the host can read back (canvas, image, bitmap); never a video. */
export function isWorkerReadableImageTexture(texture: Texture): boolean {
  const source = texture.source as unknown as Record<string, unknown> | null;
  if (!source || typeof source !== "object" || texture.dimension !== "2d" || texture.format !== "rgba8") return false;
  if ("currentTime" in source || "videoWidth" in source) return false;
  return texture.mipLevels.length === 0 && texture.mipLevelCount === 1
    && !texture.usage.includes("storage") && !texture.usage.includes("render-attachment")
    && texture.usage.includes("sampled") && texture.usage.includes("copy-dst");
}

let readbackCanvas: { canvas: OffscreenCanvas | HTMLCanvasElement; context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D } | undefined;
/**
 * Read a live image source's current pixels (unpremultiplied RGBA8, top row
 * first). Drawn into a private 2D canvas so the source's own context type is
 * never touched. Undefined when the source cannot be read (tainted, sized
 * differently from its texture, or no 2D canvas in this realm).
 */
export function readWorkerImageTexturePixels(texture: Texture): Uint8ClampedArray | undefined {
  const source = texture.source as unknown as CanvasImageSource & { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number; displayWidth?: number; displayHeight?: number };
  const { width, height } = texture;
  // Intrinsic size, in the order the uploaders read it (an <img> laid out by CSS reports its layout box as width/height).
  const sourceWidth = source.naturalWidth ?? source.displayWidth ?? source.width;
  const sourceHeight = source.naturalHeight ?? source.displayHeight ?? source.height;
  if ((typeof sourceWidth === "number" && sourceWidth !== width) || (typeof sourceHeight === "number" && sourceHeight !== height)) return undefined;
  try {
    if (!readbackCanvas) {
      const canvas = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(width, height)
        : typeof document !== "undefined" ? Object.assign(document.createElement("canvas"), { width, height }) : undefined;
      const context = canvas?.getContext("2d", { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null | undefined;
      if (!canvas || !context) return undefined;
      readbackCanvas = { canvas, context };
    }
    const { canvas, context } = readbackCanvas;
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    context.globalCompositeOperation = "copy";
    context.drawImage(source, 0, 0);
    const pixels = context.getImageData(0, 0, width, height).data;
    return pixels.length === width * height * 4 ? pixels : undefined;
  } catch {
    return undefined;
  }
}

/** Copy the underlying bytes, never numerically convert floating-point samples. */
function copyWorkerPixels(data: TexturePixelData): TexturePixelData {
  const bytes = Uint8Array.from(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  if (data instanceof Uint8ClampedArray) return new Uint8ClampedArray(bytes.buffer);
  if (data instanceof Uint16Array) return new Uint16Array(bytes.buffer);
  if (data instanceof Float32Array) return new Float32Array(bytes.buffer);
  return bytes;
}

/** Copy scene containers while preserving cycles, aliases, built-ins and explicit transferables. */
function mapWorkerScene<T>(value: T, replace: (value: object) => unknown | undefined, transfer: ReadonlySet<unknown> = new Set(),
  /** Another object to copy the members from, for values that need a member dropped or added. */
  adapt?: (value: object) => object): T {
  const seen = new Map<object, unknown>();
  const copy = (current: unknown): unknown => {
    if (!current || typeof current !== "object") return current;
    if (seen.has(current)) return seen.get(current);
    const replacement = replace(current);
    if (replacement !== undefined) { seen.set(current, replacement); return replacement; }
    if (transfer.has(current) || ArrayBuffer.isView(current) || current instanceof ArrayBuffer) return current;
    if (Array.isArray(current)) {
      const result: unknown[] = new Array(current.length);
      seen.set(current, result);
      for (const key of Object.keys(current)) Object.defineProperty(result, key, { value: copy((current as unknown as Record<string, unknown>)[key]), enumerable: true, writable: true, configurable: true });
      return result;
    }
    if (current instanceof Map) {
      const result = new Map<unknown, unknown>(); seen.set(current, result);
      for (const [key, item] of current) result.set(copy(key), copy(item));
      return result;
    }
    if (current instanceof Set) {
      const result = new Set<unknown>(); seen.set(current, result);
      for (const item of current) result.add(copy(item));
      return result;
    }
    if (Object.prototype.toString.call(current) !== "[object Object]") return current;
    const result: Record<string, unknown> = {};
    seen.set(current, result);
    const members = adapt?.(current) ?? current;
    for (const key of Object.keys(members)) Object.defineProperty(result, key, { value: copy((members as Record<string, unknown>)[key]), enumerable: true, writable: true, configurable: true });
    return result;
  };
  return copy(value) as T;
}

/** Key of the batched-state copy a host attaches to `batched` nodes (`instances.mesh`, `batched.mesh`). */
const WORKER_BATCHED_STATE_KEY = "workerBatchedState";

/** Applies `visit` to every scene node (group children included), copying only the paths it changes. */
function mapSceneNodes(scene: AuraSceneSnapshot, visit: (node: AuraSceneSnapshot["nodes"][number]) => AuraSceneSnapshot["nodes"][number]): AuraSceneSnapshot {
  const walk = (nodes: AuraSceneSnapshot["nodes"]): AuraSceneSnapshot["nodes"] => {
    let changed = false;
    const next = nodes.map((node) => {
      let result = visit(node);
      const children = (result as { readonly children?: AuraSceneSnapshot["nodes"] }).children;
      if (result.kind === "group" && Array.isArray(children)) {
        const mapped = walk(children);
        if (mapped !== children) result = { ...result, children: mapped } as typeof result;
      }
      if (result !== node) changed = true;
      return result;
    });
    return changed ? next : nodes;
  };
  const nodes = Array.isArray(scene?.nodes) ? walk(scene.nodes) : scene?.nodes;
  return nodes === scene?.nodes ? scene : { ...scene, nodes };
}

/**
 * 5.4: a `batched` node built by `instances.mesh` / `batched.mesh` names a host-side state (geometry pool, matrices,
 * colours) by `batchedId`; the worker has no such state. Attach a plain-data copy so the worker rebuilds it.
 */
function withWorkerBatchedStates(scene: AuraSceneSnapshot): AuraSceneSnapshot {
  return mapSceneNodes(scene, (node) => {
    if (node.kind !== "batched" || (node as unknown as Record<string, unknown>)[WORKER_BATCHED_STATE_KEY] !== undefined) return node;
    const state = batchedStateFor((node as { readonly batchedId?: string }).batchedId ?? (node as { readonly runtime?: { readonly id?: string } }).runtime?.id);
    if (!state) return node;
    const snapshot = state.toWorkerSnapshot();
    if (!snapshot) throw new AuraWorkerError("A batched node with live Geometry inputs cannot be copied to a render worker.", "worker-unsupported");
    return { ...node, [WORKER_BATCHED_STATE_KEY]: snapshot } as typeof node;
  });
}

/** Worker side of {@link withWorkerBatchedStates}: register the copied states (replacing older ones) and strip the copies. */
function registerWorkerBatchedStates(scene: AuraSceneSnapshot): AuraSceneSnapshot {
  return mapSceneNodes(scene, (node) => {
    const snapshot = (node as unknown as Record<string, unknown>)[WORKER_BATCHED_STATE_KEY] as BatchedMeshStateSnapshot | undefined;
    if (node.kind !== "batched" || snapshot?.kind !== "aura-worker-batched-state") return node;
    const previous = batchedStateFor(snapshot.id);
    registerBatchedState(BatchedMeshState.fromWorkerSnapshot(snapshot));
    previous?.dispose();
    const { [WORKER_BATCHED_STATE_KEY]: _copy, ...rest } = node as unknown as Record<string, unknown>;
    return rest as unknown as typeof node;
  });
}

/** True when a scene carries batched-state copies (the worker then loads the batched handler before compiling). */
function hasWorkerBatchedStates(scene: AuraSceneSnapshot): boolean {
  let found = false;
  mapSceneNodes(scene, (node) => { if ((node as unknown as Record<string, unknown>)[WORKER_BATCHED_STATE_KEY] !== undefined) found = true; return node; });
  return found;
}

/**
 * A custom material built by a VFX preset carries its page-side controls (`hit`, `update`, `effect`) next to the shader spec;
 * the shader reads only the uniforms, whose set is tagged so that later page writes can be sent (workerSceneData.ts).
 */
function portableMaterial(value: object): object {
  const material = value as { readonly custom?: unknown; readonly uniforms?: unknown; readonly effect?: unknown };
  if (material.custom && typeof material.custom === "object" && Object.values(value).some((member) => typeof member === "function")) {
    return Object.fromEntries(Object.entries(value).filter(([key, member]) => typeof member !== "function" && key !== "effect"));
  }
  if (material.uniforms && typeof material.uniforms === "object" && !Array.isArray(material.uniforms) && ("glsl" in value || "wgsl" in value)) {
    return { ...value, [WORKER_UNIFORMS_KEY]: workerUniformTag(material.uniforms) };
  }
  return value;
}

/** Page side: everything of a scene that lives outside the snapshot joins it. */
const portableScene = (scene: AuraSceneSnapshot): AuraSceneSnapshot => exportWorldNodes(withWorkerBatchedStates(scene), mapSceneNodes);

/** Page side: a node for `nodes.add()`, made portable like the nodes of a scene. */
export function portableNode(node: AuraSceneSnapshot["nodes"][number]): AuraSceneSnapshot["nodes"][number] {
  const { nodes, ...outside } = portableScene({ nodes: [node] } as unknown as AuraSceneSnapshot);
  return Object.keys(outside).length ? { ...nodes[0]!, [NODE_SCENE_DATA_KEY]: outside } as unknown as typeof node : nodes[0]!;
}

/** Worker side of {@link portableNode}. */
const isFlat = (value: unknown): boolean => value === null || typeof value !== "object" || ArrayBuffer.isView(value)
  || (Array.isArray(value) && value.every((item) => item === null || typeof item !== "object"));
/** A node write of numbers, strings and number arrays (transforms, visibility), which holds no texture, material or node. */
function isFlatOp(op: WorkerNodePatchOp): boolean {
  if (!op || typeof op !== "object" || !("id" in op) || typeof op.id !== "string") return false;
  if ("set" in op) return isFlat(op.value);
  if (!("call" in op) || !Array.isArray(op.args)) return false;
  return op.args.every((arg) => isFlat(arg) || (!Array.isArray(arg) && !("kind" in (arg as object)) && Object.getPrototypeOf(arg) === Object.prototype && Object.values(arg as object).every(isFlat)));
}

const NO_TEXTURES: ReadonlySet<TextureHandle> = new Set();
/**
 * Whether patch arguments hold a texture to resolve or a uniform set to index. Most hold neither: a crowd's instance list is
 * thousands of small objects per frame, so they are only read here, never copied. A value too deep or too large to settle
 * quickly counts as holding both.
 */
export function workerPatchHolds(ops: readonly unknown[]): { readonly textures: boolean; readonly uniforms: boolean } {
  let textures = false;
  let uniforms = false;
  let budget = 1_000_000;
  const read = (value: object, depth: number): void => {
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return;
    if (depth > 32 || (budget -= 1) < 0 || value instanceof Map || value instanceof Set) { textures = uniforms = true; return; }
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length && !(textures && uniforms); i += 1) {
        const item = value[i] as unknown;
        if (item !== null && typeof item === "object") read(item, depth + 1);
      }
      return;
    }
    const kind = (value as { kind?: unknown }).kind;
    if (kind === WORKER_TEXTURE_KIND || kind === WORKER_TEXTURE_ID_KIND) textures = true;
    if (WORKER_UNIFORMS_KEY in value) uniforms = true;
    for (const key in value) {
      if (textures && uniforms) return;
      const item = (value as Record<string, unknown>)[key];
      if (item !== null && typeof item === "object") read(item, depth + 1);
    }
  };
  read(ops, 0);
  return { textures, uniforms };
}

async function importAddedNodes(ops: readonly WorkerNodePatchOp[]): Promise<readonly WorkerNodePatchOp[]> {
  if (!ops.some((op) => op && typeof op === "object" && "structural" in op && op.structural === "add")) return ops;
  await import("../nodes/batched.js");
  return Promise.all(ops.map(async (op) => {
    if (!op || typeof op !== "object" || !("structural" in op) || op.structural !== "add") return op;
    const { [NODE_SCENE_DATA_KEY]: outside, ...node } = op.node as unknown as Record<string, unknown>;
    const imported = await importWorldNodes(registerWorkerBatchedStates({ ...(outside as object | undefined), nodes: [node] } as unknown as AuraSceneSnapshot), mapSceneNodes);
    return { ...op, node: imported.nodes[0]! };
  }));
}
const NODE_SCENE_DATA_KEY = "workerSceneData";

/** Snapshot host pixels synchronously; neither the host handle nor its backing crosses realms. */
function snapshotTransferableScene(scene: AuraSceneSnapshot, transfers: readonly Transferable[], reserve: (size: number) => void, copyPixels = true): AuraSceneSnapshot {
  return snapshotTransferableValue(withWorkerBatchedStates(scene), transfers, reserve, copyPixels);
}

function snapshotTransferableValue<T extends object>(scene: T, transfers: readonly Transferable[], reserve: (size: number) => void, copyPixels = true, adapt?: (value: object) => object): T {
  const transferSet = new Set<unknown>(transfers);
  const backings = new Set<Texture>();
  let bytes = 0;
  let count = 0;
  return mapWorkerScene(scene, (value) => {
    const kind = (value as { kind?: unknown }).kind;
    if (kind === WORKER_TEXTURE_KIND || kind === LEGACY_WORKER_TEXTURE_KIND) throw unsupportedWorkerTexture();
    if (kind !== "aura-texture-ref") return undefined;
    const ref = value as AuraTextureRef;
    const texture = auraTextureRefTexture(ref);
    if (texture && texture.source && isWorkerReadableImageTexture(texture) && !backings.has(texture)) {
      backings.add(texture);
      const pixels = readWorkerImageTexturePixels(texture);
      if (!pixels) throw unsupportedWorkerTexture(`texture ${ref.id}: its image source cannot be read back`);
      const snapshot: WorkerTextureSnapshot = {
        kind: WORKER_TEXTURE_KIND, id: ref.id, width: texture.width, height: texture.height, format: "rgba8",
        levels: [{ width: texture.width, height: texture.height, data: pixels }], suppliedMipCount: 0,
        colorSpace: texture.colorSpace, colorRole: texture.colorRole, flipY: texture.flipY, generateMipmaps: texture.generateMipmaps, dynamic: texture.dynamic,
        usage: [...texture.usage] as WorkerTextureSnapshot["usage"],
        wrapS: ref.wrapS, wrapT: ref.wrapT, repeat: [...ref.repeat], offset: [...ref.offset], center: [...ref.center],
        rotation: ref.rotation, anisotropy: ref.anisotropy, minFilter: ref.minFilter, magFilter: ref.magFilter, canvasSource: true
      };
      const size = validateWorkerTextureSnapshot(snapshot);
      if (++count > MAX_WORKER_TEXTURE_COUNT || (bytes += size) > MAX_WORKER_SCENE_TEXTURE_BYTES) throw unsupportedWorkerTexture(`scene textures exceed ${MAX_WORKER_TEXTURE_COUNT} textures or ${MAX_WORKER_SCENE_TEXTURE_BYTES} bytes at ${ref.id}`);
      reserve(size);
      // The readback is already a private copy.
      return snapshot;
    }
    if (!texture || texture.source || texture.dimension !== "2d"
      || !["rgba8", "rgba16f", "rgba32f", "r32f"].includes(texture.format)
      || !Number.isSafeInteger(texture.width) || texture.width < 1 || !Number.isSafeInteger(texture.height) || texture.height < 1
      || !Number.isSafeInteger(texture.mipLevelCount) || texture.mipLevelCount < 1
      || texture.mipLevelCount > Math.floor(Math.log2(Math.max(texture.width, texture.height))) + 1
      || texture.usage.includes("storage") || texture.usage.includes("render-attachment")
      || !texture.usage.includes("sampled") || !texture.usage.includes("copy-dst")) throw unsupportedWorkerTexture(`texture ${ref.id}: ${texture?.source ? "a shared or unreadable image source" : "not a CPU-backed sampled 2D texture"}`);
    // Two distinct handles can point at one mutable backing. Reconstructing
    // them independently would change their update and disposal semantics.
    if (backings.has(texture)) throw unsupportedWorkerTexture(`texture ${ref.id} shares its backing with another handle`);
    backings.add(texture);
    const levels = Array.from({ length: texture.mipLevelCount }, (_, index) => texture.getMipLevel(index));
    // Older arrays remain observable through the host after an override. Never
    // detach them, any current mip override, or share mutable backing storage.
    const hostArrays = [texture.data, ...texture.mipLevels.map((mip) => mip.data), ...levels.map((mip) => mip?.data ?? null)];
    if (hostArrays.some((array) => array !== null && (transferSet.has(array.buffer)
      || (typeof SharedArrayBuffer !== "undefined" && array.buffer instanceof SharedArrayBuffer)))) throw unsupportedWorkerTexture();
    const snapshot: WorkerTextureSnapshot = {
      kind: WORKER_TEXTURE_KIND, id: ref.id, width: texture.width, height: texture.height,
      format: texture.format as WorkerTextureFormat, levels, suppliedMipCount: texture.mipLevels.length,
      colorSpace: texture.colorSpace, colorRole: texture.colorRole, flipY: texture.flipY,
      transfer: texture.transfer, primaries: texture.primaries,
      generateMipmaps: texture.generateMipmaps, dynamic: texture.dynamic,
      usage: [...texture.usage] as WorkerTextureSnapshot["usage"],
      wrapS: ref.wrapS, wrapT: ref.wrapT, repeat: [...ref.repeat], offset: [...ref.offset], center: [...ref.center],
      rotation: ref.rotation, anisotropy: ref.anisotropy, minFilter: ref.minFilter, magFilter: ref.magFilter
    };
    const size = validateWorkerTextureSnapshot(snapshot);
    if (++count > MAX_WORKER_TEXTURE_COUNT || (bytes += size) > MAX_WORKER_SCENE_TEXTURE_BYTES) throw unsupportedWorkerTexture(`scene textures exceed ${MAX_WORKER_TEXTURE_COUNT} textures or ${MAX_WORKER_SCENE_TEXTURE_BYTES} bytes at ${ref.id}`);
    // Reserve the sum of all levels before allocating any snapshot bytes.
    reserve(size);
    return copyPixels
      ? { ...snapshot, levels: levels.map((level) => level && ({ width: level.width, height: level.height, data: copyWorkerPixels(level.data) })) }
      : snapshot;
  }, transferSet, adapt);
}

function unsupportedLocalScene(): AuraWorkerError {
  return new AuraWorkerError(
    "Worker-local scene replacement requires cloneable scene data and bounded CPU-backed textures.",
    "unsupported-worker-scene", "recoverable"
  );
}

/** A local replacement must be reproducible without exporting live worker resources. */
function validateLocalSceneValues(scene: AuraSceneSnapshot): void {
  const seen = new Set<object>();
  const visit = (value: unknown): void => {
    if (typeof value === "function" || typeof value === "symbol") throw unsupportedLocalScene();
    if (!value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (value instanceof TextureHandle) return;
    if (typeof SharedArrayBuffer !== "undefined" && value instanceof SharedArrayBuffer) throw unsupportedLocalScene();
    if (ArrayBuffer.isView(value)) {
      if (typeof SharedArrayBuffer !== "undefined" && value.buffer instanceof SharedArrayBuffer) throw unsupportedLocalScene();
      const name = Object.prototype.toString.call(value).slice(8, -1);
      const intrinsic = (globalThis as unknown as Record<string, { prototype?: object } | undefined>)[name];
      if (!intrinsic || Object.getPrototypeOf(value) !== intrinsic.prototype) throw unsupportedLocalScene();
      return;
    }
    if (value instanceof ArrayBuffer || value instanceof Date) {
      if (Object.getPrototypeOf(value) !== (value instanceof ArrayBuffer ? ArrayBuffer.prototype : Date.prototype) || Reflect.ownKeys(value).length) throw unsupportedLocalScene();
      return;
    }
    if (value instanceof RegExp) {
      if (Object.getPrototypeOf(value) !== RegExp.prototype || value.lastIndex !== 0 || Reflect.ownKeys(value).some((key) => key !== "lastIndex")) throw unsupportedLocalScene();
      return;
    }
    if (value instanceof Map && Object.getPrototypeOf(value) === Map.prototype) {
      if (Reflect.ownKeys(value).length) throw unsupportedLocalScene();
      for (const [key, item] of value) { visit(key); visit(item); }
      return;
    }
    if (value instanceof Set && Object.getPrototypeOf(value) === Set.prototype) {
      if (Reflect.ownKeys(value).length) throw unsupportedLocalScene();
      for (const item of value) visit(item);
      return;
    }
    const prototype = Object.getPrototypeOf(value);
    if (Array.isArray(value) ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) throw unsupportedLocalScene();
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor) throw unsupportedLocalScene();
      if (typeof key === "symbol") throw unsupportedLocalScene();
      if (!descriptor.enumerable) { if (Array.isArray(value) && key === "length") continue; throw unsupportedLocalScene(); }
      if (!("value" in descriptor)) throw unsupportedLocalScene();
      visit(descriptor.value);
    }
  };
  try {
    validateScene(scene);
    visit(scene);
    validateWorkerSceneGroups(scene);
  } catch (error) {
    const actual = knownWorkerError(error);
    if (actual) throw new AuraWorkerError(actual.message, actual.code, "recoverable");
    throw unsupportedLocalScene();
  }
}

function preflightLocalScene(scene: AuraSceneSnapshot): void {
  validateLocalSceneValues(scene);
  try {
    // The projected scene was already structured-cloned. Validate its texture
    // descriptors without copying or sending the worker-owned backing bytes.
    snapshotTransferableScene(scene, [], () => {}, false);
  } catch (error) {
    const actual = knownWorkerError(error);
    if (actual) throw new AuraWorkerError(actual.message, actual.code, "recoverable");
    throw unsupportedLocalScene();
  }
}

function snapshotLocalScene(scene: AuraSceneSnapshot): AuraSceneSnapshot {
  validateLocalSceneValues(scene);
  try {
    if (typeof structuredClone !== "function") throw unsupportedLocalScene();
    return structuredClone(snapshotTransferableScene(scene, [], () => {}));
  } catch (error) {
    const actual = knownWorkerError(error);
    if (actual) throw new AuraWorkerError(actual.message, actual.code, "recoverable");
    throw unsupportedLocalScene();
  }
}

/** Clone scene values without cloning or transferring retained worker texture handles. */
function cloneLocalScene(scene: AuraSceneSnapshot): AuraSceneSnapshot {
  const handles: TextureHandle[] = [];
  const markers: object[] = [];
  try {
    const masked = mapWorkerScene(scene, (value) => {
      if (!(value instanceof TextureHandle)) return undefined;
      const marker = {};
      handles.push(value);
      markers.push(marker);
      return marker;
    });
    // Markers and scene are cloned together so their aliases stay intact;
    // identity, rather than a reserved scene field, identifies each handle.
    const copied = structuredClone({ scene: masked, markers });
    const originals = new Map<object, TextureHandle>(copied.markers.map((marker, index) => [marker, handles[index]!] as const));
    return mapWorkerScene(copied.scene, (value) => originals.get(value));
  } catch {
    throw new AuraWorkerError("Worker-local scene replacement could not be cloned.", "unsupported-worker-scene", "recoverable");
  }
}

/** Compare clone graphs, including aliases and pixel bytes, after the host acknowledges. */
function equalLocalSnapshots(left: unknown, right: unknown): boolean {
  const forward = new Map<object, object>();
  const reverse = new Map<object, object>();
  const equal = (a: unknown, b: unknown): boolean => {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
    const matched = forward.get(a);
    if (matched || reverse.has(b)) return matched === b;
    if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
    forward.set(a, b);
    reverse.set(b, a);
    if (a instanceof ArrayBuffer && b instanceof ArrayBuffer) {
      if (a.byteLength !== b.byteLength) return false;
      const x = new Uint8Array(a), y = new Uint8Array(b);
      for (let index = 0; index < x.length; index++) if (x[index] !== y[index]) return false;
      return true;
    }
    if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) {
      return a.byteOffset === b.byteOffset && a.byteLength === b.byteLength && equal(a.buffer, b.buffer);
    }
    if (a instanceof Date && b instanceof Date) return Object.is(a.getTime(), b.getTime());
    if (a instanceof RegExp && b instanceof RegExp) return a.source === b.source && a.flags === b.flags && a.lastIndex === b.lastIndex;
    if (a instanceof Map && b instanceof Map) {
      if (a.size !== b.size) return false;
      const entries = b.entries();
      for (const [key, value] of a) {
        const other = entries.next().value;
        if (!other || !equal(key, other[0]) || !equal(value, other[1])) return false;
      }
      return true;
    }
    if (a instanceof Set && b instanceof Set) {
      if (a.size !== b.size) return false;
      const entries = b.values();
      for (const value of a) if (!equal(value, entries.next().value)) return false;
      return true;
    }
    if (Array.isArray(a) && (!Array.isArray(b) || a.length !== b.length)) return false;
    const keys = Object.keys(a), otherKeys = Object.keys(b);
    if (keys.length !== otherKeys.length) return false;
    return keys.every((key, index) => key === otherKeys[index] && equal(
      (a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]
    ));
  };
  return equal(left, right);
}

function validateWorkerTextureSnapshot(value: WorkerTextureSnapshot): number {
  const pair = (item: unknown): boolean => Array.isArray(item) && item.length === 2 && Object.hasOwn(item, 0) && Object.hasOwn(item, 1) && item.every((entry) => typeof entry === "number" && Number.isFinite(entry));
  if (typeof value.id !== "string" || value.id.length === 0 || value.id.length > 256
    || !Number.isSafeInteger(value.width) || value.width < 1 || !Number.isSafeInteger(value.height) || value.height < 1
    || !["rgba8", "rgba16f", "rgba32f", "r32f"].includes(value.format)
    || !Array.isArray(value.levels) || value.levels.length < 1
    || value.levels.length > Math.floor(Math.log2(Math.max(value.width, value.height))) + 1
    || !Number.isSafeInteger(value.suppliedMipCount) || value.suppliedMipCount < 0 || value.suppliedMipCount > value.levels.length
    || (value.dynamic && (value.suppliedMipCount > 0 || value.levels.length !== 1))
    || !["linear", "srgb"].includes(value.colorSpace) || typeof value.flipY !== "boolean" || typeof value.generateMipmaps !== "boolean" || typeof value.dynamic !== "boolean"
    || (value.format !== "rgba8" && value.colorSpace !== "linear")
    || (value.transfer !== undefined && !["linear", "srgb"].includes(value.transfer))
    || (value.primaries !== undefined && !["srgb", "display-p3"].includes(value.primaries))
    || (value.colorRole !== undefined && !["color", "data"].includes(value.colorRole))
    || (value.colorRole === "data" && value.colorSpace !== "linear")
    || ((value.format === "r32f" || value.colorRole === "data" || value.canvasSource)
      && ((value.transfer !== undefined && value.transfer !== value.colorSpace) || value.primaries === "display-p3"))
    || !Array.isArray(value.usage) || !value.usage.includes("sampled") || !value.usage.includes("copy-dst")
    || value.usage.some((usage) => !["sampled", "copy-src", "copy-dst"].includes(usage)) || new Set(value.usage).size !== value.usage.length
    || !["clamp", "repeat", "mirror"].includes(value.wrapS) || !["clamp", "repeat", "mirror"].includes(value.wrapT)
    || !pair(value.repeat) || !pair(value.offset) || !pair(value.center) || !Number.isFinite(value.rotation)
    || !Number.isFinite(value.anisotropy) || value.anisotropy < 1
    || !["nearest", "linear", "nearest-mipmap-nearest", "linear-mipmap-nearest", "nearest-mipmap-linear", "linear-mipmap-linear"].includes(value.minFilter)
    || !["nearest", "linear"].includes(value.magFilter)
    || (value.canvasSource !== undefined && (value.canvasSource !== true || value.format !== "rgba8" || value.levels.length !== 1 || value.suppliedMipCount !== 0))) throw unsupportedWorkerTexture();
  const bytesPerPixel = value.format === "rgba16f" ? 8 : value.format === "rgba32f" ? 16 : 4;
  let total = 0;
  for (let index = 0; index < value.levels.length; index++) {
    if (!Object.hasOwn(value.levels, index)) throw unsupportedWorkerTexture();
    const level = value.levels[index];
    if (level === null) {
      if (index === 0 || index < value.suppliedMipCount) throw unsupportedWorkerTexture();
      continue;
    }
    if (!level || typeof level !== "object") throw unsupportedWorkerTexture();
    const width = Math.max(1, Math.floor(value.width / 2 ** index));
    const height = Math.max(1, Math.floor(value.height / 2 ** index));
    const size = width * height * bytesPerPixel;
    const data = level.data;
    const typeMatches = value.format === "rgba8" ? data instanceof Uint8Array || data instanceof Uint8ClampedArray
      : value.format === "rgba16f" ? data instanceof Uint16Array : data instanceof Float32Array;
    if (level.width !== width || level.height !== height || ("depth" in level && level.depth !== undefined)
      || !Number.isSafeInteger(size) || size <= 0
      || !typeMatches || data.byteLength !== size || (typeof SharedArrayBuffer !== "undefined" && data.buffer instanceof SharedArrayBuffer)
      || (total += size) > MAX_WORKER_TEXTURE_BYTES) throw unsupportedWorkerTexture();
  }
  return total;
}

/** Worker-side image texture rebuilt from a host canvas snapshot; host repaints write into `write`. */
interface WorkerCanvasTexture {
  readonly hostId: string;
  readonly width: number;
  readonly height: number;
  write(data: Uint8ClampedArray | Uint8Array): void;
}
const workerCanvasTextures = new WeakMap<TextureHandle, WorkerCanvasTexture>();

/** Flip rows (data textures ignore flipY; image uploads apply it). */
function flipRows(data: Uint8ClampedArray | Uint8Array, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data.length);
  const row = width * 4;
  for (let y = 0; y < height; y++) out.set(data.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
  return out;
}

function createWorkerCanvasTexture(snapshot: WorkerTextureSnapshot): TextureHandle {
  const { width, height } = snapshot;
  const pixels = snapshot.levels[0]!.data as Uint8ClampedArray | Uint8Array;
  const sampler = { wrapS: snapshot.wrapS, wrapT: snapshot.wrapT, anisotropy: snapshot.anisotropy, minFilter: snapshot.minFilter, magFilter: snapshot.magFilter };
  const common = { width, height, format: "rgba8" as const, colorSpace: snapshot.colorSpace, colorRole: snapshot.colorRole, generateMipmaps: snapshot.generateMipmaps,
    usage: snapshot.usage };
  const canvas = typeof OffscreenCanvas === "function" && typeof ImageData === "function" ? new OffscreenCanvas(width, height) : undefined;
  const context = canvas?.getContext("2d") as OffscreenCanvasRenderingContext2D | null | undefined;
  let backing: Texture;
  let write: (data: Uint8ClampedArray | Uint8Array) => void;
  if (canvas && context) {
    const put = (data: Uint8ClampedArray | Uint8Array): void => {
      context.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
    };
    put(pixels);
    backing = new Texture({ ...common, source: canvas, dynamic: snapshot.dynamic, flipY: snapshot.flipY, label: "worker-canvas-texture" });
    write = (data) => { put(data); backing.markNeedsUpdate(); };
  } else {
    // No 2D canvas in this realm: a dynamic data texture with flipY applied to the rows.
    const orient = (data: Uint8ClampedArray | Uint8Array): Uint8ClampedArray => snapshot.flipY ? flipRows(data, width, height) : new Uint8ClampedArray(data);
    backing = new Texture({ ...common, data: orient(pixels), dynamic: true, label: "worker-canvas-texture" });
    write = (data) => backing.update(orient(data));
  }
  let handle: TextureHandle;
  try { handle = new TextureHandle(backing, sampler); }
  catch (error) { backing.dispose(); throw error; }
  workerCanvasTextures.set(handle, {
    hostId: snapshot.id, width, height,
    write: (data) => {
      if (data.byteLength !== width * height * 4) throw new AuraWorkerError("Worker texture update does not match the texture size.", "invalid-patch", "recoverable");
      write(data);
    }
  });
  return handle;
}

/** Host texture id of every worker handle rebuilt from a host snapshot (canvas and data textures). */
const workerTextureHostIds = new WeakMap<TextureHandle, string>();
/** 5.4 patch args: a texture the worker already holds, named by its host id. */
const WORKER_TEXTURE_ID_KIND = "aura-worker-texture-id";

/** Ids of the texture refs a scene (or patch argument) carries; the worker rebuilds each under the same host id. */
export function collectWorkerTextureIds(value: unknown, into: Set<string> = new Set()): Set<string> {
  mapWorkerScene(value, (current) => {
    if ((current as { kind?: unknown }).kind === "aura-texture-ref") { into.add((current as AuraTextureRef).id); return current; }
    if ((current as { kind?: unknown }).kind === WORKER_TEXTURE_KIND) { into.add((current as WorkerTextureSnapshot).id); return current; }
    return undefined;
  });
  return into;
}

/**
 * 5.4 host side of a node patch whose arguments carry textures (`node.setMaterial(material.standard({ map }))`):
 * a texture the worker already holds becomes an id placeholder; any other one is snapshotted like a scene texture
 * (live canvases read back, data textures copied) and its id is added to `known`.
 */
export function snapshotWorkerPatchArgs<T>(args: T, known: Set<string>): T {
  let textures = false;
  let adapted = false;
  const placeheld = mapWorkerScene(args, (value) => {
    if ((value as { kind?: unknown }).kind !== "aura-texture-ref") return undefined;
    textures = true;
    const id = (value as AuraTextureRef).id;
    // Unknown refs pass through uncopied (their backing is read by the snapshot below).
    return known.has(id) ? { kind: WORKER_TEXTURE_ID_KIND, id } : value;
  }, undefined, (value) => {
    const portable = portableMaterial(value);
    if (portable !== value) adapted = true;
    return portable;
  });
  if (!textures) return adapted ? placeheld : args;
  const snapshotted = snapshotTransferableScene(placeheld as unknown as AuraSceneSnapshot, [], () => undefined) as unknown as T;
  collectWorkerTextureIds(snapshotted, known);
  return snapshotted;
}

/**
 * Worker side of {@link snapshotWorkerPatchArgs}: rebuilds snapshotted textures (returned in `created`; the caller owns
 * them with the scene's textures) and resolves id placeholders to the handles of the mounted scene.
 */
export function hydrateWorkerPatchArgs<T>(args: T, owned: ReadonlySet<TextureHandle>): { readonly args: T; readonly created: Set<TextureHandle> } {
  let textures = false;
  mapWorkerScene(args, (value) => {
    const kind = (value as { kind?: unknown }).kind;
    if (kind === WORKER_TEXTURE_KIND || kind === WORKER_TEXTURE_ID_KIND) textures = true;
    return kind === WORKER_TEXTURE_KIND || kind === WORKER_TEXTURE_ID_KIND ? value : undefined;
  });
  if (!textures) return { args, created: new Set() };
  const hydrated = rehydrateWorkerScene(args as unknown as AuraSceneSnapshot, new Set());
  try {
    const resolved = mapWorkerScene(hydrated.scene as unknown as T, (value) => {
      if ((value as { kind?: unknown }).kind !== WORKER_TEXTURE_ID_KIND) return undefined;
      const id = (value as { id?: unknown }).id;
      for (const handle of [...hydrated.created, ...owned]) {
        if (workerTextureHostIds.get(handle) === id && !handle.texture.disposed) return handle;
      }
      throw new AuraWorkerError(`Worker texture ${String(id)} is not held by the render worker.`, "invalid-patch", "recoverable");
    });
    return { args: resolved, created: hydrated.created };
  } catch (error) {
    for (const handle of hydrated.created) handle.dispose();
    throw error;
  }
}

/** Resolve a host texture id to the worker's canvas texture among the scene's handles. */
export function findWorkerCanvasTexture(handles: Iterable<TextureHandle>, hostId: string): WorkerCanvasTexture | undefined {
  for (const handle of handles) {
    const entry = workerCanvasTextures.get(handle);
    if (entry?.hostId === hostId && !handle.texture.disposed) return entry;
  }
  return undefined;
}

/** Recreate a worker-local backing and retain old ones used by an onFrame scene. */
function rehydrateWorkerScene(scene: AuraSceneSnapshot, owned: ReadonlySet<TextureHandle>): {
  readonly scene: AuraSceneSnapshot; readonly created: Set<TextureHandle>; readonly retained: Set<TextureHandle>;
} {
  const created = new Set<TextureHandle>();
  const retained = new Set<TextureHandle>();
  let count = 0;
  let bytes = 0;
  try {
    const hydrated = mapWorkerScene(scene, (value) => {
      const kind = (value as { kind?: unknown }).kind;
      if (kind === LEGACY_WORKER_TEXTURE_KIND) throw unsupportedWorkerTexture();
      if (kind === "aura-texture-ref") {
        const ref = value as TextureHandle;
        const backing = auraTextureRefTexture(ref);
        if (!backing) throw unsupportedWorkerTexture();
        if (owned.has(ref)) {
          let length = 0;
          for (let index = 0; index < backing.mipLevelCount; index++) length += backing.getMipLevel(index)?.data.byteLength ?? 0;
          if (++count > MAX_WORKER_TEXTURE_COUNT || (bytes += length) > MAX_WORKER_SCENE_TEXTURE_BYTES) throw unsupportedWorkerTexture();
          retained.add(ref);
        }
        return ref;
      }
      if (kind !== WORKER_TEXTURE_KIND) return undefined;
      const snapshot = value as WorkerTextureSnapshot;
      const length = validateWorkerTextureSnapshot(snapshot);
      if (++count > MAX_WORKER_TEXTURE_COUNT || (bytes += length) > MAX_WORKER_SCENE_TEXTURE_BYTES) throw unsupportedWorkerTexture();
      if (snapshot.canvasSource) {
        const handle = createWorkerCanvasTexture(snapshot);
        created.add(handle);
        workerTextureHostIds.set(handle, snapshot.id);
        handle.repeat = [...snapshot.repeat]; handle.offset = [...snapshot.offset]; handle.center = [...snapshot.center]; handle.rotation = snapshot.rotation;
        return handle;
      }
      const supplied = snapshot.suppliedMipCount;
      const backing = new Texture({ width: snapshot.width, height: snapshot.height, format: snapshot.format,
        ...(supplied ? { mipLevels: snapshot.levels.slice(0, supplied) as WorkerTextureMip[] } : { data: snapshot.levels[0]!.data }),
        mipLevelCount: snapshot.levels.length,
        colorRole: snapshot.colorRole, transfer: snapshot.transfer, primaries: snapshot.primaries,
        colorSpace: snapshot.colorSpace, flipY: snapshot.flipY, generateMipmaps: snapshot.generateMipmaps, dynamic: snapshot.dynamic,
        usage: snapshot.usage, label: "worker-texture-snapshot" });
      let handle: TextureHandle;
      try {
        // Overrides beyond the initially supplied chain may be sparse. Restore
        // them through the native update API, then restore generation metadata.
        for (let index = Math.max(1, supplied); index < snapshot.levels.length; index++) {
          const level = snapshot.levels[index];
          if (level) backing.updateMip(index, level.data);
        }
        backing.generateMipmaps = snapshot.generateMipmaps;
        handle = new TextureHandle(backing, { wrapS: snapshot.wrapS, wrapT: snapshot.wrapT, anisotropy: snapshot.anisotropy,
          minFilter: snapshot.minFilter, magFilter: snapshot.magFilter });
      } catch (error) { backing.dispose(); throw error; }
      created.add(handle);
      workerTextureHostIds.set(handle, snapshot.id);
      handle.repeat = [...snapshot.repeat]; handle.offset = [...snapshot.offset]; handle.center = [...snapshot.center]; handle.rotation = snapshot.rotation;
      return handle;
    });
    return { scene: hydrated, created, retained };
  } catch (error) {
    for (const handle of created) handle.dispose();
    throw error;
  }
}
/** Content-box geometry for an untransformed or positively axis-scaled canvas. */
function canvasContentGeometry(canvas: HTMLCanvasElement): {
  readonly left: number; readonly top: number; readonly scaleX: number; readonly scaleY: number;
  readonly contentLeft: number; readonly contentTop: number; readonly width: number; readonly height: number;
} {
  const rect = canvas.getBoundingClientRect();
  const style = typeof getComputedStyle === "function" ? getComputedStyle(canvas) : undefined;
  const px = (value: string | undefined): number => {
    const parsed = Number.parseFloat(value ?? "");
    return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
  };
  const left = px(style?.paddingLeft) + px(style?.borderLeftWidth);
  const right = px(style?.paddingRight) + px(style?.borderRightWidth);
  const top = px(style?.paddingTop) + px(style?.borderTopWidth);
  const bottom = px(style?.paddingBottom) + px(style?.borderBottomWidth);
  const width = Number.parseFloat(style?.width ?? "");
  const height = Number.parseFloat(style?.height ?? "");
  const layoutWidth = Number.isFinite(width) && width > 0
    ? width + (style?.boxSizing === "border-box" ? 0 : left + right)
    : canvas.offsetWidth || rect.width;
  const layoutHeight = Number.isFinite(height) && height > 0
    ? height + (style?.boxSizing === "border-box" ? 0 : top + bottom)
    : canvas.offsetHeight || rect.height;
  return {
    left: rect.left, top: rect.top,
    scaleX: rect.width > 0 && layoutWidth > 0 ? rect.width / layoutWidth : 1,
    scaleY: rect.height > 0 && layoutHeight > 0 ? rect.height / layoutHeight : 1,
    contentLeft: left, contentTop: top,
    width: Math.max(0, layoutWidth - left - right), height: Math.max(0, layoutHeight - top - bottom)
  };
}

export function measureWorkerCanvas(canvas: HTMLCanvasElement | OffscreenCanvas): OffscreenCanvasSize {
  if (typeof (canvas as HTMLCanvasElement).getBoundingClientRect === "function") {
    const content = canvasContentGeometry(canvas as HTMLCanvasElement);
    return { width: content.width || canvas.width || 1, height: content.height || canvas.height || 1, pixelRatio: typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1 };
  }
  return { width: canvas.width || 1, height: canvas.height || 1, pixelRatio: 1 };
}

function installHostEvents(canvas: HTMLCanvasElement, api: AuraWorkerRenderer, cleanups: (() => void)[], options: AuraWorkerRendererOptions): () => Promise<void> {
  const pointers = new Map<number, AuraWorkerPointer>();
  const activePointers = new Set<number>();
  // Capture belongs to this bridge, not to the transferred renderer. Retain
  // only successful requests so teardown does not release another listener's
  // capture when the browser rejected ours.
  const capturedPointers = new Set<number>();
  const pointerEvents = createWorkerPointerEventBuffer();
  const keyEvents = createWorkerKeyEventBuffer();
  const keys = new Set<string>();
  let alive = true;
  let queued = false;
  let inputInFlight = false;
  let inputDirty = false;
  let inputVersion = 0;
  let deliveredVersion = 0;
  const inputWaiters = new Set<{ version: number; resolve: () => void; reject: (error: Error) => void }>();
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = 50;
  let resizeInFlight = false;
  let latestSize: OffscreenCanvasSize | undefined;
  let resumeAfterResize = false;
  let lastVisibility: boolean | undefined;
  let visibilityVersion = 0;
  let resizeRetryTimer: ReturnType<typeof setTimeout> | undefined;
  let visibilityRetryTimer: ReturnType<typeof setTimeout> | undefined;
  let resizeRetryDelay = 50;
  let visibilityRetryDelay = 50;
  let observer: ResizeObserver | undefined;
  let cachedContent: ReturnType<typeof canvasContentGeometry> | undefined;
  const invalidateContent = (): void => { cachedContent = undefined; };
  const getContent = (refresh = false): ReturnType<typeof canvasContentGeometry> => {
    if (refresh || !cachedContent) {
      cachedContent = canvasContentGeometry(canvas);
      if (cachedContent.width > 0 && cachedContent.height > 0) {
        recordWorkerCanvasCssSize(canvas, { width: cachedContent.width, height: cachedContent.height });
      }
    }
    return cachedContent;
  };
  const pageWindow = typeof window === "undefined" ? undefined : window;
  const pageDocument = typeof document === "undefined" ? undefined : document;
  const releaseCaptures = (): void => {
    const owned = [...capturedPointers];
    capturedPointers.clear();
    for (const id of owned) {
      try { canvas.releasePointerCapture?.(id); } catch { /* capture may already have ended */ }
    }
  };
  const report = (error: unknown): void => {
    if (!alive) return;
    try { options.onError?.(asWorkerError(error)); } catch { /* reporting must not stop the bridge */ }
  };
  const now = (): number => typeof performance === "undefined" ? Date.now() : performance.now();
  const publish = (): void => {
    inputDirty = true;
    if (!alive || queued || inputInFlight || retryTimer !== undefined) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (!alive || inputInFlight || !inputDirty) return;
      inputDirty = false;
      inputInFlight = true;
      const version = inputVersion;
      const batch = pointerEvents.drain();
      const keyBatch = keyEvents.drain();
      const input: AuraWorkerInput = {
        pointers: [...pointers.values()], keys: [...keys], timestamp: now(),
        ...(batch.pointerEvents.length || batch.pointerEventsOverflow ? batch : {}),
        ...(keyBatch.keyEvents.length || keyBatch.keyEventsOverflow ? keyBatch : {})
      };
      void api.setInput(input).then(() => {
        retryDelay = 50;
        deliveredVersion = Math.max(deliveredVersion, version);
        for (const waiter of inputWaiters) {
          if (waiter.version <= deliveredVersion) { inputWaiters.delete(waiter); waiter.resolve(); }
        }
      }, (error: unknown) => {
        if (!alive) return;
        // A rejected delivery may have discarded history in either realm.
        // Tell the next successful frame to reconcile with the latest state.
        pointerEvents.markOverflow();
        keyEvents.markOverflow();
        inputDirty = true;
        retryTimer = setTimeout(() => { retryTimer = undefined; if (alive && inputDirty) publish(); }, retryDelay);
        retryDelay = Math.min(1000, retryDelay * 2);
        report(error);
      }).finally(() => { inputInFlight = false; if (inputDirty) publish(); });
    });
  };
  const pointer = (event: PointerEvent): void => {
    if (event.type === "lostpointercapture" && !activePointers.has(event.pointerId)) return;
    const previous = pointers.get(event.pointerId);
    const content = getContent(event.type === "pointerdown");
    if (event.type === "pointerdown") {
      activePointers.add(event.pointerId);
      try {
        if (typeof canvas.setPointerCapture === "function") {
          canvas.setPointerCapture(event.pointerId);
          capturedPointers.add(event.pointerId);
        }
      } catch { /* capture is optional */ }
    }
    const ending = event.type === "pointerup" || event.type === "pointercancel" || event.type === "lostpointercapture";
    const useCoordinates = event.type !== "lostpointercapture";
    const sample: AuraWorkerPointer = {
      id: event.pointerId,
      type: event.pointerType || previous?.type || "",
      x: useCoordinates && Number.isFinite(event.clientX) ? (event.clientX - content.left) / content.scaleX - content.contentLeft : previous?.x ?? 0,
      y: useCoordinates && Number.isFinite(event.clientY) ? (event.clientY - content.top) / content.scaleY - content.contentTop : previous?.y ?? 0,
      buttons: ending ? 0 : Number.isFinite(event.buttons) ? event.buttons : previous?.buttons ?? 0,
      pressure: ending ? 0 : Number.isFinite(event.pressure) ? event.pressure : previous?.pressure ?? 0
    };
    if (ending) { pointers.delete(event.pointerId); activePointers.delete(event.pointerId); capturedPointers.delete(event.pointerId); }
    else {
      pointers.set(event.pointerId, sample);
      if (sample.buttons) activePointers.add(event.pointerId);
    }
    const timestamp = Number.isFinite(event.timeStamp) ? event.timeStamp : now();
    const entry: AuraWorkerPointerEvent = event.type === "pointercancel" || event.type === "lostpointercapture"
      ? { phase: "cancel", pointer: sample, timestamp, reason: event.type }
      : { phase: event.type === "pointerdown" ? "down" : event.type === "pointerup" ? "up" : "move", pointer: sample, timestamp };
    pointerEvents.append([entry]);
    inputVersion += 1;
    publish();
  };
  const key = (event: KeyboardEvent): void => {
    if (typeof event.code !== "string" || !event.code) return;
    const phase = event.type === "keydown" ? "down" : "up";
    if (phase === "down") keys.add(event.code); else keys.delete(event.code);
    keyEvents.append([{ phase, code: event.code, timestamp: Number.isFinite(event.timeStamp) ? event.timeStamp : now(), repeat: event.repeat === true }]);
    inputVersion += 1;
    publish();
  };
  const blur = (): void => {
    const timestamp = now();
    for (const id of activePointers) {
      const previous = pointers.get(id);
      if (previous) pointerEvents.append([{ phase: "cancel", pointer: { ...previous, buttons: 0, pressure: 0 }, timestamp, reason: "blur" }]);
    }
    for (const code of keys) keyEvents.append([{ phase: "up", code, timestamp, repeat: false, reason: "blur" }]);
    // Clear active state before releasing: a synchronous lost-capture event
    // must not enqueue a second cancellation for the same pointer.
    pointers.clear(); activePointers.clear(); keys.clear(); releaseCaptures(); inputVersion += 1; publish();
  };
  const queueFull = (error: unknown): boolean => {
    const actual = knownWorkerError(error);
    return actual?.code === "queue-full" && actual.severity === "recoverable";
  };
  const sendVisibility = (visible: boolean, version: number): void => {
    if (!alive || version !== visibilityVersion) return;
    if (visible && (resizeInFlight || latestSize || resizeRetryTimer !== undefined)) {
      // A newer resize can arrive while a previous visibility send is being
      // retried. Do not wake the worker until that measurement is delivered.
      resumeAfterResize = true;
      return;
    }
    void api.setVisible(visible).then(() => {
      if (version === visibilityVersion) visibilityRetryDelay = 50;
    }, (error: unknown) => {
      if (!alive || version !== visibilityVersion) return;
      report(error);
      if (!alive || version !== visibilityVersion || !queueFull(error) || visibilityRetryTimer !== undefined) return;
      visibilityRetryTimer = setTimeout(() => {
        visibilityRetryTimer = undefined;
        sendVisibility(visible, version);
      }, visibilityRetryDelay);
      visibilityRetryDelay = Math.min(1000, visibilityRetryDelay * 2);
    });
  };
  const flushResize = (): void => {
    if (!alive || resizeInFlight || resizeRetryTimer !== undefined) return;
    if (latestSize) {
      const size = latestSize; latestSize = undefined; resizeInFlight = true;
      void api.resize(size).then(() => { resizeRetryDelay = 50; }, (error: unknown) => {
        if (!alive) return;
        report(error);
        if (!alive || !queueFull(error)) return;
        // Keep the newest measurement, retrying with one bounded timer rather
        // than waking the worker with a stale size when its queue is full.
        latestSize ??= size;
        if (resizeRetryTimer === undefined) {
          resizeRetryTimer = setTimeout(() => { resizeRetryTimer = undefined; flushResize(); }, resizeRetryDelay);
          resizeRetryDelay = Math.min(1000, resizeRetryDelay * 2);
        }
      }).finally(() => { resizeInFlight = false; flushResize(); });
    } else if (resumeAfterResize) {
      resumeAfterResize = false;
      sendVisibility(true, visibilityVersion);
    }
  };
  const resize = (): void => {
    invalidateContent();
    if (!alive) return;
    if (options.resize === false) {
      try { getContent(true); } catch { /* layout refresh is best effort */ }
      return;
    }
    try {
      const size = options.measureSize
        ? options.measureSize()
        : (() => {
            const content = getContent(true);
            return {
              width: content.width || canvas.width || 1,
              height: content.height || canvas.height || 1,
              pixelRatio: typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1
            };
          })();
      workerCanvasBackingSize(size);
      if (size.width > 0 && size.height > 0) recordWorkerCanvasCssSize(canvas, { width: size.width, height: size.height });
      latestSize = { width: size.width, height: size.height, pixelRatio: size.pixelRatio };
    } catch (error) {
      // Measurement and bounds failures happen before the worker is touched.
      // Keep its last valid size and allow a later resize to recover.
      report(new AuraWorkerError(asWorkerError(error).message, "invalid-resize", "recoverable"));
    }
    flushResize();
  };
  const visibility = (): void => {
    if (!alive || !pageDocument) return;
    const visible = pageDocument.visibilityState !== "hidden";
    if (visible === lastVisibility) return;
    const resuming = lastVisibility === false && visible;
    lastVisibility = visible;
    visibilityVersion += 1;
    if (visibilityRetryTimer !== undefined) clearTimeout(visibilityRetryTimer);
    visibilityRetryTimer = undefined;
    visibilityRetryDelay = 50;
    if (!visible) {
      // A newer hide cancels a resume still waiting for an earlier resize.
      resumeAfterResize = false;
      sendVisibility(false, visibilityVersion);
    } else if (resuming && options.resize !== false) {
      // Remeasure even if no resize event fired while hidden. Drain any older
      // in-flight resize and the latest measurement before waking the worker.
      resumeAfterResize = true;
      resize();
    } else {
      sendVisibility(true, visibilityVersion);
    }
  };
  // Register cleanup first so a failing listener or observer setup cannot
  // strand a transferred canvas, worker, or partially installed listeners.
  cleanups.push(() => {
    alive = false;
    let cleanupFailed = false;
    const release = (fn: () => void): void => { try { fn(); } catch { cleanupFailed = true; /* release the remaining listeners */ } };
    if (retryTimer !== undefined) clearTimeout(retryTimer);
    if (resizeRetryTimer !== undefined) clearTimeout(resizeRetryTimer);
    if (visibilityRetryTimer !== undefined) clearTimeout(visibilityRetryTimer);
    for (const waiter of inputWaiters) waiter.reject(new AuraWorkerError("Worker renderer is disposed.", "disposed"));
    inputWaiters.clear();
    for (const name of ["pointerdown", "pointermove", "pointerup", "pointercancel", "lostpointercapture"] as const) release(() => canvas.removeEventListener(name, pointer));
    if (pageWindow) {
      release(() => pageWindow.removeEventListener("keydown", key)); release(() => pageWindow.removeEventListener("keyup", key));
      release(() => pageWindow.removeEventListener("blur", blur)); release(() => pageWindow.removeEventListener("resize", resize));
      release(() => pageWindow.removeEventListener("scroll", invalidateContent));
    }
    if (pageDocument) release(() => pageDocument.removeEventListener("visibilitychange", visibility));
    release(() => observer?.disconnect());
    releaseCaptures();
    pointers.clear(); activePointers.clear(); keys.clear();
    if (cleanupFailed) throw new AuraWorkerError("Worker event listener cleanup failed.", "worker-cleanup-failed");
  });
  for (const name of ["pointerdown", "pointermove", "pointerup", "pointercancel", "lostpointercapture"] as const) canvas.addEventListener(name, pointer);
  if (pageWindow) {
    pageWindow.addEventListener("keydown", key);
    pageWindow.addEventListener("keyup", key);
    pageWindow.addEventListener("blur", blur);
    pageWindow.addEventListener("scroll", invalidateContent, { passive: true });
    if (options.resize !== false) pageWindow.addEventListener("resize", resize);
  }
  if (pageDocument) { pageDocument.addEventListener("visibilitychange", visibility); visibility(); }
  observer = options.resize === false || typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(resize);
  observer?.observe(canvas);
  return () => {
    if (!alive) return Promise.reject(new AuraWorkerError("Worker renderer is disposed.", "disposed"));
    if (deliveredVersion >= inputVersion) return Promise.resolve();
    const version = inputVersion;
    return new Promise<void>((resolve, reject) => { inputWaiters.add({ version, resolve, reject }); });
  };
}
