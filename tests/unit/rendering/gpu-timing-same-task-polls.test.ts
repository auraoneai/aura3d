import { describe, expect, it } from "vitest";
import { createWebGL2GpuTimingBackend, type RendererGpuScopedTimingBackend } from "../../../packages/rendering/src/RendererTiming";

/**
 * A browser makes a timer query's result available only after control returns to the event loop. Frames stepped inside
 * one task (a benchmark loop, `app.step()` in a `for`) used to ask every in-flight query on every frame: 61
 * `getQueryParameter` calls of the 110 GL calls in a steady cube frame on software WebGL2. The backend now asks a query
 * once per synchronous run. This fake behaves like the browser: a query answers only after `settle()`.
 */
class DeferredQueryGl {
  readonly QUERY_RESULT = 0x8866;
  readonly QUERY_RESULT_AVAILABLE = 0x8867;
  availabilityReads = 0;
  resultReads = 0;
  timestampBits = 64;
  private readonly ready = new Set<object>();
  private readonly issued: object[] = [];

  isContextLost(): boolean { return false; }
  getExtension(name: string): unknown {
    if (name !== "EXT_disjoint_timer_query_webgl2") return null;
    return { TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: 0x8fbb, TIMESTAMP_EXT: 0x8e28, QUERY_COUNTER_BITS_EXT: 0x8864, queryCounterEXT: (): void => undefined };
  }
  getQuery(): number { return this.timestampBits; }
  createQuery(): object { const query = {}; this.issued.push(query); return query; }
  deleteQuery(): void { /* no bookkeeping needed */ }
  beginQuery(): void { /* elapsed query opened */ }
  endQuery(): void { /* elapsed query closed */ }
  getParameter(): boolean { return false; }
  getQueryParameter(query: object, name: number): number | boolean {
    if (name === this.QUERY_RESULT_AVAILABLE) { this.availabilityReads += 1; return this.ready.has(query); }
    this.resultReads += 1;
    return 3_000_000;
  }
  /** What the browser does between tasks: every issued query now has a result. */
  settle(): void { for (const query of this.issued) this.ready.add(query); }
}

function backendFor(gl: DeferredQueryGl, availabilityFixedWithinTask: boolean): RendererGpuScopedTimingBackend {
  return createWebGL2GpuTimingBackend(gl as unknown as WebGL2RenderingContext, { availabilityFixedWithinTask }) as RendererGpuScopedTimingBackend;
}
const nextTask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("WebGL2 GPU timing: polls within one synchronous run", () => {
  it("asks each in-flight scope at most once per synchronous run", () => {
    const gl = new DeferredQueryGl();
    const backend = backendFor(gl, true);
    // Eight frames stepped in one task: one scope per frame, polled after each frame.
    for (let frame = 0; frame < 8; frame += 1) {
      backend.endScope(backend.beginScope("frame"));
      expect(backend.poll()).toEqual([]);
    }
    // A scope closed in this run cannot have a result yet, so none was asked.
    expect(gl.availabilityReads).toBe(0);
    expect(gl.resultReads).toBe(0);
  });

  it("without the option every poll asks every pending scope (the previous behaviour, kept for other contexts)", () => {
    const gl = new DeferredQueryGl();
    const backend = backendFor(gl, false);
    for (let frame = 0; frame < 8; frame += 1) {
      backend.endScope(backend.beginScope("frame"));
      backend.poll();
    }
    // 1 + 2 + ... + 8 pending scopes, each answered "not available" after its first (start) query.
    expect(gl.availabilityReads).toBeGreaterThanOrEqual(36);
  });

  it("delivers the results in the next task, once each", async () => {
    const gl = new DeferredQueryGl();
    const backend = backendFor(gl, true);
    const first = backend.beginScope("frame");
    backend.endScope(first);
    const second = backend.beginScope("frame");
    backend.endScope(second);
    expect(backend.poll()).toEqual([]);
    gl.settle();
    // Still the same synchronous run: the answer cannot have changed, so it is not asked for.
    expect(backend.poll()).toEqual([]);
    expect(gl.availabilityReads).toBe(0);
    await nextTask();
    const results = backend.poll();
    expect(results.map((result) => result.token)).toEqual([first, second]);
    expect(results.every((result) => result.durationMs === 0)).toBe(true);
    // Two timestamp queries per scope, each asked for availability once and read once.
    expect(gl.availabilityReads).toBe(4);
    expect(gl.resultReads).toBe(4);
    expect(backend.poll()).toEqual([]);
  });

  it("a scope found pending in a later task is asked once in that task, then left alone until the next", async () => {
    const gl = new DeferredQueryGl();
    const backend = backendFor(gl, true);
    backend.endScope(backend.beginScope("frame"));
    await nextTask();
    expect(backend.poll()).toEqual([]);
    // One scope is a start and an end timestamp query; both are asked, once.
    expect(gl.availabilityReads).toBe(2);
    expect(backend.poll()).toEqual([]);
    expect(backend.poll()).toEqual([]);
    expect(gl.availabilityReads).toBe(2);
    await nextTask();
    backend.poll();
    expect(gl.availabilityReads).toBe(4);
  });

  it("a query that never answers is still discarded after the generation limit", async () => {
    const gl = new DeferredQueryGl();
    const backend = backendFor(gl, true);
    const scope = backend.beginScope("frame");
    backend.endScope(scope);
    let discarded: readonly { token: unknown; durationMs: number | null }[] = [];
    for (let poll = 0; poll < 12 && discarded.length === 0; poll += 1) discarded = backend.poll();
    expect(discarded).toEqual([{ token: scope, label: "frame", durationMs: null }]);
  });

  it("whole-frame elapsed queries follow the same rule", async () => {
    const gl = new DeferredQueryGl();
    const backend = backendFor(gl, true);
    const token = backend.begin("whole-frame");
    backend.end(token, 1);
    expect(backend.collectAvailable!()).toEqual([]);
    expect(gl.availabilityReads).toBe(0);
    gl.settle();
    await nextTask();
    expect(backend.collectAvailable!()).toEqual([{ label: "whole-frame", durationMs: 3, token }]);
    expect(gl.availabilityReads).toBe(1);
  });
});
