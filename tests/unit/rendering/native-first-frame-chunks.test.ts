import { expect, it, vi } from "vitest";
import type { RenderTarget } from "../../../packages/rendering/src/RenderDevice";

const loaded = vi.hoisted(() => ({ cells: vi.fn(), neutral: vi.fn() }));
vi.mock("../../../packages/rendering/src/post/ColorCells", async original => {
  loaded.cells();
  return original();
});
vi.mock("../../../packages/rendering/src/environment/neutralEmbedded", async original => {
  loaded.neutral();
  return original();
});

it("keeps color reduction out of both device imports until a cell output is requested", async () => {
  const { WebGL2Device } = await import("../../../packages/rendering/src/WebGL2Device");
  const { WebGPUDevice } = await import("../../../packages/rendering/src/WebGPUDevice");
  expect(loaded.cells).not.toHaveBeenCalled();
  const invalid = { width: 1, height: 1 } as RenderTarget;
  for (const prototype of [WebGL2Device.prototype, WebGPUDevice.prototype]) {
    await expect(prototype.reduceColorCells(invalid, invalid)).rejects.toThrow(RangeError);
  }
  expect(loaded.cells).toHaveBeenCalledOnce();
});

it("loads the neutral payload with the preset loader, never with the cache itself", async () => {
  await import("../../../packages/rendering/src/environment/EnvironmentCache");
  expect(loaded.neutral).not.toHaveBeenCalled();
  const { readEmbeddedNeutralKtx2 } = await import("../../../packages/rendering/src/environment/neutralEmbeddedLoader");
  expect(loaded.neutral).toHaveBeenCalledOnce();
  expect((await readEmbeddedNeutralKtx2()).subarray(0, 4)).toEqual(new Uint8Array([0xab, 0x4b, 0x54, 0x58]));
});
