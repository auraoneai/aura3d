// Deep Recovery dive: pure, fixed-step rules over the salvaged gameplay modules (reef/oxygen/sonar/salvage).
// No engine, DOM or renderer imports, so tests/unit drives the exact run main.ts plays.
//
// Loop: pilot the submersible from the surface buoy down through three depth zones, ping sonar to reveal crates,
// grapple them onto spring tethers, tow them back into the buoy's dock ring to bank their value. Banking value
// completes contracts in order; all three is the win. Oxygen drains with depth, sprint, tow load and hull breaches;
// blackout (oxygen 0) is the loss. Wreck hits above 3.5 m/s damage the hull and can breach it.
import {
  applyCollisionImpact,
  computeOxygenDrainRate,
  initialOxygenState,
  patchBreach,
  refuelAtSurface,
  updateOxygen,
  type OxygenState
} from "./gameplay/oxygen";
import { BUOY_STATION, WORLD_BOUNDS, WRECK_OBSTACLES, getDepthZone, type Vec3 } from "./gameplay/reef";
import {
  CONTRACTS,
  crateFootprint,
  GRAPPLE_RANGE,
  bankSecuredCrates,
  initialCrateSpawns,
  releaseTethers,
  tryGrappleCrates,
  updateTetherPhysics,
  type SalvageCrate
} from "./gameplay/salvage";
import { BASIN_WRECKS, WRECK_HEIGHT_PER_SIZE, WRECK_RADIUS_PER_SIZE, resolveSeabed, seabedHeightAt, seabedUnder, segmentClears, waterLineOfSight } from "./gameplay/seabed";
import { initialSonarState, triggerPing, updateSonar, type SonarOccluder, type SonarState, type SonarTarget } from "./gameplay/sonar";

export const FIXED_DT = 1 / 60;
export const SUB_RADIUS = 1.05;
/**
 * Hull extents against the seabed (scene.ts fits deepSubmersibleB to SUB_LENGTH 3.4 m; main.ts draws its base
 * SUB_LENGTH * 0.42 below the sim position). SUB_KEEL is that drop; SUB_FOOTPRINT is the half-length of the hull, so
 * neither the keel nor the bow or stern can enter a terrace.
 */
export const SUB_KEEL = 3.4 * 0.42;
export const SUB_FOOTPRINT = 1.7;
export const IMPACT_DAMAGE_SPEED = 3.5;
/** Buoy winch: the cable reaches crates within this horizontal distance of the buoy. */
export const WINCH_RANGE = 26;
/** Crate ascent speed on the winch cable (m/s), visible in the world. */
export const WINCH_SPEED = 5;
/** Seconds the diver takes to swim out and shackle the cable before the winch takes up. */
export const WINCH_ATTACH_SECONDS = 1.4;
/** The sub must be this close to the crate to send the diver out with the cable. */
export const WINCH_ATTACH_RANGE = GRAPPLE_RANGE * 1.6;
/** The winch delivers to this point under the buoy, then the crate banks. */
export const WINCH_DELIVERY = { x: BUOY_STATION.x, y: -3, z: BUOY_STATION.z } as const;

export interface MutVec3 { x: number; y: number; z: number }

export interface SubState {
  position: MutVec3;
  velocity: MutVec3;
  yaw: number;
  pitch: number;
  roll: number;
  propSpin: number;
  sprinting: boolean;
  lastImpactSpeed: number;
  distanceTraveled: number;
}

export interface DiveInput {
  throttle: number;
  steer: number;
  ascend: number;
  descend: number;
  sprint: boolean;
  /** Edges: pressed this step. */
  grapple: boolean;
  /** Send the diver out with the buoy winch cable to the nearest crate (holds the sub until the crate is banked). */
  winch: boolean;
  release: boolean;
  sonar: boolean;
  patch: boolean;
}

export const NO_DIVE_INPUT: DiveInput = { throttle: 0, steer: 0, ascend: 0, descend: 0, sprint: false, grapple: false, winch: false, release: false, sonar: false, patch: false };

export type DivePhase = "diving" | "won" | "blackout";

export interface DiveEvent {
  readonly type: "sonar" | "latch" | "release" | "winch" | "winch-up" | "bank" | "contract" | "impact" | "breach" | "patch" | "refuel" | "won" | "blackout" | "reset";
  readonly label: string;
  readonly step: number;
}

export interface Dive {
  phase: DivePhase;
  sub: SubState;
  oxygen: OxygenState;
  sonar: SonarState;
  crates: SalvageCrate[];
  completedContracts: number[];
  totalValue: number;
  grappleCount: number;
  elapsed: number;
  step: number;
  resets: number;
  /** Live winch operation: attach (diver out with the cable) then hoist; the sub holds station throughout. */
  winch: { crateId: string; stage: "attach" | "hoist"; t: number } | null;
  /** Autopilot commitment: crate id it set out for on a full tank (cleared on latch or reset). */
  committed: string | null;
  events: DiveEvent[];
  pending: DiveEvent[];
}

/** Everything solid the sub collides with as a cylinder: the sonar wrecks plus the basin wrecks on the sand. */
const SOLID_WRECKS = [
  ...WRECK_OBSTACLES,
  ...BASIN_WRECKS.map((w) => {
    const height = w.size * WRECK_HEIGHT_PER_SIZE;
    return { id: w.id, x: w.x, z: w.z, radius: w.size * WRECK_RADIUS_PER_SIZE, height, y: seabedHeightAt(w.x, w.z) + height / 2 };
  })
];

const SONAR_OCCLUDERS: SonarOccluder[] = WRECK_OBSTACLES.map((w) => ({ id: w.id, position: { x: w.x, y: w.y, z: w.z }, radius: w.radius }));

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
export function wrapAngle(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

export function createInitialSub(): SubState {
  return {
    position: { x: 0.2, y: -4.6, z: -2.2 },
    velocity: { x: 0, y: 0, z: 0 },
    yaw: -0.22,
    pitch: -0.08,
    roll: 0,
    propSpin: 0,
    sprinting: false,
    lastImpactSpeed: 0,
    distanceTraveled: 0
  };
}

export function createDive(): Dive {
  return {
    phase: "diving",
    sub: createInitialSub(),
    oxygen: initialOxygenState(),
    sonar: initialSonarState(),
    crates: initialCrateSpawns(),
    completedContracts: [],
    totalValue: 0,
    grappleCount: 0,
    elapsed: 0,
    step: 0,
    resets: 0,
    committed: null,
    winch: null,
    events: [],
    pending: []
  };
}

/** Restart in place (presentation keeps its node handles). */
export function resetDive(dive: Dive): void {
  const resets = dive.resets + 1;
  Object.assign(dive, createDive(), { resets });
  emit(dive, "reset", "reset");
}

function emit(dive: Dive, type: DiveEvent["type"], label: string): void {
  const event = { type, label, step: dive.step };
  dive.events.push(event);
  if (dive.events.length > 32) dive.events.shift();
  dive.pending.push(event);
}

export function drainDiveEvents(dive: Dive): DiveEvent[] {
  const out = dive.pending;
  dive.pending = [];
  return out;
}

export function towMassKg(dive: Dive): number {
  return dive.crates.filter((c) => c.tethered && !c.banked).reduce((sum, c) => sum + c.mass, 0);
}

export function towedCount(dive: Dive): number {
  return dive.crates.filter((c) => c.tethered && !c.banked).length;
}

export function sonarTargets(crates: readonly SalvageCrate[]): SonarTarget[] {
  const targets: SonarTarget[] = crates.filter((c) => !c.banked).map((c) => ({ id: c.id, kind: c.kind, position: { x: c.x, y: c.y, z: c.z }, value: c.baseValue }));
  for (const w of WRECK_OBSTACLES) targets.push({ id: w.id, kind: "wreck", position: { x: w.x, y: w.y, z: w.z }, value: 0 });
  targets.push({ id: "surface-buoy", kind: "buoy", position: { x: BUOY_STATION.x, y: BUOY_STATION.y, z: BUOY_STATION.z }, value: 0 });
  return targets;
}

export function pingSonar(dive: Dive, force = false): boolean {
  if (!force && dive.sonar.pingCooldownRemaining > 0) return false;
  const ready = force ? { ...dive.sonar, pingCooldownRemaining: 0 } : dive.sonar;
  dive.sonar = triggerPing(ready, dive.sub.position, sonarTargets(dive.crates), dive.elapsed, SONAR_OCCLUDERS).nextState;
  emit(dive, "sonar", `sonar:${dive.sonar.contacts.length}`);
  return true;
}

/**
 * Wreck geometry the drawn sonar front can span: the front is a horizontal ring (scene.ts sonarRingScale) centred on
 * the sub at its depth with centreline radius == pulseWaveRadius, so it crosses a wreck only where that ring plane
 * cuts the wreck's height span, the ring has grown to the wreck's horizontal distance, and the water between them at
 * that depth is open (no drawn terrace in the way).
 */
const WRECK_BY_ID = new Map(WRECK_OBSTACLES.map((w) => [w.id, w] as const));

/** True when the drawn sonar ring (sub depth, radius `wave`) has reached and visibly spans wreck `id`. */
export function sonarRingSpansWreck(sub: Vec3, wave: number, id: string): boolean {
  const w = WRECK_BY_ID.get(id);
  if (!w || wave <= 0) return false;
  // The ring travels through open water at the sub's depth: a terrace between the sub and the wreck hides the ring
  // (it is drawn inside the rock there), so that wreck is not visibly spanned.
  return Math.abs(sub.y - w.y) <= w.height / 2 && Math.hypot(w.x - sub.x, w.z - sub.z) <= wave
    && waterLineOfSight(sub, { x: w.x, y: sub.y, z: w.z });
}

/**
 * Returns of the latest ping that its expanding wave front has already reached, split by kind. triggerPing refreshes
 * every detected contact to age 0 and the same step's updateSonar ages it by one step, so a contact belongs to the
 * latest ping when its age is at most the time since that ping plus one step (older, unrefreshed contacts are at
 * least one ping cooldown older). A crate return counts once the wave radius passes its distance at ping time; a
 * wreck counts only once the drawn ring spans it (sonarRingSpansWreck), so the published reveal is what the frame shows.
 */
export function sonarReveal(dive: Dive): { wrecks: number; crates: number } {
  const wave = dive.sonar.pulseWaveRadius;
  if (wave <= 0) return { wrecks: 0, crates: 0 };
  const latest = dive.elapsed - dive.sonar.lastPingTime + FIXED_DT + 1e-6;
  let wrecks = 0, crates = 0;
  for (const c of dive.sonar.contacts) {
    if (c.age > latest) continue;
    if (c.kind === "wreck") { if (sonarRingSpansWreck(dive.sub.position, wave, c.id)) wrecks += 1; }
    else if ((c.kind === "crate-standard" || c.kind === "crate-heavy") && c.distance <= wave) crates += 1;
  }
  return { wrecks, crates };
}

/** Grapple the nearest untethered crate within `maxRange` of the sub. */
export function grappleNearest(dive: Dive, maxRange = GRAPPLE_RANGE): boolean {
  const direct = tryGrappleCrates(dive.sub.position, dive.crates);
  let latched = direct.latchedCrate;
  if (!latched) {
    let best = maxRange;
    for (const c of dive.crates) {
      if (c.banked || c.tethered) continue;
      const d = Math.hypot(c.x - dive.sub.position.x, c.y - dive.sub.position.y, c.z - dive.sub.position.z);
      if (d <= best) { best = d; latched = c; }
    }
    if (latched) latched.tethered = true;
  }
  if (!latched) return false;
  dive.grappleCount += 1;
  emit(dive, "latch", `latch:${latched.id}`);
  return true;
}

/** True when the buoy winch cable can reach the sub's position. */
export function winchInRange(pos: Vec3): boolean {
  return Math.hypot(pos.x - BUOY_STATION.x, pos.z - BUOY_STATION.z) <= WINCH_RANGE;
}

/** Start the winch on the nearest crate in attach range (tethered or free). */
export function startWinch(dive: Dive): boolean {
  if (dive.winch || !winchInRange(dive.sub.position)) return false;
  let best: SalvageCrate | null = null;
  let bestDist = WINCH_ATTACH_RANGE;
  for (const c of dive.crates) {
    if (c.banked) continue;
    const d = Math.hypot(c.x - dive.sub.position.x, c.y - dive.sub.position.y, c.z - dive.sub.position.z);
    if (d <= bestDist) { bestDist = d; best = c; }
  }
  if (!best) return false;
  best.tethered = false;
  best.vx = 0; best.vy = 0; best.vz = 0;
  dive.winch = { crateId: best.id, stage: "attach", t: 0 };
  dive.sub.velocity = { x: 0, y: 0, z: 0 };
  emit(dive, "winch", `winch:${best.id}`);
  return true;
}

function bankCrate(dive: Dive, crate: SalvageCrate): void {
  const earned = Math.round(crate.baseValue * getDepthZone(crate.y).valueMultiplier);
  crate.banked = true;
  crate.tethered = false;
  crate.y = 1.0;
  dive.totalValue += earned;
  emit(dive, "bank", `bank:1:${earned}`);
  completeContracts(dive);
}

function completeContracts(dive: Dive): void {
  for (const contract of CONTRACTS) {
    if (dive.completedContracts.includes(contract.id)) continue;
    if (dive.totalValue >= contract.quotaValue) {
      dive.completedContracts.push(contract.id);
      emit(dive, "contract", `contract:${contract.id}`);
    }
  }
}

/** Height the winch lifts a crate to before reeling it toward the buoy: above the seabed along the whole way in. */
export function winchClearY(crate: Pick<SalvageCrate, "x" | "z" | "kind">): number {
  const fp = crateFootprint(crate.kind);
  let top = -Infinity;
  const len = Math.hypot(WINCH_DELIVERY.x - crate.x, WINCH_DELIVERY.z - crate.z);
  const n = Math.max(1, Math.ceil(len / 0.5));
  for (let i = 0; i <= n; i += 1) {
    const t = i / n;
    top = Math.max(top, seabedUnder(crate.x + (WINCH_DELIVERY.x - crate.x) * t, crate.z + (WINCH_DELIVERY.z - crate.z) * t, fp));
  }
  return Math.min(WINCH_DELIVERY.y, top + 0.6);
}

/** True while the winch is still lifting the crate vertically (main.ts draws that cable straight up). */
export function winchLifting(dive: Dive): boolean {
  const w = dive.winch;
  if (!w || w.stage !== "hoist") return false;
  const crate = dive.crates.find((c) => c.id === w.crateId);
  return !!crate && crate.y < winchClearY(crate) - 1e-6;
}

/** Advance the winch: attach for WINCH_ATTACH_SECONDS, then hoist the crate at WINCH_SPEED to the buoy and bank it. */
function stepWinch(dive: Dive, dt: number): void {
  const w = dive.winch;
  if (!w) return;
  const crate = dive.crates.find((c) => c.id === w.crateId);
  if (!crate || crate.banked) { dive.winch = null; return; }
  w.t += dt;
  if (w.stage === "attach") {
    if (w.t >= WINCH_ATTACH_SECONDS) { w.stage = "hoist"; w.t = 0; emit(dive, "winch-up", `winch-up:${crate.id}`); }
    return;
  }
  const stepLen = WINCH_SPEED * dt;
  // The cable first lifts the crate straight up until its path to the buoy clears every terrace, then reels it in.
  const clearY = winchClearY(crate);
  if (crate.y < clearY) { crate.y = Math.min(clearY, crate.y + stepLen); return; }
  const dx = WINCH_DELIVERY.x - crate.x;
  const dy = WINCH_DELIVERY.y - crate.y;
  const dz = WINCH_DELIVERY.z - crate.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist <= stepLen) {
    crate.x = WINCH_DELIVERY.x; crate.y = WINCH_DELIVERY.y; crate.z = WINCH_DELIVERY.z;
    bankCrate(dive, crate);
    dive.winch = null;
    return;
  }
  crate.x += (dx / dist) * stepLen;
  crate.y += (dy / dist) * stepLen;
  crate.z += (dz / dist) * stepLen;
}

export function stepSubmarine(sub: SubState, sample: DiveInput, towKg: number, dt: number): void {
  sub.lastImpactSpeed = 0;
  if (dt <= 0) return;
  const massPenalty = 1 / (1 + Math.max(0, towKg) / 320);
  const sprintMult = sample.sprint ? 1.28 : 1.0;
  sub.sprinting = sample.sprint && (Math.abs(sample.throttle) > 0.05 || Math.abs(sample.ascend - sample.descend) > 0.05);
  // Full 360 deg heading (the salvaged controller clamped yaw to +-0.95 rad, so a sub that passed the buoy could never
  // turn back to it: towed crates could not be banked and every run ended in blackout).
  sub.yaw = wrapAngle(sub.yaw - sample.steer * 1.45 * massPenalty * dt);
  const forwardX = -Math.sin(sub.yaw);
  const forwardZ = -Math.cos(sub.yaw);
  const thrustAccel = 8.2 * massPenalty * sprintMult;
  const verticalAccel = 6.8 * massPenalty * sprintMult;
  const verticalInput = clamp(sample.ascend - sample.descend, -1, 1);
  sub.velocity.x += forwardX * sample.throttle * thrustAccel * dt;
  sub.velocity.z += forwardZ * sample.throttle * thrustAccel * dt;
  sub.velocity.y += verticalInput * verticalAccel * dt;
  const drag = Math.exp(-2.65 * dt);
  sub.velocity.x *= drag;
  sub.velocity.y *= drag;
  sub.velocity.z *= drag;
  const prev = { ...sub.position };
  sub.position.x += sub.velocity.x * dt;
  sub.position.y += sub.velocity.y * dt;
  sub.position.z += sub.velocity.z * dt;
  for (const wreck of SOLID_WRECKS) {
    const halfH = wreck.height * 0.5;
    const cy = clamp(sub.position.y, wreck.y - halfH, wreck.y + halfH);
    const dx = sub.position.x - wreck.x;
    const dy = sub.position.y - cy;
    const dz = sub.position.z - wreck.z;
    const combined = wreck.radius + SUB_RADIUS;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq >= combined * combined) continue;
    const dist = Math.sqrt(distSq);
    const nx = dist > 1e-5 ? dx / dist : 0;
    const ny = dist > 1e-5 ? dy / dist : 1;
    const nz = dist > 1e-5 ? dz / dist : 0;
    const overlap = combined - dist;
    sub.position.x += nx * overlap;
    sub.position.y += ny * overlap;
    sub.position.z += nz * overlap;
    const vn = sub.velocity.x * nx + sub.velocity.y * ny + sub.velocity.z * nz;
    if (vn < 0) {
      sub.lastImpactSpeed = Math.max(sub.lastImpactSpeed, -vn);
      sub.velocity.x -= 1.45 * vn * nx;
      sub.velocity.y -= 1.45 * vn * ny;
      sub.velocity.z -= 1.45 * vn * nz;
    }
  }
  sub.position.x = clamp(sub.position.x, WORLD_BOUNDS.minX + SUB_RADIUS, WORLD_BOUNDS.maxX - SUB_RADIUS);
  sub.position.y = clamp(sub.position.y, WORLD_BOUNDS.seabedY + SUB_RADIUS, WORLD_BOUNDS.surfaceY - 0.8);
  sub.position.z = clamp(sub.position.z, WORLD_BOUNDS.minZ + SUB_RADIUS, WORLD_BOUNDS.maxZ - SUB_RADIUS);
  // Solid seabed (seabed.ts, the same terraces scene.ts draws): faces block, the keel rests on the top. Hitting a face
  // hard is an impact like a wreck hit.
  sub.lastImpactSpeed = Math.max(sub.lastImpactSpeed, resolveSeabed(prev, sub.position, sub.velocity, SUB_FOOTPRINT, SUB_KEEL));
  sub.distanceTraveled += Math.hypot(sub.position.x - prev.x, sub.position.y - prev.y, sub.position.z - prev.z);
  const targetPitch = clamp(verticalInput * 0.24 - sample.throttle * 0.08, -0.34, 0.34);
  const targetRoll = clamp(-sample.steer * 0.22, -0.28, 0.28);
  const blend = 1 - Math.exp(-7.5 * dt);
  sub.pitch += (targetPitch - sub.pitch) * blend;
  sub.roll += (targetRoll - sub.roll) * blend;
  const speed = Math.hypot(sub.velocity.x, sub.velocity.y, sub.velocity.z);
  sub.propSpin = (sub.propSpin + (3.8 + speed * 4.2) * dt) % (Math.PI * 2);
}

/** One fixed step of the dive. */
export function stepDive(dive: Dive, input: DiveInput, dt: number = FIXED_DT): void {
  if (dive.phase !== "diving") return;
  dive.step += 1;
  dive.elapsed += dt;

  if (input.winch) startWinch(dive);
  if (input.grapple && !dive.winch) grappleNearest(dive, GRAPPLE_RANGE * 2.5);
  if (input.release) {
    if (dive.winch) { dive.winch = null; emit(dive, "release", "release:winch"); }
    else if (releaseTethers(dive.crates) > 0) emit(dive, "release", "release");
  }
  if (input.sonar) pingSonar(dive, true);
  if (input.patch && dive.oxygen.breached) {
    dive.oxygen = patchBreach(dive.oxygen);
    emit(dive, "patch", "patch");
  }

  // While the winch cable is latched the sub holds station (no thrust, no drift): the cost is time at depth.
  if (dive.winch) {
    dive.sub.velocity = { x: 0, y: 0, z: 0 };
    dive.sub.lastImpactSpeed = 0;
    dive.sub.sprinting = false;
    stepWinch(dive, dt);
  } else {
    stepSubmarine(dive.sub, input, towMassKg(dive), dt);
  }

  if (dive.sub.lastImpactSpeed >= IMPACT_DAMAGE_SPEED) {
    const wasBreached = dive.oxygen.breached;
    const res = applyCollisionImpact(dive.oxygen, dive.sub.lastImpactSpeed);
    dive.oxygen = res.nextState;
    emit(dive, "impact", `impact:${dive.sub.lastImpactSpeed.toFixed(1)}`);
    if (!wasBreached && dive.oxygen.breached) emit(dive, "breach", "breach");
  }

  const hoisted = dive.winch?.crateId;
  updateTetherPhysics(dive.sub.position, hoisted ? dive.crates.filter((c) => c.id !== hoisted) : dive.crates, dt);

  const banked = bankSecuredCrates(dive.sub.position, dive.crates, BUOY_STATION.dockRadius);
  if (banked.bankedCount > 0) {
    dive.totalValue += banked.bankedValue;
    emit(dive, "bank", `bank:${banked.bankedCount}:${banked.bankedValue}`);
    completeContracts(dive);
  }

  const atBuoy = Math.hypot(dive.sub.position.x - BUOY_STATION.x, dive.sub.position.z - BUOY_STATION.z) <= BUOY_STATION.dockRadius && dive.sub.position.y >= -1.8 && dive.elapsed > 8.0;
  if (atBuoy) {
    const before = dive.oxygen.oxygen;
    dive.oxygen = refuelAtSurface(dive.oxygen);
    if (dive.oxygen.oxygen > before + 1) emit(dive, "refuel", "refuel");
  }

  dive.oxygen = updateOxygen(dive.oxygen, dive.sub.position.y, dive.sub.sprinting, towedCount(dive), dt);
  dive.sonar = updateSonar(dive.sonar, dt);

  if (dive.completedContracts.length >= CONTRACTS.length) {
    dive.phase = "won";
    emit(dive, "won", "won");
  } else if (dive.oxygen.blackout) {
    dive.phase = "blackout";
    emit(dive, "blackout", "blackout");
  }
}

/**
 * Autopilot (game code, feeds the normal input path): pings on cooldown, steers to the nearest unbanked crate,
 * grapples it in range, tows everything to the buoy, and surfaces to refuel when oxygen runs low.
 */
export function autopilotInput(dive: Dive): DiveInput {
  const sub = dive.sub;
  const towed = dive.crates.filter((c) => c.tethered && !c.banked);
  const free = dive.crates.filter((c) => !c.banked && !c.tethered);
  const buoyDock: Vec3 = { x: BUOY_STATION.x, y: BUOY_STATION.y - 1.8, z: BUOY_STATION.z };
  const buoySurface: Vec3 = { x: BUOY_STATION.x, y: -1.2, z: BUOY_STATION.z };
  // Oxygen budget, integrated per metre of climb at the towed ascent speed (vertical accel x mass penalty / drag),
  // with a 15% + 5 margin. Descending runs at the untowed speed.
  const breached = dive.oxygen.breached;
  const ascentCost = (y: number, tows: number, towKg: number): number => {
    const speed = (6.8 * 0.95 / (1 + towKg / 320)) / 2.65;
    let cost = 0;
    for (let d = Math.min(0, y); d < -1; d += 1) cost += computeOxygenDrainRate(d, false, tows, breached) / speed;
    return cost * 1.15 + 5;
  };
  const descentCost = (from: number, to: number): number => {
    const speed = (6.8 * 0.9) / 2.65;
    let cost = 0;
    for (let d = Math.min(from, 0); d > to; d -= 1) cost += computeOxygenDrainRate(d, false, 0, breached) / speed;
    return cost;
  };
  const nearBuoy = Math.hypot(sub.position.x - BUOY_STATION.x, sub.position.z - BUOY_STATION.z) <= BUOY_STATION.dockRadius - 1;
  let target = buoyDock;
  let grapple = false;
  let winch = false;
  if (dive.winch) return { ...NO_DIVE_INPUT, sonar: dive.sonar.pingCooldownRemaining <= 0, patch: dive.oxygen.breached };
  // A commitment ends once that crate is banked (the winch banks without a tow, so the latch clear never runs).
  if (dive.committed !== null && !free.some((c) => c.id === dive.committed)) dive.committed = null;
  let surfacing = dive.committed === null && dive.oxygen.oxygen < ascentCost(sub.position.y, towed.length, towMassKg(dive));
  if (!surfacing && towed.length === 0 && free.length > 0) {
    // Most valuable crate the remaining oxygen can fetch and tow home; crates sink while free, so value first.
    const canWinch = (c: SalvageCrate): boolean => winchInRange({ x: c.x, y: c.y, z: c.z });
    const costOf = (c: SalvageCrate): number => {
      const horiz = Math.hypot(c.x - sub.position.x, c.z - sub.position.z);
      const reachCost = descentCost(sub.position.y, c.y) + (horiz / 2.6) * computeOxygenDrainRate(c.y, false, 0, breached);
      if (!canWinch(c)) return reachCost + ascentCost(c.y, 1, c.mass);
      const lift = Math.max(c.y, winchClearY(c));
      const hold = WINCH_ATTACH_SECONDS + ((lift - c.y) + Math.hypot(c.x - WINCH_DELIVERY.x, lift - WINCH_DELIVERY.y, c.z - WINCH_DELIVERY.z)) / WINCH_SPEED;
      return reachCost + hold * computeOxygenDrainRate(c.y, false, 0, breached) + ascentCost(c.y, 0, 0);
    };
    const affordable = free.filter((c) => costOf(c) <= dive.oxygen.oxygen).sort((a, b) => b.baseValue - a.baseValue || costOf(a) - costOf(b));
    const fullTank = dive.oxygen.oxygen >= 95;
    // Nothing affordable: refill first; on a full tank attempt the cheapest crate anyway so the run always ends.
    const committed = free.find((c) => c.id === dive.committed);
    const best = committed ?? affordable[0] ?? (fullTank ? [...free].sort((a, b) => costOf(a) - costOf(b))[0] : undefined);
    if (best && !affordable.includes(best)) dive.committed = best.id;
    if (!best) surfacing = true;
    else {
      const reach = Math.hypot(best.x - sub.position.x, best.y - sub.position.y, best.z - sub.position.z);
      target = { x: best.x, y: best.y, z: best.z };
      if (canWinch(best)) winch = reach <= WINCH_ATTACH_RANGE * 0.9 && winchInRange(sub.position);
      else grapple = reach <= GRAPPLE_RANGE * 1.1;
    }
  }
  if (towed.length > 0) dive.committed = null;
  if (surfacing) target = nearBuoy || towed.length === 0 ? buoySurface : buoyDock;
  // Hover over a crate (the keel cannot go below the seabed it rests on) and fly over terraces, not into them: hold
  // the lowest height that clears the seabed along the rest of the way, and stop to climb when a face is ahead.
  const hoverY = Math.max(target.y, seabedUnder(target.x, target.z, SUB_FOOTPRINT) + SUB_KEEL + 0.35);
  const cruiseY = terrainCruiseY(sub.position, target);
  const goalY = Math.max(hoverY, cruiseY);
  const dx = target.x - sub.position.x;
  const dy = goalY - sub.position.y;
  const dz = target.z - sub.position.z;
  const yawError = wrapAngle(Math.atan2(-dx, -dz) - sub.yaw);
  const horiz = Math.hypot(dx, dz);
  const ahead = { x: sub.position.x - Math.sin(sub.yaw) * 2.5, y: sub.position.y, z: sub.position.z - Math.cos(sub.yaw) * 2.5 };
  const blocked = !segmentClears(sub.position, ahead, SUB_FOOTPRINT, SUB_KEEL, 0.1);
  return {
    // Ease off while turning hard or arriving, so the sub does not orbit a crate or the dock ring; hold while climbing
    // over a terrace face.
    throttle: blocked ? 0 : Math.abs(yawError) > 1.2 ? 0.25 : horiz < 3 ? 0.45 * Math.min(1, horiz / 1.5) : 0.82,
    steer: clamp(-yawError * 1.4, -1, 1),
    ascend: surfacing ? 0.95 : dy > 0.35 ? clamp(dy * 0.55, 0.15, 0.9) : 0,
    descend: surfacing ? 0 : dy < -0.35 ? clamp(-dy * 0.55, 0.15, 0.9) : 0,
    sprint: false,
    grapple,
    winch,
    release: false,
    sonar: dive.sonar.pingCooldownRemaining <= 0,
    patch: dive.oxygen.breached
  };
}

/** Lowest sub height that clears the seabed (keel plus margin) on the straight horizontal way from `from` to `to`. */
export function terrainCruiseY(from: Vec3, to: Vec3): number {
  const len = Math.hypot(to.x - from.x, to.z - from.z);
  const n = Math.max(1, Math.ceil(len / 0.75));
  let top = -Infinity;
  for (let i = 0; i <= n; i += 1) {
    const t = i / n;
    top = Math.max(top, seabedUnder(from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t, SUB_FOOTPRINT));
  }
  return top + SUB_KEEL + 0.9;
}

export function depthMeters(dive: Dive): number {
  return Math.max(0, Math.round(-dive.sub.position.y));
}

export function zoneName(dive: Dive): string {
  return getDepthZone(dive.sub.position.y).name;
}

export function drainPerSecond(dive: Dive): number {
  return computeOxygenDrainRate(dive.sub.position.y, dive.sub.sprinting, towedCount(dive), dive.oxygen.breached);
}
