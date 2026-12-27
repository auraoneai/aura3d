// The pour: a falling jet drawn as one thin mesh, and the splash it makes in the simulated tank water. No engine imports.
import { basin } from "./layout";

/** The part of the fluid solver this file uses; its position and velocity arrays are public. */
export interface TankSolver {
  readonly positions: Float32Array;
  readonly velocities: Float32Array;
  readonly count: number;
  readonly smoothingRadius: number;
  applyImpulse(center: readonly [number, number, number], radius: number, impulse: readonly [number, number, number]): void;
}

const GRAVITY = 9.81;
/** Speed and radius of the jet at the spout, and how many tank particles a second its water carries. */
const JET = { down: 1.25, along: 0.3, radius: 0.046, rate: 34 } as const;
const RINGS = 56;
const SIDES = 10;

/** Height of the drawn liquid above its topmost particle centres, in solver smoothing radii. */
const SURFACE_LIFT = 0.2;

/**
 * Water in the air falls freely, so the jet is computed instead of simulated: a column that speeds up and therefore thins,
 * with a ripple that grows until it pinches the lower part into drops. Its water returns to the solver where it lands, so
 * the tank keeps its volume and everything below the surface is simulated.
 */
export class PourStream {
  readonly positions = new Float32Array(RINGS * (SIDES + 1) * 3);
  readonly normals = new Float32Array(RINGS * (SIDES + 1) * 3);
  readonly uvs = new Float32Array(RINGS * (SIDES + 1) * 2);
  readonly indices = new Uint32Array((RINGS - 1) * SIDES * 6);
  /** Height of the water where the jet lands. */
  level = 0.3;
  private time = 0;
  private due = 0;
  private landings = 0;
  /** Times during which water left the spout; the last one is open while the pump runs. */
  private readonly flows: { from: number; to: number }[] = [];

  constructor(private readonly solver: TankSolver) {
    let at = 0;
    for (let r = 0; r < RINGS; r++) for (let s = 0; s <= SIDES; s++) {
      const v = r * (SIDES + 1) + s;
      this.uvs[v * 2] = s / SIDES;
      this.uvs[v * 2 + 1] = r / (RINGS - 1);
      if (r + 1 < RINGS && s < SIDES) {
        this.indices.set([v, v + 1, v + SIDES + 1, v + 1, v + SIDES + 2, v + SIDES + 1], at);
        at += 6;
      }
    }
    this.draw();
  }

  /** Seconds the water takes from the spout to the surface. */
  get fall(): number {
    const drop = Math.max(0.05, basin.spout[1] - this.level);
    return (Math.sqrt(JET.down * JET.down + 2 * GRAVITY * drop) - JET.down) / GRAVITY;
  }

  /** Whether any water is in the air. */
  get falling(): boolean { return this.flows.length > 0; }

  private flowed(time: number): boolean {
    return this.flows.some(({ from, to }) => time >= from && time <= to);
  }

  /** Move the jet on by one display frame and rebuild its mesh. Returns whether the mesh changed. */
  advance(dt: number, pouring: boolean): boolean {
    const before = this.falling;
    this.time += dt;
    const last = this.flows.at(-1);
    if (pouring) {
      if (last?.to === Infinity) { /* still open */ } else this.flows.push({ from: this.time, to: Infinity });
    } else if (last?.to === Infinity) last.to = this.time;
    while (this.flows.length > 0 && this.flows[0]!.to < this.time - this.fall - 0.05) this.flows.shift();
    if (!before && !this.falling) return false;
    this.draw();
    return true;
  }

  /**
   * Give the water that lands during one solver step back to the tank: the deepest particles from its far end arrive at
   * the foot of the jet at the jet's speed, and the surface around them is thrown up. Returns how many arrived.
   */
  land(dt: number): number {
    this.measure();
    if (!this.flowed(this.time - this.fall)) { this.due = 0; return 0; }
    this.due = Math.min(this.due + JET.rate * dt, 3);
    const { solver } = this, fall = this.fall, x = basin.spout[0] + JET.along * fall, z = basin.spout[2];
    let arrived = 0;
    while (this.due >= 1) {
      this.due -= 1;
      const { positions, velocities, count } = solver;
      let intake = -1;
      for (let i = 0; i < count; i++) if (positions[i * 3]! > 0.25 && (intake < 0 || positions[i * 3 + 1]! < positions[intake * 3 + 1]!)) intake = i;
      if (intake < 0) break;
      const o = intake * 3, turn = ++this.landings * 2.39996;
      positions[o] = x + Math.cos(turn) * 0.02;
      positions[o + 1] = this.level + 0.02;
      positions[o + 2] = z + Math.sin(turn) * 0.02;
      velocities[o] = JET.along;
      velocities[o + 1] = -(JET.down + GRAVITY * fall) * 0.7;
      velocities[o + 2] = 0;
      // The crown: water beside the jet jumps, one side after another.
      const reach = solver.smoothingRadius * 0.95;
      solver.applyImpulse([x + Math.cos(turn) * reach, this.level, z + Math.sin(turn) * reach], solver.smoothingRadius, [Math.cos(turn) * 0.5, 1.7, Math.sin(turn) * 0.5]);
      arrived += 1;
    }
    return arrived;
  }

  /** Ease `level` towards the calm water around the foot of the jet. */
  private measure(): void {
    const { positions, count, smoothingRadius } = this.solver, tops: number[] = [];
    for (let i = 0; i < count; i++) if (Math.abs(positions[i * 3]! - basin.spout[0]) < 0.45) tops.push(positions[i * 3 + 1]!);
    if (tops.length < 8) return;
    tops.sort((a, b) => a - b);
    const level = tops[Math.floor(tops.length * 0.85)]! + smoothingRadius * SURFACE_LIFT;
    this.level += (Math.min(basin.rim, level) - this.level) * 0.15;
  }

  private draw(): void {
    const fall = this.fall * 1.03, [sx, sy, sz] = basin.spout;
    for (let r = 0; r < RINGS; r++) {
      // Rings sit closer together near the spout in time, which spaces them evenly along the fall.
      const age = fall * Math.sqrt(r / (RINGS - 1)) * (0.4 + 0.6 * (r / (RINGS - 1)) ** 0.5), born = this.time - age;
      const speed = JET.down + GRAVITY * age, grown = age / fall;
      // The ripple travels with the water that carries it, so it is a function of when that water left the spout.
      const ripple = Math.sin(born * 104) * 0.7 + Math.sin(born * 61 + 1.3) * 0.3;
      const radius = this.flowed(born) ? JET.radius * Math.sqrt(JET.down / speed) * Math.max(0, 1 + 1.75 * grown ** 4 * ripple) : 0;
      const sway = 0.012 * grown * grown, x = sx + JET.along * age + sway * Math.sin(born * 17), z = sz + sway * Math.sin(born * 23 + 2);
      const y = sy - JET.down * age - 0.5 * GRAVITY * age * age;
      for (let s = 0; s <= SIDES; s++) {
        const o = (r * (SIDES + 1) + s) * 3, a = (s / SIDES) * Math.PI * 2, c = Math.cos(a), d = Math.sin(a);
        this.positions[o] = x + c * radius;
        this.positions[o + 1] = y;
        this.positions[o + 2] = z + d * radius;
        this.normals[o] = c;
        this.normals[o + 1] = 0;
        this.normals[o + 2] = d;
      }
    }
  }
}

/** The part of the whitewater solver that is drawn as foam. */
export interface FoamSource {
  readonly count: number;
  readonly positions: Float32Array;
  readonly kinds: Uint8Array;
  readonly lifetimes: Float32Array;
  readonly initialLifetimes: Float32Array;
}

/**
 * Foam patches as instance matrices. The water hides whitewater that is below its surface, so foam and bubbles are drawn
 * where they would come up; spray keeps the engine's own points. Returns how many were written.
 */
export function writeFoam(foam: FoamSource, water: Pick<TankSolver, "positions" | "count" | "smoothingRadius">, matrices: Float32Array, capacity: number): number {
  const { positions, count, smoothingRadius } = water, reach2 = (smoothingRadius * 0.75) ** 2;
  let written = 0;
  // Newest last: when there are too many, the oldest are left out.
  for (let i = Math.max(0, foam.count - capacity); i < foam.count && written < capacity; i++) {
    if (foam.kinds[i] === 0) continue;
    const x = foam.positions[i * 3]!, z = foam.positions[i * 3 + 2]!;
    let top = -1;
    for (let p = 0; p < count; p++) {
      const dx = positions[p * 3]! - x, dz = positions[p * 3 + 2]! - z, y = positions[p * 3 + 1]!;
      if (y > top && dx * dx + dz * dz < reach2) top = y;
    }
    if (top < 0) continue;
    const born = foam.initialLifetimes[i]!, dice = (born * 977.13) % 1;
    const size = (0.03 + 0.045 * dice) * Math.min(1, foam.lifetimes[i]! / (0.35 * born));
    const turn = dice * 40, c = Math.cos(turn) * size, s = Math.sin(turn) * size;
    matrices.set([c, 0, -s, 0, 0, size * 0.6, 0, 0, s * 0.75, 0, c * 0.75, 0, x, top + smoothingRadius * SURFACE_LIFT, z, 1], written * 16);
    written += 1;
  }
  return written;
}
