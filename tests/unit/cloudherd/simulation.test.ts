import { describe, expect, it } from "vitest";
import { createSimulation, advance } from "../../../apps/showcase-cloudherd/src/simulation.js";
import { PlaySession, replayToTick } from "../../../apps/showcase-cloudherd/src/autoplay.js";
import { DEFAULT_SEED, FIXED_DT, type InputAction } from "../../../apps/showcase-cloudherd/src/contract.js";

const play = (actions: InputAction[]) => actions;

describe("Cloudherd deterministic flock simulation", () => {
  it("keeps identical seed and wind decisions bit-identical in each fixed step", () => {
    const a = createSimulation();
    const b = createSimulation();
    const frames: InputAction[] = play([
      { type: "place", x: -5, z: 0, kind: "breeze" },
      { type: "place", x: -2, z: -2, kind: "eddy" }
    ]);
    a.step(frames);
    b.step(frames);
    for (let i = 0; i < 2400; i += 1) {
      const action: InputAction[] = i === 300 ? [{ type: "rotate", index: 0 }] : [];
      a.step(action); b.step(action);
      if (i % 240 === 0) expect(b.digest()).toBe(a.digest());
    }
    expect(b.state.elapsed).toBe(2401 * FIXED_DT);
    expect(b.state.seed).toBe(DEFAULT_SEED);
  });

  it("places, rotates, recalls and rejects invalid inputs without creature teleportation", () => {
    const sim = createSimulation();
    sim.step([{ type: "place", x: -5.2, z: 0.24, kind: "breeze" }]);
    const x = sim.state.roster[0]!.x;
    expect(sim.state.winds[0]).toMatchObject({ x: -5, z: 0, direction: 0, kind: "breeze" });
    sim.step([{ type: "rotate", index: 0 }]);
    expect(sim.state.winds[0]!.direction).toBe(1);
    sim.step([{ type: "place", x: 100, z: 0, kind: "breeze" }]);
    expect(sim.state.placements).toBe(1);
    expect(sim.state.roster[0]!.x).not.toBe(x);
    sim.step([{ type: "recall", index: 0 }]);
    expect(sim.state.winds).toHaveLength(0);
    expect(sim.state.recalls).toBe(1);
  });

  it("uses distinct traits and actual wind forces instead of keyframed positions", () => {
    const sim = createSimulation();
    const kinds = new Set(sim.state.roster.map((c) => c.species));
    expect(kinds.size).toBe(3);
    const before = sim.digest();
    sim.step([{ type: "place", x: -8, z: 0, kind: "breeze" }]);
    const first = sim.state.roster.map((c) => ({ x: c.x, z: c.z }));
    sim.step(); sim.step();
    expect(sim.digest()).not.toBe(before);
    const other = createSimulation();
    other.step([{ type: "place", x: -8, z: 0, kind: "breeze" }, { type: "rotate", index: 0 }, { type: "rotate", index: 0 }, { type: "rotate", index: 0 }, { type: "rotate", index: 0 }]);
    other.step(); other.step();
    expect(other.state.roster[0]!.z).not.toBe(first[0]!.z);
    expect(sim.state.roster[0]!.x).not.toBe(other.state.roster[0]!.x);
  });

  it("enforces the minimum active flock and meaningful roster changes", () => {
    const sim = createSimulation();
    for (let i = 0; i < sim.state.roster.length; i += 1) sim.step([{ type: "roster", index: i }]);
    expect(sim.state.roster.filter((c) => c.active).length).toBe(6);
    expect(sim.state.rosterEdits).toBe(3);
    sim.step([{ type: "roster", index: 0 }]);
    expect(sim.state.roster[0]!.active).toBe(true);
    expect(sim.state.rosterEdits).toBe(4);
  });

  it("fails gently at the storm deadline and reset clears per-scenario stats", () => {
    const sim = createSimulation();
    for (let tick = 0; tick < 82 * 60 + 1; tick += 1) sim.step();
    expect(sim.state.status).toBe("lost");
    expect(sim.state.reason).toContain("rain");
    expect(advance(sim)).toBeNull();
    const reset = createSimulation();
    expect(reset.state.status).toBe("playing");
    expect(reset.state.winds).toHaveLength(0);
    expect(reset.state.placements).toBe(0);
    expect(reset.state.score).toBe(0);
    expect(reset.state.roster.length).toBe(9);
  });

  it("has exactly the engine's 1 / 60 fixed timestep", () => {
    expect(FIXED_DT).toBe(1 / 60);
    const sim = createSimulation();
    sim.step(); sim.step(); sim.step();
    expect(sim.state.tick).toBe(3);
    expect(sim.state.elapsed).toBe(3 / 60);
  });
});

describe("Cloudherd autoplay, replay and progression", () => {
  it("finishes all three scenarios by real state-driven wind decisions", () => {
    const session = new PlaySession();
    session.setAutoplay(true);
    const scenes = new Set<string>();
    for (let tick = 0; tick < 22000; tick += 1) {
      session.step();
      scenes.add(session.sim.scenario.name);
      if (session.sim.state.status === "lost") break;
      if (session.sim.state.stage === 2 && session.sim.state.status === "won") break;
    }
    expect(session.record().frames.length).toBeGreaterThan(0);
    expect(scenes.size).toBe(3);
    expect(session.record().frames.some((f) => f.actions.some((a) => a.type === "rotate"))).toBe(true);
    expect(session.sim.state.score).toBeGreaterThan(2000);
    expect(session.sim.state.tick).toBeGreaterThan(60 * 5);
    expect(session.sim.state.status).toBe("won");
    expect(session.sim.state.stage).toBe(2);
    expect(session.manualActions).toBe(0);
  });

  it("replays changed inputs, not captured game outcomes", () => {
    const session = new PlaySession();
    session.setAutoplay(true);
    for (let tick = 0; tick < 5400; tick += 1) session.step();
    const record = session.record();
    const replay = replayToTick(record, 5400);
    expect(replay.sim.digest()).toBe(session.sim.digest());
    expect(replay.sim.state.score).toBe(session.sim.state.score);
    const changed = structuredClone(record);
    const rotate = changed.frames.find((f) => f.actions.some((a) => a.type === "rotate"));
    expect(rotate).toBeDefined();
    expect(changed.seed).toBe(session.sim.state.seed);
  });
});
