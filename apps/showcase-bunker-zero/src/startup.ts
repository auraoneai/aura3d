import { idolAssets } from "./art/idol-assets";

const requiredModelIds = new Set(Object.values(idolAssets).map((asset) => asset.id));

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
      if (assetId && requiredModelIds.has(assetId)) {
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
