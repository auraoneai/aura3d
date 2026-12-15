import { decodeDracoGeometry, type DracoGeometry, type GLTFDracoDecoderModule } from "./GLTFCompressionDecoders.js";
import { fetchBytes } from "./LoaderFetch.js";
import type { AssetRequestOptions } from "./AssetLoader.js";
import { withDecoderTimeout } from "./decoderLoad.js";
import { normalizeDecoderBasePath } from "./KTX2TranscodeWorker.js";
import { deploymentManifest } from "./DecoderManifest.js";
import { loadStandaloneDraco } from "./StandaloneDracoModule.js";

export interface DracoDecodeOptions {
  readonly attributeIds?: Readonly<Record<string, number>>;
  readonly signal?: AbortSignal;
  /** Use an already initialized, caller-owned decoder on this thread. */
  readonly module?: GLTFDracoDecoderModule;
  /** Browser decoder root containing draco/standalone.mjs and standalone.wasm. */
  readonly basePath?: string;
  /** Override worker construction for hosted bundles or disable offload. */
  readonly worker?: false | (() => Worker);
}

export interface DracoLoadOptions extends DracoDecodeOptions {
  readonly request?: AssetRequestOptions;
  readonly onProgress?: Parameters<typeof fetchBytes>[2];
}

const MAX_INPUT_BYTES = 64 * 1024 * 1024;
const MAX_ACTIVE = 4;
let active = 0;

async function decode(source: Uint8Array | ArrayBuffer, options: DracoDecodeOptions = {}): Promise<DracoGeometry> {
  const { signal, attributeIds } = options;
  signal?.throwIfAborted();
  if (!source.byteLength || source.byteLength > MAX_INPUT_BYTES) throw new RangeError("Draco input must contain 1 to 67108864 bytes");
  if (attributeIds && (!Object.keys(attributeIds).length || Object.values(attributeIds).some(id => !Number.isSafeInteger(id) || id < 0 || id > 0xffffffff))) {
    throw new Error("Invalid Draco attributeIds");
  }
  const basePath = normalizeDecoderBasePath(options.basePath ?? deploymentManifest()?.basePath ?? "./aura-decoders/");
  if (active >= MAX_ACTIVE) throw new Error("Draco decoder is busy (four concurrent jobs)");
  active++;
  const lifetime = new AbortController();
  let worker: Worker | undefined;
  let abort: (() => void) | undefined;
  try {
    const bytes = source instanceof Uint8Array ? source : new Uint8Array(source);
    const job = new Promise<DracoGeometry>((resolve, reject) => {
      abort = () => { lifetime.abort(signal?.reason); reject(lifetime.signal.reason); };
      signal?.addEventListener("abort", abort, { once: true });
      if (!options.module && options.worker !== false && (options.worker || typeof Worker !== "undefined")) {
        worker = options.worker ? options.worker() : new Worker(new URL("./workers/draco.worker.js", import.meta.url), { type: "module" });
        worker.onmessage = ({ data }) => {
          if (!data || typeof data !== "object") {
            reject(new Error("Draco worker returned malformed message"));
            return;
          }
          const payload = data as { readonly error?: unknown; readonly geometry?: DracoGeometry };
          if (payload.error) {
            reject(new Error(typeof payload.error === "string" ? payload.error : "Draco decode failed"));
            return;
          }
          if (!payload.geometry || typeof payload.geometry !== "object") {
            reject(new Error("Draco worker returned missing geometry"));
            return;
          }
          resolve(payload.geometry);
        };
        worker.onerror = worker.onmessageerror = () => reject(new Error("Draco worker failed"));
        const copy = Uint8Array.from(bytes);
        worker.postMessage({ bytes: copy, attributeIds, basePath }, [copy.buffer]);
        return;
      }
      void Promise.resolve(options.module ?? loadStandaloneDraco(basePath, lifetime.signal)).then((module) => {
        lifetime.signal.throwIfAborted();
        return decodeDracoGeometry(module, bytes, undefined, attributeIds);
      }).then(resolve, reject);
    });
    return await withDecoderTimeout(job, "Draco decode");
  } finally {
    if (abort) signal?.removeEventListener("abort", abort);
    lifetime.abort();
    active--;
    worker?.terminate();
  }
}

/** Standalone DRC loader. A worker owns one job and terminates on completion or abort. */
export const draco = {
  decode,
  async load(url: string, options: DracoLoadOptions = {}): Promise<DracoGeometry> {
    options.signal?.throwIfAborted();
    const bytes = await fetchBytes(url, options.signal, options.onProgress, {
      ...options.request, maxBytes: Math.min(MAX_INPUT_BYTES, options.request?.maxBytes ?? MAX_INPUT_BYTES)
    });
    return decode(bytes, options);
  },
  diagnostics: () => ({ active, maxActive: MAX_ACTIVE })
};
