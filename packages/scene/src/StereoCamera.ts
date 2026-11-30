import { ValidationError } from "@aura3d/core";
import { Matrix4 } from "@aura3d/math";
import { CornerFramedPerspectiveCamera } from "./CameraUtils.js";
import type { PerspectiveCamera } from "./PerspectiveCamera.js";

/**
 * Options of {@link createStereoCamera}.
 *
 * @example
 * import { type StereoCameraOptions } from "@aura3d/engine/scene";
 *
 * const options: StereoCameraOptions = { eyeSeparation: 0.064, focus: 10 };
 */
export interface StereoCameraOptions {
  /** Distance between the two eyes in world units. Default 0.064. */
  readonly eyeSeparation?: number;
  /** Distance in front of the camera at which the two pictures line up (zero parallax). Default: the main camera's `focus`. */
  readonly focus?: number;
  /** Multiplier on the main camera's aspect. Use 0.5 when the two eyes share one canvas side by side. Default 1. */
  readonly aspect?: number;
}

/**
 * A left and a right eye camera that follow one main camera. See {@link createStereoCamera}.
 *
 * @example
 * import { createStereoCamera, type StereoCamera } from "@aura3d/engine/scene";
 *
 * const stereo: StereoCamera = createStereoCamera();
 */
export interface StereoCamera {
  /** The left eye. Render it into the left half (or the left-eye target). */
  readonly left: PerspectiveCamera;
  /** The right eye. */
  readonly right: PerspectiveCamera;
  /** Distance between the eyes in world units. */
  eyeSeparation: number;
  /** Distance at which the two pictures line up. `undefined` uses the main camera's `focus`. */
  focus: number | undefined;
  /** Multiplier on the main camera's aspect. */
  aspect: number;
  /**
   * Places both eyes from `camera`: half the eye separation to each side along the camera's own
   * right axis, looking the same way, with projections shifted so both show the same rectangle
   * at the focus distance. Call it each frame after the main camera has moved.
   */
  update(camera: PerspectiveCamera): void;
}

/**
 * Creates a stereo pair: two eye cameras derived from one main perspective camera. Objects at
 * the `focus` distance appear at the same place in both pictures; nearer objects shift apart in
 * one direction and farther objects in the other, which is what gives depth.
 *
 * @example
 * import { createStereoCamera, PerspectiveCamera } from "@aura3d/engine/scene";
 *
 * declare const mainCamera: PerspectiveCamera;
 * const stereo = createStereoCamera({ eyeSeparation: 0.064, focus: 10, aspect: 0.5 });
 * stereo.update(mainCamera);
 * // Draw the scene once with stereo.left into the left half of the canvas
 * // and once with stereo.right into the right half.
 */
export function createStereoCamera(options: StereoCameraOptions = {}): StereoCamera {
  const left = new CornerFramedPerspectiveCamera({ name: "StereoCamera.left" });
  const right = new CornerFramedPerspectiveCamera({ name: "StereoCamera.right" });
  const pair: StereoCamera = {
    left,
    right,
    eyeSeparation: options.eyeSeparation ?? 0.064,
    focus: options.focus,
    aspect: options.aspect ?? 1,
    update(camera: PerspectiveCamera): void {
      const { eyeSeparation, aspect } = pair;
      const focus = pair.focus ?? camera.focus;
      if (!Number.isFinite(eyeSeparation) || eyeSeparation < 0) throw new ValidationError("STEREO_CAMERA", "Stereo eyeSeparation must be finite and not negative.");
      if (!Number.isFinite(focus) || focus <= 0) throw new ValidationError("STEREO_CAMERA", "Stereo focus must be finite and positive.");
      if (!Number.isFinite(aspect) || aspect <= 0) throw new ValidationError("STEREO_CAMERA", "Stereo aspect must be finite and positive.");
      camera.updateCameraMatrices();
      const world = camera.transform.worldMatrix;
      const { rotation, scale } = new Matrix4([...world]).decompose();
      // The rectangle the main camera shows at its near plane (it follows zoom, lens shift and a
      // view offset), widened or narrowed by the aspect multiplier.
      const bounds = camera.getViewBounds(camera.near);
      const half = eyeSeparation / 2;
      // Moving an eye sideways by `half` moves the focus-plane rectangle the other way by the
      // same amount; seen from the near plane that is this much.
      const shift = half * camera.near / focus;
      for (const [eye, side] of [[left, -1], [right, 1]] as const) {
        const offset = side * half;
        eye.transform.setPosition(
          world[0] * offset + world[12],
          world[1] * offset + world[13],
          world[2] * offset + world[14]
        );
        eye.transform.setRotation(rotation.x, rotation.y, rotation.z, rotation.w);
        eye.transform.setScale(scale.x, scale.y, scale.z);
        eye.near = camera.near;
        eye.far = camera.far;
        eye.depth = { ...camera.depth };
        eye.aspect = camera.aspect * aspect;
        eye.framedWindow = [bounds.min[0] * aspect - side * shift, bounds.max[0] * aspect - side * shift, bounds.min[1], bounds.max[1]];
        eye.updateCameraMatrices();
      }
    }
  };
  return pair;
}
