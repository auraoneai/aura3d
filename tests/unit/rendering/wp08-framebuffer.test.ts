import { describe, expect, it, vi } from "vitest";
import { getRenderAttachmentIdentity, MockRenderDevice, MockRenderTarget, type RenderDevice, type RenderDeviceDiagnostics } from "../../../packages/rendering/src/RenderDevice";
import { copyFramebuffer } from "../../../packages/rendering/src/renderer/FramebufferCopy";
import { decodeTextureStorage, expandPackedRGBA, listColorTextureFormats, packRGBA4444, packRGBA5551, textureFormatInfo, unpackRGBA4444, unpackRGBA5551 } from "../../../packages/rendering/src/textures/TextureFormatInfo";
import { assertTextureFormatUsage, getTextureFormatCapabilities, type TextureFormatUsage } from "../../../packages/rendering/src/textures/TextureFormatUsage";
import { webgpuRenderTargetFormatSupport } from "../../../packages/rendering/src/webgpu/ColorFormats";
import { createRenderTarget, resizeRenderTarget } from "../../../packages/engine/src/public/renderTarget";

vi.mock("@aura3d/rendering", async () => import("../../../packages/rendering/src/RenderDevice"));

describe("WP08 framebuffer transfers", () => {
  it("refreshes depth and color views, retaining the active slice and invalidating old leases", async () => {
    const device = new MockRenderDevice();
    const host = { device };
    const original = createRenderTarget(host, { width: 2, height: 2, dimension: "3d", depth: "texture", layers: 4 });
    device.setRenderTarget(original.layerTargets![2]!);
    expect(() => resizeRenderTarget(host, original, 4, 3, 1)).toThrow(/active/);
    expect(original.disposed).toBe(false);
    const next = resizeRenderTarget(host, original, 4, 3, 3);
    expect(device.getRenderTarget()).toBe(next.layerTargets![2]);
    expect(next.depthTexture).toMatchObject({ dimension: "2d-array", layers: 3 });
    expect(original.layerTargets!.every(t => t.disposed)).toBe(true);
    expect(original.depthTexture!.disposed).toBe(true);
    expect(() => device.setRenderTarget(original.layerTargets![0]!)).toThrow();
    const colors = [[1, 0, 0, 1], [0, 1, 0, 1], [0, 0, 1, 1]] as const;
    for (const [index, slice] of next.layerTargets!.entries()) {
      expect(getRenderAttachmentIdentity(slice, "depth").layer).toBe(index);
      device.setRenderTarget(slice);
      device.beginFrame(4, 3);
      device.clear(colors[index]!);
      device.endFrame();
    }
    for (let layer = 0; layer < 3; ++layer) {
      const data = await device.readRenderTarget({ target: next, layer });
      expect([...data.slice(0, 4)]).toEqual(colors[layer]!.map(v => v * 255));
    }
    device.setRenderTarget(null);
    next.dispose();
    device.dispose();
  });

  it("copies a 3 by 5 asymmetric patch after MSAA without disturbing the border or reading pixels", async () => {
    const device = new MockRenderDevice();
    const renderer = { device, renderAsync: vi.fn() };
    const source = device.createRenderTarget({ width: 8, height: 8, sampleCount: 4 }) as MockRenderTarget;
    const destination = device.createRenderTarget({ width: 8, height: 8 }) as MockRenderTarget;
    source.colorPixels.forEach((_, i, data) => { data[i] = i; });
    destination.colorPixels.fill(47);
    device.setRenderTarget(source);
    const region = { sourceX: 3, sourceY: 1, width: 3, height: 5, destinationX: 1, destinationY: 2 };
    await copyFramebuffer(renderer, 8, 8, { phase: "after-resolve", destination, region });
    const expected = new Uint8Array(256).fill(47);
    for (let y = 0; y < 5; y++) expected.set(source.colorPixels.slice(44 + y * 32, 56 + y * 32), 68 + y * 32);
    expect(destination.colorPixels).toEqual(expected);
    expect(device.counters().readbacks).toBe(0);
    device.setRenderTarget(destination);
    await expect(copyFramebuffer(renderer, 8, 8, { phase: "after-resolve", destination })).rejects.toMatchObject({ code: "RENDER_ATTACHMENT_HAZARD" });
    device.dispose();
  });

  it("stages one frame, presents after the copy, and cleans up on a held frame", async () => {
    const device = new MockRenderDevice();
    const destination = device.createRenderTarget({ width: 4, height: 4 });
    const renderAsync = vi.fn().mockResolvedValue({} as RenderDeviceDiagnostics);
    const present = vi.spyOn(device, "presentRenderTarget").mockImplementation(() => {});
    const copy = vi.spyOn(device, "copyRenderTarget");
    const capture = () => copyFramebuffer({ device, renderAsync }, 4, 4, { phase: "before-present", destination, frame: { source: [] } });
    await capture();
    expect(copy.mock.invocationCallOrder[0]!).toBeLessThan(present.mock.invocationCallOrder[0]!);
    expect(present.mock.calls[0]![0].disposed).toBe(true);
    renderAsync.mockResolvedValue({ pendingProgramDraws: { presentationHeld: true } });
    await expect(capture()).rejects.toMatchObject({ code: "FRAMEBUFFER_CAPTURE_INCOMPLETE" });
    expect(renderAsync.mock.calls[1]![0].target.disposed).toBe(true);
    expect(present).toHaveBeenCalledTimes(1);
    device.dispose();
  });
});

describe("WP08 packed input and per-usage capabilities", () => {
  it("routes packed channels explicitly", () => {
    expect(packRGBA4444(1, 0, 0.4, 1)).toBe(0xf06f);
    expect(unpackRGBA4444(0xf06f)).toEqual([1, 0, 0.4, 1]);
    expect(packRGBA5551(1, 0, 1, 0)).toBe(0xf83e);
    expect(unpackRGBA5551(0xf83e)).toEqual([1, 0, 1, 0]);
    expect([...expandPackedRGBA(new Uint16Array([0xf06f]), "rgba4444", [2, 1, 0, 3])]).toEqual([102, 0, 255, 255]);
    expect([...expandPackedRGBA(new Uint16Array([0x07c1]), "rgba5551")]).toEqual([0, 255, 0, 255]);
  });
  it("checks all format usages without submission and preserves uint32 and HDR values", () => {
    const device = Object.assign(new MockRenderDevice(), { getRenderTargetFormatSupport: (format: string) => webgpuRenderTargetFormatSupport(format, new Set()) });
    const host: { device: RenderDevice } = { device };
    expect(listColorTextureFormats()).toHaveLength(32);
    for (const { format } of listColorTextureFormats()) {
      const caps = getTextureFormatCapabilities(host, format);
      expect(caps.sample).toBe(true);
      for (const usage of Object.keys(caps) as TextureFormatUsage[]) {
        const verify = () => assertTextureFormatUsage(host, format, usage);
        if (caps[usage]) expect(verify).not.toThrow();
        else expect(verify).toThrow(expect.objectContaining({ code: "UNSUPPORTED_TEXTURE_FORMAT_USAGE" }));
      }
    }
    expect(getTextureFormatCapabilities(host, "rgb9e5")).toMatchObject({ sample: true, copy: false, render: false });
    expect(getTextureFormatCapabilities(host, "r32ui")).toMatchObject({ filter: false, blend: false, resolve: false, copy: true });
    expect(getTextureFormatCapabilities(host, "rgba8").resolve).toBe(true);
    for (const [format, values] of [["r32ui", new Uint32Array([4000000000])], ["r32f", new Float32Array([5.5])]] as const) {
      expect(decodeTextureStorage(textureFormatInfo(format)!, new Uint8Array(values.buffer), 1, 1, 4, false)[0]).toBe(values[0]);
    }
    device.dispose();
  });
});
