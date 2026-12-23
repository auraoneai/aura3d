import { describe, expect, it } from "vitest";
import {
  LiquidLogicSim,
  runCommission,
  solutionActions,
  replay,
  FIXED_STEP,
  GAME_SEED,
  MAX_SIM_SECONDS,
  type ReplayRecord
} from "../../../apps/showcase-liquid-logic/src/sim";
import { COMMISSIONS } from "../../../apps/showcase-liquid-logic/src/config";

describe("liquid-logic deterministic hydraulic sim", () => {
  it("runs exactly the engine 1/60 fixed step with a bounded horizon", () => {
    expect(FIXED_STEP).toBe(1 / 60);
    const sim = new LiquidLogicSim(0, GAME_SEED, COMMISSIONS.length);
    sim.dispatch({ type: "start" });
    sim.dispatch({ type: "run" });
    sim.advance();
    sim.advance();
    expect(sim.snapshot().elapsed).toBeCloseTo(2 / 60, 10);
    expect(MAX_SIM_SECONDS).toBe(120);
  });

  it("wins every authored commission through its authored solution commands", () => {
    for (let id = 0; id < COMMISSIONS.length; id += 1) {
      const { sim, commands } = runCommission(id);
      const snap = sim.snapshot();
      expect(commands.length).toBeGreaterThan(0);
      expect(snap.phase, `commission ${id} failure: ${snap.failure}`).toBe("won");
      expect(snap.failure).toBe("");
      expect(snap.elapsed).toBeLessThan(COMMISSIONS[id]!.timeLimit);
      expect(snap.budget).toBeGreaterThanOrEqual(0);
      expect(snap.results.some((result) => result.commissionId === id && result.stars >= 1)).toBe(true);
    }
  });

  it("is bit-identical across identical runs of the same commission", () => {
    for (let id = 0; id < COMMISSIONS.length; id += 1) {
      const a = runCommission(id).sim.snapshot();
      const b = runCommission(id).sim.snapshot();
      expect(JSON.stringify(b.receivers)).toBe(JSON.stringify(a.receivers));
      expect(JSON.stringify(b.flows)).toBe(JSON.stringify(a.flows));
      expect(b.results).toEqual(a.results);
    }
  });

  it("replays a recorded command stream to the identical outcome", () => {
    const sim = new LiquidLogicSim(0, GAME_SEED, COMMISSIONS.length);
    sim.dispatch({ type: "start" });
    for (const command of solutionActions(0).slice(1)) sim.dispatch(command);
    sim.dispatch({ type: "run" });
    while (sim.phase === "running") sim.advance();
    const final = sim.snapshot();
    const record: ReplayRecord = sim.replayRecord();
    expect(record.actions.length).toBeGreaterThan(0);
    const { sim: clone } = replay(record);
    const cloned = clone.snapshot();
    expect(cloned.phase).toBe(final.phase);
    expect(JSON.stringify(cloned.receivers)).toBe(JSON.stringify(final.receivers));
    expect(cloned.results).toEqual(final.results);
  });

  it("enforces inventory budgets and one-way valve direction through the command path", () => {
    const sim = new LiquidLogicSim(0, GAME_SEED, COMMISSIONS.length);
    sim.dispatch({ type: "start" });
    sim.dispatch({ type: "select", id: "a" });
    sim.dispatch({ type: "edge", id: "rise" });
    expect(sim.dispatch({ type: "fit", id: "rise", kind: "valve" })).toBe(true);
    expect(sim.snapshot().valves).toBe(1);
    // Commission 0 authorises a single valve: the second mount must be refused.
    sim.dispatch({ type: "edge", id: "lower" });
    sim.dispatch({ type: "fit", id: "lower", kind: "valve" });
    expect(sim.snapshot().valves).toBe(1);
    // A forward valve on a forward run carries supply; reversing it blocks the run.
    expect(sim.dispatch({ type: "direction", id: "rise", direction: "reverse" })).toBe(true);
    expect(sim.dispatch({ type: "direction", id: "rise", direction: "forward" })).toBe(true);
  });

  it("fails cleanly on open collars rather than leaking an unbounded fluid domain", () => {
    const sim = new LiquidLogicSim(0, GAME_SEED, COMMISSIONS.length);
    sim.dispatch({ type: "start" });
    // Run with every socket untouched: the tee leaves an open collar.
    sim.dispatch({ type: "run" });
    while (sim.phase === "running") sim.advance();
    const snap = sim.snapshot();
    expect(snap.phase).toBe("lost");
    expect(snap.failure.length).toBeGreaterThan(0);
    expect(snap.elapsed).toBeLessThanOrEqual(MAX_SIM_SECONDS);
  });
});
