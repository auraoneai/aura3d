import { afterEach, describe, expect, it, vi } from "vitest";
import { DataTextureLoader } from "../../../packages/assets/src/browser-index";

afterEach(() => vi.unstubAllGlobals());

const url = "https://example.test/heights.f32";
const heights = [0, -2.25, 0.125, 3.5];

class HeightLoader extends DataTextureLoader<Float32Array> {
  parse(buffer: ArrayBuffer): Float32Array {
    return new Float32Array(buffer);
  }
}

describe("R187-486 DataTextureLoader", () => {
  it("delivers exact float heights via both public call forms", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Float32Array(heights))));
    const loader = new HeightLoader();
    const onLoad = vi.fn();
    const onError = vi.fn();
    const callbackResult = await loader.load(url, onLoad, undefined, onError);
    expect(Array.from(callbackResult)).toEqual(heights);
    expect(Array.from(await loader.loadAsync(url))).toEqual(heights);
    expect(onLoad).toHaveBeenCalledExactlyOnceWith(callbackResult);
    expect(onError).not.toHaveBeenCalled();
  });

  it("rejects an aborted asynchronous parse with no late success callback", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Float32Array(heights))));
    const loader = new HeightLoader();
    let start!: () => void;
    let finish!: () => void;
    const started = new Promise<void>((resolve) => { start = resolve; });
    const decoded = new Promise<void>((resolve) => { finish = resolve; });
    const asyncLoader = new class extends DataTextureLoader<Float32Array> {
      async parse(buffer: ArrayBuffer): Promise<Float32Array> {
        start();
        await decoded;
        return loader.parse(buffer);
      }
    }();
    const controller = new AbortController();
    const onLoad = vi.fn();
    const onError = vi.fn();
    const pending = asyncLoader.load(url, onLoad, undefined, onError, { signal: controller.signal });
    await started;
    const reason = new Error("cancel height decode");
    controller.abort(reason);
    finish();
    await expect(pending).rejects.toBe(reason);
    expect(onLoad).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledExactlyOnceWith(reason);
  });
});
