import { ValidationError } from "@aura3d/core";
import { Quaternion, Matrix4 } from "@aura3d/math";
import { frustumMat4, type Vec3 } from "./MathTypes.js";
import { PerspectiveCamera, type PerspectiveViewBounds } from "./PerspectiveCamera.js";

const sub = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function unit(v: Readonly<Vec3>, what: string): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(length) || length < 1e-12) throw new ValidationError("CAMERA_FRAME_CORNERS", `frameCorners: ${what}.`);
  return [v[0] / length, v[1] / length, v[2] / length];
}

/**
 * A perspective camera whose projection matrix was set by {@link frameCorners}. It keeps that
 * matrix when the camera matrices are recomputed, for example after the camera moves.
 * @internal
 */
export class CornerFramedPerspectiveCamera extends PerspectiveCamera {
  /** Left, right, bottom and top of the near-plane window, in camera space. */
  framedWindow: readonly [number, number, number, number] | undefined;

  override computeProjectionMatrix(): ReturnType<PerspectiveCamera["computeProjectionMatrix"]> {
    const window = this.framedWindow;
    if (!window) return super.computeProjectionMatrix();
    return frustumMat4(window[0], window[1], window[2], window[3], this.near, this.far, this.depth);
  }

  override getViewBounds(distance: number): PerspectiveViewBounds {
    const window = this.framedWindow;
    if (!window || !Number.isFinite(distance)) return super.getViewBounds(distance);
    const scale = distance / this.near;
    return { min: [window[0] * scale, window[2] * scale], max: [window[1] * scale, window[3] * scale] };
  }
}

/** Controls clipping and field-of-view metadata independently of the off-axis framing. */
export interface FrameCornersOptions {
  /** Estimates the authored vertical FOV as in Three.js r187, with a finite fallback for narrow views. */
  readonly estimateViewFrustum?: boolean;
  /** Places the near plane on the rectangle, clipping objects between it and the eye. */
  readonly clipToRectangle?: boolean;
}

/**
 * Creates a perspective camera that {@link frameCorners} can aim through a rectangle.
 *
 * @example
 * import { createCornerFramedCamera } from "@aura3d/engine/scene";
 *
 * const portalCamera = createCornerFramedCamera({ near: 0.05, far: 100 });
 */
export function createCornerFramedCamera(options: { readonly near?: number; readonly far?: number; readonly name?: string } = {}): PerspectiveCamera {
  return new CornerFramedPerspectiveCamera({ name: options.name ?? "CornerFramedCamera", near: options.near, far: options.far });
}

/**
 * Aims `camera` so that its picture is exactly the world-space rectangle with the given
 * bottom-left, bottom-right and top-left corners, seen from the camera's position. The camera is
 * turned to face the rectangle squarely and gets an off-axis projection, so the rectangle's edges
 * land on the edges of the picture. Use it for portals, mirrors and screens that show a view.
 *
 * `camera` must come from {@link createCornerFramedCamera}. Use `{ estimateViewFrustum: true }`
 * to update the authored FOV while keeping the near plane. Use `{ clipToRectangle: true }`
 * to move the near plane onto the rectangle. A legacy boolean `true` still clips to the rectangle.
 *
 * @example
 * import { createCornerFramedCamera, frameCorners } from "@aura3d/engine/scene";
 *
 * const portalCamera = createCornerFramedCamera({ near: 0.05, far: 100 });
 * portalCamera.transform.setPosition(0, 1.6, 3);
 * frameCorners(portalCamera, [-1, 0, 0], [1, 0, 0], [-1, 2, 0]);
 * // Render the scene with portalCamera into the portal's texture.
 */
export function frameCorners(
  camera: Pick<PerspectiveCamera, "near" | "far" | "aspect" | "fovYRadians" | "getViewBounds">,
  bottomLeftCorner: Readonly<Vec3>,
  bottomRightCorner: Readonly<Vec3>,
  topLeftCorner: Readonly<Vec3>,
  options: boolean | FrameCornersOptions = false
): void {
  if (!(camera instanceof CornerFramedPerspectiveCamera)) {
    throw new ValidationError("CAMERA_FRAME_CORNERS", "frameCorners: the camera must be created with createCornerFramedCamera().");
  }
  for (const corner of [bottomLeftCorner, bottomRightCorner, topLeftCorner]) {
    if (corner.length !== 3 || !corner.every(Number.isFinite)) {
      throw new ValidationError("CAMERA_FRAME_CORNERS", "frameCorners: corners must be finite [x, y, z] points.");
    }
  }
  camera.updateCameraMatrices();
  const world = camera.transform.worldMatrix;
  const eye: Vec3 = [world[12], world[13], world[14]];
  // The rectangle's own axes: right, up and the normal that points towards the viewer's side.
  const right = unit(sub(bottomRightCorner, bottomLeftCorner), "the bottom corners coincide");
  const up = unit(sub(topLeftCorner, bottomLeftCorner), "the left corners coincide");
  const normal = unit(cross(right, up), "the three corners are in a line");
  const toBottomLeft = sub(bottomLeftCorner, eye);
  const toBottomRight = sub(bottomRightCorner, eye);
  const toTopLeft = sub(topLeftCorner, eye);
  const distance = -dot(toBottomLeft, normal);
  if (!(distance > 1e-9)) {
    throw new ValidationError("CAMERA_FRAME_CORNERS", "frameCorners: the camera must be in front of the rectangle (on the side its corners wind counter-clockwise).");
  }
  const clipToRectangle = typeof options === "boolean" ? options : options.clipToRectangle;
  const near = clipToRectangle ? distance : camera.near;
  if (!(near < camera.far)) throw new ValidationError("CAMERA_FRAME_CORNERS", "frameCorners: the rectangle is beyond the camera's far plane.");
  const scale = near / distance;
  const window = [
    dot(right, toBottomLeft) * scale, dot(right, toBottomRight) * scale,
    dot(up, toBottomLeft) * scale, dot(up, toTopLeft) * scale
  ] as const;
  if (typeof options === "object" && options.estimateViewFrustum) {
    if (!Number.isFinite(camera.aspect) || camera.aspect <= 0) {
      throw new ValidationError("CAMERA_FRAME_CORNERS", "frameCorners: the camera must have a finite positive aspect ratio.");
    }
    const width = Math.hypot(...sub(bottomRightCorner, bottomLeftCorner));
    const height = Math.hypot(...sub(topLeftCorner, bottomLeftCorner));
    const referenceEstimate = Math.atan((width + height) / Math.hypot(...toBottomLeft)) / Math.min(1, camera.aspect);
    if (referenceEstimate < Math.PI) {
      camera.fovYRadians = referenceEstimate;
    } else {
      const [left, right, bottom, top] = window;
      const halfWidth = Math.max(-left, right) / camera.aspect;
      const halfHeight = Math.max(-bottom, top);
      // Fit a centered frustum around the off-axis window when r187's estimate exceeds 180 degrees.
      camera.fovYRadians = Math.min(2 * Math.atan2(Math.max(halfWidth, halfHeight), near), Math.PI - 2 * Number.EPSILON);
    }
  }
  // Face the rectangle: the camera's x, y and z axes become right, up and the normal.
  const rotation = Quaternion.fromRotationMatrix(new Matrix4([
    right[0], right[1], right[2], 0,
    up[0], up[1], up[2], 0,
    normal[0], normal[1], normal[2], 0,
    0, 0, 0, 1
  ]));
  const parent = camera.parent;
  if (parent) {
    // The rotation above is in world space; bring it into the parent's space.
    parent.updateWorldTransform();
    const parentRotation = new Matrix4([...parent.transform.worldMatrix]).decompose().rotation;
    const local = parentRotation.inverse().multiply(rotation).normalize();
    camera.transform.setRotation(local.x, local.y, local.z, local.w);
  } else {
    camera.transform.setRotation(rotation.x, rotation.y, rotation.z, rotation.w);
  }
  camera.near = near;
  camera.framedWindow = window;
  camera.updateCameraMatrices();
}

/**
 * Camera helpers gathered in one object.
 *
 * @example
 * import { CameraUtils, PerspectiveCamera } from "@aura3d/engine/scene";
 *
 * declare const portalCamera: PerspectiveCamera;
 * CameraUtils.frameCorners(portalCamera, [-1, 0, 0], [1, 0, 0], [-1, 2, 0]);
 */
export const CameraUtils = { frameCorners, createCornerFramedCamera } as const;
