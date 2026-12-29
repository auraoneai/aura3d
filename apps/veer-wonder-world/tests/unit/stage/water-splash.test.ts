// Washing water: tiers, calm limits, pooling, when it runs in the stories, and how it ends.
import { describe, expect, it } from "vitest";
import { STORIES } from "../../../src/content/catalog.js";
import type { StagePose } from "../../../src/scenes/motion.js";
import { buildStoryScene, createStage, type WonderStage } from "../../../src/scenes/stage.js";
import {
  SPLASH_BUDGETS,
  SPLASH_IDS,
  STREAM_SEC,
  WaterSplash,
  buildSplashNodes,
  splashTier,
  storyHasWater,
  sudsAnchors,
  type SplashHandle
} from "../../../src/scenes/water-splash.js";
import type { StorySpec } from "../../../src/types.js";

const IDS = Object.values(SPLASH_IDS);
const pose = (x: number, y = 0, rz = 0): StagePose => ({ base: [x, y, 0], rotation: [0, 0, rz], scale: [1, 1, 1], pivot: "base", centerHeight: 0.36 });
const story = (id: string): StorySpec => STORIES.find((entry) => entry.id === id)!;

function recorder() {
  const calls = { count: 0 };
  const visible = new Map<string, boolean>();
  const arrays = new Set<Float32Array>();
  const resolve = (id: string): SplashHandle => ({
    setInstanceMatrices: (m) => { calls.count += 1; arrays.add(m); },
    setPosition: () => { calls.count += 1; },
    setScale: () => { calls.count += 1; },
    setVisible: (on) => { calls.count += 1; visible.set(id, on); }
  });
  return { calls, visible, arrays, resolve };
}

function run(splash: WaterSplash, seconds: number, each?: () => void, resolve = recorder().resolve, dt = 1 / 60): void {
  for (let t = 0; t < seconds; t += dt) {
    splash.frame(resolve, dt, pose(0), pose(0));
    each?.();
  }
}

describe("washing water", () => {
  it("has full, mobile and off tiers; reduced motion is off and adds nothing to the scene", () => {
    expect(splashTier({ reducedMotion: false, mobile: false })).toBe("full");
    expect(splashTier({ reducedMotion: false, mobile: true })).toBe("mobile");
    expect(splashTier({ reducedMotion: true, mobile: false })).toBe("off");
    expect(SPLASH_BUDGETS.mobile.drops).toBeLessThan(SPLASH_BUDGETS.full.drops);
    expect(buildSplashNodes("full")).toHaveLength(4);
    expect(buildSplashNodes("mobile")).toHaveLength(4);
    expect(buildSplashNodes("off")).toHaveLength(0);
    const off = new WaterSplash("off");
    off.runTap(pose(0), 0.9);
    off.wetCar(pose(0), 0.72);
    expect(off.active).toBe(false);
  });

  it("is only in the stories that have a sink", () => {
    const wet = STORIES.filter(storyHasWater).map((entry) => entry.id).sort();
    expect(wet).toEqual(["momos-day", "splashy-car-wash"]);
    const names = JSON.stringify(buildStoryScene(story("splashy-car-wash")).builder.toJSON());
    for (const id of IDS) expect(names).toContain(id);
    expect(JSON.stringify(buildStoryScene(story("counting-cookies")).builder.toJSON())).not.toContain("ww-splash");
  });

  it("sits its suds on the painted car: spread out, above the sills and on both sides", () => {
    const at = sudsAnchors(44);
    const xs = Array.from({ length: 44 }, (_, i) => at[i * 3]!);
    const ys = Array.from({ length: 44 }, (_, i) => at[i * 3 + 1]!);
    expect(Math.min(...ys)).toBeGreaterThan(0.25);
    expect(Math.max(...ys)).toBeLessThanOrEqual(1.01);
    expect(Math.min(...xs)).toBeLessThan(-0.2);
    expect(Math.max(...xs)).toBeGreaterThan(0.2);
  });

  it("stays gentle: low slow drops, and nothing appears or vanishes in one frame", () => {
    const splash = new WaterSplash("full");
    splash.runTap(pose(0), 0.9);
    splash.wetCar(pose(0), 0.72);
    let top = 0;
    let last = splash.levels;
    let growth = 0;
    const sizes = new Float32Array(SPLASH_BUDGETS.full.drops);
    run(splash, 4, () => {
      for (let i = 0; i < sizes.length; i += 1) {
        const size = splash.dropMatrices[i * 16]!;
        top = Math.max(top, splash.dropMatrices[i * 16 + 13]!);
        growth = Math.max(growth, size - sizes[i]!);
        sizes[i] = size;
      }
      const now = splash.levels;
      for (const key of ["basin", "puddle", "suds"] as const) expect(Math.abs(now[key] - last[key])).toBeLessThan(0.02);
      last = now;
    });
    expect(top).toBeGreaterThan(0.75);
    expect(top).toBeLessThan(1.1);
    expect(growth).toBeLessThan(0.02);
  });

  it("wets, soaps and dries the car, then hides and stops writing", () => {
    const splash = new WaterSplash("full");
    const seen = recorder();
    splash.frame(seen.resolve, 0, pose(0), pose(0));
    expect(seen.calls.count).toBe(0);
    splash.frame(seen.resolve, 1 / 60, pose(0), pose(0));
    expect([...seen.visible.values()]).toEqual([false, false, false, false]);
    splash.runTap(pose(0), 0.9);
    splash.wetCar(pose(0), 0.72);
    run(splash, 2, undefined, seen.resolve);
    expect(splash.levels).toMatchObject({ basin: 1, puddle: 1, suds: 0 });
    expect(seen.visible.get(SPLASH_IDS.drops)).toBe(true);
    run(splash, STREAM_SEC, undefined, seen.resolve);
    expect(splash.streaming).toBe(false);
    splash.soapCar(pose(0), 0.72);
    run(splash, 2, undefined, seen.resolve);
    expect(splash.levels).toMatchObject({ puddle: 1, suds: 1, drops: 0 });
    splash.dryCar();
    run(splash, 3, undefined, seen.resolve);
    expect(splash.active).toBe(false);
    expect([...seen.visible.values()]).toEqual([false, false, false, false]);
    const idle = seen.calls.count;
    run(splash, 2, undefined, seen.resolve);
    expect(seen.calls.count).toBe(idle);
    // Three pools, reused for the whole wash.
    expect(seen.arrays.size).toBe(3);
  });

  it("keeps the puddle on the floor while the car bounces and tilts", () => {
    const splash = new WaterSplash("full");
    splash.wetCar(pose(0), 0.72);
    splash.soapCar(pose(0), 0.72);
    run(splash, 2);
    const before = splash.sudsMatrices[13]!;
    splash.frame(recorder().resolve, 1 / 60, undefined, pose(0.1, 0.12, 0.05));
    expect(splash.poolMatrices[13]).toBeCloseTo(0.007, 5);
    expect(splash.poolMatrices[12]).toBe(0);
    expect(splash.sudsMatrices[13]!).toBeGreaterThan(before + 0.05);
  });

  it("shows the same arcs at 30 and 120 frames a second", () => {
    const at = (dt: number): number[] => {
      const splash = new WaterSplash("mobile");
      splash.wetCar(pose(0), 0.72);
      for (let i = 0; i < Math.round(0.5 / dt); i += 1) splash.frame(recorder().resolve, dt, undefined, pose(0));
      return [...splash.dropMatrices];
    };
    const slow = at(1 / 30);
    const fast = at(1 / 120);
    slow.forEach((value, i) => expect(value).toBeCloseTo(fast[i]!, 4));
  });
});

describe("washing water on the stage", () => {
  const shown = (stage: WonderStage): boolean => stage.game().app.nodes.get(SPLASH_IDS.pools)?.visible === true;
  const step = (stage: WonderStage, seconds: number): void => {
    for (let t = 0; t < seconds; t += 0.05) stage.update(0.05);
  };

  it("runs for the car wash, ends with the towel and is gone when reduced motion comes on", async () => {
    const stage = await createStage({ target: null, reducedMotion: false, mountTimeoutMs: 50 });
    await stage.load(story("splashy-car-wash"));
    step(stage, 0.2);
    expect(shown(stage)).toBe(false);
    stage.apply([{ do: "enter", actor: "car", at: "center", from: "offRight", style: "drive" }]);
    step(stage, 4);
    stage.apply([{ do: "object", target: "sink", action: "wash" }, { do: "object", target: "car", action: "wash" }]);
    step(stage, 0.5);
    expect(shown(stage)).toBe(true);
    step(stage, 4);
    stage.apply([{ do: "object", target: "car", action: "dry" }]);
    step(stage, 3);
    expect(shown(stage)).toBe(false);
    stage.apply([{ do: "object", target: "car", action: "wash" }]);
    step(stage, 0.5);
    expect(shown(stage)).toBe(true);
    stage.setReducedMotion(true);
    step(stage, 0.1);
    expect(shown(stage)).toBe(false);
    stage.apply([{ do: "object", target: "car", action: "wash" }]);
    step(stage, 0.5);
    expect(shown(stage)).toBe(false);
    await stage.load(story("counting-cookies"));
    expect(stage.game().app.nodes.get(SPLASH_IDS.pools)).toBeUndefined();
    expect(stage.diagnostics().warnings.filter((entry) => /splash|water/i.test(entry))).toEqual([]);
    stage.dispose();
  });
});
