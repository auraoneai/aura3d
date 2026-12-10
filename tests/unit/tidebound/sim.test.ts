import { describe, expect, it } from "vitest";
import { createTideboundSim } from "..\/..\/..\/apps\/showcase-tidebound\/src\/game\/sim";
import { EMPTY_INPUT, FIXED_DT, TUNING, WORLD, isBoatBlocked, isWalkable, type SimInput } from "..\/..\/..\/apps\/showcase-tidebound\/src\/game\/contract";

function runUntil(
  sim: ReturnType<typeof createTideboundSim>,
  predicate: (state: ReturnType<typeof sim.state>) => boolean,
  input: (state: ReturnType<typeof sim.state>, frame: number) => SimInput,
  maxFrames = 1800
): { state: ReturnType<typeof sim.state>; events: string[] } {
  const events: string[] = [];
  for (let frame = 0; frame < maxFrames; frame++) {
    const state = sim.state();
    if (predicate(state)) return { state, events };
    events.push(...sim.step(input(state, frame)));
  }
  return { state: sim.state(), events };
}

describe("Tidebound simulation", () => {
  it("resets to the dock with the documented starting kit", () => {
    const sim = createTideboundSim(123);
    const state = sim.state();
    expect(state.mode).toBe("foot");
    expect(state.phase).toBe("free");
    expect(state.bait).toBe(TUNING.startingBait);
    expect(state.coins).toBe(0);
    expect(state.cooler).toHaveLength(0);
    expect(state.coolerSize).toBe(TUNING.startingCoolerSize);
    expect(state.prompt?.text).toContain("tide shop");
  });

  it("matches the visible shack and dock collision footprints", () => {
    expect(isWalkable(WORLD.playerSpawn)).toBe(true);
    expect(isWalkable(WORLD.shop)).toBe(false);
    expect(isBoatBlocked(WORLD.boatSpawn)).toBe(false);
    expect(isBoatBlocked({ x: (WORLD.dock.a.x + WORLD.dock.b.x) / 2, z: (WORLD.dock.a.z + WORLD.dock.b.z) / 2 })).toBe(true);
  });

  it("opens Mara's exchange from the starting position", () => {
    const sim = createTideboundSim(123);
    const events = sim.step({ ...EMPTY_INPUT, interact: true });
    expect(sim.state().shop.open).toBe(true);
    expect(sim.state().shop.items).toHaveLength(4);
    expect(sim.state().shop.items.map((item) => item.key)).toEqual(["1", "2", "3", "4"]);
    expect(events).toContain("shop");
  });

  it("completes the full cast, hook, jump, landing, and catch loop", () => {
    const sim = createTideboundSim(441958622);
    sim.placeBoat(35, -16.8, 0);
    const castEvents = sim.step({ ...EMPTY_INPUT, cast: true });
    const result = runUntil(
      sim,
      (state) => state.catches > 0 && state.phase === "free",
      () => ({ ...EMPTY_INPUT, castHeld: true }),
      1500
    );
    expect(result.state.catches).toBe(1);
    expect(result.state.bait).toBe(4);
    expect(result.state.cooler).toHaveLength(1);
    expect(result.state.lastCatch?.value).toBeGreaterThan(0);
    expect([...castEvents, ...result.events]).toEqual(expect.arrayContaining(["cast", "splash", "hook", "jump", "jump-land", "catch", "stow"]));
  });

  it("misses when the hook input is released before the bite", () => {
    const sim = createTideboundSim(441958622);
    sim.placeBoat(35, -16.8, 0);
    sim.step({ ...EMPTY_INPUT, cast: true });
    const result = runUntil(
      sim,
      (state) => state.misses > 0 && state.phase === "free",
      () => EMPTY_INPUT,
      1500
    );
    expect(result.state.catches).toBe(0);
    expect(result.state.bait).toBe(4);
    expect(result.state.misses).toBe(1);
    expect(result.events).toContain("miss");
  });

  it("queues a high-speed cast and consumes bait only when the cast starts", () => {
    const sim = createTideboundSim(7);
    sim.placeBoat(35, -16.8, 0);
    for (let i = 0; i < 180 && sim.state().boat.speed < 1.1; i++) {
      sim.step({ ...EMPTY_INPUT, moveX: 1 });
    }
    expect(sim.state().boat.speed).toBeGreaterThan(0.95);
    const baitBefore = sim.state().bait;
    sim.step({ ...EMPTY_INPUT, cast: true });
    expect(sim.state().castQueued).toBe(true);
    expect(sim.state().bait).toBe(baitBefore);
    const result = runUntil(sim, (state) => state.phase === "casting", () => EMPTY_INPUT, 600);
    expect(result.state.phase).toBe("casting");
    expect(result.state.bait).toBe(baitBefore - 1);
  });

  it("is deterministic for the same seed and scripted input", () => {
    const a = createTideboundSim(99);
    const b = createTideboundSim(99);
    a.placeBoat(35, -16.8, 0);
    b.placeBoat(35, -16.8, 0);
    for (let i = 0; i < 900; i++) {
      const input: SimInput = i === 0 ? { ...EMPTY_INPUT, cast: true } : { ...EMPTY_INPUT, castHeld: true };
      a.step(input);
      b.step(input);
    }
    expect(a.state()).toEqual(b.state());
    expect(a.state().rngDraws).toBe(b.state().rngDraws);
    expect(FIXED_DT).toBeCloseTo(1 / 60, 12);
  });
});
