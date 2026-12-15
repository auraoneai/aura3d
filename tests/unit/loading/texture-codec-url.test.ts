import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import { createAssetDecoderRegistry } from "../../../packages/assets/src/AssetDecoderRegistry";

afterEach(() => vi.unstubAllGlobals());

const hdr = Uint8Array.from([
  ...new TextEncoder().encode("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 2\n"),
  128, 0, 0, 131, 128, 0, 0, 130, 128, 0, 0, 129, 128, 0, 0, 128
]);
const exr = Uint8Array.from(readFileSync(new URL("../../fixtures/exr/none_half.exr", import.meta.url)));
const ktx = Uint8Array.from(readFileSync(new URL("../../assets/native-fixtures/ktx2-red-mips-4x4.ktx2", import.meta.url)));

it.each(["half", "float"] as const)("R187-470 physically reverses HDR and EXR %s rows once", async hdrType => {
  for (const [name, bytes] of [["a.hdr", hdr], ["a.exr", exr]] as const) {
    vi.stubGlobal("fetch", async () => new Response(bytes.slice()));
    const original = await texture.load(name, { hdrType });
    const flipped = await texture.load(name, { hdrType, flipY: true });
    try {
      const { width, height } = original.texture;
      const data = original.texture.data as Float32Array | Uint16Array;
      const oriented = flipped.texture.data as Float32Array | Uint16Array;
      expect(flipped.texture.flipY).toBe(false);
      expect(height).toBeGreaterThan(1);
      expect(oriented).not.toEqual(data);
      for (let i = 0; i < height; i++) {
        expect(oriented.subarray(i * width * 4, (i + 1) * width * 4))
          .toEqual(data.subarray((height - i - 1) * width * 4, (height - i) * width * 4));
      }
      if (name === "a.hdr") expect(oriented[0]).toBe(hdrType === "half" ? 0x4400 : 4);
    } finally { original.dispose(); flipped.dispose(); }
  }
});

it("R187-477 loads nested KTX2 URLs through the GPU registry, with progress, redaction and cancellation", async () => {
  const fetcher = vi.fn(async () => new Response(ktx.slice()));
  vi.stubGlobal("fetch", fetcher);
  const url = "https://example.com/nested/rock.KTX2?token=secret";
  const registry = createAssetDecoderRegistry({
    basePath: "/nested/aura-decoders/", workerCount: 1, maxTextureSize: 4096,
    capabilities: { astc: false, bptc: false, etc2: true, s3tc: false, s3tcSrgb: false }
  });
  try {
    const onProgress = vi.fn();
    const loaded = await texture.load(url, { decoderRegistry: registry, onProgress });
    try {
      expect(loaded.texture.format).toBe("etc2-rgb8unorm");
      expect(loaded.texture.mipLevelCount).toBe(3);
      expect(loaded.texture.fallbackMipLevels.length).toBe(3);
      expect(loaded.texture.label).not.toContain("secret");
      expect(onProgress).toHaveBeenCalled();
    } finally { loaded.dispose(); }
    const controller = new AbortController();
    controller.abort();
    await expect(texture.load(url, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  } finally { await registry.disposeAsync(); }
});

it.each(["exr", "ktx2"])("cancels a pending %s codec import before starting the request", async extension => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const controller = new AbortController();
  const pending = texture.load("cancel." + extension, { signal: controller.signal });
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(fetcher).not.toHaveBeenCalled();
});
