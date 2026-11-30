import { InputSnapshot } from "@aura3d/input";
import {
  EditorFlyControls as InputFlyControls,
  type EditorFlyControlsOptions
} from "./engine/EditorFlyControls.js";
import { createDefaultControlState, type ThreeCompatControlState } from "./ControlState";
import type { Vector3Like } from "./NativeControlTypes";

export interface FlyCameraLike {
  readonly position: Vector3Like;
  readonly rotation?: Vector3Like;
}

export interface FlyControlsOptions extends Omit<EditorFlyControlsOptions, "baseSpeed"> {
  /**
   * World units per second. The delegated input engine is normalized to one
   * unit per second so this remains mutable for compatibility.
   */
  readonly movementSpeed?: number;
}

interface FlyControlsDelegate {
  enabled: boolean;
  update(snapshot: InputSnapshot, deltaSeconds: number): void;
  dispose(): void;
  rollSpeed?: number;
  dragToLook?: boolean;
  autoForward?: boolean;
}

/**
 * Fly navigation backed by `@aura3d/input`'s real editor-fly implementation.
 *
 * Supplying a camera mutates that camera. The no-argument compatibility form
 * uses `state.position`/`state.rotation` as a small in-memory camera, so it
 * still exercises the same yaw-relative movement and pitch-clamping engine
 * rather than duplicating the camera math path.
 */
export class FlyControls {
  readonly state: ThreeCompatControlState = createDefaultControlState();
  movementSpeed: number;

  protected readonly controlledCamera: FlyCameraLike;
  protected pointerLookSpeed: number;
  private delegate: FlyControlsDelegate;
  private disposed = false;

  constructor(camera?: FlyCameraLike, options: FlyControlsOptions = {}) {
    this.movementSpeed = options.movementSpeed ?? 1;
    this.pointerLookSpeed = options.lookSpeed ?? 0.0025;
    this.controlledCamera = camera ?? {
      position: this.state.position,
      rotation: this.state.rotation
    };
    this.delegate = new InputFlyControls(this.controlledCamera, {
      baseSpeed: 1,
      fastMultiplier: options.fastMultiplier,
      lookSpeed: options.lookSpeed,
      rollSpeed: options.rollSpeed,
      dragToLook: options.dragToLook,
      autoForward: options.autoForward
    });
    this.syncState();
  }

  /**
   * Roll rate in radians per second while R (roll left) or F (roll right) is held. 0 turns the
   * roll keys off. Fly controls only.
   *
   * @example
   * import { type FlyCameraLike, FlyControls } from "@aura3d/engine/controls";
   *
   * declare const camera: FlyCameraLike;
   * const fly = new FlyControls(camera, { rollSpeed: 0.5 });
   * fly.rollSpeed = 1;
   */
  get rollSpeed(): number { return this.delegate.rollSpeed ?? 0; }
  set rollSpeed(value: number) { if ("rollSpeed" in this.delegate) this.delegate.rollSpeed = value; }

  /**
   * `true` (default): the view turns only while the middle or right button is held. `false`:
   * every pointer movement turns the view. Fly controls only.
   *
   * @example
   * import { FlyControls } from "@aura3d/engine/controls";
   *
   * declare const fly: FlyControls;
   * fly.dragToLook = false;
   */
  get dragToLook(): boolean { return this.delegate.dragToLook ?? true; }
  set dragToLook(value: boolean) { if ("dragToLook" in this.delegate) this.delegate.dragToLook = value; }

  /**
   * Move forward all the time, as if the forward key were held. Holding the back key stops it.
   *
   * @example
   * import { FlyControls } from "@aura3d/engine/controls";
   *
   * declare const fly: FlyControls;
   * fly.autoForward = true;
   */
  get autoForward(): boolean { return this.delegate.autoForward ?? false; }
  set autoForward(value: boolean) { if ("autoForward" in this.delegate) this.delegate.autoForward = value; }

  /** True for every instance: even the no-camera form owns a delegated state camera. */
  get isDelegated(): true {
    return true;
  }

  /** True after `dispose()`; every mutator is a no-op past this point. */
  get isDisposed(): boolean {
    return this.disposed;
  }

  get enabled(): boolean {
    return this.state.enabled;
  }

  set enabled(value: boolean) {
    this.state.enabled = value;
    this.delegate.enabled = value;
  }

  applyInput(snapshot: InputSnapshot, deltaSeconds: number): void {
    this.updateDelegate(snapshot, deltaSeconds * this.movementSpeed);
  }

  moveForward(distance: number): void {
    assertFinite(distance, "forward distance");
    const movement = distance * this.movementSpeed;
    if (movement === 0) return;
    // The input engine's +Z convention is opposite the historical
    // moveForward helper, so KeyS preserves that helper's -Z contract.
    this.updateDelegate(
      keySnapshot(movement > 0 ? "KeyS" : "KeyW"),
      Math.abs(movement)
    );
  }

  strafe(distance: number): void {
    assertFinite(distance, "strafe distance");
    const movement = distance * this.movementSpeed;
    if (movement === 0) return;
    this.updateDelegate(
      keySnapshot(movement > 0 ? "KeyD" : "KeyA"),
      Math.abs(movement)
    );
  }

  lift(distance: number): void {
    assertFinite(distance, "lift distance");
    const movement = distance * this.movementSpeed;
    if (movement === 0) return;
    this.updateDelegate(
      keySnapshot(movement > 0 ? "KeyE" : "KeyQ"),
      Math.abs(movement)
    );
  }

  /**
   * F1-standard disposal: disables the instance and delegates (the input
   * engine owns zero DOM listeners — motion arrives via snapshots — so
   * nothing can leak). Idempotent; mutators stay no-ops afterwards even if
   * `enabled` is reassigned.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.state.enabled = false;
    this.delegate.dispose();
  }

  protected replaceDelegate(delegate: FlyControlsDelegate, pointerLookSpeed: number): void {
    if (this.disposed) {
      delegate.dispose();
      return;
    }
    this.delegate.dispose();
    this.delegate = delegate;
    this.pointerLookSpeed = pointerLookSpeed;
    this.delegate.enabled = this.state.enabled;
    this.syncState();
  }

  protected lookByRadians(deltaYaw: number, deltaPitch: number, button: number): void {
    assertFinite(deltaYaw, "yaw delta");
    assertFinite(deltaPitch, "pitch delta");
    if (this.disposed || !this.state.enabled || (deltaYaw === 0 && deltaPitch === 0)) return;
    const speed = Math.abs(this.pointerLookSpeed) > Number.EPSILON ? this.pointerLookSpeed : 1;
    this.updateDelegate(
      new InputSnapshot({
        pointer: {
          deltaX: -deltaYaw / speed,
          deltaY: -deltaPitch / speed,
          buttons: new Map([[button, { down: true, pressed: true, released: false }]])
        }
      }),
      0
    );
  }

  protected updateDelegate(snapshot: InputSnapshot, deltaSeconds: number): void {
    assertFinite(deltaSeconds, "delta seconds");
    if (this.disposed || !this.state.enabled) return;
    this.delegate.enabled = true;
    this.delegate.update(snapshot, deltaSeconds);
    this.syncState();
  }

  private syncState(): void {
    const { position, rotation } = this.controlledCamera;
    this.state.position.copy(position);
    if (rotation) this.state.rotation.copy(rotation);
  }
}

function keySnapshot(code: string): InputSnapshot {
  return new InputSnapshot({ keys: new Set([code]) });
}

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`FlyControls ${label} must be finite.`);
}
