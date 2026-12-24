/**
 * What a render device hands the engine's own direct encoders: the native device, a buffer's native handle and the draw
 * counter. A handle read here is only read by the GPU, so, unlike `WebGPUDevice.getNativeBuffer`, the buffer keeps its
 * CPU shadow. Registered by `WebGPUDevice`; a module that draws directly needs no import of the device itself.
 */
import type { RenderBuffer } from "../RenderDevice";

export interface NativeDrawAccess {
  readonly device: object;
  handle(buffer: RenderBuffer): object;
  /** Add draws that were encoded directly to the device's frame counters. */
  counted(draws: number): void;
}

const devices = new WeakMap<object, NativeDrawAccess>();
export function registerNativeDrawAccess(device: object, access: NativeDrawAccess): void { devices.set(device, access); }
export function nativeDrawAccess(device: object): NativeDrawAccess | undefined { return devices.get(device); }
