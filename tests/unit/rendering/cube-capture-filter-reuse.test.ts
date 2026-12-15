import { describe, expect, it, vi } from "vitest";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { filterCapturedCube } from "../../../packages/rendering/src/environment/CubeCaptureFilter";

// 6.0 probe cost: every capture used to compile its own GGX filter program and pipeline (a recompile per frame for a
// cube camera capturing every frame) and, asynchronously, waited for the GPU queue after each of its 6 x mip copies.
describe("cube capture GGX filter", () => {
  const sourceCube = (device: MockRenderDevice) => device.createRenderTarget({ width: 1, height: 1, format: "rgba16f", dimension: "cube", depth: false, label: "probe-source" });

  it("compiles its program once per device and reuses it for every capture", async () => {
    const device = new MockRenderDevice();
    const compile = vi.spyOn(device, "createShaderProgram");
    const copies = vi.spyOn(device, "copyRenderTarget");
    try {
      const source = sourceCube(device);
      const first = await filterCapturedCube(device, source);
      const second = await filterCapturedCube(device, source);
      const third = await filterCapturedCube(device, source);
      expect(compile).toHaveBeenCalledTimes(1);
      // three captures of 6 faces (a 1 px cube has one level), none of which waits for the GPU queue.
      expect(copies).toHaveBeenCalledTimes(18);
      expect(copies.mock.calls.every(([options]) => options.waitForQueue === false)).toBe(true);
      for (const cube of [first, second, third]) cube.dispose();
      source.dispose();
      const other = new MockRenderDevice();
      const otherCompile = vi.spyOn(other, "createShaderProgram");
      (await filterCapturedCube(other, sourceCube(other))).dispose();
      expect(otherCompile).toHaveBeenCalledTimes(1);
      other.dispose();
    } finally { device.dispose(); }
  });
});
