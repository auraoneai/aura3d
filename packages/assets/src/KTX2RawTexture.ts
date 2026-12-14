import { KHR_SUPERCOMPRESSION_NONE, KHR_SUPERCOMPRESSION_ZSTD, VK_FORMAT_R8G8B8A8_SRGB, VK_FORMAT_R8G8B8A8_UNORM } from "ktx-parse";
import type { KTX2BasisTranscodedTexture, KTX2BasisTextureTranscoderOptions } from "./KTX2BasisTextureTranscoder.js";

const HEADER_BYTES = 80;
const LEVEL_INDEX_BYTES = 24;
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;
const ORIENTATION_KEY = new TextEncoder().encode("KTXorientation\0");

function readOrientation(
  bytes: Uint8Array, view: DataView, indexEnd: number, firstMipOffset: number
): { flipX: boolean; flipY: boolean } {
  const offset = view.getUint32(56, true);
  const length = view.getUint32(60, true);
  const end = offset + length;
  if (length > 0 && (offset < indexEnd || offset % 4 !== 0 || end > firstMipOffset)) {
    throw new Error("Invalid raw KTX2 key/value range");
  }
  for (let entry = offset; entry < end;) {
    if (end - entry < 4) throw new Error("Truncated raw KTX2 key/value entry");
    const size = view.getUint32(entry, true);
    const start = entry + 4;
    entry = start + Math.ceil(size / 4) * 4;
    if (size === 0 || entry > end) throw new Error("Invalid raw KTX2 key/value entry");
    if (size < ORIENTATION_KEY.length || !ORIENTATION_KEY.every((byte, index) => bytes[start + index] === byte)) continue;
    const valueOffset = start + ORIENTATION_KEY.length;
    const orientation = String.fromCharCode(bytes[valueOffset]!, bytes[valueOffset + 1]!);
    if (size !== ORIENTATION_KEY.length + 3 || bytes[valueOffset + 2] !== 0 || !/^[rl][du]$/.test(orientation)) {
      throw new Error("Invalid raw KTX2 orientation");
    }
    return { flipX: orientation[0] === "l", flipY: orientation[1] === "u" };
  }
  return { flipX: false, flipY: false };
}

function orientMip(data: Uint8Array, width: number, height: number, flipX: boolean, flipY: boolean): void {
  const rowBytes = width * 4;
  if (flipY && height > 1) {
    const row = new Uint8Array(rowBytes);
    for (let top = 0, bottom = height - 1; top < bottom; top += 1, bottom -= 1) {
      const topOffset = top * rowBytes;
      const bottomOffset = bottom * rowBytes;
      row.set(data.subarray(topOffset, topOffset + rowBytes));
      data.copyWithin(topOffset, bottomOffset, bottomOffset + rowBytes);
      data.set(row, bottomOffset);
    }
  }
  if (flipX && width > 1) {
    // Four-byte moves keep each pixel's RGBA channels together.
    const pixels = new Uint32Array(data.buffer, data.byteOffset, width * height);
    for (let row = 0; row < height; row += 1) {
      for (let left = row * width, right = left + width - 1; left < right; left += 1, right -= 1) {
        const pixel = pixels[left]!;
        pixels[left] = pixels[right]!;
        pixels[right] = pixel;
      }
    }
  }
}

export function ktx2VkFormat(bytes: Uint8Array): number {
  return bytes.byteLength >= 16 ? new DataView(bytes.buffer, bytes.byteOffset, 16).getUint32(12, true) : 0;
}

/** Read a two-dimensional raw RGBA8 texture without starting the Basis transcoder. */
export async function decodeRawKTX2(
  bytes: Uint8Array,
  vkFormat: number,
  { colorSpace, maxDimension, signal }: KTX2BasisTextureTranscoderOptions
): Promise<KTX2BasisTranscodedTexture> {
  if (vkFormat !== VK_FORMAT_R8G8B8A8_UNORM && vkFormat !== VK_FORMAT_R8G8B8A8_SRGB) {
    throw new Error(`Unsupported raw KTX2 Vulkan format ${vkFormat}`);
  }
  if (maxDimension !== undefined && (!Number.isSafeInteger(maxDimension) || maxDimension <= 0)) {
    throw new Error("Invalid KTX2 maximum dimension");
  }
  signal?.throwIfAborted();
  if (bytes.byteLength < HEADER_BYTES) throw new Error("Truncated raw KTX2 header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(20, true);
  const height = view.getUint32(24, true);
  if (view.getUint32(16, true) !== 1 || !width || !height || width > 32768 || height > 32768 ||
    view.getUint32(28, true) !== 0 || view.getUint32(32, true) !== 0 || view.getUint32(36, true) !== 1) {
    throw new Error("Raw KTX2 requires a 2D RGBA8 texture");
  }
  const levelCount = Math.max(1, view.getUint32(40, true));
  const scheme = view.getUint32(44, true);
  if (scheme !== KHR_SUPERCOMPRESSION_NONE && scheme !== KHR_SUPERCOMPRESSION_ZSTD) {
    throw new Error(`Unsupported raw KTX2 supercompression scheme ${scheme}`);
  }
  const uncompressed = scheme === KHR_SUPERCOMPRESSION_NONE;
  const indexEnd = HEADER_BYTES + levelCount * LEVEL_INDEX_BYTES;
  if (levelCount > Math.floor(Math.log2(Math.max(width, height))) + 1 || indexEnd > bytes.byteLength) {
    throw new Error("Invalid raw KTX2 level index");
  }
  const levels = [];
  let totalBytes = 0;
  let previousOffset = bytes.byteLength;
  for (let level = 0; level < levelCount; level += 1) {
    const entry = HEADER_BYTES + level * LEVEL_INDEX_BYTES;
    const offset = Number(view.getBigUint64(entry, true));
    const length = Number(view.getBigUint64(entry + 8, true));
    const declaredBytes = Number(view.getBigUint64(entry + 16, true));
    const mipWidth = Math.max(1, width >>> level);
    const mipHeight = Math.max(1, height >>> level);
    const expectedBytes = mipWidth * mipHeight * 4;
    // KTX2 stores payloads starting at the smallest mip. Walk the index
    // backwards through that storage to reject overlapping ranges.
    if (offset < indexEnd || length < 1 || offset + length > previousOffset || (uncompressed && offset % 4 !== 0)) {
      throw new Error(`Invalid raw KTX2 mip ${level} byte range`);
    }
    previousOffset = offset;
    if (declaredBytes !== expectedBytes || (uncompressed && length !== expectedBytes)) {
      throw new Error(`Invalid raw KTX2 mip ${level} byte length`);
    }
    if (maxDimension !== undefined && Math.max(mipWidth, mipHeight) > maxDimension) continue;
    totalBytes += expectedBytes;
    if (totalBytes > MAX_OUTPUT_BYTES) throw new Error("KTX2 output exceeds byte limit");
    levels.push({ offset, length, expectedBytes, width: mipWidth, height: mipHeight });
  }
  if (!levels.length) throw new Error(`maxDimension ${maxDimension} skipped every mip level`);
  const { flipX, flipY } = readOrientation(bytes, view, indexEnd, previousOffset);

  const mipLevels = [];
  for (const level of levels) {
    signal?.throwIfAborted();
    const input = bytes.subarray(level.offset, level.offset + level.length);
    let data: Uint8Array;
    if (uncompressed) {
      data = new Uint8Array(input);
    } else if (typeof Worker !== "undefined") {
      const { decompressZstdFallback } = await import("./loaders/ZstdDecoder.js");
      data = await decompressZstdFallback(input, level.expectedBytes, signal);
    } else {
      const { decodeZstdReference } = await import("./workers/zstd.worker.js");
      data = await decodeZstdReference(input, level.expectedBytes);
    }
    if (flipX || flipY) orientMip(data, level.width, level.height, flipX, flipY);
    mipLevels.push({ width: level.width, height: level.height, data });
  }
  signal?.throwIfAborted();
  return {
    width: mipLevels[0]!.width,
    height: mipLevels[0]!.height,
    format: "rgba8",
    colorSpace: colorSpace ?? (vkFormat === VK_FORMAT_R8G8B8A8_SRGB ? "srgb" : "linear"),
    data: mipLevels[0]!.data,
    mipLevels,
    hasAlpha: true,
    isUASTC: false
  };
}
