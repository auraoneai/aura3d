import { describe, expect, it } from "vitest";
import {
  BLIZZARD_SECONDS,
  FIXED_DT,
  NEUTRAL_INPUT,
  REFUGE,
  SEED,
  autoplay,
  canStand,
  createSnowline,
  distance,
  outcomeHash,
  remainingSeconds,
  stepSnowline,
  terrainAt,
  zoneAt
} from "../../../apps/showcase-snowline/src/sim";

const pilotRun = (seed: number = SEED) => {
  const s = createSnowline(seed);
  for (let i = 0; i < BLIZZARD_SECONDS * 60 && !s.result; i += 1) stepSnowline(s, autoplay(s).input);
  return s;
};

describe("snowline deterministic rescue sim", () => {
  it("runs exactly the engine 1/60 fixed step and rejects variable timesteps", () => {
    const s = createSnowline();
    stepSnowline(s, NEUTRAL_INPUT);
    stepSnowline(s, NEUTRAL_INPUT);
    expect(s.elapsed).toBeCloseTo(2 / 60, 10);
    expect(() => stepSnowline(s, NEUTRAL_INPUT, 0.5)).toThrow();
    expect(() => stepSnowline(s, NEUTRAL_INPUT, 0)).toThrow();
  });

  it("is bit-identical across identical seeded pilot runs", () => {
    const a = pilotRun();
    const b = pilotRun();
    expect(outcomeHash(b)).toBe(outcomeHash(a));
    expect(b.score).toBe(a.score);
    expect(b.rescued).toBe(a.rescued);
  });

  it("resets bit-for-bit from the same seed", () => {
    const a = createSnowline(777);
    const b = createSnowline(777);
    for (let i = 0; i < 900; i += 1) stepSnowline(a, NEUTRAL_INPUT);
    for (let i = 0; i < 900; i += 1) stepSnowline(b, NEUTRAL_INPUT);
    expect(outcomeHash(a)).toBe(outcomeHash(b));
  });

  it("wins the full rescue through ordinary pilot commands", () => {
    const s = pilotRun();
    expect(s.result).toBe("won");
    expect(s.rescued).toBe(2);
    expect(s.passage).toBe(true);
    expect(s.score).toBeGreaterThan(0);
    expect(s.elapsed).toBeLessThan(BLIZZARD_SECONDS);
    const essential = s.hikers.filter((h) => h.id !== "sol");
    expect(essential.every((h) => h.status === "safe")).toBe(true);
    expect(essential.every((h) => distance(h, REFUGE) < 8)).toBe(true);
    expect(remainingSeconds(s)).toBeGreaterThan(0);
  });

  it("keeps the ravine unwalkable and the corridors open as terrain facts", () => {
    const s = createSnowline();
    expect(canStand(0, 0, s)).toBe(false);
    expect(canStand(-16, 0, s)).toBe(true);
    expect(canStand(16, 0, s)).toBe(true);
    expect(zoneAt(0, 50)).toBe("refuge");
    expect(zoneAt(-16, 0)).toBe("ridge");
    expect(zoneAt(16, 0)).toBe("forest");
    expect(terrainAt(0, 50).sheltered).toBe(true);
  });

  it("ends lost at the blizzard deadline when nobody moves", () => {
    const s = createSnowline();
    for (let i = 0; i < BLIZZARD_SECONDS * 60 + 120 && !s.result; i += 1) stepSnowline(s, NEUTRAL_INPUT);
    expect(s.result).toBe("lost");
    expect(s.rescued).toBe(0);
  });
});
