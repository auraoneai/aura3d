import { describe, expect, it } from "vitest";
import { createWebGL2GpuTimingBackend, type RendererGpuScopedTimingBackend } from "../../../packages/rendering/src/RendererTiming";

/**
 * A fake WebGL2 context that behaves like a browser across a context loss: every query and the timer
 * extension object belong to one context generation, and naming an old one after a restore is an error.
 * The fake counts those errors, which is what Chrome reports as INVALID_ENUM / INVALID_OPERATION.
 */
class LossAwareGl {
  readonly QUERY_RESULT = 0x8866;
  readonly QUERY_RESULT_AVAILABLE = 0x8867;
  private contextGeneration = 0;
  private lost = false;
  private enabledGeneration = -1;
  private readonly queryGeneration = new Map<object, number>();
  /** GL errors a real browser would log: stale objects, or calls on a lost context. */
  readonly errors: string[] = [];
  extensionRequests = 0;
  timestampBits = 64;

  generation = (): number => this.contextGeneration;
  lose(): void { this.lost = true; this.contextGeneration += 1; }
  restore(): void { this.lost = false; }
  isContextLost(): boolean { return this.lost; }

  private check(call: string, query?: object | null): boolean {
    if (this.lost) { this.errors.push(`${call}: context lost`); return false; }
    if (query && this.queryGeneration.get(query) !== this.contextGeneration) {
      this.errors.push(`${call}: object does not belong to this context`);
      return false;
    }
    return true;
  }

  getExtension(name: string): unknown {
    if (name !== "EXT_disjoint_timer_query_webgl2" || this.lost) return null;
    this.extensionRequests += 1;
    const generation = this.enabledGeneration = this.contextGeneration;
    return {
      TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: 0x8fbb, TIMESTAMP_EXT: 0x8e28, QUERY_COUNTER_BITS_EXT: 0x8864,
      queryCounterEXT: (query: object): void => {
        if (generation !== this.contextGeneration) { this.errors.push("queryCounterEXT: extension belongs to a lost context"); return; }
        this.check("queryCounterEXT", query);
      }
    };
  }
  getQuery(): number { return this.timestampBits; }
  createQuery(): object | null {
    if (this.lost) return null;
    const query = {};
    this.queryGeneration.set(query, this.contextGeneration);
    return query;
  }
  deleteQuery(query: object): void { if (this.check("deleteQuery", query)) this.queryGeneration.delete(query); }
  beginQuery(_target: number, query: object): void { this.check("beginQuery", query); }
  endQuery(): void { this.check("endQuery"); }
  getParameter(name: number): boolean {
    if (name === 0x8fbb && this.enabledGeneration !== this.contextGeneration) {
      this.errors.push("getParameter: invalid parameter name, EXT_disjoint_timer_query_webgl2 not enabled");
    }
    return false;
  }
  getQueryParameter(query: object, name: number): number | boolean {
    if (!this.check("getQueryParameter", query)) return false;
    return name === this.QUERY_RESULT_AVAILABLE ? true : 2_000_000;
  }
  liveQueries(): number { return [...this.queryGeneration.values()].filter((generation) => generation === this.contextGeneration).length; }
}

function backendFor(gl: LossAwareGl, withGeneration = true): RendererGpuScopedTimingBackend {
  return createWebGL2GpuTimingBackend(gl as unknown as WebGL2RenderingContext,
    withGeneration ? { contextGeneration: gl.generation } : {}) as RendererGpuScopedTimingBackend;
}

describe("WebGL2 GPU timing across a context loss", () => {
  it("issues no GL error when it polls after a loss and restore, and discards the old scopes", () => {
    const gl = new LossAwareGl();
    const backend = backendFor(gl);
    const before = backend.beginScope("frame");
    backend.endScope(before);
    gl.lose();
    gl.restore();
    const results = backend.poll();
    expect(gl.errors).toEqual([]);
    expect(results).toEqual([{ token: before, label: "frame", durationMs: null }]);
  });

  it("enables the extension again on the restored context and measures new scopes", () => {
    const gl = new LossAwareGl();
    const backend = backendFor(gl);
    expect(gl.extensionRequests).toBe(1);
    gl.lose();
    gl.restore();
    const scope = backend.beginScope("frame");
    backend.endScope(scope);
    expect(gl.extensionRequests).toBe(2);
    expect(backend.poll()).toEqual([{ token: scope, label: "frame", durationMs: 0 }]);
    expect(gl.errors).toEqual([]);
    expect(gl.liveQueries()).toBe(0);
  });

  it("makes no GL call while the context is still lost", () => {
    const gl = new LossAwareGl();
    const backend = backendFor(gl);
    gl.lose();
    const scope = backend.beginScope("frame");
    backend.endScope(scope);
    const frame = backend.begin("whole-frame");
    expect(backend.end(frame, 1)).toBeUndefined();
    expect(backend.poll()).toEqual([{ token: scope, label: "frame", durationMs: null }]);
    expect(backend.collectAvailable?.()).toEqual([]);
    expect(gl.errors).toEqual([]);
  });

  it("settles a scope that was open across the loss without naming its dead queries", () => {
    const gl = new LossAwareGl();
    const backend = backendFor(gl);
    const open = backend.beginScope("frame");
    gl.lose();
    gl.restore();
    backend.endScope(open);
    expect(backend.poll()).toEqual([{ token: open, label: "frame", durationMs: null }]);
    expect(gl.errors).toEqual([]);
  });

  it("handles a whole-frame elapsed query that was open across the loss", () => {
    const gl = new LossAwareGl();
    gl.timestampBits = 0;
    const backend = backendFor(gl);
    const frame = backend.begin("whole-frame");
    gl.lose();
    gl.restore();
    expect(backend.end(frame, 1)).toBeUndefined();
    expect(backend.drainDiscarded?.()).toEqual([frame]);
    // The elapsed slot is free again on the restored context.
    const next = backend.begin("whole-frame");
    backend.end(next, 1);
    expect(backend.collectAvailable?.()).toEqual([{ label: "whole-frame", durationMs: 2, token: next }]);
    expect(gl.errors).toEqual([]);
  });

  it("disposes after a loss without deleting queries of the lost context", () => {
    const gl = new LossAwareGl();
    const backend = backendFor(gl);
    backend.endScope(backend.beginScope("frame"));
    const open = backend.beginScope("open");
    gl.lose();
    gl.restore();
    backend.dispose?.();
    expect(gl.errors).toEqual([]);
    expect(backend.poll().map((result) => result.durationMs)).toEqual([null, null]);
    expect(open.label).toBe("open");
  });

  it("without a generation source, still stays silent while isContextLost() is true", () => {
    const gl = new LossAwareGl();
    const backend = backendFor(gl, false);
    backend.endScope(backend.beginScope("frame"));
    gl.lose();
    expect(backend.poll().map((result) => result.durationMs)).toEqual([null]);
    gl.restore();
    backend.endScope(backend.beginScope("frame"));
    expect(backend.poll().map((result) => result.durationMs)).toEqual([0]);
    expect(gl.errors).toEqual([]);
  });
});
