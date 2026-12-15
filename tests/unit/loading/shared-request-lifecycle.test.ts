import { afterEach, expect, test, vi } from "vitest";
import { AssetCache } from "../../../packages/assets/src/AssetCache";
import { AssetManager } from "../../../packages/assets/src/AssetManager";
import { AudioLoader } from "../../../packages/assets/src/AudioLoader";
import { fetchGltfBytesShared } from "../../../packages/assets/src/GLTFLoader";
import { createAppAssetEventScope, bindAppAssetEventScope } from "../../../packages/engine/src/agent-api/assetEvents";
import { bindAppLoading, createAppLoading } from "../../../packages/engine/src/agent-api/loading/appLoading";
import { hostLoading, prepareModelLoading, workerLoading } from "../../../packages/engine/src/agent-api/loading/workerLoading";
import { auraTextureRefTexture, texture, setTextureAssetManager } from "../../../packages/engine/src/agent-api/nodes/texture";
import type { AuraApp } from "../../../packages/engine/src/agent-api/nodes/types";
import { srgbToLinearChannel } from "../../../packages/rendering/src/ColorManagement";

afterEach(() => {
  vi.unstubAllGlobals();
  setTextureAssetManager(null);
});

test("shared live handles respect decoder, request, bypass, eviction and clear", async () => {
  const cacheScope = new AssetCache();
  const loader = { type: "test", canLoad: () => true, load: vi.fn(async () => 1), dispose: vi.fn() };
  const managers = [0, 1, 2].map((i) => {
    const manager = new AssetManager({ cacheScope, credentials: "omit" });
    manager.register(i === 2 ? { ...loader } : loader);
    return manager;
  });
  const [a, b, c] = managers as [AssetManager, AssetManager, AssetManager];
  const url = "/same?key=secret";
  const handles = [...await Promise.all([a.load(url), b.load(url)])];
  expect(handles[0]).toBe(handles[1]);
  expect(loader.load).toHaveBeenCalledTimes(1);
  const key = cacheScope.keys()[0]!;
  expect(key).not.toContain("secret");
  expect(cacheScope.delete(key)).toBe(true);
  handles.push(await b.load(url));
  expect(loader.load).toHaveBeenCalledTimes(2);
  handles.push(await a.load(url, { bypassCache: true }), await b.load(url), await c.load(url));
  expect(handles[4]).toBe(handles[2]);
  expect(loader.load).toHaveBeenCalledTimes(4);
  handles.push(await a.load(url, { headers: { "X-Tier": "other" } }));
  cacheScope.clear();
  handles.push(await b.load(url));
  expect(loader.load).toHaveBeenCalledTimes(6);
  await Promise.all(handles.map((handle) => handle.release()));
  expect(loader.dispose).toHaveBeenCalledTimes(6);
  expect(cacheScope.keys()).toEqual([]);
});

test.each([false, true])("resolve model, nested image and audio with one lifecycle, worker=%s", async (worker) => {
  const log: string[] = [];
  const modifier = vi.fn((url: string) => url + "?token=private");
  const scope = createAppAssetEventScope();
  const loading = createAppLoading({
    baseUrl: "https://cdn.test", urlModifier: modifier, credentials: "omit", headers: { "X-App": "test" },
    allowedOrigins: ["https://cdn.test"], crossOrigin: "anonymous",
    onStart: () => log.push("start"), onItemEnd: ({ status }) => log.push(status), onLoad: () => log.push("end")
  }, scope.signal);
  const remove = loading.api.addHandler(/\.png\?/g, (url) => url.replace(".png", ".webp"));
  const host = hostLoading(loading);
  let id = 0;
  const bridge = workerLoading((event) => host.receive(structuredClone(event), (value) => {
    const reply = structuredClone({ ...value, id: ++id });
    queueMicrotask(() => bridge.receive(reply));
  }), scope.signal);
  if (worker) bridge.bind(scope);
  else bindAppLoading(scope, loading);
  const { options, token } = await prepareModelLoading(scope, { asset: { url: "m.gltf", request: {} } }, scope.signal, "model");
  expect(options.asset.url).toBe("https://cdn.test/m.gltf?token=private");
  const fetcher = vi.fn(async (_url: string, _init: RequestInit) => new Response(new Uint8Array([1, 2])));
  vi.stubGlobal("fetch", fetcher);
  const nested = "https://cdn.test/face.png";
  await fetchGltfBytesShared(nested, "buffer", { ...options.asset.request, url: nested }, String);
  const audio = new AssetManager({ retries: 1 });
  audio.register(new AudioLoader({ decodeAudioData: () => ({} as AudioBuffer) }));
  fetcher.mockRejectedValueOnce(new Error("retry"));
  const clip = await loading.api.load("clip.wav", ({ url, signal, request }) => audio.load(url, { ...request, signal }));
  await clip.release();
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["https://cdn.test/face.webp?token=private", ...Array(2).fill("https://cdn.test/clip.wav?token=private")]);
  for (const [, init] of fetcher.mock.calls) expect(init).toMatchObject({ credentials: "omit", mode: "cors", headers: { "X-App": "test" }, redirect: "error" });
  const abort = new AbortController();
  const cancelled = loading.api.load("other.png", async ({ signal }) => {
    abort.abort();
    signal!.throwIfAborted();
  }, {}, abort.signal);
  await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
  token!.done();
  token!.fail("late");
  expect(log).toEqual(["start", "loaded", "cancelled", "loaded", "end"]);
  expect(modifier).toHaveBeenCalledTimes(4);
  expect(JSON.stringify(loading.api.items())).not.toContain("private");
  remove();
  expect(loading.api.resolveUrl("file.png")).toContain("file.png");
  host.dispose();
  scope.dispose();
});

test("texture bytes report to this operation, keep color semantics and release once", async () => {
  const app = {} as AuraApp;
  const scope = createAppAssetEventScope();
  bindAppAssetEventScope(app, scope);
  const loading = createAppLoading({ baseUrl: "/base", credentials: "omit", urlModifier: (url) => url + "?token=hidden" }, scope.signal);
  bindAppLoading(scope, loading);
  const release = vi.fn(async () => {});
  const load = vi.fn(async (url: string, options: { onProgress: (e: { loadedBytes: number; totalBytes: number }) => void }) => {
    options.onProgress({ loadedBytes: 2, totalBytes: 4 });
    return { value: { url, width: 1, height: 1, colorSpace: "srgb", source: { width: 1, height: 1, data: new Uint8Array([128,128,128,255]) } } };
  });
  setTextureAssetManager({ load, release } as unknown as AssetManager);
  const onProgress = vi.fn();
  const color = await texture.load("gray.png", { app, onProgress });
  const data = await texture.load("gray.png", { app, colorSpace: "linear" });
  expect(load.mock.calls[0]).toMatchObject(["/base/gray.png?token=hidden", { credentials: "omit" }]);
  expect(onProgress).toHaveBeenCalledExactlyOnceWith({ url: "/base/gray.png", item: "/base/gray.png", loaded: 2, total: 4 });
  const sample = (handle: typeof color) => {
    const backing = auraTextureRefTexture(handle)!;
    const channel = (backing.source as ImageData).data[0]! / 255;
    return backing.colorSpace === "srgb" ? srgbToLinearChannel(channel) : channel;
  };
  expect(sample(color)).toBeCloseTo(0.216, 2);
  expect(sample(data)).toBeCloseTo(0.502, 2);
  for (const handle of [color, data]) { handle.dispose(); handle.dispose(); }
  expect(release).toHaveBeenCalledTimes(2);
  expect(loading.api.itemsLoaded).toBe(2);
  scope.dispose();
});

test("cube faces and HDR share the app request policy, with a single rewrite per URL", async () => {
  const app = {} as AuraApp;
  const scope = createAppAssetEventScope();
  bindAppAssetEventScope(app, scope);
  const modifier = vi.fn((url: string) => url + "?rev=1");
  const loading = createAppLoading({
    baseUrl: "https://cdn.test", credentials: "omit", headers: { "X-App": "viewer" }, urlModifier: modifier
  }, scope.signal);
  bindAppLoading(scope, loading);
  const release = vi.fn(async () => {});
  const load = vi.fn(async (url: string, _options: unknown) => ({
    value: { url, width: 1, height: 1, colorSpace: "srgb", source: { width: 1, height: 1, data: new Uint8Array([128,128,128,255]) } }
  }));
  setTextureAssetManager({ load, release } as unknown as AssetManager);
  const bytes = new Uint8Array([...new TextEncoder().encode("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 1\n"), 128, 128, 128, 129]);
  const fetcher = vi.fn(async (_url: string, _init: RequestInit) => new Response(bytes));
  vi.stubGlobal("fetch", fetcher);
  const urls = ["px", "nx", "py", "ny", "pz", "nz"].map((face) => face + ".png");
  const [cube, hdr] = await Promise.all([texture.loadCube(urls, { app }), texture.load("map.hdr", { app })]);
  expect(load.mock.calls.map(([url]) => url)).toEqual(urls.map((url) => "https://cdn.test/" + url + "?rev=1"));
  expect(fetcher.mock.calls[0]![0]).toBe("https://cdn.test/map.hdr?rev=1");
  for (const [, init] of [...load.mock.calls, ...fetcher.mock.calls]) {
    expect(init).toMatchObject({ credentials: "omit", headers: { "X-App": "viewer" }, signal: expect.any(AbortSignal) });
  }
  expect(modifier).toHaveBeenCalledTimes(7);
  expect(release).toHaveBeenCalledTimes(6);
  expect(hdr.colorSpace).toBe("linear");
  expect(loading.api.itemsLoaded).toBe(2);
  cube.dispose();
  hdr.dispose();
  scope.dispose();
});

test("worker abort discards delayed URL replies and closes host items once", async () => {
  const scope = createAppAssetEventScope();
  const loading = createAppLoading();
  const host = hostLoading(loading);
  const bridge = workerLoading((event) => host.receive(event, () => {}), scope.signal);
  bridge.bind(scope);
  const item = bridge.begin("a.glb");
  const pending = prepareModelLoading(scope, { asset: { url: "b.glb" } }, scope.signal);
  scope.dispose();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  bridge.receive({ type: "loading-reply", id: 1, key: 2, url: "/late" });
  host.dispose();
  item.done();
  expect(loading.api.items()).toEqual([{ url: "a.glb", status: "cancelled" }]);
});

test("a bypass reaches nested decoders without replacing live shared entries", async () => {
  const manager = new AssetManager({ credentials: "omit" });
  const decode = vi.fn(() => ({}));
  manager.register({ type: "image", canLoad: () => false, load: decode });
  manager.register({
    type: "texture", canLoad: () => true,
    async load(request, context) { return (await context.loadDependency(request.url, "image")).value; }
  });
  const original = await manager.load("gray.png");
  const bypass = await manager.load("gray.png", { bypassCache: true });
  const retained = await manager.load("gray.png");
  expect(decode).toHaveBeenCalledTimes(2);
  expect(bypass.value).not.toBe(original.value);
  expect(retained).toBe(original);
  await Promise.all([original.release(), bypass.release(), retained.release()]);
  expect(manager.cache.keys()).toEqual([]);
});
