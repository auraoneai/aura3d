import { createAuraApp } from "../agent-api/app/createAuraApp.js";
import { defineModelViewerWithApp } from "./defineModelViewerCore.js";
import type { AuraOrbitRig, OrbitRigOptions } from "../agent-api/camera/rigs/orbit.js";
import type { AuraAssetRef, AuraCreateAppOptions, AuraModelOptions, AuraVec3 } from "../agent-api/nodes/types.js";
import type { MountedStage, StageOptions } from "./defineStage.js";

export interface ModelViewerOptions extends Pick<StageOptions, "background" | "ambient" | "directional">,
  Pick<AuraCreateAppOptions, "renderer" | "output" | "resize" | "pixelRatio" | "effects"> {
  readonly asset: AuraAssetRef<"model">;
  /** Optional scale, placement, animation and material settings accepted by model(). */
  readonly model?: AuraModelOptions;
  /** World-space orbit center and initial angles in degrees. The near plane tracks distance. */
  readonly orbit?: Pick<OrbitRigOptions, "distance" | "yaw" | "pitch" | "halflife" | "fov" | "pitchLimits"> & {
    readonly target?: AuraVec3;
    readonly far?: number;
  };
}

export interface MountedModelViewer extends MountedStage {
  /** Adjust angles programmatically or drag on the canvas. */
  readonly orbit: AuraOrbitRig;
}

/**
 * Create an externally clocked model viewer. Each mount loads the typed asset, waits for strict
 * readiness and owns its own camera and drag listeners. Await disposal before reusing a canvas.
 *
 * @example
 * const mount = defineModelViewer({
 *   asset: assets.chair, model: { targetHeight: 1 },
 *   orbit: { target: [0, 0.5, 0], distance: 2 }, ambient: 0.6, directional: {}
 * });
 * const viewer = await mount(canvas);
 * viewer.frame(1 / 60);
 * await viewer.dispose();
 */
export function defineModelViewer(options: ModelViewerOptions): (canvas: HTMLCanvasElement) => Promise<MountedModelViewer> {
  return defineModelViewerWithApp(createAuraApp, options);
}
