import { describe, expect, it } from "vitest";
import { ogreGrowth, spiritGrowth } from "../../../examples/saiyan-snake-way-port/art/flashSafety";
import { STEP, createRun, entityLateral, stepRun } from "../../../examples/saiyan-snake-way-port/sim";
import { passerFilm } from "./passerFilm";

describe("spirits that pass the runner", () => {
  // The two herds of the autopilot's first 130 s. With spirits at full size the same film gives 0.61 of the window and is flagged at both.
  it.each([[49, 52.5], [114, 117.5]] as const)("a herd passing at %d to %d s stays far under the flash limit", (from, to) => {
    const film = passerFilm(from, to);
    expect(film.seconds).toBe(0);
    expect(film.area).toBeLessThan(0.12);
  }, 60_000);

  it("shrink beside and behind him, not ahead of him or in his own lane", () => {
    expect(spiritGrowth(20, 2.3)).toBe(1);
    expect(spiritGrowth(3, 0.5)).toBe(1);
    expect(spiritGrowth(1, 2.3)).toBeCloseTo(0.12, 5);
    expect(spiritGrowth(-3, 0.5)).toBeCloseTo(0.12, 5);
  });

  it("are drawn at nearly full size a moment before they touch him, however he changes lanes", () => {
    let hits = 0, smallest = 1;
    for (let seed = 1; seed <= 60; seed++) {
      const run = createRun(), sizes = new Map<object, number[]>();
      let state = seed * 7919;
      const random = (): number => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
      for (let i = 0; i < 60 * 130 && run.phase === "run"; i++) {
        const before = new Set(run.ents.filter((e) => e.hit));
        run.days = Math.max(run.days, 200);
        stepRun(run, random() < 0.05 ? { taps: [random() < 0.5 ? "ArrowLeft" : "ArrowRight"] } : {}, STEP);
        for (const e of run.ents) {
          if (e.type !== "soul") continue;
          const seen = sizes.get(e) ?? [];
          sizes.set(e, seen);
          if (!e.hit) seen.push(spiritGrowth(e.s + e.rel - run.s, entityLateral(e) - run.laneX));
          else if (!before.has(e) && seen.length > 9) { hits++; smallest = Math.min(smallest, seen[seen.length - 9]!); }
        }
      }
    }
    expect(hits).toBeGreaterThan(10);
    expect(smallest).toBeGreaterThan(0.85);
  }, 60_000);
});

describe("ogres that pass the runner in a wide frame", () => {
  // A real-GPU clip failed here: an ogre, a barrier and a gate post pass the same spot within a second.
  it("the ogre with a barrier and a gate right behind it stays far under the flash limit", () => {
    const film = passerFilm(60, 63, /./, true);
    console.log("OGRE area", film.area.toFixed(3));
    expect(film.seconds).toBe(0);
    // 0.13 with the ogre at full size: the film leaves out the scenery, and the GPU gave 0.34
    expect(film.area).toBeLessThan(0.05);
  }, 60_000);

  it("nothing but hazards passes in the last barrel roll: a gate there swept over the whole view", () => {
    const film = passerFilm(111.5, 114.5, /./, true);
    expect(film.seconds).toBe(0);
    // 0.14 with the gates standing
    expect(film.area).toBeLessThan(0.06);
  }, 60_000);

  it("keep their full size ahead of him and wherever they can touch him, and sink beside him", () => {
    for (const aside of [0, 1.2, 1.5, 2.3, 4.6]) expect(ogreGrowth(1.5, aside)).toBe(1);
    for (const ahead of [1.5, 0, -1.7, -4]) for (const aside of [0, 1.2, 1.5]) expect(ogreGrowth(ahead, aside)).toBe(1);
    expect(ogreGrowth(-1.5, 2.3)).toBeCloseTo(0.02, 5);
  });

  it("are drawn at nearly full size before they touch him, however he changes lanes", () => {
    let hits = 0, smallest = 1;
    for (let seed = 1; seed <= 60; seed++) {
      const run = createRun(), sizes = new Map<object, number[]>();
      let state = seed * 7919;
      const random = (): number => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
      for (let i = 0; i < 60 * 130 && run.phase === "run"; i++) {
        const before = new Set(run.ents.filter((e) => e.hit));
        run.days = Math.max(run.days, 200);
        stepRun(run, random() < 0.05 ? { taps: [random() < 0.5 ? "ArrowLeft" : "ArrowRight"] } : {}, STEP);
        for (const e of run.ents) {
          if (e.type !== "oni") continue;
          const seen = sizes.get(e) ?? [];
          sizes.set(e, seen);
          seen.push(ogreGrowth(e.s + e.rel - run.s, entityLateral(e) - run.laneX));
          if (e.hit && !before.has(e) && seen.length > 9) { hits++; smallest = Math.min(smallest, ...seen.slice(-9)); }
        }
      }
    }
    expect(hits).toBeGreaterThan(10);
    expect(smallest).toBeGreaterThan(0.85);
  }, 60_000);
});
