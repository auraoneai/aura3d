import { ValidationError } from "@aura3d/core";
import type { ProjectionOptions } from "@aura3d/math";
import { orthographicMat4, type Mat4 } from "./MathTypes.js";
import { applyCameraViewOffset, Camera, type CameraViewOffset } from "./Camera.js";

export interface OrthographicCameraOptions {
  id?: string;
  name?: string;
  left?: number;
  right?: number;
  bottom?: number;
  top?: number;
  near?: number;
  far?: number;
  zoom?: number;
  resizeMode?: OrthographicResizeMode;
  depth?: ProjectionOptions;
  viewOffset?: CameraViewOffset;
}

export type OrthographicResizeMode = "fit-vertical" | "fit-horizontal" | "preserve-frustum";

/**
 * A camera without foreshortening, looking down its local -Z axis. `left`, `right`, `bottom` and `top`
 * bound the visible rectangle in the camera's own units (default -1 to 1). Zoom scales the
 * rectangle around its center before any view offset is applied. Near
 * defaults to 0.1 and far to 1000. `resize(width, height)` refits the rectangle to the new aspect
 * according to `resizeMode`: `"fit-vertical"` (default) keeps the height, `"fit-horizontal"` keeps the
 * width, and `"preserve-frustum"` grows either side so the original rectangle stays fully visible.
 *
 * @example
 * ```ts
 * import { OrthographicCamera } from "@aura3d/engine/renderer";
 *
 * const camera = new OrthographicCamera({ left: -4, right: 4, bottom: -3, top: 3, near: 0.1, far: 50 });
 * camera.resize(1600, 800); // aspect 2, height kept
 * console.log(camera.left, camera.right, camera.bottom, camera.top); // -6 6 -3 3
 * ```
 */
export class OrthographicCamera extends Camera {
  left: number;
  right: number;
  bottom: number;
  top: number;
  near: number;
  far: number;
  zoom: number;
  resizeMode: OrthographicResizeMode;

  constructor(options: OrthographicCameraOptions = {}) {
    super(options.name ?? "OrthographicCamera", options.id, options.depth, options.viewOffset);
    this.left = options.left ?? -1;
    this.right = options.right ?? 1;
    this.bottom = options.bottom ?? -1;
    this.top = options.top ?? 1;
    this.near = options.near ?? 0.1;
    this.far = options.far ?? 1000;
    this.zoom = options.zoom ?? 1;
    this.resizeMode = options.resizeMode ?? "fit-vertical";
    this.updateCameraMatrices();
  }

  protected override getProjectionDetails(): { kind: "orthographic"; near: number; far: number } {
    return { kind: "orthographic", near: this.near, far: this.far };
  }

  protected override supportsProjectionControls(): boolean { return true; }

  computeProjectionMatrix(): Mat4 {
    if (!Number.isFinite(this.zoom) || !(this.zoom > 0)) throw new ValidationError("CAMERA_ZOOM", "Orthographic zoom must be finite and positive.");
    if (![this.left, this.right, this.bottom, this.top].every(Number.isFinite) || this.left === this.right || this.bottom === this.top) {
      throw new ValidationError("CAMERA_FRUSTUM", "Orthographic bounds must be finite and have non-zero width and height.");
    }
    if (!Number.isFinite(this.near) || (this.depth.mode === "logarithmic" && this.near <= 0)) {
      throw new ValidationError("CAMERA_NEAR", "Orthographic near plane must be finite; logarithmic depth requires a positive near plane.");
    }
    if (!Number.isFinite(this.far) || this.far <= this.near) {
      throw new ValidationError("CAMERA_FAR", "Orthographic far plane must be finite and greater than near.");
    }
    const centerX = this.left / 2 + this.right / 2;
    const centerY = this.bottom / 2 + this.top / 2;
    const halfWidth = (this.right / 2 - this.left / 2) / this.zoom;
    const halfHeight = (this.top / 2 - this.bottom / 2) / this.zoom;
    const [left, right, bottom, top] = applyCameraViewOffset(
      centerX - halfWidth, centerX + halfWidth, centerY - halfHeight, centerY + halfHeight, this.viewOffset
    );
    return orthographicMat4(left, right, bottom, top, this.near, this.far, this.depth);
  }

  resize(width: number, height: number): void {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new ValidationError("CAMERA_RESIZE", "Orthographic resize dimensions must be finite and positive.");
    const previous = [this.left, this.right, this.bottom, this.top] as const;
    // The stored bounds describe the full frustum; only the final projection
    // is cropped to the tile. Fit those bounds to the full-image aspect.
    const aspect = this.viewOffset ? this.viewOffset.fullWidth / this.viewOffset.fullHeight : width / height;
    const centerX = (this.left + this.right) / 2;
    const centerY = (this.bottom + this.top) / 2;
    const halfWidth = (this.right - this.left) / 2;
    const halfHeight = (this.top - this.bottom) / 2;
    if (this.resizeMode === "fit-horizontal") {
      const resizedHalfHeight = halfWidth / aspect;
      this.bottom = centerY - resizedHalfHeight;
      this.top = centerY + resizedHalfHeight;
    } else if (this.resizeMode === "preserve-frustum") {
      const resizedHalfWidth = Math.max(halfWidth, halfHeight * aspect);
      const resizedHalfHeight = Math.max(halfHeight, halfWidth / aspect);
      this.left = centerX - resizedHalfWidth;
      this.right = centerX + resizedHalfWidth;
      this.bottom = centerY - resizedHalfHeight;
      this.top = centerY + resizedHalfHeight;
    } else {
      const resizedHalfWidth = halfHeight * aspect;
      this.left = centerX - resizedHalfWidth;
      this.right = centerX + resizedHalfWidth;
    }
    try { this.updateCameraMatrices(); } catch (error) { [this.left, this.right, this.bottom, this.top] = previous; throw error; }
  }
}
