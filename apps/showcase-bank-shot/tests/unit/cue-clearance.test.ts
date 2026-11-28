import { describe, expect, it } from "vitest";
import { CUE_BASE_ELEVATION, CUE_MAX_ELEVATION, cueElevationFor, type CueClearanceTable } from "../../src/gameplay/cue-clearance";

const TABLE: CueClearanceTable = { playHalfX: 1.3, playHalfZ: 0.7, railOuterX: 1.53, railOuterZ: 0.93, railTop: 0.052, shaftRadius: 0.0108 };
const BALL_RADIUS = 0.035;
const LENGTH = 1.472;

/** Height of the stick above the cloth at distance s behind the tip, for a given elevation. */
const heightAt = (elevation: number, s: number) => BALL_RADIUS + Math.tan(elevation) * s;

describe("cue clearance over the rail", () => {
  it("keeps the resting elevation when the whole stick is over open cloth or past the rail", () => {
    // Cue ball in the middle, cue pointing along +X: the stick ends inside the cloth.
    expect(cueElevationFor({ tipX: 0.2, tipZ: 0, tipY: BALL_RADIUS, dirX: 1, dirZ: 0, length: 0.9 }, TABLE)).toBe(CUE_BASE_ELEVATION);
  });

  it("raises the butt so a cue behind a ball near a cushion clears the rail", () => {
    // Owner's case: cue ball against the near (+Z) cushion, stroke toward -Z, so the stick runs back over the +Z rail.
    const tipZ = 0.7 - BALL_RADIUS - 0.012;
    const elevation = cueElevationFor({ tipX: 0.4, tipZ, tipY: BALL_RADIUS, dirX: 0, dirZ: -1, length: LENGTH }, TABLE);
    expect(elevation).toBeGreaterThan(CUE_BASE_ELEVATION);
    // Every point of the stick that is over the cushion or rail sits above the rail top plus the shaft radius.
    for (let i = 1; i <= 100; i += 1) {
      const s = (i / 100) * LENGTH;
      const z = tipZ + s;
      if (z > 0.7 && z <= 0.93) expect(heightAt(elevation, s)).toBeGreaterThanOrEqual(TABLE.railTop + TABLE.shaftRadius);
    }
  });

  it("needs more lift the closer the tip is to the cushion", () => {
    const at = (gap: number) => cueElevationFor({ tipX: 0, tipZ: 0.7 - gap, tipY: BALL_RADIUS, dirX: 0, dirZ: -1, length: LENGTH }, TABLE);
    expect(at(0.05)).toBeGreaterThan(at(0.3));
  });

  it("never exceeds the maximum stance", () => {
    expect(cueElevationFor({ tipX: 0, tipZ: 0.6999, tipY: BALL_RADIUS, dirX: 0, dirZ: -1, length: LENGTH }, TABLE)).toBeLessThanOrEqual(CUE_MAX_ELEVATION);
  });
});
