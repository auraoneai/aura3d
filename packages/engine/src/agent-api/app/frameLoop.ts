// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import { findPathTraceSpecs } from "../pathtrace/state.js";
import type { AuraLabelNode, AuraSceneSnapshot, AuraFrameInfo, AuraRuntimeNodeRegistry, AuraCreateAppOptions, WebGLRenderController, WebGLSceneRenderer } from "../nodes/types.js";
import { createParentFit } from "./parentFit.js";
import { bindLazyFrameDiagnostics, deviceFrameCounters, rethrowShaderFailure, type MutableDiagnostics } from "../diagnostics.js";
import { AuraRuntimeError } from "./errors.js";
import { DeferredFrameResources, applyRootParticleQuality, getRootPerformanceBaseSize, getRootPerformanceQuality, getRootRenderSource, hasRootRenderableContent, resolveRootRenderTime, setRootPerformanceQuality } from "../RootRuntimeSupport.js";
import { collectAuraSceneEvidence } from "../sceneEvidence.js";
import { collectLabelTelemetry, summarizeTextBuckets } from "../LabelTelemetry.js";
import { createProductionSceneRenderer } from "./mountRenderer.js";
import { applyRendererDebug } from "../compiler/rendererDebug.js";
import { applyRendererMsaa } from "./rendererMsaa.js";
import type { AuraRendererMsaaOption } from "../nodes/types.js";
import { onPostLutSettled, submittedPostprocessFor } from "../postBridge.js";
import { setVisualDefaults, visualDefaultsReport } from "./visualDefaults.js";
import { recordCanvasContextMsaa, applyRenderPathToCanvas, canvasMsaaDirectPathBlockers, directPathVetoReasons, resolveAppRenderPath, takeDecodedDirectPathBlockers, wantsPreservedDrawingBuffer } from "./renderPath.js";
import { appTierMaxPixelRatio, automaticResolutionScaleFloor, currentDevicePixelRatio, minimumBackingSize, rendererResolution, resolveAppPixelRatio } from "./pixelRatio.js";
import { explicitMountQualityTier, resolveMountQuality } from "../compiler/renderer.js";
import { devicePixelRatioSafe, markTiming, performanceNow } from "../platform.js";
import { groups, withFrameFlattenMemo } from "../nodes/groups.js";
import { createRetainedSceneCache } from "../compiler/retainedScene.js";
import { sceneConsumesClock } from "./timeConsumers.js";
import { declaresWebGLContent, productionRenderErrorMessage } from "../compiler/observations.js";
import { normalizeCreateAppRendererOptions, parseQualityRendererOptions } from "./rendererOptions.js";
import { qrFlagsWithAnimationMixer, qrFlagsWithStudioGlass, resolveQrFlags } from "../../contracts/flags.js";
import { sceneUsesStudioGlass } from "../nodes/sceneQueries.js";
import { snapshotAuraAssetsOption } from "./assetsOptionSnapshot.js";
import type { QrFlags } from "@aura3d/rendering/contracts";
import { resolveCameraFrame } from "../compiler/camera.js";
import { updateRouteDiagnostics } from "./routeState.js";
import { worldLabelsFromSnapshot, createSceneLabelLayer, createSceneLabelOcclusionTest, sceneLabelLayerWanted } from "../compiler/labels.js";
import { loadLabelBurnIn } from "../lazy/labelBurnIn.js";
import { authoredBackingResize, canvasContentBox, isOffscreenCanvas, noteEngineCanvasSize, ownSizedCanvasAxes, refreshOwnSizedAxes } from "./canvas.js";
import { onWorkerHostSize, readWorkerHostSize } from "./workerCanvasState.js";
import { setAdvancedLightingInvalidator } from "./advancedLightingState.js";
import type { Prd07MountAuthority } from "../vfx/bridge.js";
import { RuntimeQualityGovernor, bindRuntimeQualityDevice, clearRuntimeQualityState, ensureRuntimeQualityState, isPrd07DeviceLeaseBusy } from "@aura3d/rendering";
import { RenderDeviceError } from "@aura3d/rendering";
import { isPlainDefaultOutput } from "../looks/plainLook.js";

function frameSetupCleanupFailure(error: unknown, failures: readonly unknown[]): RenderDeviceError {
  const failure = new RenderDeviceError(
    "WEBGPU_OWNERSHIP_CLEANUP_FAILED: Renderer mount failed and WebGPU cleanup could not be confirmed",
    "WEBGPU_OWNERSHIP_CLEANUP_FAILED"
  );
  failure.cause = new AggregateError([error, ...failures], "Renderer mount and cleanup failed", { cause: error });
  return failure;
}

/** App-owned hooks; internal direct frame-loop callers may omit them. */
interface Prd07AppMountHooks {
  readonly getPrd07MountAuthority?: () => Prd07MountAuthority | null | undefined;
  readonly subscribePrd07Atmosphere?: (listener: () => void) => () => void;
}

/** Longest time the first-frame report waits for frames whose generated programs are still compiling. */
const INCOMPLETE_FIRST_FRAME_WAIT_MS = 15_000;

/** Frames a static scene keeps drawing after its last change while its temporal effects converge (two jitter cycles). */
const STATIC_SETTLE_FRAMES = 32;

export async function startProductionRender(
  canvas: HTMLCanvasElement,
  snapshot: AuraSceneSnapshot,
  diagnosticsState: MutableDiagnostics,
  options: AuraCreateAppOptions,
  overlay?: { update(): void },
  beforeRender?: (dt: number, source: AuraFrameInfo["source"]) => void,
  isPaused: () => boolean = () => false,
  runtimeNodes?: AuraRuntimeNodeRegistry,
  /**
   * Extra reason to keep rendering, beyond what the scene declares.
   *
   * See {@link shouldContinuouslyRender}: scene-declared motion cannot know about a
   * simulation or a frame callback the route drives itself.
   */
  requiresFrames: () => boolean = () => false,
  /**
   * Render clock to use while paused, in milliseconds.
   *
   * Supplied by the app so a paused scene renders at its own simulated time rather than at
   * wall-clock time. Without it, `pause()` froze the simulation but not time-driven rendering.
   */
  pausedRenderTime: () => number = () => 0,
  /** T0-28: the app's flags, resolved once in `createAuraApp`; absent → resolved here (legacy callers). */
  appQrFlags?: QrFlags,
  /** True when a newer `setScene()` or `dispose()` superseded this mount while awaiting asset/renderer setup. */
  isCancelled: () => boolean = () => false,
  /** Mount lifecycle milestones; only a real, still-owned GPU submission is a first frame. */
  readiness?: {
    onRendererReady(backend: "webgl2" | "webgpu", controller: WebGLRenderController): void;
    onFirstFrame(backend: "webgl2" | "webgpu"): void;
    onFirstFrameFailed?(error: unknown): void;
    /** Reports a genuine current-mount frame failure even after a blank first frame. */
    onTerminalFrameFailure?(error: unknown): void;
    /** Reports loss observed by a frame before a device event has arrived. */
    onDeviceLossDetected?(): void;
  },
  mountSignal?: AbortSignal,
  /** Unique app owner; legacy direct callers default to the canvas. */
  runtimeOwner?: object,
  prd07?: Prd07AppMountHooks
): Promise<WebGLRenderController> {
  const assetOptions = snapshotAuraAssetsOption(options.assets);
  // Use the same ownership rule as initial mount and setScene. A compatibility
  // source continues supplying arena/fighter geometry when public nodes are
  // temporarily absent (for example the crowd-hidden negative control).
  if (!hasRootRenderableContent(canvas, declaresWebGLContent(snapshot.nodes), runtimeOwner ?? canvas)) {
    throw new AuraRuntimeError(
      "missing-asset",
      "Aura3D production rendering requires at least one typed model asset or primitive. Suggested fix: add model(assets.product), primitives.box(), primitives.sphere(), primitives.cylinder(), or primitives.plane()."
      );
  }

  const qrFlags = appQrFlags ?? qrFlagsWithStudioGlass(qrFlagsWithAnimationMixer(
    resolveQrFlags({
      options: options.qualityRebuild?.flags,
      // Same C-38 source chain as createAuraApp: URL `?a3d-qr=` applies unless
      // the app opted out — otherwise a re-mount resolved flag-off and the
      // compiled-scene gate silently diverged from the flags the app started
      // with (e.g. `?a3d-qr=compiler` dead after any scene swap).
      url: options.qualityRebuild?.allowUrlFlags === false
        ? undefined
        : typeof location !== "undefined" ? location.href : undefined
    }),
    options.animation?.mixer
  ), sceneUsesStudioGlass(snapshot.nodes));
  // beat-three.js L-P1: decided per mount (setScene re-mounts re-decide). `direct` pins the
  // HDR-target route off for this renderer only; the app's own flags are untouched.
  // RP-01/RP-03: reasons found after an earlier mount on this canvas (a custom post pass) keep it off the direct path.
  // 5.7.0: a canvas whose WebGL2 context an earlier HDR-route mount created without MSAA stays on the HDR target.
  const hostContext = options.renderer?.context;
  if (hostContext && hostContext.canvas === canvas) {
    const attributes = hostContext.getContextAttributes();
    if (attributes) recordCanvasContextMsaa(canvas, attributes.antialias === true);
  }
  let renderPath = resolveAppRenderPath(snapshot, options, qrFlags, { extraBlockers: [...directPathVetoReasons(canvas), ...canvasMsaaDirectPathBlockers(canvas)] });
  diagnosticsState.renderPath = renderPath.report;
  pushWarnings(diagnosticsState, renderPath.warnings);
  applyRenderPathToCanvas(canvas, renderPath);
  // 6.0 visual defaults: recorded on the canvas before the renderer mounts, so the WebGPU pre-check, the post bag and the
  // sun shadow config all read the same decision.
  setVisualDefaults(canvas, renderPath.visualDefaults);
  // Live: read on every diagnostics() call, so the governor rung, its steps and the content gates are current.
  const refreshVisualDefaultsReport = (): void => {
    Object.defineProperty(diagnosticsState, "visualDefaults", {
      configurable: true,
      enumerable: true,
      get: () => renderPath.visualDefaults ? visualDefaultsReport(renderPath.visualDefaults, canvas) : undefined
    });
  };
  refreshVisualDefaultsReport();
  // `renderer.msaa`: pin the forward sample count before the first compile resolves anti-aliasing.
  const msaaReport = applyRendererMsaa(canvas, options.renderer?.msaa as AuraRendererMsaaOption | undefined, () => submittedPostprocessFor(canvas),
    (message) => { if (!diagnosticsState.warnings.includes(message)) diagnosticsState.warnings.push(message); });
  if (msaaReport) diagnosticsState.rendererMount = { ...diagnosticsState.rendererMount, msaa: msaaReport };
  const mountRenderer = () => createProductionSceneRenderer(
    canvas,
    snapshot,
    options.renderer,
    runtimeNodes,
    renderPath.flags,
    {
      strict: options.strict,
      ...(options.renderer?.strictMount !== undefined ? { strictMount: options.renderer.strictMount } : {}),
      onDegradation: options.onDegradation
    },
    {
      preserveDrawingBuffer: wantsPreservedDrawingBuffer(options),
      // N3: the plain output object travels as-is, so the renderer can tell it from an authored output.
      ...(isPlainDefaultOutput(options.output) && options.renderer?.output === undefined
        ? { output: options.output }
        : options.output !== undefined || options.renderer?.output !== undefined
          ? { output: { ...options.renderer?.output, ...options.output } }
          : {})
    },
    {
      runtimeOwner,
      request: {
        ...(assetOptions?.securityContext === undefined ? {} : { securityContext: assetOptions.securityContext }),
        signal: mountSignal
      },
      assetOptions,
      formatRegistry: options.formatRegistry,
      ...(prd07?.getPrd07MountAuthority ? { getPrd07MountAuthority: prd07.getPrd07MountAuthority } : {}),
      ...(options.lighting ? { lighting: options.lighting } : {})
    }
  );
  let renderer = await mountRenderer();
  let rawRetirement: "not-started" | "pending" | "done" = "not-started";
  let controllerOwnsCleanup = false;
  try {
  /*
   * RP-01: the direct-path decision reads the authored snapshot, which cannot show a GLB's own BLEND or transmission materials.
   * The mount records them once the GLBs are decoded; if there are any, mount again on the HDR target before the first frame,
   * so the blended or refracted surfaces are composited in linear space as on the HDR path.
   */
  const decoded = renderPath.direct && !isCancelled() ? takeDecodedDirectPathBlockers(canvas) : [];
  if (decoded.length > 0) {
    rawRetirement = "pending";
    renderer.dispose();
    await renderer.whenDisposed?.();
    rawRetirement = "done";
    renderPath = resolveAppRenderPath(snapshot, options, qrFlags, { extraBlockers: [...directPathVetoReasons(canvas), ...canvasMsaaDirectPathBlockers(canvas), ...decoded] });
    diagnosticsState.renderPath = renderPath.report;
    setVisualDefaults(canvas, renderPath.visualDefaults);
    refreshVisualDefaultsReport();
    pushWarnings(diagnosticsState, [`DIRECT_PATH_REDECIDED: ${decoded.join("; ")}; mounted on the HDR target instead of the direct path.`]);
    applyRenderPathToCanvas(canvas, renderPath);
    renderer = await mountRenderer();
    rawRetirement = "not-started";
  }
  // Capture burn-in (`screenshot({ includeLabels: true })`, `getFrameCapture(frame, { includeLabels: true })`): a scene
  // that mounts a label layer loads the lazy burn-in module before the layer exists, so whenever a label can be visible
  // the module is ready and the synchronous captures can draw it (mount, `setScene`, every later remount alike).
  // Label-free scenes never load it. A failed load is recorded by the loader and reported by the capture that needs it.
  if (sceneLabelLayerWanted(canvas, snapshot)) await loadLabelBurnIn().catch(() => undefined);
  const cancelledController = (): WebGLRenderController => ({
      update() { /* cancelled mount */ },
      render() { /* cancelled mount */ },
      setPerformanceQuality() { /* cancelled mount */ },
      diagnostics: () => undefined,
      renderAsync: () => Promise.resolve(),
      busy: () => false,
      whenIdle: () => Promise.resolve(),
      resetTemporalHistory() { /* cancelled mount */ },
      pause() { /* cancelled mount */ },
      resume() { /* cancelled mount */ },
      dispose() { /* already disposed */ }
    });
  if (isCancelled()) {
    rawRetirement = "pending";
    renderer.dispose();
    await renderer.whenDisposed?.();
    rawRetirement = "done";
    return cancelledController();
  }
  const backend = renderer.backend === "webgl2" || renderer.backend === "webgpu" ? renderer.backend : undefined;
  diagnosticsState.renderer = renderer.diagnostics;
  const sceneWantsFrames = shouldContinuouslyRender(snapshot);
  const labelLayer = createSceneLabelLayer(canvas, snapshot);
  const rendererSelection = normalizeCreateAppRendererOptions(options.renderer);
  // PRD-01 §6.9 (Q-15-1): same resolver as createAuraApp; under A3D_QR_CORE it
  // is re-evaluated on every resize (devicePixelRatio can change) with a 1×1 minimum.
  const coreDpr = qrFlags.on("A3D_QR_CORE");
  const backingMinimum = minimumBackingSize(coreDpr);
  const mountQuality = resolveMountQuality(options.renderer);
  const tierMaxPixelRatio = appTierMaxPixelRatio(mountQuality.tier);
  const runtimeGovernorEnabled = (() => {
    if (!qrFlags.on("A3D_QR_TIERS_GOVERNOR")) return false;
    if (explicitMountQualityTier(options.renderer) !== undefined) return false;
    const topQuality = (options as { readonly quality?: unknown }).quality;
    if (typeof topQuality === "string" && topQuality !== "auto") return false;
    try {
      const search = typeof location !== "undefined" ? location.search : null;
      const parsed = parseQualityRendererOptions(options.renderer, search);
      return parsed.requested === "auto" && parsed.adaptive !== false;
    } catch {
      return false;
    }
  })();
  const runtimeTargetFrameMs = (() => {
    const rate = (options.renderer as { readonly targetFrameRate?: unknown } | undefined)?.targetFrameRate;
    if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) return 1000 / rate;
    // `renderer.resolution.targetFrameMs` is the governor budget when no targetFrameRate is set.
    const budget = rendererResolution(options.renderer)?.targetFrameMs;
    return typeof budget === "number" && Number.isFinite(budget) && budget > 0 ? budget : 16.67;
  })();
  const policy = rendererSelection.runtimeQualityPolicy;
  const runtimeGovernor = runtimeGovernorEnabled
    ? new RuntimeQualityGovernor({ mountTier: mountQuality.tier, targetFrameMs: runtimeTargetFrameMs, policy })
    : null;
  const auraRendererDevice = () =>
    (renderer.auraRenderer as { readonly device?: { counters?: () => { readonly programCompiles?: number } } } | undefined)?.device;
  const runtimeQualityState = runtimeGovernor ? ensureRuntimeQualityState(canvas) : undefined;
  const governorNotOffered = { total: 0, pendingOrStepCadence: 0, notPresented: 0, pausedOrHidden: 0 };
  // Ping-pong two preallocated eligibleCosts bags so steady frames allocate zero objects.
  const eligibleCostsA: Record<string, boolean> = {};
  const eligibleCostsB: Record<string, boolean> = {};
  let useEligibleCostsA = true;
  if (runtimeQualityState) {
    if (policy === "p95-120") runtimeQualityState.eligibleCosts = eligibleCostsA;
    bindRuntimeQualityDevice(auraRendererDevice(), runtimeQualityState);
    runtimeQualityState.stats = () => ({ ...runtimeGovernor!.stats, notOffered: governorNotOffered.total, notOfferedPending: governorNotOffered.pendingOrStepCadence, notOfferedUnpresented: governorNotOffered.notPresented, notOfferedPaused: governorNotOffered.pausedOrHidden });
  }
  const frameLoopRetainedCache = createRetainedSceneCache();
  const isDomLabelNode = (node: import("../nodes/types.js").AuraSceneNode): node is AuraLabelNode => node.kind === "label";
  const isAccessibleDomLabelNode = (node: import("../nodes/types.js").AuraSceneNode): boolean =>
    node.kind === "label" && node.label === "hud";
  const isSdfTextNode = (node: import("../nodes/types.js").AuraSceneNode): boolean =>
    node.kind === "primitive" && node.text3D?.backend === "sdf";
  const releaseFrameLoopTopologySub = (runtimeNodes as (AuraRuntimeNodeRegistry & {
    onSceneChange?: (listener: () => void) => () => void;
  }) | undefined)?.onSceneChange?.(() => {
    frameLoopRetainedCache.bumpTopology();
  });
  let userLockedPerformanceQuality = false;
  // A strict-policy resize must not overwrite particle count, LOD or authored shadow dimensions.
  let automaticResolutionScale = 1;
  const resolvePixelRatio = (): number => resolveAppPixelRatio({
    flagOn: coreDpr,
    option: options.pixelRatio,
    profilePixelRatio: rendererSelection.profile.pixelRatio,
    maxPixelRatio: runtimeQualityState?.maxPixelRatioCap !== undefined
      ? Math.min(tierMaxPixelRatio, runtimeQualityState.maxPixelRatioCap)
      : tierMaxPixelRatio,
    devicePixelRatio: currentDevicePixelRatio(),
    legacyDevicePixelRatio: devicePixelRatioSafe,
    resolution: rendererResolution(options.renderer)
  });
  const legacyPixelRatio = coreDpr ? 0 : resolvePixelRatio();
  let disposed = false;
  let animationHandle = 0;
  let lastTime = 0;
  const isDocumentHidden = (): boolean =>
    typeof document !== "undefined" && (document.visibilityState === "hidden" || document.hidden === true);
  let pageHidden = isDocumentHidden();
  const coarsePointerDevice =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches === true;
  const hasExplicitTargetFrameRate =
    typeof (options.renderer as { readonly targetFrameRate?: unknown } | undefined)?.targetFrameRate === "number";
  let lastMobilePacedWallMs = 0;
  let lastExplicitGovernorWallMs = 0;
  let explicitStepsInTurn = 0;
  let explicitTurnQueued = false;
  // ENG-FPS: measured over the presented rAF frames of the last second, not a 60 placeholder.
  const frameRate = createFrameRateMeter();
  let pendingFrames = 0;
  let presentingAsyncFrame = false;
  let activeSynchronousFrames = 0;
  let disposeAfterSynchronousFrames = false;
  let frameInvalidated = false;
  // A static scene stops drawing, but not before what it accumulates over frames has converged: temporal anti-aliasing
  // and ray-traced shadows start again from their first sample after every change.
  const accumulatesFrames = (): boolean => Boolean((submittedPostprocessFor(canvas)?.options as { readonly temporal?: unknown } | undefined)?.temporal)
    || snapshot.nodes.some((node) => node.kind === "effect" && node.effect === "ray-traced-shadows" && (node as { readonly enabled?: boolean }).enabled !== false);
  let settleFrames = 0;
  let restartSettling = true;
  const noteSettlingFrame = (): void => {
    if (restartSettling) { settleFrames = accumulatesFrames() ? STATIC_SETTLE_FRAMES : 0; restartSettling = false; }
    else if (settleFrames > 0) settleFrames -= 1;
  };
  const wantsFrame = (): boolean => frameInvalidated || sceneWantsFrames || settleFrames > 0 || renderer.lightingSettling?.() === true || requiresFrames();
  let frameTail: Promise<void> = Promise.resolve();
  const lazyFrameDiagnostics = bindLazyFrameDiagnostics(diagnosticsState, {
    renderer: () => renderer.diagnostics,
    evidence: () => collectAuraSceneEvidence(snapshot),
    busy: () => pendingFrames > 0,
    // GU47 E-D (ED-7): the lane Renderer's device counters (the same triangle counter as `app.info.render.triangles`).
    deviceCounters: () => deviceFrameCounters(renderer.auraRenderer)
  });
  const baseBackingSize = getRootPerformanceBaseSize(canvas);
  let syncedWidth = canvas.width;
  let syncedHeight = canvas.height;
  type CleanupFailure = { readonly error: unknown };
  interface RendererRetirement {
    readonly completion: Promise<CleanupFailure | undefined>;
    readonly synchronousFailures: unknown[];
    pending: boolean;
    failure?: CleanupFailure;
  }
  let initialResourceReleaseStarted = false;
  let releasingResources = false;
  let disposingController = false;
  let disposingRenderer = false;
  const resourceReleaseFailures: unknown[] = [];
  let firstRendererFailure: CleanupFailure | undefined;
  let rendererRetirement: RendererRetirement | undefined;
  let queuedRendererRetry: Promise<RendererRetirement> | undefined;
  let resolveFirstRetirement!: (retirement: RendererRetirement) => void;
  const firstRetirement = new Promise<RendererRetirement>((resolve) => { resolveFirstRetirement = resolve; });
  const cleanupError = (failures: readonly unknown[], message: string): unknown =>
    failures.length === 1 ? failures[0] : new AggregateError(failures, message, { cause: failures[0] });
  const appendFailure = (failures: unknown[], error: unknown): void => {
    if (!failures.some((failure) => Object.is(failure, error))) failures.push(error);
  };
  const startRendererRetirement = (): RendererRetirement => {
    let resolveCompletion!: (failure: CleanupFailure | undefined) => void;
    const retirement: RendererRetirement = {
      completion: new Promise<CleanupFailure | undefined>((resolve) => { resolveCompletion = resolve; }),
      synchronousFailures: [],
      pending: true
    };
    // Publish before calling user-provided cleanup: it can reenter dispose() or
    // whenIdle(), and the latter must wait for this very retirement.
    if (!rendererRetirement) resolveFirstRetirement(retirement);
    rendererRetirement = retirement;
    const rememberSynchronousFailure = (error: unknown): void => {
      retirement.synchronousFailures.push(error);
      firstRendererFailure ??= { error };
    };
    const finish = (asynchronousFailure?: CleanupFailure): void => {
      const failures = [...retirement.synchronousFailures];
      if (asynchronousFailure) appendFailure(failures, asynchronousFailure.error);
      if (failures.length) {
        firstRendererFailure ??= { error: failures[0] };
        const reported = [firstRendererFailure.error];
        for (const error of failures) appendFailure(reported, error);
        retirement.failure = { error: cleanupError(reported, "Renderer retirement failed") };
      } else {
        // A completed retry discharges only renderer custody. Unrelated
        // diagnostics/label failures remain visible to whenIdle().
        firstRendererFailure = undefined;
      }
      retirement.pending = false;
      resolveCompletion(retirement.failure);
    };
    disposingRenderer = true;
    try {
      try { renderer.dispose(); } catch (error) { rememberSynchronousFailure(error); }
      let retirementPromise: Promise<void> | undefined;
      try { retirementPromise = renderer.whenDisposed?.(); } catch (error) { rememberSynchronousFailure(error); }
      if (retirementPromise) {
        void Promise.resolve(retirementPromise).then(() => finish(), (error: unknown) => finish({ error }));
      } else finish();
    } finally {
      disposingRenderer = false;
    }
    return retirement;
  };
  const currentRendererRetirement = (): Promise<RendererRetirement> =>
    queuedRendererRetry ?? (rendererRetirement ? Promise.resolve(rendererRetirement) : firstRetirement);
  const releaseResources = (): void => {
    if (initialResourceReleaseStarted) return;
    initialResourceReleaseStarted = true;
    releasingResources = true;
    try {
      try { lazyFrameDiagnostics.freeze(); } catch (error) { resourceReleaseFailures.push(error); }
      try { labelLayer?.dispose(); } catch (error) { resourceReleaseFailures.push(error); }
      try { clearRuntimeQualityState(canvas, auraRendererDevice()); } catch (error) { resourceReleaseFailures.push(error); }
      // The deferred owner can release from a frame's finally block. Record
      // failures instead of replacing that frame's original result.
      startRendererRetirement();
    } finally {
      releasingResources = false;
    }
  };
  const ownAxes = ownSizedCanvasAxes(canvas);
  // A canvas owned by a render worker has no layout: the page reports its CSS size and pixel ratio (workerCanvasState.ts).
  const workerSized = options.resize !== false && isOffscreenCanvas(canvas);
  const parentFit = options.resize === false || workerSized ? undefined : createParentFit(canvas, {
    get width() { return ownAxes.width; },
    get height() { return ownAxes.height; },
    box: () => canvasContentBox(canvas)
  });
  const backingSize = (cssWidth: number, cssHeight: number): { readonly width: number; readonly height: number } => {
    const pixelRatio = coreDpr ? resolvePixelRatio() : legacyPixelRatio;
    const scale = getRootPerformanceQuality(canvas)?.resolutionScale ?? automaticResolutionScale;
    return {
      width: Math.max(1, Math.round(Math.max(backingMinimum.width, cssWidth * pixelRatio) * scale)),
      height: Math.max(1, Math.round(Math.max(backingMinimum.height, cssHeight * pixelRatio) * scale))
    };
  };
  const resizeWorkerCanvas = (): void => {
    const css = readWorkerHostSize(canvas);
    if (!css) return;
    if (pendingFrames > 0) { resourceOwner.requestResize(); return; }
    const { width, height } = backingSize(css.width, css.height);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    // The worker writes the backing store before publishing a size, so compare with what the renderer last saw.
    if (syncedWidth === width && syncedHeight === height) return;
    renderer.resize?.(width, height);
    syncedWidth = width; syncedHeight = height;
  };
  const resizeRenderer = (): void => {
    if (disposed) return;
    if (workerSized) { resizeWorkerCanvas(); return; }
    if (!parentFit) return;
    if (pendingFrames > 0) { resourceOwner.requestResize(); return; }
    refreshOwnSizedAxes(canvas);
    const { cssWidth, cssHeight, ownWidth, ownHeight } = parentFit.measure(
      (typeof window !== "undefined" ? window.innerWidth : 960) || 960,
      (typeof window !== "undefined" ? window.innerHeight : 540) || 540
    );
    const { width, height } = backingSize(cssWidth, cssHeight);
    if (canvas.width === width && canvas.height === height) return;
    // top-tennis C2: an axis the page's CSS sizes (smaller than the parent) keeps that CSS; only the backing store follows it.
    if (!ownWidth) canvas.style.width = `${cssWidth}px`;
    if (!ownHeight) canvas.style.height = `${cssHeight}px`;
    noteEngineCanvasSize(canvas);
    canvas.width = width;
    canvas.height = height;
    renderer.resize?.(width, height);
    syncedWidth = width; syncedHeight = height;
    // A parent whose size follows the canvas (auto-height body with a HUD beside it) would grow the canvas on every resize.
    if (parentFit.settle()) resizeRenderer();
  };
  const resourceOwner = new DeferredFrameResources(releaseResources, resizeRenderer);
  const resizeObserver = options.resize !== false && typeof ResizeObserver !== "undefined" && canvas.parentElement
    ? new ResizeObserver(resizeRenderer)
    : undefined;
  resizeObserver?.observe(canvas.parentElement!);
  // A CSS-sized canvas can change size without its parent moving (a media query changes the reserved bands).
  resizeObserver?.observe(canvas as unknown as Element);
  if (options.resize !== false && typeof window !== "undefined") window.addEventListener("resize", resizeRenderer);
  const releaseWorkerSize = workerSized ? onWorkerHostSize(canvas, resizeRenderer) : undefined;
  if (workerSized) resizeRenderer();

  const resetHistory = (reason: string): void => {
    if (disposed) return;
    if (pendingFrames > 0) frameTail = frameTail.then(() => { if (!disposed) renderer.resetTemporalHistory?.(reason); });
    else renderer.resetTemporalHistory?.(reason);
  };
  const canSchedule = (): boolean => !disposed && !pageHidden && !isPaused() && options.autoStart !== false && typeof requestAnimationFrame !== "undefined";
  const onVisibilityChange = (): void => {
    if (disposed || typeof document === "undefined") return;
    const hidden = isDocumentHidden();
    if (hidden === pageHidden) return;
    pageHidden = hidden;
    lastTime = 0;
    lastMobilePacedWallMs = 0;
    lastExplicitGovernorWallMs = 0;
    if (hidden) {
      if (animationHandle && typeof cancelAnimationFrame !== "undefined") cancelAnimationFrame(animationHandle);
      animationHandle = 0;
    } else {
      runtimeGovernor?.notifyVisibilityResume();
      // Re-read layout and DPR, including changes made while the page was hidden.
      resizeRenderer();
      resetHistory("visibility-resume");
      // A single refresh also presents a static scene after a hidden resize.
      if (canSchedule() && !animationHandle) animationHandle = requestAnimationFrame(scheduleFrame);
    }
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibilityChange);

  let firstFrameEndMarked = false;
  let firstPresentationReported = false;
  let incompleteTimer: ReturnType<typeof setTimeout> | undefined;
  const clearIncompleteTimer = () => {
    if (incompleteTimer !== undefined) clearTimeout(incompleteTimer);
    incompleteTimer = undefined;
  };
  let firstFrameFailureReported = false;
  let firstSubmissionStarted = false;
  let deviceLossReported = false;
  const reportDetectedDeviceLoss = (): void => {
    if (deviceLossReported || !firstSubmissionStarted || disposed || isCancelled()) return;
    deviceLossReported = true;
    clearIncompleteTimer();
    try { readiness?.onDeviceLossDetected?.(); } catch { /* lifecycle observers cannot mask rendering */ }
  };
  const reportFirstFrameFailure = (error: unknown): void => {
    if (!firstSubmissionStarted || disposed || isCancelled() || firstPresentationReported || firstFrameFailureReported) return;
    firstFrameFailureReported = true;
    clearIncompleteTimer();
    try { readiness?.onFirstFrameFailed?.(error); } catch { /* do not mask the submission failure */ }
  };
  const reportFrameFailure = (error: unknown): void => {
    if (!firstSubmissionStarted || disposed || isCancelled()) return;
    // A device loss has its own scoped lifecycle event. Do not misclassify its
    // submission rejection as a renderer failure, or mask the original error if
    // an injected device's loss predicate itself throws.
    try { if (renderer.deviceLost?.()) { reportDetectedDeviceLoss(); return; } } catch { /* retain the original failure */ }
    // Preserve the existing one-shot first-frame outcome, but do not use it as
    // the lifetime signal: a submitted blank frame can precede a later failure.
    reportFirstFrameFailure(error);
    if (disposed || isCancelled()) return;
    // A first-frame observer can synchronously trigger loss or replace the mount.
    try { if (renderer.deviceLost?.()) { reportDetectedDeviceLoss(); return; } } catch { /* retain the original failure */ }
    try { readiness?.onTerminalFrameFailure?.(error); } catch { /* do not mask the submission failure */ }
  };
  const clearExplicitTurn = (): void => {
    explicitTurnQueued = false;
    explicitStepsInTurn = 0;
  };
  const renderFrameBody = (time = performanceNow(), submittedDrawCalls?: number, explicit = false, submittedPresented = submittedDrawCalls !== undefined) => {
    if (disposed || isCancelled()) return;
    // T0-12: first real frame — closes the mount-timing window the bench
    // harness reads from payload.extra.mountTiming.
    if (lastTime === 0) markTiming("a3d:mount:first-renderFrame");
    const rawRafDelta = lastTime > 0 ? time - lastTime : 0;
    let explicitGovernorDeltaMs = 0;
    let explicitGovernorNowMs = 0;
    if (explicit) {
      explicitStepsInTurn += 1;
      if (!explicitTurnQueued) {
        explicitTurnQueued = true;
        queueMicrotask(clearExplicitTurn);
      }
      if (runtimeGovernor && explicitStepsInTurn === 1) {
        explicitGovernorNowMs = performanceNow();
        explicitGovernorDeltaMs = lastExplicitGovernorWallMs > 0 ? explicitGovernorNowMs - lastExplicitGovernorWallMs : 0;
        lastExplicitGovernorWallMs = explicitGovernorNowMs;
      }
    }
    // An asynchronously presented frame (WebGPU probe capture, `frameMode: "async"`) reaches here from `submitAsync` while
    // it still counts itself as pending; it is sampled like a synchronous one (before 6.0 those mounts were never governed).
    const canSampleGovernor =
      Boolean(runtimeGovernor && runtimeQualityState) &&
      pendingFrames === (presentingAsyncFrame ? 1 : 0) &&
      (!explicit || (explicitStepsInTurn === 1 && explicitGovernorDeltaMs >= 4 && explicitGovernorDeltaMs <= 250));
    const cpuBodyStartMs = canSampleGovernor ? performanceNow() : 0;
    // Automatic simulation cannot consume an unbounded wall-clock gap after a stall.
    const delta = lastTime > 0 ? Math.min(100, Math.max(1, time - lastTime)) : 16.67;
    lastTime = time;
    // Explicit renders (`app.step()` loops, which most games drive themselves) are sampled on the wall clock, since `time` is then
    // simulated time; the meter counts one frame per task, so several steps inside one rAF callback count once.
    frameRate.sample(explicit ? performanceNow() : time);
    if (!explicit && !pageHidden && !isPaused()) beforeRender?.(delta / 1000, "raf");
    // An onFrame callback can call `setScene()` or `dispose()`, which disposes this controller and its renderer. Submitting the
    // frame after that drew released materials ("Material a3d-production-sdf-text-label is disposed", g10 handoff, Aura Links
    // hole changes). The async path has the same check; the new mount presents its own first frame.
    if (disposed) return;
    /*
     * A paused app must not keep advancing time-driven rendering.
     *
     * `isPaused()` gated the simulation callback but not the render clock, so `pause()` stopped
     * gameplay while particle emitters, animated materials and anything else keyed to elapsed time
     * carried on. Measured on the particle lab: with the app paused *and* settled to a fixed frame,
     * two screenshots taken 500 ms apart in the **same page load** still differed across 20.6% of the
     * vortex region. The frame was never actually held, so no capture of it could be reproducible.
     *
     * While paused, render is pinned to the time of the last simulated frame. `app.step()` advances
     * `runtimeTime` and renders explicitly, so stepping still produces new frames — what stops is
     * time passing on its own.
     */
    const renderTime = resolveRootRenderTime(time, explicit, isPaused, pausedRenderTime);
    // The authored-size check allocates its `synced` argument; nothing to do (and nothing to allocate) while the canvas still matches.
    if (submittedDrawCalls === undefined && (canvas.width !== syncedWidth || canvas.height !== syncedHeight)) {
      const authored = authoredBackingResize(options.resize !== false, canvas, { width: syncedWidth, height: syncedHeight });
      if (authored) {
        renderer.resize?.(authored.width, authored.height);
        syncedWidth = authored.width; syncedHeight = authored.height;
      }
    }
    let drawCalls: number;
    let presented = submittedDrawCalls === undefined ? !renderer.deviceLost?.() : submittedPresented;
    if (!presented) {
      reportDetectedDeviceLoss();
      if (disposed || isCancelled()) return;
    }
    try {
      // top-tennis C8: while the WebGL context is lost nothing can be presented; skip the frame instead of throwing, keep the
      // loop alive, and let the app's onDeviceRestored handler remount (the documented recovery contract).
      // `presented` was read from deviceLost() just above with nothing in between; poll again only when it reported a loss.
      if (submittedDrawCalls === undefined && !presented && renderer.deviceLost?.()) {
        reportDetectedDeviceLoss();
        drawCalls = 0;
        presented = false;
      } else {
        drawCalls = submittedDrawCalls ?? renderer.render(renderTime);
      }
    } catch (error) {
      // A loss in the middle of a frame (the context goes before the webglcontextlost event arrives) is not a render failure.
      if (renderer.deviceLost?.()) { reportDetectedDeviceLoss(); drawCalls = 0; presented = false; }
      else rethrowShaderFailure(error);
    }
    if (presented && !disposed && !isCancelled()) {
      // Loss can begin after submission returns and before the native event is
      // delivered, including on frames after the first one was reported.
      if (renderer.deviceLost?.()) reportDetectedDeviceLoss();
      // Until the first complete frame, a frame that skipped or held draws whose generated programs were still
      // compiling is not the first presented frame. Counting it signalled `first-frame` readiness and `drawCalls > 0`
      // (game.ready()) on a black canvas: Bank Shot on Apple Metal with a cold shader cache reported ready ~5 s before
      // its table drew. The renderer re-invalidates when the programs are ready, so the next complete frame reports
      // readiness. A bounded wait keeps a program that never settles from withholding readiness indefinitely.
      else if (!firstPresentationReported && renderer.presentationIncomplete?.() === true) {
        drawCalls = 0;
        // A stalled compiler may never invalidate again on a demand-driven canvas.
        if (!firstFrameFailureReported && !deviceLossReported) {
          incompleteTimer ??= setTimeout(() => {
            incompleteTimer = undefined;
            reportFrameFailure(Object.assign(new Error("Required draws were still pending after 15 seconds."), {
              code: "first-frame-timeout"
            }));
          }, INCOMPLETE_FIRST_FRAME_WAIT_MS);
        }
      } else if (!firstPresentationReported && !firstFrameFailureReported && !deviceLossReported && backend) {
        clearIncompleteTimer();
        firstPresentationReported = true;
        readiness?.onFirstFrame(backend);
      }
    }
    if (disposed || isCancelled()) return;
    diagnosticsState.backend = renderer.backend;
    diagnosticsState.fps = frameRate.fps();
    diagnosticsState.drawCalls = drawCalls;
    // Same size as last frame: keep the existing tuple instead of allocating a new one every frame.
    const previousSize = diagnosticsState.renderSize;
    if (previousSize === undefined || previousSize[0] !== canvas.width || previousSize[1] !== canvas.height) {
      diagnosticsState.renderSize = [canvas.width, canvas.height];
    }
    // Recomputed on first read, not per frame (see bindLazyFrameDiagnostics).
    lazyFrameDiagnostics.invalidate();
    updateRouteDiagnostics(diagnosticsState);
    if (labelLayer) {
      withFrameFlattenMemo(() => {
        // Reproject every frame against the renderer's own camera so labels track
        // their anchors while the camera moves.
        labelLayer.setLabels(worldLabelsFromSnapshot(snapshot, runtimeNodes));
        /*
         * WS-2.7 — rebuilt per frame, because both the camera and any runtime-driven node can move. The
         * cost is one bounding box per renderable node, which is negligible beside the render itself, and
         * caching it would silently stop occluding as soon as anything moved.
         */
        labelLayer.setOcclusionTest(createSceneLabelOcclusionTest(
          snapshot,
          resolveCameraFrame(snapshot, snapshot.camera, renderTime, runtimeNodes).eye,
          runtimeNodes
        ));
        labelLayer.update(renderer.viewProjection(renderTime));
        diagnosticsState.labels = labelLayer.snapshot();
        const labelMeta = frameLoopRetainedCache.getLabelMetadata(
          snapshot.nodes,
          groups.flatten,
          isDomLabelNode,
          isAccessibleDomLabelNode,
          isSdfTextNode
        );
        const labelNodes = labelMeta.labelNodes as readonly AuraLabelNode[];
        diagnosticsState.labelTelemetry = collectLabelTelemetry(labelNodes, diagnosticsState.labels);
        let worldAnchoredPlaced = 0;
        for (let i = 0; i < diagnosticsState.labels.length; i += 1) {
          if (diagnosticsState.labels[i]!.visible) worldAnchoredPlaced += 1;
        }
        diagnosticsState.textBuckets = summarizeTextBuckets({
          accessibleDom: labelMeta.accessibleDom.length,
          worldAnchoredPlaced,
          sdfTexts: labelMeta.sdfTexts.length
        });
      });
    }
    overlay?.update();
    if (disposed || isCancelled()) return;
    // An app-driven frame (`app.step()` with `autoStart: false`, which leaves the engine loop "paused") is a real presented
    // frame: it is governed like an automatic one. Before 6.0 such games were never sampled (Shadowstep Gauntlet).
    const offerGovernor = canSampleGovernor && !pageHidden && (explicit || !isPaused()) && presented;
    if (runtimeGovernor && !offerGovernor) {
      governorNotOffered.total += 1;
      if (!canSampleGovernor) governorNotOffered.pendingOrStepCadence += 1;
      else if (!presented) governorNotOffered.notPresented += 1;
      else governorNotOffered.pausedOrHidden += 1;
    }
    const costs = runtimeQualityState?.eligibleCosts;
    if (costs && runtimeQualityState) {
      // `renderer.resolution.dynamic: false` (or a fixed top-level pixelRatio) keeps the backing size out of the governor.
      costs.renderScale = options.resize !== false && options.pixelRatio === undefined && rendererResolution(options.renderer)?.dynamic !== false && !userLockedPerformanceQuality;
      useEligibleCostsA = !useEligibleCostsA;
      const nextCosts = useEligibleCostsA ? eligibleCostsA : eligibleCostsB;
      for (const key in nextCosts) delete nextCosts[key];
      runtimeQualityState.eligibleCosts = nextCosts;
    }
    if (runtimeGovernor && runtimeQualityState && offerGovernor && !(costs && userLockedPerformanceQuality)) {
      const cpuBodyMs = performanceNow() - cpuBodyStartMs;
      const compiledPrograms = auraRendererDevice()?.counters?.()?.programCompiles ?? null;
      const step = runtimeGovernor.sample({
        nowMs: explicit ? explicitGovernorNowMs : time,
        rafDeltaMs: explicit ? explicitGovernorDeltaMs : rawRafDelta,
        cpuBodyMs,
        ...(costs ? { eligibleCosts: costs } : {}),
        compiledPrograms
      });
      if (step.changed) {
        runtimeQualityState.rung = step.rung;
        runtimeQualityState.decisions = runtimeGovernor.decisions;
        runtimeQualityState.ineffective = runtimeGovernor.ineffective;
        if (costs) {
          runtimeQualityState.probeInterval = step.allocation.probeInterval ?? 1;
          runtimeQualityState.halfResParticles = step.allocation.halfResParticles === true;
          runtimeQualityState.defaultContactHardening = step.allocation.defaultContactHardening !== false;
          bindRuntimeQualityDevice(auraRendererDevice(), runtimeQualityState);
          refreshVisualDefaultsReport();
          const governedScale = Math.max(step.allocation.resolutionScale, automaticResolutionScaleFloor(rendererResolution(options.renderer), resolvePixelRatio()));
          if (automaticResolutionScale !== governedScale) {
            automaticResolutionScale = governedScale;
            resizeRenderer();
          }
        } else {
          runtimeQualityState.postTier = step.effectivePostTier;
          runtimeQualityState.renderScale = step.allocation.renderScale;
          runtimeQualityState.maxPixelRatioCap = step.allocation.maxPixelRatioCap;
          runtimeQualityState.maxShadowCascades = step.allocation.maxShadowCascades;
          runtimeQualityState.maxShadowMapSize = step.allocation.maxShadowMapSize;
          // 6.0 visual defaults: the defaulted (never authored) features this rung still allows; reported live.
          runtimeQualityState.defaultContactHardening = step.allocation.defaultContactHardening !== false;
          runtimeQualityState.defaultAmbientOcclusion = step.allocation.defaultAmbientOcclusion !== false;
          refreshVisualDefaultsReport();
          bindRuntimeQualityDevice(auraRendererDevice(), runtimeQualityState);
          if (!userLockedPerformanceQuality) {
            const particleScale = step.rung === 0 ? 1 : 0.75;
            setRootPerformanceQuality(canvas, {
              resolutionScale: rendererResolution(options.renderer)?.dynamic === false
                ? 1
                : Math.max(step.allocation.resolutionScale, automaticResolutionScaleFloor(rendererResolution(options.renderer), resolvePixelRatio())),
              particleScale,
              lodBias: 1,
              shadowSize: step.allocation.maxShadowMapSize
            });
            applyRootParticleQuality(canvas, particleScale);
            if (options.resize !== false) resizeRenderer();
          }
        }
      }
    }
    if (lastTime !== 0 && !firstFrameEndMarked) { firstFrameEndMarked = true; markTiming("a3d:mount:first-renderFrame:end"); }
    if (!explicit || presentingAsyncFrame) noteSettlingFrame();
    if (!explicit && canSchedule() && !animationHandle && wantsFrame()) {
      animationHandle = requestAnimationFrame(scheduleFrame);
    }
  };
  const renderFrame = (time?: number, submittedDrawCalls?: number, explicit?: boolean, submittedPresented?: boolean): void => {
    activeSynchronousFrames += 1;
    try {
      renderFrameBody(time, submittedDrawCalls, explicit, submittedPresented);
    } finally {
      activeSynchronousFrames -= 1;
      if (activeSynchronousFrames === 0 && disposeAfterSynchronousFrames) {
        disposeAfterSynchronousFrames = false;
        resourceOwner.dispose();
      }
    }
  };

  const submitAsync = (clock: () => number, automatic = false): Promise<void> => {
    if (disposed) return Promise.reject(new Error("Aura3D renderer is disposed."));
    if (!renderer.renderAsync) return Promise.reject(new Error("Aura3D asynchronous submission requires the production renderer."));
    pendingFrames += 1;
    const submitted = resourceOwner.run(() => frameTail.then(async () => {
      if (disposed) throw new Error("Aura3D renderer is disposed.");
      if (automatic && pageHidden) return;
      const time = clock();
      if (automatic) {
        const delta = lastTime > 0 ? Math.min(100, Math.max(1, time - lastTime)) : 16.67;
        lastTime = time;
        if (!isPaused()) beforeRender?.(delta / 1000, "raf");
      }
      // User frame callbacks can dispose the app. Do not submit a new frame after
      // that callback; pending ownership still defers cleanup until this settles.
      if (disposed) throw new Error("Aura3D renderer is disposed.");
      const renderTime = resolveRootRenderTime(time, !automatic, isPaused, pausedRenderTime);
      let presented = !renderer.deviceLost?.();
      if (!presented) {
        reportDetectedDeviceLoss();
        if (disposed || isCancelled()) return;
      }
      const drawCalls = !presented ? 0 : await renderer.renderAsync!(renderTime).catch((error: unknown) => {
        if (renderer.deviceLost?.()) { reportDetectedDeviceLoss(); presented = false; return 0; }
        throw error;
      });
      if (!disposed) {
        const previousLastTime = lastTime;
        presentingAsyncFrame = true;
        try {
          renderFrame(renderTime, drawCalls, true, presented);
        } finally {
          presentingAsyncFrame = false;
        }
        lastTime = previousLastTime;
      }
    }).finally(() => {
      pendingFrames -= 1;
      // Coalesce invalidations that arrived while a frame owned the renderer;
      // do not enqueue a second draw until the first one has settled.
      if (pendingFrames === 0 && canSchedule() && !animationHandle && wantsFrame()) {
        animationHandle = requestAnimationFrame(scheduleFrame);
      }
    }));
    frameTail = submitted.catch(() => undefined);
    return submitted;
  };
  /*
   * WebGPU probe capture reads cube faces back asynchronously, so a synchronous
   * frame rejects it (WEBGPU_PROBE_CAPTURE_ASYNC_REQUIRED) before submitting
   * anything. Unless the app chose `frameMode: "sync"`, the loop then switches
   * this mount to asynchronous presentation instead of failing: with `frameMode`
   * unset every later frame is asynchronous, and with "async" an explicit
   * `render()` (`app.step()`) is queued as an asynchronous frame. An explicit
   * "sync" keeps the error. WebGL2 reads back synchronously and never reaches this.
   */
  let probeAsyncFrames = false;
  const asyncFrames = (): boolean => options.frameMode === "async" || probeAsyncFrames;
  const adoptAsyncFramesForProbes = (error: unknown): boolean => {
    if (options.frameMode === "sync" || !renderer.renderAsync || !isWebGPUProbeAsyncRequired(error)) return false;
    probeAsyncFrames = true;
    return true;
  };
  /** Present the frame whose synchronous attempt was rejected, without running the simulation callback again. */
  const presentRejectedFrameAsync = (clock: () => number): Promise<void> => submitAsync(clock).then(() => {
    if (canSchedule() && !animationHandle && wantsFrame()) {
      animationHandle = requestAnimationFrame(scheduleFrame);
    }
  });
  const reportAsyncFrameFailure = (error: unknown): void => {
    if (!disposed) {
      reportFrameFailure(error);
      if (!disposed) { recordFrameError(diagnosticsState, error); overlay?.update(); }
    }
  };
  const scheduleFrame = (time: number): void => {
    animationHandle = 0;
    if (disposed || pageHidden || isDocumentHidden() || isPaused()) {
      if (isDocumentHidden()) pageHidden = true;
      return;
    }
    if (pendingFrames > 0) return;
    if (coarsePointerDevice && !hasExplicitTargetFrameRate && firstPresentationReported) {
      const nowWall = performanceNow();
      const wallGap = lastMobilePacedWallMs > 0 ? nowWall - lastMobilePacedWallMs : Infinity;
      if (wallGap >= 3.5 && wallGap < 13.5) {
        if (canSchedule() && !animationHandle) animationHandle = requestAnimationFrame(scheduleFrame);
        return;
      }
      lastMobilePacedWallMs = nowWall;
    }
    if (asyncFrames()) {
      frameInvalidated = false;
      void submitAsync(() => time, true).then(() => {
        if (canSchedule() && !animationHandle && wantsFrame()) {
          animationHandle = requestAnimationFrame(scheduleFrame);
        }
      }).catch((error: unknown) => {
        if (!disposed) {
          reportFrameFailure(error);
          if (!disposed) { recordFrameError(diagnosticsState, error); overlay?.update(); }
        }
      });
    } else {
      frameInvalidated = false;
      try { renderFrame(time); } catch (error) {
        if (!disposed) {
          if (isPrd07DeviceLeaseBusy(error)) {
            // A peer sharing this canvas is still submitting. Skip this
            // automatic frame and retry instead of terminating this app.
            frameInvalidated = true;
            if (canSchedule() && !animationHandle) animationHandle = requestAnimationFrame(scheduleFrame);
          } else if (adoptAsyncFramesForProbes(error)) {
            void presentRejectedFrameAsync(() => time).catch(reportAsyncFrameFailure);
          } else {
            reportFrameFailure(error);
            if (!disposed) { recordFrameError(diagnosticsState, error); overlay?.update(); }
          }
        }
      }
    }
  };
  let unregisterAtmosphereInvalidator: (() => void) | undefined;
  let unregisterLightingInvalidator: (() => void) | undefined;
  let unregisterResourceInvalidator: (() => void) | undefined;
  const controller: WebGLRenderController = {
    update(time) {
      if (disposed) throw new Error("Aura3D renderer is disposed.");
      if (pendingFrames > 0) throw new Error("Aura3D async frame is pending; await it before advancing renderer state.");
      renderer.update?.(time);
    },
    render(time = performanceNow()) {
      /*
       * Preserve `lastTime` across an explicit render.
       *
       * `renderFrame` records `lastTime` to derive its own delta and to drive `beforeRender`. When
       * `app.step()` renders at *simulated* time for reproducibility, leaving `lastTime` on the
       * simulated clock means the first live frame after `resume()` computes its delta against a
       * different clock — a visible jump. Same defect the canvas2d path had; fixed identically so
       * the two render paths cannot disagree about what `step` does.
       */
      if (!disposed && (pageHidden || isDocumentHidden())) {
        pageHidden = true;
        return;
      }
      if (probeAsyncFrames) {
        if (disposed) throw new Error("Aura3D renderer is disposed.");
        // Probe-capturing WebGPU mounts present asynchronously: queue this explicit
        // frame, or coalesce it into the frame already in flight. app.step() and
        // app.screenshot() never get here with a frame pending (assertMutableFrame /
        // busy() guard them); direct controller renders (XR renderFrame) can.
        if (pendingFrames > 0) { frameInvalidated = true; return; }
        void submitAsync(() => time).catch(reportAsyncFrameFailure);
        return;
      }
      if (pendingFrames > 0) throw new Error("Aura3D async frame is pending; await it before synchronous rendering.");
      if (coarsePointerDevice && !hasExplicitTargetFrameRate && firstPresentationReported && !disposed) {
        const nowWall = performanceNow();
        const wallGap = lastMobilePacedWallMs > 0 ? nowWall - lastMobilePacedWallMs : Infinity;
        if (wallGap >= 3.5 && wallGap < 13.5) {
          return;
        }
        lastMobilePacedWallMs = nowWall;
      }
      const previousLastTime = lastTime;
      try { renderFrame(time, undefined, true); } catch (error) {
        if (adoptAsyncFramesForProbes(error)) {
          lastTime = previousLastTime;
          void submitAsync(() => time).catch(reportAsyncFrameFailure);
          return;
        }
        if (!isPrd07DeviceLeaseBusy(error)) {
          reportFrameFailure(error);
          // Explicit renders (app.step from a game's frame loop) rethrow to the caller; record the failure in
          // diagnostics().errors as the automatic path does, so a loop that survives the throw still shows it.
          if (!disposed) { recordFrameError(diagnosticsState, error); overlay?.update(); }
        }
        throw error;
      }
      finally { lastTime = previousLastTime; }
    },
    setPerformanceQuality(settings) {
      if (disposed || pendingFrames > 0) throw new Error("PERFORMANCE_QUALITY_BUSY: await the active frame before changing quality.");
      userLockedPerformanceQuality = true;
      setRootPerformanceQuality(canvas, settings);
      if (options.resize !== false) resizeRenderer();
      else {
        const width = Math.max(1, Math.round(baseBackingSize.width * settings.resolutionScale));
        const height = Math.max(1, Math.round(baseBackingSize.height * settings.resolutionScale));
        canvas.width = width; canvas.height = height;
        renderer.resize?.(width, height);
        syncedWidth = width; syncedHeight = height;
      }
      renderer.resetTemporalHistory?.("performance-quality");
    },
    requestFrameCapture(frame, objectIds, captureOptions) {
      if (disposed || pendingFrames || !renderer.requestFrameCapture) throw new Error("Frame capture unavailable");
      renderer.requestFrameCapture(frame, objectIds, captureOptions);
    },
    getFrameCapture(frame) {
      if (disposed || pendingFrames || !renderer.getFrameCapture) throw new Error("Frame capture unavailable");
      return renderer.getFrameCapture(frame);
    },
    getFrameCaptureDisplay(frame) {
      if (disposed || pendingFrames || !renderer.getFrameCaptureDisplay) throw new Error("Frame capture unavailable");
      return renderer.getFrameCaptureDisplay(frame);
    },
    async inspectFrame(options) {
      if (disposed || pendingFrames || !renderer.inspectFrame) throw new Error("Frame inspection unavailable");
      return renderer.inspectFrame(options);
    },
    diagnostics: () => disposed || pendingFrames > 0 ? undefined : renderer.diagnostics,
    renderAsync: (clock) => submitAsync(clock).catch((error: unknown) => {
      if (!isPrd07DeviceLeaseBusy(error)) reportFrameFailure(error);
      throw error;
    }),
    busy: () => pendingFrames > 0,
    autoAsyncFrames: () => probeAsyncFrames,
    whenIdle: async () => {
      // Snapshot the requested attempt before awaiting a frame or another
      // cleanup. A later retry must not erase this waiter's original failure.
      const retirement = currentRendererRetirement();
      await frameTail;
      if (disposed) {
        const rendererFailure = await (await retirement).completion;
        const failures = [...resourceReleaseFailures];
        if (rendererFailure) failures.push(rendererFailure.error);
        if (failures.length) throw cleanupError(failures, "Renderer retirement failed");
      }
    },
    invalidate() {
      if (disposed) return;
      frameInvalidated = true;
      restartSettling = true;
      if (canSchedule() && !animationHandle) animationHandle = requestAnimationFrame(scheduleFrame);
    },
    resetTemporalHistory(reason) {
      // Reset after the active submission, before the next one can consume history.
      resetHistory(reason);
    },
    rewindTemporalHistory() {
      if (!disposed && pendingFrames === 0) renderer.rewindTemporalHistory?.();
    },
    pause() {
      if (animationHandle && typeof cancelAnimationFrame !== "undefined") cancelAnimationFrame(animationHandle);
      animationHandle = 0;
      lastTime = 0;
    },
    resume() {
      if (!canSchedule() || animationHandle) return;
      lastTime = 0;
      resetHistory("resume");
      if (wantsFrame()) animationHandle = requestAnimationFrame(scheduleFrame);
    },
    // threejs-parity L7/SR-07: forward the backing renderer's program warm-up.
    exportResources: renderer.exportResources?.bind(renderer),
    precompile: renderer.precompile ? (time, options) => renderer.precompile!(time, options) : undefined,
    // WS-2.6 — forward device-loss subscription from whichever renderer backs this controller.
    onDeviceLost: renderer.onDeviceLost ? (listener: () => void) => renderer.onDeviceLost!(listener) : undefined,
    onDeviceRestored: renderer.onDeviceRestored ? (listener: () => void) => renderer.onDeviceRestored!(listener) : undefined,
    deviceLost: renderer.deviceLost ? () => renderer.deviceLost!() : undefined,
    // PRD-01 C-05 seam (Q-15-1): createAuraApp hangs this on
    // app[Symbol.for("a3d.prd01.renderer")] so app.setOutput / setOutputOverlay
    // reach the live lane Renderer. Without it setOutput only queued (#1083 GPU:
    // tone mapping + exposure never applied).
    get auraRenderer() { return renderer.auraRenderer; },
    dispose() {
      if (disposingController || releasingResources || disposingRenderer) return;
      if (disposed) {
        const previous = rendererRetirement;
        // The first release is still waiting for an in-flight frame, or an
        // asynchronous retirement has not failed. Never overlap either one.
        if (!previous || queuedRendererRetry || (!previous.failure && !previous.synchronousFailures.length)) return;
        if (previous.pending) {
          // A synchronous failure can coexist with asynchronous retirement.
          // Coalesce retries until that retirement has actually settled.
          queuedRendererRetry = previous.completion.then(() => {
            queuedRendererRetry = undefined;
            return startRendererRetirement();
          });
          return;
        }
        disposingController = true;
        try {
          const retry = startRendererRetirement();
          if (retry.synchronousFailures.length) {
            const failures: unknown[] = [];
            if (firstRendererFailure) appendFailure(failures, firstRendererFailure.error);
            for (const error of retry.synchronousFailures) appendFailure(failures, error);
            throw cleanupError(failures, "Renderer retirement failed");
          }
        } finally {
          disposingController = false;
        }
        return;
      }
      disposed = true;
      clearIncompleteTimer();
      disposingController = true;
      const failures: unknown[] = [];
      const cleanup = (fn: (() => void) | undefined): void => {
        if (!fn) return;
        try { fn(); } catch (error) { failures.push(error); }
      };
      try {
        cleanup(unregisterLightingInvalidator);
        cleanup(unregisterResourceInvalidator);
        cleanup(unregisterAtmosphereInvalidator);
        cleanup(releaseFrameLoopTopologySub);
        cleanup(() => frameLoopRetainedCache.dispose());
        if (animationHandle && typeof cancelAnimationFrame !== "undefined") cleanup(() => cancelAnimationFrame(animationHandle));
        cleanup(() => resizeObserver?.disconnect());
        if (typeof window !== "undefined") cleanup(() => window.removeEventListener("resize", resizeRenderer));
        if (releaseWorkerSize) cleanup(releaseWorkerSize);
        if (typeof document !== "undefined") cleanup(() => document.removeEventListener("visibilitychange", onVisibilityChange));
        if (activeSynchronousFrames > 0) disposeAfterSynchronousFrames = true;
        else cleanup(() => resourceOwner.dispose());
        const resourceFailures = [...resourceReleaseFailures, ...(rendererRetirement?.synchronousFailures ?? [])];
        if (resourceFailures.length) failures.push(cleanupError(resourceFailures, "Renderer resource cleanup failed"));
        if (failures.length) throw cleanupError(failures, "Renderer controller cleanup failed");
      } finally {
        disposingController = false;
      }
    }
  };
  controllerOwnsCleanup = true;
  try {
    unregisterLightingInvalidator = runtimeNodes && controller.invalidate
      ? setAdvancedLightingInvalidator(runtimeNodes, () => controller.invalidate?.()) : undefined;
    const unregisterResources = renderer.onResourceChange?.(() => controller.invalidate?.());
    // A `.cube` that arrives after a static scene stopped drawing would otherwise never show.
    const unregisterLuts = onPostLutSettled(() => controller.invalidate?.());
    unregisterResourceInvalidator = () => { unregisterLuts(); unregisterResources?.(); };
    // App mounts subscribe through their owner, never through a canvas-global
    // source which could belong to a different app sharing that canvas.
    if (prd07?.subscribePrd07Atmosphere) {
      unregisterAtmosphereInvalidator = prd07.subscribePrd07Atmosphere(() => controller.invalidate?.());
    } else {
      // Preserve the existing standalone frame-loop compatibility path.
      const source = getRootRenderSource(canvas, runtimeOwner ?? canvas)?.source as
        | { readonly atmosphere?: { onRenderChange?(listener: () => void): () => void } | null }
        | undefined;
      unregisterAtmosphereInvalidator = source?.atmosphere?.onRenderChange?.(() => controller.invalidate?.());
    }
    // Publish the controller before the first submission can stall. Callers may
    // subscribe to device events and dispose it while the first frame is pending.
    if (backend) readiness?.onRendererReady(backend, controller);
    if (disposed || isCancelled()) {
      controller.dispose();
      await controller.whenIdle?.();
      return cancelledController();
    }
    // `renderer.debug`: GPU debug groups / validation scopes on WebGPU; WebGL2 validation was chosen at device creation.
    const debugReport = applyRendererDebug(options.renderer?.debug, backend,
      (renderer.auraRenderer as { readonly device?: unknown } | undefined)?.device,
      (message) => {
        if (disposed || diagnosticsState.errors.includes(message)) return;
        while (diagnosticsState.errors.length >= 128) diagnosticsState.errors.shift();
        diagnosticsState.errors.push(message);
      },
      () => diagnosticsState.errors.filter((entry) => entry.includes("WEBGL_DRAW_FAILED") || /WebGL2 .* failed/.test(entry)).length);
    if (debugReport) diagnosticsState.rendererMount = { ...diagnosticsState.rendererMount, debug: debugReport };
    // `renderer.compile`: warm every program and native pipeline this scene's first frame needs before that frame is
    // presented (both backends: Renderer.precompile compiles WebGL2 programs and builds WebGPU pipelines).
    await runMountPrecompile(renderer, options, qrFlags, diagnosticsState);
    if (disposed || isCancelled()) {
      controller.dispose();
      await controller.whenIdle?.();
      return cancelledController();
    }
    firstSubmissionStarted = true;
    if (options.frameMode === "async") {
      await submitAsync(() => performanceNow(), true);
      if (canSchedule() && !animationHandle && wantsFrame()) {
        animationHandle = requestAnimationFrame(scheduleFrame);
      }
    } else {
      try { renderFrame(); }
      catch (error) {
        if (adoptAsyncFramesForProbes(error)) {
          // Same as the lease-busy retry below: the simulation callback already ran.
          await presentRejectedFrameAsync(() => performanceNow());
        } else {
          if (!isPrd07DeviceLeaseBusy(error) || !renderer.renderAsync) throw error;
          // The synchronous first attempt already ran the simulation callback.
          // Await a queued presentation without advancing it a second time.
          await submitAsync(() => performanceNow());
        }
      }
    }
  } catch (error) {
    reportFrameFailure(error);
    const failures: unknown[] = [error];
    try { controller.dispose(); } catch (cleanupFailure) { failures.push(cleanupFailure); }
    try { await controller.whenIdle?.(); } catch (cleanupFailure) {
      if (!failures.some(failure => failure === cleanupFailure
        || (failure instanceof AggregateError && failure.errors.includes(cleanupFailure)))) failures.push(cleanupFailure);
    }
    if (failures.length > 1) {
      if (backend === "webgpu") throw frameSetupCleanupFailure(error, failures.slice(1));
      throw new AggregateError(failures, "Renderer mount and cleanup failed", { cause: error });
    }
    throw error;
  }
  return controller;
  } catch (error) {
    if (controllerOwnsCleanup || renderer.backend !== "webgpu" || rawRetirement === "done") throw error;
    // Setup before the controller is published can have installed callbacks or
    // labels. Retire the renderer if possible, but quarantine this canvas
    // because those partially installed owners have no complete receipt.
    const failures: unknown[] = [new Error("Frame-loop setup did not complete")];
    if (rawRetirement === "not-started") {
      try { renderer.dispose(); await renderer.whenDisposed?.(); } catch (cleanupError) { failures.push(cleanupError); }
    }
    throw frameSetupCleanupFailure(error, failures);
  }
}

function pushWarnings(state: MutableDiagnostics, warnings: readonly string[]): void {
  for (const warning of warnings) if (!state.warnings.includes(warning)) state.warnings.push(warning);
}

function recordFrameError(state: MutableDiagnostics, error: unknown): void {
  // productionRenderErrorMessage redacts credentials; bound and deduplicate history.
  const message = `RENDER_FRAME_TERMINAL: ${productionRenderErrorMessage(error)}`;
  if (state.errors.includes(message)) return;
  while (state.errors.length >= 128) state.errors.shift();
  state.errors.push(message);
}

export { createWorkerFrameScheduler, type WorkerFrameFailureKind, type WorkerScheduledFrame, type WorkerFrameSchedulerOptions, type WorkerFrameScheduler } from "./workerFrameLoop.js";

export interface FrameRateMeter {
  /** Record one presented frame at `time` (ms, the rAF timestamp). */
  sample(time: number): void;
  /** Frames per second over the window, to 0.01; 0 until two frames were sampled. */
  fps(): number;
}

/**
 * ENG-FPS: frame rate averaged over the presented frames of the last `windowMs` (default 1 s). `diagnostics().fps` used to be the constant
 * 60 on the WebGL path (`fps || 60`) and `1000 / delta` of the single last frame on the canvas path, so it read 60 while a
 * measured rAF loop ran at 0.4-0.85 fps. The window keeps the newest frame older than `windowMs` as well, so a loop slower than
 * one frame per window still reports its real rate (two frames 2.5 s apart: 0.4).
 */
export function createFrameRateMeter(windowMs = 1000): FrameRateMeter {
  const times: number[] = [];
  // A canvas is presented once per task, so renders issued in the same task (a loop of `app.step()` calls) are one frame.
  let sampledThisTask = false;
  const resetSampledThisTask = (): void => { sampledThisTask = false; };
  return {
    sample(time) {
      if (!Number.isFinite(time) || sampledThisTask) return;
      if (times.length > 0 && time <= times[times.length - 1]!) return;
      sampledThisTask = true;
      queueMicrotask(resetSampledThisTask);
      times.push(time);
      // Drop frames older than the window, keeping one before it so the span always covers at least one interval.
      while (times.length > 2 && time - times[1]! >= windowMs) times.shift();
    },
    fps() {
      if (times.length < 2) return 0;
      const span = times[times.length - 1]! - times[0]!;
      // Two decimals, so a software-GL loop at one frame every 20 s reads 0.05, not 0.
      return span > 0 ? Math.round(((times.length - 1) * 1000 / span) * 100) / 100 : 0;
    }
  };
}

/**
 * Whether the *scene* declares something that changes over time.
 *
 * Deliberately conservative: a fully static scene should render once and stop rather than
 * burn a core redrawing an identical frame.
 *
 * It is not sufficient on its own, and that was a real defect. This predicate can only see
 * what the scene *declares* — a looping timeline, a moving camera, an animated or mutable
 * node. It cannot see a physics simulation or a frame callback the route drives itself. So
 * an app whose only motion came from `app.physics.step()` inside `app.onFrame()` rendered
 * exactly **one** frame and froze: measured `frames: 1` with no console error, in a
 * clean-room project where every crate should have been falling. Callers therefore combine
 * this with their own `requiresFrames()`.
 */
export function shouldContinuouslyRender(snapshot: AuraSceneSnapshot): boolean {
  if (snapshot.timeline?.mode === "loop") return true;
  if (snapshot.camera.mode === "orbit" && snapshot.camera.autoRotate && snapshot.camera.captureTime === undefined) return true;
  if (snapshot.camera.mode === "dolly" || snapshot.camera.mode === "follow" || snapshot.camera.mode === "path" || snapshot.camera.mode === "flythrough") return true;
  // Declared clock consumers (custom shader reading uTime, world.water, drifting sky clouds): the scene
  // looks frozen after one frame otherwise. A pinned capture time (`camera.captureTime`) keeps it idle.
  if (snapshot.camera.captureTime === undefined && sceneConsumesClock(snapshot.nodes)) return true;
  // `renderer.pathTrace` accumulates samples on every frame until it converges.
  if (findPathTraceSpecs(snapshot.nodes).some((spec) => spec.enabled)) return true;
  return snapshot.nodes.some((node) => {
    if ("runtime" in node && node.runtime?.mutable !== false) return true;
    if ((node.kind === "model" || node.kind === "primitive") && node.animation) return true;
    if (node.kind !== "effect") return false;
    return node.effect === "particles" || node.effect === "rain";
  });
}

/** True when `error` (or a cause / aggregated error) is the WebGPU probe capture's async-readback requirement. */
function isWebGPUProbeAsyncRequired(error: unknown, depth = 0): boolean {
  if (depth > 4 || error === null || typeof error !== "object") return false;
  const message = (error as { readonly message?: unknown }).message;
  if (typeof message === "string" && message.startsWith("WEBGPU_PROBE_CAPTURE_ASYNC_REQUIRED")) return true;
  if (error instanceof AggregateError && error.errors.some((inner) => isWebGPUProbeAsyncRequired(inner, depth + 1))) return true;
  return isWebGPUProbeAsyncRequired((error as { readonly cause?: unknown }).cause, depth + 1);
}

/** Normalised `renderer.compile`: `undefined` when the app did not ask for a pre-first-frame warmup. */
export function resolveRendererCompileOption(option: unknown): import("@aura3d/rendering").RendererPrecompileOptions | undefined {
  if (option === undefined || option === false || option === null) return undefined;
  if (option === true) return { timeoutMs: MOUNT_PRECOMPILE_TIMEOUT_MS };
  if (typeof option !== "object") {
    throw new TypeError(`renderer.compile must be a boolean or an options object; got ${typeof option}.`);
  }
  const { timeoutMs, ...rest } = option as import("@aura3d/rendering").RendererPrecompileOptions;
  return { ...rest, timeoutMs: timeoutMs ?? MOUNT_PRECOMPILE_TIMEOUT_MS };
}

/** Default bound on the mount warmup, the same wait a first frame gets for pending programs. */
const MOUNT_PRECOMPILE_TIMEOUT_MS = 15_000;

/**
 * Runs `renderer.compile` on a freshly mounted renderer and records the outcome in
 * `diagnostics().rendererMount.precompile`. A failure fails the mount under `renderer.strictMount ?? strict ??
 * A3D_QR_STRICT`; otherwise it becomes a warning and the first frame compiles whatever is left on demand.
 */
export async function runMountPrecompile(
  renderer: Pick<WebGLSceneRenderer, "precompile">,
  options: Pick<AuraCreateAppOptions, "renderer" | "strict">,
  flags: QrFlags,
  diagnosticsState: MutableDiagnostics
): Promise<void> {
  const request = resolveRendererCompileOption(options.renderer?.compile);
  if (!request) return;
  const strictMount = options.renderer?.strictMount ?? options.strict ?? flags.on("A3D_QR_STRICT");
  const startedAt = performanceNow();
  const fail = (error: unknown): void => {
    const message = error instanceof Error ? error.message : String(error);
    diagnosticsState.rendererMount = {
      ...diagnosticsState.rendererMount,
      precompile: { status: "failed", compiledPrograms: 0, durationMs: performanceNow() - startedAt, fallbackReasons: [], error: message }
    };
    if (strictMount) throw new AuraRuntimeError("renderer-mount-failed", `renderer.compile: the pre-first-frame warmup failed: ${message}`, { cause: error });
    diagnosticsState.warnings.push(`RENDERER_PRECOMPILE_FAILED: renderer.compile warmup failed (${message}); the first frame compiles its programs on demand.`);
  };
  if (!renderer.precompile) {
    fail(new Error("the mounted renderer has no precompile path"));
    return;
  }
  let result: import("../nodes/types/runtime.js").AuraPrecompileResult;
  try {
    result = await renderer.precompile(0, request);
  } catch (error) {
    fail(error);
    return;
  }
  diagnosticsState.rendererMount = {
    ...diagnosticsState.rendererMount,
    precompile: {
      status: "compiled",
      compiledPrograms: result.compiledPrograms,
      durationMs: result.durationMs,
      fallbackReasons: [...(result.fallbackReasons ?? [])]
    }
  };
}
