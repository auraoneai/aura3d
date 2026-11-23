import { describe, expect, it } from "vitest";
import { runMotionGate } from "../../../packages/game/src/motion/index";
import { EmberbowAutopilot } from "../../../apps/showcase-ramayan/src/autopilot";
import {
  EmberbowCameraRig,
  blendShown,
  createEmberbowPresenter,
  shownOf
} from "../../../apps/showcase-ramayan/src/presentation";
import { EmberbowSim, FIXED_DT, IDLE_INPUT } from "../../../apps/showcase-ramayan/src/sim";

describe("ramayan presentation and motion gate", () => {
  it("snaps cleanly across act transitions without smearing positions", () => {
    const sim = new EmberbowSim(7);
    const rig = new EmberbowCameraRig();
    sim.step({ ...IDLE_INPUT, start: true });
    rig.snap(sim);
    const a = shownOf(sim, rig.cur);
    sim.loadAct("flight", true);
    rig.snap(sim);
    const b = shownOf(sim, rig.cur);
    const mid = blendShown(a, b, 0.5);
    expect(mid.act).toBe("flight");
    expect(mid.flightZ).toBe(b.flightZ);
  });

  const runGate = (hz: number, interpolate: boolean) => {
    const sim = new EmberbowSim(11);
    const rig = new EmberbowCameraRig();
    const pilot = new EmberbowAutopilot();
    sim.loadAct("flight", true);
    sim.phase = "playing";
    rig.snap(sim);
    const step = (): void => {
      sim.step(pilot.next(sim));
      rig.step(sim, FIXED_DT);
    };
    for (let i = 0; i < 45; i++) step();
    const presenter = createEmberbowPresenter(() => shownOf(sim, rig.cur));
    return runMotionGate({
      displayHz: hz,
      seconds: 4,
      warmupSeconds: 0.5,
      step,
      afterStep: () => presenter.afterStep(),
      drawn: (alpha) => {
        const v = interpolate ? presenter.present({ alpha }, true) : shownOf(sim, rig.cur);
        return [v.flightZ, v.flightX, v.camera.posZ];
      }
    });
  };

  it("advances smoothly on every frame at 60, 120, and 144 Hz", () => {
    for (const hz of [60, 120, 144]) {
      const report = runGate(hz, true);
      expect(report.stillFrames).toBe(0);
      expect(report.cv).toBeLessThan(0.35);
    }
  });
});
