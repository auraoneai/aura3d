import type { WebGL2Device } from "../WebGL2Device";
import type { executePostGraphWebGL2 } from "./LegacyPost";

// Synchronous draw paths must recognize the actual constructor and the original
// methods even if a caller replaces them before creating the first device.
// Capture these when the WebGL module evaluates, including on a direct import.
// A WebGPU-only app can then leave the entire GL implementation unloaded.
interface DeviceIdentity {
  readonly ctor: typeof WebGL2Device;
  readonly methods: Readonly<Record<string, PropertyDescriptor>>;
  readonly executePostGraphWebGL2: typeof executePostGraphWebGL2;
}

export let webgl2Identity: DeviceIdentity | undefined;

export function registerWebGL2Identity(ctor: typeof WebGL2Device, execute: typeof executePostGraphWebGL2): void {
  webgl2Identity = { ctor, methods: Object.getOwnPropertyDescriptors(ctor.prototype), executePostGraphWebGL2: execute };
}

export function isWebGL2Device(device: unknown): device is WebGL2Device {
  return webgl2Identity !== undefined && device instanceof webgl2Identity.ctor;
}
