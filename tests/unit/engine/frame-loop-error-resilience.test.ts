import { describe, expect, it } from "vitest";
import { createFrameLoop } from "../../../packages/engine/src/agent-api/FrameLoop";

/**
 * Bank Shot froze for good after one frame threw "WebGL2 LDR postprocess presentation failed: 0x502": `tick()` ran the
 * frame callbacks and then `schedule()`, so the throw skipped the reschedule and no later frame or key ever ran. The
 * loop must keep scheduling, and the error must still reach the caller (the rAF callback) rather than being swallowed.
 */
describe("FrameLoop keeps running after a frame callback throws", () => {
  it("reschedules the next rAF tick and still propagates every failure", () => {
    const queued: ((time: number) => void)[] = [];
    const loop = createFrameLoop({ fixedDt: 1 / 60, now: () => 0, requestFrame: (callback) => queued.push(callback), cancelFrame: () => undefined });
    let frames = 0;
    let failing = true;
    loop.onFrame(() => {
      frames += 1;
      if (failing) throw new Error("WebGL2 LDR postprocess presentation failed: 0x502");
    });
    loop.start();
    expect(queued).toHaveLength(1);
    // Two failing ticks: each throws to the caller and each still queues the next tick.
    for (let i = 0; i < 2; i += 1) {
      const tick = queued.shift()!;
      expect(() => tick(1000 + i * 17)).toThrow(/0x502/);
      expect(queued).toHaveLength(1);
    }
    failing = false;
    const before = frames;
    for (let i = 2; i < 6; i += 1) queued.shift()!(1000 + i * 17);
    expect(frames).toBeGreaterThan(before);
    expect(queued).toHaveLength(1);
    expect(loop.snapshot().running).toBe(true);
  });

  it("does not reschedule after stop() or dispose() inside a throwing frame", () => {
    const queued: ((time: number) => void)[] = [];
    const loop = createFrameLoop({ fixedDt: 1 / 60, now: () => 0, requestFrame: (callback) => queued.push(callback), cancelFrame: () => undefined });
    loop.onFrame(() => { loop.stop(); throw new Error("boom"); });
    loop.start();
    expect(() => queued.shift()!(1000)).toThrow("boom");
    expect(queued).toHaveLength(0);
  });
});
