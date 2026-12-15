import { webgl2Identity } from "../webgl2/DeviceIdentity";
import type { WebGL2Device } from "../WebGL2Device";
import type { RenderDevice } from "../RenderDevice";

/** Capability and method identity only, never proof of a safe draw. */
export function combinedWebGLDevice(device: RenderDevice): device is WebGL2Device {
  try {
    if (!webgl2Identity) return false;
    // Do not bypass application overrides of these public entry points.
    const { ctor: WebGL2Device, methods } = webgl2Identity;
    const tryCombined = methods.tryMultiDrawElementsInstanced?.value;
    const supportsCombined = methods.supportsMultiDrawElementsInstanced?.value;
    return device instanceof WebGL2Device && Object.getPrototypeOf(device) === WebGL2Device.prototype
      && device.tryMultiDrawElementsInstanced === tryCombined && device.supportsMultiDrawElementsInstanced === supportsCombined
      && !device.disposed && !device.contextLost && supportsCombined.call(device);
  } catch { return false; }
}
