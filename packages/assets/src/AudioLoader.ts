import { mergeAssetRequestOptions, redactAssetMessage, redactAssetUrl, type AssetLoadRequest, type AssetLoader } from "./AssetLoader";
import type { LoadContext } from "./LoadContext";
import { fetchBytes } from "./LoaderFetch";

/** The one method {@link AudioLoader} needs from an audio context. A Web Audio `AudioContext` or `OfflineAudioContext` satisfies it. */
export interface AudioDecodeContext {
  decodeAudioData(data: ArrayBuffer): Promise<AudioBuffer> | AudioBuffer;
}

/** A decoded sound: the resolved `url` and its `AudioBuffer`. */
export interface AudioAsset {
  readonly url: string;
  /** The caller owns the decoded buffer after a successful load. */
  readonly buffer: AudioBuffer;
}

/**
 * Asset loader of type `"audio"`. It accepts `data:audio/` URIs and URLs ending in mp3, wav, wave, ogg, m4a,
 * aac, flac or opus, or any URL whose request `format` is one of those. The bytes are downloaded under the
 * request policy (64 MiB unless `maxBytes` is set) and decoded with the supplied context's `decodeAudioData`.
 * Which codecs actually decode depends on the browser.
 *
 * @example
 * import { AssetManager, AudioLoader, type AudioAsset } from "@aura3d/engine/assets";
 *
 * const audioContext = new AudioContext();
 * const manager = new AssetManager();
 * manager.register(new AudioLoader(audioContext));
 * const click = await manager.load<AudioAsset>("/audio/click.ogg");
 * const source = audioContext.createBufferSource();
 * source.buffer = click.value.buffer;
 * source.connect(audioContext.destination);
 * source.start();
 */
export class AudioLoader implements AssetLoader<AudioAsset> {
  readonly type = "audio";

  private readonly audioContext: AudioDecodeContext;

  constructor(audioContext: AudioDecodeContext) {
    this.audioContext = audioContext;
  }

  canLoad(request: AssetLoadRequest): boolean {
    const audioFormat = /^(?:mp3|wav|wave|ogg|m4a|aac|flac|opus)$/i;
    // A supplied format identifies extensionless/signed URLs and takes
    // precedence over anything that happens to look like a suffix in the URL.
    if (request.format !== undefined) return audioFormat.test(request.format);
    if (/^data:audio\//i.test(request.url)) return true;
    let path = request.url.split(/[?#]/, 1)[0] ?? "";
    const authority = /^(?:[a-z][a-z\d+.-]*:)?\/\/[^/]*/i.exec(path);
    if (authority) path = path.slice(authority[0].length);
    const extension = /\.([^.\/]+)$/.exec(path)?.[1];
    return extension !== undefined && audioFormat.test(extension);
  }

  async load(request: AssetLoadRequest, context: LoadContext): Promise<AudioAsset> {
    context.throwIfAborted(request.url);

    const url = context.resolve(request.url);
    const signal = context.signalFor(request.signal);
    const policy = mergeAssetRequestOptions(context.requestOptionsFor(url), request);
    // Progress belongs to the requesting owner: nothing is reported once its
    // signal has aborted, even if transport bytes are still draining.
    const bytes = await fetchBytes(url, signal, request.onProgress
      ? ({ loaded, total }) => { if (!signal?.aborted) request.onProgress!({ url, phase: "buffer", loadedBytes: loaded, ...(total !== undefined ? { totalBytes: total } : {}) }); }
      : undefined, { ...policy, maxBytes: policy.maxBytes ?? 64 * 1024 * 1024 });
    throwIfAborted(signal);
    // decodeAudioData itself is not abortable. Reject promptly and drop any late
    // result instead of transferring ownership to a cancelled subscriber.
    const byteLength = bytes.byteLength;
    let buffer: AudioBuffer;
    try {
      const decoding = Promise.resolve().then(() => this.audioContext.decodeAudioData(bytes));
      buffer = await abortableDecode(decoding, signal);
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? new DOMException("Audio load aborted", "AbortError");
      throw redactedDecodeError(error, url);
    }
    throwIfAborted(signal);
    request.onProgress?.({ url, phase: "complete", loadedBytes: byteLength, totalBytes: byteLength });
    return { url, buffer };
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason ?? new DOMException("Audio load aborted", "AbortError");
}

/** Decoder diagnostics never carry signed query strings, credentials or inline data. */
function redactedDecodeError(error: unknown, url: string): Error {
  let detail = "[error details unavailable]";
  let name = "Error";
  try { if (error instanceof Error) { detail = String(error.message); name = String(error.name); } else if (error !== undefined) detail = String(error); }
  catch { /* A hostile cause cannot mask the decode failure. */ }
  const cause = new Error(redactAssetMessage(detail, url));
  cause.name = redactAssetMessage(name, url).slice(0, 128);
  return new Error(`Audio decode failed for ${redactAssetUrl(url)}`, { cause });
}

function abortableDecode<T>(decoding: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return decoding;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException("Audio load aborted", "AbortError"));
    if (signal.aborted) { decoding.catch(() => {}); abort(); return; }
    signal.addEventListener("abort", abort, { once: true });
    decoding.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
