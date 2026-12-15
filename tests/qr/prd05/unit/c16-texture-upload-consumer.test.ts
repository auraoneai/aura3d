/**
 * 05-C16 — `WebGL2TextureRegistry.uploadTexture` consumes the C-16 slot
 * (`resolveCompressedTextureFormatSlot().get(rendererQrFlags())`).
 *
 * - A3D_QR_ASSETS on: an sRGB ASTC 4x4 texture uploads with
 *   COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR (the internal format ANGLE Metal
 *   reports in the macos-14 lane browser run).
 * - 5.0: flag off / no provider no longer runs the colour-space-blind legacy
 *   resolver (it uploaded sRGB content under the linear constant); uploads use
 *   `resolveCompressedTextureFormatReal` (26eae82e2), as the default-flag
 *   tests/unit/rendering/native-bc1-image.test.ts asserts. Rewritten cases are
 *   listed in docs/project/status/retired-tests.md §5.
 * - flag on, sRGB S3TC without the s3tc_srgb extension: no compressed upload;
 *   the RGBA8 fallback path is used instead of uploading linear DXT data.
 *
 * Unit evidence only; the row's "Done when" is the ANGLE Metal assertion in
 * the lane browser run on main.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../../../packages/rendering/src/lanes/prd05";
import { Texture, type TextureCompressedFormat } from "../../../../packages/rendering/src/Texture";
import { WebGL2TextureRegistry } from "../../../../packages/rendering/src/webgl2/TextureUpload";
import { setRendererQrFlags } from "../../../../packages/rendering/src/renderer/FrameGraph";
import type { WebGL2DeviceHost } from "../../../../packages/rendering/src/webgl2/DeviceHost";
import type { QrFlags } from "../../../../packages/rendering/src/contracts/core";
import { resolveCompressedTextureFormatSlot } from "../../../../packages/rendering/src/contracts/textureFormats";

const ASTC = { COMPRESSED_RGBA_ASTC_4x4_KHR: 0x93b0, COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR: 0x93d0 };
const S3TC = { COMPRESSED_RGBA_S3TC_DXT1_EXT: 0x83f1, COMPRESSED_RGBA_S3TC_DXT5_EXT: 0x83f3 };
const FLAGS_OFF: QrFlags = { values: {}, on: () => false };
const ASSETS_ON: QrFlags = { values: { A3D_QR_ASSETS: true }, on: (name) => name === "A3D_QR_ASSETS" };

function harness(extensions: Record<string, unknown>) {
  const calls: { name: string; args: unknown[] }[] = [];
  const record = (name: string) => (...args: unknown[]) => { calls.push({ name, args }); };
  const gl = {
    TEXTURE_2D: 0x0de1, TEXTURE_2D_ARRAY: 0x8c1a, TEXTURE_BASE_LEVEL: 0x813c, TEXTURE_MAX_LEVEL: 0x813d,
    RGBA: 0x1908, RGBA8: 0x8058, SRGB8_ALPHA8: 0x8c43, UNSIGNED_BYTE: 0x1401,
    UNPACK_FLIP_Y_WEBGL: 0x9240, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241, UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243, BROWSER_DEFAULT_WEBGL: 0x9244, NONE: 0,
    createTexture: () => ({}),
    deleteTexture: record("deleteTexture"), bindTexture: record("bindTexture"), pixelStorei: record("pixelStorei"),
    texParameteri: record("texParameteri"), texImage2D: record("texImage2D"), texStorage2D: record("texStorage2D"),
    generateMipmap: record("generateMipmap"), compressedTexImage2D: record("compressedTexImage2D"),
    getExtension: (name: string) => extensions[name] ?? null,
    getParameter: () => 4096
  } as unknown as WebGL2RenderingContext;
  const host = {
    gl,
    device: {},
    stateCache: { invalidate: () => undefined },
    counters: { releasedTextureHandles: 0 },
    textureBudgetPolicy: undefined,
    lifecycle: { readError: () => null }
  } as unknown as WebGL2DeviceHost;
  return { registry: new WebGL2TextureRegistry(host), calls, device: host.device };
}

function compressed(format: TextureCompressedFormat, colorSpace: "srgb" | "linear", withFallback = false): Texture {
  const bytes = format === "bc1-rgba-unorm" ? 8 : 16; // one 4x4 block
  return new Texture({
    width: 4, height: 4, format, colorSpace, label: `${format}-${colorSpace}`,
    mipLevels: [{ width: 4, height: 4, data: new Uint8Array(bytes) }],
    ...(withFallback ? { fallbackMipLevels: [{ width: 4, height: 4, data: new Uint8Array(4 * 4 * 4) }] } : {})
  });
}

function compressedInternalFormats(calls: { name: string; args: unknown[] }[]): unknown[] {
  return calls.filter((call) => call.name === "compressedTexImage2D").map((call) => call.args[2]);
}

afterEach(() => {
  setRendererQrFlags(FLAGS_OFF);
  vi.restoreAllMocks();
});

/** Simulate "no C-16 provider registered" (lane-05 barrel not loaded). */
function withoutProvider(): void {
  const slot = resolveCompressedTextureFormatSlot();
  vi.spyOn(Object.getPrototypeOf(slot), "provided", "get").mockReturnValue(false);
  expect(slot.provided).toBe(false);
}

describe("05-C16 TextureUpload consumes the C-16 slot", () => {
  it("A3D_QR_ASSETS on: sRGB ASTC uploads COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR", () => {
    setRendererQrFlags(ASSETS_ON);
    const { registry, calls, device } = harness({ WEBGL_compressed_texture_astc: ASTC });
    const texture = compressed("astc-4x4-rgba-unorm", "srgb");
    registry.getTextureHandle(texture);
    expect(texture.compressionInfo(device)).toEqual({ format: "astc-4x4-rgba-unorm", bytes: 16 });
    expect(compressedInternalFormats(calls)).toEqual([ASTC.COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR]);
  });

  // 5.0: the colour-space-blind legacy resolver no longer feeds uploads; the
  // real resolver runs flag-off too (see header and retired-tests.md §5).
  it("flag off: sRGB ASTC still uploads the sRGB ASTC constant (no linear legacy constant)", () => {
    setRendererQrFlags(FLAGS_OFF);
    const { registry, calls } = harness({ WEBGL_compressed_texture_astc: ASTC });
    registry.getTextureHandle(compressed("astc-4x4-rgba-unorm", "srgb"));
    expect(compressedInternalFormats(calls)).toEqual([ASTC.COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR]);
  });

  it("flag off: bc7 without BPTC and without fallback data fails with COMPRESSED_TEXTURE_UNSUPPORTED", () => {
    setRendererQrFlags(FLAGS_OFF);
    const { registry, calls } = harness({});
    expect(() => registry.getTextureHandle(compressed("bc7-rgba-unorm", "srgb"))).toThrow(/Compressed texture format is not supported and no RGBA8 fallback data was provided/);
    expect(compressedInternalFormats(calls)).toEqual([]);
  });

  it("A3D_QR_ASSETS on: sRGB DXT1 without s3tc_srgb falls back to RGBA8 instead of a linear upload", () => {
    setRendererQrFlags(ASSETS_ON);
    const { registry, calls, device } = harness({ WEBGL_compressed_texture_s3tc: S3TC });
    const texture = compressed("bc1-rgba-unorm", "srgb", true);
    registry.getTextureHandle(texture);
    expect(texture.compressionInfo(device)).toEqual({ format: "rgba8", bytes: 64 });
    expect(compressedInternalFormats(calls)).toEqual([]);
    expect(calls.some((call) => call.name === "texImage2D")).toBe(true);
  });

  // Lane-06 review (#920): fail closed only when the provider is registered AND
  // A3D_QR_ASSETS is on; otherwise the legacy resolver runs unchanged.
  it("provided × flag on: the slot decides (sRGB ASTC → SRGB8_ALPHA8 constant)", () => {
    expect(resolveCompressedTextureFormatSlot().provided).toBe(true);
    setRendererQrFlags(ASSETS_ON);
    const { registry, calls } = harness({ WEBGL_compressed_texture_astc: ASTC });
    registry.getTextureHandle(compressed("astc-4x4-rgba-unorm", "srgb"));
    expect(compressedInternalFormats(calls)).toEqual([ASTC.COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR]);
  });

  it("provided × flag off: real resolver (sRGB ASTC → SRGB8_ALPHA8 constant)", () => {
    setRendererQrFlags(FLAGS_OFF);
    const { registry, calls } = harness({ WEBGL_compressed_texture_astc: ASTC });
    registry.getTextureHandle(compressed("astc-4x4-rgba-unorm", "srgb"));
    expect(compressedInternalFormats(calls)).toEqual([ASTC.COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR]);
  });

  it("unprovided × flag on: sRGB DXT1 without s3tc_srgb still falls back to RGBA8, never a linear upload", () => {
    withoutProvider();
    setRendererQrFlags(ASSETS_ON);
    const { registry, calls } = harness({ WEBGL_compressed_texture_s3tc: S3TC });
    registry.getTextureHandle(compressed("bc1-rgba-unorm", "srgb", true));
    expect(compressedInternalFormats(calls)).toEqual([]);
    expect(calls.some((call) => call.name === "texImage2D")).toBe(true);
  });

  it("unprovided × flag off: real resolver (sRGB ASTC → SRGB8_ALPHA8 constant)", () => {
    withoutProvider();
    setRendererQrFlags(FLAGS_OFF);
    const { registry, calls } = harness({ WEBGL_compressed_texture_astc: ASTC });
    registry.getTextureHandle(compressed("astc-4x4-rgba-unorm", "srgb"));
    expect(compressedInternalFormats(calls)).toEqual([ASTC.COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR]);
  });

  it("linear ASTC still uploads the linear ASTC constant in every mode", () => {
    for (const flags of [FLAGS_OFF, ASSETS_ON]) {
      setRendererQrFlags(flags);
      const { registry, calls } = harness({ WEBGL_compressed_texture_astc: ASTC });
      registry.getTextureHandle(compressed("astc-4x4-rgba-unorm", "linear"));
      expect(compressedInternalFormats(calls)).toEqual([ASTC.COMPRESSED_RGBA_ASTC_4x4_KHR]);
    }
  });
});
