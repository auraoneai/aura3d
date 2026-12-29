import { describe, expect, it } from "vitest";
import { TurfComfort, type PaintBox } from "../../../apps/showcase-splat-turf/src/comfort";
import { turfFilm } from "./turfFilm";

describe("Splat Turf on a portrait phone (390 x 844)", () => {
  it("stays under a third of the flash limit, and no paint turns white", () => {
    const film = turfFilm({ width: 130, height: 281, seed: 7, from: 1, to: 14 });
    expect(film.seconds).toBe(0);
    expect(film.area).toBeLessThan(0.08);
    expect(film.white).toBeLessThan(0.01);
  }, 120_000);

  it("ends the kart's sharp area just behind the bumper on a phone, and leaves 16:9 as it was", () => {
    const areaAt = (aspect: number, fov: number) => {
      const comfort = new TurfComfort({ camera: { presented: () => ({ position: [0, 5, 9], target: [0, 0.5, -10], fov }) }, post: { addPostPass: () => () => undefined, setPassUniform: () => undefined } });
      comfort.update(1 / 60, aspect, 0, 0);
      const { lens, subject, subjectReach } = comfort.uniforms, pitch = Math.atan2(4.5, 19), sin = Math.sin(pitch), cos = Math.cos(pitch);
      // 1 and below: fully sharp. 1.33 and above: treated like the road.
      const at = (x: number, y: number, z: number): number => {
        const depth = (9 - z) * cos - (y - 5) * sin, u = 0.5 + x / depth / lens[0] / 2, v = 0.5 + ((y - 5) * cos + (9 - z) * sin) / depth / lens[1] / 2;
        return Math.max(Math.hypot((u - subject[0]) / subject[2], (v - subject[1]) / subject[3]) / 0.75, Math.abs(depth - subjectReach[0]) / subjectReach[1] / 0.7);
      };
      return { at, halfWidth: subject[2], depth: subjectReach[1] };
    };
    const phone = areaAt(390 / 844, 80), wide = areaAt(16 / 9, 55);
    for (const [x, y, z] of [[0, 1, -0.4], [0, 0.9, 1], [-0.6, 0.15, 1.5], [0.6, 0.15, 1.5], [0, 0.1, 1.75]] as const) expect(phone.at(x, y, z)).toBeLessThan(1.05);
    expect(phone.at(0, 0, 2.5)).toBeGreaterThan(1.33);
    // Values of the 16:9 build that passed the flash check.
    expect(wide.depth).toBe(3);
    expect(wide.at(0, 0, 2.8)).toBeLessThan(1.05);
  });

  it("keeps the fully sharp part to under a third of the width for the kart, and half for the widest throw", () => {
    const comfort = new TurfComfort({ camera: { presented: () => ({ position: [0, 5, 9], target: [0, 0.5, -10], fov: 80 }) }, post: { addPostPass: () => () => undefined, setPassUniform: () => undefined } });
    const widest: PaintBox = { x: 0, y: 0.8, z: -1, halfWidth: 2.6, halfHeight: 1.8, halfDepth: 3 };
    comfort.update(1 / 60, 390 / 844, 0, 0, widest);
    // The smear blends in over the outer quarter of an area.
    expect(comfort.uniforms.subject[2] * 2 * 0.75).toBeLessThan(0.3);
    expect(comfort.uniforms.second![2] * 2 * 0.75).toBeLessThan(0.55);
  });
});
