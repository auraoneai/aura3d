import { describe, expect, test } from "vitest";
import { createAuraApp, model, scene } from "../../../packages/engine/src";
import { createAppAssetEventScope } from "../../../packages/engine/src/agent-api/assetEvents";
import type { AssetRequestOptions } from "../../../packages/assets/src/AssetLoader";
import { bindAppLoading, createAppLoading, type AuraLoadingHandlers } from "../../../packages/engine/src/agent-api/loading/appLoading";
import { applyAppLoadingToModel, beginAppLoadingItem } from "../../../packages/engine/src/agent-api/loading/appLoadingRequests";

function recorder(): { readonly log: string[]; readonly handlers: AuraLoadingHandlers } {
  const log: string[] = [];
  return {
    log,
    handlers: {
      onStart: (url, loaded, total) => log.push(`start ${url} ${loaded}/${total}`),
      onProgress: (url, loaded, total) => log.push(`progress ${url} ${loaded}/${total}`),
      onLoad: () => log.push("load"),
      onError: (url, message) => log.push(`error ${url} ${message}`)
    }
  };
}

describe("app loading manager", () => {
  test("counts items and reports start, progress, error and load in order", () => {
    const { log, handlers } = recorder();
    const loading = createAppLoading(handlers);
    const a = loading.begin("/models/a.glb", "a");
    const b = loading.begin("/models/b.glb", "b");

    expect(loading.api).toMatchObject({ itemsLoaded: 0, itemsTotal: 2, itemsFailed: 0, loading: true });
    a.done();
    expect(loading.api).toMatchObject({ itemsLoaded: 1, itemsTotal: 2, loading: true });
    b.fail(new Error("404 Not Found"));

    expect(loading.api).toMatchObject({ itemsLoaded: 1, itemsTotal: 2, itemsFailed: 1, loading: false });
    expect(log).toEqual([
      "start /models/a.glb 0/1",
      "progress /models/a.glb 1/2",
      "error /models/b.glb 404 Not Found",
      "load"
    ]);
    expect(loading.api.items()).toEqual([
      { url: "/models/a.glb", assetId: "a", status: "loaded" },
      { url: "/models/b.glb", assetId: "b", status: "error", message: "404 Not Found" }
    ]);
  });

  test("fires onLoad once per batch, and again for a later batch", () => {
    const { log, handlers } = recorder();
    const loading = createAppLoading(handlers);
    const first = [loading.begin("/a.glb"), loading.begin("/b.glb")];
    first[0]!.done();
    expect(log.filter((entry) => entry === "load")).toHaveLength(0);
    first[1]!.done();
    expect(log.filter((entry) => entry === "load")).toHaveLength(1);
    loading.begin("/c.glb").done();

    expect(log.filter((entry) => entry === "load")).toHaveLength(2);
    expect(loading.api).toMatchObject({ itemsLoaded: 3, itemsTotal: 3, loading: false });
  });

  test("a cancelled item is not an error, and an item closes only once", () => {
    const { log, handlers } = recorder();
    const loading = createAppLoading(handlers);
    const item = loading.begin("/a.glb");
    item.fail(new Error("aborted"), true);
    item.done();
    item.fail(new Error("late"));

    expect(loading.api).toMatchObject({ itemsLoaded: 0, itemsTotal: 1, itemsFailed: 0, loading: false });
    expect(loading.api.items()).toEqual([{ url: "/a.glb", status: "cancelled" }]);
    expect(log).toEqual(["start /a.glb 0/1", "load"]);
  });

  test("applies the base path to relative URLs only, then the URL modifier", () => {
    const loading = createAppLoading({
      baseUrl: "https://cdn.example.com/models/",
      urlModifier: (url) => url.replace("cdn.example.com", "cdn-eu.example.com")
    });
    const { resolveUrl } = loading.api;

    expect(resolveUrl("robot.glb")).toBe("https://cdn-eu.example.com/models/robot.glb");
    expect(resolveUrl("./props/tree.glb")).toBe("https://cdn-eu.example.com/models/props/tree.glb");
    expect(resolveUrl("/local/robot.glb")).toBe("/local/robot.glb");
    expect(resolveUrl("https://cdn.example.com/other.glb")).toBe("https://cdn-eu.example.com/other.glb");
    expect(resolveUrl("https://elsewhere.example.com/x.glb")).toBe("https://elsewhere.example.com/x.glb");
    expect(resolveUrl("blob:https://app.example.com/6f1c")).toBe("blob:https://app.example.com/6f1c");
    expect(resolveUrl("data:model/gltf-binary;base64,AAAA")).toBe("data:model/gltf-binary;base64,AAAA");
  });

  test("the URL modifier can be replaced and removed, and a bad result is a named error", () => {
    const loading = createAppLoading({ baseUrl: "/assets" });
    expect(loading.api.resolveUrl("a.glb")).toBe("/assets/a.glb");
    loading.api.setUrlModifier((url) => `${url}?v=2`);
    expect(loading.api.resolveUrl("a.glb")).toBe("/assets/a.glb?v=2");
    loading.api.setUrlModifier(undefined);
    expect(loading.api.resolveUrl("a.glb")).toBe("/assets/a.glb");

    loading.api.setUrlModifier(() => "");
    expect(() => loading.api.resolveUrl("a.glb")).toThrow(/LOADING_URL_MODIFIER_INVALID/);
    expect(() => loading.api.resolveUrl("")).toThrow(/LOADING_URL_INVALID/);
    expect(() => loading.api.setUrlModifier("nope" as never)).toThrow(/LOADING_OPTION_INVALID/);
  });

  test("reported URLs and failure text carry no query string or credentials", () => {
    const { log, handlers } = recorder();
    const loading = createAppLoading(handlers);
    loading.begin("https://user:pw@cdn.example.com/a.glb?token=secret#frag")
      .fail(new Error("Failed to fetch https://cdn.example.com/a.glb?token=secret"));

    expect(log.join("\n")).not.toContain("secret");
    expect(log.join("\n")).not.toContain("user:pw");
    expect(loading.api.items()[0]).toEqual({
      url: "https://cdn.example.com/a.glb", status: "error", message: "Failed to fetch https://cdn.example.com/a.glb"
    });
  });

  test("builds request defaults from headers, credentials and crossOrigin", () => {
    expect(createAppLoading().requestDefaults()).toEqual({});
    expect(createAppLoading({ headers: { "X-Client": "viewer" } }).requestDefaults()).toEqual({ headers: { "X-Client": "viewer" } });
    expect(createAppLoading({ crossOrigin: "anonymous" }).requestDefaults()).toEqual({ mode: "cors" });
    expect(createAppLoading({ crossOrigin: "use-credentials" }).requestDefaults()).toEqual({ mode: "cors", credentials: "include" });
    expect(createAppLoading({ crossOrigin: "use-credentials", credentials: "omit" }).requestDefaults()).toEqual({ mode: "cors", credentials: "omit" });
    expect(createAppLoading({ credentials: "include" }).requestDefaults()).toEqual({ credentials: "include" });
  });

  test("rejects invalid options with a named error", () => {
    expect(() => createAppLoading({ baseUrl: 5 as never })).toThrow(/LOADING_OPTION_INVALID/);
    expect(() => createAppLoading({ urlModifier: "x" as never })).toThrow(/LOADING_OPTION_INVALID/);
    expect(() => createAppLoading({ crossOrigin: "yes" as never })).toThrow(/LOADING_OPTION_INVALID/);
  });

  test("rewrites a model request and adds defaults; the asset's own settings and its hash win", () => {
    const scope = createAppAssetEventScope();
    bindAppLoading(scope, createAppLoading({
      baseUrl: "https://cdn.example.com/models",
      urlModifier: (url) => `${url}?v=7`,
      headers: { "X-Client": "viewer", "X-Tier": "default" },
      credentials: "include"
    }));
    const hash = `sha256-${"ab".repeat(32)}`;
    const options: { readonly id: string; readonly asset: { readonly url: string; readonly hash: string; readonly request?: AssetRequestOptions } } = {
      id: "robot", asset: { url: "robot.glb", hash, request: { headers: { "X-Tier": "asset" }, maxBytes: 1000 } }
    };

    const result = applyAppLoadingToModel(scope, options);

    expect(result).not.toBe(options);
    expect(result.id).toBe("robot");
    expect(result.asset.url).toBe("https://cdn.example.com/models/robot.glb?v=7");
    expect(result.asset.hash).toBe(hash);
    expect(result.asset.request?.maxBytes).toBe(1000);
    expect(result.asset.request?.credentials).toBe("include");
    // The asset's own headers replace the app defaults as a whole, as every request option does.
    expect(new Headers(result.asset.request?.headers).get("x-tier")).toBe("asset");
    expect(options.asset.url).toBe("robot.glb");
  });

  test("leaves a model request untouched when there is nothing to apply, or no manager", () => {
    const options = { asset: { url: "/models/robot.glb" } };
    const plain = createAppAssetEventScope();
    bindAppLoading(plain, createAppLoading());
    expect(applyAppLoadingToModel(plain, options)).toBe(options);

    const unmanaged = createAppAssetEventScope();
    expect(applyAppLoadingToModel(unmanaged, options)).toBe(options);
    expect(beginAppLoadingItem(unmanaged, "/models/robot.glb")).toBeUndefined();
  });

  test("a throwing listener does not stop the others, and nothing is delivered after the app closes", () => {
    const scope = createAppAssetEventScope();
    const loading = createAppLoading({ onStart: () => { throw new Error("listener bug"); } }, scope.signal);
    const { log, handlers } = recorder();
    const stop = loading.api.subscribe(handlers);
    const item = loading.begin("/a.glb");
    expect(log).toEqual(["start /a.glb 0/1"]);

    scope.dispose();
    item.done();
    expect(log).toEqual(["start /a.glb 0/1"]);
    expect(loading.api.itemsLoaded).toBe(1);
    stop();
    const late = recorder();
    loading.api.subscribe(late.handlers);
    loading.begin("/b.glb").done();
    expect(late.log).toEqual([]);
  });

  test("track() counts a load the app started itself and returns the same promise", async () => {
    const { log, handlers } = recorder();
    const loading = createAppLoading(handlers);
    const ok = Promise.resolve("texture");
    expect(loading.api.track("/textures/wood.png", ok)).toBe(ok);
    const bad = Promise.reject(new Error("decode failed"));
    const tracked = loading.api.track("/audio/music.ogg", bad);
    await expect(tracked).rejects.toThrow("decode failed");
    await ok;
    await Promise.resolve();

    expect(loading.api).toMatchObject({ itemsLoaded: 1, itemsTotal: 2, itemsFailed: 1, loading: false });
    expect(log).toEqual([
      "start /textures/wood.png 0/1",
      "progress /textures/wood.png 1/2",
      "error /audio/music.ogg decode failed",
      "load"
    ]);
  });

  test("createAuraApp exposes the manager as app.loading and stops it on dispose", () => {
    const { log, handlers } = recorder();
    const app = createAuraApp(null, {
      scene: scene().add(model(model.unverifiedUrl("/models/robot.glb"))),
      loading: { baseUrl: "https://cdn.example.com", urlModifier: (url) => `${url}?v=3`, ...handlers }
    });

    expect(app.loading).toBeDefined();
    expect(app.loading!.resolveUrl("robot.glb")).toBe("https://cdn.example.com/robot.glb?v=3");
    expect(app.loading).toMatchObject({ itemsLoaded: 0, itemsTotal: 0, itemsFailed: 0, loading: false });
    void app.loading!.track("/extra.bin", Promise.resolve());
    expect(log).toEqual(["start /extra.bin 0/1"]);

    app.dispose();
    void app.loading!.track("/after-dispose.bin", Promise.resolve());
    expect(log).toEqual(["start /extra.bin 0/1"]);
  });

  test("an app without the option still has a manager with no rewriting", () => {
    const app = createAuraApp(null, { scene: scene() });

    expect(app.loading!.resolveUrl("robot.glb")).toBe("robot.glb");
    expect(app.loading!.items()).toEqual([]);
    app.dispose();
  });
});
