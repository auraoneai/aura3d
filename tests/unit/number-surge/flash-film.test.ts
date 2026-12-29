import { afterAll, describe, expect, it, vi } from "vitest";
import { CONFIG } from "../../../apps/showcase-number-surge/src/sim";
import { surgeFilm } from "./surgeFilm";
import { verdict } from "../shape-shift-sprint/roadGameFilm";

// A desktop with WebGPU: the tier that throws the most blocks.
vi.stubGlobal("window", { matchMedia: () => ({ matches: false }), location: { search: "" }, devicePixelRatio: 1 });
vi.stubGlobal("location", { search: "" });
vi.stubGlobal("navigator", { gpu: {} });
if (typeof document === "undefined") {
  const context: unknown = new Proxy({}, {
    get: (_t, key) => (key === "measureText" ? () => ({ width: 10 }) : key === "createLinearGradient" || key === "createRadialGradient" ? () => ({ addColorStop: () => undefined }) : () => undefined),
    set: () => true
  });
  vi.stubGlobal("document", { createElement: () => ({ width: 1, height: 1, style: {}, getContext: () => context }) });
}
afterAll(() => { vi.unstubAllGlobals(); });

/** See ../shape-shift-sprint/roadGameFilm.ts for what this covers: deck, gates, boss wall and blocks, not the finished picture. */
describe("number surge through the film check", () => {
  it("shows no flashing at top speed and closest spacing", () => {
    for (const seed of [7, 11]) {
      const run = surgeFilm({ seconds: 8, seed });
      expect(run.speed).toBe(CONFIG.MAX_SPEED);
      expect(run.spacing).toBeLessThanOrEqual(CONFIG.ROW_SPACING);
      expect(verdict(run).spans).toEqual([]);
    }
  }, 120_000);

  it("replays the m12 moment (seed 7 from 47.3 s, gates +29 / -33) that flashed on a GPU, and finds no flashing", () => {
    expect(verdict(surgeFilm({ seconds: 5, seed: 7, fromStep: 2840 })).spans).toEqual([]);
  }, 120_000);

  it("the check catches the first version of the blocks", () => {
    expect(verdict(surgeFilm({ seconds: 4, oldBlocks: true })).spans.length).toBeGreaterThan(0);
  }, 120_000);
});
