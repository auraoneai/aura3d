/**
 * What a render device hands the engine's own direct encoders (`RigidDraws.ts`): the native device, a buffer's native
 * handle and a render pass of its own in the open draw batch. A buffer handle read here is only read by
 * the GPU, so, unlike `WebGPUDevice.getNativeBuffer`, the buffer keeps its CPU shadow. Registered by `WebGPUDevice`; a
 * module that draws directly needs no import of the device itself.
 */
import type { RenderBuffer, RenderCommandState, RenderTarget } from "../RenderDevice";
import type { DirectRigidDraw } from "./RigidDraws";

/** Single-sample colour and depth attachments of the active target, and how its pending clear is done. */
export interface NativeTargetSurface {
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
}

export interface NativeDrawAccess {
  readonly device: object;
  handle(buffer: RenderBuffer): object;
  /** One colour attachment, one sample, sampleable depth, and no viewport or scissor of its own. */
  drawable(target: RenderTarget): boolean;
  /** `drawable`, for a target whose depth only this pass tests against. */
  attachable(target: RenderTarget): boolean;
  /** `encodeRigidDraws` with the shadow-map program: a pass that also runs on WebGL2 reaches the encoder through the device. */
  drawShadowCasters(target: RenderTarget, draws: readonly DirectRigidDraw[], uniforms: Float32Array, states: readonly RenderCommandState[], zeroToOne: boolean): void;
  /** Changes with every frame. All of a frame's batches are submitted before the next frame begins. */
  readonly epoch: number;
  /**
   * Record `draws` draws into the active target on the encoder of the open draw batch, which is submitted when its window
   * closes. `encode` begins and ends its own render pass and returns the buffers it reads.
   */
  record(target: RenderTarget, draws: number, encode: (encoder: unknown, surface: NativeTargetSurface) => Iterable<object>): void;
}

const devices = new WeakMap<object, NativeDrawAccess>();
export function registerNativeDrawAccess(device: object, access: NativeDrawAccess): void { devices.set(device, access); }
export function nativeDrawAccess(device: object): NativeDrawAccess | undefined { return devices.get(device); }
