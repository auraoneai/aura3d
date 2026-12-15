import { expect, it, vi } from "vitest";
import { EmberbowCameraRig } from "../../../apps/showcase-ramayan/src/presentation";
import { EmberbowSim, FIXED_DT } from "../../../apps/showcase-ramayan/src/sim";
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
  const present = vi.fn();
  const precompile = vi.fn(async () => {
    expect(setPose.mock.lastCall![0].fov).toBe(90);
  });
  const stepAsync = vi.fn(async () => {
    const [{ position, fov }] = setPose.mock.lastCall!;
    for (const actor of [...sim.wildlife, ...sim.enemies, sim.player]) {
      const halfHeight = (actor.z - position[2]) * Math.tan(fov * Math.PI / 360);
      expect(Math.abs(actor.x - position[0])).toBeLessThan(halfHeight * aspect);
      expect(Math.abs(actor.y - position[1])).toBeLessThan(halfHeight);
    }
  });
  await warmValleyActors({ camera: { setPose }, stepAsync, precompile }, opening, aspect, present);
  expect(precompile).toHaveBeenCalledOnce();
  expect(stepAsync.mock.calls).toEqual([[0], [FIXED_DT], [FIXED_DT]]);
  expect(present.mock.calls).toEqual([[FIXED_DT], [2 * FIXED_DT], [0]]);
  expect(setPose).toHaveBeenLastCalledWith({
    position: [opening.posX, opening.posY, opening.posZ],
    target: [opening.lookX, opening.lookY, opening.lookZ],
    fov: opening.fov
  }, { cut: true });
});

it("does not touch a disposed camera after asynchronous submission", async () => {
  const { opening } = openingView();
  const setPose = vi.fn();
  let disposed = false;
  await warmValleyActors({
    camera: { setPose },
    stepAsync: async () => { disposed = true; },
    precompile: async () => { throw new Error("compiled after disposal"); },
    renderTermination: () => disposed ? { state: "disposed" } : undefined
  }, opening, 1, () => { throw new Error("posed after disposal"); });
  expect(setPose).toHaveBeenCalledTimes(1);
});

it("restores the opening pose and camera after a moving frame fails", async () => {
  const { opening } = openingView();
  const setPose = vi.fn();
  const present = vi.fn();
  await expect(warmValleyActors({
    camera: { setPose },
    precompile: async () => {},
    stepAsync: async (dt) => { if (dt > 0) throw new Error("submission failed"); }
  }, opening, 1, present)).rejects.toThrow("submission failed");
  expect(present.mock.calls).toEqual([[FIXED_DT], [0]]);
  expect(setPose.mock.lastCall![0].fov).toBe(opening.fov);
});
