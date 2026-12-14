import { expect, it, vi } from "vitest";
import type { AuraLoadingHandlers, AuraLoadingItem } from "@aura3d/engine";
import { requestIdentityDetails } from "@aura3d/engine/assets";
import { idolAssets } from "../../../apps/showcase-bunker-zero/src/art/idol-assets";
import { idolModel } from "../../../apps/showcase-bunker-zero/src/art/idolModels";
import { createStartupFailure, observeStartupModels } from "../../../apps/showcase-bunker-zero/src/startup";

it("publishes a required GLB failure without waiting for other pending mount loads", () => {
  const report = vi.fn();
  const publishReady = vi.fn();
  const startup = createStartupFailure(report);
  const assetId = idolAssets.bzGuard.id;
  startup.onAssetError({ assetId, message: "HTTP 404" });
  expect(report).toHaveBeenCalledExactlyOnceWith(`Could not load required model ${assetId}: HTTP 404`);
  expect(startup.failed).toBe(true);
  startup.fail("late mount failure");
  startup.ready(publishReady);
  expect(report).toHaveBeenCalledTimes(1);
  expect(publishReady).not.toHaveBeenCalled();
});

it("leaves optional environment and texture failures to the renderer's fallback", () => {
  const report = vi.fn();
  const publishReady = vi.fn();
  const startup = createStartupFailure(report);
  startup.onAssetError({ assetId: "optional-texture" });
  startup.ready(publishReady);
  startup.onAssetError({ assetId: idolAssets.bzGuard.id });
  expect(publishReady).toHaveBeenCalledTimes(1);
  expect(report).not.toHaveBeenCalled();
});

it("allows repeated public Idol actors to share an admitted request without cookies", async () => {
  const source = idolAssets.bzGuard;
  const model = idolModel(source.id)!;
  expect(model.url).toBe(source.url);
  expect(model.integrity).toBe(source.integrity);
  expect(model.request?.credentials).toBe("omit");
  const a = await requestIdentityDetails(model.request, model.url);
  const b = await requestIdentityDetails(idolModel(source.id)?.request, model.url);
  expect(a.reusable).toBe(true);
  expect(b.key).toBe(a.key);
});

it("reports each unique completed model's encoded bytes separately from first draw", () => {
  const items: AuraLoadingItem[] = [];
  let onProgress: AuraLoadingHandlers["onProgress"];
  const model = idolAssets.bzGuard;
  const log = vi.fn();
  const stop = vi.fn();
  const loading = {
    items: () => items,
    subscribe: (handlers: AuraLoadingHandlers) => {
      onProgress = handlers.onProgress;
      return stop;
    }
  };
  const observer = observeStartupModels(loading, log, () => 1234, { now: () => 42, timeOrigin: 1000 });
  const item = { url: model.url, assetId: model.id } as const;
  items.push({ ...item, status: "loading" });
  onProgress?.(model.url, 0, items.length);
  expect(log).not.toHaveBeenCalled();
  items.push({ ...item, status: "loaded" }, { ...item, status: "loaded" });
  onProgress?.(model.url, 2, items.length);
  observer.presented();
  observer.stop();
  expect(log.mock.calls.map(([line]) => JSON.parse(line.slice("BZ_STARTUP progress ".length)))).toEqual([
    { phase: "model-loaded", modelId: model.id, cumulativeBytes: model.sizeBytes, usedJSHeapSize: 1234, navMs: 42, timeOriginMs: 1000 },
    { phase: "first-draw-presented", uniqueModelsLoaded: 1, cumulativeBytes: model.sizeBytes, usedJSHeapSize: 1234, navMs: 42, timeOriginMs: 1000 }
  ]);
  expect(stop).toHaveBeenCalledOnce();
});

it("traces IBL, checks, and just the first ten render attempts after presentation", () => {
  const log = vi.fn();
  const device = vi.fn(() => ({ textureBytes: 30, bufferBytes: 20, drawCalls: 4 }));
  const observer = observeStartupModels(undefined, log, () => undefined);
  observer.rendererPhase({ phase: "frame-start" }, device);
  expect(device).not.toHaveBeenCalled();
  observer.presented();
  observer.rendererPhase({ phase: "ibl-start", probe: "illumination" }, device);
  observer.rendererPhase({ phase: "ibl-ready" }, device);
  observer.check("readiness-evaluated");
  observer.check("readiness-evaluated");
  for (let index = 0; index < 12; index++) observer.rendererPhase({ phase: "frame-start" }, device);
  const events = log.mock.calls.map(([line]) => JSON.parse(line.slice("BZ_STARTUP progress ".length)));
  expect(events.map(({ phase }) => phase)).toEqual([
    "first-draw-presented", "ibl-start", "ibl-ready", "readiness-evaluated", ...Array(10).fill("frame-start")
  ]);
  expect(events.slice(4).map(({ frame }) => frame)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  for (const event of events) expect(event).toMatchObject({ textureBytes: 30, bufferBytes: 20, drawCalls: 4, cumulativeBytes: 0 });
  expect(device).toHaveBeenCalledTimes(14);
});

it("traces one extra capture frame and reports the settled device counters", () => {
  const log = vi.fn();
  let textureBytes = 100;
  const readDevice = () => ({
    textureBytes, gpuTargetBytes: 50, nativeTextureUploads: 3, nativeRenderPasses: 6, readPixelsCalls: 0,
    gpuTargets: [{ label: "small", bytes: 10, owner: "post" }, { label: "large", bytes: 40, owner: "scene" }]
  });
  const observer = observeStartupModels(undefined, log, () => undefined);
  observer.presented();
  for (let index = 0; index < 10; index++) observer.rendererPhase({ phase: "frame-start" }, readDevice);
  observer.check("capture-frame-requested");
  observer.rendererPhase({ phase: "frame-start" }, readDevice);
  textureBytes = 70;
  observer.check("ibl-settled");
  observer.rendererPhase({ phase: "frame-start" }, readDevice);
  const events = log.mock.calls.map(([line]) => JSON.parse(line.slice("BZ_STARTUP progress ".length)));
  expect(events).toHaveLength(14);
  expect(events.slice(-2)).toMatchObject([
    { phase: "frame-start", capture: true, textureBytes: 100 },
    { phase: "ibl-settled", textureBytes: 70, gpuTargetBytes: 50, nativeTextureUploads: 3, nativeRenderPasses: 6, readPixelsCalls: 0,
      gpuTargetBytesByOwner: { post: 10, scene: 40 },
      largestGpuTargets: [{ label: "large", bytes: 40 }, { label: "small", bytes: 10 }] }
  ]);
});
