/**
 * PVR coverage beyond the base RGBA8 / UNORM16 / BC1 fixtures: ETC1 and ETC2 RGB8 (blocks from Android's etc1tool,
 * decoded output compared with etc1tool's own decoder), PVRTC1 4bpp, premultiplied transparent sRGB, orientation
 * metadata, cube maps and texture arrays, each through parseImageFormat and texture.fromNativeImage. Compressed
 * formats retain their blocks when the device declares the format and carry the CPU decode as the fallback.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseImageFormat } from "../../packages/assets/src/loaders/ImageFormatLoaders";
import { texture } from "../../packages/engine/src/agent-api/nodes/texture";

const root = path.resolve(__dirname, "../..");
const file = (name: string) => new Uint8Array(readFileSync(path.join(root, "fixtures/formats/pvr", name)));
const px = (data: ArrayLike<number>, width: number, x: number, y: number) => Array.from({ length: 4 }, (_, c) => Number(data[(y * width + x) * 4 + c]));
const etc1toolDecode = new Uint8Array(readFileSync(path.join(root, "tools/formats-fixtures/sources/quadrants-8x8.etc1tool-decoded.rgb")));

describe("PVR extended formats", () => {
  it.each(["quadrants-etc1.pvr", "quadrants-etc2.pvr"])("%s CPU decode equals etc1tool's decoder", async (name) => {
    const image = await parseImageFormat(file(name), "pvr");
    expect(image.levels[0]!.encoding).toBe("rgba8");
    const data = image.levels[0]!.data;
    for (let i = 0; i < 64; i++) {
      expect([data[i * 4], data[i * 4 + 1], data[i * 4 + 2], data[i * 4 + 3]]).toEqual([etc1toolDecode[i * 3], etc1toolDecode[i * 3 + 1], etc1toolDecode[i * 3 + 2], 255]);
    }
  });

  it("retains ETC blocks when declared and uploads etc2-rgb8unorm with the CPU decode as fallback", async () => {
    for (const [name, encoding] of [["quadrants-etc1.pvr", "etc1"], ["quadrants-etc2.pvr", "etc2-rgb"]] as const) {
      const image = await parseImageFormat(file(name), "pvr", { gpuFormats: [encoding] });
      expect(image.levels[0]).toMatchObject({ encoding });
      const handle = texture.fromNativeImage(image);
      try {
        expect(handle.texture.format).toBe("etc2-rgb8unorm");
        expect(handle.texture.fallbackMipLevels).toHaveLength(1);
        expect(px(handle.texture.fallbackMipLevels[0]!.data, 8, 6, 6)).toEqual([etc1toolDecode[(6 * 8 + 6) * 3], etc1toolDecode[(6 * 8 + 6) * 3 + 1], etc1toolDecode[(6 * 8 + 6) * 3 + 2], 255]);
      } finally { handle.dispose(); }
    }
  });

  it("PVRTC1 4bpp decodes on the CPU and uploads natively with fallback when declared", async () => {
    const cpu = await parseImageFormat(file("solid-pvrtc4.pvr"), "pvr");
    expect(cpu.levels[0]!.encoding).toBe("rgba8");
    for (let i = 0; i < 64; i++) expect(px(cpu.levels[0]!.data, 8, i % 8, i >> 3)).toEqual([255, 132, 33, 255]);
    const gpu = await parseImageFormat(file("solid-pvrtc4.pvr"), "pvr", { gpuFormats: ["pvrtc1-4-rgb"] });
    const handle = texture.fromNativeImage(gpu);
    try {
      expect(handle.texture.format).toBe("pvrtc-4bpp-rgb-unorm");
      expect(px(handle.texture.fallbackMipLevels[0]!.data, 8, 3, 3)).toEqual([255, 132, 33, 255]);
    } finally { handle.dispose(); }
  });

  it("straightens premultiplied transparent sRGB pixels", async () => {
    const handle = texture.fromNativeImage(await parseImageFormat(file("premultiplied-srgb.pvr"), "pvr"));
    try {
      const left = px(handle.texture.mipLevels[0]!.data, 8, 1, 1);
      expect(left[3]).toBe(128);
      for (const [got, want] of [[left[0], 230], [left[1], 40], [left[2], 40]]) expect(Math.abs(got! - want!)).toBeLessThanOrEqual(2);
      expect(px(handle.texture.mipLevels[0]!.data, 8, 6, 6)).toEqual([40, 200, 60, 255]);
      expect(handle.texture.colorSpace).toBe("srgb");
    } finally { handle.dispose(); }
  });

  it("applies orientation metadata (y up) so the image matches the top-first fixture", async () => {
    const oriented = await parseImageFormat(file("orientation-flip-y.pvr"), "pvr");
    const reference = await parseImageFormat(file("quadrants-rgba8-srgb.pvr"), "pvr");
    expect(oriented.levels[0]!.data).toEqual(reference.levels[0]!.data);
    expect(oriented.diagnostics.join(" ")).toMatch(/orientation applied: y/);
    const handle = texture.fromNativeImage(oriented);
    handle.dispose();
  });

  it("expresses orientation as a UV transform when compressed blocks are retained", async () => {
    const bytes = file("quadrants-etc1.pvr");
    const meta = Uint8Array.from([0x50, 0x56, 0x52, 0x03, 3, 0, 0, 0, 3, 0, 0, 0, 0, 1, 0]);
    const out = new Uint8Array(bytes.length + meta.length);
    out.set(bytes.subarray(0, 52)); out.set(meta, 52); out.set(bytes.subarray(52), 52 + meta.length);
    new DataView(out.buffer).setUint32(48, meta.length, true);
    const handle = texture.fromNativeImage(await parseImageFormat(out, "pvr", { gpuFormats: ["etc1"] }));
    try { expect([handle.repeat, handle.offset]).toEqual([[1, -1], [0, 1]]); } finally { handle.dispose(); }
  });

  it("creates a cube texture from six PVR faces", async () => {
    const image = await parseImageFormat(file("cube-faces.pvr"), "pvr");
    expect(image.cubeFaces?.map((f) => f.face)).toEqual(["px", "nx", "py", "ny", "pz", "nz"]);
    const handle = texture.fromNativeImage(image);
    try {
      expect(handle.texture.dimension).toBe("cube");
      expect(handle.texture.cubeFaces.map((f) => px(f.mipLevels[0]!.data, 4, 0, 0).slice(0, 3))).toEqual([[255, 0, 0], [0, 255, 255], [0, 255, 0], [255, 0, 255], [0, 0, 255], [255, 255, 0]]);
    } finally { handle.dispose(); }
  });

  it("creates a 2d-array texture from PVR surfaces", async () => {
    const image = await parseImageFormat(file("array-3-layers.pvr"), "pvr");
    expect(image.layers).toBe(3);
    const handle = texture.fromNativeImage(image);
    try {
      expect([handle.texture.dimension, handle.texture.layers]).toEqual(["2d-array", 3]);
      const data = handle.texture.mipLevels[0]!.data;
      expect([0, 1, 2].map((layer) => Array.from(data.subarray(layer * 64, layer * 64 + 3)))).toEqual([[255, 0, 0], [0, 255, 0], [0, 0, 255]]);
    } finally { handle.dispose(); }
  });

  it("creates a 3d texture from a PVR volume (depth 4), applying a z flip", async () => {
    const width = 2, height = 2, depth = 4;
    const meta = Uint8Array.from([0x50, 0x56, 0x52, 0x03, 3, 0, 0, 0, 3, 0, 0, 0, 0, 0, 1]); // z out of the screen
    const bytes = new Uint8Array(52 + meta.length + width * height * depth * 4);
    const dv = new DataView(bytes.buffer);
    [0x03525650, 0, 0x61626772, 0x08080808, 0, 0, height, width, depth, 1, 1, 1, meta.length].forEach((v, i) => dv.setUint32(i * 4, v, true));
    bytes.set(meta, 52);
    for (let z = 0; z < depth; z++) bytes.fill(z * 60, 52 + meta.length + z * 16, 52 + meta.length + (z + 1) * 16);
    const image = await parseImageFormat(bytes, "pvr");
    expect(image.depth).toBe(4);
    const handle = texture.fromNativeImage(image);
    try {
      expect([handle.texture.dimension, handle.texture.depth]).toEqual(["3d", 4]);
      // Slice order reversed by the z flip: first slice now holds the last stored value.
      expect(handle.texture.mipLevels[0]!.data[0]).toBe(180);
      expect(handle.texture.mipLevels[0]!.data[3 * 16]).toBe(0);
    } finally { handle.dispose(); }
  });
});
