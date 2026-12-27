/**
 * Spray, foam and bubble particles for a particle fluid.
 *
 * Follows Ihmsen, Akinci, Akinci & Teschner 2012, "Unified Spray, Foam and Air Bubbles for Particle-Based Fluids"
 * (The Visual Computer 28). Written after `anomalyco/bloodshot` (MIT, Copyright (c) 2026 Anomaly),
 * `src/sim/fluid/whitewater.blood`; re-implemented here, not copied.
 *
 * A one-way secondary pass: it reads the fluid's positions and velocities and never changes them. Emission needs kinetic
 * energy plus trapped air (neighbours moving toward each other) or a wave crest (a convex surface moving outward).
 * All buffers are allocated at construction and every random number is a hash of the seed, the step and the particle.
 */

import type { PbfBounds } from "./PbfParticleFluids.js";
import { ParticleNeighborHash } from "./ParticleSurface.js";

/** Phase of a whitewater particle; the values stored in {@link WhitewaterSolver.kinds}. */
export const WHITEWATER_SPRAY = 0;
export const WHITEWATER_FOAM = 1;
export const WHITEWATER_BUBBLE = 2;

/** The fluid a {@link WhitewaterSolver} reads. `PbfFluidSolver` satisfies it. */
export interface WhitewaterSource {
  readonly positions: Float32Array;
  readonly velocities: Float32Array;
  readonly count: number;
  readonly smoothingRadius: number;
  /** When given, whitewater stays inside these bounds. */
  readonly bounds?: PbfBounds;
}

/** Options for {@link WhitewaterSolver}. */
export interface WhitewaterOptions {
  /** Pool size, an integer in `[1, 65536]` (default `4096`). The oldest particles make room for new ones. */
  readonly maxParticles?: number;
  /** Neighbour radius in world units (default: the source solver's). */
  readonly smoothingRadius?: number;
  /** Trapped-air potential mapped to 0 and to 1 (default `[5, 20]`). */
  readonly trappedAir?: readonly [number, number];
  /** Wave-crest potential mapped to 0 and to 1 (default `[2, 8]`). */
  readonly waveCrest?: readonly [number, number];
  /** Kinetic energy per kilogram mapped to 0 and to 1 (default `[0.5, 12.5]` J/kg, 1 to 5 m/s). */
  readonly kineticEnergy?: readonly [number, number];
  /** Emission rate multiplier (default `1`). */
  readonly emission?: number;
  /** Longest foam lifetime in seconds (default `3`); spray lives 2/3 and bubbles 5/6 as long. */
  readonly lifetimeSeconds?: number;
  /** Downward acceleration on spray, m/s^2 (default `9.81`). */
  readonly gravity?: number;
  /** Seed for every random choice (default `1`). */
  readonly seed?: number;
}

/** Result of one {@link WhitewaterSolver.step}. The solver returns the same object each step; copy it to keep it. */
export interface WhitewaterStepMetrics {
  readonly activeParticles: number;
  readonly emitted: number;
  readonly spray: number;
  readonly foam: number;
  readonly bubbles: number;
}

/** Particles emitted per second and fluid particle at full trapped air / wave crest and full kinetic energy. */
const TRAPPED_AIR_RATE = 40;
const WAVE_CREST_RATE = 60;
/** Most particles one fluid particle may emit in a step. */
const MAX_SPAWN_PER_PARTICLE = 64;
/** Fewer fluid neighbours than this is spray, more than `BUBBLE_NEIGHBORS` is a bubble. */
const SPRAY_NEIGHBORS = 6;
const BUBBLE_NEIGHBORS = 20;
/** A crest only counts while the fluid moves outward: velocity direction dot surface normal (Ihmsen et al. eq. 7). */
const CREST_MIN_COSINE = 0.6;
/** Below this ratio of summed to total neighbour weight a particle is inside the bulk and has no surface normal. */
const SURFACE_NORMAL_RATIO = 0.2;
const AIR_DRAG = 0.5;
/** Rate (1/s) at which a bubble takes on the fluid's velocity. */
const BUBBLE_DRAG = 10;
/** Upward bubble acceleration in units of gravity. */
const BUBBLE_BUOYANCY = 0.8;
/** Longest step, matching `PbfFluidSolver.step` so both advance by the same time. */
const MAX_STEP_SECONDS = 0.04;

function resolveRange(value: readonly [number, number] | undefined, fallback: readonly [number, number], name: string): readonly [number, number] {
  const range = value ?? fallback;
  if (!Number.isFinite(range[0]) || !Number.isFinite(range[1]) || range[0] < 0 || range[1] < range[0]) {
    throw new RangeError(`WhitewaterSolver: ${name} must be [min, max] with 0 <= min <= max.`);
  }
  return [range[0], range[1]];
}

function resolvePositive(value: number, name: string, allowZero: boolean): number {
  if (!Number.isFinite(value) || value < 0 || (!allowZero && value === 0)) {
    throw new RangeError(`WhitewaterSolver: ${name} must be finite and ${allowZero ? ">= 0" : "> 0"}.`);
  }
  return value;
}

/** Map `value` to 0..1 over `[min, max]`. */
function potential(value: number, range: readonly [number, number]): number {
  if (!(value > range[0])) return 0;
  return value >= range[1] ? 1 : (value - range[0]) / (range[1] - range[0]);
}

function mix(a: number, b: number): number {
  let x = (a ^ Math.imul(b, 0x9e3779b1)) | 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) | 0;
}

/** Uniform number in `[0, 1)` for one stream of a hashed key. */
function unit(key: number, stream: number): number {
  return (mix(key, stream + 1) >>> 0) / 4294967296;
}

/** Emits and advects whitewater for one fluid. Live particles are the first {@link WhitewaterSolver.count} entries. */
export class WhitewaterSolver {
  readonly maxParticles: number;
  readonly smoothingRadius: number;
  readonly positions: Float32Array;
  readonly velocities: Float32Array;
  /** `WHITEWATER_SPRAY`, `WHITEWATER_FOAM` or `WHITEWATER_BUBBLE` per particle. */
  readonly kinds: Uint8Array;
  /** Seconds left per particle. */
  readonly lifetimes: Float32Array;
  /** Lifetime each particle started with, for fading. */
  readonly initialLifetimes: Float32Array;

  private readonly trappedAir: readonly [number, number];
  private readonly waveCrest: readonly [number, number];
  private readonly kineticEnergy: readonly [number, number];
  private readonly emission: number;
  /** Longest lifetime by kind. */
  private readonly kindLifetimes: readonly [number, number, number];
  private readonly gravity: number;
  private readonly seed: number;
  private readonly hash: ParticleNeighborHash;
  /** Unit surface normals of the fluid particles; zero inside the bulk. */
  private readonly normals: Float32Array;
  private readonly spawnCounts: Uint8Array;
  private readonly fluidVelocity: [number, number, number] = [0, 0, 0];
  private readonly metrics = { activeParticles: 0, emitted: 0, spray: 0, foam: 0, bubbles: 0 };
  private activeCount = 0;
  private tick = 0;

  constructor(readonly source: WhitewaterSource, options: WhitewaterOptions = {}) {
    const maxParticles = options.maxParticles ?? 4096;
    if (!Number.isInteger(maxParticles) || maxParticles < 1 || maxParticles > 65536) {
      throw new RangeError(`WhitewaterSolver: maxParticles must be an integer in [1, 65536], got ${String(maxParticles)}.`);
    }
    const seed = options.seed ?? 1;
    if (!Number.isFinite(seed)) throw new RangeError("WhitewaterSolver: seed must be finite.");
    this.maxParticles = maxParticles;
    this.smoothingRadius = resolvePositive(options.smoothingRadius ?? source.smoothingRadius, "smoothingRadius", false);
    this.trappedAir = resolveRange(options.trappedAir, [5, 20], "trappedAir");
    this.waveCrest = resolveRange(options.waveCrest, [2, 8], "waveCrest");
    this.kineticEnergy = resolveRange(options.kineticEnergy, [0.5, 12.5], "kineticEnergy");
    this.emission = resolvePositive(options.emission ?? 1, "emission", true);
    const foamLifetime = resolvePositive(options.lifetimeSeconds ?? 3, "lifetimeSeconds", false);
    this.kindLifetimes = [(foamLifetime * 2) / 3, foamLifetime, (foamLifetime * 5) / 6];
    this.gravity = resolvePositive(options.gravity ?? 9.81, "gravity", true);
    this.seed = seed | 0;

    this.positions = new Float32Array(maxParticles * 3);
    this.velocities = new Float32Array(maxParticles * 3);
    this.kinds = new Uint8Array(maxParticles);
    this.lifetimes = new Float32Array(maxParticles);
    this.initialLifetimes = new Float32Array(maxParticles);
    const fluidCapacity = Math.max(1, Math.floor(source.positions.length / 3));
    this.hash = new ParticleNeighborHash(this.smoothingRadius, fluidCapacity);
    this.normals = new Float32Array(fluidCapacity * 3);
    this.spawnCounts = new Uint8Array(fluidCapacity);
  }

  /** Live whitewater particles. */
  get count(): number {
    return this.activeCount;
  }

  /** Remove every particle and restart the random sequence. */
  clear(): void {
    this.activeCount = 0;
    this.tick = 0;
  }

  /** Advance the live particles by `dt` seconds (at most 0.04) and emit new ones from the source's current state. */
  step(dt: number): WhitewaterStepMetrics {
    const metrics = this.metrics;
    metrics.emitted = 0;
    if (Number.isFinite(dt) && dt > 0) {
      const stepDt = Math.min(dt, MAX_STEP_SECONDS);
      const stepKey = mix(this.seed, this.tick);
      this.tick = (this.tick + 1) | 0;
      this.hash.build(this.source.positions, this.source.count);
      const wanted = Math.min(this.countSpawns(stepDt, stepKey), this.maxParticles);
      this.advect(stepDt);
      this.dropOldest(this.activeCount + wanted - this.maxParticles);
      const survivors = this.activeCount;
      if (wanted > 0) this.spawn(stepDt, stepKey, wanted);
      metrics.emitted = this.activeCount - survivors;
    }
    metrics.activeParticles = this.activeCount;
    metrics.spray = 0;
    metrics.foam = 0;
    metrics.bubbles = 0;
    for (let i = 0; i < this.activeCount; i++) {
      const kind = this.kinds[i]!;
      if (kind === WHITEWATER_SPRAY) metrics.spray++;
      else if (kind === WHITEWATER_FOAM) metrics.foam++;
      else metrics.bubbles++;
    }
    return metrics;
  }

  /** Fluid neighbours of a point; writes their weighted mean velocity to `fluidVelocity`. */
  private sampleFluid(x: number, y: number, z: number): number {
    const { positions, velocities } = this.source;
    const hash = this.hash, { head, next, cells } = hash;
    const h = this.smoothingRadius, invH = 1 / h, h2 = h * h;
    const bx = Math.floor(x * invH), by = Math.floor(y * invH), bz = Math.floor(z * invH);
    let vx = 0, vy = 0, vz = 0, wSum = 0, found = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const cx = bx + dx, cy = by + dy, cz = bz + dz;
      for (let j = head[hash.slot(cx, cy, cz)]!; j !== -1; j = next[j]!) {
        const o = j * 3;
        if (cells[o] !== cx || cells[o + 1] !== cy || cells[o + 2] !== cz) continue;
        const rx = x - positions[o]!, ry = y - positions[o + 1]!, rz = z - positions[o + 2]!;
        const d2 = rx * rx + ry * ry + rz * rz;
        if (d2 >= h2) continue;
        const u = 1 - Math.sqrt(d2) * invH;
        const w = u * u;
        vx += w * velocities[o]!; vy += w * velocities[o + 1]!; vz += w * velocities[o + 2]!;
        wSum += w;
        found++;
      }
    }
    const inv = wSum > 0 ? 1 / wSum : 0;
    this.fluidVelocity[0] = vx * inv;
    this.fluidVelocity[1] = vy * inv;
    this.fluidVelocity[2] = vz * inv;
    return found;
  }

  private classify(neighbors: number): number {
    return neighbors < SPRAY_NEIGHBORS ? WHITEWATER_SPRAY : neighbors > BUBBLE_NEIGHBORS ? WHITEWATER_BUBBLE : WHITEWATER_FOAM;
  }

  /** Surface normals from the direction in which neighbours are missing. */
  private computeNormals(): void {
    const { positions, count } = this.source;
    const hash = this.hash, { head, next, cells } = hash;
    const normals = this.normals, h = this.smoothingRadius, invH = 1 / h, h2 = h * h;
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      const px = positions[o]!, py = positions[o + 1]!, pz = positions[o + 2]!;
      const bx = cells[o]!, by = cells[o + 1]!, bz = cells[o + 2]!;
      let nx = 0, ny = 0, nz = 0, wSum = 0;
      for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const cx = bx + dx, cy = by + dy, cz = bz + dz;
        for (let j = head[hash.slot(cx, cy, cz)]!; j !== -1; j = next[j]!) {
          const oj = j * 3;
          if (j === i || cells[oj] !== cx || cells[oj + 1] !== cy || cells[oj + 2] !== cz) continue;
          const rx = px - positions[oj]!, ry = py - positions[oj + 1]!, rz = pz - positions[oj + 2]!;
          const d2 = rx * rx + ry * ry + rz * rz;
          if (d2 >= h2 || d2 < 1e-18) continue;
          const d = Math.sqrt(d2), w = 1 - d * invH, g = w / d;
          nx += rx * g; ny += ry * g; nz += rz * g;
          wSum += w;
        }
      }
      const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
      const inv = length > SURFACE_NORMAL_RATIO * wSum && length > 0 ? 1 / length : 0;
      normals[o] = nx * inv; normals[o + 1] = ny * inv; normals[o + 2] = nz * inv;
    }
  }

  /** Decide how many particles each fluid particle emits this step. Returns the total. */
  private countSpawns(dt: number, stepKey: number): number {
    const { positions, velocities, count } = this.source;
    const spawnCounts = this.spawnCounts;
    spawnCounts.fill(0);
    if (this.emission === 0) return 0;
    const hash = this.hash, { head, next, cells } = hash;
    const normals = this.normals, h = this.smoothingRadius, invH = 1 / h, h2 = h * h;
    let normalsReady = false;
    let total = 0;
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      const vx = velocities[o]!, vy = velocities[o + 1]!, vz = velocities[o + 2]!;
      const speed2 = vx * vx + vy * vy + vz * vz;
      const kinetic = potential(0.5 * speed2, this.kineticEnergy);
      if (kinetic === 0) continue;
      if (!normalsReady) {
        this.computeNormals();
        normalsReady = true;
      }
      const px = positions[o]!, py = positions[o + 1]!, pz = positions[o + 2]!;
      const nx = normals[o]!, ny = normals[o + 1]!, nz = normals[o + 2]!;
      // A zero normal (inside the bulk) fails this too.
      const cresting = vx * nx + vy * ny + vz * nz >= CREST_MIN_COSINE * Math.sqrt(speed2);
      const bx = cells[o]!, by = cells[o + 1]!, bz = cells[o + 2]!;
      let air = 0, curvature = 0;
      for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const cx = bx + dx, cy = by + dy, cz = bz + dz;
        for (let j = head[hash.slot(cx, cy, cz)]!; j !== -1; j = next[j]!) {
          const oj = j * 3;
          if (j === i || cells[oj] !== cx || cells[oj + 1] !== cy || cells[oj + 2] !== cz) continue;
          const rx = px - positions[oj]!, ry = py - positions[oj + 1]!, rz = pz - positions[oj + 2]!;
          const d2 = rx * rx + ry * ry + rz * rz;
          if (d2 >= h2 || d2 < 1e-18) continue;
          const d = Math.sqrt(d2), w = 1 - d * invH;
          const ux = vx - velocities[oj]!, uy = vy - velocities[oj + 1]!, uz = vz - velocities[oj + 2]!;
          // |v_ij| (1 - v_ij . x_ij): largest when the two approach each other, zero when they separate.
          air += (Math.sqrt(ux * ux + uy * uy + uz * uz) - (ux * rx + uy * ry + uz * rz) / d) * w;
          // Convex only: count neighbours behind the surface.
          if (cresting && rx * nx + ry * ny + rz * nz > 0) {
            const mx = normals[oj]!, my = normals[oj + 1]!, mz = normals[oj + 2]!;
            if (mx !== 0 || my !== 0 || mz !== 0) curvature += (1 - (nx * mx + ny * my + nz * mz)) * w;
          }
        }
      }
      const rate = kinetic * (TRAPPED_AIR_RATE * potential(air, this.trappedAir) + WAVE_CREST_RATE * potential(curvature, this.waveCrest)) * this.emission;
      if (rate === 0) continue;
      const expected = Math.min(rate * dt, MAX_SPAWN_PER_PARTICLE);
      const whole = Math.floor(expected);
      const spawned = whole + (unit(mix(stepKey, i), 0) < expected - whole ? 1 : 0);
      spawnCounts[i] = spawned;
      total += spawned;
    }
    return total;
  }

  /** Reclassify, move and age the live particles, compacting the pool in age order. */
  private advect(dt: number): void {
    const { positions, velocities, kinds, lifetimes, initialLifetimes, fluidVelocity } = this;
    const bubbleBlend = Math.exp(-BUBBLE_DRAG * dt);
    const bubbleRise = (BUBBLE_BUOYANCY * this.gravity) / BUBBLE_DRAG;
    let write = 0;
    for (let i = 0; i < this.activeCount; i++) {
      const o = i * 3;
      const x = positions[o]!, y = positions[o + 1]!, z = positions[o + 2]!;
      const kind = this.classify(this.sampleFluid(x, y, z));
      let life = lifetimes[i]!;
      // A bubble that reaches the surface becomes foam and lives no longer than foam does.
      if (kinds[i] === WHITEWATER_BUBBLE && kind === WHITEWATER_FOAM) life = Math.min(life, this.kindLifetimes[WHITEWATER_FOAM]);
      life -= dt;
      if (!(life > 0)) continue;
      let vx = velocities[o]!, vy = velocities[o + 1]!, vz = velocities[o + 2]!;
      if (kind === WHITEWATER_SPRAY) {
        vy -= this.gravity * dt;
        const drag = 1 / (1 + AIR_DRAG * (1 + 0.25 * Math.sqrt(vx * vx + vy * vy + vz * vz)) * dt);
        vx *= drag; vy *= drag; vz *= drag;
      } else if (kind === WHITEWATER_FOAM) {
        vx = fluidVelocity[0]; vy = fluidVelocity[1]; vz = fluidVelocity[2];
      } else {
        vx = fluidVelocity[0] + (vx - fluidVelocity[0]) * bubbleBlend;
        vy = fluidVelocity[1] + bubbleRise + (vy - fluidVelocity[1] - bubbleRise) * bubbleBlend;
        vz = fluidVelocity[2] + (vz - fluidVelocity[2]) * bubbleBlend;
      }
      if (this.place(write, x + vx * dt, y + vy * dt, z + vz * dt, vx, vy, vz)) {
        kinds[write] = kind;
        lifetimes[write] = life;
        initialLifetimes[write] = initialLifetimes[i]!;
        write++;
      }
    }
    this.activeCount = write;
  }

  /** Write one particle's motion state, held inside the source bounds. Returns false for a non-finite state. */
  private place(slot: number, x: number, y: number, z: number, vx: number, vy: number, vz: number): boolean {
    if (!Number.isFinite(x + y + z + vx + vy + vz)) return false;
    const o = slot * 3;
    const { positions, velocities } = this;
    positions[o] = x; positions[o + 1] = y; positions[o + 2] = z;
    velocities[o] = vx; velocities[o + 1] = vy; velocities[o + 2] = vz;
    const bounds = this.source.bounds;
    if (!bounds) return true;
    for (let a = 0; a < 3; a++) {
      const p = positions[o + a]!, min = bounds.min[a]!, max = bounds.max[a]!;
      if (p < min) { positions[o + a] = min; if (velocities[o + a]! < 0) velocities[o + a] = 0; }
      else if (p > max) { positions[o + a] = max; if (velocities[o + a]! > 0) velocities[o + a] = 0; }
    }
    return true;
  }

  /** The pool is in age order, so the oldest particles are the first ones. */
  private dropOldest(excess: number): void {
    if (excess <= 0) return;
    const count = this.activeCount;
    const drop = Math.min(excess, count);
    this.positions.copyWithin(0, drop * 3, count * 3);
    this.velocities.copyWithin(0, drop * 3, count * 3);
    this.kinds.copyWithin(0, drop, count);
    this.lifetimes.copyWithin(0, drop, count);
    this.initialLifetimes.copyWithin(0, drop, count);
    this.activeCount = count - drop;
  }

  /** Place new particles in the cylinder each emitting fluid particle sweeps during the step. */
  private spawn(dt: number, stepKey: number, wanted: number): void {
    const { positions, velocities, count } = this.source;
    const radius = this.smoothingRadius * 0.25;
    let left = wanted;
    for (let i = 0; i < count && left > 0; i++) {
      const spawned = Math.min(this.spawnCounts[i]!, left);
      if (spawned === 0) continue;
      const o = i * 3;
      const vx = velocities[o]!, vy = velocities[o + 1]!, vz = velocities[o + 2]!;
      const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
      const ax = vx / speed, ay = vy / speed, az = vz / speed;
      // Two unit vectors across the direction of travel: axis x Y (or axis x X when travelling vertically), then axis x e1.
      const vertical = Math.abs(ay) >= 0.9;
      let e1x = vertical ? 0 : -az, e1y = vertical ? az : 0, e1z = vertical ? -ay : ax;
      const inv = 1 / Math.sqrt(e1x * e1x + e1y * e1y + e1z * e1z);
      e1x *= inv; e1y *= inv; e1z *= inv;
      const e2x = ay * e1z - az * e1y, e2y = az * e1x - ax * e1z, e2z = ax * e1y - ay * e1x;
      const particleKey = mix(stepKey, i);
      for (let k = 0; k < spawned; k++) {
        const key = mix(particleKey, k + 1);
        const r = radius * Math.sqrt(unit(key, 0)), angle = 2 * Math.PI * unit(key, 1), along = speed * dt * unit(key, 2);
        const c = Math.cos(angle) * r, s = Math.sin(angle) * r;
        const ox = e1x * c + e2x * s, oy = e1y * c + e2y * s, oz = e1z * c + e2z * s;
        const x = positions[o]! + ox + ax * along, y = positions[o + 1]! + oy + ay * along, z = positions[o + 2]! + oz + az * along;
        const slot = this.activeCount;
        if (!this.place(slot, x, y, z, vx + ox, vy + oy, vz + oz)) continue;
        const kind = this.classify(this.sampleFluid(x, y, z));
        const life = this.kindLifetimes[kind]! * (0.5 + 0.5 * unit(key, 3));
        this.kinds[slot] = kind;
        this.lifetimes[slot] = life;
        this.initialLifetimes[slot] = life;
        this.activeCount++;
      }
      left -= spawned;
    }
  }
}
