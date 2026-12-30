import { afterEach, describe, expect, it, vi } from "vitest";
import { flyerPose } from "../../../examples/kid-goku-beyond-the-clouds-port/art/flyerPath";
import { CUMULUS_RIDGE } from "../../../examples/kid-goku-beyond-the-clouds-port/chapter";
import { PORTRAIT_COVER, TrackMarks } from "../../../examples/kid-goku-beyond-the-clouds-port/trackMarks";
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
    expect(film.area).toBeLessThan(0.12);
  }, 120_000);

  it("the film catches the marks that failed on a GPU twice", () => {
    // the control: the same run with the marks covering the road as in a wide frame
    vi.spyOn(TrackMarks.prototype as unknown as { faint(alpha: number): number }, "faint").mockImplementation((alpha) => alpha);
    const film = phoneFilm(1.5, 39);
    console.log("PHONE control:", film.area.toFixed(3), film.seconds.toFixed(2));
    expect(film.seconds).toBeGreaterThan(0);
    expect(film.area).toBeGreaterThan(0.25);
  }, 120_000);

  it("lets a print, a crater and a boulder's rut cover 0.3 of the road; a wide frame and the log's groove are unchanged", () => {
    const covers = (cover?: number): number[] => {
      const handle = { updateAttribute: () => undefined, setInstanceMatrices: () => undefined }, app = { scene: {}, nodes: { has: () => false, add: () => handle, remove: () => undefined } };
      const make = (): TrackMarks => {
        const marks = new TrackMarks(app as never, CUMULUS_RIDGE);
        marks.mount({ surface: material.pbr({ color: "#d9c4b4" }), clod: "#b98a63", dust: [0.5, 0.3, 0.2] }, "full", false);
        if (cover !== undefined) marks.cover = cover;
        return marks;
      };
      const marks = make(), log = make();
      marks.step(30, 1, 14); marks.land(34, 0, 9);
      for (let lat = -4; lat < 4; lat += 0.12) marks.boulder(0, 60, lat);
      for (let s = 24; s < 30; s += 0.24) log.log(s, 0);
      return [marks.prints!, marks.craters!, marks.grooves!, log.grooves!].map((mesh) => Math.max(...mesh.colors.filter((_, i) => i % 4 === 3)));
    };
    for (const alpha of covers()) expect(alpha).toBeCloseTo(1, 5);
    const [print, crater, rut, groove] = covers(PORTRAIT_COVER) as [number, number, number, number];
    for (const alpha of [print, crater, rut]) expect(alpha).toBeCloseTo(0.3, 5);
    expect(groove).toBeCloseTo(1, 5);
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
