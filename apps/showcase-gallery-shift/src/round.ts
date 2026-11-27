// Gallery Shift round: pure game rules over the salvaged gameplay modules (floor/thief/guard/vision/navigate).
// No renderer or DOM imports, so tests/unit drives the exact round main.ts runs, physics LOS raycasts included.
//
// A run is two floors: Marble Hall (two guards, two exhibits) then Skyline Wing (two guards, two sweeping security
// cameras, four laser posts, one exhibit). Lift every exhibit on a floor and reach the north service exit to climb;
// clearing floor 2 wins. Detection reaching 1 is caught. Tripping a laser alerts both guards to the trip point.
import {
  createFloorWorld,
  FLOOR_LAYOUTS,
  GAIT_SPEED,
  LIFT_HOLD_SECONDS,
  THIEF_RADIUS,
  layoutCircles,
  layoutRects,
  LIFT_INTERACT_RANGE,
  LIFT_NOISE_RADIUS,
  type FloorLayout,
  type FloorWorld,
  type Vec2
} from "./gameplay/floor";
import { GuardAgent, guardHearsNoise } from "./gameplay/guard";
import { createGalleryNavigator, type GalleryNavigator } from "./gameplay/navigate";
import { goalField, planHeist, searchHeist, type PlanNode, type PlanPosture, type PlanQuery, type PlanResult } from "./gameplay/plan";
import { ThiefPlayer, type ThiefInput } from "./gameplay/thief";
import {
  advanceDetection,
  cameraFillPerSecond,
  DETECTION_DRAIN_PER_SECOND,
  DETECTION_SUSTAIN_SECONDS,
  guardFillPerSecond,
  lineOfSight,
  ALERT_THRESHOLD,
  brightnessAt,
  CAMERA_HALF_FOV,
  cameraYawAt,
  CAUGHT_THRESHOLD,
  GUARD_HALF_FOV,
  insideCone,
  sampleVision,
  SUSPICIOUS_THRESHOLD,
  worldRaycast,
  type DetectionMeterState,
  type VisionCounters,
  type WatcherPose
} from "./gameplay/vision";
import { CAMERA_RANGE, GUARD_RANGE } from "./gameplay/floor";

export type Phase = "playing" | "caught" | "won";
/** Guard body radius (m) in plan view; with THIEF_RADIUS it sets the contact distance. */
export const GUARD_RADIUS = 0.3;
/** Guard and thief bodies touch at this centre distance; bodies are separated there and never overlap. */
export const CONTACT_DISTANCE = GUARD_RADIUS + THIEF_RADIUS;
export const FIXED_DT = 1 / 60;
export const EYE_Y = 1.55;
/**
 * Thief sight-target height (m) by posture; guards and cameras aim their LOS ray here.
 * - stand: idle/walk/sprint/lift, the original 1.1 m chest target.
 * - sneak: moving in the sneak gait; the `sneak` clip's head bone averages 0.575 rig units x 1.72 m = 0.99 m.
 * - crouch: still in the sneak gait (main.ts plays the `crouch` clip); the `crouch` clip's head bone (bone_5) averages
 *   0.451 rig units x 1.72 m = 0.776 m, measured by forward kinematics over the clip in galleryThiefA.d790adca.glb
 *   (chest bone_3 0.757 m, skinned silhouette top 0.975 m), so the whole crouched figure sits below a 1.0 m plinth.
 * Crouching is only reachable by holding still in the slow sneak gait (1.4 m/s vs 3.2 walk), so cover is not free.
 */
export const THIEF_SIGHT_HEIGHT = { stand: 1.1, sneak: 0.99, crouch: 0.78 } as const;
export type ThiefPosture = keyof typeof THIEF_SIGHT_HEIGHT;
export const THIEF_EYE_Y = THIEF_SIGHT_HEIGHT.stand;

/** Sim posture of the thief this step (presentation plays `crouch` exactly when this is "crouch"). */
export function thiefPosture(thief: ThiefPlayer): ThiefPosture {
  const snap = thief.snapshot();
  if (snap.gait !== "sneak" || snap.liftingPedestalId) return "stand";
  return snap.moving ? "sneak" : "crouch";
}
/** Seconds the alert from a tripped laser points both guards at the trip point. */
export const LASER_ALERT_HOLD = 4;

export interface RoundEvent {
  readonly type: "lift" | "floor" | "escaped" | "caught" | "laser" | "spotted" | "reset";
  readonly label: string;
  readonly frame: number;
}

export interface Round {
  floorIndex: number;
  layout: FloorLayout;
  world: FloorWorld;
  thief: ThiefPlayer;
  guards: GuardAgent[];
  detection: DetectionMeterState;
  counters: VisionCounters;
  phase: Phase;
  score: number;
  lifted: string[];
  frame: number;
  floorTime: number;
  seen: boolean;
  laserAlert: { point: Vec2; seconds: number } | null;
  /** §6.1 signature: this step a guard's torch cone covered the thief but its sight line was cut.
   * Null when no guard cone holding the thief is blocked. */
  cover: CoverSample | null;
  laserTrips: number;
  caught: number;
  escaped: number;
  resets: number;
  events: RoundEvent[];
  pending: RoundEvent[];
  navigator: GalleryNavigator;
  autopilot: AutopilotState;
}

function loadFloor(round: Round, floorIndex: number): void {
  const layout = FLOOR_LAYOUTS[floorIndex]!;
  round.floorIndex = floorIndex;
  round.layout = layout;
  round.world = createFloorWorld(layout);
  round.thief = new ThiefPlayer(layout, layoutRects(layout), layoutCircles(layout), round.world.thiefBody, layout.thiefSpawn);
  round.guards = layout.guards.map((spawn) => new GuardAgent(spawn));
  round.detection = { value: 0, secondsSinceSeen: 0 };
  round.lifted = [];
  round.floorTime = 0;
  round.seen = false;
  round.laserAlert = null;
  round.cover = null;
  // The autopilot plans around laser volumes as if they were walls (it never walks a beam); the thief's real
  // collision is unchanged, so a player can still trip them.
  round.navigator = createGalleryNavigator({
    ...layout,
    walls: [...layout.walls, ...layout.lasers.map((laser) => ({ id: `nav-${laser.id}`, x: laser.x, z: laser.z, halfX: laser.halfX + 0.1, halfZ: laser.halfZ + 0.1, height: 1, visible: false }))]
  });
  round.autopilot = freshAutopilot();
}

export interface CoverSample {
  /** Collider that cut the guard's sight line (`pedestal:<id>`, a case id or a wall id). */
  readonly behind: string;
  readonly kind: "plinth" | "case" | "wall";
  readonly guardId: string;
  /**
   * A plinth or display case stands between guard and thief on the floor plan, within
   * PLINTH_COVER_REACH of the thief. Plinths (1.0 m) and cases (1.1 m) sit below a standing
   * thief's sight line (1.55 m to 1.1 m) but block a crouched one (THIEF_SIGHT_HEIGHT.crouch).
   */
  readonly plinthBetween: string | null;
}

/** Floor distance (m) from the thief within which a plinth or case counts as its cover in plan view. */
export const PLINTH_COVER_REACH = 1.2;

/** The plinth or display case standing between a guard at (gx, gz) and the thief in plan view, near the thief. */
export function plinthBetween(layout: FloorLayout, thief: Vec2, gx: number, gz: number): string | null {
  const tx = thief.x;
  const tz = thief.z;
  const dx = tx - gx;
  const dz = tz - gz;
  const lengthSq = dx * dx + dz * dz;
  if (lengthSq < 1e-9) return null;
  const blockers = [
    ...layout.pedestals.map((p) => ({ id: `pedestal:${p.id}`, x: p.x, z: p.z, radius: 0.35 })),
    ...layout.cases.map((c) => ({ id: c.id, x: c.x, z: c.z, radius: 0.55 }))
  ];
  for (const b of blockers) {
    const t = ((b.x - gx) * dx + (b.z - gz) * dz) / lengthSq;
    if (t <= 0 || t >= 1) continue;
    const off = Math.hypot(b.x - (gx + dx * t), b.z - (gz + dz * t));
    if (off <= b.radius + 0.1 && Math.hypot(b.x - tx, b.z - tz) <= PLINTH_COVER_REACH) return b.id;
  }
  return null;
}

/**
 * For every guard whose torch cone holds the thief but cannot see it, cast the
 * same eye-to-thief ray the vision sample used and name the solid it hit.
 */
function coverFromGuards(round: Round, occludedGuardIds: readonly string[]): CoverSample | null {
  for (const id of occludedGuardIds) {
    const guard = round.guards.find((g) => g.id === id);
    if (!guard) continue;
    const dx = round.thief.x - guard.x;
    const dy = THIEF_SIGHT_HEIGHT[thiefPosture(round.thief)] - EYE_Y;
    const dz = round.thief.z - guard.z;
    const distance = Math.hypot(dx, dy, dz);
    if (distance < 1e-6) continue;
    const hit = round.world.world.raycast([guard.x, EYE_Y, guard.z], [dx / distance, dy / distance, dz / distance], {
      maxDistance: distance,
      includeSensors: false,
      ignoreBodies: [round.world.thiefBodyId]
    });
    const name = hit ? round.world.colliderNames.get(hit.colliderId) : undefined;
    if (!name) continue;
    const kind = name.startsWith("pedestal:") ? "plinth" : round.layout.cases.some((c) => c.id === name) ? "case" : "wall";
    return { behind: name, kind, guardId: id, plinthBetween: plinthBetween(round.layout, { x: round.thief.x, z: round.thief.z }, guard.x, guard.z) };
  }
  return null;
}

export function createRound(): Round {
  const round = {
    counters: { losRayCount: 0, occlusionCount: 0 },
    phase: "playing",
    score: 0,
    frame: 0,
    laserTrips: 0,
    caught: 0,
    escaped: 0,
    resets: 0,
    events: [],
    pending: []
  } as unknown as Round;
  loadFloor(round, 0);
  return round;
}

/** Restart from floor 1 in place (presentation keeps its handles). */
export function resetRound(round: Round): void {
  round.phase = "playing";
  round.score = 0;
  round.counters = { losRayCount: 0, occlusionCount: 0 };
  round.resets += 1;
  loadFloor(round, 0);
  emit(round, "reset", "reset");
}

function emit(round: Round, type: RoundEvent["type"], label: string): void {
  const event = { type, label, frame: round.frame };
  round.events.push(event);
  if (round.events.length > 32) round.events.shift();
  round.pending.push(event);
}

export function drainRoundEvents(round: Round): RoundEvent[] {
  const out = round.pending;
  round.pending = [];
  return out;
}

export function watchersOf(round: Round): WatcherPose[] {
  return [
    ...round.guards.map((guard) => ({
      kind: "guard" as const, id: guard.id, x: guard.x, z: guard.z, eyeY: EYE_Y,
      yaw: guard.yaw, halfFov: GUARD_HALF_FOV, range: GUARD_RANGE
    })),
    ...round.layout.cameras.map((cam) => ({
      kind: "camera" as const, id: cam.id, x: cam.x, z: cam.z, eyeY: cam.height,
      yaw: cameraYawAt(cam, round.floorTime), halfFov: CAMERA_HALF_FOV, range: CAMERA_RANGE
    }))
  ];
}

/** One fixed step of the round. */
export function stepRound(round: Round, controls: ThiefInput): void {
  if (round.phase !== "playing") return;
  round.frame += 1;
  round.floorTime += FIXED_DT;
  const layout = round.layout;
  const unlifted = layout.pedestals.filter((pedestal) => !round.lifted.includes(pedestal.id));
  const noises = round.thief.update(FIXED_DT, controls, unlifted);

  const sensors = round.world.stepFixed(1);
  for (const sensor of sensors) {
    if (sensor.kind === "laser") {
      round.laserTrips += 1;
      round.laserAlert = { point: { x: round.thief.x, z: round.thief.z }, seconds: LASER_ALERT_HOLD };
      emit(round, "laser", `laser:${sensor.id}`);
    }
    if (sensor.kind === "exit" && round.lifted.length >= layout.pedestals.length) {
      if (round.floorIndex + 1 < FLOOR_LAYOUTS.length) {
        emit(round, "floor", `floor:${round.floorIndex + 2}`);
        loadFloor(round, round.floorIndex + 1);
        return;
      }
      round.phase = "won";
      round.escaped += 1;
      emit(round, "escaped", "escaped");
      return;
    }
  }

  const lifted = round.thief.takeCompletedLift();
  if (lifted) {
    round.lifted = [...round.lifted, lifted.id];
    round.score += lifted.value;
    round.guards.forEach((guard) => guard.registerLift(round.lifted));
    emit(round, "lift", `lift:${lifted.id}`);
  }

  for (const noise of noises) {
    for (const guard of round.guards) if (guardHearsNoise(guard, noise)) guard.hearNoise({ x: noise.x, z: noise.z });
  }

  const vision = sampleVision(
    worldRaycast(round.world.world), watchersOf(round), round.thief.x, round.thief.z, THIEF_SIGHT_HEIGHT[thiefPosture(round.thief)],
    brightnessAt(layout.lightPools, round.thief.x, round.thief.z), [round.world.thiefBodyId], round.counters, false
  );
  round.cover = coverFromGuards(round, vision.watchers.filter((w) => w.kind === "guard" && w.occluded).map((w) => w.id));
  if (vision.thiefSeen && !round.seen) emit(round, "spotted", "spotted");
  round.seen = vision.thiefSeen;
  round.detection = advanceDetection(round.detection, vision.totalFillPerSecond, FIXED_DT);

  const lastSeen = vision.thiefSeen ? { x: round.thief.x, z: round.thief.z } : null;
  if (lastSeen && round.detection.value >= ALERT_THRESHOLD) round.guards.forEach((guard) => guard.reportAlert(lastSeen));
  else if (lastSeen && round.detection.value >= SUSPICIOUS_THRESHOLD) round.guards.forEach((guard) => guard.reportSuspicious(lastSeen));
  const laserPoint = round.laserAlert?.point ?? null;
  if (round.laserAlert) {
    round.laserAlert.seconds -= FIXED_DT;
    if (round.laserAlert.seconds <= 0) round.laserAlert = null;
  }
  for (const guard of round.guards) {
    guard.update({
      dt: FIXED_DT,
      detection: round.detection.value,
      suspiciousThreshold: SUSPICIOUS_THRESHOLD,
      alertThreshold: ALERT_THRESHOLD,
      lastSeen,
      laserAlertPoint: laserPoint
    });
  }

  // Bodies never pass through each other: a guard that walks into the thief is pushed back out to contact distance
  // (it slides around the thief). Detection is untouched: being caught still goes through the vision meter only.
  for (const guard of round.guards) {
    const dx = guard.x - round.thief.x;
    const dz = guard.z - round.thief.z;
    const distance = Math.hypot(dx, dz);
    if (distance >= CONTACT_DISTANCE) continue;
    const ux = distance > 1e-6 ? dx / distance : Math.sin(guard.yaw + Math.PI);
    const uz = distance > 1e-6 ? dz / distance : Math.cos(guard.yaw + Math.PI);
    guard.placeAt(round.thief.x + ux * CONTACT_DISTANCE, round.thief.z + uz * CONTACT_DISTANCE);
  }

  if (round.detection.value >= CAUGHT_THRESHOLD) {
    round.phase = "caught";
    round.caught += 1;
    emit(round, "caught", "caught");
  }
}

// ------------------------------------------------------------------ autopilot --
// The autopilot plays like a careful human through the normal ThiefInput path. Every half second it forecasts each
// guard's next PLAN_HORIZON seconds (a clone of the GuardAgent stepped with no new input: patrol, investigate and
// alert targets continue exactly as GuardAgent.update moves them) and the cameras' sweeps (pure functions of time),
// then runs a space-time A* (gameplay/plan.ts) over the navigation grid: crouch in cover while a light passes, sneak
// on the guard's back-turn, lift only in a quiet unseen window, and head for the exit. It reads the same cone, range
// and LOS raycasts the detection rules use and never changes them.

/** Forecast spacing and length (s). */
const FORECAST_DT = 0.1;
/** A leg (to the next lift window or the exit) is planned whole, like a player who has watched the patrol loop. */
const PLAN_HORIZON = 60;
/** Fallback hold plans (no leg schedule found yet) are refreshed this often. */
const REPLAN_FRAMES = 30;
/** A holding plan must keep the thief hidden this long (s); replans every REPLAN_FRAMES keep extending it. */
const SURVIVE_SECONDS = 4;
const GOAL_EXPANSIONS = 160000;
/** A leg is first tried synchronously within this many expansions (a few ms); harder legs run in slices. */
const QUICK_EXPANSIONS = 3000;
/** Expansions per frame for a sliced leg search, and how long the thief holds still for it (s). */
const SLICE_EXPANSIONS = 700;
const SLICE_HOLD_SECONDS = 3;
const SURVIVE_EXPANSIONS = 4000;
/**
 * The plan may let the detection meter rise (a glimpse crossing a lit gap, as a human would risk) but keeps it below
 * this cap, under SUSPICIOUS_THRESHOLD, where no guard reacts (GuardAgent.update / reportSuspicious).
 */
const PLAN_METER_CAP = SUSPICIOUS_THRESHOLD - 0.07;
/** Extra cone margin the autopilot keeps (it plans to stay unseen, not to graze the cone edge). */
const PLAN_FOV_MARGIN = 0.05;
const PLAN_RANGE_MARGIN = 0.3;
/** Never plan within this distance of a forecast guard (bodies separate at CONTACT_DISTANCE). */
const PLAN_GUARD_CLEARANCE = 1.0;
/** A lift is safe when no forecast guard comes within earshot or sight for this long (s). */
const LIFT_WINDOW = LIFT_HOLD_SECONDS + 0.25;

type Pose = { x: number; z: number; yaw: number };

export interface AutopilotState {
  plan: PlanNode[];
  planStart: Vec2;
  planFrame: number;
  reachedGoal: boolean;
  key: string;
  replanAt: number;
  lifting: boolean;
  field: { key: string; dist: Float64Array } | null;
  plans: number;
  /** Floor-lifetime sight-line cache: walls, cases and plinths never move, so a ray between two quantized points is fixed. */
  los: Map<number, boolean>;
  /** Static occluder boxes for the planner's pure sight test (built once per floor). */
  boxes?: { layout: FloorLayout; data: Float64Array };
  /** A leg search running a slice per frame while the thief holds crouched at `start`. */
  search: { run: Generator<void, PlanResult, void>; key: string; frame: number; start: Vec2; holdFrames: number } | null;
}

function freshAutopilot(): AutopilotState {
  return { plan: [], planStart: { x: 0, z: 0 }, planFrame: 0, reachedGoal: false, key: "", replanAt: 0, lifting: false, field: null, plans: 0, los: new Map(), search: null };
}

/** Guard poses every FORECAST_DT seconds for PLAN_HORIZON + LIFT_WINDOW seconds. */
function forecastGuards(round: Round): Pose[][] {
  const samples = Math.ceil((PLAN_HORIZON + LIFT_WINDOW) / FORECAST_DT) + 1;
  const perStep = Math.round(FORECAST_DT / FIXED_DT);
  return round.guards.map((guard) => {
    const ghost = Object.assign(Object.create(Object.getPrototypeOf(guard)) as GuardAgent, guard);
    const poses: Pose[] = [{ x: ghost.x, z: ghost.z, yaw: ghost.yaw }];
    for (let i = 1; i < samples; i += 1) {
      for (let k = 0; k < perStep; k += 1) {
        ghost.update({ dt: FIXED_DT, detection: 0, suspiciousThreshold: SUSPICIOUS_THRESHOLD, alertThreshold: ALERT_THRESHOLD, lastSeen: null, laserAlertPoint: null });
      }
      poses.push({ x: ghost.x, z: ghost.z, yaw: ghost.yaw });
    }
    return poses;
  });
}

function goalOf(round: Round): { key: string; target: Vec2; pedestal: string | null; reach: number } {
  const next = round.layout.pedestals.find((pedestal) => !round.lifted.includes(pedestal.id));
  if (next) return { key: `${round.floorIndex}:${next.id}`, target: { x: next.x, z: next.z }, pedestal: next.id, reach: LIFT_INTERACT_RANGE - 0.2 };
  return { key: `${round.floorIndex}:exit`, target: round.layout.exit, pedestal: null, reach: 0.35 };
}

/**
 * Segment-vs-box occlusion over the same static solids the physics world builds (walls, display cases, plinths;
 * sensors never block sight). Mirrors lineOfSight's rule: occluded when a solid is hit more than 0.05 m before the
 * target. The planner uses this pure test so planning never touches the live physics query pipeline; the real
 * vision sample in stepRound still uses the physics raycast.
 */
export function occludedInPlan(ap: AutopilotState, layout: FloorLayout, ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
  if (!ap.boxes || ap.boxes.layout !== layout) {
    const list: number[] = [];
    for (const w of layout.walls) list.push(w.x - w.halfX, 0, w.z - w.halfZ, w.x + w.halfX, w.height, w.z + w.halfZ);
    for (const c of layout.cases) list.push(c.x - 0.55, 0, c.z - 0.55, c.x + 0.55, 1.1, c.z + 0.55);
    for (const p of layout.pedestals) list.push(p.x - 0.35, 0, p.z - 0.35, p.x + 0.35, 1.0, p.z + 0.35);
    ap.boxes = { layout, data: Float64Array.from(list) };
  }
  const box = ap.boxes.data;
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const length = Math.hypot(dx, dy, dz);
  if (length < 1e-6) return false;
  const limit = (length - 0.05) / length;
  for (let i = 0; i < box.length; i += 6) {
    let t0 = 0;
    let t1 = limit;
    let hit = true;
    for (let axis = 0; axis < 3 && hit; axis += 1) {
      const o = axis === 0 ? ax : axis === 1 ? ay : az;
      const d = axis === 0 ? dx : axis === 1 ? dy : dz;
      const lo = box[i + axis]!;
      const hi = box[i + 3 + axis]!;
      if (Math.abs(d) < 1e-12) {
        if (o < lo || o > hi) hit = false;
      } else {
        let u0 = (lo - o) / d;
        let u1 = (hi - o) / d;
        if (u0 > u1) [u0, u1] = [u1, u0];
        if (u0 > t0) t0 = u0;
        if (u1 < t1) t1 = u1;
        if (t0 > t1) hit = false;
      }
    }
    if (hit) return true;
  }
  return false;
}

/**
 * Exposure the real vision rules would apply at a cell and time against the forecast guards and camera sweeps:
 * the summed detection fill per second (guardFillPerSecond / cameraFillPerSecond, light pools included), 0 when
 * hidden, null when a guard would be in contact range. The planner adds a small cone/range margin and only counts
 * the thief covered when the sight lines to its centre and both shoulders are all cut.
 */
function makeExposure(round: Round, forecast: Pose[][]) {
  const cache = new Map<number, number | null>();
  // Plan time 0 is now: a sliced search keeps running on later frames, so the clock is captured here.
  const floorTime = round.floorTime;
  const last = forecast[0] ? forecast[0].length - 1 : 0;
  const postures: PlanPosture[] = ["sneak", "crouch", "stand"];
  const los = round.autopilot.los;
  const sees = (ex0: number, ey: number, ez0: number, x0: number, y: number, z0: number): boolean => {
    // Watcher eye quantized to 0.3 m and target to 0.15 m (planner cells are 0.3 m), so rays are reused all floor.
    const ex = Math.round(ex0 / 0.3) * 0.3;
    const ez = Math.round(ez0 / 0.3) * 0.3;
    const x = Math.round(x0 / 0.15) * 0.15;
    const z = Math.round(z0 / 0.15) * 0.15;
    const key = ((((Math.round(ex / 0.3) + 40) * 80 + (Math.round(ez / 0.3) + 40)) * 160 + (Math.round(x / 0.15) + 80)) * 160 + (Math.round(z / 0.15) + 80)) * 8 + Math.round(ey * 2) * 0 + (y === THIEF_SIGHT_HEIGHT.crouch ? 0 : y === THIEF_SIGHT_HEIGHT.sneak ? 1 : 2) + (ey === EYE_Y ? 0 : 4);
    const hit = los.get(key);
    if (hit !== undefined) return hit;
    const dx = x - ex;
    const dz = z - ez;
    const d = Math.hypot(dx, dz) || 1;
    const px = (-dz / d) * THIEF_RADIUS;
    const pz = (dx / d) * THIEF_RADIUS;
    let visible = false;
    for (const k of [0, 1, -1]) {
      if (!occludedInPlan(round.autopilot, round.layout, ex, ey, ez, x + px * k, y, z + pz * k)) { visible = true; break; }
    }
    los.set(key, visible);
    return visible;
  };
  const measure = (x: number, z: number, t: number, posture: PlanPosture): number | null => {
    const y = THIEF_SIGHT_HEIGHT[posture];
    const light = brightnessAt(round.layout.lightPools, x, z);
    const at = t / FORECAST_DT;
    let fill = 0;
    for (const poses of forecast) {
      let worst = 0;
      for (const idx of [Math.min(last, Math.floor(at)), Math.min(last, Math.ceil(at))]) {
        const g = poses[idx]!;
        const distance = Math.hypot(g.x - x, g.z - z);
        if (distance < PLAN_GUARD_CLEARANCE) return null;
        if (!insideCone(g.x, g.z, g.yaw, x, z, GUARD_HALF_FOV + PLAN_FOV_MARGIN, GUARD_RANGE + PLAN_RANGE_MARGIN)) continue;
        if (sees(g.x, EYE_Y, g.z, x, y, z)) worst = Math.max(worst, guardFillPerSecond(Math.min(distance, GUARD_RANGE), light, false));
      }
      fill += worst;
    }
    for (const cam of round.layout.cameras) {
      let worst = 0;
      for (const dt of [0, FORECAST_DT]) {
        const yaw = cameraYawAt(cam, floorTime + t + dt);
        if (!insideCone(cam.x, cam.z, yaw, x, z, CAMERA_HALF_FOV + PLAN_FOV_MARGIN, CAMERA_RANGE + PLAN_RANGE_MARGIN)) continue;
        if (sees(cam.x, cam.height, cam.z, x, y, z)) worst = Math.max(worst, cameraFillPerSecond(Math.min(Math.hypot(cam.x - x, cam.z - z), CAMERA_RANGE), light));
      }
      fill += worst;
    }
    return fill;
  };
  const exposure = (x: number, z: number, t: number, posture: PlanPosture): number | null => {
    const key = ((Math.round(x * 20) + 400) * 1000 + (Math.round(z * 20) + 400)) * 4096 + Math.round(t / FORECAST_DT) * 3 + postures.indexOf(posture);
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const value = measure(x, z, t, posture);
    cache.set(key, value);
    return value;
  };
  /** Quiet lift window: hidden while standing and no guard within earshot for the whole hold. */
  const quiet = (x: number, z: number, t: number): boolean => {
    for (let s = 0; s <= LIFT_WINDOW + 1e-9; s += FORECAST_DT) {
      const idx = Math.min(last, Math.round((t + s) / FORECAST_DT));
      for (const poses of forecast) if (Math.hypot(poses[idx]!.x - x, poses[idx]!.z - z) <= LIFT_NOISE_RADIUS + 0.3) return false;
      if (exposure(x, z, t + s, "stand") !== 0) return false;
    }
    return true;
  };
  return { exposure, quiet };
}

function planQuery(round: Round): { query: Omit<PlanQuery, "horizon" | "maxExpansions">; quiet: (x: number, z: number, t: number) => boolean; key: string; pedestal: string | null } {
  const ap = round.autopilot;
  const goal = goalOf(round);
  const grid = round.navigator.grid;
  const inGoal = (x: number, z: number): boolean => Math.hypot(x - goal.target.x, z - goal.target.z) <= goal.reach;
  if (!ap.field || ap.field.key !== goal.key) ap.field = { key: goal.key, dist: goalField(grid, inGoal, GAIT_SPEED.sneak) };
  const field = ap.field.dist;
  const heuristic = (x: number, z: number): number => {
    const cx = Math.max(0, Math.min(grid.cols - 1, Math.floor((x - grid.minX) / grid.cell)));
    const cz = Math.max(0, Math.min(grid.rows - 1, Math.floor((z - grid.minZ) / grid.cell)));
    const d = field[cz * grid.cols + cx]!;
    return Number.isFinite(d) ? d : Math.hypot(x - goal.target.x, z - goal.target.z) / GAIT_SPEED.sneak + 30;
  };
  const { exposure, quiet } = makeExposure(round, forecastGuards(round));
  return {
    key: goal.key,
    pedestal: goal.pedestal,
    quiet,
    query: {
      grid,
      walkableLine: round.navigator.walkableLine,
      start: { x: round.thief.x, z: round.thief.z },
      speed: GAIT_SPEED.sneak,
      isGoal: inGoal,
      heuristic,
      exposure,
      meter: round.detection.value,
      sinceSeen: round.detection.secondsSinceSeen,
      meterCap: PLAN_METER_CAP,
      sustainSeconds: DETECTION_SUSTAIN_SECONDS,
      drainPerSecond: DETECTION_DRAIN_PER_SECOND
    }
  };
}

function adopt(round: Round, result: PlanResult, start: Vec2, frame: number, key: string): void {
  const ap = round.autopilot;
  ap.plan = result.nodes;
  ap.planStart = start;
  ap.reachedGoal = result.reachedGoal;
  ap.planFrame = frame;
  ap.key = key;
  // A full leg schedule is exact while the thief stays silent and under the suspicious threshold (guards are
  // deterministic and only react to noise or a meter at SUSPICIOUS_THRESHOLD), so it is only replanned on drift.
  ap.replanAt = result.reachedGoal ? Number.POSITIVE_INFINITY : round.frame + REPLAN_FRAMES;
  ap.plans += 1;
}

/**
 * Plan the current leg. A quick synchronous search covers most legs; a harder one (long waits for a window) runs
 * SLICE_EXPANSIONS per frame while the thief holds crouched where it is, and is adopted when it finishes in time.
 * Until then, or when no leg schedule exists, a short hold schedule keeps the thief hidden and creeping closer.
 */
function replan(round: Round): void {
  const ap = round.autopilot;
  const { query, quiet, key, pedestal } = planQuery(round);
  const goalReady = pedestal ? quiet : undefined;
  const quick = planHeist({ ...query, goalReady, horizon: PLAN_HORIZON, maxExpansions: QUICK_EXPANSIONS });
  if (quick.reachedGoal) {
    ap.search = null;
    adopt(round, quick, query.start, round.frame, key);
    return;
  }
  if (!ap.search || ap.search.key !== key) {
    const holdFrames = Math.round(SLICE_HOLD_SECONDS / FIXED_DT);
    const run = searchHeist({ ...query, goalReady, holdUntil: SLICE_HOLD_SECONDS, horizon: PLAN_HORIZON, maxExpansions: GOAL_EXPANSIONS }, SLICE_EXPANSIONS);
    ap.search = { run, key, frame: round.frame, start: query.start, holdFrames };
    // Hold crouched in place for the search (the search itself checks the hold is hidden).
    adopt(round, { nodes: [{ x: query.start.x, z: query.start.z, t: SLICE_HOLD_SECONDS, wait: true, meter: query.meter, sinceSeen: query.sinceSeen }], reachedGoal: false, expansions: quick.expansions }, query.start, round.frame, key);
    ap.replanAt = Number.POSITIVE_INFINITY;
    return;
  }
  const hold = planHeist({ ...query, horizon: SURVIVE_SECONDS, maxExpansions: SURVIVE_EXPANSIONS, mode: "survive" });
  adopt(round, { ...hold, reachedGoal: false }, query.start, round.frame, key);
}

/** Advance a sliced leg search one slice; adopt it when it lands inside its hold window. */
function pumpSearch(round: Round): void {
  const ap = round.autopilot;
  const search = ap.search;
  if (!search) return;
  const step = search.run.next();
  if (!step.done) {
    if (round.frame - search.frame < search.holdFrames) return;
    // Out of hold time: the search's schedule would start late. Drop it and fall back to a hold schedule.
    ap.search = null;
    replanHold(round);
    return;
  }
  ap.search = null;
  const late = round.frame - search.frame >= search.holdFrames;
  const drifted = Math.hypot(round.thief.x - search.start.x, round.thief.z - search.start.z) > 0.05;
  if (step.value.reachedGoal && !late && !drifted && search.key === goalOf(round).key) adopt(round, step.value, search.start, search.frame, search.key);
  else replanHold(round);
}

function replanHold(round: Round): void {
  const { query, key } = planQuery(round);
  const hold = planHeist({ ...query, horizon: SURVIVE_SECONDS, maxExpansions: SURVIVE_EXPANSIONS, mode: "survive" });
  adopt(round, { ...hold, reachedGoal: false }, query.start, round.frame, key);
}

/** Where the plan expects the thief at plan time tau. */
function plannedAt(round: Round, tau: number): Vec2 | null {
  const plan = round.autopilot.plan;
  if (plan.length === 0) return { ...round.autopilot.planStart };
  let prev: { x: number; z: number; t: number } = { ...round.autopilot.planStart, t: 0 };
  for (const node of plan) {
    if (node.t >= tau) {
      if (node.t <= prev.t + 1e-9) return { x: node.x, z: node.z };
      const k = (tau - prev.t) / (node.t - prev.t);
      return { x: prev.x + (node.x - prev.x) * k, z: prev.z + (node.z - prev.z) * k };
    }
    prev = node;
  }
  return { x: prev.x, z: prev.z };
}

/**
 * Autopilot (game code, feeds the normal thief input path). Sneaks the whole heist (silent), so guards only ever
 * learn of the thief through the same vision rules a player faces.
 */
export function autopilotControls(round: Round): ThiefInput {
  const ap = round.autopilot;
  const thief = round.thief;
  const goal = goalOf(round);
  const still: ThiefInput = { moveX: 0, moveZ: 0, gait: "sneak", liftHeld: false };

  // A lift in progress finishes (releasing it would waste the noise already made).
  if (ap.lifting && goal.pedestal && thief.liftProgress > 0) return { ...still, liftHeld: true };
  ap.lifting = false;

  pumpSearch(round);
  const tauNow = (round.frame - ap.planFrame) * FIXED_DT;
  const expected = plannedAt(round, tauNow);
  const drift = expected ? Math.hypot(expected.x - thief.x, expected.z - thief.z) : 0;
  const atGoal = Math.hypot(thief.x - goal.target.x, thief.z - goal.target.z) <= goal.reach;
  const planDone = ap.plan.length === 0 || tauNow >= ap.plan[ap.plan.length - 1]!.t;
  if (ap.key !== goal.key || round.frame >= ap.replanAt || drift > 0.3 || (planDone && !(ap.reachedGoal && atGoal))) replan(round);

  const tau = (round.frame - ap.planFrame) * FIXED_DT;
  const lastNode = ap.plan[ap.plan.length - 1];
  if (ap.reachedGoal && lastNode && tau + FIXED_DT >= lastNode.t && atGoal) {
    if (goal.pedestal) {
      ap.lifting = true;
      return { ...still, liftHeld: true };
    }
    return steerTo(thief, goal.target) ?? still;
  }
  const aim = plannedAt(round, tau + FIXED_DT);
  if (!aim) return still;
  return steerTo(thief, aim) ?? still;
}

function steerTo(thief: ThiefPlayer, aim: Vec2): ThiefInput | null {
  const dx = aim.x - thief.x;
  const dz = aim.z - thief.z;
  const distance = Math.hypot(dx, dz);
  if (distance < GAIT_SPEED.sneak * FIXED_DT * 0.5) return null;
  return { moveX: dx / distance, moveZ: dz / distance, gait: "sneak", liftHeld: false };
}
