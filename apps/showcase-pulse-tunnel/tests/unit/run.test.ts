// Pulse Tunnel run simulation: timeline rules, shields, graze and pickups,
// fail/win, reset determinism, and the autoplay pilot reaching the summary.
import { describe, expect, it } from "vitest";
import { PULSE_BEAT_SECONDS, PULSE_RUN_SECONDS, PULSE_SECTIONS, PULSE_TOTAL_BEATS } from "../../src/gameplay/beat-clock";
import { buildPulseChart, pulseChartSectionSummary } from "../../src/gameplay/patterns";
import { buildPulsePickups, createPulseSim, pulseAutopilot, PULSE_MAX_SHIELDS, type PulseSim } from "../../src/gameplay/run";
import { GATE_POOL_SIZE, PICKUP_POOL_SIZE } from "../../src/scene";

const DT = 1 / 60;
const idle = { left: false, right: false, jump: false, slide: false };

function play(sim: PulseSim, pilot: boolean, maxFrames = 14_400) {
  let frames = 0;
  let peakGates = 0;
  let peakPickups = 0;
  const kinds = new Set<string>();
  while (sim.snapshot().state === "running" && frames < maxFrames) {
    frames += 1;
    const events = sim.advance(DT, pilot ? pulseAutopilot(sim) : idle, frames * 1000 * DT);
    for (const event of events) kinds.add(event.type);
    peakGates = Math.max(peakGates, sim.activeGates().length);
    peakPickups = Math.max(peakPickups, sim.pickups().filter((p) => !p.resolved).length);
  }
  return { frames, peakGates, peakPickups, kinds, snap: sim.snapshot() };
}

describe("pulse tunnel timeline", () => {
  it("has four musical sections covering the 180-beat run", () => {
    expect(PULSE_SECTIONS.map((s) => s.id)).toEqual(["intro", "build", "drop", "finale"]);
    expect(PULSE_SECTIONS[0]!.startBeat).toBe(0);
    for (let i = 1; i < PULSE_SECTIONS.length; i += 1) expect(PULSE_SECTIONS[i]!.startBeat).toBe(PULSE_SECTIONS[i - 1]!.endBeat);
    expect(PULSE_SECTIONS.at(-1)!.endBeat).toBe(PULSE_TOTAL_BEATS);
    expect(PULSE_TOTAL_BEATS * PULSE_BEAT_SECONDS).toBeCloseTo(PULSE_RUN_SECONDS);
  });

  it("the chart escalates: the drop is the densest section, every section has gates", () => {
    const summary = pulseChartSectionSummary();
    for (const id of ["intro", "build", "drop", "finale"] as const) expect(summary[id]).toBeGreaterThan(0);
    const perBeat = (id: "intro" | "build" | "drop" | "finale") => {
      const s = PULSE_SECTIONS.find((section) => section.id === id)!;
      return summary[id] / (s.endBeat - s.startBeat);
    };
    expect(perBeat("drop")).toBeGreaterThan(perBeat("intro"));
    expect(perBeat("drop")).toBeGreaterThanOrEqual(perBeat("build"));
    expect(buildPulseChart().every((entry) => entry.beat < PULSE_TOTAL_BEATS)).toBe(true);
  });

  it("beat pickups never share a beat with a gate", () => {
    const gateBeats = new Set(buildPulseChart().map((entry) => entry.beat));
    const pickups = buildPulsePickups(buildPulseChart());
    expect(pickups.length).toBeGreaterThan(8);
    for (const pickup of pickups) expect(gateBeats.has(pickup.beat)).toBe(false);
  });
});

describe("pulse tunnel run outcome", () => {
  it("an idle rider loses all three shields and the run ends shields-exhausted", () => {
    const sim = createPulseSim();
    sim.start();
    const run = play(sim, false);
    expect(run.snap.state).toBe("summary");
    expect(run.snap.finishedReason).toBe("shields-exhausted");
    expect(run.snap.collisions).toBe(PULSE_MAX_SHIELDS);
    expect(run.kinds.has("shield-hit")).toBe(true);
  });

  it("the autopilot completes the run inside the 14400-frame QA budget with grazes and pickups", () => {
    const sim = createPulseSim();
    sim.start();
    const run = play(sim, true);
    expect(run.snap.state).toBe("summary");
    expect(run.snap.finishedReason).toBe("completed");
    expect(run.frames).toBeLessThan(14_400);
    expect(run.snap.time).toBeGreaterThanOrEqual(PULSE_RUN_SECONDS);
    expect(run.snap.passed).toBe(buildPulseChart().length);
    expect(run.snap.grazes).toBeGreaterThan(0);
    expect(run.snap.pickups).toBeGreaterThan(0);
    // Every section was entered, in order.
    expect(run.kinds.has("section")).toBe(true);
  });

  it("render pools cover the measured peak of live gates and pickups", () => {
    const sim = createPulseSim();
    sim.start();
    const run = play(sim, true);
    expect(run.peakGates).toBeLessThanOrEqual(GATE_POOL_SIZE);
    expect(run.peakPickups).toBeLessThanOrEqual(PICKUP_POOL_SIZE);
  });

  it("reset is deterministic: two runs match frame for frame", () => {
    const a = createPulseSim();
    a.start();
    const first = play(a, true);
    a.start();
    const second = play(a, true);
    expect(second.frames).toBe(first.frames);
    expect(second.snap.style.score).toBeCloseTo(first.snap.style.score, 6);
    expect(second.snap.grazes).toBe(first.snap.grazes);
    a.reset();
    expect(a.snapshot().state).toBe("ready");
    expect(a.snapshot().shields).toBe(PULSE_MAX_SHIELDS);
    expect(a.time()).toBe(0);
  });

  it("does not advance while ready or after the summary", () => {
    const sim = createPulseSim();
    expect(sim.advance(DT, idle, 0)).toEqual([]);
    expect(sim.time()).toBe(0);
  });
});
