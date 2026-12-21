/**
 * PRD-01 C-31 diagnostics collectors (`lanes/prd01/diagnostics.ts`).
 * Sections report observed values where reachable and null or unknown otherwise.
 * `output` reads the C-38 extension's state and the live device's negotiation,
 * without treating an authored request as an active canvas color space.
 */

import type { AuraApp } from "../../agent-api/index";
import type { AuraOutputSurface } from "../../contracts/output";
import { rendererProgramCachePeek, type RenderDevice, type Renderer, type RenderOutputColorSpaceNegotiation, type RendererOutputOptions } from "@aura3d/rendering";
import type { DeviceCounters } from "@aura3d/rendering/contracts";
import { readOutputColorSpaceObservation } from "../../agent-api/app/outputColorDiagnostics.js";
import { appCanvasOf } from "../../agent-api/app/screenshot.js";

/** The output surface keeps its own state block for the diagnostics section. */
export const PRD01_OUTPUT_STATE = Symbol.for("a3d.prd01.output-state");

export interface Prd01OutputState {
  snapshot(): {
    readonly implementation: "stub" | "real";
    readonly requested: Readonly<Record<string, unknown>>;
    readonly applied: Readonly<Record<string, unknown>>;
    readonly overlay: { readonly mounted: boolean; readonly via: "none" | "dom" };
    readonly rendererErrors: readonly { readonly code: string; readonly message: string }[];
  };
}

function collectOutputColorSpace(
  app: AuraApp,
  device: Prd01RendererLike["device"]
): RenderOutputColorSpaceNegotiation | { readonly active: "unknown"; readonly lastNegotiation?: RenderOutputColorSpaceNegotiation } {
  const unknown = { active: "unknown" } as const;
  try {
    if (!device || app.renderTermination?.() || app.deviceLost?.() || device.activeFrameToken) return unknown;
    const observed = readOutputColorSpaceObservation(device as RenderDevice, () => {
      const canvas = appCanvasOf(app) ?? app.canvas;
      return canvas?.getContext("webgl2") ?? null;
    });
    if (observed.active === "unknown") {
      return observed.lastNegotiation ? { ...unknown, lastNegotiation: observed.lastNegotiation } : unknown;
    }
    return observed.lastNegotiation ?? unknown;
  } catch {
    return unknown;
  }
}

/** The renderer's accepted configuration is not itself a rendered frame. */
function configuredOutput(options: RendererOutputOptions | undefined): Readonly<Record<string, unknown>> | null {
  if (!options) return null;
  return {
    ...(options.toneMapping === undefined ? {} : { toneMapping: options.toneMapping }),
    ...(options.exposure === undefined ? {} : { exposure: options.exposure }),
    ...(options.dithering === undefined ? {} : { dither: options.dithering }),
    ...(options.backgroundCoverage === undefined ? {} : { backgroundPassthrough: options.backgroundCoverage }),
    ...(options.outputColorSpace === undefined ? {} : { outputColorSpace: options.outputColorSpace }),
    ...(options.alphaMode === undefined ? {} : { alphaMode: options.alphaMode }),
    ...(options.inputAlphaMode === undefined ? {} : { inputAlphaMode: options.inputAlphaMode })
  };
}

export function collectOutput(app: AuraApp): unknown {
  const surface = (app as { output?: AuraOutputSurface & { [PRD01_OUTPUT_STATE]?: Prd01OutputState } }).output;
  const state = surface?.[PRD01_OUTPUT_STATE]?.snapshot();
  // T0-07: the renderer's record of the legacy postprocess chain skipped
  // under A3D_QR_CORE_OUTPUT (C-36-shaped; PostGraph v2 routing is lane 03's).
  const renderer = (app as { [PRD01_RENDERER]?: Prd01RendererLike })[PRD01_RENDERER];
  const postSkipped = renderer?.postSkipped ?? null;
  const colorSpace = collectOutputColorSpace(app, renderer?.device);
  let configured: Readonly<Record<string, unknown>> | null = null;
  let lastPass: Prd01RendererLike["appliedOutput"] = null;
  try {
    const device = renderer?.device;
    if (device && !device.disposed && !device.contextLost && !device.activeFrameToken
      && !app.renderTermination?.() && !app.deviceLost?.() && renderer.outputPathActive === true) {
      configured = configuredOutput(renderer.output);
      lastPass = renderer.appliedOutput ?? null;
    }
  } catch {
    // An uninspectable renderer is not evidence of applied settings.
  }
  return {
    implementation: state?.implementation ?? null,
    requested: state?.requested ?? null,
    // Configuration accepted by the renderer may not have run yet.
    configured,
    // The verified canvas selection is separate from renderer configuration;
    // it does not prove physical display support or successful presentation.
    effective: colorSpace.active === "unknown" ? null : { outputColorSpace: colorSpace.active },
    // The renderer reports only its most recent OutputPass, not physical
    // presentation. Canvas negotiation is independently reported below.
    applied: lastPass ? {
      toneMapping: lastPass.toneMapping,
      exposure: lastPass.exposure.applied,
      dither: lastPass.dithering
    } : state ? {} : null,
    colorSpace,
    toneMapping: lastPass?.toneMapping ?? null,
    exposure: lastPass ? { ...lastPass.exposure } : null,
    dithering: lastPass?.dithering ?? null,
    targetFormat: lastPass?.targetFormat ?? null,
    degraded: lastPass?.degraded ?? null,
    overlay: state?.overlay ?? null,
    ...(state ? { rendererErrors: state.rendererErrors } : {}),
    postSkipped
  };
}

/** Where lane 15 hangs the live `Renderer` for the lane's diagnostics (Q-15-1). */
export const PRD01_RENDERER = Symbol.for("a3d.prd01.renderer");

interface Prd01RendererLike {
  readonly resolutionReport?: {
    readonly pixelRatio: number;
    readonly renderScale: number;
    readonly renderScaleCeiling: number;
    readonly backingWidth: number;
    readonly backingHeight: number;
  };
  readonly renderScale?: number;
  readonly outputPathActive?: boolean;
  readonly output?: RendererOutputOptions;
  readonly appliedOutput?: import("@aura3d/rendering").RendererAppliedOutput | null;
  readonly device?: {
    counters?: () => Partial<DeviceCounters>;
    readonly activeFrameToken?: object | null;
    readonly disposed?: boolean;
    readonly contextLost?: boolean;
  };
  readonly frameStats?: {
    percentiles(field: "cpuSubmitMs" | "cpuFrameMs" | "gpuMs"): {
      readonly p50: number;
      readonly p95: number;
      readonly p99: number;
      readonly max: number;
    };
  };
  readonly postSkipped?: {
    readonly code: string;
    readonly message: string;
    readonly effects: readonly string[];
  } | null;
}

export function collectResolution(app: AuraApp): unknown {
  // §6.9/C-31: pixelRatio/renderScale/ceiling/backing are read off the live
  // renderer (PRD01_RENDERER seam — lane 15 attaches it when wiring the §6.9
  // call sites, request Q-15-1); canvas metrics fall back to screenshot() /
  // app.canvas. Values stay null only where genuinely unobservable.
  const renderer = (app as { [PRD01_RENDERER]?: Prd01RendererLike })[PRD01_RENDERER];
  const report = renderer?.resolutionReport ?? null;

  let canvasWidth: number | null = null;
  let canvasHeight: number | null = null;
  let cssWidth: number | null = null;
  const appCanvas = appCanvasOf(app) ?? (app as { canvas?: HTMLCanvasElement }).canvas;
  try {
    // #1131: read the backing size off the canvas; screenshot() would run a
    // full toDataURL readback on every diagnostics() call.
    const size = appCanvas ?? app.screenshot();
    canvasWidth = size.width > 0 ? size.width : null;
    canvasHeight = size.height > 0 ? size.height : null;
    if (appCanvas && typeof appCanvas.getBoundingClientRect === "function") {
      const rect = appCanvas.getBoundingClientRect();
      cssWidth = rect.width > 0 ? rect.width : null;
    }
  } catch {
    canvasWidth = null;
    canvasHeight = null;
  }
  const devicePixelRatio = typeof globalThis !== "undefined" && "devicePixelRatio" in globalThis
    ? (globalThis as { devicePixelRatio?: number }).devicePixelRatio ?? null
    : null;
  const effectivePixelRatio = report?.pixelRatio
    ?? (canvasWidth !== null && cssWidth !== null ? canvasWidth / cssWidth : null);
  return {
    canvas: canvasWidth === null ? null : { width: canvasWidth, height: canvasHeight },
    devicePixelRatio,
    effectivePixelRatio,
    renderScale: report?.renderScale ?? null,
    renderScaleCeiling: report?.renderScaleCeiling ?? null,
    backing: report === null ? null : { width: report.backingWidth, height: report.backingHeight },
    compositeTarget: null,
    msaa: null
  };
}

export function collectPrograms(app: AuraApp): unknown {
  // Phase 6 (C-31): read the live generator cache + C-28 counters off the
  // PRD01_RENDERER seam. Peek (never create) so a stub can't get planted.
  const renderer = (app as { [PRD01_RENDERER]?: Prd01RendererLike })[PRD01_RENDERER];
  const device = renderer?.device;
  const counters = device?.counters?.();
  const cache = device ? rendererProgramCachePeek(device as Parameters<typeof rendererProgramCachePeek>[0]) : undefined;
  if (!cache) {
    return {
      stub: cache === undefined && device === undefined,
      compiled: null,
      pending: null,
      failed: null,
      compileMsTotal: null,
      reused: null,
      active: null,
      cacheKeys: [] as const,
      programs: [] as const,
      deviceProgramCompiles: counters?.programCompiles ?? null
    };
  }
  const stats = cache.stats();
  const introspective = cache as { keys?: () => readonly string[]; reused?: number };
  return {
    stub: false,
    compiled: stats.compiled,
    pending: stats.pending,
    failed: stats.failed,
    compileMsTotal: stats.compileMsTotal,
    reused: introspective.reused ?? null,
    active: stats.compiled,
    compiledSinceReady: stats.compiledSinceReady ?? null,
    cacheKeys: introspective.keys?.() ?? ([] as const),
    programs: introspective.keys?.() ?? ([] as const),
    deviceProgramCompiles: counters?.programCompiles ?? null
  };
}

export function collectFrameAllocations(app: AuraApp): unknown {
  // Phase 6 (C-31/C-28): steady-state deltas on device counters are the lane's
  // zero-creation signal; cpuSubmitMs percentiles come off the C-28 monitor.
  const renderer = (app as { [PRD01_RENDERER]?: Prd01RendererLike })[PRD01_RENDERER];
  const counters = renderer?.device?.counters?.();
  const cpuSubmit = renderer?.frameStats?.percentiles("cpuSubmitMs") ?? null;
  const cpuFrame = renderer?.frameStats?.percentiles("cpuFrameMs") ?? null;
  return {
    stub: renderer === undefined,
    targets: counters?.renderTargetsCreated ?? null,
    passes: null,
    frameBytes: null,
    device: counters ?? null,
    cpuSubmitMs: cpuSubmit,
    cpuFrameMs: cpuFrame
  };
}

/**
 * `app.diagnostics().transparency`: the outcome of the last frame's transparent
 * group when the scene requested `transparencyMode("weighted")`. `mode` is
 * `"weighted"` when the weighted blended (order-independent) accumulation,
 * revealage and composite passes ran; `"sorted"` with a stable `code` (for
 * example `WEIGHTED_TRANSPARENCY_FRAME_UNSUPPORTED`,
 * `WEIGHTED_TRANSPARENCY_PROGRAM_UNSUPPORTED`,
 * `WEIGHTED_TRANSPARENCY_FLOAT_BLEND_UNSUPPORTED`) and a `reason` naming what
 * kept the group on per-object sorted transparency; `"failed"` when a weighted
 * pass threw. `null` before the first frame, without a mounted renderer, or
 * when the scene keeps the default sorted mode.
 */
export interface AuraTransparencyDiagnostics {
  readonly requested: "weighted";
  /**
   * `"weighted"`: the weighted phases and composite ran. `"order-independent"`:
   * the transparent group held only additive/multiply blends, which are order
   * independent and drawn in their own pass. `"sorted"` / `"failed"` as above.
   */
  readonly mode: "weighted" | "order-independent" | "sorted" | "failed";
  readonly code?: string;
  readonly reason?: string;
  /** Additive/multiply items drawn in their own order-independent pass after the composite. */
  readonly orderIndependent?: number;
  /** `"private-hdr-target"` when a direct-canvas frame rendered into a renderer-owned HDR target for weighted blending. */
  readonly output?: "private-hdr-target";
}

export function collectTransparency(app: AuraApp): AuraTransparencyDiagnostics | null {
  const renderer = (app as { [PRD01_RENDERER]?: { readonly transparencyDiagnostics?: Renderer["transparencyDiagnostics"] } })[PRD01_RENDERER];
  const outcome = renderer?.transparencyDiagnostics;
  if (!outcome) return null;
  // The renderer reports a group of only order-independent blends as "sorted" with a count and no fallback code.
  const orderIndependentOnly = outcome.mode === "sorted" && outcome.code === undefined && outcome.orderIndependent !== undefined;
  return { requested: "weighted", ...outcome, ...(orderIndependentOnly ? { mode: "order-independent" as const } : {}) };
}
