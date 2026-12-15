import type { InputSnapshot } from "@aura3d/input";
import { Euler, Matrix4, Quaternion, Vector3 } from "@aura3d/math";
import { clamp, type CameraTransformLike, type Vec3Like } from "./ControlTypes";

export const DEFAULT_ORBIT_MAX_POLAR = Math.PI * 0.37;

export interface OrbitControlsOptions {
  /** Opt in to time-based decay; dampingFactor is the fraction consumed at 60Hz. */
  readonly enableDamping?: boolean;
  readonly dampingFactor?: number;
  readonly zoomToCursor?: boolean;
  /** Pointer coordinates and this rectangle must use the same CSS-pixel space. */
  readonly viewport?: () => { x: number; y: number; width: number; height: number } | undefined;
  readonly panBounds?: { readonly min: Vec3Like; readonly max: Vec3Like };
  readonly screenSpacePanning?: boolean;
  readonly oneFingerAction?: "rotate" | "pan";
  readonly enabled?: boolean;
  readonly enablePan?: boolean;
  readonly enableZoom?: boolean;
  readonly enableRotate?: boolean;
  readonly target?: Vec3Like;
  readonly distance?: number;
  readonly minDistance?: number;
  readonly maxDistance?: number;
  readonly minZoom?: number;
  readonly maxZoom?: number;
  readonly minPolar?: number;
  readonly maxPolar?: number;
  readonly rotateSpeed?: number;
  readonly zoomSpeed?: number;
  readonly panSpeed?: number;
  /**
   * Orbit around the target while the user is not interacting. Needs `update(deltaSeconds)` every frame.
   *
   * @example
   * import { type CameraTransformLike, OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new OrbitControls(camera, { autoRotate: true });
   */
  readonly autoRotate?: boolean;
  /**
   * Auto-rotate rate. 2 (the default) is one full orbit every 30 seconds; a negative value reverses it.
   *
   * @example
   * import { type CameraTransformLike, OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new OrbitControls(camera, { autoRotateSpeed: 4 });
   */
  readonly autoRotateSpeed?: number;
  /**
   * Lower horizontal limit in radians, within [-2 PI, 2 PI]. Default: no limit.
   *
   * @example
   * import { type CameraTransformLike, OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new OrbitControls(camera, { minAzimuthAngle: -Math.PI / 4 });
   */
  readonly minAzimuthAngle?: number;
  /**
   * Upper horizontal limit in radians, within [-2 PI, 2 PI]. Default: no limit.
   *
   * @example
   * import { type CameraTransformLike, OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new OrbitControls(camera, { maxAzimuthAngle: Math.PI / 4 });
   */
  readonly maxAzimuthAngle?: number;
  /**
   * What each mouse button does. Default: left rotates, middle and right pan. `null` turns a button off.
   *
   * @example
   * import { type CameraTransformLike, OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new OrbitControls(camera, { mouseButtons: { left: "pan", right: "rotate" } });
   */
  readonly mouseButtons?: Partial<OrbitMouseButtons>;
  /**
   * What one and two fingers do. Default: one finger follows `oneFingerAction`, two fingers dolly and pan.
   *
   * @example
   * import { type CameraTransformLike, OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new OrbitControls(camera, { touches: { one: "pan", two: "dolly-rotate" } });
   */
  readonly touches?: Partial<OrbitTouches>;
  /**
   * Key codes that pan (or rotate with Ctrl, Meta or Shift held). Default: the four arrow keys.
   *
   * @example
   * import { type CameraTransformLike, OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new OrbitControls(camera, { keys: { left: "KeyA", right: "KeyD" } });
   */
  readonly keys?: Partial<OrbitKeys>;
  /**
   * Pixels of pan per key press. Default 7.
   *
   * @example
   * import { type CameraTransformLike, OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new OrbitControls(camera, { keyPanSpeed: 20 });
   */
  readonly keyPanSpeed?: number;
  /**
   * Key-press rotation, as a multiple of a one-pixel drag. Default 1.
   *
   * @example
   * import { type CameraTransformLike, OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new OrbitControls(camera, { keyRotateSpeed: 10 });
   */
  readonly keyRotateSpeed?: number;
  /**
   * `"world-xy"` pans along world X and Y, `"ground"` along the XZ ground plane, `"screen"` along
   * the camera's right and up axes. Default: `"ground"` when `screenSpacePanning` is `false`,
   * otherwise `"world-xy"`.
   *
   * @example
   * import { type CameraTransformLike, OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new OrbitControls(camera, { panMode: "screen" });
   */
  readonly panMode?: OrbitPanMode;
  /**
   * Centre of the sphere the target is kept inside. Default: the origin.
   *
   * @example
   * import { type CameraTransformLike, OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new OrbitControls(camera, { cursor: { x: 0, y: 1, z: 0 } });
   */
  readonly cursor?: Vec3Like;
  /**
   * Smallest distance the target may be from `cursor`. Default 0.
   *
   * @example
   * import { type CameraTransformLike, OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new OrbitControls(camera, { minTargetRadius: 1 });
   */
  readonly minTargetRadius?: number;
  /**
   * Largest distance the target may be from `cursor`. Default: no limit.
   *
   * @example
   * import { type CameraTransformLike, OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new OrbitControls(camera, { maxTargetRadius: 10 });
   */
  readonly maxTargetRadius?: number;
  /**
   * The direction that counts as "up" for the orbit: the polar angle is measured from it and the
   * camera turns around it. Default `{ x: 0, y: 1, z: 0 }`. Use `{ x: 0, y: 0, z: 1 }` for a
   * Z-up scene. Fixed for the life of the controls.
   *
   * @example
   * import { type CameraTransformLike, OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new OrbitControls(camera, { up: { x: 0, y: 0, z: 1 } });
   */
  readonly up?: Vec3Like;
}

/**
 * What a mouse button or a finger gesture does to an orbit camera.
 *
 * @example
 * import { type OrbitPointerAction } from "@aura3d/engine/controls";
 *
 * const action: OrbitPointerAction = "dolly";
 */
export type OrbitPointerAction = "rotate" | "dolly" | "pan";

/**
 * The action of each mouse button; `null` turns the button off.
 *
 * @example
 * import { type OrbitMouseButtons } from "@aura3d/engine/controls";
 *
 * const cad: OrbitMouseButtons = { left: "pan", middle: "dolly", right: "rotate" };
 */
export interface OrbitMouseButtons {
  left: OrbitPointerAction | null;
  middle: OrbitPointerAction | null;
  right: OrbitPointerAction | null;
}

/**
 * The action of a one-finger and of a two-finger touch; `null` turns the gesture off.
 *
 * @example
 * import { type OrbitTouches } from "@aura3d/engine/controls";
 *
 * const map: OrbitTouches = { one: "pan", two: "dolly-rotate" };
 */
export interface OrbitTouches {
  one: "rotate" | "pan" | null;
  two: "dolly-pan" | "dolly-rotate" | null;
}

/**
 * Key codes (`KeyboardEvent.code`) for the four pan directions.
 *
 * @example
 * import { type OrbitKeys } from "@aura3d/engine/controls";
 *
 * const wasd: OrbitKeys = { left: "KeyA", up: "KeyW", right: "KeyD", bottom: "KeyS" };
 */
export interface OrbitKeys {
  left: string;
  up: string;
  right: string;
  bottom: string;
}

/**
 * The plane a pan moves the orbit target in.
 *
 * @example
 * import { type OrbitPanMode } from "@aura3d/engine/controls";
 *
 * const mode: OrbitPanMode = "screen";
 */
export type OrbitPanMode = "world-xy" | "ground" | "screen";

/**
 * Events an orbit camera reports: `start` and `end` around a user gesture, `change` whenever the
 * camera pose or zoom changed.
 *
 * @example
 * import { type OrbitControlsEventType } from "@aura3d/engine/controls";
 *
 * const type: OrbitControlsEventType = "change";
 */
export type OrbitControlsEventType = "change" | "start" | "end";

/**
 * Modifier keys held during a key press.
 *
 * @example
 * import { type OrbitKeyModifiers } from "@aura3d/engine/controls";
 *
 * const held: OrbitKeyModifiers = { shift: true };
 */
export interface OrbitKeyModifiers {
  readonly ctrl?: boolean;
  readonly meta?: boolean;
  readonly shift?: boolean;
}

const DEFAULT_PAN_SPEED = 0.002;

/** Structural projection adapter; fov is vertical degrees, orthographic extents are world units. */
export interface OrbitCameraTransformLike extends CameraTransformLike {
  readonly fov?: number;
  readonly aspect?: number;
  readonly isOrthographicCamera?: boolean;
  readonly left?: number;
  readonly right?: number;
  readonly top?: number;
  readonly bottom?: number;
  zoom?: number;
  updateProjectionMatrix?(): void;
}

export class OrbitControls {
  enableDamping: boolean;
  dampingFactor: number;
  zoomToCursor: boolean;
  enabled: boolean;
  enablePan: boolean;
  enableZoom: boolean;
  enableRotate: boolean;
  readonly target: Vec3Like;

  private azimuth = 0;
  private polar = Math.PI / 2;
  private distance: number;
  private initial: { target: Vec3Like; azimuth: number; polar: number; distance: number; zoom: number };
  private disposed = false;
  private pendingAzimuth = 0;
  private pendingRoll = 0;
  private ballFrame: Quaternion | undefined;
  private initialBallFrame: Quaternion | undefined;
  private pendingPolar = 0;
  private pendingPan = { x: 0, y: 0, z: 0 };
  private previousTouches: InputSnapshot["pointer"]["touches"] = [];
  /**
   * Closest the camera may come to the target (perspective cameras).
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.minDistance = 2;
   */
  minDistance: number;
  /**
   * Farthest the camera may be from the target (perspective cameras).
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.maxDistance = 40;
   */
  maxDistance: number;
  /**
   * Smallest polar angle in radians, measured from straight above the target.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.minPolar = Math.PI / 6;
   */
  minPolar: number;
  /**
   * Largest polar angle in radians.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.maxPolar = Math.PI / 2;
   */
  maxPolar: number;
  /**
   * Radians of rotation per pixel of drag.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.rotateSpeed = 0.01;
   */
  rotateSpeed: number;
  /**
   * Wheel and pinch sensitivity.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.zoomSpeed = 2;
   */
  zoomSpeed: number;
  /**
   * Pan distance per pixel of drag, as a fraction of the camera distance.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.panSpeed = 0.004;
   */
  panSpeed: number;
  /**
   * See {@link OrbitControlsOptions.autoRotate}.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.autoRotate = true;
   */
  autoRotate: boolean;
  /**
   * See {@link OrbitControlsOptions.autoRotateSpeed}.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.autoRotateSpeed = 4;
   */
  autoRotateSpeed: number;
  /**
   * See {@link OrbitControlsOptions.minAzimuthAngle}.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.minAzimuthAngle = -Math.PI / 4;
   */
  minAzimuthAngle: number;
  /**
   * See {@link OrbitControlsOptions.maxAzimuthAngle}.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.maxAzimuthAngle = Math.PI / 4;
   */
  maxAzimuthAngle: number;
  /**
   * Smallest orthographic zoom.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.minZoom = 0.5;
   */
  minZoom: number;
  /**
   * Largest orthographic zoom.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.maxZoom = 8;
   */
  maxZoom: number;
  /**
   * See {@link OrbitControlsOptions.mouseButtons}. Fields may be reassigned at any time.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.mouseButtons.left = "pan";
   */
  readonly mouseButtons: OrbitMouseButtons;
  /**
   * See {@link OrbitControlsOptions.touches}. Fields may be reassigned at any time.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.touches.one = "pan";
   */
  readonly touches: OrbitTouches;
  /**
   * See {@link OrbitControlsOptions.keys}. Fields may be reassigned at any time.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.keys.left = "KeyA";
   */
  readonly keys: OrbitKeys;
  /**
   * See {@link OrbitControlsOptions.keyPanSpeed}.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.keyPanSpeed = 20;
   */
  keyPanSpeed: number;
  /**
   * See {@link OrbitControlsOptions.keyRotateSpeed}.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.keyRotateSpeed = 10;
   */
  keyRotateSpeed: number;
  /**
   * See {@link OrbitControlsOptions.panMode}.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.panMode = "screen";
   */
  panMode: OrbitPanMode;
  /**
   * See {@link OrbitControlsOptions.cursor}.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.cursor.x = 2;
   */
  readonly cursor: Vec3Like;
  /**
   * See {@link OrbitControlsOptions.minTargetRadius}.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.minTargetRadius = 1;
   */
  minTargetRadius: number;
  /**
   * See {@link OrbitControlsOptions.maxTargetRadius}.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.maxTargetRadius = 10;
   */
  maxTargetRadius: number;
  private readonly options: OrbitControlsOptions;
  private readonly listeners = new Map<OrbitControlsEventType, Set<(event: { readonly type: OrbitControlsEventType }) => void>>();
  private interacting = false;
  private lastPose: readonly number[] = [];
  /** Rotation from the orbit's own Y-up frame to the world, and back. Undefined for a +Y up. */
  private fromOrbit: Quaternion | undefined;
  private toOrbit: Quaternion | undefined;
  /**
   * See {@link OrbitControlsOptions.up}.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * const up = controls.up; // { x: 0, y: 1, z: 0 } by default
   */
  get up(): Readonly<Vec3Like> { return this.upVector; }
  private upVector: Readonly<Vec3Like> = Object.freeze({ x: 0, y: 1, z: 0 });

  constructor(private readonly camera: CameraTransformLike, options: OrbitControlsOptions = {}, trackball = false) {
    this.options = options;
    this.enableDamping = options.enableDamping ?? false;
    this.dampingFactor = options.dampingFactor ?? 0.05;
    this.zoomToCursor = options.zoomToCursor ?? false;
    this.enabled = options.enabled ?? true;
    this.enablePan = options.enablePan ?? true;
    this.enableZoom = options.enableZoom ?? true;
    this.enableRotate = options.enableRotate ?? true;
    this.target = { ...(options.target ?? { x: 0, y: 0, z: 0 }) };
    this.minDistance = options.minDistance ?? 0.1;
    this.maxDistance = options.maxDistance ?? 1_000;
    this.minPolar = options.minPolar ?? 0.001;
    this.maxPolar = options.maxPolar ?? DEFAULT_ORBIT_MAX_POLAR;
    this.rotateSpeed = options.rotateSpeed ?? 0.005;
    this.zoomSpeed = options.zoomSpeed ?? 1;
    this.panSpeed = options.panSpeed ?? DEFAULT_PAN_SPEED;
    this.autoRotate = options.autoRotate ?? false;
    this.autoRotateSpeed = options.autoRotateSpeed ?? 2;
    this.minAzimuthAngle = options.minAzimuthAngle ?? -Infinity;
    this.maxAzimuthAngle = options.maxAzimuthAngle ?? Infinity;
    this.minZoom = options.minZoom ?? 1e-6;
    this.maxZoom = options.maxZoom ?? 1e6;
    this.mouseButtons = { left: "rotate", middle: "pan", right: "pan", ...options.mouseButtons };
    this.touches = { one: options.oneFingerAction ?? "rotate", two: "dolly-pan", ...options.touches };
    this.keys = { left: "ArrowLeft", up: "ArrowUp", right: "ArrowRight", bottom: "ArrowDown", ...options.keys };
    this.keyPanSpeed = options.keyPanSpeed ?? 7;
    this.keyRotateSpeed = options.keyRotateSpeed ?? 1;
    this.panMode = options.panMode ?? (options.screenSpacePanning === false ? "ground" : "world-xy");
    this.cursor = { ...(options.cursor ?? { x: 0, y: 0, z: 0 }) };
    this.minTargetRadius = options.minTargetRadius ?? 0;
    this.maxTargetRadius = options.maxTargetRadius ?? Infinity;
    const up = normalizedUp(options.up ?? { x: 0, y: 1, z: 0 });
    if (!up) throw new RangeError("OrbitControls up must be a finite, non-zero vector.");
    this.setOrbitFrame(up);
    const offset = this.rotate(this.toOrbit, {
      x: camera.position.x - this.target.x, y: camera.position.y - this.target.y, z: camera.position.z - this.target.z
    });
    const current = orbitStateFromOffset(offset);
    this.distance = clamp(options.distance ?? current.distance, this.minDistance, this.maxDistance);
    this.azimuth = this.clampAzimuth(current.azimuth, 0);
    this.polar = clamp(current.polar, this.minPolar, this.maxPolar);
    if (trackball) {
      const cameraUp = (camera as OrbitCameraTransformLike & { up?: Vec3Like }).up;
      const normal = normalizedUp(cameraUp ?? up) ?? up;
      const eye = new Vector3(camera.position.x - this.target.x, camera.position.y - this.target.y, camera.position.z - this.target.z);
      const back = eye.lengthSquared() > 0 ? eye.normalize() : new Vector3(0, 0, 1);
      const hint = new Vector3(normal.x, normal.y, normal.z);
      const right = (Math.abs(back.dot(hint)) < 0.999999 ? hint : Math.abs(back.x) < 0.9 ? new Vector3(1, 0, 0) : Vector3.up).cross(back).normalize();
      const vertical = back.cross(right);
      this.initialBallFrame = this.ballFrame = Quaternion.fromRotationMatrix(new Matrix4([
        right.x, right.y, right.z, 0, vertical.x, vertical.y, vertical.z, 0, back.x, back.y, back.z, 0, 0, 0, 0, 1
      ]));
    }
    this.initial = {
      target: { ...this.target },
      azimuth: this.azimuth,
      polar: this.polar,
      distance: this.distance,
      zoom: (camera as OrbitCameraTransformLike).zoom ?? 1
    };
    this.apply();
    this.lastPose = this.pose();
  }

  /**
   * Changes the direction that counts as up after construction. The orbit angles are re-measured from the camera's current position
   * in the new frame, so the camera does not jump (unless the polar limits now clamp it), and
   * the saved state is carried over so `reset()` still returns to the same place. Pending
   * angular input continues in the new frame. Returns false (and changes nothing) for a zero or non-finite vector
   * or an unchanged direction.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.setUp({ x: 0, y: 0, z: 1 }); // the scene turned out to be Z-up
   */
  setUp(up: Vec3Like): boolean {
    const next = normalizedUp(up);
    if (this.disposed || !next) return false;
    const current = this.upVector;
    if (Math.abs(next.x - current.x) < 1e-12 && Math.abs(next.y - current.y) < 1e-12 && Math.abs(next.z - current.z) < 1e-12) return false;
    const saved = this.getSavedState();
    const pan = this.rotate(this.toOrbit, this.pendingPan);
    this.setOrbitFrame(next);
    this.pendingPan = this.rotate(this.fromOrbit, pan);
    const live = orbitStateFromOffset(this.rotate(this.toOrbit, {
      x: this.camera.position.x - this.target.x, y: this.camera.position.y - this.target.y, z: this.camera.position.z - this.target.z
    }));
    this.azimuth = this.clampAzimuth(live.azimuth, 0);
    this.polar = clamp(live.polar, this.minPolar, this.maxPolar);
    const home = orbitStateFromOffset(this.rotate(this.toOrbit, {
      x: saved.position.x - saved.target.x, y: saved.position.y - saved.target.y, z: saved.position.z - saved.target.z
    }));
    this.initial = { ...this.initial, azimuth: home.azimuth, polar: home.polar };
    this.apply();
    this.emitChange();
    return true;
  }

  private setOrbitFrame(up: Readonly<Vec3Like>): void {
    this.upVector = Object.freeze({ ...up });
    if (up.x !== 0 || up.y !== 1 || up.z !== 0) {
      this.toOrbit = Quaternion.fromUnitVectors(new Vector3(up.x, up.y, up.z), Vector3.up);
      this.fromOrbit = this.toOrbit.inverse();
    } else {
      this.toOrbit = this.fromOrbit = undefined;
    }
  }

  /**
   * Subscribes to `change` (the camera moved), `start` (a gesture began) or `end` (it finished).
   * Returns a function that removes the listener.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * declare const app: { requestRender(): void };
   * const off = controls.addEventListener("change", () => app.requestRender());
   */
  addEventListener(type: OrbitControlsEventType, listener: (event: { readonly type: OrbitControlsEventType }) => void): () => void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
    return () => this.removeEventListener(type, listener);
  }

  /**
   * Removes a listener added with `addEventListener`.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * declare const onChange: () => void;
   * controls.removeEventListener("change", onChange);
   */
  removeEventListener(type: OrbitControlsEventType, listener: (event: { readonly type: OrbitControlsEventType }) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  /**
   * Applies one key press: a pan of `keyPanSpeed` pixels, or with Ctrl, Meta or Shift held a
   * rotation. Returns `true` when `code` is one of `keys` and the matching action is enabled.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.keyDown("ArrowLeft");                 // pan
   * controls.keyDown("ArrowUp", { shift: true });  // rotate up
   */
  keyDown(code: string, modifiers: OrbitKeyModifiers = {}): boolean {
    if (!this.enabled || this.disposed) return false;
    const direction = code === this.keys.up ? [0, 1] : code === this.keys.bottom ? [0, -1]
      : code === this.keys.left ? [1, 0] : code === this.keys.right ? [-1, 0] : undefined;
    if (!direction) return false;
    const rotate = Boolean(modifiers.ctrl || modifiers.meta || modifiers.shift);
    if (rotate && this.enableRotate) {
      const angle = this.rotateSpeed * this.keyRotateSpeed;
      this.pendingAzimuth -= direction[0]! * angle;
      this.pendingPolar -= direction[1]! * angle;
    } else if (this.enablePan) {
      this.pan(direction[0]! * this.keyPanSpeed, direction[1]! * this.keyPanSpeed);
    } else {
      return false;
    }
    this.integrate(1 / 60, false);
    return true;
  }

  /**
   * The view that `reset()` returns to: the state at construction or at the last `saveState()`.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * const { target, position, zoom } = controls.getSavedState();
   */
  getSavedState(): { readonly target: Vec3Like; readonly position: Vec3Like; readonly zoom: number } {
    const { target, azimuth, polar, distance, zoom } = this.initial;
    const offset = this.initialBallFrame?.rotateVector(new Vector3(0, 0, distance)) ?? this.rotate(this.fromOrbit, {
      x: distance * Math.sin(polar) * Math.sin(azimuth), y: distance * Math.cos(polar), z: distance * Math.sin(polar) * Math.cos(azimuth)
    });
    return { target: { ...target }, position: { x: target.x + offset.x, y: target.y + offset.y, z: target.z + offset.z }, zoom };
  }

  /**
   * Rotates as a drag of `deltaX`, `deltaY` pixels would, whatever the mouse-button map says.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.rotateBy(40, 0);
   */
  rotateBy(deltaX: number, deltaY: number, deltaSeconds = 1 / 60): void {
    if (!this.enabled || this.disposed || !this.enableRotate) return;
    this.pendingAzimuth -= finite(deltaX) * this.rotateSpeed;
    this.pendingPolar -= finite(deltaY) * this.rotateSpeed;
    this.integrate(deltaSeconds, false);
  }

  rollBy(angle: number): void {
    if (!this.ballFrame || !this.enabled || this.disposed || !this.enableRotate) return;
    this.pendingRoll += finite(angle);
    this.integrate(1 / 60, false);
  }

  get trackballRotation(): Euler | undefined {
    return this.ballFrame && Euler.fromQuaternion(this.ballFrame);
  }

  /**
   * Pans as a drag of `deltaX`, `deltaY` pixels would, in the current `panMode`.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.panBy(0, 25);
   */
  panBy(deltaX: number, deltaY: number, deltaSeconds = 1 / 60): void {
    if (!this.enabled || this.disposed || !this.enablePan) return;
    this.pan(finite(deltaX), finite(deltaY));
    this.integrate(deltaSeconds, false);
  }

  /**
   * Dollies as a mouse wheel turn of `wheelDeltaY` would (negative moves in), about the view centre.
   *
   * @example
   * import { OrbitControlsEngine as OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.dollyBy(-100);
   */
  dollyBy(wheelDeltaY: number, deltaSeconds = 1 / 60): void {
    if (!this.enabled || this.disposed || !this.enableZoom || !Number.isFinite(wheelDeltaY) || wheelDeltaY === 0) return;
    this.dollyFromWheel(wheelDeltaY);
    this.integrate(deltaSeconds, false);
  }

  private rotate(rotation: Quaternion | undefined, v: Vec3Like): Vec3Like {
    if (!rotation) return v;
    const rotated = rotation.rotateVector(new Vector3(v.x, v.y, v.z));
    return { x: rotated.x, y: rotated.y, z: rotated.z };
  }

  /** Truck in the live ground plane, in world units independent of zoom. */
  truck(deltaX: number, deltaZ: number): void {
    if (this.disposed || !this.enabled || !this.enablePan || !Number.isFinite(deltaX) || !Number.isFinite(deltaZ)) return;
    const world = this.rotate(this.fromOrbit, { x: deltaX, y: 0, z: deltaZ });
    this.target.x += world.x;
    this.target.y += world.y;
    this.target.z += world.z;
    this.integrate(1 / 60, false);
  }

  /** Queues a target move given in the orbit's own Y-up frame. */
  private queuePan(x: number, y: number, z: number): void {
    const world = this.rotate(this.fromOrbit, { x, y, z });
    this.pendingPan.x += world.x;
    this.pendingPan.y += world.y;
    this.pendingPan.z += world.z;
  }

  private emit(type: OrbitControlsEventType): void {
    const set = this.listeners.get(type);
    if (!set) return;
    const event = { type };
    for (const listener of Array.from(set)) listener(event);
  }

  private pose(): readonly number[] {
    const camera = this.camera as OrbitCameraTransformLike;
    const frame = this.ballFrame;
    return [camera.position.x, camera.position.y, camera.position.z, this.target.x, this.target.y, this.target.z, camera.zoom ?? 1,
      frame?.x ?? 0, frame?.y ?? 0, frame?.z ?? 0, frame?.w ?? 1];
  }

  private emitChange(): void {
    const next = this.pose();
    if (next.some((value, index) => value !== this.lastPose[index])) {
      this.lastPose = next;
      this.emit("change");
    }
  }

  /** Adds `delta` to `azimuth` and keeps the result inside the horizontal limits. */
  private clampAzimuth(azimuth: number, delta: number): number {
    let min = this.minAzimuthAngle;
    let max = this.maxAzimuthAngle;
    if (!Number.isFinite(min) || !Number.isFinite(max)) return azimuth + delta;
    const turn = 2 * Math.PI;
    const wrap = (angle: number): number => {
      const wrapped = angle % turn;
      return wrapped > Math.PI ? wrapped - turn : wrapped <= -Math.PI ? wrapped + turn : wrapped;
    };
    if (min < -Math.PI) min += turn; else if (min > Math.PI) min -= turn;
    if (max < -Math.PI) max += turn; else if (max > Math.PI) max -= turn;
    // The stored angle is brought into (-PI, PI] first, so a long drag stops at the limit it
    // reaches and does not wrap round to the other one.
    if (min <= max) return Math.max(min, Math.min(max, wrap(azimuth) + delta));
    // The allowed arc crosses the +-PI seam.
    const angle = wrap(azimuth + delta);
    return angle > (min + max) / 2 ? Math.max(min, angle) : Math.min(max, angle);
  }

  /**
   * Applies one frame of input and advances damping. `advanceTime: false` applies the input
   * without auto-rotating, for input delivered between frames.
   */
  update(snapshot: InputSnapshot, deltaSeconds = 1 / 60, advanceTime = true): void {
    if (!this.enabled || this.disposed || !Number.isFinite(deltaSeconds) || deltaSeconds <= 0) {
      return;
    }

    const leftButton = snapshot.button(0);
    const middleButton = snapshot.button(1);
    const rightButton = snapshot.button(2);
    const panModifier = snapshot.keys.has("ShiftLeft") || snapshot.keys.has("ShiftRight") || snapshot.keys.has("ControlLeft") || snapshot.keys.has("ControlRight") || snapshot.keys.has("MetaLeft") || snapshot.keys.has("MetaRight");

    const dx = finite(snapshot.pointer.deltaX);
    const dy = finite(snapshot.pointer.deltaY);
    const touching = snapshot.pointer.touches.length > 0;
    if (!this.enableRotate) this.pendingAzimuth = this.pendingPolar = this.pendingRoll = 0;
    if (!this.enablePan) this.pendingPan = { x: 0, y: 0, z: 0 };
    let rotating = false, panning = false, dollying = false;
    for (const [button, mapped] of [[leftButton, this.mouseButtons.left], [middleButton, this.mouseButtons.middle], [rightButton, this.mouseButtons.right]] as const) {
      if (!button.down || mapped === null) continue;
      // A rotate button pans while Shift, Ctrl or Meta is held.
      const action = mapped === "rotate" && panModifier ? "pan" : mapped;
      if (action === "rotate") rotating = true;
      else if (action === "pan") panning = true;
      else dollying = true;
    }
    const wheeling = snapshot.pointer.wheelY !== 0;
    const active = rotating || panning || dollying || touching;
    if ((active || wheeling) && !this.interacting) this.emit("start");
    if (this.enableRotate && rotating && !touching) {
      this.pendingAzimuth -= dx * this.rotateSpeed;
      this.pendingPolar -= dy * this.rotateSpeed;
    }

    if (this.enablePan && !touching && panning) {
      this.pan(dx, dy);
    }
    if (this.enableZoom && !touching && dollying && dy !== 0) {
      this.dollyFromWheel(dy, snapshot.pointer.x, snapshot.pointer.y);
    }

    this.touch(snapshot);
    if (this.autoRotate && advanceTime && !active && !wheeling) {
      const angle = -2 * Math.PI / 60 * finite(this.autoRotateSpeed) * deltaSeconds;
      if (this.ballFrame) this.ballFrame = this.ballFrame.multiply(Quaternion.fromEuler(0, angle, 0)).normalize();
      else this.azimuth += angle;
    }
    this.integrate(deltaSeconds, this.enableZoom && wheeling, snapshot);
    if (!active && (this.interacting || wheeling)) this.emit("end");
    this.interacting = active;
  }

  private integrate(deltaSeconds: number, wheel: boolean, snapshot?: InputSnapshot): void {
    const factor = this.enableDamping
      ? 1 - Math.pow(1 - clamp(finite(this.dampingFactor), 0.000001, 1), deltaSeconds * 60)
      : 1;
    if (this.ballFrame) {
      const pitch = -this.pendingPolar * factor, yaw = this.pendingAzimuth * factor, roll = this.pendingRoll * factor;
      if (pitch || yaw || roll) this.ballFrame = this.ballFrame.multiply(Quaternion.fromEuler(pitch, yaw, roll, "YXZ")).normalize();
      this.pendingRoll *= 1 - factor;
    } else {
      this.azimuth = this.clampAzimuth(this.azimuth, this.pendingAzimuth * factor);
      this.polar = clamp(this.polar + this.pendingPolar * factor, this.minPolar, this.maxPolar);
    }
    for (const axis of ["x", "y", "z"] as const) {
      this.target[axis] += this.pendingPan[axis] * factor;
      this.pendingPan[axis] *= 1 - factor;
    }
    this.pendingAzimuth *= 1 - factor;
    this.pendingPolar *= 1 - factor;

    if (wheel && snapshot) {
      this.dollyFromWheel(finite(snapshot.pointer.wheelY), snapshot.pointer.x, snapshot.pointer.y);
    }

    this.apply();
    this.emitChange();
  }

  getPolarAngle(): number {
    return this.polar;
  }

  getAzimuthalAngle(): number {
    return this.azimuth;
  }

  getDistance(): number {
    return this.distance;
  }

  saveState(): void {
    if (this.disposed) return;
    this.initial.target.x = this.target.x;
    this.initial.target.y = this.target.y;
    this.initial.target.z = this.target.z;
    this.initial.azimuth = this.azimuth;
    this.initial.polar = this.polar;
    this.initial.distance = this.distance;
    this.initial.zoom = (this.camera as OrbitCameraTransformLike).zoom ?? 1;
    this.initialBallFrame = this.ballFrame;
  }

  reset(): void {
    if (this.disposed) return;
    this.clearPending();
    this.target.x = this.initial.target.x;
    this.target.y = this.initial.target.y;
    this.target.z = this.initial.target.z;
    this.azimuth = this.initial.azimuth;
    this.polar = this.initial.polar;
    this.distance = this.initial.distance;
    this.ballFrame = this.initialBallFrame;
    const camera = this.camera as OrbitCameraTransformLike;
    if (camera.isOrthographicCamera) {
      camera.zoom = this.initial.zoom;
      camera.updateProjectionMatrix?.();
    }
    this.apply();
    this.emitChange();
  }

  dispose(): void {
    this.disposed = true;
    this.enabled = false;
    this.clearPending();
    this.listeners.clear();
  }

  private clearPending(): void {
    this.pendingAzimuth = this.pendingPolar = this.pendingRoll = 0;
    this.pendingPan = { x: 0, y: 0, z: 0 };
    this.previousTouches = [];
  }

  private pan(deltaX: number, deltaY: number): void {
    const scale = this.distance * this.panSpeed;
    if (this.panMode === "screen") {
      // Move the target along the camera's right and up axes. With a viewport and a known
      // projection one pixel of drag is one pixel of scene travel at the target's depth.
      const perPixel = this.worldUnitsPerPixel();
      const unit = perPixel === undefined ? scale : perPixel * (this.panSpeed / DEFAULT_PAN_SPEED);
      if (this.ballFrame) {
        const offset = this.ballFrame.rotateVector(new Vector3(-deltaX * unit, deltaY * unit, 0));
        this.pendingPan.x += offset.x; this.pendingPan.y += offset.y; this.pendingPan.z += offset.z;
        return;
      }
      const c = Math.cos(this.azimuth), s = Math.sin(this.azimuth);
      const cp = Math.cos(this.polar), sp = Math.sin(this.polar);
      this.queuePan((-deltaX * c - deltaY * cp * s) * unit, deltaY * sp * unit, (deltaX * s - deltaY * cp * c) * unit);
    } else if (this.panMode === "ground") {
      this.queuePan(
        (-deltaX * Math.cos(this.azimuth) + deltaY * Math.sin(this.azimuth)) * scale, 0,
        (deltaX * Math.sin(this.azimuth) + deltaY * Math.cos(this.azimuth)) * scale);
    } else {
      // Preserve legacy world-XY pan unless ground-plane semantics are requested.
      this.queuePan(-deltaX * scale, deltaY * scale, 0);
    }
  }

  private worldUnitsPerPixel(): number | undefined {
    const viewport = this.options.viewport?.();
    if (!viewport || !Number.isFinite(viewport.height) || viewport.height <= 0) return undefined;
    const cam = this.camera as OrbitCameraTransformLike;
    const zoom = cam.zoom ?? 1;
    if (cam.isOrthographicCamera) {
      if (typeof cam.top !== "number" || typeof cam.bottom !== "number") return undefined;
      return (cam.top - cam.bottom) / (zoom * viewport.height);
    }
    if (typeof cam.fov !== "number" || !Number.isFinite(cam.fov) || cam.fov <= 0 || cam.fov >= 180) return undefined;
    return 2 * this.distance * Math.tan(cam.fov * Math.PI / 360) / (zoom * viewport.height);
  }

  private dollyFromWheel(deltaY: number, x = 0, y = 0): void {
    const anchor = this.cursorOffset(x, y);
    const oldDistance = this.distance;
    const camera = this.camera as OrbitCameraTransformLike;
    const oldZoom = camera.zoom ?? 1;
    const normalizedDelta = Math.abs(deltaY * 0.01);
    const zoomScale = Math.pow(0.95, this.zoomSpeed * normalizedDelta);
    const nextDistance = deltaY < 0
      ? this.distance * zoomScale
      : this.distance / zoomScale;
    this.distance = clamp(nextDistance, this.minDistance, this.maxDistance);
    let ratio = this.distance / oldDistance;
    if (camera.isOrthographicCamera) {
      const requestedRatio = deltaY < 0 ? zoomScale : 1 / zoomScale;
      camera.zoom = clamp(oldZoom / requestedRatio, this.minZoom, this.maxZoom);
      ratio = oldZoom / camera.zoom;
      this.distance = oldDistance;
      camera.updateProjectionMatrix?.();
    }
    if (anchor) for (const axis of ["x", "y", "z"] as const) this.target[axis] += anchor[axis] * (1 - ratio);
  }

  private cursorOffset(x: number, y: number): Vec3Like | undefined {
    const viewport = this.options.viewport?.();
    if (!this.zoomToCursor || !viewport || viewport.width <= 0 || viewport.height <= 0 ||
        ![x, y, viewport.x, viewport.y, viewport.width, viewport.height].every(Number.isFinite)) return;
    const nx = 2 * (x - viewport.x) / viewport.width - 1;
    const ny = 1 - 2 * (y - viewport.y) / viewport.height;
    const cam = this.camera as OrbitCameraTransformLike;
    let horizontal: number;
    let vertical: number;
    if (cam.isOrthographicCamera) {
      if (![cam.left, cam.right, cam.top, cam.bottom].every(value => typeof value === "number" && Number.isFinite(value))) return;
      horizontal = (nx * (cam.right! - cam.left!) + cam.right! + cam.left!) / (2 * (cam.zoom ?? 1));
      vertical = (ny * (cam.top! - cam.bottom!) + cam.top! + cam.bottom!) / (2 * (cam.zoom ?? 1));
    } else {
      if (!Number.isFinite(cam.fov) || cam.fov! <= 0 || cam.fov! >= 180) return;
      const halfHeight = this.distance * Math.tan(cam.fov! * Math.PI / 360) / (cam.zoom ?? 1);
      horizontal = nx * halfHeight * (cam.aspect ?? viewport.width / viewport.height);
      vertical = ny * halfHeight;
    }
    if (this.ballFrame) return this.ballFrame.rotateVector(new Vector3(horizontal, vertical, 0));
    const c = Math.cos(this.azimuth), s = Math.sin(this.azimuth);
    const cp = Math.cos(this.polar), sp = Math.sin(this.polar);
    return this.rotate(this.fromOrbit, { x: horizontal * c - vertical * cp * s, y: vertical * sp, z: -horizontal * s - vertical * cp * c });
  }

  private touch(snapshot: InputSnapshot): void {
    const touches = snapshot.pointer.touches.filter(t => Number.isFinite(t.x) && Number.isFinite(t.y));
    const previous = this.previousTouches;
    this.previousTouches = touches;
    if (touches.length !== previous.length || !touches.every((t, i) => t.id === previous[i]?.id)) return;
    if (touches.length === 1) {
      const dx = touches[0]!.x - previous[0]!.x, dy = touches[0]!.y - previous[0]!.y;
      if (this.touches.one === "pan") { if (this.enablePan) this.pan(dx, dy); }
      else if (this.touches.one === "rotate" && this.enableRotate) { this.pendingAzimuth -= dx * this.rotateSpeed; this.pendingPolar -= dy * this.rotateSpeed; }
    } else if (touches.length === 2 && this.touches.two !== null) {
      const a = touches[0]!, b = touches[1]!, pa = previous[0]!, pb = previous[1]!;
      const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
      const moveX = x - (pa.x + pb.x) / 2, moveY = y - (pa.y + pb.y) / 2;
      if (this.touches.two === "dolly-rotate") {
        if (this.enableRotate) {
          const dx = b.x - a.x, dy = b.y - a.y;
          const px = pb.x - pa.x, py = pb.y - pa.y;
          // Signed shortest twist stays continuous across the +/- pi seam.
          const twist = (dx || dy) && (px || py) ? Math.atan2(px * dy - py * dx, px * dx + py * dy) : 0;
          this.pendingAzimuth -= moveX * this.rotateSpeed + twist;
          this.pendingPolar -= moveY * this.rotateSpeed;
        }
      } else if (this.enablePan) this.pan(moveX, moveY);
      const before = Math.hypot(pa.x - pb.x, pa.y - pb.y), after = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.enableZoom && before > 0 && after > 0) this.dollyFromWheel(Math.log(after / before) / Math.log(0.95) * 100, x, y);
    }
  }

  private apply(): void {
    const bounds = this.options.panBounds;
    if (bounds) for (const axis of ["x", "y", "z"] as const) {
      const min = bounds.min[axis], max = bounds.max[axis];
      if (Number.isFinite(min) && Number.isFinite(max) && min <= max) {
        const next = clamp(this.target[axis], min, max);
        if (next !== this.target[axis]) this.pendingPan[axis] = 0;
        this.target[axis] = next;
      }
    }
    if (this.minTargetRadius > 0 || this.maxTargetRadius < Infinity) {
      const ox = this.target.x - this.cursor.x, oy = this.target.y - this.cursor.y, oz = this.target.z - this.cursor.z;
      const radius = Math.hypot(ox, oy, oz);
      const limited = clamp(radius, this.minTargetRadius, this.maxTargetRadius);
      if (limited !== radius && radius > 0) {
        const k = limited / radius;
        this.target.x = this.cursor.x + ox * k;
        this.target.y = this.cursor.y + oy * k;
        this.target.z = this.cursor.z + oz * k;
        this.pendingPan = { x: 0, y: 0, z: 0 };
      }
    }
    this.distance = clamp(this.distance, this.minDistance, this.maxDistance);
    if (this.ballFrame) {
      const offset = this.ballFrame.rotateVector(new Vector3(0, 0, this.distance));
      const up = this.ballFrame.rotateVector(Vector3.up);
      const camera = this.camera as OrbitCameraTransformLike & { up?: Vec3Like; lookAt?(target: Vec3Like, up?: Vec3Like): void };
      camera.position.x = this.target.x + offset.x;
      camera.position.y = this.target.y + offset.y;
      camera.position.z = this.target.z + offset.z;
      if (camera.up) Object.assign(camera.up, up);
      else camera.up = { x: up.x, y: up.y, z: up.z };
      camera.lookAt?.(this.target, up);
      const angles = orbitStateFromOffset(this.rotate(this.toOrbit, offset));
      this.azimuth = angles.azimuth;
      this.polar = angles.polar;
      return;
    }
    this.polar = clamp(this.polar, this.minPolar, this.maxPolar);
    const sinPolar = Math.sin(this.polar);
    const offset = this.rotate(this.fromOrbit, {
      x: this.distance * sinPolar * Math.sin(this.azimuth),
      y: this.distance * Math.cos(this.polar),
      z: this.distance * sinPolar * Math.cos(this.azimuth)
    });
    this.camera.position.x = this.target.x + offset.x;
    this.camera.position.y = this.target.y + offset.y;
    this.camera.position.z = this.target.z + offset.z;
    // With a custom up the camera is told which way is up; the default call is unchanged.
    if (this.fromOrbit) (this.camera.lookAt as ((target: Vec3Like, up?: Vec3Like) => void) | undefined)?.call(this.camera, this.target, this.up);
    else this.camera.lookAt?.(this.target);
  }
}

function finite(value: number): number { return Number.isFinite(value) ? value : 0; }

function normalizedUp(up: Vec3Like): Vec3Like | undefined {
  const length = Math.hypot(up.x, up.y, up.z);
  if (!Number.isFinite(length) || length < 1e-9) return undefined;
  return { x: up.x / length, y: up.y / length, z: up.z / length };
}

function orbitStateFromOffset(offset: Vec3Like): { readonly azimuth: number; readonly polar: number; readonly distance: number } {
  const dx = offset.x;
  const dy = offset.y;
  const dz = offset.z;
  const distance = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(distance) || distance <= 1e-6) {
    return { azimuth: 0, polar: Math.PI / 2, distance: 5 };
  }
  return {
    azimuth: Math.atan2(dx, dz),
    polar: Math.acos(clamp(dy / distance, -1, 1)),
    distance
  };
}
