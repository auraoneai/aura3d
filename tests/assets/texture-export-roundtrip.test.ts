import { describe, expect, it } from "vitest";
import { deflateSync, inflateSync } from "node:zlib";
import { read, write } from "ktx-parse";
import { exportEXR } from "../../packages/assets/src/exporters/EXRExporter";
import { exportKTX2, exportTextureKTX2, exportRenderTargetKTX2, type AuraKTX2Encoder } from "../../packages/assets/src/exporters/KTX2Exporter";
import { Texture } from "../../packages/rendering/src/Texture";
import type { RenderTarget } from "../../packages/rendering/src/RenderDevice";

function bytes(value: Uint8Array | Blob): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new Error("Expected byte result");
  return value;
}

describe("linear OpenEXR ZIP scanlines", () => {
  it.each(["zip", "zips"] as const)("reads the final partial block, signed HDR and alpha with %s", compression => {
    const width = 129, height = 33;
    const hdr = Float32Array.from({ length: width * height }, (_, i) => i / 777 - 1.25);
    const alpha = Float32Array.from(hdr, (_, i) => i % 2 ? 0.1 : 1);
    const data = Buffer.from(bytes(exportEXR({ attachments: [{ name: "color", width, height, layers: [
      { name: "", channels: [{ name: "R", type: "float", data: hdr }, { name: "A", type: "half", data: alpha }] }
    ] }] }, { attachment: "color", layer: "", compression }).data));
    // Read independently of the SDK loader. Check the compression tag, channel
    // order, scanline table and inverse predictor against Node's zlib.
    expect(data.readUInt32LE()).toBe(20000630);
    let cursor = 8;
    const string = () => {
      const end = data.indexOf(0, cursor);
      if (end < 0) throw new Error("Unterminated name");
      const name = data.toString("utf8", cursor, end);
      cursor = end + 1;
      return name;
    };
    const attributes = new Map<string, Buffer>();
    for (let name = string(); name; name = string()) {
      string();
      const length = data.readUInt32LE(cursor);
      cursor += 4;
      attributes.set(name, data.subarray(cursor, cursor + length));
      cursor += length;
    }
    const lines = compression === "zip" ? 16 : 1;
    expect(attributes.get("compression")![0]).toBe(lines === 16 ? 3 : 2);
    expect(attributes.get("channels")![0]).toBe(65);
    expect(attributes.get("channels")![18]).toBe(82);
    for (let y = 0; y < height; y += lines) {
      const start = Number(data.readBigUInt64LE(cursor));
      cursor += 8;
      expect(data.readInt32LE(start)).toBe(y);
      const size = data.readUInt32LE(start + 4);
      const rows = Math.min(lines, height - y);
      const raw = Buffer.alloc(rows * width * 6);
      expect(size).toBeLessThan(raw.length);
      const deltas = inflateSync(data.subarray(start + 8, start + 8 + size));
      expect(deltas.length).toBe(raw.length);
      let previous = 0;
      for (let i = 0; i < deltas.length; i++) {
        previous = (previous + deltas[i]! - (i ? 128 : 0)) & 255;
        raw[(i * 2) % raw.length + Number(i >= raw.length / 2)] = previous;
      }
      const expected = Buffer.alloc(raw.length);
      for (let row = 0; row < rows; row++) {
        for (let x = 0; x < width; x++) {
          const index = (y + row) * width + x;
          expected.writeUInt16LE(index % 2 ? 0x2e66 : 0x3c00, row * width * 6 + 2 * x);
          expected.writeFloatLE(hdr[index]!, row * width * 6 + width * 2 + 4 * x);
        }
      }
      expect(raw.equals(expected)).toBe(true);
    }
  });
});

const options = { orientation: "rd", colorPrimaries: "bt709" } as const;

describe("live KTX2 adapters", () => {
  it("reopens every sRGB mip with exact samples before and after lazy zlib compression", async () => {
    const mipLevels = [16, 8, 4, 2, 1].map(width => ({
      width, height: width, data: Uint8Array.from({ length: width * width * 4 }, (_, i) => i * 13 + width)
    }));
    const texture = new Texture({ width: 16, height: 16, colorSpace: "srgb", mipLevels });
    let loads = 0;
    const loadEncoder = (): AuraKTX2Encoder => {
      loads++;
      return {
        name: "zlib", supports: (_, encoding) => encoding === "zlib",
        async encode(source) {
          const container = read(bytes((await exportKTX2(source)).data));
          container.supercompressionScheme = 3;
          for (const level of container.levels) level.levelData = deflateSync(level.levelData);
          return { data: write(container), lossless: true };
        }
      };
    };
    for (const encoding of ["none", "zlib"] as const) {
      const result = read(bytes((await exportTextureKTX2(texture, { ...options, encoding, loadEncoder })).data));
      expect(loads).toBe(encoding === "none" ? 0 : 1);
      expect(result.keyValue.KTXorientation).toBe("rd");
      expect(result.dataFormatDescriptor[0]).toMatchObject({ colorPrimaries: 1, transferFunction: 2 });
      expect(result.levels).toHaveLength(mipLevels.length);
      result.levels.forEach((level, i) => {
        const samples = encoding === "none" ? level.levelData : inflateSync(level.levelData);
        expect(new Uint8Array(samples)).toEqual(mipLevels[i]!.data);
      });
    }
    await expect(exportTextureKTX2(texture, { ...options, encoding: "basis-uastc", loadEncoder: async () => undefined }))
      .rejects.toMatchObject({ code: "KTX2_ENCODER_UNAVAILABLE" });
    for (const change of ["color", "orientation"]) {
      const codec = loadEncoder();
      const encoder: AuraKTX2Encoder = {
        ...codec,
        async encode(source, config) {
          const container = read((await codec.encode(source, config)).data);
          if (change === "color") container.dataFormatDescriptor[0]!.transferFunction = 1;
          else container.keyValue.KTXorientation = "ru";
          return { data: write(container), lossless: true };
        }
      };
      await expect(exportTextureKTX2(texture, { ...options, encoding: "zlib", encoder }))
        .rejects.toMatchObject({ code: change === "color" ? "KTX2_ENCODER_COLOR" : "KTX2_ENCODER_ORIENTATION" });
    }
    texture.dispose();
    await expect(exportTextureKTX2(texture, options)).rejects.toMatchObject({ code: "KTX2_INVALID_TEXTURE" });
  });

  it("reads each requested attachment mip bottom-up and preserves linear half samples", async () => {
    const texture = new Texture({ width: 2, height: 2, format: "rgba16f", renderAttachment: true, mipLevelCount: 2 });
    const target: RenderTarget = { id: 1, label: "", width: 2, height: 2, colorTexture: texture,
      colorTextures: [texture, texture], disposed: false, dispose() {} };
    const calls: number[] = [];
    const result = await exportRenderTargetKTX2({
      async readRenderTargetPixels({ attachment, mipLevel }) {
        expect(attachment).toBe(1);
        calls.push(mipLevel!);
        return mipLevel ? Float32Array.of(1, 0, 0, 1) : new Float32Array(16).fill(-2, 0, 8).fill(4, 8);
      }
    }, target, { ...options, attachment: 1, mipLevelCount: 2 });
    const container = read(bytes(result.data));
    expect(calls).toEqual([0, 1]);
    expect(container.vkFormat).toBe(97);
    expect(container.keyValue.KTXorientation).toBe("rd");
    expect(container.dataFormatDescriptor[0]!.transferFunction).toBe(1);
    const words = container.levels.map(level => new Uint16Array(level.levelData.slice().buffer));
    expect(words[0]).toEqual(new Uint16Array(16).fill(0x4400, 0, 8).fill(0xc000, 8));
    expect(words[1]).toEqual(Uint16Array.of(0x3c00, 0, 0, 0x3c00));
    const controller = new AbortController();
    const pending = exportRenderTargetKTX2({ readRenderTargetPixels: () => new Promise(() => {}) },
      target, { ...options, attachment: 0, signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "EXPORT_CANCELLED" });
    expect(texture.disposed).toBe(false);
    texture.dispose();
  });
});
