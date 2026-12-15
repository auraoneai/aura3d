import { createHash, webcrypto } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import type { AssetManager, AssetRequestOptions } from "@aura3d/assets/browser";
import { bindAppAssetEventScope, createAppAssetEventScope } from "../../packages/engine/src/agent-api/assetEvents";
import { bindAppLoading, createAppLoading } from "../../packages/engine/src/agent-api/loading/appLoading";
import { texture, setTextureAssetManager } from "../../packages/engine/src/agent-api/nodes/texture";
import { defineAuraAssets } from "../../packages/engine/src/agent-api/nodes/assets";
import type { AuraApp } from "../../packages/engine/src/agent-api/nodes/types";
import type { NativeImageParser } from "../../packages/assets/src/loaders/ImageFormatLoaders";

afterEach(() => {
  setTextureAssetManager(null);
  vi.unstubAllGlobals();
});

it.each([false, true])("resolves cube URLs once, retains axis order and releases all successful faces (failure %s)", async fail => {
  const scope = createAppAssetEventScope();
  const app = {} as AuraApp;
  bindAppAssetEventScope(app, scope);
  const urlModifier = vi.fn((url: string) => url.replace("/local/", "/cdn/"));
  const loading = createAppLoading({ baseUrl: "https://example.org/local/", headers: { "X-Cube": "blue" }, credentials: "include", urlModifier }, scope.signal);
  bindAppLoading(scope, loading);
  const labels = ["px","nx","py","ny","pz","nz"];
  const release = vi.fn();
  const load = vi.fn(async (url: string, options: AssetRequestOptions) => {
    expect(new Headers(options.headers).get("x-cube")).toBe("blue");
    expect(options.credentials).toBe("include");
    const i = labels.indexOf(url.split("/").pop()!);
    if (fail && i === 4) throw new Error("unavailable face");
    return { value: { source: { width: 1, height: 1, data: Uint8Array.of(i, 0, 0, 255) } } };
  });
  setTextureAssetManager({ load, release } as unknown as AssetManager);
  try {
    const cube = texture.loadCube(labels, { app });
    if (fail) {
      await expect(cube).rejects.toThrow();
      expect(loading.api.itemsFailed).toBe(1);
    } else {
      const handle = await cube;
      expect(handle.texture.cubeFaces.map(face => [face.face, face.mipLevels[0]!.data[0]])).toEqual(labels.map((label, i) => [label, i]));
      handle.dispose();
    }
    expect(urlModifier).toHaveBeenCalledTimes(6);
    expect(load.mock.calls.map(([url]) => url)).toEqual(labels.map(label => "https://example.org/cdn/" + label));
    expect(release).toHaveBeenCalledTimes(fail ? 5 : 6);
    expect(loading.api.loading).toBe(false);
  } finally { scope.dispose(); }
});

// 2x2 and 1x1 solid red DXT1 blocks, in each container's own envelope.
function container(format: string) {
  const ktx = format === "ktx1";
  const offset = ktx ? 64 : format === "dds" ? 128 : 52;
  const bytes = new Uint8Array(offset + (ktx ? 24 : 16));
  const header = new DataView(bytes.buffer);
  const put = (at: number, n: number) => header.setUint32(at, n, true);
  if (ktx) {
    bytes.set([0xab,0x4b,0x54,0x58,0x20,0x31,0x31,0xbb,13,10,26,10]);
    put(12, 0x04030201); put(20, 1); put(28, 0x83f1); put(32, 0x1908);
    put(36, 2); put(40, 2); put(52, 1); put(56, 2);
  } else if (format === "dds") {
    put(0, 0x20534444); put(4, 124); put(12, 2); put(16, 2); put(28, 2);
    put(76, 32); put(80, 4); put(84, 0x31545844);
  } else {
    put(0, 0x03525650); put(8, 7); put(24, 2); put(28, 2);
    put(32, 1); put(36, 1); put(40, 1); put(44, 2);
  }
  for (let i = offset; i < bytes.length; i += ktx ? 12 : 8) {
    if (ktx) put(i, 8);
    bytes[i + (ktx ? 5 : 1)] = 0xf8;
  }
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", async () => new Response(bytes.slice().buffer));
  return defineAuraAssets({ red: { type: "texture", url: "https://example.org/red." + format, format,
    hash: createHash("sha256").update(bytes).digest("hex") } }).red;
}

it.each(["dds", "ktx1", "pvr"])("loads %s mips through digest-checked transport, with CPU fallback or enabled BC", async format => {
  const asset = container(format);
  const decoded = await texture.loadNativeAsset(asset);
  expect(decoded.texture.mipLevels.map(level => [level.width, level.height])).toEqual([[2,2],[1,1]]);
  expect(Array.from(decoded.texture.mipLevels[1]!.data)).toEqual([255,0,0,255]);
  decoded.dispose();
  const blocks = await texture.loadNativeAsset(asset, { compressedTextureCapabilities: { s3tc: true, s3tcSrgb: true, etc2: false } });
  expect(blocks.texture.format).toBe("bc1-rgba-unorm");
  expect(blocks.texture.mipLevels.map(level => level.data.byteLength)).toEqual([8,8]);
  blocks.dispose();
});

it("uses a request-local mip parser, validates the upload target and preserves UV orientation", async () => {
  const asset = container("dds");
  const dds: NativeImageParser = async (buffer, format) => ({
    format, width: 2, height: 2, colorSpace: "linear", diagnostics: [],
    metadata: { uvTransform: { scale: [1,-1], offset: [0,1] } },
    levels: [{ width: 2, height: 2, encoding: "bc1", data: new Uint8Array(buffer, 128, 8) }]
  });
  await expect(texture.loadNativeAsset(asset, { parsers: { dds } })).rejects.toThrow(/unsupported native texture target/i);
  const handle = await texture.loadNativeAsset(asset, { parsers: { dds }, compressedTextureCapabilities: { s3tc: true, s3tcSrgb: true, etc2: false } });
  expect(handle.repeat).toEqual([1,-1]);
  expect(handle.offset).toEqual([0,1]);
  handle.dispose();
});

it("snapshots native asset URL policy before validating the expected response URL", async () => {
  const asset = container("dds");
  const fetch = vi.spyOn(globalThis, "fetch");
  const scope = createAppAssetEventScope();
  const app = {} as AuraApp;
  bindAppAssetEventScope(app, scope);
  const urlModifier = vi.fn((url: string) => url.replace("example.org", "cdn.example.org"));
  const loading = createAppLoading({ urlModifier, credentials: "include", headers: { "X-Mode": "native" } }, scope.signal);
  bindAppLoading(scope, loading);
  try {
    const handle = await texture.loadNativeAsset(asset, { app });
    handle.dispose();
    expect(urlModifier).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]![0]).toBe("https://cdn.example.org/red.dds");
    expect(fetch.mock.calls[0]![1]?.credentials).toBe("include");
    expect(new Headers(fetch.mock.calls[0]![1]?.headers).get("x-mode")).toBe("native");
    expect(loading.api.itemsLoaded).toBe(1);
  } finally { fetch.mockRestore(); scope.dispose(); }
});
