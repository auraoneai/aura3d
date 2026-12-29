import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { verdict } from "./roadGameFilm";
import { smearFilm } from "./smearFilm";
import { sprintFilm } from "./sprintFilm";

vi.stubGlobal("window", { matchMedia: () => ({ matches: false }), location: { search: "" }, devicePixelRatio: 1 });
vi.stubGlobal("location", { search: "" });
vi.stubGlobal("navigator", { gpu: {} });
afterAll(() => { vi.unstubAllGlobals(); });
// Each film blocks the worker for many seconds: let it answer the runner in between.
beforeEach(() => new Promise<void>((done) => { setTimeout(done, 50); }));

/** The GPU gave two to three times the area of this film for the same build, so the limit here is far below the real one. */
describe("shape shift sprint with the motion smear, only the runner sharp", () => {
  it.each([7, 11, 20261101])("stays calm at top speed (seed %d)", (seed) => {
    const film = smearFilm((_pose, runner) => runner, { seconds: 5, seed });
    console.log("SMEARED seed", seed, "area", film.area.toFixed(3));
    expect(film.seconds).toBe(0);
    expect(film.area).toBeLessThan(0.08);
  }, 120_000);

  it.each([7, 11])("has room: with no smear anywhere the film stays under 0.18 of the window (seed %d)", (seed) => {
    expect(verdict(sprintFilm({ seconds: 5, seed })).area).toBeLessThan(0.18);
  }, 120_000);
});
