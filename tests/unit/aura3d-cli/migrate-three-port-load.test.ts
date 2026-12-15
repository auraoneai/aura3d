import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MigratedAudioLoader, MigratedFileLoader, MigratedImageBitmapLoader, MigratedLoadingManager
} from "../../../packages/assets/src/MigrationLoaders";
import { emitPort, supportsLoaderMember } from "../../../packages/aura3d-cli/src/migrate-three/ports.load";

afterEach(() => vi.unstubAllGlobals());

describe("r187 loader migrations", () => {
  it("decodes without opening a second live playback device", async () => {
    vi.stubGlobal("fetch", async () => new Response("asset"));
    const live = vi.fn();
    vi.stubGlobal("AudioContext", live);
    const decoded = { sampleRate: 44100 };
    const decodeAudioData = vi.fn(async () => decoded);
    vi.stubGlobal("OfflineAudioContext", class { decodeAudioData = decodeAudioData; });
    await expect(new MigratedAudioLoader().loadAsync("/voice")).resolves.toBe(decoded);
    expect(decodeAudioData).toHaveBeenCalledOnce();
    expect(live).not.toHaveBeenCalled();
  });

  it("retains only members of the chosen runtime class", () => {
    expect(emitPort("LoadingManager", "onEnd, report, onError")).toBe("new MigratedLoadingManager(onEnd, report, onError)");
    expect(emitPort("FileLoader", "manager")).toBe("new MigratedFileLoader(manager)");
    expect(emitPort("FileLoader", "manager, extra")).toBeNull();
    expect(emitPort("DataTextureLoader", "")).toBeNull();
    expect(emitPort("GLTFLoader", "")).toBeNull();
    expect(supportsLoaderMember("FileLoader", "setResponseType")).toBe(true);
    expect(supportsLoaderMember("FileLoader", "setOptions")).toBe(false);
    expect(supportsLoaderMember("ImageBitmapLoader", "setOptions")).toBe(true);
    expect(supportsLoaderMember("AudioLoader", "setResponseType")).toBe(false);
    expect(supportsLoaderMember("LoadingManager", "setPath")).toBe(false);
    expect(supportsLoaderMember("LoadingManager", "setURLModifier")).toBe(true);
  });

  it("does not coalesce an immediate retry with the cancelled request", async () => {
    const requests = vi.fn().mockImplementationOnce((_path: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)))
    ).mockResolvedValueOnce(new Response("ok"));
    vi.stubGlobal("fetch", requests);
    const manager = new MigratedLoadingManager();
    const file = new MigratedFileLoader(manager);
    const first = file.loadAsync("/same");
    manager.abort();
    const retry = file.loadAsync("/same");
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await expect(retry).resolves.toBe("ok");
    expect(requests).toHaveBeenCalledTimes(2);
  });

  it("retains asset policy checks and isolates response types during concurrent loads", async () => {
    const requests = vi.fn(async () => new Response("[1,2,3]"));
    vi.stubGlobal("fetch", requests);
    vi.stubGlobal("location", new URL("https://app.invalid"));
    const file = new MigratedFileLoader().setRequestHeader({ Accept: "application/json" });
    await expect(file.loadAsync("https://external.invalid/list")).rejects.toThrow("explicit allowedOrigins");
    expect(requests).not.toHaveBeenCalled();
    const raw = file.loadAsync("/list");
    const json = file.setResponseType("json").loadAsync("/list");
    await expect(Promise.all([raw, json])).resolves.toEqual(["[1,2,3]", [1, 2, 3]]);
    expect(requests).toHaveBeenCalledTimes(2);
  });

  it("closes a late bitmap and never publishes it after abort", async () => {
    let finish!: (bitmap: Pick<ImageBitmap, "width" | "height" | "close">) => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    vi.stubGlobal("fetch", async () => new Response("bytes"));
    vi.stubGlobal("createImageBitmap", () => new Promise((resolve) => { finish = resolve; markStarted(); }));
    const loader = new MigratedImageBitmapLoader();
    const result = loader.loadAsync("/bitmap");
    await started;
    loader.abort();
    const close = vi.fn();
    finish({ width: 1, height: 2, close });
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("finishes the decode item on a rejected Web Audio decode", async () => {
    vi.stubGlobal("fetch", async () => new Response("invalid"));
    const failures: string[] = [];
    const progress: [number, number][] = [];
    const manager = new MigratedLoadingManager();
    const settled = new Promise<void>((resolve) => { manager.onLoad = resolve; });
    manager.onError = (path) => failures.push(path);
    manager.onProgress = (_url, done, total) => progress.push([done, total]);
    const loader = new MigratedAudioLoader(manager);
    loader.context = { decodeAudioData: async () => { throw new Error("decode rejected"); } };
    await expect(loader.loadAsync("/song")).rejects.toThrow("decode rejected");
    await settled;
    expect(failures).toEqual(["/song"]);
    expect(progress).toEqual([[1, 2], [2, 2]]);
  });
});
