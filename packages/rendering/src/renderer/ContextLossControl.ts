// r187 parity (s11): force a context or device loss and its restoration, for testing recovery code.
//
// WebGL2 uses the WEBGL_lose_context extension (the browser then dispatches the real webglcontextlost and
// webglcontextrestored events, so every listener sees what a real loss looks like). WebGPU destroys the device, which
// resolves GPUDevice.lost; a destroyed device cannot come back, so there is no forced restore on WebGPU: the owner
// creates a replacement device, which is what the engine's app does on its own.

import { RenderDeviceError, type RenderDevice } from "../RenderDevice";
import { webgl2DeviceHost } from "../webgl2/Counters";
import { rendererDeviceIsLost } from "./DeviceLifecycle";

/**
 * What a device can do about a forced loss.
 *
 * @example
 * ```ts
 * import { Renderer } from "@aura3d/engine/renderer";
 * import type { ContextLossSupport } from "@aura3d/engine/renderer";
 *
 * async function describe(canvas: HTMLCanvasElement): Promise<string> {
 *   const renderer = await Renderer.create({ canvas });
 *   const support: ContextLossSupport = renderer.contextLossSupport();
 *   return `${support.method}: loss ${support.loss}, restore ${support.restore}`;
 * }
 * ```
 */
export interface ContextLossSupport {
  /** `forceContextLoss()` works on this device. */
  readonly loss: boolean;
  /** `forceContextRestore()` works on this device (WebGL2 with `WEBGL_lose_context`). */
  readonly restore: boolean;
  /** How the loss is produced. */
  readonly method: "WEBGL_lose_context" | "GPUDevice.destroy" | "none";
}

interface LoseContextExtension { loseContext(): void; restoreContext(): void }

function loseContextExtension(device: RenderDevice): LoseContextExtension | null {
  const gl = webgl2DeviceHost(device)?.gl;
  if (!gl) return null;
  // The extension object stays valid while the context is lost; that is what makes a forced restore possible.
  let cached = extensions.get(gl);
  if (cached === undefined) {
    cached = (gl.getExtension("WEBGL_lose_context") as LoseContextExtension | null) ?? null;
    if (cached) extensions.set(gl, cached);
  }
  return cached ?? null;
}
const extensions = new WeakMap<object, LoseContextExtension | null>();
/** Devices whose loss this module forced, so a restore is only attempted for a loss it caused. */
const forcedLosses = new WeakSet<RenderDevice>();

/** A WebGPU render device that can destroy the native device it owns. */
interface DestroyableDevice { forceNativeDeviceLoss(): void; readonly canForceNativeDeviceLoss: boolean }

function nativeGpuDevice(device: RenderDevice): DestroyableDevice | null {
  if (device.kind !== "webgpu") return null;
  const candidate = device as Partial<DestroyableDevice>;
  return typeof candidate.forceNativeDeviceLoss === "function" && candidate.canForceNativeDeviceLoss === true ? candidate as DestroyableDevice : null;
}

/** What `forceContextLoss` and `forceContextRestore` can do on `device`. */
export function contextLossSupport(device: RenderDevice): ContextLossSupport {
  if (device.disposed) return { loss: false, restore: false, method: "none" };
  if (loseContextExtension(device)) return { loss: true, restore: true, method: "WEBGL_lose_context" };
  if (nativeGpuDevice(device)) return { loss: true, restore: false, method: "GPUDevice.destroy" };
  return { loss: false, restore: false, method: "none" };
}

/**
 * Lose the device's context now. Returns false when the context is already
 * lost (nothing to do). Throws `CONTEXT_LOSS_UNSUPPORTED` when the device has
 * no way to force a loss.
 */
export function forceDeviceContextLoss(device: RenderDevice): boolean {
  if (device.disposed) throw new RenderDeviceError("Cannot force a context loss on a disposed device", "DISPOSED_RESOURCE");
  if (rendererDeviceIsLost(device)) return false;
  const extension = loseContextExtension(device);
  if (extension) {
    forcedLosses.add(device);
    extension.loseContext();
    return true;
  }
  const native = nativeGpuDevice(device);
  if (native) {
    forcedLosses.add(device);
    native.forceNativeDeviceLoss();
    return true;
  }
  throw new RenderDeviceError("This device cannot force a context loss", "CONTEXT_LOSS_UNSUPPORTED", { backend: device.kind });
}

/**
 * Ask the browser to restore a context lost by `forceDeviceContextLoss`. The
 * restoration is asynchronous: `onDeviceRestored` listeners run when the
 * browser dispatches `webglcontextrestored`. Returns false when the context is
 * not lost. Throws `CONTEXT_RESTORE_UNSUPPORTED` on a device that cannot be
 * restored (WebGPU), and `CONTEXT_RESTORE_NOT_FORCED` for a loss this API did
 * not cause (the browser restores those on its own schedule).
 */
export function forceDeviceContextRestore(device: RenderDevice): boolean {
  if (device.disposed) throw new RenderDeviceError("Cannot restore the context of a disposed device", "DISPOSED_RESOURCE");
  const extension = loseContextExtension(device);
  if (!extension) {
    throw new RenderDeviceError(
      device.kind === "webgpu" ? "A destroyed WebGPU device cannot be restored; create a replacement device" : "This device cannot force a context restore",
      "CONTEXT_RESTORE_UNSUPPORTED", { backend: device.kind });
  }
  if (!rendererDeviceIsLost(device)) return false;
  if (!forcedLosses.has(device)) {
    throw new RenderDeviceError("The context was not lost by forceContextLoss; the browser restores it on its own", "CONTEXT_RESTORE_NOT_FORCED");
  }
  forcedLosses.delete(device);
  extension.restoreContext();
  return true;
}
