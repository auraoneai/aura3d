import { InputSnapshot, PointerDevice, acquirePointerCapture, acquireTouchAction, releasePointerCaptureLease, releaseTouchAction } from "@aura3d/input";
import {
  OrbitControls as OrbitControlsEngine,
  type OrbitControlsEventType,
  type OrbitControlsOptions,
  type OrbitKeys,
  type OrbitMouseButtons,
  type OrbitPanMode,
  type OrbitTouches
} from "./engine/OrbitControls.js";
import { Controls, type ControlsElementLike } from "./Controls";
import { createDefaultControlState, type ThreeCompatControlState } from "./ControlState";
import type { Vector3Like } from "./NativeControlTypes";

export type { OrbitControlsOptions };
export type { OrbitControlsEventType, OrbitKeyModifiers, OrbitKeys, OrbitMouseButtons, OrbitPanMode, OrbitPointerAction, OrbitTouches } from "./engine/OrbitControls.js";

/**
 * Orbit options plus the element to listen on. With `element` the controls bind pointer, wheel,
 * touch and context-menu listeners themselves; without it, drive them with `applyInput`.
 *
 * @example
 * import { type OrbitCameraLike, OrbitControls } from "@aura3d/engine/controls";
 *
 * declare const camera: OrbitCameraLike;
 * const canvas = document.querySelector("canvas")!;
 * const controls = new OrbitControls(camera, { element: canvas, enableDamping: true, autoRotate: true });
 */
export interface OrbitControlsBindingOptions extends OrbitControlsOptions {
  /** The element to listen on, usually the canvas. Same as calling `connect(element)` afterwards. */
  readonly element?: ControlsElementLike;
}

/** The tunable values shared by the attached engine and the detached bookkeeping mode. */
interface OrbitTuning {
  autoRotate: boolean;
  autoRotateSpeed: number;
  minAzimuthAngle: number;
  maxAzimuthAngle: number;
  minPolar: number;
  maxPolar: number;
  minDistance: number;
  maxDistance: number;
  minZoom: number;
  maxZoom: number;
  rotateSpeed: number;
  zoomSpeed: number;
  panSpeed: number;
  keyPanSpeed: number;
  keyRotateSpeed: number;
  panMode: OrbitPanMode;
  minTargetRadius: number;
  maxTargetRadius: number;
  readonly mouseButtons: OrbitMouseButtons;
  readonly touches: OrbitTouches;
  readonly keys: OrbitKeys;
  readonly cursor: Vector3Like;
}

type DomPointerEvent = {
  readonly clientX: number; readonly clientY: number; readonly button?: number; readonly buttons?: number;
  readonly pointerId?: number; readonly pointerType?: string; readonly timeStamp?: number;
  readonly shiftKey?: boolean; readonly ctrlKey?: boolean; readonly metaKey?: boolean;
  preventDefault?(): void;
};
type DomWheelEvent = DomPointerEvent & { readonly deltaX: number; readonly deltaY: number; readonly deltaMode?: number };
type DomKeyEvent = { readonly code: string; readonly shiftKey?: boolean; readonly ctrlKey?: boolean; readonly metaKey?: boolean; preventDefault?(): void };

export interface OrbitCameraLike {
  position: Vector3Like;
  up?: Vector3Like;
  readonly fov?: number;
  readonly aspect?: number;
  readonly isOrthographicCamera?: boolean;
  readonly left?: number;
  readonly right?: number;
  readonly top?: number;
  readonly bottom?: number;
  zoom?: number;
  updateProjectionMatrix?(): void;
  lookAt?(target: Vector3Like): void;
}

/**
 * Three.js-compatible orbit controls.
 *
 * Two modes:
 *
 * - Camera-attached (`new OrbitControls(camera, options)`): all motion is
 *   delegated to the `@aura3d/input` orbit implementation, which owns the real
 *   spherical camera math, distance/polar clamping, and `saveState`/`reset`.
 *   `state` mirrors the camera the engine produced. This is the supported path.
 * - Detached (`new OrbitControls()`): there is no camera to drive, so
 *   `rotate`/`pan`/`dolly` only accumulate bookkeeping numbers on `state`.
 *   Those numbers are not a camera pose and carry no parity claim. This mode
 *   exists so `TrackballControls` and existing detached callers keep working;
 *   new code should attach a camera.
 */
export class OrbitControls extends Controls<OrbitCameraLike, OrbitControlsEventType> {
  readonly state: ThreeCompatControlState = createDefaultControlState();
  enablePan = true;
  enableZoom = true;
  enableRotate = true;
  enableDamping = false;
  dampingFactor = 0.05;
  zoomToCursor = false;
  /**
   * Pixels of pan per key press (`handleKeyDown`, `listenToKeyEvents`).
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.keyPanSpeed = 20;
   */
  keyPanSpeed = 7;

  private readonly engine: OrbitControlsEngine | undefined;
  private attachedCamera: OrbitCameraLike | undefined;
  private disposed = false;
  private readonly detachedTuning: OrbitTuning = {
    autoRotate: false, autoRotateSpeed: 2, minAzimuthAngle: -Infinity, maxAzimuthAngle: Infinity,
    minPolar: 0.001, maxPolar: Math.PI * 0.37, minDistance: 0.1, maxDistance: 1_000, minZoom: 1e-6, maxZoom: 1e6,
    rotateSpeed: 0.005, zoomSpeed: 1, panSpeed: 0.002, keyPanSpeed: 7, keyRotateSpeed: 1, panMode: "world-xy",
    minTargetRadius: 0, maxTargetRadius: Infinity,
    mouseButtons: { left: "rotate", middle: "pan", right: "pan" },
    touches: { one: "rotate", two: "dolly-pan" },
    keys: { left: "ArrowLeft", up: "ArrowUp", right: "ArrowRight", bottom: "ArrowDown" },
    cursor: { x: 0, y: 0, z: 0 }
  };
  private readonly pointerDevice = new PointerDevice();
  private readonly heldModifiers = new Set<string>();
  private readonly capturedPointers = new Set<number>();
  private pointerSurface: { getBoundingClientRect(): { left: number; top: number; width: number; height: number } } | undefined;
  private gestureActive = false;
  private inputAdvancesTime = true;
  private touchActionHeld = false;
  private blurTarget: ControlsElementLike | null = null;
  private keyTarget: ControlsElementLike | null = null;
  private cursorMode: "auto" | "grab" = "auto";

  /**
   * `"grab"` shows a grab cursor over the bound element and a grabbing cursor during a drag.
   * `"auto"` (the default) leaves the cursor alone.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.cursorStyle = "grab";
   */
  get cursorStyle(): "auto" | "grab" {
    return this.cursorMode;
  }

  set cursorStyle(value: "auto" | "grab") {
    if (value === this.cursorMode) return;
    this.cursorMode = value;
    this.showCursor(value === "grab" ? "grab" : "auto");
  }

  private showCursor(cursor: string): void {
    const style = this.domElement?.style as { cursor?: string } | null | undefined;
    if (style && style.cursor !== cursor) style.cursor = cursor;
  }

  constructor(camera?: OrbitCameraLike, options: OrbitControlsBindingOptions = {}, trackball = false) {
    super(camera);
    if (!camera) return;
    const { element, ...engineOptions } = options;
    this.engine = new OrbitControlsEngine(camera, {
      ...engineOptions,
      // Bound to an element, cursor zoom and screen-space panning use its CSS-pixel rectangle.
      viewport: engineOptions.viewport ?? (() => this.elementViewport())
    }, trackball);
    for (const type of ["change", "start", "end"] as const) {
      this.engine.addEventListener(type, () => this.dispatchEvent(type));
    }
    this.state.enabled = this.engine.enabled;
    this.enablePan = this.engine.enablePan;
    this.enableZoom = this.engine.enableZoom;
    this.enableRotate = this.engine.enableRotate;
    this.enableDamping = this.engine.enableDamping;
    this.dampingFactor = this.engine.dampingFactor;
    this.zoomToCursor = this.engine.zoomToCursor;
    this.keyPanSpeed = this.engine.keyPanSpeed;
    this.syncState(camera);
    if (element) this.connect(element);
  }

  private get tuning(): OrbitTuning {
    return this.engine ?? this.detachedTuning;
  }

  /**
   * When `false` the controls ignore input and `update` does nothing. Same flag as `state.enabled`.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.enabled = false;
   */
  override get enabled(): boolean {
    return this.state.enabled;
  }

  override set enabled(value: boolean) {
    this.state.enabled = value;
  }

  /**
   * Orbit around the target while the user is not interacting. Call `update(deltaSeconds)` every frame.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.autoRotate = true;
   * controls.autoRotateSpeed = 4; // one orbit every 15 seconds
   */
  get autoRotate(): boolean { return this.tuning.autoRotate; }
  set autoRotate(value: boolean) { this.tuning.autoRotate = value; }

  /**
   * Auto-rotate rate: 2 is one orbit every 30 seconds, a negative value reverses the direction.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.autoRotateSpeed = -2;
   */
  get autoRotateSpeed(): number { return this.tuning.autoRotateSpeed; }
  set autoRotateSpeed(value: number) { this.tuning.autoRotateSpeed = value; }

  /**
   * Lower horizontal limit in radians, within [-2 PI, 2 PI]. `-Infinity` (default) is no limit.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.minAzimuthAngle = -Math.PI / 4;
   * controls.maxAzimuthAngle = Math.PI / 4;
   */
  get minAzimuthAngle(): number { return this.tuning.minAzimuthAngle; }
  set minAzimuthAngle(value: number) { this.tuning.minAzimuthAngle = value; }

  /**
   * Upper horizontal limit in radians, within [-2 PI, 2 PI]. `Infinity` (default) is no limit.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.maxAzimuthAngle = Math.PI / 2;
   */
  get maxAzimuthAngle(): number { return this.tuning.maxAzimuthAngle; }
  set maxAzimuthAngle(value: number) { this.tuning.maxAzimuthAngle = value; }

  /**
   * Smallest polar angle in radians, measured from straight above the target.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.minPolarAngle = Math.PI / 6;
   */
  get minPolarAngle(): number { return this.tuning.minPolar; }
  set minPolarAngle(value: number) { this.tuning.minPolar = value; }

  /**
   * Largest polar angle in radians. `Math.PI / 2` stops at the horizon.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.maxPolarAngle = Math.PI / 2;
   */
  get maxPolarAngle(): number { return this.tuning.maxPolar; }
  set maxPolarAngle(value: number) { this.tuning.maxPolar = value; }

  /**
   * Closest the camera may come to the target (perspective cameras).
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.minDistance = 2;
   */
  get minDistance(): number { return this.tuning.minDistance; }
  set minDistance(value: number) { this.tuning.minDistance = value; }

  /**
   * Farthest the camera may be from the target (perspective cameras).
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.maxDistance = 40;
   */
  get maxDistance(): number { return this.tuning.maxDistance; }
  set maxDistance(value: number) { this.tuning.maxDistance = value; }

  /**
   * Smallest zoom of an orthographic camera.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.minZoom = 0.5;
   */
  get minZoom(): number { return this.tuning.minZoom; }
  set minZoom(value: number) { this.tuning.minZoom = value; }

  /**
   * Largest zoom of an orthographic camera.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.maxZoom = 8;
   */
  get maxZoom(): number { return this.tuning.maxZoom; }
  set maxZoom(value: number) { this.tuning.maxZoom = value; }

  /**
   * Radians of rotation per pixel of drag.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.rotateSpeed = 0.01;
   */
  get rotateSpeed(): number { return this.tuning.rotateSpeed; }
  set rotateSpeed(value: number) { this.tuning.rotateSpeed = value; }

  /**
   * Wheel and pinch sensitivity.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.zoomSpeed = 2;
   */
  get zoomSpeed(): number { return this.tuning.zoomSpeed; }
  set zoomSpeed(value: number) { this.tuning.zoomSpeed = value; }

  /**
   * Pan distance per pixel of drag, as a fraction of the camera distance.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.panSpeed = 0.004;
   */
  get panSpeed(): number { return this.tuning.panSpeed; }
  set panSpeed(value: number) { this.tuning.panSpeed = value; }

  /**
   * Rotation per key press with Ctrl, Meta or Shift held, as a multiple of a one-pixel drag.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.keyRotateSpeed = 10;
   */
  get keyRotateSpeed(): number { return this.tuning.keyRotateSpeed; }
  set keyRotateSpeed(value: number) { this.tuning.keyRotateSpeed = value; }

  /**
   * The plane a pan moves the target in: `"world-xy"`, `"ground"` (XZ) or `"screen"` (the
   * camera's right and up axes).
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.panMode = "screen";
   */
  get panMode(): OrbitPanMode { return this.tuning.panMode; }
  set panMode(value: OrbitPanMode) { this.tuning.panMode = value; }

  /**
   * Smallest distance the target may be from `cursor`.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.minTargetRadius = 1;
   */
  get minTargetRadius(): number { return this.tuning.minTargetRadius; }
  set minTargetRadius(value: number) { this.tuning.minTargetRadius = value; }

  /**
   * Largest distance the target may be from `cursor`, so a pan cannot lose the scene.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.maxTargetRadius = 10;
   */
  get maxTargetRadius(): number { return this.tuning.maxTargetRadius; }
  set maxTargetRadius(value: number) { this.tuning.maxTargetRadius = value; }

  /**
   * What each mouse button does. Assign a field to remap a button; `null` turns it off.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.mouseButtons.left = "pan";
   * controls.mouseButtons.right = "rotate";
   */
  get mouseButtons(): OrbitMouseButtons { return this.tuning.mouseButtons; }

  /**
   * What one and two fingers do.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.touches.one = "pan";
   * controls.touches.two = "dolly-rotate";
   */
  get touches(): OrbitTouches { return this.tuning.touches; }

  /**
   * Key codes for the four pan directions, used by `listenToKeyEvents` and `handleKeyDown`.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * Object.assign(controls.keys, { left: "KeyA", up: "KeyW", right: "KeyD", bottom: "KeyS" });
   */
  get keys(): OrbitKeys { return this.tuning.keys; }

  /**
   * The point the camera orbits. Mutate it, then call `update()` to move the camera.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.target.y = 1.2;
   * controls.update();
   */
  get target(): Vector3Like { return this.engine?.target ?? this.state.target; }

  /**
   * Centre of the sphere that `minTargetRadius` and `maxTargetRadius` keep the target inside.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.cursor.x = 2;
   */
  get cursor(): Vector3Like { return this.tuning.cursor; }

  /**
   * The target `reset()` returns to: as constructed, or as of the last `saveState()`.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.saveState();
   * controls.target0; // a copy of the saved target
   */
  get target0(): Vector3Like { return this.engine?.getSavedState().target ?? { x: 0, y: 0, z: 0 }; }

  /**
   * The camera position `reset()` returns to.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * const home = controls.position0;
   */
  get position0(): Vector3Like { return this.engine?.getSavedState().position ?? { x: 0, y: 0, z: 5 }; }

  /**
   * The orthographic zoom `reset()` returns to.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * const zoom = controls.zoom0;
   */
  get zoom0(): number { return this.engine?.getSavedState().zoom ?? 1; }

  /**
   * The direction that counts as up for the orbit (default +Y). Set it with the `up` option or
   * assign it later: three fixes the orbit frame from `camera.up` at construction, so a scene
   * whose up axis changes needs new controls there; here the orbit re-frames in place, keeping
   * the camera where it is and `reset()` returning to the same view. A zero or non-finite
   * vector is ignored.
   *
   * @example
   * import { type OrbitCameraLike, OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const camera: OrbitCameraLike;
   * const controls = new OrbitControls(camera, { up: { x: 0, y: 0, z: 1 } }); // a Z-up scene
   * controls.up; // { x: 0, y: 0, z: 1 }
   * controls.up = { x: 0, y: 1, z: 0 }; // back to a Y-up orbit
   */
  get up(): Readonly<Vector3Like> { return this.engine?.up ?? { x: 0, y: 1, z: 0 }; }
  set up(value: Vector3Like) {
    this.refreshUp(value);
  }

  /** Re-read an edited camera up vector without discarding angular or pan inertia. */
  refreshUp(value = this.object?.up): boolean {
    if (!value || !this.engine?.setUp(value)) return false;
    this.syncState();
    return true;
  }

  /**
   * Applies one key press: a pan, or a rotation with Ctrl, Meta or Shift held. Returns `true`
   * when the key is one of `keys` and was applied.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.handleKeyDown("ArrowRight");
   * controls.handleKeyDown("ArrowUp", { shift: true });
   */
  handleKeyDown(code: string, modifiers: { readonly ctrl?: boolean; readonly meta?: boolean; readonly shift?: boolean } = {}): boolean {
    const engine = this.engine;
    if (!engine || this.disposed || !this.state.enabled) return false;
    this.pushFlags(engine);
    const handled = engine.keyDown(code, modifiers);
    this.syncState();
    return handled;
  }

  /**
   * Listens for `keydown` on `element` (usually `window`) and applies the arrow keys in `keys`.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.listenToKeyEvents(window);
   */
  listenToKeyEvents(element: ControlsElementLike): void {
    this.stopListenToKeyEvents();
    if (this.disposed) return;
    this.keyTarget = element;
    element.addEventListener("keydown", this.onKeyDown);
  }

  /**
   * Removes the listener added by `listenToKeyEvents`.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.stopListenToKeyEvents();
   */
  stopListenToKeyEvents(): void {
    this.keyTarget?.removeEventListener("keydown", this.onKeyDown);
    this.keyTarget = null;
  }

  protected override onConnect(element: ControlsElementLike): void {
    this.pointerSurface = {
      getBoundingClientRect: () => element.getBoundingClientRect?.() ?? { left: 0, top: 0, width: 0, height: 0 }
    };
    this.touchActionHeld = acquireTouchAction(element, this);
    element.addEventListener("pointerdown", this.onPointerDown);
    element.addEventListener("pointermove", this.onPointerMove);
    element.addEventListener("pointerup", this.onPointerUp);
    element.addEventListener("pointercancel", this.onPointerCancel);
    element.addEventListener("lostpointercapture", this.onPointerCancel);
    element.addEventListener("wheel", this.onWheel, { passive: false });
    element.addEventListener("contextmenu", this.onContextMenu);
    this.blurTarget = element.ownerDocument?.defaultView ?? null;
    this.blurTarget?.addEventListener("blur", this.onBlur);
    if (this.cursorMode === "grab") this.showCursor("grab");
  }

  protected override onDisconnect(element: ControlsElementLike): void {
    if (this.cursorMode === "grab") {
      const style = element.style as { cursor?: string } | null | undefined;
      if (style) style.cursor = "auto";
    }
    element.removeEventListener("pointerdown", this.onPointerDown);
    element.removeEventListener("pointermove", this.onPointerMove);
    element.removeEventListener("pointerup", this.onPointerUp);
    element.removeEventListener("pointercancel", this.onPointerCancel);
    element.removeEventListener("lostpointercapture", this.onPointerCancel);
    element.removeEventListener("wheel", this.onWheel);
    element.removeEventListener("contextmenu", this.onContextMenu);
    this.blurTarget?.removeEventListener("blur", this.onBlur);
    this.blurTarget = null;
    this.pointerDevice.blur("dispose");
    this.flushPointer();
    for (const id of this.capturedPointers) {
      try { releasePointerCaptureLease(element, id, this, true); } catch { /* The browser already released it. */ }
    }
    this.capturedPointers.clear();
    if (this.touchActionHeld) releaseTouchAction(element, this);
    this.touchActionHeld = false;
    this.pointerSurface = undefined;
  }

  private elementViewport(): { x: number; y: number; width: number; height: number } | undefined {
    const rect = this.domElement?.getBoundingClientRect?.();
    // Pointer coordinates are relative to the element, so its rectangle starts at the origin.
    return rect && rect.width > 0 && rect.height > 0 ? { x: 0, y: 0, width: rect.width, height: rect.height } : undefined;
  }

  private readModifiers(event: { readonly shiftKey?: boolean; readonly ctrlKey?: boolean; readonly metaKey?: boolean }): void {
    this.heldModifiers.clear();
    if (event.shiftKey) this.heldModifiers.add("ShiftLeft");
    if (event.ctrlKey) this.heldModifiers.add("ControlLeft");
    if (event.metaKey) this.heldModifiers.add("MetaLeft");
  }

  private pointerSnapshot(): InputSnapshot {
    return new InputSnapshot({ keys: this.heldModifiers, ...this.pointerDevice.snapshotData() });
  }

  /** Applies the input gathered since the last flush. Hover moves are dropped. */
  private flushPointer(): void {
    const snapshot = this.pointerSnapshot();
    const down = snapshot.pointer.touches.length > 0 || [...snapshot.pointer.buttons.values()].some(button => button.down);
    const wheel = snapshot.pointer.wheelY !== 0;
    if (down || wheel || this.gestureActive) {
      this.inputAdvancesTime = false;
      try {
        // With damping the event only queues the motion and the per-frame update() spends it, so
        // the result does not depend on how many pointer events arrive per frame.
        this.applyInput(snapshot, this.enableDamping ? 1e-9 : 1 / 60);
      } finally {
        this.inputAdvancesTime = true;
      }
    }
    this.gestureActive = down;
    if (this.cursorMode === "grab") this.showCursor(down ? "grabbing" : "grab");
    this.pointerDevice.endFrame();
  }

  private readonly onPointerDown = (event: DomPointerEvent): void => {
    if (this.disposed || !this.state.enabled) return;
    this.pointerDevice.down(event, this.pointerSurface);
    const element = this.domElement;
    if (element && event.pointerId !== undefined && !this.capturedPointers.has(event.pointerId)) {
      try {
        acquirePointerCapture(element, event.pointerId, this);
        this.capturedPointers.add(event.pointerId);
      } catch { /* Synthetic or already inactive pointers cannot be captured. */ }
    }
    this.readModifiers(event);
    this.flushPointer();
  };

  private readonly onPointerMove = (event: DomPointerEvent): void => {
    if (this.disposed || !this.state.enabled) return;
    this.pointerDevice.move(event, this.pointerSurface);
    this.readModifiers(event);
    this.flushPointer();
  };

  private readonly onPointerUp = (event: DomPointerEvent): void => {
    if (this.disposed) return;
    this.pointerDevice.up(event, this.pointerSurface);
    this.releaseCapture(event.pointerId);
    this.readModifiers(event);
    this.flushPointer();
  };

  private readonly onPointerCancel = (event: DomPointerEvent): void => {
    if (this.disposed) return;
    this.pointerDevice.cancel(event, "pointercancel", this.pointerSurface);
    this.releaseCapture(event.pointerId);
    this.flushPointer();
  };

  private readonly onWheel = (event: DomWheelEvent): void => {
    if (this.disposed || !this.state.enabled || !this.enableZoom) return;
    event.preventDefault?.();
    // Line and page wheel modes report a few units per notch; bring them to pixels.
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
    this.pointerDevice.wheel({ clientX: event.clientX, clientY: event.clientY, deltaX: event.deltaX * scale, deltaY: event.deltaY * scale, timeStamp: event.timeStamp }, this.pointerSurface);
    this.readModifiers(event);
    this.flushPointer();
  };

  private readonly onContextMenu = (event: { preventDefault?(): void }): void => {
    if (this.disposed || !this.state.enabled) return;
    event.preventDefault?.();
  };

  private readonly onBlur = (): void => {
    this.pointerDevice.blur("blur");
    this.heldModifiers.clear();
    this.flushPointer();
  };

  private readonly onKeyDown = (event: DomKeyEvent): void => {
    if (this.handleKeyDown(event.code, { ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey })) event.preventDefault?.();
  };

  private releaseCapture(pointerId: number | undefined): void {
    const element = this.domElement;
    if (!element || pointerId === undefined || !this.capturedPointers.delete(pointerId)) return;
    try { releasePointerCaptureLease(element, pointerId, this, true); } catch { /* The browser already released it. */ }
  }

  /** True when a camera is attached and motion is delegated to the real engine. */
  get isCameraAttached(): boolean {
    return this.engine !== undefined && !this.disposed;
  }

  /** True after `dispose()`; every mutator is a no-op past this point. */
  get isDisposed(): boolean {
    return this.disposed;
  }

  /**
   * Drive the controls from an input snapshot. Camera-attached only; a detached
   * instance has no camera to move and ignores the snapshot.
   *
   * Supply frame delta seconds here, or call update(deltaSeconds) on frames
   * without new input. Do not call both for the same elapsed interval.
   */
  applyInput(snapshot: InputSnapshot, deltaSeconds = 1 / 60): void {
    const engine = this.engine;
    if (!engine || this.disposed || !this.state.enabled) return;
    this.pushFlags(engine);
    engine.update(snapshot, deltaSeconds, this.inputAdvancesTime);
    this.syncState();
  }

  /** Tick residual camera motion when no fresh input snapshot is available. */
  override update(deltaSeconds = 1 / 60): boolean {
    const before = [this.state.position.x, this.state.position.y, this.state.position.z];
    // Bound to an element, a button held without moving still counts as an ongoing gesture.
    this.applyInput(this.domElement ? this.pointerSnapshot() : new InputSnapshot(), deltaSeconds);
    return before.some((value, i) => value !== [this.state.position.x, this.state.position.y, this.state.position.z][i]);
  }

  rotate(deltaX: number, deltaY: number): void {
    if (this.disposed || !this.enableRotate) return;
    if (this.engine) {
      this.pushFlags(this.engine);
      this.engine.rotateBy(deltaX, deltaY);
      this.syncState();
      return;
    }
    this.state.rotation.x += deltaY;
    this.state.rotation.y += deltaX;
  }

  protected rollAttached(angle: number): void {
    if (!this.engine || this.disposed || !this.state.enabled) return;
    this.pushFlags(this.engine);
    this.engine.rollBy(angle);
    this.syncState();
  }

  pan(deltaX: number, deltaY: number): void {
    if (this.disposed || !this.enablePan) return;
    if (this.engine) {
      this.pushFlags(this.engine);
      this.engine.panBy(deltaX, deltaY);
      this.syncState();
      return;
    }
    this.state.target.x += deltaX;
    this.state.target.y += deltaY;
  }

  dolly(scale: number): void {
    if (this.disposed || !this.enableZoom || !Number.isFinite(scale) || scale <= 0 || scale === 1) return;
    if (this.engine) {
      this.pushFlags(this.engine);
      this.engine.dollyBy(Math.log(scale) / -Math.log(0.95) * 100);
      this.syncState();
      return;
    }
    this.state.position.z *= scale;
  }

  /** Camera-attached only; returns 0 when detached. */
  getAzimuthalAngle(): number {
    return this.engine?.getAzimuthalAngle() ?? 0;
  }

  /** Camera-attached only; returns 0 when detached. */
  getPolarAngle(): number {
    return this.engine?.getPolarAngle() ?? 0;
  }

  /** Camera-attached only; returns 0 when detached. */
  getDistance(): number {
    return this.engine?.getDistance() ?? 0;
  }

  /** Camera-attached only; no-op when detached. */
  saveState(): void {
    if (this.disposed) return;
    this.engine?.saveState();
  }

  /** Camera-attached only; no-op when detached. */
  reset(): void {
    if (!this.engine || this.disposed) return;
    this.engine.reset();
    this.syncState();
  }

  /**
   * F1-standard disposal: disables the instance, detaches the camera so no
   * further mutation is possible, and delegates to the input engine (which
   * owns zero DOM listeners — input arrives via snapshots — so nothing can
   * leak). Idempotent.
   */
  override dispose(): void {
    if (this.disposed) return;
    this.stopListenToKeyEvents();
    super.dispose();
    this.disposed = true;
    this.state.enabled = false;
    this.attachedCamera = undefined;
    this.engine?.dispose();
  }

  /**
   * Move the orbit target on the XZ ground plane. Camera-attached instances
   * move the engine target (and therefore the camera); detached instances only
   * update `state.target` bookkeeping.
   */
  protected truckTarget(deltaX: number, deltaZ: number): void {
    if (this.disposed || !this.state.enabled || !Number.isFinite(deltaX) || !Number.isFinite(deltaZ)) return;
    const engine = this.engine;
    if (!engine) {
      this.state.target.x += deltaX;
      this.state.target.z += deltaZ;
      return;
    }
    engine.truck(deltaX, deltaZ);
    this.syncState();
  }

  private pushFlags(engine: OrbitControlsEngine): void {
    engine.enabled = this.state.enabled;
    engine.enableDamping = this.enableDamping;
    engine.dampingFactor = this.dampingFactor;
    engine.zoomToCursor = this.zoomToCursor;
    engine.enablePan = this.enablePan;
    engine.enableZoom = this.enableZoom;
    engine.enableRotate = this.enableRotate;
    engine.keyPanSpeed = this.keyPanSpeed;
  }

  private syncState(camera?: OrbitCameraLike): void {
    const engine = this.engine;
    if (!engine) return;
    const source = camera ?? this.attachedCamera;
    if (source) {
      this.state.position.set(source.position.x, source.position.y, source.position.z);
    }
    this.state.target.set(engine.target.x, engine.target.y, engine.target.z);
    const rotation = engine.trackballRotation;
    if (rotation) this.state.rotation.copy(rotation);
    else this.state.rotation.set(engine.getPolarAngle(), engine.getAzimuthalAngle(), this.state.rotation.z);
    this.attachedCamera = source;
  }
}
