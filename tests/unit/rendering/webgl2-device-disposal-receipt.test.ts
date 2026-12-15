import { afterEach, describe, expect, it, vi } from "vitest";
import { WebGL2Device } from "../../../packages/rendering/src/WebGL2Device";
import { webgl2DeviceHost } from "../../../packages/rendering/src/webgl2/Counters";
import { frameStatsForDevice, gpuTimingBackendForDevice } from "../../../packages/rendering/src/quality/DeviceProbe";

type FenceStatus = "signaled" | "timeout" | "failed";

/** A fake WebGL2 context whose fence creation and fence status the test controls. */
function makeDevice(timers = false) {
  const queries = new Set<object>();
  const deleteQuery = vi.fn((handle: object) => queries.delete(handle));
  const constants = new Map<string, number>([["NO_ERROR", 0]]);
  const constant = (name: string): number => {
    if (!constants.has(name)) constants.set(name, 0x1000 + constants.size);
    return constants.get(name)!;
  };
  const deleted: object[] = [];
  const listeners = new Map<string, Set<EventListener>>();
  const fence: { create: "ok" | "null" | "throw"; status: FenceStatus; created: number } = { create: "ok", status: "signaled", created: 0 };
  let lost = false;
  const methods: Record<string, unknown> = {
    getError: () => 0,
    getParameter: () => 16,
    getExtension: (name: string) => timers && name === "EXT_disjoint_timer_query_webgl2" ? { TIME_ELAPSED_EXT: 1 } : null,
    createQuery: () => {
      const handle = {};
      queries.add(handle);
      return handle;
    },
    deleteQuery,
    isContextLost: () => lost,
    createBuffer: () => ({}),
    createFramebuffer: () => ({}),
    createRenderbuffer: () => ({}),
    createVertexArray: () => ({}),
    createTexture: () => ({}),
    checkFramebufferStatus: () => constant("FRAMEBUFFER_COMPLETE"),
    deleteTexture: (handle: object) => { deleted.push(handle); },
    fenceSync: () => {
      if (fence.create === "throw") throw new Error("fenceSync is unavailable");
      if (fence.create === "null") return null;
      fence.created += 1;
      return {};
    },
    clientWaitSync: () => constant(fence.status === "signaled" ? "ALREADY_SIGNALED" : fence.status === "timeout" ? "TIMEOUT_EXPIRED" : "WAIT_FAILED")
  };
  const gl = new Proxy({}, {
    get(_target, property) {
      const name = String(property);
      if (name in methods) return methods[name];
      if (/^[A-Z0-9_]+$/.test(name)) return constant(name);
      return () => undefined;
    }
  }) as WebGL2RenderingContext;
  const canvas = {
    getContext: () => gl,
    addEventListener: (name: string, listener: EventListener) => {
      let group = listeners.get(name);
      if (!group) listeners.set(name, group = new Set());
      group.add(listener);
    },
    removeEventListener: (name: string, listener: EventListener) => listeners.get(name)?.delete(listener)
  } as unknown as HTMLCanvasElement;
  const device = WebGL2Device.create({ canvas });
  const host = webgl2DeviceHost(device)!;
  return {
    device, registry: host.textureRegistry, deleted, fence, queries, deleteQuery,
    lose: () => {
      lost = true;
      for (const listener of [...(listeners.get("webglcontextlost") ?? [])]) listener({ preventDefault() {} } as Event);
    }
  };
}

/** Whether `promise` has resolved once the microtask queue is empty. No timer is advanced. */
async function resolvedWithoutTimers(promise: Promise<void>): Promise<boolean> {
  let resolved = false;
  void promise.then(() => { resolved = true; });
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
  return resolved;
}

afterEach(() => { vi.useRealTimers(); });

describe("WebGL2Device.whenDisposed", () => {
  it("releases outstanding frame queries on device disposal, including an open query", async () => {
    const ctx = makeDevice(true);
    const timing = gpuTimingBackendForDevice(ctx.device)!;
    timing.end(timing.begin("pending"), 1);
    timing.begin("open");
    expect(ctx.queries.size).toBe(2);
    ctx.device.dispose();
    await ctx.device.whenDisposed();
    ctx.device.dispose();
    expect(ctx.queries.size).toBe(0);
    expect(ctx.deleteQuery).toHaveBeenCalledTimes(2);
    expect(gpuTimingBackendForDevice(ctx.device)).toBeNull();
  });

  it("retires pending inspection segments without disturbing a second device", () => {
    const first = makeDevice(true);
    const second = makeDevice(true);
    for (const { device, queries } of [first, second]) {
      const stats = frameStatsForDevice(device);
      const token = stats.beginSegment("frame")!;
      stats.endSegment(token, () => {});
      expect(queries.size).toBe(1);
    }
    first.device.dispose();
    expect(first.queries.size).toBe(0);
    expect(second.queries.size).toBe(1);
    second.device.dispose();
    expect(second.queries.size).toBe(0);
  });

  it("rejects before disposal has started", async () => {
    const ctx = makeDevice();
    try {
      await expect(ctx.device.whenDisposed()).rejects.toMatchObject({ code: "DISPOSAL_NOT_STARTED" });
    } finally {
      ctx.device.dispose();
    }
  });

  it("resolves at once when the disposed device has no texture retirement in flight", async () => {
    const ctx = makeDevice();
    ctx.device.dispose();
    expect(await resolvedWithoutTimers(ctx.device.whenDisposed())).toBe(true);
  });

  it("waits for the fence, then resolves once the native textures are deleted", async () => {
    vi.useFakeTimers();
    const ctx = makeDevice();
    const texture = {} as WebGLTexture, release = vi.fn();
    ctx.fence.status = "timeout";
    void ctx.registry.retireNativeTexturesAfterStack([texture], release);
    ctx.device.dispose();
    const receipt = ctx.device.whenDisposed();
    // The fence start is still queued behind the current stack: that already counts as in flight.
    expect(await resolvedWithoutTimers(receipt)).toBe(false);
    // TIMEOUT_EXPIRED keeps polling every 8 ms and keeps the receipt open.
    await vi.advanceTimersByTimeAsync(40);
    expect(ctx.deleted).toEqual([]);
    expect(await resolvedWithoutTimers(receipt)).toBe(false);
    ctx.fence.status = "signaled";
    await vi.advanceTimersByTimeAsync(8);
    await receipt;
    expect(ctx.deleted).toEqual([texture]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it.each(["null", "throw"] as const)("resolves without a timer when fence creation fails (%s)", async (create) => {
    vi.useFakeTimers();
    const ctx = makeDevice();
    const texture = {} as WebGLTexture, release = vi.fn();
    ctx.fence.create = create;
    void ctx.registry.retireNativeTexturesAfterStack([texture], release);
    ctx.device.dispose();
    // No fence means nothing can ever signal on a live context: the receipt must not wait for context loss.
    expect(await resolvedWithoutTimers(ctx.device.whenDisposed())).toBe(true);
    expect(ctx.fence.created).toBe(0);
    // The charge is retained, as before: an absent fence is not evidence that the GPU finished.
    expect(ctx.deleted).toEqual([]);
    expect(release).not.toHaveBeenCalled();
    ctx.lose();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("does not wait for a retirement that had already stalled before the call", async () => {
    vi.useFakeTimers();
    const ctx = makeDevice();
    const release = vi.fn();
    ctx.fence.create = "null";
    // Starts synchronously, gets no fence, and is stalled before disposal begins.
    void ctx.registry.retireNativeTextures([{} as WebGLTexture], release);
    ctx.device.dispose();
    expect(await resolvedWithoutTimers(ctx.device.whenDisposed())).toBe(true);
    expect(release).not.toHaveBeenCalled();
  });

  it("treats WAIT_FAILED as a stalled retirement: the receipt resolves and the charge is retained", async () => {
    vi.useFakeTimers();
    const ctx = makeDevice();
    const texture = {} as WebGLTexture, release = vi.fn();
    ctx.fence.status = "failed";
    void ctx.registry.retireNativeTextures([texture], release);
    ctx.device.dispose();
    const receipt = ctx.device.whenDisposed();
    expect(await resolvedWithoutTimers(receipt)).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    await receipt;
    expect(ctx.deleted).toEqual([]);
    expect(release).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("resolves when the release callback throws, leaving the retirement for a later retry", async () => {
    vi.useFakeTimers();
    const ctx = makeDevice();
    const texture = {} as WebGLTexture;
    let fail = true;
    const release = vi.fn(() => { if (fail) throw new Error("budget debit failed"); });
    void ctx.registry.retireNativeTextures([texture], release);
    ctx.device.dispose();
    const receipt = ctx.device.whenDisposed();
    await vi.advanceTimersByTimeAsync(0);
    await receipt;
    // The native name is deleted; only the failed debit stays owned until context loss.
    expect(ctx.deleted).toEqual([texture]);
    expect(release).toHaveBeenCalledTimes(1);
    fail = false;
    ctx.lose();
    expect(release).toHaveBeenCalledTimes(2);
  });

  it("resolves when the context is lost while a fence is still pending", async () => {
    vi.useFakeTimers();
    const ctx = makeDevice();
    const texture = {} as WebGLTexture, release = vi.fn();
    ctx.fence.status = "timeout";
    void ctx.registry.retireNativeTextures([texture], release);
    ctx.device.dispose();
    const receipt = ctx.device.whenDisposed();
    await vi.advanceTimersByTimeAsync(16);
    expect(await resolvedWithoutTimers(receipt)).toBe(false);
    ctx.lose();
    await receipt;
    // A lost context invalidated the names; no GL deletion is issued for them.
    expect(ctx.deleted).toEqual([]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("observes only the retirements in flight at the time of the call", async () => {
    vi.useFakeTimers();
    const ctx = makeDevice();
    const first = {} as WebGLTexture, later = {} as WebGLTexture;
    void ctx.registry.retireNativeTextures([first], () => {});
    ctx.device.dispose();
    const receipt = ctx.device.whenDisposed();
    // A peer on a shared device keeps retiring textures; its fence never signals in this test.
    ctx.fence.status = "timeout";
    void ctx.registry.retireNativeTextures([later], () => {});
    ctx.fence.status = "signaled";
    await vi.advanceTimersByTimeAsync(0);
    await receipt;
    expect(ctx.deleted).toContain(first);
  });
});
