/**
 * Courier Rush shift simulation: van, traffic, colliders, dispatch and the
 * autoplay driver in one pure, deterministic step. No DOM, no renderer:
 * src/main.ts feeds it input and draws its state; the unit tests drive it
 * headlessly (tests/unit/retired17/courier-rush.test.ts).
 *
 * The autoplay driver feeds the same controls a player would (throttle,
 * brake, steer) and plays under the same collision rules: towers push the
 * van out, lamps and traffic cost strikes. It follows the street graph
 * (every dock is on one of the two main streets, which cross at the
 * origin), so it never cuts a corner through a tower block.
 */
import { createGameArcadeVehicle, type GameArcadeVehicleState } from "@aura3d/engine";
import {
  applyStrike,
  createDispatchState,
  DELIVERY_COUNT,
  DELIVERY_TIMERS_MS,
  stepDispatch,
  targetSite,
  type CourierEvent,
  type DispatchState
} from "./dispatch";
import {
  DOCK_POSTS,
  STREET_SEGMENTS,
  LAMP_COLLIDERS,
  SPAWN_POSE,
  TOWER_BOXES,
  TRAFFIC_LOOP,
  type PropCollider,
  type StreetSegment,
  type ZoneSite
} from "./zones";

/** Delivery-van tune: slower and heavier than a racer, strong brakes, heavy drag. */
export const VAN_TUNE = {
  maxSpeed: 13,
  acceleration: 7.2,
  brakeStrength: 20,
  reverseSpeed: 4.5,
  drag: 1.9,
  steerRate: 2.35
} as const;
export const HANDBRAKE_DECELERATION = 9;
/** Planar collision radius of the fitted van (half its 1.93 m width plus a margin). */
export const VAN_RADIUS = 1.02;
export const TRAFFIC_RADIUS = 0.95;

export interface ShiftControls {
  readonly throttle: number;
  readonly brake: number;
  readonly steer: number;
  readonly handbrake: boolean;
  readonly interact: boolean;
}

export interface TrafficCar {
  s: number;
  readonly speed: number;
  readonly dir: 1 | -1;
  x: number;
  z: number;
  heading: number;
  courtesyStopped: boolean;
}

export type ShiftEvent = CourierEvent | { readonly type: "bump"; readonly source: string };

export interface ShiftStepResult {
  readonly van: GameArcadeVehicleState;
  readonly controls: ShiftControls;
  readonly events: readonly ShiftEvent[];
}

interface LoopSegment {
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
  readonly length: number;
  readonly heading: number;
}

function buildLoopSegments(laneSign: 1 | -1): LoopSegment[] {
  const corners = TRAFFIC_LOOP.corners;
  const segments: LoopSegment[] = [];
  for (let i = 0; i < corners.length; i += 1) {
    const a = corners[i]!;
    const b = corners[(i + 1) % corners.length]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    // Right-hand lane per travel direction so opposing cars pass apart.
    const ox = (dz / length) * TRAFFIC_LOOP.laneOffset * laneSign;
    const oz = (-dx / length) * TRAFFIC_LOOP.laneOffset * laneSign;
    segments.push({ ax: a.x + ox, az: a.z + oz, bx: b.x + ox, bz: b.z + oz, length, heading: Math.atan2(dz, dx) });
  }
  return segments;
}
const LOOP_FWD = buildLoopSegments(1);
const LOOP_REV = buildLoopSegments(-1);
export const LOOP_LENGTH = LOOP_FWD.reduce((sum, seg) => sum + seg.length, 0);

export function loopPose(s: number, dir: 1 | -1): { x: number; z: number; heading: number } {
  const segments = dir === 1 ? LOOP_FWD : LOOP_REV;
  let d = ((s % LOOP_LENGTH) + LOOP_LENGTH) % LOOP_LENGTH;
  if (dir === -1) d = (LOOP_LENGTH - d) % LOOP_LENGTH;
  for (const seg of segments) {
    if (d <= seg.length) {
      const t = seg.length === 0 ? 0 : d / seg.length;
      return {
        x: seg.ax + (seg.bx - seg.ax) * t,
        z: seg.az + (seg.bz - seg.az) * t,
        heading: dir === 1 ? seg.heading : seg.heading + Math.PI
      };
    }
    d -= seg.length;
  }
  const first = segments[0]!;
  return { x: first.ax, z: first.az, heading: dir === 1 ? first.heading : first.heading + Math.PI };
}

const TRAFFIC_INITIAL: readonly { readonly s: number; readonly speed: number; readonly dir: 1 | -1 }[] = [
  { s: 0, speed: 5.4, dir: 1 },
  { s: LOOP_LENGTH * 0.12, speed: 5.6, dir: 1 },
  { s: LOOP_LENGTH * 0.45, speed: 6.2, dir: 1 },
  { s: LOOP_LENGTH * 0.2, speed: 5.8, dir: -1 },
  { s: LOOP_LENGTH * 0.62, speed: 6.0, dir: -1 },
  { s: LOOP_LENGTH * 0.7, speed: 6.5, dir: -1 }
];
export const TRAFFIC_COUNT = TRAFFIC_INITIAL.length;

function initialTraffic(): TrafficCar[] {
  return TRAFFIC_INITIAL.map((car) => ({ ...car, ...loopPose(car.s, car.dir), courtesyStopped: false }));
}

// --- autoplay driver --------------------------------------------------------

/** Lane offset from each main street's centreline the driver keeps (right-hand traffic). */
const LANE = 0.7;

/**
 * Streets the van can drive end to end. The east avenue (x = 15.3) is left
 * out: its south half runs through the x = 16.6 tower row, so no route
 * should send the van down it.
 */
const DRIVABLE = STREET_SEGMENTS.filter((segment) => segment.id !== "east-avenue");

function project(segment: StreetSegment, x: number, z: number): { x: number; z: number; t: number; d: number } {
  const dx = segment.bx - segment.ax;
  const dz = segment.bz - segment.az;
  const lengthSq = dx * dx + dz * dz;
  const t = Math.max(0, Math.min(1, ((x - segment.ax) * dx + (z - segment.az) * dz) / lengthSq));
  const px = segment.ax + dx * t;
  const pz = segment.az + dz * t;
  return { x: px, z: pz, t, d: Math.hypot(x - px, z - pz) };
}

/** Street crossings: each pair of drivable segments that meet (within their half-widths). */
const CROSSINGS: readonly { readonly x: number; readonly z: number; readonly a: number; readonly b: number }[] = (() => {
  const out: { x: number; z: number; a: number; b: number }[] = [];
  for (let i = 0; i < DRIVABLE.length; i += 1) {
    for (let j = i + 1; j < DRIVABLE.length; j += 1) {
      const p = DRIVABLE[i]!;
      const q = DRIVABLE[j]!;
      const pVertical = p.ax === p.bx;
      const qVertical = q.ax === q.bx;
      if (pVertical === qVertical) continue;
      const v = pVertical ? p : q;
      const h = pVertical ? q : p;
      const x = v.ax;
      const z = h.az;
      if (project(v, x, z).d < 1.5 && project(h, x, z).d < 1.5) out.push({ x, z, a: i, b: j });
    }
  }
  return out;
})();

const NS_MAIN = DRIVABLE.findIndex((segment) => segment.id === "main-street-ns");
const EW_MAIN = DRIVABLE.findIndex((segment) => segment.id === "main-street-ew");

/** The street a point is driving on; the main-street corridors (towers either side) win over a crossing side street. */
function nearestStreet(x: number, z: number): number {
  if (x > -2.5 && x < 5.5 && Math.abs(z) > 6) return NS_MAIN;
  if (z > -5.5 && z < 4.6 && Math.abs(x) > 3) return EW_MAIN;
  let best = 0;
  let bestD = Infinity;
  DRIVABLE.forEach((segment, index) => {
    const d = project(segment, x, z).d;
    if (d < bestD) {
      bestD = d;
      best = index;
    }
  });
  return best;
}

/**
 * The street-graph route from the van to a dock: the shortest chain of
 * crossings (Dijkstra over street crossings) from the street the van is on
 * to the dock's street, then the dock itself.
 */
export function planRoute(van: { x: number; z: number }, site: ZoneSite): readonly { x: number; z: number }[] {
  const from = nearestStreet(van.x, van.z);
  const to = site.road === "ns" ? NS_MAIN : EW_MAIN;
  const target = { x: site.x, z: site.z };
  if (from === to) return [target];
  // Nodes: 0 = van, 1..n = crossings, n+1 = dock.
  const nodes = [{ x: van.x, z: van.z, streets: [from] }, ...CROSSINGS.map((c) => ({ x: c.x, z: c.z, streets: [c.a, c.b] })), { x: site.x, z: site.z, streets: [to] }];
  const dist = nodes.map(() => Infinity);
  const prev = nodes.map(() => -1);
  const done = nodes.map(() => false);
  dist[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < nodes.length; i += 1) if (!done[i] && dist[i]! < Infinity && (u < 0 || dist[i]! < dist[u]!)) u = i;
    if (u < 0 || u === nodes.length - 1) break;
    done[u] = true;
    for (let v = 0; v < nodes.length; v += 1) {
      if (done[v] || !nodes[u]!.streets.some((street) => nodes[v]!.streets.includes(street))) continue;
      const w = Math.hypot(nodes[u]!.x - nodes[v]!.x, nodes[u]!.z - nodes[v]!.z);
      if (dist[u]! + w < dist[v]!) {
        dist[v] = dist[u]! + w;
        prev[v] = u;
      }
    }
  }
  const chain: { x: number; z: number }[] = [];
  for (let at = prev[nodes.length - 1]!; at > 0; at = prev[at]!) chain.unshift({ x: nodes[at]!.x, z: nodes[at]!.z });
  return [...chain, target];
}

export interface AutopilotState {
  waypoint: number;
  siteId: string | null;
  phaseKey: string;
  /** The current leg's waypoints, planned once per leg (and again after a wedge). */
  route: readonly { x: number; z: number }[];
  /** Seconds left backing straight out of a wedge (0 = driving forward). */
  reverseLeft: number;
  /** Seconds spent yielding to traffic in a row (capped so two waiting cars never deadlock). */
  yieldFor: number;
  /** Seconds the van has pushed throttle without moving (wedged on a tower corner). */
  stuckFor: number;
}

export function createAutopilotState(): AutopilotState {
  return { waypoint: 0, siteId: null, phaseKey: "", route: [], reverseLeft: 0, yieldFor: 0, stuckFor: 0 };
}

/**
 * Controls that steer the van along `planRoute` with a corner speed limit.
 * A target behind the van (a new leg after a drop) is taken as a slow
 * U-turn; a van wedged on a corner backs straight out and tries again.
 */
/**
 * True when a traffic car comes within `clearance` of the van over the next
 * `horizon` seconds, both moving straight at their current speeds (a
 * courtesy-stopped car counts as parked). A good courier yields at the
 * crossings instead of trading strikes.
 */
export function trafficConflict(
  van: { x: number; z: number; heading: number; speed: number },
  traffic: readonly TrafficCar[],
  horizon = 1.2,
  clearance = VAN_RADIUS + TRAFFIC_RADIUS + 0.9
): boolean {
  const vx = Math.cos(van.heading) * van.speed;
  const vz = Math.sin(van.heading) * van.speed;
  for (const car of traffic) {
    const carSpeed = car.courtesyStopped ? 0 : car.speed;
    const cx = Math.cos(car.heading) * carSpeed;
    const cz = Math.sin(car.heading) * carSpeed;
    for (let t = 0; t <= horizon; t += 0.1) {
      if (Math.hypot(car.x + cx * t - (van.x + vx * t), car.z + cz * t - (van.z + vz * t)) < clearance) return true;
    }
  }
  return false;
}

/** Distance from a point to the nearest tower footprint (0 inside one). */
export function towerClearance(x: number, z: number): number {
  let best = Infinity;
  for (const box of TOWER_BOXES) {
    const dx = Math.max(box.minX - x, 0, x - box.maxX);
    const dz = Math.max(box.minZ - z, 0, z - box.maxZ);
    best = Math.min(best, Math.hypot(dx, dz));
  }
  return best;
}

export function autopilotControls(
  van: GameArcadeVehicleState,
  dispatch: DispatchState,
  ap: AutopilotState,
  dt = 1 / 60,
  traffic: readonly TrafficCar[] = []
): ShiftControls {
  const site = targetSite(dispatch);
  const idle: ShiftControls = { throttle: 0, brake: van.speed > 0.2 ? 1 : 0, steer: 0, handbrake: false, interact: false };
  if (!site) return idle;
  const key = `${dispatch.deliveryIndex}:${dispatch.phase}`;
  if (ap.phaseKey !== key) {
    ap.phaseKey = key;
    ap.waypoint = 0;
    ap.siteId = site.id;
    ap.route = planRoute({ x: van.x, z: van.z }, site);
  }
  const route = ap.route.length > 0 ? ap.route : [{ x: site.x, z: site.z }];
  const index = Math.min(ap.waypoint, route.length - 1);
  const wp = route[index]!;
  const last = index === route.length - 1;
  const dist = Math.hypot(wp.x - van.x, wp.z - van.z);
  if (!last && dist < 2.4) ap.waypoint += 1;

  // Follow the right-hand lane of the street toward the waypoint: snap the
  // leg to the street axis, project the van onto the lane line and aim a
  // look-ahead point along it, so the van tracks the lane instead of
  // cutting a diagonal into a tower corner.
  const legX = wp.x - van.x;
  const legZ = wp.z - van.z;
  const alongX = Math.abs(legX) >= Math.abs(legZ);
  const dirX = alongX ? Math.sign(legX) || 1 : 0;
  const dirZ = alongX ? 0 : Math.sign(legZ) || 1;
  // Right-hand lane: the lane sits to the right of the direction of travel.
  const laneOffX = dirZ * -LANE * -1;
  const laneOffZ = dirX * LANE * -1;
  const lineX = alongX ? van.x : wp.x + laneOffX;
  const lineZ = alongX ? wp.z + laneOffZ : van.z;
  const remaining = alongX ? Math.abs(legX) : Math.abs(legZ);
  const ahead = Math.min(6, remaining);
  const aimX = last && dist < 6 ? wp.x : lineX + dirX * ahead;
  const aimZ = last && dist < 6 ? wp.z : lineZ + dirZ * ahead;
  const desired = Math.atan2(aimZ - van.z, aimX - van.x);
  let delta = desired - van.heading;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  const turnSign = delta >= 0 ? 1 : -1;

  // Yield: hold while a car would cross the van's path, for at most 2.5 s
  // in a row, then go (traffic courtesy-stops for a van ahead). The arcade
  // van's brake input reverses it once stopped, so hold means braking only
  // while still rolling forward.
  const probe = { x: van.x, z: van.z, heading: van.heading, speed: ap.reverseLeft > 0 ? -2 : Math.max(Math.abs(van.speed), 3) * Math.sign(van.speed || 1) };
  if (ap.yieldFor < 2.5 && trafficConflict(probe, traffic)) {
    ap.yieldFor += dt;
    return { throttle: 0, brake: van.speed > 0.2 ? 1 : 0, steer: 0, handbrake: false, interact: false };
  }
  if (!trafficConflict(probe, traffic)) ap.yieldFor = 0;

  // Wedged against a tower corner (throttle on, no speed): back straight out.
  if (ap.reverseLeft <= 0 && Math.abs(van.speed) < 0.3 && dist > 3) ap.stuckFor += dt;
  else ap.stuckFor = 0;
  if (ap.stuckFor > 0.6) {
    ap.stuckFor = 0;
    ap.reverseLeft = 0.9;
    ap.route = planRoute({ x: van.x, z: van.z }, site);
    ap.waypoint = 0;
  }

  // Backing out of a wedge: straight back, gently.
  if (ap.reverseLeft > 0) {
    ap.reverseLeft = Math.max(0, ap.reverseLeft - dt);
    return { throttle: 0, brake: 0.55, steer: 0, handbrake: false, interact: false };
  }

  // A target behind the van (a new leg after a drop): a slow U-turn. At
  // 1 m/s the arcade van's turning circle is about 2.4 m across (heading
  // rate 2.35 x (0.28 + v / 13) rad/s), well inside the 7.9 m the
  // main-street corridors leave even with the van's 1 m radius; turn
  // toward the side with more room.
  if (Math.abs(delta) > 1.5 && dist > 3) {
    const r = 2.2;
    const leftX = van.x - Math.sin(van.heading) * r;
    const leftZ = van.z + Math.cos(van.heading) * r;
    const rightX = van.x + Math.sin(van.heading) * r;
    const rightZ = van.z - Math.cos(van.heading) * r;
    const sign = towerClearance(leftX, leftZ) >= towerClearance(rightX, rightZ) ? 1 : -1;
    return { throttle: van.speed < 1 ? 1 : 0, brake: van.speed > 1.5 ? 1 : 0, steer: sign, handbrake: false, interact: false };
  }
  const steer = Math.max(-1, Math.min(1, delta * 2.2));

  // Corner speed: slow for a sharp heading change or the dock stop.
  const turnLimit = Math.abs(delta) > 1.2 ? 3.5 : Math.abs(delta) > 0.5 ? 6.5 : VAN_TUNE.maxSpeed;
  const approachLimit = last ? Math.max(4.5, dist * 0.9) : !last && dist < 7 ? 7.5 : VAN_TUNE.maxSpeed;
  const limit = Math.min(turnLimit, approachLimit);
  const speed = van.speed;
  const throttle = speed < limit ? 1 : 0;
  const brake = speed > limit + 1.2 ? 0.6 : 0; // only ever while rolling forward faster than the limit
  return { throttle, brake, steer, handbrake: false, interact: false };
}

// --- the shift --------------------------------------------------------------

export interface ShiftSimOptions {
  /** Timer scale for QA openings: the dispatch clock runs 1/timerScale as fast. */
  readonly timerScale?: number;
}

export function createShiftSim(options: ShiftSimOptions = {}) {
  const timerScale = options.timerScale ?? 1;
  const vehicle = createGameArcadeVehicle({ ...VAN_TUNE });
  let dispatch: DispatchState = createDispatchState();
  let traffic: TrafficCar[] = initialTraffic();
  let spawn: { x: number; z: number; heading: number } = { ...SPAWN_POSE };
  const autopilot = createAutopilotState();
  let lastControls: ShiftControls = { throttle: 0, brake: 0, steer: 0, handbrake: false, interact: false };

  vehicle.reset({ ...spawn, speed: 0, drift: 0 });

  function resetTo(pose: { x: number; z: number; heading: number }, state: DispatchState): void {
    dispatch = state;
    spawn = { ...pose };
    traffic = initialTraffic();
    autopilot.phaseKey = "";
    autopilot.route = [];
    autopilot.waypoint = 0;
    autopilot.reverseLeft = 0;
    autopilot.yieldFor = 0;
    autopilot.stuckFor = 0;
    vehicle.reset({ ...pose, speed: 0, drift: 0 });
  }

  function pushOutOfTowers(van: GameArcadeVehicleState): GameArcadeVehicleState {
    let out = van;
    for (const box of TOWER_BOXES) {
      if (out.x <= box.minX - VAN_RADIUS || out.x >= box.maxX + VAN_RADIUS ||
          out.z <= box.minZ - VAN_RADIUS || out.z >= box.maxZ + VAN_RADIUS) continue;
      const exits = [
        { x: box.minX - VAN_RADIUS, z: out.z, d: out.x - (box.minX - VAN_RADIUS) },
        { x: box.maxX + VAN_RADIUS, z: out.z, d: box.maxX + VAN_RADIUS - out.x },
        { x: out.x, z: box.minZ - VAN_RADIUS, d: out.z - (box.minZ - VAN_RADIUS) },
        { x: out.x, z: box.maxZ + VAN_RADIUS, d: box.maxZ + VAN_RADIUS - out.z }
      ].sort((a, b) => a.d - b.d);
      out = vehicle.constrain({ x: exits[0]!.x, z: exits[0]!.z, speedMultiplier: 0.35 });
    }
    return out;
  }

  function pushOut(van: GameArcadeVehicleState, hit: PropCollider, speedMultiplier: number): GameArcadeVehicleState {
    const dx = van.x - hit.x;
    const dz = van.z - hit.z;
    const dist = Math.hypot(dx, dz) || 0.0001;
    const target = VAN_RADIUS + hit.radius + 0.02;
    return vehicle.constrain({ x: hit.x + (dx / dist) * target, z: hit.z + (dz / dist) * target, speedMultiplier });
  }

  function stepTraffic(dt: number, van: GameArcadeVehicleState): void {
    for (const car of traffic) {
      const dx = van.x - car.x;
      const dz = van.z - car.z;
      const forward = dx * Math.cos(car.heading) + dz * Math.sin(car.heading);
      const lateral = -dx * Math.sin(car.heading) + dz * Math.cos(car.heading);
      // Courtesy stop only for a van in the car's own path (not one waiting
      // at the curb beside it, which would otherwise deadlock both).
      car.courtesyStopped = forward > 0.6 && forward < 5.2 && Math.abs(lateral) < VAN_RADIUS + TRAFFIC_RADIUS;
      if (car.courtesyStopped) continue;
      car.s += car.speed * dt;
      Object.assign(car, loopPose(car.s, car.dir));
    }
  }

  /** Advance one fixed step with the player's controls, or the autoplay driver's when `autoplay` is set and the player is idle. */
  function step(dt: number, player: ShiftControls, autoplay: boolean): ShiftStepResult {
    const events: ShiftEvent[] = [];
    const terminal = dispatch.phase === "shiftClear" || dispatch.phase === "shiftOver";
    const playerActive = player.throttle > 0 || player.brake > 0 || Math.abs(player.steer) > 0.05 || player.handbrake;
    const controls: ShiftControls = terminal
      ? { throttle: 0, brake: 1, steer: 0, handbrake: false, interact: false }
      : autoplay && !playerActive
        ? autopilotControls(vehicle.snapshot(), dispatch, autopilot, dt, traffic)
        : player;
    lastControls = controls;

    let van = vehicle.step(dt, { throttle: controls.throttle, brake: controls.brake, steer: controls.steer, drifting: controls.handbrake });
    if (controls.handbrake) {
      van = vehicle.constrain({ speedMultiplier: Math.max(0, 1 - (HANDBRAKE_DECELERATION * dt) / VAN_TUNE.maxSpeed) });
    }
    van = pushOutOfTowers(van);
    for (const post of DOCK_POSTS) {
      if (Math.hypot(van.x - post.x, van.z - post.z) < VAN_RADIUS + post.radius) {
        van = pushOut(van, post, 0.5);
        events.push({ type: "bump", source: post.id });
      }
    }
    stepTraffic(dt, van);

    // Strikes: lamp poles and moving traffic, one contact per step; the
    // dispatch cooldown absorbs a scrape train.
    if (!terminal) {
      const hit = firstStrikeHit(van.x, van.z);
      if (hit) {
        van = pushOut(van, hit, 0.35);
        const result = applyStrike(dispatch, hit.id);
        dispatch = result.state;
        events.push(...result.events);
      }
    }

    const stepped = stepDispatch(dispatch, (dt * 1000) / timerScale, { vanX: van.x, vanZ: van.z, interactPressed: controls.interact });
    dispatch = stepped.state;
    events.push(...stepped.events);
    return { van, controls, events };
  }

  function firstStrikeHit(x: number, z: number): PropCollider | null {
    for (const lamp of LAMP_COLLIDERS) {
      if (Math.hypot(x - lamp.x, z - lamp.z) < VAN_RADIUS + lamp.radius) return lamp;
    }
    for (let i = 0; i < traffic.length; i += 1) {
      const car = traffic[i]!;
      if (Math.hypot(x - car.x, z - car.z) < VAN_RADIUS + TRAFFIC_RADIUS) {
        return { id: `traffic-car-${i + 1}`, x: car.x, z: car.z, radius: TRAFFIC_RADIUS };
      }
    }
    return null;
  }

  return {
    step,
    reset(): void {
      resetTo(SPAWN_POSE, createDispatchState());
    },
    /** Deterministic QA openings; see main.ts `applyScenario`. */
    scenario(id: string | null): void {
      const base = createDispatchState();
      if (id === "03-mid" || id === "carrying") {
        resetTo({ x: 0.7, z: -10, heading: -Math.PI / 2 }, { ...base, phase: "carrying" });
      } else if (id === "04-action") {
        resetTo({ x: -12, z: -0.7, heading: Math.PI }, {
          ...base, phase: "carrying", deliveryIndex: 1, deliveriesCompleted: 1, score: 150, combo: 1.2, timerMs: DELIVERY_TIMERS_MS[1]!
        });
      } else if (id === "final-delivery") {
        resetTo({ x: -12, z: -0.7, heading: Math.PI }, {
          ...base, phase: "carrying", deliveryIndex: DELIVERY_COUNT - 1, deliveriesCompleted: DELIVERY_COUNT - 1, timerMs: DELIVERY_TIMERS_MS[DELIVERY_COUNT - 1]!
        });
      } else if (id === "low-time") {
        resetTo(SPAWN_POSE, { ...base, timerMs: 2500 });
      } else {
        resetTo(SPAWN_POSE, base);
      }
    },
    /** Teleport the van (debug hook) without touching the shift. */
    placeVan(x: number, z: number, heading: number): void {
      vehicle.reset({ x, z, heading, speed: 0, drift: 0 });
    },
    get dispatch(): DispatchState {
      return dispatch;
    },
    get van(): GameArcadeVehicleState {
      return vehicle.snapshot();
    },
    get traffic(): readonly TrafficCar[] {
      return traffic;
    },
    get spawn(): { readonly x: number; readonly z: number; readonly heading: number } {
      return spawn;
    },
    get lastControls(): ShiftControls {
      return lastControls;
    },
    get timerScale(): number {
      return timerScale;
    }
  };
}

export type ShiftSim = ReturnType<typeof createShiftSim>;
