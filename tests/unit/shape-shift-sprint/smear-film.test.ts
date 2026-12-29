import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { WALL_SHARP, wallSubject } from "../../../apps/showcase-shape-shift-sprint/src/smear";
import { outlines } from "./outlineContrast";
import { verdict } from "./roadGameFilm";
import { smearFilm, type AreasOf } from "./smearFilm";
import { PORTRAIT, sprintFilm } from "./sprintFilm";

vi.stubGlobal("window", { matchMedia: () => ({ matches: false }), location: { search: "" }, devicePixelRatio: 1 });
vi.stubGlobal("location", { search: "" });
vi.stubGlobal("navigator", { gpu: {} });
afterAll(() => { vi.unstubAllGlobals(); });
// Each film blocks the worker for many seconds: let it answer the runner in between.
beforeEach(() => new Promise<void>((done) => { setTimeout(done, 50); }));

const FRAMES = [["16:9", [320, 180]], ["portrait", PORTRAIT]] as const;
const middle = (v: number[]): number => v.sort((a, b) => a - b)[v.length >> 1]!;

/** Median contrast of the circle, square and triangle on the wall in front of the runner, 9 to 4.5 m away. */
function contrast(size: readonly [number, number], seed: number, areas?: AreasOf) {
  const seen = [0, 1, 2].map(() => ({ ratio: [] as number[], apart: [] as number[] }));
  const film = smearFilm({ seconds: 5, seed, size, ...(areas ? { areas } : {}), frame: (_f, bytes, game, sim) => {
    const wall = outlines(bytes, game, sim);
    if (wall && wall.z > -9 && wall.z < -4.5) wall.shapes.forEach((s, i) => { if (s) { seen[i]!.ratio.push(s.ratio); seen[i]!.apart.push(s.apart); } });
  } });
  return { film, shapes: seen.map((s) => ({ ratio: middle(s.ratio), apart: middle(s.apart) })) };
}

/** The GPU gave two to three times the area of this film for the same build, so the limits here are far below the real one. */
describe("shape shift sprint with the motion smear", () => {
  // Sharp outlines cost area: with only the runner sharp the 16:9 film stayed under 0.08, but the shapes could not be read.
  it.each(FRAMES.flatMap(([name, size]) => [7, 11, 20261101].map((seed) => [name, seed, size] as const)))("stays calm at top speed and every outline reads (%s, seed %d)", (name, seed, size) => {
    const { film, shapes } = contrast(size, seed);
    console.log("SMEARED", name, "seed", seed, "area", film.area.toFixed(3), "circle, square, triangle", shapes.map((s) => `${s.ratio.toFixed(2)}/${s.apart.toFixed(0)}`).join(" "));
    expect(film.seconds).toBe(0);
    expect(film.area).toBeLessThan(0.11);
    const [circle, square, triangle] = shapes as [typeof shapes[0], typeof shapes[0], typeof shapes[0]];
    for (const s of [circle, triangle]) { expect(s.apart).toBeGreaterThan(30); expect(s.ratio).toBeGreaterThan(1.35); }
    // gold is about as bright as the wall: it reads by its hue, 9 to 38 apart when it was washed out
    expect(square.apart).toBeGreaterThan(50);
  }, 120_000);

  it.each(FRAMES)("the check sees the fault: with only the runner sharp the outlines wash out (%s)", (name, size) => {
    const { shapes } = contrast(size, 7, (runner) => [runner]);
    console.log("ONLY RUNNER SHARP", name, shapes.map((s) => `${s.ratio.toFixed(2)}/${s.apart.toFixed(0)}`).join(" "));
    for (const s of shapes) expect(s.ratio).toBeLessThan(1.4);
    expect(Math.min(...shapes.map((s) => s.apart))).toBeLessThan(30);
  }, 120_000);

  it.each([7, 11])("has room: with no smear anywhere the film stays under 0.18 of the window (seed %d)", (seed) => {
    expect(verdict(sprintFilm({ seconds: 5, seed })).area).toBeLessThan(0.18);
  }, 120_000);

  it("keeps the next wall sharp while the player can still choose, and never the one behind it", () => {
    const [from, open, closing, shut] = WALL_SHARP, rows = (z: number) => [{ z, resolved: false }, { z: z - 13, resolved: false }];
    expect(wallSubject(rows(from - 0.1), 0)).toBeNull();
    for (const z of [open, -6, closing]) expect(wallSubject(rows(z), 0)!.z).toBeCloseTo(z + 0.24, 6);
    expect(wallSubject(rows(shut + 0.1), 0)).toBeNull();
    expect(wallSubject([{ z: -6, resolved: true }], 0)).toBeNull();
  });
});
