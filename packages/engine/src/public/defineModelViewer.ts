import { createAuraApp } from "../agent-api/app/createAuraApp.js";
import {
  bindOrbitPointer, createOrbitRig, orbitEye, orbitNear, type AuraOrbitRig, type OrbitRigOptions
} from "../agent-api/camera/rigs/orbit.js";
import { camera } from "../agent-api/nodes/camera.js";
import { lights } from "../agent-api/nodes/lights.js";
import { model } from "../agent-api/nodes/model.js";
import { scene } from "../agent-api/nodes/scene.js";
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
  return async canvas => {
    const { target = [0, 0, 0], distance = 6, yaw = 0, pitch = 15, fov = 50, far, ...motion } = options.orbit ?? {};
    if (!Number.isFinite(distance) || distance <= 0) throw new RangeError("Expected a positive finite orbit distance");
    const near = orbitNear(distance);
    if (far !== undefined && (!Number.isFinite(far) || far <= near)) throw new RangeError("Expected far to exceed the orbit near plane");
    const world = scene();
    if (options.background !== undefined) world.background(options.background);
    world.camera(camera.perspective({
      position: orbitEye(target, distance, yaw, pitch), target, fov, near, ...(far !== undefined && { far })
    }));
    if (options.ambient !== undefined) world.add(lights.ambient({ intensity: options.ambient }));
    if (options.directional !== undefined) world.add(lights.directional(options.directional));
    world.add(model(options.asset, options.model));
    const app = createAuraApp(canvas, {
      autoStart: false, scene: world,
      ...(options.renderer !== undefined && { renderer: options.renderer }),
      ...(options.output !== undefined && { output: options.output }),
      ...(options.resize !== undefined && { resize: options.resize }),
      ...(options.pixelRatio !== undefined && { pixelRatio: options.pixelRatio }),
      ...(options.effects !== undefined && { effects: options.effects })
    });
    try {
      await app.readyStrict();
      if (!app.camera) throw new Error("Model viewer requires a camera controller");
      const orbit = createOrbitRig({ ...motion, target, distance, yaw, pitch, fov });
      app.camera.use(orbit);
      const unbind = bindOrbitPointer(canvas, orbit);
      let disposal: Promise<void> | undefined;
      async function close() {
        try { unbind(); } finally { await app.disposeAsync(); }
      }
      return {
        app, orbit,
        frame(dt) {
          if (disposal) throw new Error("Cannot advance a disposed model viewer");
          if (!Number.isFinite(dt) || dt < 0) throw new RangeError("Expected a finite nonnegative frame duration");
          app.step(dt);
        },
        dispose() { return disposal ??= close(); }
      };
    } catch (error) {
      await app.disposeAsync();
      throw error;
    }
  };
}
