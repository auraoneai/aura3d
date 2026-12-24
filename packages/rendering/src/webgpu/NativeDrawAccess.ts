/**
 * What a render device hands the engine's own direct encoders (`RigidDraws.ts`): the native device, a buffer's native
 * handle, a frame-local lease of a target's attachments and the draw counter. A buffer handle read here is only read by
 * the GPU, so, unlike `WebGPUDevice.getNativeBuffer`, the buffer keeps its CPU shadow. Registered by `WebGPUDevice`; a
 * module that draws directly needs no import of the device itself.
 */
import type { RenderBuffer, RenderTarget } from "../RenderDevice";

/** Single-sample colour and depth attachments of the active target, valid until one submission. */
export interface NativeTargetLease {
  readonly colorView: unknown;
  readonly depthAttachmentView: unknown;
  readonly colorFormat: string;
  readonly depthFormat: string;
  readonly width: number;
  readonly height: number;
  readonly generation: number;
  readonly loadOp: "clear" | "load";
  readonly clearColor: readonly [number, number, number, number];
  readonly depthClearValue: number;
  readonly stencilClearValue: number;
  submit(commands: readonly unknown[], readResources?: readonly object[]): void;
}

export interface NativeDrawAccess {
  readonly device: object;
  handle(buffer: RenderBuffer): object;
  /** One colour attachment, one sample, sampleable depth, and no viewport or scissor of its own. */
  drawable(target: RenderTarget): boolean;
  lease(target: RenderTarget): NativeTargetLease;
  /** Add draws that were encoded directly to the device's frame counters. */
  counted(draws: number): void;
}

const devices = new WeakMap<object, NativeDrawAccess>();
export function registerNativeDrawAccess(device: object, access: NativeDrawAccess): void { devices.set(device, access); }
export function nativeDrawAccess(device: object): NativeDrawAccess | undefined { return devices.get(device); }
