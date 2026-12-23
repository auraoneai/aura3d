import type { InputAction, Sim } from "./contract.js";
import { advance, createSimulation } from "./simulation.js";
import { ROOST } from "./scenarios.js";

export interface ReplayFrame { readonly tick: number; readonly stage: number; readonly actions: readonly InputAction[] }
export interface Replay { readonly format: "cloudherd-input-v1"; readonly seed: number; readonly frames: readonly ReplayFrame[] }

function keepOnGarden(point: { x: number; z: number }): { x: number; z: number } {
  const radius = Math.hypot(point.x / 10, point.z / 5.8);
  const scale = radius > 0.91 ? 0.91 / radius : 1;
  return { x: Math.round(point.x * scale * 2) / 2, z: Math.round(point.z * scale * 2) / 2 };
}

/** The policy chooses real placement/rotation actions, never poses or outcomes. */
export class PlaySession {
  sim = createSimulation();
  private readonly log: ReplayFrame[] = [];
  private manual = 0;
  private policyEnabled = false;
  private winTicks = 0;
  reset(seed = this.sim.state.seed): void {
    this.sim = createSimulation(seed); this.log.length = 0; this.manual = 0; this.winTicks = 0;
  }
  setAutoplay(enabled: boolean): void { this.policyEnabled = enabled; }
  get autoplay(): boolean { return this.policyEnabled; }
  get manualActions(): number { return this.manual; }
  get replay(): Replay { return { format: "cloudherd-input-v1", seed: this.sim.state.seed, frames: structuredClone(this.log) }; }

  policy(): readonly InputAction[] {
    const s = this.sim.state;
    const active = s.roster.filter((c) => c.active);
    const x = active.reduce((sum, c) => sum + c.x, 0) / Math.max(1, active.length);
    const z = active.reduce((sum, c) => sum + c.z, 0) / Math.max(1, active.length);
    let target: { x: number; z: number } | null = null;
    if (s.dewCollected < this.sim.scenario.dewRequired) {
      // Visit persistent dew waypoints rather than switching target every
      // frame to a mote behind the centroid; input is still the wind only.
      target = this.sim.scenario.dew.find((_, i) => !s.collected[i]) ?? null;
    } else target = ROOST;
    if (!target) return [];
    // Do not leave a finished eddy holding the flock at a harvested mote:
    // explicitly reconfigure it, then rotate it into the current flow.
    const spent = s.winds.findIndex((v) => v.kind === "eddy" && this.sim.scenario.dew.some((dew, i) =>
      s.collected[i] && Math.hypot(dew.x - v.x, dew.z - v.z) < 0.75));
    if (spent >= 0) {
      const v = s.winds[spent]!;
      return [{ type: "place", x: v.x, z: v.z, kind: "breeze" }];
    }
    // Re-aim the breeze actually working the flock — the nearest one — and
    // only while it is close enough to matter. Rotating a distant vane costs
    // the whole policy beat and never moves a creature.
    const direction = ((Math.round(Math.atan2(target.z - z, target.x - x) / (Math.PI / 4)) % 8) + 8) % 8;
    let inward = -1;
    let inwardDistance = Infinity;
    for (let i = 0; i < s.winds.length; i += 1) {
      const zone = s.winds[i]!;
      if (zone.kind !== "breeze") continue;
      const zoneDistance = Math.hypot(zone.x - x, zone.z - z);
      if (zoneDistance < inwardDistance) { inwardDistance = zoneDistance; inward = i; }
    }
    if (inward >= 0 && inwardDistance < 5 && s.winds[inward]!.direction !== direction) return [{ type: "rotate", index: inward }];
    const dx = target.x - x;
    const dz = target.z - z;
    const d = Math.max(0.1, Math.hypot(dx, dz));
    const gathering = s.dewCollected < this.sim.scenario.dewRequired;
    // Capture with an eddy only once the flock is inside the vortex's reach;
    // until then push from behind with a breeze so the flock can close in.
    const nearTarget = gathering && d < 2.6;
    const proposed = keepOnGarden(nearTarget
      ? target : { x: x - dx / d * 1.65, z: z - dz / d * 1.65 });
    const kind = nearTarget ? "eddy" : "breeze";
    if (s.winds.length === 0) return [{ type: "place", x, z, kind: "breeze" }];
    const existingIndex = s.winds.findIndex((v) => v.x === proposed.x && v.z === proposed.z && v.kind === kind);
    if (existingIndex >= 0) {
      if (kind === "breeze" && s.winds[existingIndex]!.direction !== direction) return [{ type: "rotate", index: existingIndex }];
    } else if (s.winds.length < this.sim.scenario.capacity) {
      return [{ type: "place", ...proposed, kind }];
    } else {
      let recall = -1;
      let farthest = 0;
      for (let i = 0; i < s.winds.length; i += 1) {
        const zone = s.winds[i]!;
        const distance = Math.hypot(zone.x - x, zone.z - z);
        if (distance > farthest) { farthest = distance; recall = i; }
      }
      if (recall >= 0) return [{ type: "recall", index: recall }];
    }
    return [];
  }

  apply(actions: Iterable<InputAction>, origin: "manual" | "autoplay" | "replay"): void {
    const queue = [...actions];
    if (queue.length === 0) return;
    this.log.push({ tick: this.sim.state.tick, stage: this.sim.state.stage, actions: structuredClone(queue) });
    if (origin === "manual") { this.manual += queue.length; this.policyEnabled = false; }
    this.sim.step(queue);
  }
  step(): void {
    this.advanceIfWon();
    if (this.sim.state.status === "playing" && this.sim.state.tick % 90 === 0 && this.policyEnabled) this.apply(this.policy(), "autoplay");
    this.sim.step();
  }
  /** One session step driven by recorded input instead of the live policy. */
  stepReplay(frames: readonly ReplayFrame[]): void {
    this.advanceIfWon();
    if (this.sim.state.status === "playing") {
      const frame = frames.find((f) => f.tick === this.sim.state.tick && f.stage === this.sim.state.stage);
      if (frame) this.sim.step(frame.actions.map((a) => structuredClone(a)));
    }
    this.sim.step();
  }
  private advanceIfWon(): void {
    const s = this.sim.state;
    if (s.status !== "won" || s.stage >= 2) return;
    this.winTicks += 1;
    if (this.winTicks >= 150) {
      const next = advance(this.sim);
      if (next) this.sim = next;
      this.winTicks = 0;
    }
  }
  evidence(): Record<string, unknown> {
    const s = this.sim.state;
    return {
      tick: s.tick, elapsed: s.elapsed, seed: s.seed, stage: s.stage + 1,
      scenario: this.sim.scenario.name, state: s.status, reason: s.reason,
      score: s.score, stageScore: s.stageScore, dew: s.dewCollected,
      requiredDew: this.sim.scenario.dewRequired, active: s.roster.filter((c) => c.active).length,
      total: s.roster.length, courage: s.courage, gusts: s.gustNumber,
      placements: s.placements, rotations: s.rotations, recalls: s.recalls,
      rosterEdits: s.rosterEdits, manualActions: this.manual, autoplay: this.policyEnabled,
      digest: this.sim.digest(), simulationCount: s.roster.length,
      entities: s.roster.filter((c) => c.active).map((c) => ({ id: c.id, species: c.species, x: c.x, z: c.z, altitude: c.altitude }))
    };
  }
  record(): Replay { return structuredClone(this.replay); }
}

/** Bounded, cooperative sampling contract backed by this game's real simulation. */
export class CloudherdAutoplay {
  enabled = false;
  private cancelled = false;
  constructor(private readonly session: PlaySession) {}
  setEnabled(value: boolean): void { this.enabled = value && !this.cancelled; this.session.setAutoplay(this.enabled); }
  update(): void { this.session.setAutoplay(this.enabled && !this.cancelled); }
  cancel(): void { this.cancelled = true; this.enabled = false; }
  state(): Record<string, unknown> { return { enabled: this.enabled, cancelled: this.cancelled, ...this.session.evidence() }; }
  channelSample(): Record<string, unknown> {
    const e = this.session.evidence();
    return { tick: e.tick, worldTimeSec: e.elapsed, simState: e.state, dataClientCount: e.simulationCount, activeEntities: e.entities, statusDigest: e.digest };
  }
}

export function replayToTick(replay: Replay, tick: number): PlaySession {
  const session = new PlaySession();
  session.reset(replay.seed);
  for (let current = 0; current < tick; current += 1) session.stepReplay(replay.frames);
  return session;
}
