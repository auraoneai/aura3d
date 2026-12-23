import { describe, expect, it } from "vitest";
import { COMMISSIONS, DEFAULT_SEED, FAULT_RULES, STEP_SECONDS, faultOf } from "../../../apps/showcase-trinketworks/src/commissions.js";
import { GEAR_MODULE, WorkshopSimulation, createReplay, deterministicChecksum, type InputCommand } from "../../../apps/showcase-trinketworks/src/simulation.js";
import { WorkshopTechnician } from "../../../apps/showcase-trinketworks/src/technician.js";

function command(sim: WorkshopSimulation, next: InputCommand): void { sim.input(next); sim.step(); }
function restore(sim: WorkshopSimulation): void {
  const initial = sim.state();
  for (let part = 0; part < initial.parts.length; part++) {
    command(sim, { type: "inspect", part });
    while (faultOf(sim.state().parts[part]!.damage) !== null) {
      const fault = faultOf(sim.state().parts[part]!.damage)!;
      command(sim, { type: "tool", part, tool: FAULT_RULES[fault].tool });
      expect(sim.state().frame).toBeLessThan(850);
    }
  }
  command(sim, { type: "finish", finish: sim.spec.finish });
  command(sim, { type: "fit" });
}
function fit(sim: WorkshopSimulation, teeth: readonly number[] = sim.spec.solution, align = true): void {
  teeth.forEach((count, slot) => command(sim, { type: "gear", slot, teeth: count as 8 }));
  if (align) sim.state().gears.forEach((gear, slot) => {
    while (gear.spacingError > 0.00001) { command(sim, { type: "adjust", slot, control: "spacing", direction: -1 }); gear = sim.state().gears[slot]!; }
    while (gear.alignmentError > 0.00001) { command(sim, { type: "adjust", slot, control: "alignment", direction: -1 }); gear = sim.state().gears[slot]!; }
  });
  for (let turn = 0; turn < 8; turn++) command(sim, { type: "wind" });
}
function corrected(commission = 0): WorkshopSimulation {
  const sim = new WorkshopSimulation(DEFAULT_SEED, commission);
  restore(sim); fit(sim);
  return sim;
}
function botRun(steps = 18000): WorkshopSimulation {
  const sim = new WorkshopSimulation();
  const bot = new WorkshopTechnician(sim, 24);
  for (let frame = 0; frame < steps && sim.state().phase !== "closed"; frame++) {
    for (const input of bot.step()) sim.input(input);
    sim.step();
  }
  return sim;
}

describe("Trinketworks: repairs have mechanical and visual meaning", () => {
  it("requires an actual component, supported tool, valid finish and actual stocked gear", () => {
    const sim = new WorkshopSimulation();
    expect(sim.input({ type: "inspect", part: -1 }).accepted).toBe(false);
    expect(sim.input({ type: "tool", tool: "polish" as "brush", part: 0 }).accepted).toBe(false);
    expect(sim.input({ type: "gear", slot: 8, teeth: 16 }).accepted).toBe(false);
    expect(sim.input({ type: "gear", slot: 0, teeth: 40 as 16 }).accepted).toBe(false);
    expect(sim.input({ type: "finish", finish: "gold" as "celadon-enamel" }).accepted).toBe(false);
    expect(sim.state().queued).toHaveLength(0);
    sim.input({ type: "master repair" } as unknown as InputCommand);
    expect(() => sim.step(0.1)).toThrow(RangeError);
    expect(sim.state().parts.every((p) => !p.identified)).toBe(true);
  });

  it("inspection identifies real faults without repairing them", () => {
    const sim = new WorkshopSimulation();
    const before = sim.state().parts[0]!.damage;
    command(sim, { type: "inspect", part: 0 });
    expect(sim.state().parts[0]!.identified).toBe(true);
    expect(sim.state().parts[0]!.damage).toEqual(before);
    expect(sim.lastAction.message).toContain("Grime");
    expect(sim.state().score).toBeNull();
  });

  it("wrong tools never satisfy another component fault, and excessive hammering creates a dent", () => {
    const sim = new WorkshopSimulation();
    const initial = sim.state().parts[0]!.damage;
    command(sim, { type: "tool", part: 0, tool: "mallet" });
    expect(sim.state().parts[0]!.identified).toBe(false);
    expect(sim.state().parts[0]!.damage[0]).toBe(initial[0]);
    expect(sim.state().parts[0]!.damage[1]).toBeGreaterThan(initial[1]);
    expect(sim.state().faultyActions).toBe(1);
    // The mallet only restores the dent once the active grime fault is brushed away;
    // hammering through grime is exactly the wrong-tool mishap asserted above.
    while ((sim.state().parts[0]!.damage[0] ?? 0) > 0.07) command(sim, { type: "tool", part: 0, tool: "brush" });
    while ((sim.state().parts[0]!.damage[1] ?? 0) > 0.07) command(sim, { type: "tool", part: 0, tool: "mallet" });
    const restoredDent = sim.state().parts[0]!.damage[1]!;
    command(sim, { type: "tool", part: 0, tool: "mallet" });
    expect(sim.state().parts[0]!.damage[1]).toBeGreaterThan(restoredDent);
  });

  it("follows grime → brush, dent → mallet, burr → file and stops gaining repair credit when complete", () => {
    const sim = new WorkshopSimulation();
    const observed: string[] = [];
    command(sim, { type: "inspect", part: 3 });
    for (let steps = 0; steps < 20; steps++) {
      const part = sim.state().parts[3]!;
      const fault = faultOf(part.damage);
      if (!fault) break;
      observed.push(FAULT_RULES[fault].tool);
      command(sim, { type: "tool", part: 3, tool: FAULT_RULES[fault].tool });
    }
    expect(observed).toEqual(["brush", "brush", "mallet", "mallet", "mallet", "mallet", "file", "file", "file"]);
    expect(faultOf(sim.state().parts[3]!.damage)).toBeNull();
    expect(sim.lastAction.event).toBe("restored");
    const credit = sim.state().repairs;
    command(sim, { type: "tool", part: 3, tool: "brush" });
    expect(sim.state().repairs).toBe(credit);
    expect(sim.state().faultyActions).toBe(1);
  });

  it("material choice changes mechanics and fidelity; leaving the finish unset changes both", () => {
    const sim = corrected();
    expect(sim.analyzeGears().meshing).toBe(true);
    const chosen = sim.analyzeGears();
    sim.input({ type: "finish", finish: "moss-felt" }); sim.step();
    const wrong = sim.analyzeGears();
    expect(wrong.speed).not.toBe(chosen.speed);
    command(sim, { type: "test" });
    sim.runUntil((s) => s.phase === "result", 600);
    expect(sim.state().score!.fidelity).toBeLessThan(100);
  });
});

describe("Trinketworks: physical gear and spring assemblies", () => {
  it("cannot test an empty assembly or an insufficiently wound clutch", () => {
    const sim = new WorkshopSimulation();
    command(sim, { type: "test" });
    expect(sim.state().phase).toBe("restore");
    command(sim, { type: "gear", slot: 0, teeth: 16 });
    command(sim, { type: "gear", slot: 1, teeth: 16 });
    command(sim, { type: "wind" });
    command(sim, { type: "wind" });
    command(sim, { type: "test" });
    expect(sim.state().phase).toBe("restore");
    expect(sim.lastAction.message.toLowerCase()).toContain("wind");
  });

  it("uses the common module to calculate pitch-centre distance and rejects bad mesh", () => {
    expect(GEAR_MODULE * (16 + 16) / 2).toBeCloseTo(0.128);
    const exact = corrected();
    expect(exact.analyzeGears().efficiency).toBeGreaterThan(0.9);
    const bad = corrected();
    command(bad, { type: "adjust", slot: 0, control: "spacing", direction: 1 });
    command(bad, { type: "adjust", slot: 0, control: "spacing", direction: 1 });
    command(bad, { type: "adjust", slot: 0, control: "alignment", direction: 1 });
    command(bad, { type: "adjust", slot: 0, control: "alignment", direction: 1 });
    expect(bad.analyzeGears().issues.some((issue) => issue.includes("spacing"))).toBe(true);
    command(bad, { type: "test" });
    bad.runUntil((s) => s.phase === "result", 200);
    expect(bad.state().score!.functionality).toBeLessThan(48);
    expect(bad.state().score!.passed).toBe(false);
  });

  it("rejects over/under-geared assemblies and computes alternating external-gear reversals", () => {
    const fast = corrected();
    command(fast, { type: "gear", slot: 1, teeth: 8 });
    const report = fast.analyzeGears();
    expect(report.torque).toBeLessThan(fast.spec.torque[0]);
    expect(report.speed).toBeGreaterThan(fast.spec.speed[1]);
    expect(report.direction).toBe(-1);
    const turtle = corrected(2);
    expect(turtle.spec.solution).toHaveLength(3);
    expect(turtle.analyzeGears().direction).toBe(1);
    command(turtle, { type: "gear", slot: 1, teeth: 12 });
    expect(turtle.analyzeGears().torque).toBeLessThan(turtle.spec.torque[0]);
    expect(turtle.analyzeGears().direction).toBe(1);
  });

  it("a repaired, correctly material-matched mechanism actually performs", () => {
    for (let index = 0; index < COMMISSIONS.length; index++) {
      const sim = corrected(index);
      command(sim, { type: "test" });
      sim.runUntil((state) => state.phase === "result", 600);
      expect(sim.state().performance!.elapsed).toBeGreaterThanOrEqual(8);
      expect(sim.state().performance!.distance).toBeGreaterThan(0);
      expect(sim.state().score!.total).toBeGreaterThanOrEqual(62);
      expect(sim.state().score!.passed).toBe(true);
    }
  });

  it("unrepaired load-bearing parts reduce drive and can stall the toy", () => {
    const sim = new WorkshopSimulation(DEFAULT_SEED, 1);
    fit(sim);
    command(sim, { type: "test" });
    sim.runUntil((state) => state.phase === "result", 300);
    expect(sim.state().score!.passed).toBe(false);
    expect(sim.state().performance!.elapsed).toBeLessThan(8);
  });

  it("uninstalled gears do not rotate under wind alone", () => {
    const sim = new WorkshopSimulation(DEFAULT_SEED, 2);
    command(sim, { type: "restart" });
    expect(sim.state().gears.every((gear) => gear.teeth === null)).toBe(true);
    expect(sim.state().phase).toBe("restore");
    expect(sim.analyzeGears().complete).toBe(false);
    expect(sim.analyzeGears().speed).toBe(0);
    expect(sim.state().parts.some((part) => part.damage.some((value) => value > 0.1))).toBe(true);
  });
});

describe("Trinketworks: commissions, fail states and deterministic replays", () => {
  it("disallows skipping a failed commission and retries it with restored past scores", () => {
    const sim = corrected();
    command(sim, { type: "test" });
    sim.runUntil((state) => state.phase === "result", 600);
    command(sim, { type: "restart" });
    expect(sim.state().phase).toBe("restore");
    command(sim, { type: "test" });
    sim.runUntil((state) => state.phase === "result", 600);
    expect(sim.state().score!.passed).toBe(false);
    command(sim, { type: "next" });
    expect(sim.state().phase).toBe("result");
    expect(sim.state().commission).toBe(0);
    command(sim, { type: "restart" });
    expect(sim.state().phase).toBe("restore");
  });

  it("confirming the second shaft and the finish is legally possible only through ordinary commands", () => {
    const sim = corrected();
    expect(sim.spec.id).toBe("sparrow");
    expect(sim.state().parts.every((part) => part.identified)).toBe(true);
    expect(sim.state().gears.every((gear) => gear.teeth !== null)).toBe(true);
    expect(sim.state().finish).toBe(sim.spec.finish);
    command(sim, { type: "test" });
    sim.runUntil((state) => state.phase === "result", 600);
    command(sim, { type: "next" });
    expect(sim.spec.id).toBe("mouse");
    expect(sim.state().score).toBeNull();
    expect(sim.state().scores).toHaveLength(1);
  });

  it("exhausting a customer's clock creates a failed result and permits a normal restart", () => {
    const sim = new WorkshopSimulation();
    for (let tick = 0; tick < Math.ceil(sim.spec.allowedSeconds / STEP_SECONDS) + 5; tick++) sim.step();
    expect(sim.state().phase).toBe("result");
    expect(sim.state().score!.passed).toBe(false);
    command(sim, { type: "restart" });
    expect(sim.state().phase).toBe("restore");
    expect(sim.state().frame).toBeGreaterThan(5);
    expect(sim.state().elapsed).toBe(0);
  });

  it("the same seeded commands and ticks have the same exact state checksum", () => {
    const a = new WorkshopSimulation(123456);
    const b = new WorkshopSimulation(123456);
    for (let tick = 0; tick < 80; tick++) {
      if (tick === 0) { a.input({ type: "inspect", part: 0 }); b.input({ type: "inspect", part: 0 }); }
      if ([2, 20, 35].includes(tick)) { a.input({ type: "tool", tool: "brush", part: 0 }); b.input({ type: "tool", tool: "brush", part: 0 }); }
      a.step(); b.step();
    }
    expect(a.rngState).toBe(b.rngState);
    expect(deterministicChecksum(a)).toBe(deterministicChecksum(b));
    expect(deterministicChecksum(a)).not.toBe(deterministicChecksum(new WorkshopSimulation(123457)));
  });

  it("records and replays all command sequences including next commission transitions", () => {
    const sim = new WorkshopSimulation(DEFAULT_SEED);
    const bot = new WorkshopTechnician(sim, 1);
    for (let tick = 0; tick < 7000 && sim.state().phase !== "closed"; tick++) { bot.step().forEach((cmd) => sim.input(cmd)); sim.step(); }
    const replay = createReplay(sim.replay());
    expect(replay.state().phase).toBe("closed");
    expect(deterministicChecksum(replay)).toBe(deterministicChecksum(sim));
    expect(replay.replay().frames).toBe(sim.replay().frames);
  });

  it("different seeded damage draws require the same competent repair strategy, not impossible pixel guessing", () => {
    for (const seed of [0, 1, 77, 0xffffffff]) {
      const sim = new WorkshopSimulation(seed);
      const bot = new WorkshopTechnician(sim, 2);
      for (let ticks = 0; ticks < 9000 && sim.state().commission === 0 && sim.state().phase !== "closed"; ticks++) { bot.step().forEach((cmd) => sim.input(cmd)); sim.step(); }
      expect(sim.state().commission).toBe(1);
    }
  });

  it("ordinary-input autoplay completes all three commissions and the workshop", () => {
    const sim = botRun();
    expect(sim.state().phase).toBe("closed");
    expect(sim.state().scores).toHaveLength(3);
    expect(sim.state().scores.every((score) => score.passed)).toBe(true);
    expect(sim.state().scores.map((score) => score.commission)).toEqual(COMMISSIONS.map((spec) => spec.toyName));
  });

  it("a seed does not advance simulation without fixed steps, and queued inputs apply in insertion order", () => {
    const sim = new WorkshopSimulation(71);
    const rng = sim.rngState;
    sim.snapshot();
    expect(sim.rngState).toBe(rng);
    sim.input({ type: "tool", part: 0, tool: "brush" });
    sim.input({ type: "tool", part: 0, tool: "mallet" });
    expect(sim.state().frame).toBe(0);
    sim.step();
    expect(sim.state().frame).toBe(1);
    expect(sim.state().faultyActions).toBe(1);
  });
});
