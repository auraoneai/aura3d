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
    // (The unchanged trace then reverts the step as ineffective; see the effect-check tests below.)
    expect(governor.decisions[0]).toMatchObject({ from: 0, to: 1 });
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
    // Each step is effective (30 -> 27 -> 24 ms, 10% faster) but the app stays over budget.
    feedSeconds(5.2, 27);
    expect(governor.rung).toBe(1);
    feedSeconds(0.8, 27);
    expect(governor.rung).toBe(2);
    expect(governor.allocation).toMatchObject({ maxPostTier: "medium", renderScale: 1 });
    feedSeconds(6.5, 24);
    expect(governor.allocation).toMatchObject({ rung: 3, renderScale: 0.85 });
    expect(governor.ineffective).toEqual([]);
  });

  it("a step that does not make frames 5% faster is reverted and the descent stops (CPU-bound app)", () => {
    const { governor, feedSeconds } = trace();
    feedSeconds(2, 16.67);
    // CPU-bound at 21 ms: dropping contact hardening (a GPU cost) changes nothing.
    feedSeconds(6, 21);
    expect(governor.rung).toBe(1);
    feedSeconds(3.5, 21);
    expect(governor.rung).toBe(0);
    expect(governor.allocation.defaultContactHardening).toBe(true);
    expect(governor.descentHalted).toBe(true);
    const [ineffective] = governor.ineffective;
    expect(ineffective).toMatchObject({ rung: 1 });
    expect(ineffective!.beforeMs).toBeCloseTo(21, 1);
    expect(ineffective!.afterMs).toBeCloseTo(21, 1);
    expect(ineffective!.revertedAtMs - ineffective!.steppedAtMs).toBeGreaterThanOrEqual(3000);
    expect(governor.decisions.map((decision) => [decision.from, decision.to, decision.ineffective ?? false])).toEqual([[0, 1, false], [1, 0, true]]);
    // A minute more of the same overrun: no further step (the four rungs would only lose quality).
    feedSeconds(60, 21);
    expect(governor.rung).toBe(0);
    expect(governor.decisions).toHaveLength(2);
  });

  it("a marginal gain (under 5%) is ineffective; a later rung that stops helping is reverted to the last useful one", () => {
    const marginal = trace();
    marginal.feedSeconds(2, 16.67);
    marginal.feedSeconds(6, 22);
    expect(marginal.governor.rung).toBe(1);
    marginal.feedSeconds(4, 21.4); // 2.7% faster
    expect(marginal.governor.rung).toBe(0);

    const { governor, feed } = trace();
    // Rung 1 (contact hardening) saves 4 ms; rung 2 saves nothing.
    const frameMs = () => (governor.rung === 0 ? 28 : 24);
    feed(100, 16.67);
    feed(2000, frameMs);
    expect(governor.rung).toBe(1);
    expect(governor.ineffective.map((step) => step.rung)).toEqual([2]);
    expect(governor.decisions.map((decision) => [decision.from, decision.to])).toEqual([[0, 1], [1, 2], [2, 1]]);
  });

  it("a revert is not a recovery probe: it neither locks the ceiling nor blocks a later step up", () => {
    const { governor, feedSeconds, now } = trace();
    feedSeconds(2, 16.67);
    feedSeconds(6, 21);
    feedSeconds(3.5, 21);
    expect(governor.rung).toBe(0);
    expect(governor.effectiveCeilingRung(now())).toBe(0);
  });
});

describe("WP23 optional moving p95 policy", () => {
  const strict = { policy: "p95-120", warmupFrames: 0, warmupMs: 0, targetFrameMs: 20 } as const;

  it("compares identical traces, including a tail that the compatibility policy trims", () => {
    const legacy = trace({ ...strict, policy: "p95" });
    const moving = trace(strict);
    for (const run of [legacy, moving]) {
      run.feed(600, index => index % 12 === 0 ? 35 : 16);
    }
    expect(legacy.governor.decisions).toEqual([]);
    expect(moving.governor.decisions[0]).toMatchObject({ p95Ms: 35, budgetMs: 20, consecutiveWindows: 3 });
    for (const run of [legacy, moving]) {
      run.feed(600, 28);
      expect(run.governor.decisions.some((decision) => decision.to > decision.from)).toBe(true);
      run.feed(5000, 12);
      expect(run.governor.rung).toBe(0);
    }
  });

  it("uses nearest rank, three rolling windows and a strict 80% recovery boundary", () => {
    const { feed, governor } = trace({ ...strict, stepUpCooldownMs: 0 });
    feed(114, 20);
    feed(6, 30);
    expect(governor.stats).toMatchObject({ windowFrames: 120, lastP95Ms: 20, overWindows: 0 });
    feed(89, 30);
    expect(governor.stats.overWindows).toBe(2);
    expect(governor.rung).toBe(0);
    feed(1, 30);
    expect(governor.rung).toBe(1);
    feed(304, 16);
    expect(governor.stats.underWindows).toBe(0);
    feed(269, 15);
    expect(governor.stats.underWindows).toBe(5);
    feed(1, 15);
    expect(governor.decisions[1]).toMatchObject({ from: 1, to: 0, consecutiveWindows: 6, p95Ms: 15 });
  });

  it("reduces one control at a time and recovers in reverse order after cooldown", () => {
    const { feed, governor } = trace(strict);
    feed(180, 24);
    expect(governor.allocation).toMatchObject({ probeInterval: 2, halfResParticles: false, defaultContactHardening: true, resolutionScale: 1 });
    feed(184, 24);
    expect(governor.allocation).toMatchObject({ halfResParticles: true, defaultContactHardening: true, resolutionScale: 1 });
    feed(184, 24);
    expect(governor.allocation).toMatchObject({ defaultContactHardening: false, resolutionScale: 1 });
    feed(184, 24);
    expect(governor.allocation).toMatchObject({ resolutionScale: 0.85, renderScale: 1 });
    feed(999, 10);
    expect(governor.rung).toBe(4);
    feed(3200, 10);
    const order = ["probeCadence", "particleResolution", "shadowTaps", "renderScale"];
    expect(governor.decisions.map(d => d.costCenter)).toEqual([...order, ...order.reverse()]);
    expect(governor.allocation).toMatchObject({ probeInterval: 1, halfResParticles: false, defaultContactHardening: true, resolutionScale: 1 });
  });

  it("ignores unavailable controls and locks after repeated failed recoveries", () => {
    const governor = new RuntimeQualityGovernor({ ...strict, firstBounceLockMs: 20000 });
    let nowMs = 0;
    function feed(count: number, ms: number, allowScale = true) {
      for (let i = 0; i < count; i++) {
        nowMs += ms;
        governor.sample({ nowMs, rafDeltaMs: ms, cpuBodyMs: 6, eligibleCosts: { renderScale: allowScale } });
      }
    }
    feed(300, 24, false);
    expect(governor.decisions).toEqual([]);
    feed(300, 24);
    expect(governor.decisions.map(d => d.costCenter)).toEqual(["renderScale"]);
    for (let bounce = 0; bounce < 2; bounce++) {
      feed(bounce === 0 ? 1100 : 2200, 10);
      expect(governor.rung).toBe(0);
      feed(200, 24);
      expect(governor.rung).toBe(1);
      expect(governor.effectiveCeilingRung(nowMs)).toBe(1);
    }
    feed(3000, 10);
    expect(governor.rung).toBe(1);
  });
});
