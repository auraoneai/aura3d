// The order matches the contiguous KHR ASTC enums for linear and sRGB.
const astcSizes = ["4x4","5x4","5x5","6x5","6x6","8x5","8x6","8x8","10x5","10x6","10x8","10x10","12x10","12x12"] as const;
export type TextureCompressedFormat =
  | "bc1-rgb-unorm" | "bc1-rgba-unorm" | "bc2-rgba-unorm" | "bc3-rgba-unorm"
  | "bc4-r-unorm" | "bc4-r-snorm" | "bc5-rg-unorm" | "bc5-rg-snorm"
  | "bc6h-rgb-ufloat" | "bc6h-rgb-float" | "bc7-rgba-unorm"
  | "etc2-rgba8unorm" | "etc2-rgb8unorm"
  | `astc-${typeof astcSizes[number]}-rgba-unorm`
  | `pvrtc-${2 | 4}bpp-${"rgb" | "rgba"}-unorm`;

interface Block {
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly minBlocks: number;
  readonly astcIndex?: number;
}
const blocks = new Map<string, Block>();
for (const name of ["bc1-rgb-unorm", "bc1-rgba-unorm", "bc4-r-unorm", "bc4-r-snorm", "etc2-rgb8unorm"]) {
  blocks.set(name, { width: 4, height: 4, bytes: 8, minBlocks: 1 });
}
for (const name of ["bc2-rgba-unorm", "bc3-rgba-unorm", "bc5-rg-unorm", "bc5-rg-snorm", "bc6h-rgb-ufloat", "bc6h-rgb-float", "bc7-rgba-unorm", "etc2-rgba8unorm"]) {
  blocks.set(name, { width: 4, height: 4, bytes: 16, minBlocks: 1 });
}
astcSizes.forEach((size, astcIndex) => {
  const [width, height] = size.split("x").map(Number);
  blocks.set(`astc-${size}-rgba-unorm`, { width: width!, height: height!, bytes: 16, minBlocks: 1, astcIndex });
});
for (const bpp of [2, 4]) for (const channels of ["rgb", "rgba"]) {
  blocks.set(`pvrtc-${bpp}bpp-${channels}-unorm`, { width: 16 / bpp, height: 4, bytes: 8, minBlocks: 2 });
}

export function isCompressedTextureFormat(format: string): format is TextureCompressedFormat {
  return blocks.has(format);
}

export function compressedBlockDescriptor(format: TextureCompressedFormat): Block {
  const block = blocks.get(format);
  if (!block) throw new Error(`UNSUPPORTED_COMPRESSED_FORMAT:${format}`);
  return block;
}

export function compressedBlockByteLength(format: TextureCompressedFormat): number {
  return compressedBlockDescriptor(format).bytes;
}

export function compressedLayout(width: number, height: number, format: TextureCompressedFormat) {
  const block = compressedBlockDescriptor(format);
  const columns = Math.max(block.minBlocks, Math.ceil(width / block.width));
  const rowsPerImage = Math.max(block.minBlocks, Math.ceil(height / block.height));
  const bytesPerRow = columns * block.bytes;
  return { width: columns * block.width, height: rowsPerImage * block.height, bytesPerRow, rowsPerImage, byteLength: rowsPerImage * bytesPerRow };
}

export function compressedTextureByteLength(width: number, height: number, format: TextureCompressedFormat): number {
  return compressedLayout(width, height, format).byteLength;
}
