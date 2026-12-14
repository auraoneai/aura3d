import type { InputSnapshot } from "@aura3d/input";
import { Euler, Quaternion, Vector3, type EulerOrder } from "@aura3d/math";
import { type CameraTransformLike, clamp } from "./ControlTypes";

export interface EditorFlyControlsOptions {
  readonly freeTumble?: boolean;
  readonly baseSpeed?: number;
  readonly fastMultiplier?: number;
  readonly lookSpeed?: number;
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
  freeTumble: boolean;
  private orientation: Quaternion | undefined;
  private yaw = 0;
  private pitch = 0;
  private readonly baseSpeed: number;
  private readonly fastMultiplier: number;
  private readonly lookSpeed: number;
  private roll = 0;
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
    this.freeTumble = options.freeTumble ?? false;
    this.fastMultiplier = options.fastMultiplier ?? 4;
    this.lookSpeed = options.lookSpeed ?? 0.0025;
    this.rollSpeed = options.rollSpeed ?? 0;
    this.dragToLook = options.dragToLook ?? true;
    this.autoForward = options.autoForward ?? false;
    this.roll = camera.rotation?.z ?? 0;
    this.pitch = clamp(camera.rotation?.x ?? 0, -Math.PI / 2 + 0.001, Math.PI / 2 - 0.001);
    this.yaw = camera.rotation?.y ?? 0;
  }

  update(snapshot: InputSnapshot, deltaSeconds: number): void {
    if (!this.enabled) return;
    const looking = !this.dragToLook || snapshot.button(1).down || snapshot.button(2).down;
    const rolling = (snapshot.key("KeyR").down ? 1 : 0) - (snapshot.key("KeyF").down ? 1 : 0);
    const rollDelta = rolling * this.rollSpeed * deltaSeconds;
    const rotation = this.camera.rotation;
    const order = (rotation as (typeof rotation & { order?: EulerOrder }))?.order;
    if (this.freeTumble) {
      if (!this.orientation) {
        this.orientation = Quaternion.fromEuler(rotation?.x ?? this.pitch, rotation?.y ?? this.yaw, rotation?.z ?? this.roll, order);
      }
      const pitch = looking ? -snapshot.pointer.deltaY * this.lookSpeed : 0;
      const yaw = looking ? -snapshot.pointer.deltaX * this.lookSpeed : 0;
      if (pitch || yaw || rollDelta) {
        this.orientation = this.orientation.multiply(Quaternion.fromEuler(pitch, yaw, rollDelta, "YXZ")).normalize();
        const angles = Euler.fromQuaternion(this.orientation, order);
        this.pitch = angles.x; this.yaw = angles.y; this.roll = angles.z;
        if (rotation) {
          rotation.x = angles.x; rotation.y = angles.y; rotation.z = angles.z;
        }
      }
    } else {
      this.orientation = undefined;
      if (looking) {
        this.yaw -= snapshot.pointer.deltaX * this.lookSpeed;
        this.pitch = clamp(this.pitch - snapshot.pointer.deltaY * this.lookSpeed, -Math.PI / 2 + 0.001, Math.PI / 2 - 0.001);
        if (rotation) {
          rotation.x = this.pitch;
          rotation.y = this.yaw;
        }
      }

      if (rollDelta !== 0) {
        this.roll += rollDelta;
        if (this.camera.rotation) this.camera.rotation.z = this.roll;
      }
    }

    const speed = this.baseSpeed * (snapshot.key("ShiftLeft").down || snapshot.key("ShiftRight").down ? this.fastMultiplier : 1);
    const backward = snapshot.key("KeyS").down;
    const forward = (snapshot.key("KeyW").down || (this.autoForward && !backward) ? 1 : 0) - (backward ? 1 : 0);
    const strafe = (snapshot.key("KeyD").down ? 1 : 0) - (snapshot.key("KeyA").down ? 1 : 0);
    const lift = (snapshot.key("KeyE").down ? 1 : 0) - (snapshot.key("KeyQ").down ? 1 : 0);
    const step = speed * deltaSeconds;
    if (this.orientation) {
      const movement = this.orientation.rotateVector(new Vector3(strafe * step, lift * step, forward * step));
      this.camera.position.x += movement.x;
      this.camera.position.y += movement.y;
      this.camera.position.z += movement.z;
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
