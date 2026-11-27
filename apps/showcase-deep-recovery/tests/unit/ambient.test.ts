// Ambient water life (src/ambient.ts): advances with dt from world state, stays deterministic, and reduced motion
// slows and dims it without removing it.
import { describe, expect, it } from "vitest";
import { AMBIENT_CAPACITY, createAmbient, FIELD_HALF, liveBubbles, SNOW_COUNT, stepAmbient, writeAmbientInstances, type AmbientInputs } from "../../src/ambient";
import { FIXED_DT } from "../../src/dive";

const world = (over: Partial<AmbientInputs> = {}): AmbientInputs => ({
  sub: { position: { x: 0, y: -5, z: -2 }, velocity: { x: 0, y: 0, z: -3 }, yaw: 0, pitch: 0 },
  thrust: 0.8,
  waveRadius: 0,
  diverHead: { x: 0, y: -3.6, z: -0.6 },
  diving: true,
  ...over
});
const run = (reducedMotion: boolean, steps: number, w = world()) => {
  const a = createAmbient(w.sub.position, { reducedMotion });
  for (let i = 0; i < steps; i += 1) stepAmbient(a, w, FIXED_DT);
  return a;
};
const snowTravel = (a: ReturnType<typeof createAmbient>, b: ReturnType<typeof createAmbient>): number => {
  let sum = 0;
  for (let i = 0; i < SNOW_COUNT; i += 1) sum += Math.abs(a.snow[i * 5 + 1]! - b.snow[i * 5 + 1]!);
  return sum / SNOW_COUNT;
};

describe("deep recovery ambient water life", () => {
  it("advances only with dt and is deterministic for a seed", () => {
    const a = run(false, 0);
    const frozen = Float32Array.from(a.snow);
    stepAmbient(a, world(), 0);
    expect(Array.from(a.snow)).toEqual(Array.from(frozen));
    stepAmbient(a, world(), FIXED_DT * 3);
    expect(a.time).toBeCloseTo(FIXED_DT * 3, 6);
    expect(snowTravel(a, { ...a, snow: frozen })).toBeGreaterThan(0);
    expect(Array.from(run(false, 120).snow)).toEqual(Array.from(run(false, 120).snow));
  });

  it("thrust and hull speed emit wake bubbles; an idle sub emits only the diver's breath", () => {
    const moving = run(false, 60);
    const idle = run(false, 60, world({ thrust: 0, sub: { position: { x: 0, y: -5, z: -2 }, velocity: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0 }, diverHead: null }));
    expect(liveBubbles(moving)).toBeGreaterThan(8);
    expect(liveBubbles(idle)).toBe(0);
  });

  it("the field wraps around the sub as it travels", () => {
    const a = createAmbient({ x: 0, y: -5, z: -2 });
    for (let i = 0; i < 600; i += 1) stepAmbient(a, world({ sub: { position: { x: 0, y: -5, z: -2 - i * 0.05 }, velocity: { x: 0, y: 0, z: -3 }, yaw: 0, pitch: 0 } }), FIXED_DT);
    for (let i = 0; i < SNOW_COUNT; i += 1) expect(Math.abs(a.snow[i * 5 + 2]! - a.center.z)).toBeLessThanOrEqual(FIELD_HALF.z + 0.01);
  });

  it("the sonar front flares plankton it passes", () => {
    const a = run(false, 1);
    stepAmbient(a, world({ waveRadius: 6 }), FIXED_DT);
    expect(Array.from(a.moteFlare).some((f) => f === 1)).toBe(true);
  });

  it("reduced motion slows drift and emission and dims the field, but keeps it", () => {
    const full0 = run(false, 0), full = run(false, 180);
    const calm0 = run(true, 0), calm = run(true, 180);
    const fullTravel = snowTravel(full0, full);
    const calmTravel = snowTravel(calm0, calm);
    expect(calmTravel).toBeGreaterThan(0);
    expect(calmTravel).toBeLessThan(fullTravel * 0.5);
    expect(liveBubbles(calm)).toBeGreaterThan(0);
    expect(liveBubbles(calm)).toBeLessThan(liveBubbles(full));
    const m = new Float32Array(AMBIENT_CAPACITY * 16), rgbaFull = new Float32Array(AMBIENT_CAPACITY * 4), rgbaCalm = new Float32Array(AMBIENT_CAPACITY * 4);
    const eye = { x: 0, y: -1.8, z: 7.5 };
    expect(writeAmbientInstances(full, world().sub, eye, m, rgbaFull)).toBe(AMBIENT_CAPACITY);
    writeAmbientInstances(calm, world().sub, eye, m, rgbaCalm);
    const glow = (rgba: Float32Array) => { let s = 0; for (let i = 0; i < SNOW_COUNT; i += 1) s += rgba[i * 4]! + rgba[i * 4 + 1]! + rgba[i * 4 + 2]!; return s; };
    expect(glow(rgbaCalm)).toBeGreaterThan(0);
    expect(glow(rgbaCalm)).toBeLessThan(glow(rgbaFull));
  });
});
