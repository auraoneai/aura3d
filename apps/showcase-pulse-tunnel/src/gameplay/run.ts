/**
 * Pulse Tunnel run simulation: pure, deterministic, DOM-free.
 *
 * Owns one run on a fixed timeline: the beat clock's scheduler time advances
 * by the step dt (pattern timing), gates and beat pickups stream from the
 * authored chart, shields and style resolve at each pass, and the run ends at
 * the last beat (completed) or when shields run out (shields-exhausted).
 *
 * The browser route wraps this with audio: when the AudioContext runs, the
 * audio clock is the scheduler and this module's `advance` is fed the same
 * dt. Headless (QA stepping, tests, no audio) it is the whole game.
 *
 * Previously the route marked a run "running" before the audio unlock
 * promise resolved and only started the beat clock inside that promise. In a
 * page with no user gesture the promise never settled, so `clock.time()`
 * stayed 0, no gate ever spawned and autoplay never reached the summary
 * (evidence-matrix gameplay:autoplay, 14400 frames, state "playing"). Here
 * the scheduler starts with the run, every time.
 */
import { PULSE_BEAT_SECONDS, PULSE_RUN_SECONDS, PULSE_TOTAL_BEATS, pulseSectionAtTime, type PulseSectionId } from "./beat-clock";
import { createGateSystem, pulseGateGeometry, PULSE_GATE_SPEED, PULSE_PLAYER_Z, PULSE_SPAWN_Z, type ActivePulseGate, type PulsePassEvent } from "./gates";
import { buildPulseChart, type PulseChartEntry } from "./patterns";
import { createPulsePlayer, PULSE_INVULN_SECONDS, PULSE_LANE_X, type PulsePlayerState } from "./player";
import { createPulseStyleSystem, type StyleSnapshot } from "./style";

export const PULSE_MAX_SHIELDS = 3;
/** Beat pickups add this many style-heat steps (a graze's worth) and score. */
export const PULSE_PICKUP_SCORE = 50;
export const PULSE_PICKUP_RADIUS = 0.32;

export type PulseRunState = "ready" | "running" | "summary";
export type PulseFinishReason = "completed" | "shields-exhausted";

export interface PulsePressed {
  left: boolean;
  right: boolean;
  jump: boolean;
  slide: boolean;
}

export interface PulsePickup {
  readonly id: string;
  readonly beat: number;
  readonly lane: number;
  z: number;
  collected: boolean;
  resolved: boolean;
}

export type PulseSimEvent =
  | { readonly type: "pass" | "graze" | "collision"; readonly gate: PulsePassEvent }
  | { readonly type: "pickup"; readonly pickup: PulsePickup }
  | { readonly type: "player"; readonly name: string }
  | { readonly type: "beat"; readonly beat: number }
  | { readonly type: "section"; readonly section: PulseSectionId }
  | { readonly type: "shield-hit"; readonly remaining: number }
  | { readonly type: "finish"; readonly reason: PulseFinishReason };

/**
 * Beat pickups ride the off-beats between gates, in the lane the chart leaves
 * open, so collecting one is a reward for reading the next gate early.
 */
export function buildPulsePickups(chart: readonly PulseChartEntry[]): { id: string; beat: number; lane: number }[] {
  const gateBeats = new Map(chart.map((entry) => [entry.beat, entry]));
  const out: { id: string; beat: number; lane: number }[] = [];
  for (let beat = 6; beat < PULSE_TOTAL_BEATS - 2; beat += 4) {
    if (gateBeats.has(beat) || gateBeats.has(beat + 1) || gateBeats.has(beat - 1)) continue;
    const next = chart.find((entry) => entry.beat > beat);
    // Open lane: away from a wall's lane; centre for spanning gates.
    const lane = next?.kind === "wall" ? (next.lane === 1 ? 2 : 1) : next?.kind === "pylon" ? 1 : (beat / 4) % 3 === 0 ? 0 : 2;
    out.push({ id: `pickup-b${beat}`, beat, lane });
  }
  return out;
}

export interface PulseSimSnapshot {
  readonly state: PulseRunState;
  readonly time: number;
  readonly beat: number;
  readonly section: PulseSectionId;
  readonly shields: number;
  readonly passed: number;
  readonly grazes: number;
  readonly collisions: number;
  readonly pickups: number;
  readonly finishedReason: PulseFinishReason | null;
  readonly style: StyleSnapshot;
  readonly player: PulsePlayerState;
}

export interface PulseSim {
  readonly chart: readonly PulseChartEntry[];
  start(): void;
  reset(): void;
  /** Advance the run by dt seconds; returns the events produced this step. */
  advance(dt: number, pressed: PulsePressed, nowMs: number): PulseSimEvent[];
  /** Scheduler time in seconds since the run started. */
  time(): number;
  /** Replace scheduler time (the route feeds the audio clock in beat mode). */
  setSchedulerTime(seconds: number): void;
  activeGates(): readonly ActivePulseGate[];
  pendingGates(): number;
  pickups(): readonly PulsePickup[];
  snapshot(): PulseSimSnapshot;
}

export function createPulseSim(): PulseSim {
  const chart = buildPulseChart();
  const pickupPlan = buildPulsePickups(chart);
  const player = createPulsePlayer();
  const style = createPulseStyleSystem();
  let state: PulseRunState = "ready";
  let time = 0;
  let shields = PULSE_MAX_SHIELDS;
  let passed = 0;
  let grazes = 0;
  let collisions = 0;
  let collected = 0;
  let finishedReason: PulseFinishReason | null = null;
  let section: PulseSectionId = "intro";
  let lastBeat = -1;
  let pending: PulseSimEvent[] = [];
  let pickupQueue = [...pickupPlan];
  let livePickups: PulsePickup[] = [];

  const gates = createGateSystem({
    chart,
    getSchedulerTime: () => time,
    getAudioElapsed: () => time,
    getPlayer: () => player.snapshot(),
    onPass: (event) => {
      if (event.type === "collision") {
        collisions += 1;
        shields = Math.max(0, shields - 1);
        player.applyInvuln(PULSE_INVULN_SECONDS);
        pending.push({ type: "collision", gate: event });
        pending.push({ type: "shield-hit", remaining: shields });
      } else {
        passed += 1;
        if (event.type === "graze") {
          grazes += 1;
          style.graze();
        }
        pending.push({ type: event.type, gate: event });
      }
    }
  });

  const travelSeconds = (PULSE_PLAYER_Z - PULSE_SPAWN_Z) / PULSE_GATE_SPEED;

  function finish(reason: PulseFinishReason): void {
    if (state !== "running") return;
    state = "summary";
    finishedReason = reason;
    pending.push({ type: "finish", reason });
  }

  function stepPickups(dt: number): void {
    while (pickupQueue.length > 0 && time + travelSeconds >= pickupQueue[0]!.beat * PULSE_BEAT_SECONDS) {
      const plan = pickupQueue.shift()!;
      const leadSeconds = plan.beat * PULSE_BEAT_SECONDS - time;
      livePickups.push({ ...plan, z: PULSE_PLAYER_Z - leadSeconds * PULSE_GATE_SPEED, collected: false, resolved: false });
    }
    const p = player.snapshot();
    for (const pickup of livePickups) {
      const prevZ = pickup.z;
      pickup.z += PULSE_GATE_SPEED * dt;
      if (!pickup.resolved && prevZ < PULSE_PLAYER_Z && pickup.z >= PULSE_PLAYER_Z) {
        pickup.resolved = true;
        if (Math.abs(p.x - PULSE_LANE_X[pickup.lane]!) <= PULSE_PICKUP_RADIUS) {
          pickup.collected = true;
          collected += 1;
          style.graze();
          pending.push({ type: "pickup", pickup });
        }
      }
    }
    livePickups = livePickups.filter((pickup) => pickup.z < PULSE_PLAYER_Z + 3.2 && !pickup.collected);
  }

  const sim: PulseSim = {
    chart,
    start() {
      sim.reset();
      state = "running";
    },
    reset() {
      player.reset();
      style.reset();
      gates.reset();
      state = "ready";
      time = 0;
      shields = PULSE_MAX_SHIELDS;
      passed = 0;
      grazes = 0;
      collisions = 0;
      collected = 0;
      finishedReason = null;
      section = "intro";
      lastBeat = -1;
      pending = [];
      pickupQueue = [...pickupPlan];
      livePickups = [];
    },
    advance(dt, pressed, nowMs) {
      pending = [];
      if (state !== "running" || !(dt > 0)) return pending;
      time += dt;
      const playerState = player.step(dt, nowMs, pressed);
      for (const name of playerState.events) pending.push({ type: "player", name });
      gates.update(dt);
      stepPickups(dt);
      style.step(dt);
      const beat = Math.floor(time / PULSE_BEAT_SECONDS);
      if (beat > lastBeat) {
        for (let b = lastBeat + 1; b <= beat; b += 1) pending.push({ type: "beat", beat: b });
        lastBeat = beat;
      }
      const nextSection = pulseSectionAtTime(time).id;
      if (nextSection !== section) {
        section = nextSection;
        pending.push({ type: "section", section });
      }
      if (shields <= 0) finish("shields-exhausted");
      else if (time >= PULSE_RUN_SECONDS) finish("completed");
      return pending;
    },
    time: () => time,
    setSchedulerTime(seconds) {
      if (Number.isFinite(seconds) && seconds > time) time = seconds;
    },
    activeGates: () => gates.activeGates(),
    pendingGates: () => gates.pendingCount(),
    pickups: () => livePickups,
    snapshot() {
      return {
        state,
        time,
        beat: lastBeat,
        section,
        shields,
        passed,
        grazes,
        collisions,
        pickups: collected,
        finishedReason,
        style: style.snapshot(),
        player: player.snapshot()
      };
    }
  };
  return sim;
}

/**
 * Autopilot that plays through the normal pressed path: it reads the next
 * unresolved gate inside a reaction window and jumps a low bar, slides under
 * a high bar, and leaves a blocked lane for the nearest open one. Between
 * gates it steers toward the next beat pickup. Deterministic for a given sim.
 */
export function pulseAutopilot(sim: PulseSim): PulsePressed {
  const pressed: PulsePressed = { left: false, right: false, jump: false, slide: false };
  const p = sim.snapshot().player;
  const time = sim.time();
  const next = sim.activeGates().find((gate) => !gate.resolved && gate.z < PULSE_PLAYER_Z);
  if (next) {
    const seconds = (PULSE_PLAYER_Z - next.z) / PULSE_GATE_SPEED;
    const kind = next.entry.kind;
    if (kind === "low") {
      if (seconds < 0.2 && !p.airborne) pressed.jump = true;
      return pressed;
    }
    if (kind === "high") {
      if (seconds < 0.3 && !p.sliding) pressed.slide = true;
      return pressed;
    }
    if (seconds < 0.75) {
      const blocked = new Set<number>();
      if (kind === "wall") blocked.add(next.entry.lane);
      else {
        // Pylon: block every lane its sweep covers at the arrival moment.
        const geometry = pulseGateGeometry(next.entry, time + seconds);
        PULSE_LANE_X.forEach((laneX, lane) => {
          if (Math.abs(laneX - geometry.centerX) < geometry.halfWidth + 0.45) blocked.add(lane);
        });
      }
      if (blocked.has(p.targetLane)) {
        const open = [0, 1, 2].filter((lane) => !blocked.has(lane)).sort((a, b) => Math.abs(a - p.targetLane) - Math.abs(b - p.targetLane));
        const goal = open[0];
        if (goal !== undefined) {
          if (goal < p.targetLane) pressed.left = true;
          else if (goal > p.targetLane) pressed.right = true;
        }
      }
      return pressed;
    }
  }
  const pickup = sim.pickups().find((entry) => !entry.resolved && entry.z < PULSE_PLAYER_Z);
  if (pickup && (PULSE_PLAYER_Z - pickup.z) / PULSE_GATE_SPEED < 0.9) {
    if (pickup.lane < p.targetLane) pressed.left = true;
    else if (pickup.lane > p.targetLane) pressed.right = true;
  }
  return pressed;
}
