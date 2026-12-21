import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { VIRTUAL_CLOCK_EPOCH_MS, virtualClockInitScript, virtualClockSeed, type VirtualClockHandle } from "../src/render/virtual-clock";

interface Page {
  Date: DateConstructor;
  performance: { now(): number };
  requestAnimationFrame(cb: (t: number) => void): number;
  cancelAnimationFrame(id: number): void;
  crypto: { getRandomValues<T extends ArrayBufferView>(a: T): T; randomUUID(): string };
  Math: Math;
  __auraVirtualClock__: VirtualClockHandle;
  realRafCalls: number;
}

/** A fresh page-like global with real Date/performance/crypto and a counting rAF that never fires. */
function page(episodeId = "ep-1"): Page {
  const sandbox: Record<string, unknown> = {
    Date,
    Math: Object.create(Math) as Math,
    performance: { now: () => 1234.5 },
    crypto: { getRandomValues: <T>(a: T) => a, randomUUID: () => "real" },
    setTimeout,
    Uint8Array,
    realRafCalls: 0
  };
  sandbox.requestAnimationFrame = () => {
    (sandbox.realRafCalls as number) += 1;
    return 1;
  };
  sandbox.window = sandbox;
  runInNewContext(virtualClockInitScript({ episodeId, fps: 30 }), sandbox);
  return sandbox as unknown as Page;
}

describe("virtual clock (P3-WP-6)", () => {
  it("drives Date.now, new Date() and performance.now from set(t)", () => {
    const p = page();
    p.__auraVirtualClock__.set(2.5);
    expect(p.Date.now()).toBe(VIRTUAL_CLOCK_EPOCH_MS + 2500);
    expect(new p.Date().getTime()).toBe(VIRTUAL_CLOCK_EPOCH_MS + 2500);
    expect(new p.Date() instanceof p.Date).toBe(true);
    expect(new p.Date(0).getTime()).toBe(0);
    expect(p.performance.now()).toBe(2500);
    expect(p.__auraVirtualClock__.now()).toBe(2.5);
  });

  it("queues rAF callbacks and flushes them on seek with the virtual time", () => {
    const p = page();
    p.__auraVirtualClock__.set(0);
    const seen: number[] = [];
    p.requestAnimationFrame((t) => seen.push(t));
    const cancelled = p.requestAnimationFrame(() => seen.push(-1));
    p.cancelAnimationFrame(cancelled);
    expect(p.__auraVirtualClock__.pending()).toBe(1);
    p.__auraVirtualClock__.set(1);
    expect(seen).toEqual([1000]);
    expect(p.__auraVirtualClock__.pending()).toBe(0);
    expect(p.realRafCalls).toBeGreaterThan(0);
  });

  it("seeds Math.random and crypto from hash(episodeId, frameIndex)", () => {
    const a = page("ep-1");
    const b = page("ep-1");
    const c = page("ep-2");
    const draw = (p: Page, frame: number): number[] => {
      p.__auraVirtualClock__.set(frame / 30);
      return [p.Math.random(), p.Math.random(), ...p.crypto.getRandomValues(new Uint8Array(4))];
    };
    // Out-of-order seeks reproduce the same values per frame.
    const a7 = draw(a, 7);
    draw(a, 3);
    expect(draw(a, 7)).toEqual(a7);
    expect(draw(b, 7)).toEqual(a7);
    expect(draw(c, 7)).not.toEqual(a7);
    expect(draw(a, 8)).not.toEqual(a7);
    expect(a.crypto.randomUUID()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(virtualClockSeed("ep-1", 7)).not.toBe(virtualClockSeed("ep-1", 8));
  });

  it("installs once", () => {
    const p = page();
    const handle = p.__auraVirtualClock__;
    runInNewContext(virtualClockInitScript({ episodeId: "other", fps: 30 }), p as unknown as Record<string, unknown>);
    expect(p.__auraVirtualClock__).toBe(handle);
  });
});
