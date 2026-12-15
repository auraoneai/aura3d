import { describe, expect, it } from "vitest";
import { createRenderDevice, toHalfFloat } from "../../../packages/rendering/src";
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

describe("R187-036, R187-037 and R187-038 layered and multiple attachment mips", () => {
  it("copies an offset rectangle into one array mip while preserving the neighboring layer and other MRT attachments", async () => {
    const mock = createProofWebGPU();
    const device = await createRenderDevice({ backend: "webgpu", webgpu: mock.webgpu });
    try {
      const source = device.createRenderTarget({ width: 4, height: 3, depth: false });
      const destination = device.createRenderTarget({ width: 8, height: 6, mipLevelCount: 2, dimension: "2d-array", layers: 2, depth: false });
      await device.readRenderTargetPixels!({ target: source });
      const bytes = mock.textures[0]!.pixels;
      for (let layer = 0; layer < 2; layer++) {
        bytes.fill(100 + layer);
        await device.copyRenderTarget!({ source, destination, destinationMipLevel: 1, destinationLayer: layer });
      }
      bytes.fill(200, 4, 12);
      await device.copyRenderTarget!({ source, destination, destinationMipLevel: 1, destinationLayer: 1,
        region: { sourceX: 1, sourceY: 2, destinationX: 2, destinationY: 1, width: 2, height: 1 } });
      const expected = new Uint8Array(48).fill(101);
      expected.fill(200, 24, 32);
      expect(await device.readRenderTargetPixels!({ target: destination, layer: 1, mipLevel: 1 })).toEqual(expected);
      expect(await device.readRenderTargetPixels!({ target: destination, layer: 0, mipLevel: 1 })).toEqual(new Uint8Array(48).fill(100));
      const mrt = device.createRenderTarget({ width: 8, height: 6, mipLevelCount: 2, depth: false, colorAttachments: [{ format: "rgba8" }, { format: "rgba8" }] });
      await device.copyRenderTarget!({ source: destination, sourceMipLevel: 1, sourceLayer: 1, destination: mrt, destinationMipLevel: 1, destinationAttachment: 1 });
      expect(await device.readRenderTargetPixels!({ target: mrt, attachment: 1, mipLevel: 1 })).toEqual(expected);
      await expect(device.readRenderTargetPixels!({ target: mrt, attachment: 0, mipLevel: 1 })).rejects.toMatchObject({ code: "WEBGPU_RENDER_TARGET_MIPS_UNAVAILABLE" });
      destination.dispose();
      expect(destination.layerTargets!.every(layer => layer.disposed)).toBe(true);
    } finally { device.dispose(); }
  });

  it("allocates GL storage once and selects the matching cube face, layer, attachment and level", async () => {
    const { device, named } = createFormatGlDouble({ extensions: ["EXT_color_buffer_float"] });
    try {
      const cube = device.createRenderTarget({ width: 8, height: 8, dimension: "cube", format: "r16f", mipLevelCount: 4, depth: false });
      device.generateRenderTargetMipmaps(cube);
      const face = named("framebufferTexture2D").at(-1)!.args[2];
      expect(device.readRenderTargetPixelsSync({ target: cube, layer: 5, mipLevel: 2 })).toHaveLength(16);
      expect(named("framebufferTexture2D").at(-1)!.args[2]).toEqual(face);
      expect(named("framebufferTexture2D").at(-1)!.args[4]).toBe(2);
      const target = device.createRenderTarget({ width: 8, height: 6, dimension: "2d-array", layers: 3, depth: false, mipLevelCount: 3,
        colorAttachments: [{ format: "rgba8" }, { format: "rgba8" }] });
      device.generateRenderTargetMipmaps(target);
      const read = { target, layer: 2, attachment: 1, mipLevel: 1, x: 1, y: 1, width: 3, height: 2 };
      expect(await device.readRenderTargetPixels(read)).toEqual(device.readRenderTargetPixelsSync(read));
      expect(named("framebufferTextureLayer").slice(-2).map(call => call.args.slice(3))).toEqual([[1, 2], [1, 2]]);
      expect(named("texStorage2D").map(call => call.args[1])).toEqual([4]);
      expect(named("texStorage3D").map(call => call.args[1])).toEqual([3, 3]);
      expect(named("generateMipmap").map(call => call.args[0])).toEqual(["TEXTURE_CUBE_MAP", "TEXTURE_2D_ARRAY", "TEXTURE_2D_ARRAY"]);
    } finally { device.dispose(); }
  });
});

it("reads separate uint array IDs and all six R16F cube faces from a copied mip with padded rows", async () => {
  const mock = createProofWebGPU();
  const device = await createRenderDevice({ backend: "webgpu", webgpu: mock.webgpu });
  try {
    const ids = device.createRenderTarget({ width: 2, height: 1, format: "r32ui", dimension: "2d-array", layers: 2, depth: false });
    for (const layer of [0, 1]) await device.readRenderTargetPixels!({ target: ids, layer });
    new Uint32Array(mock.textures[0]!.pixels.buffer).set([0, 100, 0, 101]);
    for (const layer of [0, 1]) {
      const result = await device.readRenderTargetPixels!({ target: ids, layer, x: 1 });
      expect(result).toEqual(new Uint32Array([100 + layer, 0, 0, 1]));
    }

    const source = device.createRenderTarget({ width: 3, height: 3, format: "r16f", depth: false });
    const cube = device.createRenderTarget({ width: 6, height: 6, dimension: "cube", format: "r16f", depth: false, mipLevelCount: 2 });
    await device.readRenderTargetPixels!({ target: source });
    for (let face = 0; face < 6; face++) {
      new Uint16Array(mock.textures[1]!.pixels.buffer).fill(toHalfFloat(face + 1.5));
      await device.copyRenderTarget!({ source, destination: cube, destinationLayer: face, destinationMipLevel: 1 });
    }
    for (let face = 0; face < 6; face++) {
      const result = await device.readRenderTargetPixels!({ target: cube, layer: face, mipLevel: 1, x: 1, y: 1, width: 1, height: 2 });
      expect(result).toEqual(new Float32Array([face + 1.5, 0, 0, 1, face + 1.5, 0, 0, 1]));
    }
  } finally { device.dispose(); }
});
