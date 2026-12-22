// How asset paths join an app's loading manager: split from appLoading.ts, which every app loads at startup.
import type { AssetRequestOptions } from "@aura3d/assets/browser";
import type { AuraAppAssetEventScope } from "../assetEvents.js";
import { eitherSignal, mergeAssetRequestOptions } from "@aura3d/assets/request-policy";
import { loadingByScope } from "./appLoading.js";
import type { AppLoadingItemToken, AuraAppLoading } from "./appLoading.js";

/**
 * @internal Rewrite a model's URL and add the app's request defaults before it is fetched. The asset's own request
 * settings win over the defaults, and a typed asset's SHA-256 is still checked against the bytes that arrive.
 */
export function applyAppLoadingToModel<T extends { readonly asset: { readonly url: string; readonly request?: AssetRequestOptions } }>(
  scope: AuraAppAssetEventScope,
  options: T
): T {
  const loading = loadingByScope.get(scope);
  if (!loading) return options;
  const { url, request } = loading.api.resolveRequest(options.asset.url, options.asset.request);
  const hasDefaults = Object.keys(request).length > 0 || loading.hasRewrites();
  if (url === options.asset.url && !hasDefaults) return options;
  return {
    ...options,
    asset: {
      ...options.asset,
      url,
      ...(hasDefaults ? { request: { ...request, ...(loading.hasRewrites() ? { resolveDependency: loading.resolveDependency } : {}) } } : {})
    }
  };
}

/** @internal Start counting one model load; `undefined` when the app has no manager. */
export function beginAppLoadingItem(scope: AuraAppAssetEventScope, url: string, assetId?: string): AppLoadingItemToken | undefined {
  return loadingByScope.get(scope)?.begin(url, assetId);
}

/** Resolve once, preserving app lifetime even for scopes without request defaults. */
export function resolveAppRequest(scope: AuraAppAssetEventScope | undefined, url: string, request?: AssetRequestOptions, signal?: AbortSignal): ReturnType<AuraAppLoading["resolveRequest"]> {
  const loading = scope && loadingByScope.get(scope);
  return loading ? loading.api.resolveRequest(url, request, signal) : {
    url, request: mergeAssetRequestOptions({}, request), signal: eitherSignal(scope?.signal, signal)
  };
}
