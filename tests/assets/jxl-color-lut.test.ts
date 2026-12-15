import { afterEach, describe, expect, it, vi } from "vitest";
import { bakeColorLutTexture, colorLutFromImage, parse3DLCube, parseColorCube, sampleColorLut, type LutColor } from "../../packages/assets/src/loaders/ColorLutLoaders";
import { parseImageFormat } from "../../packages/assets/src/loaders/ImageFormatLoaders";

const bytes = Uint8Array.of(0xff, 0x0a, 1, 2);
const ramp = [0, 1, 2, 4].flatMap(v => [v, v, v, 1]);
const codec = () => ({ width: 4, height: 1, data: new Float32Array(ramp), colorSpace: "linear" as const });

function nativeReadback(data: ArrayLike<number>) {
  const close = vi.fn();
  vi.stubGlobal("createImageBitmap", async () => ({ width: 4, height: 1, close }));
  vi.stubGlobal("OffscreenCanvas", class {
    getContext() {
      return { drawImage() {}, getImageData: () => ({ data, colorSpace: "srgb" }) };
    }
  });
  return close;
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("R187-599 JPEG XL high-headroom decode", () => {
  it("linearizes extended sRGB float16 readback, retaining 4x white and alpha", async () => {
    const Half = (globalThis as unknown as { Float16Array?: new (input: number[]) => ArrayLike<number> }).Float16Array;
    if (!Half) {
      await expect(parseImageFormat(bytes, "jxl")).rejects.toThrow(/JXL_HDR_UNSUPPORTED/);
      return;
    }
    const close = nativeReadback(new Half(ramp.map((v, i) => !v || i % 4 === 3 ? v : 1.055 * v ** (1 / 2.4) - 0.055)));
    const image = await parseImageFormat(bytes, "jxl", { jxlMinimumPeak: 3.9 });
    expect(image.colorSpace).toBe("linear");
    expect(image.levels[0]!.encoding).toBe("rgba16f");
    expect(image.metadata.linearPeak).toBeGreaterThan(3.9);
    expect(image.levels[0]!.data[15]).toBe(0x3c00);
    expect(close).toHaveBeenCalledOnce();
  });

  it("falls back on byte readback and stores injected linear floats as binary16", async () => {
    nativeReadback(new Uint8ClampedArray(16));
    const image = await parseImageFormat(bytes, "jxl", { jxlMinimumPeak: 3.9, codecs: { jxl: codec } });
    expect(image.metadata.codec).toBe("application-supplied");
    expect(image.levels[0]!.data[12]).toBe(0x4400);
    expect(image.levels[0]!.encoding).toBe("rgba16f");
  });

  it("rejects byte, clipped, and alpha-only HDR claims with a named error", async () => {
    vi.stubGlobal("createImageBitmap", undefined);
    for (const data of [new Uint8Array(16), new Float32Array(16).fill(1), Float32Array.from(ramp, (_, i) => i % 4 === 3 ? 4 : 1)]) {
      await expect(parseImageFormat(bytes, "jxl", { codecs: { jxl: () => ({ ...codec(), data, metadata: { hdr: true } }) } })).rejects.toThrow("JXL_HDR_UNSUPPORTED");
    }
    await expect(parseImageFormat(bytes, "jxl", { codecs: { jxl: () => ({ ...codec(), metadata: { linearPeak: 8 } }) } })).rejects.toThrow("JXL_HDR_UNSUPPORTED");
    await expect(parseImageFormat(bytes, "jxl", { codecs: { jxl: codec }, jxlMinimumPeak: 5 })).rejects.toThrow("JXL_HDR_UNSUPPORTED");
  });

  it("honors cancellation and closes the bitmap before attempting fallback", async () => {
    const abort = new AbortController();
    const close = nativeReadback([]);
    vi.stubGlobal("Float16Array", class {});
    vi.stubGlobal("createImageBitmap", async () => {
      abort.abort("cancelled");
      return { close };
    });
    const fallback = vi.fn(codec);
    await expect(parseImageFormat(bytes, "jxl", { codecs: { jxl: fallback }, signal: abort.signal })).rejects.toBe("cancelled");
    expect(close).toHaveBeenCalledOnce();
    expect(fallback).not.toHaveBeenCalled();
  });
});

describe("R187-601 display LUTs", () => {
  it.each([false, true])("matches a 17-step ramp for cube, blue-fastest 3DL and tiled image (swap=%s)", swap => {
    const rgb = (r: number, g: number, b: number): LutColor => swap ? [b,g,r] : [r,g,b];
    const cube = ["LUT_3D_SIZE 2"], mesh = ["0 255"], pixels: number[] = [];
    for (let i = 0; i < 8; i++) {
      const x = i & 1, y = (i >> 1) & 1, z = i >> 2;
      cube.push(rgb(x,y,z).join(" "));
      mesh.push(rgb(z,y,x).map(v => 255 * v).join(" "));
      pixels.push(...rgb(x,z,y).map(v => 255 * v));
    }
    const image = colorLutFromImage({ size: 2, width: 4, height: 2, pixels: Uint8Array.from(pixels), channels: 3 });
    for (const source of [parseColorCube(cube.join("\n")), parse3DLCube(mesh.join("\n")), image]) {
      const baked = bakeColorLutTexture(source, 17);
      expect(baked).toMatchObject({ transfer: "srgb", rowOrder: "red-fastest", domainMin: [0,0,0], domainMax: [1,1,1] });
      for (let i = 0; i <= 16; i++) {
        const color: LutColor = [i / 16, 0.25, 1 - i / 16];
        const reference = sampleColorLut(source, color);
        expect(reference).toEqual(rgb(...color));
        const offset = 4 * (i + 17 * (4 + 17 * (16 - i)));
        for (let c = 0; c < 3; c++) {
          const uploaded = Math.round(baked.data[offset + c]! * 255) / 255;
          expect(Math.abs(uploaded - reference[c]!)).toBeLessThanOrEqual(2 / 255);
        }
      }
    }
  });

  it("applies the input domain and linear transfer before display encoding", () => {
    const cube = "LUT_3D_SIZE 2\nDOMAIN_MAX 2 2 2\n" + "0 0 0\n1 1 1\n".repeat(4);
    const lut = bakeColorLutTexture(parseColorCube(cube, { transfer: "linear" }), 3);
    expect(lut.data[8]).toBeCloseTo(0.73536, 4);
    expect(lut.data[4]).toBeCloseTo(0.36078, 4);
    expect(() => parseColorCube(cube.replace("2 2 2", "2 0 2"))).toThrow("COLOR_LUT_DOMAIN");
    expect(() => parseColorCube(cube + "1 1 1")).toThrow("COLOR_LUT_MALFORMED");
    expect(() => parseColorCube("LUT_3D_SIZE 500")).toThrow("COLOR_LUT_SIZE");
  });
});
