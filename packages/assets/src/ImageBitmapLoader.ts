import { mergeAssetRequestOptions, redactAssetUrl, validateAssetMaxBytes, type AssetRequestOptions } from "./AssetLoader";
import { MAX_BROWSER_IMAGE_BYTES, assertBrowserImageDimensions, inspectBrowserImageDimensions } from "./BrowserImageDimensions";
import { AssetPolicyError, fetchBytes, type AuraLoaderProgress } from "./LoaderFetch";
import { LoadContext } from "./LoadContext";

/**
 * Decode settings passed to `createImageBitmap` by {@link ImageBitmapLoader}. All default to the browser's
 * own defaults, with `imageOrientation` `"from-image"` unless `flipY` is true.
 */
export interface ImageBitmapLoaderOptions {
  /** Used only when imageOrientation was not explicitly supplied. */
  readonly flipY?: boolean;
  readonly colorSpaceConversion?: ColorSpaceConversion;
  readonly premultiplyAlpha?: PremultiplyAlpha;
  /** Explicit orientation takes precedence over flipY. */
  readonly imageOrientation?: ImageOrientation;
  /** Reject formats whose dimensions cannot be inspected before native decode. */
  readonly requireInspectableDimensions?: boolean;
}

/** Request policy for one {@link ImageBitmapLoader} load: every {@link AssetRequestOptions} field plus a `signal` that cancels it. */
export interface ImageBitmapLoadRequest extends AssetRequestOptions {
  readonly signal?: AbortSignal;
}

/**
 * Fetches an image under the asset request policy and decodes it straight to an `ImageBitmap`, with
 * three.js-style `load` callbacks or a promise from `loadAsync`. The caller owns the bitmap and must
 * `close()` it. Requires `createImageBitmap`, caps downloads at 64 MiB and rejects images over 32 megapixels.
 *
 * @example
 * import { ImageBitmapLoader } from "@aura3d/engine/assets";
 *
 * const loader = new ImageBitmapLoader({ flipY: true, premultiplyAlpha: "none" }).setPath("/textures/");
 * const bitmap = await loader.loadAsync("crate.png");
 * const canvas = document.querySelector("canvas")!;
 * canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
 * bitmap.close();
 */
export class ImageBitmapLoader {
  path = "";
  withCredentials = false;
  requestHeader: Record<string, string> = {};
  /** Request contract defaults (credentials, headers, origin policy, integrity, maxBytes, cancellation) applied to every fetch. */
  requestOptions: ImageBitmapLoadRequest = {};
  options: Required<Omit<ImageBitmapLoaderOptions, "flipY" | "requireInspectableDimensions">> & { flipY: boolean };
  private explicitOrientation: ImageOrientation | undefined;
  private requireInspectableDimensions: boolean;

  constructor(options: ImageBitmapLoaderOptions = {}) {
    this.explicitOrientation = options.imageOrientation;
    this.requireInspectableDimensions = options.requireInspectableDimensions === true;
    this.options = {
      flipY: options.flipY ?? false,
      colorSpaceConversion: options.colorSpaceConversion ?? "default",
      premultiplyAlpha: options.premultiplyAlpha ?? "default",
      imageOrientation: options.imageOrientation ?? "from-image"
    };
  }

  setPath(value: string): this { this.path = value; return this; }
  setWithCredentials(value: boolean): this { this.withCredentials = value; return this; }
  setRequestHeader(value: Record<string, string>): this { this.requestHeader = { ...value }; return this; }
  setRequestOptions(value: ImageBitmapLoadRequest): this { this.requestOptions = value; return this; }

  setOptions(options: ImageBitmapLoaderOptions): this {
    if (Object.hasOwn(options, "imageOrientation")) this.explicitOrientation = options.imageOrientation;
    if (options.requireInspectableDimensions !== undefined) this.requireInspectableDimensions = options.requireInspectableDimensions === true;
    this.options = {
      flipY: options.flipY ?? this.options.flipY,
      colorSpaceConversion: options.colorSpaceConversion ?? this.options.colorSpaceConversion,
      premultiplyAlpha: options.premultiplyAlpha ?? this.options.premultiplyAlpha,
      imageOrientation: options.imageOrientation ?? this.options.imageOrientation
    };
    return this;
  }

  load(
    url: string,
    onLoad?: (bitmap: ImageBitmap) => void,
    onProgress?: (progress: AuraLoaderProgress) => void,
    onError?: (error: unknown) => void,
    request: ImageBitmapLoadRequest = {}
  ): Promise<ImageBitmap> {
    const loaderSignal = this.requestOptions.signal;
    const pending = this.loadAsync(url, onProgress, request).then((bitmap) => {
      try {
        // Ownership transfers only to a caller whose request is still live.
        throwIfAborted(request.signal);
        throwIfAborted(loaderSignal);
        onLoad?.(bitmap);
        return bitmap;
      } catch (error) {
        closeBitmap(bitmap);
        throw error;
      }
    });
    if (onError) void pending.catch(onError).catch(() => {});
    return pending;
  }

  async loadAsync(url: string, onProgress?: (progress: AuraLoaderProgress) => void, request: ImageBitmapLoadRequest = {}): Promise<ImageBitmap> {
    if (typeof createImageBitmap !== "function") throw new Error("ImageBitmapLoader requires createImageBitmap");
    const resolved = this.path ? `${this.path}${url}` : url;
    const options = { ...this.options };
    const requireInspectableDimensions = this.requireInspectableDimensions;
    const imageOrientation = this.explicitOrientation ?? (options.flipY ? "flipY" : "from-image");
    // Same layering as FileLoader/DataTextureLoader: loader headers, then
    // loader request defaults, then per-call headers, merged per header name.
    const headers = new Headers(this.requestHeader);
    new Headers(this.requestOptions.headers).forEach((value, name) => headers.set(name, value));
    new Headers(request.headers).forEach((value, name) => headers.set(name, value));
    const defaults = mergeAssetRequestOptions({ credentials: this.withCredentials ? "include" : "same-origin" }, this.requestOptions);
    const policy = { ...mergeAssetRequestOptions(defaults, request), headers };
    validateAssetMaxBytes(policy.maxBytes);
    const signal = new LoadContext({ signal: this.requestOptions.signal }).signalFor(request.signal);
    const buffer = await fetchBytes(resolved, signal, onProgress, {
      ...policy, maxBytes: Math.min(MAX_BROWSER_IMAGE_BYTES, policy.maxBytes ?? MAX_BROWSER_IMAGE_BYTES)
    });
    throwIfAborted(signal);
    if (!inspectBrowserImageDimensions(buffer, resolved) && requireInspectableDimensions) {
      throw new AssetPolicyError(`Image format cannot be preflighted for dimensions: ${redactAssetUrl(resolved)}`);
    }
    // Decoding is not abortable, so a bitmap finishing after abort must be closed.
    const bitmap = await decodeBitmap(createImageBitmap(new Blob([buffer]), {
      colorSpaceConversion: options.colorSpaceConversion,
      premultiplyAlpha: options.premultiplyAlpha,
      imageOrientation
    }), signal);
    try {
      throwIfAborted(signal);
      assertBrowserImageDimensions(bitmap.width, bitmap.height, resolved);
    } catch (error) {
      closeBitmap(bitmap);
      throw error;
    }
    return bitmap;
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason ?? new DOMException("Image load aborted", "AbortError");
}

function closeBitmap(bitmap: ImageBitmap): void {
  try { bitmap.close(); } catch { /* Preserve the initiating failure. */ }
}

function decodeBitmap(decoding: Promise<ImageBitmap>, signal?: AbortSignal): Promise<ImageBitmap> {
  if (!signal) return decoding;
  return new Promise((resolve, reject) => {
    let aborted = false;
    const abort = () => {
      aborted = true;
      reject(signal.reason ?? new DOMException("Image load aborted", "AbortError"));
    };
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    decoding.then((bitmap) => {
      signal.removeEventListener("abort", abort);
      if (aborted) closeBitmap(bitmap);
      else resolve(bitmap);
    }, (error) => {
      signal.removeEventListener("abort", abort);
      if (!aborted) reject(error);
    });
  });
}
