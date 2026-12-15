/**
 * three.js r187 parity (s11): the public `@aura3d/engine/renderer` render-target helpers (support query, typed
 * readback, resize) and the `texture.data` / `texture.dataArray` formats of the public `@aura3d/engine` entry.
 */
import { describe, expect, it } from "vitest";
import { texture } from "../../../packages/engine/src/public/index";
import {
  RenderTargetFormatError, createRenderTarget, getRenderTargetFormatSupport, listColorTextureFormats, readRenderTargetPixels,
  readRenderTargetPixelsSync, resizeRenderTarget, toHalfFloat
} from "../../../packages/engine/src/public/renderer";
import { MockRenderDevice } from "../../../packages/rendering/src";
import { createFormatGlDouble } from "../rendering/parity-format-gl-double";

describe("@aura3d/engine/renderer render-target helpers", () => {
  it("infers linear radiance for float cube descriptors and rejects sRGB before creating a texture", () => {
    for (const data of [new Float32Array([3, 1.5, 0.75, 1]), Uint16Array.from([3, 1.5, 0.75, 1], toHalfFloat)]) {
      for (const face of [data, { width: 1, height: 1, data }]) {
        const faces = Array.from({ length: 6 }, () => face);
        expect(() => texture.cube({ faces, colorSpace: "srgb" })).toThrow(/linear/);
        const cube = texture.cube(faces);
        expect(cube.colorSpace).toBe("linear");
        cube.dispose();
      }
    }
    const bytes = texture.cube(Array.from({ length: 6 }, () => new Uint8Array(4)));
    expect(bytes.colorSpace).toBe("srgb");
    bytes.dispose();
  });

  it("creates targets in the new formats and answers the support query through the device", () => {
    const { device } = createFormatGlDouble({ extensions: ["EXT_color_buffer_float"] });
    const host = { device };
    expect(getRenderTargetFormatSupport(host, "rg16f")).toMatchObject({ format: "rg16f", renderable: true, maxSamples: 4 });
    expect(getRenderTargetFormatSupport(host, "rgb9e5")).toMatchObject({ renderable: false });
    expect(createRenderTarget(host, { width: 4, height: 4, format: "r32ui", depth: false }).colorTexture.format).toBe("r32ui");
    expect(() => createRenderTarget(host, { width: 4, height: 4, format: "rgb9e5" })).toThrowError(RenderTargetFormatError);
    expect(listColorTextureFormats().length).toBe(32);
  });

  it("answers the support query for a device that has none with the three long-standing formats", () => {
    const host = { device: new MockRenderDevice() };
    expect(getRenderTargetFormatSupport(host, "rgba16f")).toEqual({ format: "rgba16f", renderable: true, maxSamples: 1, filterable: true, blendable: true });
    expect(getRenderTargetFormatSupport(host, "r32ui").renderable).toBe(false);
  });

  it("reads a target back through the device, asynchronously and blocking", async () => {
    const { device, named } = createFormatGlDouble({
      extensions: ["EXT_color_buffer_float"],
      readPixels: (_args, out) => { (out as Uint32Array).fill(3); },
      bufferData: (out) => { (out as Uint32Array).fill(4); }
    });
    const host = { device };
    const ids = createRenderTarget(host, { width: 2, height: 2, format: "r32ui", depth: false });
    expect(Array.from(readRenderTargetPixelsSync(host, ids, { x: 0, y: 0, width: 1, height: 1 }))).toEqual([3, 3, 3, 3]);
    expect(named("readPixels").at(-1)!.args.slice(0, 6)).toEqual([0, 0, 1, 1, "RGBA_INTEGER", "UNSIGNED_INT"]);
    const pixels = await readRenderTargetPixels(host, ids);
    expect(pixels).toBeInstanceOf(Uint32Array);
    expect(Array.from(pixels)).toEqual(new Array(16).fill(4));
  });

  it("reports a device without typed readback with a typed code instead of a missing-method error", async () => {
    const host = { device: new MockRenderDevice() };
    const target = createRenderTarget(host, { width: 2, height: 2 });
    await expect(readRenderTargetPixels(host, target)).rejects.toMatchObject({ code: "RENDER_TARGET_READBACK_UNSUPPORTED" });
    expect(() => readRenderTargetPixelsSync(host, target)).toThrowError(expect.objectContaining({ code: "RENDER_TARGET_SYNC_READBACK_UNSUPPORTED" }));
  });

  it("resizes by allocating a new target from the same descriptor and disposing the old one", () => {
    const { device } = createFormatGlDouble({ extensions: ["EXT_color_buffer_float"] });
    const host = { device };
    const first = createRenderTarget(host, { width: 4, height: 4, format: "rg16f", depth: "texture", label: "mirror" });
    expect(resizeRenderTarget(host, first, 4, 4)).toBe(first);
    const second = resizeRenderTarget(host, first, 8, 2);
    expect(second).not.toBe(first);
    expect([second.width, second.height, second.colorTexture.format, second.label, second.depthTexture !== undefined]).toEqual([8, 2, "rg16f", "mirror", true]);
    expect([first.disposed, second.disposed]).toEqual([true, false]);
    // The new target can be resized again; a disposed or foreign target cannot.
    expect(resizeRenderTarget(host, second, 16, 16).width).toBe(16);
    expect(() => resizeRenderTarget(host, first, 2, 2)).toThrowError(expect.objectContaining({ code: "DISPOSED_RESOURCE" }));
    const foreign = device.createRenderTarget({ width: 4, height: 4 });
    expect(() => resizeRenderTarget(host, foreign, 2, 2)).toThrowError(expect.objectContaining({ code: "INVALID_RENDER_TARGET" }));
  });

  it("keeps the old target alive when the new size is invalid", () => {
    const { device } = createFormatGlDouble();
    const host = { device };
    const target = createRenderTarget(host, { width: 4, height: 4 });
    expect(() => resizeRenderTarget(host, target, 0, 4)).toThrow();
    expect(target.disposed).toBe(false);
  });
});

describe("texture.data formats", () => {
  it("stores the colour-table formats as written, with the format's typed array", () => {
    expect(texture.data({ width: 2, height: 1, format: "rg8", data: new Uint8Array([1, 2, 3, 4]) }).texture.format).toBe("rg8");
    expect(texture.data({ width: 1, height: 1, format: "rg16f", data: new Uint16Array([toHalfFloat(4.5), toHalfFloat(-1)]) }).texture.format).toBe("rg16f");
    expect(texture.data({ width: 1, height: 1, format: "r32f", data: new Float32Array([1.5]) }).texture.format).toBe("r32f");
    expect(texture.data({ width: 1, height: 1, format: "rgba16i", data: new Int16Array([1, -2, 3, -4]) }).texture.format).toBe("rgba16i");
    expect(texture.data({ width: 1, height: 1, format: "r11f_g11f_b10f", data: new Uint32Array([0]) }).texture.format).toBe("r11f_g11f_b10f");
    const ids = texture.data({ width: 2, height: 1, format: "r32ui", data: new Uint32Array([7, 4000000000]) });
    expect(ids.texture.format).toBe("r32ui");
    expect(Array.from(ids.texture.getMipLevel(0)!.data)).toEqual([7, 4000000000]);
    // Like every data texture: no mip generation, no flip, linear, re-uploadable in place.
    expect([ids.texture.generateMipmaps, ids.texture.flipY, ids.texture.colorSpace, ids.texture.dynamic]).toEqual([false, false, "linear", true]);
  });

  it("rejects the wrong typed array or byte length with the unsupported-texture error", () => {
    expect(() => texture.data({ width: 1, height: 1, format: "rg16f", data: new Float32Array(2) })).toThrow(/rg16f requires Uint16Array half floats/);
    expect(() => texture.data({ width: 2, height: 2, format: "rg8", data: new Uint8Array(4) })).toThrow(/exactly 8 bytes/);
    expect(() => texture.data({ width: 1, height: 1, format: "r32ui", data: new Float32Array(1) })).toThrow(/r32ui requires Uint32Array/);
    expect(() => texture.data({ width: 1, height: 1, format: "rgba8", data: new Int8Array(4) })).toThrow(/signed integer/);
  });

  it("keeps r8 and rgb8 expanding to RGBA8 by default, and stores a real single channel with expand: false", () => {
    const luminance = texture.data({ width: 2, height: 1, format: "r8", data: new Uint8Array([10, 200]) });
    expect(luminance.texture.format).toBe("rgba8");
    expect(Array.from(luminance.texture.getMipLevel(0)!.data)).toEqual([10, 10, 10, 255, 200, 200, 200, 255]);
    expect(texture.data({ width: 1, height: 1, format: "rgb8", data: new Uint8Array([1, 2, 3]) }).texture.format).toBe("rgba8");
    const single = texture.data({ width: 2, height: 1, format: "r8", data: new Uint8Array([10, 200]), expand: false });
    expect(single.texture.format).toBe("r8");
    expect(Array.from(single.texture.getMipLevel(0)!.data)).toEqual([10, 200]);
  });

  it("keeps rgba8, rgba16f and rgba32f behaving as before", () => {
    expect(texture.data({ width: 1, height: 1, data: new Uint8Array(4) }).texture.format).toBe("rgba8");
    expect(texture.data({ width: 1, height: 1, format: "rgba8", data: new Uint32Array([0xff0000ff]) }).texture.format).toBe("rgba8");
    expect(texture.data({ width: 1, height: 1, format: "rgba16f", data: new Uint16Array(4) }).texture.format).toBe("rgba16f");
    expect(() => texture.data({ width: 1, height: 1, format: "rgba32f", data: new Uint16Array(8) })).toThrow(/rgba32f requires Float32Array/);
  });

  it("accepts the colour-table formats for array and 3D data textures", () => {
    const layers = texture.dataArray({ width: 2, height: 1, depth: 3, format: "rg16f", data: new Uint16Array(12) });
    expect([layers.texture.format, layers.texture.dimension, layers.texture.layers]).toEqual(["rg16f", "2d-array", 3]);
    expect(texture.dataArray({ width: 1, height: 1, depth: 2, format: "r32ui", data: new Uint32Array(2) }).texture.format).toBe("r32ui");
    expect(() => texture.dataArray({ width: 2, height: 1, depth: 3, format: "rg16f", data: new Uint16Array(8) })).toThrow(/exactly 24 bytes/);
    // Array textures reject non-native formats like "rgb8" at runtime (format union retains 6.0 AuraTextureDataOptions["format"] compatibility).
    expect(() => texture.dataArray({ width: 1, height: 1, depth: 1, format: "rgb8", data: new Uint8Array(3) })).toThrow(/must be rgba8/);
    const volume = texture.data3d({ width: 2, height: 2, depth: 2, format: "r8", data: new Uint8Array(8) });
    expect([volume.texture.format, volume.texture.dimension, volume.texture.depth]).toEqual(["r8", "3d", 2]);
  });

  it("uses sRGB for sRGB data, linear for float cubes and nearest for integer textures", () => {
    const size = { width: 1, height: 1, depth: 1 };
    const srgb = { ...size, format: "rgba8-srgb" as const, data: new Uint8Array(4) };
    expect(texture.data(srgb).colorSpace).toBe("srgb");
    expect(texture.dataArray({ ...srgb, colorSpace: "srgb" }).colorSpace).toBe("srgb");
    expect(texture.data3d(srgb).colorSpace).toBe("srgb");
    expect(texture.cube(Array.from({ length: 6 }, () => new Float32Array([3, 1.5, 0.75, 1]))).colorSpace).toBe("linear");
    const integer = { ...size, format: "r32ui" as const, data: new Uint32Array([7]) };
    for (const handle of [texture.data(integer), texture.dataArray(integer), texture.data3d(integer)]) {
      expect([handle.minFilter, handle.magFilter]).toEqual(["nearest", "nearest"]);
    }
  });

  it("lets callers update expanded R8 copies and retain native R8 input by reference", () => {
    const source = new Uint8Array([22]);
    const options = { width: 1, height: 1, format: "r8" as const, data: source };
    const expanded = texture.data(options);
    const native = texture.data({ ...options, expand: false });
    source[0] = 55;
    native.needsUpdate = true;
    expect(native.texture.getMipLevel(0)!.data).toEqual(new Uint8Array([55]));
    expect(expanded.texture.getMipLevel(0)!.data).toEqual(new Uint8Array([22, 22, 22, 255]));
    expanded.update(new Uint8Array([55, 55, 55, 255]));
    expect(expanded.texture.getMipLevel(0)!.data).toEqual(new Uint8Array([55, 55, 55, 255]));
  });
});

describe("TextureHandle.update (partial updates)", () => {
  it("replaces one rectangle and marks only that rectangle for upload", () => {
    const handle = texture.data({ width: 4, height: 2, format: "r8", expand: false, data: new Uint8Array(8) });
    const revision = handle.texture.revision;
    handle.update(new Uint8Array([7, 8]), { x: 2, y: 1, width: 2, height: 1 });
    expect(Array.from(handle.texture.getMipLevel(0)!.data)).toEqual([0, 0, 0, 0, 0, 0, 7, 8]);
    expect(handle.texture.pendingUpdateRegion).toEqual({ x: 2, y: 1, width: 2, height: 1 });
    expect(handle.texture.revision).toBe(revision + 1);
    expect(handle.needsUpdate).toBe(true);
    // Without a region the whole texture is replaced.
    handle.update(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
    expect(Array.from(handle.texture.getMipLevel(0)!.data)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(handle.texture.pendingUpdateRegion).toBeNull();
  });

  it("updates one layer of an array texture and one box of a 3D texture", () => {
    const layers = texture.dataArray({ width: 2, height: 1, depth: 2, format: "rg8", data: new Uint8Array(8) });
    layers.update(new Uint8Array([9, 9]), { x: 1, y: 0, width: 1, height: 1, layer: 1 });
    expect(Array.from(layers.texture.getMipLevel(0)!.data)).toEqual([0, 0, 0, 0, 0, 0, 9, 9]);
    const volume = texture.data3d({ width: 2, height: 1, depth: 2, format: "r8", data: new Uint8Array(4) });
    volume.update(new Uint8Array([5]), { x: 1, y: 0, z: 1, width: 1, height: 1, depth: 1 });
    expect(Array.from(volume.texture.getMipLevel(0)!.data)).toEqual([0, 0, 0, 5]);
  });

  it("reports a bad region, the wrong array type and an unsupported texture as unsupported-texture errors", () => {
    const handle = texture.data({ width: 2, height: 2, format: "rg16f", data: new Uint16Array(8) });
    const unsupported = expect.objectContaining({ name: "AuraRuntimeError", code: "unsupported-texture" });
    expect(() => handle.update(new Uint16Array(2), { x: 2, y: 0, width: 1, height: 1 })).toThrowError(unsupported);
    expect(() => handle.update(new Float32Array(2), { x: 0, y: 0, width: 1, height: 1 })).toThrowError(unsupported);
    expect(() => handle.update(new Uint16Array(4), { x: 0, y: 0, width: 1, height: 1 })).toThrowError(unsupported);
    const cube = texture.cube([0, 1, 2, 3, 4, 5].map(() => new Uint8Array(4)));
    expect(() => cube.update(new Uint8Array(4))).toThrowError(unsupported);
    handle.dispose();
    expect(() => handle.update(new Uint16Array(8))).toThrowError(unsupported);
  });
});
