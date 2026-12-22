import { mergeAssetRequestOptions } from "@aura3d/assets/runtime";
import type { AssetRequestOptions } from "@aura3d/assets/browser";
import type { AuraAppAssetEventScope } from "../assetEvents.js";
import { type AppLoading, type AppLoadingItemToken } from "./appLoading.js";
import { applyAppLoadingToModel, beginAppLoadingItem } from "./appLoadingRequests.js";

export type LoadingEvent =
  | { type: "loading-resolve"; id: 0; key: number; url: string; dependency: boolean }
  | { type: "loading-start"; id: 0; key: number; url: string; assetId?: string }
  | { type: "loading-end"; id: 0; key: number; status: "loaded" | "cancelled" | "error" };

export type LoadingReply = {
  type: "loading-reply"; id: number; key: number; url?: string; defaults?: AssetRequestOptions; rewriteDependencies?: boolean
};

/** Functions and signals stay on their owning thread. Only request data crosses the boundary. */
export function hostLoading(loading: AppLoading) {
  const items = new Map<number, AppLoadingItemToken>();
  return {
    receive(event: LoadingEvent, reply: (value: Omit<LoadingReply, "id">) => void) {
      const { key } = event;
      if (event.type === "loading-start") {
        if (!items.has(key)) items.set(key, loading.begin(event.url, event.assetId));
      } else if (event.type === "loading-end") {
        const token = items.get(key);
        items.delete(key);
        if (event.status === "loaded") token?.done();
        else token?.fail("Worker asset load failed", event.status === "cancelled");
      } else {
        const result = { type: "loading-reply" as const, key };
        try {
          if (event.dependency) reply({ ...result, url: loading.resolveDependency(event.url) });
          else {
            const { url, request } = loading.api.resolveRequest(event.url);
            reply({ ...result, url, defaults: request, rewriteDependencies: loading.hasRewrites() });
          }
        } catch { reply(result); }
      }
    },
    dispose() {
      for (const item of items.values()) item.fail(undefined, true);
      items.clear();
    }
  };
}

const bridges = new WeakMap<AuraAppAssetEventScope, ReturnType<typeof workerLoading>>();

export function workerLoading(send: (event: LoadingEvent) => void, lifetime: AbortSignal) {
  let sequence = 0;
  const pending = new Map<number, (reply?: LoadingReply) => void>();
  const resolve = (url: string, dependency: boolean, signal: AbortSignal) => new Promise<LoadingReply>((accept, reject) => {
    const key = ++sequence;
    const abort = () => finish();
    function finish(reply?: LoadingReply) {
      pending.delete(key);
      signal.removeEventListener("abort", abort);
      lifetime.removeEventListener("abort", abort);
      if (reply?.url) accept(reply);
      else reject(signal.reason ?? lifetime.reason ?? new Error("Worker asset URL resolution failed"));
    }
    if (signal.aborted || lifetime.aborted) return abort();
    pending.set(key, finish);
    signal.addEventListener("abort", abort, { once: true });
    lifetime.addEventListener("abort", abort, { once: true });
    try { send({ type: "loading-resolve", id: 0, key, url, dependency }); }
    catch { abort(); }
  });
  return {
    bind(scope: AuraAppAssetEventScope) { bridges.set(scope, this); },
    receive(reply: LoadingReply) { pending.get(reply.key)?.(reply); },
    async model(url: string, signal: AbortSignal) {
      const result = await resolve(url, false, signal);
      const request: AssetRequestOptions = result.rewriteDependencies ? {
        ...result.defaults,
        resolveDependency: async (dependency) => (await resolve(dependency, true, signal)).url!
      } : result.defaults ?? {};
      return { url: result.url!, request };
    },
    begin(url: string, assetId?: string): AppLoadingItemToken {
      const key = ++sequence;
      send({ type: "loading-start", id: 0, key, url, assetId });
      let ended = false;
      const end = (status: "loaded" | "cancelled" | "error") => {
        if (ended) return;
        ended = true;
        send({ type: "loading-end", id: 0, key, status });
      };
      return { done: () => end("loaded"), fail: (_, cancelled) => end(cancelled ? "cancelled" : "error") };
    }
  };
}

export async function prepareModelLoading<T extends { asset: { url: string; request?: AssetRequestOptions } }>(
  scope: AuraAppAssetEventScope, options: T, signal: AbortSignal, assetId?: string
): Promise<{ options: T; token?: AppLoadingItemToken }> {
  const bridge = bridges.get(scope);
  if (!bridge) {
    const resolved = applyAppLoadingToModel(scope, options);
    return { options: resolved, token: beginAppLoadingItem(scope, resolved.asset.url, assetId) };
  }
  const { url, request } = await bridge.model(options.asset.url, signal);
  const asset = { ...options.asset, url, request: mergeAssetRequestOptions(request, options.asset.request) };
  return { options: { ...options, asset }, token: bridge.begin(url, assetId) };
}
