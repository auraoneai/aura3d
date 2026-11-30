/**
 * three.js r187 parity (s11): the shared colour format table, its CPU conversion helpers, and the `Texture`
 * validation that accepts the formats the table adds.
 */
import { describe, expect, it } from "vitest";
import {
  Texture, bytesPerPixel, fromHalfFloat, isColorTextureFormat, isIntegerTextureFormat, isTextureFormatData, listColorTextureFormats,
  packR11G11B10F, packRGB10A2, packRGB9E5, textureFormatInfo, toHalfFloat, unpackR11G11B10F, unpackRGB10A2, unpackRGB9E5
} from "../../../packages/rendering/src";
import { createReadbackArray, decodeTextureStorage } from "../../../packages/rendering/src/textures/TextureFormatInfo";

describe("colour format table", () => {
  it("lists 32 formats with consistent sizes and both back-end names", () => {
    const formats = listColorTextureFormats();
    expect(formats).toHaveLength(32);
    expect(new Set(formats.map((entry) => entry.format)).size).toBe(32);
    expect(new Set(formats.map((entry) => entry.webgpu)).size).toBe(32);
    for (const entry of formats) {
      const elementBytes = entry.array.endsWith("8") ? 1 : entry.array.endsWith("16") ? 2 : 4;
      expect(entry.bytesPerPixel, entry.format).toBe(entry.elementsPerPixel * elementBytes);
      expect(entry.elementsPerPixel, entry.format).toBe(entry.packed ? 1 : entry.channels);
      expect(bytesPerPixel(entry.format), entry.format).toBe(entry.bytesPerPixel);
      expect(isColorTextureFormat(entry.format)).toBe(true);
    }
  });

  it("maps formats to the WebGL2 and WebGPU storage the specifications name", () => {
    expect(textureFormatInfo("r8")).toMatchObject({ channels: 1, bytesPerPixel: 1, gl: { internalFormat: "R8", format: "RED", type: "UNSIGNED_BYTE" }, webgpu: "r8unorm" });
    expect(textureFormatInfo("rg16f")).toMatchObject({ channels: 2, bytesPerPixel: 4, gl: { internalFormat: "RG16F", format: "RG", type: "HALF_FLOAT" }, webgpu: "rg16float" });
    expect(textureFormatInfo("rgba32ui")).toMatchObject({ kind: "uint", bytesPerPixel: 16, gl: { internalFormat: "RGBA32UI", format: "RGBA_INTEGER", type: "UNSIGNED_INT" }, webgpu: "rgba32uint" });
    expect(textureFormatInfo("rg16i")).toMatchObject({ kind: "sint", array: "int16", gl: { internalFormat: "RG16I", format: "RG_INTEGER", type: "SHORT" }, webgpu: "rg16sint" });
    expect(textureFormatInfo("r11f_g11f_b10f")).toMatchObject({ packed: true, gl: { internalFormat: "R11F_G11F_B10F", type: "UNSIGNED_INT_10F_11F_11F_REV" }, webgpu: "rg11b10ufloat" });
    expect(textureFormatInfo("rgba8-srgb")).toMatchObject({ kind: "srgb", gl: { internalFormat: "SRGB8_ALPHA8" }, webgpu: "rgba8unorm-srgb" });
    expect(textureFormatInfo("depth24")).toBeUndefined();
    expect(textureFormatInfo("bc7-rgba-unorm")).toBeUndefined();
  });

  it("records what each back end needs before a format is renderable", () => {
    expect(textureFormatInfo("r8")!.renderable).toEqual({ webgl2: "core", webgpu: "core" });
    expect(textureFormatInfo("rg16f")!.renderable).toEqual({ webgl2: "EXT_color_buffer_float", webgpu: "core" });
    expect(textureFormatInfo("r11f_g11f_b10f")!.renderable).toEqual({ webgl2: "EXT_color_buffer_float", webgpu: "rg11b10ufloat-renderable" });
    expect(textureFormatInfo("rgb9e5")!.renderable).toEqual({ webgl2: false, webgpu: false });
    expect(isIntegerTextureFormat("r32ui")).toBe(true);
    expect(isIntegerTextureFormat("rgb10a2ui")).toBe(true);
    expect(isIntegerTextureFormat("rgb10a2")).toBe(false);
    expect(isIntegerTextureFormat("rgba16f")).toBe(false);
  });

  it("requires the typed array class of the format", () => {
    expect(isTextureFormatData("rg16f", new Uint16Array(2))).toBe(true);
    expect(isTextureFormatData("rg16f", new Float32Array(2))).toBe(false);
    expect(isTextureFormatData("r8", new Uint8ClampedArray(1))).toBe(true);
    expect(isTextureFormatData("rgba8i", new Int8Array(4))).toBe(true);
    expect(isTextureFormatData("rgba8i", new Uint8Array(4))).toBe(false);
    expect(isTextureFormatData("rgb10a2", new Uint32Array(1))).toBe(true);
    expect(isTextureFormatData("depth24", new Uint32Array(1))).toBe(false);
  });
});

describe("half-float and packed-word helpers", () => {
  it("round-trips half floats and matches known bit patterns", () => {
    expect(toHalfFloat(1)).toBe(0x3c00);
    expect(toHalfFloat(-2)).toBe(0xc000);
    expect(toHalfFloat(0)).toBe(0);
    expect(toHalfFloat(65504)).toBe(0x7bff);
    expect(toHalfFloat(1e6)).toBe(0x7c00);
    expect(toHalfFloat(Number.NEGATIVE_INFINITY)).toBe(0xfc00);
    expect(Number.isNaN(fromHalfFloat(toHalfFloat(Number.NaN)))).toBe(true);
    for (const value of [0.5, 4.5, -2.25, 0.125, 1024, 65504, 2 ** -14, 2 ** -24]) expect(fromHalfFloat(toHalfFloat(value)), String(value)).toBe(value);
    // The smallest subnormal and a value that must round, not truncate.
    expect(fromHalfFloat(1)).toBe(2 ** -24);
    expect(fromHalfFloat(toHalfFloat(0.1))).toBeCloseTo(0.1, 4);
    expect(toHalfFloat(1 + 2 ** -11)).toBe(0x3c00); // exactly halfway: ties to even
    expect(toHalfFloat(1 + 3 * 2 ** -11)).toBe(0x3c02); // halfway above an odd mantissa rounds up
  });

  it("packs and unpacks r11f_g11f_b10f, clamping negatives to zero", () => {
    expect(unpackR11G11B10F(packR11G11B10F(1.5, 0.25, 8))).toEqual([1.5, 0.25, 8]);
    expect(unpackR11G11B10F(packR11G11B10F(-3, 0, 4.5))).toEqual([0, 0, 4.5]);
    const [r, g, b] = unpackR11G11B10F(packR11G11B10F(0.1, 100.3, 0.7));
    expect(r).toBeCloseTo(0.1, 2); expect(g / 100.3).toBeCloseTo(1, 2); expect(b).toBeCloseTo(0.7, 1);
    // Finite input never becomes infinity: the largest finite value is kept.
    expect(Number.isFinite(unpackR11G11B10F(packR11G11B10F(1e9, 0, 0))[0])).toBe(true);
  });

  it("packs and unpacks rgb9e5 with one shared exponent", () => {
    expect(unpackRGB9E5(packRGB9E5(2, 0.5, 0.125))).toEqual([2, 0.5, 0.125]);
    expect(unpackRGB9E5(packRGB9E5(0, 0, 0))).toEqual([0, 0, 0]);
    const [r, g, b] = unpackRGB9E5(packRGB9E5(100, 1, 0.01));
    expect(r).toBeCloseTo(100, 0);
    // The shared exponent is set by the largest channel, so small channels lose precision.
    expect(Math.abs(g - 1)).toBeLessThan(0.2);
    expect(b).toBeLessThan(0.3);
    expect(unpackRGB9E5(packRGB9E5(-1, 3, 3))[0]).toBe(0);
  });

  it("packs and unpacks rgb10a2 as normalized values and as raw integers", () => {
    expect(packRGB10A2(1, 0, 0, 1)).toBe(0xc00003ff);
    expect(unpackRGB10A2(packRGB10A2(1, 0, 0, 1))).toEqual([1, 0, 0, 1]);
    expect(unpackRGB10A2(packRGB10A2(1023, 512, 7, 3, false), false)).toEqual([1023, 512, 7, 3]);
    expect(unpackRGB10A2(packRGB10A2(0.5, 0.25, 0.75, 1))[1]).toBeCloseTo(0.25, 3);
    expect(unpackRGB10A2(packRGB10A2(9, -1, 0, 0))).toEqual([1, 0, 0, 0]);
  });

  it("decodes row-padded GPU storage into four-channel readback arrays, flipping rows when asked", () => {
    const rg16f = textureFormatInfo("rg16f")!;
    // 1 pixel wide, 2 rows, 8 bytes per row (4 used, 4 padding).
    const storage = new Uint8Array(16);
    new Uint16Array(storage.buffer, 0, 2).set([toHalfFloat(4.5), toHalfFloat(-2)]);
    new Uint16Array(storage.buffer, 8, 2).set([toHalfFloat(0.5), toHalfFloat(1)]);
    expect(Array.from(decodeTextureStorage(rg16f, storage, 1, 2, 8, false))).toEqual([4.5, -2, 0, 1, 0.5, 1, 0, 1]);
    expect(Array.from(decodeTextureStorage(rg16f, storage, 1, 2, 8, true))).toEqual([0.5, 1, 0, 1, 4.5, -2, 0, 1]);

    const r8i = decodeTextureStorage(textureFormatInfo("r8i")!, new Uint8Array([0xfd]), 1, 1, 1, false);
    expect(r8i).toBeInstanceOf(Int32Array);
    expect(Array.from(r8i)).toEqual([-3, 0, 0, 1]);
    const r32ui = decodeTextureStorage(textureFormatInfo("r32ui")!, new Uint8Array(new Uint32Array([4000000000]).buffer), 1, 1, 4, false);
    expect(r32ui).toBeInstanceOf(Uint32Array);
    expect(Array.from(r32ui)).toEqual([4000000000, 0, 0, 1]);
    const r8 = decodeTextureStorage(textureFormatInfo("r8")!, new Uint8Array([128]), 1, 1, 1, false);
    expect(r8).toBeInstanceOf(Uint8Array);
    expect(Array.from(r8)).toEqual([128, 0, 0, 255]);
    const packed = decodeTextureStorage(textureFormatInfo("rgb10a2ui")!, new Uint8Array(new Uint32Array([packRGB10A2(3, 1000, 77, 2, false)]).buffer), 1, 1, 4, false);
    expect(Array.from(packed)).toEqual([3, 1000, 77, 2]);
    const small = decodeTextureStorage(textureFormatInfo("r11f_g11f_b10f")!, new Uint8Array(new Uint32Array([packR11G11B10F(4.5, 0.25, 0.125)]).buffer), 1, 1, 4, false);
    expect(Array.from(small)).toEqual([4.5, 0.25, 0.125, 1]);
    expect(createReadbackArray(textureFormatInfo("rgb10a2")!, 2)).toBeInstanceOf(Float32Array);
  });
});

describe("Texture accepts the table formats", () => {
  it("validates typed array class and byte length per format", () => {
    expect(new Texture({ width: 3, height: 1, format: "r8", data: new Uint8Array(3), generateMipmaps: false }).format).toBe("r8");
    expect(new Texture({ width: 2, height: 2, format: "rg16f", data: new Uint16Array(8) }).format).toBe("rg16f");
    expect(new Texture({ width: 1, height: 1, format: "rgba32i", data: new Int32Array(4) }).format).toBe("rgba32i");
    expect(new Texture({ width: 2, height: 1, format: "rgb9e5", data: new Uint32Array(2) }).format).toBe("rgb9e5");
    expect(() => new Texture({ width: 2, height: 2, format: "rg16f", data: new Float32Array(8) })).toThrow(/Uint16Array half-float/);
    expect(() => new Texture({ width: 2, height: 2, format: "rg16f", data: new Uint16Array(4) })).toThrow(/exactly 16 bytes/);
    expect(() => new Texture({ width: 1, height: 1, format: "r32ui", data: new Int32Array(1) })).toThrow(/Uint32Array/);
    expect(() => new Texture({ width: 1, height: 1, format: "rgba5" as never, data: new Uint8Array(4) })).toThrow(/Unsupported texture format/);
  });

  it("keeps table formats linear, except the sRGB format", () => {
    expect(() => new Texture({ width: 1, height: 1, format: "rg8", colorSpace: "srgb", data: new Uint8Array(2) })).toThrow(/linear color space/);
    expect(new Texture({ width: 1, height: 1, format: "rgba8-srgb", colorSpace: "srgb", data: new Uint8Array(4) }).colorSpace).toBe("srgb");
  });

  it("clones caller data into the same typed array class and supports in-place region updates", () => {
    const source = new Int16Array([1, -2, 3, -4]);
    const texture = new Texture({ width: 2, height: 1, format: "rg16i", data: source, dynamic: true, generateMipmaps: false });
    source[0] = 99;
    const retained = texture.getMipLevel(0)!.data;
    expect(retained).toBeInstanceOf(Int16Array);
    expect(Array.from(retained)).toEqual([1, -2, 3, -4]);
    texture.update(new Int16Array([7, 8]), { x: 1, y: 0, width: 1, height: 1 });
    expect(Array.from(texture.getMipLevel(0)!.data)).toEqual([1, -2, 7, 8]);
    expect(() => texture.update(new Uint16Array([7, 8]), { x: 1, y: 0, width: 1, height: 1 })).toThrow(/Int16Array/);
  });
});

describe("region updates on a texture created without data", () => {
  it("retains a full-size copy in the format's own typed array", () => {
    const cases: readonly [string, new (length: number) => { readonly length: number; readonly byteLength: number }, ArrayBufferView, number][] = [
      ["rg8", Uint8Array, new Uint8Array([7, 8]), 2 * 2 * 2],
      ["rg16f", Uint16Array, new Uint16Array([toHalfFloat(4.5), toHalfFloat(-1)]), 2 * 2 * 4],
      ["r32ui", Uint32Array, new Uint32Array([4000000000]), 2 * 2 * 4],
      ["rgba16i", Int16Array, new Int16Array([1, -2, 3, -4]), 2 * 2 * 8],
      ["r8", Uint8Array, new Uint8Array([9]), 2 * 2 * 1],
      // The four earlier formats keep working the same way.
      ["rgba8", Uint8Array, new Uint8Array([1, 2, 3, 4]), 2 * 2 * 4],
      ["rgba16f", Uint16Array, new Uint16Array(4), 2 * 2 * 8],
      ["rgba32f", Float32Array, new Float32Array(4), 2 * 2 * 16],
      ["r32f", Float32Array, new Float32Array([1.5]), 2 * 2 * 4]
    ];
    for (const [format, arrayType, texel, bytes] of cases) {
      const texture = new Texture({ width: 2, height: 2, format: format as never, dynamic: true, generateMipmaps: false });
      texture.update(texel as never, { x: 1, y: 1, width: 1, height: 1 });
      const retained = texture.getMipLevel(0)!.data;
      expect(retained, format).toBeInstanceOf(arrayType);
      expect(retained.byteLength, format).toBe(bytes);
      // The updated texel is the last one; everything before it is still zero.
      const elements = Array.from(retained as unknown as ArrayLike<number>);
      const perTexel = elements.length / 4;
      expect(elements.slice(-perTexel), format).toEqual(Array.from(texel as unknown as ArrayLike<number>));
      expect(elements.slice(0, -perTexel).every((value) => value === 0), format).toBe(true);
    }
  });
});
