// View orientation gizmo (three.js r187 parity: examples/jsm/helpers/ViewHelper.js).
//
// A small widget in a corner of the canvas that shows where the world axes point from the current
// camera, and turns the camera to look along an axis when that axis is clicked. three.js draws its
// ViewHelper with a second WebGL viewport inside the same canvas; this one is a 2D canvas element laid
// over the corner, so it works the same on the WebGL2 and WebGPU backends and costs no draw call. The
// consequence is that it is not part of a frame captured from the 3D canvas.
//
// The pose math and the snap animation live in `createViewGizmoController`, which needs no DOM.

import type { AuraCameraPose } from "../../contracts/camera.js";
import { subscribeFrameCollected } from "../../contracts/liveLines.js";
import type { AuraApp, AuraColor, AuraVec3 } from "./types.js";
import { workerHelperBridge } from "./workerHelpers.js";

/** One end of a world axis. */
export type AuraViewGizmoAxis = "+x" | "-x" | "+y" | "-y" | "+z" | "-z";

const AXES: readonly { readonly axis: AuraViewGizmoAxis; readonly direction: AuraVec3 }[] = [
  { axis: "+x", direction: [1, 0, 0] }, { axis: "-x", direction: [-1, 0, 0] },
  { axis: "+y", direction: [0, 1, 0] }, { axis: "-y", direction: [0, -1, 0] },
  { axis: "+z", direction: [0, 0, 1] }, { axis: "-z", direction: [0, 0, -1] }
];

/**
 * Where one axis end is drawn inside the gizmo, in CSS pixels from the gizmo's top-left corner.
 *
 * @example
 * import { createAuraApp, helpers, primitives, scene } from "@aura3d/engine";
 * import type { AuraViewGizmoPoint } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box()) });
 * const points: readonly AuraViewGizmoPoint[] = helpers.viewGizmoController(app).axes(128);
 * const nearest = points[points.length - 1]!; // the axis end that points most towards the camera
 */
export interface AuraViewGizmoPoint {
  readonly axis: AuraViewGizmoAxis;
  readonly x: number;
  readonly y: number;
  /** -1 (pointing away from the camera) to 1 (pointing at the camera). Points are sorted far to near. */
  readonly depth: number;
  /** Radius of the axis disc in CSS pixels. */
  readonly radius: number;
}

type GizmoPose = Pick<AuraCameraPose, "position" | "target"> & Partial<Pick<AuraCameraPose, "up" | "roll">>;

const sub = (a: AuraVec3, b: AuraVec3): AuraVec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: AuraVec3, b: AuraVec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: AuraVec3, b: AuraVec3): AuraVec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: AuraVec3, fallback: AuraVec3): AuraVec3 => {
  const length = Math.hypot(a[0], a[1], a[2]);
  return Number.isFinite(length) && length > 1e-9 ? [a[0] / length, a[1] / length, a[2] / length] : fallback;
};

/** Camera basis (right, up, forward) of a pose, with roll applied. */
function basisOf(pose: GizmoPose): { readonly right: AuraVec3; readonly up: AuraVec3; readonly forward: AuraVec3 } {
  const forward = unit(sub(pose.target, pose.position), [0, 0, -1]);
  const hint = pose.up ?? [0, 1, 0];
  let right = unit(cross(forward, hint), [0, 0, 0]);
  // Looking straight along the up vector: any horizontal axis will do.
  if (right[0] === 0 && right[1] === 0 && right[2] === 0) right = unit(cross(forward, Math.abs(forward[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]), [1, 0, 0]);
  let up = cross(right, forward);
  const roll = pose.roll ?? 0;
  if (roll !== 0) {
    const c = Math.cos(roll), s = Math.sin(roll);
    const r: AuraVec3 = [right[0] * c + up[0] * s, right[1] * c + up[1] * s, right[2] * c + up[2] * s];
    up = [up[0] * c - right[0] * s, up[1] * c - right[1] * s, up[2] * c - right[2] * s];
    right = r;
  }
  return { right, up, forward };
}

/**
 * @internal Project the six axis ends for a camera pose into a square gizmo of side `size` CSS pixels,
 * sorted far to near (the order to draw in). An axis end that points at the camera sits at the centre.
 * Reached through `helpers.viewGizmoController(app).axes(size)`.
 */
export function projectViewGizmoAxes(pose: GizmoPose, size: number): AuraViewGizmoPoint[] {
  if (!Number.isFinite(size) || size <= 0) throw new RangeError("View gizmo size must be a positive finite number.");
  const { right, up, forward } = basisOf(pose);
  const centre = size / 2;
  const radius = size * 0.11;
  const reach = centre - radius - size * 0.03;
  return AXES.map(({ axis, direction }) => ({
    axis,
    x: centre + dot(direction, right) * reach,
    y: centre - dot(direction, up) * reach,
    depth: -dot(direction, forward),
    radius
  })).sort((a, b) => a.depth - b.depth);
}

/**
 * @internal The camera pose that looks along an axis: the camera moves to that side of `target` at its
 * current distance. Looking down the Y axis uses -Z (from above) or +Z (from below) as the up vector.
 */
export function viewGizmoPose(axis: AuraViewGizmoAxis, pose: GizmoPose, target: AuraVec3 = pose.target): { readonly position: AuraVec3; readonly target: AuraVec3; readonly up: AuraVec3 } {
  const entry = AXES.find((candidate) => candidate.axis === axis);
  if (!entry) throw new RangeError(`Unknown view gizmo axis '${String(axis)}'.`);
  const distance = Math.hypot(...sub(pose.position, target)) || 1;
  const d = entry.direction;
  return {
    position: [target[0] + d[0] * distance, target[1] + d[1] * distance, target[2] + d[2] * distance],
    target: [target[0], target[1], target[2]],
    up: axis === "+y" ? [0, 0, -1] : axis === "-y" ? [0, 0, 1] : [0, 1, 0]
  };
}

/** Rotate `from` towards `to` (unit vectors) by fraction `t` along the great circle. */
function slerpDirection(from: AuraVec3, to: AuraVec3, t: number, pivotHint: AuraVec3): AuraVec3 {
  const cosine = Math.min(1, Math.max(-1, dot(from, to)));
  if (cosine > 1 - 1e-9) return to;
  let axis = cross(from, to);
  // Opposite directions: turn around an axis perpendicular to both (the camera's up when it qualifies).
  if (cosine < -1 + 1e-9) axis = cross(from, Math.abs(dot(from, pivotHint)) < 0.99 ? pivotHint : Math.abs(from[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]);
  const k = unit(axis, [0, 1, 0]);
  const angle = Math.acos(cosine) * t;
  const c = Math.cos(angle), s = Math.sin(angle);
  const kxv = cross(k, from);
  const kv = dot(k, from) * (1 - c);
  return [from[0] * c + kxv[0] * s + k[0] * kv, from[1] * c + kxv[1] * s + k[1] * kv, from[2] * c + kxv[2] * s + k[2] * kv];
}

/**
 * Options of `helpers.viewGizmoController` (and of `helpers.viewGizmo`, which adds the drawing options).
 *
 * @example
 * import type { AuraViewGizmoControllerOptions } from "@aura3d/engine";
 *
 * const options: AuraViewGizmoControllerOptions = { duration: 0.25, target: [0, 1, 0] };
 */
export interface AuraViewGizmoControllerOptions {
  /** Point the camera turns around when an axis is selected. Default: the camera's current target. */
  readonly target?: AuraVec3 | (() => AuraVec3);
  /** Seconds a snap takes. 0 jumps. Default 0.4. */
  readonly duration?: number;
  /**
   * Called when an axis is selected, with the pose the camera will end at. Return `false` to cancel
   * the built-in camera move and apply the pose yourself.
   */
  readonly onSelect?: (axis: AuraViewGizmoAxis, pose: { readonly position: AuraVec3; readonly target: AuraVec3; readonly up: AuraVec3 }) => boolean | void;
}

/**
 * The DOM-free half of the view gizmo: axis projection, hit testing and the camera snap.
 *
 * @example
 * import { createAuraApp, helpers, primitives, scene } from "@aura3d/engine";
 * import type { AuraViewGizmoController } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box()) });
 * const controller: AuraViewGizmoController = helpers.viewGizmoController(app);
 * controller.snapTo("+x"); // the camera turns to look along -X at its target
 */
export interface AuraViewGizmoController {
  /** True while a snap animation is running. */
  readonly animating: boolean;
  readonly disposed: boolean;
  /** The six axis ends for the current camera, in a gizmo of side `size` CSS pixels, far to near. */
  axes(size: number): AuraViewGizmoPoint[];
  /** The axis end under a point (CSS pixels from the gizmo's top-left corner); the nearest to the camera wins. */
  pick(x: number, y: number, size: number): AuraViewGizmoAxis | undefined;
  /** Turn the camera to look along an axis at its target. */
  snapTo(axis: AuraViewGizmoAxis): void;
  dispose(): void;
}

type GizmoApp = Pick<AuraApp, "camera" | "onFrame">;
type AngleRig = { setAngles(yawDeg: number, pitchDeg: number): void; reset?(pose?: AuraCameraPose): void };

/**
 * Create the view gizmo logic for an app without drawing anything: use it to drive a gizmo you draw
 * yourself (in your own UI framework), or to snap the camera to an axis from a keyboard shortcut.
 *
 * A snap keeps the camera's distance to its target. When the active camera rig is an orbit rig
 * (`createOrbitRig`), the snap sets the rig's angle targets, so dragging keeps working afterwards and
 * the rig's own damping and pitch limits apply (a top view stops at the rig's pitch limit, 85 degrees
 * by default). Otherwise the pose is animated with
 * `app.camera.setPose`, and that pose holds until the app sets another one or switches rig.
 *
 * @example
 * import { createAuraApp, helpers, primitives, scene } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box()) });
 * const controller = helpers.viewGizmoController(app, { duration: 0.3 });
 * window.addEventListener("keydown", (event) => {
 *   if (event.key === "7") controller.snapTo("+y"); // top view
 *   if (event.key === "1") controller.snapTo("+z"); // front view
 * });
 */
export function createViewGizmoController(app: GizmoApp, options: AuraViewGizmoControllerOptions = {}, readPose?: () => AuraCameraPose | undefined): AuraViewGizmoController {
  const camera = app.camera;
  if (!camera || typeof camera.presented !== "function") throw new Error("The view gizmo requires app.camera.");
  const duration = options.duration ?? 0.4;
  if (!Number.isFinite(duration) || duration < 0) throw new RangeError("View gizmo duration must be a finite number of seconds, 0 or more.");
  let closed = false;
  let animation: { readonly from: AuraVec3; readonly to: AuraVec3; readonly fromUp: AuraVec3; readonly toUp: AuraVec3; readonly target: AuraVec3; readonly distance: number; t: number } | undefined;
  let stop: (() => void) | undefined;

  const apply = (fraction: number): void => {
    const a = animation!;
    // Smoothstep: starts and ends at rest.
    const e = fraction * fraction * (3 - 2 * fraction);
    const direction = slerpDirection(a.from, a.to, e, a.fromUp);
    const up = unit([a.fromUp[0] + (a.toUp[0] - a.fromUp[0]) * e, a.fromUp[1] + (a.toUp[1] - a.fromUp[1]) * e, a.fromUp[2] + (a.toUp[2] - a.fromUp[2]) * e], a.toUp);
    camera.setPose({
      position: [a.target[0] + direction[0] * a.distance, a.target[1] + direction[1] * a.distance, a.target[2] + direction[2] * a.distance],
      target: a.target,
      up: fraction >= 1 ? a.toUp : up,
      roll: 0
    });
  };
  const finish = (): void => {
    animation = undefined;
    const off = stop;
    stop = undefined;
    off?.();
  };

  return {
    get animating() { return animation !== undefined; },
    get disposed() { return closed; },
    axes(size) {
      return projectViewGizmoAxes(readPose?.() ?? camera.presented(), size);
    },
    pick(x, y, size) {
      const points = projectViewGizmoAxes(readPose?.() ?? camera.presented(), size);
      for (let i = points.length - 1; i >= 0; i -= 1) {
        const point = points[i]!;
        if (Math.hypot(x - point.x, y - point.y) <= point.radius) return point.axis;
      }
      return undefined;
    },
    snapTo(axis) {
      if (closed) throw new Error("The view gizmo has been disposed.");
      const presented = readPose?.() ?? camera.presented();
      const authored = typeof options.target === "function" ? options.target() : options.target;
      const target: AuraVec3 = authored ?? presented.target;
      const goal = viewGizmoPose(axis, presented, target);
      if (options.onSelect?.(axis, goal) === false) return;
      finish();
      const rig = camera.rig as unknown as Partial<AngleRig> | undefined;
      if (authored === undefined && rig && typeof rig.setAngles === "function") {
        // Orbit rig: retarget its angles from the pose on screen, taking the short way round in yaw.
        rig.reset?.(presented);
        const offset = sub(presented.position, target);
        const yawNow = (Math.atan2(offset[0], offset[2]) * 180) / Math.PI;
        const yawGoal = axis === "+x" ? 90 : axis === "-x" ? -90 : axis === "+z" ? 0 : axis === "-z" ? 180 : yawNow;
        const turn = ((yawGoal - yawNow + 540) % 360) - 180;
        rig.setAngles(yawNow + turn, axis === "+y" ? 90 : axis === "-y" ? -90 : 0);
        return;
      }
      const offset = sub(presented.position, target);
      const distance = Math.hypot(...offset) || 1;
      animation = { from: unit(offset, [0, 0, 1]), to: unit(sub(goal.position, target), [0, 0, 1]), fromUp: unit(presented.up ?? [0, 1, 0], [0, 1, 0]), toUp: goal.up, target, distance, t: 0 };
      if (duration === 0) { apply(1); animation = undefined; return; }
      stop = app.onFrame((frame) => {
        if (!animation) return;
        // `t` counts seconds; the tolerance absorbs the rounding of summed frame times.
        animation.t += Math.max(0, frame.dt);
        const fraction = animation.t >= duration - 1e-9 ? 1 : animation.t / duration;
        apply(fraction);
        if (fraction >= 1) finish();
      });
    },
    dispose() {
      if (closed) return;
      closed = true;
      finish();
    }
  };
}

/**
 * Options of `helpers.viewGizmo`.
 *
 * @example
 * import type { AuraViewGizmoOptions } from "@aura3d/engine";
 *
 * const options: AuraViewGizmoOptions = { size: 96, corner: "top-right", margin: 12, colors: { x: "#ff3653", y: "#8adb00", z: "#2c8fff" } };
 */
export interface AuraViewGizmoOptions extends AuraViewGizmoControllerOptions {
  /** Side of the square gizmo in CSS pixels. Default 128, three's ViewHelper size. */
  readonly size?: number;
  /** Corner of the app canvas the gizmo sits in. Default `"bottom-right"`. */
  readonly corner?: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  /** Gap to the canvas edges in CSS pixels. Default 0. */
  readonly margin?: number;
  /** Axis colours. Defaults: x `#ff3653`, y `#8adb00`, z `#2c8fff`. */
  readonly colors?: { readonly x?: AuraColor; readonly y?: AuraColor; readonly z?: AuraColor };
  /** Text on the positive axis ends. Default `X`, `Y`, `Z`; pass empty strings for none. */
  readonly labels?: { readonly x?: string; readonly y?: string; readonly z?: string };
  /** `false` draws the gizmo without reacting to clicks. Default `true`. */
  readonly interactive?: boolean;
  /** Start hidden. Default `true`. */
  readonly visible?: boolean;
}

/**
 * A mounted view gizmo.
 *
 * @example
 * import { createAuraApp, helpers, primitives, scene } from "@aura3d/engine";
 * import type { AuraViewGizmo } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box()) });
 * const gizmo: AuraViewGizmo = helpers.viewGizmo(app);
 * gizmo.setVisible(false);
 * gizmo.dispose();
 */
export interface AuraViewGizmo extends AuraViewGizmoController {
  /** The gizmo's canvas element, a sibling of the app canvas. */
  readonly element: HTMLCanvasElement;
  /** Redraw now. Rendered frames redraw on their own when the camera or the layout changed. */
  update(): void;
  setVisible(visible: boolean): void;
  /** Capture PNG with this gizmo composited (ordinary app screenshots stay unchanged). */
  capture(): Promise<Blob>;
}

export function viewGizmoKey(key: string, shift: boolean): AuraViewGizmoAxis | undefined {
  const axis = key.toLowerCase();
  if (axis === "x" || axis === "y" || axis === "z") return shift ? `-${axis}` : `+${axis}`;
  return undefined;
}

function cssColor(color: AuraColor | undefined, fallback: string): string {
  if (color === undefined) return fallback;
  return typeof color === "number" ? `#${(color >>> 0).toString(16).padStart(6, "0").slice(-6)}` : color;
}

/**
 * Mount a view orientation gizmo in a corner of the app canvas (three's `ViewHelper`): three coloured
 * axes with a labelled disc on each positive end and a dimmer disc on each negative end, redrawn
 * whenever the camera turns. Clicking a disc turns the camera to look along that axis at its target,
 * keeping its distance.
 *
 * The gizmo is a 2D canvas element inserted after the app canvas and positioned over its corner. It
 * needs the app canvas to be in the document. It is not drawn into the 3D canvas, so `app.capture()`
 * does not contain it.
 *
 * @example
 * import { createAuraApp, helpers, primitives, scene } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box()) });
 * const gizmo = helpers.viewGizmo(app, { corner: "top-right", size: 96 });
 * gizmo.snapTo("+y"); // the same camera move a click on the Y disc makes
 */
export function viewGizmo(app: GizmoApp & Pick<AuraApp, "canvas" | "nodes"> & Partial<Pick<AuraApp, "capture" | "screenshot" | "screenshotAsync">>, options: AuraViewGizmoOptions = {}): AuraViewGizmo {
  const host = app.canvas;
  if (!host || typeof document === "undefined" || !host.parentNode) throw new Error("helpers.viewGizmo requires an app canvas that is in the document.");
  const size = options.size ?? 128;
  const margin = options.margin ?? 0;
  if (!Number.isFinite(size) || size < 16) throw new RangeError("helpers.viewGizmo size must be a finite number of at least 16 CSS pixels.");
  if (!Number.isFinite(margin)) throw new RangeError("helpers.viewGizmo margin must be finite.");
  const corner = options.corner ?? "bottom-right";
  const worker = workerHelperBridge(app);
  const controller = createViewGizmoController(app, options, worker?.camera);
  const colors = { x: cssColor(options.colors?.x, "#ff3653"), y: cssColor(options.colors?.y, "#8adb00"), z: cssColor(options.colors?.z, "#2c8fff") };
  const labels = { x: options.labels?.x ?? "X", y: options.labels?.y ?? "Y", z: options.labels?.z ?? "Z" };
  const interactive = options.interactive !== false;

  const element = document.createElement("canvas");
  element.setAttribute("aria-label", "View orientation");
  element.style.cssText = `position:absolute;left:0;top:0;width:${size}px;height:${size}px;pointer-events:${interactive ? "auto" : "none"};touch-action:none;`;
  host.parentNode.insertBefore(element, host.nextSibling);
  const context = element.getContext("2d");
  let shown = options.visible ?? true;
  let closed = false;
  let signature = "";

  const draw = (): void => {
    if (closed) return;
    element.style.display = shown ? "block" : "none";
    if (!shown) return;
    const ratio = Math.max(1, Math.min(3, globalThis.devicePixelRatio || 1));
    // Measured against the app canvas on screen, so any containing block (a positioned parent, a body
    // margin, a scrolled page) puts the gizmo over the same corner.
    const hostRect = host.getBoundingClientRect();
    const ownRect = element.getBoundingClientRect();
    const left = Math.round(((Number.parseFloat(element.style.left) || 0) + hostRect.left - ownRect.left
      + (corner.endsWith("right") ? hostRect.width - size - margin : margin)) * 100) / 100;
    const top = Math.round(((Number.parseFloat(element.style.top) || 0) + hostRect.top - ownRect.top
      + (corner.startsWith("bottom") ? hostRect.height - size - margin : margin)) * 100) / 100;
    const points = controller.axes(size);
    const next = `${left}|${top}|${ratio}|${points.map((point) => `${point.axis}:${point.x.toFixed(2)}:${point.y.toFixed(2)}`).join(",")}`;
    if (next === signature) return;
    signature = next;
    element.style.left = `${left}px`;
    element.style.top = `${top}px`;
    const pixels = Math.round(size * ratio);
    if (element.width !== pixels) element.width = element.height = pixels;
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size, size);
    const centre = size / 2;
    context.lineCap = "round";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.font = `600 ${Math.round(size * 0.11)}px system-ui, sans-serif`;
    for (const point of points) {
      const name = point.axis[1] as "x" | "y" | "z";
      const positive = point.axis[0] === "+";
      const colour = colors[name];
      // Further away is dimmer, so the three axes read as a 3D object.
      const fade = 0.55 + 0.45 * ((point.depth + 1) / 2);
      if (positive) {
        context.globalAlpha = fade;
        context.strokeStyle = colour;
        context.lineWidth = Math.max(1.5, size * 0.022);
        context.beginPath();
        context.moveTo(centre, centre);
        context.lineTo(point.x, point.y);
        context.stroke();
      }
      context.globalAlpha = positive ? fade : fade * 0.45;
      context.fillStyle = colour;
      context.beginPath();
      context.arc(point.x, point.y, point.radius, 0, Math.PI * 2);
      context.fill();
      if (positive && labels[name]) {
        context.globalAlpha = 1;
        context.fillStyle = "#000000";
        context.fillText(labels[name], point.x, point.y + size * 0.005);
      }
    }
    context.globalAlpha = 1;
  };

  const local = (event: { readonly clientX: number; readonly clientY: number }): readonly [number, number] => {
    const rect = element.getBoundingClientRect();
    return [((event.clientX - rect.left) / (rect.width || size)) * size, ((event.clientY - rect.top) / (rect.height || size)) * size];
  };
  const onClick = (event: MouseEvent): void => {
    const [x, y] = local(event);
    const axis = controller.pick(x, y, size);
    if (axis) { event.preventDefault(); controller.snapTo(axis); }
  };
  const onMove = (event: PointerEvent): void => {
    const [x, y] = local(event);
    element.style.cursor = controller.pick(x, y, size) ? "pointer" : "default";
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const axis = viewGizmoKey(event.key, event.shiftKey);
    if (axis) { event.preventDefault(); controller.snapTo(axis); }
  };
  if (interactive) {
    element.tabIndex = 0;
    element.setAttribute("aria-keyshortcuts", "X Y Z Shift+X Shift+Y Shift+Z");
    element.addEventListener("click", onClick);
    element.addEventListener("pointermove", onMove);
    element.addEventListener("keydown", onKey);
  }
  // Redraw once the frame's camera is final; `onFrame` covers apps that are not rendering 3D content.
  const offCollected = subscribeFrameCollected(app.nodes, draw);
  const offFrame = app.onFrame(draw);
  const offWorker = worker?.observeCamera(draw);
  draw();

  return {
    element,
    get animating() { return controller.animating; },
    get disposed() { return closed; },
    axes: (gizmoSize) => controller.axes(gizmoSize),
    pick: (x, y, gizmoSize) => controller.pick(x, y, gizmoSize),
    snapTo: (axis) => controller.snapTo(axis),
    update() {
      if (closed) throw new Error("helpers.viewGizmo has been disposed.");
      signature = "";
      draw();
    },
    setVisible(visible) {
      if (closed) throw new Error("helpers.viewGizmo has been disposed.");
      shown = visible;
      signature = "";
      draw();
    },
    async capture() {
      if (closed) throw new Error("helpers.viewGizmo has been disposed.");
      const captured = await app.capture?.({ type: "png-blob" });
      const shot = captured ? undefined : app.screenshotAsync ? await app.screenshotAsync() : app.screenshot?.();
      if (!captured && !shot) throw new Error("helpers.viewGizmo capture requires an app screenshot surface.");
      const blob = captured instanceof Blob ? captured : shot ? await (await fetch(shot.dataUrl)).blob() : undefined;
      if ((!shown || closed) && blob) return blob;
      const image = blob ? await createImageBitmap(blob) : captured as ImageBitmap;
      try {
        draw();
        const output = document.createElement("canvas");
        output.width = image.width; output.height = image.height;
        const ctx = output.getContext("2d");
        if (!ctx) throw new Error("helpers.viewGizmo capture requires a 2D canvas.");
        ctx.drawImage(image, 0, 0);
        const rect = host.getBoundingClientRect();
        if (shown && !closed && rect.width > 0 && rect.height > 0) {
          const overlay = element.getBoundingClientRect();
          const x = image.width / rect.width, y = image.height / rect.height;
          ctx.drawImage(element, (overlay.left - rect.left) * x, (overlay.top - rect.top) * y, overlay.width * x, overlay.height * y);
        }
        return await new Promise<Blob>((resolve, reject) => output.toBlob((result) =>
          result ? resolve(result) : reject(new Error("Could not encode gizmo capture.")), "image/png"));
      } finally { image.close(); }
    },
    dispose() {
      if (closed) return;
      closed = true;
      offCollected();
      offFrame();
      offWorker?.();
      controller.dispose();
      element.removeEventListener("click", onClick);
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("keydown", onKey);
      element.remove();
    }
  };
}
