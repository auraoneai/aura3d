// Lean public `camera` entry & full-surface bridge (mirrors `materialTslBridge.ts`).
//
// Keeps minimal WebGL2 cube consumers (which only call `camera.perspective(...)`) free of
// framing, bounds, grounding, and game/cinemachine rig modules (`<= 34.87 KB gz`, `0 B` WASM).
// Full-engine & Vitest consumers install the complete `camera` namespace automatically via
// `public/fullSurface.ts` and `nodes/camera.ts`.

import type { AuraCameraSpec } from "./types.js";
import type {
  AuraPerspectiveCameraOptions,
  AuraPerspectiveCameraSpec,
  AuraPerspectiveShiftOptions,
  camera as FullCameraNamespace
} from "./camera.js";
import { resolveCameraClippingPure as resolveCameraClipping } from "../sceneMathCore.js";
import { lazyNamespace } from "../lazyNamespace.js";

export type CameraFullExtensions = typeof FullCameraNamespace;

const CAMERA_FULL_EXTENSIONS_KEY = Symbol.for("aura3d.camera.fullExtensions");

export function installCameraExtensions(extensions: CameraFullExtensions): void {
  (globalThis as Record<symbol, CameraFullExtensions | undefined>)[CAMERA_FULL_EXTENSIONS_KEY] = extensions;
}

function getCameraExtensions(): CameraFullExtensions | undefined {
  return (globalThis as Record<symbol, CameraFullExtensions | undefined>)[CAMERA_FULL_EXTENSIONS_KEY];
}

function requireCameraExt<K extends keyof CameraFullExtensions>(key: K): CameraFullExtensions[K] {
  const ext = getCameraExtensions();
  const fn = ext?.[key];
  if (!fn) {
    throw new Error(`camera.${String(key)} requires the full @aura3d/engine camera surface.`);
  }
  return fn;
}

function resolveShift(options: AuraPerspectiveShiftOptions): AuraPerspectiveShiftOptions {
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

export function perspective(options: AuraPerspectiveCameraOptions = {}): AuraPerspectiveCameraSpec {
  return {
    mode: "perspective",
    ...resolveCameraClipping({ ...options, mode: "perspective" }),
    position: options.position ?? [0, 1.4, 4],
    target: options.target ?? [0, 0.8, 0],
    fov: options.fov ?? 45,
    ...(options.up !== undefined ? { up: options.up } : {}),
    ...(options.roll !== undefined ? { roll: options.roll } : {}),
    ...(options.viewOffset !== undefined ? { viewOffset: options.viewOffset } : {}),
    ...(options.focalLength !== undefined ? { focalLength: options.focalLength } : {}),
    ...(options.filmGauge !== undefined ? { filmGauge: options.filmGauge } : {}),
    ...(options.filmOffset !== undefined ? { filmOffset: options.filmOffset } : {}),
    ...resolveShift(options),
    ...(options.depth !== undefined ? { depth: options.depth } : {}),
    ...(options.layers !== undefined ? { layers: options.layers } : {})
  };
}

export function orbit(options: Omit<AuraCameraSpec, "mode"> = {}): AuraCameraSpec {
  const ext = getCameraExtensions();
  if (ext?.orbit) return ext.orbit(options);
  const distance = options.distance ?? 4;
  const target = options.target ?? [0, 0.8, 0];
  return {
    mode: "orbit",
    ...resolveCameraClipping({ ...options, mode: "orbit" }),
    position: options.position ?? [target[0] + distance * 0.62, target[1] + distance * 0.42, target[2] + distance * 0.78],
    target,
    distance,
    fov: options.fov ?? 45,
    ...(options.autoRotate !== undefined ? { autoRotate: options.autoRotate } : {}),
    ...(options.captureTime !== undefined ? { captureTime: options.captureTime } : {}),
    ...(options.up !== undefined ? { up: options.up } : {}),
    ...(options.roll !== undefined ? { roll: options.roll } : {}),
    ...(options.viewOffset !== undefined ? { viewOffset: options.viewOffset } : {}),
    ...(options.focalLength !== undefined ? { focalLength: options.focalLength } : {}),
    ...(options.filmGauge !== undefined ? { filmGauge: options.filmGauge } : {}),
    ...(options.filmOffset !== undefined ? { filmOffset: options.filmOffset } : {}),
    ...(options.depth !== undefined ? { depth: options.depth } : {}),
    ...(options.layers !== undefined ? { layers: options.layers } : {})
  };
}

export const camera: typeof FullCameraNamespace = /* @__PURE__ */ lazyNamespace(() => {
  const ns: Record<string, unknown> = {
    perspective,
    orbit
  };
  return new Proxy(ns, {
    get(target, prop, receiver) {
      if (Reflect.has(target, prop)) return Reflect.get(target, prop, receiver);
      if (typeof prop !== "string" || prop === "then" || prop === "toJSON") return undefined;
      const ext = getCameraExtensions();
      if (ext && Reflect.has(ext, prop)) return Reflect.get(ext, prop);
      return (...a: unknown[]) => (requireCameraExt(prop as keyof CameraFullExtensions) as (...x: unknown[]) => unknown)(...a);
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
  }) as unknown as typeof FullCameraNamespace;
});
