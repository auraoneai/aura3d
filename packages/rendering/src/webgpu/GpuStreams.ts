/**
 * GPU-resident draw streams (RenderItem.gpuStreams): resolve a producer-owned native `GPUBuffer` to a RenderBuffer the
 * WebGPU device can bind as a vertex / instance stream, without copying it through the CPU.
 */
import type { RenderBuffer, RenderDevice } from "../RenderDevice";
import type { GpuStreamBuffer, RenderItem } from "../contracts/renderItem";

/** The device surface that can borrow a producer's native vertex buffer (WebGPUDevice). */
export interface GpuStreamBorrowingDevice {
  readonly nativeGpuDevice: object;
  borrowNativeVertexBuffer(native: object, byteLength: number): RenderBuffer;
}

function borrowingDevice(device: RenderDevice): (RenderDevice & GpuStreamBorrowingDevice) | undefined {
  if (device.kind !== "webgpu") return undefined;
  const candidate = device as RenderDevice & Partial<GpuStreamBorrowingDevice>;
  return typeof candidate.borrowNativeVertexBuffer === "function" ? candidate as RenderDevice & GpuStreamBorrowingDevice : undefined;
}

/** Bind `stream` on `device`, or `undefined` when the device is not the WebGPU device that produced it. */
export function resolveGpuStreamBuffer(device: RenderDevice, stream: GpuStreamBuffer | undefined): RenderBuffer | undefined {
  if (!stream) return undefined;
  const owner = borrowingDevice(device);
  if (!owner) return undefined;
  let native: object;
  try { native = owner.nativeGpuDevice; } catch { return undefined; }
  if (native !== stream.producer) return undefined;
  return owner.borrowNativeVertexBuffer(stream.native, stream.byteLength);
}

/** The bound GPU streams of one draw, after the device check. */
export interface ResolvedGpuStreams {
  readonly vertex?: RenderBuffer;
  readonly instanceMatrices?: RenderBuffer;
  readonly instanceColors?: RenderBuffer;
}

/** Resolve every stream of `item`; `undefined` when none applies on this device. */
export function resolveItemGpuStreams(device: RenderDevice, item: RenderItem): ResolvedGpuStreams | undefined {
  const streams = item.gpuStreams;
  if (!streams) return undefined;
  // The producer's records must be the slot-0 layout of `geometry`: same vertex count and stride means the same byte length.
  const vertex = streams.vertex && streams.vertex.byteLength === item.geometry.vertexBuffer.byteLength
    ? resolveGpuStreamBuffer(device, streams.vertex) : undefined;
  const instanceMatrices = item.instanceTransforms ? resolveGpuStreamBuffer(device, streams.instanceMatrices) : undefined;
  const instanceColors = instanceMatrices && item.instanceColors ? resolveGpuStreamBuffer(device, streams.instanceColors) : undefined;
  if (!vertex && !instanceMatrices) return undefined;
  return {
    ...(vertex ? { vertex } : {}),
    ...(instanceMatrices ? { instanceMatrices } : {}),
    ...(instanceColors ? { instanceColors } : {})
  };
}
