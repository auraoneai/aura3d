import { afterEach, describe, expect, test, vi } from "vitest";
import type { AssetManager } from "../../../packages/assets/src/AssetManager";
import { createAuraApp, scene, texture } from "../../../packages/engine/src";
import { registerAppAssetEventHandlers } from "../../../packages/engine/src/agent-api/assetEvents";
import { auraTextureRefTexture, setTextureAssetManager } from "../../../packages/engine/src/agent-api/nodes/texture";

const URLS = ["/sky/px.png", "/sky/nx.png", "/sky/py.png", "/sky/ny.png", "/sky/pz.png", "/sky/nz.png"];

/** A 2x2 face whose every pixel is (index + 1) * 10 in red, so each face is told apart after loading. */
function face(index: number, size = 2): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(size * size * 4);
  for (let pixel = 0; pixel < size * size; pixel += 1) data.set([(index + 1) * 10, 0, 0, 255], pixel * 4);
  return { width: size, height: size, data };
}

interface FakeManager {
  readonly loads: string[];
  readonly released: string[];
}

/** Stands in for the image decode: each URL resolves to a decoded face, or rejects. */
function installManager(sources: Record<string, unknown>, failing: readonly string[] = []): FakeManager {
  const loads: string[] = [];
  const released: string[] = [];
  setTextureAssetManager({
    load: async (url: string, options: { onProgress?: (event: unknown) => void }) => {
      loads.push(url);
      if (failing.includes(url)) throw new Error(`404 for ${url}`);
      options.onProgress?.({ url, phase: "complete", loadedBytes: 16, totalBytes: 16 });
      return { value: { url, width: 2, height: 2, colorSpace: "srgb", source: sources[url] }, url };
    },
    release: async (asset: { url: string }) => { released.push(asset.url); }
  } as unknown as AssetManager);
  return { loads, released };
}

afterEach(() => { setTextureAssetManager(null); });

describe("texture.loadCube", () => {
  test("loads six face URLs into a cube texture, keeping the px, nx, py, ny, pz, nz order", async () => {
    const manager = installManager(Object.fromEntries(URLS.map((url, index) => [url, face(index)])));

    const handle = await texture.loadCube(URLS);

    expect([...manager.loads].sort()).toEqual([...URLS].sort());
    const backing = auraTextureRefTexture(handle)!;
    expect(backing.dimension).toBe("cube");
    expect(backing.width).toBe(2);
    expect(backing.height).toBe(2);
    expect(backing.colorSpace).toBe("srgb");
    expect(backing.cubeFaces.map((entry) => entry.face)).toEqual(["px", "nx", "py", "ny", "pz", "nz"]);
    // Face i holds the pixels of URL i, whatever order the six requests finished in.
    expect(backing.cubeFaces.map((entry) => (entry.mipLevels[0]!.data as Uint8Array)[0])).toEqual([10, 20, 30, 40, 50, 60]);
    // The decoded images are released once their pixels are in the cube texture.
    expect([...manager.released].sort()).toEqual([...URLS].sort());
    handle.dispose();
  });

  test("passes the colour space option through", async () => {
    installManager(Object.fromEntries(URLS.map((url, index) => [url, face(index)])));

    const handle = await texture.loadCube(URLS, { colorSpace: "linear" });

    expect(auraTextureRefTexture(handle)!.colorSpace).toBe("linear");
    handle.dispose();
  });

  test("rejects a wrong number of URLs or an empty URL before fetching anything", async () => {
    const manager = installManager({});

    await expect(texture.loadCube(URLS.slice(0, 5))).rejects.toThrow(/exactly six face URLs/);
    await expect(texture.loadCube([...URLS.slice(0, 5), ""])).rejects.toThrow(/exactly six face URLs/);
    await expect(texture.loadCube("/sky/px.png" as never)).rejects.toThrow(/exactly six face URLs/);
    expect(manager.loads).toEqual([]);
  });

  test("when one face fails, rejects, reports that URL once and releases the faces that did load", async () => {
    const manager = installManager(Object.fromEntries(URLS.map((url, index) => [url, face(index)])), ["/sky/py.png"]);
    const errors: { url?: string }[] = [];
    const unregister = registerAppAssetEventHandlers({ onAssetError: (event) => errors.push(event) });

    await expect(texture.loadCube(URLS)).rejects.toThrow(/404/);

    unregister();
    expect(errors).toHaveLength(1);
    expect(errors[0]!.url).toBe("/sky/py.png");
    expect([...manager.released].sort()).toEqual(URLS.filter((url) => url !== "/sky/py.png").sort());
  });

  test("rejects faces of different sizes and releases every face", async () => {
    const sources = Object.fromEntries(URLS.map((url, index) => [url, face(index, index === 5 ? 4 : 2)]));
    const manager = installManager(sources);

    await expect(texture.loadCube(URLS)).rejects.toThrow(/identical dimensions/);
    expect([...manager.released].sort()).toEqual([...URLS].sort());
  });

  test("R187-485 rewrites each face once, forwards request policy and releases all five leases when face five fails", async () => {
    const baseUrl = "https://textures.example.invalid/";
    const urlModifier = vi.fn((url: string) => `${url}?edition=2`);
    const app = createAuraApp(null, {
      scene: scene(), loading: { baseUrl, urlModifier, credentials: "omit", headers: { "X-Edition": "2" } }
    });
    const urls = URLS.map(url => url.slice(1));
    const requested = urls.map(url => `${new URL(url, baseUrl).href}?edition=2`);
    const release = vi.fn();
    const calls: string[] = [];
    setTextureAssetManager({
      load: async (url: string, request: { credentials?: RequestCredentials; headers?: HeadersInit }) => {
        expect(request.credentials).toBe("omit");
        expect(new Headers(request.headers).get("x-edition")).toBe("2");
        calls.push(url);
        if (url === requested[4]) throw new Error("fifth face unavailable");
        return { value: { source: face(calls.length - 1) }, url };
      },
      release
    } as unknown as AssetManager);
    try {
      await expect(texture.loadCube(urls, { app })).rejects.toThrow("fifth face unavailable");
      expect(calls).toEqual(requested);
      expect(urlModifier).toHaveBeenCalledTimes(6);
      expect(release.mock.calls.map(([asset]) => asset.url)).toEqual(requested.filter((_, i) => i !== 4));
    } finally { app.dispose(); }
  });

  test("reports progress for each face", async () => {
    installManager(Object.fromEntries(URLS.map((url, index) => [url, face(index)])));
    const seen: (string | undefined)[] = [];
    const unregister = registerAppAssetEventHandlers({ onAssetProgress: (event) => seen.push(event.url) });

    const handle = await texture.loadCube(URLS);

    unregister();
    expect([...seen].sort()).toEqual([...URLS].sort());
    handle.dispose();
  });
});
