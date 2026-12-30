import { afterEach, expect, it, vi } from "vitest";

/**
 * The showcase upgrade watches for the page's app and for route changes: every frame at first, then twice a second. Each run of
 * that slow timer used to start another one, so their number doubled every half second for as long as the page was open.
 */
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

it("the upgrade watcher keeps one slow timer however long the page is open, and still notices a new scene", async () => {
  const frames: (() => void)[] = [], timers: (() => void)[] = [];
  const ready = vi.fn(() => new Promise<never>(() => undefined)), app = { scene: {}, ready };
  vi.stubGlobal("window", { setInterval: (run: () => void) => timers.push(run), location: { search: "" } });
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
  vi.stubGlobal("__AURA3D_LIVE_APPS__", { all: () => [app] });
  await import("../../../apps/showcase-roadster-hours-port/src/visualUpgrade");
  for (let i = 0; i < 200; i++) for (const run of frames.splice(0)) run();
  expect(timers).toHaveLength(1);
  const counts: number[] = [];
  for (let half = 0; half < 10; half++) { for (const run of [...timers]) run(); counts.push(timers.length); }
  expect(counts, "timers after each half second").toEqual(Array(10).fill(1));
  expect(ready).toHaveBeenCalledTimes(1);
  app.scene = {};
  for (const run of [...timers]) run();
  expect(ready).toHaveBeenCalledTimes(2);
}, 60_000);
