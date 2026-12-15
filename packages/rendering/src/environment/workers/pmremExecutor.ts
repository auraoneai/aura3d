import { filterRadiance, type FilterRequest, type FilteredRadiance } from "./pmremFilter.js";

/** One idle worker per generator. A running worker belongs to its job and can be terminated on cancellation. */
export class PmremExecutor {
  private idle?: Worker;
  workerFilters = 0;
  private unavailable = false;
  private readonly jobs = new Set<AbortController>();

  dispose(): void {
    for (const job of this.jobs) job.abort();
    this.idle?.terminate();
    this.idle = undefined;
  }

  async run(request: FilterRequest | null, signal: AbortSignal): Promise<FilteredRadiance | null> {
    signal.throwIfAborted();
    let active = this.idle;
    this.idle = undefined;
    if (!active && !this.unavailable && typeof Worker !== "undefined") {
      try {
        active = new Worker(new URL("./pmrem.worker.js", import.meta.url), { type: "module" });
      } catch { this.unavailable = true; }
    }
    if (active) {
      const current = active;
      const result = await new Promise<FilteredRadiance | null | undefined>((resolve, reject) => {
        const clean = () => {
          signal.removeEventListener("abort", abort);
          current.onmessage = current.onerror = current.onmessageerror = null;
        };
        const abort = () => {
          clean();
          current.terminate();
          reject(signal.reason);
        };
        const fallback = () => {
          clean();
          current.terminate();
          this.unavailable = true;
          resolve(undefined);
        };
        signal.addEventListener("abort", abort, { once: true });
        current.onerror = event => { event.preventDefault(); fallback(); };
        current.onmessageerror = fallback;
        current.onmessage = ({ data }: MessageEvent<FilteredRadiance | { error: string } | null>) => {
          clean();
          if (this.idle) current.terminate();
          else this.idle = current;
          if (data && "error" in data) reject(new Error(data.error));
          else {
            if (data) this.workerFilters++;
            resolve(data);
          }
        };
        // Clone inputs. Transferring them would detach caller-owned texture pixels.
        try { current.postMessage(request); } catch { fallback(); }
      });
      if (result !== undefined) return result;
    }
    if (!request) return null;
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    signal.throwIfAborted();
    return filterRadiance(request, signal);
  }

  async task<T>(work: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    const job = new AbortController();
    const abort = () => job.abort(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true });
    this.jobs.add(job);
    try {
      const result = await work(job.signal);
      job.signal.throwIfAborted();
      return result;
    } finally {
      signal?.removeEventListener("abort", abort);
      this.jobs.delete(job);
    }
  }
}
