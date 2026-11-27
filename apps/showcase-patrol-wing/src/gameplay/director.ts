/**
 * Patrol Wing flight director / autopilot.
 *
 * One pure function from (flight state, mission state, raw input) to the
 * FlightInput the model steps on. Two jobs:
 *
 * 1. Assist (manual flight): holds cruise power, levels the wings and the
 *    nose when the player lets go, keeps the plane between the look-ahead
 *    terrain floor and the ceiling, and banks a pilot who leaves the world
 *    corridor back toward the island. It never steers toward a ring; only
 *    the ?autoplay=1 autopilot flies the ring course (and engages drones).
 * 2. Final approach (autopilot when the patrol objective is complete):
 *    fly an approach gate on the runway centreline east of the pad, turn
 *    final heading west (the pad heading), hold a glide slope down to the pad,
 *    bleed airspeed under the landing limit and keep wings and nose level for
 *    touchdown. The pad sits on a plateau on the island's south slope; the
 *    approach comes in over the sea from the east (+X), clear of the peak.
 */
import { FLIGHT_CONSTANTS, type FlightInput, type FlightModel } from "./flight";
import { PAD_CENTER, PAD_Y, RING_GATES, terrainSurface, WORLD } from "./course-data";

export type DirectorMode = "ring" | "approach" | "final" | "flare";

/** Approach gate on the extended centreline, metres east of the pad and above it. */
export const APPROACH_GATE_DISTANCE = 30;
export const APPROACH_GATE_HEIGHT = 7;
/** Final glide slope (rise over run). */
export const GLIDE_SLOPE = 0.16;
/** Height above the pad where the flare starts. */
export const FLARE_HEIGHT = 1.4;
/** Glide aim point sits this far past the pad centre (metres west). */
export const AIM_PAST_CENTRE = 1;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Autopilot: seconds before a gate at which the wings start rolling into the next leg. */
export const LEAD_TURN_SECONDS = 0.4;
/** Seconds of flight ahead the terrain floor looks along the heading. */
const LOOK_AHEAD_SECONDS = [0, 0.5, 1, 1.75, 2.5, 3.5] as const;
/** Clearance the floor keeps above the highest ground on the look-ahead line. */
export const TERRAIN_CLEARANCE = 4.8;

/**
 * Lowest safe altitude for the next few seconds: the highest ground (or
 * landmark top) under the plane's horizontal heading out to 3.5 s ahead,
 * plus clearance. Ridges rise up to 140 m, so a floor read only under the
 * plane would let it fly into a slope it cannot out-climb.
 */
export function terrainFloor(flight: FlightModel): number {
  const p = flight.position;
  const f = flight.forward;
  const h = Math.hypot(f[0], f[2]) || 1;
  const run = Math.max(flight.speed, 12);
  let ground = -Infinity;
  for (const t of LOOK_AHEAD_SECONDS) {
    ground = Math.max(ground, terrainSurface(p[0] + (f[0] / h) * run * t, p[2] + (f[2] / h) * run * t));
  }
  return Math.max(PAD_Y + 5.6, ground + TERRAIN_CLEARANCE);
}

/** Bank direction (+1 right, -1 left, 0 inside) that turns the plane back toward the island when it leaves the corridor. */
export function corridorTurn(flight: FlightModel): number {
  const p = flight.position;
  const outside = p[0] < WORLD.minX || p[0] > WORLD.maxX || p[2] < WORLD.minZ || p[2] > WORLD.maxZ;
  if (!outside) return 0;
  const cx = (WORLD.minX + WORLD.maxX) / 2 - p[0];
  const cz = (WORLD.minZ + WORLD.maxZ) / 2 - p[2];
  const r = flight.right;
  const side = cx * r[0] + cz * r[2];
  return side >= 0 ? 1 : -1;
}

export interface DirectorContext {
  readonly nextRing: number;
  /** Rings, waves and drones all done: land to grade the patrol. */
  readonly objectiveComplete: boolean;
  /** Autopilot owns every axis (?autoplay=1); otherwise manual input wins where held. */
  readonly autopilot: boolean;
  /** Autopilot only: the live drone to engage, if any (rings resume once the wave is down). */
  readonly intercept?: readonly [number, number, number];
}

/** Ring-corridor steering target (pitch/bank/yaw toward a world point). */
function steerToward(
  flight: FlightModel,
  target: readonly [number, number, number],
  targetY: number,
  bankLimit: number
): { pitchUp: boolean; pitchDown: boolean; rollLeft: boolean; rollRight: boolean; yawLeft: boolean; yawRight: boolean; side: number; ahead: number; climbErr: number } {
  const p = flight.position;
  const f = flight.forward;
  const r = flight.right;
  const dx = target[0] - p[0];
  const dz = target[2] - p[2];
  const distXZ = Math.hypot(dx, dz) || 1;
  const ahead = (dx * f[0] + dz * f[2]) / distXZ;
  let side = (dx * r[0] + dz * r[2]) / distXZ;
  if (ahead < -0.1) side = side >= 0 ? 1 : -1;
  // Climb toward the target height over at most ~2.5 s of flight, so a gate
  // 300 m away (or a ridge floor) still commands a real climb.
  // Below the target the climb horizon shortens to ~1 s of flight so a ridge
  // floor rising ahead is out-climbed, not approached at a shallow angle.
  const horizon = targetY > p[1] ? Math.min(distXZ, 22) : Math.min(distXZ, 70);
  const desiredClimb = clamp((targetY - p[1]) / Math.max(horizon, 9), -0.26, 0.42);
  const climbErr = desiredClimb - f[1];
  const desiredBank = clamp(side * 0.88, -bankLimit, bankLimit);
  const bankErr = desiredBank - flight.bank;
  return {
    pitchUp: climbErr > 0.035,
    pitchDown: climbErr < -0.035,
    rollRight: bankErr > 0.045,
    rollLeft: bankErr < -0.045,
    yawRight: side > 0.065,
    yawLeft: side < -0.065,
    side,
    ahead,
    climbErr
  };
}

/** Which approach segment the plane is on (pure; exported for tests and evidence). */
export function approachMode(flight: FlightModel): DirectorMode {
  const p = flight.position;
  const east = p[0] - PAD_CENTER[0];
  const lateral = Math.abs(p[2] - PAD_CENTER[2]);
  const headingWest = -flight.forward[0];
  const heightAbovePad = p[1] - PAD_Y;
  // Established on final: east of the pad, near the centreline, nose west.
  if (east > -1 && east < APPROACH_GATE_DISTANCE + 6 && lateral < 6 && headingWest > 0.8) {
    return heightAbovePad < FLARE_HEIGHT + 0.6 && east < 8 ? "flare" : "final";
  }
  return "approach";
}

export function directFlight(flight: FlightModel, raw: FlightInput, ctx: DirectorContext): { input: FlightInput; mode: DirectorMode } {
  if (flight.grounded !== "airborne") return { input: raw, mode: "ring" };
  const p = flight.position;
  const manualPitch = raw.pitchUp || raw.pitchDown;
  const manualRoll = raw.rollLeft || raw.rollRight;
  const manualYaw = raw.yawLeft || raw.yawRight;

  if (ctx.objectiveComplete) {
    const mode = approachMode(flight);
    if (ctx.autopilot) return { input: landingInput(flight, mode), mode };
    // Manual pilots keep full control on the way home (assist only on release).
    if (manualPitch || manualRoll || manualYaw || raw.throttleDown) return { input: raw, mode };
    return { input: landingInput(flight, mode), mode };
  }

  const gate = RING_GATES[ctx.nextRing] ?? RING_GATES[RING_GATES.length - 1]!;
  const minSafeY = terrainFloor(flight);
  const auto = ctx.autopilot;
  if (!auto) {
    // Manual pilots: no ring seeking. Released keys only level the wings,
    // hold the nose level and keep cruise power; the look-ahead terrain
    // floor and the ceiling still pull the nose back, and a pilot who leaves
    // the corridor is banked back toward the island while the roll keys are
    // released. Held keys always win otherwise.
    const holdY = clamp(p[1], minSafeY, WORLD.ceiling);
    const climbErr = clamp((holdY - p[1]) / 9, -0.26, 0.36) - flight.forward[1];
    const floorOrCeiling = p[1] < minSafeY + 0.6 || p[1] > WORLD.ceiling;
    const pitchGuard = floorOrCeiling || !manualPitch;
    const homeward = manualRoll ? 0 : corridorTurn(flight);
    const wantBank = homeward * 0.45;
    return {
      mode: "ring",
      input: {
        pitchUp: pitchGuard ? climbErr > 0.035 : raw.pitchUp,
        pitchDown: pitchGuard ? climbErr < -0.035 : raw.pitchDown,
        rollRight: manualRoll ? raw.rollRight : flight.bank < wantBank - 0.045,
        rollLeft: manualRoll ? raw.rollLeft : flight.bank > wantBank + 0.045,
        yawRight: raw.yawRight,
        yawLeft: raw.yawLeft,
        throttleUp: raw.throttleUp || (!raw.throttleDown && flight.throttle < 0.74),
        throttleDown: raw.throttleDown
      }
    };
  }
  const aim = ctx.intercept ?? gate.position;
  const targetY = Math.min(WORLD.ceiling, Math.max(aim[1], minSafeY));
  const s = steerToward(flight, aim, targetY, 0.52);
  // Lead the turn: in the last LEAD_TURN_SECONDS before a gate the wings roll
  // toward the next leg while the nose still holds the gate, so a gate before
  // a sharp turn is flown banked (the course's signature pass) and the plane
  // exits already turning.
  let rollRight = s.rollRight;
  let rollLeft = s.rollLeft;
  const next = RING_GATES[ctx.nextRing + 1];
  if (!ctx.intercept && next) {
    const p0 = flight.position;
    const along = (gate.position[0] - p0[0]) * flight.forward[0] + (gate.position[2] - p0[2]) * flight.forward[2];
    if (along > 0 && along < flight.speed * LEAD_TURN_SECONDS) {
      const r = flight.right;
      const dx = next.position[0] - gate.position[0], dz = next.position[2] - gate.position[2];
      const side = (dx * r[0] + dz * r[2]) / (Math.hypot(dx, dz) || 1);
      const want = clamp(side * 0.88, -0.52, 0.52);
      rollRight = want - flight.bank > 0.045;
      rollLeft = want - flight.bank < -0.045;
    }
  }
  return {
    mode: "ring",
    input: {
      pitchUp: s.pitchUp,
      pitchDown: s.pitchDown,
      rollRight,
      rollLeft,
      yawRight: s.yawRight,
      yawLeft: s.yawLeft,
      throttleUp: raw.throttleUp || (!raw.throttleDown && flight.throttle < 0.74),
      throttleDown: raw.throttleDown
    }
  };
}

/** Speed target per segment: cruise to the gate, slow on final, under the limit at the flare. */
function speedTarget(mode: DirectorMode, east: number): number {
  const limit = FLIGHT_CONSTANTS.landingMaxSpeed;
  if (mode === "approach") return 16;
  if (mode === "final") return clamp(limit + 1.5 + east * 0.25, limit + 1.5, 15);
  return limit - 1.2;
}

function landingInput(flight: FlightModel, mode: DirectorMode): FlightInput {
  const p = flight.position;
  const east = p[0] - PAD_CENTER[0];
  // Approach: fly to the gate east of the pad at gate height, routed around
  // the island so the turn onto final happens over the sea.
  let target: [number, number, number];
  let targetY: number;
  let bankLimit = 0.52;
  if (mode === "approach") {
    // Two legs, no orbiting a point: while short of the entry (east < gate),
    // head for an entry point well out over the sea; once beyond it, chase a
    // look-ahead point on the centreline toward the pad so the plane rolls
    // out on the extended centreline heading west (line pursuit).
    const beyondGate = east > APPROACH_GATE_DISTANCE - 8;
    target = beyondGate
      ? [Math.max(PAD_CENTER[0] + 6, p[0] - 16), PAD_Y + APPROACH_GATE_HEIGHT, PAD_CENTER[2]]
      : [PAD_CENTER[0] + APPROACH_GATE_DISTANCE + 16, PAD_Y + APPROACH_GATE_HEIGHT, PAD_CENTER[2] + (p[2] > PAD_CENTER[2] ? 8 : -8)];
    targetY = Math.max(PAD_Y + APPROACH_GATE_HEIGHT, terrainFloor(flight));
  } else {
    // Final/flare: track the centreline toward the pad, glide-slope height.
    target = [PAD_CENTER[0] - 4, PAD_Y, PAD_CENTER[2]];
    // Glide path aims at the far half of the pad (aim point 1 m west of the
    // centre) so the sink in the flare lands on the deck, not short of it.
    const aimEast = Math.max(0, east + AIM_PAST_CENTRE);
    const glideY = PAD_Y + 0.42 + aimEast * GLIDE_SLOPE;
    targetY = mode === "flare" ? PAD_Y + 0.42 : glideY;
    bankLimit = mode === "flare" ? 0.12 : 0.3;
  }
  const s = steerToward(flight, target, targetY, bankLimit);
  // Altitude hold for final/flare uses the glide-path error directly (the
  // generic climb ratio is too weak over short distances).
  let pitchUp = s.pitchUp;
  let pitchDown = s.pitchDown;
  if (mode !== "approach") {
    const climb = flight.forward[1];
    const heightErr = targetY - p[1];
    // Final: track the glide path. Flare: nose level, let the speed bleed and
    // the sink settle the wheels (pitch limit for touchdown is 0.35 rad).
    const desiredClimb = mode === "flare"
      ? clamp(heightErr * 0.2, -0.08, 0.04)
      : clamp(heightErr * 0.35 - GLIDE_SLOPE, -0.3, 0.12);
    pitchUp = desiredClimb - climb > 0.02;
    pitchDown = desiredClimb - climb < -0.02;
  }
  // Wings level near the ground: hold bank toward zero in the flare.
  let rollLeft = s.rollLeft;
  let rollRight = s.rollRight;
  if (mode === "flare") {
    rollRight = flight.bank < -0.03;
    rollLeft = flight.bank > 0.03;
  }
  const want = speedTarget(mode, east);
  const speed = flight.speed;
  return {
    pitchUp,
    pitchDown,
    rollLeft,
    rollRight,
    yawLeft: s.yawLeft,
    yawRight: s.yawRight,
    throttleUp: speed < want - 0.6,
    throttleDown: speed > want + 0.6
  };
}
