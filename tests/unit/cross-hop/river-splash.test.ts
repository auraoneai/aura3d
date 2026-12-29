import { beforeEach, describe, expect, it, vi } from "vitest";
import { SPLASH_BUDGETS, SplashField, createSplashRuntime, splashTierFor, WATER_STYLE } from "../../../apps/showcase-cross-hop/src/game/liquidSplash";
import { bindApp, buildScene, deathEffect, setLookMode, sinkDepth, startRun, step, syncVisuals } from "../../../apps/showcase-cross-hop/src/game/core";

const STEP = 1 / 60;
const throwAt = { x: 1, y: 0, z: -2, strength: 1.35, flowX: 1.1 };
const highest = (matrices: Float32Array): number => {
  let top = -Infinity;
  for (let i = 13; i < matrices.length; i += 16) top = Math.max(top, matrices[i]!);
  return top;
};

function mount(ids: readonly string[]) {
  return new Map(ids.map((id) => [id, { setVisible: vi.fn(), setPosition: vi.fn(), setInstanceMatrices: vi.fn(), updateAttribute: vi.fn() }] as const));
}

describe("river splash", () => {
  it("throws a crown and drops that rise, fall back and leave foam drifting with the current", () => {
    const field = new SplashField(SPLASH_BUDGETS.full);
    field.throwUp(throwAt);
    let crown = 0, drops = 0, dropsGone = 0;
    for (let i = 1; i <= 90; i++) {
      field.step(STEP);
      for (let p = 1; p < field.meshes[0]!.positions.length; p += 3) crown = Math.max(crown, field.meshes[0]!.positions[p]!);
      drops = Math.max(drops, highest(field.dropMatrices));
      if (!dropsGone && field.liveDrops === 0) dropsGone = i;
    }
    expect(crown).toBeGreaterThan(0.8);
    expect(crown).toBeLessThan(1.8);
    expect(drops).toBeGreaterThan(0.8);
    expect(dropsGone).toBeGreaterThan(30);
    expect(field.liveSheets).toBe(0);
    expect(field.liveFoam).toBeGreaterThan(5);
    let x = 0, n = 0;
    for (let i = 0; i < field.budget.foam; i++) if (field.foam[i * 10 + 8] !== Infinity) { x += field.foam[i * 10]!; n++; }
    expect(x / n).toBeGreaterThan(throwAt.x + 0.8);
    for (let i = 0; i < 300; i++) field.step(STEP);
    expect(field.active).toBe(false);
  });

  it("repeats exactly after a clear and never outgrows its pools", () => {
    const field = new SplashField(SPLASH_BUDGETS.small), buffers = [field.drops, field.foam, field.dropMatrices];
    const run = (): number[] => {
      for (let k = 0; k < 12; k++) { field.throwUp({ ...throwAt, x: k }); field.step(STEP); }
      return [...field.dropMatrices];
    };
    const first = run();
    expect(first.every(Number.isFinite)).toBe(true);
    expect(field.liveDrops).toBeLessThanOrEqual(SPLASH_BUDGETS.small.drops);
    field.clear();
    expect(field.active).toBe(false);
    expect(run()).toEqual(first);
    expect([field.drops, field.foam, field.dropMatrices]).toEqual(buffers);
  });

  it("lowers the budget on WebGL2, touch, low quality and reduced motion", () => {
    const high = { webgpu: true, coarse: false, low: false, reducedMotion: false };
    expect(splashTierFor(high)).toBe("full");
    expect(splashTierFor({ ...high, webgpu: false })).toBe("small");
    expect(splashTierFor({ ...high, coarse: true })).toBe("small");
    expect(splashTierFor({ ...high, low: true })).toBe("minimal");
    expect(splashTierFor({ ...high, reducedMotion: true })).toBe("minimal");
    const calm = new SplashField(SPLASH_BUDGETS.minimal);
    calm.throwUp(throwAt);
    calm.step(STEP);
    expect([calm.liveSheets, calm.liveDrops]).toEqual([0, 0]);
    expect(calm.liveRings).toBeGreaterThan(0);
  });

  it("hides idle nodes, writes nothing while idle and picks up remounted nodes", () => {
    const splash = createSplashRuntime({ id: "t", tier: "full", style: WATER_STYLE });
    const nodes = mount(splash.ids);
    for (let i = 0; i < 6; i++) splash.frame(nodes as never, STEP);
    const beads = nodes.get("t-beads")!, before = beads.setInstanceMatrices.mock.calls.length;
    expect(beads.setVisible).toHaveBeenLastCalledWith(false);
    for (let i = 0; i < 20; i++) splash.frame(nodes as never, STEP);
    expect(beads.setInstanceMatrices).toHaveBeenCalledTimes(before);
    splash.field.throwUp(throwAt);
    splash.frame(nodes as never, STEP);
    expect(beads.setVisible).toHaveBeenLastCalledWith(true);
    const next = mount(splash.ids);
    splash.frame(next as never, STEP);
    expect(next.get("t-beads")!.setInstanceMatrices).toHaveBeenCalled();
    expect(() => splash.frame(new Map() as never, STEP)).not.toThrow();
  });
});

describe("Cross Hop river death", () => {
  beforeEach(() => setLookMode("vivid"));

  it("splashes where the critter drowns, sinks it, and clears the river on restart", () => {
    const scene = buildScene() as { nodes: { runtime?: { id?: string } }[] };
    const ids = scene.nodes.flatMap((node) => node.runtime?.id?.startsWith("river-throw") ? [node.runtime.id] : []);
    expect(ids).toContain("river-throw-beads");
    const nodes = mount(ids);
    bindApp({ nodes: { get: (id: string) => nodes.get(id), require: (id: string) => { throw new Error(id); } } } as never);
    startRun("quick", null, 7);
    const beads = nodes.get("river-throw-beads")!;
    const drawn = (): number => highest(beads.setInstanceMatrices.mock.lastCall![0] as Float32Array);
    const play = (): void => { for (let i = 0; i < 8; i++) step(STEP, { buffered: () => false }); syncVisuals(1); };
    syncVisuals(1);
    deathEffect("squashed", [0, 0.6, 0]);
    play();
    expect(drawn()).toBeLessThan(-900);
    deathEffect("drowned", [2, 0.6, 0]);
    play();
    expect(drawn()).toBeGreaterThan(-0.1);
    startRun("quick", null, 7);
    syncVisuals(1);
    expect(drawn()).toBeLessThan(-900);
    expect(sinkDepth("drowned", 1)).toBeGreaterThan(1.05);
    expect(sinkDepth("squashed", 1)).toBe(0);
  });
});
