/**
 * PRD-01 C-05 output surface. The C-38 extension factory mounts this on
 * `app.output` for every app:
 *  - `setOutput()`/`setOutputOverlay()` forward to the live `Renderer` via the
 *    Q-15-1 `PRD01_RENDERER` seam when `A3D_QR_CORE_OUTPUT` is on and the
 *    mount has landed; calls before mount flush on the error-watch interval
 *    or at `capture()`. Off the flag (or another backend) the surface records
 *    intent and `setOutputOverlay` keeps the DOM fallback.
 *  - `capture()` renders one frame synchronously and readPixels the canvas
 *    framebuffer in the same task (`app.screenshot()` PNG fallback).
 *  - `diagnostics().output` reports requested vs applied so divergence is
 *    visible instead of silent.
 *  - `onRendererError()` fires for errors observed via `app.diagnostics()`.
 */

import type { AuraApp, AuraCreateAppOptions } from "../../agent-api/index";
import type { AuraOutputOptions, AuraOutputOverlay, AuraOutputSurface } from "../../contracts/output";
import type { QrFlags } from "@aura3d/rendering/contracts";
import { qrCoreOutputOn, RenderDeviceError } from "@aura3d/rendering";
import type { AuraToneMappingOperator } from "../../contracts/output";
import { PRD01_OUTPUT_STATE, type Prd01OutputState } from "./diagnostics";
import { appCanvasOf } from "../../agent-api/app/screenshot.js";
import { resolveAppOutputColorPolicy } from "../../agent-api/app/colorManagement.js";
import { updateAuthoredPostOutput } from "../../agent-api/postBridge.js";
import { normalizeOutputToneMapping } from "../../agent-api/app/toneMappingNames.js";
import { isPlainDefaultOutput } from "../../agent-api/looks/plainLook.js";
import { leaveDirectPath } from "../../agent-api/app/renderPath.js";

/**
 * C-05 URL reader (Phase 5, §14): games opt in to the tonemap A/B with
 * `?aura3d-tonemap=aces|agx` (plus `&aura3d-exp=<n>` for the ramp). Wins over
 * `options.output.toneMapping`; invalid values are ignored. Re-exported
 * through `lanes/prd01.ts`.
 */
export function readAura3dTonemapQuery(search?: string): { readonly toneMapping?: AuraToneMappingOperator; readonly exposure?: number } {
  if (typeof window === "undefined" && search === undefined) return {};
  const params = new URLSearchParams(search ?? window.location.search);
  const tm = params.get("aura3d-tonemap") ?? params.get("tm");
  const operators: readonly AuraToneMappingOperator[] = ["none", "linear", "reinhard", "aces", "agx", "neutral"];
  const expParam = params.get("aura3d-exp") ?? params.get("exp");
  const exp = expParam === null ? NaN : Number(expParam);
  return {
    ...(tm !== null && (operators as readonly string[]).includes(tm) ? { toneMapping: tm as AuraToneMappingOperator } : {}),
    ...(Number.isFinite(exp) ? { exposure: exp } : {})
  };
}

export const PRD01_OUTPUT_DISPOSE = Symbol.for("a3d.prd01.output-dispose");

/** Q-15-1 seam: the live `Renderer` hangs here once the production mount lands. */
const PRD01_RENDERER = Symbol.for("a3d.prd01.renderer");

interface Prd01OutputRenderer {
  setOutput(options: {
    readonly toneMapping?: AuraOutputOptions["toneMapping"];
    readonly customToneCurve?: AuraOutputOptions["customToneCurve"];
    readonly exposure?: number;
    readonly dithering?: boolean;
    readonly backgroundCoverage?: boolean;
    readonly outputColorSpace?: AuraOutputOptions["outputColorSpace"];
    readonly alphaMode?: AuraOutputOptions["alphaMode"];
    readonly inputAlphaMode?: AuraOutputOptions["inputAlphaMode"];
    readonly overlay?: AuraOutputOverlay;
  }): void;
  setOutputOverlay(overlay: AuraOutputOverlay | null): void;
  readonly appliedOutput?: unknown;
  readonly postSkipped?: unknown;
  /** False when the renderer took the direct canvas path (`quality: "auto"` on a plain scene): OutputPass never runs. */
  readonly outputPathActive?: boolean;
}

function laneRenderer(app: AuraApp): Prd01OutputRenderer | undefined {
  return (app as unknown as Record<symbol, Prd01OutputRenderer | undefined>)[PRD01_RENDERER];
}

/** AuraOutputOptions → Renderer output options (autoExposure/preset are lane-03's). */
export function toRendererOutput(output: Partial<AuraOutputOptions>): {
  readonly toneMapping?: AuraOutputOptions["toneMapping"];
  readonly customToneCurve?: AuraOutputOptions["customToneCurve"];
  readonly exposure?: number;
  readonly dithering?: boolean;
  readonly backgroundCoverage?: boolean;
  readonly outputColorSpace?: AuraOutputOptions["outputColorSpace"];
  readonly alphaMode?: AuraOutputOptions["alphaMode"];
  readonly inputAlphaMode?: AuraOutputOptions["inputAlphaMode"];
} {
  return {
    ...(output.customToneCurve !== undefined ? { customToneCurve: output.customToneCurve } : {}),
    ...(output.toneMapping !== undefined ? { toneMapping: output.toneMapping } : {}),
    ...(output.exposure !== undefined ? { exposure: output.exposure } : {}),
    ...(output.dither !== undefined ? { dithering: output.dither } : {}),
    ...(output.backgroundPassthrough !== undefined ? { backgroundCoverage: output.backgroundPassthrough } : {}),
    ...(output.outputColorSpace !== undefined ? { outputColorSpace: output.outputColorSpace } : {}),
    ...(output.alphaMode !== undefined ? { alphaMode: output.alphaMode } : {}),
    ...(output.inputAlphaMode !== undefined ? { inputAlphaMode: output.inputAlphaMode } : {})
  };
}

/** Check the merged policy even while there is no renderer to validate it. */
function validateInputAlphaPolicy(alphaMode: AuraOutputOptions["alphaMode"], inputAlphaMode: unknown): void {
  if (inputAlphaMode !== undefined && inputAlphaMode !== "premultiplied") {
    throw new RenderDeviceError("OUTPUT_INPUT_ALPHA_MODE_UNSUPPORTED: expected premultiplied scene-linear opacity", "OUTPUT_INPUT_ALPHA_MODE_UNSUPPORTED", { inputAlphaMode });
  }
  if (alphaMode === "straight" || alphaMode === "premultiplied") {
    if (inputAlphaMode !== "premultiplied") {
      throw new RenderDeviceError("OUTPUT_INPUT_ALPHA_MODE_UNAVAILABLE: alpha-preserving output requires a premultiplied scene-linear source", "OUTPUT_INPUT_ALPHA_MODE_UNAVAILABLE");
    }
  } else if (inputAlphaMode !== undefined) {
    throw new RenderDeviceError("OUTPUT_INPUT_ALPHA_MODE_UNSUPPORTED: opaque output uses the legacy coverage contract", "OUTPUT_INPUT_ALPHA_MODE_UNSUPPORTED");
  }
}

type RendererErrorListener = (e: { readonly code: string; readonly message: string; readonly cause?: unknown }) => void;

function findAppCanvas(app: AuraApp): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const own = appCanvasOf(app);
  if (own) return own;
  const shot = app.screenshot();
  if (shot.width <= 0) return null;
  // The lane bench page mounts exactly one canvas; when several exist the
  // overlay is reported as not applied rather than guessed.
  const canvases = Array.from(document.querySelectorAll("canvas"));
  const candidates = canvases.filter((canvas) => canvas.width === shot.width && canvas.height === shot.height);
  return candidates.length === 1 ? candidates[0]! : null;
}

function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  if (typeof fetch === "function") return fetch(dataUrl).then((response) => response.blob());
  return Promise.resolve(new Blob([dataUrl], { type: "image/png" }));
}

export function createPrd01OutputSurface(
  app: AuraApp,
  ctx: { readonly flags: QrFlags; readonly options: AuraCreateAppOptions }
): AuraOutputSurface {
  const initialOutput = { ...ctx.options.renderer?.output, ...ctx.options.output };
  const initialPolicy = resolveAppOutputColorPolicy(initialOutput);
  let currentPolicy = initialPolicy;
  let currentInputAlphaMode = initialOutput.inputAlphaMode;
  const requested: Record<string, unknown> = { ...initialOutput, ...readAura3dTonemapQuery() };
  // Plain look: the output the engine chose (neutral, exposure 1) is drawn by the forward program on the direct path, so
  // only keys the author set (an option, the URL, `setOutput`) count as an output the direct path cannot apply.
  const authoredKeys = new Set<string>(isPlainDefaultOutput(ctx.options.output) && ctx.options.renderer?.output === undefined
    ? Object.keys(readAura3dTonemapQuery())
    : Object.keys(requested));
  const applied: Record<string, unknown> = {};
  const outputPath = qrCoreOutputOn(ctx.flags);
  const directPathMessage = (what: string): string =>
    `${what} has no effect: this app rendered on the direct path (quality "auto", no post-processing, HDR output or transmission authored). Pass \`output\` to createAuraApp or \`quality: "production"\` so the HDR output pass runs.`;
  let warnedDirectPath = false;
  const warnDirectPath = (what: string): void => {
    if (warnedDirectPath) return;
    warnedDirectPath = true;
    const entry = { code: "OUTPUT_IGNORED_DIRECT_PATH", message: directPathMessage(what) };
    emitted.push(entry);
    for (const listener of listeners) listener(entry);
    if (typeof console !== "undefined") console.warn(`[aura3d] ${entry.message}`);
  };
  let pendingOutput: Partial<AuraOutputOptions> | null = outputPath ? { ...(requested as Partial<AuraOutputOptions>) } : null;
  const listeners = new Set<RendererErrorListener>();
  const emitted: { code: string; message: string }[] = [];
  let overlayEl: HTMLDivElement | null = null;
  let disposed = false;
  let lastErrorCount = 0;

  let lastDegradationCount = 0;
  const emitObservedErrors = (): void => {
    if (listeners.size === 0) return;
    try {
      const diagnostics = app.diagnostics() as {
        readonly errors: readonly string[];
        readonly degradations?: readonly { readonly code: string; readonly message: string; readonly cause?: unknown }[];
      };
      // C-36/C-05 real: forward degradations (renderer-mount-failed et al.)
      // with their actual codes and causes before the plain errors.
      const degradations = diagnostics.degradations ?? [];
      if (degradations.length > lastDegradationCount) {
        for (const degradation of degradations.slice(lastDegradationCount)) {
          const entry = { code: degradation.code, message: degradation.message, cause: degradation.cause };
          emitted.push(entry);
          for (const listener of listeners) listener(entry);
        }
        lastDegradationCount = degradations.length;
      }
      const errors = diagnostics.errors;
      if (errors.length <= lastErrorCount) return;
      for (const message of errors.slice(lastErrorCount)) {
        const entry = { code: "renderer-error", message: String(message) };
        emitted.push(entry);
        for (const listener of listeners) listener(entry);
      }
      lastErrorCount = errors.length;
    } catch {
      return;
    }
  };
  /** Apply any requested-but-unmounted output once `PRD01_RENDERER` attaches. */
  const flushPendingOutput = (): void => {
    if (pendingOutput === null) return;
    const renderer = outputPath ? laneRenderer(app) : undefined;
    if (!renderer) return;
    const pending = pendingOutput;
    pendingOutput = null;
    if (renderer.outputPathActive === false) {
      if (Object.keys(pending).some((key) => authoredKeys.has(key))) {
        // A plain-look app remounts on the HDR target; keep the output pending until that renderer attaches (this renderer
        // is still the direct one while the remount runs). Any other direct-path app is told.
        if (leaveDirectPath(app, "app.setOutput()")) pendingOutput = pending;
        else warnDirectPath("app.setOutput() / output options");
      }
      return;
    }
    renderer.setOutput(toRendererOutput(pending));
    Object.assign(applied, pending);
  };

  const errorWatch: ReturnType<typeof setInterval> | undefined =
    typeof setInterval === "function"
      ? setInterval(() => {
          emitObservedErrors();
          flushPendingOutput();
        }, 400)
      : undefined;

  const state: Prd01OutputState = {
    snapshot: () => ({
      implementation: outputPath && laneRenderer(app) ? ("real" as const) : ("stub" as const),
      requested: { ...requested },
      applied: { ...applied },
      overlay: { mounted: overlayEl !== null, via: overlayEl === null ? "none" : "dom" },
      rendererErrors: [...emitted]
    })
  };

  const surface = {
    [PRD01_OUTPUT_STATE]: state,
    setOutput(output: Partial<AuraOutputOptions>): void {
      // Renderer forwarding already treats undefined as omitted. Do the same
      // for policy state and the post bridge, rather than dropping a warranty
      // from one route while retaining it in another.
      const patch = { ...normalizeOutputToneMapping(output, "app.output.setOutput") };
      if (patch.outputColorSpace === undefined) delete patch.outputColorSpace;
      if (patch.alphaMode === undefined) delete patch.alphaMode;
      if (patch.inputAlphaMode === undefined) delete patch.inputAlphaMode;
      const nextPolicy = resolveAppOutputColorPolicy({ ...currentPolicy, ...patch });
      if (nextPolicy.alphaMode !== initialPolicy.alphaMode) {
        throw new Error(`OUTPUT_ALPHA_MODE_UNAVAILABLE: canvas was created for ${initialPolicy.alphaMode}`);
      }
      const nextInputAlphaMode = patch.inputAlphaMode !== undefined ? patch.inputAlphaMode : currentInputAlphaMode;
      validateInputAlphaPolicy(nextPolicy.alphaMode, nextInputAlphaMode);
      const renderer = outputPath ? laneRenderer(app) : undefined;
      const pending = { ...(pendingOutput ?? {}), ...patch };
      if (renderer && renderer.outputPathActive !== false) renderer.setOutput(toRendererOutput(pending));
      currentPolicy = nextPolicy;
      currentInputAlphaMode = nextInputAlphaMode;
      Object.assign(requested, patch);
      for (const key of Object.keys(patch)) authoredKeys.add(key);
      updateAuthoredPostOutput(app, patch);
      if (!renderer) {
        // Mount pending: the watch interval flushes when PRD01_RENDERER attaches.
        pendingOutput = pending;
        return;
      }
      pendingOutput = null;
      if (renderer.outputPathActive === false) {
        // Plain look: mount again on the HDR target; the watch interval applies the output once that renderer attaches.
        if (leaveDirectPath(app, "app.setOutput()")) pendingOutput = pending;
        else warnDirectPath("app.setOutput()");
        return;
      }
      Object.assign(applied, pending);
    },
    setOutputOverlay(overlay: AuraOutputOverlay): { readonly applied: boolean; readonly reason?: "no-post-pass" | "disposed" | "dom-fallback" } {
      if (disposed) return { applied: false, reason: "disposed" };
      // Phase 4 (C-05): the in-shader OutputPass overlay is the real path under
      // A3D_QR_CORE_OUTPUT; DOM overlay remains the flag-off/other-backend fallback,
      // and is also used when OutputPass was bypassed by the scene's LegacyPost chain
      // (`renderer.postSkipped` truthy).
      const outputRenderer = outputPath ? laneRenderer(app) : undefined;
      // Plain look: a visible overlay is drawn by OutputPass, so the app mounts again on the HDR target (the DOM fallback
      // below covers the frames until that renderer attaches).
      if (outputRenderer?.outputPathActive === false && ((overlay.flash?.[3] ?? 0) !== 0 || (overlay.vignette?.[3] ?? 0) !== 0 || (overlay.fade?.[3] ?? 0) !== 0)) {
        leaveDirectPath(app, "app.setOutputOverlay()");
      }
      // On the direct path OutputPass never runs, so the overlay takes the DOM fallback below.
      const renderer = outputRenderer?.outputPathActive === false ? undefined : outputRenderer;
      if (renderer) {
        flushPendingOutput();
        renderer.setOutputOverlay({
          flash: overlay.flash ?? [0, 0, 0, 0],
          vignette: overlay.vignette ?? [0, 0, 0, 0],
          shape: overlay.shape ?? [0.7, 0.3],
          fade: overlay.fade ?? [0, 0, 0, 0]
        });
        if (!renderer.postSkipped) {
          overlayEl?.remove();
          overlayEl = null;
          return { applied: true };
        }
      }
      const canvas = findAppCanvas(app);
      if (!canvas) return { applied: Boolean(renderer), reason: "dom-fallback" };
      const flash = overlay.flash ?? [0, 0, 0, 0];
      const vignette = overlay.vignette ?? [0, 0, 0, 0];
      const fade = overlay.fade ?? [0, 0, 0, 0];
      if (flash[3] === 0 && vignette[3] === 0 && fade[3] === 0) {
        overlayEl?.remove();
        overlayEl = null;
        return { applied: true, ...(renderer ? {} : { reason: "dom-fallback" as const }) };
      }
      overlayEl ??= document.createElement("div");
      overlayEl.className = "a3d-output-overlay";
      const rect = canvas.getBoundingClientRect();
      overlayEl.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;pointer-events:none;z-index:2;`;
      overlayEl.style.background = `rgba(${Math.round(flash[0] * 255)},${Math.round(flash[1] * 255)},${Math.round(flash[2] * 255)},${flash[3]})`;
      overlayEl.style.boxShadow = vignette[3] > 0 ? `inset 0 0 ${Math.round(rect.width * vignette[2] * 100)}px rgba(0,0,0,${vignette[3]})` : "";
      if (overlayEl.parentElement !== document.body) document.body.appendChild(overlayEl);
      return { applied: true, ...(renderer ? {} : { reason: "dom-fallback" as const }) };
    },
    async capture(options?: { readonly type?: "image-bitmap" | "png-blob" }): Promise<ImageBitmap | Blob> {
      // §6.9/C-05 real readback: render one frame synchronously (app.step) and
      // readPixels the canvas framebuffer in the same task — before the browser
      // composites — so preserveDrawingBuffer is never set. GL origin is
      // bottom-left; rows are flipped for the image APIs.
      flushPendingOutput();
      const canvas = findAppCanvas(app);
      const gl = canvas?.getContext("webgl2") as WebGL2RenderingContext | null;
      if (canvas && gl && !disposed) {
        try {
          app.step();
          const width = canvas.width;
          const height = canvas.height;
          if (width > 0 && height > 0) {
            const pixels = new Uint8Array(width * height * 4);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            const flipped = new Uint8ClampedArray(width * height * 4);
            const rowBytes = width * 4;
            for (let y = 0; y < height; y++) {
              flipped.set(pixels.subarray((height - 1 - y) * rowBytes, (height - y) * rowBytes), y * rowBytes);
            }
            const bitmap = await createImageBitmap(new ImageData(flipped, width, height));
            if (options?.type === "image-bitmap") return bitmap;
            const offscreen = new OffscreenCanvas(width, height);
            const ctx2d = offscreen.getContext("2d");
            if (ctx2d) {
              ctx2d.drawImage(bitmap, 0, 0);
              bitmap.close();
              return offscreen.convertToBlob({ type: "image/png" });
            }
            return bitmap;
          }
        } catch {
          // Non-webgl2 backends or a failed step() fall through to the PNG path.
        }
      }
      const shot = app.screenshot();
      const blob = await dataUrlToBlob(shot.dataUrl);
      if (options?.type === "image-bitmap" && typeof createImageBitmap === "function") {
        return createImageBitmap(blob);
      }
      return blob;
    },
    onRendererError(listener: RendererErrorListener): () => void {
      listeners.add(listener);
      emitObservedErrors();
      return () => {
        listeners.delete(listener);
      };
    }
  };

  // C-05 flattened members (CONTRACTS.md C-38 note): the extension registry
  // only assigns `app[ext.member]`; flattening is the provider's job.
  const mutableApp = app as AuraApp & {
    setOutput?: AuraOutputSurface["setOutput"];
    setOutputOverlay?: AuraOutputSurface["setOutputOverlay"];
    capture?: AuraOutputSurface["capture"];
    onRendererError?: AuraOutputSurface["onRendererError"];
  };
  mutableApp.setOutput = surface.setOutput;
  mutableApp.setOutputOverlay = surface.setOutputOverlay;
  mutableApp.capture = surface.capture;
  mutableApp.onRendererError = surface.onRendererError;

  const disposable = surface as AuraOutputSurface & { [PRD01_OUTPUT_STATE]: Prd01OutputState; [PRD01_OUTPUT_DISPOSE]: () => void };
  disposable[PRD01_OUTPUT_DISPOSE] = () => {
    disposed = true;
    if (errorWatch !== undefined) clearInterval(errorWatch);
    overlayEl?.remove();
    overlayEl = null;
    listeners.clear();
  };
  return disposable;
}

export function disposePrd01OutputSurface(surface: AuraOutputSurface): void {
  (surface as AuraOutputSurface & { [PRD01_OUTPUT_DISPOSE]?: () => void })[PRD01_OUTPUT_DISPOSE]?.();
}
