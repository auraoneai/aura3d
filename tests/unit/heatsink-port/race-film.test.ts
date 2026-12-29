import { afterAll, describe, expect, it, vi } from "vitest";
import { ARCH_CLEARANCE, archSlots } from "../../../examples/heatsink-port/meshes";
import { Track } from "../../../examples/heatsink-port/track";
import { buildGantryPaint } from "../../../apps/showcase-heatsink-port/src/art/gantryFrames";
import { SKINS, raceFilm } from "./raceFilm";

// A desktop with WebGPU: the tier that throws the most wreckage.
vi.stubGlobal("window", { matchMedia: () => ({ matches: false }), location: { search: "" }, devicePixelRatio: 1, addEventListener: () => undefined, removeEventListener: () => undefined });
vi.stubGlobal("location", { search: "" });
vi.stubGlobal("navigator", { gpu: {} });
afterAll(() => { vi.unstubAllGlobals(); });

/** See raceFilm.ts for what this covers: road, rock, gantries and wreckage as plain shapes, not the finished picture. */
describe("Ion Circuit wreckage and gantries on a hands-free race", () => {
  it("are plainly in view, and pass without flashing even where three barrels go up together", () => {
    let wreck = 0, gantry = 0;
    for (const [from, to] of [[5.4, 7.9], [14, 15.6], [26.8, 29]] as const) {
      const run = raceFilm({ from, to, each: (film) => {
        wreck = Math.max(wreck, film.seen.get("wreck-pieces")!);
        gantry = Math.max(gantry, film.seen.get("arches")! + film.seen.get("gantry-paint")!);
      } });
      expect(run.spans, `${from} s`).toEqual([]);
      expect(run.area, `${from} s`).toBeLessThan(0.18); // the limit is 0.25
    }
    expect(wreck).toBeGreaterThan(0.015);
    expect(gantry).toBeGreaterThan(0.08);
  }, 180_000);

  it("the check catches pale wreckage", () => {
    const pale = { ...SKINS, "wreck-pieces": () => [0.75, 0.75, 0.8] as const };
    // 14 s: three barrels go up together
    expect(raceFilm({ from: 14, to: 15.6, skins: pale }).spans.length).toBeGreaterThan(0);
  }, 180_000);

  it("the gantries' paint stays off the road and above the beam's underside", () => {
    const track = new Track(), p = buildGantryPaint(track).positions as ArrayLike<number>, slots = archSlots(track).map((s) => track.frame(s));
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i]!, y = p[i + 1]!, z = p[i + 2]!;
      const f = slots.find((q) => Math.abs((x - q.x) * q.tx + (z - q.z) * q.tz) < 3 && Math.abs((x - q.x) * q.rx + (z - q.z) * q.rz) < q.hw + 6 && y > q.y - 2.1 && y < q.y + 13);
      expect(f, `vertex ${i / 3}`).toBeDefined();
      if (Math.abs((x - f!.x) * f!.rx + (z - f!.z) * f!.rz) < f!.hw + 0.5) expect(y - f!.y).toBeGreaterThan(ARCH_CLEARANCE.beamBottom);
    }
  });
});
