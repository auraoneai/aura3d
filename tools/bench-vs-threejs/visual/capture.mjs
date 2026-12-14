import { createHash } from "node:crypto";

const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");
const pngEnd = Buffer.from("0000000049454e44ae426082", "hex");

export function captureDigest(bytes) {
  if (!bytes.subarray(0, pngSignature.length).equals(pngSignature) ||
      !bytes.subarray(-pngEnd.length).equals(pngEnd)) {
    throw new Error("expected a complete lossless PNG");
  }
  return createHash("sha256").update(bytes).digest("hex");
}

// A single canonical OpenEXR encoding for both offline references and renderer output.
// Uncompressed, single-part scanline FLOAT data, B, G, R channels, increasing Y.
function scanlineHeader(width, height) {
  if (![width, height].every((d) => Number.isSafeInteger(d) && d > 0) || width * height > 16_777_216) {
    throw new RangeError("invalid radiance extent");
  }
  const ints = (...values) => {
    const out = Buffer.alloc(values.length * 4);
    values.forEach((v, i) => out.writeInt32LE(v, 4 * i));
    return out;
  };
  const string = (s) => Buffer.from(s + "\0");
  const attr = (name, type, data) => Buffer.concat([string(name), string(type), ints(data.length), data]);
  const channels = ["B", "G", "R"].map((name) => Buffer.concat([string(name), ints(2, 0, 1, 1)]));
  const box = ints(0, 0, width - 1, height - 1);
  const zero = Buffer.alloc(1), one = ints(0x3f800000);
  return Buffer.concat([
    ints(20000630, 2), attr("channels", "chlist", Buffer.concat([...channels, zero])),
    attr("compression", "compression", zero), attr("dataWindow", "box2i", box), attr("displayWindow", "box2i", box),
    attr("lineOrder", "lineOrder", zero), attr("pixelAspectRatio", "float", one),
    attr("screenWindowCenter", "v2f", ints(0, 0)), attr("screenWindowWidth", "float", one), zero
  ]);
}

export function encodeRadiance(rgb, width, height) {
  const header = scanlineHeader(width, height);
  if (!(rgb instanceof Float32Array) || rgb.length !== width * height * 3) throw new Error("expected RGB32F radiance");
  const bytes = Buffer.alloc(header.length + height * (16 + 12 * width));
  header.copy(bytes);
  let offset = header.length + height * 8;
  for (let y = 0; y < height; y++) {
    bytes.writeBigUInt64LE(BigInt(offset), header.length + 8 * y);
    offset = bytes.writeInt32LE(y, offset);
    offset = bytes.writeInt32LE(12 * width, offset);
    for (let c = 2; c >= 0; c--) for (let x = 0; x < width; x++) {
      const sample = rgb[3 * (y * width + x) + c];
      if (!Number.isFinite(sample)) throw new Error("nonfinite radiance");
      offset = bytes.writeFloatLE(sample, offset);
    }
  }
  return bytes;
}

export function decodeRadiance(bytes, width, height) {
  const header = scanlineHeader(width, height);
  if (!header.equals(bytes.subarray(0, header.length)) || bytes.length !== header.length + height * (16 + 12 * width)) {
    throw new Error("unexpected EXR extent or encoding");
  }
  const rgb = new Float32Array(width * height * 3);
  let offset = header.length + height * 8;
  for (let y = 0; y < height; y++) {
    if (Number(bytes.readBigUInt64LE(header.length + 8 * y)) !== offset ||
      bytes.readInt32LE(offset) !== y || bytes.readInt32LE(offset + 4) !== width * 12) throw new Error("invalid EXR scanline");
    offset += 8;
    for (let c = 2; c >= 0; c--) for (let x = 0; x < width; x++) {
      const sample = bytes.readFloatLE(offset);
      if (!Number.isFinite(sample)) throw new Error("nonfinite radiance");
      rgb[3 * (y * width + x) + c] = sample;
      offset += 4;
    }
  }
  return rgb;
}
