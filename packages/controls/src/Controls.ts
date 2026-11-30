import type { PointerCaptureTargetLike, TouchActionTargetLike } from "@aura3d/input";

/**
 * The part of a DOM element a control needs: listeners, and optionally pointer capture, a style
 * for `touch-action`, a bounding rectangle and the owning window. Any `HTMLElement` fits.
 *
 * @example
 * import { type ControlsElementLike } from "@aura3d/engine/controls";
 *
 * const element: ControlsElementLike = document.querySelector("canvas")!;
 */
export interface ControlsElementLike extends PointerCaptureTargetLike, TouchActionTargetLike {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  addEventListener(type: string, listener: (event: any) => void, options?: unknown): void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  removeEventListener(type: string, listener: (event: any) => void, options?: unknown): void;
  getBoundingClientRect?(): { readonly left: number; readonly top: number; readonly width: number; readonly height: number };
  readonly ownerDocument?: { readonly defaultView?: ControlsElementLike | null } | null;
}

/**
 * An event a control dispatches. `target` is the control.
 *
 * @example
 * import { type ControlsEvent, OrbitControls } from "@aura3d/engine/controls";
 *
 * declare const controls: OrbitControls;
 * controls.addEventListener("change", (event: ControlsEvent) => console.log(event.type));
 */
export interface ControlsEvent<TType extends string = string> {
  readonly type: TType;
  readonly target: unknown;
}

/**
 * Base class for controls that turn user input into changes of an object, usually a camera.
 * It holds the controlled `object`, the DOM element the control listens on, an `enabled` switch,
 * `connect` / `disconnect` / `dispose`, and typed events. Subclasses implement `onConnect` and
 * `onDisconnect` to add and remove their listeners.
 *
 * @example
 * import { Controls, type ControlsElementLike } from "@aura3d/engine/controls";
 *
 * class SpinControls extends Controls<{ rotationY: number }, "change"> {
 *   private readonly onMove = (event: { movementX: number }) => {
 *     if (!this.enabled || !this.object) return;
 *     this.object.rotationY += event.movementX * 0.01;
 *     this.dispatchEvent("change");
 *   };
 *   protected onConnect(element: ControlsElementLike): void { element.addEventListener("pointermove", this.onMove); }
 *   protected onDisconnect(element: ControlsElementLike): void { element.removeEventListener("pointermove", this.onMove); }
 * }
 * const controls = new SpinControls({ rotationY: 0 });
 * controls.connect(document.body);
 */
export abstract class Controls<TObject = unknown, TEvent extends string = string> {
  /**
   * The object this control changes.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * const camera = controls.object;
   */
  object: TObject | undefined;
  /**
   * The element this control listens on, or `null` while disconnected.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * const canvas = document.querySelector("canvas")!;
   * if (controls.domElement === null) controls.connect(canvas);
   */
  domElement: ControlsElementLike | null = null;
  private enabledFlag = true;
  private readonly eventListeners = new Map<string, Set<(event: ControlsEvent<TEvent>) => void>>();

  /** Stores the controlled object. Call `connect(element)` to start listening. */
  constructor(object?: TObject) {
    this.object = object;
  }

  /**
   * When `false` the control ignores input. Listeners stay attached.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.enabled = false;
   */
  get enabled(): boolean {
    return this.enabledFlag;
  }

  set enabled(value: boolean) {
    this.enabledFlag = value;
  }

  /**
   * Starts listening on `element`. Connecting to another element first disconnects the old one.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * const canvas = document.querySelector("canvas")!;
   * controls.connect(canvas);
   */
  connect(element: ControlsElementLike): void {
    if (this.domElement === element) return;
    this.disconnect();
    this.domElement = element;
    this.onConnect(element);
  }

  /**
   * Stops listening. The control can be connected again.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.disconnect();
   */
  disconnect(): void {
    const element = this.domElement;
    if (!element) return;
    this.domElement = null;
    this.onDisconnect(element);
  }

  /**
   * Disconnects and drops every listener added with `addEventListener`.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.dispose();
   */
  dispose(): void {
    this.disconnect();
    this.eventListeners.clear();
  }

  /**
   * Advances time-based behaviour such as damping. The base implementation does nothing.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * controls.update(1 / 60);
   */
  update(_deltaSeconds?: number): boolean | void {
    return false;
  }

  /**
   * Subscribes to an event. Returns a function that removes the listener.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * declare function render(): void;
   * const off = controls.addEventListener("change", () => render());
   */
  addEventListener(type: TEvent, listener: (event: ControlsEvent<TEvent>) => void): () => void {
    let listeners = this.eventListeners.get(type);
    if (!listeners) {
      listeners = new Set();
      this.eventListeners.set(type, listeners);
    }
    listeners.add(listener);
    return () => this.removeEventListener(type, listener);
  }

  /**
   * Removes a listener added with `addEventListener`.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * declare const onChange: () => void;
   * controls.removeEventListener("change", onChange);
   */
  removeEventListener(type: TEvent, listener: (event: ControlsEvent<TEvent>) => void): void {
    this.eventListeners.get(type)?.delete(listener);
  }

  /**
   * True when `listener` is subscribed to `type`.
   *
   * @example
   * import { OrbitControls } from "@aura3d/engine/controls";
   *
   * declare const controls: OrbitControls;
   * declare const onChange: () => void;
   * controls.hasEventListener("change", onChange);
   */
  hasEventListener(type: TEvent, listener: (event: ControlsEvent<TEvent>) => void): boolean {
    return this.eventListeners.get(type)?.has(listener) ?? false;
  }

  /**
   * Calls every listener of `type` with `{ type, target: this }`.
   *
   * @example
   * import { Controls, type ControlsElementLike } from "@aura3d/engine/controls";
   *
   * class TapControls extends Controls<object, "change"> {
   *   private readonly onTap = () => this.dispatchEvent("change");
   *   protected onConnect(element: ControlsElementLike): void { element.addEventListener("pointerdown", this.onTap); }
   *   protected onDisconnect(element: ControlsElementLike): void { element.removeEventListener("pointerdown", this.onTap); }
   * }
   * new TapControls().connect(document.body);
   */
  dispatchEvent(type: TEvent): void {
    const listeners = this.eventListeners.get(type);
    if (!listeners || listeners.size === 0) return;
    const event: ControlsEvent<TEvent> = { type, target: this };
    for (const listener of Array.from(listeners)) listener(event);
  }

  /** Adds the subclass's listeners to `element`. */
  protected abstract onConnect(element: ControlsElementLike): void;
  /** Removes the subclass's listeners from `element`. */
  protected abstract onDisconnect(element: ControlsElementLike): void;
}
