import type { AssetRequestOptions } from "@aura3d/assets/browser";

/**
 * Request objects whose `credentials: "omit"` was filled in by `defineAuraAssets` for a content-hashed asset rather
 * than written by the author. App-level loading credentials (`loading.credentials` / `crossOrigin`) override such a
 * default; an authored value still wins over the app.
 */
const defaulted = new WeakSet<object>();

/** @internal Mark a request whose credentials are the hashed-asset default. */
export function markDefaultCredentials<T extends AssetRequestOptions>(request: T): T {
  defaulted.add(request);
  return request;
}

/**
 * @internal The asset request to layer over app defaults: the defaulted `credentials` is dropped when the app sets
 * its own, so the app's credentials apply.
 */
export function assetRequestOverApp(request: AssetRequestOptions | undefined, app: AssetRequestOptions): AssetRequestOptions | undefined {
  if (!request || app.credentials === undefined || !defaulted.has(request)) return request;
  const { credentials: _defaulted, ...rest } = request;
  return rest;
}
