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
import type { AuraAppAssetEventChannel } from "../assetEventChannel.js";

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
  const check = (valid: boolean, message: string): void => { if (!valid) throw loadingError("LOADING_OPTION_INVALID", message); };
  check(options.baseUrl === undefined || typeof options.baseUrl === "string", "loading.baseUrl must be a string");
  check(options.urlModifier === undefined || typeof options.urlModifier === "function", "loading.urlModifier must be a function");
  check([undefined, "anonymous", "use-credentials"].includes(options.crossOrigin), 'loading.crossOrigin must be "anonymous" or "use-credentials"');
  const baseUrl = options.baseUrl;
  let urlModifier = options.urlModifier;
  const headers = options.headers === undefined ? undefined : { ...options.headers };
  const allowedOrigins = options.allowedOrigins?.slice();
  const handlers = new Set<{ pattern: RegExp; rewrite: (url: string) => string }>();
  const listeners = new Set<AuraLoadingHandlers>([options]);
  const items: { url: string; assetId?: string; status: AuraLoadingItem["status"]; message?: string }[] = [];
  const count = (status: AuraLoadingItem["status"]): number => items.filter((item) => item.status === status).length;
  const notify = (call: (handlers: AuraLoadingHandlers) => void): void => {
    if (closed?.aborted) return;
    for (const handlers of [...listeners]) {
      try { call(handlers); } catch { /* A listener failure must not fail a load. */ }
    }
  };
  let batchOpen = false;
  const settled = (item: AuraLoadingItem): void => {
    notify((handlers) => handlers.onItemEnd?.({ ...item }));
    if (batchOpen && !count("loading")) {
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
      notify((handlers) => handlers.onStart?.(item.url, count("loaded"), items.length));
    }
    return {
      done() {
        if (item.status !== "loading") return;
        item.status = "loaded";
        notify((handlers) => handlers.onProgress?.(item.url, count("loaded"), items.length));
        settled(item);
      },
      fail(error, wasCancelled = false) {
        if (item.status !== "loading") return;
        item.status = wasCancelled ? "cancelled" : "error";
        if (!wasCancelled) {
          const message = item.message = failureText(error);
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
    get itemsLoaded() { return count("loaded"); },
    get itemsTotal() { return items.length; },
    get itemsFailed() { return count("error"); },
    get loading() { return count("loading") > 0; },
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
        request: mergeAssetRequestOptions(requestDefaults(), assetRequestOverApp(request, requestDefaults())),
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
      check(modifier === undefined || typeof modifier === "function", "the URL modifier must be a function or undefined");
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
  readonly scope: AuraAppAssetEventChannel;
  readonly loading: AppLoading;
}

export const loadingByScope = new WeakMap<AuraAppAssetEventChannel, AppLoading>();

/** @internal Attach a manager to the app's asset-event scope. */
export function bindAppLoading(scope: AuraAppAssetEventChannel, loading: AppLoading): void {
  loadingByScope.set(scope, loading);
}

