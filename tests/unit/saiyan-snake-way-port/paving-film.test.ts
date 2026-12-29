import { describe, expect, it } from "vitest";
import { PAVING, PAVING_GLSL, PAVING_WGSL } from "../../../examples/saiyan-snake-way-port/art/paving";
import { ROAD_FRAGMENT } from "../../../examples/saiyan-snake-way-port/shaders";
import { ROAD_FRAGMENT_WGSL } from "../../../examples/saiyan-snake-way-port/shaders-wgsl";
import { JADE, PLAIN, calmStones, liveStones, pavingFilm, type Stone } from "./pavingFilm";

describe("the stonework beside the runner", () => {
  it("the live paving fails the same film, and a plain road passes it even while changing lanes, so the film is fair", () => {
    expect(pavingFilm(liveStones, 40, false).passed).toBe(false);
    const plain: Stone = () => PLAIN;
    expect(pavingFilm(plain, 60, true).passed).toBe(true);
  }, 60_000);

  it.each([[24, false], [32, false], [48, false], [60, true], [32, true], [90, true], [130, true]] as const)("passes at %d m/s (changing lanes: %s) with half a flash step to spare", (speed, weave) => {
    // with the clouds beside the road; changing lanes moves the road's edge, which counts one change on a plain road too
    const film = pavingFilm(calmStones, speed, weave);
    expect(film.passed).toBe(true);
    expect(film.peak).toBeLessThanOrEqual(weave ? 1 : 0);
    // the stonework alone: a flash needs a step of 0.1
    const alone = pavingFilm(calmStones, speed, weave, PLAIN);
    expect(alone.peak).toBe(0);
    expect(alone.swing).toBeLessThan(0.05);
  }, 60_000);

  it("still shows: joints along the road, across it, and a gilded kerb", () => {
    const px = [0.01, 0.02] as const, near = 1, speed = 32, middle = calmStones(0.4, 0.8, px, near, speed), along = calmStones(0.8, 0.8, px, near, speed), across = calmStones(0.4, 1.6, px, near, speed), kerb = calmStones(4.55, 0.5, px, near, speed);
    const apart = (a: readonly number[], b: readonly number[]): number => Math.max(...a.map((v, i) => Math.abs(v - b[i]!) / Math.max(v, b[i]!)));
    // the joints show in hue: the red of the stone falls by almost a third or more along, an eighth across
    expect(apart(middle, along)).toBeGreaterThan(0.3);
    expect(apart(middle, across)).toBeGreaterThan(0.12);
    const light = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    expect(Math.abs(light(along) - light(middle))).toBeLessThan(0.05);
    // gold: far more red than blue, where the stone is neutral
    expect(kerb[0] / kerb[2]).toBeGreaterThan(2.5);
    expect(JADE[1]).toBeGreaterThan(JADE[0]);
    expect(PLAIN[1]).toBeGreaterThan(0.5);
  });

  it("both languages carry the layer with the same numbers", () => {
    expect(ROAD_FRAGMENT).toContain(PAVING_GLSL);
    expect(ROAD_FRAGMENT_WGSL).toContain(PAVING_WGSL);
    const numbers = (s: string): string[] => (s.replace(/vec([234])<f32>/g, "vec$1").replace(/\bf32\b/g, "").match(/(?<![\w.])\d+\.\d+/g) ?? []).sort();
    expect(numbers(PAVING_WGSL)).toEqual(numbers(PAVING_GLSL));
    expect(PAVING.across).toBeLessThan(PAVING.along);
  });
});
