import { afterEach, describe, expect, it, vi } from "vitest";
import { flyerPose } from "../../../examples/kid-goku-beyond-the-clouds-port/art/flyerPath";
import { CUMULUS_RIDGE } from "../../../examples/kid-goku-beyond-the-clouds-port/chapter";
import { PORTRAIT_SOFTNESS, TrackMarks } from "../../../examples/kid-goku-beyond-the-clouds-port/trackMarks";
import { leftLogSize } from "../../../examples/kid-goku-beyond-the-clouds-port/world";
import { material } from "../../../packages/engine/src/index";
import { phoneFilm } from "./portraitFilm";

/** What real-GPU clips at 390 x 844 failed on: the log he leaves, the marks he makes and the wyvern he beats. */
describe("Cumulus Dash on a phone held upright (flash safety)", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it.each([["the opening", 1.5, 20], ["the first duel", 23, 31], ["fast prints", 29, 39], ["the second duel", 56, 63], ["late prints", 92, 102], ["the last stretch", 110, 120]] as const)("stays calm: %s", (name, from, to) => {
    const film = phoneFilm(from, to);
    console.log("PHONE area:", name, film.area.toFixed(3));
    expect(film.seconds).toBe(0);
    expect(film.area).toBeLessThan(0.16);
  }, 120_000);

  it("the film catches the full-strength marks that failed", () => {
    // the control: the same run with the marks as a wide frame has them
    vi.spyOn(TrackMarks.prototype as unknown as { soft(shade: number): number }, "soft").mockImplementation((shade) => shade);
    const film = phoneFilm(1.5, 20);
    expect(film.seconds).toBeGreaterThan(0.2);
    expect(film.area).toBeGreaterThan(0.25);
  }, 120_000);

  it("softens prints and craters towards the road, still darker than it, and leaves the wide frame's marks alone", () => {
    const shades = (softness: number): number[] => {
      const handle = { updateAttribute: () => undefined, setInstanceMatrices: () => undefined }, app = { scene: {}, nodes: { has: () => false, add: () => handle, remove: () => undefined } };
      const marks = new TrackMarks(app as never, CUMULUS_RIDGE);
      marks.mount({ surface: material.pbr({ color: "#d9c4b4" }), clod: "#b98a63", dust: [0.5, 0.3, 0.2] }, "full", false);
      marks.softness = softness;
      marks.step(30, 1, 14); marks.land(34, 0, 9);
      return [marks.prints!, marks.craters!].map((mesh) => Math.min(...Array.from({ length: mesh.perSlot }, (_, v) => mesh.colors[v * 4]!)));
    };
    const [print, crater] = shades(0) as [number, number], [softPrint, softCrater] = shades(PORTRAIT_SOFTNESS) as [number, number];
    expect(print).toBeLessThan(0.2);
    expect(crater).toBeCloseTo(0.5, 5);
    expect(softPrint).toBeGreaterThan(0.6);
    // 1 is the road itself
    for (const shade of [softPrint, softCrater]) expect(shade).toBeLessThan(0.9);
  });

  it("keeps the log whole while he stands on it, and takes it away before the camera is over it", () => {
    for (const ahead of [0, 0.5, 1]) expect(leftLogSize(ahead)).toBe(1);
    expect(leftLogSize(4)).toBeLessThan(0.05);
  });

  it("sends a beaten wyvern off on one tilt in portrait only; its dive and its path are the same in both", () => {
    const pose = (portrait: boolean, clock: number, ko: { at: number } | null) => flyerPose({ kidS: 960, diveS: 965, target: -2, lane: 0, ko, clock, index: 0, scale: 1.4, portrait });
    expect(pose(true, 1, { at: 958 }).bank).toBe(pose(true, 2, { at: 958 }).bank);
    expect(pose(false, 2, { at: 958 }).bank - pose(false, 1, { at: 958 }).bank).toBeCloseTo(6, 9);
    expect({ ...pose(true, 1, { at: 958 }), bank: 0 }).toEqual({ ...pose(false, 1, { at: 958 }), bank: 0 });
    expect(pose(true, 1, null)).toEqual(pose(false, 1, null));
  });
});
