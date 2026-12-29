import { afterAll, describe, expect, it, vi } from "vitest";
import { SharpArea } from "../../../apps/showcase-shape-shift-sprint/src/sharpArea";
import { smearFilm } from "./smearFilm";

vi.stubGlobal("window", { matchMedia: () => ({ matches: false }), location: { search: "" }, devicePixelRatio: 1 });
vi.stubGlobal("location", { search: "" });
vi.stubGlobal("navigator", { gpu: {} });
afterAll(() => { vi.unstubAllGlobals(); });

/** The GPU gave more than twice the area of this film for the same build (0.29 against 0.12), so the limit here is far below the real one. */
describe("shape shift sprint with the motion smear and the sharp blocks", () => {
  it.each([7, 11, 20261101])("stays calm at top speed (seed %d)", (seed) => {
    const area = new SharpArea(), film = smearFilm((pose, runner, blocks) => area.update(pose, runner, blocks), { seconds: 5, seed });
    console.log("SMEARED seed", seed, "area", film.area.toFixed(3));
    expect(film.seconds).toBe(0);
    expect(film.area).toBeLessThan(0.11);
  }, 120_000);
});
