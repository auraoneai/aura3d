import { describe, expect, it } from "vitest";
import { Slots } from "../../../examples/shared/runner-kit/index";
import { Autopilot } from "../../../apps/showcase-shape-shift-sprint/src/autopilot";
import { ChaseCamera, shownOf, viewOf } from "../../../apps/showcase-shape-shift-sprint/src/presentation";
import { roadTones } from "../../../apps/showcase-shape-shift-sprint/src/meshes";
import { IDLE, ShapeShiftSim, type WallRow } from "../../../apps/showcase-shape-shift-sprint/src/sim";

describe("shape shift sprint flash safety", () => {
  it("keeps every gate in its pool slot between display frames, so red and blue posts never swap", () => {
    const sim = new ShapeShiftSim(7), rig = new ChaseCamera(), pilot = new Autopilot();
    sim.advance({ ...IDLE, start: true });
    rig.step(sim);
    const slots = new Slots<WallRow>(64), slotOf = new Map<WallRow, number>();
    let shared = 0;
    for (let i = 1; i < 600; i++) {
      sim.advance(pilot.next(sim, i));
      rig.step(sim);
      pilot.observe(sim);
      for (const back of [0.13, 0.05]) {
        const view = viewOf(sim, { ...shownOf(sim, rig.cur), back });
        slots.retain(view.rows, () => undefined);
        view.rows.forEach((row, k) => {
          const real = sim.rows[k]!, { slot } = slots.use(row);
          expect(row.z).toBeCloseTo(real.z - back, 12);
          expect(row.resolved).toBe(real.resolved);
          if (slotOf.has(real)) { expect(slot).toBe(slotOf.get(real)); shared++; }
          slotOf.set(real, slot);
        });
      }
    }
    expect(shared).toBeGreaterThan(1000);
  });

  it("lane dashes stay within a tenth of the road's brightness", () => {
    const [r, g, b] = roadTones().slice(-3) as [number, number, number];
    expect(1 - (0.2126 * r + 0.7152 * g + 0.0722 * b)).toBeLessThan(0.105);
  });
});
