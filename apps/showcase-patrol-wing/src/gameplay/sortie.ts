/**
 * Patrol Wing sortie: the deterministic fixed-step core of one patrol.
 *
 * Flight, ring sensors (Rapier), drone waves, cannon rounds, return fire,
 * hull, landing and grading all live here with no renderer, DOM or audio, so
 * the app and the unit tests run the exact same rules. `step` returns the
 * events of that step; the app turns them into fx, sound and HUD text.
 */
import { createArenaPhysics, createArenaPhysicsAsync, type ArenaPhysics } from "./arena-physics";
import { PAD_CENTER, PAD_HEADING_YAW, PAD_RADIUS, PAD_Y, terrainSurface } from "./course-data";
import { directFlight, type DirectorMode } from "./director";
import { createDroneSwarm, ORB_DAMAGE, type DroneSwarm } from "./drones";
import { FlightModel, FLIGHT_DT, type FlightInput, type FlightOutcome, type Vec3 } from "./flight";
import { droneSpeed, gradePatrol, interceptSpawns, RingTracker, ringHalfExtent, WAVE_TRIGGERS, WAVES_PER_PATROL, type GradeBreakdown, type RingEntryResult } from "./patrol";
import { MUZZLE_AHEAD, RoundPool } from "./rounds";
import { Cannon } from "./weapons";
import { heroPose } from "../pose";

export type SortieState = "preflight" | "patrol" | "graded" | "incomplete" | "crashed" | "shot-down" | "complete";

export const HULL_MAX = 100;
export const BOUNCE_SCRAPE = 6;
export const IMPACT_LIFE = 0.16;
export const IMPACT_POOL = 6;
/** Drones dash at this multiple of the plane's airspeed when left behind. */
export const DRONE_CATCH_UP_FACTOR = 1.12;
/** Autopilot turns to engage a drone farther than this (metres). */
export const INTERCEPT_RANGE = 20;
export const LANDING = { padCenter: PAD_CENTER, padY: PAD_Y, padRadius: PAD_RADIUS } as const;
export const SPAWN = { position: [PAD_CENTER[0], PAD_Y + 0.42, PAD_CENTER[2]] as Vec3, headingYaw: PAD_HEADING_YAW };

export type SortieEvent =
  | { readonly type: "takeoff" }
  | { readonly type: "ring"; readonly index: number; readonly entry: RingEntryResult }
  | { readonly type: "orb-hit" }
  | { readonly type: "shot-down" }
  | { readonly type: "wave"; readonly wave: number }
  | { readonly type: "fired"; readonly muzzle: Vec3 }
  | { readonly type: "cannon-hit"; readonly targetId: string; readonly at: Vec3 | null }
  | { readonly type: "drone-down"; readonly id: string; readonly at: Vec3 }
  | { readonly type: "pad-bounce" }
  | { readonly type: "graded"; readonly grade: GradeBreakdown }
  | { readonly type: "incomplete" }
  | { readonly type: "crash"; readonly outcome: Extract<FlightOutcome, "crash-terrain" | "crash-ocean"> };

export interface SortieStepResult {
  readonly events: readonly SortieEvent[];
  /** Controls actually flown this step (after the flight director). */
  readonly controls: FlightInput;
  /** True when this step belongs to the recorded patrol (ghost input log). */
  readonly recorded: boolean;
}


/**
 * On the pad any flight key (arrows, WASD, Q/E or Shift) spools the engine,
 * so a player who only tries the arrow keys still takes off. Attitude keys
 * do not rotate the plane before lift-off (the roll starts wings and nose
 * level); Ctrl still cuts power.
 */
export function preflightInput(input: FlightInput): FlightInput {
  const anyFlightKey = input.throttleUp || input.pitchUp || input.pitchDown || input.rollLeft || input.rollRight || input.yawLeft || input.yawRight;
  return {
    pitchUp: false,
    pitchDown: false,
    rollLeft: false,
    rollRight: false,
    yawLeft: false,
    yawRight: false,
    throttleUp: anyFlightKey && !input.throttleDown,
    throttleDown: input.throttleDown
  };
}

export class PatrolSortie {
  flight = new FlightModel({ ...SPAWN, grounded: "preflight" });
  readonly rings = new RingTracker();
  readonly cannon = new Cannon();
  readonly swarm: DroneSwarm = createDroneSwarm().swarm;
  readonly rounds = new RoundPool();
  arena: ArenaPhysics;
  state: SortieState = "preflight";
  patrol: number;
  hull = HULL_MAX;
  timeInPatrol = 0;
  muzzleTimer = 0;
  impactCount = 0;
  directorMode: DirectorMode = "ring";
  readonly impacts: { position: Vec3; life: number }[] = [];
  readonly spawnedWaves = new Set<number>();
  private readonly lastDronePositions = new Map<string, Vec3>();

  static async createAsync(patrol = 1): Promise<PatrolSortie> {
    const arena = await createArenaPhysicsAsync(ringHalfExtent(patrol));
    return new PatrolSortie(patrol, arena);
  }

  constructor(patrol = 1, preloadedArena?: ArenaPhysics) {
    this.patrol = patrol;
    this.arena = preloadedArena ?? createArenaPhysics(ringHalfExtent(patrol));
  }

  reset(patrol: number): void {
    this.patrol = patrol;
    this.flight = new FlightModel({ ...SPAWN, grounded: "preflight" });
    this.rings.reset();
    this.cannon.resetCounters();
    this.swarm.reset();
    this.rounds.reset();
    this.arena = createArenaPhysics(ringHalfExtent(patrol));
    this.hull = HULL_MAX;
    this.timeInPatrol = 0;
    this.muzzleTimer = 0;
    this.impactCount = 0;
    this.impacts.length = 0;
    this.spawnedWaves.clear();
    this.directorMode = "ring";
    this.state = "preflight";
  }

  get objectiveComplete(): boolean {
    return this.rings.complete && this.spawnedWaves.size >= WAVES_PER_PATROL && this.swarm.allCleared;
  }

  /** The engine can spool up on the pad without reaching takeoff speed.
   * Return to idle once the throttle and displayed speed have both settled. */
  get phase(): SortieState | "run-up" {
    if (this.state === "preflight" && (this.flight.throttle > 0 || Math.round(this.flight.speed * 3.6) > 0)) return "run-up";
    return this.state;
  }

  get active(): boolean {
    return this.state === "preflight" || this.state === "patrol";
  }

  private damage(amount: number, events: SortieEvent[]): void {
    this.hull = Math.max(0, this.hull - Math.max(0, amount));
    if (this.hull <= 0 && this.active) {
      this.state = "shot-down";
      events.push({ type: "shot-down" });
    }
  }

  /** One fixed FLIGHT_DT step. `raw` is the player's input; `autopilot` flies every axis. */
  step(raw: FlightInput, fireHeld: boolean, autopilot: boolean): SortieStepResult {
    const events: SortieEvent[] = [];
    const flight = this.flight;
    const fire = fireHeld || autopilot;
    if (this.muzzleTimer > 0) this.muzzleTimer = Math.max(0, this.muzzleTimer - FLIGHT_DT);
    this.rounds.step(FLIGHT_DT);
    for (let i = this.impacts.length - 1; i >= 0; i -= 1) {
      this.impacts[i]!.life -= FLIGHT_DT;
      if (this.impacts[i]!.life <= 0) this.impacts.splice(i, 1);
    }

    let flown: FlightInput = { ...raw, throttleUp: raw.throttleUp || autopilot };
    if (this.state === "preflight") flown = preflightInput(flown);
    let controls = flown;
    if (this.state === "patrol") {
      const directed = directFlight(flight, flown, {
        nextRing: this.rings.nextRing,
        objectiveComplete: this.objectiveComplete,
        autopilot,
        ...(autopilot ? this.interceptTarget() : {})
      });
      controls = directed.input;
      this.directorMode = directed.mode;
    }

    const wasGrounded = flight.grounded;
    const result = flight.step(controls, FLIGHT_DT, terrainSurface, LANDING);
    if (this.state === "preflight" && wasGrounded === "preflight" && flight.grounded === "airborne") {
      this.state = "patrol";
      this.timeInPatrol = 0;
      events.push({ type: "takeoff" });
    }
    const recorded = this.state === "patrol";
    if (recorded) this.timeInPatrol += FLIGHT_DT;
    this.applyOutcome(result.outcome, events);
    if (!this.active) return { events, controls, recorded };

    // Sensor layer: rings, pad, return-fire orbs.
    this.arena.setPlayerPosition(flight.position);
    for (const event of this.arena.step(FLIGHT_DT)) {
      if (event.kind === "ring") {
        const index = Number(event.id.slice("ring:".length));
        const entry = this.rings.registerEntry(index);
        if (entry === "advanced" || entry === "skipped-invalid") events.push({ type: "ring", index, entry });
      } else if (event.kind === "orb-hit" && event.other === "player") {
        events.push({ type: "orb-hit" });
        this.damage(ORB_DAMAGE, events);
      }
    }
    if (!this.active) return { events, controls, recorded };

    // Drone waves off ring milestones.
    for (let wave = 0; wave < WAVES_PER_PATROL; wave += 1) {
      if (!this.spawnedWaves.has(wave) && this.rings.passedCount >= WAVE_TRIGGERS[wave]!) {
        this.spawnedWaves.add(wave);
        // The wave enters the nose corridor at dogfight range from the plane's
        // live transform (the gates are 160 to 380 m apart, so a wave parked
        // at a gate would be met long after the trigger, or not at all).
        this.swarm.spawnWave(interceptSpawns(this.patrol, wave, flight.position, flight.forward));
        events.push({ type: "wave", wave });
      }
    }

    // Cannon: the burst box resolves hits in the combat world; a drawn round
    // leaves the spinner and converges on the drone the burst can reach.
    // Only fire when a drone is live (no rounds over an empty sky on autopilot).
    if (this.cannon.tryFire(fire && (!autopilot || this.swarm.liveCount > 0), FLIGHT_DT)) {
      const p = flight.position;
      const f = flight.forward;
      this.swarm.beginCannonAttack([f[0] * 6, f[1] * 6, f[2] * 6]);
      this.muzzleTimer = 0.05;
      const hub = heroPose(p, f, flight.up).hub;
      const muzzle: Vec3 = [hub[0] + f[0] * MUZZLE_AHEAD * 0.25, hub[1] + f[1] * MUZZLE_AHEAD * 0.25, hub[2] + f[2] * MUZZLE_AHEAD * 0.25];
      const v = flight.speed;
      this.rounds.fire(muzzle, f, [f[0] * v, f[1] * v, f[2] * v], this.swarm.liveDrones().map((d) => ({ id: d.id, position: d.position })));
      events.push({ type: "fired", muzzle });
    }
    this.lastDronePositions.clear();
    for (const d of this.swarm.liveDrones()) this.lastDronePositions.set(d.id, [d.position[0], d.position[1], d.position[2]]);
    for (const event of this.swarm.update(FLIGHT_DT, flight.position, droneSpeed(this.patrol), flight.speed * DRONE_CATCH_UP_FACTOR, flight.forward)) {
      if (event.type === "orb-fired") {
        this.arena.spawnOrb(event.from, event.toward);
      } else if (event.type === "cannon-hit") {
        this.cannon.registerHit();
        const struck = this.swarm.liveDrones().find((d) => d.id === event.targetId);
        const at: Vec3 | null = struck ? [struck.position[0], struck.position[1], struck.position[2]] : null;
        if (at) {
          this.impacts.push({ position: at, life: IMPACT_LIFE });
          while (this.impacts.length > IMPACT_POOL) this.impacts.shift();
          this.impactCount += 1;
        }
        events.push({ type: "cannon-hit", targetId: event.targetId, at });
      } else if (event.type === "drone-down") {
        events.push({ type: "drone-down", id: event.id, at: this.lastDronePositions.get(event.id) ?? flight.position });
      }
    }
    return { events, controls, recorded };
  }

  /**
   * Autopilot dogfight: when the nearest live drone is farther than
   * INTERCEPT_RANGE or not ahead of the nose, turn to engage it before the
   * next gate; a drone ahead and in range is hit by the burst as the plane
   * flies on.
   */
  private interceptTarget(): { readonly intercept?: readonly [number, number, number] } {
    const p = this.flight.position;
    const f = this.flight.forward;
    let best: Vec3 | null = null;
    let bestD = Infinity;
    let bestAhead = 1;
    for (const d of this.swarm.liveDrones()) {
      const dx = d.position[0] - p[0], dy = d.position[1] - p[1], dz = d.position[2] - p[2];
      const dist = Math.hypot(dx, dy, dz) || 1;
      if (dist < bestD) { bestD = dist; best = d.position; bestAhead = (dx * f[0] + dy * f[1] + dz * f[2]) / dist; }
    }
    return best && (bestD > INTERCEPT_RANGE || bestAhead < 0.5) ? { intercept: best } : {};
  }

  private applyOutcome(outcome: FlightOutcome, events: SortieEvent[]): void {
    if (outcome === "none") return;
    if (outcome === "pad-bounce") {
      events.push({ type: "pad-bounce" });
      this.damage(BOUNCE_SCRAPE, events);
      return;
    }
    if (outcome === "pad-touchdown") {
      if (this.objectiveComplete) {
        const grade = gradePatrol(this.timeInPatrol, this.cannon.accuracy, this.hull / HULL_MAX);
        this.state = "graded";
        events.push({ type: "graded", grade });
      } else {
        this.state = "incomplete";
        events.push({ type: "incomplete" });
      }
      return;
    }
    this.state = "crashed";
    events.push({ type: "crash", outcome });
  }
}
