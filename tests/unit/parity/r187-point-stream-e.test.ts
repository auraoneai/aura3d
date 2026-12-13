import { expect, it, vi } from "vitest";
import { MockRenderDevice, type RenderItem } from "@aura3d/rendering";
import { points, pointStreamOf } from "../../../packages/engine/src/agent-api/index.js";
import { createRuntimeNodeHandle } from "../../../packages/engine/src/agent-api/app/runtimeNodes.js";
import { pointsNodeHandler } from "../../../packages/engine/src/agent-api/compiler/lines.js";
import type { SceneCompileContext } from "../../../packages/engine/src/contracts/compiler.js";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags.js";

it("R187-423 publishes 17 of 1024 leased points, then draws and uploads only the updated four", () => {
  const node = points.stream({ capacity: 1024, runtime: { id: "cloud" } }).toJSON() as never;
  const handle = createRuntimeNodeHandle(node, { id: "cloud" });
  const ctx = {
    flags: resolveQrFlags({ options: "A3D_PARITY_LINES" }), canvas: { width: 16, height: 16 }
  } as unknown as SceneCompileContext;
  const items: RenderItem[] = [];
  const out = { feature() {}, addItems(next: readonly RenderItem[]) { items.push(...next); } } as never;
  const device = new MockRenderDevice();
  const updateBuffer = vi.spyOn(device, "updateBuffer");
  pointsNodeHandler.compile(node, ctx, out);
  try {
    const stream = pointStreamOf(handle);
    const lease = stream.lease();
    lease.positions.set(Float32Array.from({ length: 17 * 3 }, (_, i) => i));
    lease.commit(17);
    pointsNodeHandler.update!(node, handle, ctx, out, 0);
    expect(items[0]?.drawRange).toEqual({ start: 0, count: 17 });
    const buffer = items[0]!.geometry.vertexBuffer;
    buffer.upload(device);
    updateBuffer.mockClear();
    lease.positions.fill(1, 0, 4 * 3);
    lease.commit(4);
    pointsNodeHandler.update!(node, handle, ctx, out, 0);
    expect(items[1]?.drawRange).toEqual({ start: 0, count: 4 });
    expect(items[1]?.geometry.vertexBuffer).toBe(buffer);
    buffer.upload(device);
    expect(updateBuffer).toHaveBeenCalledTimes(1);
    expect(updateBuffer.mock.calls[0]![1]).toBe(0);
    expect(updateBuffer.mock.calls[0]![2].byteLength).toBe(4 * 3 * Float32Array.BYTES_PER_ELEMENT);
  } finally {
    pointsNodeHandler.dispose!(node);
    device.dispose();
  }
});
