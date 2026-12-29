import { describe, expect, it, vi } from "vitest";
import { PITCH_SMEAR, createPitchComfort } from "../../../apps/showcase-aura-fc-3d/src/game/panCalm";
import { panFilm } from "./panFilm";

describe("the broadcast camera after a long ball", () => {
  it.each([[undefined, 54.5, 57.5], [11, 30, 33]] as const)("match %s: the swing across the players and the stands stays under half the limit, and the lines readable", (seed, from, to) => {
    // Without the limit and the softened crowd the same seconds are over the limit of 0.25, as on the GPU: the film would notice.
    expect(panFilm(seed, from, to, null, { step: () => 0 }).area).toBeGreaterThan(0.25);
    const film = panFilm(seed, from, to, PITCH_SMEAR);
    expect(film.area).toBeLessThan(0.125);
    expect(film.seconds).toBe(0);
    // Players and pitch lines must be readable in the fastest pan.
    expect(film.line).toBeGreaterThan(1.5);
    expect(film.line).toBeLessThan(Infinity);
    expect(film.longest).toBeLessThanOrEqual(0.016);
  }, 120_000);

  it("smears by at most 1.6% of the width", () => {
    expect(PITCH_SMEAR.smear.longest).toBeLessThanOrEqual(0.016);
    expect(PITCH_SMEAR.smear.seconds).toBeLessThanOrEqual(0.012);
  });

  it("feeds the fade every frame, with the ball as the sharp part", () => {
    const setPassUniform = vi.fn(), addPostPass = vi.fn(() => () => undefined);
    const comfort = createPitchComfort({ camera: { presented: () => ({ position: [0, 10.5, 20], target: [0, 2, 0], fov: 34 }) }, post: { addPostPass, setPassUniform } });
    comfort.update(1 / 60, 16 / 9, 0, 0, false);
    expect(addPostPass).toHaveBeenCalledTimes(4);
    const [u, v, w, h] = setPassUniform.mock.calls.find((c) => c[1] === "u_subject")![2] as number[];
    expect(Math.abs(u! - 0.5)).toBeLessThan(0.02);
    expect(Math.abs(v! - 0.5)).toBeLessThan(0.15);
    expect(w).toBeLessThan(0.1);
    expect(h).toBeLessThan(0.15);
  });
});
