// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) from agent-api/index.ts.
// 4.0 Live Fix E1: the safe-basic fallback branch was removed (see below).

import type { AuraCreateAppRendererOptions, AuraSceneSnapshot, AuraRuntimeNodeRegistry, WebGLSceneRenderer } from "../nodes/types.js";
import type { AuraDegradation } from "../../contracts/compiler.js";
import { AuraRuntimeError } from "./errors.js";
import { groups } from "../nodes/groups.js";
import { normalizeCreateAppRendererOptions } from "./rendererOptions.js";
import type { QrFlags } from "@aura3d/rendering/contracts";

export interface AuraSceneDegradationOptions {
  /** C-38 (PRD-15 T4.1): strict throw and consumer hook for degrade() calls. */
  readonly strict?: boolean;
  /** `renderer.strictMount`: throw on degradations raised while the mount is in progress only. Default: `strict`. */
  readonly strictMount?: boolean;
  readonly onDegradation?: (degradation: AuraDegradation) => void;
}

/** WebGL context attributes the app chooses (beat-three.js L-P1). Absent keeps the device defaults. */
export interface AuraCanvasContextOptions {
  /** Keep the drawing buffer after presentation (capture/evidence runs). Default false. */
  readonly preserveDrawingBuffer?: boolean;
  /** The app's merged output policy; root output fields take precedence. */
  readonly output?: import("../../contracts/output.js").AuraOutputOptions;
}

export async function createProductionSceneRenderer(
  canvas: HTMLCanvasElement,
  snapshot: AuraSceneSnapshot,
  rendererOptions?: AuraCreateAppRendererOptions,
  runtimeNodes?: AuraRuntimeNodeRegistry,
  qrFlags?: QrFlags,
  degradation?: AuraSceneDegradationOptions,
  canvasContext?: AuraCanvasContextOptions,
  mountContext?: import("../compiler/renderer.js").ProductionRuntimeMountContext
): Promise<WebGLSceneRenderer> {
  const rendererSelection = normalizeCreateAppRendererOptions(rendererOptions);
  // 4.0 Live Fix E1: there is no fallback renderer. The former non-strict
  // safe-basic branch silently swapped in the degraded webglRuntime
  // (non-sRGB texture uploads, Blinn lighting, dropped glTF features),
  // which shipped washed-out scenes that still reported as mounted. A
  // non-production mode request or a failed production mount is an error.
  if (rendererSelection.mode !== "production") {
    throw new AuraRuntimeError(
      "backend-fallback",
      `Aura3D renderer mode "${rendererSelection.mode}" no longer exists: the safe-basic fallback renderer was removed in 4.0. Use mode "production" (the default) with renderer.quality for feature levels.`
    );
  }

  // Dynamically load the compiler observations and full production scene renderer
  // only when an app mounts the full pipeline, keeping minimal WebGL2 startup lean.
  const [{ analyzeProductionBridgeEligibility, productionRenderErrorMessage }, { createProductionRuntimeSceneRenderer }] =
    await Promise.all([
      import("../compiler/observations.js"),
      import("../compiler/renderer.js")
    ]);

  const flattened = groups.flatten(snapshot.nodes);
  const eligibility = analyzeProductionBridgeEligibility(flattened);
  if (!eligibility.eligible) {
    throw new AuraRuntimeError(
      "backend-fallback",
      `Aura3D production renderer rejected this scene: ${eligibility.reasons.join("; ")}. Suggested fix: import models through generated typed aura-assets, or opt in per model with model.unverifiedUrl(url) (no SHA-256 check).`
    );
  }

  try {
    return await createProductionRuntimeSceneRenderer(canvas, snapshot, rendererOptions, runtimeNodes, qrFlags, degradation, canvasContext, mountContext);
  } catch (error) {
    const code = (error as { readonly code?: unknown } | null)?.code;
    if (code === "WEBGPU_CANVAS_IN_USE" || code === "WEBGPU_DEVICE_IN_USE" || code === "WEBGPU_OWNERSHIP_CLEANUP_FAILED") throw error;
    throw new AuraRuntimeError(
      "renderer-mount-failed",
      `Aura3D production renderer failed to mount: ${productionRenderErrorMessage(error)}`,
      { cause: error }
    );
  }
}
