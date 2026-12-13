import { deflateSync, inflateSync } from "node:zlib";
import { KHR_SUPERCOMPRESSION_ZLIB, read, write } from "ktx-parse";
import { expect, it, vi } from "vitest";
import { exportKTX2, exportRenderTargetKTX2, type AuraKTX2Encoder, type AuraKTX2Texture } from "../../../packages/assets/src/exporters/KTX2Exporter";
import { MockRenderDevice, type RenderTargetPixelReadOptions } from "../../../packages/rendering/src/RenderDevice";

function bytes(data: Blob | Uint8Array): Uint8Array {
  if (!(data instanceof Uint8Array)) throw new Error("expected KTX2 bytes");
  return data;
}

it("R187-500 reopens every raw mip and independently inflates the lazy codec's ramps", async () => {
  const levels = [4, 2, 1].map((width, level) => ({
    data: Uint8Array.from({ length: width ** 2 * 4 }, (_, i) => level * 64 + i)
  }));
  const texture: AuraKTX2Texture = {
    width: 4, height: 4, format: "rgba8unorm-srgb", orientation: "rd", colorPrimaries: "bt709", levels
  };
  const encode: AuraKTX2Encoder["encode"] = async (input) => {
    const raw = read(bytes((await exportKTX2(input)).data));
    return {
      data: write({
        ...raw, supercompressionScheme: KHR_SUPERCOMPRESSION_ZLIB,
        levels: raw.levels.map(({ levelData }) => ({ levelData: deflateSync(levelData), uncompressedByteLength: levelData.length }))
      }),
      lossless: true
    };
  };
  const loadEncoder = vi.fn(() => ({ name: "zlib", supports: () => true, encode }));
  const raw = read(bytes((await exportKTX2(texture, { loadEncoder })).data));
  expect(raw).toMatchObject({ vkFormat: 43, keyValue: { KTXorientation: "rd" }, dataFormatDescriptor: [{ colorPrimaries: 1, transferFunction: 2 }] });
  expect(raw.levels.map(level => level.levelData)).toEqual(levels.map(level => level.data));
  expect(loadEncoder).not.toHaveBeenCalled();
  const compressed = read(bytes((await exportKTX2(texture, { encoding: "zlib", loadEncoder })).data));
  expect(loadEncoder).toHaveBeenCalledExactlyOnceWith("zlib", undefined);
  expect(compressed.supercompressionScheme).toBe(KHR_SUPERCOMPRESSION_ZLIB);
  expect(compressed.levels.map(level => new Uint8Array(inflateSync(level.levelData)))).toEqual(levels.map(level => level.data));
  await expect(exportKTX2(texture, { encoding: "zlib" })).rejects.toMatchObject({ code: "KTX2_ENCODER_UNAVAILABLE" });
});

it("R187-500 reads the selected live HDR attachment and writes bottom-up little-endian half pixels", async () => {
  const pixels = Float32Array.of(-1, 0, 0.5, 1, 2, 4, 8, 1);
  const device = Object.assign(new MockRenderDevice(), {
    readRenderTargetPixels: vi.fn(async (_options: RenderTargetPixelReadOptions) => pixels)
  });
  const target = device.createRenderTarget({ width: 1, height: 2, format: "rgba16f" });
  try {
    const output = await exportRenderTargetKTX2(device, target, { attachment: 0, colorPrimaries: "bt709" });
    expect(device.readRenderTargetPixels).toHaveBeenCalledExactlyOnceWith({ target, attachment: 0, signal: undefined });
    const decoded = read(bytes(output.data));
    expect(decoded).toMatchObject({ vkFormat: 97, pixelWidth: 1, pixelHeight: 2, keyValue: { KTXorientation: "ru" }, dataFormatDescriptor: [{ colorPrimaries: 1, transferFunction: 1 }] });
    expect(decoded.levels[0]!.levelData).toEqual(Uint8Array.of(0, 188, 0, 0, 0, 56, 0, 60, 0, 64, 0, 68, 0, 72, 0, 60));
  } finally { target.dispose(); device.dispose(); }
});
