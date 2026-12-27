// Dozer motion, input mapping and the scripted demo. Pure and deterministic for a given sequence of steps.
import { basin, bedAt, beds, distanceToBed, driveArea, obstacles, start, type Bed, type BedMaterial } from "./layout";

export interface DriveInput {
  /** Forward (+1) to reverse (-1). */
  readonly throttle: number;
  /** Turn left (+1) to right (-1). */
  readonly steer: number;
  /** Blade raised clear of the ground. */
  readonly bladeUp: boolean;
  readonly pour: boolean;
}

export interface DozerState {
  x: number;
  z: number;
  /** Radians about +Y; 0 faces +Z and a positive turn is to the left. */
  heading: number;
  speed: number;
  turnRate: number;
  /** Height of the track soles, negative inside a bed. */
  height: number;
  /** 0 lowered, 1 raised. */
  blade: number;
  /** 1 while a lowered blade is over a bed and cuts into it, 0 while it rides on the yard surface. */
  cut: number;
  /** Distance each track has run, for the moving links. */
  leftTrack: number;
  rightTrack: number;
}

export const DOZER = { maxSpeed: 1.15, reverseSpeed: 0.75, turnSpeed: 1.35, gauge: 0.52, radius: 0.5, bladeForward: 0.66 } as const;
export const idleInput: DriveInput = { throttle: 0, steer: 0, bladeUp: false, pour: false };

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const approach = (from: number, to: number, rate: number, dt: number): number => to + (from - to) * Math.exp(-rate * dt);

export function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export function createDozer(): DozerState {
  return { x: start.x, z: start.z, heading: start.heading, speed: 0, turnRate: 0, height: 0, blade: 1, cut: 0, leftTrack: 0, rightTrack: 0 };
}

export function stepDozer(state: DozerState, input: DriveInput, dt: number): void {
  const step = clamp(dt, 0, 0.05);
  if (step === 0) return;
  const bed = bedAt(state.x, state.z);
  const grip = bed?.grip ?? 1;
  const load = 1 - 0.18 * (bed ? 1 - state.blade : 0);
  const throttle = clamp(input.throttle, -1, 1);
  state.speed = approach(state.speed, throttle * (throttle < 0 ? DOZER.reverseSpeed : DOZER.maxSpeed) * grip * load, 4.5, step);
  state.turnRate = approach(state.turnRate, clamp(input.steer, -1, 1) * DOZER.turnSpeed * grip, 7, step);
  state.heading = wrapAngle(state.heading + state.turnRate * step);
  state.x += Math.sin(state.heading) * state.speed * step;
  state.z += Math.cos(state.heading) * state.speed * step;
  for (const obstacle of obstacles) {
    const dx = state.x - obstacle.x, dz = state.z - obstacle.z, distance = Math.hypot(dx, dz), reach = obstacle.radius + DOZER.radius;
    if (distance >= reach) continue;
    const k = distance > 1e-6 ? reach / distance : 0;
    state.x = obstacle.x + (k ? dx * k : -reach);
    state.z = obstacle.z + dz * k;
  }
  state.x = clamp(state.x, driveArea.minX, driveArea.maxX);
  state.z = clamp(state.z, driveArea.minZ, driveArea.maxZ);
  state.height = approach(state.height, -(bedAt(state.x, state.z)?.sink ?? 0), 6, step);
  state.blade = approach(state.blade, input.bladeUp ? 1 : 0, 6, step);
  const reach = DOZER.bladeForward + 0.05;
  state.cut = approach(state.cut, bedAt(state.x + Math.sin(state.heading) * reach, state.z + Math.cos(state.heading) * reach) ? 1 : 0, 12, step);
  state.leftTrack += (state.speed - state.turnRate * DOZER.gauge / 2) * step;
  state.rightTrack += (state.speed + state.turnRate * DOZER.gauge / 2) * step;
}

const KEYS: Readonly<Record<string, "forward" | "back" | "left" | "right" | "blade" | "pour" | "reset">> = {
  KeyW: "forward", ArrowUp: "forward", KeyS: "back", ArrowDown: "back", KeyA: "left", ArrowLeft: "left",
  KeyD: "right", ArrowRight: "right", KeyE: "blade", Space: "pour", KeyR: "reset"
};
export type KeyAction = (typeof KEYS)[string];
export function keyAction(code: string): KeyAction | undefined {
  return Object.hasOwn(KEYS, code) ? KEYS[code] : undefined;
}

export function keyboardInput(held: ReadonlySet<KeyAction>): Pick<DriveInput, "throttle" | "steer"> {
  return { throttle: Number(held.has("forward")) - Number(held.has("back")), steer: Number(held.has("left")) - Number(held.has("right")) };
}

/** Steer towards a point on the ground (mouse or finger held on the yard, and the demo). */
export function steerTowards(state: Pick<DozerState, "x" | "z" | "heading">, target: { readonly x: number; readonly z: number }, arrive = 0.25): Pick<DriveInput, "throttle" | "steer"> {
  const dx = target.x - state.x, dz = target.z - state.z, distance = Math.hypot(dx, dz);
  if (distance < arrive) return { throttle: 0, steer: 0 };
  const error = wrapAngle(Math.atan2(dx, dz) - state.heading);
  // Turn on the spot for a target behind, and drive once it is roughly ahead.
  return { throttle: clamp((Math.cos(error) - 0.35) / 0.5, 0, 1) * clamp(distance / 0.6, 0.35, 1), steer: clamp(error * 2.4, -1, 1) };
}

export interface DemoStop { readonly x: number; readonly z: number; readonly bladeUp: boolean; readonly pour: boolean; readonly hold?: number }

/** One lap: every bed with the blade down, then the basin. The pump also runs while the dozer crosses the mud. */
export const demoRoute: readonly DemoStop[] = [
  { x: -2.7, z: 1.4, bladeUp: false, pour: false },
  { x: -0.5, z: 1.55, bladeUp: false, pour: false },
  { x: 0.55, z: 1.35, bladeUp: true, pour: false },
  { x: 2.95, z: 1.35, bladeUp: false, pour: false },
  { x: 3.15, z: 0, bladeUp: true, pour: true },
  { x: 2.7, z: -1.3, bladeUp: false, pour: true },
  { x: 0.5, z: -1.45, bladeUp: false, pour: true },
  { x: -0.4, z: -1.4, bladeUp: true, pour: false },
  { x: -2.9, z: -1.4, bladeUp: false, pour: false },
  { x: -3.75, z: -0.2, bladeUp: true, pour: false },
  { x: 0, z: 0, bladeUp: true, pour: false },
  { x: 3, z: 0, bladeUp: true, pour: true, hold: 5 },
  { x: 0, z: 0, bladeUp: true, pour: false },
  { x: -3.75, z: 0.2, bladeUp: true, pour: false }
];

export interface Demo {
  /** Index of the stop being driven to. */
  readonly stop: number;
  readonly laps: number;
  readonly visited: ReadonlySet<BedMaterial>;
  readonly pouredSeconds: number;
  input(state: DozerState, dt: number): DriveInput;
}

export function createDemo(): Demo {
  const visited = new Set<BedMaterial>();
  let stop = 0, laps = 0, waited = 0, poured = 0;
  return {
    get stop() { return stop; },
    get laps() { return laps; },
    get visited() { return visited; },
    get pouredSeconds() { return poured; },
    input(state, dt) {
      const bed = bedAt(state.x, state.z);
      if (bed) visited.add(bed.id);
      const target = demoRoute[stop]!;
      const move = steerTowards(state, target);
      if (target.pour) poured += dt;
      if (move.throttle === 0 && move.steer === 0) {
        waited += dt;
        if (waited >= (target.hold ?? 0)) {
          waited = 0;
          stop = (stop + 1) % demoRoute.length;
          if (stop === 0) laps += 1;
        }
      }
      return { ...move, bladeUp: target.bladeUp, pour: target.pour };
    }
  };
}

/** Material keeps moving for a moment after the dozer leaves; after that a bed sleeps and costs nothing. */
export const SETTLE_SECONDS = 1.6;

/** Beds to simulate this frame, nearest first. `awake` holds the seconds each bed still has to settle. */
export function bedsToStep(state: Pick<DozerState, "x" | "z">, awake: Map<BedMaterial, number>, dt: number, limit: number): readonly Bed[] {
  const near = beds.map((bed) => ({ bed, distance: distanceToBed(bed, state.x, state.z) }));
  for (const { bed, distance } of near) if (distance < 0.75) awake.set(bed.id, SETTLE_SECONDS);
  const chosen = near.filter(({ bed }) => (awake.get(bed.id) ?? 0) > 0).sort((a, b) => a.distance - b.distance).slice(0, limit).map(({ bed }) => bed);
  // Only a bed that gets a step uses up its settling time, so a waiting bed still comes to rest later.
  for (const bed of chosen) awake.set(bed.id, awake.get(bed.id)! - dt);
  return chosen;
}

/** Whether the dozer is parked beside the pump, for the hint text. */
export function nearBasin(state: Pick<DozerState, "x" | "z">): boolean {
  return Math.hypot(state.x - basin.origin[0], state.z - basin.origin[2]) < 2.2;
}
