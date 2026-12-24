import { createEnvironmentTransition } from "../compiler/environmentTransition.js";
import { validateEnvironmentRotation } from "@aura3d/scene";
import { bindAppLoading, createAppLoading } from "../loading/appLoading.js";
import { bindAppAssetEventScope, createAppAssetEventScope, unbindAppAssetEventScope } from "../assetEvents.js";
import { publishHelperPositions } from "../../contracts/liveLines.js";
import type { AuraApp, AuraAppTarget, AuraBackend, AuraCameraSpec, AuraCreateAppOptions, AuraFrameCallback, AuraFrameInfo, AuraLabelNode, AuraSceneSnapshot } from "../nodes/types.js";
import type { AuraReadinessOptions, AuraReadyOutcome, AuraRenderTermination } from "../nodes/types/runtime.js";
import { createGameInput } from "../GameRuntimeCore.js";
import { createShaderFailureStore, onShaderFailure, recordShaderFailure } from "@aura3d/rendering";
import { analyzeProductionBridgeEligibility } from "../compiler/observations.js";
import { resolveCameraFrame } from "../compiler/camera.js";
import { createSceneLabelLayer, createSceneLabelOcclusionTest, worldLabelsFromSnapshot } from "../compiler/labels.js";
import { collectLabelTelemetry, summarizeTextBuckets } from "../LabelTelemetry.js";
import { createInitialDiagnostics, snapshotDiagnostics, validateSceneAssets } from "../diagnostics.js";
import { validateHdriNode } from "../nodes/assets.js";
import { groups } from "../nodes/groups.js";
import { normalizeSceneSnapshot } from "../sceneMath.js";
import { formatDiagnosticError, sanitizeDiagnosticText } from "../sanitizeDiagnostics.js";
import { applyWorkerCanvasCssDefaults, forwardAuthoredCanvasSize, isOffscreenCanvas, resolveCanvas, workerCanvasBackingSize } from "./canvas.js";
import { registerAuraApp, unregisterAuraApp } from "./liveApps.js";
import { computeRuntimeAlpha } from "./frameAlpha.js";
import { createFrameRateMeter } from "./frameLoop.js";
import { AURA_APP_CANVAS } from "./screenshot.js";
import { labelLayerViewport } from "../WorldLabelRenderer.js";
import { loadLabelBurnIn, prefetchLabelBurnIn } from "../lazy/labelBurnIn.js";
import { normalizeCreateAppRendererOptions, resolveBackendOptions, resolveDrawingPathOptions } from "./rendererOptions.js";
import { AuraWorkerError, collectWorkerTextureIds, createWorkerRenderer, snapshotWorkerPatchArgs, measureWorkerCanvas, readWorkerCanvasCssSize, supportsWorkerRendering, validateWorkerSceneGroups, workerCanvasTransferAttempted } from "./workerRuntime.js";
import type { AuraWorkerHostEndpoint, AuraWorkerInput, AuraWorkerRenderFlags } from "./workerProtocol.js";
import type { WorkerAppCall, WorkerAppOptions, WorkerAppRendererOptions, WorkerFrameResult, WorkerNodePatchOp } from "./workerInternalProtocol.js";
import { coalesceKey, type AuraWorkerNodePatchOp } from "./workerPatch.js";
import { isCoarsePointerDevice } from "../platform.js";
import { normalizeOutputToneMapping } from "./toneMappingNames.js";
import type { MountedPostSurface } from "../../contracts/post.js";
import { StubAppAtmosphere, type AuraAppAtmosphere } from "../../contracts/atmosphere.js";
import { StubLightingRuntime, type AuraLightingRuntime } from "../../contracts/lighting.js";
import { checkRuntimePostEffect } from "../postBridge.js";
import { createWorkerHostChains } from "./workerPostChains.js";
import { createWorkerHostEffects } from "./workerEffects.js";
import { builtInEffectPresets } from "../vfx/effects-api.js";
import { validateRootPerformanceQuality } from "../RootRuntimeSupport.js";
import { createDiagnosticsOverlay, shouldRenderOverlay } from "../public/devtools.js";
import { createWorkerModelHandles, WORKER_APP_MODEL } from "./workerModelHandles.js";
import { createWorkerPhysicsHost, declaresScenePhysics, withoutScenePhysics, type HeadlessAppFactory, type WorkerPhysicsHost } from "./workerPhysics.js";
import { resolveTierSettings, type AuraQualityController, type AuraQualityTier, type AuraQualityTierSettings } from "@aura3d/rendering/contracts";
import type { AuraRendererInfo } from "../nodes/types/runtime.js";
import { createWorkerRenderSourceReader } from "./workerRenderSource.js";
import { createWorkerNodeMirror, type AuraWorkerNodeMirror, type WorkerNodeBodies } from "./workerNodes.js";
import { qrFlagsWithAnimationMixer, resolveQrFlags } from "../../contracts/flags.js";
import { appExtensionsAll } from "../../contracts/app.js";
import { ensureOptionalLanesForScene } from "../../lanes/optionalLoader.js";
import { collectGameRuntimeEvidence } from "../GameEvidence.js";
import { watchReadyStall } from "./readyStallWarning.js";

/** App extensions that work from app.onFrame, the node handles and app.scene, so they run on the page of a worker app. */
const WORKER_HOST_EXTENSIONS = new Set(["camera", "time", "feel", "world"]);

type ReadyBackend = "webgl2" | "webgpu";

function deferredOutcome() {
  let resolve!: (value: AuraReadyOutcome) => void;
  let settled = false;
  const promise = new Promise<AuraReadyOutcome>((done) => { resolve = done; });
  return {
    promise,
    settle(value: AuraReadyOutcome) {
      if (!settled) { settled = true; resolve(value); }
    }
  };
}

function mountOutcome() {
  const renderer = deferredOutcome();
  const firstFrame = deferredOutcome();
  return {
    renderer, firstFrame,
    settle(value: AuraReadyOutcome) { renderer.settle(value); firstFrame.settle(value); }
  };
}

function waitForOutcome(result: Promise<AuraReadyOutcome>, signal?: AbortSignal): Promise<AuraReadyOutcome> {
  if (!signal) return result;
  if (signal.aborted) return Promise.resolve({ state: "cancelled" });
  return new Promise((resolve) => {
    const abort = () => { signal.removeEventListener("abort", abort); resolve({ state: "cancelled" }); };
    signal.addEventListener("abort", abort, { once: true });
    void result.then((value) => { signal.removeEventListener("abort", abort); resolve(value); });
    if (signal.aborted) abort();
  });
}

function unsupported(field: string, alternative: string): never {
  throw new AuraWorkerError(`${field} is unavailable for a worker-backed app. ${alternative}`, "worker-unsupported");
}

function validateWorkerOptions(options: AuraCreateAppOptions): void {
  const worker = options.worker;
  if (worker && typeof worker === "object" && typeof worker.createWorker !== "function" && worker.fallback === "main-thread") {
    // A shared lab fragment can carry only the fallback half; honor it.
    throw new AuraWorkerError("worker.createWorker is missing, so the app runs on the main thread.", "worker-unsupported");
  }
  if (!worker || typeof worker !== "object" || typeof worker.createWorker !== "function") {
    throw new AuraWorkerError("worker.createWorker must return a dedicated render worker.", "invalid-worker-option");
  }
  if (worker.fallback !== undefined && worker.fallback !== "error" && worker.fallback !== "main-thread") {
    throw new AuraWorkerError("worker.fallback must be 'error' or 'main-thread'.", "invalid-worker-option");
  }
  if (worker.disposeTimeoutMs !== undefined && (!Number.isFinite(worker.disposeTimeoutMs) || worker.disposeTimeoutMs < 0 || worker.disposeTimeoutMs > 2_147_483_647)) {
    throw new AuraWorkerError("worker.disposeTimeoutMs must be within the timer range.", "invalid-worker-option");
  }
  // The worker mounts the same app with these options (workerRenderApp.ts); a format registry holds functions, and an
  // XR session belongs to the page.
  for (const key of ["formatRegistry", "xr"] as const) {
    if (options[key] !== undefined) unsupported(`options.${key}`, "Use the main-thread renderer for this option.");
  }
  if (options.frameMode !== undefined && options.frameMode !== "async") {
    unsupported("options.frameMode", 'Use frameMode: "async" for worker rendering.');
  }
  if (normalizeCreateAppRendererOptions(options.renderer).mode !== "production") {
    unsupported("options.renderer.mode", "Use the production renderer.");
  }
  resolveBackendOptions(options.renderer);
  resolveDrawingPathOptions(options.renderer);
}

function validateWorkerScene(snapshot: AuraSceneSnapshot): void {
  if (!snapshot || snapshot.schema !== "aura3d-scene-snapshot/1.0" || !Array.isArray(snapshot.nodes)) {
    throw new AuraWorkerError("Worker scene must be an Aura3D scene snapshot.", "invalid-scene");
  }
  validateWorkerSceneGroups(snapshot);
  for (const node of snapshot.nodes) validateHdriNode(node);
  const eligibility = analyzeProductionBridgeEligibility(groups.flatten(snapshot.nodes));
  if (!eligibility.eligible) {
    throw new AuraWorkerError(`Worker renderer rejected this scene: ${eligibility.reasons.join("; ")}`, "backend-fallback", "recoverable");
  }
}

function cameraValuesEqual(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || depth > 3) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!cameraValuesEqual(a[i], b[i], depth + 1)) return false;
    }
    return true;
  }
  const recA = a as Record<string, unknown>;
  const recB = b as Record<string, unknown>;
  const keysA = Object.keys(recA);
  const keysB = Object.keys(recB);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    const k = keysA[i]!;
    if (!Object.prototype.hasOwnProperty.call(recB, k) || !cameraValuesEqual(recA[k], recB[k], depth + 1)) return false;
  }
  return true;
}

function cloneCameraValue<T>(value: T, depth = 0): T {
  if (!value || typeof value !== "object" || depth > 3) return value;
  if (Array.isArray(value)) return value.map((item) => cloneCameraValue(item, depth + 1)) as unknown as T;
  const out: Record<string, unknown> = {};
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec);
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i]!;
    out[k] = cloneCameraValue(rec[k], depth + 1);
  }
  return out as T;
}

function cloneCameraSpec(camera: AuraCameraSpec | undefined): AuraCameraSpec | undefined {
  return camera ? cloneCameraValue(camera) : undefined;
}

/** The options the worker's app mounts with. Everything else runs on the page or is sent separately. */
const WORKER_APP_OPTIONS = ["output", "quality", "performanceQuality", "effects", "lighting", "pixelRatio", "resize", "strict", "compat", "plainLook", "preserveDrawingBuffer", "accessibility"] as const;
function workerAppOptions(options: AuraCreateAppOptions): WorkerAppOptions {
  const picked: Record<string, unknown> = {};
  for (const key of ["renderer", ...WORKER_APP_OPTIONS] as const) if (options[key] !== undefined) picked[key] = options[key];
  return picked as WorkerAppOptions;
}

const MAX_PATCHES_IN_FLIGHT = 2;

function backendOf(value: AuraBackend | string | undefined): ReadyBackend | undefined {
  return value === "webgl2" || value === "webgpu" ? value : undefined;
}

function errorDetails(error: unknown): Extract<AuraReadyOutcome, { state: "failed" }> {
  const read = (key: string): unknown => {
    if ((typeof error !== "object" || error === null) && typeof error !== "function") return undefined;
    try { return Reflect.get(error, key); } catch { return undefined; }
  };
  const value = read("code");
  const messageValue = read("message");
  const code = typeof value === "string" && /^[\w.-]{1,80}$/.test(value) ? value : "worker-renderer-failed";
  const message = typeof messageValue === "string" ? sanitizeDiagnosticText(messageValue) : formatDiagnosticError(error);
  return { state: "failed", code, message };
}

export function createWorkerRootApp(
  target: AuraAppTarget,
  options: AuraCreateAppOptions,
  /** Creates the headless app that owns the page's physics (workerPhysics.ts). */
  createHeadless?: HeadlessAppFactory
): { readonly kind: "worker"; readonly app: AuraApp } | { readonly kind: "fallback"; readonly target: AuraAppTarget; readonly reason: string } {
  const workerOptions = options.worker;
  try { validateWorkerOptions(options); }
  catch (error) {
    if ((error as { code?: string })?.code === "worker-unsupported" && workerOptions?.fallback === "main-thread") {
      const details = errorDetails(error);
      return { kind: "fallback", target, reason: `${details.code}: ${details.message}` };
    }
    throw error;
  }
  const canvas = resolveCanvas(target);
  const fallback = (error: unknown) => {
    const details = errorDetails(error);
    if (workerOptions?.fallback !== "main-thread") throw error;
    return { kind: "fallback" as const, target: canvas ?? target, reason: `${details.code}: ${details.message}` };
  };
  if (!canvas || !supportsWorkerRendering(canvas)) {
    return fallback(new AuraWorkerError("Worker rendering requires a transferable canvas.", "worker-unsupported"));
  }
  if (typeof structuredClone !== "function") {
    return fallback(new AuraWorkerError("Worker rendering requires structuredClone.", "worker-unsupported"));
  }
  if (!isOffscreenCanvas(canvas) && typeof (canvas as HTMLCanvasElement).style === "object") applyWorkerCanvasCssDefaults(canvas as HTMLCanvasElement);

  const authoredScene = normalizeSceneSnapshot(options.scene);
  if (declaresScenePhysics(authoredScene) && !createHeadless) return fallback(new AuraWorkerError("Scene physics needs createAuraApp({ worker }).", "worker-unsupported"));
  const snapshot = withoutScenePhysics(authoredScene);
  try { validateWorkerScene(snapshot); }
  catch (error) { return fallback(error); }
  const rendererOptions = options.output === undefined
    ? options.renderer
    : { ...options.renderer, output: { ...options.renderer?.output, ...options.output } };
  normalizeCreateAppRendererOptions(rendererOptions);
  let diagnostics = createInitialDiagnostics(snapshot, rendererOptions);
  validateSceneAssets(snapshot, diagnostics.assets, undefined, options.assets?.variant, diagnostics.warnings);
  const shaderFailures = createShaderFailureStore();
  const assetScope = createAppAssetEventScope(options);
  const appLoading = createAppLoading(options.loading, assetScope.signal);
  bindAppLoading(assetScope, appLoading);
  const ratio = typeof options.pixelRatio === "number" ? options.pixelRatio : options.pixelRatio?.max;
  const measureSize = () => {
    if (options.resize === false) return { width: canvas.width, height: canvas.height, pixelRatio: 1 };
    const measured = measureWorkerCanvas(canvas);
    return { ...measured, pixelRatio: ratio ?? measured.pixelRatio };
  };
  try { workerCanvasBackingSize(measureSize()); }
  catch (error) { return fallback(error); }

  // Same flag resolution as the main-thread app (options first, then URL), so
  // the worker compiles the scene the main thread would have compiled.
  const qualityRebuild = options.qualityRebuild;
  const flagUrl = qualityRebuild?.allowUrlFlags === false || typeof location === "undefined" ? undefined : location.href;
  const hostFlags = qrFlagsWithAnimationMixer(resolveQrFlags({ options: qualityRebuild?.flags, url: flagUrl }), options.animation?.mixer);
  const renderFlags: AuraWorkerRenderFlags | undefined = qualityRebuild?.flags !== undefined || options.animation?.mixer !== undefined || flagUrl !== undefined
    ? {
        ...(qualityRebuild?.flags !== undefined ? { qualityRebuild: structuredClone(qualityRebuild.flags) } : {}),
        ...(options.animation?.mixer ? { animationMixer: options.animation.mixer } : {}),
        ...(flagUrl !== undefined ? { url: flagUrl } : {})
      }
    : undefined;

  let rawWorker: AuraWorkerHostEndpoint | undefined;
  try {
    rawWorker = workerOptions!.createWorker() as unknown as AuraWorkerHostEndpoint;
    if (!rawWorker || typeof rawWorker.postMessage !== "function" || typeof rawWorker.terminate !== "function"
      || typeof rawWorker.addEventListener !== "function" || typeof rawWorker.removeEventListener !== "function") {
      throw new AuraWorkerError("A dedicated worker endpoint is required.", "invalid-worker");
    }
  } catch (error) {
    try { rawWorker?.terminate?.(); } catch {}
    return fallback(error);
  }
  const ownedWorker = rawWorker;
  let terminated = false;
  const endpoint = {
    postMessage: ownedWorker.postMessage.bind(ownedWorker),
    addEventListener: ownedWorker.addEventListener.bind(ownedWorker),
    removeEventListener: ownedWorker.removeEventListener.bind(ownedWorker),
    terminate() { if (!terminated) { terminated = true; ownedWorker.terminate(); } }
  } as AuraWorkerHostEndpoint;

  let currentScene = snapshot;
  let mountedScene = snapshot;
  let mountedDiagnostics = diagnostics;
  let mountedSceneRevision = 1;
  let disposed = false;
  let paused = options.autoStart === false;
  let frame = 0;
  let time = 0;
  let alpha = 0;
  let backend: AuraBackend = "headless";
  let lost = false;
  let revision = 1;
  let sceneSerial = 0;
  let mountPending = true;
  let mounting = true;
  let failure: Extract<AuraReadyOutcome, { state: "failed" }> | undefined;
  let readiness = mountOutcome();
  let restoredAfterRecoveryFailure = false;
  let termination: AuraRenderTermination | undefined;
  let shutdown: Promise<void> | undefined;
  let pendingSteps = 0;
  let pendingCaptures = 0;
  let inputSnapshot: Pick<AuraWorkerInput, "pointers" | "keys" | "timestamp"> = { pointers: [], keys: [], timestamp: 0 };
  const inputs = new Set<ReturnType<typeof createGameInput>>();
  const lostListeners = new Set<() => void>();
  const restoredListeners = new Set<() => void>();
  const terminationListeners = new Set<(event: AuraRenderTermination) => void>();
  const cleanupFailures: unknown[] = [];

  const rendererErrorListeners = new Set<(event: { readonly code: string; readonly message: string }) => void>();
  const appendError = (message: string): void => {
    if (diagnostics.errors.length >= 128) diagnostics.errors.splice(0, diagnostics.errors.length - 127);
    diagnostics.errors.push(message);
    for (const listener of [...rendererErrorListeners]) { try { listener({ code: "renderer-error", message }); } catch { /* an observer cannot stop the app */ } }
  };
  const publishTermination = (event: AuraRenderTermination, remember: boolean) => {
    if (remember) termination = event;
    for (const listener of [...terminationListeners]) {
      if (disposed && event.state !== "disposed") break;
      if (terminationListeners.has(listener)) {
        try { listener(event); } catch (error) { appendError(formatDiagnosticError(error)); }
      }
    }
  };
  const reportFailure = (error: unknown, terminal = true) => {
    if (disposed) return;
    const actual = errorDetails(error);
    appendError(actual.message);
    if (terminal) {
      failure = actual;
      mounting = false;
      readiness.settle(actual);
      publishTermination({ ...actual, revision }, true);
    }
  };
  // 5.4: the worker sends its textured-material status when it changes (games wait on it before hiding a loader). Kept
  // even from frames presented while the host still settles the mount, since the worker sends each change once.
  let workerTexturedMaterials: WorkerFrameResult["texturedMaterials"];
  // 5.5.1: `diagnostics().fps` over the frames the worker presented (automatic and manual, not capture-only frames), on the
  // worker's own presentation clock when it reports one, so a busy host thread does not bunch the samples.
  const frameRate = createFrameRateMeter();
  let rendererInfo: AuraRendererInfo | undefined;
  let workerReport: WorkerFrameResult["report"];
  // Reads the diagnostics object of the scene mounted now.
  const overlay = !isOffscreenCanvas(canvas) && shouldRenderOverlay(options.diagnostics, authoredScene)
    ? createDiagnosticsOverlay(canvas as HTMLCanvasElement, new Proxy({} as typeof diagnostics, { get: (_target, key) => Reflect.get(diagnostics, key) as unknown }))
    : undefined;
  const hostNow = (): number => (typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now());
  const present = (result: WorkerFrameResult, advanceRuntime = true) => {
    if (!disposed && Array.isArray(result?.texturedMaterials)) workerTexturedMaterials = result.texturedMaterials;
    if (disposed || mounting || lost || failure) return;
    const actual = backendOf(result?.backend);
    if (!result || typeof result !== "object" || !actual || backendOf(backend) !== actual
      || !Number.isFinite(result.drawCalls) || result.drawCalls < 0
      || !Number.isSafeInteger(result.width) || result.width < 1
      || !Number.isSafeInteger(result.height) || result.height < 1
      || !Number.isFinite(result.time)
      || (result.deltaSeconds !== undefined && (!Number.isFinite(result.deltaSeconds) || result.deltaSeconds < 0))) {
      reportFailure(new AuraWorkerError("Worker returned an invalid or mismatched frame result.", "invalid-response"));
      return;
    }
    if (restoredAfterRecoveryFailure) {
      // The failed recovery stays observable until the restored owner actually
      // presents; subsequent readiness then describes that usable owner.
      restoredAfterRecoveryFailure = false;
      readiness = mountOutcome();
      readiness.renderer.settle({ state: "ready", stage: "renderer", backend: actual });
    }
    if (advanceRuntime) {
      frame += 1;
      time += result.deltaSeconds ?? 0;
      alpha = computeRuntimeAlpha(result.deltaSeconds ?? 0, 1 / 60);
      frameRate.sample(typeof result.presentedAt === "number" && Number.isFinite(result.presentedAt) ? result.presentedAt : hostNow());
      diagnostics.fps = frameRate.fps();
    }
    diagnostics.backend = actual;
    diagnostics.drawCalls = result.drawCalls;
    // Kept across a scene swap, which starts from the page's own estimate again.
    if (result.report) workerReport = result.report;
    if (workerReport && diagnostics.renderer && diagnostics.renderer.environment !== workerReport.environment) diagnostics.renderer = { ...diagnostics.renderer, ...workerReport };
    diagnostics.renderSize = [result.width, result.height];
    if (result.helperSamples) publishHelperPositions(mirror.nodes, result.helperSamples);
    for (const kind of ["warnings", "errors"] as const) {
      for (const message of result.messages?.[kind] ?? []) {
        if (diagnostics[kind].includes(message)) continue;
        if (kind === "errors") appendError(message); else diagnostics.warnings.push(message);
      }
    }
    if (result.info) rendererInfo = result.info;
    // The worker reads its device counters now and then; the draw and frame counts come with every frame.
    else if (rendererInfo) rendererInfo = { ...rendererInfo, render: { ...rendererInfo.render, calls: result.drawCalls, frame: rendererInfo.render.frame + 1 } };
    quality.follow(result.tier);
    syncLabelLayer(result.time, result.viewProjection);
    overlay?.update();
    readiness.firstFrame.settle({ state: "ready", stage: "first-frame", backend: actual });
  };
  const onDevice = (state: "lost" | "restored") => {
    if (disposed) return;
    if (state === "lost") {
      if (lost) return;
      restoredAfterRecoveryFailure = false;
      lost = true;
      mounting = mountPending;
      failure = { state: "failed", code: "device-lost", message: "The worker rendering device is lost." };
      readiness.settle(failure);
      publishTermination({ state: "device-lost", revision }, true);
      for (const listener of [...lostListeners]) {
        if (disposed) break;
        if (lostListeners.has(listener)) {
          try { listener(); } catch (error) { appendError(formatDiagnosticError(error)); }
        }
      }
      return;
    }
    if (!lost) return;
    restoredAfterRecoveryFailure = false;
    lost = false;
    failure = undefined;
    termination = undefined;
    revision += 1;
    readiness = mountOutcome();
    const actual = backendOf(worker?.backend ?? backend);
    if (actual) {
      backend = actual;
      diagnostics.backend = actual;
    }
    mounting = mountPending || !actual;
    if (!mounting && actual) readiness.renderer.settle({ state: "ready", stage: "renderer", backend: actual });
    for (const listener of [...restoredListeners]) {
      if (disposed) break;
      if (restoredListeners.has(listener)) {
        try { listener(); } catch (error) { appendError(formatDiagnosticError(error)); }
      }
    }
  };
  const syncWorkerBackend = (value: AuraBackend | undefined, deviceLost = false): void => {
    if (disposed) return;
    const actual = backendOf(value);
    if (!actual || actual === backendOf(backend)) return;
    backend = actual;
    diagnostics.backend = actual;
    if (!deviceLost && !mounting && !lost && !failure && !restoredAfterRecoveryFailure) {
      // A different renderer owns the scene; old first-frame waiters must not
      // be resolved by a frame from that new owner.
      readiness.settle({ state: "superseded" });
      revision += 1;
      readiness = mountOutcome();
      readiness.renderer.settle({ state: "ready", stage: "renderer", backend: actual });
    }
  };

  let worker: ReturnType<typeof createWorkerRenderer>;
  try {
    const hostCoarsePointer = isCoarsePointerDevice();
    const workerRendererOptions: WorkerAppRendererOptions = {
      canvas, worker: endpoint, scene: snapshot, renderer: rendererOptions, assets: options.assets, app: workerAppOptions(options), ...(renderFlags ? { flags: renderFlags } : {}),
      ...(hostCoarsePointer ? { coarsePointer: true } : {}),
      autoStart: options.autoStart, resize: options.resize, size: measureSize(), measureSize,
      disposeTimeoutMs: workerOptions?.disposeTimeoutMs,
      onFrame: present, onCaptureFrame: (result) => present(result, false), onDevice, onBackend: syncWorkerBackend,
      prepareLocalScene: (nextScene, sceneVersion, nextBackend, textures) => {
        // This runs while the worker can still roll back its candidate. Do
        // not expose the mirror until its separate commit message arrives.
        if (sceneVersion <= mountedSceneRevision) throw new AuraWorkerError("Worker proposed a stale scene revision.", "invalid-scene-sync", "recoverable");
        validateWorkerScene(nextScene);
        const nextDiagnostics = createInitialDiagnostics(nextScene, rendererOptions);
        validateSceneAssets(nextScene, nextDiagnostics.assets, undefined, options.assets?.variant, nextDiagnostics.warnings);
        const actual = backendOf(nextBackend);
        if (!actual) throw new AuraWorkerError("Worker reported an invalid scene backend.", "invalid-scene-sync", "recoverable");
        return () => {
          if (disposed) {
            for (const handle of textures) { try { handle.dispose(); } catch (error) { cleanupFailures.push(error); } }
            return;
          }
          if (sceneVersion <= mountedSceneRevision) throw new AuraWorkerError("Worker committed a stale scene revision.", "invalid-scene-sync");
          // Published mirrors are ordinary host-side scene handles. Callers
          // may retain them across later replacements; never retire them on
          // the worker's behalf.
          mountedSceneRevision = sceneVersion;
          mountedScene = nextScene;
          mountedDiagnostics = nextDiagnostics;
          backend = actual;
          mountedDiagnostics.backend = actual;
          diagnostics.backend = actual;
          if (!mountPending) {
            currentScene = mountedScene;
            diagnostics = mountedDiagnostics;
            rebindLabelLayer(currentScene);
            if (!mounting && !lost && !failure && !restoredAfterRecoveryFailure) {
              readiness.settle({ state: "superseded" });
              revision += 1;
              readiness = mountOutcome();
              readiness.renderer.settle({ state: "ready", stage: "renderer", backend: actual });
            }
          }
        };
      },
      onError: (error) => {
        if (disposed) return;
        const deviceLost = error.code === "device-lost" && error.severity === "recoverable";
        if (error.severity === "recoverable") syncWorkerBackend(worker?.backend, deviceLost);
        if (deviceLost) onDevice("lost");
        else reportFailure(error, error.severity === "terminal");
      },
      appLoading,
      // Through the app's own channel, which also tells `ready()` that the worker is still loading.
      onAssetProgress: (event) => assetScope.emitProgress(event),
      onAssetError: (event) => assetScope.emitError(event),
      onModelState: (reports) => { if (!disposed) mirror.models.receive(reports); },
      onModelResult: (result) => { if (!disposed) { mirror.models.settle(result); appRequests.settle(result); } },
      onShaderFailure(failure) {
        if (disposed) return;
        const { first, record } = recordShaderFailure(failure, shaderFailures);
        if (first) for (const listener of [...shaderFailures.listeners]) {
          try { listener(record); } catch { /* a throwing observer does not stop the others */ }
        }
      },
      onDegradation(degradation) {
        const text = `[${degradation.code}] ${degradation.message}`;
        if (!diagnostics.warnings.includes(text)) diagnostics.warnings.push(text);
        options.onDegradation?.(degradation);
      },
      onInput: (input) => {
        if (!disposed) inputSnapshot = { pointers: input.pointers.map((pointer) => ({ ...pointer })), keys: [...input.keys], timestamp: input.timestamp };
      }
    };
    worker = createWorkerRenderer(workerRendererOptions);
  } catch (error) {
    try { endpoint?.terminate?.(); } catch {}
    if (!workerCanvasTransferAttempted(canvas)) return fallback(error);
    throw error;
  }
  // `resize: false`: the author sizes the backing store by assigning canvas.width/height, as on the main thread
  // (authoredBackingResize). The transferred page canvas would throw on those writes; forward them to the worker.
  const releaseAuthoredSize = options.resize === false && !isOffscreenCanvas(canvas) && workerCanvasTransferAttempted(canvas)
    ? forwardAuthoredCanvasSize(canvas as HTMLCanvasElement, (size) => {
        if (disposed) return;
        void worker.resize({ ...size, pixelRatio: 1 }).catch((error: unknown) => {
          if (!disposed && (error as AuraWorkerError)?.code !== "disposed") appendError(errorDetails(error).message);
        });
      })
    : undefined;

  const markReady = (serial: number) => {
    if (disposed || serial !== sceneSerial) return;
    const actual = backendOf(worker.backend);
    if (!actual) {
      reportFailure(new AuraWorkerError("Worker did not report an active rendering backend.", "invalid-response"));
      return;
    }
    backend = actual;
    currentScene = mountedScene;
    diagnostics = mountedDiagnostics;
    diagnostics.backend = actual;
    mountPending = false;
    if (lost) return;
    mounting = false;
    failure = undefined;
    readiness.renderer.settle({ state: "ready", stage: "renderer", backend: actual });
  };
  const initial = worker.ready.then(
    () => markReady(0),
    (error: unknown) => { if (!disposed && sceneSerial === 0) { mountPending = false; reportFailure(error); } }
  );
  let tail: Promise<void> = initial;
  const enqueue = <T>(operation: () => Promise<T>, detectDeviceLoss = true): Promise<T> => {
    const result = tail.then(async () => {
      if (disposed) throw new AuraWorkerError("Worker app is disposed.", "disposed");
      return operation();
    }).catch((error: unknown) => {
      if (!disposed && error instanceof AuraWorkerError) {
        if (detectDeviceLoss && error.code === "device-lost" && error.severity === "recoverable") onDevice("lost");
        else if (error.severity === "terminal" && !failure) reportFailure(error);
      }
      throw error;
    });
    tail = result.then(() => undefined, () => undefined);
    return result;
  };
  const requireRenderer = () => {
    if (disposed) throw new AuraWorkerError("Worker app is disposed.", "disposed");
    if (failure) throw new AuraWorkerError(failure.message, failure.code, lost ? "recoverable" : "terminal");
    if (mounting || !backendOf(backend)) throw new AuraWorkerError("Worker renderer is not ready.", "not-initialized");
  };
  const control = (operation: () => Promise<void>) => {
    void enqueue(operation).catch((error: unknown) => reportFailure(error, (error as AuraWorkerError)?.severity !== "recoverable"));
  };

  // ── K1: host mirror + patch queue ─────────────────────────────────────────
  // ── Physics: a headless page app, made when the scene declares bodies or the game asks for app.physics ──
  let physicsHost: WorkerPhysicsHost | undefined;
  let physicsScene = (): AuraSceneSnapshot => authoredScene;
  const requirePhysics = (): WorkerPhysicsHost => {
    if (disposed) throw new AuraWorkerError("Worker app is disposed.", "disposed");
    if (!createHeadless) return unsupported("app.physics", "Create the app with createAuraApp({ worker }).");
    return physicsHost ??= createWorkerPhysicsHost(createHeadless, physicsScene(), options);
  };
  const onNodeWrite = (id: string, member: string, args: readonly unknown[]): void => physicsHost?.write(id, member, args);
  if (declaresScenePhysics(authoredScene)) requirePhysics();
  const nodeBodies: WorkerNodeBodies = {
    add: (node, addOptions) => { if (physicsHost || (node as { readonly physics?: unknown }).physics) requirePhysics().add(node, addOptions); },
    remove: (id) => physicsHost?.remove(id),
    clear: () => physicsHost?.clear()
  };
  let mirror: AuraWorkerNodeMirror = createWorkerNodeMirror(snapshot, hostFlags, onNodeWrite, nodeBodies);
  // Without declared bodies the page's physics is made later, from the scene as it is then.
  physicsScene = () => mirror.scene;
  let sentCamera = cloneCameraSpec(snapshot.camera);
  let labelLayer = !isOffscreenCanvas(canvas) ? createSceneLabelLayer(canvas as HTMLCanvasElement, snapshot) : undefined;
  if (labelLayer) prefetchLabelBurnIn();
  const rebindLabelLayer = (nextSnapshot: AuraSceneSnapshot): void => {
    try { labelLayer?.dispose(); } catch { /* overlay cleanup is best effort */ }
    labelLayer = !disposed && !isOffscreenCanvas(canvas)
      ? createSceneLabelLayer(canvas as HTMLCanvasElement, nextSnapshot)
      : undefined;
  };
  const syncLabelLayer = (renderTimeMs: number, vp?: Float32Array | readonly number[]): void => {
    if (!labelLayer || disposed) return;
    try {
      labelLayer.setLabels(worldLabelsFromSnapshot(currentScene, mirror.registry));
      labelLayer.setOcclusionTest(createSceneLabelOcclusionTest(
        currentScene,
        resolveCameraFrame(currentScene, currentScene.camera, renderTimeMs, mirror.registry).eye,
        mirror.registry
      ));
      const matrix = vp instanceof Float32Array
        ? vp
        : Array.isArray(vp) && vp.length === 16
          ? Float32Array.from(vp)
          : app.viewProjection!();
      labelLayer.update(matrix);
      diagnostics.labels = labelLayer.snapshot();
      const flatNodes = groups.flatten(currentScene.nodes);
      const labelNodes = flatNodes.filter((node): node is AuraLabelNode => node.kind === "label");
      diagnostics.labelTelemetry = collectLabelTelemetry(labelNodes, diagnostics.labels);
      diagnostics.textBuckets = summarizeTextBuckets({
        accessibleDom: labelNodes.filter((node) => node.label === "hud").length,
        worldAnchoredPlaced: diagnostics.labels.filter((label) => label.visible).length,
        sdfTexts: flatNodes.filter((node) => node.kind === "primitive" && node.text3D?.backend === "sdf").length
      });
    } catch {
      /* host DOM overlay projection is best-effort and never terminates worker rendering */
    }
  };
  /** Queue the mirror's ops (and a changed camera spec) as one patch message, in call order. */
  // Backpressure: while a patch is in flight, host frames keep coalescing
  // into the mirror queue instead of posting (a slow worker would otherwise
  // fill its request queue). Explicit steps force a flush up to MAX_PATCHES_IN_FLIGHT.
  let patchesInFlight = 0;
  // A scene replacement is posted through the request queue, so it can still
  // be waiting there when new-scene ops are recorded. Those ops are held until
  // the replacement settles; posted earlier they would land on the old
  // registry (and be lost with it, or fail on unknown ids).
  let sceneReplacementsPending = 0;
  // 5.4: app-level calls (setOutput, post.setEffect/setEffectEnabled) ride the patch stream after the node ops.
  // They are not scene-scoped, so a scene replacement keeps them.
  let appOps: WorkerNodePatchOp[] = [];
  const appRequests = createWorkerModelHandles((op) => {
    if (disposed) return;
    appOps.push({ ...op, args: structuredClone(op.args) });
    flushPatches();
  });
  const quality = createWorkerQuality((call, args) => queueAppCall(call, args), normalizedTier(options));
  const appTextureIds = collectWorkerTextureIds(workerAppOptions(options));
  const syncCameraIntoMirror = (): void => {
    const currentCamera = mirror.scene.camera;
    if (!cameraValuesEqual(currentCamera, sentCamera)) {
      sentCamera = cloneCameraSpec(currentCamera);
      mirror.setCamera(currentCamera);
    }
  };
  const queueAppCall = (call: WorkerAppCall, args: readonly unknown[]): void => {
    if (disposed) return;
    // Textures in app calls (an output LUT, an environment) outlive the scene, so they are known apart from its own.
    const op: WorkerNodePatchOp = { app: call, args: structuredClone(snapshotWorkerPatchArgs(args, appTextureIds)) };
    const key = coalesceKey(op);
    if (key !== undefined) {
      for (let i = appOps.length - 1; i >= 0; i -= 1) {
        if (coalesceKey(appOps[i]!) === key) {
          appOps.splice(i, 1);
          break;
        }
      }
    }
    appOps.push(op);
    flushPatches();
  };
  // A page render source (attachRootRenderSource) is read once per host frame, not on every flush.
  const readRenderSource = isOffscreenCanvas(canvas) ? undefined : createWorkerRenderSourceReader(canvas as HTMLCanvasElement, appendError);
  let renderSourceDue = false;
  const nothingPending = (): boolean => mirror.pending === 0 && appOps.length === 0 && !renderSourceDue;
  const drainPendingPatchOps = (): WorkerNodePatchOp[] => {
    syncCameraIntoMirror();
    if (nothingPending()) return [];
    const ops = mirror.drain();
    if (renderSourceDue) {
      renderSourceDue = false;
      const source = readRenderSource?.();
      if (source) ops.push({ renderSource: source });
    }
    if (appOps.length) { ops.push(...appOps); appOps = []; }
    return ops;
  };
  const flushPatches = (force = false): Promise<void> | undefined => {
    if (disposed) return undefined;
    syncCameraIntoMirror();
    if (nothingPending() || sceneReplacementsPending > 0) return undefined;
    if (!force && patchesInFlight > 0) return undefined;
    if (force && patchesInFlight >= MAX_PATCHES_IN_FLIGHT) return undefined;
    const ops = drainPendingPatchOps();
    if (ops.length === 0) return undefined;
    // Posted now (not when the queue reaches it) so ops always precede any
    // later scene replacement; earlier replacements are awaited above.
    // createWorkerRenderer always provides patch (optional only in the public interface type).
    const sent = worker.patch!(ops as readonly AuraWorkerNodePatchOp[]);
    patchesInFlight += 1;
    // Ops that coalesced while this patch was in flight go out as soon as it
    // returns, so the last changes arrive even when no further frame runs
    // (a paused game, a removed frame callback).
    void sent.finally(() => { patchesInFlight -= 1; if (patchesInFlight === 0) flushPatches(); }).catch(() => undefined);
    void sent.catch((error: unknown) => {
      if (disposed) return;
      if ((error as AuraWorkerError)?.code === "disposed" || (error as AuraWorkerError)?.code === "cancelled") return;
      appendError(errorDetails(error).message);
    });
    return sent;
  };

  // ── K2: host-side frame callbacks (game logic, camera rigs) ──────────────
  const frameCallbacks = new Set<AuraFrameCallback>();
  let logicFrame = 0;
  let logicTime = 0;
  const runCallbacks = (dt: number, source: AuraFrameInfo["source"]): void => {
    logicFrame += 1;
    logicTime += dt;
    const info: AuraFrameInfo = { dt, fixedDt: 1 / 60, time: logicTime, frame: logicFrame, alpha: 1, paused, source, substep: 1, substeps: 1 };
    for (const callback of [...frameCallbacks]) {
      if (!frameCallbacks.has(callback)) continue;
      callback(info);
    }
    physicsHost?.step(dt, mirror.nodes);
    renderSourceDue = readRenderSource !== undefined;
  };
  // A synchronous app.step() presents through at most one in-flight manual
  // worker frame; further steps coalesce into the next one.
  let presentInFlight = false;
  let presentQueuedDt: number | undefined;
  const requestPresent = (dt: number): void => {
    if (presentInFlight) { presentQueuedDt = (presentQueuedDt ?? 0) + dt; return; }
    presentInFlight = true;
    flushPatches(true);
    void enqueue(async () => {
      requireRenderer();
      if (sceneReplacementsPending === 0) {
        const remaining = drainPendingPatchOps();
        if (remaining.length > 0) await worker.patch!(remaining as readonly AuraWorkerNodePatchOp[]);
      }
      await worker.flushInput();
      const result = await worker.step(dt, (time + dt) * 1000);
      present(result);
    }).catch((error: unknown) => {
      if (!disposed && (error as AuraWorkerError)?.severity === "recoverable") appendError(errorDetails(error).message);
    }).finally(() => {
      presentInFlight = false;
      const next = presentQueuedDt;
      presentQueuedDt = undefined;
      if (next !== undefined && !disposed) requestPresent(next);
    });
  };
  // Host loop for apps that own their automatic loop: rAF → callbacks → patch.
  // The worker presents on its own clock; the host never waits for it.
  let hostLoopHandle: number | undefined;
  let hostLoopLast: number | undefined;
  const hostLoopWanted = (): boolean => !disposed && !paused && options.autoStart !== false
    && (frameCallbacks.size > 0 || physicsHost !== undefined) && typeof requestAnimationFrame === "function";
  const hostLoopTick = (now: number): void => {
    hostLoopHandle = undefined;
    if (!hostLoopWanted()) { hostLoopLast = undefined; return; }
    const dt = hostLoopLast === undefined ? 1 / 60 : Math.min(0.1, Math.max(0, (now - hostLoopLast) / 1000));
    hostLoopLast = now;
    try { runCallbacks(dt, "raf"); }
    catch (error) { appendError(errorDetails(error).message); }
    flushPatches();
    scheduleHostLoop();
  };
  const scheduleHostLoop = (): void => {
    if (hostLoopHandle === undefined && hostLoopWanted()) hostLoopHandle = requestAnimationFrame(hostLoopTick);
  };
  const stopHostLoop = (): void => {
    if (hostLoopHandle !== undefined && typeof cancelAnimationFrame === "function") cancelAnimationFrame(hostLoopHandle);
    hostLoopHandle = undefined;
    hostLoopLast = undefined;
  };
  const canvasCssSize = (): { width: number; height: number } => {
    const cached = readWorkerCanvasCssSize(canvas);
    if (cached && cached.width > 0 && cached.height > 0) return cached;
    const rect = typeof (canvas as HTMLCanvasElement).getBoundingClientRect === "function" ? (canvas as HTMLCanvasElement).getBoundingClientRect() : undefined;
    const width = rect?.width || (canvas as HTMLCanvasElement).clientWidth || diagnostics.renderSize?.[0] || canvas.width;
    const height = rect?.height || (canvas as HTMLCanvasElement).clientHeight || diagnostics.renderSize?.[1] || canvas.height;
    return { width, height };
  };

  const app: AuraApp = {
    async exportScene() { throw new Error("Scene export requires access to the mounted renderer on the app thread"); },
    loading: appLoading.api,
    canvas,
    execution: { requested: "worker", active: "worker" },
    get scene() { return currentScene; },
    get backend() { return backend; },
    get nodes() { return mirror.nodes; },
    get physics() { const { physics } = requirePhysics(); scheduleHostLoop(); return physics; },
    get compute(): never { return unsupported("app.compute", "Use a main-thread app for compute."); },
    get runtime() { return { paused, frame, time, fixedDt: 1 / 60, alpha }; },
    setScene(next) {
      if (disposed) throw new AuraWorkerError("Worker app is disposed.", "disposed");
      if (lost) throw new AuraWorkerError("Worker device is lost; recover it before replacing the scene.", "device-lost", "recoverable");
      if (pendingSteps || pendingCaptures) throw new AuraWorkerError("Wait for stepAsync() and screenshotAsync() before replacing the scene.", "worker-busy", "recoverable");
      const nextAuthored = normalizeSceneSnapshot(next);
      const nextSnapshot = withoutScenePhysics(nextAuthored);
      validateWorkerScene(nextSnapshot);
      const nextDiagnostics = createInitialDiagnostics(nextSnapshot, rendererOptions);
      validateSceneAssets(nextSnapshot, nextDiagnostics.assets, undefined, options.assets?.variant, nextDiagnostics.warnings);
      restoredAfterRecoveryFailure = false;
      readiness.settle({ state: "superseded" });
      const previousRevision = revision;
      revision += 1;
      sceneSerial += 1;
      const serial = sceneSerial;
      readiness = mountOutcome();
      mountPending = true;
      mounting = true;
      failure = undefined;
      termination = undefined;
      // app.scene keeps the mounted snapshot until the worker acknowledges the
      // replacement (onCommit, then markReady publish it); a rejected or
      // superseded request never becomes visible as the current scene.
      diagnostics = nextDiagnostics;
      diagnostics.backend = backend;
      // Queued ops target the old scene; the worker drops its registry with it.
      mirror.dispose();
      physicsScene = () => nextAuthored;
      physicsHost?.setScene(nextAuthored);
      if (declaresScenePhysics(nextAuthored)) requirePhysics();
      mirror = createWorkerNodeMirror(nextSnapshot, hostFlags, onNodeWrite, nodeBodies);
      physicsScene = () => mirror.scene;
      sentCamera = cloneCameraSpec(nextSnapshot.camera);
      publishTermination({ state: "superseded", revision: previousRevision }, false);
      sceneReplacementsPending += 1;
      // Release held ops inside the queued operation, so they are posted
      // before any later queued request (a stepAsync frame) starts.
      const releaseHeldPatches = () => { sceneReplacementsPending -= 1; if (sceneReplacementsPending === 0) flushPatches(); };
      void enqueue(async () => {
       try {
        // The page's node handles and app extensions for kinds the first scene did not have (instances, effects, world).
        await ensureOptionalLanesForScene(nextAuthored.nodes);
        if (serial !== sceneSerial) return;
        try {
          await worker.setScene(nextSnapshot, {
            onCommit(sceneVersion) {
              if (sceneVersion === undefined || sceneVersion <= mountedSceneRevision) return;
              mountedSceneRevision = sceneVersion;
              mountedScene = nextSnapshot;
              mountedDiagnostics = nextDiagnostics;
              if (!disposed && serial === sceneSerial) {
                currentScene = nextSnapshot;
                rebindLabelLayer(nextSnapshot);
              }
            }
          });
        } catch (error) {
          // A device-lost error can describe the rejected candidate, not the
          // restored owner; its actual state arrives through device events.
          if (!(error instanceof AuraWorkerError) || error.severity !== "recoverable") throw error;
          if (disposed || serial !== sceneSerial) return;
          mountPending = false;
          currentScene = mountedScene;
          diagnostics = mountedDiagnostics;
          reportFailure(error, false);
          // Existing waiters must learn that the requested replacement failed;
          // the restored renderer gets a fresh, usable readiness generation.
          readiness.settle(errorDetails(error));
          if (!lost && !failure) {
            revision += 1;
            readiness = mountOutcome();
            markReady(serial);
          }
          return;
        }
        // A superseded request can still have reached the worker. Its versioned
        // commit above remains the rollback owner unless a newer local commit
        // has already arrived.
        if (!disposed && serial === sceneSerial && currentScene !== nextSnapshot) rebindLabelLayer(nextSnapshot);
        markReady(serial);
       } finally { releaseHeldPatches(); }
      }).catch((error: unknown) => {
        if (!disposed && serial === sceneSerial) { mountPending = false; if (!failure) reportFailure(error); }
      });
    },
    setPerformanceQuality(settings) { queueAppCall("setPerformanceQuality", [validateRootPerformanceQuality(settings)]); },
    // 5.4: output and runtime post controls are replayed in the worker (between frames, like node patches).
    setOutput(output) {
      const patch = { ...normalizeOutputToneMapping(output, "app.setOutput") };
      for (const key of Object.keys(patch) as (keyof typeof patch)[]) if (patch[key] === undefined) delete patch[key];
      queueAppCall("setOutput", [patch]);
    },
    // Callbacks run on the main thread; node changes they make reach the
    // worker as one patch per frame.
    onFrame(callback) {
      if (disposed) return () => {};
      frameCallbacks.add(callback);
      scheduleHostLoop();
      return () => { frameCallbacks.delete(callback); };
    },
    offFrame(callback) { frameCallbacks.delete(callback); },
    input(inputOptions) {
      if (disposed) throw new AuraWorkerError("Worker app is disposed.", "disposed");
      const controller = createGameInput(inputOptions);
      inputs.add(controller);
      return controller;
    },
    workerInput() { return structuredClone(inputSnapshot); },
    pause() { if (!disposed && !paused) { paused = true; stopHostLoop(); control(() => worker.pause()); } },
    resume() { if (!disposed && paused) { paused = false; control(() => worker.resume()); scheduleHostLoop(); } },
    ready() { return watchReadyStall(readiness.renderer.promise.then(() => physicsHost?.ready()), {
      subscribeActivity: (onActivity) => assetScope.subscribe({ onAssetProgress: onActivity, onAssetError: onActivity })
    }); },
    readiness(readinessOptions: AuraReadinessOptions = {}) {
      if (disposed) return Promise.resolve({ state: "disposed" });
      if (readinessOptions.signal?.aborted) return Promise.resolve({ state: "cancelled" });
      if (failure) return Promise.resolve(failure);
      return waitForOutcome(readinessOptions.stage === "first-frame" ? readiness.firstFrame.promise : readiness.renderer.promise, readinessOptions.signal);
    },
    async readyStrict(readinessOptions = {}) {
      const outcome = await app.readiness(readinessOptions);
      if (outcome.state === "ready") return outcome;
      const error = new Error(outcome.state === "failed" ? outcome.message : `Aura3D readiness ${outcome.state}.`);
      error.name = outcome.state === "cancelled" ? "AbortError" : "AuraReadinessError";
      Object.assign(error, { code: outcome.state === "failed" ? outcome.code : outcome.state });
      throw error;
    },
    onRenderTermination(listener) {
      if (disposed) return () => {};
      terminationListeners.add(listener);
      return () => { terminationListeners.delete(listener); };
    },
    renderTermination: () => termination,
    onDeviceLost(listener) {
      if (!disposed) lostListeners.add(listener);
      return () => { lostListeners.delete(listener); };
    },
    onDeviceRestored(listener) {
      if (!disposed) restoredListeners.add(listener);
      return () => { restoredListeners.delete(listener); };
    },
    deviceLost: () => lost,
    recoverWorker() {
      // The worker reports the restored owner's device state independently
      // of the error raised by a failed recovery candidate.
      return enqueue(async () => {
        if (!lost) return;
        const serial = sceneSerial;
        mountPending = true;
        try {
          await worker.recover();
          markReady(serial);
        } catch (error) {
          if (!disposed && serial === sceneSerial) {
            mountPending = false;
            if (!lost && !failure) {
              if (error instanceof AuraWorkerError && error.severity === "recoverable") {
                const actual = backendOf(worker.backend);
                if (!actual) {
                  reportFailure(new AuraWorkerError("Worker did not report an active rendering backend.", "invalid-response"));
                  throw error;
                }
                backend = actual;
                diagnostics.backend = actual;
                // The recovery attempt failed, but its previous renderer was
                // restored. Keep the failed outcome observable without
                // terminating that usable renderer.
                reportFailure(error, false);
                mounting = false;
                readiness.settle(errorDetails(error));
                restoredAfterRecoveryFailure = true;
              } else reportFailure(error);
            }
          }
          throw error;
        }
      }, false);
    },
    /** Run frame callbacks on the host and send their changes; nothing is presented. */
    advance(dt = 1 / 60) {
      if (!Number.isFinite(dt) || dt < 0) throw new RangeError("advance requires a finite non-negative delta.");
      if (disposed) throw new AuraWorkerError("Worker app is disposed.", "disposed");
      runCallbacks(dt, "manual");
      flushPatches(false);
    },
    /**
     * Run frame callbacks synchronously, then present asynchronously: a
     * running worker presents on its own clock; a paused one gets one manual
     * frame (steps issued while it is in flight coalesce).
     */
    step(dt = 1 / 60) {
      if (!Number.isFinite(dt) || dt < 0) throw new RangeError("step requires a finite non-negative delta.");
      if (disposed) throw new AuraWorkerError("Worker app is disposed.", "disposed");
      runCallbacks(dt, "manual");
      // Coalesce like the host loop; a manual present below flushes first.
      flushPatches();
      if (paused && !mounting && !failure && !lost) requestPresent(dt);
    },
    stepAsync(dt = 1 / 60) {
      if (!Number.isFinite(dt) || dt < 0) return Promise.reject(new RangeError("stepAsync requires a finite non-negative delta."));
      if (disposed) return Promise.reject(new AuraWorkerError("Worker app is disposed.", "disposed"));
      pendingSteps += 1;
      flushPatches(true);
      return enqueue(async () => {
        requireRenderer();
        if (sceneReplacementsPending === 0) {
          const remaining = drainPendingPatchOps();
          if (remaining.length > 0) await worker.patch!(remaining as readonly AuraWorkerNodePatchOp[]);
        }
        await worker.flushInput();
        requireRenderer();
        const result = await worker.step(dt, (time + dt) * 1000);
        present(result);
        requireRenderer();
      }).finally(() => { pendingSteps -= 1; });
    },
    diagnostics: () => snapshotDiagnostics(workerTexturedMaterials && diagnostics.renderer
      ? { ...diagnostics, renderer: { ...diagnostics.renderer, runtime: { ...diagnostics.renderer.runtime, texturedMaterials: workerTexturedMaterials } } }
      : diagnostics, shaderFailures),
    // Runtime and node evidence come from the host mirror; render evidence stays in the worker.
    evidence(evidenceOptions = {}) {
      return collectGameRuntimeEvidence({ runtime: app.runtime, nodes: mirror.registry }, evidenceOptions);
    },
    /** K3: nearest node under a canvas CSS-pixel point, from the host mirror (no worker round trip). */
    pick(x, y, pickOptions) {
      if (disposed) return undefined;
      return mirror.pick(x, y, canvasCssSize(), { time: time * 1000, ...pickOptions });
    },
    viewProjection() {
      const size = canvasCssSize();
      return mirror.viewProjection(size.width / Math.max(1, size.height), time * 1000);
    },
    get info() { return rendererInfo; },
    async precompile(snapshotOrOptions, precompileOptions) {
      const requested = precompileOptions ?? (snapshotOrOptions && !("schema" in snapshotOrOptions) ? snapshotOrOptions as import("../nodes/types/runtime.js").AuraPrecompileOptions : undefined);
      const { signal, ...sent } = requested ?? {};
      signal?.throwIfAborted();
      const work = appRequests.request<import("../nodes/types/runtime.js").AuraPrecompileResult>(WORKER_APP_MODEL, "precompile", [sent]);
      if (!signal) return work;
      return new Promise((resolve, reject) => {
        const abort = (): void => reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
        work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
      });
    },
    async capture(captureOptions) {
      const { dataUrl } = await app.screenshotAsync!();
      const image = await decodePngDataUrl(dataUrl);
      if (captureOptions?.type === "image-bitmap") return image;
      image.close();
      return pngBlob(dataUrl);
    },
    setOutputOverlay(overlaySpec) { queueAppCall("setOutputOverlay", [overlaySpec]); return { applied: !disposed, ...(disposed ? { reason: "disposed" as const } : {}) }; },
    setPixelRatio(value) { queueAppCall("setPixelRatio", [value]); },
    setClearColor(color, clearAlpha) { queueAppCall("setClearColor", [color, clearAlpha]); },
    cutCamera() { queueAppCall("cutCamera", []); },
    onShaderError: (listener) => onShaderFailure(listener, shaderFailures),
    onRendererError(listener) {
      rendererErrorListeners.add(listener);
      return () => { rendererErrorListeners.delete(listener); };
    },
    screenshot(): never { return unsupported("app.screenshot", "Use await app.screenshotAsync() for worker rendering."); },
    screenshotAsync(screenshotOptions) {
      if (disposed) return Promise.reject(new AuraWorkerError("Worker app is disposed.", "disposed"));
      pendingCaptures += 1;
      return enqueue(async () => {
        const burnIn = screenshotOptions?.includeLabels === true ? await loadLabelBurnIn() : undefined;
        requireRenderer();
        const capture = await worker.screenshotAsync();
        requireRenderer();
        const actual = backendOf(backend)!;
        diagnostics.renderSize = [capture.width, capture.height];
        readiness.firstFrame.settle({ state: "ready", stage: "first-frame", backend: actual });
        /*
         * The worker renders pixels; the label layer lives on this page. Burn in the labels the host projected
         * for the latest presented worker frame, which is the state the worker just re-rendered.
         */
        const labels = diagnostics.labels;
        if (!burnIn || isOffscreenCanvas(canvas) || !labels?.some((label) => label.visible)) return capture;
        const frame = await decodePngDataUrl(capture.dataUrl);
        try {
          return burnIn.screenshotWithLabels(frame, capture.width, capture.height, labels, labelLayerViewport(canvas as HTMLCanvasElement));
        } finally { frame.close(); }
      }).finally(() => { pendingCaptures -= 1; });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unbindAppAssetEventScope(app);
      stopHostLoop();
      releaseAuthoredSize?.();
      try { labelLayer?.dispose(); } catch (error) { cleanupFailures.push(error); }
      labelLayer = undefined;
      frameCallbacks.clear();
      workerChains.dispose();
      for (const release of extensionDisposers.splice(0)) { try { release(); } catch (error) { cleanupFailures.push(error); } }
      mirror.dispose();
      appRequests.dispose();
      try { physicsHost?.dispose(); } catch (error) { cleanupFailures.push(error); }
      try { overlay?.dispose(); } catch (error) { cleanupFailures.push(error); }
      readiness.settle({ state: "disposed" });
      publishTermination({ state: "disposed", revision }, true);
      for (const controller of inputs) { try { controller.dispose(); } catch (error) { cleanupFailures.push(error); } }
      inputs.clear();
      lostListeners.clear();
      restoredListeners.clear();
      terminationListeners.clear();
      unregisterAuraApp(app);
      shutdown = worker.disposeStrict().then(
        () => { if (cleanupFailures.length) throw new AggregateError(cleanupFailures, "Worker app input cleanup failed."); },
        (error: unknown) => {
          if (cleanupFailures.length) throw new AggregateError([error, ...cleanupFailures], "Worker app cleanup failed.");
          throw error;
        }
      );
      void shutdown.catch((error: unknown) => { appendError(errorDetails(error).message); });
    },
    async disposeAsync() {
      app.dispose();
      await shutdown;
    }
  };
  // 5.4: `app.post` (runtime effect overrides, custom passes, uniforms) is replayed in the worker's post surface.
  let postPassToken = 0;
  const workerChains = createWorkerHostChains(queueAppCall);
  const post: MountedPostSurface = {
    setChain: workerChains.setChain,
    addChain: workerChains.addChain,
    setEffect(name, patch) { checkRuntimePostEffect(name, patch, undefined); queueAppCall("post.setEffect", [name, patch]); },
    setEffectEnabled(name, enabled) { checkRuntimePostEffect(name, undefined, enabled); queueAppCall("post.setEffectEnabled", [name, enabled]); },
    setQualityTier(tier) { queueAppCall("post.setQualityTier", [tier]); },
    setPassUniform(passName, key, value) { queueAppCall("post.setPassUniform", [passName, key, value]); },
    addPostPass(pass) {
      const token = ++postPassToken;
      queueAppCall("post.addPostPass", [token, pass]);
      let released = false;
      return () => { if (!released) { released = true; queueAppCall("post.removePostPass", [token]); } };
    }
  };
  Object.assign(app, { post, quality, addPostPass: post.addPostPass, setPassUniform: post.setPassUniform, setQualityTier: post.setQualityTier });
  // 5.4: `app.atmosphere` (setFog / setSky / setWetness) is replayed in the worker's PRD-07 atmosphere. Without it a
  // worker app had no atmosphere member, so `app.atmosphere?.setFog(...)` was skipped (Craterline GP's sector haze).
  // state() answers from the host copy of the last values set.
  const atmosphereMirror = new StubAppAtmosphere();
  const atmosphere: AuraAppAtmosphere = {
    setFog(spec, o) { atmosphereMirror.setFog(spec, o); queueAppCall("atmosphere.setFog", o === undefined ? [spec] : [spec, o]); },
    setSky(spec, o) { atmosphereMirror.setSky(spec, o); queueAppCall("atmosphere.setSky", o === undefined ? [spec] : [spec, o]); },
    setWetness(value, o) { atmosphereMirror.setWetness(value, o); queueAppCall("atmosphere.setWetness", o === undefined ? [value] : [value, o]); },
    state: () => atmosphereMirror.state()
  };
  (app as unknown as Record<string, unknown>).atmosphere = atmosphere;
  // 5.4: `app.lighting` environment controls and probe refreshes run on the worker's PRD-02 lighting runtime (Gridlock
  // Courier's daylight and Shadowstep Gauntlet's district looks scale the environment term). Caller-owned GPU data
  // (attachIndirect, attachLightmap) cannot cross to the worker; diagnostics() answers from the host copy.
  const lightingMirror = new StubLightingRuntime();
  const finite = (value: number, what: string, min = -Infinity): void => {
    if (!Number.isFinite(value) || value < min) throw new RangeError(`${what} expects a finite number${min === 0 ? " >= 0" : ""}, got ${String(value)}.`);
  };
  const workerOnly = (what: string): never => {
    throw new AuraWorkerError(`app.lighting.${what}() needs caller-owned GPU data, which cannot be sent to the render worker; create the app without a worker to use it.`, "worker-unsupported");
  };
  const lighting = {
    setEnvironmentIntensity(value: number) { finite(value, "setEnvironmentIntensity", 0); lightingMirror.setEnvironmentIntensity(value); queueAppCall("lighting.setEnvironmentIntensity", [value]); },
    setEnvironmentRotation(radians: import("@aura3d/scene").EnvironmentRotation) { validateEnvironmentRotation(radians); lightingMirror.setEnvironmentRotation(radians); queueAppCall("lighting.setEnvironmentRotation", [radians]); },
    setEnvironment(texture, opts) { createEnvironmentTransition(texture, opts); lightingMirror.setEnvironment(texture, opts); queueAppCall("lighting.setEnvironment", opts === undefined ? [texture] : [texture, opts]); },
    updateProbe(name: string) {
      if (typeof name !== "string" || !name.trim()) throw new RangeError("probe name must be nonempty");
      queueAppCall("lighting.updateProbe", [name]);
      return Promise.resolve();
    },
    rebakeIrradiance(name?: string) {
      if (name !== undefined && (typeof name !== "string" || !name.trim())) throw new RangeError("irradiance volume name must be nonempty");
      queueAppCall("lighting.rebakeIrradiance", name === undefined ? [] : [name]);
      return Promise.resolve();
    },
    attachIndirect: () => workerOnly("attachIndirect"),
    attachLightmap: () => workerOnly("attachLightmap"),
    diagnostics: () => lightingMirror.diagnostics(),
    // The worker replays the mode on remount. Explicit refreshes are one-shot.
    setShadowAutoUpdate(enabled) {
      if (typeof enabled !== "boolean") throw new TypeError("setShadowAutoUpdate expects a boolean");
      queueAppCall("lighting.setShadowAutoUpdate", [enabled]);
    },
    requestShadowUpdate(lightName) {
      if (lightName !== undefined && (typeof lightName !== "string" || !lightName.trim())) throw new TypeError("Expected a shadow light name");
      queueAppCall("lighting.requestShadowUpdate", lightName === undefined ? [] : [lightName]);
    }
  } as AuraLightingRuntime;
  (app as unknown as Record<string, unknown>).lighting = lighting;
  // 5.4: `app.effects` (bursts, looping specs, trails, decals, presets) is replayed on the worker's effects.
  (app as unknown as Record<string, unknown>).effects = createWorkerHostEffects(queueAppCall, builtInEffectPresets);
  // K3: camera (and time) extensions only need app.onFrame/nodes/scene, which
  // a worker app now provides host-side; the camera spec they write reaches
  // the worker through flushPatches.
  bindAppAssetEventScope(app, assetScope);
  const extensionDisposers: (() => void)[] = [];
  for (const ext of appExtensionsAll()) {
    if (!WORKER_HOST_EXTENSIONS.has(ext.member)) continue;
    try {
      const value = ext.create(app, { flags: hostFlags, options });
      (app as unknown as Record<string, unknown>)[ext.member] = value;
      if (ext.dispose) { const disposeExt = ext.dispose; extensionDisposers.push(() => disposeExt(value)); }
    } catch (error) {
      appendError(`Worker app extension ${ext.member} unavailable: ${errorDetails(error).message}`);
    }
  }
  registerAuraApp(app);
  Object.defineProperty(app, AURA_APP_CANVAS, { value: canvas, enumerable: false });
  return { kind: "worker", app };
}

const WORKER_ROOT_APP_FACTORY = Symbol.for("aura3d.worker.createWorkerRootApp");
(globalThis as Record<symbol, unknown>)[WORKER_ROOT_APP_FACTORY] = createWorkerRootApp;

/** `renderer.quality` when it names a tier; "auto" starts where the page device would. */
function normalizedTier(options: AuraCreateAppOptions): AuraQualityTier {
  const requested = (options.renderer as { readonly quality?: unknown } | undefined)?.quality;
  return requested === "low" || requested === "medium" || requested === "high" || requested === "ultra" ? requested : isCoarsePointerDevice() ? "medium" : "high";
}

/** `app.quality` on the page: calls go to the worker's controller, the tier follows its presented frames. */
function createWorkerQuality(queue: (call: WorkerAppCall, args: readonly unknown[]) => void, initial: AuraQualityTier): AuraQualityController & { follow(tier: AuraQualityTier | undefined): void } {
  let tier = initial;
  let overrides: Partial<AuraQualityTierSettings> | undefined;
  const listeners = new Set<Parameters<AuraQualityController["onChange"]>[0]>();
  const change = (next: AuraQualityTier, reason: string): void => {
    if (next === tier) return;
    const from = tier;
    tier = next;
    for (const listener of [...listeners]) listener({ from, to: next, reason });
  };
  return {
    get tier() { return tier; },
    get settings() { return { ...resolveTierSettings(tier), ...overrides }; },
    get decision() { return { tier, source: "default" as const, reason: "render worker" }; },
    async set(next, settings) { overrides = settings; queue("quality.set", settings === undefined ? [next] : [next, settings]); change(next, "set"); },
    lock() { queue("quality.lock", []); },
    unlock() { queue("quality.unlock", []); },
    forceRenderScale(scale) { queue("quality.forceRenderScale", [scale]); },
    onChange(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    follow(next) { if (next) change(next, "render worker"); }
  };
}

/** Decode a worker screenshot PNG for label compositing without `fetch` (a page CSP may block `data:` fetches). */
async function decodePngDataUrl(dataUrl: string): Promise<ImageBitmap> {
  return createImageBitmap(pngBlob(dataUrl));
}

function pngBlob(dataUrl: string): Blob {
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: "image/png" });
}
