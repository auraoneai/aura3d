import { describe, expect, it } from "vitest";
import { BUDGET_OVERRUN_FACTOR, RuntimeQualityGovernor, type RuntimeQualityGovernorOptions } from "../../../packages/rendering/src/quality/RuntimeQualityGovernor";

/**
 * The budgeted policy the frame loop runs (`policy: "p95"`): a step down needs the frame time of the last 90 frames (mean
 * without the slowest 5%) over target x 1.15 for 3 s; a step up needs it within target x 1.05 (and p90 under the
 * threshold) for 10 s.
 */
function trace(options: RuntimeQualityGovernorOptions = {}) {
  const governor = new RuntimeQualityGovernor({ policy: "p95", mountTier: "high", ...options });
  let nowMs = 0;
  /** Feeds rAF-only samples (the frame loop passes no GPU time): `frameMs` per frame, or a per-frame function. */
  const feed = (count: number, frameMs: number | ((index: number) => number), extra: { compiledPrograms?: (index: number) => number } = {}) => {
    for (let index = 0; index < count; index += 1) {
      const ms = typeof frameMs === "number" ? frameMs : frameMs(index);
      nowMs += ms;
      governor.sample({ nowMs, rafDeltaMs: ms, cpuBodyMs: 6, ...(extra.compiledPrograms ? { compiledPrograms: extra.compiledPrograms(index) } : {}) });
    }
  };
  const feedSeconds = (seconds: number, frameMs: number) => feed(Math.ceil((seconds * 1000) / frameMs), frameMs);
  return { governor, feed, feedSeconds, now: () => nowMs };
}

/** 60 Hz vsync with ordinary jitter: mostly 16.67 ms, a missed vsync (33.3 ms) every 12th frame, small noise. */
const vsyncJitter = (index: number) => (index % 12 === 11 ? 33.34 : 16.67 + ((index * 7919) % 7 - 3) * 0.15);

describe("runtime quality budget policy (6.0)", () => {
  it("the overrun threshold at 60 fps is 19.2 ms (a ~15% drop, 52 fps)", () => {
    expect(16.67 * BUDGET_OVERRUN_FACTOR).toBeCloseTo(19.17, 1);
  });

  it("a vsync-quantised 46 fps route (every third frame missed) steps down although its median frame is 16.7 ms", () => {
    const { governor, feed } = trace();
    feed(120, 16.67);
    feed(400, (index) => (index % 3 === 2 ? 33.34 : 16.67));
    expect(governor.rung).toBe(1);
    expect(governor.decisions[0]!.medianMs).toBeGreaterThan(20);
  });

  it("a route holding 54 fps (an 11% drop, under the 15% threshold) is left alone", () => {
    const { governor, feedSeconds } = trace();
    feedSeconds(30, 18.5);
    expect(governor.rung).toBe(0);
  });

  it("a capable machine at 58-60 fps with vsync jitter never steps down (the pre-6.0 p95 rule did)", () => {
    const { governor, feed } = trace();
    feed(60 * 60, vsyncJitter); // one minute
    expect(governor.rung).toBe(0);
    expect(governor.decisions).toEqual([]);
  });

  it("a sustained drop below 52 fps (50 fps, 20 ms) steps down after the window fills and 3 s pass, not before", () => {
    const { governor, feedSeconds } = trace();
    feedSeconds(2, 16.67); // warm-up at target
    feedSeconds(3, 20);
    expect(governor.rung).toBe(0);
    feedSeconds(2.5, 20);
    expect(governor.rung).toBe(1);
    expect(governor.allocation.defaultContactHardening).toBe(false);
    const [decision] = governor.decisions;
    expect(decision).toMatchObject({ from: 0, to: 1, budgetMs: 16.67 });
    expect(decision!.medianMs).toBeCloseTo(20, 1);
  });

  it("the threshold follows the app's own target frame rate (30 fps app: 37 ms)", () => {
    const { governor, feedSeconds } = trace({ targetFrameMs: 1000 / 30 });
    feedSeconds(20, 35); // 28.6 fps: within 11% of its 30 fps target
    expect(governor.rung).toBe(0);
    feedSeconds(6, 40); // 25 fps: sustained overrun
    expect(governor.rung).toBeGreaterThanOrEqual(1);
  });

  it("transient loading spikes do not step down: warm-up, asset-decode stalls, compile frames and hitches", () => {
    const { governor, feed, feedSeconds } = trace();
    // Warm-up: 1.5 s of 40 ms frames right after mount.
    feedSeconds(1.5, 40);
    // Streaming: 2.5 s of 30 ms frames, then a 250 ms decode stall, then 2.5 s more of 30 ms frames.
    feedSeconds(2.5, 30);
    feed(1, 250);
    feedSeconds(2.5, 30);
    // Hitches: an 80 ms frame every 30th frame for 10 s (the slowest 5% of each window is dropped).
    feed(600, (index) => (index % 30 === 29 ? 80 : 16.67));
    // Shader compiles: every frame of a 4 s burst compiles a program (not sampled).
    let programs = 0;
    feed(100, 40, { compiledPrograms: () => (programs += 1) });
    feedSeconds(5, 16.67);
    expect(governor.rung).toBe(0);
    expect(governor.decisions).toEqual([]);
  });

  it("recovery: after the overrun ends, 10 s at the target steps back up", () => {
    const { governor, feedSeconds } = trace();
    feedSeconds(2, 16.67);
    feedSeconds(6, 25);
    expect(governor.rung).toBe(1);
    feedSeconds(9, 16.67);
    expect(governor.rung).toBe(1);
    feedSeconds(3, 16.67);
    expect(governor.rung).toBe(0);
    expect(governor.allocation.defaultContactHardening).toBe(true);
    expect(governor.decisions.map((decision) => [decision.from, decision.to])).toEqual([[0, 1], [1, 0]]);
  });

  it("a step up that overruns again within 12 s locks the ceiling (60 s, then for the session)", () => {
    const { governor, feedSeconds, now } = trace();
    feedSeconds(2, 16.67);
    feedSeconds(6, 25);
    expect(governor.rung).toBe(1);
    feedSeconds(12, 16.67);
    expect(governor.rung).toBe(0);
    feedSeconds(6, 25);
    expect(governor.rung).toBe(1);
    expect(governor.effectiveCeilingRung(now())).toBe(1);
    feedSeconds(20, 16.67);
    expect(governor.rung).toBe(1); // locked: no probe while the ceiling holds
  });

  it("each further sustained overrun takes the next rung; the next step needs a fresh 3 s after the window refills", () => {
    const { governor, feedSeconds } = trace();
    feedSeconds(2, 16.67);
    // 30 ms frames: the 90-frame window fills in 2.7 s, then the frame time must hold over 19.2 ms for 3 s.
    feedSeconds(5.4, 30);
    expect(governor.rung).toBe(0);
    feedSeconds(0.6, 30);
    expect(governor.rung).toBe(1);
    feedSeconds(5.2, 30);
    expect(governor.rung).toBe(1);
    feedSeconds(0.8, 30);
    expect(governor.rung).toBe(2);
    expect(governor.allocation).toMatchObject({ maxPostTier: "medium", renderScale: 1 });
    feedSeconds(6.5, 30);
    expect(governor.allocation).toMatchObject({ rung: 3, renderScale: 0.85 });
  });
});
