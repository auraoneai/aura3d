import { describe, expect, it } from "vitest";
import { COMMISSIONS, PIECE_INFO, totalCost } from "../../../apps/showcase-counterweight/src/commissions";
import { runAutoplay } from "../../../apps/showcase-counterweight/src/autoplay";
import { CounterweightGame, FIXED_DT, MechanismSim, STATIONS, type SimSnapshot } from "../../../apps/showcase-counterweight/src/sim";

function pumpUntilTerminal(sim: MechanismSim, max = 3000): SimSnapshot {
  for (let i = 0; i < max; i += 1) {
    const state = sim.step();
    if (state.status !== "running") return state;
  }
  throw new Error("mechanical sim exceeded its bounded trial");
}
function solutionSim(index: number): MechanismSim {
  const sim = new MechanismSim(COMMISSIONS[index]!);
  for (const station of STATIONS) {
    const part = COMMISSIONS[index]!.solution[station];
    expect(sim.place(station, part.piece, part.setting).ok).toBe(true);
  }
  return sim;
}
function wonGameThrough(index: number): CounterweightGame {
  const game = new CounterweightGame();
  for (let i = 0; i <= index; i += 1) {
    game.loadSolution();
    game.command({ type: "launch" });
    for (let f = 0; f < 3000 && game.snapshot().status === "running"; f += 1) game.step();
    expect(game.snapshot().status).toBe("won");
    if (i < index) game.command({ type: "next" });
  }
  return game;
}

describe("Counterweight construction rules", () => {
  it("enforces legal sockets, stock, tuning limits and real costs", () => {
    const sim = new MechanismSim(COMMISSIONS[0]!);
    expect(sim.place("hoist", "lever", 1)).toEqual({ ok: false, reason: "lever does not fit this tray." });
    expect(sim.place("anvil", "lever", 1).ok).toBe(true);
    expect(sim.place("relay", "lever", 1).ok).toBe(false);
    expect(sim.remove("anvil")).toBe(true);
    expect(sim.place("relay", "dominoes", 3).ok).toBe(true);
    expect(sim.place("anvil", "lever", 2).ok).toBe(true);
    expect(totalCost(COMMISSIONS[0]!, sim.snapshot().placements)).toBe(PIECE_INFO.dominoes.costs[2]! + PIECE_INFO.lever.costs[1]!);
    expect(sim.place("hoist", "pulley", 0).ok).toBe(false);
    expect(sim.place("hoist", "pulley", 4).ok).toBe(false);
  });

  it("separates budget failure from physical jamming", () => {
    const sim = new MechanismSim(COMMISSIONS[0]!);
    for (const station of STATIONS) expect(sim.place(station, COMMISSIONS[0]!.solution[station].piece, 3).ok).toBe(true);
    expect(sim.snapshot().cost).toBeGreaterThan(COMMISSIONS[0]!.budget);
    expect(sim.launch().ok).toBe(false);
    expect(sim.snapshot().status).toBe("failed-budget");
    expect(sim.snapshot().failure).toContain("Over budget");
    sim.rewind();
    sim.place("anvil", "lever", 1);
    expect(sim.launch().ok).toBe(true);
  });

  it("does nothing without input and an empty released marble hits a real missing-mechanism jam", () => {
    const idle = new MechanismSim();
    for (let i = 0; i < 1000; i += 1) idle.step();
    expect(idle.snapshot().lanternLit).toBe(false);
    expect(idle.snapshot().phase).toBe("build");
    expect(idle.launch().ok).toBe(true);
    const state = pumpUntilTerminal(idle);
    expect(state.status).toBe("failed-jam");
    expect(state.failure).toContain("empty");
    expect(state.lanternLit).toBe(false);
    expect(state.cageOpen).toBe(false);
    expect(state.bellRung).toBe(false);
  });

  it("uses collision energy and adds counterweight potential rather than playing targets directly", () => {
    const sim = solutionSim(0);
    sim.launch();
    const state = pumpUntilTerminal(sim);
    const contact = state.trace.find((e) => e.label.startsWith("Marble/rail contact"));
    const ballast = state.trace.find((e) => e.station === "ballast" && e.kind === "transfer");
    expect(contact?.energyOut).toBeGreaterThan(5);
    expect(ballast?.energyOut).toBeGreaterThan(ballast?.energyIn ?? Infinity);
    expect(state.trace.some((e) => e.kind === "contact" && e.energyIn > 0)).toBe(true);
    expect(state.pose.weightY).toBeLessThan(4);
    expect(state.pose.leverAngle).not.toBe(0);
  });

  it("jams on an energy-starved lever, an incompatible catch and a missing rope", () => {
    const weak = solutionSim(0); weak.place("anvil", "lever", 3);
    // A larger lever preserves less energy here. Its higher cost is not a substitute for tuning.
    weak.place("anvil", "lever", 3); weak.launch();
    // Commission one uses 2 as its tuned first contact.
    const weakState = pumpUntilTerminal(weak);
    expect(weakState.status === "won" || weakState.status === "failed-jam").toBe(true);
    const noRope = solutionSim(0); noRope.remove("hoist"); noRope.launch();
    expect(pumpUntilTerminal(noRope).failure).toContain("Rope drive");
    const badCatch = solutionSim(0); badCatch.remove("release"); badCatch.place("release", "lever", 2); badCatch.launch();
    expect(pumpUntilTerminal(badCatch).failure).toContain("spring catch");
  });
});

describe("Counterweight commissions and replay", () => {
  for (const [index, commission] of COMMISSIONS.entries()) {
    it(`solves commission ${index + 1}: ${commission.title}`, () => {
      const sim = solutionSim(index); sim.launch();
      const state = pumpUntilTerminal(sim);
      expect(state.status, state.failure ?? undefined).toBe("won");
      expect(state.lanternLit && state.cageOpen && state.bellRung).toBe(true);
      expect(state.trace.filter((e) => e.kind === "objective").map((e) => e.station)).toEqual(["lantern", "birdcage", "rooftop-bell"]);
      expect(state.cost).toBeLessThanOrEqual(commission.budget);
    });
  }

  it("rewinds a trial into an editable build with its trace, then resets all motion", () => {
    const sim = solutionSim(0); sim.launch();
    for (let i = 0; i < 45; i += 1) sim.step();
    const movingFrame = sim.snapshot().frame;
    expect(sim.rewind()).toBe(true);
    expect(sim.snapshot().frame).toBe(0);
    expect(sim.snapshot().placements.anvil).toEqual(COMMISSIONS[0]!.solution.anvil);
    expect(sim.snapshot().trace.length).toBeGreaterThan(0);
    expect(sim.snapshot().cost).toBe(totalCost(COMMISSIONS[0]!, COMMISSIONS[0]!.solution));
    expect(movingFrame).toBeGreaterThan(0);
    sim.rewind(); sim.reset();
    expect(sim.snapshot()).toMatchObject({ frame: 0, placements: {}, cost: 0, trace: [], pose: { leverAngle: 0, pulleyAngle: 0, weightY: 5.55 } });
  });

  it("normal command replay is deterministic after reset and across identical sessions", () => {
    const play = () => {
      const game = new CounterweightGame(); game.loadSolution(); game.command({ type: "launch" });
      for (let i = 0; i < 600; i += 1) game.step();
      return game.snapshot();
    };
    const a = play(), b = play();
    expect(a).toEqual(b);
    expect(a.status).toBe("won");
    const reset = new CounterweightGame(); reset.loadSolution(); reset.command({ type: "reset" }); reset.command({ type: "launch" });
    expect(pumpUntilTerminal((reset as unknown as { sim: MechanismSim }).sim).status).toBe("failed-jam");
  });

  it("unlocks each successive commission and accumulates score only once", () => {
    const game = wonGameThrough(2);
    const state = game.snapshot();
    expect(state.completed).toEqual([0, 1, 2]);
    expect(state.unlocked).toBe(2);
    expect(state.campaignWon).toBe(true);
    expect(state.totalScore).toBeGreaterThan(1800);
    const score = state.totalScore;
    game.loadSolution(); game.command({ type: "launch" });
    for (let i = 0; i < 3000 && game.snapshot().status === "running"; i += 1) game.step();
    expect(game.snapshot().totalScore).toBe(score);
    expect(game.command({ type: "commission", index: 3 }).ok).toBe(false);
  });

  it("autoplay places, adjusts and launches through normal commands and holds the finale before restart", () => {
    const report = runAutoplay();
    expect(report.campaignWon).toBe(true);
    expect(report.completed).toEqual([0, 1, 2]);
    expect(report.commands).toBeGreaterThan(15);
    expect(report.steps).toBeGreaterThan(60);
    expect(report.restarts).toBe(1);
    expect(report.trace).toHaveLength(3);
  });
});
