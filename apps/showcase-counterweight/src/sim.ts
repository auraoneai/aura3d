import { COMMISSIONS, PIECE_INFO, PIECE_TYPES, totalCost, type Commission, type PieceType, type StationId } from "./commissions";

export const FIXED_DT = 1 / 60;
export const STATIONS: readonly StationId[] = ["anvil", "hoist", "ballast", "relay", "release"];
export type Phase = "build" | "rail" | "anvil" | "hoist" | "ballast" | "relay" | "release" | "bell" | "result";
export type RunStatus = "editing" | "running" | "won" | "failed-jam" | "failed-budget";

export interface Placement { piece: PieceType; setting: number }
export interface ChainEvent {
  readonly frame: number;
  readonly station: string;
  readonly label: string;
  readonly energyIn: number;
  readonly energyOut: number;
  readonly kind: "contact" | "transfer" | "objective" | "failure";
}
export interface Pose {
  readonly marble: readonly [number, number, number];
  readonly leverAngle: number;
  readonly pulleyAngle: number;
  readonly weightY: number;
  readonly dominoAngles: readonly number[];
  readonly cageAngle: number;
  readonly lantern: number;
  readonly hammerAngle: number;
}
export interface SimSnapshot {
  readonly frame: number;
  readonly time: number;
  readonly phase: Phase;
  readonly status: RunStatus;
  readonly phaseProgress: number;
  readonly speed: number;
  readonly energy: number;
  readonly placements: Readonly<Partial<Record<StationId, Placement>>>;
  readonly cost: number;
  readonly pose: Pose;
  readonly trace: readonly ChainEvent[];
  readonly failure: string | null;
  readonly lanternLit: boolean;
  readonly cageOpen: boolean;
  readonly bellRung: boolean;
}
export interface PlacementResult { readonly ok: boolean; readonly reason: string | null }

const PATHS: Record<"rail" | StationId | "bell", readonly (readonly [number, number, number])[]> = {
  rail: [[-6.6, 6.1, 0.65], [-5.6, 5.55, 0.65], [-4.5, 4.45, 0.65]],
  anvil: [[-4.5, 4.45, 0.65], [-3.75, 4.9, 0.65], [-3.05, 4.62, 0.65], [-1.75, 4.5, 0.65]],
  hoist: [[-1.75, 4.5, 0.65], [-0.9, 5.2, 0.65], [0.1, 5.55, 0.65], [0.1, 3.25, 0.65]],
  ballast: [[0.1, 3.25, 0.65], [0.9, 2.75, 0.65], [1.45, 2.9, 0.65], [2.25, 2.15, 0.65]],
  relay: [[2.25, 2.15, 0.65], [3.1, 1.95, 0.65], [3.8, 2.75, 0.65], [4.6, 3.25, 0.65]],
  release: [[4.6, 3.25, 0.65], [4.88, 4.0, 0.65], [5.0, 4.65, 0.65], [5.35, 5.5, 0.65]],
  bell: [[5.35, 5.5, 0.65], [5.5, 5.55, 0.65]]
};
const NEXT: Partial<Record<Phase, Phase>> = { rail: "anvil", anvil: "hoist", hoist: "ballast", ballast: "relay", relay: "release", release: "bell", bell: "result" };
const MARBLE_MASS = 0.45;
const GRAVITY = 9.81;

function pathLength(path: readonly (readonly [number, number, number])[]): number {
  let sum = 0;
  for (let i = 1; i < path.length; i += 1) {
    const a = path[i - 1]!, b = path[i]!;
    sum += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }
  return sum;
}
function along(path: readonly (readonly [number, number, number])[], progress: number): readonly [number, number, number] {
  let remaining = Math.max(0, Math.min(1, progress)) * pathLength(path);
  for (let i = 1; i < path.length; i += 1) {
    const a = path[i - 1]!, b = path[i]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (remaining <= length || i === path.length - 1) {
      const t = length > 0 ? Math.min(1, remaining / length) : 1;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    }
    remaining -= length;
  }
  return path[path.length - 1]!;
}
function clonePlacements(input: Readonly<Partial<Record<StationId, Placement>>>): Partial<Record<StationId, Placement>> {
  return Object.fromEntries(Object.entries(input).map(([key, value]) => [key, value ? { ...value } : value]));
}
function basePose(): Pose {
  return { marble: PATHS.rail[0]!, leverAngle: 0, pulleyAngle: 0, weightY: 5.55, dominoAngles: [0, 0, 0, 0, 0], cageAngle: 0, lantern: 0, hammerAngle: 0 };
}
function emptySnapshot(commission: Commission): SimSnapshot {
  return { frame: 0, time: 0, phase: "build", status: "editing", phaseProgress: 0, speed: 0, energy: 0, placements: {}, cost: 0, pose: basePose(), trace: [], failure: null, lanternLit: false, cageOpen: false, bellRung: false };
}

type MutableSnapshot = { -readonly [K in keyof SimSnapshot]: SimSnapshot[K] };

/** Bounded, route-local deterministic mechanics. It is not a general rigid-body engine. */
export class MechanismSim {
  private state: MutableSnapshot;
  private build: Partial<Record<StationId, Placement>> = {};
  private eventScratch: ChainEvent[] = [];

  constructor(private commission: Commission = COMMISSIONS[0]!) { this.state = emptySnapshot(commission); }

  public snapshot(): SimSnapshot {
    return { ...this.state, placements: clonePlacements(this.state.placements), pose: { ...this.state.pose, marble: [...this.state.pose.marble], dominoAngles: [...this.state.pose.dominoAngles] }, trace: this.state.trace.map((e) => ({ ...e })) };
  }
  public place(station: StationId, piece: PieceType, setting: number): PlacementResult {
    if (this.state.status === "running") return { ok: false, reason: "Rewind before editing a live chain." };
    const rule = this.commission.stations.find((candidate) => candidate.id === station);
    if (!rule || !rule.accepts.includes(piece)) return { ok: false, reason: `${piece} does not fit this tray.` };
    if (!PIECE_TYPES.includes(piece) || !Number.isInteger(setting) || setting < 1 || setting > 3) return { ok: false, reason: "Choose one of three mechanical notches." };
    const usesElsewhere = STATIONS.filter((id) => id !== station && this.build[id]?.piece === piece).length;
    if (usesElsewhere + 1 > this.commission.stock[piece]) {
      return { ok: false, reason: "That stock piece is already committed elsewhere." };
    }
    this.build[station] = { piece, setting };
    this.resetBuildRuntime();
    return { ok: true, reason: null };
  }
  public remove(station: StationId): boolean {
    if (this.state.status === "running" || !this.build[station]) return false;
    delete this.build[station];
    this.resetBuildRuntime();
    return true;
  }
  public launch(): PlacementResult {
    if (this.state.status === "running") return { ok: false, reason: "The chain is already moving." };
    if (totalCost(this.commission, this.build) > this.commission.budget) {
      this.resetBuildRuntime();
      this.state.status = "failed-budget";
      this.state.failure = `Over budget by ${totalCost(this.commission, this.build) - this.commission.budget} crowns. Remove or retune a piece.`;
      this.state.phase = "result";
      this.trace({ station: "ledger", label: "Budget check failed", energyIn: 0, energyOut: 0, kind: "failure" });
      return { ok: false, reason: this.state.failure };
    }
    this.resetBuildRuntime();
    this.state = { ...this.state, placements: clonePlacements(this.build), phase: "rail", status: "running", energy: 0 };
    this.trace({ station: "gate", label: "Marble released · gravity supplies energy", energyIn: 0, energyOut: 0, kind: "contact" });
    return { ok: true, reason: null };
  }
  /** Return to the authored build while retaining its last measured chain for comparison. */
  public rewind(): boolean {
    if (this.state.status === "editing" && this.state.frame === 0) return false;
    const trace = this.state.trace.map((e) => ({ ...e }));
    this.resetBuildRuntime(trace);
    return true;
  }
  public reset(): void { this.build = {}; this.state = emptySnapshot(this.commission); }
  public step(): SimSnapshot {
    if (this.state.status !== "running") return this.snapshot();
    this.state.frame += 1;
    this.state.time = this.state.frame * FIXED_DT;
    const phase = this.state.phase as "rail" | StationId | "bell";
    const length = pathLength(PATHS[phase]);
    const previous = this.state.phaseProgress;
    const acceleration = phase === "rail" ? 6.5 : phase === "ballast" ? 2.8 : phase === "relay" ? -0.15 : -0.35;
    // Kinematics integrate over the distance covered this frame, not the whole
    // phase length: v² grows by 2·a·Δx so rail exit energy matches the drop.
    const nextSpeedSquared = Math.max(0.02, this.state.speed * this.state.speed + 2 * acceleration * this.state.speed * FIXED_DT);
    this.state.speed = Math.sqrt(nextSpeedSquared);
    this.state.phaseProgress = Math.min(1, previous + this.state.speed * FIXED_DT / length);
    const contactProgress = phase === "anvil" ? 0 : phase === "relay" ? 0.08 : 0.035;
    if (previous <= contactProgress && this.state.phaseProgress >= contactProgress && phase !== "rail" && phase !== "bell") {
      if (!this.arrive(phase)) return this.snapshot();
    }
    this.updatePose();
    if (this.state.phaseProgress >= 1 && this.state.status === "running") this.completePhase(phase);
    if (this.state.frame > 60 * 45 && this.state.status === "running") this.fail(this.state.phase, "The chain lost all useful momentum.", this.state.energy, 0);
    return this.snapshot();
  }

  private resetBuildRuntime(trace: readonly ChainEvent[] = []): void {
    const placements = clonePlacements(this.build);
    this.state = { ...emptySnapshot(this.commission), placements, cost: totalCost(this.commission, placements), trace: trace.map((e) => ({ ...e })) };
  }
  private trace(event: Omit<ChainEvent, "frame">): void {
    const next = { frame: this.state.frame, ...event };
    this.state.trace = [...this.state.trace, next];
    this.eventScratch.push(next);
  }
  public drainEvents(): readonly ChainEvent[] { const events = this.eventScratch; this.eventScratch = []; return events; }
  private fail(station: string, label: string, energyIn: number, energyOut: number): void {
    this.state.status = "failed-jam";
    this.state.phase = "result";
    this.state.failure = label;
    this.state.speed = 0;
    this.trace({ station, label, energyIn, energyOut, kind: "failure" });
  }
  private arrive(phase: StationId): boolean {
    const placed = this.state.placements[phase];
    const label = this.commission.stations.find((s) => s.id === phase)?.label ?? phase;
    if (!placed) { this.fail(phase, `${label} tray is empty — the chain jams at physical contact.`, this.state.energy, 0); return false; }
    if (!this.commission.stations.find((s) => s.id === phase)?.accepts.includes(placed.piece)) { this.fail(phase, `${label} cannot receive this contact.`, this.state.energy, 0); return false; }
    const incoming = this.state.energy;
    let output: number;
    switch (phase) {
      case "anvil": {
        const ratio = placed.piece === "lever" ? 0.76 - placed.setting * 0.04 : 0.16;
        output = incoming * ratio;
        this.trace({ station: phase, label: `Collision · ${PIECE_INFO[placed.piece].label} receives ${incoming.toFixed(2)} J`, energyIn: incoming, energyOut: output, kind: "contact" });
        if (output < this.commission.thresholds.impact) { this.fail(phase, `Impact is too weak (${output.toFixed(2)} J). Change the lever arm.`, incoming, output); return false; }
        break;
      }
      case "hoist": {
        if (placed.piece !== "pulley") { this.fail(phase, "The lantern axle needs an ivory pulley, not a loose part.", incoming, 0); return false; }
        const ideal = this.commission.solution.hoist.setting;
        const ropeEfficiency = 0.88 - Math.abs(placed.setting - ideal) * 0.24;
        output = incoming * ropeEfficiency;
        this.trace({ station: phase, label: `Rope tension · ${PIECE_INFO.pulley.units[placed.setting - 1]} · ${(ropeEfficiency * 100).toFixed(0)}% transfer`, energyIn: incoming, energyOut: output, kind: "transfer" });
        if (output < this.commission.thresholds.bell * 0.62) { this.fail(phase, "Rope mismatch slips on the pulley; the lantern contact is underpowered.", incoming, output); return false; }
        this.state.lanternLit = true;
        this.trace({ station: "lantern", label: "OBJECTIVE 1 / 3 · Lantern lit by the contact wheel", energyIn: output, energyOut: output, kind: "objective" });
        break;
      }
      case "ballast": {
        if (placed.piece !== "counterweight") { this.fail(phase, "The hoist cannot lift without ballast.", incoming, 0); return false; }
        output = incoming * 0.9 + placed.setting * GRAVITY * 0.75;
        this.trace({ station: phase, label: `Ballast drop · ${placed.setting} kg adds ${(placed.setting * GRAVITY * 0.75).toFixed(2)} J potential energy`, energyIn: incoming, energyOut: output, kind: "transfer" });
        if (output < this.commission.thresholds.lift) { this.fail(phase, `Cage latch stalls: ${output.toFixed(1)} J supplied, ${this.commission.thresholds.lift.toFixed(1)} J required.`, incoming, output); return false; }
        this.state.cageOpen = true;
        this.trace({ station: "birdcage", label: "OBJECTIVE 2 / 3 · Birdcage unlatched by the falling weight", energyIn: output, energyOut: output, kind: "objective" });
        break;
      }
      case "relay": {
        const ideal = this.commission.solution.relay.setting;
        const loss = placed.piece === "dominoes" ? 0.72 - Math.abs(placed.setting - ideal) * 0.19 : 0.36;
        output = incoming * loss;
        this.trace({ station: phase, label: `${placed.piece === "dominoes" ? "Five contact impacts" : "Low-ratio lever relay"} · ${(loss * 100).toFixed(0)}% survives`, energyIn: incoming, energyOut: output, kind: "transfer" });
        if (output < this.commission.thresholds.bell * 1.35) { this.fail(phase, "The relay gaps stop the impulse before it reaches the bell catch.", incoming, output); return false; }
        break;
      }
      case "release": {
        if (placed.piece !== "spring") { this.fail(phase, "The rooftop hammer needs a spring catch.", incoming, 0); return false; }
        const armingCost = placed.setting === 1 ? 2.2 : placed.setting === 2 ? 4.8 : 8.4;
        output = incoming * (0.74 - placed.setting * 0.025) - armingCost;
        this.trace({ station: phase, label: `Catch releases · ${armingCost.toFixed(1)} J arms the copper spring`, energyIn: incoming, energyOut: output, kind: "transfer" });
        if (output < this.commission.thresholds.bell) { this.fail(phase, `Hammer jams with ${Math.max(0, output).toFixed(1)} J. Retune upstream or soften the catch.`, incoming, Math.max(0, output)); return false; }
        this.state.phase = "bell";
        this.trace({ station: "rooftop-bell", label: "OBJECTIVE 3 / 3 · Bell struck; commission complete", energyIn: output, energyOut: output, kind: "objective" });
        this.state.bellRung = true;
        break;
      }
    }
    this.state.energy = output;
    // Remaining kinetic energy drives the next supported mechanical shuttle.
    this.state.speed = Math.max(1.2, Math.min(6.8, Math.sqrt(2 * output / (phase === "ballast" ? 3.6 : 1.8))));
    return true;
  }
  private updatePose(): void {
    const phase = this.state.phase as "rail" | StationId | "bell";
    const p = this.state.phaseProgress;
    if (PATHS[phase]) this.state.pose = { ...this.state.pose, marble: along(PATHS[phase], p) };
    // These mechanisms move in response to the active contact, never on build-phase timers.
    if (phase === "anvil") this.state.pose = { ...this.state.pose, leverAngle: -p * 0.86 };
    if (phase === "hoist") this.state.pose = { ...this.state.pose, pulleyAngle: this.state.pose.pulleyAngle + this.state.speed * FIXED_DT * 3.2, lantern: Math.min(1, p * 2.5) };
    if (phase === "ballast") this.state.pose = { ...this.state.pose, weightY: 5.55 - p * 2.3, cageAngle: Math.min(1.3, Math.max(0, p - 0.32) * 2.0) };
    if (phase === "relay") this.state.pose = { ...this.state.pose, dominoAngles: this.state.pose.dominoAngles.map((_, i) => Math.min(1.35, Math.max(0, p * 6 - i * 0.72) * 1.1)) };
    if (phase === "release" || phase === "bell") this.state.pose = { ...this.state.pose, hammerAngle: Math.sin(Math.min(1, p * 1.6) * Math.PI * 0.8) * 0.7 };
  }
  private completePhase(phase: "rail" | StationId | "bell"): void {
    if (phase === "rail") {
      this.state.energy = 0.5 * MARBLE_MASS * this.state.speed * this.state.speed;
      this.trace({ station: "anvil", label: `Marble/rail contact · ${this.state.energy.toFixed(2)} J kinetic`, energyIn: 0, energyOut: this.state.energy, kind: "contact" });
    }
    if (phase === "bell") {
      this.state.phase = "result";
      this.state.status = "won";
      this.state.speed = 0;
      return;
    }
    const next = NEXT[phase];
    if (next) { this.state.phase = next; this.state.phaseProgress = 0; }
  }
}

export interface GameSnapshot extends SimSnapshot {
  readonly commissionIndex: number;
  readonly commission: Commission;
  readonly budget: number;
  readonly trials: number;
  readonly hintsUsed: number;
  readonly score: number;
  readonly totalScore: number;
  readonly unlocked: number;
  readonly completed: readonly number[];
  readonly campaignWon: boolean;
  readonly selectedStation: StationId;
  readonly preview: readonly ChainEvent[];
}
export type GameCommand =
  | { readonly type: "select"; readonly station: StationId }
  | { readonly type: "place"; readonly station: StationId; readonly piece: PieceType; readonly setting: number }
  | { readonly type: "remove"; readonly station: StationId }
  | { readonly type: "launch" } | { readonly type: "rewind" } | { readonly type: "reset" }
  | { readonly type: "hint" } | { readonly type: "next" } | { readonly type: "commission"; readonly index: number };

/** Campaign rules and scoring wrap the same pure simulator used by input, QA and autoplay. */
export class CounterweightGame {
  private sim = new MechanismSim();
  private index = 0;
  private selected: StationId = "anvil";
  private trials = 0;
  private hintsUsed = 0;
  private score = 0;
  private totalScore = 0;
  private unlocked = 0;
  private completed: number[] = [];

  constructor(public readonly seed = 0xc07e12) { void this.seed; }
  public snapshot(): GameSnapshot {
    return { ...this.sim.snapshot(), commissionIndex: this.index, commission: COMMISSIONS[this.index]!, budget: COMMISSIONS[this.index]!.budget, trials: this.trials, hintsUsed: this.hintsUsed, score: this.score, totalScore: this.totalScore, unlocked: this.unlocked, completed: [...this.completed], campaignWon: this.completed.length === COMMISSIONS.length, selectedStation: this.selected, preview: this.sim.snapshot().trace };
  }
  public command(command: GameCommand): PlacementResult {
    switch (command.type) {
      case "select": this.selected = command.station; return { ok: true, reason: null };
      case "place": this.selected = command.station; return this.sim.place(command.station, command.piece, Math.round(command.setting));
      case "remove": return { ok: this.sim.remove(command.station), reason: null };
      case "launch": {
        const before = this.sim.snapshot().status;
        const result = this.sim.launch();
        if (result.ok && before !== "running") this.trials += 1;
        return result;
      }
      case "rewind": return { ok: this.sim.rewind(), reason: null };
      case "reset": this.sim.reset(); this.trials = 0; this.hintsUsed = 0; this.score = 0; return { ok: true, reason: null };
      case "hint": this.hintsUsed = Math.min(3, this.hintsUsed + 1); return { ok: true, reason: null };
      case "commission": {
        if (!Number.isInteger(command.index) || command.index < 0 || command.index > this.unlocked || command.index >= COMMISSIONS.length) return { ok: false, reason: "That commission is still locked." };
        this.load(command.index); return { ok: true, reason: null };
      }
      case "next": {
        if (this.sim.snapshot().status !== "won") return { ok: false, reason: "Finish this commission first." };
        if (this.index < COMMISSIONS.length - 1) this.load(this.index + 1);
        return { ok: true, reason: null };
      }
    }
  }
  private load(index: number): void {
    this.index = index; this.sim = new MechanismSim(COMMISSIONS[index]!); this.selected = "anvil"; this.trials = 0; this.hintsUsed = 0; this.score = 0;
  }
  public step(): GameSnapshot {
    const wasWon = this.sim.snapshot().status === "won";
    this.sim.step();
    const state = this.sim.snapshot();
    if (state.status === "won" && !wasWon) {
      this.score = Math.max(100, Math.round(600 + (COMMISSIONS[this.index]!.budget - state.cost) * 4 + Math.max(0, 3 - this.trials) * 100 + (3 - this.hintsUsed) * 50));
      if (!this.completed.includes(this.index)) { this.completed.push(this.index); this.totalScore += this.score; }
      this.unlocked = Math.max(this.unlocked, Math.min(COMMISSIONS.length - 1, this.index + 1));
    }
    return this.snapshot();
  }
  public drainEvents(): readonly ChainEvent[] { return this.sim.drainEvents(); }
  public loadSolution(): void {
    if (this.sim.snapshot().status === "running") this.sim.rewind();
    this.sim.reset();
    const solution = COMMISSIONS[this.index]!.solution;
    for (const station of STATIONS) { const part = solution[station]; this.sim.place(station, part.piece, part.setting); }
  }
}
