import { describe, expect, it } from "vitest";
import { createRenderDevice } from "../../../packages/rendering/src";
import { createFormatGlDouble } from "./parity-format-gl-double";
import { createProofWebGPU } from "./webgpu-rtt-mock";

describe("R187-056 and R187-064 subresource transfers", () => {
  it("copies an NPOT mip, patches only the requested row and preserves base pixels and padding", async () => {
    const mock = createProofWebGPU();
    const device = await createRenderDevice({ backend: "webgpu", webgpu: mock.webgpu });
    try {
      const source = device.createRenderTarget({ width: 3, height: 2, depth: false });
      const destination = device.createRenderTarget({ width: 7, height: 5, mipLevelCount: 3, depth: false });
      await device.readRenderTargetPixels!({ target: source });
      mock.textures[0]!.pixels.set([10, 0, 0, 255, 20, 0, 0, 255, 30, 0, 0, 255, 40, 0, 0, 255, 50, 0, 0, 255, 60, 0, 0, 255]);
      await expect(device.readRenderTargetPixels!({ target: destination, mipLevel: 1 }))
        .rejects.toMatchObject({ code: "WEBGPU_RENDER_TARGET_MIPS_UNAVAILABLE" });
      await device.copyRenderTarget!({ source, destination, destinationMipLevel: 1 });
      const pixels = await device.readRenderTarget!({ target: destination, mipLevel: 1 });
      expect(Array.from(pixels).filter((_, i) => i % 4 === 0)).toEqual([40, 50, 60, 10, 20, 30]);
      const region = { sourceX: 2, sourceY: 1, destinationX: 1, destinationY: 0, width: 1, height: 1 };
      await device.copyRenderTarget!({ source, destination, destinationMipLevel: 1, region });
      expect(Array.from(await device.readRenderTargetPixels!({ target: destination, mipLevel: 1, x: 1, y: 0, width: 1 })))
        .toEqual([30, 0, 0, 255, 20, 0, 0, 255]);
      expect((await device.readRenderTargetPixels!({ target: destination }))[0]).toBe(0);
      await device.copyRenderTarget!({ source: destination, sourceMipLevel: 1, destination: source });
      expect(mock.textures[0]!.pixels[16]).toBe(30);
      const before = mock.events.length;
      await expect(device.copyRenderTarget!({ source, destination, destinationMipLevel: 1, region: { ...region, destinationY: 2 } }))
        .rejects.toMatchObject({ code: "INVALID_RESOURCE_COPY" });
      await expect(device.copyRenderTarget!({ source: destination, destination, sourceMipLevel: 1, destinationMipLevel: 1 }))
        .rejects.toMatchObject({ code: "RENDER_ATTACHMENT_HAZARD" });
      await expect(device.readRenderTargetPixels!({ target: destination, mipLevel: 1, width: 4 }))
        .rejects.toMatchObject({ code: "READBACK_OUT_OF_BOUNDS" });
      await expect(device.readRenderTargetPixels!({ target: destination, mipLevel: 3 }))
        .rejects.toMatchObject({ code: "INVALID_RENDER_ATTACHMENT" });
      await expect(device.readRenderTargetPixels!({ target: destination, layer: 1 }))
        .rejects.toMatchObject({ code: "INVALID_RENDER_ATTACHMENT" });
      expect(mock.events.length).toBe(before);
      device.setRenderTarget(destination);
      device.beginFrame(7, 5);
      device.clear([1, 0, 0, 1]);
      device.endFrame();
      device.setRenderTarget(null);
      await expect(device.readRenderTargetPixels!({ target: destination, mipLevel: 1 }))
        .rejects.toMatchObject({ code: "WEBGPU_RENDER_TARGET_MIPS_UNAVAILABLE" });
    } finally { device.dispose(); }
  });

  it("keeps the attachment number and layer independent and rejects stale layers", async () => {
    const { device } = createFormatGlDouble();
    const target = device.createRenderTarget({ width: 4, height: 4, dimension: "2d-array", layers: 3, depth: false });
    try {
      expect(device.readRenderTargetPixelsSync({ target, layer: 2 })).toHaveLength(64);
      await expect(device.readRenderTargetPixels({ target, layer: 3 })).rejects.toMatchObject({ code: "INVALID_RENDER_ATTACHMENT" });
      await expect(device.readRenderTargetPixels({ target, layer: 2, attachment: 1 })).rejects.toMatchObject({ code: "INVALID_RENDER_ATTACHMENT" });
      target.layerTargets![1]!.dispose();
      await expect(device.readRenderTargetPixels({ target, layer: 1 })).rejects.toMatchObject({ code: "INVALID_RENDER_ATTACHMENT" });
    } finally { device.dispose(); }
  });

  it("uses temporary WebGL mip framebuffers for sync, async and region copies", async () => {
    const { device, named } = createFormatGlDouble();
    try {
      const source = device.createRenderTarget({ width: 8, height: 4, depth: false, mipLevelCount: 4 });
      const destination = device.createRenderTarget({ width: 4, height: 4, depth: false, mipLevelCount: 3 });
      const before = named("deleteFramebuffer").length;
      expect(device.readRenderTargetPixelsSync({ target: source, mipLevel: 2 })).toHaveLength(8);
      expect(await device.readRenderTargetPixels({ target: source, mipLevel: 1 })).toHaveLength(32);
      await device.copyRenderTarget({ source, destination, sourceMipLevel: 1, destinationMipLevel: 2,
        region: { sourceX: 2, sourceY: 1, destinationX: 0, destinationY: 0, width: 1, height: 1 } });
      expect(named("blitFramebuffer").at(-1)!.args.slice(0, 8)).toEqual([2, 1, 3, 2, 0, 0, 1, 1]);
      expect(named("framebufferTexture2D").slice(-4).map(call => call.args[4])).toEqual([2, 1, 1, 2]);
      expect(named("deleteFramebuffer").length - before).toBe(4);
      expect(() => device.readRenderTargetPixelsSync({ target: source, mipLevel: 2, x: 2, width: 1 })).toThrow(/bounds/);
      expect(named("deleteFramebuffer").length - before).toBe(4);
    } finally { device.dispose(); }
  });
});
