import { expect, it, vi } from "vitest";
import { EmberbowCameraRig } from "../../../apps/showcase-ramayan/src/presentation";
import { EmberbowSim } from "../../../apps/showcase-ramayan/src/sim";
import { warmValleyActors } from "../../../apps/showcase-ramayan/src/valleyWarmup";

function openingView() {
  const sim = new EmberbowSim(20261122);
  const rig = new EmberbowCameraRig();
  rig.snap(sim);
  return { sim, opening: rig.cur };
}

it.each([16 / 9, 9 / 16])("warms all valley rigs at aspect %f and restores the shoulder view", async (aspect) => {
  const { sim, opening } = openingView();
  const setPose = vi.fn();
  const stepAsync = vi.fn(async () => {
    const [{ position, fov }] = setPose.mock.calls[0]!;
    for (const actor of [...sim.wildlife, ...sim.enemies, sim.player]) {
      const halfHeight = (actor.z - position[2]) * Math.tan(fov * Math.PI / 360);
      expect(Math.abs(actor.x - position[0])).toBeLessThan(halfHeight * aspect);
      expect(Math.abs(actor.y - position[1])).toBeLessThan(halfHeight);
    }
  });
  await warmValleyActors({ camera: { setPose }, stepAsync }, opening, aspect);
  expect(stepAsync).toHaveBeenCalledWith(0);
  expect(setPose).toHaveBeenLastCalledWith({
    position: [opening.posX, opening.posY, opening.posZ],
    target: [opening.lookX, opening.lookY, opening.lookZ],
    fov: opening.fov
  }, { cut: true });
});

it("does not touch a disposed camera after asynchronous submission", async () => {
  const { opening } = openingView();
  const setPose = vi.fn();
  await warmValleyActors({
    camera: { setPose },
    stepAsync: async () => {},
    renderTermination: () => ({ state: "disposed" })
  }, opening, 1);
  expect(setPose).toHaveBeenCalledTimes(1);
});
