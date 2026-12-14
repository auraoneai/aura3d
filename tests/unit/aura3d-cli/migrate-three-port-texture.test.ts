import { afterEach, describe, expect, it, vi } from "vitest";
import { MigratedTextureLoader, MigratedCubeTextureLoader } from "../../../packages/assets/src/MigrationTextureLoaders";
import { MigratedLoadingManager } from "../../../packages/assets/src/MigrationLoaders";
import { emitPort, supportsTextureMember } from "../../../packages/aura3d-cli/src/migrate-three/ports.texture";

afterEach(() => vi.unstubAllGlobals());

describe("texture loader ports", () => {
  it("refuses unknown, empty and unsupported loader operations", () => {
    expect(emitPort("TextureLoader", "context.manager")).toBe("new MigratedTextureLoader(context.manager)");
    expect(emitPort("TextureLoader", "manager, other")).toBeNull();
    expect(emitPort("TextureLoader.load", "")).toBeNull();
    expect(emitPort("DataTextureLoader", "")).toBeNull();
    expect(supportsTextureMember("CubeTextureLoader", "loadAsync")).toBe(true);
    expect(supportsTextureMember("CubeTextureLoader", "setResponseType")).toBe(false);
    expect(() => new MigratedCubeTextureLoader().load(["one"])).toThrow(/six/);
  });

  it("releases decoded cube faces including those arriving after a failure", async () => {
    const close = vi.fn();
    const error = vi.fn();
    let complete!: () => void;
    const finished = new Promise<void>(resolve => { complete = resolve; });
    const manager = new MigratedLoadingManager(complete, undefined, error);
    vi.stubGlobal("fetch", async (url: string) => url === "/bad" ?
      new Response(null, { status: 404 }) : new Response(Uint8Array.of(42)));
    vi.stubGlobal("createImageBitmap", async () => ({ width: 4, height: 4, close }));
    const cube = new MigratedCubeTextureLoader(manager).setPath("/");
    await expect(cube.loadAsync(["a", "bad", "b", "c", "d", "e"])).rejects.toThrow();
    await finished;
    expect(error.mock.calls).toEqual([["/bad"]]);
    expect(close).toHaveBeenCalledTimes(5);
  });

  it("releases a successful bitmap once even after duplicate disposal", async () => {
    const close = vi.fn();
    vi.stubGlobal("fetch", async () => new Response(Uint8Array.of(1)));
    vi.stubGlobal("createImageBitmap", async () => ({ width: 3, height: 5, close }));
    const texture = await new MigratedTextureLoader().loadAsync("color.png");
    expect([texture.width, texture.height, texture.version]).toEqual([3, 5, 1]);
    texture.dispose();
    texture.dispose();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("propagates manager cancellation to pending transfers", async () => {
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) => new Promise((_resolve, reject) =>
      init.signal!.addEventListener("abort", () => reject(init.signal!.reason))));
    const manager = new MigratedLoadingManager();
    const pending = new MigratedTextureLoader(manager).loadAsync("/image.png");
    manager.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});
