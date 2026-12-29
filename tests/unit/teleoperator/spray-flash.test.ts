import { describe, expect, it } from "vitest";
import { GRID_SPRAY } from "../../../apps/showcase-teleoperator/src/puddles";
import { createRoadSpray } from "../../../apps/showcase-teleoperator/src/roadSpray";
import { drive } from "./waterFilm";
import { sprayFilm, type SprayLook } from "./sprayFilm";

/** sprayFilm.ts rebuilds the WebGPU clip in which a splash flashed: area 0.25, the limit, at 11.0 s of clip 0. */
describe("Grid Dispatch tyre spray at dusk (WCAG 2.3.1)", () => {
  const traffic: Parameters<typeof drive>[1] = [], spots = drive(32, traffic);
  const before = { ...GRID_SPRAY, splashCarry: 0.3, drag: 0, mistDensity: 1.6, thinFan: false } as SprayLook;

  it("the splashes left behind flashed; riding with the car they pass with a clear margin, traffic included", async () => {
    const old = await sprayFilm(spots, before);
    expect(old.violations.length).toBeGreaterThan(0);
    for (const bright of [1, 1.25]) {
      const now = await sprayFilm(spots, GRID_SPRAY as SprayLook, { bright, traffic });
      if (process.env.SPRAY_TRACE) console.log("spray", bright, now.area.toFixed(2), now.violations.join(" | ") || "none");
      expect(now.violations).toEqual([]);
      expect(now.area).toBeLessThan(0.2);
    }
  }, 240_000);

  it("moves the water fan with the car as a whole: no larger than one left behind, not drawn out into shards", () => {
    const reach = (look: SprayLook): { readonly long: number; readonly behind: number } => {
      const spray = createRoadSpray({ id: "s", tier: "full", vehicles: 1, inPuddle: (_x, z) => z < -3 && z > -6, mist: [0.4, 0.4, 0.4], ...look }), sheets = new Map<string, { at?: number[]; p?: Float32Array; c?: Float32Array }>();
      const nodes = { get: (id: string) => ({ setVisible() {}, setInstanceMatrices() {}, setPosition: (...at: number[]) => { sheets.set(id, { ...sheets.get(id), at }); }, updateAttribute: (name: string, u: { array: Float32Array }) => { sheets.set(id, { ...sheets.get(id), [name === "position" ? "p" : name === "color" ? "c" : "n"]: u.array }); } }) } as never;
      let z = 0, long = 0, behind = 0;
      for (let i = 0; i < 70; i++) {
        z -= 15 / 60;
        spray.vehicle(0, 1 / 60, 3.4, z, 0, -1, 15, 1.83, 3.9);
        spray.frame(nodes, 1 / 60);
        for (const [id, { at, p, c }] of sheets) if (id.includes("sheet") && at && p && c && at[1]! > -100) {
          let near = Infinity, far = -Infinity;
          for (let v = 0; v < p.length / 3; v++) if (c[v * 4 + 3]! > 0.05) { near = Math.min(near, p[v * 3 + 2]!); far = Math.max(far, p[v * 3 + 2]!); }
          if (far > near) { long = Math.max(long, far - near); behind = Math.max(behind, at[2]! + far - z); }
        }
      }
      return { long, behind };
    };
    const old = reach(before), now = reach({ ...GRID_SPRAY, thinFan: false } as SprayLook); // the same moving sheet carries the streaks
    expect(old.long).toBeGreaterThan(0.5);
    expect(now.long).toBeLessThan(old.long * 1.05);
    expect(now.behind).toBeLessThan(old.behind - 2);
  });

  it("shows as much of each splash as before, within a tenth", async () => {
    const [old, now] = [await sprayFilm(spots, before, { bright: 1 }), await sprayFilm(spots, GRID_SPRAY as SprayLook)];
    expect(now.splashes).toEqual(old.splashes);
    expect(now.splashes.length).toBeGreaterThan(10);
    expect(now.seen).toBeGreaterThan(old.seen * 0.9);
  }, 240_000);
});
