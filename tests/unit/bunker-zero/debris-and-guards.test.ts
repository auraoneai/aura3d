import { describe, expect, it } from "vitest";
import { CORNER_GUARD, cornerGuards } from "../../../apps/showcase-bunker-zero/src/art/cornerGuards";
import { BZ_DEBRIS, BZ_DEBRIS_LIMIT, bunkerDebrisLimit } from "../../../apps/showcase-bunker-zero/src/art/debris";
import { CELL, FLOORS, KILL_HOUSE, isSolid } from "../../../apps/showcase-bunker-zero/src/maps";

describe("bunker zero corner guards and debris budgets", () => {
  it("guards only the free corners of a wall, a few centimetres proud of it", () => {
    const guards = cornerGuards(["#####", "#...#", "#.#.#", "#...#", "#####"], 3);
    expect(guards).toHaveLength(4);
    for (const { position, scale } of guards) for (const axis of [0, 2] as const) {
      const reach = Math.abs(position[axis] - 2.5 * CELL) + scale[axis] / 2 - CELL / 2;
      expect(reach).toBeCloseTo(CORNER_GUARD.proud);
    }
    expect(cornerGuards(["#####", "#...#", "#.P.#", "#...#", "#####"], 3)).toHaveLength(0);
  });

  it("every map has guards, each one beside a wall", () => {
    for (const { rows, name } of [...FLOORS, KILL_HOUSE]) {
      const guards = cornerGuards(rows, 3);
      expect(guards.length, name).toBeGreaterThan(0);
      for (const { position: [x, , z] } of guards) expect(isSolid(rows[Math.floor(z / CELL)]![Math.floor(x / CELL)]!), name).toBe(true);
    }
  });

  it("caps debris by tier and backend, and one burst never fills the pool", () => {
    expect([bunkerDebrisLimit("high", true), bunkerDebrisLimit("high", false), bunkerDebrisLimit("medium", true), bunkerDebrisLimit("low", true)])
      .toEqual([BZ_DEBRIS_LIMIT.full, BZ_DEBRIS_LIMIT.reduced, BZ_DEBRIS_LIMIT.reduced, 0]);
    for (const burst of Object.values(BZ_DEBRIS)) expect(burst.count).toBeLessThan(BZ_DEBRIS_LIMIT.reduced);
  });
});
