import type { InputSnapshot } from "@aura3d/input";
import { Euler, Quaternion, Vector3 } from "@aura3d/math";
import { type CameraTransformLike, clamp } from "./ControlTypes";

export interface EditorFlyControlsOptions {
  readonly baseSpeed?: number;
  readonly fastMultiplier?: number;
  readonly lookSpeed?: number;
  /** Full local-axis rotation and thrust instead of upright editor navigation. */
  readonly flightMode?: boolean;
  /**
   * Roll rate in radians per second for the roll keys (R rolls left, F rolls right). Default 0: the keys do nothing.
   *
   * @example
   * import { type CameraTransformLike, EditorFlyControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new EditorFlyControls(camera, { rollSpeed: 0.5 });
   */
  readonly rollSpeed?: number;
  /**
   * `true` (default): the view turns only while the middle or right button is held.
   * `false`: every pointer movement turns the view.
   *
   * @example
   * import { type CameraTransformLike, EditorFlyControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new EditorFlyControls(camera, { dragToLook: false });
   */
  readonly dragToLook?: boolean;
  /**
   * Fly forward all the time, as if the forward key were held. Default `false`.
   *
   * @example
   * import { type CameraTransformLike, EditorFlyControls } from "@aura3d/engine/controls";
   *
   * declare const camera: CameraTransformLike;
   * const controls = new EditorFlyControls(camera, { autoForward: true });
   */
  readonly autoForward?: boolean;
}

export class EditorFlyControls {
  enabled = true;
  private yaw = 0;
  private pitch = 0;
  private readonly baseSpeed: number;
  private readonly fastMultiplier: number;
  private readonly lookSpeed: number;
  private roll = 0;
  private orientation?: Quaternion;
  /**
   * See {@link EditorFlyControlsOptions.rollSpeed}.
   *
   * @example
   * import { EditorFlyControls } from "@aura3d/engine/controls";
   *
   * declare const controls: EditorFlyControls;
   * controls.rollSpeed = 0.5;
   */
  rollSpeed: number;
  /**
   * See {@link EditorFlyControlsOptions.dragToLook}.
   *
   * @example
   * import { EditorFlyControls } from "@aura3d/engine/controls";
   *
   * declare const controls: EditorFlyControls;
   * controls.dragToLook = false;
   */
  dragToLook: boolean;
  /**
   * See {@link EditorFlyControlsOptions.autoForward}.
   *
   * @example
   * import { EditorFlyControls } from "@aura3d/engine/controls";
   *
   * declare const controls: EditorFlyControls;
   * controls.autoForward = true;
   */
  autoForward: boolean;

  constructor(
    private readonly camera: CameraTransformLike,
    options: EditorFlyControlsOptions = {}
  ) {
    this.baseSpeed = options.baseSpeed ?? 3;
    this.fastMultiplier = options.fastMultiplier ?? 4;
    this.lookSpeed = options.lookSpeed ?? 0.0025;
    this.rollSpeed = options.rollSpeed ?? 0;
    this.dragToLook = options.dragToLook ?? true;
    this.autoForward = options.autoForward ?? false;
    this.roll = camera.rotation?.z ?? 0;
    this.pitch = clamp(camera.rotation?.x ?? 0, -Math.PI / 2 + 0.001, Math.PI / 2 - 0.001);
    this.yaw = camera.rotation?.y ?? 0;
    if (options.flightMode) this.orientation = Quaternion.fromEuler(camera.rotation?.x ?? 0, this.yaw, this.roll);
  }

  update(snapshot: InputSnapshot, deltaSeconds: number, rotationDeltaSeconds = deltaSeconds): void {
    if (!this.enabled) return;
    const turning = !this.dragToLook || snapshot.button(1).down || snapshot.button(2).down;
    const rolling = this.rollSpeed === 0 ? 0 : (snapshot.key("KeyR").down ? 1 : 0) - (snapshot.key("KeyF").down ? 1 : 0);
    if (this.orientation) {
      const pitch = turning ? -snapshot.pointer.deltaY * this.lookSpeed : 0;
      const yaw = turning ? -snapshot.pointer.deltaX * this.lookSpeed : 0;
      const roll = rolling * this.rollSpeed * rotationDeltaSeconds;
      if (pitch || yaw || roll) {
        this.orientation = this.orientation.multiply(Quaternion.fromEuler(pitch, yaw, roll)).normalize();
        if (this.camera.rotation) {
          const next = Euler.fromQuaternion(this.orientation);
          this.camera.rotation.x = next.x;
          this.camera.rotation.y = next.y;
          this.camera.rotation.z = next.z;
        }
      }
    } else if (turning) {
      this.yaw -= snapshot.pointer.deltaX * this.lookSpeed;
      this.pitch = clamp(this.pitch - snapshot.pointer.deltaY * this.lookSpeed, -Math.PI / 2 + 0.001, Math.PI / 2 - 0.001);
      if (this.camera.rotation) {
        this.camera.rotation.x = this.pitch;
        this.camera.rotation.y = this.yaw;
      }
    }

    if (!this.orientation && rolling !== 0) {
      this.roll += rolling * this.rollSpeed * deltaSeconds;
      if (this.camera.rotation) this.camera.rotation.z = this.roll;
    }

    const speed = this.baseSpeed * (snapshot.key("ShiftLeft").down || snapshot.key("ShiftRight").down ? this.fastMultiplier : 1);
    const backward = snapshot.key("KeyS").down;
    const forward = (snapshot.key("KeyW").down || (this.autoForward && !backward) ? 1 : 0) - (backward ? 1 : 0);
    const strafe = (snapshot.key("KeyD").down ? 1 : 0) - (snapshot.key("KeyA").down ? 1 : 0);
    const lift = (snapshot.key("KeyE").down ? 1 : 0) - (snapshot.key("KeyQ").down ? 1 : 0);
    const step = speed * deltaSeconds;
    if (this.orientation) {
      if (step === 0 || (strafe === 0 && lift === 0 && forward === 0)) return;
      const travel = this.orientation.rotateVector(new Vector3(strafe, lift, forward));
      this.camera.position.x += travel.x * step;
      this.camera.position.y += travel.y * step;
      this.camera.position.z += travel.z * step;
      return;
    }
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    this.camera.position.x += (strafe * cos + forward * sin) * step;
    this.camera.position.z += (forward * cos - strafe * sin) * step;
    this.camera.position.y += lift * step;
  }

  dispose(): void {
    this.enabled = false;
  }
}
