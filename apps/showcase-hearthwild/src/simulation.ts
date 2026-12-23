import {
  FIXED_DT,
  PLOTS,
  RULES,
  TICK_RATE,
  REPLAY_SCHEMA,
  balanceGoals,
  habitatCount,
  hasWaterAccess,
  isWetPlot,
  plotById,
  plotPosition,
  speciesCount,
  toolById,
  toolCost,
  weatherAt,
  isBalanced,
  type ActionRecord,
  type CreatureState,
  type EcologyState,
  type HabitatState,
  type HabitatKind,
  type Phase,
  type ToolId
} from "./data.ts";

export interface ActionResult {
  readonly ok: boolean;
  readonly message: string;
}

export interface ReplayData {
  readonly game: "hearthwild";
  readonly schema: typeof REPLAY_SCHEMA;
  readonly seed: number;
  readonly steps: number;
  readonly actions: readonly ActionRecord[];
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const distance = (a: Pick<CreatureState, "x" | "z">, b: Pick<CreatureState, "x" | "z">): number => Math.hypot(a.x - b.x, a.z - b.z);
const distanceToPlot = (creature: Pick<CreatureState, "x" | "z">, id: string): number => {
  const [x, z] = plotPosition(id);
  return Math.hypot(creature.x - x, creature.z - z);
};
const add = (list: readonly string[], value: string): number => {
  const index = list.indexOf(value);
  return index < 0 ? Number.MAX_SAFE_INTEGER : index;
};

function note(state: EcologyState, text: string, tone: "good" | "bad" | "neutral" | "stage" = "neutral"): void {
  state.journal.unshift({ id: state.nextEventId++, tick: state.tick, tone, text });
  if (state.journal.length > 10) state.journal.length = 10;
}

export function createInitialState(seed: number): EcologyState {
  if (!Number.isSafeInteger(seed) || seed < 0) throw new RangeError("Hearthwild needs an unsigned integer seed.");
  return {
    seed,
    tick: 0,
    elapsed: 0,
    seeds: RULES.startingSeeds,
    stage: 0,
    phase: "playing",
    resultReason: null,
    channels: [false, false, false, true],
    habitats: [],
    creatures: [],
    journal: [],
    stability: 0,
    drySeconds: 0,
    totalPredation: 0,
    totalPollination: 0,
    totalBirths: 0,
    pending: [],
    inputs: [],
    nextCreatureId: 1,
    nextEventId: 1,
    incomeClock: 0
  };
}

function finish(state: EcologyState, phase: Phase, reason: string): void {
  if (state.phase !== "playing") return;
  state.phase = phase;
  state.resultReason = reason;
  note(state, reason, phase === "won" ? "stage" : "bad");
}

function requiredDistrict(state: EcologyState, districtIndex: number): ActionResult | null {
  if (state.stage < districtIndex) return { ok: false, message: `This district is still resting. Complete ${districtIndex === 1 ? "Chalkbrook’s meadow" : "Alder Hollow’s canopy"} first.` };
  return null;
}

function createHabitat(plotId: string, kind: HabitatKind, state: EcologyState): HabitatState {
  const plot = plotById(plotId)!;
  return {
    plotId,
    kind,
    moisture: isWetPlot(state, plot) ? 0.82 : hasWaterAccess(state, plot) ? 0.58 : 0.3,
    vegetation: kind === "marsh" ? 64 : 60,
    maturity: 0.1,
    pollination: 0,
    age: 0,
    filtering: 0,
    lastGrazed: -1,
    lastPollinated: -1
  };
}

function addCreature(state: EcologyState, species: CreatureState["species"], plotId: string, index = 0, birth = 1): CreatureState {
  const [x, z] = plotPosition(plotId);
  const sign = index % 2 === 0 ? 1 : -1;
  const creature: CreatureState = {
    id: state.nextCreatureId++,
    species,
    x: clamp(x + sign * 0.36, -6.1, 6.1),
    z: clamp(z + sign * 0.38, -3.1, 3.1),
    heading: 0,
    energy: 0.91,
    age: 0,
    behavior: species === "pollinator" ? "seeking nectar" : "browsing",
    targetPlot: null,
    huntCooldown: species === "predator" ? 9 : 0,
    breedClock: 0,
    birth
  };
  state.creatures.push(creature);
  return creature;
}

/** Performs one validated, immediate action. Used by the fixed-step command queue. */
export function applyAction(state: EcologyState, tool: ToolId, plotId: string): ActionResult {
  const plot = plotById(plotId);
  if (!plot) return { ok: false, message: "Choose a named patch of the watershed." };
  if (state.phase !== "playing") return { ok: false, message: "The season has ended. Start a new season to try again." };
  if (tool === "water") {
    if (plot.channel === undefined || plot.channel === 3 || state.channels[plot.channel]) return { ok: false, message: "This water is already flowing. Select the next dry channel." };
    if (plot.channel > 0 && !state.channels[plot.channel - 1]) return { ok: false, message: "Water needs a connected source. Open the channel upstream first." };
  } else {
    const gate = requiredDistrict(state, plot.district === "chalkbrook" ? 0 : plot.district === "alder-hollow" ? 1 : 2);
    if (gate) return gate;
  }
  if (tool === "tree" && state.stage < 1) return { ok: false, message: "Bring Chalkbrook back to life to unlock alder saplings." };
  if (tool === "herbivore" && state.stage < 1) return { ok: false, message: "Build a canopy and a young meadow before welcoming deer." };
  if ((tool === "marsh" || tool === "predator") && state.stage < 2) return { ok: false, message: "Restore Chalkbrook and Alder Hollow to enter Amber Fen." };
  if (state.habitats.some((habitat) => habitat.plotId === plotId && (tool === "meadow" || tool === "tree" || tool === "marsh"))) return { ok: false, message: "There is already a habitat here. Let it grow, or choose another patch." };
  if (tool === "marsh" && !isWetPlot(state, plot)) return { ok: false, message: "Marsh roots need flowing water beside or beneath this patch. Sowing here would fail." };
  if (tool === "tree" && !hasWaterAccess(state, plot)) return { ok: false, message: "Young alder roots need an irrigated riverbank. Open a neighboring channel first." };
  const family = tool === "pollinator" ? "meadow" : tool === "herbivore" ? null : null;
  if (family && !state.habitats.some((habitat) => habitat.kind === family && habitat.vegetation > 15)) return { ok: false, message: "Sow a supply of nectar before welcoming bumblebees." };
  if (tool === "herbivore" && !state.habitats.some((habitat) => (habitat.kind === "meadow" || habitat.kind === "tree") && habitat.vegetation > 25)) return { ok: false, message: "Deer need living browse. A meadow or alder grove will feed the herd." };
  if (tool === "predator" && speciesCount(state, "herbivore") < 1) return { ok: false, message: "A fox cannot establish itself without a herbivore food web." };
  const caps = { meadow: RULES.maximumPlotsPerHabitat, tree: RULES.maximumPlotsPerHabitat, marsh: RULES.maximumPlotsPerHabitat, pollinator: RULES.maxPollinators, herbivore: RULES.maxHerbivores, predator: RULES.maxPredators, water: 3 };
  if (tool in caps) {
    const key = tool as keyof typeof caps;
    const count = tool === "water" ? state.channels.filter((open) => open).length - 1 : tool in { meadow: 1, tree: 1, marsh: 1 } ? habitatCount(state, tool as HabitatKind) : speciesCount(state, tool as CreatureState["species"]);
    if (count >= caps[key] && !(tool === "water" && plot.channel !== undefined && !state.channels[plot.channel])) return { ok: false, message: "This district has reached its carrying capacity. Nurture what is already here." };
  }
  const cost = toolCost(state, tool);
  if (state.seeds < cost) return { ok: false, message: `You need ${cost} seed tokens. Pollinated meadows and healthy wetlands renew them.` };
  state.seeds -= cost;
  let result: ActionResult;
  if (tool === "water") {
    state.channels[plot.channel!] = true;
    for (const habitat of state.habitats) {
      if (hasWaterAccess(state, plotById(habitat.plotId)!)) habitat.moisture = Math.min(0.9, habitat.moisture + 0.09);
    }
    result = { ok: true, message: `${plot.name} is flowing → neighboring soil can now support roots.` };
    note(state, result.message, "good");
  } else if (tool === "meadow" || tool === "tree" || tool === "marsh") {
    state.habitats.push(createHabitat(plotId, tool, state));
    result = { ok: true, message: `${tool === "tree" ? "Young alder planted" : tool === "marsh" ? "Marsh sown" : "Wild meadow sown"} · ${hasWaterAccess(state, plot) ? "irrigated roots." : "roots will struggle without water."}` };
    note(state, result.message, "good");
  } else {
    const count = tool === "pollinator" ? 2 : 1;
    for (let index = 0; index < count; index += 1) addCreature(state, tool, plotId, index);
    result = { ok: true, message: `${count === 2 ? "Bumblebees welcomed · watch them visit flowers" : tool === "herbivore" ? "A roe deer welcomed · living browse feeds the herd" : "A wood fox welcomed · hungry deer become prey"}.` };
    note(state, result.message, "good");
  }
  return result;
}

function suitableHabitat(creature: CreatureState, habitats: readonly HabitatState[]): HabitatState | undefined {
  const kind = creature.species === "pollinator" ? "meadow" : "meadow";
  const candidates = habitats.filter((habitat) => habitat.kind === kind && habitat.vegetation > 4);
  if (creature.species === "herbivore") candidates.push(...habitats.filter((habitat) => habitat.kind === "tree" && habitat.vegetation > 4 && habitat.maturity > 0.2));
  candidates.sort((a, b) => {
    const aDistance = distanceToPlot(creature, a.plotId);
    const bDistance = distanceToPlot(creature, b.plotId);
    const aScore = aDistance - a.vegetation / 85 - a.pollination * 0.7;
    const bScore = bDistance - b.vegetation / 85 - b.pollination * 0.7;
    return aScore - bScore || add(PLOTS.map((plot) => plot.id), a.plotId) - add(PLOTS.map((plot) => plot.id), b.plotId);
  });
  return candidates[0];
}

function moveToward(creature: CreatureState, x: number, z: number, speed: number, dt: number): boolean {
  const dx = x - creature.x;
  const dz = z - creature.z;
  const length = Math.hypot(dx, dz);
  if (length < 0.46) return true;
  const step = Math.min(length, dt * speed);
  creature.x = clamp(creature.x + dx / length * step, -6.1, 6.1);
  creature.z = clamp(creature.z + dz / length * step, -3.1, 3.1);
  creature.heading = Math.atan2(dx, dz);
  return false;
}

function stepHabitats(state: EcologyState, dt: number): void {
  const weather = weatherAt(state.elapsed);
  for (const habitat of state.habitats) {
    const plot = plotById(habitat.plotId)!;
    const irrigated = hasWaterAccess(state, plot);
    const wet = isWetPlot(state, plot);
    const localMarsh = state.habitats.some((other) => other.kind === "marsh" && other.maturity > 0.28 && distanceToPlot({ x: plotPosition(plot)[0], z: plotPosition(plot)[1] }, other.plotId) < 4.9);
    let waterTarget = 0.26 + (irrigated ? 0.52 : 0) + (wet ? 0.14 : 0) + (localMarsh ? 0.06 : 0);
    if (weather === "dry spell") waterTarget -= localMarsh ? 0.035 : 0.19;
    if (weather === "soft rain") waterTarget += 0.15;
    habitat.moisture = clamp(habitat.moisture + (waterTarget - habitat.moisture) * dt * 0.28, 0.06, 0.96);
    habitat.filtering = clamp(habitat.filtering + (habitat.kind === "marsh" ? dt * 0.024 * habitat.maturity : -dt * 0.012), 0, 1);
    const growth = habitat.kind === "tree" ? 0.015 : habitat.kind === "marsh" ? 0.02 : 0.025;
    habitat.maturity = clamp(habitat.maturity + dt * growth * (0.38 + habitat.moisture * 0.85), 0, 1);
    habitat.pollination = clamp(habitat.pollination - dt * 0.009, 0, 1);
    const regrowth = habitat.kind === "meadow" ? 0.21 * habitat.moisture * (1 + habitat.pollination * 1.15) + habitat.filtering * 0.035 : habitat.kind === "tree" ? 0.19 * (0.55 + habitat.moisture * 0.45) : 0.14 * habitat.moisture;
    habitat.vegetation = clamp(habitat.vegetation + regrowth * dt * (0.4 + habitat.maturity * 0.6), 0, 100);
    habitat.age += dt;
  }
  state.incomeClock += dt;
  if (state.incomeClock >= 15) {
    state.incomeClock -= 15;
    const nectar = state.habitats.reduce((sum, habitat) => sum + (habitat.kind === "meadow" ? habitat.pollination * 3 + habitat.maturity * 0.6 : habitat.filtering * 3.6 + (habitat.kind === "tree" ? habitat.maturity : 0)), 0);
    const renewal = Math.min(14, Math.floor(nectar));
    if (renewal > 0) {
      state.seeds = Math.min(99, state.seeds + renewal);
      note(state, `Seed renewal +${renewal} · living nectar, canopy and wetland fund recovery.`, "good");
    }
  }
}

function stepPollinator(state: EcologyState, bee: CreatureState, dt: number): void {
  let target = bee.targetPlot ? state.habitats.find((habitat) => habitat.plotId === bee.targetPlot) : undefined;
  if (!target || target.vegetation < 4 || state.tick % TICK_RATE === bee.id % TICK_RATE) {
    target = suitableHabitat(bee, state.habitats);
    bee.targetPlot = target?.plotId ?? null;
  }
  if (!target) {
    bee.behavior = "resting";
    bee.energy -= dt * 0.018;
    return;
  }
  const [x, z] = plotPosition(target.plotId);
  const destinationX = x + (bee.id % 2 === 0 ? -0.55 : 0.48);
  const destinationZ = z + 0.18;
  if (moveToward(bee, destinationX, destinationZ, 1.4, dt)) {
    bee.behavior = "pollinating";
    const nectar = Math.min(0.13 * dt, target.vegetation / 100);
    target.pollination = clamp(target.pollination + dt * 0.15 * target.maturity, 0, 1);
    target.lastPollinated = state.tick;
    state.totalPollination += dt;
    bee.energy = Math.min(1, bee.energy + nectar);
  } else {
    bee.behavior = "seeking nectar";
    bee.energy -= dt * 0.009;
  }
}

function stepHerbivore(state: EcologyState, deer: CreatureState, dt: number): void {
  const hunter = state.creatures.filter((creature) => creature.species === "predator").sort((a, b) => distance(deer, a) - distance(deer, b))[0];
  if (hunter && distance(deer, hunter) < 1.65) {
    deer.behavior = "fleeing";
    const dx = deer.x - hunter.x;
    const dz = deer.z - hunter.z;
    const length = Math.max(0.01, Math.hypot(dx, dz));
    moveToward(deer, clamp(deer.x + dx / length * 3, -6.1, 6.1), clamp(deer.z + dz / length * 3, -3.1, 3.1), 0.88, dt);
    deer.energy -= dt * 0.006;
    return;
  }
  if (deer.energy < 0.24) {
    const wetPlot = PLOTS.filter((plot) => hasWaterAccess(state, plot)).sort((a, b) => distanceToPlot(deer, a.id) - distanceToPlot(deer, b.id) || a.column - b.column)[0];
    if (wetPlot && distanceToPlot(deer, wetPlot.id) < 2.25) {
      moveToward(deer, plotPosition(wetPlot.id)[0], plotPosition(wetPlot.id)[1], 0.72, dt);
      deer.behavior = "drinking";
      deer.energy = Math.min(0.42, deer.energy + dt * 0.045);
      return;
    }
  }
  let target = deer.targetPlot ? state.habitats.find((habitat) => habitat.plotId === deer.targetPlot) : undefined;
  if (!target || target.vegetation < 6 || state.tick % (TICK_RATE * 2) === deer.id % (TICK_RATE * 2)) {
    target = suitableHabitat(deer, state.habitats);
    deer.targetPlot = target?.plotId ?? null;
  }
  if (!target) {
    deer.behavior = "resting";
    deer.energy -= dt * 0.013;
    return;
  }
  const [x, z] = plotPosition(target.plotId);
  const arrived = moveToward(deer, x + (deer.id % 2 === 0 ? 0.28 : -0.22), z + 0.16, 0.77, dt);
  if (arrived && deer.energy < 0.9) {
    const pressure = hunter && distance(deer, hunter) < 3.6 ? 0.54 : 0.96;
    const browsing = (target.kind === "meadow" ? 0.115 : 0.067) * pressure * target.maturity * dt;
    target.vegetation = clamp(target.vegetation - browsing, 0, 100);
    target.lastGrazed = state.tick;
    deer.energy = Math.min(1, deer.energy + browsing * (target.kind === "meadow" ? 2.1 : 1.65));
    deer.behavior = "browsing";
  } else {
    deer.behavior = arrived ? "resting" : "browsing";
    deer.energy -= dt * 0.008;
  }
  const canBreed = speciesCount(state, "herbivore") <= habitatCount(state, "meadow") + habitatCount(state, "tree");
  deer.breedClock = deer.energy > 0.69 && target.maturity > 0.54 && canBreed ? deer.breedClock + dt : Math.max(0, deer.breedClock - dt * 0.5);
  if (deer.breedClock >= 31 && speciesCount(state, "herbivore") >= 2 && speciesCount(state, "herbivore") < RULES.maxHerbivores) {
    const fawn = addCreature(state, "herbivore", deer.targetPlot!, 1, 0.23);
    fawn.energy = 0.78;
    state.totalBirths += 1;
    for (const herdMember of state.creatures) if (herdMember.species === "herbivore") herdMember.breedClock = 0;
    note(state, "A fawn is born · sheltered, well-fed browse sustains the herd.", "good");
  }
}

function stepPredator(state: EcologyState, fox: CreatureState, dt: number): void {
  fox.energy -= dt * 0.011;
  fox.huntCooldown = Math.max(0, fox.huntCooldown - dt);
  const prey = state.creatures.filter((creature) => creature.species === "herbivore").sort((a, b) => distance(fox, a) - distance(fox, b) || a.id - b.id)[0];
  if (prey && fox.energy < 0.68 && fox.huntCooldown <= 0) {
    fox.targetPlot = prey.targetPlot;
    fox.behavior = distance(fox, prey) < 2.4 ? "stalking" : "hunting";
    if (moveToward(fox, prey.x, prey.z, fox.behavior === "stalking" ? 1.45 : 1.05, dt)) {
      const index = state.creatures.indexOf(prey);
      if (index >= 0) state.creatures.splice(index, 1);
      state.totalPredation += 1;
      fox.energy = 1;
      fox.huntCooldown = 20;
      fox.behavior = "resting";
      fox.targetPlot = null;
      note(state, "The fox hunts a deer → grazing pressure eases; a small herd needs time to recover.", "neutral");
    }
  } else {
    const cover = state.habitats.find((habitat) => habitat.kind === "tree" && habitat.maturity >= 0.3);
    const [x, z] = cover ? plotPosition(cover.plotId) : [5.7, 2.5];
    moveToward(fox, x + 0.8, z - 0.5, 0.66, dt);
    fox.behavior = "resting";
  }
}

function stageProgress(state: EcologyState): void {
  if (state.stage === 0 && state.channels[0] && habitatCount(state, "meadow") >= 1 && speciesCount(state, "pollinator") >= 2) {
    state.stage = 1;
    state.seeds = Math.min(99, state.seeds + RULES.rewardByStage[0]);
    note(state, "CHALKBROOK RESTORED · Alder Hollow is open. Canopy and deer unlocked; +12 seeds.", "stage");
  }
  if (state.stage === 1 && habitatCount(state, "tree") >= 1 && speciesCount(state, "herbivore") >= 1) {
    state.stage = 2;
    state.seeds = Math.min(99, state.seeds + RULES.rewardByStage[1]);
    note(state, "ALDER HOLLOW ROOTED · Amber Fen is open. Marsh and fox unlocked; +14 seeds.", "stage");
  }
}

function outcome(state: EcologyState, dt: number): void {
  for (const species of ["pollinator", "herbivore", "predator"] as const) {
    if (state.inputs.some((action) => action.tool === species) && speciesCount(state, species) === 0) {
      finish(state, "lost", species === "herbivore" ? "The herbivore food web collapsed. Autoplay cannot rescue an absent food source; keep a small, well-fed herd." : species === "predator" ? "The fox could not survive here. Leave enough prey before adding another predator." : "The pollinators disappeared. Establish more nectar and protect it from grazing.");
      return;
    }
  }
  if (state.habitats.length >= 3 && balanceGoals(state).averageBiomass < 11) state.drySeconds += dt;
  else state.drySeconds = Math.max(0, state.drySeconds - dt * 2);
  if (state.drySeconds > 20) {
    finish(state, "lost", "Ochre dust returns. Too many grazers stripped the plants faster than the habitats could recover.");
    return;
  }
  if (isBalanced(state)) state.stability = Math.min(RULES.balanceHoldSeconds, state.stability + dt);
  else state.stability = Math.max(0, state.stability - dt * 1.6);
  if (state.stability >= RULES.balanceHoldSeconds) {
    finish(state, "won", "The watershed can sustain itself: living water, complementary plants and an intact food web held in balance.");
    return;
  }
  if (state.elapsed >= RULES.totalSeconds) finish(state, "lost", "The season ended before a stable food web took hold. Connect all three waterways and keep every species supported.");
}

/** DOM-free fixed-step simulation. All commands are timestamped before being applied. */
export class HearthwildSimulation {
  public state: EcologyState;

  public constructor(public readonly seed: number) {
    if (!Number.isSafeInteger(seed) || seed < 0) throw new RangeError("seed must be a non-negative safe integer");
    this.state = createInitialState(seed);
  }

  public queue(tool: ToolId, plotId: string): boolean {
    if (this.state.phase !== "playing" || !plotById(plotId) || !toolById(tool)) return false;
    if (this.state.pending.some((action) => action.tool === tool && action.plotId === plotId)) return false;
    this.state.pending.push({ tick: this.state.tick, tool, plotId });
    return true;
  }

  public apply(tool: ToolId, plotId: string): ActionResult {
    if (!this.queue(tool, plotId)) return { ok: false, message: "This command is already queued, or the season has ended." };
    const actions = this.state.pending;
    this.state.pending = [];
    let result: ActionResult = { ok: false, message: "Choose a valid terrain tool." };
    for (const action of actions) {
      this.state.inputs.push(action);
      result = applyAction(this.state, action.tool, action.plotId);
      if (!result.ok) note(this.state, result.message, "bad");
    }
    stageProgress(this.state);
    return result;
  }

  public step(dt: number = FIXED_DT): ActionResult | undefined {
    if (dt !== FIXED_DT || !Number.isFinite(dt)) throw new RangeError(`Hearthwild advances in exact ${FIXED_DT} second steps.`);
    if (this.state.phase !== "playing") { this.state.pending = []; return undefined; }
    const actions = [...this.state.pending].sort((a, b) => a.tick - b.tick);
    this.state.pending = [];
    let lastResult: ActionResult | undefined;
    for (const action of actions) {
      this.state.inputs.push(action);
      lastResult = applyAction(this.state, action.tool, action.plotId);
      if (!lastResult.ok) note(this.state, lastResult.message, "bad");
    }
    stageProgress(this.state);
    if (this.state.phase !== "playing") return lastResult;
    stepHabitats(this.state, dt);
    // Copy the roster: a hunt removes its prey, a birth is added only after iteration starts.
    const roster = [...stateIds(this.state)];
    for (const creature of roster) {
      if (!this.state.creatures.includes(creature)) continue;
      creature.age += dt;
      creature.birth = Math.min(1, creature.birth + dt * 0.55);
      if (creature.species === "pollinator") stepPollinator(this.state, creature, dt);
      else if (creature.species === "herbivore") stepHerbivore(this.state, creature, dt);
      else stepPredator(this.state, creature, dt);
      if (creature.energy <= 0) {
        const index = this.state.creatures.indexOf(creature);
        if (index >= 0) this.state.creatures.splice(index, 1);
        note(this.state, `${creature.species === "pollinator" ? "A bumblebee" : creature.species === "herbivore" ? "A deer" : "A fox"} starved · its food source was not sustained.`, "bad");
      }
    }
    this.state.tick += 1;
    this.state.elapsed = this.state.tick / TICK_RATE;
    outcome(this.state, dt);
    return lastResult;
  }

  public reset(): void {
    this.state = createInitialState(this.seed);
  }

  public replay(): ReplayData {
    return { game: "hearthwild", schema: REPLAY_SCHEMA, seed: this.seed, steps: this.state.tick, actions: structuredClone(this.state.inputs) };
  }
}

function stateIds(state: EcologyState): readonly CreatureState[] {
  return state.creatures;
}

export function replaySimulation(recording: ReplayData): HearthwildSimulation {
  if (recording.game !== "hearthwild" || recording.schema !== REPLAY_SCHEMA || !Number.isSafeInteger(recording.seed) || recording.seed < 0 || !Number.isSafeInteger(recording.steps) || recording.steps < 0 || recording.steps > RULES.totalSeconds * TICK_RATE + 2 || !Array.isArray(recording.actions)) throw new TypeError("Not a bounded Hearthwild replay recording.");
  const saction = [...recording.actions].sort((a, b) => a.tick - b.tick);
  saction.forEach((action, index) => {
    if (!Number.isSafeInteger(action.tick) || action.tick < 0 || action.tick >= recording.steps || (index > 0 && action.tick < saction[index - 1].tick) || !plotById(action.plotId) || !TOOL_IDS.has(action.tool)) throw new TypeError("Replay contains an invalid action timestamp or plot.");
  });
  const sim = new HearthwildSimulation(recording.seed);
  for (let tick = 0; tick < recording.steps; tick += 1) {
    while (saction.length > 0 && saction[0].tick === sim.state.tick) {
      const action = saction.shift()!;
      sim.queue(action.tool, action.plotId);
    }
    sim.step();
  }
  return sim;
}

const TOOL_IDS = new Set<ToolId>(["water", "meadow", "tree", "marsh", "pollinator", "herbivore", "predator"]);

export function cloneState(state: EcologyState): EcologyState {
  return structuredClone(state);
}
