import { describe, expect, it } from "vitest";
import {
  autoInput, createState, objective, SHARDS_PER_STAGE, step, type Input, type State
} from "../../apps/showcase-kitewake/src/sim";

const dt = 1 / 60;
const idle: Input = { x: 0, z: 0, jump: false, down: false, run: false, fire: false };

function driveUntil(s: State, reached: (state: State) => boolean) {
  for (let frame = 0; frame < 90 * 60 && !reached(s); frame++) step(s, autoInput(s), dt);
  expect(reached(s)).toBe(true);
}

describe("Kitewake", () => {
  it("replays the three crossings, collects every shard, and freezes the result", () => {
    const s = createState(), replay = createState();
    const tape: Input[] = [];
    const visited = new Set<number>(), bridges = new Set<number>();
    let peak = 0;
    while (!s.won && tape.length < 90 * 60) {
      const input = autoInput(s);
      tape.push(input);
      step(s, input, dt);
      visited.add(s.stage);
      if (s.lantern.lit && s.platforms[5].active) bridges.add(s.stage);
      peak = Math.max(peak, s.shots.length);
    }
    expect([...visited]).toEqual([0, 1, 2]);
    expect(bridges).toEqual(visited);
    expect(s.won).toBe(true);
    expect(s.time).toBeGreaterThan(60);
    expect(s.falls).toBe(0);
    expect(s.collected).toBe(3 * SHARDS_PER_STAGE);
    expect(s.boss?.hp).toBe(0);
    expect(peak).toBeLessThanOrEqual(6);
    const result = structuredClone(s);
    step(s, { ...idle, jump: true, fire: true }, dt);
    expect(s).toEqual(result);
    for (const input of tape) step(replay, input, dt);
    expect(replay).toEqual(result);
  });

  it("can also be completed with digital directional controls", () => {
    const s = createState();
    const digital = (v: number) => Math.abs(v) >= 0.3 ? Math.sign(v) : 0;
    for (let i = 0; i < 90 * 60 && !s.won; i++) {
      const input = autoInput(s);
      step(s, { ...input, x: digital(input.x), z: digital(input.z) }, dt);
    }
    expect(s.won).toBe(true);
    expect(s.falls).toBe(0);
  });

  it("separates a tap, held jump and vault, with a dive on a fresh down press", () => {
    const tap = createState(), held = createState(), vault = createState();
    for (let i = 0; i < 24; i++) {
      step(tap, { ...idle, jump: !i }, dt);
      step(held, { ...idle, jump: true }, dt);
      step(vault, { ...idle, jump: true, down: true }, dt);
    }
    expect(tap.player.y).toBeLessThan(held.player.y);
    expect(held.player.y).toBeLessThan(vault.player.y);
    expect(vault.player.diving).toBe(false);
    step(held, { ...idle, down: true }, dt);
    expect(held.player.diving).toBe(true);
    for (let i = 0; i < 12; i++) step(held, idle, dt);
    expect(held.player.grounded).toBe(true);
    expect(held.player.diving).toBe(false);
  });

  it("carries the fox on the moving lift and leaves more stopping distance in rain", () => {
    const s = createState();
    driveUntil(s, t => t.player.island === 2);
    const lift = s.platforms[2], z = lift.z;
    s.player.vx = s.player.vz = 0;
    const relative = s.player.z - z;
    for (let i = 0; i < 45; i++) step(s, idle, dt);
    expect(lift.z).not.toBeCloseTo(z);
    expect(s.player.z - lift.z).toBeCloseTo(relative);
    expect(s.player.y).toBe(lift.y);
    driveUntil(s, t => t.stage === 1);
    const dry = createState(), walking = createState();
    for (let i = 0; i < 18; i++) {
      for (const state of [s, dry]) step(state, { ...idle, x: 1, run: true }, dt);
      step(walking, { ...idle, x: 1 }, dt);
    }
    expect(dry.player.vx).toBeGreaterThan(walking.player.vx);
    for (let i = 0; i < 15; i++) {
      step(s, idle, dt);
      step(dry, idle, dt);
    }
    expect(dry.player.vx).toBe(0);
    expect(s.player.vx).toBeGreaterThan(0);
  });

  it("requires a flare impact and retains the unlocked bridge and shards through recovery", () => {
    const s = createState();
    driveUntil(s, t => t.checkpoint === 4);
    expect(s.platforms[5].active).toBe(false);
    expect(objective(s)).toMatch(/lantern/);
    step(s, { ...idle, fire: true }, dt);
    expect(s.shots.length).toBe(1);
    expect(s.lantern.lit).toBe(false);
    for (let i = 0; i < 40; i++) step(s, idle, dt);
    expect(s.platforms[5].active).toBe(true);
    const count = s.collected;
    for (let i = 0; i < 150 && !s.falls; i++) step(s, { ...idle, z: 1 }, dt);
    expect(s.falls).toBe(1);
    expect(s.player.island).toBe(4);
    expect(s.collected).toBe(count);
    expect(s.lantern.lit).toBe(true);
    driveUntil(s, t => t.won);
    expect(s.falls).toBe(1);
  });

  it("blocks early shots, attacks a stationary player and allows a single hit per opening", () => {
    const s = createState();
    driveUntil(s, t => t.stage === 2 && t.player.island === 10);
    expect(s.platforms[11].active).toBe(false);
    for (let i = 0; i < 60; i++) step(s, { ...idle, fire: true }, dt);
    expect(s.boss?.hp).toBe(3);
    for (let i = 0; i < 90 && !s.falls; i++) step(s, idle, dt);
    expect(s.falls).toBe(1);
    expect(s.player.island).toBe(9);
    driveUntil(s, t => t.boss?.hp === 2);
    for (let i = 0; i < 120 && s.boss!.clock < 2.9; i++) step(s, { ...idle, fire: true }, dt);
    expect(s.boss!.clock).toBeGreaterThanOrEqual(2.9);
    expect(s.boss?.hp).toBe(2);
    driveUntil(s, t => t.won);
    expect(s.platforms[11].active).toBe(true);
  });
});
