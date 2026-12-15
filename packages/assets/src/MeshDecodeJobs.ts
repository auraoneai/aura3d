import { createAssetDecoderRegistry } from "./AssetDecoderRegistry.js";
import { ImportPipeline } from "./ImportPipeline.js";
import { WorkerAssetJobs, type WorkerAssetJob, type WorkerAssetJobsOptions } from "./WorkerAssetJobs.js";
import { deploymentManifest } from "./DecoderManifest.js";
import { currentBundledDecoderAssets, normalizeDecoderBasePath } from "./KTX2TranscodeWorker.js";
import type { GLTFDracoDecoder, GLTFMeshoptDecoder } from "./GLTFLoader.js";
import { decodeMesh, unpackDraco, type MeshDecodeMessage, type MeshDecodeRequest, type MeshDecodeResults } from "./MeshDecodeProtocol.js";

export type { MeshDecodeRequest, MeshDecodeResults };

export interface MeshDecodeJobsOptions extends WorkerAssetJobsOptions, Pick<MeshDecodeMessage["deployment"], "basePath" | "manifest"> {
  /** Set false to use the serial reference implementation. */
  readonly workerFactory?: false | (() => Worker);
  readonly timeoutMs?: number;
  readonly onDispatch?: (event: { id: string; kind: MeshDecodeRequest["kind"]; workerId?: number; fallback?: string }) => void;
}

/** A worker owns one job, so abort immediately releases synchronous parser and WASM state.
 * Caller buffers (including sibling views inside a GLB) are never detached. */
export class MeshDecodeJobs {
  private readonly jobs: WorkerAssetJobs;
  private readonly deployment: MeshDecodeMessage["deployment"];
  private readonly timeout: number;
  private sequence = 0;
  private workerSequence = 0;

  constructor(private readonly options: MeshDecodeJobsOptions = {}) {
    this.timeout = options.timeoutMs ?? 60_000;
    if (!Number.isSafeInteger(this.timeout) || this.timeout < 1 || this.timeout > 600_000) throw new RangeError("Invalid mesh worker timeout");
    const workerAssets = options.basePath === undefined && !options.manifest ? currentBundledDecoderAssets() : undefined;
    const manifest = options.manifest ?? (options.basePath === undefined && !workerAssets ? deploymentManifest() : undefined);
    const basePath = normalizeDecoderBasePath(options.basePath ?? manifest?.basePath ?? "/aura-decoders/");
    this.deployment = { basePath, manifest, workerAssets };
    this.jobs = new WorkerAssetJobs(new ImportPipeline(), {
      run: <I, O>(job: WorkerAssetJob<I, O>) => this.dispatch(job as WorkerAssetJob<MeshDecodeRequest>) as Promise<O>
    }, options);
  }

  run<T extends MeshDecodeRequest>(request: T, signal?: AbortSignal): Promise<MeshDecodeResults[T["kind"]]> {
    if (request.bytes.byteLength > 64 * 1024 * 1024) return Promise.reject(new RangeError("Mesh input exceeds 64 MiB"));
    return this.jobs.run({ id: `mesh-${++this.sequence}`, input: request, url: "mesh-decode", signal });
  }

  /** Pass these callbacks to GLTFLoader, scoped to one caller's cancellation signal. */
  decoders(signal?: AbortSignal): { dracoDecoder: GLTFDracoDecoder; meshoptDecoder: GLTFMeshoptDecoder } {
    return {
      dracoDecoder: (bytes, descriptor) => this.run({ kind: "draco", bytes, descriptor }, signal),
      meshoptDecoder: (bytes, descriptor) => this.run({ kind: "meshopt", bytes, descriptor }, signal)
    };
  }

  diagnostics() { return this.jobs.diagnostics(); }
  dispose(): Promise<void> { return this.jobs.dispose(); }

  private async dispatch({ id, input, signal }: WorkerAssetJob<MeshDecodeRequest>): Promise<unknown> {
    if (input.kind === "meshopt" && input.descriptor.count * input.descriptor.byteStride > 256 * 1024 * 1024) {
      throw new RangeError("Meshopt output exceeds 256 MiB");
    }
    const message = { id, request: input, deployment: this.deployment };
    const trace = (workerId?: number, fallback?: string) => {
      try { this.options.onDispatch?.({ id, kind: input.kind, workerId, fallback }); } catch { /* observation only */ }
    };
    const local = async (reason: string) => {
      trace(undefined, reason);
      signal?.throwIfAborted();
      if (input.kind === "ply" || input.kind === "stl") return decodeMesh(message, signal);
      const registry = createAssetDecoderRegistry({
        ...this.deployment, workerCount: 1, maxTextureSize: 1,
        capabilities: { astc: false, bptc: false, s3tc: false, s3tcSrgb: false, etc2: false }
      });
      const abort = () => registry.dispose();
      signal?.addEventListener("abort", abort, { once: true });
      try {
        const codecs = await registry.require([input.kind]);
        signal?.throwIfAborted();
        if (input.kind === "draco") return await codecs.draco!(input.bytes, input.descriptor);
        const result = await codecs.meshopt!(input.bytes, input.descriptor);
        return result instanceof Uint8Array ? result : new Uint8Array(result);
      } finally {
        signal?.removeEventListener("abort", abort);
        await registry.disposeAsync();
      }
    };
    const factory = this.options.workerFactory;
    if (factory === false) return local("disabled");
    if (!factory && typeof Worker === "undefined") return local("unavailable");
    let worker: Worker;
    try {
      worker = factory ? factory() : new Worker(new URL("./workers/mesh.worker.js", import.meta.url), { type: "module" });
    } catch { return local("startup"); }
    return new Promise((resolve, reject) => {
      let done = false;
      const cleanup = () => {
        if (done) return false;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        worker.terminate();
        return true;
      };
      const abort = () => { if (cleanup()) reject(signal?.reason); };
      const timer = setTimeout(() => { if (cleanup()) reject(new Error("Mesh worker timed out")); }, this.timeout);
      signal?.addEventListener("abort", abort, { once: true });
      worker.onerror = () => { if (cleanup()) resolve(local("worker-error")); };
      worker.onmessageerror = () => { if (cleanup()) reject(new Error("Invalid mesh worker message")); };
      worker.onmessage = ({ data }) => {
        if (!cleanup()) return;
        try {
          if (data?.id !== id || typeof data.ok !== "boolean") throw new Error("Invalid mesh worker response");
          if (!data.ok && data.missingCodec && input.kind === "meshopt") {
            resolve(local("worker-codec-unavailable"));
            return;
          }
          if (!data.ok) throw new Error(data.error);
          resolve(input.kind === "draco" ? unpackDraco(data.value) : data.value);
        } catch (error) { reject(error); }
      };
      trace(++this.workerSequence);
      if (signal?.aborted) return abort();
      try {
        const bytes = new Uint8Array(input.bytes);
        worker.postMessage({ ...message, request: { ...input, bytes } }, [bytes.buffer]);
      } catch (error) { if (cleanup()) reject(error); }
    });
  }
}
