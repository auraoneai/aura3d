// Ambient water life for Deep Recovery: marine snow, bioluminescent plankton, thruster wash and the diver's breath.
// Pure (no app, no DOM) and stepped with the dive's fixed step, so every motion here is driven by world and sim state:
//   - marine snow is fixed in the water and sinks on a slow current; the sub flies through it, so it streams past at the
//     sub's real speed (parallax) and flecks inside the searchlight cone light up warm;
//   - plankton motes pulse on their own slow cycle and flare when the live sonar wave front sweeps over them;
//   - thruster bubbles are emitted at a rate set by the commanded thrust and the hull speed, the diver exhales on a
//     breathing cycle, and both rise and wobble in the water.
// Presentation only: none of it feeds back into the sim (PRD §4.2.7). Seeded with GameRng (no Math.random). Reduced motion slows drift, pulse and emission and dims the field; it never removes it.
import { GameRng } from "@aura3d/engine/game";

export const SNOW_COUNT = 240;
export const MOTE_COUNT = 30;
export const BUBBLE_COUNT = 72;
export const AMBIENT_CAPACITY = SNOW_COUNT + MOTE_COUNT + BUBBLE_COUNT;

/** Half extents of the water volume kept around the sub (wraps toroidally, so the field never runs out). */
export const FIELD_HALF = { x: 9, y: 5.5, z: 12 } as const;
const SNOW_SINK = 0.11;
const CURRENT_SPEED = 0.16;
const LAMP_HALF_ANGLE = Math.PI / 7;
const LAMP_RANGE = 16;
const BUBBLE_LIFE = 1.9;
const BREATH_PERIOD = 2.6;

export interface AmbientVec3 { x: number; y: number; z: number }

/** World state the ambient field reads each step. */
export interface AmbientInputs {
  sub: { position: AmbientVec3; velocity: AmbientVec3; yaw: number; pitch: number };
  /** Commanded thrust magnitude (0..1, forward/reverse/vertical combined). */
  thrust: number;
  /** Live sonar wave radius (0 when no ping is travelling). */
  waveRadius: number;
  /** Helmet position of the diver as last presented (bubbles rise from here). */
  diverHead: AmbientVec3 | null;
  /** The dive is running (bubbles only stream while the sub is under command). */
  diving: boolean;
}

interface Bubble { x: number; y: number; z: number; age: number; life: number; size: number; phase: number; live: boolean }

export interface AmbientState {
  reducedMotion: boolean;
  time: number;
  steps: number;
  rng: GameRng;
  /** Marine snow: world positions, size and twinkle phase. */
  snow: Float32Array;
  /** Plankton motes: world positions, phase and flare level. */
  motes: Float32Array;
  moteFlare: Float32Array;
  bubbles: Bubble[];
  nextBubble: number;
  thrusterAccum: number;
  breathClock: number;
  /** Seeded lattice for the slow basin current (smooth 1D value noise, two channels). */
  current: Float32Array;
  /** Center the field last wrapped around (the sub). */
  center: AmbientVec3;
}

/** Motion scales for full and reduced motion. */
export function ambientRates(reducedMotion: boolean): { drift: number; pulse: number; emit: number; brightness: number } {
  return reducedMotion ? { drift: 0.35, pulse: 0.4, emit: 0.4, brightness: 0.75 } : { drift: 1, pulse: 1, emit: 1, brightness: 1 };
}

export function createAmbient(center: AmbientVec3, options: { reducedMotion?: boolean; seed?: number } = {}): AmbientState {
  const rng = new GameRng(options.seed ?? 0xdee9);
  const span = (h: number): number => (rng.next() * 2 - 1) * h;
  const snow = new Float32Array(SNOW_COUNT * 5);
  for (let i = 0; i < SNOW_COUNT; i += 1) {
    snow[i * 5] = center.x + span(FIELD_HALF.x);
    snow[i * 5 + 1] = center.y + span(FIELD_HALF.y);
    snow[i * 5 + 2] = center.z + span(FIELD_HALF.z);
    snow[i * 5 + 3] = 0.035 + rng.next() * 0.05;
    snow[i * 5 + 4] = rng.next() * Math.PI * 2;
  }
  const motes = new Float32Array(MOTE_COUNT * 4);
  for (let i = 0; i < MOTE_COUNT; i += 1) {
    motes[i * 4] = center.x + span(FIELD_HALF.x);
    motes[i * 4 + 1] = center.y + span(FIELD_HALF.y);
    motes[i * 4 + 2] = center.z + span(FIELD_HALF.z);
    motes[i * 4 + 3] = rng.next() * Math.PI * 2;
  }
  return {
    reducedMotion: options.reducedMotion ?? false,
    time: 0,
    steps: 0,
    rng,
    snow,
    motes,
    moteFlare: new Float32Array(MOTE_COUNT),
    bubbles: Array.from({ length: BUBBLE_COUNT }, () => ({ x: 0, y: 0, z: 0, age: 0, life: 1, size: 0, phase: 0, live: false })),
    nextBubble: 0,
    thrusterAccum: 0,
    breathClock: 0,
    current: Float32Array.from({ length: CURRENT_LATTICE * 2 }, () => rng.next() * 2 - 1),
    center: { ...center }
  };
}

const CURRENT_LATTICE = 64;

/** Smooth value noise in [-1, 1] over the seeded lattice (channel 0 = x drift, 1 = z drift). */
export function currentNoise(a: AmbientState, t: number, channel: 0 | 1): number {
  const i0 = Math.floor(t);
  const f = t - i0;
  const u = f * f * (3 - 2 * f);
  const at = (i: number): number => a.current[channel * CURRENT_LATTICE + (((i % CURRENT_LATTICE) + CURRENT_LATTICE) % CURRENT_LATTICE)]!;
  return at(i0) + (at(i0 + 1) - at(i0)) * u;
}

function wrap(v: number, c: number, h: number): number {
  const d = v - c;
  if (d > h) return v - 2 * h;
  if (d < -h) return v + 2 * h;
  return v;
}

function emitBubble(a: AmbientState, x: number, y: number, z: number, size: number): void {
  const b = a.bubbles[a.nextBubble]!;
  a.nextBubble = (a.nextBubble + 1) % BUBBLE_COUNT;
  b.x = x + (a.rng.next() - 0.5) * 0.18;
  b.y = y + (a.rng.next() - 0.5) * 0.12;
  b.z = z + (a.rng.next() - 0.5) * 0.18;
  b.age = 0;
  b.life = BUBBLE_LIFE * (0.75 + a.rng.next() * 0.5);
  b.size = size * (0.7 + a.rng.next() * 0.6);
  b.phase = a.rng.next() * Math.PI * 2;
  b.live = true;
}

/** Rear thruster nozzles in world space (the hull is drawn SUB_LENGTH * 0.42 below the sim origin; nozzles sit ~0.9 m up). */
export function thrusterNozzles(sub: AmbientInputs["sub"]): [AmbientVec3, AmbientVec3] {
  const sin = Math.sin(sub.yaw);
  const cos = Math.cos(sub.yaw);
  const bx = sub.position.x + sin * 1.75;
  const bz = sub.position.z + cos * 1.75;
  const y = sub.position.y - 0.55;
  return [
    { x: bx + cos * 0.75, y, z: bz - sin * 0.75 },
    { x: bx - cos * 0.75, y, z: bz + sin * 0.75 }
  ];
}

/** Advance the ambient field by dt seconds of dive time. */
export function stepAmbient(a: AmbientState, world: AmbientInputs, dt: number): void {
  if (!(dt > 0)) return;
  const rates = ambientRates(a.reducedMotion);
  a.time += dt * rates.drift;
  a.steps += 1;
  const c = world.sub.position;
  a.center.x = c.x; a.center.y = c.y; a.center.z = c.z;

  // Slow basin current from seeded 1D noise (one channel per axis).
  const cx = currentNoise(a, a.time * 0.05, 0) * CURRENT_SPEED;
  const cz = currentNoise(a, a.time * 0.05, 1) * CURRENT_SPEED;
  const move = dt * rates.drift;
  for (let i = 0; i < SNOW_COUNT; i += 1) {
    const o = i * 5;
    a.snow[o] = wrap(a.snow[o]! + cx * move, c.x, FIELD_HALF.x);
    a.snow[o + 1] = wrap(a.snow[o + 1]! - SNOW_SINK * move, c.y, FIELD_HALF.y);
    a.snow[o + 2] = wrap(a.snow[o + 2]! + cz * move, c.z, FIELD_HALF.z);
  }

  const wave = world.waveRadius;
  for (let i = 0; i < MOTE_COUNT; i += 1) {
    const o = i * 4;
    a.motes[o] = wrap(a.motes[o]! + cx * 0.6 * move, c.x, FIELD_HALF.x);
    a.motes[o + 1] = wrap(a.motes[o + 1]! + Math.sin(a.time * 0.3 + a.motes[o + 3]!) * 0.05 * move, c.y, FIELD_HALF.y);
    a.motes[o + 2] = wrap(a.motes[o + 2]! + cz * 0.6 * move, c.z, FIELD_HALF.z);
    // The sonar front lights plankton as it passes, then the glow decays.
    let flare = a.moteFlare[i]! * Math.exp(-dt * 1.6);
    if (wave > 0) {
      const d = Math.hypot(a.motes[o]! - c.x, a.motes[o + 1]! - c.y, a.motes[o + 2]! - c.z);
      if (Math.abs(d - wave) < 1.6) flare = 1;
    }
    a.moteFlare[i] = flare;
  }

  // Thruster wash: bubbles per second follow commanded thrust and hull speed.
  if (world.diving) {
    const speed = Math.hypot(world.sub.velocity.x, world.sub.velocity.y, world.sub.velocity.z);
    const rate = (Math.min(1, Math.abs(world.thrust)) * 9 + Math.min(4, speed) * 2.2) * rates.emit;
    a.thrusterAccum += rate * dt;
    const nozzles = thrusterNozzles(world.sub);
    while (a.thrusterAccum >= 1) {
      a.thrusterAccum -= 1;
      const n = nozzles[a.rng.next() < 0.5 ? 0 : 1];
      emitBubble(a, n.x, n.y, n.z, 0.09);
    }
  }
  // Diver breath: a short puff from the helmet every breathing cycle.
  if (world.diverHead) {
    const before = a.breathClock;
    a.breathClock = (a.breathClock + dt * rates.emit) % BREATH_PERIOD;
    if (a.breathClock < before) {
      const h = world.diverHead;
      for (let k = 0; k < 4; k += 1) emitBubble(a, h.x, h.y + k * 0.06, h.z, 0.07);
    }
  }
  for (const b of a.bubbles) {
    if (!b.live) continue;
    b.age += dt;
    if (b.age >= b.life) { b.live = false; continue; }
    const rise = (0.55 + b.age * 0.35) * rates.drift;
    b.y += rise * dt;
    b.x += (Math.sin(b.age * 7 + b.phase) * 0.22 + cx) * dt * rates.drift;
    b.z += (Math.cos(b.age * 6 + b.phase) * 0.22 + cz) * dt * rates.drift;
  }
}

export function liveBubbles(a: AmbientState): number {
  let n = 0;
  for (const b of a.bubbles) if (b.live) n += 1;
  return n;
}

// ---------------------------------------------------------------- presentation buffers --
// Linear-RGB tints (sRGB palette swatches converted): snow #9fc4cc cool, lamp-lit #ffd9a0 warm (the searchlight),
// plankton #38f2e4 cyan / #5fe8b0 green-cyan, bubbles #bfe9f0.
const SNOW_RGB = [0.347, 0.552, 0.604] as const;
const LAMP_RGB = [1.0, 0.693, 0.352] as const;
const MOTE_A = [0.04, 0.888, 0.776] as const;
const MOTE_B = [0.115, 0.807, 0.429] as const;
const BUBBLE_RGB = [0.521, 0.815, 0.871] as const;

function writeSphere(m: Float32Array, i: number, x: number, y: number, z: number, s: number): void {
  const o = i * 16;
  m[o] = s; m[o + 1] = 0; m[o + 2] = 0; m[o + 3] = 0;
  m[o + 4] = 0; m[o + 5] = s; m[o + 6] = 0; m[o + 7] = 0;
  m[o + 8] = 0; m[o + 9] = 0; m[o + 10] = s; m[o + 11] = 0;
  m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
}

/**
 * Fill dense instance buffers (column-major mat4 + linear RGBA) for the one instanced sphere node. `eye` is the chase
 * camera position: flecks within 1.2 m of the lens shrink away so none smears across the frame.
 */
export function writeAmbientInstances(a: AmbientState, sub: AmbientInputs["sub"], eye: AmbientVec3, matrices: Float32Array, rgba: Float32Array): number {
  const rates = ambientRates(a.reducedMotion);
  const sin = Math.sin(sub.yaw);
  const cos = Math.cos(sub.yaw);
  const lx = sub.position.x - sin * 1.6;
  const ly = sub.position.y + 0.1;
  const lz = sub.position.z - cos * 1.6;
  let dx = -sin * 0.9, dy = -0.38 + sub.pitch, dz = -cos * 0.9;
  const dl = Math.hypot(dx, dy, dz) || 1;
  dx /= dl; dy /= dl; dz /= dl;
  const cosCone = Math.cos(LAMP_HALF_ANGLE);
  let n = 0;
  const put = (x: number, y: number, z: number, s: number, r: number, g: number, b: number): void => {
    const near = Math.hypot(x - eye.x, y - eye.y, z - eye.z);
    const fade = Math.min(1, Math.max(0, (near - 1.2) / 1.5));
    writeSphere(matrices, n, x, y, z, s * fade);
    rgba[n * 4] = r; rgba[n * 4 + 1] = g; rgba[n * 4 + 2] = b; rgba[n * 4 + 3] = 1;
    n += 1;
  };
  for (let i = 0; i < SNOW_COUNT; i += 1) {
    const o = i * 5;
    const x = a.snow[o]!, y = a.snow[o + 1]!, z = a.snow[o + 2]!;
    const twinkle = 0.75 + 0.25 * Math.sin(a.time * 1.3 + a.snow[o + 4]!);
    const vx = x - lx, vy = y - ly, vz = z - lz;
    const d = Math.hypot(vx, vy, vz) || 1;
    const along = (vx * dx + vy * dy + vz * dz) / d;
    // Inside the searchlight cone the fleck catches warm light, strongest near the lamp.
    const lit = along > cosCone && d < LAMP_RANGE ? Math.min(1, (along - cosCone) / (1 - cosCone) * 2.5) * (1 - d / LAMP_RANGE) : 0;
    const k = (0.55 + lit * 1.6) * twinkle * rates.brightness;
    put(x, y, z, a.snow[o + 3]! * (1 + lit * 0.6),
      (SNOW_RGB[0] + (LAMP_RGB[0] - SNOW_RGB[0]) * lit) * k,
      (SNOW_RGB[1] + (LAMP_RGB[1] - SNOW_RGB[1]) * lit) * k,
      (SNOW_RGB[2] + (LAMP_RGB[2] - SNOW_RGB[2]) * lit) * k);
  }
  for (let i = 0; i < MOTE_COUNT; i += 1) {
    const o = i * 4;
    const pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(a.time * 1.1 * rates.pulse / rates.drift + a.motes[o + 3]!));
    const flare = a.moteFlare[i]!;
    const k = (pulse + flare * 1.4) * rates.brightness;
    const tint = i % 3 === 0 ? MOTE_B : MOTE_A;
    put(a.motes[o]!, a.motes[o + 1]!, a.motes[o + 2]!, 0.11 + 0.05 * pulse + flare * 0.08, tint[0] * k, tint[1] * k, tint[2] * k);
  }
  for (const b of a.bubbles) {
    if (!b.live) continue;
    const t = b.age / b.life;
    const k = (1 - t) * 0.9 * rates.brightness;
    put(b.x, b.y, b.z, b.size * (1 + t * 0.8), BUBBLE_RGB[0] * k, BUBBLE_RGB[1] * k, BUBBLE_RGB[2] * k);
  }
  // Park the unused tail far below the basin so the dense draw count stays fixed.
  while (n < AMBIENT_CAPACITY) { writeSphere(matrices, n, 0, -400, 0, 0.001); rgba.fill(0, n * 4, n * 4 + 4); n += 1; }
  return n;
}
