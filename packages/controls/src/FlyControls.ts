import { InputSnapshot, KeyboardDevice, PointerDevice, acquirePointerCapture, releasePointerCaptureLease, type PointerEventLike } from "@aura3d/input";
import { Controls, type ControlsElementLike } from "./Controls";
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
  /**
   * An element to listen on. The control then reads the keyboard (W A S D, Q E, R F, Shift) and
   * the pointer itself, and `update(deltaSeconds)` once per frame applies them. Same as calling
   * `connect(element)`.
   *
   * @example
   * import { FlyControls, type FlyCameraLike } from "@aura3d/engine/controls";
   *
   * declare const camera: FlyCameraLike;
   * const canvas = document.querySelector("canvas")!;
   * const fly = new FlyControls(camera, { element: canvas, movementSpeed: 10 });
   * fly.update(1 / 60); // every frame
   */
  readonly element?: ControlsElementLike;
}

/**
 * Events of the fly, first-person and pointer-lock controls: `change` after the camera moved or
 * turned, and `lock` / `unlock` from `PointerLockControls`.
 *
 * @example
 * import { type FlyControlsEventType } from "@aura3d/engine/controls";
 *
 * const type: FlyControlsEventType = "change";
 */
export type FlyControlsEventType = "change" | "lock" | "unlock";

/** A DOM pointer event as the bound controls read it. */
type BoundPointerEvent = PointerEventLike;

interface FlyControlsDelegate {
  enabled: boolean;
  update(snapshot: InputSnapshot, deltaSeconds: number): void;
  dispose(): void;
  rollSpeed?: number;
  dragToLook?: boolean;
  autoForward?: boolean;
  freeTumble?: boolean;
}

/**
 * Fly navigation backed by `@aura3d/input`'s real editor-fly implementation.
 *
 * Supplying a camera mutates that camera. The no-argument compatibility form
 * uses `state.position`/`state.rotation` as a small in-memory camera, so it
 * still exercises the same yaw-relative movement and pitch-clamping engine
 * rather than duplicating the camera math path.
 */
export class FlyControls extends Controls<FlyCameraLike, FlyControlsEventType> {
  readonly state: ThreeCompatControlState = createDefaultControlState();
  movementSpeed: number;

  protected readonly controlledCamera: FlyCameraLike;
  protected pointerLookSpeed: number;
  private delegate: FlyControlsDelegate;
  private disposed = false;
  private readonly boundKeys = new KeyboardDevice();
  private readonly boundPointer = new PointerDevice();
  private readonly capturedPointers = new Set<number>();
  private pointerSurface: ReturnType<FlyControls["makePointerSurface"]> | undefined;
  private keyTarget: ControlsElementLike | null = null;
  private changeReported = false;

  constructor(camera?: FlyCameraLike, options: FlyControlsOptions = {}) {
    super(camera);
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
      autoForward: options.autoForward,
      freeTumble: options.freeTumble
    });
    this.syncState();
    if (options.element) this.connect(options.element);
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

  get freeTumble(): boolean { return this.delegate.freeTumble ?? false; }
  set freeTumble(value: boolean) { if ("freeTumble" in this.delegate) this.delegate.freeTumble = value; }

  /** True for every instance: even the no-camera form owns a delegated state camera. */
  get isDelegated(): true {
    return true;
  }

  /** True after `dispose()`; every mutator is a no-op past this point. */
  get isDisposed(): boolean {
    return this.disposed;
  }

  override get enabled(): boolean {
    return this.state.enabled;
  }

  override set enabled(value: boolean) {
    this.state.enabled = value;
    this.delegate.enabled = value;
    if (!value) this.clearBoundInput();
  }

  /**
   * Applies the keys and pointer movement gathered from the bound element since the last call.
   * Call it once per frame after `connect(element)` (or the `element` option). Returns `true`
   * when the camera moved or turned, and dispatches `change` then. Without a bound element it
   * does nothing: drive the control with `applyInput(snapshot, deltaSeconds)` instead.
   *
   * @example
   * import { FlyControls, type FlyCameraLike } from "@aura3d/engine/controls";
   *
   * declare const camera: FlyCameraLike;
   * const fly = new FlyControls(camera, { element: document.querySelector("canvas")! });
   * function frame(): void {
   *   fly.update(1 / 60);
   *   requestAnimationFrame(frame);
   * }
   * frame();
   */
  override update(deltaSeconds = 1 / 60): boolean {
    if (this.disposed || this.domElement === null) return false;
    assertFinite(deltaSeconds, "delta seconds");
    const before = this.poseKey();
    this.changeReported = false;
    this.applyInput(new InputSnapshot({ ...this.boundKeys.snapshotSets(), ...this.boundPointer.snapshotData() }), deltaSeconds);
    this.boundKeys.endFrame();
    this.boundPointer.endFrame();
    const changed = this.poseKey() !== before;
    if (changed && !this.changeReported) this.reportChange();
    return changed;
  }

  /** Dispatches `change` once per `update`, also when a subclass already reported it. */
  protected reportChange(): void {
    this.changeReported = true;
    this.dispatchEvent("change");
  }

  private poseKey(): string {
    const { position, rotation } = this.controlledCamera;
    return `${position.x},${position.y},${position.z},${rotation?.x ?? 0},${rotation?.y ?? 0},${rotation?.z ?? 0}`;
  }

  private clearBoundInput(): void {
    this.boundKeys.blur();
    this.boundPointer.blur("blur");
    this.boundPointer.endFrame();
    this.releaseCaptures();
  }

  private releaseCaptures(): void {
    const element = this.domElement;
    for (const id of this.capturedPointers) {
      try { if (element) releasePointerCaptureLease(element, id, this, true); } catch { /* The browser already released it. */ }
    }
    this.capturedPointers.clear();
  }

  protected override onConnect(element: ControlsElementLike): void {
    this.pointerSurface = this.makePointerSurface(element);
    element.addEventListener("pointerdown", this.onPointerDown);
    element.addEventListener("pointermove", this.onPointerMove);
    element.addEventListener("pointerup", this.onPointerUp);
    element.addEventListener("pointercancel", this.onPointerCancel);
    element.addEventListener("lostpointercapture", this.onPointerCancel);
    element.addEventListener("contextmenu", this.onContextMenu);
    // Keys go to whatever has focus, so they are read from the window, as long as it exists.
    this.keyTarget = element.ownerDocument?.defaultView ?? element;
    this.keyTarget.addEventListener("keydown", this.onKeyDown);
    this.keyTarget.addEventListener("keyup", this.onKeyUp);
    this.keyTarget.addEventListener("blur", this.onBlur);
  }

  protected pointerRect(element: ControlsElementLike): { left: number; top: number; width: number; height: number } {
    return element.getBoundingClientRect?.() ?? { left: 0, top: 0, width: 0, height: 0 };
  }

  protected makePointerSurface(element: ControlsElementLike): {
    readonly width?: number; readonly height?: number; getBoundingClientRect(): ReturnType<FlyControls["pointerRect"]>;
  } {
    return { getBoundingClientRect: () => this.pointerRect(element) };
  }

  protected isBoundButtonDown(button: number): boolean {
    return this.boundPointer.snapshotData().pointer.buttons.get(button)?.down ?? false;
  }

  protected override onDisconnect(element: ControlsElementLike): void {
    element.removeEventListener("pointerdown", this.onPointerDown);
    element.removeEventListener("pointermove", this.onPointerMove);
    element.removeEventListener("pointerup", this.onPointerUp);
    element.removeEventListener("pointercancel", this.onPointerCancel);
    element.removeEventListener("lostpointercapture", this.onPointerCancel);
    element.removeEventListener("contextmenu", this.onContextMenu);
    this.keyTarget?.removeEventListener("keydown", this.onKeyDown);
    this.keyTarget?.removeEventListener("keyup", this.onKeyUp);
    this.keyTarget?.removeEventListener("blur", this.onBlur);
    this.keyTarget = null;
    this.boundKeys.blur();
    this.boundPointer.blur("dispose");
    this.boundPointer.endFrame();
    for (const id of this.capturedPointers) {
      try { releasePointerCaptureLease(element, id, this, true); } catch { /* The browser already released it. */ }
    }
    this.capturedPointers.clear();
    this.pointerSurface = undefined;
  }

  private readonly onKeyDown = (event: { readonly code: string; readonly repeat?: boolean }): void => {
    if (!this.disposed && this.state.enabled) this.boundKeys.keyDown(event);
  };

  private readonly onKeyUp = (event: { readonly code: string }): void => { this.boundKeys.keyUp(event); };

  private readonly onBlur = (): void => { this.clearBoundInput(); };

  private readonly onContextMenu = (event: { preventDefault?(): void }): void => {
    // The right button is a look button, so its menu would cover the view.
    if (this.state.enabled) event.preventDefault?.();
  };

  private readonly onPointerDown = (event: BoundPointerEvent): void => {
    if (this.disposed || !this.state.enabled) return;
    this.boundPointer.down(event, this.pointerSurface);
    const element = this.domElement;
    if (element && event.pointerId !== undefined && !this.capturedPointers.has(event.pointerId)) {
      try {
        acquirePointerCapture(element, event.pointerId, this);
        this.capturedPointers.add(event.pointerId);
      } catch { /* Synthetic or already inactive pointers cannot be captured. */ }
    }
  };

  private readonly onPointerMove = (event: BoundPointerEvent): void => {
    if (this.disposed || !this.state.enabled) return;
    this.boundPointer.move(event, this.pointerSurface);
  };

  private readonly onPointerUp = (event: BoundPointerEvent): void => {
    if (this.disposed) return;
    this.boundPointer.up(event, this.pointerSurface);
    this.releaseCapture(event.pointerId);
  };

  private readonly onPointerCancel = (event: BoundPointerEvent): void => {
    if (this.disposed) return;
    this.boundPointer.cancel(event, "pointercancel", this.pointerSurface);
    this.releaseCapture(event.pointerId);
  };

  private releaseCapture(pointerId: number | undefined): void {
    const element = this.domElement;
    if (pointerId === undefined || !this.capturedPointers.delete(pointerId) || !element) return;
    try { releasePointerCaptureLease(element, pointerId, this, true); } catch { /* The browser already released it. */ }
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
  override dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.state.enabled = false;
    // The delegate goes first: a pointer-lock delegate reports its unlock to the listeners.
    this.delegate.dispose();
    super.dispose();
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

  protected syncState(): void {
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
