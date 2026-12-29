import { describe, expect, it } from "vitest";
import { DEBRIS_LIMIT } from "../../../examples/shared/road-fx";
import { SurgeBreaks } from "../../../apps/showcase-number-surge/src/breaks";
import { IDLE, NumberSurgeSim } from "../../../apps/showcase-number-surge/src/sim";

const node = { setInstanceMatrices: () => undefined, setVisible: () => undefined };

describe("number surge breaking gates", () => {
  it("breaks one gate per resolved row and the wall on a smash, inside its budget", () => {
    const sim = new NumberSurgeSim(3), breaks = new SurgeBreaks("full", () => node, () => false);
    sim.begin();
    const o = sim.o;
    breaks.update(o, 1 / 60, 0);
    o.rows[0]!.active = true; o.rows[0]!.resolved = false; o.rows[0]!.z = 0;
    breaks.update(o, 1 / 60, 0);
    expect(breaks.pieces.debris.live).toBe(0);
    o.rows[0]!.resolved = true; o.laneOffset = o.gates[0]!.x;
    breaks.update(o, 1 / 60, 0);
    const gate = breaks.pieces.debris.live;
    expect(gate).toBeGreaterThan(8);
    breaks.update(o, 1 / 60, 0);
    expect(breaks.pieces.debris.live).toBe(gate);
    o.events.smash += 1;
    breaks.update(o, 1 / 60, 0);
    expect(breaks.pieces.debris.live).toBeGreaterThan(gate + 20);
    expect(breaks.pieces.debris.live).toBeLessThanOrEqual(DEBRIS_LIMIT.full);
  });

  it("never touches the rules, and the low tier throws nothing", () => {
    const sim = new NumberSurgeSim(3), breaks = new SurgeBreaks("minimal", () => node, () => false);
    sim.begin();
    breaks.update(sim.o, 1 / 60, 0);
    sim.o.events.smash += 1;
    const before = JSON.stringify(sim.o);
    breaks.update(sim.o, 1 / 60, 0);
    expect(JSON.stringify(sim.o)).toBe(before);
    expect(breaks.pieces.debris.live).toBe(0);
  });
});
