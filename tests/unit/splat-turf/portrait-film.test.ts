import { describe, expect, it } from "vitest";
import { TurfComfort, type PaintBox } from "../../../apps/showcase-splat-turf/src/comfort";
import { turfFilm } from "./turfFilm";

describe("Splat Turf on a portrait phone (390 x 844)", () => {
  it("stays under half the flash limit, and no paint turns white", () => {
    const film = turfFilm({ width: 130, height: 281, seed: 7, from: 1, to: 14 });
    expect(film.seconds).toBe(0);
    expect(film.area).toBeLessThan(0.16);
    expect(film.white).toBeLessThan(0.01);
  }, 120_000);

  it("keeps the fully sharp part to about a third of the width for the kart, and half for the widest throw", () => {
    const comfort = new TurfComfort({ camera: { presented: () => ({ position: [0, 5, 9], target: [0, 0.5, -10], fov: 80 }) }, post: { addPostPass: () => () => undefined, setPassUniform: () => undefined } });
    const widest: PaintBox = { x: 0, y: 0.8, z: -1, halfWidth: 2.6, halfHeight: 1.8, halfDepth: 3 };
    comfort.update(1 / 60, 390 / 844, 0, 0, widest);
    // The smear blends in over the outer quarter of an area.
    expect(comfort.uniforms.subject[2] * 2 * 0.75).toBeLessThan(0.35);
    expect(comfort.uniforms.second![2] * 2 * 0.75).toBeLessThan(0.55);
  });
});
