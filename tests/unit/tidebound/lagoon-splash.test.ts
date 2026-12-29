import { describe, expect, it, vi } from "vitest";
import type { AuraApp } from "@aura3d/engine";
import { buildScene, createArtRig } from "../../../apps/showcase-tidebound/src/game/art";
import { EMPTY_INPUT, WORLD, type SimState } from "../../../apps/showcase-tidebound/src/game/contract";
import { LagoonWake, eventStrength, lagoonBudget, wetSurface } from "../../../apps/showcase-tidebound/src/game/lagoonSplash";
import { createTideboundSim } from "../../../apps/showcase-tidebound/src/game/sim";
import { SplashField } from "../../../apps/showcase-cross-hop/src/game/liquidSplash";

const STEP = 1 / 60, base = createTideboundSim(123).state();
const run = (state: SimState, seconds = 1, tier: "full" | "minimal" = "full") => {
  const field = new SplashField(lagoonBudget(tier)), wake = new LagoonWake(field, () => 0);
  for (let i = 0; i < seconds * 60; i++) { wake.update(state, STEP); field.step(STEP); }
  return field;
};

describe("Tidebound lagoon splash", () => {
  it("leaves a wake behind a moving skiff only, and none on the lowest tier", () => {
    const moving: SimState = { ...base, mode: "boat", boat: { ...base.boat, speed: 5 } }, field = run(moving);
    expect(field.liveFoam).toBeGreaterThan(12);
    expect(field.liveDrops).toBeGreaterThan(4);
    expect(run({ ...moving, boat: { ...moving.boat, speed: 0 } }).active).toBe(false);
    expect(run(moving, 1, "minimal").active).toBe(false);
  });

  it("kicks up wash at the water's edge, not inland or on the dock", () => {
    const { home, dock } = WORLD, runner = (x: number, z: number, y: number): SimState => ({ ...base, mode: "foot", player: { ...base.player, x, y, z, vx: 0, vz: 4 } });
    expect(run(runner(home.x - home.rx * 0.96, home.z, WORLD.groundY)).liveDrops).toBeGreaterThan(0);
    expect(run(runner(home.x, home.z, WORLD.groundY)).active).toBe(false);
    expect(run(runner(dock.b.x, dock.b.z, WORLD.dockY)).active).toBe(false);
    const surface = wetSurface(() => 0);
    expect(surface(home.x - home.rx * 0.9, home.z)).toBeCloseTo(0.21, 2);
    expect(surface(home.x - home.rx * 1.2, home.z)).toBe(0);
  });

  it("throws water in the demo's catch and clears it on reset", () => {
    expect(eventStrength("jump-land")).toBeGreaterThan(eventStrength("splash"));
    expect(eventStrength("cast")).toBe(0);
    buildScene();
    const nodes = new Map(["rings", "lace", "sheet-0", "beads"].map((name) => [`lagoon-throw-${name}` as string, { setVisible: vi.fn(), setPosition: vi.fn(), setInstanceMatrices: vi.fn(), updateAttribute: vi.fn() }] as const));
    const rig = createArtRig({ nodes: { get: (id: string) => nodes.get(id) } } as unknown as AuraApp), sim = createTideboundSim(123);
    sim.beginDemo();
    let landed = false;
    for (let i = 0; i < 60 * 60 && !landed; i++) {
      const events = sim.step(sim.state().phase === "free" ? { ...EMPTY_INPUT, cast: true } : { ...EMPTY_INPUT, castHeld: true });
      landed = events.includes("jump-land");
      rig.update(sim.state(), STEP, events);
    }
    expect(landed).toBe(true);
    const matrices = (): Float32Array => nodes.get("lagoon-throw-beads")!.setInstanceMatrices.mock.lastCall![0] as Float32Array;
    const flying = (): number => matrices().filter((v, i) => i % 16 === 13 && v > -1).length;
    expect(flying()).toBeGreaterThan(10);
    rig.reset();
    expect(flying()).toBe(0);
    rig.update(sim.state(), STEP);
    for (let i = 0; i < 4; i++) rig.update(sim.state(), STEP);
    expect(nodes.get("lagoon-throw-beads")!.setVisible).toHaveBeenLastCalledWith(false);
  });
});
