/**
 * App loading manager (three.js `LoadingManager`): item counts and start / progress / load / error events across the
 * assets of one app, a URL modifier, a base path and request defaults.
 *
 * It is not a second loading system. It hangs off the app's asset-event scope, the same channel that feeds
 * `createAuraApp({ onAssetProgress, onAssetError })` and the `app.ready()` stall watcher, and it stops with the app.
 */
// Not "@aura3d/assets/runtime": this module is in every app's startup chunk, and bundlers that keep shared chunks whole
// (esbuild) would put the loaders beside it.
import { eitherSignal, mergeAssetRequestOptions, redactAssetUrl } from "@aura3d/assets/request-policy";
import { assetRequestOverApp } from "../nodes/assetRequestDefaults.js";
import type { AssetRequestOptions } from "@aura3d/assets/browser";
import type { AuraAppAssetEventScope } from "../assetEvents.js";

/** One tracked load, as returned by `app.loading.items()`. */
export interface AuraLoadingItem {
  /** URL after the base path and URL modifier, with its query string and credentials removed. */
  readonly url: string;
  /** Asset id of a scene model; absent for loads registered with `app.loading.track`. */
  readonly assetId?: string;
  /** `cancelled`: the app was disposed or the scene was replaced before the load finished. */
  readonly status: "loading" | "loaded" | "error" | "cancelled";
  /** Failure text for `status: "error"`, with URLs and credentials removed. */
  readonly message?: string;
}

/** Event callbacks of the loading manager. Each receives counts taken after the event was applied. */
export interface AuraLoadingHandlers {
  /** First item of a batch started. */
  readonly onStart?: (url: string, itemsLoaded: number, itemsTotal: number) => void;
  /** One terminal notification for every item, including failures and cancellation. */
  readonly onItemEnd?: (item: AuraLoadingItem) => void;
  /** An item finished loading. */
  readonly onProgress?: (url: string, itemsLoaded: number, itemsTotal: number) => void;
  /** No item is in flight any more. Fires once per batch, also when some items failed. */
  readonly onLoad?: () => void;
  /** An item failed. */
  readonly onError?: (url: string, message: string) => void;
}

/**
 * `createAuraApp({ loading })`: how this app fetches its assets, and who is told about it.
 *
 * @example
 * import { createAuraApp, model, scene } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, {
 *   scene: scene().add(model(model.unverifiedUrl("robot.glb"))),
 *   loading: {
 *     baseUrl: "https://cdn.example.com/models",
 *     urlModifier: (url) => url.replace("cdn.example.com", "cdn-eu.example.com"),
 *     crossOrigin: "anonymous",
 *     headers: { "X-Client": "viewer" },
 *     onProgress: (url, loaded, total) => console.log(`${loaded}/${total} ${url}`),
 *     onLoad: () => console.log("all assets loaded"),
 *     onError: (url, message) => console.warn(url, message)
 *   }
 * });
 * await app.ready();
 */
export interface AuraLoadingOptions extends AuraLoadingHandlers {
  /** Prefix for relative asset URLs (three's `setPath`). Absolute, root-relative, `data:` and `blob:` URLs are left alone. */
  readonly baseUrl?: string;
  /** Rewrites each asset URL before it is fetched (three's `setURLModifier`). Runs after `baseUrl`. */
  readonly urlModifier?: (url: string) => string;
  /** `anonymous`: CORS request without cross-site credentials. `use-credentials`: CORS request with them. */
  readonly crossOrigin?: "anonymous" | "use-credentials";
  /** Headers sent with each asset request and its dependencies (three's `setRequestHeader`). */
  readonly headers?: Readonly<Record<string, string>>;
  /** Credentials mode of each asset request (three's `setWithCredentials`). Wins over `crossOrigin`. */
  readonly credentials?: RequestCredentials;
  readonly allowedOrigins?: readonly string[];
  readonly sourceOrigin?: string;
}

/**
 * `app.loading`: live counts and events for the assets of one app.
 *
 * @example
 * import { createAuraApp, model, scene } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(model(model.unverifiedUrl("/robot.glb"))) });
 * const stop = app.loading!.subscribe({
 *   onProgress: (url, loaded, total) => { document.title = `Loading ${loaded}/${total}`; },
 *   onLoad: () => { document.title = "Ready"; }
 * });
 * await app.ready();
 * stop();
 */
export interface AuraAppLoading {
  /** Items that finished loading. */
  readonly itemsLoaded: number;
  /** Items started so far, in every state. */
  readonly itemsTotal: number;
  /** Items that failed. */
  readonly itemsFailed: number;
  /** True while at least one item is in flight. */
  readonly loading: boolean;
  /** A snapshot of every tracked item, in start order. */
  items(): readonly AuraLoadingItem[];
  /** Add callbacks; returns a function that removes them. */
  subscribe(handlers: AuraLoadingHandlers): () => void;
  /** Apply the base path and URL modifier to a URL, as the app does before it fetches a model. */
  resolveUrl(url: string): string;
  /** Resolve a root request once, before starting transport. */
  resolveRequest(url: string, request?: AssetRequestOptions, signal?: AbortSignal): {
    url: string; request: AssetRequestOptions; signal?: AbortSignal;
  };
  /** First matching URL handler runs after the base path and modifier. Returns an unregister function. */
  addHandler(pattern: RegExp, handler: (url: string) => string): () => void;
  /** Resolve and track a custom loader, such as audio, including all its retries. */
  load<T>(url: string, work: (resolved: ReturnType<AuraAppLoading["resolveRequest"]>) => Promise<T>, request?: AssetRequestOptions, signal?: AbortSignal): Promise<T>;
  /** Replace the URL modifier for loads that start from now on; `undefined` removes it. */
  setUrlModifier(modifier: ((url: string) => string) | undefined): void;
  /**
   * Count an existing promise, such as a standalone fetch. App-owned textures and models are already tracked.
   * Returns the promise it was given.
   */
  track<T>(url: string, work: Promise<T>): Promise<T>;
}

/** @internal One in-flight item, closed exactly once. */
export interface AppLoadingItemToken {
  done(): void;
  fail(error: unknown, cancelled?: boolean): void;
}

/** @internal The manager plus the hooks the asset paths call. */
export interface AppLoading {
  readonly api: AuraAppLoading;
  begin(url: string, assetId?: string): AppLoadingItemToken;
  requestDefaults(): AssetRequestOptions;
  resolveDependency(url: string): string;
  hasRewrites(): boolean;
}

function loadingError(code: string, message: string): Error {
  return Object.assign(new Error(`${code}: ${message}`), { code });
}

function failureText(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "Asset load failed";
  return raw.slice(0, 2048).replace(/(?:https?:\/\/|\/\/)[^\s<>"')\]}]+|(?:data|blob):[^\s<>"')\]}]+/gi, (found) => redactAssetUrl(found));
}

/** @internal Build the manager for one app. `closed` is the app's asset-event signal: nothing is delivered after it aborts. */
export function createAppLoading(options: AuraLoadingOptions = {}, closed?: AbortSignal): AppLoading {
  if (options.baseUrl !== undefined && typeof options.baseUrl !== "string") throw loadingError("LOADING_OPTION_INVALID", "loading.baseUrl must be a string");
  if (options.urlModifier !== undefined && typeof options.urlModifier !== "function") throw loadingError("LOADING_OPTION_INVALID", "loading.urlModifier must be a function");
  if (options.crossOrigin !== undefined && options.crossOrigin !== "anonymous" && options.crossOrigin !== "use-credentials") {
    throw loadingError("LOADING_OPTION_INVALID", 'loading.crossOrigin must be "anonymous" or "use-credentials"');
  }
  const baseUrl = options.baseUrl;
  let urlModifier = options.urlModifier;
  const headers = options.headers === undefined ? undefined : { ...options.headers };
  const allowedOrigins = options.allowedOrigins?.slice();
  const handlers = new Set<{ pattern: RegExp; rewrite: (url: string) => string }>();
  const listeners = new Set<AuraLoadingHandlers>();
  if (options.onItemEnd || options.onStart || options.onProgress || options.onLoad || options.onError) listeners.add(options);
  const items: { url: string; assetId?: string; status: AuraLoadingItem["status"]; message?: string }[] = [];
  let loaded = 0;
  let failed = 0;
  let cancelled = 0;

  const pending = (): number => items.length - loaded - failed - cancelled;
  const notify = (call: (handlers: AuraLoadingHandlers) => void): void => {
    if (closed?.aborted) return;
    for (const handlers of [...listeners]) {
      try { call(handlers); } catch { /* A listener failure must not fail a load. */ }
    }
  };
  let batchOpen = false;
  const settled = (item: AuraLoadingItem): void => {
    notify((handlers) => handlers.onItemEnd?.({ ...item }));
    if (batchOpen && pending() === 0) {
      batchOpen = false;
      notify((handlers) => handlers.onLoad?.());
    }
  };

  const resolveUrl = (url: string, dependency = false): string => {
    if (typeof url !== "string" || url.length === 0) throw loadingError("LOADING_URL_INVALID", "an asset URL must be a non-empty string");
    const relative = !/^[a-z][a-z\d+.-]*:/i.test(url) && !url.startsWith("/");
    const based = !dependency && baseUrl && relative ? `${baseUrl.replace(/\/+$/, "")}/${url.replace(/^\.\//, "")}` : url;
    let modified = urlModifier ? urlModifier(based) : based;
    for (const { pattern, rewrite } of handlers) {
      pattern.lastIndex = 0;
      if (pattern.test(modified)) { modified = rewrite(modified); break; }
    }
    if (typeof modified !== "string" || modified.length === 0) {
      throw loadingError("LOADING_URL_MODIFIER_INVALID", `loading.urlModifier must return a non-empty string for ${redactAssetUrl(based)}`);
    }
    return modified;
  };

  const begin = (url: string, assetId?: string): AppLoadingItemToken => {
    const item: (typeof items)[number] = { url: redactAssetUrl(url), ...(assetId === undefined ? {} : { assetId }), status: "loading" };
    items.push(item);
    if (!batchOpen) {
      batchOpen = true;
      notify((handlers) => handlers.onStart?.(item.url, loaded, items.length));
    }
    return {
      done() {
        if (item.status !== "loading") return;
        item.status = "loaded";
        loaded += 1;
        notify((handlers) => handlers.onProgress?.(item.url, loaded, items.length));
        settled(item);
      },
      fail(error, wasCancelled = false) {
        if (item.status !== "loading") return;
        if (wasCancelled) {
          item.status = "cancelled";
          cancelled += 1;
        } else {
          item.status = "error";
          item.message = failureText(error);
          failed += 1;
          const message = item.message;
          notify((handlers) => handlers.onError?.(item.url, message));
        }
        settled(item);
      }
    };
  };

  function requestDefaults(): AssetRequestOptions {
    // `anonymous` keeps the browser default (credentials only to the page's own origin), so it sets no credentials mode.
    const credentials = options.credentials ?? (options.crossOrigin === "use-credentials" ? "include" : undefined);
    return {
      ...(allowedOrigins ? { allowedOrigins: [...allowedOrigins] } : {}),
      ...(options.sourceOrigin ? { sourceOrigin: options.sourceOrigin } : {}),
      ...(headers ? { headers: { ...headers } } : {}),
      ...(credentials ? { credentials } : {}),
      ...(options.crossOrigin ? { mode: "cors" as const } : {})
    };
  }

  const api: AuraAppLoading = {
    get itemsLoaded() { return loaded; },
    get itemsTotal() { return items.length; },
    get itemsFailed() { return failed; },
    get loading() { return pending() > 0; },
    items: () => items.map((item) => ({ ...item })),
    subscribe(handlers) {
      if (closed?.aborted) return () => {};
      listeners.add(handlers);
      return () => { listeners.delete(handlers); };
    },
    resolveUrl: (url) => resolveUrl(url),
    resolveRequest(url, request, signal) {
      return {
        url: resolveUrl(url),
        request: (() => { const defaults = requestDefaults(); return mergeAssetRequestOptions(defaults, assetRequestOverApp(request, defaults)); })(),
        signal: eitherSignal(closed, signal)
      };
    },
    addHandler(pattern, rewrite) {
      const entry = { pattern: new RegExp(pattern.source, pattern.flags), rewrite };
      handlers.add(entry);
      return () => { handlers.delete(entry); };
    },
    async load(url, work, request, signal) {
      const resolved = api.resolveRequest(url, request, signal);
      const token = begin(resolved.url);
      try {
        resolved.signal?.throwIfAborted();
        const result = await work(resolved);
        token.done();
        return result;
      } catch (error) {
        token.fail(error, resolved.signal?.aborted);
        throw error;
      }
    },
    setUrlModifier(modifier) {
      if (modifier !== undefined && typeof modifier !== "function") throw loadingError("LOADING_OPTION_INVALID", "the URL modifier must be a function or undefined");
      urlModifier = modifier;
    },
    track(url, work) {
      const token = begin(url);
      work.then(() => token.done(), (error: unknown) => token.fail(error, closed?.aborted || (error instanceof Error && error.name === "AbortError")));
      return work;
    }
  };

  return {
    api,
    begin,
    hasRewrites: () => Boolean(urlModifier || handlers.size),
    resolveDependency: (url) => resolveUrl(url, true),
    requestDefaults
  };
}

/**
 * @internal Key of the asset channel a lazily mounted `createAuraApp` facade creates up front and hands to the core
 * app it mounts, so `app.loading` and app-owned loads behave the same before and after the mount.
 */
export const PREMOUNT_ASSET_CHANNEL: unique symbol = Symbol("aura3d.premountAssetChannel");

/** @internal The facade's scope and loading manager, adopted once by the core app. */
export interface PremountAssetChannel {
  readonly scope: AuraAppAssetEventScope;
  readonly loading: AppLoading;
}

const loadingByScope = new WeakMap<AuraAppAssetEventScope, AppLoading>();

/** @internal Attach a manager to the app's asset-event scope. */
export function bindAppLoading(scope: AuraAppAssetEventScope, loading: AppLoading): void {
  loadingByScope.set(scope, loading);
}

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
