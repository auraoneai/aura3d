import {
  FirstPersonControls as InputFirstPersonControls,
  type FirstPersonControlsOptions
} from "./engine/FirstPersonControls.js";
import type { InputSnapshot } from "@aura3d/input";
import type { ControlsElementLike } from "./Controls";
import { FlyControls, type FlyCameraLike } from "./FlyControls";
import type { Vector3Like } from "./NativeControlTypes";

export type { FirstPersonControlsOptions };

/**
 * `FirstPersonControls` options plus the element to listen on.
 *
 * @example
 * import { type FirstPersonControlsBindingOptions } from "@aura3d/engine/controls";
 *
 * const options: FirstPersonControlsBindingOptions = { element: document.querySelector("canvas")!, moveSpeed: 4 };
 */
export interface FirstPersonControlsBindingOptions extends FirstPersonControlsOptions {
  /**
   * An element to listen on. The control then reads W A S D and a left-button drag itself, and
   * `update(deltaSeconds)` once per frame applies them. Same as calling `connect(element)`.
   */
  readonly element?: ControlsElementLike;
}

/**
 * First-person navigation delegated to `@aura3d/input`.
 *
 * `look()` accepts angular deltas for compatibility; `applyInput()` accepts
 * raw input snapshots and uses the configured input-engine look speed.
 */
export class FirstPersonControls extends FlyControls {
  private walkDelegate: InputFirstPersonControls | undefined;
  private viewport: { width: number; height: number } | undefined;
  private readonly height = { enabled: false, coef: 1, min: 0, max: 1 };

  constructor(camera?: FlyCameraLike, options: FirstPersonControlsBindingOptions = {}) {
    super(camera, {
      movementSpeed: options.moveSpeed,
      lookSpeed: options.lookSpeed
    });
    // Only this class's own delegate takes the walk options; a subclass installs its own.
    if (new.target === FirstPersonControls) {
      // The height bonus is added here, where the speed in world units is known.
      this.walkDelegate = new InputFirstPersonControls(this.controlledCamera, { ...options, moveSpeed: 1, heightSpeed: false });
      this.replaceDelegate(this.walkDelegate, options.lookSpeed ?? 0.002);
      this.height.enabled = options.heightSpeed ?? false;
      this.height.coef = options.heightCoef ?? 1;
      this.height.min = options.heightMin ?? 0;
      this.height.max = options.heightMax ?? 1;
      // A subclass gives `element` its own meaning (the pointer-lock target), so only this class binds to it.
      if (options.element) this.connect(options.element);
    } else {
      this.replaceDelegate(
        new InputFirstPersonControls(this.controlledCamera, {
          ...options,
          moveSpeed: 1
        }),
        options.lookSpeed ?? 0.002
      );
    }
  }

  get activeLook(): boolean { return this.walkDelegate?.activeLook ?? true; }
  set activeLook(value: boolean) { if (this.walkDelegate) this.walkDelegate.activeLook = value; }

  get mouseDragOn(): boolean {
    if (this.isDisposed || !this.enabled) return false;
    return this.domElement ? this.isBoundButtonDown(0) : this.walkDelegate?.mouseDragOn ?? false;
  }

  lookAt(target: Vector3Like | number, y?: number, z?: number): void {
    if (this.isDisposed || !this.walkDelegate) return;
    const before = this.state.rotation.clone();
    this.walkDelegate.lookAt(target, y, z);
    this.syncState();
    const { x, y: nextY, z: nextZ } = this.state.rotation;
    if (x !== before.x || nextY !== before.y || nextZ !== before.z) this.reportChange();
  }

  handleResize(): void {
    if (!this.domElement) return;
    const { width, height } = super.pointerRect(this.domElement);
    this.viewport = width > 0 && height > 0 ? { width, height } : undefined;
  }

  protected override onConnect(element: ControlsElementLike): void {
    super.onConnect(element);
    this.handleResize();
  }

  protected override onDisconnect(element: ControlsElementLike): void {
    this.viewport = undefined;
    this.walkDelegate?.clearDrag();
    super.onDisconnect(element);
  }

  protected override pointerRect(element: ControlsElementLike): { left: number; top: number; width: number; height: number } {
    return { ...super.pointerRect(element), ...this.viewport };
  }

  protected override makePointerSurface(element: ControlsElementLike): ReturnType<FlyControls["makePointerSurface"]> {
    const surface = super.makePointerSurface(element);
    const canvas = element as ControlsElementLike & { width?: number; height?: number };
    return Object.assign(surface, { width: canvas.width, height: canvas.height });
  }

  /**
   * Let vertical pointer movement tilt the view. Default `true`.
   *
   * @example
   * import { FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const walk: FirstPersonControls;
   * walk.lookVertical = false; // turn left and right only
   */
  get lookVertical(): boolean { return this.walkDelegate?.lookVertical ?? true; }
  set lookVertical(value: boolean) { if (this.walkDelegate) this.walkDelegate.lookVertical = value; }

  /**
   * Keep the tilt between `verticalMin` and `verticalMax`. Default `false`.
   *
   * @example
   * import { FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const walk: FirstPersonControls;
   * walk.constrainVertical = true;
   * walk.verticalMin = Math.PI / 3;      // at most 30 degrees above the horizon
   * walk.verticalMax = Math.PI * 2 / 3;  // at most 30 degrees below it
   */
  get constrainVertical(): boolean { return this.walkDelegate?.constrainVertical ?? false; }
  set constrainVertical(value: boolean) { if (this.walkDelegate) this.walkDelegate.constrainVertical = value; }

  /**
   * Smallest angle from straight up, in radians, while `constrainVertical` is on. Default 0.
   *
   * @example
   * import { FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const walk: FirstPersonControls;
   * walk.verticalMin = Math.PI / 4;
   */
  get verticalMin(): number { return this.walkDelegate?.verticalMin ?? 0; }
  set verticalMin(value: number) { if (this.walkDelegate) this.walkDelegate.verticalMin = value; }

  /**
   * Largest angle from straight up, in radians, while `constrainVertical` is on. Default `Math.PI`.
   *
   * @example
   * import { FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const walk: FirstPersonControls;
   * walk.verticalMax = Math.PI * 0.75;
   */
  get verticalMax(): number { return this.walkDelegate?.verticalMax ?? Math.PI; }
  set verticalMax(value: number) { if (this.walkDelegate) this.walkDelegate.verticalMax = value; }

  /**
   * Move faster the higher the camera is: `heightCoef` extra units per second for each unit of
   * height between `heightMin` and `heightMax`, added to `movementSpeed`. Default `false`.
   *
   * @example
   * import { FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const walk: FirstPersonControls;
   * walk.heightSpeed = true;
   * walk.heightCoef = 0.5;
   * walk.heightMin = 0;
   * walk.heightMax = 20;
   */
  get heightSpeed(): boolean { return this.height.enabled; }
  set heightSpeed(value: boolean) { if (this.walkDelegate) this.height.enabled = value; }

  /**
   * Extra speed per unit of height while `heightSpeed` is on. Default 1.
   *
   * @example
   * import { FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const walk: FirstPersonControls;
   * walk.heightCoef = 0.5;
   */
  get heightCoef(): number { return this.height.coef; }
  set heightCoef(value: number) { if (this.walkDelegate) this.height.coef = value; }

  /**
   * Height at which the height bonus starts. Default 0.
   *
   * @example
   * import { FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const walk: FirstPersonControls;
   * walk.heightMin = 2;
   */
  get heightMin(): number { return this.height.min; }
  set heightMin(value: number) { if (this.walkDelegate) this.height.min = value; }

  /**
   * Height at which the height bonus stops growing. Default 1.
   *
   * @example
   * import { FirstPersonControls } from "@aura3d/engine/controls";
   *
   * declare const walk: FirstPersonControls;
   * walk.heightMax = 20;
   */
  get heightMax(): number { return this.height.max; }
  set heightMax(value: number) { if (this.walkDelegate) this.height.max = value; }

  override applyInput(snapshot: InputSnapshot, deltaSeconds: number): void {
    if (!this.walkDelegate || !this.height.enabled) {
      super.applyInput(snapshot, deltaSeconds);
      return;
    }
    const { coef, min, max } = this.height;
    const height = Math.min(Math.max(this.controlledCamera.position.y, min), Math.max(min, max));
    this.updateDelegate(snapshot, deltaSeconds * (this.movementSpeed + (height - min) * coef));
  }

  look(deltaX: number, deltaY: number): void {
    if (!this.walkDelegate) {
      this.lookByRadians(deltaX, deltaY, 0);
      return;
    }
    if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) throw new RangeError("FirstPersonControls look deltas must be finite.");
    if (this.isDisposed || !this.enabled || (deltaX === 0 && deltaY === 0)) return;
    this.walkDelegate.lookByRadians(deltaX, deltaY);
    this.syncState();
  }
}
