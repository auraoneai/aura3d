import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG } from "../../../apps/showcase-shape-shift-sprint/src/sim";
import { sprintFilm } from "./sprintFilm";
import { verdict } from "./roadGameFilm";

// A desktop with WebGPU: the tier that throws the most blocks.
vi.stubGlobal("window", { matchMedia: () => ({ matches: false }), location: { search: "" }, devicePixelRatio: 1 });
vi.stubGlobal("location", { search: "" });
vi.stubGlobal("navigator", { gpu: {} });
afterAll(() => { vi.unstubAllGlobals(); });
// Each film blocks the worker for many seconds: let it answer the runner in between.
beforeEach(() => new Promise<void>((done) => { setTimeout(done, 50); }));

/** See roadGameFilm.ts for what this covers: road, walls, rims, pedestals and blocks, not the finished picture. */
describe("shape shift sprint through the film check", () => {
  it.each([7, 11])("shows no flashing at top speed and closest spacing, seed %i", (seed) => {
    const run = sprintFilm({ seconds: 6, seed });
    expect(run.speed).toBe(CONFIG.MAX_SPEED);
    expect(run.spacing).toBeCloseTo(CONFIG.ROW_SPACING_MIN, 1);
    expect(verdict(run).spans).toEqual([]);
  }, 120_000);

  it.each([7, 11])("keeps a margin: still none with everything 10%% brighter, seed %i", (seed) => {
    expect(verdict(sprintFilm({ seconds: 6, seed, bright: 1.1 })).spans).toEqual([]);
  }, 120_000);

  it("the check catches the first version of the blocks", () => {
    expect(verdict(sprintFilm({ seconds: 4, oldBlocks: true })).spans.length).toBeGreaterThan(0);
  }, 120_000);
});
