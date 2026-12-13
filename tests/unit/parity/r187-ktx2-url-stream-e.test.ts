import { describe, expect, it, vi } from "vitest";
import { createAssetDecoderRegistry } from "../../../packages/assets/src/AssetDecoderRegistry";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import { encodeBasisFixture } from "../../fixtures/gltf/basis-ktx2";

describe("R187-477 KTX2 texture URLs", () => {
  it("keeps authored transfer, mip geometry and alpha for compressed targets and portable fallback", async () => {
    const root = "https://fixture.invalid/nested/textures/";
    const urls = [root + "etc1s.ktx2", root + "uastc.ktx2?revision=1"];
    const bytes = await Promise.all([encodeBasisFixture(false, false, true), encodeBasisFixture(true, true, true)]);
    const fetchFixture = vi.fn((url: string) => {
      const index = urls.indexOf(url);
      return Promise.resolve(index < 0 ? new Response(null, { status: 404 }) : new Response(Uint8Array.from(bytes[index]!)));
    });
    vi.stubGlobal("fetch", fetchFixture);
    const registry = createAssetDecoderRegistry({
      basePath: "https://fixture.invalid/nested/codecs/",
      capabilities: { astc: false, bptc: true, etc2: false, s3tc: true, s3tcSrgb: true },
      maxTextureSize: 8, workerCount: 1
    });
    try {
      for (const [index, url] of urls.entries()) {
        const compressed = await texture.load(url, { ktx2Registry: registry });
        const portable = await texture.load(url);
        try {
          const expected = index === 0 ? [[8, 8]] : [[8, 8], [4, 4], [2, 2], [1, 1]];
          expect(compressed.texture.format).toBe(index === 0 ? "bc3-rgba-unorm" : "bc7-rgba-unorm");
          expect(portable.texture.format).toBe("rgba8");
          for (const handle of [compressed, portable]) {
            expect(handle.texture.colorSpace).toBe("srgb");
            expect(handle.texture.mipLevelCount).toBe(expected.length);
            expect(handle.texture.flipY).toBe(false);
          }
          const fallback = compressed.texture.fallbackTextureLevels;
          expect(fallback.map(level => [level.width, level.height])).toEqual(expected);
          for (const [level, dimensions] of expected.entries()) {
            const rgba = portable.texture.getMipLevel(level)!;
            expect([rgba.width, rgba.height]).toEqual(dimensions);
            expect(rgba.data).toEqual(fallback[level]!.data);
          }
          const rgba = portable.texture.getMipLevel(0)!.data;
          for (let x = 0; x < 8; x++) expect(Math.abs(rgba[x * 4 + 3]! - (x * 32 + 16))).toBeLessThanOrEqual(18);
        } finally { portable.dispose(); compressed.dispose(); }
      }
      expect(fetchFixture.mock.calls.map(([url]) => url)).toEqual([urls[0], urls[0], urls[1], urls[1]]);
    } finally { await registry.disposeAsync(); vi.unstubAllGlobals(); }
  });
});
