import { PointerLockControls as InputPointerLockControls } from "./engine/PointerLockControls.js";
import type { PointerLockControlsOptions } from "./engine/PointerLockControls.js";
import type { InputSnapshot } from "@aura3d/input";
import { FirstPersonControls } from "./FirstPersonControls";
import type { FlyCameraLike } from "./FlyControls";
import { ControlVector3 } from "./NativeControlTypes";
import type { ControlsElementLike } from "./Controls";

/**
 * Events of pointer-lock controls: `lock` and `unlock` when the lock is gained or lost, `change`
 * when the view direction changed.
 *
 * @example
 * import { type PointerLockControlsEventType } from "@aura3d/engine/controls";
 *
 * const type: PointerLockControlsEventType = "lock";
 */
export type PointerLockControlsEventType = "lock" | "unlock" | "change";

export type { PointerLockControlsOptions } from "./engine/PointerLockControls.js";

/**
 * Pointer-lock navigation delegated to `@aura3d/input`. `lock()` and
 * `unlock()` gate both snapshot updates and compatibility `look()` deltas.
 */
export class PointerLockControls extends FirstPersonControls {
  private readonly pointerLockDelegate: InputPointerLockControls;

  constructor(camera?: FlyCameraLike, options: PointerLockControlsOptions = {}) {
    super(camera, options);
    this.pointerLockDelegate = new InputPointerLockControls(this.controlledCamera, {
      ...options,
      moveSpeed: 1,
      onLockChange: (locked) => {
        options.onLockChange?.(locked);
        this.dispatchEvent(locked ? "lock" : "unlock");
      }
    });
    this.replaceDelegate(this.pointerLockDelegate, options.lookSpeed ?? 0.002);
  }

  /**
   * `connect(element)` also makes `element` the lock target, as three's controls lock their
   * `domElement`. A lock held on the previous target is released first.
   */
  protected override onConnect(element: ControlsElementLike): void {
    super.onConnect(element);
    // The base constructor connects the `element` option before the delegate exists; the
    // delegate is then built with that same element.
    if (lockable(element)) this.pointerLockDelegate?.setElement(element as unknown as HTMLElement);
  }

  /** `disconnect()` releases the lock and stops listening to the target's document. */
  protected override onDisconnect(element: ControlsElementLike): void {
    super.onDisconnect(element);
    if (this.pointerLockDelegate?.lockTarget === (element as unknown)) this.pointerLockDelegate.setElement(undefined);
  }

  /**
   * True while the pointer is locked to these controls. Same value as `locked`.
   *
   * @example
   * import { PointerLockControls } from "@aura3d/engine/controls";
   *
   * declare const controls: PointerLockControls;
   * declare const overlay: { show(): void };
   * if (!controls.isLocked) overlay.show();
   */
  get isLocked(): boolean {
    return this.pointerLockDelegate.locked;
  }

  /**
   * Multiplier on pointer movement: 2 turns twice as far for the same mouse travel. Default 1.
   *
   * @example
   * import { PointerLockControls } from "@aura3d/engine/controls";
   *
   * declare const controls: PointerLockControls;
   * controls.pointerSpeed = 0.5;
   */
  get pointerSpeed(): number { return this.pointerLockDelegate.pointerSpeed; }
  set pointerSpeed(value: number) { this.pointerLockDelegate.pointerSpeed = value; }

  /**
   * Smallest angle between the view direction and straight up, in radians. 0 lets the camera
   * look straight up; `Math.PI / 2` stops at the horizon.
   *
   * @example
   * import { PointerLockControls } from "@aura3d/engine/controls";
   *
   * declare const controls: PointerLockControls;
   * controls.minPolarAngle = Math.PI / 4;
   */
  get minPolarAngle(): number { return Math.PI / 2 - this.pointerLockDelegate.maxPitch; }
  set minPolarAngle(value: number) { this.pointerLockDelegate.maxPitch = Math.PI / 2 - value; }

  /**
   * Largest angle between the view direction and straight up, in radians. `Math.PI` lets the
   * camera look straight down.
   *
   * @example
   * import { PointerLockControls } from "@aura3d/engine/controls";
   *
   * declare const controls: PointerLockControls;
   * controls.maxPolarAngle = Math.PI * 0.75;
   */
  get maxPolarAngle(): number { return Math.PI / 2 - this.pointerLockDelegate.minPitch; }
  set maxPolarAngle(value: number) { this.pointerLockDelegate.minPitch = Math.PI / 2 - value; }

  /**
   * The unit vector the camera looks along, in world space.
   *
   * @example
   * import { PointerLockControls } from "@aura3d/engine/controls";
   *
   * declare const controls: PointerLockControls;
   * const aim = controls.getDirection(); // { x: 0, y: 0, z: -1 } before any look
   */
  getDirection(): ControlVector3 {
    const pitch = this.state.rotation.x;
    const yaw = this.state.rotation.y;
    // "+ 0" keeps a level, unturned camera at plain zeros instead of negative zeros.
    return new ControlVector3(-Math.sin(yaw) * Math.cos(pitch) + 0, Math.sin(pitch) + 0, -Math.cos(yaw) * Math.cos(pitch) + 0);
  }

  /**
   * Moves the camera sideways on the ground plane: positive is to the camera's right.
   *
   * @example
   * import { PointerLockControls } from "@aura3d/engine/controls";
   *
   * declare const controls: PointerLockControls;
   * controls.moveRight(0.5);
   */
  moveRight(distance: number): void {
    this.strafe(distance);
  }

  override applyInput(snapshot: InputSnapshot, deltaSeconds: number): void {
    this.reportingChange(() => super.applyInput(snapshot, deltaSeconds));
  }

  override look(deltaX: number, deltaY: number): void {
    // look() takes radians, so it is kept independent of the pointer multiplier.
    const speed = Number.isFinite(this.pointerSpeed) && this.pointerSpeed !== 0 ? this.pointerSpeed : 1;
    this.reportingChange(() => super.look(deltaX / speed, deltaY / speed));
  }

  private reportingChange(run: () => void): void {
    const pitch = this.state.rotation.x;
    const yaw = this.state.rotation.y;
    run();
    if (this.state.rotation.x !== pitch || this.state.rotation.y !== yaw) this.reportChange();
  }

  get locked(): boolean {
    return this.pointerLockDelegate.locked;
  }

  set locked(value: boolean) {
    if (value) this.lock();
    else this.unlock();
  }

  lock(): void {
    if (this.isDisposed) return;
    this.pointerLockDelegate.lock();
  }

  unlock(): void {
    if (this.isDisposed) return;
    this.pointerLockDelegate.unlock();
  }
}

/** A target whose document can report pointer-lock changes. */
function lockable(element: ControlsElementLike): boolean {
  const doc = (element as { readonly ownerDocument?: { readonly addEventListener?: unknown } | null }).ownerDocument;
  return typeof doc?.addEventListener === "function";
}
