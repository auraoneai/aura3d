import type { FileLoaderResponseType } from "./FileLoader";
import { LoadContext } from "./LoadContext";
import { fetchBytes, type AuraLoaderProgress } from "./LoaderFetch";
import { MAX_BROWSER_IMAGE_BYTES, assertBrowserImageDimensions, inspectBrowserImageDimensions } from "./BrowserImageDimensions";

type Progress = (event: ProgressEvent) => void;
type Failure = (error: unknown) => void;
type ItemCount = (url: string, completed: number, total: number) => void;

/** Item accounting for callback-based file, audio and bitmap ports. A batch ends after every item, including failures. */
export class MigratedLoadingManager {
  onStart?: ItemCount;
  private active = false;
  private total = 0;
  private completed = 0;
  private modifier?: (url: string) => string;
  private controller?: AbortController;
  private readonly handlers: [RegExp, unknown][] = [];

  constructor(public onLoad?: () => void, public onProgress?: ItemCount, public onError?: (url: string) => void) {}

  itemStart(url: string): void {
    this.total++;
    if (!this.active) this.onStart?.(url, this.completed, this.total);
    this.active = true;
  }

  itemEnd(url: string): void {
    this.completed++;
    this.onProgress?.(url, this.completed, this.total);
    if (this.completed === this.total) {
      this.active = false;
      this.onLoad?.();
    }
  }

  itemError(url: string): void { this.onError?.(url); }

  setURLModifier(modifier?: (url: string) => string): this {
    this.modifier = modifier;
    return this;
  }

  resolveURL(url: string): string {
    const normalized = url.normalize("NFC");
    return this.modifier ? this.modifier(normalized) : normalized;
  }

  addHandler(pattern: RegExp, loader: unknown): this {
    this.handlers.push([pattern, loader]);
    return this;
  }

  removeHandler(pattern: RegExp): this {
    const index = this.handlers.findIndex(([key]) => key === pattern);
    if (index >= 0) this.handlers.splice(index, 1);
    return this;
  }

  getHandler<T = unknown>(url: string): T | null {
    for (const [pattern, loader] of this.handlers) {
      if (pattern.global) pattern.lastIndex = 0;
      if (pattern.test(url)) return loader as T;
    }
    return null;
  }

  get abortController(): AbortController { return this.controller ??= new AbortController(); }

  abort(): this {
    this.abortController.abort();
    this.controller = undefined;
    return this;
  }
}

let defaultManager: MigratedLoadingManager | undefined;

export abstract class CallbackLoader<T, Url = string> {
  path = "";
  resourcePath = "";
  requestHeader: Record<string, string> = {};
  withCredentials = false;
  crossOrigin = "anonymous";
  priority: "auto" | "high" | "low" = "auto";
  cache: RequestCache = "default";
  protected controller = new AbortController();

  constructor(public manager = defaultManager ??= new MigratedLoadingManager()) {}

  setPath(value: string): this { this.path = value; return this; }
  setResourcePath(value: string): this { this.resourcePath = value; return this; }
  setRequestHeader(value: Record<string, string>): this { this.requestHeader = value; return this; }
  setWithCredentials(value: boolean): this { this.withCredentials = value; return this; }
  setCrossOrigin(value: string): this { this.crossOrigin = value; return this; }
  setPriority(value: "auto" | "high" | "low"): this { this.priority = value; return this; }
  setCache(value: RequestCache): this { this.cache = value; return this; }

  abstract load(url: Url, onLoad?: (result: T) => void, onProgress?: Progress, onError?: Failure): void;

  loadAsync(url: Url, onProgress?: Progress): Promise<T> {
    return new Promise((resolve, reject) => this.load(url, resolve, onProgress, reject));
  }

  abort(): this {
    this.controller.abort();
    this.controller = new AbortController();
    return this;
  }

  protected signal(): AbortSignal {
    return new LoadContext({ signal: this.controller.signal }).signalFor(this.manager.abortController.signal)!;
  }

  protected requestOptions() {
    return {
      credentials: this.withCredentials ? "include" as const : "same-origin" as const,
      headers: this.requestHeader,
      priority: this.priority,
      cache: this.cache
    };
  }
}

export function progressEvent({ loaded, total }: AuraLoaderProgress): ProgressEvent {
  const detail = { loaded, total: total ?? 0, lengthComputable: total !== undefined && total > 0 };
  return typeof ProgressEvent === "function" ? new ProgressEvent("progress", detail) : Object.assign(new Event("progress"), detail);
}

function decode(buffer: ArrayBuffer, type: FileLoaderResponseType, mime: string): unknown {
  if (type === "arraybuffer") return buffer;
  if (type === "blob") return new Blob([buffer]);
  const encoding = type === "" || type === "text" ? /charset\s*=\s*["']?([\w.-]+)/i.exec(mime)?.[1] : undefined;
  const text = new TextDecoder(encoding).decode(buffer);
  if (type === "document") return new DOMParser().parseFromString(text, mime as DOMParserSupportedType);
  if (type === "json") return JSON.parse(text);
  return text;
}

type Subscriber = { complete?: (data: unknown) => void; progress?: Progress; fail?: Failure };
interface FileRequest {
  signal: AbortSignal;
  callers: Subscriber[];
}
const activeFiles = new WeakMap<MigratedLoadingManager, Map<string, FileRequest>>();

/**
 * Callback-oriented migration target. The default result is text, load() returns immediately, and
 * loadAsync() resolves the same value. Aura asset transport rules still apply to every URL.
 */
export class MigratedFileLoader<T = string> extends CallbackLoader<T> {
  responseType: FileLoaderResponseType = "";
  mimeType = "";
  setResponseType(value: FileLoaderResponseType): this { this.responseType = value; return this; }
  setMimeType(value: string): this { this.mimeType = value; return this; }

  load(path = "", onLoad?: (data: T) => void, onProgress?: Progress, onError?: Failure): void {
    const { manager, responseType, mimeType } = this;
    const url = manager.resolveURL(this.path + path);
    const options = this.requestOptions();
    // Only share concurrent requests with identical transport and decode settings.
    const key = JSON.stringify([url, options, responseType, mimeType]);
    const requests = activeFiles.get(manager) ?? new Map<string, FileRequest>();
    const subscriber = { complete: onLoad as Subscriber["complete"], progress: onProgress, fail: onError };
    const pending = requests.get(key);
    if (pending && !pending.signal.aborted) { pending.callers.push(subscriber); return; }
    const signal = this.signal();
    const callers = [subscriber];
    const request = { signal, callers };
    requests.set(key, request);
    activeFiles.set(manager, requests);
    // Reentrant recovery can already have replaced an aborted transfer with a fresh one.
    const release = () => { if (requests.get(key) === request) requests.delete(key); };
    manager.itemStart(url);
    void fetchBytes(url, signal, (progress) => {
      const event = progressEvent(progress);
      for (const caller of callers) caller.progress?.(event);
    }, options).then((buffer) => decode(buffer, responseType, mimeType)).then((data) => {
      release();
      try {
        for (const caller of callers) caller.complete?.(data);
      } catch (error) {
        manager.itemError(url);
        throw error;
      }
    }, (error: unknown) => {
      release();
      try { for (const caller of callers) caller.fail?.(error); }
      finally { manager.itemError(url); }
    }).finally(() => manager.itemEnd(url));
  }
}

/** ImageBitmap port with unpremultiplied pixels by default. The caller owns each decoded image. */
export class MigratedImageBitmapLoader extends CallbackLoader<ImageBitmap> {
  readonly isImageBitmapLoader = true;
  options: ImageBitmapOptions = { premultiplyAlpha: "none" };
  setOptions(value: ImageBitmapOptions): this { this.options = value; return this; }

  load(path = "", onLoad?: (bitmap: ImageBitmap) => void, _onProgress?: Progress, onError?: Failure): void {
    const { manager } = this;
    const url = manager.resolveURL(this.path + path);
    const signal = this.signal();
    const options = this.requestOptions();
    if (this.crossOrigin !== "anonymous") options.credentials = "include";
    manager.itemStart(url);
    let type = "";
    void fetchBytes(url, signal, undefined, { ...options, maxBytes: MAX_BROWSER_IMAGE_BYTES }, undefined, (meta) => {
      type = meta.contentType;
    }).then(async (bytes) => {
      inspectBrowserImageDimensions(bytes, url);
      const bitmap = await createImageBitmap(new Blob([bytes], { type }), { ...this.options, colorSpaceConversion: "none" });
      try {
        signal.throwIfAborted();
        assertBrowserImageDimensions(bitmap.width, bitmap.height, url);
        onLoad?.(bitmap);
      } catch (error) {
        bitmap.close();
        throw error;
      }
    }).catch((error: unknown) => {
      try { onError?.(error); }
      finally { manager.itemError(url); }
    }).finally(() => manager.itemEnd(url));
  }
}

// Decoding requires no playback device. Use a one-frame offline graph by default
// and let callers inject their playback context for device-rate resampling.
let offlineDecoder: OfflineAudioContext | undefined;

/** Callback audio loader. Each decode gets its own buffer even when multiple callers share a download. */
export class MigratedAudioLoader extends CallbackLoader<AudioBuffer> {
  /** Supply an existing context when the application controls Web Audio lifetime. */
  context?: Pick<BaseAudioContext, "decodeAudioData">;
  private readonly pendingFiles = new Set<MigratedFileLoader<ArrayBuffer>>();

  override abort(): this {
    for (const file of this.pendingFiles) file.abort();
    this.pendingFiles.clear();
    return this;
  }

  load(path: string, onLoad?: (buffer: AudioBuffer) => void, onProgress?: Progress, onError?: Failure): void {
    const { manager } = this;
    const file = new MigratedFileLoader<ArrayBuffer>(manager).setResponseType("arraybuffer")
      .setPath(this.path).setRequestHeader(this.requestHeader).setWithCredentials(this.withCredentials)
      .setPriority(this.priority).setCache(this.cache);
    this.pendingFiles.add(file);
    file.load(path, (bytes) => {
      this.pendingFiles.delete(file);
      const item = path + "#decode";
      manager.itemStart(item);
      const fail = (error: unknown): void => {
        try { onError?.(error); }
        finally { manager.itemError(path); }
      };
      try {
        const context = this.context ?? (offlineDecoder ??= new OfflineAudioContext(1, 1, 44100));
        void context.decodeAudioData(bytes.slice(0)).then(onLoad, fail).finally(() => manager.itemEnd(item));
      } catch (error) {
        try { fail(error); }
        finally { manager.itemEnd(item); }
      }
    }, onProgress, (error) => {
      this.pendingFiles.delete(file);
      onError?.(error);
    });
  }
}
