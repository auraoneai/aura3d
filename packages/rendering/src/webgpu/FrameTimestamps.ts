import { createPassRing } from "./PassTimestamps";
import type { RendererGpuScopedResult, RendererGpuScopedTimingBackend, RendererGpuTimingToken } from "../RendererTiming";

interface Resource { destroy(): void }
interface Readback extends Resource {
  mapAsync(mode: number): Promise<void>;
  getMappedRange(): ArrayBuffer;
  unmap(): void;
}
interface TimestampDevice {
  features?: { has(feature: string): boolean };
  queue: { submit(commands: unknown[]): void };
  createQuerySet(options: { type: "timestamp"; count: number }): Resource;
  createBuffer(options: { size: number; usage: number }): Readback;
  createCommandEncoder(): {
    beginComputePass(descriptor: { label: string; timestampWrites: {
      querySet: Resource; beginningOfPassWriteIndex?: number; endOfPassWriteIndex?: number
    } }): { end(): void };
    resolveQuerySet(set: Resource, start: number, count: number, buffer: Resource, offset: number): void;
    copyBufferToBuffer(source: Resource, offset: number, destination: Resource, destOffset: number, size: number): void;
    finish(): unknown;
  };
}
interface Slot {
  queries: Resource;
  resolve: Resource;
  read: Readback;
  token?: RendererGpuTimingToken;
  mapping: boolean;
}

const timings = new WeakMap<object, RendererGpuScopedTimingBackend>();
export function registeredFrameTimer(owner: object): RendererGpuScopedTimingBackend | undefined {
  return timings.get(owner);
}
export function retireFrameTimer(owner: object): void {
  timings.get(owner)?.dispose?.();
  timings.delete(owner);
}

function release(resource?: Resource): void {
  try { resource?.destroy(); } catch { /* A lost device may already have destroyed this allocation. */ }
}

/**
 * Register only on devices created with timestamp-query. Each scope brackets
 * all submitted work (render, compute and copies) using empty compute passes.
 * The query pair and mapped buffer stay exclusive until mapAsync settles.
 * No waiting for the queue and no use of CPU time as a GPU measurement.
 */
export function registerFrameTimer(owner: object, native: object, generation: number, capacity = 32): void {
  retireFrameTimer(owner);
  const device = native as TimestampDevice;
  if (!device.features?.has("timestamp-query") || typeof device.createQuerySet !== "function") return;
  const passRing = createPassRing(device, generation, Math.min(capacity, 8));
  const slots: Slot[] = [];
  const settled: RendererGpuScopedResult[] = [];
  let disposed = false;
  let sequence = 0;
  let frame = 0;

  function acquire(): Slot {
    const free = slots.find(slot => !slot.token);
    if (free) return free;
    if (slots.length >= capacity) throw new Error("WebGPU timestamp ring exhausted");
    const queries = device.createQuerySet({ type: "timestamp", count: 2 });
    let resolve;
    try {
      // QUERY_RESOLVE | COPY_SRC, then COPY_DST | MAP_READ. Offset zero is 256-byte aligned.
      resolve = device.createBuffer({ size: 16, usage: 0x204 });
      const read = device.createBuffer({ size: 16, usage: 0x09 });
      const slot = { queries, resolve, read, mapping: false };
      slots.push(slot);
      return slot;
    } catch (error) {
      release(queries);
      release(resolve);
      throw error;
    }
  }

  function settle(slot: Slot, token: RendererGpuTimingToken, durationMs: number | null, reason?: string): void {
    if (slot.token !== token) return;
    delete slot.token;
    slot.mapping = false;
    settled.push({ token, label: token.label, durationMs, ...(durationMs === null ? { reason: reason ?? "Invalid GPU timestamp interval" } : {}) });
  }
  function marker(slot: Slot, token: RendererGpuTimingToken, start: boolean): void {
    const encoder = device.createCommandEncoder();
    encoder.beginComputePass({ label: token.label, timestampWrites: {
      querySet: slot.queries, ...(start ? { endOfPassWriteIndex: 0 } : { beginningOfPassWriteIndex: 1 })
    } }).end();
    if (!start) {
      encoder.resolveQuerySet(slot.queries, 0, 2, slot.resolve, 0);
      encoder.copyBufferToBuffer(slot.resolve, 0, slot.read, 0, 16);
    }
    device.queue.submit([encoder.finish()]);
  }
  function beginScope(label: string): RendererGpuTimingToken {
    if (disposed) throw new Error("WebGPU timestamp ring retired");
    const slot = acquire();
    if (label === "frame") frame++;
    const token = Object.freeze({ label, generation, frame, sequence: ++sequence });
    slot.token = token;
    try { marker(slot, token, true); }
    catch (error) { delete slot.token; throw error; }
    return token;
  }
  function endScope(token: RendererGpuTimingToken): void {
    const slot = slots.find(entry => entry.token === token);
    if (!slot || slot.mapping) throw new Error("Unmatched WebGPU timestamp scope");
    slot.mapping = true;
    try {
      marker(slot, token, false);
      void slot.read.mapAsync(1).then(() => {
        if (slot.token !== token) return;
        let duration: number | null = null;
        try {
          const pair = new BigUint64Array(slot.read.getMappedRange());
          if (pair.length === 2 && pair[1]! >= pair[0]!) duration = Number(pair[1]! - pair[0]!) / 1e6;
        } catch { /* Invalid mapping is a discarded sample. */ }
        try { slot.read.unmap(); } catch { duration = null; }
        settle(slot, token, duration);
      }, () => settle(slot, token, null, "GPU timestamp readback rejected"));
    } catch { settle(slot, token, null, "GPU timestamp resolve failed"); }
  }
  const poll = (): RendererGpuScopedResult[] => settled.splice(0);
  const backend: RendererGpuScopedTimingBackend = {
    get supported() { return !disposed; },
    beginPassFrame: passRing.begin,
    beginScope, endScope, poll, pollWithoutAging: poll, begin: beginScope,
    end(token) { endScope(token); return undefined; },
    collectAvailable: () => poll().flatMap(result => result.durationMs === null ? [] : [{ ...result, durationMs: result.durationMs }]),
    dispose() {
      if (disposed) return;
      disposed = true;
      passRing.dispose();
      for (const slot of slots) {
        if (slot.token) settle(slot, slot.token, null, "GPU timestamp device retired");
        release(slot.queries);
        release(slot.resolve);
        release(slot.read);
      }
      slots.length = 0;
    }
  };
  timings.set(owner, backend);
}
