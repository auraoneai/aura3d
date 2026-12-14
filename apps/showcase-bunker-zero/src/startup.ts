import type { AuraAppLoading } from "@aura3d/engine";
import { idolAssets } from "./art/idol-assets";

const requiredModelBytes = new Map<string, number>(Object.values(idolAssets).map((asset) => [asset.id, asset.sizeBytes]));

type DeviceCounters = {
  readonly textureBytes?: number;
  readonly bufferBytes?: number;
  readonly drawCalls?: number;
  readonly gpuTargetBytes?: number;
  readonly nativeTextureUploads?: number;
  readonly nativeRenderPasses?: number;
  readonly nativeTextureReadbacks?: number;
  readonly readPixelsCalls?: number;
  readonly gpuTargets?: readonly { readonly label: string; readonly bytes: number; readonly owner?: string }[];
};
type RendererPhase = {
  readonly phase: "ibl-start" | "ibl-ready" | "frame-start";
  readonly pipeline?: "root-hdri" | "compiled-probe";
  readonly probe?: string;
};
export type StartupCheckPhase = "route-setup-start" | "route-ready-start" | "readiness-check-start" | "readiness-evaluated" | "readiness-report-start" | "capture-frame-requested" | "ibl-settled" | "capture-start";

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
  readUsedJSHeapSize: () => number | undefined,
  clock: Pick<Performance, "now" | "timeOrigin"> = performance
) {
  const loaded = new Set<string>();
  const checks = new Set<StartupCheckPhase>();
  let cumulativeBytes = 0;
  let presented = false;
  let frame = 0;
  let captureFrameRequested = false;
  let readDevice: (() => DeviceCounters) | undefined;
  const progress = <T extends { readonly phase: string }>(event: T) => {
    const usedJSHeapSize = readUsedJSHeapSize();
    let counters: DeviceCounters | undefined;
    try { counters = readDevice?.(); } catch { /* Still emit the phase if diagnostics are unavailable. */ }
    const showTargets = event.phase.startsWith("ibl-") || event.phase === "capture-start" ||
      event.phase === "first-draw-presented" || event.phase === "route-setup-start" || event.phase === "route-ready-start";
    const targets = showTargets ? counters?.gpuTargets : undefined;
    const gpuTargetBytesByOwner = targets?.reduce<Record<string, number>>((totals, { owner = "unknown", bytes }) => {
      totals[owner] = (totals[owner] ?? 0) + bytes;
      return totals;
    }, {});
    log(`BZ_STARTUP progress ${JSON.stringify({
      ...event, navMs: clock.now(), timeOriginMs: clock.timeOrigin, cumulativeBytes, usedJSHeapSize, textureBytes: counters?.textureBytes,
      bufferBytes: counters?.bufferBytes, drawCalls: counters?.drawCalls,
      gpuTargetBytes: counters?.gpuTargetBytes, nativeTextureUploads: counters?.nativeTextureUploads,
      nativeRenderPasses: counters?.nativeRenderPasses, nativeTextureReadbacks: counters?.nativeTextureReadbacks,
      readPixelsCalls: counters?.readPixelsCalls, gpuTargetBytesByOwner,
      largestGpuTargets: targets?.slice().sort((a, b) => b.bytes - a.bytes).slice(0, 5).map(({ label, bytes }) => ({ label, bytes }))
    })}`);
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
    rendererPhase(event: RendererPhase, device: () => DeviceCounters) {
      readDevice = device;
      if (event.phase === "frame-start") {
        if (captureFrameRequested) {
          captureFrameRequested = false;
          progress({ phase: "frame-start", capture: true });
          return;
        }
        if (!presented || frame >= 10) return;
        progress({ ...event, frame: ++frame });
      } else {
        progress(event);
      }
    },
    check(phase: StartupCheckPhase) {
      if (checks.has(phase)) return;
      checks.add(phase);
      if (phase === "capture-frame-requested") captureFrameRequested = true;
      progress({ phase });
    },
    presented() {
      presented = true;
      progress({ phase: "first-draw-presented", uniqueModelsLoaded: loaded.size });
    },
    stop() { unsubscribe?.(); }
  };
}
