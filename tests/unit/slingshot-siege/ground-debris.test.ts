import { describe, expect, it } from "vitest";
import { GROUND_DEBRIS_LIMIT, GroundHitWatch, blastDebris, breakDebris, groundDebrisLimit } from "../../../apps/showcase-slingshot-siege/src/game/groundDebris";
import { MATERIALS, type SiegeMaterialId } from "../../../apps/showcase-slingshot-siege/src/game/materials";

const shot = (y: number, vy: number, x = 4) => [1, [x, y, 0], [6, vy, 0], 0.26] as const;

describe("slingshot siege ground debris", () => {
  it("sizes the pool by tier", () => {
    expect([groundDebrisLimit(false, true), groundDebrisLimit(false, false), groundDebrisLimit(true, true)]).toEqual([GROUND_DEBRIS_LIMIT.full, GROUND_DEBRIS_LIMIT.reduced, 0]);
  });

  it("throws clods once when a falling shot hits the ground, and not in flight, on a block or over the sea", () => {
    const watch = new GroundHitWatch();
    expect(watch.check(...shot(2, -7))).toBeNull();
    expect(watch.check(...shot(1, -7.5))).toBeNull();
    const clods = watch.check(...shot(0.27, 0.6));
    expect(clods?.count).toBe(18);
    expect(clods?.at[1]).toBeCloseTo(0.08);
    expect(watch.check(...shot(0.27, 0.1))).toBeNull();
    watch.clear();
    watch.check(...shot(2, -7));
    expect(watch.check(...shot(1.8, 0.5))).toBeNull();
    watch.check(...shot(1, -7, 30));
    expect(watch.check(...shot(0.2, 0, 30))).toBeNull();
  });

  it("covers every block material and digs only for blasts near the ground", () => {
    for (const id of Object.keys(MATERIALS) as SiegeMaterialId[]) expect(breakDebris(id, [4, 1, 0], [1, 0.4, 0]).color.every((v) => v > 0)).toBe(true);
    expect(blastDebris([4, 0.4, 0])).not.toBeNull();
    expect(blastDebris([4, 3, 0])).toBeNull();
    expect(blastDebris([30, 0, 0])).toBeNull();
  });
});
