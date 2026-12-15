import { describe, expect, it } from "vitest";
import { registerFrameTimer, registeredFrameTimer, retireFrameTimer } from "../../../packages/rendering/src/webgpu/FrameTimestamps";
import { frameStatsForDevice } from "../../../packages/rendering/src/quality/DeviceProbe";
import type { RenderDevice } from "../../../packages/rendering/src/RenderDevice";

function fixture(capacity = 3) {
  let clock = 10000000000000000n;
  let live = 0;
  const maps: Array<(ok: boolean) => void> = [];
  function resource() {
    live++;
    return { data: new BigUint64Array(2), destroy() { live--; } };
  }
  type Resource = ReturnType<typeof resource>;
  const device = {
    features: new Set(["timestamp-query"]),
    queue: { submit(cmds: Array<() => void>) { for (const cmd of cmds) cmd(); } },
    createQuerySet: resource,
    createBuffer() {
      const buffer = resource();
      return { ...buffer, getMappedRange: () => buffer.data.buffer, unmap() {},
        mapAsync: () => new Promise<void>((resolve, reject) => maps.push(ok => ok ? resolve() : reject(new Error("lost")))) };
    },
    createCommandEncoder() {
      const cmds: Array<() => void> = [];
      return {
        beginComputePass({timestampWrites: t}: {timestampWrites: {querySet: Resource; beginningOfPassWriteIndex?: number; endOfPassWriteIndex?: number}}) {
          return { end() { cmds.push(() => { t.querySet.data[t.endOfPassWriteIndex ?? t.beginningOfPassWriteIndex!] = clock; }); } };
        },
        resolveQuerySet(q: Resource, _a: number, _b: number, buffer: Resource) { cmds.push(() => buffer.data.set(q.data)); },
        copyBufferToBuffer(src: Resource, _n: number, dst: Resource) { cmds.push(() => dst.data.set(src.data)); },
        finish() { return () => cmds.forEach(cmd => cmd()); }
      };
    }
  };
  const owner = {} as RenderDevice;
  registerFrameTimer(owner, device, 11, capacity);
  return { owner, timer: registeredFrameTimer(owner)!, maps, live: () => live, advance: (ns: bigint) => { clock += ns; } };
}

describe("R187-049 WebGPU timestamp ring", () => {
  it("matches nested render and compute ranges despite out-of-order asynchronous results", async () => {
    const {owner, timer, maps, advance, live} = fixture();
    const frame = timer.beginScope("frame");
    const render = timer.beginScope("render");
    advance(2100000n);
    timer.endScope(render);
    const compute = timer.beginScope("compute");
    advance(350000n);
    timer.endScope(compute);
    timer.endScope(frame);
    expect(timer.poll()).toEqual([]);
    expect(() => timer.beginScope("overflow")).toThrow(/exhausted/);
    maps[2]!(true);
    maps[0]!(true);
    maps[1]!(true);
    await Promise.resolve();
    const [total, a, b] = timer.poll();
    expect(total!.token).toMatchObject({frame:1, generation:11, label:"frame"});
    expect(total!.durationMs).toBeCloseTo(a!.durationMs! + b!.durationMs!, 9);
    expect(a!.durationMs).toBe(2.1);
    expect(b!.durationMs).toBe(0.35);
    expect(timer.beginScope("frame")).toMatchObject({frame:2});
    expect(live()).toBe(9);
    retireFrameTimer(owner);
    expect(live()).toBe(0);
  });

  it("updates the renderer's recorded frame and discards invalid or lost readbacks", async () => {
    const {owner, timer, maps, advance, live} = fixture(1);
    const stats = frameStatsForDevice(owner);
    stats.begin(0);
    advance(1500000n);
    const sample = stats.end();
    expect(sample.gpuMs).toBeNull();
    maps[0]!(true);
    await Promise.resolve();
    stats.pollGpuResults();
    expect(sample.gpuMs).toBe(1.5);
    const a = timer.beginScope("a");
    timer.endScope(a);
    maps[1]!(false);
    await Promise.resolve();
    expect(timer.poll()[0]?.durationMs).toBeNull();
    const b = timer.beginScope("b");
    timer.endScope(b);
    retireFrameTimer(owner);
    maps[2]!(true);
    await Promise.resolve();
    expect(timer.poll()).toEqual([{token:b, label:"b", durationMs:null, reason:"GPU timestamp device retired"}]);
    expect(live()).toBe(0);
    expect(registeredFrameTimer(owner)).toBeUndefined();
  });

  it("retires pending queries when a replacement device lacks timestamp support", async () => {
    const {owner, timer, live, maps} = fixture();
    const previous = frameStatsForDevice(owner);
    const token = timer.beginScope("frame");
    timer.endScope(token);
    registerFrameTimer(owner, {}, 12);
    expect(live()).toBe(0);
    expect(frameStatsForDevice(owner)).not.toBe(previous);
    expect(frameStatsForDevice(owner).gpuTimingSupported).toBe(false);
    maps[0]!(true);
    await Promise.resolve();
    expect(timer.poll()).toEqual([{ token, label:"frame", durationMs:null, reason:"GPU timestamp device retired" }]);
  });

  it("keeps unsupported devices untimed", () => {
    const owner = {} as RenderDevice;
    registerFrameTimer(owner, {}, 1);
    expect(frameStatsForDevice(owner).gpuTimingSupported).toBe(false);
  });
});
