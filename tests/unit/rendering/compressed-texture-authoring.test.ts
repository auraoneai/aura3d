import { describe, expect, it } from "vitest";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import { compressedTextureByteLength, type TextureCompressedFormat } from "../../../packages/rendering/src/Texture";
import { resolveCompressedTextureFormatReal } from "../../../packages/rendering/src/webgl2/TextureFormats";

describe("compressed image authoring", () => {
  it("requires complete decoded levels, snapshots their pixels and preserves transfer metadata", () => {
    const mipmaps = [8, 4].map(width => ({ width, height: width, data: new Uint8Array(width * width) }));
    const fallbackMipmaps = mipmaps.map(({ width, height }) => ({ width, height, data: new Uint8Array(width * height * 4).fill(width) }));
    expect(() => texture.compressed({ format: "bc3", mipmaps, fallbackMipmaps: fallbackMipmaps.slice(1) })).toThrow(/every authored/);
    const handle = texture.compressed({ format: "bc3", mipmaps, fallbackMipmaps, colorSpace: "srgb" });
    try {
      expect(handle.texture.colorSpace).toBe("srgb");
      expect(handle.texture.byteLength).toBe(80);
      expect(handle.texture.fallbackByteLength).toBe(320);
      fallbackMipmaps[1]!.data.fill(0);
      expect(handle.texture.fallbackTextureLevels[1]!.data).toEqual(new Uint8Array(64).fill(4));
    } finally { handle.dispose(); }
  });

  it("supports authored array ranges, retaining a complete mip for a lagging device", () => {
    const array = texture.compressedArray({ format: "bc1", layers: 3,
      mipmaps: [{ width: 4, height: 4, data: new Uint8Array(24) }] });
    try {
      array.updateMip(0, new Uint8Array(16).fill(2), { layer: 1, layerCount: 2 });
      array.updateMip(0, new Uint8Array(8).fill(3), { layer: 0 });
      expect(array.texture.compressedRange(0, 0)).toBeUndefined();
      expect(array.texture.compressedRange(0, 1)).toMatchObject({ start: 0, count: 1 });
      expect([...array.texture.getMipLevel(0)!.data]).toEqual([...Array(8).fill(3), ...Array(16).fill(2)]);
    } finally { array.dispose(); }
  });

  it("requires six matching decoded cube faces and rejects duplicates", () => {
    const faces = (["px","nx","py","ny","pz","nz"] as const).map(face => ({ face, mipmaps: [{ width: 4, height: 4, data: new Uint8Array(8) }] }));
    const fallbackFaces = faces.map(({ face }) => ({ face, mipmaps: [{ width: 4, height: 4, data: new Uint8Array(64).fill(255) }] }));
    expect(() => texture.compressedCube({ format: "bc1-rgb", faces, fallbackFaces: [...fallbackFaces.slice(1), fallbackFaces[1]!] })).toThrow(/Duplicate/);
    const handle = texture.compressedCube({ format: "bc1-rgb", faces, fallbackFaces });
    try { expect(handle.texture.fallbackByteLength).toBe(384); } finally { handle.dispose(); }
  });

  it("charges complete physical blocks at odd sizes and at the last mip", () => {
    const cases: [TextureCompressedFormat, number, number][] = [
      ["bc1-rgba-unorm", 48, 8], ["bc2-rgba-unorm", 96, 16], ["bc4-r-snorm", 48, 8],
      ["bc5-rg-snorm", 96, 16], ["bc6h-rgb-float", 96, 16], ["bc7-rgba-unorm", 96, 16],
      ["etc2-rgba8unorm", 96, 16], ["astc-6x5-rgba-unorm", 32, 16], ["astc-12x12-rgba-unorm", 16, 16],
      ["pvrtc-2bpp-rgb-unorm", 32, 32], ["pvrtc-4bpp-rgba-unorm", 48, 32]
    ];
    for (const [format, odd, tail] of cases) {
      expect(compressedTextureByteLength(9, 5, format), format).toBe(odd);
      expect(compressedTextureByteLength(1, 1, format), format).toBe(tail);
    }
    const gl = { getExtension: () => ({}) } as unknown as WebGL2RenderingContext;
    expect(resolveCompressedTextureFormatReal("astc-6x5-rgba-unorm", "srgb", gl)).toBe(0x93d3);
    expect(resolveCompressedTextureFormatReal("bc5-rg-snorm", "linear", gl)).toBe(0x8dbe);
    expect(resolveCompressedTextureFormatReal("bc6h-rgb-float", "linear", gl)).toBe(0x8e8e);
    expect(resolveCompressedTextureFormatReal("pvrtc-2bpp-rgba-unorm", "linear", gl)).toBe(0x8c03);
  });
});
