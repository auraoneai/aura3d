/**
 * The renderer a render worker mounts: the same core app the page mounts, on the transferred OffscreenCanvas.
 *
 * The page prepares a scene before it reaches the compiler (group flattening with parent links, the plain and cold-start
 * looks, the 6.0 visual defaults, the render path, MSAA, the quality governor, the C-38 app extensions). A renderer built
 * directly from the compiler skipped all of that, so models inside groups stayed at their authored place and worker frames
 * looked different. Here the worker runs `createAuraApp` itself, so both sides share one code path.
 *
 * The page keeps what needs a document or game code: frame callbacks, physics, the camera controller, input and labels.
 * It sends node changes and app calls, and each worker frame is one `app.step(dt)`.
 */
import type { AuraApp, AuraAppTarget, AuraCreateAppOptions, AuraRendererDiagnosticReport, AuraSceneSnapshot, WebGLSceneRenderer } from "../nodes/types.js";
import type { PhysicsWorldAccess } from "../physics/PhysicsWorldAccess.js";
import type { ShaderFailureRecord } from "@aura3d/rendering";
import { createAuraAppWithPhysicsWorldAccess } from "./createAuraAppCore.js";
import { createViewProjection } from "../sceneMath.js";
import { AuraWorkerError } from "./workerError.js";
import { adoptWorkerCanvas } from "./workerCanvasState.js";
import { AURA_APP_RENDERER_REPORT } from "./screenshot.js";

/** Physics runs on the page, which sends the resulting transforms. */
const pagePhysicsAccess: PhysicsWorldAccess = {
  async preload() { /* the page owns the solver */ },
  requireReady(): never { throw new AuraWorkerError("Physics runs on the page of a worker app.", "worker-unsupported"); }
};

export interface WorkerAppRenderer extends WebGLSceneRenderer {
  /** The app whose members replay the page's app calls. */
  readonly app: AuraApp;
  /** The app's live warnings and errors. */
  messages(): { readonly warnings: readonly string[]; readonly errors: readonly string[] };
}

export async function createWorkerAppRenderer(
  canvas: OffscreenCanvas,
  scene: AuraSceneSnapshot,
  options: Omit<AuraCreateAppOptions, "scene" | "worker">,
  signal: AbortSignal,
  /** Told about each shader that fails, from the first compile on. */
  onShaderFailure?: (failure: ShaderFailureRecord) => void
): Promise<WorkerAppRenderer> {
  const cancelled = (): AuraWorkerError => new AuraWorkerError("Worker request cancelled.", "cancelled", "recoverable");
  adoptWorkerCanvas(canvas);
  const app = createAuraAppWithPhysicsWorldAccess(pagePhysicsAccess, canvas as unknown as AuraAppTarget, {
    ...options,
    scene,
    // The worker's scheduler drives every frame, and the page owns the camera controller and the overlays.
    autoStart: false,
    routeState: false,
    diagnostics: false,
    camera: { ...options.camera, legacy: true }
  });
  if (onShaderFailure) app.onShaderError?.(onShaderFailure);
  let disposal: Promise<void> | undefined;
  const dispose = (): void => {
    if (disposal) return;
    disposal = app.disposeAsync();
    void disposal.catch(() => undefined);
  };
  const outcome = await app.readiness({ signal });
  if (outcome.state !== "ready" || signal.aborted) {
    dispose();
    await disposal!.catch(() => undefined);
    if (signal.aborted || outcome.state === "cancelled") throw cancelled();
    if (outcome.state === "failed") throw new AuraWorkerError(outcome.message, outcome.code);
    throw new AuraWorkerError(`Worker app readiness ${outcome.state}.`, "worker-renderer-failed");
  }
  let lastTime = 0;
  const auraRenderer = (): unknown => (app as unknown as Record<symbol, unknown>)[Symbol.for("a3d.prd01.renderer")];
  const report = () => (app as unknown as Record<symbol, (() => { readonly renderer?: AuraRendererDiagnosticReport; readonly warnings: readonly string[]; readonly errors: readonly string[] }) | undefined>)[AURA_APP_RENDERER_REPORT]?.();
  return {
    app,
    get backend() { return app.backend; },
    get auraRenderer() { return auraRenderer(); },
    messages: () => report() ?? { warnings: [], errors: [] },
    get diagnostics() {
      return report()?.renderer ?? app.diagnostics().renderer as AuraRendererDiagnosticReport;
    },
    render(time) {
      const dt = Math.max(0, (time - lastTime) / 1000);
      lastTime = time;
      app.step(dt);
      const termination = app.renderTermination?.();
      if (termination?.state === "failed") throw new AuraWorkerError(termination.message, termination.code);
      const counted = auraRenderer() as { readonly device?: { drawCallCount?(): number } } | undefined;
      return counted?.device?.drawCallCount?.() ?? app.info?.render.calls ?? 0;
    },
    // The page projects its DOM labels with the camera of the frame just drawn.
    viewProjection: (time) => createViewProjection(app.scene, canvas.width / Math.max(1, canvas.height), time, app.nodes),
    // The frame loop measures the size the page published for this canvas (workerCanvasState.ts).
    resize() { /* handled by the app's own frame loop */ },
    resetTemporalHistory() { (app as { cutCamera?: () => void }).cutCamera?.(); },
    onDeviceLost: (listener) => app.onDeviceLost(listener),
    onDeviceRestored: (listener) => app.onDeviceRestored(listener),
    deviceLost: () => app.deviceLost(),
    dispose,
    whenDisposed: () => disposal ?? Promise.resolve()
  };
}
