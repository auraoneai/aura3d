import { inflateSync } from "node:zlib";
import { expect, it } from "vitest";
import { exportEXR } from "../../../packages/assets/src/exporters/EXRExporter";

it.each([["zip", 3, 16], ["zips", 2, 1]] as const)(
  "R187-498: independently reopens every %s block of a 33-row HDR ramp",
  (compression, formatCode, blockRows) => {
    const width = 64, height = 33;
    const red = Float32Array.from({ length: width * height }, (_, index) => (index % width - 16) / 8);
    const alpha = Uint16Array.from(red, (_, index) => index % width < 16 ? 0 : 0x3800);
    const result = exportEXR({ attachments: [{ name: "color", width, height, layers: [{ name: "", channels: [
      { name: "R", type: "float", data: red }, { name: "A", type: "half", data: alpha }
    ] }] }] }, { attachment: "color", layer: "", compression });
    const file = Buffer.from(result.data as Uint8Array);
    expect(file.readUInt32LE(0)).toBe(20000630);
    let cursor = 8;
    function cstring(): string {
      const end = file.indexOf(0, cursor);
      const string = file.toString("ascii", cursor, end);
      cursor = end + 1;
      return string;
    }
    let code: number | undefined;
    for (let name = cstring(); name; name = cstring()) {
      cstring();
      const size = file.readUInt32LE(cursor);
      cursor += 4;
      if (name === "compression") code = file[cursor];
      cursor += size;
    }
    expect(code).toBe(formatCode);
    const chunks = Math.ceil(height / blockRows);
    let compressedBlocks = 0;
    for (let block = 0; block < chunks; block++) {
      const y = block * blockRows;
      const rows = Math.min(blockRows, height - y);
      const offset = Number(file.readBigUInt64LE(cursor + block * 8));
      expect(file.readInt32LE(offset)).toBe(y);
      const size = file.readUInt32LE(offset + 4);
      const payload = file.subarray(offset + 8, offset + 8 + size);
      const rawSize = rows * width * 6;
      let scanlines = payload;
      if (size < rawSize) {
        compressedBlocks++;
        const predicted = inflateSync(payload, { maxOutputLength: rawSize });
        expect(predicted.length).toBe(rawSize);
        for (let i = 1; i < predicted.length; i++) predicted[i] = (predicted[i]! + predicted[i - 1]! - 128) & 255;
        scanlines = Buffer.alloc(rawSize);
        for (let i = 0; i < rawSize / 2; i++) {
          scanlines[2 * i] = predicted[i]!;
          scanlines[2 * i + 1] = predicted[i + rawSize / 2]!;
        }
      }
      for (let row = 0; row < rows; row++) {
        for (let x = 0; x < width; x++) {
          const pixel = (y + row) * width + x;
          const base = row * width * 6;
          expect(scanlines.readUInt16LE(base + x * 2)).toBe(alpha[pixel]);
          expect(scanlines.readFloatLE(base + width * 2 + x * 4)).toBe(red[pixel]);
        }
      }
    }
    expect(compressedBlocks).toBe(chunks);
  }
);
