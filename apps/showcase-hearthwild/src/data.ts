/** Shared, frozen data. No renderer or browser dependencies belong here. */
export const TICK_RATE = 30;
export const FIXED_DT = 1 / TICK_RATE;
export const SEED = 0x48454152;
export const REPLAY_SCHEMA = "hearthwild-replay/1";

export type ToolId = "water" | "meadow" | "tree" | "marsh" | "pollinator" | "herbivore" | "predator";
export type HabitatKind = "meadow" | "tree" | "marsh";
export type Species = "pollinator" | "herbivore" | "predator";
export type CreatureBehavior = "seeking nectar" | "pollinating" | "browsing" | "drinking" | "resting" | "fleeing" | "stalking" | "hunting" | "seeking water";
export type Phase = "playing" | "won" | "lost";
export type DistrictId = "chalkbrook" | "alder-hollow" | "amber-fen";
export type Weather = "clear" | "dry spell" | "soft rain";

export interface PlotDefinition {
  readonly id: string;
  readonly name: string;
  readonly column: number;
  readonly row: number;
  readonly district: DistrictId;
  readonly channel?: 0 | 1 | 2 | 3;
}

/** Three connected districts share one continuous, west-to-east watercourse. */
export const PLOTS: readonly PlotDefinition[] = Object.freeze([
  { id: "clover-rise", name: "Clover Rise", column: 0, row: 0, district: "chalkbrook" },
  { id: "sunflower-bank", name: "Sunflower Bank", column: 1, row: 0, district: "chalkbrook" },
  { id: "alder-crown", name: "Alder Crown", column: 2, row: 0, district: "alder-hollow" },
  { id: "willow-copse", name: "Willow Copse", column: 3, row: 0, district: "amber-fen" },
  { id: "old-spring", name: "Old Spring", column: 0, row: 1, district: "chalkbrook", channel: 0 },
  { id: "chalk-ford", name: "Chalk Ford", column: 1, row: 1, district: "chalkbrook", channel: 1 },
  { id: "alder-run", name: "Alder Run", column: 2, row: 1, district: "alder-hollow", channel: 2 },
  { id: "fen-mouth", name: "Fen Mouth", column: 3, row: 1, district: "amber-fen", channel: 3 },
  { id: "seed-orchard", name: "Seed Orchard", column: 0, row: 2, district: "chalkbrook" },
  { id: "honey-field", name: "Honey Field", column: 1, row: 2, district: "chalkbrook" },
  { id: "sage-terrace", name: "Sage Terrace", column: 2, row: 2, district: "alder-hollow" },
  { id: "ochre-reeds", name: "Ochre Reeds", column: 3, row: 2, district: "amber-fen" }
]);

export const DISTRICTS = Object.freeze([
  { id: "chalkbrook" as const, numeral: "I", name: "Chalkbrook", subtitle: "Wake the sleeping spring", color: "#a8b98a" },
  { id: "alder-hollow" as const, numeral: "II", name: "Alder Hollow", subtitle: "Give the woodland a canopy", color: "#769473" },
  { id: "amber-fen" as const, numeral: "III", name: "Amber Fen", subtitle: "Close the living loop", color: "#c3a06a" }
]);

export interface ToolDefinition {
  readonly id: ToolId;
  readonly label: string;
  readonly subtitle: string;
  readonly key: string;
  readonly cost: number;
  readonly family: "WATER" | "SOW" | "WELCOME";
  readonly description: string;
}

export const TOOLS: readonly ToolDefinition[] = Object.freeze([
  { id: "water", label: "Open water", subtitle: "Channel · connected", key: "1", cost: 6, family: "WATER", description: "Open the next channel. Flow must begin at Old Spring, then cross the next gate downstream." },
  { id: "meadow", label: "Wild meadow", subtitle: "Nectar · forage", key: "2", cost: 4, family: "SOW", description: "Sage and coral flowers support pollinators. Pair with trees to shelter grazers." },
  { id: "tree", label: "Alder grove", subtitle: "Canopy · shelter", key: "3", cost: 7, family: "SOW", description: "Alder grows over time, providing browse and shelter through drought." },
  { id: "marsh", label: "Soft marsh", subtitle: "Filter · refuge", key: "4", cost: 5, family: "SOW", description: "Wet roots filter chalk, retain water and protect nearby soil in a dry spell." },
  { id: "pollinator", label: "Bumblebees", subtitle: "Two · pollinate", key: "5", cost: 6, family: "WELCOME", description: "Two pollinators visit living flowers. Their visits increase nectar and seed renewal." },
  { id: "herbivore", label: "Roe deer", subtitle: "One · browse", key: "6", cost: 5, family: "WELCOME", description: "A deer browses on living plants. Too many grazers can strip a meadow." },
  { id: "predator", label: "Wood fox", subtitle: "One · regulator", key: "7", cost: 9, family: "WELCOME", description: "A fox hunts hungry deer and reduces grazing pressure nearby. A depleted herd cannot support it." }
]);

export const RULES = Object.freeze({
  totalSeconds: 240,
  startingSeeds: 68,
  balanceHoldSeconds: 22,
  // Goals are checks over the actual ecological state, not a scripted progress clock.
  minimumMeadows: 2,
  minimumTrees: 1,
  minimumMarshes: 1,
  minimumPollinators: 2,
  minimumHerbivores: 2,
  minimumPredators: 1,
  minimumBiomass: 38,
  minimumMaturity: 0.46,
  maxPollinators: 6,
  maxHerbivores: 6,
  maxPredators: 3,
  channelCosts: [6, 5, 4] as const,
  rewardByStage: [12, 14] as const,
  maximumPlotsPerHabitat: 4
});

export interface HabitatState {
  readonly plotId: string;
  readonly kind: HabitatKind;
  moisture: number;
  vegetation: number;
  maturity: number;
  pollination: number;
  age: number;
  filtering: number;
  lastGrazed: number;
  lastPollinated: number;
}

export interface CreatureState {
  readonly id: number;
  readonly species: Species;
  x: number;
  z: number;
  heading: number;
  energy: number;
  age: number;
  behavior: CreatureBehavior;
  targetPlot: string | null;
  huntCooldown: number;
  breedClock: number;
  birth: number;
}

export interface JournalEntry {
  readonly id: number;
  readonly tick: number;
  readonly tone: "good" | "bad" | "neutral" | "stage";
  readonly text: string;
}

export interface ActionRecord {
  readonly tick: number;
  readonly tool: ToolId;
  readonly plotId: string;
}

export interface EcologyState {
  readonly seed: number;
  tick: number;
  elapsed: number;
  seeds: number;
  stage: number;
  phase: Phase;
  resultReason: string | null;
  channels: boolean[];
  habitats: HabitatState[];
  creatures: CreatureState[];
  journal: JournalEntry[];
  stability: number;
  drySeconds: number;
  totalPredation: number;
  totalPollination: number;
  totalBirths: number;
  pending: ActionRecord[];
  inputs: ActionRecord[];
  nextCreatureId: number;
  nextEventId: number;
  incomeClock: number;
}

export function plotById(id: string): PlotDefinition | undefined {
  return PLOTS.find((plot) => plot.id === id);
}

export function toolById(id: ToolId): ToolDefinition {
  return TOOLS.find((tool) => tool.id === id)!;
}

export function toolCost(state: Pick<EcologyState, "channels">, tool: ToolId): number {
  return tool === "water" ? RULES.channelCosts[state.channels.filter((isOpen) => isOpen).length - 1] ?? 6 : toolById(tool).cost;
}

export function plotPosition(plot: PlotDefinition | string): readonly [number, number] {
  const data = typeof plot === "string" ? plotById(plot) : plot;
  if (!data) return [0, 0];
  return [(data.column - 1.5) * 3.18, (data.row - 1) * 3.18];
}

export function isWetPlot(state: Pick<EcologyState, "channels">, plot: PlotDefinition): boolean {
  return plot.channel !== undefined && state.channels[plot.channel] === true;
}

export function hasWaterAccess(state: Pick<EcologyState, "channels">, plot: PlotDefinition): boolean {
  if (isWetPlot(state, plot)) return true;
  return PLOTS.some((candidate) => {
    if (!isWetPlot(state, candidate)) return false;
    if (candidate.column > plot.column) return false;
    return Math.max(Math.abs(plot.column - candidate.column), Math.abs(plot.row - candidate.row)) === 1;
  });
}

export function speciesCount(state: Pick<EcologyState, "creatures">, species: Species): number {
  let count = 0;
  for (const creature of state.creatures) if (creature.species === species) count += 1;
  return count;
}

export function habitatCount(state: Pick<EcologyState, "habitats">, kind: HabitatKind): number {
  let count = 0;
  for (const habitat of state.habitats) if (habitat.kind === kind) count += 1;
  return count;
}

export interface BalanceGoals {
  water: boolean;
  meadow: boolean;
  canopy: boolean;
  marsh: boolean;
  pollinators: boolean;
  herd: boolean;
  predator: boolean;
  vitality: boolean;
  averageBiomass: number;
  averageMaturity: number;
}

export function balanceGoals(state: EcologyState): BalanceGoals {
  const vegetation = state.habitats.reduce((sum, habitat) => sum + habitat.vegetation, 0);
  const maturity = state.habitats.reduce((sum, habitat) => sum + habitat.maturity, 0);
  const averageBiomass = state.habitats.length > 0 ? vegetation / state.habitats.length : 0;
  const averageMaturity = state.habitats.length > 0 ? maturity / state.habitats.length : 0;
  return {
    water: state.channels.every(Boolean),
    meadow: habitatCount(state, "meadow") >= RULES.minimumMeadows,
    canopy: habitatCount(state, "tree") >= RULES.minimumTrees,
    marsh: habitatCount(state, "marsh") >= RULES.minimumMarshes,
    pollinators: speciesCount(state, "pollinator") >= RULES.minimumPollinators,
    herd: speciesCount(state, "herbivore") >= RULES.minimumHerbivores,
    predator: speciesCount(state, "predator") >= RULES.minimumPredators,
    vitality: averageBiomass >= RULES.minimumBiomass && averageMaturity >= RULES.minimumMaturity,
    averageBiomass,
    averageMaturity
  };
}

export function weatherAt(elapsed: number): Weather {
  if ((elapsed >= 75 && elapsed < 97) || (elapsed >= 170 && elapsed < 188)) return "dry spell";
  if ((elapsed >= 133 && elapsed < 148) || elapsed >= 212) return "soft rain";
  return "clear";
}

export function isBalanced(state: EcologyState): boolean {
  const goals = balanceGoals(state);
  return goals.water && goals.meadow && goals.canopy && goals.marsh && goals.pollinators && goals.herd && goals.predator && goals.vitality;
}
