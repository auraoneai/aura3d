import { describe, expect, it } from "vitest";
import { DEBRIS_LIMIT } from "../../../examples/shared/road-fx";
import { OrbBreaks } from "../../../apps/showcase-polarity-orbs/src/breaks";
import type { PolarityOrbsSim } from "../../../apps/showcase-polarity-orbs/src/sim";

const node = { setInstanceMatrices: () => undefined, setVisible: () => undefined };
const make = (tier: "full" | "minimal") => {
  const orb = { active: true, row: 1, x: 0, z: -2, polarity: 1 as const };
  const sim = { orbs: [orb], o: { speed: 20 } } as unknown as Pick<PolarityOrbsSim, "orbs" | "o">;
  return { orb, sim, breaks: new OrbBreaks(tier, () => node, () => false) };
};

describe("polarity orbs breaking orbs", () => {
  it("a hit orb breaks once, inside its budget", () => {
    const { orb, sim, breaks } = make("full");
    breaks.update(sim, 1 / 60, 0);
    expect(breaks.pieces.debris.live).toBe(0);
    orb.active = false;
    breaks.update(sim, 1 / 60, 0);
    const live = breaks.pieces.debris.live;
    expect(live).toBeGreaterThan(12);
    expect(live).toBeLessThanOrEqual(DEBRIS_LIMIT.full);
    breaks.update(sim, 1 / 60, 0);
    expect(breaks.pieces.debris.live).toBe(live);
    breaks.reset();
    expect(breaks.pieces.debris.live).toBe(0);
  });

  it("a missed orb, a restart and the low tier throw nothing", () => {
    const missed = make("full");
    missed.orb.z = 5;
    missed.breaks.update(missed.sim, 1 / 60, 0);
    missed.orb.active = false;
    missed.breaks.update(missed.sim, 1 / 60, 0);
    expect(missed.breaks.pieces.debris.live).toBe(0);
    const restarted = make("full");
    restarted.breaks.update(restarted.sim, 1 / 60, 0);
    restarted.breaks.reset();
    restarted.orb.active = false;
    restarted.breaks.update(restarted.sim, 1 / 60, 0);
    expect(restarted.breaks.pieces.debris.live).toBe(0);
    const low = make("minimal");
    low.breaks.update(low.sim, 1 / 60, 0);
    low.orb.active = false;
    low.breaks.update(low.sim, 1 / 60, 0);
    expect(low.breaks.pieces.debris.live).toBe(0);
  });
});
