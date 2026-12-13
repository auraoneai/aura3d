/**
 * threejs-parity ST-04 (§6 lane L4): `FileLoader` — fetch a URL and hand
 * back the response in the requested `responseType`, with real progress
 * callbacks and abort support.
 */

import { fetchBytes, type AuraLoaderProgress } from "./LoaderFetch.js";
import { mergeAssetRequestOptions, type AssetRequestOptions } from "./AssetLoader.js";
import { LoadContext } from "./LoadContext.js";

/**
 * How {@link FileLoader} decodes a response: `"arraybuffer"` or `""` give the raw bytes, `"text"` a UTF-8
 * string, `"json"` the parsed JSON, `"blob"` a `Blob`, and `"document"` a parsed XML or HTML `Document` (browser only).
 */
export type FileLoaderResponseType = "" | "arraybuffer" | "blob" | "document" | "json" | "text";
/** Request policy for {@link FileLoader} and {@link DataTextureLoader}: every {@link AssetRequestOptions} field plus a `signal` that cancels the request. */
export interface FileLoaderOptions extends AssetRequestOptions {
  readonly signal?: AbortSignal;
}

/**
 * Fetches one URL and decodes it according to `responseType` (default `"arraybuffer"`), using the same
 * origin, size and integrity policy as the other loaders. `load` takes three.js-style callbacks and also
 * returns the promise. `loadAsync` takes only a progress callback. Nothing is cached: each call is a new request.
 *
 * @example
 * import { FileLoader } from "@aura3d/engine/assets";
 *
 * const loader = new FileLoader<{ levels: string[] }>().setResponseType("json").setPath("/data/");
 * const manifest = await loader.loadAsync("levels.json", (progress) => console.log(progress.loaded, progress.total));
 * console.log(manifest.levels.length);
 */
export class FileLoader<T = unknown> {
  /** Defaults to `"arraybuffer"`; the empty string also selects an ArrayBuffer. */
  responseType: FileLoaderResponseType = "arraybuffer";
  /** three's `loader.mimeType` — applied via `Blob` type or left to the response. */
  mimeType?: string;
  /** three's `loader.withCredentials` — forwarded to `fetch` credentials. */
  withCredentials = false;
  /** three's `loader.requestHeader` — extra headers merged into the request. */
  requestHeader: Record<string, string> = {};
  /** Optional base URL prepended to relative `url`s (three's `path`). */
  path = "";
  /** Defaults for cache, integrity, origin policy, cancellation and other fetch settings. */
  requestOptions: FileLoaderOptions = {};

  setResponseType(value: FileLoaderResponseType): this {
    this.responseType = value;
    return this;
  }

  setMimeType(value: string): this {
    this.mimeType = value;
    return this;
  }

  setWithCredentials(value: boolean): this {
    this.withCredentials = value;
    return this;
  }

  setRequestHeader(value: Record<string, string>): this {
    this.requestHeader = value;
    return this;
  }

  setPath(value: string): this {
    this.path = value;
    return this;
  }

  setRequestOptions(value: FileLoaderOptions): this {
    this.requestOptions = value;
    return this;
  }

  /**
   * `loader.load(url, onLoad?, onProgress?, onError?)` — returns the decoded
   * response through a Promise and the optional three-style callbacks.
   */
  load(
    url: string,
    onLoad?: (data: T) => void,
    onProgress?: (progress: AuraLoaderProgress) => void,
    onError?: (error: unknown) => void,
    options: FileLoaderOptions = {}
  ): Promise<T> {
    const pending = this.loadUrl(url, onProgress, options)
      .then((data) => {
        onLoad?.(data);
        return data;
      });
    if (onError) void pending.catch(onError).catch(() => {});
    return pending;
  }

  /** Fetch `path + url` and resolve with the decoded response. `options` override `requestOptions` field by field, and header sets are merged by name. */
  loadAsync(url: string, onProgress?: (progress: AuraLoaderProgress) => void, options: FileLoaderOptions = {}): Promise<T> {
    return this.loadUrl(url, onProgress, options);
  }

  private async loadUrl(url: string, onProgress?: (progress: AuraLoaderProgress) => void, options: FileLoaderOptions = {}): Promise<T> {
    const resolved = this.path ? `${this.path}${url}` : url;
    const responseType = this.responseType;
    const mimeType = this.mimeType;
    const headers = new Headers(this.requestHeader);
    new Headers(this.requestOptions.headers).forEach((value, name) => headers.set(name, value));
    new Headers(options.headers).forEach((value, name) => headers.set(name, value));
    const defaults = mergeAssetRequestOptions({ credentials: this.withCredentials ? "include" : "same-origin" }, this.requestOptions);
    const request = { ...mergeAssetRequestOptions(defaults, options), headers };
    const signal = new LoadContext({ signal: this.requestOptions.signal }).signalFor(options.signal);
    const buffer = await fetchBytes(resolved, signal, onProgress, request);
    switch (responseType) {
      case "json":
        return JSON.parse(new TextDecoder().decode(buffer)) as T;
      case "text":
        return new TextDecoder().decode(buffer) as T;
      case "blob":
        return new Blob([buffer], mimeType ? { type: mimeType } : {}) as T;
      case "document": {
        if (typeof DOMParser === "undefined") {
          throw new Error("FileLoader responseType 'document' requires DOMParser (browser environment)");
        }
        const text = new TextDecoder().decode(buffer);
        return new DOMParser().parseFromString(text, (mimeType ?? "application/xml") as DOMParserSupportedType) as T;
      }
      case "arraybuffer":
      case "":
      default:
        return buffer as T;
    }
  }
}
