import type { InputSnapshot } from "@aura3d/input";
import { clamp, type CameraTransformLike } from "./ControlTypes";

export interface FirstPersonControlsOptions {
  readonly moveSpeed?: number;
  readonly lookSpeed?: number;
  readonly minPitch?: number;
  readonly maxPitch?: number;
  /** Add center-relative look for snapshots with a primary pointer when a viewport is set. Default false. */
  readonly activeLook?: boolean;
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
  enabled = true;

  private yaw = 0;
  private pitch = 0;
  private readonly moveSpeed: number;
  private readonly lookSpeed: number;
  private viewport?: { left: number; top: number; width: number; height: number };
  activeLook: boolean;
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
        this.onEnabledChange(value);
      }
    });
    this.moveSpeed = options.moveSpeed ?? 1;
    this.lookSpeed = options.lookSpeed ?? 0.002;
    this.activeLook = options.activeLook ?? false;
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

  setLookViewport(viewport?: { left: number; top: number; width: number; height: number }): void {
    this.viewport = viewport;
  }

  lookAt(x: number, y: number, z: number): void {
    if (!this.enabled) return;
    const dx = x - this.camera.position.x, dy = y - this.camera.position.y, dz = z - this.camera.position.z;
    if (![dx, dy, dz].every(Number.isFinite)) throw new RangeError("Look target must be finite.");
    const horizontal = Math.hypot(dx, dz);
    if (horizontal === 0 && dy === 0) return;
    if (horizontal !== 0) this.yaw = Math.atan2(-dx, -dz);
    this.setPitch(Math.atan2(dy, horizontal));
  }

  private setPitch(value: number): void {
    const lowest = this.constrainVertical ? Math.max(this.minPitch, Math.PI / 2 - this.verticalMax) : this.minPitch;
    const highest = this.constrainVertical ? Math.min(this.maxPitch, Math.PI / 2 - this.verticalMin) : this.maxPitch;
    this.pitch = clamp(value, lowest, Math.max(lowest, highest));
    if (this.camera.rotation) {
      this.camera.rotation.x = this.pitch;
      this.camera.rotation.y = this.yaw;
    }
  }

  update(snapshot: InputSnapshot, deltaSeconds: number, lookDeltaSeconds = deltaSeconds): void {
    if (!this.enabled) {
      return;
    }

    if (snapshot.button(0).down) {
      this.yaw -= snapshot.pointer.deltaX * this.lookSpeed;
      const tilt = this.lookVertical ? snapshot.pointer.deltaY * this.lookSpeed : 0;
      this.setPitch(this.pitch - tilt);
    } else if (this.activeLook && this.viewport && snapshot.pointer.primaryId !== undefined && !snapshot.pointer.cancellationReason) {
      const { left, top, width, height } = this.viewport;
      const { clientX, clientY } = snapshot.pointer;
      if (clientX >= left && clientX <= left + width && clientY >= top && clientY <= top + height) {
        const step = this.lookSpeed * lookDeltaSeconds;
        this.yaw -= (clientX - left - width / 2) * step;
        this.setPitch(this.pitch - (this.lookVertical ? (clientY - top - height / 2) * step : 0));
      }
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
