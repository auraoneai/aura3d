import { zstdCompressSync } from "node:zlib";
import {
  createDefaultContainer,
  KHR_DF_TRANSFER_LINEAR,
  KHR_SUPERCOMPRESSION_ZSTD,
  VK_FORMAT_R8G8B8A8_UNORM,
  write as writeKtx2
} from "ktx-parse";

/** An authored RGBA8 chain with unique row and mip values. */
export function rawKtx2Chain(zstd: boolean, orientation?: string) {
  const original = [4, 2, 1].map((width, index) => ({
    width,
    height: width,
    data: Uint8Array.from({ length: width * width * 4 }, (_, component) => 40 * index + component)
  }));
  const container = createDefaultContainer();
  container.vkFormat = VK_FORMAT_R8G8B8A8_UNORM;
  container.pixelWidth = 4;
  container.pixelHeight = 4;
  container.dataFormatDescriptor[0]!.transferFunction = KHR_DF_TRANSFER_LINEAR;
  if (orientation !== undefined) container.keyValue.KTXorientation = orientation;
  if (zstd) container.supercompressionScheme = KHR_SUPERCOMPRESSION_ZSTD;
  container.levels = original.map(({ data }) => ({
    levelData: zstd ? zstdCompressSync(data) : data,
    uncompressedByteLength: data.byteLength
  }));
  return { bytes: writeKtx2(container), original };
}
