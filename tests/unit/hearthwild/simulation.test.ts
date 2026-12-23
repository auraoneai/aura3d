import { describe, expect, it } from "vitest";
import {
  PLOTS,
  RULES,
  TICK_RATE,
  balanceGoals,
  habitatCount,
  hasWaterAccess,
  plotById,
  speciesCount
} from "../../../apps/showcase-hearthwild/src/data.ts";
import {
  HearthwildSimulation,
  applyAction,
  createInitialState,
  replaySimulation
} from "../../../apps/showcase-hearthwild/src/simulation.ts";
import { autoplayAction } from "../../../apps/showcase-hearthwild/src/bot.ts";

const seed = 0x48454152;

function steps(sim: HearthwildSimulation, count: number): void {
  for (let index = 0; index < count; index += 1) sim.step();
}

function establishChalkbrook(sim: HearthwildSimulation): void {
  expect(sim.apply("water", "old-spring").ok).toBe(true);
  expect(sim.apply("meadow", "clover-rise").ok).toBe(true);
  expect(sim.apply("meadow", "sunflower-bank").ok).toBe(true);
  expect(sim.apply("pollinator", "clover-rise").ok).toBe(true);
  expect(sim.state.stage).toBe(1);
}

function establishAlder(sim: HearthwildSimulation): void {
  establishChalkbrook(sim);
  expect(sim.apply("water", "chalk-ford").ok).toBe(true);
  expect(sim.apply("tree", "alder-crown").ok).toBe(true);
  expect(sim.apply("herbivore", "clover-rise").ok).toBe(true);
  expect(sim.state.stage).toBe(2);
  expect(sim.apply("water", "alder-run").ok).toBe(true);
  expect(sim.apply("marsh", "fen-mouth").ok).toBe(true);
  expect(sim.apply("herbivore", "sunflower-bank").ok).toBe(true);
  expect(sim.apply("predator", "alder-crown").ok).toBe(true);
}

function botRun(): HearthwildSimulation {
  const sim = new HearthwildSimulation(seed);
  for (let index = 0; index < RULES.totalSeconds * TICK_RATE && sim.state.phase === "playing"; index += 1) {
    if (index % 45 === 0) {
      const action = autoplayAction(sim.state);
      if (action) sim.queue(action.tool, action.plotId);
    }
    sim.step();
  }
  return sim;
}

describe("Hearthwild deterministic ecological simulation", () => {
  it("wins an entire season through real habitat/creature interactions, not elapsed time", () => {
    const sim = botRun();
    expect(sim.state.phase, JSON.stringify(sim.state, null, 2)).toBe("won");
    expect(sim.state.elapsed).toBeGreaterThan(45);
    expect(sim.state.elapsed).toBeLessThanOrEqual(RULES.totalSeconds);
    expect(sim.state.stability).toBe(RULES.balanceHoldSeconds);
    expect(sim.state.totalPollination).toBeGreaterThan(10);
    expect(sim.state.creatures.some((creature) => creature.species === "herbivore" && ["browsing", "drinking", "fleeing", "resting"].includes(creature.behavior))).toBe(true);
    expect(sim.state.creatures.some((creature) => creature.species === "predator")).toBe(true);
    expect(habitatCount(sim.state, "marsh")).toBeGreaterThan(0);
    expect(sim.state.seeds).toBeGreaterThanOrEqual(0);
  });

  it("fails the unbuilt watershed when the four-minute season expires", () => {
    const sim = new HearthwildSimulation(seed);
    steps(sim, RULES.totalSeconds * TICK_RATE);
    expect(sim.state.phase).toBe("lost");
    expect(sim.state.elapsed).toBe(RULES.totalSeconds);
    expect(sim.state.resultReason).toContain("season ended");
    expect(sim.apply("water", "old-spring").ok).toBe(false);
  });

  it("opens the districts only through completed ecological prerequisites", () => {
    const sim = new HearthwildSimulation(seed);
    expect(sim.apply("tree", "alder-crown").ok).toBe(false);
    expect(sim.apply("predator", "alder-run").ok).toBe(false);
    establishChalkbrook(sim);
    expect(sim.state.stage).toBe(1);
    const before = sim.state.seeds;
    expect(sim.apply("water", "chalk-ford").ok).toBe(true);
    expect(sim.apply("tree", "alder-crown").ok).toBe(true);
    expect(sim.apply("herbivore", "clover-rise").ok).toBe(true);
    expect(sim.state.stage).toBe(2);
    expect(sim.state.seeds).toBe(before + RULES.rewardByStage[1] - 17);
    expect(sim.apply("water", "alder-run").ok).toBe(true);
    expect(applyAction(sim.state, "marsh", "ochre-reeds").ok).toBe(false);
    expect(applyAction(sim.state, "marsh", "fen-mouth").ok).toBe(true);
  });

  it("enforces contiguous flow, wet roots, resources and carrying capacities without negative tokens", () => {
    const sim = new HearthwildSimulation(seed);
    expect(sim.apply("water", "alder-run").ok).toBe(false);
    const initial = sim.state.seeds;
    expect(sim.apply("water", "old-spring").ok).toBe(true);
    expect(sim.state.seeds).toBe(initial - RULES.channelCosts[0]);
    expect(sim.apply("water", "old-spring").ok).toBe(false);
    expect(sim.state.seeds).toBe(initial - RULES.channelCosts[0]);
    expect(sim.apply("marsh", "clover-rise").ok).toBe(false);
    expect(applyAction(sim.state, "marsh", "ochre-reeds").ok).toBe(false);
    sim.state.seeds = 0;
    expect(sim.apply("meadow", "sunflower-bank").ok).toBe(false);
    expect(sim.state.seeds).toBe(0);
    const full = createInitialState(seed);
    full.stage = 2;
    full.seeds = 99;
    for (const plot of PLOTS.filter((candidate) => candidate.column === 3)) {
      full.habitats.push({ plotId: plot.id, kind: "marsh", moisture: 0.9, vegetation: 60, maturity: 0.7, pollination: 0, age: 10, filtering: 0.5, lastGrazed: -1, lastPollinated: -1 });
    }
    expect(applyAction(full, "marsh", "fen-mouth").ok).toBe(false);
    full.creatures.push({ id: 999, species: "predator", x: 0, z: 0, heading: 0, energy: 1, age: 1, behavior: "resting", targetPlot: null, huntCooldown: 0, breedClock: 0, birth: 1 });
    // No prey means no predator even when a test supplies resources.
    expect(applyAction(full, "predator", "old-spring").ok).toBe(false);
  });

  it("makes water legality, growth, grazing and pollination observable", () => {
    const sim = new HearthwildSimulation(seed);
    const dryPlot = plotById("alder-crown")!;
    expect(hasWaterAccess(sim.state, dryPlot)).toBe(false);
    // Isolated water test: grant district access without bypassing the water rule.
    sim.state.stage = 1;
    expect(sim.apply("meadow", "alder-crown").ok).toBe(true);
    sim.apply("water", "old-spring");
    sim.apply("water", "chalk-ford");
    expect(hasWaterAccess(sim.state, dryPlot)).toBe(true);
    sim.apply("meadow", "clover-rise");
    sim.apply("pollinator", "clover-rise");
    const moistureBefore = sim.state.habitats[0].moisture;
    const biomassBefore = sim.state.habitats[0].vegetation;
    steps(sim, 15 * TICK_RATE);
    expect(sim.state.habitats[0].moisture).toBeGreaterThan(moistureBefore);
    expect(sim.state.habitats[0].maturity).toBeGreaterThanOrEqual(0.46);
    expect(sim.state.habitats.some((habitat) => habitat.pollination > 0)).toBe(true);
    expect(sim.state.totalPollination).toBeGreaterThan(0);
    expect(sim.state.habitats[0].vegetation).toBeGreaterThan(biomassBefore);
  });

  it("hungry predators consume actual deer rather than displaying an AI label", () => {
    const sim = new HearthwildSimulation(seed);
    establishAlder(sim);
    const herdBefore = speciesCount(sim.state, "herbivore");
    expect(sim.apply("predator", "sunflower-bank").ok).toBe(true);
    const fox = sim.state.creatures.find((creature) => creature.species === "predator")!;
    fox.energy = 0.4;
    steps(sim, 32 * TICK_RATE);
    expect(sim.state.totalPredation).toBeGreaterThan(0);
    expect(speciesCount(sim.state, "herbivore")).toBeLessThan(herdBefore);
    expect(sim.state.phase).toBe("lost");
    expect(fox.energy).toBeGreaterThan(0.4);
  });

  it("is reproducible per seed and exactly reproducible from a recorded action log", () => {
    const sim = new HearthwildSimulation(seed);
    for (let tick = 0; tick < 1450; tick += 1) {
      if (tick % 45 === 0) {
        const action = autoplayAction(sim.state);
        if (action) sim.queue(action.tool, action.plotId);
      }
      sim.step();
      if (sim.state.phase !== "playing") break;
    }
    expect(replaySimulation(sim.replay()).state).toEqual(sim.state);
    const reset = new HearthwildSimulation(seed);
    establishAlder(reset);
    steps(reset, 220);
    const baseline = structuredClone(reset.state);
    reset.reset();
    establishAlder(reset);
    steps(reset, 220);
    expect(reset.state).toEqual(baseline);
    reset.reset();
    expect(reset.state).toEqual(createInitialState(seed));
  });

  it("rejects malformed or unbounded replay logs", () => {
    const badSeed = { game: "hearthwild", schema: "hearthwild-replay/1", seed: -1, steps: 1, actions: [] } as const;
    expect(() => replaySimulation(badSeed)).toThrow();
    const badAction = { game: "hearthwild", schema: "hearthwild-replay/1", seed, steps: 2, actions: [{ tool: "water", plotId: "missing", tick: -1 }] } as const;
    expect(() => replaySimulation(badAction)).toThrow();
  });

  it("distinguishes a living food web from a merely full objective checklist", () => {
    const sim = new HearthwildSimulation(seed);
    establishAlder(sim);
    for (const habitat of sim.state.habitats) {
      habitat.maturity = 0.8;
      habitat.vegetation = 20;
    }
    const goals = balanceGoals(sim.state);
    expect(goals.meadow).toBe(true);
    expect(goals.canopy).toBe(true);
    expect(goals.marsh).toBe(true);
    expect(goals.vitality).toBe(false);
    expect(goals.averageBiomass).toBeLessThan(RULES.minimumBiomass);
    const before = sim.state.elapsed;
    steps(sim, 10 * TICK_RATE);
    expect(sim.state.phase).toBe("playing");
    expect(sim.state.elapsed - before).toBe(10);
  });
});
