import { habitatCount, plotById, speciesCount, type EcologyState, type ToolId } from "./data.ts";

export interface PlannedAction {
  readonly tool: ToolId;
  readonly plotId: string;
}

/**
 * A cautious field guide, not a privileged tick/resource injector. All of its
 * commands go through the same fixed-step queue and legality checks as a human.
 */
export function autoplayAction(state: EcologyState): PlannedAction | null {
  if (!state.channels[0]) return { tool: "water", plotId: "old-spring" };
  if (!state.habitats.some((habitat) => habitat.plotId === "clover-rise")) return { tool: "meadow", plotId: "clover-rise" };
  if (!state.habitats.some((habitat) => habitat.plotId === "sunflower-bank")) return { tool: "meadow", plotId: "sunflower-bank" };
  if (speciesCount(state, "pollinator") < 2) return { tool: "pollinator", plotId: "clover-rise" };
  if (!state.channels[1]) return { tool: "water", plotId: "chalk-ford" };
  if (state.stage < 1) return null;
  if (!state.channels[2]) return { tool: "water", plotId: "alder-run" };
  if (!state.habitats.some((habitat) => habitat.plotId === "alder-crown")) return { tool: "tree", plotId: "alder-crown" };
  if (speciesCount(state, "herbivore") < 1) return { tool: "herbivore", plotId: "clover-rise" };
  if (state.stage < 2) return null;
  if (!state.habitats.some((habitat) => habitat.plotId === "fen-mouth")) return { tool: "marsh", plotId: "fen-mouth" };
  if (speciesCount(state, "herbivore") < 2) return { tool: "herbivore", plotId: "clover-rise" };
  if (speciesCount(state, "predator") < 1) return { tool: "predator", plotId: "alder-crown" };
  // Add forage only when actual biomass or herd reproduction needs it.
  if (!state.habitats.some((habitat) => habitat.plotId === "honey-field") && state.habitats.reduce((sum, habitat) => sum + habitat.vegetation, 0) / state.habitats.length < 59) return { tool: "meadow", plotId: "honey-field" };
  if (!state.habitats.some((habitat) => habitat.plotId === "ochre-reeds") && state.elapsed > 135 && state.habitats.reduce((sum, habitat) => sum + habitat.moisture, 0) / state.habitats.length < 0.72) return { tool: "marsh", plotId: "ochre-reeds" };
  return null;
}

import { HearthwildSimulation } from "./simulation.ts";

export function runAutoplay(seed: number, maxSteps: number): HearthwildSimulation {
  const sim = new HearthwildSimulation(seed);
  for (let index = 0; index < maxSteps && sim.state.phase === "playing"; index += 1) {
    if (index % 45 === 0) {
      const action = autoplayAction(sim.state);
      if (action && plotById(action.plotId)) sim.queue(action.tool, action.plotId);
    }
    sim.step();
  }
  return sim;
}
