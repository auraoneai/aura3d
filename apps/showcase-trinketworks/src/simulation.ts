/**
 * Seeded, fixed-step commission simulation. Rendering, sound, vibration and time
 * are deliberately absent. Discrete pointer/keyboard/bot intents share this queue.
 * The gear train is route-local analytic mechanics, not an external rigid-body claim.
 */
import {
  COMMISSIONS, DEFAULT_SEED, FAULT_RULES, FINISHES, GEAR_STOCK, STEP_SECONDS, faultOf, finishOf,
  type CommissionSpec, type FinishId, type GearTeeth, type PartDesign, type ToolId
} from "./commissions.js";

export const GEAR_MODULE = 0.008;
export const PERFORMANCE_SECONDS = 8;
export const MIN_SCORE = 62;

export interface PartState extends PartDesign {
  readonly damage: readonly [number, number, number];
  readonly identified: boolean;
}

export interface GearSlot {
  teeth: GearTeeth | null;
  /** Radial centre-spacing error in metres; measured against the gear module. */
  spacingError: number;
  /** Wheel-plane misalignment in radians. */
  alignmentError: number;
}

export interface GearAnalysis {
  readonly complete: boolean;
  readonly meshing: boolean;
  readonly speed: number;
  readonly torque: number;
  readonly efficiency: number;
  readonly direction: 1 | -1 | 0;
  readonly reversals: number;
  readonly energy: number;
  readonly linkIntegrity: number;
  readonly issues: readonly string[];
}

export interface CommissionScore {
  readonly commission: string;
  readonly fidelity: number;
  readonly functionality: number;
  readonly craftsmanship: number;
  readonly total: number;
  readonly passed: boolean;
  readonly meanSpeed: number;
  readonly peakSpeed: number;
  readonly inspections: number;
  readonly letter: string;
  readonly note: string;
}

export type Phase = "restore" | "fit" | "perform" | "result" | "closed";
export type InputCommand =
  | { readonly type: "inspect"; readonly part: number }
  | { readonly type: "tool"; readonly tool: ToolId; readonly part: number }
  | { readonly type: "finish"; readonly finish: FinishId }
  | { readonly type: "fit" }
  | { readonly type: "gear"; readonly slot: number; readonly teeth: GearTeeth | null }
  | { readonly type: "adjust"; readonly slot: number; readonly control: "spacing" | "alignment"; readonly direction: -1 | 1 }
  | { readonly type: "wind" }
  | { readonly type: "test" }
  | { readonly type: "next" }
  | { readonly type: "restart" }
  | { readonly type: "restartAll" };

export interface InputReceipt {
  readonly accepted: boolean;
  readonly event: string;
  readonly message: string;
}

export interface PerformanceState {
  readonly elapsed: number;
  readonly energy: number;
  readonly drive: number;
  readonly angle: number;
  readonly distance: number;
  readonly hops: number;
  readonly samples: number;
  readonly speedSum: number;
  readonly peakSpeed: number;
  readonly stalled: boolean;
}

export interface WorkshopState {
  readonly version: 1;
  readonly seed: number;
  readonly commission: number;
  readonly phase: Phase;
  readonly frame: number;
  readonly elapsed: number;
  readonly parts: readonly PartState[];
  readonly finish: FinishId | null;
  readonly gears: readonly GearSlot[];
  readonly wind: number;
  readonly faultyActions: number;
  readonly repairs: number;
  readonly inspections: number;
  readonly performance: PerformanceState | null;
  readonly scores: readonly CommissionScore[];
  readonly score: CommissionScore | null;
  readonly outcome: "open" | "complete" | "closed";
  readonly selectedPart: number;
  readonly selectedTool: ToolId;
  readonly queued: readonly InputCommand[];
  readonly log: readonly { readonly frame: number; readonly command: InputCommand; readonly receipt: InputReceipt }[];
}

export interface Replay {
  readonly version: 1;
  readonly game: "trinketworks";
  readonly seed: number;
  readonly frames: number;
  readonly inputs: readonly { readonly frame: number; readonly command: InputCommand }[];
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const clamp = (value: number, min = 0, max = 1): number => Math.min(max, Math.max(min, value));
const round = (value: number): number => Math.round(value * 10000) / 10000;
const stock = (value: number): GearTeeth => {
  const index = GEAR_STOCK.indexOf(value as GearTeeth);
  return GEAR_STOCK[Math.max(0, index)] ?? 16;
};
const average = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);

export class WorkshopSimulation {
  private _state: WorkshopState;
  private _rngState: number;
  private readonly initial: { seed: number; commission: number };

  public constructor(seed = DEFAULT_SEED, commission = 0) {
    this.initial = { seed: seed >>> 0, commission };
    this._rngState = seed >>> 0;
    this._state = this.makeCommission(commission);
  }

  /** Deterministic tiny-voice noise source. It never paces or varies the bot's skill. */
  private random(): number {
    let x = this._rngState;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this._rngState = x >>> 0;
    return this._rngState / 0x100000000;
  }

  public get spec(): CommissionSpec { return COMMISSIONS[this._state.commission]!; }
  public get rngState(): number { return this._rngState; }
  public state(): WorkshopState { return clone(this._state); }
  public snapshot(): WorkshopState { return this.state(); }

  private makeCommission(index: number): WorkshopState {
    const spec = COMMISSIONS[index];
    if (!spec) throw new RangeError(`Unknown commission ${index}`);
    const jitter = (this.random() - 0.5) * 0.035;
    return {
      version: 1, seed: this.initial.seed, commission: index, phase: "restore", frame: 0, elapsed: 0,
      parts: spec.parts.map((part) => ({
        ...part,
        damage: part.damage.map((value) => round(clamp(value + jitter * (value > 0 ? 1 : 0)))) as unknown as PartState["damage"],
        identified: false
      })),
      finish: null,
      gears: Array.from({ length: spec.gearCount }, () => ({ teeth: null, spacingError: 0.0024, alignmentError: 0.16 })),
      wind: 0, faultyActions: 0, repairs: 0, inspections: 0, performance: null, scores: [], score: null,
      outcome: "open", selectedPart: 0, selectedTool: "brush", queued: [], log: []
    };
  }

  public input(command: InputCommand): InputReceipt {
    const receipt: InputReceipt = { accepted: true, event: command.type, message: "Intent queued." };
    // Runtime queues must reject malformed external payloads, not merely TypeScript callers.
    if (!this.validateCommand(command)) return { accepted: false, event: "warning", message: "That input is not a supported workshop action." };
    this._state = {
      ...this._state,
      queued: [...this._state.queued, clone(command)],
      log: [...this._state.log, { frame: this._state.frame, command: clone(command), receipt }].slice(-800)
    };
    return receipt;
  }

  private validateCommand(command: InputCommand): boolean {
    if (!command || typeof command !== "object" || typeof command.type !== "string") return false;
    switch (command.type) {
      case "inspect": return this.hasPart(command.part);
      case "tool": return this.hasPart(command.part) && Object.values(FAULT_RULES).some((rule) => rule.tool === command.tool);
      case "finish": return FINISHES.some((finish) => finish.id === command.finish);
      case "gear": return this.gearSlot(command.slot) !== null && (command.teeth === null || (this.spec.stock as readonly number[]).includes(command.teeth));
      case "adjust": return this.gearSlot(command.slot) !== null && (command.control === "spacing" || command.control === "alignment") && (command.direction === 1 || command.direction === -1);
      case "fit": case "wind": case "test": case "next": case "restart": case "restartAll": return true;
      default: return false;
    }
  }

  private hasPart(part: number): boolean { return Number.isInteger(part) && part >= 0 && part < this._state.parts.length; }
  private gearSlot(slot: number): GearSlot | null { return Number.isInteger(slot) ? this._state.gears[slot] ?? null : null; }

  public runUntil(predicate: (state: WorkshopState) => boolean, maxFrames = 4000): WorkshopState {
    for (let i = 0; i < maxFrames && !predicate(this._state); i++) this.step();
    return this.state();
  }

  public step(dt = STEP_SECONDS): void {
    if (dt !== STEP_SECONDS) throw new RangeError(`The workshop advances only ${STEP_SECONDS}-second ticks.`);
    const batch = this._state.queued;
    this._state = { ...this._state, frame: this._state.frame + 1, queued: [] };
    if (["restore", "fit"].includes(this._state.phase)) {
      const elapsed = this._state.elapsed + dt;
      this._state = { ...this._state, elapsed };
      if (elapsed >= this.spec.allowedSeconds) this.completeCommission("The customer’s collection time arrived.");
    }
    for (const command of batch) this.apply(command);
    if (this._state.phase === "perform") this.stepPerformance(dt);
    // Queue rejection never advances component or mechanism state.
  }

  private updateParts(parts: readonly PartState[]): PartState[] { return parts.map((part) => ({ ...part })); }

  private fail(event: string, message: string): void {
    this._state = { ...this._state, score: this._state.score ? { ...this._state.score } : null };
    this.lastAction = { accepted: false, event, message };
  }

  /** Latest completed semantic input, for presentation only. Never used as a physics input. */
  public lastAction: InputReceipt = { accepted: true, event: "ready", message: "A new order is waiting on the desk." };

  private apply(command: InputCommand): void {
    if (command.type === "restartAll") {
      this._rngState = this.initial.seed;
      this._state = this.makeCommission(0);
      this.lastAction = { accepted: true, event: "restart", message: "A fresh workshop day, from the very first order." };
      return;
    }
    if (command.type === "restart") {
      const scores = this._state.scores;
      const log = this._state.log;
      const frame = this._state.frame;
      const gears = this._state.gears;
      const wind = this._state.wind;
      this._rngState = this.initial.seed;
      this._state = this.makeCommission(this._state.commission);
      this._state = { ...this._state, scores, log, frame, gears, wind };
      this.lastAction = { accepted: true, event: "restart", message: "The order has been reset on the bench." };
      return;
    }
    if (["result", "closed", "perform"].includes(this._state.phase) && command.type !== "next") {
      this.fail("wait", command.type === "test" ? "The toy is already performing." : "Choose the next action on the order card."); return;
    }
    switch (command.type) {
      case "inspect": {
        if (!this.hasPart(command.part)) { this.fail("warning", "Choose an actual toy component."); return; }
        const parts = this.updateParts(this._state.parts);
        const part = parts[command.part]!;
        parts[command.part] = { ...part, identified: true };
        this._state = { ...this._state, parts, selectedPart: command.part, inspections: this._state.inspections + 1 };
        const fault = faultOf(part.damage);
        this.lastAction = { accepted: true, event: "inspect", message: fault ? `${part.label}: ${FAULT_RULES[fault].label} — ${FAULT_RULES[fault].verb}.` : `${part.label}: sound structure; no repair needed.` };
        return;
      }
      case "tool": {
        if (!this.hasPart(command.part) || !Object.values(FAULT_RULES).some((rule) => rule.tool === command.tool)) { this.fail("warning", "Choose a component and a real tool."); return; }
        const parts = this.updateParts(this._state.parts);
        const part = parts[command.part]!;
        const fault = faultOf(part.damage);
        if (!fault) {
          // Extra hammering above the target silhouette is real damage, not a score click.
          if (command.tool === "mallet") parts[command.part] = { ...part, damage: [part.damage[0], clamp(part.damage[1] + 0.11), part.damage[2]] };
          this._state = { ...this._state, parts, faultyActions: this._state.faultyActions + 1, selectedTool: command.tool, selectedPart: command.part };
          this.fail("mishap", command.tool === "mallet" ? "Too much force: that tap made a fresh dent." : `${part.label} is already smooth. Stop before removing more material.`);
          return;
        }
        if (FAULT_RULES[fault].tool !== command.tool) {
          parts[command.part] = { ...part, damage: [part.damage[0], clamp(part.damage[1] + (command.tool === "mallet" ? 0.06 : 0.025)), part.damage[2]] };
          this._state = { ...this._state, parts, selectedPart: command.part, selectedTool: command.tool, faultyActions: this._state.faultyActions + 1 };
          this.fail("mishap", `${FAULT_RULES[fault].label} needs the ${FAULT_RULES[fault].tool}, not the ${command.tool}.`);
          return;
        }
        const faultIndex = (["grime", "dent", "burr"] as const).indexOf(fault);
        const damage = [...part.damage] as [number, number, number];
        const strength = fault === "grime" ? 0.28 : fault === "dent" ? 0.2 : 0.24;
        damage[faultIndex] = round(Math.max(0, damage[faultIndex] - strength));
        const restored = faultOf(damage) === null;
        // Remove-and-restore above the tolerance still earns component state; exact geometry follows rest pose.
        if (fault === "dent" && damage[1] <= 0.001) damage[1] = 0;
        parts[command.part] = { ...part, damage, identified: true };
        this._state = {
          ...this._state, parts, selectedPart: command.part, selectedTool: command.tool,
          repairs: this._state.repairs + (restored ? 1 : 0)
        };
        this.lastAction = { accepted: true, event: restored ? "restored" : "repair", message: restored ? `${part.label} is repaired and ready for finishing.` : `${part.label}: ${Math.round((1 - damage[faultIndex]) * 100)}% of this repair pass complete.` };
        return;
      }
      case "finish":
        this._state = { ...this._state, finish: command.finish };
        this.lastAction = { accepted: true, event: "finish", message: `${finishOf(command.finish).name} applied to the routed material slots; mechanical parts stay bare.` };
        return;
      case "fit":
        this._state = { ...this._state, phase: "fit" };
        this.lastAction = { accepted: true, event: "toolkit", message: "Fit each gear to a shaft, align it, then wind and test the mechanism." };
        return;
      case "gear": {
        const slot = command.slot;
        if (!this.gearSlot(slot) || (command.teeth !== null && !(this.spec.stock as readonly number[]).includes(command.teeth))) { this.fail("warning", "That gear is not stocked for this order."); return; }
        const gears = this._state.gears.map((gear) => ({ ...gear }));
        gears[slot] = { ...gears[slot]!, teeth: command.teeth };
        this._state = { ...this._state, gears };
        this.lastAction = { accepted: true, event: "gear", message: command.teeth === null ? "Gear removed from the shaft." : `${command.teeth}-tooth gear seated. Check the centre spacing and wheel-plane alignment.` };
        return;
      }
      case "adjust": {
        if (!this.gearSlot(command.slot)) { this.fail("warning", "Choose a gear shaft to adjust."); return; }
        const gears = this._state.gears.map((gear) => ({ ...gear }));
        const gear = gears[command.slot]!;
        const delta = command.direction;
        gears[command.slot] = command.control === "spacing"
          ? { ...gear, spacingError: round(clamp(gear.spacingError + delta * 0.0012, -0.008, 0.008)) }
          : { ...gear, alignmentError: round(clamp(gear.alignmentError + delta * 0.08, -0.4, 0.4)) };
        this._state = { ...this._state, gears };
        this.lastAction = { accepted: true, event: "adjust", message: `${command.control === "spacing" ? "Centre distance" : "Axle alignment"} adjusted by one calibrated step.` };
        return;
      }
      case "wind":
        if (!this._state.gears.every((gear) => gear.teeth !== null)) { this.fail("warning", "Every shaft needs a fitted gear before winding."); return; }
        this._state = { ...this._state, wind: round(Math.min(0.8, this._state.wind + 0.1)) };
        this.lastAction = { accepted: true, event: "wind", message: this._state.wind >= 0.8 ? "The spring is fully wound and its safety clutch is holding." : `${Math.round(this._state.wind * 100)}% spring charge. The clutch catches each turn.` };
        return;
      case "test": {
        if (!this._state.gears.every((gear) => gear.teeth !== null)) { this.fail("warning", "Fit every gear before the performance test."); return; }
        if (this._state.wind < 0.25) { this.fail("warning", "Wind the spring at least three clicks before testing."); return; }
        this._state = {
          ...this._state, phase: "perform",
          performance: { elapsed: 0, energy: this._state.wind / 0.8, drive: 0, angle: 0, distance: 0, hops: 0, samples: 0, speedSum: 0, peakSpeed: 0, stalled: false }
        };
        this.lastAction = { accepted: true, event: "windup", message: "Test running. Watch the toy, the slowing spring and the measured movement." };
        return;
      }
      case "next": {
        if (this._state.phase !== "result" || !this._state.score) { this.fail("wait", "A performance result is needed before the next order."); return; }
        const next = this._state.commission + 1;
        if (next >= COMMISSIONS.length) {
          this._state = { ...this._state, phase: "closed", outcome: "closed" };
          this.lastAction = { accepted: true, event: "closed", message: "All three order tags are on the workshop shelf." };
          return;
        }
        if (!this._state.score.passed) { this.fail("retry", "Finish this commission’s repair before taking the next customer’s toy."); return; }
        this._rngState = this.initial.seed;
        const scores = this._state.scores;
        const log = this._state.log;
        const frame = this._state.frame;
        this._state = this.makeCommission(next);
        this._state = { ...this._state, scores, log, frame };
        this.lastAction = { accepted: true, event: "commission", message: `${this.spec.customer} has left ${this.spec.toyName} on the bench.` };
      }
    }
  }

  private stepPerformance(dt: number): void {
    const perf = this._state.performance;
    if (!perf) return;
    const analysis = this.analyzeGears(perf.energy);
    const linked = this._state.parts.reduce((sum, part) => sum + part.load * this.structuralIntegrity(part), 0) / Math.max(0.1, this._state.parts.reduce((sum, part) => sum + part.load, 0));
    const speed = analysis.meshing && linked > 0.04 ? analysis.speed * (0.55 + linked * 0.45) : 0;
    const elapsed = perf.elapsed + dt;
    const energy = Math.max(0, perf.energy - (analysis.torque * speed / 360 + 0.003) * dt);
    const angle = perf.angle + speed * dt * 2.4 * analysis.direction;
    let hops = perf.hops;
    if (this.spec.motion === "hop") hops = Math.floor(Math.abs(angle) / (Math.PI * 0.72));
    const next = {
      elapsed, energy, drive: speed, angle,
      distance: perf.distance + speed * dt * (this.spec.motion === "hop" ? 0.35 : 0.58),
      hops, samples: perf.samples + 1, speedSum: perf.speedSum + speed, peakSpeed: Math.max(perf.peakSpeed, speed),
      stalled: perf.stalled || (elapsed > 1 && speed < 0.035)
    };
    this._state = { ...this._state, performance: next };
    if (elapsed >= 1.15 && next.stalled) {
      this.completeCommission("The mechanism stalled under load. Inspect the order notes and the affected drive parts.");
    } else if (elapsed >= PERFORMANCE_SECONDS) {
      this.completeCommission("The performance test is complete.");
    }
  }

  private bandScore(value: number, [min, max]: readonly [number, number]): number {
    if (value < min) return clamp(1 - (min - value) / Math.max(0.05, min));
    if (value > max) return clamp(1 - (value - max) / Math.max(0.1, (max - min) * 1.25));
    return 1;
  }

  /** Pairs share module; pitch diameters, centre spacing and gear reversal are explicit. */
  public analyzeGears(energy = this._state.wind / 0.8): GearAnalysis {
    const gears = this._state.gears;
    const issues: string[] = [];
    if (gears.some((gear) => gear.teeth === null)) return { complete: false, meshing: false, speed: 0, torque: 0, efficiency: 0, direction: 0, reversals: gears.length - 1, energy, linkIntegrity: 0, issues: ["Fill every shaft with a stocked gear."] };
    let drive = 1.5 * Math.pow(energy, 0.5) * Math.pow(1.7, this._state.commission / 2);
    let efficiency = 1;
    let ratio = 1;
    for (let index = 0; index < gears.length - 1; index++) {
      const driver = gears[index]!, driven = gears[index + 1]!;
      const driverTeeth = stock(driver.teeth ?? 16), drivenTeeth = stock(driven.teeth ?? 16);
      const nominal = GEAR_MODULE * (driverTeeth + drivenTeeth) / 2;
      const spacing = Math.max(0, nominal + driver.spacingError + driven.spacingError);
      const centreError = Math.abs(spacing - nominal) / nominal;
      const alignment = Math.abs(driver.alignmentError - driven.alignmentError) + Math.abs(driven.alignmentError) * 0.45;
      const pairEfficiency = clamp(0.975 * Math.sqrt(1 - Math.min(0.7, Math.abs(drivenTeeth - driverTeeth) * 0.04)) * Math.exp(-Math.pow(centreError / 0.2, 2) - Math.pow(alignment / 0.5, 2)), 0, 0.99);
      if (centreError > 0.015) issues.push(`Gear ${index + 1}/${index + 2}: centre spacing does not match the shared module.`);
      if (alignment > 0.28) issues.push(`Gear ${index + 1}/${index + 2}: the teeth meet at an angle. Align both axle planes.`);
      efficiency *= pairEfficiency;
      if (index === 0) ratio = drivenTeeth / driverTeeth;
    }
    const linkIntegrity = this._state.parts.reduce((sum, part) => sum + part.load * this.structuralIntegrity(part), 0) / Math.max(0.1, this._state.parts.reduce((sum, part) => sum + part.load, 0));
    efficiency *= Math.pow(linkIntegrity, 0.6);
    // Contact ratio enters torque once, not four times. Small drivers transmit
    // less continuous torque: fewer tooth pairs, more sliding and load sensitivity.
    drive *= Math.pow(efficiency, 1.3) * linkIntegrity;
    const torque = drive * ratio;
    const finishDrag = this._state.finish ? finishOf(this._state.finish).drag + (this._state.finish === this.spec.finish ? 0 : 0.03) : 0.08;
    const resilience = this._state.finish ? finishOf(this._state.finish).resilience : 0.85;
    const speed = (drive / ratio / (this.spec.load + finishDrag + 0.85)) * (0.86 + 0.14 * resilience) * 2.0;
    const direction = ((-1) ** (gears.length - 1)) as 1 | -1;
    const meshing = issues.length === 0;
    const fullTorque = torque * (1 - finishDrag * 0.65);
    if (fullTorque < this.spec.torque[0]) issues.push(`The output is too weak (${fullTorque.toFixed(2)} N·cm). Increase the driven:driver tooth ratio.`);
    if (fullTorque > this.spec.torque[1]) issues.push(`The output is over-geared (${fullTorque.toFixed(2)} N·cm). Reduce the tooth ratio.`);
    if (speed < this.spec.speed[0]) issues.push(`${this.spec.motion === "hop" ? "Lift" : "Output speed"} is too low (${speed.toFixed(2)}).`);
    if (speed > this.spec.speed[1]) issues.push(`The mechanism is too fast (${speed.toFixed(2)}). Reduce driver speed or increase the tooth ratio.`);
    if (direction !== this.spec.direction) issues.push(`The output turns the wrong way: the toy will not ${this.spec.motionLabel}.`);
    return { complete: true, meshing, speed, torque: fullTorque, efficiency, direction, reversals: gears.length - 1, energy, linkIntegrity: round(linkIntegrity), issues };
  }

  private structuralIntegrity(part: PartState): number {
    const faultSum = Math.max(0, average(part.damage) - 0.04);
    return clamp(1 - faultSum * 2.2);
  }

  private completedRepairs(): number {
    return average(this._state.parts.map((part) => clamp(1 - average(part.damage) * 1.2)));
  }

  private completeCommission(reason: string): void {
    if (this._state.phase === "result" || this._state.phase === "closed") return;
    const repair = this.completedRepairs();
    const identified = this._state.parts.filter((part) => part.identified).length / this._state.parts.length;
    const finish = this._state.finish === this.spec.finish ? 100 : this._state.finish ? 50 : 20;
    const fidelity = Math.round(clamp(repair * 0.7 + identified * 0.08 + finish / 100 * 0.22) * 100);
    const perf = this._state.performance;
    const meanSpeed = perf ? perf.speedSum / Math.max(1, perf.samples) : 0;
    const analysis = this.analyzeGears(perf?.energy ?? 0);
    const speedFit = this.bandScore(meanSpeed, this.spec.speed);
    const torqueFit = this.bandScore(analysis.torque * 1.06, this.spec.torque);
    const direction = analysis.direction === this.spec.direction ? 100 : 0;
    const mechanical = analysis.meshing ? 0.48 + analysis.efficiency * 0.52 : 0;
    const functionality = Math.round(clamp((speedFit * 0.46 + torqueFit * 0.28 + direction / 100 * 0.16 + mechanical * 0.1) * (perf ? 1 : 0.25)) * 100);
    const craftsmanship = Math.round(clamp(100 - this._state.faultyActions * 9 - Math.max(0, this._state.elapsed - this.spec.allowedSeconds * 0.5) * 0.08, 0, 100));
    const raw = fidelity * 0.46 + functionality * 0.41 + craftsmanship * 0.13;
    const passed = fidelity >= 62 && functionality >= 48 && repair >= 0.78 && raw >= MIN_SCORE;
    const total = Math.round(passed ? raw : Math.min(MIN_SCORE - 1, raw * 0.85));
    const letter = total >= 90 ? "A+" : total >= 80 ? "A" : total >= 70 ? "B" : total >= MIN_SCORE ? "C" : "Needs work";
    const note = passed ? "The customer collects a beautifully repaired, working toy." : analysis.issues[0] ?? (repair < 0.78 ? "Too many damaged surfaces remain. Finish the ordered repairs." : reason);
    const score: CommissionScore = {
      commission: this.spec.toyName, fidelity, functionality, craftsmanship, total, passed,
      meanSpeed: round(meanSpeed), peakSpeed: round(perf?.peakSpeed ?? 0), inspections: this._state.inspections, letter, note
    };
    this._state = { ...this._state, phase: "result", score, scores: [...this._state.scores, score] };
    this.lastAction = { accepted: passed, event: passed ? "success" : "failure", message: note };
  }

  public replay(): Replay {
    return { version: 1, game: "trinketworks", seed: this.initial.seed, frames: this._state.frame, inputs: this._state.log.map((entry) => ({ frame: entry.frame, command: clone(entry.command) })) };
  }
}

/** Replay same-tick intents in their original insertion order; no app or DOM is needed. */
export function createReplay(replay: Replay): WorkshopSimulation {
  if (replay.game !== "trinketworks" || replay.version !== 1) throw new Error("Not a Trinketworks replay.");
  const simulation = new WorkshopSimulation(replay.seed);
  const frames = new Map<number, InputCommand[]>();
  for (const input of replay.inputs) {
    const list = frames.get(input.frame) ?? [];
    list.push(clone(input.command)); frames.set(input.frame, list);
  }
  for (let frame = 0; frame < replay.frames; frame++) {
    for (const command of frames.get(frame) ?? []) simulation.input(command);
    simulation.step();
  }
  return simulation;
}

/** Exact final outcome is replayable, even when the log is bounded for long sessions. */
export function deterministicChecksum(simulation: WorkshopSimulation): string {
  const state = simulation.state();
  let hash = 2166136261;
  const text = JSON.stringify({ ...state, log: [] }) + `:${simulation.rngState}`;
  for (let i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
