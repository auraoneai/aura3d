import { describe, expect, it } from "vitest";
import { createWorkerFramePacer } from "../../../packages/engine/src/agent-api/app/workerFramePacer.js";

const REFRESH = 1000 / 60;

/**
 * A display, a worker thread and a GPU on one simulated clock: the thread runs messages in the order they arrive. As in
 * Chrome, the picture of a frame drawn in the display callback is taken at its end and that of a frame drawn in between at
 * the next refresh, by the canvas's own message or by the display callback, whichever comes first. The callback is withheld
 * when a picture was already taken in its refresh.
 */
function simulate(options: { cpuMs: number; gpuMs: number; seconds?: number; stepAt?: number; canvasFirst?: boolean; slowerAfter?: number }) {
  const { cpuMs, gpuMs, seconds = 10, stepAt, canvasFirst = false, slowerAfter = Infinity } = options;
  const messages: { at: number; order: number; run: () => void }[] = [];
  let order = 0;
  const post = (at: number, run: () => void): void => { messages.push({ at, order: order += 1, run }); };
  let now = 0;
  let gpuBusyUntil = 0;
  let onGpu = 0;
  let callback: ((time: number) => void) | undefined;
  let inCallback = false;
  let untaken = false;
  let takenAt = -1;
  const count = { drawn: 0, taken: 0, overwritten: 0, mostOnGpu: 0 };
  const take = (): void => { untaken = false; takenAt = now; count.taken += 1; };
  const pacer = createWorkerFramePacer({
    now: () => now,
    requestFrame(next) { callback = next; return 1; },
    cancelFrame() { callback = undefined; },
    defer: (task) => post(now, task),
    delay: (task, ms) => post(now + ms, task)
  });
  let stepDue = stepAt === undefined;
  let requested = false;
  const times: number[] = [];
  const request = (): void => {
    if (requested || !stepDue) return;
    requested = true;
    pacer.request((time) => {
      times.push(time);
      requested = false;
      stepDue = stepAt === undefined;
      if (untaken) count.overwritten += 1;
      pacer.begin();
      count.drawn += 1;
      now += cpuMs;
      gpuBusyUntil = Math.max(gpuBusyUntil, now) + gpuMs;
      onGpu += 1;
      count.mostOnGpu = Math.max(count.mostOnGpu, onGpu);
      // Settles in the message itself instead of a microtask, so that the simulation stays synchronous.
      pacer.end({ then: (done: () => void) => { post(gpuBusyUntil, () => { onGpu -= 1; done(); }); } } as unknown as Promise<void>);
      if (inCallback) take(); else untaken = true;
      request();
    });
  };
  for (let at = REFRESH; at < seconds * 1000; at += at < slowerAfter ? REFRESH : REFRESH * 2) {
    const canvas = (): void => { if (untaken) take(); };
    const display = (): void => {
      const current = callback;
      if (!current || takenAt > at) return;
      callback = undefined;
      inCallback = true;
      current(at);
      inCallback = false;
      if (untaken) take();
    };
    for (const message of canvasFirst ? [canvas, display] : [display, canvas]) post(at, message);
    if (stepAt !== undefined) post(at + stepAt, () => { stepDue = true; request(); });
  }
  request();
  while (messages.length) {
    let next = 0;
    for (let k = 1; k < messages.length; k += 1) {
      const a = messages[k]!, b = messages[next]!;
      if (a.at < b.at || (a.at === b.at && a.order < b.order)) next = k;
    }
    const [message] = messages.splice(next, 1);
    if (message!.at > seconds * 1000) break;
    now = Math.max(now, message!.at);
    message!.run();
  }
  return { drawn: count.drawn / seconds, taken: count.taken / seconds, overwritten: count.overwritten, mostOnGpu: count.mostOnGpu, times };
}

describe("worker frame pacer", () => {
  it("draws every refresh when frames are quick", () => {
    const result = simulate({ cpuMs: 5, gpuMs: 5 });
    expect(result.taken).toBeCloseTo(60, 0);
    expect(result.overwritten).toBe(0);
  });

  it("does not idle for a refresh after a frame that ended just past the last one", () => {
    // Drawn only in the callback, a 17 ms frame would come every second refresh, 30 a second.
    for (const canvasFirst of [false, true]) {
      const result = simulate({ cpuMs: 17, gpuMs: 8, canvasFirst });
      expect(result.taken).toBeGreaterThan(56);
      expect(result.overwritten).toBe(0); // no frame is drawn over one the browser has not taken
    }
  });

  it("times frames by their refresh, never backwards", () => {
    for (const canvasFirst of [false, true]) {
      const { times } = simulate({ cpuMs: 18, gpuMs: 8, canvasFirst });
      const gaps = times.slice(1).map((time, index) => time - times[index]!);
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(0);
      expect(times.at(-1)! - times[0]!).toBeGreaterThan(9900);
      expect(times.at(-1)!).toBeLessThanOrEqual(10_000);
    }
  });

  it("keeps the rate the frames allow when most callbacks are withheld", () => {
    expect(simulate({ cpuMs: 20, gpuMs: 8, canvasFirst: true }).taken).toBeGreaterThan(48);
  });

  it("notices a slower display, on which its frames would be drawn over each other", () => {
    const result = simulate({ cpuMs: 14, gpuMs: 8, canvasFirst: true, slowerAfter: 1000 });
    expect(result.overwritten).toBeLessThan(80); // of 270 refreshes at the slower rate
  });

  it("holds frames back for a slow GPU", () => {
    for (const gpuMs of [20, 25, 28, 40, 60]) {
      const result = simulate({ cpuMs: 9, gpuMs });
      expect(result.drawn, `${gpuMs} ms`).toBeGreaterThan(1000 / gpuMs * 0.9);
      expect(result.drawn, `${gpuMs} ms`).toBeLessThan(1000 / gpuMs * 1.03);
      expect(result.mostOnGpu, `${gpuMs} ms`).toBeLessThanOrEqual(4); // unbounded without the brake
    }
  });

  it("starts a slow frame as soon as the page's step arrives when the refresh has none yet", () => {
    for (const canvasFirst of [false, true]) {
      const result = simulate({ cpuMs: 14, gpuMs: 8, stepAt: 5, canvasFirst });
      expect(result.taken).toBeGreaterThan(58);
      expect(result.overwritten).toBe(0);
    }
  });

  it("forgets the frames of a replaced device and those never reported", () => {
    let now = 1;
    let device = {};
    let callback: ((time: number) => void) | undefined;
    let draws = 0;
    const pacer = createWorkerFramePacer({
      now: () => now, device: () => device, defer: (task) => task(), delay: () => {},
      requestFrame(next) { callback = next; return 1; }, cancelFrame() { callback = undefined; }
    });
    const slow = (at: number) => ({ then(done: () => void) { finish.push([at, done]); } }) as unknown as Promise<void>;
    const finish: [number, () => void][] = [];
    const refresh = (report: boolean): void => {
      now += 16;
      if (report) while (finish.length && finish[0]![0] <= now) finish.shift()![1]();
      const current = callback;
      callback = undefined;
      current?.(now);
    };
    const loop = (): void => { pacer.request(() => { pacer.begin(); draws += 1; pacer.end(slow(Math.max(now, finish.at(-1)?.[0] ?? 0) + 60)); loop(); }); };
    loop();
    for (let i = 0; i < 60; i += 1) refresh(true);
    expect(draws).toBeLessThan(20);
    const held = draws;
    for (let i = 0; i < 10; i += 1) refresh(false);
    expect(draws - held).toBeLessThanOrEqual(2); // nothing reported any more: held
    device = {};
    const before = draws;
    refresh(false);
    refresh(false);
    expect(draws).toBeGreaterThan(before);
  });

  it("keeps another request when one is cancelled", () => {
    let callback: ((time: number) => void) | undefined;
    const pacer = createWorkerFramePacer({ now: () => 0, defer: () => {}, delay: () => {}, requestFrame(next) { callback = next; return 1; }, cancelFrame() { callback = undefined; } });
    const drawn: string[] = [];
    const first = pacer.request(() => drawn.push("first"));
    pacer.request(() => drawn.push("second"));
    pacer.cancel(first);
    callback!(16);
    expect(drawn).toEqual(["second"]);
    const third = pacer.request(() => drawn.push("third"));
    pacer.cancel(third);
    expect(callback).toBeUndefined();
  });
});
