// Footprints in the cloud floors: tiers, where and when prints appear, how gently they come and go, and idle cost.
import { describe, expect, it } from "vitest";
import { STORIES } from "../../../src/content/catalog.js";
import type { StagePose } from "../../../src/scenes/motion.js";
import {
  FOOTPRINT_BUDGETS,
  FOOTPRINT_ID,
  PRINT_HEIGHT_M,
  PRINT_LIFE_SEC,
  PRINT_REACH_M,
  SoftFootprints,
  buildFootprintNodes,
  footprintTier,
  hasSoftFloor,
  type FootprintHandle
} from "../../../src/scenes/soft-footprints.js";
import { createStage } from "../../../src/scenes/stage.js";
import { WORLD_IDS } from "../../../src/scenes/worlds.js";

const FEET = [
  { part: "body", anchorM: [0, 0, 0] },
  { part: "footL", anchorM: [-0.13, 0.1, 0.015] },
  { part: "footR", anchorM: [0.13, 0.1, 0.015] }
] as const;
const pose = (x: number, y: number): StagePose => ({ base: [x, y, 0], rotation: [0, Math.PI / 2, 0], scale: [1, 1, 1], pivot: "base", centerHeight: 0.5 });

function recorder() {
  const log = { writes: 0, visible: true };
  const handle: FootprintHandle = {
    setInstanceMatrices: () => { log.writes += 1; },
    setVisible: (on) => { log.visible = on; }
  };
  return { log, resolve: () => handle };
}

/** Walks along +X at 1 m/s, bobbing 3.2 times a second as the stage's walk does. */
function walk(prints: SoftFootprints, from: number, to: number, resolve: () => FootprintHandle, hopping = false): void {
  for (let t = 0; t <= to - from; t += 1 / 60) {
    prints.track("momo", pose(from + t, 0.035 * Math.abs(Math.sin(Math.PI * 2 * 1.6 * t))), hopping);
    prints.frame(resolve, 1 / 60);
  }
}

describe("soft footprints", () => {
  it("has full, mobile and off tiers and only covers the two cloud floors", () => {
    expect(footprintTier({ reducedMotion: false, mobile: false })).toBe("full");
    expect(footprintTier({ reducedMotion: false, mobile: true })).toBe("mobile");
    expect(footprintTier({ reducedMotion: true, mobile: false })).toBe("off");
    expect(FOOTPRINT_BUDGETS.mobile.prints).toBeLessThan(FOOTPRINT_BUDGETS.full.prints);
    expect(buildFootprintNodes("full")).toHaveLength(1);
    expect(buildFootprintNodes("off")).toHaveLength(0);
    expect(WORLD_IDS.filter(hasSoftFloor)).toEqual(["learning-cloud", "starlight-cloud"]);
  });

  it("leaves alternating left and right prints along a walk, on the flat floor and under the tap rings", () => {
    const prints = new SoftFootprints("full", "learning-cloud");
    prints.addWalker("momo", FEET, 1);
    walk(prints, -4, 1, recorder().resolve);
    expect(prints.count).toBeGreaterThanOrEqual(8);
    expect(prints.count).toBeLessThanOrEqual(14);
    const placed = Array.from({ length: prints.count }, (_, i) => ({ x: prints.matrices[i * 16 + 12]!, z: prints.matrices[i * 16 + 14]!, top: prints.matrices[i * 16 + 13]! + prints.matrices[i * 16 + 5]! }));
    placed.forEach((print, i) => {
      expect(Math.hypot(print.x, print.z)).toBeLessThanOrEqual(PRINT_REACH_M);
      expect(print.top).toBeLessThan(0.02);
      if (i > 0) {
        expect(Math.sign(print.z)).toBe(-Math.sign(placed[i - 1]!.z));
        expect(print.x).toBeGreaterThan(placed[i - 1]!.x);
      }
    });
  });

  it("does not pile up prints when someone dances on the spot", () => {
    const prints = new SoftFootprints("full", "learning-cloud");
    prints.addWalker("momo", FEET, 1);
    for (let t = 0; t < 6; t += 1 / 60) prints.track("momo", pose(0, 0.1 * Math.abs(Math.sin(t * 6))), true);
    expect(prints.count).toBe(2);
  });

  it("fades in and out without a jump, frees every print and then costs nothing", () => {
    const { log, resolve } = recorder();
    const prints = new SoftFootprints("full", "starlight-cloud");
    prints.addWalker("momo", FEET, 1);
    walk(prints, -1, 1, resolve);
    const last = prints.colors.slice();
    let jump = 0;
    for (let t = 0; t < PRINT_LIFE_SEC + 1; t += 1 / 60) {
      prints.frame(resolve, 1 / 60);
      for (let i = 3; i < last.length; i += 4) {
        jump = Math.max(jump, Math.abs(prints.colors[i]! - last[i]!));
        last[i] = prints.colors[i]!;
        expect(prints.matrices[(i >> 2) * 16 + 5]!).toBeLessThanOrEqual(PRINT_HEIGHT_M + 1e-6);
      }
    }
    expect(jump).toBeLessThan(0.08);
    expect(prints.count).toBe(0);
    expect(log.visible).toBe(false);
    const idle = log.writes;
    for (let i = 0; i < 100; i += 1) prints.frame(resolve, 1 / 60);
    expect(log.writes).toBe(idle);
  });

  it("does not write while settled prints just lie there", () => {
    const { log, resolve } = recorder();
    const prints = new SoftFootprints("full", "starlight-cloud");
    prints.addWalker("momo", FEET, 1);
    walk(prints, -1, 1, resolve);
    for (let i = 0; i < 30; i += 1) prints.frame(resolve, 1 / 60);
    const settled = log.writes;
    for (let i = 0; i < 60; i += 1) prints.frame(resolve, 1 / 60);
    expect(prints.count).toBeGreaterThan(0);
    expect(log.writes).toBe(settled);
  });

  it("never drops a visible print to make room for a new one", () => {
    const prints = new SoftFootprints("mobile", "learning-cloud");
    prints.addWalker("momo", FEET, 1);
    for (let k = 0; k < 6; k += 1) walk(prints, -2.4 + k * 0.05, 2.4, recorder().resolve);
    expect(prints.count).toBeLessThanOrEqual(FOOTPRINT_BUDGETS.mobile.prints);
  });

  it("follows the real walk and hop on the stage and clears when reduced motion comes on", async () => {
    const stage = await createStage({ target: null, reducedMotion: false, mountTimeoutMs: 50 });
    const step = (seconds: number): void => {
      for (let t = 0; t < seconds; t += 1 / 60) stage.update(1 / 60);
    };
    const visible = (): boolean => stage.game().app.nodes.get(FOOTPRINT_ID)?.visible === true;
    await stage.load(STORIES.find((entry) => entry.id === "little-story-machine")!);
    step(0.2);
    expect(visible()).toBe(false);
    stage.apply([{ do: "enter", actor: "momo", at: "left", from: "offLeft", style: "walk" }]);
    step(4);
    expect(visible()).toBe(true);
    stage.setReducedMotion(true);
    step(0.1);
    expect(visible()).toBe(false);
    stage.setReducedMotion(false);
    await stage.load(STORIES.find((entry) => entry.id === "three-sleepy-sheep" || entry.number === 23)!);
    step(0.2);
    stage.apply([{ do: "enter", actor: "sheepOne", at: "left", from: "offLeft", style: "hop" }]);
    step(5);
    expect(visible()).toBe(true);
    stage.dispose();
  });
});
