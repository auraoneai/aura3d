import type { AuraAppLoading } from "@aura3d/engine";
import { idolAssets } from "./art/idol-assets";

const requiredModelBytes = new Map<string, number>(Object.values(idolAssets).map((asset) => [asset.id, asset.sizeBytes]));

export function createStartupFailure(report: (message: string) => void) {
  let state: "starting" | "failed" | "ready" = "starting";
  function fail(message: string): void {
    if (state !== "starting") return;
    state = "failed";
    report(message);
  }
  return {
    get failed() { return state === "failed"; },
    fail,
    onAssetError({ assetId, message }: { readonly assetId?: string; readonly message?: string }): void {
      if (assetId && requiredModelBytes.has(assetId)) {
        fail(`Could not load required model ${assetId}: ${message ?? "Asset load failed"}`);
      }
    },
    ready(publish: () => void): void {
      if (state !== "starting") return;
      publish();
      state = "ready";
    }
  };
}

export function observeStartupModels(
  loading: Pick<AuraAppLoading, "items" | "subscribe"> | undefined,
  log: (line: string) => void,
  readUsedJSHeapSize: () => number | undefined
) {
  const loaded = new Set<string>();
  let cumulativeBytes = 0;
  const progress = (event: object) => {
    const usedJSHeapSize = readUsedJSHeapSize();
    log(`BZ_STARTUP progress ${JSON.stringify({ ...event, cumulativeBytes, usedJSHeapSize })}`);
  };
  const reportLoaded = () => {
    for (const item of loading?.items() ?? []) {
      const modelId = item.assetId;
      if (!modelId || item.status !== "loaded" || loaded.has(modelId)) continue;
      const bytes = requiredModelBytes.get(modelId);
      if (bytes === undefined) continue;
      loaded.add(modelId);
      cumulativeBytes += bytes;
      progress({ phase: "model-loaded", modelId });
    }
  };
  const unsubscribe = loading?.subscribe({ onProgress: reportLoaded });
  reportLoaded();
  return {
    presented() {
      progress({ phase: "first-draw-presented", uniqueModelsLoaded: loaded.size });
    },
    stop() { unsubscribe?.(); }
  };
}
