import { ValidationError } from "@aura3d/core";
import type { ProjectionOptions } from "@aura3d/math";
import { frustumMat4, type Mat4 } from "./MathTypes.js";
import { applyCameraViewOffset, Camera, type CameraViewOffset } from "./Camera.js";

export interface PerspectiveCameraOptions {
  id?: string;
  name?: string;
  fovYRadians?: number;
  aspect?: number;
  near?: number;
  far?: number;
  /** If supplied, the physical focal length takes precedence over fovYRadians. */
  focalLength?: number;
  /** Size of the larger film dimension in millimetres; defaults to 35. */
  filmGauge?: number;
  /** Horizontal lens shift in millimetres. */
  filmOffset?: number;
  /** "film" applies the r187 near-plane shift. "frustum" preserves native framing and is the default. */
  filmOffsetMode?: "film" | "frustum";
  depth?: ProjectionOptions;
  viewOffset?: CameraViewOffset;
  /** Magnification of the picture: 2 shows half the width and height. Defaults to 1. */
  zoom?: number;
  /** Distance to the subject, used by stereo pairs and depth of field. Defaults to 10. */
  focus?: number;
}

/**
 * The visible rectangle of a perspective camera at some distance, in the camera's own space
 * (x to the right, y up). Filled by {@link PerspectiveCamera.getViewBounds}.
 *
 * @example
 * import { PerspectiveCamera, type PerspectiveViewBounds } from "@aura3d/engine/scene";
 *
 * declare const camera: PerspectiveCamera;
 * const bounds: PerspectiveViewBounds = camera.getViewBounds(10);
 * const width = bounds.max[0] - bounds.min[0];
 */
export interface PerspectiveViewBounds {
  readonly min: readonly [number, number];
  readonly max: readonly [number, number];
}

/**
 * A camera with perspective projection that looks down its local -Z axis. Defaults: vertical field of
 * view PI / 3 radians, aspect 1, near 0.1, far 1000, film gauge 35 mm. A `focalLength` in millimetres
 * overrides the field of view. After assigning a field call `updateCameraMatrices()`; the renderer
 * calls `resize` with the viewport size and then updates the matrices each time it draws with the
 * camera. `setFocalLength`, `setFieldOfView` and `resize` apply at once and throw a `ValidationError`
 * (restoring the old value) when the result is not a valid projection.
 *
 * @example
 * ```ts
 * import { PerspectiveCamera } from "@aura3d/engine/renderer";
 *
 * const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 4, aspect: 16 / 9, near: 0.1, far: 200 });
 * camera.transform.setPosition(0, 2, 6);
 * camera.lookAt([0, 1, 0]);
 * camera.updateCameraMatrices();
 * console.log(camera.viewProjectionMatrix.length); // 16, column-major
 * ```
 */
export class PerspectiveCamera extends Camera {
  private authoredFovYRadians: number;
  /** @internal Off-axis framing window at the near plane: left, right, bottom, top. */
  framedWindow?: readonly [number, number, number, number];
  aspect: number;
  near: number;
  far: number;
  focalLength?: number;
  filmGauge: number;
  filmOffset: number;
  filmOffsetMode: NonNullable<PerspectiveCameraOptions["filmOffsetMode"]>;
  /**
   * Magnification of the picture. 2 shows half the width and height of the scene, so objects
   * look twice as large; the field of view you set is not changed. Call `updateCameraMatrices()`
   * after assigning it.
   *
   * @example
   * ```ts
   * import { PerspectiveCamera } from "@aura3d/engine/renderer";
   *
   * const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 3 });
   * camera.zoom = 2;
   * camera.updateCameraMatrices();
   * ```
   */
  zoom: number;
  /**
   * Distance from the camera to the subject. It does not change the projection; a stereo pair
   * uses it as the distance where both eyes line up, and depth of field as the sharp distance.
   *
   * @example
   * ```ts
   * import { PerspectiveCamera } from "@aura3d/engine/renderer";
   *
   * const camera = new PerspectiveCamera();
   * console.log(camera.focus); // 10, the default
   * camera.focus = 4; // a stereo pair that follows this camera now converges 4 units ahead
   * ```
   */
  focus: number;

  constructor(options: PerspectiveCameraOptions = {}) {
    super(options.name ?? "PerspectiveCamera", options.id, options.depth, options.viewOffset);
    this.authoredFovYRadians = options.fovYRadians ?? Math.PI / 3;
    this.aspect = options.aspect ?? 1;
    this.near = options.near ?? 0.1;
    this.far = options.far ?? 1000;
    this.focalLength = options.focalLength;
    this.filmGauge = options.filmGauge ?? 35;
    this.filmOffset = options.filmOffset ?? 0;
    this.filmOffsetMode = options.filmOffsetMode ?? "frustum";
    this.zoom = options.zoom ?? 1;
    this.focus = options.focus ?? 10;
    this.updateCameraMatrices();
  }

  protected override getProjectionDetails(): { kind: "perspective"; near: number; far: number } {
    return { kind: "perspective", near: this.near, far: this.far };
  }

  protected override supportsProjectionControls(): boolean { return true; }

  /** A tile is a crop of the full image, whose aspect may differ from its viewport. */
  private projectionAspect(): number {
    // Keep the public authored/resized aspect valid even while a view offset
    // supplies the aspect used to construct the current full-image frustum.
    validateFilm(this.filmGauge, this.filmOffset, this.aspect);
    const aspect = this.viewOffset ? this.viewOffset.fullWidth / this.viewOffset.fullHeight : this.aspect;
    validateFilm(this.filmGauge, this.filmOffset, aspect);
    return aspect;
  }

  /** Assigning an explicit FOV selects it over any previous physical lens. */
  get fovYRadians(): number {
    if (this.focalLength === undefined) return this.authoredFovYRadians;
    validateFocalLength(this.focalLength);
    return 2 * Math.atan(this.getFilmHeight() / (2 * this.focalLength));
  }

  set fovYRadians(value: number) {
    this.authoredFovYRadians = value;
    this.focalLength = undefined;
  }

  /** @internal Preserve the explicit FOV underneath a physical-lens override. */
  getAuthoredFieldOfView(): number {
    return this.authoredFovYRadians;
  }

  computeProjectionMatrix(): Mat4 {
    if (this.framedWindow) return frustumMat4(...this.framedWindow, this.near, this.far, this.depth);
    const aspect = this.projectionAspect();
    const fovYRadians = this.fovYRadians;
    validatePerspectiveProjection(fovYRadians, aspect, this.near, this.far, this.depth.mode);
    if (!Number.isFinite(this.zoom) || !(this.zoom > 0)) throw new ValidationError("CAMERA_ZOOM", "Perspective zoom must be finite and positive.");
    const [left, right, bottom, top] = this.viewWindow(this.near, fovYRadians, aspect);
    return frustumMat4(left, right, bottom, top, this.near, this.far, this.depth);
  }

  private viewWindow(distance: number, fovYRadians: number, aspect: number): [number, number, number, number] {
    if (this.filmOffsetMode !== "film" && this.filmOffsetMode !== "frustum") {
      throw new ValidationError("CAMERA_FILM", "Perspective film offset mode must be 'film' or 'frustum'.");
    }
    const top = distance * Math.tan(fovYRadians / 2) / this.zoom;
    const halfWidth = top * aspect;
    const filmWidth = this.filmGauge * Math.min(aspect, 1);
    if (this.filmOffsetMode === "film") {
      const [left, right, bottom, croppedTop] = applyCameraViewOffset(-halfWidth, halfWidth, -top, top, this.viewOffset);
      const shift = distance * this.filmOffset / filmWidth;
      return [left + shift, right + shift, bottom, croppedTop];
    }
    const shift = 2 * halfWidth * this.filmOffset / filmWidth;
    return applyCameraViewOffset(-halfWidth + shift, halfWidth + shift, -top, top, this.viewOffset);
  }

  /** Film dimensions describe the same physical aperture in landscape and portrait views. */
  getFilmWidth(): number {
    return this.filmGauge * Math.min(this.projectionAspect(), 1);
  }

  getFilmHeight(): number {
    return this.filmGauge / Math.max(this.projectionAspect(), 1);
  }

  getFocalLength(): number {
    validatePerspectiveProjection(this.fovYRadians, this.projectionAspect(), this.near, this.far, this.depth.mode);
    return this.getFilmHeight() / (2 * Math.tan(this.fovYRadians / 2));
  }

  setFocalLength(focalLength: number): void {
    validateFocalLength(focalLength);
    const previous = this.focalLength;
    this.focalLength = focalLength;
    try { this.updateCameraMatrices(); } catch (error) { this.focalLength = previous; throw error; }
  }

  /**
   * The vertical field of view the picture really has, in radians: `fovYRadians` narrowed by `zoom`.
   *
   * @example
   * ```ts
   * import { PerspectiveCamera } from "@aura3d/engine/renderer";
   *
   * const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 2, zoom: 2 });
   * console.log(camera.getEffectiveFOV()); // 2 * atan(0.5), about 0.927 rad
   * ```
   */
  getEffectiveFOV(): number {
    return 2 * Math.atan(Math.tan(this.fovYRadians / 2) / this.zoom);
  }

  /**
   * The rectangle of the scene visible at `distance` in front of the camera, in the camera's own
   * space. It follows zoom, lens shift (`filmOffset`) and a view offset, so it is the rectangle
   * the current projection matrix really shows.
   *
   * @example
   * ```ts
   * import { PerspectiveCamera } from "@aura3d/engine/renderer";
   *
   * const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 2, aspect: 2 });
   * console.log(camera.getViewBounds(5)); // { min: [-10, -5], max: [10, 5] }
   * ```
   */
  getViewBounds(distance: number): PerspectiveViewBounds {
    if (!Number.isFinite(distance)) throw new ValidationError("CAMERA_VIEW_DISTANCE", "View distance must be finite.");
    if (this.framedWindow) {
      const [left, right, bottom, top] = this.framedWindow;
      const scale = distance / this.near;
      return { min: [left * scale, bottom * scale], max: [right * scale, top * scale] };
    }
    const [left, right, bottom, croppedTop] = this.viewWindow(1, this.fovYRadians, this.projectionAspect());
    return { min: [left * distance, bottom * distance], max: [right * distance, croppedTop * distance] };
  }

  /**
   * Width and height of the rectangle visible at `distance` in front of the camera.
   *
   * @example
   * ```ts
   * import { PerspectiveCamera } from "@aura3d/engine/renderer";
   *
   * const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 2, aspect: 2 });
   * const [width, height] = camera.getViewSize(5);
   * console.log(width, height); // 20 10
   * ```
   */
  getViewSize(distance: number): [number, number] {
    const { min, max } = this.getViewBounds(distance);
    return [max[0] - min[0], max[1] - min[1]];
  }

  /** Switch back to explicit vertical FOV, disabling the focal-length override. */
  setFieldOfView(fovYRadians: number): void {
    validateFov(fovYRadians);
    const previousFov = this.authoredFovYRadians;
    const previousFocalLength = this.focalLength;
    this.fovYRadians = fovYRadians;
    this.focalLength = undefined;
    try { this.updateCameraMatrices(); } catch (error) { this.authoredFovYRadians = previousFov; this.focalLength = previousFocalLength; throw error; }
  }

  resize(width: number, height: number): void {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new ValidationError("CAMERA_RESIZE", "Perspective resize dimensions must be finite and positive.");
    const previous = this.aspect;
    this.aspect = width / height;
    try { this.updateCameraMatrices(); } catch (error) { this.aspect = previous; throw error; }
  }
}

function validateFov(fovYRadians: number): void {
  if (!Number.isFinite(fovYRadians) || fovYRadians <= 0 || fovYRadians >= Math.PI) {
    throw new ValidationError("CAMERA_FOV", "Perspective fovYRadians must be finite and greater than 0 and less than PI.");
  }
}

function validateFocalLength(focalLength: number): void {
  if (!Number.isFinite(focalLength) || focalLength <= 0) throw new ValidationError("CAMERA_FOCAL_LENGTH", "Perspective focal length must be finite and positive.");
}

function validateFilm(filmGauge: number, filmOffset: number, aspect: number): void {
  if (!Number.isFinite(filmGauge) || filmGauge <= 0 || !Number.isFinite(filmOffset)) {
    throw new ValidationError("CAMERA_FILM", "Perspective film gauge must be finite and positive and film offset must be finite.");
  }
  if (!Number.isFinite(aspect) || aspect <= 0) {
    throw new ValidationError("CAMERA_ASPECT", "Perspective aspect must be finite and positive.");
  }
}

function validatePerspectiveProjection(fovYRadians: number, aspect: number, near: number, far: number, mode: Required<ProjectionOptions>["mode"]): void {
  validateFov(fovYRadians);
  if (!Number.isFinite(aspect) || aspect <= 0) {
    throw new ValidationError("CAMERA_ASPECT", "Perspective aspect must be finite and positive.");
  }
  if (!Number.isFinite(near) || near <= 0) {
    throw new ValidationError("CAMERA_NEAR", "Perspective near plane must be finite and positive.");
  }
  if ((far !== Infinity && !Number.isFinite(far)) || far <= near || (far === Infinity && mode === "logarithmic")) {
    throw new ValidationError("CAMERA_FAR", "Perspective far plane must be greater than near; logarithmic depth requires a finite far plane.");
  }
}
