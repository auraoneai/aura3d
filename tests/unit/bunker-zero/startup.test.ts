import { expect, it, vi } from "vitest";
import { idolAssets } from "../../../apps/showcase-bunker-zero/src/art/idol-assets";
import { createStartupFailure } from "../../../apps/showcase-bunker-zero/src/startup";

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
