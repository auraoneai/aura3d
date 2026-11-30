/**
 * three.js r187 parity (s11): the WebGL2 device allocates, clears and reads back every colour format of the shared
 * table with the storage the WebGL2 specification names, and refuses a format it cannot render into with the typed
 * `RenderTargetFormatError`. These tests run against a recording GL double; the rendered values are checked on
 * software WebGL2 in `tests/browser/parity-render-target-formats.spec.ts`.
 */
import { describe, expect, it } from "vitest";
import { RenderDeviceError, RenderTargetFormatError } from "../../../packages/rendering/src";
import { createFormatGlDouble } from "./parity-format-gl-double";

const FLOAT = ["EXT_color_buffer_float"];

describe("WebGL2 render-target colour formats", () => {
  it("allocates each new format with its sized internal format, pixel format and pixel type", () => {
    const { device, named } = createFormatGlDouble({ extensions: FLOAT });
    const cases: readonly [string, string, string, string][] = [
      ["r8", "R8", "RED", "UNSIGNED_BYTE"],
      ["rg8", "RG8", "RG", "UNSIGNED_BYTE"],
      ["rgba8-srgb", "SRGB8_ALPHA8", "RGBA", "UNSIGNED_BYTE"],
      ["r16f", "R16F", "RED", "HALF_FLOAT"],
      ["rg16f", "RG16F", "RG", "HALF_FLOAT"],
      ["rg32f", "RG32F", "RG", "FLOAT"],
      ["r11f_g11f_b10f", "R11F_G11F_B10F", "RGB", "UNSIGNED_INT_10F_11F_11F_REV"],
      ["rgb10a2", "RGB10_A2", "RGBA", "UNSIGNED_INT_2_10_10_10_REV"],
      ["r32ui", "R32UI", "RED_INTEGER", "UNSIGNED_INT"],
      ["rgba16i", "RGBA16I", "RGBA_INTEGER", "SHORT"]
    ];
    for (const [format, internalFormat, pixelFormat, pixelType] of cases) {
      const before = named("texImage2D").length;
      const target = device.createRenderTarget({ width: 4, height: 4, format: format as never, depth: false });
      const allocation = named("texImage2D").slice(before);
      expect(allocation, format).toHaveLength(1);
      expect(allocation[0]!.args.slice(2, 3).concat(allocation[0]!.args.slice(6, 8)), format).toEqual([internalFormat, pixelFormat, pixelType]);
      expect(target.colorTexture.format, format).toBe(format);
    }
  });

  it("keeps the existing rgba8, rgba16f and rgba32f allocations unchanged", () => {
    const { device, named } = createFormatGlDouble({ extensions: FLOAT });
    device.createRenderTarget({ width: 4, height: 4, depth: false });
    device.createRenderTarget({ width: 4, height: 4, format: "rgba16f", depth: false });
    device.createRenderTarget({ width: 4, height: 4, format: "rgba32f", depth: false });
    expect(named("texImage2D").map((call) => [call.args[2], call.args[6], call.args[7]])).toEqual([
      ["RGBA", "RGBA", "UNSIGNED_BYTE"], ["RGBA16F", "RGBA", "HALF_FLOAT"], ["RGBA32F", "RGBA", "FLOAT"]
    ]);
  });

  it("marks an sRGB target's colour texture as sRGB and every other target as linear", () => {
    const { device } = createFormatGlDouble({ extensions: FLOAT });
    expect(device.createRenderTarget({ width: 4, height: 4, format: "rgba8-srgb", depth: false }).colorTexture.colorSpace).toBe("srgb");
    expect(device.createRenderTarget({ width: 4, height: 4, format: "rg8", depth: false }).colorTexture.colorSpace).toBe("linear");
  });

  it("throws the typed error, naming the missing extension, when a float format is not renderable on the device", () => {
    const { device, named } = createFormatGlDouble();
    let caught: unknown;
    try { device.createRenderTarget({ width: 4, height: 4, format: "rg16f", depth: false }); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(RenderTargetFormatError);
    expect(caught).toBeInstanceOf(RenderDeviceError);
    const error = caught as RenderTargetFormatError;
    expect([error.format, error.backend, error.requires, error.code]).toEqual(["rg16f", "webgl2", "EXT_color_buffer_float", "RENDER_TARGET_FORMAT_NOT_RENDERABLE"]);
    expect(error.details).toEqual({ format: "rg16f", backend: "webgl2", requires: "EXT_color_buffer_float" });
    expect(error.message).toContain("EXT_color_buffer_float");
    // Nothing was allocated for the refused target.
    expect(named("texImage2D")).toHaveLength(0);
  });

  it("keeps the earlier error code for rgba16f and rgba32f while making the error typed", () => {
    const { device } = createFormatGlDouble();
    for (const format of ["rgba16f", "rgba32f"] as const) {
      let caught: unknown;
      try { device.createRenderTarget({ width: 4, height: 4, format, depth: false }); } catch (error) { caught = error; }
      expect(caught, format).toBeInstanceOf(RenderTargetFormatError);
      expect((caught as RenderTargetFormatError).code, format).toBe("HDR_RENDER_TARGET_UNSUPPORTED");
      expect((caught as RenderTargetFormatError).requires, format).toBe("EXT_color_buffer_float");
    }
  });

  it("refuses rgb9e5, which WebGL2 never renders into, with no extension to suggest", () => {
    const { device } = createFormatGlDouble({ extensions: FLOAT });
    let caught: unknown;
    try { device.createRenderTarget({ width: 4, height: 4, format: "rgb9e5", depth: false }); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(RenderTargetFormatError);
    expect((caught as RenderTargetFormatError).requires).toBeUndefined();
    expect((caught as RenderTargetFormatError).message).toContain("never renderable");
  });

  it("rejects a name that is not a format as an invalid descriptor, not as a not-renderable format", () => {
    const { device } = createFormatGlDouble({ extensions: FLOAT });
    let caught: unknown;
    try { device.createRenderTarget({ width: 4, height: 4, format: "rgba5" as never }); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(RenderDeviceError);
    expect(caught).not.toBeInstanceOf(RenderTargetFormatError);
    expect((caught as RenderDeviceError).code).toBe("INVALID_RENDER_TARGET_FORMAT");
  });

  it("reports per-format support from the context's extensions", () => {
    const bare = createFormatGlDouble().device;
    expect(bare.getRenderTargetFormatSupport("r8")).toEqual({ format: "r8", renderable: true, maxSamples: 4, filterable: true, blendable: true });
    expect(bare.getRenderTargetFormatSupport("rg16f")).toEqual({ format: "rg16f", renderable: false, requires: "EXT_color_buffer_float", maxSamples: 1, filterable: true, blendable: false });
    expect(bare.getRenderTargetFormatSupport("rgb9e5")).toEqual({ format: "rgb9e5", renderable: false, maxSamples: 1, filterable: true, blendable: false });
    expect(bare.getRenderTargetFormatSupport("depth24")).toEqual({ format: "depth24", renderable: false, maxSamples: 1, filterable: false, blendable: false });

    const full = createFormatGlDouble({ extensions: [...FLOAT, "OES_texture_float_linear", "EXT_float_blend"] }).device;
    expect(full.getRenderTargetFormatSupport("rg16f")).toMatchObject({ renderable: true, maxSamples: 4, filterable: true, blendable: true });
    expect(full.getRenderTargetFormatSupport("rg32f")).toMatchObject({ renderable: true, filterable: true, blendable: true });
    const floatOnly = createFormatGlDouble({ extensions: FLOAT }).device;
    expect(floatOnly.getRenderTargetFormatSupport("rg32f")).toMatchObject({ renderable: true, filterable: false, blendable: false });
    // Integer formats: renderable in core, never multisampled, filtered or blended.
    expect(floatOnly.getRenderTargetFormatSupport("rgba32ui")).toEqual({ format: "rgba32ui", renderable: true, maxSamples: 1, filterable: false, blendable: false });
  });

  it("multisamples a new format through a renderbuffer of the same internal format, and refuses integer formats", () => {
    const { device, named } = createFormatGlDouble({ extensions: FLOAT });
    device.createRenderTarget({ width: 4, height: 4, format: "rg16f", depth: false, sampleCount: 4 });
    expect(named("renderbufferStorageMultisample").map((call) => [call.args[1], call.args[2]])).toEqual([[4, "RG16F"]]);
    expect(() => device.createRenderTarget({ width: 4, height: 4, format: "r32ui", depth: false, sampleCount: 4 }))
      .toThrowError(expect.objectContaining({ code: "INVALID_RENDER_TARGET_SAMPLE_COUNT" }));
  });

  it("refuses generated mip chains for formats that cannot be filtered", () => {
    const { device } = createFormatGlDouble({ extensions: FLOAT });
    expect(device.createRenderTarget({ width: 8, height: 8, format: "r8", depth: false, mipLevelCount: 4 }).colorTexture.mipLevelCount).toBe(4);
    expect(() => device.createRenderTarget({ width: 8, height: 8, format: "r32ui", depth: false, mipLevelCount: 4 }))
      .toThrowError(expect.objectContaining({ code: "RENDER_TARGET_MIPMAP_UNSUPPORTED" }));
    expect(() => device.createRenderTarget({ width: 8, height: 8, format: "rg32f", depth: false, mipLevelCount: 4 }))
      .toThrowError(expect.objectContaining({ code: "RENDER_TARGET_MIPMAP_UNSUPPORTED" }));
  });

  it("allocates the named depth formats as sampleable textures", () => {
    const { device, named } = createFormatGlDouble({ extensions: FLOAT });
    const cases: readonly [string, string, string, string, string][] = [
      ["depth16", "DEPTH_COMPONENT16", "DEPTH_COMPONENT", "UNSIGNED_SHORT", "fixed"],
      ["depth24", "DEPTH_COMPONENT24", "DEPTH_COMPONENT", "UNSIGNED_INT", "fixed"],
      ["depth32f", "DEPTH_COMPONENT32F", "DEPTH_COMPONENT", "FLOAT", "float"],
      ["depth24-stencil8", "DEPTH24_STENCIL8", "DEPTH_STENCIL", "UNSIGNED_INT_24_8", "fixed"],
      ["depth32f-stencil8", "DEPTH32F_STENCIL8", "DEPTH_STENCIL", "FLOAT_32_UNSIGNED_INT_24_8_REV", "float"]
    ];
    for (const [depthFormat, internalFormat, pixelFormat, pixelType, storage] of cases) {
      const before = named("texImage2D").length;
      const target = device.createRenderTarget({ width: 4, height: 4, depth: "texture", depthFormat: depthFormat as never });
      const depth = named("texImage2D").slice(before).at(-1)!;
      expect([depth.args[2], depth.args[6], depth.args[7]], depthFormat).toEqual([internalFormat, pixelFormat, pixelType]);
      expect(target.depthStorage ?? "fixed", depthFormat).toBe(storage);
      expect(target.depthTexture, depthFormat).toBeDefined();
    }
    expect(() => device.createRenderTarget({ width: 4, height: 4, depthFormat: "depth8" as never }))
      .toThrowError(expect.objectContaining({ code: "INVALID_RENDER_TARGET_FORMAT" }));
  });

  it("clears an integer target through clearBufferuiv / clearBufferiv and never with the colour bit of gl.clear", () => {
    const { device, calls, named } = createFormatGlDouble({ extensions: FLOAT });
    const COLOR_BUFFER_BIT = 0x4000;
    const clearedBits = (): number[] => named("clear").map((call) => call.args[0] as number);
    const clearInto = (format: string, depth: boolean): void => {
      const target = device.createRenderTarget({ width: 4, height: 4, format: format as never, depth });
      device.setRenderTarget(target);
      device.beginFrame(4, 4);
      calls.length = 0;
      device.clear([5.4, -6.6, 7, 8]);
      device.endFrame();
      device.setRenderTarget(null);
    };
    clearInto("rgba32ui", true);
    // Unsigned: rounded, and negative values clamp to zero.
    expect(named("clearBufferuiv").map((call) => [call.args[0], call.args[1], Array.from(call.args[2] as Uint32Array)])).toEqual([["COLOR", 0, [5, 0, 7, 8]]]);
    // Depth is still cleared by gl.clear, but the colour bit is left out: gl.clear on an integer buffer is an error.
    expect(clearedBits()).toHaveLength(1);
    expect(clearedBits()[0]! & COLOR_BUFFER_BIT).toBe(0);
    expect(clearedBits()[0]! & 0x100).toBe(0x100);

    clearInto("rgba16i", false);
    expect(named("clearBufferiv").map((call) => Array.from(call.args[2] as Int32Array))).toEqual([[5, -7, 7, 8]]);
    expect(named("clearBufferuiv")).toHaveLength(0);
    expect(clearedBits()[0]! & COLOR_BUFFER_BIT).toBe(0);

    // A normalized target keeps the ordinary clear, colour bit included.
    clearInto("rg8", false);
    expect(named("clearBufferuiv").length + named("clearBufferiv").length + named("clearBufferfv").length).toBe(0);
    expect(clearedBits()).toHaveLength(1);
    expect(clearedBits()[0]! & COLOR_BUFFER_BIT).toBe(COLOR_BUFFER_BIT);
  });

  it("clears each attachment of a mixed target with the call that matches its number type", () => {
    const { device, calls, named } = createFormatGlDouble({ extensions: FLOAT });
    const target = device.createRenderTarget({ width: 4, height: 4, depth: false, colorAttachments: [{ format: "rgba8" }, { format: "r32ui" }, { format: "rg16i" }] });
    device.setRenderTarget(target);
    device.beginFrame(4, 4);
    calls.length = 0;
    device.clear([0.5, 2, 3, 1]);
    device.endFrame();
    device.setRenderTarget(null);
    const typed = calls.filter((call) => call.name.startsWith("clearBuffer")).map((call) => [call.name, call.args[1], Array.from(call.args[2] as ArrayLike<number>)]);
    expect(typed).toEqual([["clearBufferfv", 0, [0.5, 2, 3, 1]], ["clearBufferuiv", 1, [1, 2, 3, 1]], ["clearBufferiv", 2, [1, 2, 3, 1]]]);
    expect(named("clear").every((call) => ((call.args[0] as number) & 0x4000) === 0)).toBe(true);
  });

  it("reads an attachment back in its own number type with a blocking call", () => {
    const { device, named } = createFormatGlDouble({
      extensions: FLOAT,
      readPixels: (_args, out) => { (out as Uint32Array).fill(7); }
    });
    const ids = device.createRenderTarget({ width: 2, height: 2, format: "r32ui", depth: false });
    const blocking = device.readRenderTargetPixelsSync({ target: ids, x: 1, y: 0, width: 1, height: 2 });
    expect(blocking).toBeInstanceOf(Uint32Array);
    expect(Array.from(blocking)).toEqual(new Array(8).fill(7));
    expect(named("readPixels").at(-1)!.args.slice(0, 6)).toEqual([1, 0, 1, 2, "RGBA_INTEGER", "UNSIGNED_INT"]);

    const signed = device.createRenderTarget({ width: 2, height: 2, format: "rg8i", depth: false });
    expect(device.readRenderTargetPixelsSync({ target: signed })).toBeInstanceOf(Int32Array);
    expect(named("readPixels").at(-1)!.args.slice(4, 6)).toEqual(["RGBA_INTEGER", "INT"]);

    const half = device.createRenderTarget({ width: 2, height: 2, format: "rg16f", depth: false });
    expect(device.readRenderTargetPixelsSync({ target: half })).toBeInstanceOf(Float32Array);
    expect(named("readPixels").at(-1)!.args.slice(4, 6)).toEqual(["RGBA", "FLOAT"]);

    const bytes = device.createRenderTarget({ width: 2, height: 2, format: "r8", depth: false });
    expect(device.readRenderTargetPixelsSync({ target: bytes })).toBeInstanceOf(Uint8Array);
    expect(named("readPixels").at(-1)!.args.slice(4, 6)).toEqual(["RGBA", "UNSIGNED_BYTE"]);

    const packed = device.createRenderTarget({ width: 2, height: 2, format: "rgb10a2", depth: false });
    const tenBit = device.readRenderTargetPixelsSync({ target: packed });
    expect(tenBit).toBeInstanceOf(Float32Array);
    expect(tenBit).toHaveLength(16);
    expect(named("readPixels").at(-1)!.args.slice(4, 6)).toEqual(["RGBA", "UNSIGNED_INT_2_10_10_10_REV"]);

    expect(() => device.readRenderTargetPixelsSync({ target: ids, x: 1, y: 1, width: 2, height: 1 }))
      .toThrowError(expect.objectContaining({ code: "READBACK_OUT_OF_BOUNDS" }));
    ids.dispose();
    expect(() => device.readRenderTargetPixelsSync({ target: ids })).toThrowError(RenderDeviceError);
  });

  it("reads back without blocking: readPixels into a pixel-pack buffer, then one getBufferSubData after the fence", async () => {
    const { device, calls, named } = createFormatGlDouble({ extensions: FLOAT, bufferData: (out) => { (out as Uint32Array).fill(9); } });
    const ids = device.createRenderTarget({ width: 2, height: 2, format: "rgba32ui", depth: false });
    calls.length = 0;
    const pending = device.readRenderTargetPixels({ target: ids });
    // The copy is queued synchronously, into a buffer (offset 0), not into client memory.
    expect(named("readPixels")).toHaveLength(1);
    expect(named("readPixels")[0]!.args).toEqual([0, 0, 2, 2, "RGBA_INTEGER", "UNSIGNED_INT", 0]);
    expect(named("bufferData").map((call) => [call.args[0], call.args[1], call.args[2]])).toEqual([["PIXEL_PACK_BUFFER", 64, "STREAM_READ"]]);
    expect(named("getBufferSubData")).toHaveLength(0);
    const pixels = await pending;
    expect(pixels).toBeInstanceOf(Uint32Array);
    expect(Array.from(pixels)).toEqual(new Array(16).fill(9));
    expect(named("getBufferSubData")).toEqual([{ name: "getBufferSubData", args: ["Uint32Array", 64] }]);
    expect(named("deleteBuffer")).toHaveLength(1);

    const controller = new AbortController();
    controller.abort();
    await expect(device.readRenderTargetPixels({ target: ids, signal: controller.signal })).rejects.toBeDefined();
  });
});
