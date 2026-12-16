import { describe, expect, it } from "vitest";
import { createLoadingProgress, followAppLoading, type AppLoadingLike } from "../../../examples/shared/loading-progress";
import { createAuraApp, material, primitives, scene } from "../../../packages/engine/src/public/index";

type Handlers = Parameters<AppLoadingLike["subscribe"]>[0];

function fakeLoading() {
  const state = { itemsLoaded: 0, itemsTotal: 0, itemsFailed: 0 };
  let handlers: Handlers | null = null;
  const api: AppLoadingLike = {
    get itemsLoaded() { return state.itemsLoaded; },
    get itemsTotal() { return state.itemsTotal; },
    get itemsFailed() { return state.itemsFailed; },
    subscribe(h) { handlers = h; return () => { handlers = null; }; }
  };
  return {
    api,
    start() { state.itemsTotal++; handlers?.onStart?.("m.glb", state.itemsLoaded, state.itemsTotal); },
    load() { state.itemsLoaded++; handlers?.onProgress?.("m.glb", state.itemsLoaded, state.itemsTotal); },
    fail() { state.itemsFailed++; handlers?.onError?.("m.glb", "404"); },
    get subscribed() { return handlers !== null; }
  };
}

describe("followAppLoading (5.8.0 app.loading)", () => {
  it("maps settled model loads into the given bar range and never goes backwards", () => {
    const progress = createLoadingProgress();
    progress.set(0.1);
    const l = fakeLoading();
    const stop = followAppLoading(progress, l.api, 0.1, 0.5);
    l.start(); l.start();
    expect(progress.fraction).toBeCloseTo(0.1);
    l.load();
    expect(progress.fraction).toBeCloseTo(0.3);
    l.start(); // a late item raises the total; the bar holds its high-water mark
    expect(progress.fraction).toBeCloseTo(0.3);
    l.load(); l.fail(); // a failed item counts as settled
    expect(progress.fraction).toBeCloseTo(0.5);
    stop();
    expect(l.subscribed).toBe(false);
  });

  it("is a no-op without app.loading (worker renderer)", () => {
    const progress = createLoadingProgress();
    const stop = followAppLoading(progress, undefined, 0.1, 0.5);
    expect(progress.fraction).toBe(0);
    expect(() => stop()).not.toThrow();
  });

  it("works against createAuraApp's deferred app.loading proxy before app.ready() resolves", async () => {
    const progress = createLoadingProgress();
    const app = createAuraApp(null, {
      autoStart: false,
      scene: scene().add(primitives.box({ material: material.pbr({ color: "#ffffff" }) }))
    });
    const stop = followAppLoading(progress, app.loading, 0.1, 0.5);
    expect(typeof stop).toBe("function");
    expect(typeof app.loading?.itemsTotal).toBe("number");
    expect(() => stop()).not.toThrow();
    await app.disposeAsync();
  });
});
