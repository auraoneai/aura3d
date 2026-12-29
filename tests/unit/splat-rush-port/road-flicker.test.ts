import { describe, expect, it } from "vitest";
import { SurgeBreaks } from "../../../apps/showcase-number-surge/src/breaks";
import { OrbBreaks } from "../../../apps/showcase-polarity-orbs/src/breaks";
import { WallBreaks } from "../../../apps/showcase-shape-shift-sprint/src/breaks";
import { breakFilm, film, paintFilm } from "./roadFilm";

type Panel = Parameters<typeof breakFilm>[1][number];
const node = { setInstanceMatrices: () => undefined, setVisible: () => undefined };
const violations = (report: ReturnType<typeof film>) => report.flash.spans.filter((s) => s.violation);
/** The panels a game breaks while `run` plays its events. */
function panelsOf(breaks: { readonly pieces: { breakPanel(panel: Panel & { readonly speed: number }): number } }, run: () => void): Panel[] {
  const panels: Panel[] = [];
  breaks.pieces.breakPanel = (panel) => { panels.push(panel); return 1; };
  run();
  return panels;
}

describe("road effects through the film check", () => {
  it("the check itself catches dark spots streaming over a pale road", () => {
    const report = film([0.75, 0.68, 0.58], null, 3, (f, disc) => {
      const m = new Float32Array(16);
      m[0] = 3; m[5] = 1; m[10] = 1.2;
      for (let k = 0; k < 10; k++) { m[14] = -20 + ((f * 0.4 + k * 3) % 30); m[13] = 0.05; disc(m, 0, [0.6, 0.05, 0.04]); }
    });
    expect(report.passed).toBe(false);
  });

  it("paint at top speed passes on Splat Rush's pale deck in every colour", () => {
    for (const paint of [[0.87, 0.056, 0.042], [0.947, 0.565, 0.063], [0.112, 0.591, 0.871], [0.479, 0.138, 0.807]] as const) {
      const report = paintFilm([0.75, 0.68, 0.58], paint, 29, 0.45);
      expect(violations(report)).toEqual([]);
    }
  });

  it("paint at top speed passes on Splat Turf's deck", () => {
    for (const paint of [[1, 0.027, 0.246], [1, 0.434, 0], [0.004, 0.578, 0.687]] as const) expect(violations(paintFilm([0.82, 0.77, 0.66], paint, 24, 1))).toEqual([]);
  });

  it("the blocks of all three gate games pass at top speed and closest spacing", () => {
    const wall = new WallBreaks("full", () => node, () => false);
    const cells = panelsOf(wall, () => { for (const [i, x] of [0, 2.3, -2.3].entries()) wall.cell(x, 0, i, 29, true); });
    expect(cells).toHaveLength(3);
    expect(violations(breakFilm([0.62, 0.57, 0.48], cells, 29, 13 / 29))).toEqual([]);

    const orbs = new OrbBreaks("full", () => node, () => false);
    const shells = panelsOf(orbs, () => {
      for (const polarity of [1, -1]) for (const active of [true, false]) orbs.update({ orbs: [{ active, row: 1, x: 0, z: -1, polarity }], o: { speed: 26 } } as never, 0, 0);
    });
    expect(shells).toHaveLength(2);
    expect(violations(breakFilm([0.02, 0.03, 0.06], shells, 26, 12 / 26))).toEqual([]);

    const surge = new SurgeBreaks("full", () => node, () => false);
    const gates = panelsOf(surge, () => {
      for (const kind of ["add", "sub", "mul2"]) for (const resolved of [false, true]) {
        surge.update({ laneOffset: 1.6, speed: 29, rows: [{ active: true, resolved, z: 0 }], gates: [{ x: 1.6, kind }, { x: -1.6, kind }], events: { smash: 0, wallBlock: 0 } } as never, 0, 0);
      }
    });
    expect(gates).toHaveLength(3);
    expect(violations(breakFilm([0.05, 0.04, 0.12], gates, 29, 18 / 29))).toEqual([]);
  });
});
