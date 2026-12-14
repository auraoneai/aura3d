import type { InputSnapshot } from "@aura3d/input";
import { clamp, type CameraTransformLike, type Vec3Like } from "./ControlTypes";

export interface FirstPersonControlsOptions {
  readonly activeLook?: boolean;
  readonly moveSpeed?: number;
  readonly lookSpeed?: number;
  readonly minPitch?: number;
  readonly maxPitch?: number;
  /**
   * Walk forward all the time, as if the forward key were held. Default `false`.
   *
   * @example
   * import { type CameraTransformLike, FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new FirstPersonControls(camera, { autoForward: true });
   */
  readonly autoForward?: boolean;
  /**
   * Let vertical pointer movement tilt the view. Default `true`.
   *
   * @example
   * import { type CameraTransformLike, FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new FirstPersonControls(camera, { lookVertical: false });
   */
  readonly lookVertical?: boolean;
  /**
   * Use `verticalMin` and `verticalMax` as the tilt limits. Default `false`.
   *
   * @example
   * import { type CameraTransformLike, FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new FirstPersonControls(camera, { constrainVertical: true });
   */
  readonly constrainVertical?: boolean;
  /**
   * Smallest angle from straight up, in radians, when `constrainVertical` is on. Default 0.
   *
   * @example
   * import { type CameraTransformLike, FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new FirstPersonControls(camera, { verticalMin: Math.PI / 3 });
   */
  readonly verticalMin?: number;
  /**
   * Largest angle from straight up, in radians, when `constrainVertical` is on. Default `Math.PI`.
   *
   * @example
   * import { type CameraTransformLike, FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new FirstPersonControls(camera, { verticalMax: Math.PI * 2 / 3 });
   */
  readonly verticalMax?: number;
  /**
   * Move faster the higher the camera is, between `heightMin` and `heightMax`. Default `false`.
   *
   * @example
   * import { type CameraTransformLike, FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new FirstPersonControls(camera, { heightSpeed: true });
   */
  readonly heightSpeed?: boolean;
  /**
   * Extra speed per unit of height above `heightMin` when `heightSpeed` is on. Default 1.
   *
   * @example
   * import { type CameraTransformLike, FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new FirstPersonControls(camera, { heightCoef: 0.5 });
   */
  readonly heightCoef?: number;
  /**
   * Height at which the height bonus starts. Default 0.
   *
   * @example
   * import { type CameraTransformLike, FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new FirstPersonControls(camera, { heightMin: 0 });
   */
  readonly heightMin?: number;
  /**
   * Height at which the height bonus stops growing. Default 1.
   *
   * @example
   * import { type CameraTransformLike, FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new FirstPersonControls(camera, { heightMax: 20 });
   */
  readonly heightMax?: number;
}

export class FirstPersonControls {
  activeLook: boolean;
  private dragging = false;
  get mouseDragOn(): boolean { return this.enabled && this.dragging; }
  enabled = true;

  private yaw = 0;
  private pitch = 0;
  private readonly moveSpeed: number;
  private readonly lookSpeed: number;
  /**
   * Lowest pitch in radians (looking down is negative). May be changed at any time.
   *
   * @example
   * import { FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const controls: FirstPersonControls;
   * controls.minPitch = -Math.PI / 4;
   */
  minPitch: number;
  /**
   * Highest pitch in radians. May be changed at any time.
   *
   * @example
   * import { FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const controls: FirstPersonControls;
   * controls.maxPitch = Math.PI / 4;
   */
  maxPitch: number;
  /**
   * See {@link FirstPersonControlsOptions.autoForward}.
   *
   * @example
   * import { FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const controls: FirstPersonControls;
   * controls.autoForward = true;
   */
  autoForward: boolean;
  /**
   * See {@link FirstPersonControlsOptions.lookVertical}.
   *
   * @example
   * import { FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const controls: FirstPersonControls;
   * controls.lookVertical = false;
   */
  lookVertical: boolean;
  /**
   * See {@link FirstPersonControlsOptions.constrainVertical}.
   *
   * @example
   * import { FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const controls: FirstPersonControls;
   * controls.constrainVertical = true;
   */
  constrainVertical: boolean;
  /**
   * See {@link FirstPersonControlsOptions.verticalMin}.
   *
   * @example
   * import { FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const controls: FirstPersonControls;
   * controls.verticalMin = Math.PI / 3;
   */
  verticalMin: number;
  /**
   * See {@link FirstPersonControlsOptions.verticalMax}.
   *
   * @example
   * import { FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const controls: FirstPersonControls;
   * controls.verticalMax = Math.PI * 2 / 3;
   */
  verticalMax: number;
  /**
   * See {@link FirstPersonControlsOptions.heightSpeed}.
   *
   * @example
   * import { FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const controls: FirstPersonControls;
   * controls.heightSpeed = true;
   */
  heightSpeed: boolean;
  /**
   * See {@link FirstPersonControlsOptions.heightCoef}.
   *
   * @example
   * import { FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const controls: FirstPersonControls;
   * controls.heightCoef = 0.5;
   */
  heightCoef: number;
  /**
   * See {@link FirstPersonControlsOptions.heightMin}.
   *
   * @example
   * import { FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const controls: FirstPersonControls;
   * controls.heightMin = 0;
   */
  heightMin: number;
  /**
   * See {@link FirstPersonControlsOptions.heightMax}.
   *
   * @example
   * import { FirstPersonControlsEngine as FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const controls: FirstPersonControls;
   * controls.heightMax = 20;
   */
  heightMax: number;

  constructor(
    private readonly camera: CameraTransformLike,
    options: FirstPersonControlsOptions = {}
  ) {
    // Keep `enabled` as an enumerable own property for existing consumers,
    // while notifying subclasses when transient input needs to be discarded.
    let enabled = this.enabled;
    Object.defineProperty(this, "enabled", {
      configurable: true,
      enumerable: true,
      get: () => enabled,
      set: (value: boolean) => {
        if (enabled === value) return;
        enabled = value;
        if (!enabled) this.dragging = false;
        this.onEnabledChange(value);
      }
    });
    this.moveSpeed = options.moveSpeed ?? 1;
    this.activeLook = options.activeLook ?? true;
    this.lookSpeed = options.lookSpeed ?? 0.002;
    this.minPitch = options.minPitch ?? -Math.PI / 2 + 0.001;
    this.maxPitch = options.maxPitch ?? Math.PI / 2 - 0.001;
    this.autoForward = options.autoForward ?? false;
    this.lookVertical = options.lookVertical ?? true;
    this.constrainVertical = options.constrainVertical ?? false;
    this.verticalMin = options.verticalMin ?? 0;
    this.verticalMax = options.verticalMax ?? Math.PI;
    this.heightSpeed = options.heightSpeed ?? false;
    this.heightCoef = options.heightCoef ?? 1;
    this.heightMin = options.heightMin ?? 0;
    this.heightMax = options.heightMax ?? 1;
    this.pitch = clamp(camera.rotation?.x ?? 0, this.minPitch, this.maxPitch);
    this.yaw = camera.rotation?.y ?? 0;
  }

  /** Allows subclasses to discard transient input when control is disabled. */
  protected onEnabledChange(_enabled: boolean): void {}

  clearDrag(): void { this.dragging = false; }

  lookByRadians(yaw: number, pitch: number): void {
    this.yaw += yaw;
    const lowest = this.constrainVertical ? Math.max(this.minPitch, Math.PI / 2 - this.verticalMax) : this.minPitch;
    const highest = this.constrainVertical ? Math.min(this.maxPitch, Math.PI / 2 - this.verticalMin) : this.maxPitch;
    this.pitch = clamp(this.pitch + (this.lookVertical ? pitch : 0), lowest, Math.max(lowest, highest));
    if (this.camera.rotation) {
      this.camera.rotation.x = this.pitch;
      this.camera.rotation.y = this.yaw;
    }
  }

  lookAt(target: Vec3Like | number, y?: number, z?: number): void {
    const point = typeof target === "number" ? { x: target, y: y ?? 0, z: z ?? 0 } : target;
    const { position, rotation } = this.camera;
    const dx = point.x - position.x, dy = point.y - position.y, dz = point.z - position.z;
    const horizontal = Math.hypot(dx, dz);
    if (!Number.isFinite(Math.hypot(horizontal, dy)) || (horizontal === 0 && dy === 0)) return;
    if (horizontal > 0) this.yaw = Math.atan2(-dx, -dz) + 0;
    this.pitch = Math.atan2(dy, horizontal);
    this.camera.lookAt?.(point);
    if (rotation) {
      rotation.x = this.pitch;
      rotation.y = this.yaw;
      rotation.z = 0;
    }
  }

  update(snapshot: InputSnapshot, deltaSeconds: number): void {
    if (!this.enabled) {
      return;
    }

    this.dragging = snapshot.button(0).down;
    if (this.activeLook && this.dragging && (snapshot.pointer.deltaX !== 0 || snapshot.pointer.deltaY !== 0)) {
      this.lookByRadians(-snapshot.pointer.deltaX * this.lookSpeed, -snapshot.pointer.deltaY * this.lookSpeed);
    }

    const backward = snapshot.key("KeyS").down;
    const forward = (snapshot.key("KeyW").down || (this.autoForward && !backward) ? 1 : 0) - (backward ? 1 : 0);
    const strafe = (snapshot.key("KeyD").down ? 1 : 0) - (snapshot.key("KeyA").down ? 1 : 0);
    // Height bonus: the camera's height above heightMin, capped at heightMax, times heightCoef.
    const bonus = this.heightSpeed
      ? (clamp(this.camera.position.y, this.heightMin, Math.max(this.heightMin, this.heightMax)) - this.heightMin) * this.heightCoef
      : 0;
    const step = (this.moveSpeed + bonus) * deltaSeconds;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);

    this.camera.position.x += (strafe * cos + forward * sin) * step;
    this.camera.position.z += (forward * cos - strafe * sin) * step;
  }

  dispose(): void {
    this.enabled = false;
  }
}
