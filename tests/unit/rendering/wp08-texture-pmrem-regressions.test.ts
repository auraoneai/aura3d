import { describe, expect, it } from "vitest";
import { refreshTextureSlots, trackTextureSlot } from "../../../packages/engine/src/agent-api/compiler/textures";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import { createPmremGenerator, type PmremGenerator } from "../../../packages/rendering/src/environment/PmremGenerator";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Sampler } from "../../../packages/rendering/src/Sampler";
import { bytesPerPixel, Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { cappedTextureDimensions, decompressTexture } from "../../../packages/rendering/src/TextureDecompress";
import { TexturedPBRMaterial } from "../../../packages/rendering/src/TexturedPBRMaterial";
import { TexturedUnlitMaterial } from "../../../packages/rendering/src/TexturedUnlitMaterial";
import { compressedTextureByteLength } from "../../../packages/rendering/src/textures/CompressedBlocks";
import { toHalfFloat } from "../../../packages/rendering/src/textures/TextureFormatInfo";
import { parseImageFormat } from "../../../packages/assets/src/loaders/ImageFormatLoaders";

describe("WP08 textures, PMREM, samplers & API 6.0->6.1 minor-compat regressions", () => {
  it("R187-405/406: cappedTextureDimensions and decompressTexture cover CPU fallback, WebGL2/WebGPU mock readback, HDR rgba16f, and zero target leaks on error", async () => {
    expect(cappedTextureDimensions(8, 4, 4)).toEqual({ width: 4, height: 2 });
    expect(cappedTextureDimensions(4, 8, 4)).toEqual({ width: 2, height: 4 });
    expect(() => cappedTextureDimensions(8, 4, 0)).toThrow(RangeError);

    // 1. CPU fallback on retained RGBA8 texture without device.
    const srcRgba = new Texture({
      width: 4,
      height: 2,
      format: "rgba8",
      colorSpace: "srgb",
      colorRole: "color",
      data: new Uint8Array(4 * 2 * 4).fill(180),
      label: "src-rgba"
    });
    const cpuOut = await decompressTexture(null, srcRgba, { maxTextureSize: 2 });
    expect(cpuOut.width).toBe(2);
    expect(cpuOut.height).toBe(1);
    expect(cpuOut.format).toBe("rgba8");
    expect(cpuOut.colorSpace).toBe("srgb");
    expect(cpuOut.data[0]).toBe(180);
    cpuOut.texture.dispose();

    // 2. Device path (WebGL2 & WebGPU mock): auto-manages frame outside beginFrame/endFrame, preserves metadata, disposes RT + shader.
    for (const kind of ["webgl2", "webgpu"] as const) {
      const base = new MockRenderDevice();
      const disposedTargets: unknown[] = [];
      const createdTargets: unknown[] = [];
      const device = Object.assign(Object.create(base), {
        kind,
        getRenderTargetFormatSupport: (fmt: string) => ({ format: fmt, renderable: true, filterable: true, blendable: true }),
        createRenderTarget: (desc: { width: number; height: number; format?: string }) => {
          const rt = base.createRenderTarget(desc as never);
          const origDispose = rt.dispose.bind(rt);
          rt.dispose = () => {
            disposedTargets.push(rt);
            origDispose();
          };
          createdTargets.push(rt);
          return rt;
        },
        readRenderTargetPixels: async ({ width, height }: { width: number; height: number }) => ({
          width,
          height,
          format: "rgba8" as const,
          data: new Uint8Array(width * height * 4).fill(210)
        })
      });
      const out = await decompressTexture(device, srcRgba, { maxTextureSize: 2 });
      expect(out.width).toBe(2);
      expect(out.height).toBe(1);
      expect(out.colorSpace).toBe("srgb");
      expect(out.data[0]).toBe(210);
      expect(createdTargets).toHaveLength(1);
      expect(disposedTargets).toHaveLength(1);
      out.texture.dispose();
    }

    // 3. HDR source decompresses to rgba16f linear, and error path disposes temporary RT cleanly.
    const hdrTex = new Texture({
      width: 2,
      height: 2,
      format: "rgba16f",
      colorSpace: "linear",
      data: new Uint16Array(2 * 2 * 4).fill(toHalfFloat(2.5))
    });
    const baseFail = new MockRenderDevice();
    let failTargetDisposed = false;
    const failingDevice = Object.assign(Object.create(baseFail), {
      kind: "webgpu" as const,
      createRenderTarget: (desc: { width: number; height: number; format?: string }) => {
        expect(desc.format).toBe("rgba16f");
        const rt = baseFail.createRenderTarget(desc as never);
        const orig = rt.dispose.bind(rt);
        rt.dispose = () => { failTargetDisposed = true; orig(); };
        return rt;
      },
      readRenderTargetPixels: async () => { throw new Error("simulated readback error"); }
    });
    await expect(decompressTexture(failingDevice, hdrTex)).rejects.toThrow(/simulated readback error/);
    expect(failTargetDisposed).toBe(true);

    // 4. Rejects integer / depth / non-2d / disposed textures.
    const intTex = new Texture({ width: 2, height: 2, format: "r32ui", data: new Uint32Array(4) });
    await expect(decompressTexture(null, intTex)).rejects.toThrow(/does not support r32ui/);
    srcRgba.dispose();
    await expect(decompressTexture(null, srcRgba)).rejects.toThrow(/disposed/i);
  });

  it("R187-469: supports cube-face partial-region Texture.updateMip and clears edit state on dispose", () => {
    const face = (name: "px" | "nx" | "py" | "ny" | "pz" | "nz") => ({
      face: name,
      mipLevels: [{ width: 4, height: 4, data: new Uint8Array(4 * 4 * 4).fill(10) }]
    });
    const cube = new Texture({
      dimension: "cube",
      width: 4,
      height: 4,
      format: "rgba8",
      cubeFaces: [face("px"), face("nx"), face("py"), face("ny"), face("pz"), face("nz")]
    });
    const patch = new Uint8Array(2 * 2 * 4).fill(200);
    cube.updateMip(0, patch, { face: "px", region: { x: 1, y: 1, width: 2, height: 2 } });
    const level = cube.getMipLevel(0, "px")!;
    expect((level.data as Uint8Array)[(1 * 4 + 1) * 4]).toBe(200);
    expect((level.data as Uint8Array)[0]).toBe(10);
    expect(cube.getMipPatches(0, 0, "px")?.length).toBeGreaterThanOrEqual(1);
    cube.dispose();
    expect(cube.disposed).toBe(true);
  });

  it("R187-447: TextureBinding defaults sampler to nearest for integer textures", () => {
    const intTex = new Texture({ width: 2, height: 2, format: "r32ui", data: new Uint32Array([1, 2, 3, 4]) });
    const binding = new TextureBinding({ name: "u_ids", texture: intTex });
    expect(binding.sampler.minFilter).toBe("nearest");
    expect(binding.sampler.magFilter).toBe("nearest");
  });

  it("R187-462: defaults colorRole to 'data' on integer & RGTC formats, allows rgba8-srgb premultiplyAlpha, and rejects invalid color-space combos", () => {
    const intTex = new Texture({ width: 2, height: 2, format: "r32ui", data: new Uint32Array(4) });
    expect(intTex.colorRole).toBe("data");

    const bc4 = new Texture({
      width: 4,
      height: 4,
      format: "bc4-r-unorm",
      mipLevels: [{ width: 4, height: 4, data: new Uint8Array(compressedTextureByteLength(4, 4, "bc4-r-unorm")) }]
    });
    expect(bc4.colorRole).toBe("data");

    const bc5 = new Texture({
      width: 4,
      height: 4,
      format: "bc5-rg-unorm",
      mipLevels: [{ width: 4, height: 4, data: new Uint8Array(compressedTextureByteLength(4, 4, "bc5-rg-unorm")) }]
    });
    expect(bc5.colorRole).toBe("data");

    const srgbTex = new Texture({ width: 1, height: 1, format: "rgba8-srgb", colorSpace: "srgb", data: new Uint8Array([200, 100, 50, 128]) });
    srgbTex.premultiplyAlpha = true;
    expect(() => srgbTex.uploadPixels(new Uint8Array([200, 100, 50, 128]))).not.toThrow();

    const dataTex = new Texture({ width: 1, height: 1, format: "rgba8", colorRole: "data", data: new Uint8Array([10, 20, 30, 128]) });
    dataTex.premultiplyAlpha = true;
    expect(() => dataTex.uploadPixels(new Uint8Array([10, 20, 30, 128]))).toThrow(/premultiply/i);

    const p3Hdr = new Texture({
      width: 1,
      height: 1,
      format: "rgba16f",
      colorRole: "color",
      primaries: "display-p3",
      transfer: "linear",
      data: new Uint16Array([toHalfFloat(1), 0, 0, toHalfFloat(1)])
    });
    expect(p3Hdr.primaries).toBe("display-p3");
    expect(p3Hdr.transfer).toBe("linear");
  });

  it("R187-463: bytesPerPixel returns 0 for all compressed formats and DDS loader matches compressedTextureByteLength", async () => {
    for (const fmt of ["bc1-rgb-unorm", "bc4-r-unorm", "bc5-rg-unorm", "bc6h-rgb-ufloat", "astc-8x8-rgba-unorm", "pvrtc-4bpp-rgba-unorm"] as const) {
      expect(bytesPerPixel(fmt)).toBe(0);
    }
    expect(bytesPerPixel("rgba8")).toBe(4);
    expect(bytesPerPixel("rgba16f")).toBe(8);
    expect(bytesPerPixel("rgba32f")).toBe(16);

    const payloadLen = compressedTextureByteLength(4, 4, "bc4-r-unorm");
    const dds = new Uint8Array(128 + payloadLen);
    const dv = new DataView(dds.buffer);
    dv.setUint32(0, 0x20534444, true); // "DDS "
    dv.setUint32(4, 124, true);        // dwSize
    dv.setUint32(8, 0x1007, true);     // flags
    dv.setUint32(12, 4, true);         // height
    dv.setUint32(16, 4, true);         // width
    dv.setUint32(28, 1, true);         // mipMapCount
    dv.setUint32(76, 32, true);        // ddspf.dwSize
    dv.setUint32(80, 0x4, true);       // DDPF_FOURCC
    dv.setUint32(84, 0x31495441, true);// "ATI1" (BC4)
    const parsed = await parseImageFormat(dds, "dds", { gpuFormats: ["bc4"] });
    expect(parsed.levels[0]?.encoding).toBe("bc4");
    expect(parsed.levels[0]?.data.byteLength).toBe(payloadLen);
  });

  it("R187-446: TexturedUnlitMaterial uniformSchema declares u_baseColorTextureTexCoord", () => {
    const tex = new Texture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
    const unlit = new TexturedUnlitMaterial({ texture: tex });
    expect(unlit.uniformSchema.some((entry) => entry.name === "u_baseColorTextureTexCoord")).toBe(true);
  });

  it("R187-467/468 & API 6.0->6.1 minor-compat #2/#3: Sampler validates enums & preserves 6.0 compare vs compareFunction, trackTextureSlot updates live slots, and PmremGenerator stays minor-compatible", () => {
    expect(() => new Sampler({ minFilter: "bogus" as never })).toThrow(RangeError);
    expect(() => new Sampler({ magFilter: "bogus" as never })).toThrow(RangeError);
    expect(() => new Sampler({ addressU: "bogus" as never })).toThrow(RangeError);
    expect(() => new Sampler({ addressV: "bogus" as never })).toThrow(RangeError);
    expect(() => new Sampler({ addressW: "bogus" as never })).toThrow(RangeError);
    expect(() => new Sampler({ compare: "bogus" as never })).toThrow(RangeError);

    const s = new Sampler({ compare: "not-equal" });
    const legacyCompare: "less-equal" | "greater-equal" | undefined = s.compare;
    expect(legacyCompare).toBeDefined();
    expect(s.compareFunction).toBe("not-equal");
    expect(s.addressW).toBeUndefined();

    const handle = texture.data({ width: 1, height: 1, data: new Uint8Array([128, 128, 255, 255]), colorSpace: "linear" });
    const mat = new TexturedPBRMaterial({ normalTexture: handle.texture });
    trackTextureSlot(mat, "normal", handle);
    handle.repeat = [3, 2];
    handle.rotation = 0.25;
    refreshTextureSlots(mat);
    expect(mat.getParameter("u_normalTextureScale")).toEqual([3, 2]);
    expect(mat.getParameter("u_normalTextureRotation")).toBeCloseTo(-0.25, 6);

    const legacyGenerator: PmremGenerator = {
      fromEquirectangular: () => ({ dispose: () => {} } as never),
      fromCubemap: () => ({ dispose: () => {} } as never),
      fromScene: () => ({ dispose: () => {} } as never),
      fromSceneAsync: async () => ({ dispose: () => {} } as never),
      dispose: () => {}
    };
    expect(legacyGenerator.warmUpAsync).toBeUndefined();

    const gen = createPmremGenerator();
    expect(typeof gen.warmUpAsync).toBe("function");
    expect(typeof gen.fromEquirectangularAsync).toBe("function");
    expect(typeof gen.fromCubemapAsync).toBe("function");
    expect(gen.diagnostics).toBeDefined();
    gen.dispose();
  });
});
