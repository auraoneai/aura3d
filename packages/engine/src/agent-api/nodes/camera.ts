// PR 0b-1 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AuraAssetRef, AuraBoundsSpec, AuraCameraFrameAssetOptions, AuraCameraSpec, AuraVec3 } from "../nodes/types.js";
import { resolveFrameAssetRenderScale } from "./sceneQueries.js";
import type { gameCameraRigs as GameCameraRigsType } from "../GameCameraRigs.js";
import { resolveCameraClippingPure as resolveCameraClipping, resolveQrFlagOnPure } from "../sceneMathCore.js";
import { boundsFromAsset, boundsSize } from "../SceneGroundingUtils.js";
import { lazyNamespace } from "../lazyNamespace.js";
import type { AuraCameraPose, AuraCameraRig, AuraCameraRigFactories } from "../../contracts/camera.js";
import { rigFactory } from "../camera/rigs/registry.js";
import { frameCameraPose, type AuraFrameBounds, type AuraFramePose } from "../camera/frameSubject.js";
import { isGroundLikeNode, worldBoundsOfNodes, type AuraCameraFrameOptions, type AuraFrameSubject } from "../camera/frameNodes.js";
import { markAutoFrameSpec, type AuraCameraAutoOptions } from "../camera/autoFrame.js";
import type { cameraDirector, cameraIsometricCutaway } from "../packs/frontierSystems.js";
import type { cameraBuoyant } from "../world/underwaterAndOcean.js";
import type { cameraTakes } from "../packs/directingPack.js";
import { installCameraExtensions } from "./cameraBridge.js";

const GAME_CAMERA_RIGS_KEY = Symbol.for("aura3d.camera.gameRigs");

type AuraCameraBridgeExtensions = typeof GameCameraRigsType & {
  readonly director: typeof cameraDirector;
  readonly isometricCutaway: typeof cameraIsometricCutaway;
  readonly buoyant: typeof cameraBuoyant;
  readonly takes: typeof cameraTakes;
};

function getCameraExtensions(): AuraCameraBridgeExtensions | undefined {
  return (globalThis as Record<symbol, AuraCameraBridgeExtensions | undefined>)[GAME_CAMERA_RIGS_KEY];
}

function requireCameraExtension<K extends keyof AuraCameraBridgeExtensions>(key: K): AuraCameraBridgeExtensions[K] {
  const rigs = getCameraExtensions();
  const fn = rigs?.[key];
  if (!fn) throw new Error(`camera.${String(key)} requires the full @aura3d/engine camera rig surface.`);
  return fn;
}

function smoothingToHalflifePure(smoothing: number): number {
  const s = Math.max(0, Math.min(0.999999, smoothing));
  const responsePerSecond = -Math.log(1 - s) * 60;
  return responsePerSecond <= 0 ? 0 : Math.LN2 / responsePerSecond;
}

function frameBoundsOf(subject: AuraFrameSubject | readonly AuraFrameSubject[] | AuraFrameBounds, options: AuraCameraFrameOptions, scene: boolean): AuraFrameBounds {
  const isBounds = !Array.isArray(subject) && Array.isArray((subject as AuraFrameBounds).min) && Array.isArray((subject as AuraFrameBounds).max) && (subject as { kind?: unknown }).kind === undefined;
  if (isBounds) return subject as AuraFrameBounds;
  const bounds = worldBoundsOfNodes(subject as AuraFrameSubject | readonly AuraFrameSubject[], { exclude: options.exclude ?? (scene ? isGroundLikeNode : undefined) } as never);
  if (!bounds) throw new RangeError("camera.frame: the subject has no model or primitive nodes to frame.");
  return bounds;
}

// X-1: `smoothing` is a legacy scalar; under A3D_QR_CAMERA damping is
// expressed as a half-life. Warn once per spec object with the equivalent.
const smoothingWarned = new WeakSet<object>();
function warnSmoothingDeprecated(options: object | undefined): void {
  if (!options || smoothingWarned.has(options)) return;
  const smoothing = (options as { smoothing?: number }).smoothing;
  if (smoothing === undefined || !resolveQrFlagOnPure("A3D_QR_CAMERA", {})) return;
  smoothingWarned.add(options);
  console.warn(
    `[aura3d] camera spec 'smoothing' is deprecated under A3D_QR_CAMERA; ` +
    `it maps to a half-life of ${smoothingToHalflifePure(smoothing).toFixed(3)}s ` +
    `(use rig halflife options on app.camera rigs instead).`
  );
}

/**
 * P-61 (lane-08 review of #173/#276): `camera.rigs` shipped as the PR 0a stub
 * factories, so `app.camera.use(camera.rigs.shoulder({ target: "hero" }))`
 * (create-aura3d templates) always got a static pose that never followed the
 * subject. Resolve each factory through the S19 rig registry instead — the
 * same lookup `app.camera.rigs` uses, so no rig module is imported here and
 * the S19 tree-shake still holds. A rig module that was never imported falls
 * back to its stub. `static` stays the stub's (already real); `fromSpec`
 * needs a controller's spec deps, so the namespace keeps the stub and real
 * spec rigs come from `app.camera.rigs.fromSpec`. Flag-off is unchanged in
 * effect: the stub controller's `use()` ignores the rig.
 */
const STUB_CAMERA_RIG_FACTORIES_KEY = Symbol.for("aura3d.camera.stubRigFactories");

const DEFAULT_FALLBACK_POSE: AuraCameraPose = {
  position: [0, 1.6, 5],
  target: [0, 1, 0],
  up: [0, 1, 0],
  roll: 0,
  fov: 50,
  near: 0.1,
  far: 1000
};

function makeFallbackStaticRig(pose: Partial<AuraCameraPose>, id: string): AuraCameraRig {
  const full: AuraCameraPose = { ...DEFAULT_FALLBACK_POSE, ...pose };
  return { id, update: () => full, reset: () => { /* static rig keeps its authored pose */ } };
}

const fallbackStubCameraRigFactories: AuraCameraRigFactories = {
  chase: (o) => makeFallbackStaticRig({ target: [0, 0, 0], position: [0, 2, 6] }, `chase:${o.target}`),
  flight: (o) => makeFallbackStaticRig({ target: [0, 0, 0], position: [0, 4, 8] }, `flight:${o.target}`),
  follow2d: (o) => makeFallbackStaticRig({ target: [0, 0, 0], position: [0, 0, 8] }, `follow2d:${o.target}`),
  fighting: (o) => makeFallbackStaticRig({ target: [0, 1, 0], position: [0, 2, 6] }, `fighting:${o.fighters.join(",")}`),
  shoulder: (o) => makeFallbackStaticRig({ target: [0, 1, 0], position: [0, 2, 2] }, `shoulder:${o.target}`),
  orbit: (_o) => makeFallbackStaticRig({ target: [0, 0, 0], position: [3, 2, 3] }, "orbit"),
  topDown: (o) => makeFallbackStaticRig({ target: [0, 0, 0], position: [0, 10, 0.001], up: [0, 0, -1] }, `topDown:${o.target ?? ""}`),
  altitude: (o) => makeFallbackStaticRig({ target: [0, 0, 0], position: [0, 6, 6] }, `altitude:${o.target}`),
  rail: (o) => makeFallbackStaticRig({ target: Array.isArray(o.lookAt) && typeof o.lookAt[0] === "number" ? (o.lookAt as unknown as AuraVec3) : [0, 0, 0], position: o.points[0] ?? [0, 2, 6] }, "rail"),
  static: (pose) => makeFallbackStaticRig(pose, "static"),
  fromSpec: (spec) => makeFallbackStaticRig(spec as Partial<AuraCameraPose>, "fromSpec")
};

function resolveStubCameraRigFactories(): AuraCameraRigFactories {
  return (globalThis as Record<symbol, AuraCameraRigFactories | undefined>)[STUB_CAMERA_RIG_FACTORIES_KEY] ?? fallbackStubCameraRigFactories;
}

const NAMESPACE_STUB_ONLY = new Set<string>(["static", "fromSpec"]);
// Built inside the lazy namespace init: `stubCameraRigFactories` can still be
// uninitialised while this module evaluates inside the barrel's import cycle.
function createCameraRigFactories(): AuraCameraRigFactories {
  return new Proxy(fallbackStubCameraRigFactories, {
    get(_target, prop, receiver) {
      if (typeof prop === "string" && !NAMESPACE_STUB_ONLY.has(prop)) {
        const factory = rigFactory(prop);
        if (factory) return (options: unknown) => factory(options) as AuraCameraRig;
      }
      const stubs = resolveStubCameraRigFactories();
      return Reflect.get(stubs, prop, receiver);
    }
  });
}

export interface AuraPerspectiveShiftOptions {
  /** Architectural horizontal lens shift fraction (finite number; keeps vertical lines parallel). */
  readonly shiftX?: number;
  /** Architectural vertical lens shift fraction (finite number; raises/lowers horizon with parallel verticals). */
  readonly shiftY?: number;
}

export type AuraPerspectiveCameraOptions = Omit<AuraCameraSpec, "mode"> & AuraPerspectiveShiftOptions;
export type AuraPerspectiveCameraSpec = AuraCameraSpec & AuraPerspectiveShiftOptions;

/**
 * Applies an off-axis architectural shift-lens `(shiftX, shiftY)` (fraction of
 * full frame width/height) to a column-major 4×4 perspective or orthographic
 * projection matrix without mutating `projMatrix`.
 */
export function applyPerspectiveShiftProjection(
  projMatrix: ArrayLike<number>,
  shiftX = 0,
  shiftY = 0
): Float32Array {
  if (!projMatrix || projMatrix.length < 16) {
    throw new RangeError("applyPerspectiveShiftProjection requires a 16-element column-major 4x4 projection matrix.");
  }
  if (!Number.isFinite(shiftX) || !Number.isFinite(shiftY)) {
    throw new RangeError("applyPerspectiveShiftProjection: shiftX and shiftY must be finite numbers.");
  }
  const out = new Float32Array(16);
  for (let i = 0; i < 16; i += 1) {
    const v = projMatrix[i]!;
    if (!Number.isFinite(v)) {
      throw new RangeError(`applyPerspectiveShiftProjection: non-finite entry at index ${i}.`);
    }
    out[i] = v;
  }
  const isPerspective = Math.abs(out[11]!) > 1e-6 || Math.abs(out[15]!) < 0.5;
  if (isPerspective) {
    out[8] = out[8]! + shiftX * 2.0;
    out[9] = out[9]! + shiftY * 2.0;
  } else {
    out[12] = out[12]! - shiftX * 2.0;
    out[13] = out[13]! - shiftY * 2.0;
  }
  return out;
}

function resolvePerspectiveShiftOptions(options: AuraPerspectiveShiftOptions): AuraPerspectiveShiftOptions {
  if (options.shiftX !== undefined && !Number.isFinite(options.shiftX)) {
    throw new RangeError(`camera.perspective: shiftX must be a finite number (got ${String(options.shiftX)}).`);
  }
  if (options.shiftY !== undefined && !Number.isFinite(options.shiftY)) {
    throw new RangeError(`camera.perspective: shiftY must be a finite number (got ${String(options.shiftY)}).`);
  }
  return {
    ...(options.shiftX !== undefined ? { shiftX: options.shiftX } : {}),
    ...(options.shiftY !== undefined ? { shiftY: options.shiftY } : {})
  };
}

function perspectiveProjectionOptions(options: Omit<AuraCameraSpec, "mode">): Pick<AuraCameraSpec, "viewOffset" | "focalLength" | "filmGauge" | "filmOffset"> {
  return {
    ...(options.viewOffset !== undefined ? { viewOffset: options.viewOffset } : {}),
    ...(options.focalLength !== undefined ? { focalLength: options.focalLength } : {}),
    ...(options.filmGauge !== undefined ? { filmGauge: options.filmGauge } : {}),
    ...(options.filmOffset !== undefined ? { filmOffset: options.filmOffset } : {})
  };
}

function cameraViewOptions(options: Omit<AuraCameraSpec, "mode">): Pick<AuraCameraSpec, "up" | "roll" | "layers"> {
  return {
    ...(options.up !== undefined ? { up: options.up } : {}),
    ...(options.roll !== undefined ? { roll: options.roll } : {}),
    ...(options.layers !== undefined ? { layers: options.layers } : {})
  };
}

export const cameraRigs: AuraCameraRigFactories = /* @__PURE__ */ lazyNamespace(() => createCameraRigFactories());

export const camera = /* @__PURE__ */ lazyNamespace(() => {
  const base = {
  /**
   * A fixed perspective camera at `position` (default `[0, 1.4, 4]`) looking at `target` (default `[0, 0.8, 0]`).
   * `fov` is the vertical field of view in degrees (default 45); `focalLength` in millimetres replaces it. `near`
   * and `far` default to 0.05 and 100 world units. Optional `shiftX` / `shiftY` apply architectural shift-lens
   * off-axis frustum shift (keeping vertical architectural lines parallel). Returns a plain spec for
   * `scene().camera(...)`. Throws `RangeError` when `near` is not positive, `far` is not greater than `near`, or
   * `shiftX`/`shiftY` are non-finite.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * const view = camera.perspective({ position: [0, 2, 6], target: [0, 1, 0], fov: 50, far: 200, shiftY: 0.15 });
   * const world = scene()
   *   .add(primitives.box({ position: [0, 0.5, 0] }))
   *   .camera(view);
   * ```
   */
  perspective: (options: AuraPerspectiveCameraOptions = {}): AuraPerspectiveCameraSpec => ({
    mode: "perspective",
    ...resolveCameraClipping({ ...options, mode: "perspective" }),
    position: options.position ?? [0, 1.4, 4],
    target: options.target ?? [0, 0.8, 0],
    fov: options.fov ?? 45,
    ...(options.up !== undefined ? { up: options.up } : {}),
    ...(options.roll !== undefined ? { roll: options.roll } : {}),
    ...perspectiveProjectionOptions(options),
    ...resolvePerspectiveShiftOptions(options),
    ...(options.depth !== undefined ? { depth: options.depth } : {}),
    ...(options.layers !== undefined ? { layers: options.layers } : {})
  }),
  /**
   * A perspective camera that looks at `target` (default `[0, 0.8, 0]`) from a three-quarter angle above it. Without
   * a `position` the eye sits at `target + distance * [0.62, 0.42, 0.78]` (`distance` defaults to 4). `autoRotate`
   * is a speed in radians per second that circles the eye around the target's vertical axis. `fov` defaults to 45.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * // Circle the subject once every 20 seconds.
   * const turntable = camera.orbit({ target: [0, 0.5, 0], distance: 6, autoRotate: (2 * Math.PI) / 20 });
   * const world = scene()
   *   .add(primitives.torusKnot({ size: 0.4, position: [0, 0.5, 0] }))
   *   .camera(turntable);
   * ```
   */
  orbit: (options: Omit<AuraCameraSpec, "mode"> = {}): AuraCameraSpec => {
    const distance = options.distance ?? 4;
    const target = options.target ?? [0, 0.8, 0];
    return {
      mode: "orbit",
      ...resolveCameraClipping({ ...options, mode: "orbit" }),
      distance,
      target,
      position: options.position ?? [
        target[0] + distance * 0.62,
        target[1] + distance * 0.42,
        target[2] + distance * 0.78
      ],
      fov: options.fov ?? 45,
      ...(options.autoRotate !== undefined ? { autoRotate: options.autoRotate } : {}),
      ...(options.captureTime !== undefined ? { captureTime: options.captureTime } : {}),
      ...cameraViewOptions(options),
      ...perspectiveProjectionOptions(options),
      ...(options.depth !== undefined ? { depth: options.depth } : {})
    };
  },
  /**
   * A camera that glides from `from` to `to` and back again, forever, while looking at `target` (default
   * `[0, 0.8, 0]`). One round trip takes `seconds` (default 6): it is at `from` at time 0, at `to` halfway, and back
   * at `from` at the end. `fov` defaults to 45.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * // Push in from 6 units to 2 units and pull back out, every 8 seconds.
   * const pushIn = camera.dolly({ from: [0, 1, 6], to: [0, 1, 2], target: [0, 0.5, 0], seconds: 8 });
   * const world = scene()
   *   .add(primitives.sphere({ position: [0, 0.5, 0] }))
   *   .camera(pushIn);
   * ```
   */
  dolly: (options: Omit<AuraCameraSpec, "mode"> & { readonly from: AuraVec3; readonly to: AuraVec3 }): AuraCameraSpec => ({
    mode: "dolly",
    ...resolveCameraClipping({ ...options, mode: "dolly" }),
    from: options.from,
    to: options.to,
    target: options.target ?? [0, 0.8, 0],
    seconds: options.seconds ?? 6,
    fov: options.fov ?? 45,
    captureTime: options.captureTime,
    ...cameraViewOptions(options),
    ...perspectiveProjectionOptions(options),
    ...(options.depth !== undefined ? { depth: options.depth } : {})
  }),
  /**
   * A camera that tracks the node named `targetNode` (matched by node name, runtime id or model asset id). The eye
   * sits at the node plus `offset`, or without one at `distance * [-0.38, 0.52, 0.82]` (`distance` defaults to 5);
   * `targetOffset` moves the look-at point. `offsetMode: "target-yaw"` turns both offsets with the node's Y rotation,
   * so the camera stays behind a turning subject. `fov` defaults to 50. If no node matches it looks at `target`.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * const chase = camera.follow({
   *   targetNode: "car",
   *   offset: [0, 2.5, 6],
   *   targetOffset: [0, 0.8, 0],
   *   offsetMode: "target-yaw"
   * });
   * const world = scene()
   *   .add(primitives.box({ name: "car", size: [1, 0.6, 2], position: [0, 0.3, 0] }))
   *   .camera(chase);
   * ```
   */
  follow: (options: Omit<AuraCameraSpec, "mode"> & { readonly targetNode: string }): AuraCameraSpec => {
    warnSmoothingDeprecated(options);
    return {
      mode: "follow",
      ...resolveCameraClipping({ ...options, mode: "follow" }),
      targetNode: options.targetNode,
      distance: options.distance ?? 5,
      position: options.position,
      target: options.target ?? [0, 1, 0],
      offset: options.offset,
      targetOffset: options.targetOffset,
      offsetMode: options.offsetMode,
      fov: options.fov ?? 50,
      easing: options.easing,
      captureTime: options.captureTime,
      smoothing: options.smoothing ?? 0.18,
      subjectEmphasis: options.subjectEmphasis ?? 0.62,
      ...cameraViewOptions(options),
      ...perspectiveProjectionOptions(options),
      ...(options.depth !== undefined ? { depth: options.depth } : {})
    };
  },
  /**
   * A camera that travels in a straight line from `from` to `to` over `seconds` (default 6), then jumps back to
   * `from` and repeats, looking at `target` the whole way. `easing` is `"easeInOut"` (default) or `"linear"`.
   * `captureTime` (seconds) pins the camera at that moment of the move, for a repeatable still frame.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * const flyBy = camera.path({ from: [-6, 2, 5], to: [6, 2, 5], target: [0, 0.5, 0], seconds: 10, easing: "linear" });
   * // The same shot frozen halfway through, for a screenshot.
   * const still = camera.path({ from: [-6, 2, 5], to: [6, 2, 5], target: [0, 0.5, 0], seconds: 10, captureTime: 5 });
   * const world = scene().add(primitives.box({ position: [0, 0.5, 0] })).camera(flyBy);
   * ```
   */
  path: (options: Omit<AuraCameraSpec, "mode"> & { readonly from: AuraVec3; readonly to: AuraVec3 }): AuraCameraSpec => ({
    mode: "path",
    ...resolveCameraClipping({ ...options, mode: "path" }),
    from: options.from,
    to: options.to,
    target: options.target ?? [0, 0.8, 0],
    seconds: options.seconds ?? 6,
    fov: options.fov ?? 45,
    easing: options.easing ?? "easeInOut",
    captureTime: options.captureTime,
    ...cameraViewOptions(options),
    ...perspectiveProjectionOptions(options),
    ...(options.depth !== undefined ? { depth: options.depth } : {})
  }),
  /**
   * `camera.path` with defaults for flying forward along -Z close to the ground: from `[0, 0.36, 1.6]` to
   * `[0, 0.36, -4.4]`, looking at `[0, 0.28, -5.8]`, 8 seconds per pass, `fov` 54. Every option can be replaced.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * const corridor = scene()
   *   .add(primitives.box({ size: [0.5, 2, 12], position: [-2, 1, -3] }))
   *   .add(primitives.box({ size: [0.5, 2, 12], position: [2, 1, -3] }))
   *   .camera(camera.flythrough({ seconds: 12 }));
   * ```
   */
  flythrough: (options: Omit<AuraCameraSpec, "mode"> & { readonly from?: AuraVec3; readonly to?: AuraVec3 } = {}): AuraCameraSpec => ({
    mode: "flythrough",
    ...resolveCameraClipping({ ...options, mode: "flythrough" }),
    from: options.from ?? [0, 0.36, 1.6],
    to: options.to ?? [0, 0.36, -4.4],
    target: options.target ?? [0, 0.28, -5.8],
    seconds: options.seconds ?? 8,
    fov: options.fov ?? 54,
    easing: options.easing ?? "easeInOut",
    captureTime: options.captureTime,
    ...cameraViewOptions(options),
    ...perspectiveProjectionOptions(options),
    ...(options.depth !== undefined ? { depth: options.depth } : {})
  }),
  /**
   * A parallel-projection camera: no foreshortening, so equal world lengths
   * occupy equal screen lengths wherever they sit in depth.
   *
   * Reach for this when the projection is part of the meaning rather than a
   * stylistic choice — CAD and engineering views, floor plans, technical
   * diagrams, sprite and texture bakes, chart axes, and product shots that must
   * read as measurable. A long-lens perspective camera approximates it but
   * still converges, which is visible on long straight edges.
   *
   * Defaults: `position` `[0, 1.4, 4]`, `target` `[0, 0.8, 0]`, `orthographicSize` 1.4 (the view is 2.8 world units
   * tall).
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * // A top-down plan view that shows 20 world units from top to bottom.
   * const plan = camera.orthographic({ position: [0, 30, 0], target: [0, 0, 0], up: [0, 0, -1], orthographicSize: 10 });
   * const world = scene()
   *   .add(primitives.box({ size: [4, 1, 6] }))
   *   .camera(plan);
   * ```
   */
  orthographic: (options: Omit<AuraCameraSpec, "mode"> = {}): AuraCameraSpec => ({
    mode: "orthographic",
    ...resolveCameraClipping({ ...options, mode: "orthographic" }),
    position: options.position ?? [0, 1.4, 4],
    target: options.target ?? [0, 0.8, 0],
    orthographicSize: options.orthographicSize ?? 1.4,
    ...(options.up !== undefined ? { up: options.up } : {}),
    ...(options.roll !== undefined ? { roll: options.roll } : {}),
    ...(options.viewOffset !== undefined ? { viewOffset: options.viewOffset } : {}),
    ...(options.depth !== undefined ? { depth: options.depth } : {}),
    ...(options.layers !== undefined ? { layers: options.layers } : {})
  }),
  /**
   * The conventional isometric view: an orthographic camera on a 45-degree
   * azimuth and a ~35.264-degree elevation.
   *
   * That elevation is `atan(1 / sqrt(2))`, the angle at which the three world
   * axes project to equal screen lengths and 120 degrees apart. Authoring it as
   * a preset matters because the value is not memorable and an approximation
   * such as 30 or 45 degrees produces the subtly-wrong grid alignment that
   * isometric tile art immediately reveals.
   *
   * Defaults: `target` the world origin, `distance` 12 and `orthographicSize` 6 (the view is 12 world units tall).
   * `distance` only moves the eye; in a parallel projection it does not change the image size.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * const board = scene()
   *   .add(primitives.plane({ size: [8, 8] }))
   *   .add(primitives.box({ position: [1, 0.5, 1] }))
   *   .camera(camera.isometric({ target: [0, 0, 0], orthographicSize: 5 }));
   * ```
   */
  isometric: (options: Omit<AuraCameraSpec, "mode"> = {}): AuraCameraSpec => {
    const target = options.target ?? [0, 0, 0];
    const distance = options.distance ?? 12;
    const elevation = Math.atan(1 / Math.SQRT2);
    const azimuth = Math.PI / 4;
    const horizontal = Math.cos(elevation) * distance;
    return {
      mode: "isometric",
      ...resolveCameraClipping({ ...options, mode: "isometric" }),
      target,
      distance,
      orthographicSize: options.orthographicSize ?? 6,
      position: options.position ?? [
        target[0] + Math.sin(azimuth) * horizontal,
        target[1] + Math.sin(elevation) * distance,
        target[2] + Math.cos(azimuth) * horizontal
      ],
      ...(options.up !== undefined ? { up: options.up } : {}),
      ...(options.roll !== undefined ? { roll: options.roll } : {}),
      ...(options.viewOffset !== undefined ? { viewOffset: options.viewOffset } : {}),
      ...(options.depth !== undefined ? { depth: options.depth } : {}),
      ...(options.layers !== undefined ? { layers: options.layers } : {})
    };
  },
  /**
   * An orbit camera fitted to a box you describe, without reading any scene: it looks at the centre of `bounds`
   * (default `min [-1, 0, -1]`, `max [1, 1.6, 1]`) from `padding` times the box's longest side away (default 2.15),
   * with `fov` 42. Use `camera.frame` to fit real nodes.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * // A subject known to fill a 4 x 3 x 2 box standing on the ground.
   * const view = camera.autoFrame({ bounds: { min: [-2, 0, -1], max: [2, 3, 1] }, padding: 1.8 });
   * const world = scene()
   *   .add(primitives.box({ size: [4, 3, 2], position: [0, 1.5, 0] }))
   *   .camera(view);
   * ```
   */
  autoFrame: (options: { readonly bounds?: AuraBoundsSpec; readonly target?: AuraVec3; readonly padding?: number; readonly fov?: number } = {}): AuraCameraSpec => {
    const bounds = options.bounds ?? { min: [-1, 0, -1], max: [1, 1.6, 1] } as const;
    const center: AuraVec3 = options.target ?? [
      (bounds.min[0] + bounds.max[0]) / 2,
      (bounds.min[1] + bounds.max[1]) / 2,
      (bounds.min[2] + bounds.max[2]) / 2
    ];
    const extent = Math.max(
      bounds.max[0] - bounds.min[0],
      bounds.max[1] - bounds.min[1],
      bounds.max[2] - bounds.min[2],
      0.1
    );
    const distance = extent * (options.padding ?? 2.15);
    return camera.orbit({ target: center, distance, fov: options.fov ?? 42 });
  },
  /**
   * Frame a subject: a node, an array of nodes, a group, or a world-bounds box.
   * Returns an orbit camera (perspective, `target` + `distance` set, so orbit
   * controls start framed) whose eye is placed so the subject occupies
   * `fill` (default 0.6) of the limiting frame axis. Exact perspective fit over
   * the node's real world bounds (size, scale, rotation, model fit), centred.
   *
   * The returned spec is static: it is solved for `options.aspect` (default 16/9).
   * For a different or changing canvas, pass the aspect you render at, or call
   * `camera.framePose(subject, { aspect })` in a resize handler and apply it with
   * `app.camera.setPose`.
   *
   * Throws `RangeError` when the subject holds no model or primitive node.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * const statue = primitives.capsule({ name: "statue", size: [1, 3, 1], position: [0, 1.5, 0] });
   * const floor = primitives.plane({ name: "floor", size: [20, 20] });
   * // The statue fills 70% of a square frame, seen from the front.
   * const view = camera.frame(statue, { fill: 0.7, angle: "front", aspect: 1 });
   * const world = scene().addMany([floor, statue]).camera(view);
   * ```
   */
  frame: (subject: AuraFrameSubject | readonly AuraFrameSubject[] | AuraFrameBounds, options: AuraCameraFrameOptions = {}): AuraCameraSpec => {
    const pose = frameCameraPose(frameBoundsOf(subject, options, false), options);
    return camera.orbit({ target: pose.target, position: pose.position, distance: pose.distance, fov: pose.fov, near: pose.near, far: pose.far });
  },
  /**
   * Frame everything in a scene (a `scene()` builder or node array). Ground
   * planes and nodes named like ground/floor/terrain/wall are left out of the box
   * unless you pass your own `exclude`.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * const nodes = [
   *   primitives.plane({ name: "ground", size: [40, 40] }),
   *   primitives.box({ position: [-2, 0.5, 0] }),
   *   primitives.sphere({ position: [2, 0.5, 0] })
   * ];
   * // Fits the box and the sphere; the plane named "ground" is left out of the fit.
   * const world = scene().addMany(nodes).camera(camera.frameScene(nodes, { fill: 0.8 }));
   * ```
   */
  frameScene: (subject: AuraFrameSubject | readonly AuraFrameSubject[], options: AuraCameraFrameOptions = {}): AuraCameraSpec => {
    const pose = frameCameraPose(frameBoundsOf(subject, options, true), options);
    return camera.orbit({ target: pose.target, position: pose.position, distance: pose.distance, fov: pose.fov, near: pose.near, far: pose.far });
  },
  /**
   * Frame whatever the scene holds, with no hand-placed camera:
   * `scene().add(...).camera(camera.auto())`. The scene builder solves the
   * pose from its own nodes when it serialises (the `camera.frameScene` maths:
   * subject fills `fill`, default 0.6, of the limiting frame axis; ground
   * planes and ground-named nodes are left out of the box). Solved for
   * `aspect`, else the window aspect at mount, else 16/9. Orbit controls start
   * framed. A scene that never sets a camera is framed the same way.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(primitives.plane({ name: "floor", size: [30, 30] }))
   *   .add(primitives.box({ name: "clock", size: [1, 2, 0.4], position: [0, 1, 0] }))
   *   .add(primitives.box({ name: "table", size: [3, 0.8, 1.5], position: [3, 0.4, 0] }))
   *   // Size the shot on the clock alone and circle it slowly.
   *   .camera(camera.auto({ subject: "clock", fill: 0.5, autoRotate: 0.2 }));
   * ```
   */
  auto: (options: AuraCameraAutoOptions = {}): AuraCameraSpec =>
    markAutoFrameSpec(camera.orbit(options.autoRotate !== undefined ? { autoRotate: options.autoRotate } : {}), options),
  /** The pose `camera.frame` would use, without building a spec: `app.camera?.setPose({ position, target, fov })`. */
  /**
   * World bounds `camera.frame` uses for a subject (`{ min, max }`), e.g. to
   * re-aim a moving subject: `camera.framePose({ min, max })` after translating it.
   *
   * @example
   * ```ts
   * import { camera, primitives } from "@aura3d/engine";
   *
   * const crate = primitives.box({ size: [2, 1, 1], position: [0, 0.5, 0] });
   * const bounds = camera.worldBounds(crate);
   * console.log(bounds.min, bounds.max); // [-1, 0, -0.5] [1, 1, 0.5]
   * ```
   */
  worldBounds: (subject: AuraFrameSubject | readonly AuraFrameSubject[], options: AuraCameraFrameOptions = {}): AuraFrameBounds =>
    frameBoundsOf(subject, options, false),
  /**
   * The camera placement `camera.frame` would use for a subject, as numbers and not a spec: `position`, `target`,
   * `distance`, `fov`, `azimuth`, `elevation`, the `fill` it solved for, `near` and `far`. Use it to re-fit a
   * mounted camera, for example after a resize. Throws `RangeError` when the subject has nothing to frame.
   *
   * @example
   * ```ts
   * import { camera, primitives } from "@aura3d/engine";
   *
   * const subject = primitives.box({ size: [2, 1, 1], position: [0, 0.5, 0] });
   * const canvas = document.querySelector("canvas")!;
   * // Solve the fit again for the canvas's current shape.
   * const pose = camera.framePose(subject, { aspect: canvas.clientWidth / canvas.clientHeight, fill: 0.7 });
   * console.log(pose.position, pose.target, pose.fov);
   * ```
   */
  framePose: (subject: AuraFrameSubject | readonly AuraFrameSubject[] | AuraFrameBounds, options: AuraCameraFrameOptions = {}): AuraFramePose =>
    frameCameraPose(frameBoundsOf(subject, options, false), options),
  /**
   * An orbit camera fitted to a typed model asset before it loads, from the size the asset declares (`bounds`; a
   * unit cube when it declares none). It assumes the model is drawn at `targetHeight`, `targetLength` or
   * `targetMaxDimension` when given, otherwise at the default fit (longest side 1.55), standing at `position`.
   * Defaults: `fov` 36, `padding` 1.42, `azimuth` 0.62 and `elevation` 0.28 radians, `minDistance` 0.85.
   *
   * @example
   * ```ts
   * import { camera, defineModelAssets, model, scene } from "@aura3d/engine";
   *
   * const assets = defineModelAssets({
   *   robot: {
   *     url: "/models/robot.glb",
   *     sha256: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
   *     bounds: [1, 2, 0.5]
   *   }
   * });
   * const world = scene()
   *   .add(model(assets.refs.robot, { targetHeight: 1.8 }))
   *   .camera(camera.frameAsset(assets.refs.robot, { targetHeight: 1.8 }));
   * ```
   */
  frameAsset: (asset: AuraAssetRef<"model">, options: AuraCameraFrameAssetOptions = {}): AuraCameraSpec => {
    const bounds = boundsFromAsset(asset);
    const size = boundsSize(bounds);
    const renderedScale = resolveFrameAssetRenderScale(bounds, options);
    const renderedSize = [
      Math.max(0.001, size[0] * renderedScale),
      Math.max(0.001, size[1] * renderedScale),
      Math.max(0.001, size[2] * renderedScale)
    ] as const;
    const position = options.position ?? [0, options.floorY ?? 0, 0] as const;
    const target: AuraVec3 = options.target ?? [
      position[0],
      position[1] + renderedSize[1] * 0.28,
      position[2]
    ];
    const fov = options.fov ?? 36;
    const fovRadians = Math.max(1, Math.min(120, fov)) * Math.PI / 180;
    const radius = Math.hypot(renderedSize[0], renderedSize[1], renderedSize[2]) / 2;
    const verticalFitDistance = renderedSize[1] / (2 * Math.tan(fovRadians / 2));
    const horizontalFitDistance = Math.max(renderedSize[0], renderedSize[2]) / (2 * Math.tan(fovRadians / 2));
    const distance = Math.max(
      options.minDistance ?? 0.85,
      verticalFitDistance * (options.padding ?? 1.42),
      horizontalFitDistance * (options.padding ?? 1.42),
      radius / Math.tan(fovRadians / 2) * (options.padding ?? 1.42)
    );
    const azimuth = options.azimuth ?? 0.62;
    const elevation = options.elevation ?? 0.28;
    const horizontal = Math.max(0.001, Math.cos(elevation));
    const eye: AuraVec3 = [
      target[0] + Math.sin(azimuth) * horizontal * distance,
      target[1] + Math.sin(elevation) * distance,
      target[2] + Math.cos(azimuth) * horizontal * distance
    ];
    return camera.orbit({ target, position: eye, distance, fov });
  },
  /**
   * The camera of the physics playground scene kit: an orbit camera looking at `[0, 0.58, -0.35]` from distance
   * 5.8 with `fov` 43. Takes no options.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(primitives.box({ position: [0, 0.5, -0.35] }))
   *   .camera(camera.physics());
   * ```
   */
  physics: (): AuraCameraSpec => camera.orbit({ target: [0, 0.58, -0.35], distance: 5.8, fov: 43 }),
  /**
   * A preset orbit camera looking at `[0, 0.78, 0]` from distance 6.4 with `fov` 40. Takes no options; it is
   * `camera.orbit` with those values.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * const bars = [1, 2.4, 1.6].map((height, index) =>
   *   primitives.box({ size: [0.6, height, 0.6], position: [index - 1, height / 2, 0] })
   * );
   * const world = scene().addMany(bars).camera(camera.charts());
   * ```
   */
  charts: (): AuraCameraSpec => camera.orbit({ target: [0, 0.78, 0], distance: 6.4, fov: 40 }),
  /**
   * The camera of the material lab scene kit: a fixed perspective camera at `[0, 2.08, 7.35]` looking at
   * `[0, 0.9, -0.72]` with `fov` 40. Takes no options.
   *
   * @example
   * ```ts
   * import { camera, material, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(primitives.sphere({ position: [0, 0.9, -0.72], material: material.pbr({ metalness: 1, roughness: 0.2 }) }))
   *   .camera(camera.materials());
   * ```
   */
  materials: (): AuraCameraSpec => camera.perspective({ position: [0, 2.08, 7.35], target: [0, 0.9, -0.72], fov: 40 }),
  /**
   * A preset orbit camera looking at `[0, 0.82, 0]` from distance 8.4 with `fov` 44. Takes no options; it is
   * `camera.orbit` with those values.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(primitives.box({ size: [1, 3, 1], position: [-1, 1.5, 0] }))
   *   .add(primitives.box({ size: [1, 2, 1], position: [1, 1, 0] }))
   *   .camera(camera.city());
   * ```
   */
  city: (): AuraCameraSpec => camera.orbit({ target: [0, 0.82, 0], distance: 8.4, fov: 44 }),
  /**
   * The camera of the product scene kit: a fixed perspective camera at `[1.28, 1.02, 3.08]` looking at
   * `[0, 0.7, -0.65]` with a narrow `fov` of 32. Takes no options.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(primitives.roundedBox({ size: 0.8, position: [0, 0.7, -0.65] }))
   *   .camera(camera.product());
   * ```
   */
  product: (): AuraCameraSpec => camera.perspective({ position: [1.28, 1.02, 3.08], target: [0, 0.7, -0.65], fov: 32 }),
  /**
   * A preset orbit camera looking at the world origin from distance 7.2 with `fov` 46. Takes no options; it is
   * `camera.orbit` with those values.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(primitives.sphere({ name: "sun", size: 1.2 }))
   *   .add(primitives.sphere({ name: "planet", size: 0.3, position: [3, 0, 0] }))
   *   .camera(camera.solar());
   * ```
   */
  solar: (): AuraCameraSpec => camera.orbit({ target: [0, 0, 0], distance: 7.2, fov: 46 }),
  /**
   * A preset fixed perspective camera at `[1.2, 1.12, 3.45]` looking at `[0, 0.78, -0.55]` with `fov` 36. Takes no
   * options; it is `camera.perspective` with those values.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(primitives.capsule({ size: [0.5, 1.7, 0.5], position: [0, 0.85, -0.55] }))
   *   .camera(camera.humanoid());
   * ```
   */
  humanoid: (): AuraCameraSpec => camera.perspective({ position: [1.2, 1.12, 3.45], target: [0, 0.78, -0.55], fov: 36 }),
  /**
   * A preset follow camera for a node named exactly `"white physics golf ball"`, at distance 4.2 with `fov` 48.
   * Takes no options; a scene without a node of that name gets a camera looking at `[0, 1, 0]`.
   *
   * @example
   * ```ts
   * import { camera, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(primitives.plane({ size: [10, 20] }))
   *   .add(primitives.sphere({ name: "white physics golf ball", size: 0.08, position: [0, 0.04, 0] }))
   *   .camera(camera.miniGolf());
   * ```
   */
  miniGolf: (): AuraCameraSpec => camera.follow({ targetNode: "white physics golf ball", distance: 4.2, fov: 48 }),
  /**
   * A preset flythrough from `[0, 0.36, 1.6]` to `[0, 0.36, -5.8]` looking at `[0, 0.26, -6.8]`, `fov` 54, pinned
   * at `captureTime` 0.16 seconds, so the camera stands still near the start of the move. Takes no options.
   *
   * @example
   * ```ts
   * import { camera, material, primitives, scene } from "@aura3d/engine";
   *
   * const sign = primitives.box({
   *   size: [2, 0.3, 0.1],
   *   position: [0, 1, -6],
   *   material: material.pbr({ color: "#ff2bd6", emissive: "#ff2bd6" })
   * });
   * const world = scene().add(sign).camera(camera.neon());
   * ```
   */
  neon: (): AuraCameraSpec => camera.flythrough({ from: [0, 0.36, 1.6], to: [0, 0.36, -5.8], target: [0, 0.26, -6.8], fov: 54, captureTime: 0.16 }),
  /**
   * C-22 rig factories (`chase`, `shoulder`, `topDown`, `fromSpec`, …) —
   * `AuraCameraRig` values for `app.camera.use(rig)` + `app.camera.setPose`,
   * as distinct from the `AuraCameraSpec` builders above that mount through
   * the scene camera slot. Real PRD-08 rigs resolved through the S19 rig
   * registry (see `createCameraRigFactories` above); `static`/`fromSpec` and any
   * unimported rig module fall back to the PR 0a stubs.
   */
  rigs: cameraRigs
  } as const;
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (Reflect.has(target, prop)) return Reflect.get(target, prop, receiver);
      if (typeof prop !== "string" || prop === "then" || prop === "toJSON") return undefined;
      const ext = getCameraExtensions();
      if (ext && Reflect.has(ext, prop)) return Reflect.get(ext, prop);
      return (...a: unknown[]) => (requireCameraExtension(prop as keyof AuraCameraBridgeExtensions) as (...x: unknown[]) => unknown)(...a);
    },
    has(target, prop) {
      const ext = getCameraExtensions();
      return Reflect.has(target, prop) || (ext ? Reflect.has(ext, prop) : false);
    },
    ownKeys(target) {
      const ext = getCameraExtensions();
      return ext ? [...new Set([...Reflect.ownKeys(target), ...Reflect.ownKeys(ext)])] : Reflect.ownKeys(target);
    },
    getOwnPropertyDescriptor(target, prop) {
      const own = Reflect.getOwnPropertyDescriptor(target, prop);
      if (own) return own;
      const ext = getCameraExtensions();
      const desc = ext ? Reflect.getOwnPropertyDescriptor(ext, prop) : undefined;
      return desc ? { ...desc, configurable: true } : undefined;
    }
  }) as typeof base & AuraCameraBridgeExtensions;
});

export function installFullCameraBridge(): void {
  installCameraExtensions(camera);
}

installFullCameraBridge();
