import { Euler, Quaternion } from "@aura3d/math";
import { OrbitControls, type OrbitCameraLike, type OrbitControlsBindingOptions } from "./OrbitControls";

export type TrackballKey =
  | "ArrowUp"
  | "ArrowDown"
  | "ArrowLeft"
  | "ArrowRight"
  | "KeyQ"
  | "KeyE"
  | "NumpadAdd"
  | "NumpadSubtract"
  | "+"
  | "-"
  | "="
  | "_";

export interface TrackballControlsOptions extends OrbitControlsBindingOptions {
  readonly noRoll?: boolean;
  /** Restore the caller's authored up vector on reset, even when it is not orthogonal to the view. */
  readonly restoreAuthoredUp?: boolean;
}

export class TrackballControls extends OrbitControls {
  override keyPanSpeed = 0.12;
  keyRollSpeed = 0.06;
  noRoll: boolean;

  private readonly savedUp?: { x: number; y: number; z: number };
  private rotationVelocity = { x: 0, y: 0, z: 0 };
  private panVelocity = { x: 0, y: 0 };
  private dollyVelocity = 0;
  private orientation = Quaternion.identity;

  constructor(camera?: OrbitCameraLike, options: TrackballControlsOptions = {}) {
    const up = options.restoreAuthoredUp && camera?.up;
    const saved = up ? { x: up.x, y: up.y, z: up.z } : undefined;
    super(camera, options, true);
    this.savedUp = saved;
    this.enableDamping = options.enableDamping ?? false;
    this.dampingFactor = options.dampingFactor ?? 0.08;
    this.noRoll = options.noRoll ?? false;
  }

  roll(delta: number): void {
    if (this.isDisposed || !this.state.enabled || !this.enableRotate || this.noRoll || !Number.isFinite(delta)) return;
    if (this.isCameraAttached) {
      this.rollAttached(delta);
      return;
    }
    this.tumble(0, 0, delta);
    if (this.enableDamping) this.rotationVelocity.z += delta;
  }

  override rotate(deltaX: number, deltaY: number): void {
    if (this.isDisposed || !this.state.enabled || !this.enableRotate || !Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return;
    if (this.isCameraAttached) {
      super.rotate(deltaX, deltaY);
      return;
    }
    this.tumble(deltaY, deltaX, 0);
    if (this.enableDamping) {
      this.rotationVelocity.x += deltaY;
      this.rotationVelocity.y += deltaX;
    }
  }

  private tumble(pitch: number, yaw: number, roll: number): void {
    if (!(pitch || yaw || roll)) return;
    this.orientation = this.orientation.multiply(Quaternion.fromEuler(pitch, yaw, roll, "YXZ")).normalize();
    this.state.rotation.copy(Euler.fromQuaternion(this.orientation));
  }

  override pan(deltaX: number, deltaY: number): void {
    if (this.isDisposed || !this.state.enabled || !this.enablePan) return;
    super.pan(deltaX, deltaY);
    if (!this.isCameraAttached && this.enableDamping && Number.isFinite(deltaX) && Number.isFinite(deltaY)) {
      this.panVelocity.x += deltaX;
      this.panVelocity.y += deltaY;
    }
  }

  override dolly(scale: number): void {
    if (this.isDisposed || !this.state.enabled || !this.enableZoom) return;
    super.dolly(scale);
    if (!this.isCameraAttached && this.enableDamping && Number.isFinite(scale) && scale > 0) this.dollyVelocity += scale - 1;
  }

  handleKey(code: TrackballKey): void {
    switch (code) {
      case "ArrowUp":
        this.pan(0, this.keyPanSpeed);
        break;
      case "ArrowDown":
        this.pan(0, -this.keyPanSpeed);
        break;
      case "ArrowLeft":
        this.pan(-this.keyPanSpeed, 0);
        break;
      case "ArrowRight":
        this.pan(this.keyPanSpeed, 0);
        break;
      case "KeyQ":
        this.roll(-this.keyRollSpeed);
        break;
      case "KeyE":
        this.roll(this.keyRollSpeed);
        break;
      case "NumpadAdd":
      case "+":
      case "=":
        this.dolly(0.95);
        break;
      case "NumpadSubtract":
      case "-":
      case "_":
        this.dolly(1.05);
        break;
    }
  }

  /**
   * F1-standard disposal: drains pending damping velocities through the base
   * disposal (disables + detaches + delegates), then zeroes the residual
   * velocities this class accumulates so a later `update()` cannot drift.
   * Idempotent.
   */
  override dispose(): void {
    if (this.isDisposed) return;
    super.dispose();
    this.clearVelocity();
  }

  override reset(): void {
    if (this.isDisposed) return;
    this.clearVelocity();
    super.reset();
    if (this.savedUp && this.object?.up) Object.assign(this.object.up, this.savedUp);
  }

  private clearVelocity(): void {
    this.rotationVelocity = { x: 0, y: 0, z: 0 };
    this.panVelocity = { x: 0, y: 0 };
    this.dollyVelocity = 0;
  }

  override update(deltaSeconds = 1 / 60): boolean {
    if (this.isCameraAttached) {
      const before = this.state.rotation.clone();
      return super.update(deltaSeconds) || before.x !== this.state.rotation.x || before.y !== this.state.rotation.y || before.z !== this.state.rotation.z;
    }
    if (this.isDisposed || !this.state.enabled || !this.enableDamping || !Number.isFinite(deltaSeconds)) {
      return false;
    }
    const damping = Math.max(0, Math.min(1, this.dampingFactor * deltaSeconds * 60));
    const rotationStep = {
      x: this.rotationVelocity.x * damping,
      y: this.rotationVelocity.y * damping,
      z: this.rotationVelocity.z * damping
    };
    const panStep = {
      x: this.panVelocity.x * damping,
      y: this.panVelocity.y * damping
    };
    const dollyStep = this.dollyVelocity * damping;
    if (this.enableRotate) this.tumble(rotationStep.x, rotationStep.y, this.noRoll ? 0 : rotationStep.z);
    this.state.target.x += panStep.x;
    this.state.target.y += panStep.y;
    this.state.position.z *= 1 + dollyStep;
    this.rotationVelocity.x -= rotationStep.x;
    this.rotationVelocity.y -= rotationStep.y;
    this.rotationVelocity.z -= rotationStep.z;
    this.panVelocity.x -= panStep.x;
    this.panVelocity.y -= panStep.y;
    this.dollyVelocity -= dollyStep;
    return Math.abs(this.rotationVelocity.x) + Math.abs(this.rotationVelocity.y) + Math.abs(this.rotationVelocity.z) +
      Math.abs(this.panVelocity.x) + Math.abs(this.panVelocity.y) + Math.abs(this.dollyVelocity) > 1e-6;
  }
}
