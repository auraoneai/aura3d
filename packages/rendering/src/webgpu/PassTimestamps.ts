/** Ordered GPU intervals, in native pass encoding order, for one inspection frame. */
export interface NativePassTiming {
  readonly kind: "render" | "compute";
  readonly label: string;
  readonly durationMs: number | null;
  readonly reason?: string;
}

export interface NativePassSnapshot {
  readonly generation: number;
  readonly frame: number;
  readonly passes: readonly NativePassTiming[];
  readonly dropped: number;
  readonly reason?: string;
}

export interface NativePassCapture {
  end(): void;
  snapshot(): NativePassSnapshot;
}

interface Resource { destroy(): void }
interface Readback extends Resource {
  mapAsync(mode: number): Promise<void>;
  getMappedRange(): ArrayBuffer;
  unmap(): void;
}
interface NativeDevice {
  createQuerySet(options: { type: "timestamp"; count: number }): Resource;
  createBuffer(options: { size: number; usage: number }): Readback;
  createCommandEncoder(): {
    resolveQuerySet(set: Resource, start: number, count: number, buffer: Resource, offset: number): void;
    copyBufferToBuffer(source: Resource, offset: number, destination: Resource, destOffset: number, size: number): void;
    finish(): unknown;
  };
  queue: { submit(commands: unknown[]): void };
}

type Slot = { queries: Resource; resolve: Resource; read: Readback; capture?: Capture };
type Kind = NativePassTiming["kind"];
interface Capture extends NativePassCapture {
  record(kind: Kind, descriptor: object, fallback: string): object;
  discard(reason: string): void;
}
const active = new WeakMap<object, Capture>();

/** Only the registered native device's active frame can add query writes.
 * Preserve descriptors (and external profiler ownership) outside that frame. */
export function timedPass<const T extends object>(device: object, kind: Kind, descriptor: T, fallback: string): T {
  const capture = active.get(device);
  return capture ? capture.record(kind, descriptor, fallback) as T : descriptor;
}

/** Some reduced native interfaces omit the optional compute descriptor. */
export function beginTimedCompute<T>(device: object, encoder: { beginComputePass(descriptor?: object): T }, label: string): T {
  return active.has(device) ? encoder.beginComputePass(timedPass(device, "compute", { label }, label)) : encoder.beginComputePass();
}

const MAX_PASSES = 1024; // WebGPU permits up to 2048 timestamp queries in one set.
function release(resource?: Resource): void {
  try { resource?.destroy(); } catch { /* A lost device may already have reclaimed it. */ }
}

/** One query pair per pass and one asynchronous readback per inspected frame.
 * Scoped marker timings remain separate, including copies and inter-pass gaps. */
export function createPassRing(native: object, generation: number, capacity: number) {
  const device = native as NativeDevice;
  const slots: Slot[] = [];
  let disposed = false;
  let current: Capture | undefined;

  function acquire(): Slot | undefined {
    const available = slots.find(slot => !slot.capture);
    if (available) return available;
    if (slots.length >= capacity) return;
    const size = MAX_PASSES * 16;
    let queries, resolve;
    try {
      queries = device.createQuerySet({ type: "timestamp", count: MAX_PASSES * 2 });
      resolve = device.createBuffer({ size, usage: 0x204 });
      const read = device.createBuffer({ size, usage: 0x09 });
      const slot = { queries, resolve, read };
      slots.push(slot);
      return slot;
    } catch {
      release(queries);
      release(resolve);
      return;
    }
  }

  function begin(frame: number): NativePassCapture {
    const passes: NativePassTiming[] = [];
    const indices: number[] = [];
    let dropped = 0;
    let ended = false;
    let slot: Slot | undefined;
    let reason = disposed ? "GPU timestamp device retired" : active.has(device) ? "Overlapping device frames" : undefined;
    const detach = () => {
      if (active.get(device) === capture) active.delete(device);
      if (current === capture) current = undefined;
      ended = true;
    };
    const capture: Capture = {
      record(kind, descriptor, fallback) {
        if (passes.length >= MAX_PASSES) {
          dropped++;
          reason ??= "Native pass timestamp capacity exceeded";
          return descriptor;
        }
        const { label = fallback, timestampWrites } = descriptor as { label?: string; timestampWrites?: unknown };
        if (timestampWrites) {
          passes.push({ kind, label, durationMs: null, reason: "Timestamp writes owned by another profiler" });
          return descriptor;
        }
        if (!slot && !reason) slot = acquire();
        if (!slot) {
          reason ??= "Native pass timestamp ring unavailable";
          passes.push({ kind, label, durationMs: null, reason });
          return descriptor;
        }
        slot.capture = capture;
        const offset = indices.length * 2;
        indices.push(passes.length);
        passes.push({ kind, label, durationMs: null, reason: "GPU timestamp pending" });
        return { ...descriptor, timestampWrites: { querySet: slot.queries,
          beginningOfPassWriteIndex: offset, endOfPassWriteIndex: offset + 1 } };
      },
      snapshot: () => ({ generation, frame, passes: passes.map(pass => ({ ...pass })), dropped, ...(reason ? { reason } : {}) }),
      discard(message) {
        detach();
        reason = message;
        for (const index of indices) passes[index] = { ...passes[index]!, durationMs: null, reason };
        if (slot?.capture === capture) delete slot.capture;
      },
      end() {
        if (ended) return;
        detach();
        if (!slot) return;
        const pending = slot;
        try {
          const encoder = device.createCommandEncoder();
          const count = indices.length * 2;
          encoder.resolveQuerySet(pending.queries, 0, count, pending.resolve, 0);
          encoder.copyBufferToBuffer(pending.resolve, 0, pending.read, 0, count * 8);
          device.queue.submit([encoder.finish()]);
          void pending.read.mapAsync(1).then(() => {
            if (pending.capture !== capture) return;
            try {
              const values = new BigUint64Array(pending.read.getMappedRange());
              for (const [pair, index] of indices.entries()) {
                const { kind, label } = passes[index]!;
                const start = values[pair * 2], end = values[pair * 2 + 1];
                passes[index] = start !== undefined && end !== undefined && end > 0n && end >= start
                  ? { kind, label, durationMs: Number(end - start) / 1e6 }
                  : { kind, label, durationMs: null, reason: "Invalid or unwritten pass timestamps" };
              }
            } finally { pending.read.unmap(); }
            delete pending.capture;
          }).catch(() => {
            if (pending.capture === capture) capture.discard("Native pass timestamp readback failed");
          });
        } catch { capture.discard("Native pass timestamp resolve failed"); }
      }
    };
    if (!reason) {
      current = capture;
      active.set(device, capture);
    }
    return capture;
  }

  return { begin, dispose() {
    disposed = true;
    current?.discard("GPU timestamp device retired");
    for (const slot of slots) {
      slot.capture?.discard("GPU timestamp device retired");
      release(slot.queries);
      release(slot.resolve);
      release(slot.read);
    }
    slots.length = 0;
  } };
}
